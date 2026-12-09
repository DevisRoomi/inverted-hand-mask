// One-Euro Filter, Deterministic Left/Right Hand Assignment & Touch-to-Pull Clutch

function smoothingFactor(te, cutoff) {
  const r = 2 * Math.PI * cutoff * te;
  return r / (r + 1);
}

export class OneEuroFilter1D {
  constructor(minCutoff = 1.6, beta = 0.045, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.xPrev = null;
    this.dxPrev = 0;
    this.tPrev = null;
  }

  reset() {
    this.xPrev = null;
    this.dxPrev = 0;
    this.tPrev = null;
  }

  filter(x, tSeconds) {
    if (this.xPrev === null || this.tPrev === null) {
      this.xPrev = x;
      this.dxPrev = 0;
      this.tPrev = tSeconds;
      return x;
    }

    const te = Math.max(1e-4, tSeconds - this.tPrev);
    const ad = smoothingFactor(te, this.dCutoff);
    const dx = (x - this.xPrev) / te;
    const dxHat = ad * dx + (1 - ad) * this.dxPrev;

    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const a = smoothingFactor(te, cutoff);
    const xHat = a * x + (1 - a) * this.xPrev;

    this.xPrev = xHat;
    this.dxPrev = dxHat;
    this.tPrev = tSeconds;
    return xHat;
  }
}

export class PointSmoother2D {
  constructor(minCutoff = 2.0, beta = 0.09, dCutoff = 1.0) {
    this.fx = new OneEuroFilter1D(minCutoff, beta, dCutoff);
    this.fy = new OneEuroFilter1D(minCutoff, beta, dCutoff);
  }

  reset() {
    this.fx.reset();
    this.fy.reset();
  }

  filter(pt, tSeconds) {
    return {
      x: this.fx.filter(pt.x, tSeconds),
      y: this.fy.filter(pt.y, tSeconds),
    };
  }
}

