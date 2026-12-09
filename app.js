import {
  FilesetResolver,
  HandLandmarker,
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";
import { TouchClutch, extractQuadPoints } from "./filters.js";
import { HandMaskRenderer } from "./renderer.js";

const WASM_URL =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const HAND_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

// DOM references
const appEl = document.getElementById("app");
const stage = document.getElementById("stage");
const sourceVideo = document.getElementById("sourceVideo");
const videoUpload = document.getElementById("videoUpload");

const startOverlay = document.getElementById("startOverlay");
const startCamBtn = document.getElementById("startCamBtn");
const uploadVideoBtn = document.getElementById("uploadVideoBtn");
const startDemoBtn = document.getElementById("startDemoBtn");
const errorNote = document.getElementById("errorNote");

const statusDot = document.getElementById("statusDot");
const statusText = document.getElementById("statusText");
const clutchBadge = document.getElementById("clutchBadge");
const handsStat = document.getElementById("handsStat");
const fpsStat = document.getElementById("fpsStat");
const controlDock = document.getElementById("controlDock");
const toggleHudBtn = document.getElementById("toggleHudBtn");

const dotsToggle = document.getElementById("dotsToggle");
const resetBtn = document.getElementById("resetBtn");
const recordBtn = document.getElementById("recordBtn");

// Renderer & Tracking state
const renderer = new HandMaskRenderer(stage);
const clutch = new TouchClutch();

const state = {
  running: false,
  sourceMode: "sim", // "camera" | "upload" | "sim"
  effectMode: 0, // 0: Inverted, 1: Thermal, 2: Glass, 3: Electric
  showDots: false,
  mirror: true,
  fit: "cover",
  pointerDrag: { active: false, x: 0.68, y: 0.52 },
};

let handLandmarker = null;
let activeStream = null;
let activeObjectUrl = null;
let lastVideoTime = -1;
let lastDetectTs = 0;
let lastCachedLandmarks = null;
let lastFrameTime = performance.now();
let fpsSmooth = 60;

// Recorder
let mediaRecorder = null;
let recordedChunks = [];

// Offscreen simulation studio canvas (960x540)
const demoCanvas = document.createElement("canvas");
demoCanvas.width = 960;
demoCanvas.height = 540;
const demoCtx = demoCanvas.getContext("2d");

function handleResize() {
  renderer.resize(window.innerWidth, window.innerHeight);
}
window.addEventListener("resize", handleResize);
handleResize();

function setStatus(label, dotState = "") {
  statusText.textContent = label;
  statusDot.className = "dot" + (dotState ? ` ${dotState}` : "");
}

function updateSourcePills(activeSource) {
  document.querySelectorAll("#sourceButtons .seg").forEach((b) => {
    b.classList.toggle("active", b.dataset.source === activeSource);
  });
}

function updateTriggerPills(mode) {
  document.querySelectorAll("#triggerButtons .seg").forEach((b) => {
    b.classList.toggle("active", b.dataset.trigger === mode);
  });
}

function updateEffectPills(modeIdx) {
  document.querySelectorAll("#effectButtons .seg").forEach((b) => {
    b.classList.toggle("active", Number(b.dataset.effect) === modeIdx);
  });
}

function cleanupMediaSource() {
  if (activeStream) {
    activeStream.getTracks().forEach((t) => t.stop());
    activeStream = null;
  }
  if (activeObjectUrl) {
    URL.revokeObjectURL(activeObjectUrl);
    activeObjectUrl = null;
  }
  sourceVideo.pause();
  sourceVideo.srcObject = null;
  sourceVideo.removeAttribute("src");
  lastVideoTime = -1;
  lastCachedLandmarks = null;
}

async function ensureHandLandmarker() {
  if (handLandmarker) return;
  setStatus("LOADING AI...");
  const vision = await FilesetResolver.forVisionTasks(WASM_URL);
  const baseOpts = {
    runningMode: "VIDEO",
    numHands: 2,
    minHandDetectionConfidence: 0.3,
    minHandPresenceConfidence: 0.25,
    minTrackingConfidence: 0.2,
  };
  try {
    handLandmarker = await HandLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: HAND_MODEL_URL, delegate: "GPU" },
      ...baseOpts,
    });
  } catch (gpuErr) {
    console.warn("GPU delegate failed, falling back to CPU:", gpuErr);
    handLandmarker = await HandLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: HAND_MODEL_URL, delegate: "CPU" },
      ...baseOpts,
    });
  }
}

