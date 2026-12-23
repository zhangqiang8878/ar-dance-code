import { recordClip, takePhoto } from './ar/capture.js';
import { LiveArEngine } from './ar/liveArEngine.js';
import { CardTrackEngine } from './ar/cardTrackEngine.js';
import { NativeArEngine } from './ar/nativeArEngine.js';
import { WebXrWorldEngine, checkWebXrArSupport } from './ar/webxrWorldEngine.js';
import { StageAudio } from './ar/stageAudio.js';
import { MOBILE_MODEL, getDanceDisplayName } from './ar/dancerLoader.js';

const DEFAULT_MODEL_URL = MOBILE_MODEL;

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
  btnCloseup: document.getElementById('btn-closeup'),
  btnRescan: document.getElementById('btn-rescan'),
  btnFlipCam: document.getElementById('btn-flip-cam'),
  btnHelp: document.getElementById('btn-help'),

  statusToast: document.getElementById('status-toast'),
  offscreenRadar: document.getElementById('offscreen-radar'),
  offscreenRadarText: document.getElementById('offscreen-radar-text'),
  btnSummonHere: document.getElementById('btn-summon-here'),

  tools: document.getElementById('tools'),
  btnMore: document.getElementById('btn-more'),
  btnRetry: document.getElementById('btn-retry'),
  btnCardRetry: document.getElementById('btn-card-retry'),
  previewVideo: document.getElementById('preview-video'),
  cameraAction: document.getElementById('camera-action'),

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
  btnOcclusion: document.getElementById('btn-occlusion'),
  btnRecord: document.getElementById('btn-record'),
  recordModal: document.getElementById('record-modal'),
  recordVideo: document.getElementById('record-video'),
  saveRecord: document.getElementById('save-record'),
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
  fxEnabled: false,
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
let stopRecording = null;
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

let liveEngine;
const liveOptions = {
  container: els.liveLayer,
  videoEl: els.liveVideo,
  scannerCanvas: els.scannerCanvas,
  audio,
  onModelProgress(pct) {
    if (els.loadingSplash.dataset.preview) return;
    els.loadingBar.style.width = `${pct}%`;
    els.loadingText.textContent = `正在准备 3D 舞者 ${pct}%`;
  },
  onHoloStatus(msg) {
    showToast(msg, 2600);
  },
  onCameraStateChange(camState, message) {
    if (!isLiveEngineMode(state.mode)) return;
    const active = camState === 'active';
    els.studioBackdrop.classList.toggle('camera-on', active);
    els.cameraCtaWrap.classList.toggle('hidden', active);
    els.btnStartCamera.disabled = camState === 'requesting';
    els.btnOcclusion.classList.toggle('hidden', !active);
    els.btnOcclusion.setAttribute('aria-pressed', 'false');
    els.btnFlipCam.classList.toggle('hidden', !active);
    updatePortraitButton();
    els.btnRescan.classList.toggle('hidden', !active);
    els.btnGyro.classList.toggle('hidden', !active);
    document.getElementById('btn-stop-camera').classList.toggle('hidden', !active);
    if (!active) {
      els.planeScanHud.classList.add('hidden');
      els.offscreenRadar.classList.add('hidden');
      els.cameraCtaSub.textContent = message || '当前为预览模式';
      els.cameraAction.textContent = camState === 'requesting' ? '等待授权…' : '重新开启相机';
      els.gestureTip.textContent = '预览模式 · 未使用相机';
    }
  },
  onPlaneScanChange({ state: scanState, progress, featureCount }) {
    const scanning = isLiveEngineMode(state.mode) && scanState === 'scanning';
    els.planeScanHud.classList.toggle('hidden', !scanning);
    if (scanning) {
      els.offscreenRadar.classList.add('hidden');
      els.planeScanBar.style.width = Math.round(progress * 100) + '%';
      els.planeScanTitle.textContent = featureCount < 12
        ? '画面纹理不足，请换个位置'
        : progress > 0 ? '请保持平稳' : '请将镜头朝向地面';
      els.gestureTip.textContent = '相机模拟 · 轻点画面即可放置';
    } else if (scanState === 'locked') {
      els.gestureTip.textContent = '相机模拟 · 拖动摆放，双指缩放和旋转';
      showToast('已模拟放置，移动手机时可能偏移');
    }
  },
  onWorldStateChange({ visible, direction, label }) {
    if (!isLiveEngineMode(state.mode) || state.xrActive) {
      els.offscreenRadar.classList.add('hidden');
      return;
    }

    if (visible) {
      els.offscreenRadar.classList.add('hidden');
    } else {
      els.offscreenRadar.classList.remove('hidden', 'dir-left', 'dir-right', 'dir-up', 'dir-down');
      els.offscreenRadar.classList.add(`dir-${direction}`);
      els.offscreenRadarText.textContent = label;
    }
  },
};

