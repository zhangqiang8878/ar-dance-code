import './styles.css';
import { LiveArEngine } from './ar/liveArEngine.js';
import { CardTrackEngine } from './ar/cardTrackEngine.js';
import { NativeArEngine } from './ar/nativeArEngine.js';
import { WebXrWorldEngine, checkWebXrArSupport } from './ar/webxrWorldEngine.js';
import { WorldCameraTracker } from './ar/worldCameraTracker.js';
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
  offscreenRadar: document.getElementById('offscreen-radar'),
  offscreenRadarText: document.getElementById('offscreen-radar-text'),
  btnSummonHere: document.getElementById('btn-summon-here'),

  arLaunchGate: document.getElementById('ar-launch-gate'),
  launchBadge: document.getElementById('launch-badge'),
  launchTitle: document.getElementById('launch-title'),
  launchDesc: document.getElementById('launch-desc'),
  btnLaunchPrimary: document.getElementById('btn-launch-primary'),
  btnLaunchSecondary: document.getElementById('btn-launch-secondary'),

  xrDomOverlay: document.getElementById('xr-dom-overlay'),
  xrStatusPill: document.getElementById('xr-status-pill'),
  btnXrExit: document.getElementById('btn-xr-exit'),
  btnXrScale: document.getElementById('btn-xr-scale'),
  btnXrRescan: document.getElementById('btn-xr-rescan'),
  xrDanceChips: Array.from(document.querySelectorAll('.xr-chip[data-xr-dance]')),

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
  iconSensor: document.getElementById('icon-sensor'),
  labelSensor: document.getElementById('label-sensor'),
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
  webXrSupported: false,
  xrActive: false,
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
    els.loadingText.textContent = `正在加载 3D 真人舞者与空间引擎... ${pct}%`;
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
      showToast(message || '正在开启实景相机与空间传感器...', 2000);
    } else {
      els.studioBackdrop.classList.remove('camera-on');
      els.planeScanHud.classList.add('hidden');
      els.offscreenRadar.classList.add('hidden');
      els.cameraCtaWrap.classList.remove('hidden');
      if (message) els.cameraCtaSub.textContent = message;
    }
  },
  onPlaneScanChange({ state: scanState, progress, featureCount, sensorMode }) {
    if (!isLiveEngineMode(state.mode)) {
      els.planeScanHud.classList.add('hidden');
      return;
    }
    if (scanState === 'scanning') {
      els.offscreenRadar.classList.add('hidden');
      els.statusToast.classList.remove('show');
      const pct = Math.min(99, Math.round(progress * 100));
      els.planeScanHud.classList.remove('hidden');
      els.planeScanBar.style.width = `${Math.max(5, pct)}%`;
      const modeTag = sensorMode === 'imu' ? '9轴空间融合' : '视觉平面特征';
      els.planeScanTitle.textContent =
        featureCount > 0
          ? `${modeTag}扫描中... ${pct}%（${featureCount} 个特征点）`
          : `正在扫描真实地面平面... ${pct}%`;
    } else if (scanState === 'locked') {
      els.planeScanHud.classList.add('hidden');
      const subjectLabel = state.mode === 'holo' ? '全息真人舞者' : '3D 真人舞者';
      const anchorType = sensorMode === 'imu' ? '9轴空间坐标' : '视觉空间坐标';
      showToast(`✓ 已在${anchorType}锚定${subjectLabel}！转动手机可查看静止实景效果`, 3200);
    } else {
      els.planeScanHud.classList.add('hidden');
    }
  },
  onWorldStateChange({ visible, direction, label, sensorMode }) {
    if (!isLiveEngineMode(state.mode) || state.xrActive) {
      els.offscreenRadar.classList.add('hidden');
      return;
    }

    // Update sensor badge label in dock
    if (sensorMode === 'imu') {
      els.labelSensor.textContent = '9轴锁定';
      els.btnGyro.classList.add('active');
    } else if (sensorMode === 'visual') {
      els.labelSensor.textContent = '视觉锚定';
      els.btnGyro.classList.add('active');
    } else {
      els.labelSensor.textContent = '空间锁定';
    }

    if (visible) {
      els.offscreenRadar.classList.add('hidden');
    } else {
      els.offscreenRadar.classList.remove('hidden', 'dir-left', 'dir-right', 'dir-up', 'dir-down');
      els.offscreenRadar.classList.add(`dir-${direction}`);
      els.offscreenRadarText.textContent = label;
    }
  },
});

