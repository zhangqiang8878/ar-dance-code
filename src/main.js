import './styles.css';
import { LiveArEngine } from './ar/liveArEngine.js';
import { CardTrackEngine } from './ar/cardTrackEngine.js';
import { NativeArEngine } from './ar/nativeArEngine.js';
import { StageAudio } from './ar/stageAudio.js';

const DEFAULT_MODEL_URL = './models/dancer.glb';

const els = {
  studioBackdrop: document.getElementById('studio-backdrop'),
  liveVideo: document.getElementById('live-camera-video'),
  liveLayer: document.getElementById('live-ar-layer'),
  cardLayer: document.getElementById('card-ar-layer'),
  nativeLayer: document.getElementById('native-ar-layer'),

  modeTabs: Array.from(document.querySelectorAll('.mode-tab')),
  btnFlipCam: document.getElementById('btn-flip-cam'),
  btnHelp: document.getElementById('btn-help'),

  statusToast: document.getElementById('status-toast'),
  cameraCtaWrap: document.getElementById('camera-cta-wrap'),
  btnStartCamera: document.getElementById('btn-start-camera'),
  cameraCtaSub: document.getElementById('camera-cta-sub'),

  cardScanOverlay: document.getElementById('card-scan-overlay'),
  cardScanText: document.getElementById('card-scan-text'),
  cardPoseBar: document.getElementById('card-pose-bar'),
  btnPoseFlat: document.getElementById('btn-pose-flat'),
  btnPoseVertical: document.getElementById('btn-pose-vertical'),

  bottomHud: document.getElementById('bottom-hud'),
  liveSliderRow: document.getElementById('live-slider-row'),
  rotateSlider: document.getElementById('rotate-slider'),
  btnResetPos: document.getElementById('btn-reset-pos'),
  gestureTip: document.getElementById('gesture-tip'),

  btnPlay: document.getElementById('btn-play'),
  iconPlay: document.getElementById('icon-play'),
  labelPlay: document.getElementById('label-play'),
  btnSpeed: document.getElementById('btn-speed'),
  iconSpeed: document.getElementById('icon-speed'),
  btnMusic: document.getElementById('btn-music'),
  btnShutter: document.getElementById('btn-shutter'),
  btnFx: document.getElementById('btn-fx'),
  btnGyro: document.getElementById('btn-gyro'),
  btnUpload: document.getElementById('btn-upload'),
  modelFileInput: document.getElementById('model-file-input'),

  loadingSplash: document.getElementById('loading-splash'),
  loadingText: document.getElementById('loading-text'),
  loadingBar: document.getElementById('loading-bar'),

  photoModal: document.getElementById('photo-modal'),
  photoPreviewImg: document.getElementById('photo-preview-img'),
  btnDownloadPhoto: document.getElementById('btn-download-photo'),
  btnClosePhoto: document.getElementById('btn-close-photo'),
  btnRetakePhoto: document.getElementById('btn-retake-photo'),

  helpModal: document.getElementById('help-modal'),
  btnCloseHelp: document.getElementById('btn-close-help'),
};

const state = {
  mode: 'live', // 'live' | 'card' | 'native'
  paused: false,
  speeds: [0.6, 1.0, 1.4],
  speedIdx: 1,
  fxEnabled: true,
  currentModelUrl: DEFAULT_MODEL_URL,
  isDefaultModel: true,
  customObjectUrl: null,
  switching: false,
};

let toastTimer = null;
function showToast(msg, duration = 2600) {
  if (!msg) return;
  els.statusToast.textContent = msg;
  els.statusToast.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.statusToast.classList.remove('show');
  }, duration);
}

const audio = new StageAudio();

const liveEngine = new LiveArEngine({
  container: els.liveLayer,
  videoEl: els.liveVideo,
  audio,
  onModelProgress(pct) {
    els.loadingBar.style.width = `${Math.max(12, pct)}%`;
    els.loadingText.textContent = `正在加载 3D 舞者模型... ${pct}%`;
  },
  onCameraStateChange(camState, message) {
    if (state.mode !== 'live') return;
    if (camState === 'active') {
      els.studioBackdrop.classList.add('camera-on');
      els.cameraCtaWrap.classList.add('hidden');
      showToast('已开启实景相机 · 单指拖动位置，双指缩放旋转');
    } else if (camState === 'requesting') {
      els.cameraCtaWrap.classList.add('hidden');
      showToast(message || '正在开启实景相机...', 2000);
    } else {
      els.studioBackdrop.classList.remove('camera-on');
      els.cameraCtaWrap.classList.remove('hidden');
      if (message) els.cameraCtaSub.textContent = message;
    }
  },
});