const webXrEngine = new WebXrWorldEngine({
  overlayRoot: els.xrDomOverlay,
  audio,
  onSessionStart() {
    state.xrActive = true;
    liveEngine.deactivate();
    els.statusToast.classList.remove('show');
    els.xrDomOverlay.classList.remove('hidden');
  },
  onSessionEnd() {
    state.xrActive = false;
    els.xrDomOverlay.classList.add('hidden');
    // Return to preview without reopening the camera.
    if (isLiveEngineMode(state.mode)) {
      startPreview();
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
    els.btnCardRetry.classList.toggle('hidden', cardState !== 'error');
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

  els.danceBar.replaceChildren(...clips.map((clip, i) => {
    const btn = document.createElement('button');
    btn.className = 'dance-chip';
    btn.classList.toggle('active', i === state.activeDanceIdx);
    btn.dataset.danceIndex = i;
    btn.textContent = getDanceDisplayName(clip.name, i);
    btn.addEventListener('click', () => selectDance(i));
    return btn;
  }));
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

  toggleTools(false);
  els.btnCardRetry.classList.add('hidden');
  const hasCamera = isLiveStack && liveEngine.cameraActive;
  updatePortraitButton();
  els.btnOcclusion.classList.toggle('hidden', !hasCamera);
  els.btnRescan.classList.toggle('hidden', !hasCamera);
  els.btnFlipCam.classList.toggle('hidden', !hasCamera);
  els.bottomHud.classList.toggle('hidden', isNative);
  els.liveSliderRow.classList.toggle('hidden', !isLiveStack);
  els.btnGyro.classList.toggle('hidden', !hasCamera);
  document.getElementById('btn-stop-camera').classList.toggle('hidden', !hasCamera);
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

  if (isLiveStack) {
    if (!hasCamera) showPreviewActions();
    else els.gestureTip.textContent = '相机模拟 · 拖动摆放，双指缩放和旋转';
  } else if (isCard) {
    els.gestureTip.textContent = '保持整张卡片在画面内';
  }
}

function toggleTools(open) {
  els.tools.classList.toggle('hidden', !open);
  els.btnMore.setAttribute('aria-expanded', String(open));
  els.btnMore.classList.toggle('active', open);
  if (!open) els.holoTunePanel.classList.add('hidden');
}

function showPreviewActions() {
  const video = state.mode === 'holo';
  const xr = state.webXrSupported && !video;
  els.cameraCtaWrap.classList.remove('hidden');
  els.btnStartCamera.disabled = false;
  els.cameraAction.textContent = xr ? '开启空间 AR' : '开启相机体验';
  els.cameraCtaSub.textContent = xr ? '对准桌面或地面，稳定后自动放置'
    : '相机模拟仅估计位置，绕行观看请选择卡片追踪';
  els.gestureTip.textContent = video ? '正面视频预览 · 更多中可调整抠像' : '3D 预览 · 单指旋转，双指缩放';
}

async function startPreview() {
  await liveEngine.activate({ autoCamera: false, autoScanPlane: false });
  updateHudForMode(state.mode);
}

async function openCamera() {
  if (state.switching || !isLiveEngineMode(state.mode)) return;
  if (stopRecording) return showToast('请先结束录像');
  els.btnStartCamera.disabled = true;
  if (state.webXrSupported && state.mode === 'live') {
    webXrEngine.speed = state.speeds[state.speedIdx];
    state.paused = false;
    liveEngine.setPaused(false);
    els.iconPlay.textContent = '⏸';
    els.labelPlay.textContent = '暂停';
    els.btnPlay.classList.remove('active');
    state.switching = true;
    const ok = await webXrEngine.start();
    state.switching = false;
    if (ok) return;
    state.webXrSupported = false;
    showPreviewActions();
    return;
  }
  await liveEngine.startSpatialExperience({ fromUserGesture: true, autoScanPlane: true });
}

async function switchMode(nextMode) {
  if (state.switching || nextMode === state.mode) return;
  if (stopRecording) return showToast('请先结束录像');
  els.statusToast.classList.remove('show');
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
        showToast('真人视频为正面抠像，可在更多中更换视频');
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
      await startPreview();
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
    if (nextMode === 'native') nativeEngine.deactivate();
    if (nextMode === 'card') cardEngine.deactivate();
    state.mode = 'live';
    await liveEngine.setSubjectType('mesh3d');
    if (liveEngine.isActive) updateHudForMode('live');
    else await startPreview();
    showToast('模式加载失败，已返回 3D 舞者');
  } finally {
    state.switching = false;
  }
}

function bindRecording() {
  const button = els.btnRecord;
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) {
    button.classList.add('hidden');
    return;
  }
  document.getElementById('btn-close-record').onclick = () => {
    els.recordModal.classList.add('hidden');
    els.recordVideo.pause();
    URL.revokeObjectURL(els.recordVideo.src);
    els.recordVideo.removeAttribute('src');
    els.recordVideo.load();
    els.saveRecord.removeAttribute('href');
  };
  const finish = blob => {
    stopRecording = null;
    button.classList.remove('recording');
    button.lastElementChild.textContent = '录像';
    if (!blob) return showToast('无法录制视频，请尝试拍照');
    const url = URL.createObjectURL(blob);
    els.recordVideo.src = url;
    els.saveRecord.href = url;
    els.saveRecord.download = blob.type.includes('mp4') ? 'AR-dance.mp4' : 'AR-dance.webm';
    els.recordModal.classList.remove('hidden');
  };
  button.onclick = () => {
    if (stopRecording) return stopRecording();
    if (state.switching || (state.mode === 'card' ? !cardEngine.targetVisible :
        liveEngine.placementState === 'scanning')) return showToast('请先放置舞者');
    try {
      stopRecording = recordClip(state.mode === 'card' ? cardEngine : liveEngine, finish);
      button.classList.add('recording');
      button.lastElementChild.textContent = '停止';
      showToast('正在录制无声视频，最长 15 秒');
    } catch {
      finish(null);
    }
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopRecording?.();
  });
}