async function startCamera() {
  errorNote.textContent = "";
  startCamBtn.disabled = true;
  startCamBtn.textContent = "Memuat AI & Kamera...";
  try {
    await ensureHandLandmarker();
    cleanupMediaSource();

    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 60 },
        facingMode: "user",
      },
      audio: false,
    });
    activeStream = stream;
    sourceVideo.loop = false;
    sourceVideo.srcObject = stream;
    await sourceVideo.play();

    state.sourceMode = "camera";
    state.mirror = true;
    state.fit = "cover";
    clutch.reset();
    updateSourcePills("camera");

    startOverlay.classList.add("hidden");
    setStatus("LIVE CAMERA", "live");
    ensureLoopRunning();
  } catch (err) {
    console.error(err);
    errorNote.textContent =
      "Kamera gagal diakses (" +
      (err.message || "permission denied") +
      "). Lu bisa pakai Upload Video atau Coba Simulasi.";
    setStatus("CAMERA ERROR");
  } finally {
    startCamBtn.disabled = false;
    startCamBtn.textContent = "Aktifkan Kamera";
  }
}

async function handleVideoFile(file) {
  if (!file) return;
  errorNote.textContent = "";
  try {
    await ensureHandLandmarker();
    cleanupMediaSource();

    activeObjectUrl = URL.createObjectURL(file);
    sourceVideo.src = activeObjectUrl;
    sourceVideo.loop = true;
    await sourceVideo.play();

    state.sourceMode = "upload";
    state.mirror = false;
    state.fit = "contain";
    clutch.setMode("auto");
    updateTriggerPills("auto");
    updateSourcePills("upload");

    startOverlay.classList.add("hidden");
    setStatus("VIDEO TRACKING", "live");
    ensureLoopRunning();
  } catch (err) {
    console.error(err);
    errorNote.textContent = "Gagal memutar video: " + (err.message || "unsupported format");
  }
}

function startSimulation() {
  cleanupMediaSource();
  state.sourceMode = "sim";
  state.mirror = false;
  state.fit = "cover";
  clutch.reset();
  updateSourcePills("sim");

  startOverlay.classList.add("hidden");
  setStatus("SIMULATION", "live");
  ensureLoopRunning();
}

function ensureLoopRunning() {
  if (!state.running) {
    state.running = true;
    lastFrameTime = performance.now();
    requestAnimationFrame(loop);
  }
}

