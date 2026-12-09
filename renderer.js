// 60 FPS WebGL GLSL Fragment Shader Engine for Live 4-Point Finger Masking

const VERT_SRC = `
attribute vec2 aPos;
varying vec2 vUv;

void main() {
  // Top-down UV coordinates [0..1] matching MediaPipe & video orientation
  vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAG_SRC = `
precision highp float;

varying vec2 vUv;

uniform sampler2D uVideo;
uniform vec2 uUvScale;
uniform float uMirror;
uniform float uVideoAspect;

uniform vec2 uP0;
uniform vec2 uP1;
uniform vec2 uP2;
uniform vec2 uP3;

uniform float uMaskOpacity;
uniform int uEffectMode;
uniform float uTime;
uniform float uShowDots;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

bool crosses(vec2 p, vec2 a, vec2 b) {
  bool cond = (a.y > p.y) != (b.y > p.y);
  if (!cond) return false;
  float denom = b.y - a.y;
  float safeDenom = abs(denom) < 1e-6 ? 1e-6 : denom;
  float xInt = a.x + (p.y - a.y) * (b.x - a.x) / safeDenom;
  return p.x < xInt;
}

float sdSegmentAspect(vec2 p, vec2 a, vec2 b, float aspect) {
  vec2 pa = vec2((p.x - a.x) * aspect, p.y - a.y);
  vec2 ba = vec2((b.x - a.x) * aspect, b.y - a.y);
  float denom = dot(ba, ba);
  float h = denom < 1e-7 ? 0.0 : clamp(dot(pa, ba) / denom, 0.0, 1.0);
  return length(pa - ba * h);
}

vec3 thermalPalette(float t) {
  vec3 c0 = vec3(0.11, 0.04, 0.36); // deep indigo
  vec3 c1 = vec3(0.05, 0.45, 0.98); // electric blue
  vec3 c2 = vec3(0.04, 0.94, 0.86); // neon cyan
  vec3 c3 = vec3(0.85, 1.00, 0.05); // neon yellow-green
  vec3 c4 = vec3(1.00, 0.45, 0.08); // hot orange
  vec3 c5 = vec3(0.98, 0.14, 0.62); // iridescent magenta

  if (t < 0.2) return mix(c0, c1, t / 0.2);
  if (t < 0.4) return mix(c1, c2, (t - 0.2) / 0.2);
  if (t < 0.62) return mix(c2, c3, (t - 0.4) / 0.22);
  if (t < 0.82) return mix(c3, c4, (t - 0.62) / 0.2);
  return mix(c4, c5, (t - 0.82) / 0.18);
}