function updatePortraitButton() {
  const available = state.mode === 'live' && !liveEngine.cameraActive && !!liveEngine.portraitBone;
  if (!available) liveEngine.closeup = false;
  els.btnCloseup.classList.toggle('hidden', !available);
  els.btnCloseup.setAttribute('aria-pressed', String(liveEngine.closeup));
  els.btnCloseup.textContent = liveEngine.closeup ? '全身' : '特写';
}

function bindEvents() {
  els.btnCloseup.onclick = () => {
    liveEngine.closeup = !liveEngine.closeup;
    updatePortraitButton();
  };
  bindRecording();
  const closeCamera = document.createElement('button');
  closeCamera.className = 'dock-btn';
  closeCamera.id = 'btn-stop-camera';
  closeCamera.textContent = '关闭相机';
  closeCamera.onclick = () => {
    if (stopRecording) return showToast('请先结束录像');
    liveEngine.stopCamera();
    els.studioBackdrop.classList.remove('camera-on');
    els.offscreenRadar.classList.add('hidden');
    startPreview();
  };
  const advanced = document.createElement('div');
  advanced.className = 'control-dock';
  advanced.append(els.btnSpeed, els.btnFx, els.btnGyro, els.btnUpload, closeCamera);
  els.tools.append(els.holoBar, els.btnOcclusion, els.liveSliderRow, advanced);
  els.btnOcclusion.onclick = async () => {
    const enable = !liveEngine.occlusionEnabled;
    els.btnOcclusion.disabled = true;
    els.btnOcclusion.textContent = enable ? '正在准备本机人像分割…' : '人物前景遮挡';
    try {
      const active = await liveEngine.setOcclusion(enable);
      els.btnOcclusion.setAttribute('aria-pressed', String(active));
      if (active) showToast('相机中的人物将显示在舞者前方');
      else if (enable && liveEngine.cameraActive) showToast('此设备暂时无法启用人像分割');
    } finally {
      els.btnOcclusion.textContent = '人物前景遮挡';
      els.btnOcclusion.disabled = false;
    }
  };
  els.btnMore.addEventListener('click', () => toggleTools(els.tools.classList.contains('hidden')));
  els.btnCardRetry.addEventListener('click', async () => {
    if (state.switching) return;
    state.switching = true;
    try {
      await cardEngine.activate(state.currentModelUrl);
      cardEngine.switchDance(state.activeDanceIdx);
    } finally {
      state.switching = false;
    }
  });
  window.addEventListener('pagehide', () => {
    stopRecording?.();
    audio.stop();
    els.btnMusic.classList.remove('active');
    webXrEngine.stop();
    if (state.mode === 'card') cardEngine.deactivate();
    if (isLiveEngineMode(state.mode)) liveEngine.deactivate();
    if (state.mode === 'native') nativeEngine.deactivate();
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) location.reload();
  });
  els.modeTabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      switchMode(btn.dataset.mode);
    });
  });

  // Off-screen radar quick "summon in front of me" button
  els.btnSummonHere.addEventListener('click', () => {
    liveEngine.placeInFrontOfCamera();
    els.offscreenRadar.classList.add('hidden');
    showToast('已移至画面中央');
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
    showToast('请对准有纹理的区域', 2200);
  });

  els.btnStartCamera.addEventListener('click', openCamera);

  els.btnFlipCam.addEventListener('click', async () => {
    if (!isLiveEngineMode(state.mode)) return;
    const facing = await liveEngine.flipCamera();
    if (!facing) return;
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
    showToast('已复位');
  });

  els.btnPlay.addEventListener('click', () => {
    state.paused = !state.paused;
    if (state.paused && audio.playing) {
      audio.stop();
      els.btnMusic.classList.remove('active');
    }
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

  els.btnGyro.addEventListener('click', () => {
    liveEngine.placeInFrontOfCamera();
    toggleTools(false);
  });

  els.btnShutter.addEventListener('click', () => {
    if ((state.mode === 'card' && !cardEngine.targetVisible) ||
        (isLiveEngineMode(state.mode) && liveEngine.placementState === 'scanning')) {
      showToast('请先放置舞者');
      return;
    }
    const dataUrl = takePhoto(state.mode === 'card' ? cardEngine : liveEngine);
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

    const objUrl = URL.createObjectURL(file);
    try {
      await liveEngine.loadModel(objUrl);
      updatePortraitButton();
      if (state.customObjectUrl) URL.revokeObjectURL(state.customObjectUrl);
      state.customObjectUrl = objUrl;
      state.currentModelUrl = objUrl;
      state.isDefaultModel = false;
      state.activeDanceIdx = 0;
      renderDanceButtons();
      webXrEngine.setModelUrl(objUrl);
      webXrEngine.activeDanceIdx = 0;
      nativeEngine.setModel(objUrl, false);
      await cardEngine.setModelUrl(objUrl);
      showToast(`已切换为：${file.name} 💃`);
    } catch (err) {
      if (state.customObjectUrl !== objUrl) URL.revokeObjectURL(objUrl);
      console.error('Failed to load custom model:', err);
      showToast('模型加载失败，请确认是有效的 .glb/.gltf 文件', 3500);
    }
  });
}

function showLoadingError(message) {
  if (els.loadingSplash.dataset.preview) return;
  els.loadingText.textContent = message;
  els.btnRetry.classList.remove('hidden');
  els.loadingBar.parentElement.hidden = true;
}

async function bootstrap() {
  try {
    liveEngine = new LiveArEngine(liveOptions);
  } catch (err) {
    console.warn('3D initialization failed', err);
    showLoadingError('此设备无法启动 3D，可看视频或换用系统浏览器');
    return;
  }
  bindEvents();
  liveEngine.renderer.domElement.addEventListener('webglcontextlost', () => {
    liveEngine.deactivate();
    els.loadingSplash.classList.remove('hidden');
    els.previewVideo.play().catch(() => {});
    showLoadingError('图形环境已中断，请重新加载');
  });
  checkWebXrArSupport().then(supported => {
    state.webXrSupported = supported;
    if (supported && state.mode === 'live' && !liveEngine.cameraActive && !els.btnStartCamera.disabled) {
      showPreviewActions();
    }
  });
  try {
    await liveEngine.loadModel(DEFAULT_MODEL_URL);
  } catch (err) {
    console.warn('Model download or decoding failed', err);
    showLoadingError('3D 舞者加载失败，请检查网络后重试');
    return;
  }
  if (els.loadingSplash.dataset.preview || liveEngine.renderer.getContext().isContextLost()) return;
  await startPreview();
  els.loadingBar.style.width = '100%';
  els.loadingSplash.classList.add('hidden');
  els.previewVideo.pause();
}

bootstrap().catch(err => {
  console.error(err);
  showLoadingError('舞台未能启动，请重试或观看视频');
});