// Smoothly interpolates values with cubic ease-in-out
function easeInOut(t) {
  const c = Math.max(0, Math.min(1, t));
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function buildSyntheticHand(wrist, palm, thumbTip, indexTip) {
  const pts = new Array(21);
  for (let i = 0; i < 21; i++) pts[i] = { x: palm.x, y: palm.y };
  pts[0] = wrist;
  pts[9] = palm;
  pts[4] = thumbTip;
  pts[8] = indexTip;
  // Curled other fingers for fist check to stay open
  pts[12] = { x: palm.x + (indexTip.x - palm.x) * 0.85, y: palm.y + 0.14 };
  pts[16] = { x: palm.x + (indexTip.x - palm.x) * 0.7, y: palm.y + 0.16 };
  pts[20] = { x: palm.x + (indexTip.x - palm.x) * 0.55, y: palm.y + 0.18 };
  return pts;
}

// Renders a realistic-toned dark studio portrait + animated hands onto demoCanvas
// cycling through: Touch-to-Activate -> Triangle -> Inverted Square -> Self-Intersecting Bowtie
function renderSimulationFrame(timeSec) {
  const w = demoCanvas.width;
  const h = demoCanvas.height;
  const g = demoCtx;

  // 1. Studio moody backdrop + soft portrait silhouette/face tones so inverted/thermal/glass pop cleanly
  const bg = g.createRadialGradient(w * 0.5, h * 0.42, 30, w * 0.5, h * 0.5, w * 0.62);
  bg.addColorStop(0, "#3b4259");
  bg.addColorStop(0.55, "#1b1f2d");
  bg.addColorStop(1, "#090b10");
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);

  // Subtle architectural studio light strip behind subject
  const lightGrad = g.createLinearGradient(w * 0.2, 0, w * 0.8, h);
  lightGrad.addColorStop(0, "rgba(120, 175, 255, 0.14)");
  lightGrad.addColorStop(0.5, "rgba(255, 160, 210, 0.08)");
  lightGrad.addColorStop(1, "rgba(40, 60, 120, 0.15)");
  g.fillStyle = lightGrad;
  g.fillRect(0, 0, w, h);

  // Stylized subject (shoulders + head with soft warm skin & rim lighting)
  g.save();
  // Shoulders
  const torsoGrad = g.createLinearGradient(w * 0.5, h * 0.55, w * 0.5, h);
  torsoGrad.addColorStop(0, "#232838");
  torsoGrad.addColorStop(1, "#0d1018");
  g.fillStyle = torsoGrad;
  g.beginPath();
  g.ellipse(w * 0.5, h * 0.96, 175, 155, 0, Math.PI, Math.PI * 2);
  g.fill();

  // Neck
  g.fillStyle = "#c9967e";
  g.fillRect(w * 0.5 - 26, h * 0.47, 52, 85);

  // Head
  const faceGrad = g.createRadialGradient(w * 0.48, h * 0.34, 12, w * 0.5, h * 0.36, 86);
  faceGrad.addColorStop(0, "#f2c6af");
  faceGrad.addColorStop(0.65, "#c68b72");
  faceGrad.addColorStop(1, "#5c3c34");
  g.fillStyle = faceGrad;
  g.beginPath();
  g.ellipse(w * 0.5, h * 0.36, 62, 78, 0, 0, Math.PI * 2);
  g.fill();

  // Hair / hood silhouette frame
  g.strokeStyle = "rgba(180, 210, 255, 0.35)";
  g.lineWidth = 3;
  g.beginPath();
  g.arc(w * 0.5, h * 0.35, 68, Math.PI * 1.08, Math.PI * 1.92);
  g.stroke();
  g.restore();

  // 2. Compute 4-phase animated hand poses in normalized [0..1] video UV space
  const cycleLen = 8.4;
  const phaseT = timeSec % cycleLen;

  let lThumb, lIndex, rIndex, rThumb;
  let lWrist, lPalm, rWrist, rPalm;

  if (state.pointerDrag.active) {
    // Interactive drag override: right hand follows pointer
    const rx = Math.max(0.45, Math.min(0.88, state.pointerDrag.x));
    const ry = Math.max(0.22, Math.min(0.78, state.pointerDrag.y));
    lThumb = { x: 0.36, y: 0.58 };
    lIndex = { x: 0.34, y: 0.33 };
    rIndex = { x: rx, y: ry - 0.12 };
    rThumb = { x: rx - 0.03, y: ry + 0.13 };
  } else if (phaseT < 1.4) {
    // Phase A: Hands meet at center (triggers Touch-to-Pull clutch!) -> brief pinch
    const t = easeInOut(phaseT / 1.4);
    lThumb = { x: lerp(0.42, 0.48, t), y: lerp(0.55, 0.50, t) };
    lIndex = { x: lerp(0.42, 0.48, t), y: lerp(0.47, 0.49, t) };
    rIndex = { x: lerp(0.58, 0.52, t), y: lerp(0.47, 0.49, t) };
    rThumb = { x: lerp(0.58, 0.52, t), y: lerp(0.55, 0.50, t) };
  } else if (phaseT < 3.4) {
    // Phase B: Left hand pinched, Right hand open L -> Sharp Triangle!
    const t = easeInOut((phaseT - 1.4) / 1.4);
    lThumb = { x: lerp(0.48, 0.32, t), y: lerp(0.50, 0.52, t) };
    lIndex = { x: lerp(0.48, 0.32, t), y: lerp(0.49, 0.51, t) };
    rIndex = { x: lerp(0.52, 0.69, t), y: lerp(0.49, 0.25, t) };
    rThumb = { x: lerp(0.52, 0.66, t), y: lerp(0.50, 0.62, t) };
  } else if (phaseT < 5.6) {
    // Phase C: Both hands open L -> Inverted Hand Square / Trapezoid framing face!
    const t = easeInOut(Math.min(1, (phaseT - 3.4) / 1.1));
    lThumb = { x: lerp(0.32, 0.36, t), y: lerp(0.52, 0.60, t) };
    lIndex = { x: lerp(0.32, 0.33, t), y: lerp(0.51, 0.26, t) };
    rIndex = { x: lerp(0.69, 0.67, t), y: lerp(0.25, 0.26, t) };
    rThumb = { x: lerp(0.66, 0.64, t), y: lerp(0.62, 0.60, t) };
  } else if (phaseT < 7.6) {
    // Phase D: Right hand twists upside down -> Self-Intersecting Hourglass / Bowtie!
    const t = easeInOut(Math.min(1, (phaseT - 5.6) / 1.1));
    lThumb = { x: 0.35, y: 0.60 };
    lIndex = { x: 0.33, y: 0.26 };
    rIndex = { x: lerp(0.67, 0.66, t), y: lerp(0.26, 0.61, t) };
    rThumb = { x: lerp(0.64, 0.67, t), y: lerp(0.60, 0.25, t) };
  } else {
    // Return smoothly toward center
    const t = easeInOut((phaseT - 7.6) / 0.8);
    lThumb = { x: lerp(0.35, 0.42, t), y: lerp(0.60, 0.55, t) };
    lIndex = { x: lerp(0.33, 0.42, t), y: lerp(0.26, 0.47, t) };
    rIndex = { x: lerp(0.66, 0.58, t), y: lerp(0.61, 0.47, t) };
    rThumb = { x: lerp(0.67, 0.58, t), y: lerp(0.25, 0.55, t) };
  }

  lWrist = { x: lThumb.x - 0.11, y: 0.78 };
  lPalm = { x: (lThumb.x + lIndex.x) * 0.5 - 0.04, y: (lThumb.y + lIndex.y) * 0.5 + 0.05 };
  rWrist = { x: rThumb.x + 0.11, y: 0.78 };
  rPalm = { x: (rThumb.x + rIndex.x) * 0.5 + 0.04, y: (rThumb.y + rIndex.y) * 0.5 + 0.05 };

  // Draw clean realistic-toned hands on demoCanvas
  const drawHand = (wrist, palm, thumb, index) => {
    g.save();
    g.lineCap = "round";
    g.lineJoin = "round";
    g.strokeStyle = "#d9a38b";
    g.shadowColor = "rgba(0,0,0,0.45)";
    g.shadowBlur = 12;

    // Forearm to palm
    g.lineWidth = 28;
    g.beginPath();
    g.moveTo(wrist.x * w, (wrist.y + 0.16) * h);
    g.lineTo(palm.x * w, palm.y * h);
    g.stroke();

    // Thumb & Index
    g.lineWidth = 15;
    g.beginPath();
    g.moveTo(palm.x * w, palm.y * h);
    g.lineTo(thumb.x * w, thumb.y * h);
    g.stroke();

    g.lineWidth = 14;
    g.beginPath();
    g.moveTo(palm.x * w, palm.y * h);
    g.lineTo(index.x * w, index.y * h);
    g.stroke();

    // Subtle palm highlight
    g.fillStyle = "#e6b49d";
    g.beginPath();
    g.arc(palm.x * w, palm.y * h, 18, 0, Math.PI * 2);
    g.fill();
    g.restore();
  };

  drawHand(lWrist, lPalm, lThumb, lIndex);
  drawHand(rWrist, rPalm, rThumb, rIndex);

  return [
    buildSyntheticHand(lWrist, lPalm, lThumb, lIndex),
    buildSyntheticHand(rWrist, rPalm, rThumb, rIndex),
  ];
}

