/* ============================================================
   混合版桥接注入：把 window.desktop 补全为新版期望的 63 个接口
   - 能实现的 -> 调 Python (window.pywebview.api)
   - 云端读写 -> 走 /api/* (由 bridge.py 转发 CloudBase)
   - 暂未实现的 -> 返回安全空值，界面不报错
   ============================================================ */
(function () {
  'use strict';
  var noop = function () {};
  var empty = function () { return Promise.resolve(null); };
  var handlers = {};  // 事件回调注册

  function py(name) {
    return function () {
      try {
        if (window.pywebview && window.pywebview.api && window.pywebview.api[name]) {
          return window.pywebview.api[name].apply(window.pywebview.api, arguments);
        }
      } catch (e) {}
      return empty();
    };
  }

  function emit(ev, data) {
    var list = handlers[ev] || [];
    list.forEach(function (fn) { try { fn(data); } catch (e) {} });
  }

  var D = {
    // ---- 状态/设置 ----
    status: py('status'),
    settings: function () {
      return Promise.resolve({ user: localStorage.getItem('pd.user') || '',
        backend: 'cloudbase', theme: localStorage.getItem('pd.theme') || 'light' });
    },
    setUser: function (n) { localStorage.setItem('pd.user', n || ''); return Promise.resolve(true); },
    setTheme: function (n) { localStorage.setItem('pd.theme', n || ''); return Promise.resolve(true); },
    setBackend: py('setBackend'),  // 切换静态台账线路（主站 CDN / 备站源站）
    sync: function () { return fetch('/api/kv?action=get-notes').then(function(){return true;}); },

    // ---- 窗口 ----
    hide: py('windowHide'), show: py('windowShow'),
    openUrl: function (u) { try { window.open(u, '_blank'); } catch (e) {} },
    openCache: py('openCache'),
    goto: function (name) { emit('goto', name); },
    setAutostart: py('setAutostart'),
    autostartDiag: py('autostartDiag'),

    // ---- 文件/导出 ----
    exportSave: py('exportSave'),
    pickDir: py('pickDir'),
    weldPickXlsb: py('weldPickXlsb'),
    openExportFolder: py('openExportFolder'),

    // ---- 图纸 ----
    drawingConfig: py('drawingConfig'),
    drawingSearch: py('drawingSearch'),
    drawingPickFolder: py('drawingPickFolder'),
    drawingRemoveFolder: py('drawingRemoveFolder'),
    drawingRescan: py('drawingRescan'),
    drawingOpen: py('drawingOpen'),
    drawingReveal: py('drawingReveal'),
    drawingCopyPath: py('drawingCopyPath'),

    // ---- 焊接数据生成 / 返修台账 ----
    rwStatus: py('rwStatus'),
    rwCall: py('rwCall'),
    rwPickImages: py('rwPickImages'),
    rwPickXlsx: py('rwPickXlsx'),
    rwFilePath: py('rwFilePath'),
    commissionReadExcel: py('commissionReadExcel'),

    // ---- 自动化 ----
    autoclickList: py('autoclickList'),
    autoclickSave: py('autoclickSave'),
    autoclickPick: py('autoclickPick'),
    autoclickActive: py('autoclickActive'),
    autoclickStatus: py('autoclickStatus'),
    aeCall: py('aeCall'),
    hotkeyGet: py('hotkeyGet'),
    hotkeySet: py('hotkeySet'),
    engineCheck: py('engineCheck'),
    shotcfgGet: py('shotcfgGet'),
    shotcfgSet: py('shotcfgSet'),
    mtStatus: py('mtStatus'),
    mtTest: py('mtTest'),

    // ---- 截图/OCR ----
    shotCapture: py('shotCapture'),
    shotClose: py('shotClose'),
    shotOcr: py('shotOcr'),
    shotOcrRich: py('shotOcrRich'),
    shotAutoResult: function () { return Promise.resolve(true); },
    shotAutoText: function () { return Promise.resolve(true); },
    shotAutoFail: function () { return Promise.resolve(true); },
    shotCardDragStart: noop, shotCardDragMove: noop, shotCardDragEnd: noop,
    shotRendered: noop, shotDump: function () { return Promise.resolve(true); },
    shotCopyImage: py('shotCopyImage'),
    shotSaveImage: py('shotSaveImage'),
    shotToRw: py('shotToRw'),
    shotTranslate: function (text, src, to) {
      try {
        if (window.pywebview && window.pywebview.api && window.pywebview.api.shotTranslate) {
          return window.pywebview.api.shotTranslate(text, src || 'auto', to || 'zh');
        }
      } catch (e) {}
      return Promise.resolve(text || '');
    },
    shotTranslateImage: function () { return Promise.resolve(''); },

    // ---- 事件订阅 ----
    onStatus: function (fn) { (handlers.status = handlers.status || []).push(fn); return function(){}; },
    onGoto: function (fn) { (handlers.goto = handlers.goto || []).push(fn); return function(){}; },
    onZoomStep: function (fn) { (handlers.zoom = handlers.zoom || []).push(fn); return function(){}; },
    onHotkeyChanged: function (fn) { (handlers.hotkey = handlers.hotkey || []).push(fn); return function(){}; },
    onShot: function (fn) { (handlers.shot = handlers.shot || []).push(fn); return function(){}; },
    onShotReset: function (fn) { (handlers.shotreset = handlers.shotreset || []).push(fn); return function(){}; },
    onRwShot: function (fn) { (handlers.rwshot = handlers.rwshot || []).push(fn); return function(){}; }
  };

  window.desktop = D;
  window.__hybridEmit = emit;

  // pywebview 就绪后推送一次状态
  function ready() {
    try { window.pywebview.api.status().then(function (s) { emit('status', s); }); } catch (e) {}
  }
  if (window.pywebview && window.pywebview.api) ready();
  else window.addEventListener('pywebviewready', ready);
})();
