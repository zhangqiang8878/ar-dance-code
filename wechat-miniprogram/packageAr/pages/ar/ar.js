Page({
  data: {
    width: 375,
    height: 667,
    renderWidth: 750,
    renderHeight: 1334,
    statusTop: 88,
    bottomSafe: 34,
    progressPct: 0,
    arReady: false,
    placed: false,
    placedFallback: false,
    soundOn: false,
    statusText: '正在初始化空间定位…',
    scanTitle: '正在启动 AR 相机…',
    scanSub: '请将镜头对准地面或桌面，缓慢左右移动',
    hintMsg: '',
    errorMsg: '',
  },

  onLoad() {
    const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
    let menuBottom = 74;
    try {
      if (wx.getMenuButtonBoundingClientRect) {
        const rect = wx.getMenuButtonBoundingClientRect();
        if (rect && rect.bottom) menuBottom = rect.bottom;
      }
    } catch {}

    const width = info.windowWidth || 375;
    const height = info.windowHeight || 667;
    const pixelRatio = info.pixelRatio || 2;
    const safeBottom = info.safeArea ? Math.max(0, height - info.safeArea.bottom) : 0;

    this.setData({
      width,
      height,
      renderWidth: Math.round(width * pixelRatio),
      renderHeight: Math.round(height * pixelRatio),
      statusTop: menuBottom + 8,
      bottomSafe: safeBottom + 16,
    });

    const audio = wx.createInnerAudioContext();
    audio.src = '/packageAr/assets/wei-dance.m4a';
    audio.loop = true;
    audio.volume = 0; // start silent; user taps 开声 to raise volume inside a gesture
    audio.autoplay = false;
    audio.onError((err) => {
      console.warn('[WeiAR] audio error', err);
    });
    this.audio = audio;

    this.scanTimer = setInterval(() => this.refreshScanUi(), 140);
  },

  onUnload() {
    if (this.scanTimer) clearInterval(this.scanTimer);
    if (this.audio) {
      this.audio.stop();
      this.audio.destroy();
      this.audio = null;
    }
  },

  onHide() {
    if (this.audio) this.audio.pause();
  },

  onShow() {
    if (this.audio && this.data.arReady) {
      this.audio.play();
    }
  },

  noop() {},

  refreshScanUi() {
    if (this.data.placed || this.data.errorMsg) return;
    const comp = this.selectComponent('#mainFrame');
    if (!comp || !comp.getScanSnapshot) return;
    const s = comp.getScanSnapshot();
    const pct = Math.round(s.progress * 100);
    let scanTitle = this.data.scanTitle;
    let scanSub = this.data.scanSub;
    let statusText = this.data.statusText;

    if (!s.arReady) {
      scanTitle = '正在启动空间定位引擎…';
      scanSub = '首次启动需初始化 VisionKit 相机与平面追踪';
      statusText = '正在初始化空间定位…';
    } else if (s.planeVisible) {
      scanTitle = '已识别真实平面，正在锁定…';
      scanSub = '保持镜头对准地面或桌面，也可轻点屏幕立即固定';
      statusText = '已识别平面 · 正在固定';
    } else if (pct < 45) {
      scanTitle = '正在扫描真实平面…';
      scanSub = '将镜头对准地面或桌面，缓慢移动约 2 秒';
      statusText = '空间扫描中…';
    } else {
      scanTitle = '即将在当前空间位置固定…';
      scanSub = '2 秒内未锁定平面也会自动在实景空间播放';
    }

    if (
      pct !== this.data.progressPct ||
      scanTitle !== this.data.scanTitle ||
      scanSub !== this.data.scanSub ||
      statusText !== this.data.statusText
    ) {
      this.setData({ progressPct: pct, scanTitle, scanSub, statusText });
    }
  },

  handleArStatus(e) {
    const d = e.detail || {};
    if (d.type === 'ar-ready') {
      this.setData({
        arReady: true,
        errorMsg: '',
        placed: false,
        statusText: '空间定位已启动 · 扫描平面中',
      });
      if (this.audio) {
        this.audio.seek(0);
        this.audio.play();
      }
    } else if (d.type === 'placed') {
      const fallback = !!d.fallback;
      this.setData({
        placed: true,
        placedFallback: fallback,
        statusText: fallback ? '已固定在空间位置' : '已固定在真实平面',
        hintMsg: '',
      });
      this.showHint(
        fallback
          ? '未锁定平面，已按当前空间朝向固定 · 轻点画面可重新放置'
          : '人物已固定在实景平面 · 轻点画面可换位置',
        2800
      );
      if (this.audio && this.data.soundOn) this.audio.play();
    } else if (d.type === 'scanning') {
      this.setData({
        placed: false,
        progressPct: 0,
        scanTitle: '正在重新扫描平面…',
        scanSub: '将镜头对准地面或桌面，缓慢移动约 2 秒',
        statusText: '重新扫描平面中…',
      });
    } else if (d.type === 'ar-error') {
      this.setData({
        errorMsg: d.error || 'AR 会话启动失败',
        statusText: 'AR 未启动',
      });
    }
  },

  showHint(msg, ms = 2400) {
    clearTimeout(this._hintTimer);
    this.setData({ hintMsg: msg });
    this._hintTimer = setTimeout(() => this.setData({ hintMsg: '' }), ms);
  },

  onSceneTap() {
    if (this.data.errorMsg) return;
    const comp = this.selectComponent('#mainFrame');
    if (comp && comp.tapPlace) comp.tapPlace();
  },

  onRescan() {
    const comp = this.selectComponent('#mainFrame');
    if (comp && comp.rescan) comp.rescan();
  },

  onZoomIn() {
    const comp = this.selectComponent('#mainFrame');
    if (comp && comp.adjustScale) comp.adjustScale(1.15);
  },

  onZoomOut() {
    const comp = this.selectComponent('#mainFrame');
    if (comp && comp.adjustScale) comp.adjustScale(0.87);
  },

  onToggleSound() {
    const soundOn = !this.data.soundOn;
    this.setData({ soundOn });
    if (this.audio) {
      this.audio.volume = soundOn ? 1 : 0;
      this.audio.play();
    }
    this.showHint(soundOn ? '已开启原声音乐' : '已静音', 1400);
  },

  onRetryAr() {
    wx.reLaunch({ url: '/packageAr/pages/ar/ar' });
  },

  onOpenSetting() {
    wx.openSetting();
  },

  onExit() {
    wx.navigateBack({
      fail: () => wx.reLaunch({ url: '/pages/index/index' }),
    });
  },
});