function loop(now) {
  if (!state.running) return;
  requestAnimationFrame(loop);

  const dtMs = Math.max(1, now - lastFrameTime);
  lastFrameTime = now;
  fpsSmooth = fpsSmooth * 0.9 + (1000 / dtMs) * 0.1;
  fpsStat.textContent = `FPS: ${Math.round(fpsSmooth)}`;

  const timeSec = now * 0.001;
  let sourceEl = null;
  let srcW = 0;
  let srcH = 0;
  let landmarks = null;

  if (state.sourceMode === "sim") {
    landmarks = renderSimulationFrame(timeSec);
    sourceEl = demoCanvas;
    srcW = demoCanvas.width;
    srcH = demoCanvas.height;
  } else if (sourceVideo.readyState >= 2 && sourceVideo.videoWidth > 0) {
    sourceEl = sourceVideo;
    srcW = sourceVideo.videoWidth;
    srcH = sourceVideo.videoHeight;

    const shouldDetect =
      state.sourceMode === "camera"
        ? now - lastDetectTs >= 16
        : sourceVideo.currentTime !== lastVideoTime;

    if (shouldDetect && handLandmarker) {
      lastVideoTime = sourceVideo.currentTime;
      const ts = Math.max(lastDetectTs + 1, Math.floor(now));
      lastDetectTs = ts;
      try {
        const res = handLandmarker.detectForVideo(sourceVideo, ts);
        lastCachedLandmarks = res.landmarks || null;
      } catch (detErr) {
        console.warn("Hand detect error:", detErr);
      }
    }
    landmarks = lastCachedLandmarks;
  }

  const extracted = extractQuadPoints(landmarks, state.mirror);
  const clutchState = clutch.update(extracted, now);

  if (clutchState.switchEffect) {
    state.effectMode = (state.effectMode + 1) % 4;
    updateEffectPills(state.effectMode);
  }

  handsStat.textContent = `HANDS: ${landmarks ? landmarks.length : 0}`;
  clutchBadge.textContent = clutchState.active ? "ACTIVE" : "IDLE";
  clutchBadge.classList.toggle("active", clutchState.active);

  if (sourceEl) {
    renderer.render(sourceEl, srcW, srcH, {
      quad: clutchState.quad,
      opacity: clutchState.opacity,
      effectMode: state.effectMode,
      mirror: state.mirror,
      fit: state.fit,
      time: timeSec,
      showDots: state.showDots,
    });
  }
}