const webXrEngine = new WebXrWorldEngine({
  overlayRoot: els.xrDomOverlay,
  audio,
  onSessionStart() {
    state.xrActive = true;
    liveEngine.deactivate();
    els.arLaunchGate.classList.add('hidden');
    els.xrDomOverlay.classList.remove('hidden');
  },
  onSessionEnd() {
    state.xrActive = false;
    els.xrDomOverlay.classList.add('hidden');
    // Seamlessly restore in-browser World-Locked AR when user exits WebXR 6DoF
    if (isLiveEngineMode(state.mode)) {
      liveEngine.activate({ autoCamera: true, autoScanPlane: true, fromUserGesture: false });
    }
  },
  onStatus(msg) {
    els.xrStatusPill.textContent = msg;
    showToast(msg, 2600);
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
      showToast(message || '已锁定 AR 追踪卡片！3D 真人舞者已 6DoF 静止锚定', 2400);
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
  webXrEngine.switchDance(idx);
  nativeEngine.setAnimationName(clips[idx]?.name || '');

  els.danceBar.querySelectorAll('.dance-chip').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.danceIndex) === idx);
  });
  els.xrDanceChips.forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.xrDance) === idx);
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

  els.iconUpload.textContent = isHolo ? '🎬' : '📂';
  els.labelUpload.textContent = isHolo ? '传视频' : '换模型';

  renderDanceButtons();

  if (!isLiveStack) {
    els.planeScanHud.classList.add('hidden');
    els.offscreenRadar.classList.add('hidden');
    els.cameraCtaWrap.classList.add('hidden');
    els.studioBackdrop.classList.remove('camera-on');
  }
  if (!isCard) {
    els.cardScanOverlay.classList.add('hidden');
  }

  if (isHolo) {
    els.gestureTip.textContent =
      '舞者已锚定真实空间坐标 · 转动手机查看静止实景效果 · 点地面可移动位置';
  } else if (isLive) {
    els.gestureTip.textContent =
      '舞者已锚定真实空间地面 · 转动手机她将相对实景静止 · 点地面可换位置';
  } else {
    els.gestureTip.textContent =
      'MindAR 6DoF 卡片追踪：绕卡片移动手机可 360° 立体查看静止舞者';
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

    if (prevIsLiveStack && nextIsLiveStack) {
      await liveEngine.setSubjectType(nextMode === 'holo' ? 'holoVideo' : 'mesh3d');
      syncHoloTuneSliders();
      if (nextMode === 'holo') {
        showToast('已进入全息真人 AR · 同样保持空间静止锚定，可点「传视频」导入任意视频', 2800);
      }
      return;
    }

    if (prevIsLiveStack) {
      liveEngine.deactivate();
    } else if (prevMode === 'card') {
      cardEngine.deactivate();
    } else if (prevMode === 'native') {
      nativeEngine.deactivate();
    }

    if (nextIsLiveStack) {
      liveEngine.setPaused(state.paused);
      liveEngine.setSpeed(state.speeds[state.speedIdx]);
      liveEngine.setFxEnabled(state.fxEnabled);
      await liveEngine.setSubjectType(nextMode === 'holo' ? 'holoVideo' : 'mesh3d');
      syncHoloTuneSliders();
      await liveEngine.activate({ autoCamera: true, autoScanPlane: true, fromUserGesture: true });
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

  // Off-screen radar quick "summon in front of me" button
  els.btnSummonHere.addEventListener('click', () => {
    liveEngine.placeInFrontOfCamera();
    els.offscreenRadar.classList.add('hidden');
    showToast('已重新锚定到您眼前地面');
  });

  // WebXR 6DoF DOM overlay buttons
  els.btnXrExit.addEventListener('click', () => {
    webXrEngine.stop();
  });
  els.btnXrRescan.addEventListener('click', () => {
    webXrEngine.rescanPlane();
  });
  els.btnXrScale.addEventListener('click', () => {
    const mode = webXrEngine.toggleScaleMode();
    els.btnXrScale.textContent = mode === 'lifesize' ? '比例：真人等身' : '比例：桌面版';
  });
  els.xrDanceChips.forEach((btn) => {
    btn.addEventListener('click', () => {
      selectDance(Number(btn.dataset.xrDance));
    });
  });

  // Hologram keying mode chips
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

  els.btnRescan.addEventListener('click', () => {
    if (!isLiveEngineMode(state.mode)) return;
    if (!liveEngine.cameraActive) {
      liveEngine.startSpatialExperience({ fromUserGesture: true, autoScanPlane: true });
      return;
    }
    liveEngine.startAutoPlaneScan();
    showToast('已重新开启真实地面 3D 扫描准星，请对准桌面或地面', 2200);
  });

  els.btnStartCamera.addEventListener('click', () => {
    liveEngine.startSpatialExperience({ fromUserGesture: true, autoScanPlane: true });
  });

  els.btnFlipCam.addEventListener('click', async () => {
    if (!isLiveEngineMode(state.mode)) return;
    const facing = await liveEngine.flipCamera();
    showToast(facing === 'user' ? '已切换至前置自拍摄像头' : '已切换至后置摄像头并重新扫描地面');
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
    showToast('已重新锚定到眼前地面并复位朝向');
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

  // Spatial Lock / WebXR 6DoF quick action button
  els.btnGyro.addEventListener('click', async () => {
    if (state.webXrSupported && state.mode === 'live') {
      const ok = await webXrEngine.start();
      if (ok) return;
    }
    const granted = await liveEngine.ensureImuActive();
    liveEngine.placeInFrontOfCamera();
    showToast(
      granted
        ? '已校准空间传感器并将舞者静止锚定在您眼前地面'
        : '已使用视觉光流空间锚定并将舞者放置到眼前'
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

  els.btnUpload.addEventListener('click', () => {
    if (state.mode === 'holo') {
      els.videoFileInput.value = '';
      els.videoFileInput.click();
    } else {
      els.modelFileInput.value = '';
      els.modelFileInput.click();
    }
  });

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
      showToast('✓ 已加载您的跳舞视频！若非绿幕请点击「🧠AI抠像」', 3600);
    } catch (err) {
      console.error('Failed to load custom video:', err);
      showToast(err?.message || '视频加载失败，请确认格式为 MP4/MOV/WebM', 3500);
    }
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
    state.activeDanceIdx = 0;

    try {
      await liveEngine.loadModel(objUrl);
      renderDanceButtons();
      cardEngine.setModelUrl(objUrl);
      webXrEngine.setModelUrl(objUrl);
      nativeEngine.setModel(objUrl, false);
      showToast(`已切换为：${file.name} 💃`);
    } catch (err) {
      console.error('Failed to load custom model:', err);
      showToast('模型加载失败，请确认是有效的 .glb/.gltf 文件', 3500);
    }
  });
}

function showLaunchGate({ webXrSupported, needsIosImu }) {
  els.arLaunchGate.classList.remove('hidden');

  if (webXrSupported) {
    els.launchBadge.textContent = 'ARCORE 6DoF WEBXR';
    els.launchTitle.textContent = '开启真·6DoF 实景空间 AR';
    els.launchDesc.textContent =
      '检测到您的手机支持硬件 ARCore 6DoF 空间定位：可将 3D 真人舞者稳稳锚定在真实地面上，自由走动 360° 环绕观看！';
    els.btnLaunchPrimary.textContent = '🚀 启动真·6DoF 空间 AR（推荐）';
    els.btnLaunchSecondary.textContent = '使用通用 9 轴空间传感器 AR';
    els.btnLaunchSecondary.classList.remove('hidden');

    els.btnLaunchPrimary.onclick = async () => {
      els.arLaunchGate.classList.add('hidden');
      const ok = await webXrEngine.start();
      if (!ok) {
        await liveEngine.activate({ autoCamera: true, autoScanPlane: true, fromUserGesture: true });
      }
    };
    els.btnLaunchSecondary.onclick = async () => {
      els.arLaunchGate.classList.add('hidden');
      await liveEngine.activate({ autoCamera: true, autoScanPlane: true, fromUserGesture: true });
    };
  } else if (needsIosImu) {
    const isIos = /iPad|iPhone|iPod/i.test(navigator.userAgent || '');
    els.launchBadge.textContent = isIos ? 'IOS 空间传感器定位' : '9 轴空间传感器定位';
    els.launchTitle.textContent = '开启实景空间 AR 定位';
    els.launchDesc.textContent =
      '点击下方按钮同时授权手机相机与 9 轴空间陀螺仪，让 3D 真人舞者与实景坐标系统一、相对真实地面保持静止！';
    els.btnLaunchPrimary.textContent = '🚀 启动实景空间 AR';
    if (isIos) {
      els.btnLaunchSecondary.textContent = '或进入 Apple ARKit 6DoF 绕行模式';
      els.btnLaunchSecondary.classList.remove('hidden');
    } else {
      els.btnLaunchSecondary.classList.add('hidden');
    }

    els.btnLaunchPrimary.onclick = async () => {
      els.arLaunchGate.classList.add('hidden');
      await liveEngine.activate({ autoCamera: true, autoScanPlane: true, fromUserGesture: true });
    };
    els.btnLaunchSecondary.onclick = async () => {
      els.arLaunchGate.classList.add('hidden');
      await switchMode('native');
    };
  }
}

async function bootstrap() {
  bindEvents();
  updateHudForMode('live');

  const [xrSupported] = await Promise.all([
    checkWebXrArSupport(),
    liveEngine.loadModel(DEFAULT_MODEL_URL).catch((err) => {
      console.error('[AR App] Model load failed:', err);
      els.loadingText.textContent = '3D 模型加载失败，请刷新页面重试';
      throw err;
    }),
  ]);

  state.webXrSupported = xrSupported;
  renderDanceButtons();
  els.loadingBar.style.width = '100%';
  els.loadingText.textContent = '空间定位引擎已就绪！';
  els.loadingSplash.classList.add('hidden');

  const needsIosImu = WorldCameraTracker.needsExplicitPermission();

  // On ARCore WebXR Android OR iOS 13+ (which requires user gesture to unlock 9-axis IMU),
  // present a crisp 1-tap launch gate so hardware spatial positioning activates cleanly!
  if (xrSupported || needsIosImu) {
    // Render dancer softly behind glass launch gate while waiting for 1 tap
    await liveEngine.activate({ autoCamera: false, autoScanPlane: false });
    showLaunchGate({ webXrSupported: xrSupported, needsIosImu });
  } else {
    // Android without WebXR / WeChat / Desktop: start camera + 9-axis IMU + auto floor scan immediately!
    await liveEngine.activate({ autoCamera: true, autoScanPlane: true, fromUserGesture: false });
  }
}

bootstrap().catch(() => {});
