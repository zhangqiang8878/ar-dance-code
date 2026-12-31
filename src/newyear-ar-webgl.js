import * as THREE from 'three';
import {
  VIDEO_URL,
  AUDIO_URL,
  getNewYearVideoElement,
  unlockWeixinVideo,
  attemptMutedPlay,
  openRearCamera,
} from './newyear-video-support.js';

const SUBJECT_HEIGHT = 1.62;

const camEl = document.getElementById('cam');
const fallbackStage = document.getElementById('fallback-stage');
const glHost = document.getElementById('gl');
const spinnerEl = document.getElementById('spinner');
const posterLoader = document.getElementById('poster-loader');
const posterStatus = document.getElementById('poster-status');
const btnTapPlay = document.getElementById('btn-tap-play');
const btnAudio = document.getElementById('btn-audio');
const btnCam = document.getElementById('btn-cam');
const btnReset = document.getElementById('btn-reset');
const btnXr = document.getElementById('btn-xr');
const hintEl = document.getElementById('hint');
const gestureTip = document.getElementById('gesture-tip');

const xrOverlay = document.getElementById('xr-overlay');
const xrStatus = document.getElementById('xr-status');
const btnXrExit = document.getElementById('btn-xr-exit');
const btnXrAudio = document.getElementById('btn-xr-audio');

const lowPower =
  (typeof navigator !== 'undefined' && navigator.deviceMemory <= 4) ||
  (typeof navigator !== 'undefined' && navigator.hardwareConcurrency <= 4);

let hintTimer = null;
function showHint(msg, ms = 2400) {
  if (!msg || !hintEl) return;
  hintEl.textContent = msg;
  hintEl.classList.add('show');
  clearTimeout(hintTimer);
  if (ms > 0) hintTimer = setTimeout(() => hintEl.classList.remove('show'), ms);
}

// ============================================================================
// 1. SBS Alpha-Split New Year Hologram Video & Shaders
// ============================================================================
const danceVideo = getNewYearVideoElement();

const videoTexture = new THREE.VideoTexture(danceVideo);
videoTexture.minFilter = THREE.LinearFilter;
videoTexture.magFilter = THREE.LinearFilter;
videoTexture.colorSpace = THREE.SRGBColorSpace;
videoTexture.generateMipmaps = false;

const VERT_SRC = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Main crisp hologram shader: keeps natural face/clothes & vivid fireworks/text,
// adds warm festive gold-cyan holographic edge rim, micro-scanlines & rising scan wave
const HOLO_SBS_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uVideoTex;
  uniform vec2 uTexelSize;
  uniform float uTime;
  varying vec2 vUv;

  float sampleAlpha(vec2 uv) {
    vec2 aUv = vec2(0.5 + clamp(uv.x, 0.003, 0.997) * 0.5, clamp(uv.y, 0.002, 0.998));
    vec3 c = texture2D(uVideoTex, aUv).rgb;
    return dot(c, vec3(0.299, 0.587, 0.114));
  }

  void main() {
    float u = clamp(vUv.x, 0.003, 0.997);
    vec2 rgbUv = vec2(u * 0.5, clamp(vUv.y, 0.002, 0.998));
    vec3 rgb = texture2D(uVideoTex, rgbUv).rgb;

    float a0 = sampleAlpha(vUv);
    float a1 = sampleAlpha(vUv + vec2(uTexelSize.x, 0.0));
    float a2 = sampleAlpha(vUv - vec2(uTexelSize.x, 0.0));
    float a3 = sampleAlpha(vUv + vec2(0.0, uTexelSize.y));
    float a4 = sampleAlpha(vUv - vec2(0.0, uTexelSize.y));
    float aAvg = (a0 * 2.6 + a1 + a2 + a3 + a4) / 6.6;

    float alpha = smoothstep(0.05, 0.93, aAvg);
    float borderX = smoothstep(0.0, 0.012, vUv.x) * smoothstep(1.0, 0.988, vUv.x);
    float borderTop = smoothstep(1.0, 0.988, vUv.y);
    alpha *= borderX * borderTop;
    if (alpha < 0.015) discard;

    // Holographic edge rim gradient: golden-crimson near feet/fireworks blending with cyan holo edge
    float o1 = sampleAlpha(vUv + vec2(0.008, 0.0));
    float o2 = sampleAlpha(vUv - vec2(0.008, 0.0));
    float o3 = sampleAlpha(vUv + vec2(0.0, 0.008));
    float o4 = sampleAlpha(vUv - vec2(0.0, 0.008));
    float aOuter = (o1 + o2 + o3 + o4) * 0.25;
    float rim = smoothstep(0.02, 0.42, aAvg - aOuter);

    vec3 goldHolo = vec3(1.0, 0.80, 0.32);
    vec3 cyanHolo = vec3(0.22, 0.90, 1.0);
    vec3 rimCol = mix(cyanHolo, goldHolo, smoothstep(0.15, 0.85, vUv.y));

    float scan = sin(vUv.y * 560.0 + uTime * 2.0);
    float sweepPos = fract(uTime * 0.16);
    float band = smoothstep(0.055, 0.0, abs(vUv.y - sweepPos));

    // Gently boost bright saturated fireworks & "新年快乐" banner glow
    float maxC = max(rgb.r, max(rgb.g, rgb.b));
    float minC = min(rgb.r, min(rgb.g, rgb.b));
    float chroma = maxC - minC;
    float sparkBoost = smoothstep(0.32, 0.78, chroma) * smoothstep(0.45, 0.9, maxC);

    vec3 col = rgb;
    col += rgb * sparkBoost * 0.16;
    col += rimCol * rim * 0.36;
    col += cyanHolo * scan * 0.015;
    col += mix(cyanHolo, goldHolo, 0.55) * band * 0.085;
    col *= 1.0 + band * 0.05;

    gl_FragColor = vec4(col, alpha);
  }