const cardEngine = new CardTrackEngine({
  container: els.cardLayer,
  audio,
  onStateChange(cardState, message) {
    if (state.mode !== 'card') return;
    if (cardState === 'loading') {
      els.cardScanOverlay.classList.remove('hidden');
      els.cardScanText.textContent = message || '正在初始化卡片识别引擎...';
    } else if (cardState === 'scanning') {
      els.cardScanOverlay.classList.remove('hidden');
      els.cardScanText.textContent = message || '请将镜头对准 AR 追踪卡片';
    } else if (cardState === 'tracking') {
      els.cardScanOverlay.classList.add('hidden');
      showToast(message || '已锁定 AR 追踪卡片！', 2200);
    } else if (cardState === 'error') {
      els.cardScanOverlay.classList.remove('hidden');
      els.cardScanText.textContent = message || '卡片追踪初始化失败';
      showToast(message || '卡片追踪启动失败', 3500);
    }
  },
});

const nativeEngine = new NativeArEngine({
  container: els.nativeLayer,
});

function updateHudForMode(mode) {
  els.modeTabs.forEach((btn) => {
    const active = btn.dataset.mode === mode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  const isLive = mode === 'live';
  const isCard = mode === 'card';
  const isNative = mode === 'native';

  els.btnFlipCam.classList.toggle('hidden', !isLive);
  els.bottomHud.classList.toggle('hidden', isNative);
  els.liveSliderRow.classList.toggle('hidden', !isLive);
  els.btnGyro.classList.toggle('hidden', !isLive);
  els.cardPoseBar.classList.toggle('hidden', !isCard);
  els.cardLayer.classList.toggle('active', isCard);

  if (!isLive) {
    els.cameraCtaWrap.classList.add('hidden');
    els.studioBackdrop.classList.remove('camera-on');
  }
  if (!isCard) {
    els.cardScanOverlay.classList.add('hidden');
  }

  els.gestureTip.textContent = isLive
    ? '单指拖动摆放位置 · 双指缩放/旋转 · 双击画面复位'
    : '将镜头对准 AR 追踪卡片，可点击上方切换「桌面平放 / 电脑竖屏」';
}

async function switchMode(nextMode) {
  if (state.switching || nextMode === state.mode) return;
  state.switching = true;

  const prevMode = state.mode;
  state.mode = nextMode;
  updateHudForMode(nextMode);

  try {
    // 1. Cleanly release previous camera/mode before starting next
    if (prevMode === 'live') {
      liveEngine.deactivate();
      els.btnGyro.classList.remove('active');
    } else if (prevMode === 'card') {
      cardEngine.deactivate();
    } else if (prevMode === 'native') {
      nativeEngine.deactivate();
    }

    // 2. Activate new mode
    if (nextMode === 'live') {
      liveEngine.setPaused(state.paused);
      liveEngine.setSpeed(state.speeds[state.speedIdx]);
      liveEngine.setFxEnabled(state.fxEnabled);
      await liveEngine.activate({ autoCamera: true });
    } else if (nextMode === 'card') {
      cardEngine.setPaused(state.paused);
      cardEngine.setSpeed(state.speeds[state.speedIdx]);
      cardEngine.setFxEnabled(state.fxEnabled);
      await cardEngine.activate(state.currentModelUrl);
    } else if (nextMode === 'native') {
      await nativeEngine.activate(state.currentModelUrl, state.isDefaultModel);
    }
  } finally {
    state.switching = false;
  }
}

function bindEvents() {
  // Mode tabs
  els.modeTabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      switchMode(btn.dataset.mode);
    });
  });

  // Camera start & flip
  els.btnStartCamera.addEventListener('click', () => {
    liveEngine.startCamera();
  });

  els.btnFlipCam.addEventListener('click', async () => {
    if (state.mode !== 'live') return;
    const facing = await liveEngine.flipCamera();
    showToast(facing === 'user' ? '已切换至前置自拍摄像头' : '已切换至后置实景摄像头');
  });

  // Card pose mode buttons
  els.btnPoseFlat.addEventListener('click', () => {
    cardEngine.setPoseMode('flat');
    els.btnPoseFlat.classList.add('active');
    els.btnPoseVertical.classList.remove('active');
    showToast('桌面平放模式：舞者将立体站立在平放卡片上');
  });

  els.btnPoseVertical.addEventListener('click', () => {
    cardEngine.setPoseMode('vertical');
    els.btnPoseVertical.classList.add('active');
    els.btnPoseFlat.classList.remove('active');
    showToast('电脑竖屏模式：适合对准屏幕上的卡片观看');
  });

  // Rotation slider & reset
  els.rotateSlider.addEventListener('input', (e) => {
    liveEngine.setRotationDegrees(Number(e.target.value));
  });

  els.btnResetPos.addEventListener('click', () => {
    liveEngine.resetTransform();
    els.rotateSlider.value = '0';
    showToast('已复位舞者位置与大小');
  });

  // Play / Pause
  els.btnPlay.addEventListener('click', () => {
    state.paused = !state.paused;
    liveEngine.setPaused(state.paused);
    cardEngine.setPaused(state.paused);
    els.iconPlay.textContent = state.paused ? '▶' : '⏸';
    els.labelPlay.textContent = state.paused ? '继续' : '暂停';
    els.btnPlay.classList.toggle('active', state.paused);
  });

  // Speed toggle
  els.btnSpeed.addEventListener('click', () => {
    state.speedIdx = (state.speedIdx + 1) % state.speeds.length;
    const speed = state.speeds[state.speedIdx];
    liveEngine.setSpeed(speed);
    cardEngine.setSpeed(speed);
    audio.setTempoMultiplier(speed);
    els.iconSpeed.textContent = `${speed.toFixed(1)}x`;
    showToast(`舞蹈速度：${speed.toFixed(1)}x`);
  });

  // Music beat toggle
  els.btnMusic.addEventListener('click', async () => {
    const on = await audio.toggle();
    els.btnMusic.classList.toggle('active', on);
    showToast(on ? '已开启桑巴节奏伴奏 🎵' : '已关闭节奏伴奏');
  });

  // Stage FX toggle
  els.btnFx.addEventListener('click', () => {
    state.fxEnabled = !state.fxEnabled;
    liveEngine.setFxEnabled(state.fxEnabled);
    cardEngine.setFxEnabled(state.fxEnabled);
    els.btnFx.classList.toggle('active', state.fxEnabled);
    showToast(state.fxEnabled ? '已开启 AR 舞台光效 ✨' : '已关闭舞台光效');
  });

  // Gyroscope parallax toggle
  els.btnGyro.addEventListener('click', async () => {
    const enabled = await liveEngine.toggleGyro();
    els.btnGyro.classList.toggle('active', enabled);
    showToast(
      enabled
        ? '已开启陀螺仪体感视角，轻移手机感受 3D 景深'
        : '已关闭陀螺仪体感（或设备不支持）'
    );
  });

  // AR Photo Capture
  els.btnShutter.addEventListener('click', () => {
    const dataUrl = state.mode === 'card' ? cardEngine.capturePhoto() : liveEngine.capturePhoto();
    if (!dataUrl) {
      showToast('拍照失败，请稍后重试');
      return;
    }
    els.photoPreviewImg.src = dataUrl;
    els.btnDownloadPhoto.href = dataUrl;
    els.photoModal.classList.remove('hidden');
  });

  const closePhoto = () => els.photoModal.classList.add('hidden');
  els.btnClosePhoto.addEventListener('click', closePhoto);
  els.btnRetakePhoto.addEventListener('click', closePhoto);
  els.photoModal.addEventListener('click', (e) => {
    if (e.target === els.photoModal) closePhoto();
  });

  // Help & AR Card modal
  els.btnHelp.addEventListener('click', () => {
    els.helpModal.classList.remove('hidden');
  });
  els.btnCloseHelp.addEventListener('click', () => {
    els.helpModal.classList.add('hidden');
  });
  els.helpModal.addEventListener('click', (e) => {
    if (e.target === els.helpModal) els.helpModal.classList.add('hidden');
  });

  // Custom .glb / .gltf upload
  els.btnUpload.addEventListener('click', () => {
    els.modelFileInput.value = '';
    els.modelFileInput.click();
  });

  els.modelFileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    showToast(`正在加载自定义模型：${file.name}`, 3000);

    if (state.customObjectUrl) {
      URL.revokeObjectURL(state.customObjectUrl);
    }
    const objUrl = URL.createObjectURL(file);
    state.customObjectUrl = objUrl;
    state.currentModelUrl = objUrl;
    state.isDefaultModel = false;

    try {
      await liveEngine.loadModel(objUrl);
      cardEngine.setModelUrl(objUrl);
      nativeEngine.setModel(objUrl, false);
      showToast(`已切换为：${file.name} 💃`);
    } catch (err) {
      console.error('Failed to load custom model:', err);
      showToast('模型加载失败，请确认是有效的 .glb/.gltf 文件', 3500);
    }
  });
}

async function bootstrap() {
  bindEvents();
  updateHudForMode('live');

  try {
    await liveEngine.loadModel(DEFAULT_MODEL_URL);
    els.loadingBar.style.width = '100%';
    els.loadingText.textContent = '3D 舞者已就绪！';
  } catch (err) {
    console.error('[AR App] Initialization failed:', err);
    els.loadingText.textContent = '3D 模型加载失败，请刷新页面重试';
    return;
  }

  // Reveal the 3D dancer immediately before camera permission dialog appears
  els.loadingSplash.classList.add('hidden');
  await liveEngine.activate({ autoCamera: true });
}

bootstrap();
