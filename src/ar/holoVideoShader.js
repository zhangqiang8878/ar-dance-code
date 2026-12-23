import * as THREE from 'three';

const VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/**
 * High-precision WebGL fragment shader supporting:
 *   mode 0: YCbCr Green Screen Chroma-Key + Despill
 *   mode 1: YCbCr Blue Screen Chroma-Key + Despill
 *   mode 2: Luma Black-Background Key (ideal for dark-stage AI dance videos)
 *   mode 3: Side-by-Side Alpha Split Video (Left=RGB, Right=Alpha matte)
 *   mode 4: On-Device AI Neural Person Segmentation Mask (uAiMask)
 * Plus optional soft bottom portal fade & volumetric holographic scanline rim FX.
 */
const FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform sampler2D uVideoTex;
  uniform sampler2D uAiMask;
  uniform int uKeyMode;          // 0=green, 1=blue, 2=black, 3=alphaSplit, 4=aiMask
  uniform vec3 uKeyColor;        // Auto-calibrated or default chroma RGB
  uniform float uSimilarity;     // Key distance threshold (0.05..0.75)
  uniform float uSmoothness;     // Feather width (0.01..0.35)
  uniform float uSpill;          // Despill strength (0..1)
  uniform float uBottomFade;     // Soft bottom fade (0=full-body grounded, 0.16=waist-up portal)
  uniform float uHoloStyle;      // 0=photorealistic, 1=sci-fi hologram aura
  uniform float uTime;
  uniform float uBeatPulse;

  varying vec2 vUv;

  vec2 rgbToCbCr(vec3 c) {
    float cb = -0.168736 * c.r - 0.331264 * c.g + 0.5 * c.b;
    float cr =  0.5 * c.r - 0.418688 * c.g - 0.081312 * c.b;
    return vec2(cb, cr);
  }

  float calcLuma(vec3 c) {
    return dot(c, vec3(0.299, 0.587, 0.114));
  }

  void main() {
    vec2 sampleUv = vUv;
    if (uKeyMode == 3) {
      // Side-by-Side Alpha Split: left half is RGB color, right half is grayscale Alpha
      sampleUv = vec2(vUv.x * 0.5, vUv.y);
    }

    vec4 texel = texture2D(uVideoTex, sampleUv);
    vec3 rgb = texel.rgb;
    float alpha = 1.0;

    if (uKeyMode == 0 || uKeyMode == 1) {
      // YCbCr chroma distance — robust against uneven studio green/blue lighting & folds
      vec2 keyCbCr = rgbToCbCr(uKeyColor);
      vec2 pixCbCr = rgbToCbCr(rgb);
      float dist = distance(pixCbCr, keyCbCr);

      // Extra chroma dominance check protects neutral skin/white clothes
      float dom = (uKeyMode == 0)
        ? (rgb.g - max(rgb.r, rgb.b))
        : (rgb.b - max(rgb.r, rgb.g));

      float matte = smoothstep(uSimilarity, uSimilarity + max(0.01, uSmoothness), dist);
      // If pixel clearly lacks green/blue dominance, keep it opaque
      float domMask = smoothstep(0.02, 0.14, dom);
      alpha = mix(1.0, matte, domMask);

      // Despill removes green/blue bounce light on hair edges and shoulders
      float spillFactor = (1.0 - smoothstep(uSimilarity, uSimilarity + uSmoothness * 2.2 + 0.06, dist)) * uSpill;
      if (uKeyMode == 0) {
        float rbAvg = (rgb.r + rgb.b) * 0.5;
        float clampedG = min(rgb.g, max(rgb.r, rgb.b) * 0.94 + rbAvg * 0.06);
        rgb.g = mix(rgb.g, clampedG, clamp(spillFactor + domMask * 0.45 * uSpill, 0.0, 1.0));
      } else {
        float rgAvg = (rgb.r + rgb.g) * 0.5;
        float clampedB = min(rgb.b, max(rgb.r, rgb.g) * 0.94 + rgAvg * 0.06);
        rgb.b = mix(rgb.b, clampedB, clamp(spillFactor + domMask * 0.45 * uSpill, 0.0, 1.0));
      }
    } else if (uKeyMode == 2) {
      // Luma black-background removal (great for AI dance clips on black stage)
      float luma = calcLuma(rgb);
      alpha = smoothstep(uSimilarity * 0.55, uSimilarity * 0.55 + max(0.02, uSmoothness * 0.8), luma);
    } else if (uKeyMode == 3) {
      // Side-by-side alpha matte
      vec2 maskUv = vec2(0.5 + vUv.x * 0.5, vUv.y);
      alpha = calcLuma(texture2D(uVideoTex, maskUv).rgb);
    } else if (uKeyMode == 4) {
      // Real-time on-device AI neural portrait segmentation mask (stored in red/alpha channel)
      // Sample 5-tap cross filter for silky smooth hair & shoulder edges
      vec2 px = vec2(1.0 / 256.0);
      float m0 = texture2D(uAiMask, vUv).r;
      float m1 = texture2D(uAiMask, vUv + vec2(px.x, 0.0)).r;
      float m2 = texture2D(uAiMask, vUv - vec2(px.x, 0.0)).r;
      float m3 = texture2D(uAiMask, vUv + vec2(0.0, px.y)).r;
      float m4 = texture2D(uAiMask, vUv - vec2(0.0, px.y)).r;
      float mAvg = (m0 * 2.0 + m1 + m2 + m3 + m4) / 6.0;
      float th = clamp(uSimilarity, 0.15, 0.85);
      alpha = smoothstep(th - uSmoothness * 0.5, th + uSmoothness * 0.5 + 0.02, mAvg);
    }

    // Subtle edge mask on outer 1.5% border to prevent texture wrap lines
    float borderX = smoothstep(0.0, 0.015, vUv.x) * smoothstep(1.0, 0.985, vUv.x);
    float borderTop = smoothstep(1.0, 0.985, vUv.y);
    alpha *= borderX * borderTop;

    // Optional soft portal fade at bottom edge (blends waist-up clips smoothly into AR floor ring)
    if (uBottomFade > 0.005) {
      float bottomMask = smoothstep(0.0, uBottomFade, vUv.y);
      alpha *= bottomMask;
      // Add subtle holographic glow near portal emergence edge
      float portalEdge = (1.0 - bottomMask) * smoothstep(0.0, uBottomFade * 0.45, vUv.y);
      rgb += vec3(0.18, 0.82, 1.0) * portalEdge * 0.35;
    }

    if (alpha < 0.015) discard;

    // Optional futuristic holographic projection style
    if (uHoloStyle > 0.01) {
      float scanline = 0.92 + 0.08 * sin(vUv.y * 280.0 - uTime * 9.0);
      float sweep = exp(-pow(fract(vUv.y - uTime * 0.28) - 0.5, 2.0) * 85.0);
      float edgeGlow = (1.0 - smoothstep(0.15, 0.88, alpha));
      vec3 holoTint = mix(rgb, vec3(0.24, 0.92, 1.0) * (calcLuma(rgb) * 1.15 + 0.15), 0.38);
      vec3 styled = holoTint * scanline + vec3(0.22, 0.9, 1.0) * (edgeGlow * 0.75 + sweep * (0.18 + uBeatPulse * 0.25));
      rgb = mix(rgb, styled, uHoloStyle);
      alpha *= mix(1.0, 0.92, uHoloStyle);
    }

    gl_FragColor = vec4(rgb, alpha);
  }
