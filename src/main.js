import './styles.css';
import { LiveArEngine } from './ar/liveArEngine.js';
import { CardTrackEngine } from './ar/cardTrackEngine.js';
import { NativeArEngine } from './ar/nativeArEngine.js';
import { StageAudio } from './ar/stageAudio.js';
import { getDanceDisplayName } from './ar/dancerLoader.js';

const DEFAULT_MODEL_URL = './models/dancer.glb';
const DANCE_ICONS = ['💃', '🔥', '✨', '🎵'];

const KEY_MODE_LABELS = {
  green: '绿幕抠像（GPU YCbCr + 去绿边）',
  blue: '蓝幕抠像（GPU YCbCr + 去蓝边）',
  black: '黑底发光抠像（适配暗底 AI 舞蹈视频）',
  alphaSplit: '左右透明通道 MP4（左彩图 + 右 Alpha 遮罩）',
  ai: '端侧 AI 智能人像抠图（支持任意普通背景视频）',
};

const els = {
  studioBackdrop: document.getElementById('studio-backdrop'),
  liveVideo: document.getElementById('live-camera-video'),
  scannerCanvas: document.getElementById('plane-scanner-canvas'),
  liveLayer: document.getElementById('live-ar-layer'),
  cardLayer: document.getElementById('card-ar-layer'),
  nativeLayer: document.getElementById('native-ar-layer'),

  modeTabs: Array.from(document.querySelectorAll('.mode-tab')),
  btnRescan: document.getElementById('btn-rescan'),
  btnFlipCam: document.getElementById('btn-flip-cam'),
  btnHelp: document.getElementById('btn-help'),

  statusToast: document.getElementById('status-toast'),
  planeScanHud: document.getElementById('plane-scan-hud'),
  planeScanTitle: document.getElementById('plane-scan-title'),
  planeScanBar: document.getElementById('plane-scan-bar'),

  cameraCtaWrap: document.getElementById('camera-cta-wrap'),
  btnStartCamera: document.getElementById('btn-start-camera'),
  cameraCtaSub: document.getElementById('camera-cta-sub'),

  cardScanOverlay: document.getElementById('card-scan-overlay'),
  cardScanText: document.getElementById('card-scan-text'),
  cardPoseBar: document.getElementById('card-pose-bar'),
  btnPoseFlat: document.getElementById('btn-pose-flat'),
  btnPoseVertical: document.getElementById('btn-pose-vertical'),

  bottomHud: document.getElementById('bottom-hud'),
  holoBar: document.getElementById('holo-bar'),
  holoChips: Array.from(document.querySelectorAll('.holo-chip[data-key-mode]')),
  btnToggleTune: document.getElementById('btn-toggle-tune'),
  holoTunePanel: document.getElementById('holo-tune-panel'),
  btnCloseTune: document.getElementById('btn-close-tune'),
  btnHoloStyle: document.getElementById('btn-holo-style'),
  btnHoloSound: document.getElementById('btn-holo-sound'),
  tuneSimilarity: document.getElementById('tune-similarity'),
  tuneSmoothness: document.getElementById('tune-smoothness'),
  tuneSpill: document.getElementById('tune-spill'),
  tuneBottomFade: document.getElementById('tune-bottomfade'),

  danceBar: document.getElementById('dance-bar'),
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
  iconUpload: document.getElementById('icon-upload'),
  labelUpload: document.getElementById('label-upload'),
  modelFileInput: document.getElementById('model-file-input'),
  videoFileInput: document.getElementById('video-file-input'),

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
  mode: 'live', // 'live' | 'holo' | 'card' | 'native'
  paused: false,
  speeds: [0.7, 1.0, 1.35],
  speedIdx: 1,
  fxEnabled: true,
  activeDanceIdx: 0,
  holoStyleOn: false,
  holoSoundOn: false,
  currentModelUrl: DEFAULT_MODEL_URL,
  isDefaultModel: true,
  customObjectUrl: null,
  customVideoUrl: null,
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

const isLiveEngineMode = (m) => m === 'live' || m === 'holo';

const liveEngine = new LiveArEngine({
  container: els.liveLayer,
  videoEl: els.liveVideo,
  scannerCanvas: els.scannerCanvas,
  audio,
  onModelProgress(pct) {
    els.loadingBar.style.width = `${Math.max(12, pct)}%`;
    els.loadingText.textContent = `正在加载 3D 真人舞者与舞蹈动画... ${pct}%`;
  },
  onHoloStatus(msg) {
    showToast(msg, 2600);
  },
  onCameraStateChange(camState, message) {
    if (!isLiveEngineMode(state.mode)) return;
    if (camState === 'active') {
      els.studioBackdrop.classList.add('camera-on');
      els.cameraCtaWrap.classList.add('hidden');
    } else if (camState === 'requesting') {
      els.cameraCtaWrap.classList.add('hidden');
      showToast(message || '正在开启实景相机...', 2000);
    } else {
      els.studioBackdrop.classList.remove('camera-on');
      els.planeScanHud.classList.add('hidden');
      els.cameraCtaWrap.classList.remove('hidden');
      if (message) els.cameraCtaSub.textContent = message;
    }
  },
  onPlaneScanChange({ state: scanState, progress, featureCount }) {
    if (!isLiveEngineMode(state.mode)) {
      els.planeScanHud.classList.add('hidden');
      return;
    }
    if (scanState === 'scanning') {
      const pct = Math.min(99, Math.round(progress * 100));
      els.planeScanHud.classList.remove('hidden');
      els.planeScanBar.style.width = `${Math.max(5, pct)}%`;
      els.planeScanTitle.textContent =
        featureCount > 0
          ? `自动扫描平面特征... ${pct}%（${featureCount} 个特征点）`
          : `自动扫描相机平面特征... ${pct}%`;
    } else if (scanState === 'locked') {
      els.planeScanHud.classList.add('hidden');
      const subjectLabel = state.mode === 'holo' ? '全息真人舞者' : '3D 真人舞者';
      showToast(
        featureCount > 0
          ? `✓ 已识别 ${featureCount} 个平面特征点，自动放置${subjectLabel}！`
          : `✓ 平面锁定完成，已自动放置${subjectLabel}！`,
        2800
      );
    } else {
      els.planeScanHud.classList.add('hidden');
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
      showToast(message || '已锁定 AR 追踪卡片！3D 真人舞者已就位', 2200);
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

function syncHoloTuneSliders() {
  const p = liveEngine.holoVideo.getShaderParams();
  els.tuneSimilarity.value = String(p.similarity);
  els.tuneSmoothness.value = String(p.smoothness);
  els.tuneSpill.value = String(p.spill);
  els.tuneBottomFade.value = String(p.bottomFade);
}

function renderDanceButtons() {
  const clips = liveEngine.getDanceClips();
  const showDanceBar = (state.mode === 'live' || state.mode === 'card') && clips.length > 1;
  els.danceBar.classList.toggle('hidden', !showDanceBar);
  if (!clips.length) return;

  els.danceBar.innerHTML = clips
    .map((clip, i) => {
      const icon = DANCE_ICONS[i % DANCE_ICONS.length];
      const label = getDanceDisplayName(clip.name, i);
      const active = i === state.activeDanceIdx ? 'active' : '';
      return `<button class="dance-chip ${active}" data-dance-index="${i}">${icon} ${label}</button>`;
    })
    .join('');

  els.danceBar.querySelectorAll('.dance-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectDance(Number(btn.dataset.danceIndex));
    });
  });
}

function selectDance(index) {
  const clips = liveEngine.getDanceClips();
  if (!clips.length) return;
  const idx = ((index % clips.length) + clips.length) % clips.length;
  state.activeDanceIdx = idx;

  liveEngine.switchDance(idx);
  cardEngine.switchDance(idx);
  nativeEngine.setAnimationName(clips[idx]?.name || '');

  els.danceBar.querySelectorAll('.dance-chip').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.danceIndex) === idx);
  });

  showToast(`已切换舞蹈：${getDanceDisplayName(clips[idx]?.name, idx)}`, 1800);
}