`;

// Volumetric rear depth-echo slice: creates unmistakable 3D holographic thickness on tilt/orbit
const DEPTH_ECHO_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uVideoTex;
  uniform float uTime;
  uniform vec3 uTint;
  uniform float uOpacity;
  varying vec2 vUv;

  float sampleAlpha(vec2 uv) {
    vec2 aUv = vec2(0.5 + clamp(uv.x, 0.003, 0.997) * 0.5, clamp(uv.y, 0.002, 0.998));
    return dot(texture2D(uVideoTex, aUv).rgb, vec3(0.299, 0.587, 0.114));
  }

  void main() {
    float a = sampleAlpha(vUv);
    if (a < 0.04) discard;
    float aOut = (
      sampleAlpha(vUv + vec2(0.014, 0.0)) +
      sampleAlpha(vUv - vec2(0.014, 0.0)) +
      sampleAlpha(vUv + vec2(0.0, 0.014)) +
      sampleAlpha(vUv - vec2(0.0, 0.014))
    ) * 0.25;
    float edge = smoothstep(0.01, 0.45, a - aOut);
    float scan = 0.65 + 0.35 * sin(vUv.y * 240.0 - uTime * 4.5);
    float intensity = (a * 0.26 + edge * 0.85) * scan;
    gl_FragColor = vec4(uTint, intensity * uOpacity);
  }
`;

const AURA_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uVideoTex;
  uniform float uTime;
  varying vec2 vUv;

  float sampleAlpha(vec2 uv) {
    vec2 aUv = vec2(0.5 + clamp(uv.x, 0.003, 0.997) * 0.5, clamp(uv.y, 0.002, 0.998));
    return dot(texture2D(uVideoTex, aUv).rgb, vec3(0.299, 0.587, 0.114));
  }

  void main() {
    float sum = sampleAlpha(vUv) * 1.4;
    for (int i = 0; i < 8; i++) {
      float ang = float(i) * 0.785398;
      vec2 dir = vec2(cos(ang), sin(ang) * 1.5);
      sum += sampleAlpha(vUv + dir * 0.019) * 0.75;
      sum += sampleAlpha(vUv + dir * 0.036) * 0.35;
    }
    float glow = smoothstep(0.05, 0.55, sum / 10.2);
    float shimmer = 0.82 + 0.18 * sin(uTime * 3.0 + vUv.y * 12.0);
    vec3 lowCol = vec3(0.12, 0.78, 1.0);
    vec3 highCol = vec3(1.0, 0.68, 0.24);
    vec3 col = mix(lowCol, highCol, smoothstep(0.18, 0.88, vUv.y));
    gl_FragColor = vec4(col, glow * 0.44 * shimmer);
  }
`;

// Festive 3D holographic projection pedestal on the ground plane y = 0
const FLOOR_HOLO_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  varying vec2 vUv;

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;
    float ang = atan(p.y, p.x);

    float core = exp(-r * 3.2) * 0.36;
    float ring1 = 1.0 - smoothstep(0.0, 0.018, abs(r - 0.34));
    float ring2 = 1.0 - smoothstep(0.0, 0.016, abs(r - 0.58));
    float ring3 = 1.0 - smoothstep(0.0, 0.014, abs(r - 0.80));
    float ring4 = 1.0 - smoothstep(0.0, 0.018, abs(r - 0.94));

    // Counter-rotating energy arcs
    float arcs1 = step(0.48, fract(ang / 6.2831853 * 8.0 + uTime * 0.08)) * ring2;
    float arcs2 = step(0.55, fract(ang / 6.2831853 * 16.0 - uTime * 0.13)) * ring3;
    float ticks = step(0.82, fract(ang / 6.2831853 * 48.0 + uTime * 0.02)) *
                  (1.0 - smoothstep(0.0, 0.045, abs(r - 0.88)));

    // Expanding festive pulse wave from center
    float waveR = fract(uTime * 0.35);
    float wave = (1.0 - smoothstep(0.0, 0.06, abs(r - waveR))) * (1.0 - waveR) * 0.45;

    float glow = core + ring1 * 0.35 + ring2 * 0.16 + ring3 * 0.18 + ring4 * 0.22 +
                 arcs1 * 0.45 + arcs2 * 0.42 + ticks * 0.32 + wave;

    vec3 gold = vec3(1.0, 0.78, 0.28);
    vec3 crimson = vec3(1.0, 0.32, 0.28);
    vec3 cyan = vec3(0.22, 0.90, 1.0);
    float mixWave = 0.5 + 0.5 * sin(ang * 3.0 + uTime * 1.4);
    vec3 col = mix(gold, crimson, mixWave * 0.45);
    col = mix(col, cyan, smoothstep(0.62, 0.95, r) * 0.55);

    float pulse = 0.88 + 0.12 * sin(uTime * 2.8);
    gl_FragColor = vec4(col, clamp(glow * pulse, 0.0, 1.0) * 0.92);
  }
`;

// Volumetric holographic light beam rising from the circular projector pedestal
const BEAM_CONE_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewPos = -mvPos.xyz;
    vNormalView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const BEAM_CONE_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    vec3 n = normalize(vNormalView);
    vec3 v = normalize(vViewPos);
    float fresnel = pow(1.0 - abs(dot(n, v)), 1.65);

    float verticalFade = smoothstep(0.0, 0.12, vUv.y) * (1.0 - smoothstep(0.25, 1.0, vUv.y));
    float rays = 0.65 + 0.35 * sin(vUv.x * 6.2831853 * 12.0 + uTime * 0.7);
    float riseRing = smoothstep(0.07, 0.0, abs(vUv.y - fract(uTime * 0.24)));

    float alpha = (fresnel * 0.20 * rays + riseRing * 0.16) * verticalFade;
    vec3 col = mix(vec3(1.0, 0.76, 0.30), vec3(0.24, 0.90, 1.0), vUv.y * 0.65 + 0.2);
    gl_FragColor = vec4(col, alpha);
  }