function dist(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function isHandFist(hand) {
  const wrist = hand[0];
  const palmSize = Math.max(0.03, dist(wrist, hand[9]));
  const tipIds = [8, 12, 16, 20];
  let curled = 0;
  for (const id of tipIds) {
    // Very tight threshold so rotated/foreshortened open fingers never count as a fist
    if (dist(hand[id], wrist) / palmSize < 0.78) {
      curled++;
    }
  }
  return curled >= 4;
}

/**
 * Extracts 4 polygon corners in raw video UV space [0..1] strictly from 2 hands:
 * p0 = L_Thumb(4), p1 = L_Index(8), p2 = R_Index(8), p3 = R_Thumb(4).
 * Left vs Right is determined by visual screen X so MediaPipe hand-index swaps never corrupt the polygon.
 */
export function extractQuadPoints(landmarks, mirrorX = false) {
  if (!landmarks || landmarks.length < 2) {
    return null;
  }

  const visualX = (pt) => (mirrorX ? 1 - pt.x : pt.x);
  const h0 = landmarks[0];
  const h1 = landmarks[1];

  const v0 = visualX(h0[9]);
  const v1 = visualX(h1[9]);

  const leftHand = v0 <= v1 ? h0 : h1;
  const rightHand = v0 <= v1 ? h1 : h0;

  const p0 = { x: leftHand[4].x, y: leftHand[4].y };
  const p1 = { x: leftHand[8].x, y: leftHand[8].y };
  const p2 = { x: rightHand[8].x, y: rightHand[8].y };
  const p3 = { x: rightHand[4].x, y: rightHand[4].y };

  const leftCenter = { x: leftHand[9].x, y: leftHand[9].y };
  const rightCenter = { x: rightHand[9].x, y: rightHand[9].y };

  const leftPalm = Math.max(0.03, dist(leftHand[0], leftHand[9]));
  const rightPalm = Math.max(0.03, dist(rightHand[0], rightHand[9]));

  const leftPinched = dist(p0, p1) / leftPalm < 0.36;
  const rightPinched = dist(p3, p2) / rightPalm < 0.36;
  const handsDist = dist(leftCenter, rightCenter);
  const fingertipsTouch =
    Math.min(dist(p0, p3), dist(p1, p2), dist(p0, p2), dist(p1, p3)) < 0.12;

  const bothPinched = leftPinched && rightPinched;
  const bothFists = isHandFist(leftHand) && isHandFist(rightHand);

  return {
    handCount: 2,
    p0,
    p1,
    p2,
    p3,
    handsDist,
    fingertipsTouch,
    bothPinched,
    bothFists,
  };
}

/**
 * Manages the Touch-to-Pull clutch state machine, 180ms dropout hold,
 * One-Euro smoothing for the 4 corners, and smooth opacity fade.
 */
export class TouchClutch {
  constructor() {
    this.mode = "touch"; // "touch" | "auto"
    this.active = false;
    this.opacity = 0;

    this.lastSeenMs = -1e9;
    this.fistStartMs = null;
    this.lastUpdateMs = performance.now();
    this.wasHandsTouching = false;
    this.lastSwitchMs = -1e9;

    this.smoothers = [
      new PointSmoother2D(),
      new PointSmoother2D(),
      new PointSmoother2D(),
      new PointSmoother2D(),
    ];

    this.quad = [
      { x: 0.45, y: 0.5 },
      { x: 0.45, y: 0.5 },
      { x: 0.55, y: 0.5 },
      { x: 0.55, y: 0.5 },
    ];
  }

  setMode(mode) {
    this.mode = mode === "auto" ? "auto" : "touch";
    if (this.mode === "touch") {
      this.reset();
    }
  }

  reset() {
    this.active = false;
    this.fistStartMs = null;
    this.wasHandsTouching = false;
    for (const s of this.smoothers) s.reset();
  }

  update(extracted, nowMs) {
    const dt = Math.max(0.001, Math.min(0.05, (nowMs - this.lastUpdateMs) * 0.001));
    this.lastUpdateMs = nowMs;
    const tSec = nowMs * 0.001;
    const wasActiveBefore = this.active;
    let switchEffect = false;

    if (extracted) {
      this.lastSeenMs = nowMs;
      const rawPts = [extracted.p0, extracted.p1, extracted.p2, extracted.p3];
      for (let i = 0; i < 4; i++) {
        this.quad[i] = this.smoothers[i].filter(rawPts[i], tSec);
      }

      const handsTouching =
        extracted.handsDist < 0.19 || extracted.fingertipsTouch;

      if (this.mode === "auto") {
        this.active = true;
        this.fistStartMs = null;
      } else {
        // Touch-to-Pull activation: hands close together, fingertips touch, or both hands pinched
        if (!this.active) {
          if (
            extracted.handsDist < 0.22 ||
            extracted.fingertipsTouch ||
            extracted.bothPinched
          ) {
            this.active = true;
            this.fistStartMs = null;
            this.lastSwitchMs = nowMs; // avoid switching on the very first activation touch
          }
        } else {
          // Deactivate only if both hands stay in a tight closed fist > 600ms
          if (extracted.bothFists) {
            if (this.fistStartMs === null) this.fistStartMs = nowMs;
            else if (nowMs - this.fistStartMs > 600) {
              this.active = false;
              this.fistStartMs = null;
            }
          } else {
            this.fistStartMs = null;
          }
        }
      }

      // Cycle to next shader effect whenever 2 hands touch while already active (rising edge + cooldown)
      if (
        handsTouching &&
        !this.wasHandsTouching &&
        wasActiveBefore &&
        nowMs - this.lastSwitchMs > 850
      ) {
        switchEffect = true;
        this.lastSwitchMs = nowMs;
      }
      this.wasHandsTouching = handsTouching;
    } else {
      this.wasHandsTouching = false;
      this.fistStartMs = null;
      const missingMs = nowMs - this.lastSeenMs;
      // Generous grace window so fast pulls or edge-on hand rotations never break the mask
      const maxGrace = this.mode === "auto" ? 900 : 1500;
      if (missingMs > maxGrace) {
        this.active = false;
      }
    }

    // Smooth opacity ramp: 0->1 in ~0.12s, 1->0 in ~0.2s
    const targetOpacity = this.active ? 1 : 0;
    const rate = this.active ? dt / 0.12 : dt / 0.2;
    if (this.opacity < targetOpacity) {
      this.opacity = Math.min(1, this.opacity + rate);
    } else if (this.opacity > targetOpacity) {
      this.opacity = Math.max(0, this.opacity - rate);
    }

    // Degenerate polygon guard: fade down softly if all 4 corners collapse to a tiny speck
    const minX = Math.min(this.quad[0].x, this.quad[1].x, this.quad[2].x, this.quad[3].x);
    const maxX = Math.max(this.quad[0].x, this.quad[1].x, this.quad[2].x, this.quad[3].x);
    const minY = Math.min(this.quad[0].y, this.quad[1].y, this.quad[2].y, this.quad[3].y);
    const maxY = Math.max(this.quad[0].y, this.quad[1].y, this.quad[2].y, this.quad[3].y);
    const span = Math.hypot(maxX - minX, maxY - minY);
    const spanFactor = Math.max(0, Math.min(1, (span - 0.012) / 0.025));

    return {
      active: this.active,
      opacity: this.opacity * spanFactor,
      quad: this.quad,
      hasHands: Boolean(extracted) || nowMs - this.lastSeenMs <= 180,
      switchEffect,
    };
  }
}
