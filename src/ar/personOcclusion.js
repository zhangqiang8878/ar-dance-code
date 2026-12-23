import * as THREE from 'three';
import { AiPersonMatte } from './aiPersonMatte.js';

// Optional foreground effect. All segmented people are treated as foreground.
// Sample a small viewport-aligned copy so the mask matches object-fit: cover.
export class PersonOcclusion {
  constructor(scene) {
    this.matte = new AiPersonMatte();
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.last = 0;
    const material = new THREE.ShaderMaterial({
      uniforms: { mask: { value: this.matte.texture } },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.ZeroFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: `
        varying vec2 coords;
        void main() {
          coords = uv;
          gl_Position = vec4(position.xy, 0., 1.);
        }`,
      fragmentShader: `
        varying vec2 coords;
        uniform sampler2D mask;
        void main() {
          float alpha = smoothstep(.35, .75, texture2D(mask, coords).r);
          gl_FragColor = vec4(0., 0., 0., alpha);
        }`,
    });
    this.layer = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
    this.layer.frustumCulled = false;
    this.layer.renderOrder = 10000;
    this.layer.visible = false;
    scene.add(this.layer);
  }

  reset() {
    this.layer.visible = false;
    this.matte.resetTemporalBuffer();
  }

  update(video, aspect, mirror) {
    if (video.readyState < 2 || !video.videoWidth || !this.matte.ready) return;
    const now = performance.now();
    if (now - this.last < 85) return;
    this.last = now;
    const w = Math.round(320 * Math.min(1, aspect));
    const h = Math.round(320 * Math.min(1, 1 / aspect));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.reset();
    }
    const scale = Math.max(w / video.videoWidth, h / video.videoHeight);
    const dw = video.videoWidth * scale, dh = video.videoHeight * scale;
    this.ctx.setTransform(mirror ? -1 : 1, 0, 0, 1, mirror ? w : 0, 0);
    this.ctx.drawImage(video, (w - dw) / 2, (h - dh) / 2, dw, dh);
    this.matte.update(this.canvas, video.currentTime);
    this.layer.material.uniforms.mask.value = this.matte.texture;
    this.layer.visible = !!this.matte.prevAlpha;
  }
}