`;

const SHADOW_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uVideoTex;
  varying vec2 vUv;

  float sampleMask(vec2 uv) {
    if (uv.x < 0.01 || uv.x > 0.99 || uv.y < 0.01 || uv.y > 0.99) return 0.0;
    vec2 aUv = vec2(0.5 + uv.x * 0.5, uv.y);
    return dot(texture2D(uVideoTex, aUv).rgb, vec3(0.299, 0.587, 0.114));
  }

  void main() {
    vec2 p = vec2(vUv.x, 1.0 - vUv.y);
    p.x -= p.y * 0.12;
    float blur = mix(0.004, 0.022, p.y);
    float s = sampleMask(p) * 2.0;
    s += sampleMask(p + vec2(blur, 0.0)) + sampleMask(p - vec2(blur, 0.0));
    s += sampleMask(p + vec2(0.0, blur)) + sampleMask(p - vec2(0.0, blur));
    s /= 6.0;
    float fade = (1.0 - smoothstep(0.16, 0.92, p.y)) * smoothstep(0.0, 0.05, p.y);
    float alpha = smoothstep(0.08, 0.85, s) * fade * 0.30;
    if (alpha < 0.005) discard;
    gl_FragColor = vec4(0.02, 0.01, 0.04, alpha);
  }
`;

// ============================================================================
// 2. Build 3D Volumetric Holographic Scene
// ============================================================================
function createReliefGeometry(width, height, bulge = 0.068) {
  const geo = new THREE.PlaneGeometry(width, height, 24, 32);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const nx = x / (width * 0.5); // -1..1
    const ny = (y + height * 0.5) / height; // 0..1
    // Gentle cylindrical/ellipsoidal relief bulge forward in +Z so body has real 3D curvature
    const horiz = Math.cos(Math.min(1, Math.abs(nx)) * Math.PI * 0.5);
    const vert = Math.sin(Math.max(0, Math.min(1, ny)) * Math.PI);
    const z = bulge * Math.pow(horiz, 1.35) * Math.pow(vert, 0.72);
    pos.setZ(i, z);
  }
  geo.translate(0, height / 2, 0);
  geo.computeVertexNormals();
  return geo;
}

const scene = new THREE.Scene();
const w0 = window.innerWidth;
const h0 = window.innerHeight;
const camera = new THREE.PerspectiveCamera(48, w0 / h0, 0.05, 60);
camera.position.set(0, 0.16, 0);
camera.lookAt(0, -0.02, -2.5);

const renderer = new THREE.WebGLRenderer({
  alpha: true,
  antialias: !lowPower,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lowPower ? 1.35 : 2));
renderer.setSize(w0, h0);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.domElement.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;';
glHost.appendChild(renderer.domElement);

// Subtle lights for real 3D metallic rings & lucky floating crystals
const ambientLight = new THREE.AmbientLight(0xfff1d6, 0.9);
scene.add(ambientLight);
const keyLight = new THREE.DirectionalLight(0xffd782, 1.6);
keyLight.position.set(1.5, 3.0, 2.5);
scene.add(keyLight);
const rimLight = new THREE.PointLight(0x38e8ff, 1.4, 8);
rimLight.position.set(-1.6, 1.2, -1.6);
scene.add(rimLight);

const anchor = new THREE.Group();
scene.add(anchor);

const stagePivot = new THREE.Group();
anchor.add(stagePivot);

const initialAspect = 592 / 960;
const texelSize = { value: new THREE.Vector2(1 / 592, 1 / 960) };

// Main sculpted 3D relief video hologram mesh
const sbsMaterial = new THREE.ShaderMaterial({
  uniforms: {
    uVideoTex: { value: videoTexture },
    uTexelSize: texelSize,
    uTime: { value: 0 },
  },
  vertexShader: VERT_SRC,
  fragmentShader: HOLO_SBS_FRAG,
  transparent: true,
  side: THREE.DoubleSide,
  depthWrite: true,
});
const mainGeo = createReliefGeometry(SUBJECT_HEIGHT * initialAspect, SUBJECT_HEIGHT, 0.068);
const subjectMesh = new THREE.Mesh(mainGeo, sbsMaterial);
subjectMesh.renderOrder = 4;
stagePivot.add(subjectMesh);

// Rear 3D volumetric depth-echo layers (physically offset in -Z for stereoscopic depth!)
const depthEchoMat1 = new THREE.ShaderMaterial({
  uniforms: {
    uVideoTex: { value: videoTexture },
    uTime: { value: 0 },
    uTint: { value: new THREE.Color(0xffc857) },
    uOpacity: { value: 0.38 },
  },
  vertexShader: VERT_SRC,
  fragmentShader: DEPTH_ECHO_FRAG,
  transparent: true,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  side: THREE.DoubleSide,
});
const depthEcho1 = new THREE.Mesh(mainGeo.clone(), depthEchoMat1);
depthEcho1.position.z = -0.048;
depthEcho1.scale.set(1.018, 1.008, 1.0);
depthEcho1.renderOrder = 3;
stagePivot.add(depthEcho1);

const depthEchoMat2 = new THREE.ShaderMaterial({
  uniforms: {
    uVideoTex: { value: videoTexture },
    uTime: { value: 0 },
    uTint: { value: new THREE.Color(0x38e8ff) },
    uOpacity: { value: 0.28 },
  },
  vertexShader: VERT_SRC,
  fragmentShader: DEPTH_ECHO_FRAG,
  transparent: true,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  side: THREE.DoubleSide,
});
const depthEcho2 = new THREE.Mesh(mainGeo.clone(), depthEchoMat2);
depthEcho2.position.z = -0.098;
depthEcho2.scale.set(1.036, 1.016, 1.0);
depthEcho2.renderOrder = 2;
stagePivot.add(depthEcho2);