`;

/**
 * Creates a reusable Three.js ShaderMaterial for WebGL Alpha / Chroma-Key / AI-Matte
 * Holographic Real-Person AR video rendering.
 */
export function createHoloVideoMaterial(videoTexture, aiMaskTexture) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uVideoTex: { value: videoTexture },
      uAiMask: { value: aiMaskTexture },
      uKeyMode: { value: 0 }, // 0=green screen default
      uKeyColor: { value: new THREE.Color(0.26, 0.96, 0.08) },
      uSimilarity: { value: 0.36 },
      uSmoothness: { value: 0.11 },
      uSpill: { value: 0.72 },
      uBottomFade: { value: 0.16 }, // Soft fade for waist-up demo; user can set 0 for full-body
      uHoloStyle: { value: 0.0 },   // 0 = natural real-person, 1 = sci-fi hologram
      uTime: { value: 0 },
      uBeatPulse: { value: 0 },
    },
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

/**
 * Creates a soft ground-contact holographic shadow + rising volumetric beam cone
 * underneath the real-person video plane so it feels truly 3D-grounded in the room.
 */
export function createHoloBaseFX({ radius = 0.64 } = {}) {
  const group = new THREE.Group();

  // Soft contact shadow oval right under performer's feet/base
  const shCanvas = document.createElement('canvas');
  shCanvas.width = 128;
  shCanvas.height = 128;
  const ctx = shCanvas.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
  g.addColorStop(0, 'rgba(0, 0, 0, 0.45)');
  g.addColorStop(0.55, 'rgba(0, 0, 0, 0.2)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const shTex = new THREE.CanvasTexture(shCanvas);

  const shadowMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(radius * 2.1, radius * 1.4),
    new THREE.MeshBasicMaterial({
      map: shTex,
      transparent: true,
      depthWrite: false,
    })
  );
  shadowMesh.rotation.x = -Math.PI / 2;
  shadowMesh.position.y = 0.002;
  group.add(shadowMesh);

  // Subtle volumetric hologram light cone rising from stage ring (visible when Holo FX is on)
  const coneGeo = new THREE.CylinderGeometry(radius * 0.95, radius * 0.58, 1.35, 36, 1, true);
  const coneMat = new THREE.ShaderMaterial({
    uniforms: {
      uColorA: { value: new THREE.Color(0x38e8ff) },
      uColorB: { value: new THREE.Color(0xff4fd8) },
      uIntensity: { value: 0.22 },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision mediump float;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      uniform float uIntensity;
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        float fadeY = pow(1.0 - vUv.y, 1.8) * smoothstep(0.0, 0.08, vUv.y);
        float streaks = 0.72 + 0.28 * sin(vUv.x * 36.0 + uTime * 2.4);
        vec3 col = mix(uColorA, uColorB, 0.5 + 0.5 * sin(vUv.x * 6.283 + uTime));
        gl_FragColor = vec4(col, fadeY * streaks * uIntensity);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  const beamCone = new THREE.Mesh(coneGeo, coneMat);
  beamCone.position.y = 0.675;
  group.add(beamCone);

  return {
    group,
    setBeamVisible(visible, intensity = 0.22) {
      beamCone.visible = visible;
      coneMat.uniforms.uIntensity.value = intensity;
    },
    update(dt, beatPulse = 0) {
      coneMat.uniforms.uTime.value += dt;
      if (beamCone.visible) {
        coneMat.uniforms.uIntensity.value = 0.16 + beatPulse * 0.14;
      }
    },
    dispose() {
      shTex.dispose();
      shadowMesh.geometry.dispose();
      shadowMesh.material.dispose();
      coneGeo.dispose();
      coneMat.dispose();
    },
  };
}