function updateHudForMode(mode) {
  els.modeTabs.forEach((btn) => {
    const active = btn.dataset.mode === mode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  const isLive = mode === 'live';
  const isHolo = mode === 'holo';
  const isLiveStack = isLive || isHolo;
  const isCard = mode === 'card';
  const isNative = mode === 'native';

  els.btnRescan.classList.toggle('hidden', !isLiveStack);
  els.btnFlipCam.classList.toggle('hidden', !isLiveStack);
  els.bottomHud.classList.toggle('hidden', isNative);
  els.liveSliderRow.classList.toggle('hidden', !isLiveStack);
  els.btnGyro.classList.toggle('hidden', !isLiveStack);
  els.holoBar.classList.toggle('hidden', !isHolo);
  els.cardPoseBar.classList.toggle('hidden', !isCard);
  els.cardLayer.classList.toggle('active', isCard);

  if (!isHolo) {
    els.holoTunePanel.classList.add('hidden');
  }

  // Rightmost dock action adapts to mode: Upload Video in Holo mode, Swap GLB in 3D modes
  els.iconUpload.textContent = isHolo ? '🎬' : '📂';
  els.labelUpload.textContent = isHolo ? '传视频' : '换模型';

  renderDanceButtons();

  if (!isLiveStack) {
    els.planeScanHud.classList.add('hidden');
    els.cameraCtaWrap.classList.add('hidden');
    els.studioBackdrop.classList.remove('camera-on');
  }
  if (!isCard) {
    els.cardScanOverlay.classList.add('hidden');
  }

  if (isHolo) {
    els.gestureTip.textContent =
      '点右下角「传视频」导入任意真人/AI跳舞视频 · 支持绿幕/黑底/透明通道/AI自动抠人像';
  } else if (isLive) {
    els.gestureTip.textContent =
      '自动识别平面放置 · 单指微调位置 · 双指缩放/旋转 · 点右上角可重扫平面';
  } else {
    els.gestureTip.textContent =
      '将镜头对准 AR 追踪卡片，可点击上方切换「桌面平放 / 电脑竖屏」';
  }
}

async function switchMode(nextMode) {
  if (state.switching || nextMode === state.mode) return;
  state.switching = true;

  const prevMode = state.mode;
  state.mode = nextMode;
  updateHudForMode(nextMode);

  try {
    const prevIsLiveStack = isLiveEngineMode(prevMode);
    const nextIsLiveStack = isLiveEngineMode(nextMode);

    // Fast zero-flicker subject switch between 3D Dancer and Hologram Video without restarting camera!
    if (prevIsLiveStack && nextIsLiveStack) {
      await liveEngine.setSubjectType(nextMode === 'holo' ? 'holoVideo' : 'mesh3d');
      syncHoloTuneSliders();
      if (nextMode === 'holo') {
        showToast('已进入全息真人 AR · 可点击「传视频」导入任意真人/AI舞蹈视频', 2800);
      }
      return;
    }

    // 1. Cleanly tear down previous engine & release camera
    if (prevIsLiveStack) {
      liveEngine.deactivate();
      els.btnGyro.classList.remove('active');
    } else if (prevMode === 'card') {
      cardEngine.deactivate();
    } else if (prevMode === 'native') {
      nativeEngine.deactivate();
    }

    // 2. Activate new engine
    if (nextIsLiveStack) {
      liveEngine.setPaused(state.paused);
      liveEngine.setSpeed(state.speeds[state.speedIdx]);
      liveEngine.setFxEnabled(state.fxEnabled);
      await liveEngine.setSubjectType(nextMode === 'holo' ? 'holoVideo' : 'mesh3d');
      syncHoloTuneSliders();
      await liveEngine.activate({ autoCamera: true, autoScanPlane: true });
    } else if (nextMode === 'card') {
      cardEngine.setPaused(state.paused);
      cardEngine.setSpeed(state.speeds[state.speedIdx]);
      cardEngine.setFxEnabled(state.fxEnabled);
      await cardEngine.activate(state.currentModelUrl);
      cardEngine.switchDance(state.activeDanceIdx);
    } else if (nextMode === 'native') {
      await nativeEngine.activate(state.currentModelUrl, state.isDefaultModel);
      const clips = liveEngine.getDanceClips();
      if (clips[state.activeDanceIdx]) {
        nativeEngine.setAnimationName(clips[state.activeDanceIdx].name);
      }
    }
  } catch (err) {
    console.error('[Mode Switch] Error:', err);
    showToast('模式切换失败，请重试', 2600);
  } finally {
    state.switching = false;
  }
}

function bindEvents() {
  els.modeTabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      switchMode(btn.dataset.mode);
    });
  });

  // Hologram keying mode chips (green / blue / black / alphaSplit / ai)
  els.holoChips.forEach((chip) => {
    chip.addEventListener('click', async () => {
      const keyMode = chip.dataset.keyMode;
      els.holoChips.forEach((c) => c.classList.toggle('active', c === chip));
      const ok = await liveEngine.holoVideo.setKeyMode(keyMode);
      syncHoloTuneSliders();
      if (ok) {
        showToast(`抠像模式：${KEY_MODE_LABELS[keyMode]}`, 2400);
      }
    });
  });

  // Fine-tune drawer toggle & sliders
  els.btnToggleTune.addEventListener('click', () => {
    syncHoloTuneSliders();
    els.holoTunePanel.classList.toggle('hidden');
  });
  els.btnCloseTune.addEventListener('click', () => {
    els.holoTunePanel.classList.add('hidden');
  });

  els.tuneSimilarity.addEventListener('input', (e) => {
    liveEngine.holoVideo.setSimilarity(Number(e.target.value));
  });
  els.tuneSmoothness.addEventListener('input', (e) => {
    liveEngine.holoVideo.setSmoothness(Number(e.target.value));
  });
  els.tuneSpill.addEventListener('input', (e) => {
    liveEngine.holoVideo.setSpill(Number(e.target.value));
  });
  els.tuneBottomFade.addEventListener('input', (e) => {
    liveEngine.holoVideo.setBottomFade(Number(e.target.value));
  });

  els.btnHoloStyle.addEventListener('click', () => {
    state.holoStyleOn = !state.holoStyleOn;
    liveEngine.holoVideo.setHoloStyle(state.holoStyleOn ? 0.88 : 0.0);
    els.btnHoloStyle.classList.toggle('active', state.holoStyleOn);
    els.btnHoloStyle.textContent = state.holoStyleOn ? '科幻全息：开' : '科幻全息：关';
    showToast(state.holoStyleOn ? '已开启科幻全息投影风格 ✨' : '已切换为自然写实真人风格');
  });

  els.btnHoloSound.addEventListener('click', () => {
    state.holoSoundOn = !state.holoSoundOn;
    liveEngine.holoVideo.setMuted(!state.holoSoundOn);
    els.btnHoloSound.classList.toggle('active', state.holoSoundOn);
    els.btnHoloSound.textContent = state.holoSoundOn ? '原声：开启' : '原声：静音';
    showToast(state.holoSoundOn ? '已开启上传视频原声 🔊' : '已静音视频原声');
  });

  // Re-scan camera surface plane features & auto-place again
  els.btnRescan.addEventListener('click', () => {
    if (!isLiveEngineMode(state.mode)) return;
    if (!liveEngine.cameraActive) {
      liveEngine.startCamera({ autoScanPlane: true });
      return;
    }
    liveEngine.startAutoPlaneScan();
    showToast('已重新启动平面特征扫描，请对准桌面或地面', 2000);
  });

  els.btnStartCamera.addEventListener('click', () => {
    liveEngine.startCamera({ autoScanPlane: true });
  });

  els.btnFlipCam.addEventListener('click', async () => {
    if (!isLiveEngineMode(state.mode)) return;
    const facing = await liveEngine.flipCamera();
    showToast(facing === 'user' ? '已切换至前置自拍摄像头' : '已切换至后置摄像头并重新扫描平面');
  });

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

  els.rotateSlider.addEventListener('input', (e) => {
    liveEngine.setRotationDegrees(Number(e.target.value));
  });

  els.btnResetPos.addEventListener('click', () => {
    liveEngine.resetTransform();
    els.rotateSlider.value = '0';
    showToast('已复位舞者位置与大小');
  });

  els.btnPlay.addEventListener('click', () => {
    state.paused = !state.paused;
    liveEngine.setPaused(state.paused);
    cardEngine.setPaused(state.paused);
    els.iconPlay.textContent = state.paused ? '▶' : '⏸';
    els.labelPlay.textContent = state.paused ? '继续' : '暂停';
    els.btnPlay.classList.toggle('active', state.paused);
  });

  els.btnSpeed.addEventListener('click', () => {
    state.speedIdx = (state.speedIdx + 1) % state.speeds.length;
    const speed = state.speeds[state.speedIdx];
    liveEngine.setSpeed(speed);
    cardEngine.setSpeed(speed);
    audio.setTempoMultiplier(speed);
    els.iconSpeed.textContent = `${speed.toFixed(1)}x`;
    showToast(`播放速度：${speed.toFixed(1)}x`);
  });

  els.btnMusic.addEventListener('click', async () => {
    const on = await audio.toggle();
    els.btnMusic.classList.toggle('active', on);
    showToast(on ? '已开启节奏伴奏 🎵' : '已关闭节奏伴奏');
  });

  els.btnFx.addEventListener('click', () => {
    state.fxEnabled = !state.fxEnabled;
    liveEngine.setFxEnabled(state.fxEnabled);
    cardEngine.setFxEnabled(state.fxEnabled);
    els.btnFx.classList.toggle('active', state.fxEnabled);
    showToast(state.fxEnabled ? '已开启 AR 舞台光效 ✨' : '已关闭舞台光效');
  });

  els.btnGyro.addEventListener('click', async () => {
    const enabled = await liveEngine.toggleGyro();
    els.btnGyro.classList.toggle('active', enabled);
    showToast(
      enabled
        ? '已开启陀螺仪体感视角，轻移手机感受 3D 空间景深'
        : '已关闭陀螺仪体感（或设备不支持）'
    );
  });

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

  els.btnHelp.addEventListener('click', () => {
    els.helpModal.classList.remove('hidden');
  });
  els.btnCloseHelp.addEventListener('click', () => {
    els.helpModal.classList.add('hidden');
  });
  els.helpModal.addEventListener('click', (e) => {
    if (e.target === els.helpModal) els.helpModal.classList.add('hidden');
  });

  // Upload button adapts to active mode: Video in 'holo', 3D GLB model in 'live'/'card'
  els.btnUpload.addEventListener('click', () => {
    if (state.mode === 'holo') {
      els.videoFileInput.value = '';
      els.videoFileInput.click();
    } else {
      els.modelFileInput.value = '';
      els.modelFileInput.click();
    }
  });

  // Custom local real-person / AI dancing video upload!
  els.videoFileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    showToast(`正在载入视频：${file.name}...`, 2600);

    if (state.customVideoUrl) {
      URL.revokeObjectURL(state.customVideoUrl);
    }
    const videoObjUrl = URL.createObjectURL(file);
    state.customVideoUrl = videoObjUrl;

    try {
      await liveEngine.loadHoloVideo(videoObjUrl, { isDefaultDemo: false });
      syncHoloTuneSliders();
      showToast('✓ 已加载您的跳舞视频！若非绿幕请点击「🧠 AI抠任意视频」', 3600);
    } catch (err) {
      console.error('Failed to load custom video:', err);
      showToast(err?.message || '视频加载失败，请确认格式为 MP4/MOV/WebM', 3500);
    }
  });

  // Custom .glb / .gltf upload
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
    state.activeDanceIdx = 0;

    try {
      await liveEngine.loadModel(objUrl);
      renderDanceButtons();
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
    renderDanceButtons();
    els.loadingBar.style.width = '100%';
    els.loadingText.textContent = '3D 真人舞者已就绪，正在自动扫描相机平面...';
  } catch (err) {
    console.error('[AR App] Initialization failed:', err);
    els.loadingText.textContent = '3D 模型加载失败，请刷新页面重试';
    return;
  }

  els.loadingSplash.classList.add('hidden');
  await liveEngine.activate({ autoCamera: true, autoScanPlane: true });
}

bootstrap();
