let modelViewerLoaded = false;

export class NativeArEngine {
  constructor({ container }) {
    this.container = container;
    this.isActive = false;
    this.viewerEl = null;
    this.currentUrl = './models/dancer.glb';
    this.isDefaultModel = true;
  }

  async activate(modelUrl, isDefaultModel = true) {
    this.currentUrl = modelUrl || this.currentUrl;
    this.isDefaultModel = isDefaultModel;
    this.isActive = true;
    this.container.classList.add('active');

    if (!modelViewerLoaded) {
      await import('@google/model-viewer');
      modelViewerLoaded = true;
    }

    if (!this.viewerEl) {
      this._buildViewer();
    } else {
      this._syncModel();
    }
  }

  deactivate() {
    this.isActive = false;
    this.container.classList.remove('active');
    if (this.viewerEl && typeof this.viewerEl.pause === 'function') {
      try {
        this.viewerEl.pause();
      } catch {}
    }
  }

  setModel(modelUrl, isDefaultModel = false) {
    this.currentUrl = modelUrl;
    this.isDefaultModel = isDefaultModel;
    if (this.viewerEl) {
      this._syncModel();
    }
  }

  setAnimationName(clipName) {
    if (!this.viewerEl) return;
    if (clipName) {
      this.viewerEl.setAttribute('animation-name', clipName);
    } else {
      this.viewerEl.removeAttribute('animation-name');
    }
    try {
      this.viewerEl.play?.();
    } catch {}
  }

  _syncModel() {
    if (!this.viewerEl) return;
    this.viewerEl.setAttribute('src', this.currentUrl);
    if (this.isDefaultModel) {
      this.viewerEl.setAttribute('animation-name', 'SambaDance');
    } else {
      this.viewerEl.removeAttribute('animation-name');
    }
    try {
      this.viewerEl.play?.();
    } catch {}
  }

  _buildViewer() {
    const isWeChat = /MicroMessenger/i.test(navigator.userAgent || '');

    this.container.innerHTML = `
      <div class="native-ar-wrap">
        ${
          isWeChat
            ? `<div class="wechat-tip">
                <span>💡 微信内置浏览器暂不支持系统原生空间 AR：可点右上角「在浏览器打开」，或直接切回「实景AR / 卡片追踪」在微信内立即体验！</span>
              </div>`
            : ''
        }
        <model-viewer
          id="native-model-viewer"
          src="${this.currentUrl}"
          ${this.isDefaultModel ? 'animation-name="SambaDance"' : ''}
          alt="3D 美女跳舞动画"
          ar
          ar-modes="webxr scene-viewer quick-look"
          ar-scale="auto"
          camera-controls
          touch-action="pan-y"
          autoplay
          shadow-intensity="1.15"
          shadow-softness="0.8"
          exposure="1.08"
          camera-orbit="0deg 82deg 2.8m"
          min-camera-orbit="auto auto 1.2m"
          max-camera-orbit="auto auto 6m"
        >
          <button slot="ar-button" class="native-ar-launch-btn">
            <span>🚀 启动系统真实空间 AR（放桌面 / 地面）</span>
          </button>
        </model-viewer>
        <div class="native-ar-hint">
          单指拖动旋转 360° · 双指缩放 · 支持 iOS AR Quick Look 与 Android ARCore 空间平面锚定
        </div>
      </div>
    `;

    this.viewerEl = this.container.querySelector('#native-model-viewer');
  }
}