// Soft holographic outer aura behind the dancer
const auraMaterial = new THREE.ShaderMaterial({
  uniforms: {
    uVideoTex: { value: videoTexture },
    uTime: { value: 0 },
  },
  vertexShader: VERT_SRC,
  fragmentShader: AURA_FRAG,
  transparent: true,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  side: THREE.DoubleSide,
});
const auraMesh = new THREE.Mesh(mainGeo.clone(), auraMaterial);
auraMesh.position.z = -0.022;
auraMesh.renderOrder = 2;
stagePivot.add(auraMesh);

// 3D Holographic Projection Base on y = 0
const floorHoloMat = new THREE.ShaderMaterial({
  uniforms: { uTime: { value: 0 } },
  vertexShader: VERT_SRC,
  fragmentShader: FLOOR_HOLO_FRAG,
  transparent: true,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  side: THREE.DoubleSide,
});
const floorHolo = new THREE.Mesh(
  new THREE.CircleGeometry(SUBJECT_HEIGHT * 0.56, 64).rotateX(-Math.PI / 2),
  floorHoloMat
);
floorHolo.position.y = 0.002;
floorHolo.renderOrder = 0;
stagePivot.add(floorHolo);

// Real 3D pedestal torus rings (visible true 3D thickness!)
const goldRingMat = new THREE.MeshStandardMaterial({
  color: 0xffd166,
  emissive: 0xd97706,
  emissiveIntensity: 0.75,
  metalness: 0.75,
  roughness: 0.22,
  transparent: true,
  opacity: 0.85,
});
const cyanRingMat = new THREE.MeshStandardMaterial({
  color: 0x38e8ff,
  emissive: 0x0ea5e9,
  emissiveIntensity: 0.8,
  metalness: 0.65,
  roughness: 0.2,
  transparent: true,
  opacity: 0.72,
});

const baseTorus1 = new THREE.Mesh(new THREE.TorusGeometry(0.48, 0.0085, 14, 72).rotateX(Math.PI / 2), goldRingMat);
baseTorus1.position.y = 0.014;
stagePivot.add(baseTorus1);

const baseTorus2 = new THREE.Mesh(new THREE.TorusGeometry(0.66, 0.006, 12, 72).rotateX(Math.PI / 2), cyanRingMat);
baseTorus2.position.y = 0.028;
stagePivot.add(baseTorus2);

// Tilted 3D holographic orbital rings wrapping IN FRONT OF & BEHIND the dancer!
const orbitGroup1 = new THREE.Group();
orbitGroup1.position.y = 0.56;
orbitGroup1.rotation.set(0.24, 0, 0.18);
stagePivot.add(orbitGroup1);
const orbitRing1 = new THREE.Mesh(
  new THREE.TorusGeometry(0.58, 0.005, 12, 80).rotateX(Math.PI / 2),
  new THREE.MeshBasicMaterial({
    color: 0xffd166,
    transparent: true,
    opacity: 0.46,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  })
);
orbitRing1.renderOrder = 5;
orbitGroup1.add(orbitRing1);

const orbitGroup2 = new THREE.Group();
orbitGroup2.position.y = 1.02;
orbitGroup2.rotation.set(-0.22, 0, -0.20);
stagePivot.add(orbitGroup2);
const orbitRing2 = new THREE.Mesh(
  new THREE.TorusGeometry(0.52, 0.0045, 12, 80).rotateX(Math.PI / 2),
  new THREE.MeshBasicMaterial({
    color: 0x38e8ff,
    transparent: true,
    opacity: 0.38,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  })
);
orbitRing2.renderOrder = 5;
orbitGroup2.add(orbitRing2);

// Translucent 3D holographic projection beam rising from base
const beamConeMat = new THREE.ShaderMaterial({
  uniforms: { uTime: { value: 0 } },
  vertexShader: BEAM_CONE_VERT,
  fragmentShader: BEAM_CONE_FRAG,
  transparent: true,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  side: THREE.DoubleSide,
});
const beamCone = new THREE.Mesh(
  new THREE.CylinderGeometry(0.62, 0.46, SUBJECT_HEIGHT * 0.92, 48, 1, true).translate(0, SUBJECT_HEIGHT * 0.46, 0),
  beamConeMat
);
beamCone.renderOrder = 1;
stagePivot.add(beamCone);

// Live projected ground shadow
const shadowMesh = new THREE.Mesh(
  new THREE.PlaneGeometry(SUBJECT_HEIGHT * 0.72, SUBJECT_HEIGHT * 0.48).rotateX(-Math.PI / 2),
  new THREE.ShaderMaterial({
    uniforms: { uVideoTex: { value: videoTexture } },
    vertexShader: VERT_SRC,
    fragmentShader: SHADOW_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  })
);
shadowMesh.position.set(0, 0.004, -SUBJECT_HEIGHT * 0.22);
shadowMesh.renderOrder = 1;
stagePivot.add(shadowMesh);

// 3D Orbiting Lucky Golden/Crimson Spark Crystals (front & back depth occlusion!)
const crystalCount = 6;
const crystals = [];
const crystalGeo = new THREE.OctahedronGeometry(0.026, 0);
const crystalMats = [
  new THREE.MeshStandardMaterial({ color: 0xffd166, emissive: 0xf59e0b, emissiveIntensity: 0.95, metalness: 0.8, roughness: 0.15 }),
  new THREE.MeshStandardMaterial({ color: 0xff4d6d, emissive: 0xe11d48, emissiveIntensity: 0.9, metalness: 0.65, roughness: 0.2 }),
  new THREE.MeshStandardMaterial({ color: 0x38e8ff, emissive: 0x06b6d4, emissiveIntensity: 0.9, metalness: 0.7, roughness: 0.18 }),
];
for (let i = 0; i < crystalCount; i++) {
  const m = new THREE.Mesh(crystalGeo, crystalMats[i % crystalMats.length]);
  m.renderOrder = 5;
  stagePivot.add(m);
  crystals.push({
    mesh: m,
    angle: (i / crystalCount) * Math.PI * 2,
    radius: 0.56 + (i % 3) * 0.11,
    baseY: 0.28 + (i / crystalCount) * 1.15,
    speed: (i % 2 === 0 ? 1 : -1) * (0.42 + (i % 3) * 0.14),
    bobPhase: i * 1.1,
  });
}

