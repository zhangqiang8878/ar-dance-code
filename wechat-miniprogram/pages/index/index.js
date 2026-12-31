Page({
  enterAR() {
    wx.navigateTo({
      url: '/packageAr/pages/ar/ar',
      fail: (err) => {
        wx.showToast({ title: '页面打开失败：' + (err.errMsg || ''), icon: 'none' });
      }
    });
  }
});
