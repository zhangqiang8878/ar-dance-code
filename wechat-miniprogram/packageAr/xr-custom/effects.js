// Registers custom xr-frame geometry and SBS alpha-split hologram video Effect.
// Uses official xrFrameSystem.registerGeometry / registerEffect / scene.createEffect APIs.
const xrFrameSystem = wx.getXrFrameSystem();
const ROOT = typeof globalThis !== 'undefined' ? globalThis : this;

const SBS_VERT = `#version 100
uniform highp mat4 u_view;
uniform highp mat4 u_projection;
uniform highp mat4 u_world;

attribute vec3 a_position;
attribute highp vec2 a_texCoord;

varying highp vec2 v_UV;

void main()
{
  v_UV = a_texCoord;
  vec4 worldPosition = u_world * vec4(a_position, 1.0);
  gl_Position = u_projection * u_view * worldPosition;
}`;

const SBS_FRAG = `#version 100
precision highp float;
precision highp int;
varying highp vec2 v_UV;

uniform sampler2D u_videoMap;

float sampleAlpha(vec2 uv) {
  vec2 aUv = vec2(0.5 + clamp(uv.x, 0.003, 0.997) * 0.5, clamp(uv.y, 0.002, 0.998));
  vec3 c = texture2D(u_videoMap, aUv).rgb;
  return dot(c, vec3(0.299, 0.587, 0.114));
}

void main()
{
  float u = clamp(v_UV.x, 0.003, 0.997);
  float v = clamp(v_UV.y, 0.002, 0.998);
  vec2 rgbUv = vec2(u * 0.5, v);
  vec3 rgb = texture2D(u_videoMap, rgbUv).rgb;

  vec2 texel = vec2(1.0 / 560.0, 1.0 / 864.0);
  float a0 = sampleAlpha(v_UV);
  float a1 = sampleAlpha(v_UV + vec2(texel.x, 0.0));
  float a2 = sampleAlpha(v_UV - vec2(texel.x, 0.0));
  float a3 = sampleAlpha(v_UV + vec2(0.0, texel.y));
  float a4 = sampleAlpha(v_UV - vec2(0.0, texel.y));
  float aAvg = (a0 * 2.5 + a1 + a2 + a3 + a4) / 6.5;

  float alpha = smoothstep(0.06, 0.94, aAvg);
  float borderX = smoothstep(0.0, 0.012, v_UV.x) * smoothstep(1.0, 0.988, v_UV.x);
  float borderTop = smoothstep(1.0, 0.988, v);
  alpha *= borderX * borderTop;
  if (alpha < 0.015) discard;

  gl_FragData[0] = vec4(rgb, alpha);
}`;

function createWeiRingGeometry(scene) {
  const N = 48;
  const rInner = 0.43;
  const rOuter = 0.5;
  const verts = [];
  const indices = [];

  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    // inner vertex
    verts.push(ca * rInner, 0, sa * rInner, 0, 1, 0, (ca * rInner + 1) * 0.5, (sa * rInner + 1) * 0.5);
    // outer vertex
    verts.push(ca * rOuter, 0, sa * rOuter, 0, 1, 0, (ca * rOuter + 1) * 0.5, (sa * rOuter + 1) * 0.5);
  }
  for (let i = 0; i < N; i++) {
    const ni = (i + 1) % N;
    const i0 = i * 2;
    const o0 = i * 2 + 1;
    const i1 = ni * 2;
    const o1 = ni * 2 + 1;
    indices.push(i0, o0, i1, i1, o0, o1);
  }

  const vl = scene.createVertexLayout({
    attributes: [
      { name: 'a_position', format: xrFrameSystem.EVertexFormat.FLOAT3, offset: 0, usage: xrFrameSystem.EVertexLayoutUsage.POSITION },
      { name: 'a_normal', format: xrFrameSystem.EVertexFormat.FLOAT3, offset: 12, usage: xrFrameSystem.EVertexLayoutUsage.NORMAL },
      { name: 'a_texCoord', format: xrFrameSystem.EVertexFormat.FLOAT2, offset: 24, usage: xrFrameSystem.EVertexLayoutUsage.UV0 },
    ],
    stride: 32,
  });
  const vb = new Float32Array(verts);
  const ib = new Uint16Array(indices);
  const geo = scene.createGeometry(vl, vb, ib);
  geo.setBoundBall(new xrFrameSystem.Vector3(), 1);
  geo.addSubMesh(ib.length, 0, 0);
  return geo;
}

function registerWeiXrAssets() {
  if (ROOT.__WEI_XR_ASSETS_REGISTERED__) return;
  ROOT.__WEI_XR_ASSETS_REGISTERED__ = true;

  xrFrameSystem.registerGeometry('weiRing', createWeiRingGeometry);

  xrFrameSystem.registerEffect('wei-sbs-holo', (scene) => scene.createEffect({
    name: 'wei-sbs-holo',
    images: [
      {
        key: 'u_videoMap',
        default: 'white',
        macro: 'WX_USE_VIDEOMAP',
      },
    ],
    defaultRenderQueue: 3000,
    passes: [
      {
        lightMode: 'ForwardBase',
        renderStates: {
          cullOn: false,
          blendOn: true,
          blendSrc: xrFrameSystem.EBlendFactor.SRC_ALPHA,
          blendDst: xrFrameSystem.EBlendFactor.ONE_MINUS_SRC_ALPHA,
          depthWrite: false,
          depthTestOn: true,
        },
        useMaterialRenderStates: true,
        shaders: [0, 1],
      },
    ],
    shaders: [SBS_VERT, SBS_FRAG],
  }));
}

module.exports = {
  registerWeiXrAssets,
  SBS_VERT,
  SBS_FRAG,
};