// 3D Spiraling Festive Embers & Holographic Sparks (gold, crimson, cyan)
const PARTICLE_COUNT = lowPower ? 44 : 68;
const particlePositions = new Float32Array(PARTICLE_COUNT * 3);
const particleColors = new Float32Array(PARTICLE_COUNT * 3);
const particleSeeds = [];
const palette = [
  new THREE.Color(0xffd76a),
  new THREE.Color(0xff5e5b),
  new THREE.Color(0x52ecff),
  new THREE.Color(0xfff0b3),
];
for (let i = 0; i < PARTICLE_COUNT; i++) {
  particleSeeds.push({
    angle: (i / PARTICLE_COUNT) * Math.PI * 2 + (i % 7) * 0.19,
    radius: 0.28 + (((i * 37) % 100) / 100) * 0.56,
    phase: ((i * 53) % 100) / 100,
    speed: 0.08 + (((i * 29) % 100) / 100) * 0.15,
    swirl: (i % 2 === 0 ? 1 : -1) * (0.18 + (((i * 17) % 100) / 100) * 0.34),
  });
  const c = palette[i % palette.length];
  particleColors[i * 3] = c.r;
  particleColors[i * 3 + 1] = c.g;
  particleColors[i * 3 + 2] = c.b;
}

function createSparkTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.28, 'rgba(255,248,220,0.82)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const particleGeo = new THREE.BufferGeometry();
particleGeo.setAttribute('position', new THREE.BufferAttribute(particlePositions, 3));
particleGeo.setAttribute('color', new THREE.BufferAttribute(particleColors, 3));
const particleMat = new THREE.PointsMaterial({
  size: 0.032,
  sizeAttenuation: true,
  map: createSparkTexture(),
  vertexColors: true,
  transparent: true,
  opacity: 0.9,
  alphaTest: 0.02,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
});
const particles = new THREE.Points(particleGeo, particleMat);
particles.frustumCulled = false;
particles.renderOrder = 5;
stagePivot.add(particles);

function updateHoloEffects(t) {
  sbsMaterial.uniforms.uTime.value = t;
  depthEchoMat1.uniforms.uTime.value = t;
  depthEchoMat2.uniforms.uTime.value = t;
  auraMaterial.uniforms.uTime.value = t;
  floorHoloMat.uniforms.uTime.value = t;
  beamConeMat.uniforms.uTime.value = t;

  // Spin horizontal pedestal rings cleanly around Y so they stay flat on the floor plane
  baseTorus1.rotation.y = t * 0.35;
  baseTorus2.rotation.y = -t * 0.28;
  orbitGroup1.rotation.y = t * 0.42;
  orbitGroup1.rotation.x = 0.22 + Math.sin(t * 0.65) * 0.08;
  orbitGroup2.rotation.y = -t * 0.36;
  orbitGroup2.rotation.x = -0.20 + Math.cos(t * 0.55) * 0.08;

  for (const c of crystals) {
    const a = c.angle + t * c.speed;
    c.mesh.position.set(
      Math.cos(a) * c.radius,
      c.baseY + Math.sin(t * 1.9 + c.bobPhase) * 0.06,
      Math.sin(a) * c.radius * 0.72
    );
    c.mesh.rotation.y = t * 1.6 + c.bobPhase;
    c.mesh.rotation.x = t * 0.9;
  }

  const pos = particleGeo.attributes.position;
  for (let i = 0; i < PARTICLE_COUNT; i++) {
    const s = particleSeeds[i];
    const life = (s.phase + t * s.speed) % 1;
    const ang = s.angle + t * s.swirl;
    const rad = s.radius * (0.62 + 0.38 * (1 - life));
    pos.setXYZ(i, Math.cos(ang) * rad, 0.05 + life * (SUBJECT_HEIGHT * 1.04), Math.sin(ang) * rad * 0.78);
  }
  pos.needsUpdate = true;
}

function syncVideoAspect() {
  if (!danceVideo.videoWidth || !danceVideo.videoHeight) return;
  const singleW = danceVideo.videoWidth * 0.5;
  const singleH = danceVideo.videoHeight;
  const aspect = THREE.MathUtils.clamp(singleW / singleH, 0.38, 1.3);
  texelSize.value.set(1 / singleW, 1 / singleH);
  const nextGeo = createReliefGeometry(SUBJECT_HEIGHT * aspect, SUBJECT_HEIGHT, 0.068);
  for (const m of [subjectMesh, depthEcho1, depthEcho2, auraMesh]) {
    m.geometry.dispose();
    m.geometry = nextGeo.clone();
  }
  nextGeo.dispose();
}

function resizeAll() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.fov = w > h ? 46 : 52;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
}

// ============================================================================
// 3. Video Autoplay + Synced Original New Year Audio
// ============================================================================
const danceAudio = new Audio(AUDIO_URL);
danceAudio.preload = 'auto';
danceAudio.loop = true;
danceAudio.muted = true;
danceAudio.playsInline = true;
danceAudio.setAttribute('playsinline', '');

let videoLoaded = false;
let videoHasFrame = false;
let videoLoadFailed = false;
let audioUnlocked = false;
let videoLoadStartMs = Date.now();
let lastVideoUnlockAt = 0;

subjectMesh.visible = false;
depthEcho1.visible = false;
depthEcho2.visible = false;
auraMesh.visible = false;
shadowMesh.visible = false;

function updateAudioLabels() {
  const label = danceAudio.muted ? '🔇 开声' : '🔊 原声';
  if (btnAudio) btnAudio.textContent = label;
  if (btnXrAudio) btnXrAudio.textContent = label;
}

