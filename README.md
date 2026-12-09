# INVERT // Hand Mask Studio

Real-time **60 FPS** WebGL GLSL + MediaPipe Hand Tracking studio that recreates the viral **Inverted Hand Square / Manual Hand Tracking** effect automatically in the browser — no manual CapCut/Alight Motion keyframes required.

Pin a dynamic 4-point live video shader mask directly to your **Left Thumb, Left Index, Right Index, and Right Thumb** fingertips. Stretch your hands to form a **Triangle**, **Square/Trapezoid**, or twist one hand upside-down to automatically form a **Self-Intersecting Hourglass (Bowtie)**.

---

## Features

- **4 Real-Time WebGL Shader Effects** (strictly masked inside the 4-fingertip polygon):
  1. **Inverted** — Negative color inversion with blue-violet tint & soft rim glow (*Inverted Hand Square*).
  2. **Thermal** — Vivid neon iridescent heatmap mapped from live video luminance.
  3. **Glass** — Translucent refractive glass with 9-tap frosted blur, chromatic dispersion, sheen, and bevel edge.
  4. **Electric** — High-contrast solarized magenta/white glitch with crackling electric border.
- **Natural Dynamic Geometry (Even-Odd Polygon Fill):**
  - Pinch one hand + open the other in an L-shape → **Sharp Triangle**
  - Open both hands in L-shapes → **Square / Trapezoid**
  - Twist one hand upside-down → **Self-Intersecting Bowtie / Hourglass**
- **Smart 2-Hand Gestures:**
  - **Touch-to-Pull Clutch:** Screen stays 100% clean (`IDLE`) until you bring both hands together / touch fingertips, then pulls open seamlessly.
  - **2-Hand Touch = Auto Switch Effect:** Bring both hands together while active to automatically cycle through `Inverted → Thermal → Glass → Electric`.
  - **One-Euro Smoothing:** Smooth, jitter-free tracking with fast motion response and dropout grace window.
- **3 Input Sources:**
  - **Live Webcam** (mirrored, `cover` framing)
  - **Upload Video** (`.mp4` / `.mov` / `.webm`, auto-tracking in `contain` framing)
  - **Simulation Mode** (test all 4 effects without a camera)
- **Clean Recording:** Hide all UI controls (`H` or double-click) and record directly to `.webm` (`R`).

---

## Quick Start (Clone & Run)

No `npm install` or build step required — pure ES Modules + WebGL + MediaPipe CDN.

### 1. Clone the repository
```bash
git clone https://github.com/DevisRoomi/inverted-hand-mask.git
cd inverted-hand-mask
```

### 2. Run a local server
Webcams and ES Modules require running from `localhost` (not `file://`):

- **Option A — Python (Recommended):**
  ```bash
  python -m http.server 8765
  ```
- **Option B — Node.js:**
  ```bash
  npx serve -l 8765 .
  ```
- **Option C — Windows Shortcut:**
  Double-click `start.bat` to start the local server and open the browser automatically.

### 3. Open in browser
Go to **[http://localhost:8765](http://localhost:8765)** and click **Aktifkan Kamera**, **Upload Video**, or **Coba Simulasi**.

---

## Controls & Shortcuts

| Shortcut / Action | Function |
|---|---|
| `1` – `4` | Switch shader effect (`Inverted`, `Thermal`, `Glass`, `Electric`) |
| **Touch 2 hands together** | Activate mask (in `Touch-to-Pull` mode) / cycle to next effect when active |
| **Both fists (>0.6s)** or `Space` | Reset / deactivate mask back to `IDLE` |
| `H` or **Double-click video** | Hide / show all UI controls for a clean fullscreen view |
| `R` | Start / stop recording canvas to `.webm` |

> **Tip for best tracking:** Good front lighting (or facing your monitor light) reduces webcam motion blur and keeps 2-hand tracking rock-solid during fast rotations. For maximum sharpness, you can also film a clip on your phone and load it via **Upload Video**.

---

## Project Structure

```text
inverted-hand-mask/
├── index.html      # Main studio layout, HUD & control dock
├── styles.css      # Dark frosted-glass styling & clean fullscreen toggle
├── filters.js      # One-Euro Filter, deterministic L/R hand sorting & TouchClutch
├── renderer.js     # WebGL GLSL fragment shader (even-odd quad test + 4 effects)
├── app.js          # MediaPipe HandLandmarker, webcam/upload/sim controller & recorder
├── start.bat       # Windows one-click local server launcher
└── README.md
```

## Tech Stack

- **Tracking:** `@mediapipe/tasks-vision` (`HandLandmarker`, GPU delegate with automatic CPU fallback)
- **Rendering:** Vanilla **WebGL + GLSL ES 1.00** custom fragment shader
- **Recording:** Browser native `HTMLCanvasElement.captureStream()` + `MediaRecorder`