void main() {
  // Map screen UV to raw video UV (handling cover/contain & optional mirror)
  vec2 vidUv = (vUv - 0.5) * uUvScale + 0.5;
  if (uMirror > 0.5) {
    vidUv.x = 1.0 - vidUv.x;
  }

  // Letterbox / pillarbox bars in contain mode
  if (vidUv.x < 0.0 || vidUv.x > 1.0 || vidUv.y < 0.0 || vidUv.y > 1.0) {
    gl_FragColor = vec4(0.02, 0.024, 0.035, 1.0);
    return;
  }

  vec3 baseCol = texture2D(uVideo, vidUv).rgb;
  vec3 outCol = baseCol;

  if (uMaskOpacity > 0.003) {
    // Even-odd polygon test (unrolled for GLSL ES 1.00 compatibility)
    // Naturally supports triangles, quads, and self-intersecting bowtie/hourglass!
    bool inside = false;
    if (crosses(vidUv, uP0, uP1)) inside = !inside;
    if (crosses(vidUv, uP1, uP2)) inside = !inside;
    if (crosses(vidUv, uP2, uP3)) inside = !inside;
    if (crosses(vidUv, uP3, uP0)) inside = !inside;

    float d0 = sdSegmentAspect(vidUv, uP0, uP1, uVideoAspect);
    float d1 = sdSegmentAspect(vidUv, uP1, uP2, uVideoAspect);
    float d2 = sdSegmentAspect(vidUv, uP2, uP3, uVideoAspect);
    float d3 = sdSegmentAspect(vidUv, uP3, uP0, uVideoAspect);
    float dEdge = min(min(d0, d1), min(d2, d3));

    float sdf = inside ? -dEdge : dEdge;
    float mask = smoothstep(0.0022, -0.0022, sdf) * uMaskOpacity;

    if (mask > 0.001 || dEdge < 0.028) {
      vec3 fxCol = baseCol;

      if (uEffectMode == 0) {
        // 0: Inverted Hand Square (Negative + Blue-Violet Tint + Crisp Rim)
        vec3 inv = 1.0 - baseCol;
        inv = clamp((inv - 0.5) * 1.25 + 0.5, 0.0, 1.0);
        vec3 violetWash = vec3(0.42, 0.34, 0.98);
        fxCol = mix(inv, inv * 0.68 + violetWash * 0.44, 0.52);
        // Subtle inner glass reflection sweep
        float sweep = 0.07 * sin((vidUv.x * 1.4 + vidUv.y) * 9.0 + uTime * 1.8);
        fxCol += vec3(0.08, 0.06, 0.16) * max(0.0, sweep * 8.0);
        float rim = exp(-dEdge * 175.0) * 0.72 * uMaskOpacity;
        outCol = mix(baseCol, fxCol, mask) + vec3(0.76, 0.68, 1.0) * rim;
      } else if (uEffectMode == 1) {
        // 1: Thermal Iridescent (Vivid neon thermal gradient mapped from luminance)
        float lum = dot(baseCol, vec3(0.299, 0.587, 0.114));
        float shifted = fract(lum * 1.35 + (vidUv.x * 0.25 + vidUv.y * 0.15) + uTime * 0.08);
        fxCol = thermalPalette(shifted);
        // Contrast pop
        fxCol = clamp((fxCol - 0.5) * 1.15 + 0.5, 0.0, 1.0);
        float rim = exp(-dEdge * 210.0) * 0.85 * uMaskOpacity;
        outCol = mix(baseCol, fxCol, mask) + vec3(0.95, 1.0, 0.45) * rim;
      } else if (uEffectMode == 2) {
        // 2: Transparent Glass (Inward refraction + 9-tap frosted blur + chromatic dispersion + bevel)
        vec2 center = (uP0 + uP1 + uP2 + uP3) * 0.25;
        vec2 toCenter = center - vidUv;
        vec2 refrUv = clamp(vidUv + toCenter * 0.14, 0.001, 0.999);
        vec2 disp = toCenter * 0.025;

        // 9-tap soft frosted blur
        vec2 texel = vec2(0.0028, 0.0028 * uVideoAspect);
        vec3 blur = vec3(0.0);
        blur += texture2D(uVideo, clamp(refrUv + vec2(-texel.x, -texel.y), 0.001, 0.999)).rgb;
        blur += texture2D(uVideo, clamp(refrUv + vec2(0.0, -texel.y), 0.001, 0.999)).rgb;
        blur += texture2D(uVideo, clamp(refrUv + vec2(texel.x, -texel.y), 0.001, 0.999)).rgb;
        blur += texture2D(uVideo, clamp(refrUv + vec2(-texel.x, 0.0), 0.001, 0.999)).rgb;
        blur += texture2D(uVideo, refrUv).rgb;
        blur += texture2D(uVideo, clamp(refrUv + vec2(texel.x, 0.0), 0.001, 0.999)).rgb;
        blur += texture2D(uVideo, clamp(refrUv + vec2(-texel.x, texel.y), 0.001, 0.999)).rgb;
        blur += texture2D(uVideo, clamp(refrUv + vec2(0.0, texel.y), 0.001, 0.999)).rgb;
        blur += texture2D(uVideo, clamp(refrUv + vec2(texel.x, texel.y), 0.001, 0.999)).rgb;
        blur /= 9.0;

        // Subtle chromatic dispersion
        float rCh = texture2D(uVideo, clamp(refrUv + disp, 0.001, 0.999)).r;
        float bCh = texture2D(uVideo, clamp(refrUv - disp, 0.001, 0.999)).b;
        vec3 glassCol = mix(blur, vec3(rCh, blur.g, bCh), 0.55);

        // Cool glass tint + diagonal specular sheen
        float sheen = smoothstep(0.65, 1.0, sin((vidUv.x * 1.6 - vidUv.y * 1.1) * 4.5 + uTime * 0.7));
        glassCol = glassCol * vec3(0.92, 0.97, 1.06) + vec3(0.06, 0.09, 0.14);
        glassCol += vec3(0.24, 0.28, 0.34) * sheen;

        float bevel = exp(-dEdge * 280.0) * 0.92 * uMaskOpacity;
        float innerHighlight = smoothstep(0.012, 0.0, dEdge) * 0.22 * mask;
        outCol = mix(baseCol, glassCol + innerHighlight, mask) + vec3(0.92, 0.97, 1.0) * bevel;
      } else {
        // 3: Electric Solarize Glitch (High-contrast pink-white solarize + jagged electric border)
        float band = floor(vidUv.y * 42.0 + uTime * 14.0);
        float glitchJitter = (hash12(vec2(band, floor(uTime * 22.0))) - 0.5) * 0.018;
        vec2 gUv = clamp(vidUv + vec2(glitchJitter, 0.0), 0.001, 0.999);

        float rS = texture2D(uVideo, clamp(gUv + vec2(0.008, 0.0), 0.001, 0.999)).r;
        float gS = texture2D(uVideo, gUv).g;
        float bS = texture2D(uVideo, clamp(gUv - vec2(0.008, 0.0), 0.001, 0.999)).b;
        vec3 srcG = vec3(rS, gS, bS);

        // Solarize curve
        vec3 sol = 1.0 - abs(srcG * 2.0 - 1.0);
        float lum = dot(sol, vec3(0.299, 0.587, 0.114));
        fxCol = mix(vec3(0.98, 0.18, 0.62), vec3(1.0, 0.96, 0.99), smoothstep(0.28, 0.72, lum));
        fxCol = mix(fxCol, sol * vec3(1.15, 0.55, 0.95), 0.35);

        // Jagged electric outline noise around polygon perimeter
        float segNoise = hash12(vec2(floor(vidUv.x * 90.0 + uTime * 28.0), floor(vidUv.y * 90.0 - uTime * 24.0)));
        float electricDist = abs(dEdge - segNoise * 0.007);
        float electricRim = exp(-electricDist * 340.0) * 1.15 * uMaskOpacity;
        outCol = mix(baseCol, fxCol, mask) + vec3(1.0, 0.88, 0.98) * electricRim;
      }
    }
  }

  // Optional minimal fingertip sensor dots (OFF by default)
  if (uShowDots > 0.5) {
    float dotDist = min(
      min(
        length(vec2((vidUv.x - uP0.x) * uVideoAspect, vidUv.y - uP0.y)),
        length(vec2((vidUv.x - uP1.x) * uVideoAspect, vidUv.y - uP1.y))
      ),
      min(
        length(vec2((vidUv.x - uP2.x) * uVideoAspect, vidUv.y - uP2.y)),
        length(vec2((vidUv.x - uP3.x) * uVideoAspect, vidUv.y - uP3.y))
      )
    );
    float dotAlpha = smoothstep(0.011, 0.006, dotDist);
    outCol = mix(outCol, vec3(1.0), dotAlpha * 0.88);
  }

  gl_FragColor = vec4(clamp(outCol, 0.0, 1.0), 1.0);
}
`;

function compileShader(gl, type, src) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`WebGL shader compile error: ${info}`);
  }
  return shader;
}

export class HandMaskRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext("webgl", {
      alpha: false,
      antialias: true,
      powerPreference: "high-performance",
      preserveDrawingBuffer: false,
    });
    if (!gl) {
      throw new Error("WebGL is not supported in this browser.");
    }
    this.gl = gl;

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`WebGL program link error: ${gl.getProgramInfoLog(program)}`);
    }
    this.program = program;
    gl.useProgram(program);

    // Full-screen triangle strip quad
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW
    );
    const loc = gl.getAttribLocation(program, "aPos");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    // Video texture
    this.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    this.uniforms = {
      uVideo: gl.getUniformLocation(program, "uVideo"),
      uUvScale: gl.getUniformLocation(program, "uUvScale"),
      uMirror: gl.getUniformLocation(program, "uMirror"),
      uVideoAspect: gl.getUniformLocation(program, "uVideoAspect"),
      uP0: gl.getUniformLocation(program, "uP0"),
      uP1: gl.getUniformLocation(program, "uP1"),
      uP2: gl.getUniformLocation(program, "uP2"),
      uP3: gl.getUniformLocation(program, "uP3"),
      uMaskOpacity: gl.getUniformLocation(program, "uMaskOpacity"),
      uEffectMode: gl.getUniformLocation(program, "uEffectMode"),
      uTime: gl.getUniformLocation(program, "uTime"),
      uShowDots: gl.getUniformLocation(program, "uShowDots"),
    };

    gl.uniform1i(this.uniforms.uVideo, 0);
  }

  resize(cssWidth, cssHeight) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.floor(cssWidth * dpr));
    this.canvas.height = Math.max(1, Math.floor(cssHeight * dpr));
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
  }

  render(sourceElement, sourceWidth, sourceHeight, opts) {
    const gl = this.gl;
    if (!sourceElement || sourceWidth <= 0 || sourceHeight <= 0) return;

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sourceElement);

    const canvasAspect = this.canvas.width / Math.max(1, this.canvas.height);
    const videoAspect = sourceWidth / Math.max(1, sourceHeight);

    let scaleX = 1.0;
    let scaleY = 1.0;
    if (opts.fit === "contain") {
      if (canvasAspect > videoAspect) {
        scaleX = canvasAspect / videoAspect;
      } else {
        scaleY = videoAspect / canvasAspect;
      }
    } else {
      // cover
      if (canvasAspect > videoAspect) {
        scaleY = videoAspect / canvasAspect;
      } else {
        scaleX = canvasAspect / videoAspect;
      }
    }

    const q = opts.quad;
    gl.uniform2f(this.uniforms.uUvScale, scaleX, scaleY);
    gl.uniform1f(this.uniforms.uMirror, opts.mirror ? 1.0 : 0.0);
    gl.uniform1f(this.uniforms.uVideoAspect, videoAspect);
    gl.uniform2f(this.uniforms.uP0, q[0].x, q[0].y);
    gl.uniform2f(this.uniforms.uP1, q[1].x, q[1].y);
    gl.uniform2f(this.uniforms.uP2, q[2].x, q[2].y);
    gl.uniform2f(this.uniforms.uP3, q[3].x, q[3].y);
    gl.uniform1f(this.uniforms.uMaskOpacity, opts.opacity);
    gl.uniform1i(this.uniforms.uEffectMode, opts.effectMode);
    gl.uniform1f(this.uniforms.uTime, opts.time);
    gl.uniform1f(this.uniforms.uShowDots, opts.showDots ? 1.0 : 0.0);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}