function syncAudioToVideo() {
  try {
    const dur = danceVideo.duration || danceAudio.duration || 10;
    danceAudio.currentTime = (danceVideo.currentTime || 0) % dur;
  } catch {}
}

function updateVideoDebug() {
  window.__NY_VIDEO_DEBUG__ = {
    renderPath: 'webgl2',
    url: danceVideo.currentSrc || danceVideo.src || VIDEO_URL,
    readyState: danceVideo.readyState,
    networkState: danceVideo.networkState,
    paused: danceVideo.paused,
    muted: danceVideo.muted,
    currentTime: Number((danceVideo.currentTime || 0).toFixed(2)),
    videoHasFrame,
    videoLoadFailed,
    waitedMs: Date.now() - videoLoadStartMs,
  };
}

function markFirstVideoFrame() {
  if (videoHasFrame) return;
  videoHasFrame = true;
  subjectMesh.visible = true;
  depthEcho1.visible = true;
  depthEcho2.visible = true;
  auraMesh.visible = true;
  shadowMesh.visible = true;
  if (spinnerEl) spinnerEl.classList.add('hide');
  if (posterLoader) posterLoader.classList.add('hide');
  updateVideoDebug();
  if (gestureTip) {
    gestureTip.classList.add('show');
    setTimeout(() => gestureTip.classList.remove('show'), 4500);
  }
}

function tryPlayVideoFromGesture() {
  danceVideo.muted = true;
  danceVideo.defaultMuted = true;
  danceVideo.setAttribute('muted', '');
  const p = danceVideo.play();
  if (p && typeof p.catch === 'function') p.catch(() => refreshPosterOverlay());
  if (Date.now() - lastVideoUnlockAt > 700) {
    lastVideoUnlockAt = Date.now();
    unlockWeixinVideo(danceVideo, () => {
      if (danceVideo.paused) attemptMutedPlay(danceVideo);
    });
  }
  if (audioUnlocked && !danceAudio.muted && danceAudio.paused) {
    syncAudioToVideo();
    danceAudio.play().catch(() => {});
  }
  refreshPosterOverlay();
}

async function ensureVideoPlaying() {
  if (videoLoadFailed) return;
  if (danceVideo.paused) {
    danceVideo.muted = true;
    danceVideo.setAttribute('muted', '');
    await attemptMutedPlay(danceVideo);
  }
  refreshPosterOverlay();
}

function refreshPosterOverlay() {
  updateVideoDebug();
  if (!posterLoader) return;
  if (videoHasFrame) {
    posterLoader.classList.add('hide');
    return;
  }
  posterLoader.classList.remove('hide');
  if (videoLoadFailed || danceVideo.error) {
    if (spinnerEl) spinnerEl.classList.add('hide');
    if (posterStatus) posterStatus.textContent = '视频加载失败 · 请轻点下方按钮重试';
    if (btnTapPlay) {
      btnTapPlay.textContent = '重新加载全息视频';
      btnTapPlay.classList.add('show');
    }
    return;
  }
  const waitedMs = Date.now() - videoLoadStartMs;
  if (!danceVideo.paused && danceVideo.readyState >= 2) {
    if (posterStatus) posterStatus.textContent = '全息首帧解码中…';
  } else if (danceVideo.readyState >= 2) {
    if (spinnerEl) spinnerEl.classList.add('hide');
    if (posterStatus) posterStatus.textContent = '全息祝福已就绪 · 轻点开启';
    if (btnTapPlay) {
      btnTapPlay.textContent = '▶ 开启 3D 全息新年祝福';
      btnTapPlay.classList.add('show');
    }
  } else if (waitedMs > 4500) {
    if (posterStatus) posterStatus.textContent = '正在缓冲高清全息视频 · 可轻点立即开启';
  } else {
    if (posterStatus) posterStatus.textContent = '正在开启相机与 3D 全息祝福…';
  }
}

function toggleAudio() {
  if (danceAudio.muted) {
    danceAudio.muted = false;
    audioUnlocked = true;
    syncAudioToVideo();
    danceAudio.play().catch(() => {
      danceAudio.muted = true;
      updateAudioLabels();
      showHint('音频播放受限，请再次轻点「开声」', 2200);
    });
  } else {
    danceAudio.muted = true;
    danceAudio.pause();
  }
  updateAudioLabels();
  showHint(danceAudio.muted ? '已静音' : '🎵 已开启新年祝福原声', 1600);
}

function loadDanceVideo() {
  videoLoadStartMs = Date.now();
  danceVideo.addEventListener('loadedmetadata', () => {
    syncVideoAspect();
    refreshPosterOverlay();
  });
  danceVideo.addEventListener('loadeddata', () => {
    videoLoaded = true;
    videoLoadFailed = false;
    syncVideoAspect();
    refreshPosterOverlay();
    ensureVideoPlaying();
  });
  danceVideo.addEventListener('error', () => {
    videoLoadFailed = true;
    if (spinnerEl) spinnerEl.classList.add('hide');
    refreshPosterOverlay();
  });
  for (const evt of ['playing', 'waiting', 'stalled', 'pause']) {
    danceVideo.addEventListener(evt, refreshPosterOverlay);
  }
  danceVideo.addEventListener('timeupdate', () => {
    if (danceVideo.currentTime > 0 && danceVideo.readyState >= 2) {
      videoLoaded = true;
      markFirstVideoFrame();
    }
  });
  if (typeof danceVideo.requestVideoFrameCallback === 'function') {
    const onFrame = () => {
      videoLoaded = true;
      markFirstVideoFrame();
      if (!videoHasFrame) danceVideo.requestVideoFrameCallback(onFrame);
    };
    danceVideo.requestVideoFrameCallback(onFrame);
  }
  document.addEventListener('WeixinJSBridgeReady', () => {
    unlockWeixinVideo(danceVideo, () => ensureVideoPlaying());
    ensureVideoPlaying();
    startCamera();
  }, false);

  danceVideo.src = VIDEO_URL;
  danceVideo.load();
  refreshPosterOverlay();
  ensureVideoPlaying();
}