// --- Recording ---
function toggleRecording() {
  if (mediaRecorder && mediaRecorder.state === "recording") {
    mediaRecorder.stop();
    recordBtn.classList.remove("recording");
    recordBtn.textContent = "● Rec";
    setStatus(
      state.sourceMode === "camera"
        ? "LIVE CAMERA"
        : state.sourceMode === "upload"
          ? "VIDEO TRACKING"
          : "SIMULATION",
      "live"
    );
    return;
  }

  try {
    const stream = stage.captureStream(30);
    const mime = MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
      ? "video/webm;codecs=vp9"
      : "video/webm";
    mediaRecorder = new MediaRecorder(stream, { mimeType: mime });
    recordedChunks = [];
    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) recordedChunks.push(e.data);
    };
    mediaRecorder.onstop = () => {
      const blob = new Blob(recordedChunks, { type: "video/webm" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `invert-hand-mask-${Date.now()}.webm`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    };
    mediaRecorder.start();
    recordBtn.classList.add("recording");
    recordBtn.textContent = "■ Stop";
    setStatus("RECORDING", "rec");
  } catch (err) {
    console.error("Recording failed:", err);
  }
}

// --- Event Listeners ---
startCamBtn.addEventListener("click", startCamera);
uploadVideoBtn.addEventListener("click", () => videoUpload.click());
startDemoBtn.addEventListener("click", startSimulation);

videoUpload.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (file) handleVideoFile(file);
  videoUpload.value = "";
});

document.getElementById("effectButtons").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-effect]");
  if (!btn) return;
  state.effectMode = Number(btn.dataset.effect);
  updateEffectPills(state.effectMode);
});

document.getElementById("triggerButtons").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-trigger]");
  if (!btn) return;
  clutch.setMode(btn.dataset.trigger);
  updateTriggerPills(btn.dataset.trigger);
});

document.getElementById("sourceButtons").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-source]");
  if (!btn) return;
  const src = btn.dataset.source;
  if (src === "camera") startCamera();
  else if (src === "upload") videoUpload.click();
  else startSimulation();
});

function toggleCleanUi() {
  appEl.classList.toggle("ui-hidden");
}

dotsToggle.addEventListener("change", () => (state.showDots = dotsToggle.checked));
resetBtn.addEventListener("click", () => clutch.reset());
recordBtn.addEventListener("click", toggleRecording);
toggleHudBtn.addEventListener("click", toggleCleanUi);
stage.addEventListener("dblclick", toggleCleanUi);

// Interactive drag in Simulation Mode
stage.addEventListener("pointerdown", (e) => {
  if (state.sourceMode !== "sim") return;
  state.pointerDrag.active = true;
  state.pointerDrag.x = e.clientX / window.innerWidth;
  state.pointerDrag.y = e.clientY / window.innerHeight;
});
window.addEventListener("pointermove", (e) => {
  if (!state.pointerDrag.active) return;
  state.pointerDrag.x = e.clientX / window.innerWidth;
  state.pointerDrag.y = e.clientY / window.innerHeight;
});
window.addEventListener("pointerup", () => {
  state.pointerDrag.active = false;
});

window.addEventListener("keydown", (e) => {
  if (e.target.tagName === "INPUT") return;
  const k = e.key.toLowerCase();
  if (k >= "1" && k <= "4") {
    state.effectMode = Number(k) - 1;
    updateEffectPills(state.effectMode);
  } else if (k === "h") {
    toggleCleanUi();
  } else if (k === "r") {
    toggleRecording();
  } else if (e.code === "Space") {
    e.preventDefault();
    clutch.reset();
  }
});

setStatus("READY");