// ============================================================================
// 4. Live Rear Camera Activation
// ============================================================================
let cameraActive = false;
let cameraStarting = false;
let cameraStream = null;

async function startCamera() {
  if (cameraActive || cameraStarting) return;
  cameraStarting = true;
  const res = await openRearCamera(camEl);
  cameraStarting = false;
  if (res.ok) {
    cameraActive = true;
    cameraStream = res.stream;
    camEl.classList.add('live');
    if (fallbackStage) fallbackStage.classList.remove('show');
    if (btnCam) btnCam.classList.add('hidden');
  } else {
    cameraActive = false;
    if (fallbackStage) fallbackStage.classList.add('show');
    if (btnCam) btnCam.classList.remove('hidden');
    showHint(res.reason, 2800);
  }
}

function stopCamera() {
  if (cameraStream) {
    for (const t of cameraStream.getTracks()) t.stop();
    cameraStream = null;
  }
  camEl.srcObject = null;
  camEl.classList.remove('live');
  cameraActive = false;
}

// ============================================================================
// 5. 3D Parallax (Gyroscope + Smooth Touch Orbit / Pinch Zoom / Pan)
// ============================================================================
let userYaw = 0;
let userPitch = 0.08;
let targetYaw = 0;
let targetPitch = 0.08;
let userScale = 1.0;
let targetScale = 1.0;
let panX = 0;
let panY = 0;
let targetPanX = 0;
let targetPanY = 0;

let gyroEnabled = false;
let gyroBaseGamma = null;
let gyroBaseBeta = null;
let gyroYawOffset = 0;
let gyroPitchOffset = 0;

function onDeviceOrientation(e) {
  if (typeof e.gamma !== 'number' || typeof e.beta !== 'number') return;
  gyroEnabled = true;
  if (gyroBaseGamma === null) {
    gyroBaseGamma = e.gamma;
    gyroBaseBeta = e.beta;
  }
  const dg = THREE.MathUtils.clamp(e.gamma - gyroBaseGamma, -35, 35);
  const db = THREE.MathUtils.clamp(e.beta - gyroBaseBeta, -28, 28);
  gyroYawOffset = THREE.MathUtils.degToRad(dg) * 0.55;
  gyroPitchOffset = THREE.MathUtils.degToRad(db) * 0.25;
}

function tryEnableGyroFromGesture() {
  if (gyroEnabled) return;
  try {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      DeviceOrientationEvent.requestPermission()
        .then((state) => {
          if (state === 'granted') {
            window.addEventListener('deviceorientation', onDeviceOrientation, true);
          }
        })
        .catch(() => {});
    }
  } catch {}
}

if (typeof window !== 'undefined' && typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission !== 'function') {
  window.addEventListener('deviceorientation', onDeviceOrientation, true);
}

function resetView() {
  targetYaw = 0;
  targetPitch = 0.08;
  targetScale = 1.0;
  targetPanX = 0;
  targetPanY = 0;
  gyroBaseGamma = null;
  gyroBaseBeta = null;
  showHint('已复位 3D 全息视角', 1400);
}

// ============================================================================
// 6. Optional Native WebXR SLAM (when browser supports immersive-ar)
// ============================================================================
let xrSession = null;
async function checkWebXR() {
  if (!navigator.xr || !btnXr) return;
  try {
    const ok = await navigator.xr.isSessionSupported('immersive-ar');
    if (ok) btnXr.classList.remove('hidden');
  } catch {}
}

async function enterWebXR() {
  if (!navigator.xr || xrSession) return;
  try {
    stopCamera();
    const session = await navigator.xr.requestSession('immersive-ar', {
      optionalFeatures: ['dom-overlay', 'local-floor'],
      domOverlay: xrOverlay ? { root: xrOverlay } : undefined,
    });
    xrSession = session;
    renderer.xr.enabled = true;
    renderer.xr.setReferenceSpaceType('local');
    await renderer.xr.setSession(session);
    if (xrOverlay) xrOverlay.classList.add('active');
    if (xrStatus) xrStatus.textContent = '3D 全息祝福已悬浮在实景空间中';
    anchor.position.set(0, -0.75, -1.8);
    anchor.scale.setScalar(0.85);
    stagePivot.rotation.set(0, 0, 0);

    session.addEventListener('end', () => {
      xrSession = null;
      renderer.xr.enabled = false;
      renderer.setAnimationLoop(null);
      if (xrOverlay) xrOverlay.classList.remove('active');
      startCamera();
      requestAnimationFrame(animate);
    });

    renderer.setAnimationLoop((time) => {
      updateHoloEffects(time * 0.001);
      if (videoLoaded && danceVideo.readyState >= 2) {
        videoTexture.needsUpdate = true;
        markFirstVideoFrame();
      }
      renderer.render(scene, camera);
    });
  } catch (err) {
    xrSession = null;
    renderer.xr.enabled = false;
    if (xrOverlay) xrOverlay.classList.remove('active');
    showHint('当前环境不支持 WebXR，已保持实景相机模式', 2600);
    startCamera();
  }
}

// ============================================================================
// 7. Touch & Mouse Gestures
// ============================================================================
function bindGestures() {
  const stage = document.getElementById('stage');
  const pointers = new Map();
  let lastSingle = null;
  let lastPinchDist = null;
  let lastPinchCenter = null;
  let lastTapAt = 0;

  document.addEventListener('touchstart', () => {
    tryEnableGyroFromGesture();
    if (!videoHasFrame || danceVideo.paused) tryPlayVideoFromGesture();
  }, { passive: true, capture: true });

  stage.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button') || e.target.closest('#poster-loader')) return;
    tryEnableGyroFromGesture();
    tryPlayVideoFromGesture();
    if (!cameraActive && !cameraStarting) startCamera();
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      lastSingle = { x: e.clientX, y: e.clientY };
      lastPinchDist = null;
      lastPinchCenter = null;
      const now = Date.now();
      if (now - lastTapAt < 300) {
        resetView();
        lastTapAt = 0;
      } else {
        lastTapAt = now;
      }
    } else if (pointers.size === 2) {
      const [a, b] = Array.from(pointers.values());
      lastPinchDist = Math.hypot(a.x - b.x, a.y - b.y);
      lastPinchCenter = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
      lastSingle = null;
    }
  });

  stage.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId) || xrSession) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1 && lastSingle) {
      const dx = e.clientX - lastSingle.x;
      const dy = e.clientY - lastSingle.y;
      lastSingle = { x: e.clientX, y: e.clientY };
      targetYaw = THREE.MathUtils.clamp(targetYaw + dx * 0.0095, -1.08, 1.08);
      targetPitch = THREE.MathUtils.clamp(targetPitch + dy * 0.0045, -0.22, 0.34);
    } else if (pointers.size === 2) {
      const [a, b] = Array.from(pointers.values());
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const center = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
      if (lastPinchDist && dist > 10) {
        targetScale = THREE.MathUtils.clamp(targetScale * (dist / lastPinchDist), 0.45, 2.15);
      }
      if (lastPinchCenter) {
        targetPanX = THREE.MathUtils.clamp(targetPanX + (center.x - lastPinchCenter.x) / window.innerWidth * 2.2, -0.9, 0.9);
        targetPanY = THREE.MathUtils.clamp(targetPanY - (center.y - lastPinchCenter.y) / window.innerHeight * 2.0, -0.65, 0.65);
      }
      lastPinchDist = dist;
      lastPinchCenter = center;
    }
  });

  const onUp = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size === 1) {
      lastSingle = { ...Array.from(pointers.values())[0] };
      lastPinchDist = null;
      lastPinchCenter = null;
    } else {
      lastSingle = null;
      lastPinchDist = null;
      lastPinchCenter = null;
    }
  };
  stage.addEventListener('pointerup', onUp);
  stage.addEventListener('pointercancel', onUp);

  // Desktop mouse wheel zoom support
  stage.addEventListener('wheel', (e) => {
    if (xrSession) return;
    targetScale = THREE.MathUtils.clamp(targetScale * (e.deltaY > 0 ? 0.93 : 1.07), 0.45, 2.15);
  }, { passive: true });

  if (btnAudio) btnAudio.addEventListener('click', (e) => { e.stopPropagation(); toggleAudio(); });
  if (btnXrAudio) btnXrAudio.addEventListener('click', (e) => { e.stopPropagation(); toggleAudio(); });
  if (btnCam) btnCam.addEventListener('click', (e) => { e.stopPropagation(); startCamera(); });
  if (btnReset) btnReset.addEventListener('click', (e) => { e.stopPropagation(); resetView(); });
  if (btnXr) btnXr.addEventListener('click', (e) => { e.stopPropagation(); enterWebXR(); });
  if (btnXrExit) btnXrExit.addEventListener('click', (e) => { e.stopPropagation(); xrSession && xrSession.end(); });

  const onPosterTap = (e) => {
    e.stopPropagation();
    tryEnableGyroFromGesture();
    if (videoLoadFailed) {
      videoLoadFailed = false;
      danceVideo.src = VIDEO_URL + '&r=' + Date.now();
      danceVideo.load();
    }
    tryPlayVideoFromGesture();
    if (!cameraActive) startCamera();
  };
  if (btnTapPlay) btnTapPlay.addEventListener('click', onPosterTap);
  if (posterLoader) posterLoader.addEventListener('click', onPosterTap);
}

// ============================================================================
// 8. Main Animation Loop
// ============================================================================
const clock = new THREE.Clock();

function animate() {
  if (xrSession) return;
  requestAnimationFrame(animate);

  const elapsed = clock.getElapsedTime();
  updateHoloEffects(elapsed);

  if (videoLoaded && danceVideo.readyState >= 2 && !danceVideo.paused) {
    videoTexture.needsUpdate = true;
    markFirstVideoFrame();
  }

  // Smoothly interpolate user orbit + live gyroscope parallax + subtle living 3D idle sway
  const idleSwayYaw = Math.sin(elapsed * 0.72) * 0.085;
  const idleSwayPitch = Math.cos(elapsed * 0.55) * 0.022;
  userYaw += (targetYaw - userYaw) * 0.14;
  userPitch += (targetPitch - userPitch) * 0.14;
  userScale += (targetScale - userScale) * 0.16;
  panX += (targetPanX - panX) * 0.16;
  panY += (targetPanY - panY) * 0.16;

  const isLandscape = window.innerWidth > window.innerHeight;
  const baseZ = isLandscape ? -2.35 : -2.55;
  const baseY = isLandscape ? -0.82 : -0.86;
  anchor.position.set(panX, baseY + panY, baseZ);
  anchor.scale.setScalar(userScale);

  stagePivot.rotation.y = THREE.MathUtils.clamp(userYaw + gyroYawOffset + idleSwayYaw, -1.25, 1.25);
  stagePivot.rotation.x = THREE.MathUtils.clamp(userPitch + gyroPitchOffset + idleSwayPitch, -0.25, 0.42);

  renderer.render(scene, camera);
}

// Boot immediately: open camera + load SBS holographic video
window.addEventListener('resize', resizeAll);
resizeAll();
updateAudioLabels();
bindGestures();
loadDanceVideo();
startCamera();
checkWebXR();
requestAnimationFrame(animate);

// Watchdog: keep trying muted inline play in WeChat until first frame appears
const watchdog = setInterval(() => {
  if (videoHasFrame) {
    clearInterval(watchdog);
    return;
  }
  refreshPosterOverlay();
  if (danceVideo.readyState >= 2 && danceVideo.paused) {
    ensureVideoPlaying();
  }
}, 1200);
