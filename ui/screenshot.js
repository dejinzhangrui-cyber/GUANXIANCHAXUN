/**
 * 截图浮层：尽量对齐 PixPin / 微信截图的实际手感。
 *  · 鼠标在哪块屏就冻结哪块屏，原图 1:1 物理像素，不缩放不拼屏（主进程用原生 GDI 抓）
 *  · 浮层窗口常驻预热、图片画完才显示，出现时不再闪黑窗
 *  · 移动鼠标自动识别指针下的窗口并高亮（PixPin 招牌），单击直接选整个窗口
 *  · 拖动框选：四周压暗、尺寸标签、放大镜（放大像素 + 坐标 + 色值）、8 个可拖拽手柄
 *  · 框选后工具条：提取文字(Shift+C) / 翻译 / 复制 / 保存 / 取消
 *  · 双击、Enter = 复制图片并退出；ESC / 右键 / × = 取消
 *  · 提取文字 = PixPin 式独立「文字识别」窗口；翻译 = 微信式译文覆盖在原文选区上
 *
 * PixPin 文字识别窗口对齐点（官方文档）：
 *  左「原始图像」/ 右可编辑「识别结果」；顶部「显示原始图片」「排版」「设置」；
 *  底部「识别语言」（切换即重新识别）、「下次直接复制」、「复制文本」；
 *  Shift+C 触发识别、Ctrl+C 复制、ESC 关闭；右侧选中文字时左侧原图对应行高亮；
 *  默认复制全部后关闭窗口、复制选中部分后保留窗口。
 */
(function () {
  'use strict';
  var overlay = null, imgData = null, imgEl = null, baseMask = null, fullImg = null;
  var pendingAutoAction = '';   // 原生浮层送来的小图：ocr / translate 自动执行
  var autoWhole = false;        // 原生浮层已框好：这张图本身就是选区，不裁也不铺全屏
  var inlineTranslate = false;  // 微信式：译文不弹窗，算好后回填到浮层选区原位
  var autoPhysW = 0, autoPhysH = 0;   // 选区物理像素尺寸（原生直绘按它对齐）
  var drawing = false, moved = false, sx = 0, sy = 0;
  var selBox = null, shotBar = null, dimLabel = null, autoBox = null, magBox = null, magCanvas = null, magInfo = null;
  var handles = [];
  var sel = null;                 // {x,y,w,h}，CSS 像素，相对浮层左上角
  var resizing = null;            // {dir, x, y, orig}
  var winRects = [];              // 主进程枚举的窗口矩形（CSS 像素）
  var cfg = { targetLang: 'zh', ocrLang: 'chi_sim+eng' };
  var pixKeyHandler = null;
  var pixUpdate = null;            // 已打开的识别窗口：原地更新文本，避免再弹一个
  var pixResize = null;
  var pixDrag = { move: null, up: null };
  var inShotWin = /(^|\/)shot\.html$/.test(location.pathname) || location.pathname === '/shot';

  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function toast(msg) {
    var t = document.getElementById('toast'); if (!t) return;
    // 结果面板模式窗口只有一小块，底部提示条会压住面板/译文，直接不弹
    if (autoWhole) return;
    t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.add('hidden'); }, 3600);
  }
  function injectStyle() {
    if (document.getElementById('shot-style')) return;
    var s = document.createElement('style'); s.id = 'shot-style';
    s.textContent =
      '.shot-overlay{position:fixed;inset:0;z-index:200;background:transparent;cursor:crosshair;overflow:hidden;user-select:none;-webkit-user-select:none}' +
      '.shot-img{position:absolute;left:0;top:0;image-rendering:auto;pointer-events:none;z-index:201}' +
      '.shot-base{position:absolute;inset:0;background:rgba(0,0,0,.42);pointer-events:none;z-index:202}' +
      '.shot-auto{position:absolute;display:none;border:2px solid #2f7cf6;box-shadow:0 0 0 1px rgba(255,255,255,.55) inset;pointer-events:none;z-index:204}' +
      '.shot-auto::after{content:attr(data-size);position:absolute;left:0;top:-22px;background:#2f7cf6;color:#fff;font-size:11px;padding:2px 7px;border-radius:4px;white-space:nowrap}' +
      '.shot-sel{position:absolute;border:1px solid #2f7cf6;background:transparent;box-shadow:0 0 0 9999px rgba(0,0,0,.46);box-sizing:border-box;display:none;pointer-events:none;z-index:205}' +
      '.shot-hd{position:absolute;width:9px;height:9px;background:#fff;border:1px solid #2f7cf6;border-radius:2px;display:none;pointer-events:auto;z-index:208}' +
      '.shot-hd[data-d="nw"],.shot-hd[data-d="se"]{cursor:nwse-resize}' +
      '.shot-hd[data-d="ne"],.shot-hd[data-d="sw"]{cursor:nesw-resize}' +
      '.shot-hd[data-d="n"],.shot-hd[data-d="s"]{cursor:ns-resize}' +
      '.shot-hd[data-d="w"],.shot-hd[data-d="e"]{cursor:ew-resize}' +
      '.shot-dim{position:absolute;display:none;background:rgba(0,0,0,.82);color:#fff;font-size:12px;padding:3px 7px;border-radius:5px;pointer-events:none;z-index:206;white-space:nowrap}' +
      '.shot-mag{position:absolute;display:none;width:132px;background:rgba(18,18,18,.96);border:1px solid #555;border-radius:6px;pointer-events:none;z-index:209;padding:4px;box-shadow:0 4px 14px rgba(0,0,0,.5)}' +
      '.shot-mag canvas{display:block;width:132px;height:96px;image-rendering:pixelated;border-radius:3px}' +
      '.shot-mag .mi{font-size:10px;color:#ddd;margin-top:3px;text-align:center;font-family:Consolas,monospace}' +
      '.shot-bar{position:absolute;display:none;background:#252525;color:#eee;border-radius:9px;padding:5px;gap:5px;box-shadow:0 6px 22px rgba(0,0,0,.5);z-index:210;align-items:center;white-space:nowrap}' +
      '.shot-bar button{border:0;background:#383838;color:#eee;border-radius:6px;padding:7px 11px;cursor:pointer;font-size:13px}' +
      '.shot-bar button:hover{background:#4b4b4b}' +
      '.shot-bar button.pri{background:#2f7cf6;color:#fff}' +
      '.shot-bar small{opacity:.65;font-size:10px;margin-left:3px;font-weight:normal}' +
      '.shot-bar .sep{width:1px;height:20px;background:#4a4a4a;margin:0 2px}' +
      // 微信式翻译：译文按原文字块逐块覆盖（背景取原图颜色），而不是一整块深色蒙版
      '.shot-wx-img{position:absolute;z-index:220;pointer-events:none;border-radius:2px}' +
      '.shot-wx-loading{position:absolute;z-index:221;background:rgba(255,255,255,.90);color:#333;display:flex;' +
      'align-items:center;justify-content:center;gap:9px;font-size:14px;pointer-events:none}' +
      '.shot-wx-loading .spin{width:16px;height:16px;border:2px solid #cdd3da;border-top-color:#2f7cf6;' +
      'border-radius:50%;animation:wx-spin .8s linear infinite}' +
      '@keyframes wx-spin{to{transform:rotate(360deg)}}' +
      '.shot-wx-bar{position:absolute;z-index:222;display:flex;gap:4px;align-items:center;background:#fff;color:#333;' +
      'border-radius:8px;padding:4px;box-shadow:0 4px 18px rgba(0,0,0,.35);white-space:nowrap}' +
      '.shot-wx-bar button{border:0;background:#f1f3f5;color:#333;border-radius:6px;padding:6px 10px;cursor:pointer;font-size:12px}' +
      '.shot-wx-bar button:hover{background:#e3e8ef}' +
      '.shot-wx-bar button.on{background:#2f7cf6;color:#fff}' +
      '.shot-wx-bar .hint{font-size:11px;color:#8a9099;padding:0 6px}' +
      '.shot-close{position:absolute;top:10px;right:12px;color:#ddd;font-size:22px;cursor:pointer;z-index:230;background:rgba(0,0,0,.45);width:30px;height:30px;border-radius:50%;line-height:28px;text-align:center}' +
      // 面板模式（原生浮层直通）下的错误卡：窗口很小，没有别的地方显示失败原因
      '.shot-auto-err{position:absolute;left:8px;right:8px;top:8px;z-index:240;background:#fff;color:#c0392b;' +
      'border-radius:8px;padding:10px 14px;font-size:13px;line-height:1.6;box-shadow:0 6px 20px rgba(0,0,0,.35);white-space:normal}' +
      // ---- PixPin 式「文字识别」窗口（浅色独立窗口） ----
      '.pix-win{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:300;width:min(980px,94vw);height:min(650px,88vh);' +
      'background:#fff;color:#23262b;border-radius:12px;box-shadow:0 20px 64px rgba(0,0,0,.5);display:flex;flex-direction:column;overflow:hidden;' +
      'font-size:13px;cursor:default;user-select:text;-webkit-user-select:text}' +
      '.pix-title{display:flex;align-items:center;gap:10px;padding:10px 14px;border-bottom:1px solid #e6e8eb;background:#fafbfc;cursor:move;flex:none}' +
      '.pix-title b{font-size:14px}' +
      '.pix-title .st{margin-left:auto;color:#8a9099;font-size:12px}' +
      '.pix-title .x{border:0;background:transparent;color:#666;font-size:20px;line-height:20px;cursor:pointer;padding:0 4px}' +
      '.pix-tools{display:flex;align-items:center;gap:8px;padding:7px 14px;border-bottom:1px solid #eef0f2;flex:none;flex-wrap:wrap}' +
      '.pix-tools button{border:1px solid #dfe3e8;background:#fff;color:#333;border-radius:6px;padding:5px 10px;cursor:pointer;font-size:12px}' +
      '.pix-tools button:hover{background:#f2f5f9}' +
      '.pix-tools label{font-size:12px;color:#555;display:flex;align-items:center;gap:4px;cursor:pointer}' +
      '.pix-menu{position:absolute;z-index:320;background:#fff;border:1px solid #dfe3e8;border-radius:8px;box-shadow:0 8px 26px rgba(0,0,0,.18);padding:8px 10px;min-width:210px;display:none}' +
      '.pix-menu .mh{font-size:11px;color:#8a9099;margin:4px 0 6px}' +
      '.pix-menu label{display:flex;align-items:center;gap:6px;font-size:12px;padding:3px 0;cursor:pointer}' +
      '.pix-menu .row{display:flex;gap:4px;margin:4px 0}' +
      '.pix-menu .row button{flex:1;border:1px solid #dfe3e8;background:#fff;border-radius:5px;padding:4px 2px;cursor:pointer;font-size:11px}' +
      '.pix-menu .row button.on{background:#2f7cf6;border-color:#2f7cf6;color:#fff}' +
      '.pix-body{display:flex;flex:1;min-height:0}' +
      '.pix-canvas{width:46%;border-right:1px solid #e6e8eb;background:#f4f5f7;display:flex;align-items:center;justify-content:center;overflow:hidden;padding:12px;flex:none}' +
      // 尺寸由 JS 按容器精确算出后写到 wrap / img 上；用 inline-block + max-width:100%
      // 会形成 shrink-to-fit 循环，图片按原始像素显示并被 overflow:hidden 裁掉一截。
      '.pix-imgwrap{position:relative;display:block;line-height:0;flex:none}' +
      '.pix-imgwrap img{display:block;width:auto;height:auto}' +
      '.pix-lines{position:absolute;inset:0;pointer-events:none}' +
      '.pix-linebox{position:absolute;border:1px solid transparent;border-radius:2px;pointer-events:auto;cursor:pointer}' +
      '.pix-linebox:hover{border-color:rgba(47,124,246,.6)}' +
      '.pix-linebox.hl{background:rgba(47,124,246,.26);border-color:#2f7cf6}' +
      '.pix-edit{flex:1;display:flex;min-width:0;padding:10px}' +
      '.pix-edit textarea{flex:1;width:100%;background:#fff;color:#23262b;border:1px solid #e2e5e9;border-radius:7px;padding:10px 12px;' +
      'font-size:14px;line-height:1.75;resize:none;outline:none;cursor:text;font-family:"Microsoft YaHei","Segoe UI",sans-serif}' +
      '.pix-edit textarea:focus{border-color:#2f7cf6}' +
      '.pix-foot{display:flex;align-items:center;gap:10px;padding:9px 14px;border-top:1px solid #e6e8eb;background:#fafbfc;flex:none;flex-wrap:wrap}' +
      '.pix-foot select{border:1px solid #dfe3e8;border-radius:6px;padding:5px 8px;background:#fff;color:#333;font-size:12px}' +
      '.pix-foot label{font-size:12px;color:#555;display:flex;align-items:center;gap:5px;cursor:pointer}' +
      '.pix-foot .hint{font-size:11px;color:#9aa0a8}' +
      '.pix-foot .copy{margin-left:auto;border:0;background:#2f7cf6;color:#fff;border-radius:7px;padding:8px 20px;cursor:pointer;font-size:13px;font-weight:600}' +
      '.pix-foot .copy:hover{background:#1f6ae0}' +
      // ---- 微信式「文字识别」小卡片：只放文本，不铺双栏大窗 ----
      '.ocr-card{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:min(560px,92vw);height:min(620px,86vh);' +
      'background:#fff;color:#23262b;border-radius:10px;display:flex;flex-direction:column;' +
      'overflow:hidden;font-size:13px;box-shadow:0 10px 34px rgba(0,0,0,.35);cursor:default;user-select:text;-webkit-user-select:text}' +
      '.ocr-card .hd{display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid #eceff2;background:#fafbfc;flex:none}' +
      '.ocr-card .hd b{font-size:13px}' +
      '.ocr-card .hd{cursor:move}' +
      '.ocr-card .hd .st{margin-left:auto;font-size:11px;color:#8a9099}' +
      '.ocr-card .hd .img{border:1px solid #dfe3e8;background:#fff;color:#444;border-radius:6px;padding:3px 8px;font-size:11px;cursor:pointer}' +
      '.ocr-card .hd .img.on{background:#2f7cf6;border-color:#2f7cf6;color:#fff}' +
      '.ocr-card .hd .x{border:0;background:transparent;font-size:18px;color:#777;cursor:pointer;line-height:18px;padding:0 2px}' +
      // 原文图：识别卡片必须能把原图和结果对着看（以前只剩一段文字，没法核对）
      '.ocr-card .pane{position:relative;flex:none;max-height:42vh;overflow:auto;background:#eef1f4;' +
      'border-bottom:1px solid #eceff2;line-height:0;text-align:center}' +
      '.ocr-card .pane.hide{display:none}' +
      '.ocr-card .pane .wrap{position:relative;display:inline-block;line-height:0;max-width:100%}' +
      '.ocr-card .pane img{display:block;max-width:100%;max-height:40vh;width:auto;height:auto;margin:0 auto}' +
      '.ocr-card .pane .lns{position:absolute;inset:0;pointer-events:none}' +
      '.ocr-card .pane .ln{position:absolute;background:rgba(47,124,246,.26);border:1px solid #2f7cf6;' +
      'border-radius:2px;pointer-events:none}' +
      '.ocr-card textarea{flex:1;width:100%;border:0;outline:none;resize:none;padding:10px 12px;font-size:14px;line-height:1.7;' +
      'color:#23262b;background:#fff;font-family:"Microsoft YaHei","Segoe UI",sans-serif}' +
      '.ocr-card .ft{display:flex;align-items:center;gap:8px;padding:8px 12px;border-top:1px solid #eceff2;background:#fafbfc;flex:none}' +
      '.ocr-card .ft .hint{font-size:11px;color:#9aa0a8}' +
      '.ocr-card .ft button{margin-left:auto;border:0;background:#2f7cf6;color:#fff;border-radius:7px;padding:7px 16px;font-size:13px;cursor:pointer}';
    document.head.appendChild(s);
  }

  function init() {
    injectStyle();
    // 只在独立截图浮层里屏蔽右键菜单；主窗口也加载了本脚本，不能全局禁用右键
    if (inShotWin) {
      document.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    }
    if (window.desktop && window.desktop.onShot) {
      window.desktop.onShot(function (payload) { openCapture(payload); });
    }
    // 浮层隐藏复用时清干净，下次打开不会残留上次的选区/识别窗口
    if (window.desktop && window.desktop.onShotReset) {
      window.desktop.onShotReset(function () { closeOverlay(true); closePix(false); closeCard(); });
    }
    if (window.desktop && window.desktop.shotcfgGet) {
      window.desktop.shotcfgGet().then(function (c) {
        if (c && c.targetLang) cfg.targetLang = c.targetLang;
        if (c && c.ocrLang) cfg.ocrLang = c.ocrLang;
      }).catch(function () {});
    }
  }

  function requestClose() {
    if (inShotWin && window.desktop && window.desktop.shotClose) {
      try { window.desktop.shotClose(); } catch (e) {}
    }
  }
  // 识别小卡片是自己挂在 body 上的，窗口复用时必须显式清掉，否则下次截图还挂在上一次的内容
  function closeCard() {
    cardDragOff = null;
    document.querySelectorAll('.ocr-card').forEach(function (n) { n.remove(); });
  }
  // 渲染端把原图真正画好后再告诉主进程 show，避免黑窗闪一下。
  // 注意：浮层此时还是隐藏窗口，Chromium 会暂停 requestAnimationFrame，
  // 所以这里用 img.decode() + 短定时器竞速，绝不能等 rAF（否则要等主进程超时兜底）。
  function notifyReady() {
    if (!window.desktop || !window.desktop.shotRendered) return;
    var sent = false;
    function fire() {
      if (sent) return;
      sent = true;
      try { window.desktop.shotRendered(); } catch (e) {}
    }
    try {
      if (imgEl && imgEl.decode) imgEl.decode().then(fire).catch(fire);
      else if (imgEl && imgEl.complete) fire();
      else if (imgEl) imgEl.addEventListener('load', fire, { once: true });
    } catch (e) { /* 走定时器兜底 */ }
    setTimeout(fire, 120);
  }

  // 兼容：字符串(单屏) / {dataUrl}(新版) / {vw,vh,screens}(旧版多屏拼合)
  function composeImage(payload) {
    if (typeof payload === 'string') return Promise.resolve(payload);
    if (payload && payload.dataUrl) return Promise.resolve(payload.dataUrl);
    if (payload && payload.screens && payload.screens.length === 1) return Promise.resolve(payload.screens[0].dataUrl);
    return new Promise(function (resolve) {
      if (!payload || !payload.screens || !payload.screens.length) { resolve(''); return; }
      var canvas = document.createElement('canvas');
      canvas.width = payload.vw; canvas.height = payload.vh;
      var ctx = canvas.getContext('2d');
      var pending = payload.screens.length;
      payload.screens.forEach(function (s) {
        var im = new Image();
        im.onload = function () {
          try { ctx.drawImage(im, s.x, s.y, s.w, s.h); } catch (e) {}
          if (--pending === 0) resolve(canvas.toDataURL('image/png'));
        };
        im.onerror = function () { if (--pending === 0) resolve(canvas.toDataURL('image/png')); };
        im.src = s.dataUrl;
      });
    });
  }

  function openCapture(payload) {
    var act = (payload && payload.autoAction) || '';
    closeOverlay(true);
    closePix(false);
    closeCard();
    pendingAutoAction = '';
    // 原生浮层已经框好了：主进程只开了一块「结果面板大小」的窗口，
    // 这里绝不能再把图铺满整屏（那就是用户看到的「弹框是全屏的」）。
    autoWhole = (act === 'ocr' || act === 'translate');
    document.body.classList.toggle('shot-quiet', autoWhole);
    winRects = (payload && typeof payload === 'object' && Array.isArray(payload.windows)) ? payload.windows : [];
    composeImage(payload).then(function (dataUrl) {
      if (!dataUrl) { toast('截图为空，请重试'); notifyReady(); return; }
      // 微信式识别卡片：小窗只放文本，不铺双栏大窗
      if (act === 'ocr' && payload && payload.compact) { notifyReady(); showTextCard(dataUrl, payload); return; }
      if (autoWhole) openAutoPanel(dataUrl, act, payload);
      else reallyOpen(dataUrl);
    });
  }

  // 原生浮层直通：不建整屏底图、不出工具条，直接跑识别 / 翻译
  function openAutoPanel(dataUrl, act, payload) {
    autoWhole = true;
    inlineTranslate = !!(payload && payload.inline);
    var rc0 = (payload && payload.rect) || null;
    autoPhysW = (rc0 && rc0[2]) || 0;
    autoPhysH = (rc0 && rc0[3]) || 0;
    document.body.classList.add('shot-quiet');
    imgData = dataUrl;
    fullImg = new Image();
    imgEl = null; sel = null;
    // 窗口可能为了给工具条腾地方而向上扩了一格，图要按这个偏移仍然对齐原屏幕位置
    var offY = Math.max(0, parseInt((payload && payload.imgOffY) || 0, 10) || 0);
    if (act === 'translate') {
      // 翻译窗口正好盖住选区：图 1:1 贴左上角，底部那 52px 留给「译文/复制/保存」条，
      // 译文仍然按原位置盖在原文上（不弹窗）。
      overlay = document.createElement('div');
      overlay.className = 'shot-overlay';
      overlay.style.cursor = 'default';
      overlay.innerHTML = '<img class="shot-img" src="' + dataUrl + '">';
      document.body.appendChild(overlay);
      imgEl = overlay.querySelector('.shot-img');
      document.addEventListener('keydown', onKey);
      overlay.addEventListener('contextmenu', function (e) { e.preventDefault(); closeOverlay(); });

      var started = false;
      function begin() {
        if (started || !overlay) return;
        started = true;
        // 必须等解码完再量尺寸：dataURL 是异步解码的，刚赋值时 naturalWidth 还是 0，
        // 按 0 算出来就是 1×1 像素 —— 这正是「译文没盖住原文、什么都看不到」的根因。
        var dpr = window.devicePixelRatio || 1;
        var nw = fullImg.naturalWidth || imgEl.naturalWidth || 0;
        var nh = fullImg.naturalHeight || imgEl.naturalHeight || 0;
        var W = Math.round(nw / dpr) || overlay.clientWidth;
        var H = Math.round(nh / dpr) || Math.max(1, overlay.clientHeight - 52);
        imgEl.style.width = W + 'px';
        imgEl.style.height = H + 'px';
        imgEl.style.position = 'absolute';
        imgEl.style.left = '0px';
        imgEl.style.top = offY + 'px';
        sel = { x: 0, y: offY, w: W, h: H };
        notifyReady();
        doTranslate();
      }
      fullImg.src = dataUrl;
      if (fullImg.decode) fullImg.decode().then(begin).catch(begin);
      else fullImg.onload = begin;
      setTimeout(begin, 500);   // 兜底：解码异常也照样开始翻译，不能一直转圈
      return;
    }
    // 文字识别：窗口里只放识别结果面板
    notifyReady();
    setTimeout(function () { doOcr(); }, 20);
  }

  // 原图按物理像素 1:1 显示：截图是物理分辨率，窗口 CSS = 物理 / devicePixelRatio
  function fitImage1to1() {
    if (!imgEl) return;
    var dpr = window.devicePixelRatio || 1;
    var nw = imgEl.naturalWidth / dpr;
    var nh = imgEl.naturalHeight / dpr;
    if (nw > 0 && nh > 0 && Math.abs(nw - window.innerWidth) < 3 && Math.abs(nh - window.innerHeight) < 3) {
      imgEl.style.width = nw + 'px';
      imgEl.style.height = nh + 'px';
    } else {
      imgEl.style.width = '100%';
      imgEl.style.height = '100%';
    }
  }

  var HD = ['nw', 'n', 'ne', 'w', 'e', 'sw', 's', 'se'];

  function reallyOpen(dataUrl) {
    // 浮层窗口是复用的，顶部提示的淡出动画要重置，否则第二次截图就不显示了
    var tip = document.getElementById('shot-tip');
    if (tip) { tip.style.animation = 'none'; void tip.offsetWidth; tip.style.animation = ''; }
    imgData = dataUrl;
    fullImg = new Image(); fullImg.src = dataUrl;
    sel = null; resizing = null; drawing = false; moved = false;
    overlay = document.createElement('div');
    overlay.className = 'shot-overlay';
    overlay.innerHTML =
      '<img class="shot-img" src="' + dataUrl + '">' +
      '<div class="shot-base"></div>' +
      '<div class="shot-auto"></div>' +
      '<div class="shot-sel"></div>' +
      HD.map(function (d) { return '<div class="shot-hd" data-d="' + d + '"></div>'; }).join('') +
      '<div class="shot-dim"></div>' +
      '<div class="shot-mag"><canvas width="132" height="96"></canvas><div class="mi"></div></div>' +
      '<div class="shot-bar">' +
      '  <button class="b-ocr pri">📋 提取文字<small>Shift+C</small></button>' +
      '  <button class="b-trans pri">🌐 翻译<small>T</small></button>' +
      '  <button class="b-rw">🛠 识别台账</button>' +
      '  <span class="sep"></span>' +
      '  <button class="b-copy" title="复制图片到剪贴板">复制</button>' +
      '  <button class="b-save" title="另存为 PNG">保存</button>' +
      '  <button class="b-redo" title="重新框选">重框</button>' +
      '  <button class="b-cancel">取消</button>' +
      '</div>' +
      '<div class="shot-close">×</div>';
    document.body.appendChild(overlay);
    imgEl = overlay.querySelector('.shot-img');
    baseMask = overlay.querySelector('.shot-base');
    selBox = overlay.querySelector('.shot-sel');
    shotBar = overlay.querySelector('.shot-bar');
    dimLabel = overlay.querySelector('.shot-dim');
    autoBox = overlay.querySelector('.shot-auto');
    magBox = overlay.querySelector('.shot-mag');
    magCanvas = magBox.querySelector('canvas');
    magInfo = magBox.querySelector('.mi');
    handles = [].slice.call(overlay.querySelectorAll('.shot-hd'));
    if (imgEl.complete && imgEl.naturalWidth) fitImage1to1();
    else imgEl.addEventListener('load', fitImage1to1);
    window.addEventListener('resize', fitImage1to1);

    overlay.addEventListener('contextmenu', function (e) { e.preventDefault(); closeOverlay(); });
    overlay.addEventListener('dblclick', function (e) {
      e.preventDefault();
      if (!copyWxImage()) copySelection();   // 译文在屏幕上时，双击复制的是译文图
    });
    document.addEventListener('keydown', onKey);

    overlay.addEventListener('mousedown', function (e) {
      if (e.button !== 0) return;
      if (e.target.closest && e.target.closest('.shot-bar')) return;
      if (e.target.classList && e.target.classList.contains('shot-close')) return;
      if (e.target.classList && e.target.classList.contains('shot-hd')) { startResize(e); return; }
      drawing = true; moved = false;
      if (baseMask) baseMask.style.display = 'none';
      hideAuto(); hideBar(); magBox.style.display = 'none';
      var r = overlay.getBoundingClientRect();
      sx = e.clientX - r.left; sy = e.clientY - r.top;
      setSel(sx, sy, 0, 0, true);
    });
    overlay.addEventListener('mousemove', function (e) {
      var r = overlay.getBoundingClientRect();
      var x = e.clientX - r.left, y = e.clientY - r.top;
      if (resizing) { moveResize(x, y); return; }
      if (drawing) {
        if (Math.abs(x - sx) > 3 || Math.abs(y - sy) > 3) moved = true;
        setSel(Math.min(sx, x), Math.min(sy, y), Math.abs(x - sx), Math.abs(y - sy), true);
      } else {
        showAuto(x, y);
        showMag(x, y);
      }
    });
    overlay.addEventListener('mouseup', function () {
      if (resizing) { resizing = null; placeBar(); return; }
      if (!drawing) return;
      drawing = false;
      var r = overlay.getBoundingClientRect();
      if (!moved || sel.w < 6 || sel.h < 6) {
        // 单击 = 直接选中指针下的窗口（PixPin 同款），找不到就整屏
        var hit = hitWindow(sx, sy) || { x: 0, y: 0, w: r.width, h: r.height };
        setSel(hit.x, hit.y, hit.w, hit.h, false);
      }
      dimLabel.style.display = 'none';
      placeBar();
    });

    overlay.querySelector('.shot-close').addEventListener('click', function () { closeOverlay(); });
    shotBar.querySelector('.b-cancel').addEventListener('click', function () { closeOverlay(); });
    shotBar.querySelector('.b-redo').addEventListener('click', function () { resetSelection(); });
    shotBar.querySelector('.b-ocr').addEventListener('click', function () { doOcr(); });
    shotBar.querySelector('.b-trans').addEventListener('click', function () { doTranslate(); });
    shotBar.querySelector('.b-rw').addEventListener('click', function () { doRepairLedger(); });
    shotBar.querySelector('.b-copy').addEventListener('click', function () { copySelection(); });
    shotBar.querySelector('.b-save').addEventListener('click', function () { saveSelection(); });
    notifyReady();

    // 原生浮层已经框好小图：这里直接把整张图作为选区，自动跑识别/翻译，不再让用户二次框选。
    var auto = pendingAutoAction;
    pendingAutoAction = '';
    if (auto === 'ocr' || auto === 'translate') {
      setSel(0, 0, overlay.clientWidth, overlay.clientHeight, false);
      placeBar();
      setTimeout(function () {
        if (!overlay) return;
        if (auto === 'translate') doTranslate(); else doOcr();
      }, 80);
    }
  }

  function onKey(e) {
    if (!overlay) return;
    if (e.key === 'Escape') { e.preventDefault(); closeOverlay(); return; }
    // PixPin：框选后按 Shift+C 直接进文字识别
    if (e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && String(e.key).toLowerCase() === 'c') {
      e.preventDefault(); doOcr(); return;
    }
    if (!e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && String(e.key).toLowerCase() === 't') {
      e.preventDefault(); doTranslate(); return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!copyWxImage()) copySelection();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 's') { e.preventDefault(); saveSelection(); }
  }

  // ---------- 自动识别窗口 + 放大镜 ----------
  function hitWindow(x, y) {
    var best = null;
    for (var i = 0; i < winRects.length; i++) {
      var r = winRects[i];
      if (x >= r.x && y >= r.y && x <= r.x + r.w && y <= r.y + r.h) {
        if (!best || r.w * r.h < best.w * best.h) best = r;
      }
    }
    return best;
  }
  function hideAuto() { if (autoBox) autoBox.style.display = 'none'; }
  function showAuto(x, y) {
    var r = hitWindow(x, y);
    if (!r) { hideAuto(); return; }
    autoBox.style.display = 'block';
    autoBox.style.left = r.x + 'px'; autoBox.style.top = r.y + 'px';
    autoBox.style.width = r.w + 'px'; autoBox.style.height = r.h + 'px';
    autoBox.dataset.size = Math.round(r.w) + ' × ' + Math.round(r.h) + '　单击选中整个窗口';
  }
  function showMag(x, y) {
    if (!fullImg || !fullImg.naturalWidth || !magCanvas) return;
    var w = overlay.clientWidth, h = overlay.clientHeight;
    var kx = fullImg.naturalWidth / w, ky = fullImg.naturalHeight / h;
    var srcX = Math.round(x * kx), srcY = Math.round(y * ky);
    var ctx = magCanvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#111'; ctx.fillRect(0, 0, 132, 96);
    try {
      ctx.drawImage(fullImg, srcX - 8, srcY - 6, 16, 12, 0, 0, 132, 96);
      var px = ctx.getImageData(66, 48, 1, 1).data;
      var hex = '#' + [px[0], px[1], px[2]].map(function (n) {
        return ('0' + n.toString(16)).slice(-2);
      }).join('').toUpperCase();
      ctx.strokeStyle = 'rgba(47,124,246,.9)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(66, 0); ctx.lineTo(66, 96); ctx.moveTo(0, 48); ctx.lineTo(132, 48); ctx.stroke();
      magInfo.textContent = Math.round(x) + ',' + Math.round(y) + '  ' + hex;
    } catch (e) { magInfo.textContent = Math.round(x) + ',' + Math.round(y); }
    var mx = Math.min(w - 145, x + 20), my = Math.min(h - 125, y + 20);
    magBox.style.left = Math.max(4, mx) + 'px';
    magBox.style.top = Math.max(4, my) + 'px';
    magBox.style.display = 'block';
  }

  // ---------- 选区与手柄 ----------
  function clampSel(s) {
    var w = overlay.clientWidth, h = overlay.clientHeight;
    s.x = Math.max(0, Math.min(w - 1, s.x));
    s.y = Math.max(0, Math.min(h - 1, s.y));
    s.w = Math.max(0, Math.min(w - s.x, s.w));
    s.h = Math.max(0, Math.min(h - s.y, s.h));
    return s;
  }
  function setSel(x, y, w, h, showLabel) {
    sel = clampSel({ x: x, y: y, w: w, h: h });
    selBox.style.display = 'block';
    selBox.style.left = sel.x + 'px'; selBox.style.top = sel.y + 'px';
    selBox.style.width = sel.w + 'px'; selBox.style.height = sel.h + 'px';
    positionHandles();
    dimLabel.textContent = Math.round(sel.w) + ' × ' + Math.round(sel.h);
    dimLabel.style.left = Math.max(2, Math.min(overlay.clientWidth - 90, sel.x + 6)) + 'px';
    dimLabel.style.top = Math.max(2, sel.y - 26) + 'px';
    dimLabel.style.display = showLabel ? 'block' : 'none';
  }
  function positionHandles() {
    if (!sel) return;
    var pts = {
      nw: [sel.x, sel.y], n: [sel.x + sel.w / 2, sel.y], ne: [sel.x + sel.w, sel.y],
      w: [sel.x, sel.y + sel.h / 2], e: [sel.x + sel.w, sel.y + sel.h / 2],
      sw: [sel.x, sel.y + sel.h], s: [sel.x + sel.w / 2, sel.y + sel.h],
      se: [sel.x + sel.w, sel.y + sel.h]
    };
    handles.forEach(function (el) {
      var p = pts[el.dataset.d];
      el.style.display = 'block';
      el.style.left = (p[0] - 5) + 'px'; el.style.top = (p[1] - 5) + 'px';
    });
  }
  function startResize(e) {
    if (!sel) return;
    var r = overlay.getBoundingClientRect();
    resizing = {
      dir: e.target.dataset.d,
      x: e.clientX - r.left, y: e.clientY - r.top,
      orig: { x: sel.x, y: sel.y, w: sel.w, h: sel.h }
    };
    hideBar(); hideAuto();
    e.preventDefault(); e.stopPropagation();
  }
  function moveResize(x, y) {
    var o = resizing.orig, d = resizing.dir;
    var nx = o.x, ny = o.y, nw = o.w, nh = o.h;
    var dx = x - resizing.x, dy = y - resizing.y;
    if (d.indexOf('w') !== -1) { nx = o.x + dx; nw = o.w - dx; }
    if (d.indexOf('e') !== -1) { nw = o.w + dx; }
    if (d.indexOf('n') !== -1) { ny = o.y + dy; nh = o.h - dy; }
    if (d.indexOf('s') !== -1) { nh = o.h + dy; }
    if (nw < 10) { if (d.indexOf('w') !== -1) nx = o.x + o.w - 10; nw = 10; }
    if (nh < 10) { if (d.indexOf('n') !== -1) ny = o.y + o.h - 10; nh = 10; }
    setSel(nx, ny, nw, nh, true);
  }
  function hideBar() { if (shotBar) shotBar.style.display = 'none'; }
  function placeBar() {
    if (!sel || !shotBar) return;
    shotBar.style.display = 'flex';
    var barW = shotBar.offsetWidth || 460, barH = shotBar.offsetHeight || 40;
    var w = overlay.clientWidth, h = overlay.clientHeight;
    var left = Math.max(4, Math.min(w - barW - 4, sel.x));
    var top = sel.y + sel.h + 9;
    if (top + barH > h - 4) top = Math.max(4, sel.y - barH - 9);
    shotBar.style.left = left + 'px';
    shotBar.style.top = top + 'px';
    magBox.style.display = 'none';
  }
  function resetSelection() {
    if (!overlay) return;
    sel = null; drawing = false; moved = false;
    selBox.style.display = 'none'; dimLabel.style.display = 'none';
    handles.forEach(function (el) { el.style.display = 'none'; });
    hideBar(); hideAuto();
    if (baseMask) baseMask.style.display = 'block';
  }

  // OCR 裁剪始终基于「原图原始像素」，不会被显示尺寸影响
  function selFrac() {
    if (autoWhole) return { px: 0, py: 0, pw: 1, ph: 1 };
    var r = overlay.getBoundingClientRect();
    return {
      px: Math.max(0, Math.min(1, sel.x / r.width)),
      py: Math.max(0, Math.min(1, sel.y / r.height)),
      pw: Math.max(0.001, Math.min(1, sel.w / r.width)),
      ph: Math.max(0.001, Math.min(1, sel.h / r.height))
    };
  }
  function crop(f) {
    return new Promise(function (resolve) {
      var im = new Image();
      im.onload = function () {
        var cx = Math.max(0, Math.round(f.px * im.naturalWidth));
        var cy = Math.max(0, Math.round(f.py * im.naturalHeight));
        var cw = Math.max(1, Math.min(im.naturalWidth - cx, Math.round(f.pw * im.naturalWidth)));
        var ch = Math.max(1, Math.min(im.naturalHeight - cy, Math.round(f.ph * im.naturalHeight)));
        var c = document.createElement('canvas'); c.width = cw; c.height = ch;
        c.getContext('2d').drawImage(im, cx, cy, cw, ch, 0, 0, cw, ch);
        resolve(c.toDataURL('image/png'));
      };
      im.onerror = function () { resolve(''); };
      im.src = imgData;
    });
  }
  // 要送去识别/翻译的图：原生浮层模式下整张图就是选区，不必再裁
  function region() {
    if (autoWhole) return Promise.resolve(imgData);
    return crop(selFrac());
  }
  // 工程图 / 表格截图里有大量长直线（表格线、引线），tesseract 会把它们和文字连成
  // 「横跨整幅图的一大行」，行框全错 → 译文就会摊成一行大字、位置全跑掉。
  // 先把细长直线抹掉只留笔画再识别，行 bbox 才能精确落到每一处文字上。
  // 只在「识别」时用干净图；最终覆盖图仍用原始 cd，线条和边框会完整保留。
  function cleanLines(cd) {
    return new Promise(function (resolve) {
      var im = new Image();
      im.onload = function () {
        var W = im.naturalWidth, H = im.naturalHeight;
        if (W < 8 || H < 8) { resolve(cd); return; }
        var c = document.createElement('canvas'); c.width = W; c.height = H;
        var ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(im, 0, 0);
        var d;
        try { d = ctx.getImageData(0, 0, W, H).data; }
        catch (e) { resolve(cd); return; }
        var n = W * H, dark = new Uint8Array(n), clr = new Uint8Array(n), nd = 0;
        for (var i = 0; i < n; i++) {
          var p = i * 4;
          var lum = d[p] * 0.299 + d[p + 1] * 0.587 + d[p + 2] * 0.114;
          dark[i] = (d[p + 3] > 40 && lum < 165) ? 1 : 0;
          if (dark[i]) nd++;
        }
        // 深色背景（暗色主题）不处理，否则整张图都会被当成一条线
        if (nd > n * 0.45) { resolve(cd); return; }
        var RUN = Math.max(28, Math.round(Math.min(W, H) * 0.10));
        function markRow(y, x0, x1) { for (var x = x0; x < x1; x++) clr[y * W + x] = 1; }
        function markCol(x, y0, y1) { for (var y = y0; y < y1; y++) clr[y * W + x] = 1; }
        for (var yy = 0; yy < H; yy++) {
          var run = 0;
          for (var xx = 0; xx <= W; xx++) {
            if (xx < W && dark[yy * W + xx]) run++;
            else { if (run > RUN) markRow(yy, xx - run, xx); run = 0; }
          }
        }
        for (var x2 = 0; x2 < W; x2++) {
          var run2 = 0;
          for (var y2 = 0; y2 <= H; y2++) {
            if (y2 < H && dark[y2 * W + x2]) run2++;
            else { if (run2 > RUN) markCol(x2, y2 - run2, y2); run2 = 0; }
          }
        }
        for (var k = 0; k < n; k++) {
          if (clr[k]) { var q = k * 4; d[q] = 255; d[q + 1] = 255; d[q + 2] = 255; d[q + 3] = 255; }
        }
        ctx.putImageData(new ImageData(new Uint8ClampedArray(d), W, H), 0, 0);
        resolve(c.toDataURL('image/png'));
      };
      im.onerror = function () { resolve(cd); };
      im.src = cd;
    });
  }
  function needSel() {
    if (autoWhole) return true;
    if (!overlay || !sel || sel.w < 6 || sel.h < 6) { toast('先拖动框选一块区域'); return false; }
    return true;
  }

  function ocrFailMsg(e) {
    var m = (e && e.message) || '';
    if (m.indexOf('NO_TEXT') >= 0)
      return '没识别到文字：框选区域内没有可识别内容，换一块更清晰的文字区域试试。';
    if (m.indexOf('OCR_NO_ADDON') >= 0)
      return '识别引擎未加载（缺少原生模块），请重装应用。';
    if (m.indexOf('OCR_INIT_FAIL') >= 0)
      return '识别模型加载失败：' + m.replace('OCR_INIT_FAIL:', '');
    return '识别失败：' + m;
  }
  function transFailMsg(e) {
    var m = (e && e.message) || '';
    if (m.indexOf('TRANS_ALL_FAIL') >= 0)
      return '翻译没成功：所有行都被翻译通道限流了，稍等几秒再按 T 重试（或在设置里切到本机离线模型）。';
    if (m.indexOf('FREE_NETWORK') >= 0 || m.indexOf('FREE_BAD_RESPONSE') >= 0 || m.indexOf('FREE_FAILED') >= 0)
      return '翻译失败：免费公共翻译通道没连上。';
    if (m.indexOf('FREE_QUOTA') >= 0) return '翻译失败：免费通道今日额度用完，明天或切本机离线模型再试。';
    return '翻译失败：' + m;
  }

  function callOcrRich(cd, lang) {
    if (window.desktop.shotOcrRich) return window.desktop.shotOcrRich(cd, lang).then(function (r) {
      if (typeof r === 'string') return { text: r, lines: [] };
      return { text: (r && r.text) || '', lines: (r && Array.isArray(r.lines)) ? r.lines : [] };
    });
    return window.desktop.shotOcr(cd, lang).then(function (t) { return { text: t || '', lines: [] }; });
  }
  function doOcr() {
    if (!needSel() || !window.desktop) return;
    toast('识别中…');
    region().then(function (cd) {
      if (!cd) throw new Error('EMPTY_CROP');
      // 先立刻弹出识别窗口，别让用户以为没反应；识别完再刷新成真正的文本。
      closeOverlay(true);   // 关选区浮层但不关窗口，识别窗口还要显示
      showPixPin(cd, { text: '正在识别…', lines: [], status: '识别中…' }, cfg.ocrLang);
      // 同样先去表格线 / 引线，工程图的行框才不会连成一大片
      return cleanLines(cd).then(function (clean) {
        return callOcrRich(clean, cfg.ocrLang).then(function (rich) { return { cd: cd, rich: rich }; });
      });
    }).then(function (res) {
      try {
        if (localStorage.getItem('pd.shot.autoCopy') === '1') {
          copyText(res.rich.text); requestClose(); return;
        }
      } catch (e) {}
      if (pixUpdate) pixUpdate(res.rich, cfg.ocrLang);
      else showPixPin(res.cd, res.rich, cfg.ocrLang);
    }).catch(function (e) {
      // 面板模式下没有底部提示条可看，把错误直接写进面板里
      if (autoWhole) {
        var msg = '识别失败：' + ((e && e.message) || e);
        var bad = { text: msg, lines: [], status: '识别失败' };
        if (pixUpdate) pixUpdate(bad, cfg.ocrLang);
        else showPixPin(imgData, bad, cfg.ocrLang);
        return;
      }
      closePix(false); toast(ocrFailMsg(e));
    });
  }

  function doTranslate() {
    if (!needSel() || !window.desktop) return;
    if (!overlay) return;
    var snap = { x: sel.x, y: sel.y, w: sel.w, h: sel.h };
    clearWx();
    showWxLoading(snap);
    // 翻译场景按「中英俄混合」识别：本机会额外跑一路俄文模型（有英文对照时俄文行自动丢弃）；
    // 若缺语言包，主进程的 resolveLang 会自动退回已有语种，不会卡在联网下载。
    var ocrL = (cfg.ocrLang === 'chi_sim') ? 'chi_sim+eng+rus' : cfg.ocrLang;
    region().then(function (cd) {
      if (!cd) throw new Error('EMPTY_CROP');
      // 识别用去线后的干净图（行框才准），覆盖仍用原图（线条完整）
      return cleanLines(cd).then(function (clean) {
        return callOcrRich(clean, ocrL).then(function (rich) { return { cd: cd, rich: rich }; });
      });
    }).then(function (res) {
      var rich = res.rich;
      if (!rich.text || !rich.text.trim()) throw new Error('NO_TEXT');
      var to = pickTargetLang(rich.text);
      // 微信是一行对一行贴回原位，绝不把多行并成一段重排 → 以 OCR 行 bbox 为最小单位
      var rows = buildRows(rich.lines);
      // 引擎没给出行坐标时才退回「整段覆盖」
      if (!rows.length) rows = [{ x: 0, y: 0, w: 0, h: 0, full: true, text: rich.text, skip: false }];
      return translateRows(rows, to).then(function (tr) {
        return { cd: res.cd, rows: rows, tr: tr, to: to };
      });
    }).then(function (r) {
      // 一行都没翻出来（通道全挂 / 限流）就别回填：否则用户看到的是「原样没变」的图
      var act = r.rows.filter(function (x) { return !x.skip && !x.full; });
      if (act.length && act.every(function (x) { return x.fail; })) throw new Error('TRANS_ALL_FAIL');
      // 位图合成只作兜底：原生浮层不可用时才走
      function bitmapFallback() {
        return composeTranslated(r.cd, r.rows, r.tr).then(function (out) {
          if (!overlay) return;
          if (window.desktop && window.desktop.shotDump) {
            var hs = r.rows.map(function (x) { return x.h; }).sort(function (a, b) { return a - b; });
            window.desktop.shotDump(out, {
              sel: [snap.w, snap.h], dpr: window.devicePixelRatio,
              rows: r.rows.length, rowH: [hs[0], hs[hs.length >> 1], hs[hs.length - 1]],
              fails: r.rows.filter(function (x) { return x.fail; }).length,
              skips: r.rows.filter(function (x) { return x.skip; }).length,
              fallback: true, at: new Date().toISOString()
            }).catch(function () {});
          }
          if (inlineTranslate && window.desktop && window.desktop.shotAutoResult) {
            return window.desktop.shotAutoResult(out);
          }
          renderWx(snap, out, r.tr.join('\n'), r.to, r.rows.length);
        });
      }
      // 微信同款：原生浮层拿到「每行位置 + 字号 + 底色」，自己在冻结画面上写字。
      // 不传图、不缩放 —— 位置永远等于选区，字号永远跟原行高。
      if (inlineTranslate && window.desktop && window.desktop.shotAutoText) {
        return layoutItems(r.cd, r.rows, r.tr, autoPhysW, autoPhysH).then(function (lay) {
          if (!overlay) return;                     // 用户中途按 ESC，结果直接丢弃
          if (!lay.items.length) throw new Error('NO_LAYOUT');
          return window.desktop.shotAutoText(lay).then(function (res2) {
            if (res2 && res2.ok) return;
            return bitmapFallback();
          }, function () { return bitmapFallback(); });
        });
      }
      return bitmapFallback();
    }).catch(function (e) {
      clearWx();
      var m = (e && e.message) || '';
      var msg = (m === 'NO_TEXT' || m === 'EMPTY_CROP') ? '没识别到文字，试试把文字框得更准一点'
        : /OCR|NO_TEXT/.test(m) ? ocrFailMsg(e) : transFailMsg(e);
      // 面板模式没有底部提示条，直接在选区位置盖一张错误卡
      if (inlineTranslate && window.desktop && window.desktop.shotAutoFail) {
        window.desktop.shotAutoFail(msg).catch(function () {});
        return;
      }
      if (autoWhole) showAutoError(msg); else toast(msg);
    });
  }

  function showAutoError(msg) {
    if (!overlay) return;
    var d = document.createElement('div');
    d.className = 'shot-auto-err';
    d.textContent = msg;
    overlay.appendChild(d);
  }

  // 框选一张台账截图 → 落盘 → 交给主窗口的返修台账页自动识别。
  // 只负责把图片送过去，识别/写表仍走台账那套独立的 RapidOCR，不碰截图翻译链路。
  function doRepairLedger() {
    if (!needSel() || !window.desktop || !window.desktop.shotToRw) {
      toast('请在桌面应用中使用识别台账'); return;
    }
    crop(selFrac()).then(function (cd) {
      if (!cd) { toast('图片为空，请重新框选'); return; }
      return window.desktop.shotToRw(cd).then(function (r) {
        if (!r || !r.ok) { toast('送入台账失败：' + ((r && r.error) || '未知')); return; }
        closeOverlay();  // 关截图浮层，主窗口已由主进程切到返修台账页
        toast('已送到返修台账，正在识别…');
      });
    }).catch(function (e) { toast('送入台账失败：' + e.message); });
  }

  function copySelection() {
    if (!overlay) return;
    var f = sel ? selFrac() : { px: 0, py: 0, pw: 1, ph: 1 };
    crop(f).then(function (cd) {
      if (!cd) { toast('复制失败：图片为空'); return; }
      if (!window.desktop || !window.desktop.shotCopyImage) { toast('请在桌面应用中操作'); return; }
      return window.desktop.shotCopyImage(cd).then(function (r) {
        if (r && r.ok) { closeOverlay(); toast('已复制图片到剪贴板'); }
        else toast('复制失败：' + ((r && r.error) || '未知'));
      });
    }).catch(function (e) { toast('复制失败：' + e.message); });
  }
  function saveSelection() {
    if (!needSel() || !window.desktop || !window.desktop.shotSaveImage) return;
    crop(selFrac()).then(function (cd) {
      if (!cd) { toast('保存失败：图片为空'); return; }
      return window.desktop.shotSaveImage(cd).then(function (r) {
        if (r && r.ok) { closeOverlay(); toast('已保存到 ' + r.path); }
        else if (!r || !r.canceled) toast('保存失败：' + ((r && r.error) || '未知'));
      });
    }).catch(function (e) { toast('保存失败：' + e.message); });
  }

  function fallbackCopy(t) {
    var ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch (e) {} ta.remove();
  }
  function copyText(t) {
    if (navigator.clipboard) navigator.clipboard.writeText(t).then(function () { toast('已复制'); }, function () { fallbackCopy(t); });
    else fallbackCopy(t);
  }

  // ================= PixPin 式「文字识别」窗口 =================
  // 原生识别模型固定中英混合，不再有语种选择（保留一项让旧界面结构不变）
  var PIX_LANGS = [
    { v: 'chi_sim+eng', n: '中英混合（自动）' }
  ];
  function pixPrefs() {
    try {
      var o = JSON.parse(localStorage.getItem('pd.shot.pix') || '{}');
      return {
        showImage: o.showImage !== false,
        para: o.para || 'smart',
        noSpace: !!o.noSpace,
        fontSize: o.fontSize || 'm',
        closeAfterAll: o.closeAfterAll !== false,
        closeAfterSel: !!o.closeAfterSel,
        copyOnClose: !!o.copyOnClose
      };
    } catch (e) {
      return { showImage: true, para: 'smart', noSpace: false, fontSize: 'm', closeAfterAll: true, closeAfterSel: false, copyOnClose: false };
    }
  }
  function savePixPrefs(p) { try { localStorage.setItem('pd.shot.pix', JSON.stringify(p)); } catch (e) {} }
  function joinLine(a, b) {
    if (!a) return b; if (!b) return a;
    var ascii = /[A-Za-z0-9]/;
    return (ascii.test(a.slice(-1)) && ascii.test(b.charAt(0))) ? a + ' ' + b : a + b;
  }
  function applyLayout(raw, p) {
    var lines = String(raw || '').replace(/\r/g, '').split('\n');
    var out;
    if (p.para === 'merge') {
      out = lines.filter(function (l) { return l.trim(); }).reduce(joinLine, '');
    } else if (p.para === 'keep') {
      out = lines.join('\n');
    } else {                                  // 智能分段（PixPin 默认）
      var paras = [], cur = '';
      lines.forEach(function (l) {
        var t = l.trim();
        if (!t) { if (cur) { paras.push(cur); cur = ''; } }
        else cur = joinLine(cur, t);
      });
      if (cur) paras.push(cur);
      out = paras.join('\n\n');
    }
    if (p.noSpace) out = out.replace(/[ \t\u3000]+/g, '');
    return out;
  }
  function closePix(closeWindow) {
    pixUpdate = null;
    if (pixKeyHandler) { document.removeEventListener('keydown', pixKeyHandler, true); pixKeyHandler = null; }
    if (pixResize) window.removeEventListener('resize', pixResize);
    pixResize = null;
    if (pixDrag.move) document.removeEventListener('mousemove', pixDrag.move);
    if (pixDrag.up) document.removeEventListener('mouseup', pixDrag.up);
    pixDrag.move = null; pixDrag.up = null;
    document.querySelectorAll('.pix-win, .pix-menu').forEach(function (n) { n.remove(); });
    var tip = document.getElementById('shot-tip'); if (tip) tip.style.display = '';
    if (closeWindow !== false) requestClose();
  }

  // 卡片拖动：混合版截图是主窗口内的 DOM 浮层，没有独立浮窗窗口可移动，
  // 所以用纯 JS 直接拖 DOM 卡片（改 left/top）。原生独立窗口版仍走 shotCardDrag* 接口。
  // 绝不能拿 e.screenX 算位移：两块屏缩放不同时它是物理像素，一拖就跳 —— 用 clientX/Y。
  var cardDragOff = null;
  function bindCardDrag(header) {
    if (!header) return;
    var card = header.closest('.ocr-card') || header.parentElement;
    var nativeDrag = !!(window.desktop && window.desktop.shotCardDragStart &&
                        typeof window.desktop.shotCardDragStart === 'function');
    header.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      if (e.target.closest('button')) return;
      cardDragOff = true;
      try { header.setPointerCapture(e.pointerId); } catch (err) {}
      var r = card.getBoundingClientRect();
      // 先把 transform 定位折算成绝对 left/top，之后拖动只动 left/top
      card.style.transform = 'none';
      card.style.left = r.left + 'px';
      card.style.top = r.top + 'px';
      card._drag = { sx: e.clientX, sy: e.clientY, ox: r.left, oy: r.top };
      if (nativeDrag) { try { window.desktop.shotCardDragStart(); } catch (err) {} }
      e.preventDefault();
    });
    header.addEventListener('pointermove', function (e) {
      if (!cardDragOff || !card._drag) return;
      if (nativeDrag) {
        try { window.desktop.shotCardDragMove(); } catch (err) {}
        return;
      }
      var d = card._drag;
      var w = card.offsetWidth, h = card.offsetHeight;
      var nx = d.ox + (e.clientX - d.sx);
      var ny = d.oy + (e.clientY - d.sy);
      // 至少留一截在视口里，别把卡片拖到点不到的地方
      nx = Math.max(-w + 80, Math.min(window.innerWidth - 80, nx));
      ny = Math.max(0, Math.min(window.innerHeight - 44, ny));
      card.style.left = nx + 'px';
      card.style.top = ny + 'px';
    });
    function endDrag() {
      if (!cardDragOff) return;
      cardDragOff = null;
      if (card._drag) card._drag = null;
      if (nativeDrag) { try { window.desktop.shotCardDragEnd(); } catch (err) {} }
    }
    header.addEventListener('pointerup', endDrag);
    header.addEventListener('pointercancel', endDrag);
  }

  // 微信式「提取文字」小卡片：窗口只有 460 宽，贴在选区旁边，上面放原文图、下面放可编辑文本
  function showTextCard(cd, payload) {
    closePix(false);
    closeOverlay(true);
    autoWhole = true;
    document.body.classList.add('shot-quiet');
    var showImg = true;
    try { showImg = localStorage.getItem('pd.shot.ocrImg') !== '0'; } catch (e) {}
    var card = document.createElement('div');
    card.className = 'ocr-card';
    card.innerHTML =
      '<div class="hd"><b>文字识别</b><span class="st" data-st>识别中…</span>' +
      '<button class="img" data-img title="显示 / 隐藏原文图">原文图</button>' +
      '<button class="x" data-x title="关闭（ESC）">×</button></div>' +
      '<div class="pane" data-pane><div class="wrap"><img data-src alt="原文"><div class="lns" data-lines></div></div></div>' +
      '<textarea data-text spellcheck="false" placeholder="正在识别…"></textarea>' +
      '<div class="ft"><span class="hint">拖标题栏移动 · 选中文字对应原文高亮</span>' +
      '<button data-copy>复制全部</button></div>';
    document.body.appendChild(card);
    var ta = card.querySelector('[data-text]');
    var st = card.querySelector('[data-st]');
    var pane = card.querySelector('[data-pane]');
    var im = card.querySelector('[data-src]');
    var lns = card.querySelector('[data-lines]');
    var btnImg = card.querySelector('[data-img]');
    im.src = cd;
    pane.classList.toggle('hide', !showImg);
    btnImg.classList.toggle('on', showImg);
    bindCardDrag(card.querySelector('.hd'));
    ta.focus();

    var lines = [];
    function setText(rich, errMsg) {
      if (errMsg) {
        ta.value = '';
        ta.placeholder = errMsg;
        st.textContent = '识别失败';
        lines = [];
        drawLines();
        return;
      }
      ta.value = (rich && rich.text) || '';
      ta.placeholder = '没有识别到文字';
      st.textContent = ta.value ? (ta.value.replace(/\s/g, '').length + ' 字 · 可编辑') : '未识别到文字';
      lines = (rich && rich.lines) || [];
      drawLines();
    }
    // 行框按「显示尺寸」等比换算成百分比，卡片换行/折叠也都跟着对
    function drawLines() {
      if (!im.naturalWidth || !lines.length) { lns.innerHTML = ''; return; }
      var W = im.naturalWidth, H = im.naturalHeight;
      lns.innerHTML = lines.map(function (l) {
        var x = Math.max(0, l.x / W * 100), y = Math.max(0, l.y / H * 100);
        var w = Math.max(0.5, l.w / W * 100), h = Math.max(0.5, l.h / H * 100);
        return '<div class="ln" data-t="' + esc(l.text || '') + '" style="left:' + x + '%;top:' + y +
          '%;width:' + w + '%;height:' + h + '%"></div>';
      }).join('');
    }
    if (im.complete && im.naturalWidth) drawLines(); else im.addEventListener('load', drawLines);
    // 右侧选中文字 → 原文图对应行高亮（和 PixPin 识别窗口一致）
    function highlight() {
      var s = (ta.value || '').substring(ta.selectionStart, ta.selectionEnd).replace(/\s+/g, '');
      [].slice.call(lns.querySelectorAll('.ln')).forEach(function (n) {
        var t = String(n.dataset.t || '').replace(/\s+/g, '');
        n.style.background = (s && t && (s.indexOf(t) >= 0 || t.indexOf(s) >= 0)) ? 'rgba(47,124,246,.42)' : '';
      });
    }
    ['select', 'mouseup', 'keyup'].forEach(function (ev) { ta.addEventListener(ev, highlight); });

    function copyAll() {
      var t = ta.value || '';
      if (!t.trim()) return;
      copyText(t);
    }
    card.querySelector('[data-x]').addEventListener('click', function () { requestClose(); });
    card.querySelector('[data-copy]').addEventListener('click', copyAll);
    btnImg.addEventListener('click', function () {
      showImg = !showImg;
      pane.classList.toggle('hide', !showImg);
      btnImg.classList.toggle('on', showImg);
      try { localStorage.setItem('pd.shot.ocrImg', showImg ? '1' : '0'); } catch (e) {}
      drawLines();
    });
    ta.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'c' || e.key === 'C')) return;   // 有选区就走系统复制
      if (e.key === 'Escape') { e.preventDefault(); requestClose(); }
    });
    // 卡片模式下没有别的地方显示失败原因，识别结果直接写进 textarea
    var ocrL = (cfg.ocrLang === 'chi_sim') ? 'chi_sim+eng+rus' : cfg.ocrLang;
    cleanLines(cd).then(function (clean) {
      return callOcrRich(clean, ocrL);
    }).then(function (rich) {
      setText(rich);
      try {
        if (localStorage.getItem('pd.shot.autoCopy') === '1' && ta.value.trim()) {
          copyText(ta.value); requestClose();
        }
      } catch (e) {}
    }).catch(function (e) {
      setText(null, '识别失败：' + ((e && e.message) || e));
    });
  }

  function showPixPin(cd, rich, lang) {
    closePix(false);
    // 顶部提示条 z-index 比识别窗口高，会压住标题栏，打开识别窗口时先收起来
    var tip = document.getElementById('shot-tip'); if (tip) tip.style.display = 'none';
    var p = pixPrefs();
    var rawText = rich.text || '';
    var lines = rich.lines || [];
    var statusText = rich.status || '识别完成 · 可对照原图修改';
    var curLang = lang || cfg.ocrLang;
    var win = document.createElement('div');
    win.className = 'pix-win';
    win.innerHTML =
      '<div class="pix-title"><b>📋 文字识别</b>' +
      '  <span class="st" data-status>' + esc(statusText) + '</span>' +
      '  <button class="x" data-x title="关闭（ESC）">×</button></div>' +
      '<div class="pix-tools">' +
      '  <label><input type="checkbox" data-showimg ' + (p.showImage ? 'checked' : '') + '> 显示原始图片</label>' +
      '  <button data-layout>排版 ▾</button>' +
      '  <button data-settings>设置 ▾</button>' +
      '  <span class="st" style="margin-left:auto;color:#8a9099;font-size:11px">Ctrl+C 复制 · ESC 关闭</span>' +
      '</div>' +
      '<div class="pix-body">' +
      '  <div class="pix-canvas" data-canvas>' +
      '    <div class="pix-imgwrap"><img src="' + cd + '"><div class="pix-lines" data-lines></div></div>' +
      '  </div>' +
      '  <div class="pix-edit"><textarea data-text spellcheck="false"></textarea></div>' +
      '</div>' +
      '<div class="pix-foot">' +
      '  <span>识别语言</span><select data-lang>' +
      PIX_LANGS.map(function (l) { return '<option value="' + l.v + '"' + (l.v === curLang ? ' selected' : '') + '>' + l.n + '</option>'; }).join('') +
      '  </select>' +
      '  <label><input type="checkbox" data-next> 下次直接复制</label>' +
      '  <span class="hint">切换语言会用当前图片重新识别</span>' +
      '  <button class="copy" data-copy>复制文本</button>' +
      '</div>' +
      '<div class="pix-menu" data-layout-menu>' +
      '  <div class="mh">文本布局（改动会重新生成结果）</div>' +
      '  <div class="row" data-para>' +
      '    <button data-v="smart">智能分段</button><button data-v="merge">合并换行</button><button data-v="keep">保留换行</button></div>' +
      '  <label><input type="checkbox" data-nospace> 移除空格</label>' +
      '  <div class="mh" style="margin-top:8px">文字大小（只影响显示）</div>' +
      '  <div class="row" data-size>' +
      '    <button data-v="s">小</button><button data-v="m">中</button><button data-v="l">大</button></div>' +
      '</div>' +
      '<div class="pix-menu" data-settings-menu>' +
      '  <div class="mh">复制与关闭</div>' +
      '  <label><input type="checkbox" data-closeall> 复制全部文本后关闭窗口</label>' +
      '  <label><input type="checkbox" data-closesel> 复制选中文本后关闭窗口</label>' +
      '  <label><input type="checkbox" data-copyonclose> 关闭窗口时复制文本</label>' +
      '</div>';
    document.body.appendChild(win);

    var ta = win.querySelector('[data-text]');
    var status = win.querySelector('[data-status]');
    var canvas = win.querySelector('[data-canvas]');
    var lineBox = win.querySelector('[data-lines]');
    var menuLayout = win.querySelector('[data-layout-menu]');
    var menuSettings = win.querySelector('[data-settings-menu]');
    ta.value = applyLayout(rawText, p);
    ta.style.fontSize = ({ s: '12px', m: '14px', l: '17px' })[p.fontSize] || '14px';
    try {
      win.querySelector('[data-next]').checked = localStorage.getItem('pd.shot.autoCopy') === '1';
    } catch (e) {}
    win.querySelector('[data-nospace]').checked = p.noSpace;
    win.querySelector('[data-closeall]').checked = p.closeAfterAll;
    win.querySelector('[data-closesel]').checked = p.closeAfterSel;
    win.querySelector('[data-copyonclose]').checked = p.copyOnClose;
    syncButtons();

    function syncButtons() {
      win.querySelectorAll('[data-para] button').forEach(function (b) { b.classList.toggle('on', b.dataset.v === p.para); });
      win.querySelectorAll('[data-size] button').forEach(function (b) { b.classList.toggle('on', b.dataset.v === p.fontSize); });
    }
    var resizeHandler = null;
    function fitImage() {
      var im = win.querySelector('.pix-imgwrap img');
      var wrap = win.querySelector('.pix-imgwrap');
      if (!im || !wrap || !im.naturalWidth || !im.naturalHeight) return;
      var cw = Math.max(40, canvas.clientWidth - 24), ch = Math.max(40, canvas.clientHeight - 24);
      var W = im.naturalWidth, H = im.naturalHeight;
      var sc = Math.min(cw / W, ch / H, 1);
      var w = Math.max(1, Math.round(W * sc)), h = Math.max(1, Math.round(H * sc));
      wrap.style.width = w + 'px'; wrap.style.height = h + 'px';
      im.style.width = w + 'px'; im.style.height = h + 'px';
    }
    function drawLines() {
      if (!lines.length) { fitImage(); return; }
      var im = win.querySelector('.pix-imgwrap img');
      if (!im || !im.naturalWidth || !im.naturalHeight) {
        im.addEventListener('load', drawLines, { once: true }); return;
      }
      fitImage();
      var W = im.naturalWidth, H = im.naturalHeight;
      lineBox.innerHTML = lines.map(function (l) {
        var x = Math.max(0, Math.min(100, l.x / W * 100));
        var y = Math.max(0, Math.min(100, l.y / H * 100));
        var w = Math.max(0, Math.min(100 - x, l.w / W * 100));
        var h = Math.max(0, Math.min(100 - y, l.h / H * 100));
        return '<div class="pix-linebox" data-t="' + esc(l.text) + '" style="left:' + x + '%;top:' + y + '%;width:' + w + '%;height:' + h + '%"></div>';
      }).join('');
      lineBox.querySelectorAll('.pix-linebox').forEach(function (n) {
        n.addEventListener('click', function () {
          lineBox.querySelectorAll('.pix-linebox').forEach(function (x) { x.classList.remove('hl'); });
          n.classList.add('hl');
        });
        n.addEventListener('dblclick', function () { copyText(n.dataset.t || ''); });
      });
    }
    var imEl0 = win.querySelector('.pix-imgwrap img');
    if (imEl0) imEl0.addEventListener('load', function () { fitImage(); }, { once: true });
    drawLines();
    // 识别完成时原地刷新，不要关掉再新建一个窗口（否则看起来像又弹了一个）
    pixUpdate = function (nextRich, nextLang) {
      rawText = (nextRich && nextRich.text) || '';
      lines = (nextRich && nextRich.lines) || [];
      curLang = nextLang || curLang;
      status.textContent = (nextRich && nextRich.status) || '识别完成 · 可对照原图修改';
      ta.value = applyLayout(rawText, p);
      lineBox.innerHTML = '';
      drawLines();
    };
    pixResize = function () { fitImage(); };
    window.addEventListener('resize', pixResize);
    // 右侧选中文字 → 左侧原图对应行高亮（PixPin 同款）
    function highlightFromSelection() {
      var s = (ta.value || '').substring(ta.selectionStart, ta.selectionEnd).replace(/\s+/g, '');
      lineBox.querySelectorAll('.pix-linebox').forEach(function (n) {
        var t = String(n.dataset.t || '').replace(/\s+/g, '');
        n.classList.toggle('hl', !!(s && t && (s.indexOf(t) >= 0 || t.indexOf(s) >= 0)));
      });
    }
    ['select', 'mouseup', 'keyup'].forEach(function (ev) { ta.addEventListener(ev, highlightFromSelection); });

    function doCopy() {
      var selected = ta.value.substring(ta.selectionStart, ta.selectionEnd);
      var text = selected || ta.value;
      if (!text) { toast('没有可复制的文字'); return; }
      copyText(text);
      var closeIt = selected ? p.closeAfterSel : p.closeAfterAll;
      if (closeIt) closePix(true);
      else { status.textContent = '已复制' + (selected ? '选中部分' : '全部') + ' · 窗口保留'; }
    }
    function redoOcr(newLang) {
      var use = newLang || cfg.ocrLang;
      status.textContent = '正在重新识别…';
      callOcrRich(cd, use).then(function (r) {
        rawText = r.text || ''; lines = r.lines || [];
        ta.value = applyLayout(rawText, p);
        lineBox.innerHTML = ''; drawLines();
        status.textContent = '识别完成 · 可对照原图修改';
      }).catch(function (e) { status.textContent = ocrFailMsg(e); toast(ocrFailMsg(e)); });
    }

    win.querySelector('[data-copy]').addEventListener('click', doCopy);
    win.querySelector('[data-x]').addEventListener('click', function () { closePix(true); });
    win.querySelector('[data-showimg]').addEventListener('change', function () {
      p.showImage = this.checked; savePixPrefs(p);
      canvas.style.display = this.checked ? 'flex' : 'none';
    });
    canvas.style.display = p.showImage ? 'flex' : 'none';
    win.querySelector('[data-lang]').addEventListener('change', function () {
      curLang = this.value || cfg.ocrLang; redoOcr(curLang);
    });
    win.querySelector('[data-next]').addEventListener('change', function () {
      try { localStorage.setItem('pd.shot.autoCopy', this.checked ? '1' : '0'); } catch (e) {}
      toast(this.checked ? '已开启：下次识别完直接复制' : '已关闭');
    });
    win.querySelector('[data-layout]').addEventListener('click', function (e) {
      e.stopPropagation();
      menuSettings.style.display = 'none';
      var on = menuLayout.style.display !== 'none';
      menuLayout.style.display = on ? 'none' : 'block';
      if (!on) { menuLayout.style.left = '14px'; menuLayout.style.top = '84px'; }
    });
    win.querySelector('[data-settings]').addEventListener('click', function (e) {
      e.stopPropagation();
      menuLayout.style.display = 'none';
      var on = menuSettings.style.display !== 'none';
      menuSettings.style.display = on ? 'none' : 'block';
      if (!on) { menuSettings.style.left = '100px'; menuSettings.style.top = '84px'; }
    });
    win.addEventListener('click', function (e) {
      if (!e.target.closest('.pix-menu') && !e.target.closest('[data-layout]') && !e.target.closest('[data-settings]')) {
        menuLayout.style.display = 'none'; menuSettings.style.display = 'none';
      }
    });
    win.querySelectorAll('[data-para] button').forEach(function (b) {
      b.addEventListener('click', function () {
        p.para = b.dataset.v; savePixPrefs(p); syncButtons();
        ta.value = applyLayout(rawText, p); toast('已按「' + b.textContent + '」重新排版');
      });
    });
    win.querySelectorAll('[data-size] button').forEach(function (b) {
      b.addEventListener('click', function () {
        p.fontSize = b.dataset.v; savePixPrefs(p); syncButtons();
        ta.style.fontSize = ({ s: '12px', m: '14px', l: '17px' })[p.fontSize] + 'px';
      });
    });
    win.querySelector('[data-nospace]').addEventListener('change', function () {
      p.noSpace = this.checked; savePixPrefs(p); ta.value = applyLayout(rawText, p);
    });
    [['[data-closeall]', 'closeAfterAll'], ['[data-closesel]', 'closeAfterSel'], ['[data-copyonclose]', 'copyOnClose']]
      .forEach(function (pair) {
        win.querySelector(pair[0]).addEventListener('change', function () { p[pair[1]] = this.checked; savePixPrefs(p); });
      });

    // 标题栏可拖动（PixPin 是独立窗口，可挪位置对照别处内容）
    var title = win.querySelector('.pix-title');
    var drag = null;
    title.addEventListener('mousedown', function (e) {
      if (e.target.closest('button') || e.target.closest('label')) return;
      var r = win.getBoundingClientRect();
      drag = { x: e.clientX, y: e.clientY, left: r.left, top: r.top };
      win.style.transform = 'none'; win.style.left = r.left + 'px'; win.style.top = r.top + 'px';
    });
    pixDrag.move = function (e) {
      if (!drag) return;
      win.style.left = Math.max(0, drag.left + e.clientX - drag.x) + 'px';
      win.style.top = Math.max(0, drag.top + e.clientY - drag.y) + 'px';
    };
    pixDrag.up = function () { drag = null; };
    document.addEventListener('mousemove', pixDrag.move);
    document.addEventListener('mouseup', pixDrag.up);

    pixKeyHandler = function (e) {
      if (!document.body.contains(win)) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePix(true); return; }
      if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'c') {
        // 让 textarea 的原生复制也能工作，但由我们决定复制后是否关窗
        e.preventDefault(); e.stopPropagation(); doCopy();
      }
    };
    document.addEventListener('keydown', pixKeyHandler, true);
  }

  // ================= 微信式「截图翻译」 =================
  // 微信的做法：识别选区里的每个文字块 → 逐块翻译 → 用取样自原图的底色把原文盖掉、
  // 在原位置按接近原文的字号写译文，可一键切回原文。旧版是一整块深色半透明蒙版，差得远。
  var wxState = null;

  function clearWx() {
    wxState = null;
    if (!overlay) return;
    ['.shot-wx-img', '.shot-wx-bar', '.shot-wx-loading'].forEach(function (s) {
      [].slice.call(overlay.querySelectorAll(s)).forEach(function (n) { n.remove(); });
    });
  }
  function showWxLoading(snap) {
    var d = document.createElement('div');
    d.className = 'shot-wx-loading';
    d.style.left = snap.x + 'px'; d.style.top = snap.y + 'px';
    d.style.width = snap.w + 'px'; d.style.height = snap.h + 'px';
    d.innerHTML = '<span class="spin"></span><span>正在识别并翻译…</span>';
    overlay.appendChild(d);
    hideBar(); hideAuto();
    if (magBox) magBox.style.display = 'none';
  }
  function zhRatio(s) {
    var t = String(s || ''), n = 0;
    for (var i = 0; i < t.length; i++) if (/[\u3400-\u9fff]/.test(t.charAt(i))) n++;
    return t.length ? n / t.length : 0;
  }
  function pickTargetLang(text) {
    var to = cfg.targetLang || 'zh', zh = zhRatio(text);
    // 微信是「中外互译」：原文已是中文就翻成英文，英文则翻成中文
    if (to === 'zh' && zh > 0.35) return 'en';
    if (to === 'en' && zh < 0.2) return 'zh';
    return to;
  }
  // 图号 / 型号 / 尺寸串（Z-RS7A-400-A1250-E18500-F17000）保持原样，微信也不翻它
  function isCodeLine(t) {
    var s = String(t || '').trim();
    if (!s) return true;
    if (/^[A-Za-z0-9][A-Za-z0-9._\-\/()#:]*$/.test(s) && /\d/.test(s) && /[-_]/.test(s)) return true;
    if (!/[A-Za-z\u0400-\u04FF\u3400-\u9fff]/.test(s)) return true;
    return false;
  }
  // tesseract 偶尔把同一行切成好几段，先把同一基线、水平挨着的碎片并回一行。
  // 注意：这里只并「同一行」，绝不把上下相邻行并成段落 —— 那正是字会跑位的原因。
  function buildRows(lines) {
    var arr = (lines || []).filter(function (l) {
      if (!l || !l.text) return false;
      var t = String(l.text).trim();
      var w = Number(l.w) || 0, h = Number(l.h) || 0;
      var x0 = Number(l.x) || 0;
      var cf = (l.conf === undefined || l.conf === null) ? 1 : (Number(l.conf) || 0);
      if (!t || w < 8 || h < 8) return false;
      // PaddleOCR 给的低置信度短噪声（引线箭头被认成 PUD / 'ubis）。
      // 阈值别调高：误杀正常文字行会留下「没擦掉的原文」，比多翻一行噪声更显眼。
      if (cf > 0 && cf < 0.65 && t.replace(/\s/g, '').length < 8) return false;
      // 标题栏左侧竖排文字碎片
      if (x0 < 30 && w < 32) return false;
      // 又窄又长的一条竖排文字，不是正常文本行
      if (w < 45 && h > 110) return false;
      // 引线箭头被认成的孤立汉字（「东」「八」「小儿」）
      if (/^[\u3400-\u9fff]{1,3}$/.test(t) && (w < 20 || w / h > 2.2)) return false;
      // 纯标点 / 纯符号行
      if (!/[0-9A-Za-z\u0400-\u04FF\u3400-\u9fff]/.test(t)) return false;
      return true;
    }).map(function (l) {
      return {
        text: String(l.text).trim(),
        x: Number(l.x) || 0, y: Number(l.y) || 0,
        x2: (Number(l.x) || 0) + (Number(l.w) || 0),
        y2: (Number(l.y) || 0) + (Number(l.h) || 0),
        w: Number(l.w) || 0, h: Number(l.h) || 0,
        tr: '', skip: false, full: false
      };
    }).sort(function (a, b) { return (a.y - b.y) || (a.x - b.x); });
    var rows = [];
    arr.forEach(function (l) {
      var last = rows[rows.length - 1];
      if (last) {
        var gap = l.x - last.x2;
        var dy = Math.abs((l.y + l.h / 2) - (last.y + last.h / 2));
        var unit = Math.max(l.h, last.h);
        // 同一基线、中间只隔了少量空白 → 是同一行被切开；左右两列间隔极大，不会被误并
        if (dy < unit * 0.55 && gap > -Math.min(12, unit * 0.5) && gap < unit * 1.5) {
          last.text += (/\s$/.test(last.text) ? '' : ' ') + l.text;
          last.x = Math.min(last.x, l.x); last.y = Math.min(last.y, l.y);
          last.x2 = Math.max(last.x2, l.x2); last.y2 = Math.max(last.y2, l.y2);
          last.w = last.x2 - last.x; last.h = last.y2 - last.y;
          return;
        }
      }
      rows.push(l);
    });
    rows.forEach(function (r) { r.skip = isCodeLine(r.text); });
    return rows;
  }
  function cleanTr(t, orig) {
    var s = String(t || '').replace(/[\r\n]+/g, ' ').trim();
    return s || orig;
  }
  function runPool(tasks, limit) {
    var k = 0;
    function next() {
      if (k >= tasks.length) return Promise.resolve();
      var i = k++;
      return Promise.resolve().then(tasks[i]).catch(function () {}).then(next);
    }
    var ps = [];
    for (var i = 0; i < Math.min(limit, tasks.length); i++) ps.push(next());
    return Promise.all(ps);
  }
  // 翻译单行，失败重试：免费大模型档只有 1 并发、偶发 429/超时，断一次就整行留原文，
  // 结果就是用户看到的「一半中文一半俄文」。所以这里必须重试，且逐行兜底只用 1 并发。
  function trOne(text, to, tries) {
    var left = tries || 3;
    function attempt() {
      return window.desktop.shotTranslate(text, 'auto', to).then(function (t) {
        var s = cleanTr(t, '');
        if (!s) throw new Error('TR_EMPTY');
        return s;
      }).catch(function (e) {
        if (left <= 1) throw e;
        left--;
        return new Promise(function (res) { setTimeout(res, 400); }).then(attempt);
      });
    }
    return attempt();
  }
  // 逐行翻译：先尝试一次整段送翻（有上下文、最快），只有引擎严格按原行数返回才采用；
  // 行数对不上就退回逐行，保证「一行原文 → 一行译文」的一一对应，版面绝不重排。
  function translateRows(rows, to) {
    function finish() {
      rows.forEach(function (r) { if (!r.skip && !r.tr) r.fail = true; });
      return rows.map(function (r) { return r.tr || r.text; });
    }
    function perLine() {
      var tasks = rows.map(function (r) {
        return function () {
          if (r.skip || r.full) return Promise.resolve();
          return trOne(r.text, to, 3)
            .then(function (t) { r.tr = t; }, function () { r.fail = true; });
        };
      });
      // 免费档 1 并发，超了直接 429 → 逐行兜底并发只能是 1
      return runPool(tasks, 1).then(finish);
    }
    var act = rows.filter(function (r) { return !r.skip && !r.full; });
    if (!act.length) return Promise.resolve(finish());
    var joined = act.map(function (r) { return r.text; }).join('\n');
    function whole(tries) {
      return window.desktop.shotTranslate(joined, 'auto', to).then(function (all) {
        var parts = String(all || '').split(/\r?\n/).map(function (s) { return s.trim(); });
        if (parts.length !== act.length || !parts.every(function (s) { return s; })) throw new Error('TR_SPLIT');
        var k = 0;
        rows.forEach(function (r) { if (!r.skip && !r.full) r.tr = parts[k++]; });
        return finish();
      }).catch(function (e) {
        if (tries > 1) return new Promise(function (res) { setTimeout(res, 500); }).then(function () { return whole(tries - 1); });
        return perLine();
      });
    }
    return whole(2);
  }
  // 从原图该行取样「亮且占比高」的颜色当背景 —— 那是文字底下的底色，不是笔画
  function sampleBg(ctx, b, W, H) {
    var x0 = Math.max(0, Math.floor(b.x)), y0 = Math.max(0, Math.floor(b.y));
    var w = Math.max(1, Math.min(W - x0, Math.ceil(b.w)));
    var h = Math.max(1, Math.min(H - y0, Math.ceil(b.h)));
    var d;
    try { d = ctx.getImageData(x0, y0, w, h).data; }
    catch (e) { return { bg: '#ffffff', r: 255, g: 255, b: 255 }; }
    var count = d.length / 4, step = Math.max(1, Math.floor(count / 160)), buckets = {};
    for (var p = 0; p < count; p += step) {
      var i = p * 4, r = d[i], g = d[i + 1], bl = d[i + 2];
      var key = (r >> 4) + ',' + (g >> 4) + ',' + (bl >> 4);
      if (!buckets[key]) buckets[key] = { n: 0, r: 0, g: 0, b: 0 };
      var o = buckets[key]; o.n++; o.r += r; o.g += g; o.b += bl;
    }
    // 优先取浅色（纸张/白底），深色桶多半是笔画，不能拿来当背景
    var keys = Object.keys(buckets).filter(function (key) {
      var o = buckets[key]; return (o.r + o.g + o.b) / (3 * o.n) > 140;
    });
    if (!keys.length) keys = Object.keys(buckets);
    if (!keys.length) return { bg: '#ffffff', r: 255, g: 255, b: 255 };
    var best = null;
    keys.forEach(function (key) {
      var o = buckets[key];
      if (!best || o.n > best.n) best = { n: o.n, r: o.r / o.n, g: o.g / o.n, b: o.b / o.n };
    });
    var rr = Math.round(best.r), gg = Math.round(best.g), bb = Math.round(best.b);
    return { bg: 'rgb(' + rr + ',' + gg + ',' + bb + ')', r: rr, g: gg, b: bb };
  }
  // 同一高度带里的相邻列：译文 / 擦除都不能越过它们的左边界
  function rowLimits(r, rows, W) {
    var L = 0, R = W;
    rows.forEach(function (o) {
      if (o === r) return;
      var v = Math.min(o.y + o.h, r.y + r.h) - Math.max(o.y, r.y);
      if (v <= Math.min(o.h, r.h) * 0.45) return;
      if (o.x >= r.x + r.w - 2) R = Math.min(R, o.x - 2);
      if (o.x + o.w <= r.x + 2) L = Math.max(L, o.x + o.w + 2);
    });
    return { L: L, R: R };
  }
  // 原文行的「真实墨迹范围」。OCR 给的 bbox 经常把行首/行尾切掉一截（俄文连笔、斜体、
  // 低对比度都这样），只按 bbox 擦就会漏下「原文尾巴」压在译文旁边 —— 也就是用户看到的
  // 「译文和原文叠在一起、不是原位覆盖」。这里按墨迹向左右扩边：遇到竖线（表格框 / 引线）
  // 或超过约 1.2 行高的空白就停，并且不越过同一行带里相邻列的文字。
  function inkExtend(ctx, W, H, box, limL, limR) {
    var x0 = Math.max(0, Math.floor(box.x)), x1 = Math.min(W, Math.ceil(box.x + box.w));
    var y0 = Math.max(0, Math.floor(box.y)), y1 = Math.min(H, Math.ceil(box.y + box.h));
    var pad = Math.max(2, Math.round(box.h * 0.30));
    var by0 = Math.max(0, y0 - pad), by1 = Math.min(H, y1 + pad);
    var bh = by1 - by0;
    if (bh < 2 || x1 <= x0) return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
    var d;
    try { d = ctx.getImageData(0, by0, W, bh).data; } catch (e) {
      return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
    }
    function inkAt(x, y) {
      var i = (y * W + x) * 4;
      if (d[i + 3] < 40) return false;
      return (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) < 190;
    }
    // 表格横线（贯穿整幅的行）不算文字墨迹：否则每一列都「有墨」，左右扩边会一路
    // 扩到画布边缘，把表格线和隔壁列一起擦掉
    var ruleRow = new Uint8Array(bh);
    for (var ry = 0; ry < bh; ry++) {
      var c = 0;
      for (var rx = 0; rx < W; rx++) { if (inkAt(rx, ry)) c++; }
      if (W > 0 && c > W * 0.7) ruleRow[ry] = 1;
    }
    function inkAt2(x, y) { return ruleRow[y] ? false : inkAt(x, y); }
    function colInk(x) { var n = 0; for (var y = 0; y < bh; y++) if (inkAt2(x, y)) n++; return n; }
    var maxGap = Math.max(8, Math.round(box.h * 1.1));
    var left = x0, gap = 0, x, n;
    for (x = x0 - 1; x >= Math.max(0, limL); x--) {
      n = colInk(x);
      if (n > bh * 0.55) break;                 // 竖线：表格框 / 引线，到此为止
      if (n > 0) { left = x; gap = 0; }
      else if (++gap > maxGap) break;
    }
    var right = x1; gap = 0;
    for (x = x1; x < Math.min(W, limR); x++) {
      n = colInk(x);
      if (n > bh * 0.55) break;
      if (n > 0) { right = x + 1; gap = 0; }
      else if (++gap > maxGap) break;
    }
    // 竖向同样按墨迹收紧：被裁掉一半的标题、引线尾巴都在原 bbox 之外
    // 注意 y 是全局坐标、d 里的行是 band 内相对坐标，换算必须减 by0
    var top = -1, bot = -1;
    for (var y = by0; y < by1; y++) {
      var hit = false;
      if (!ruleRow[y - by0]) {
        for (var xx = left; xx < right; xx++) { if (inkAt2(xx, y - by0)) { hit = true; break; } }
      }
      if (!hit) continue;
      if (top < 0) top = y;
      bot = y + 1;
    }
    if (top < 0) return { x: left, y: y0, w: Math.max(1, right - left), h: Math.max(1, y1 - y0) };
    return { x: left, y: top, w: Math.max(1, right - left), h: Math.max(1, bot - top) };
  }
  // 原生直绘的排版：每行算成「擦除框 + 字号 + 底色」，坐标用图片像素（= 选区物理像素）。
  // 这里不生成任何位图 —— 写字由原生浮层在冻结画面上直接完成，所以没有缩放这一步。
  function layoutItems(cd, rows, translated, physW, physH) {
    return new Promise(function (resolve, reject) {
      var im = new Image();
      im.onload = function () {
        try { resolve(buildLayout(im, rows, translated, physW, physH)); }
        catch (e) { reject(e); }
      };
      im.onerror = function () { reject(new Error('IMG_LOAD')); };
      im.src = cd;
    });
  }

  // 换行时向下能借多少高度：最近的「有横向重叠」的下一行之前
  function belowRoom(r, rows, eb) {
    var y = eb.y + eb.h, room = 1e9;
    rows.forEach(function (o) {
      if (o === r) return;
      var ov = Math.min(o.x + o.w, eb.x + eb.w) - Math.max(o.x, eb.x);
      if (ov <= 0) return;
      if (o.y >= y - 1) room = Math.min(room, o.y - y);
    });
    return room === 1e9 ? eb.h * 1.2 : Math.max(0, room);
  }

  function buildLayout(im, rows, translated, physW, physH) {
    var W = im.naturalWidth, H = im.naturalHeight;
    if (!W || !H) throw new Error('IMG_EMPTY');
    var c = document.createElement('canvas'); c.width = W; c.height = H;
    var ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(im, 0, 0);
    // 图片像素 -> 选区物理像素。正常情况恒等于 1（选区图就是物理像素裁出来的），
    // 只有上游改过图尺寸时才不为 1；这里算一次，原生端就永远按 1:1 画。
    var sx = (physW > 0) ? physW / W : 1;
    var sy = (physH > 0) ? physH / H : 1;
    var items = [];
    function push(it) {
      if (Math.abs(sx - 1) > 0.005 || Math.abs(sy - 1) > 0.005) {
        ['ex', 'ey', 'ew', 'eh', 'tx', 'ty', 'tw', 'th'].forEach(function (k) {
          it[k] = Math.round(it[k] * (k === 'ex' || k === 'ew' || k === 'tx' || k === 'tw' ? sx : sy));
        });
        it.fs = Math.max(7, Math.round(it.fs * sy));
      }
      // 一律裁到「选区」内：任何越界坐标都会让译文画到框外去
      var pw = Math.round(W * sx), ph = Math.round(H * sy);
      if (it.ex < 0) { it.ew += it.ex; it.ex = 0; }
      if (it.ey < 0) { it.eh += it.ey; it.ey = 0; }
      if (it.ex + it.ew > pw) it.ew = pw - it.ex;
      if (it.ey + it.eh > ph) it.eh = ph - it.ey;
      if (it.tx < 0) it.tx = 0;
      if (it.ty < 0) it.ty = 0;
      if (it.tx + it.tw > pw) it.tw = pw - it.tx;
      if (it.ty + it.th > ph) it.th = ph - it.ty;
      if (it.ew < 2 || it.eh < 2 || it.tw < 2 || it.th < 2) return;
      items.push(it);
    }
    // 微信式字号：以「单个物理行高」为基准，不是扩边后的擦除框高。
    // 后者比 OCR 行框高 20~30%，直接用它当字号基准会让中文大一圈、行距被吃掉。
    var hs = rows.filter(function (r) { return !r.skip && !r.full && r.h > 4; })
                 .map(function (r) { return r.h; })
                 .sort(function (a, b) { return a - b; });
    var lineH = hs.length ? Math.max(8, Math.min(60, hs[hs.length >> 1])) : 16;
    var fsBase = Math.max(10, Math.min(24, lineH * 0.72));
    // 没有行框（引擎没给坐标）：整块覆盖一段
    if (!rows.length || rows[0].full) {
      var bg0 = sampleBg(ctx, { x: 2, y: 2, w: W - 4, h: H - 4 }, W, H);
      var fs0 = Math.ceil(fsBase);
      push({ ex: 0, ey: 0, ew: W, eh: H, tx: 6, ty: Math.round(H / 2 - fs0 * 0.6),
             tw: W - 12, th: Math.ceil(fs0 * 1.2), fs: fs0,
             pad: 1, wrap: true, r: bg0.r, g: bg0.g, b: bg0.b, fr: 26, fg: 26, fb: 26,
             text: (translated || []).join(' ') });
      return { imgW: Math.round(W * sx), imgH: Math.round(H * sy), items: items };
    }
    rows.forEach(function (r, i) {
      if (r.skip) return;
      var t = translated[i] || r.text;
      if (!t) return;
      var lim = rowLimits(r, rows, W);
      // 擦除范围按真实墨迹扩边，OCR 的 bbox 常把行尾切掉
      var eb = inkExtend(ctx, W, H, { x: r.x, y: r.y, w: r.w, h: r.h }, lim.L, lim.R);
      var tx0 = Math.max(0, Math.min(W - 1, Math.round(r.x)));   // 文字起点 = 原文行首
      var maxW = Math.max(12, Math.min(W, lim.R) - tx0 - 2);
      var fs = Math.min(fsBase, Math.max(9, eb.h * 0.72));
      var drawW = 0;
      for (var k = 0; k < 10; k++) {
        ctx.font = '500 ' + fs.toFixed(1) + 'px "Microsoft YaHei","Segoe UI",sans-serif';
        drawW = ctx.measureText(t).width;
        if (drawW <= maxW || fs <= 8.5) break;
        fs = Math.max(8.5, fs * 0.88);
      }
      var wrap = drawW > maxW + 1;                       // 缩到最小还放不下 → 允许换行
      // 文字框：高度只占一行，垂直中心 = 原文行中心（不再跟着扩边框涨）
      var th = Math.max(10, Math.ceil(fs * 1.18));
      var ty = Math.round(eb.y + (eb.h - th) / 2);
      var tw = Math.ceil(Math.min(maxW, Math.max(drawW + 2, 12)));
      // 擦除框：至少一整行高，以墨迹中心上下对称扩；保证没有原文残影
      var eh = Math.max(eb.h, Math.ceil(lineH + 2), Math.ceil(fs * 1.25));
      var ey = Math.round(eb.y + (eb.h - eh) / 2);
      var ew = Math.max(eb.w, Math.ceil(tx0 + drawW + 2) - eb.x);
      ew = Math.min(ew, Math.max(eb.w, Math.min(W, lim.R) - eb.x));
      if (wrap) eh = Math.max(eh, Math.min(eh + belowRoom(r, rows, eb), Math.max(fs * 2.2, eh)));
      var bg = sampleBg(ctx, { x: eb.x, y: ey, w: ew, h: eh }, W, H);
      push({ ex: eb.x, ey: ey, ew: ew, eh: eh, tx: tx0, ty: ty, tw: tw, th: th,
             fs: Math.round(fs), pad: 1, wrap: wrap,
             r: bg.r, g: bg.g, b: bg.b, fr: 26, fg: 26, fb: 26, text: t });
    });
    return { imgW: Math.round(W * sx), imgH: Math.round(H * sy), items: items };
  }

  // 生成「译文覆盖图」：先把所有原文行一次性擦掉（避免后一行擦掉前一行译文），
  // 再逐行在原位置、按原行高写译文。行数 / 位置 / 字号全部跟着原文走。
  function composeTranslated(cd, rows, translated) {
    return new Promise(function (resolve) {
      var im = new Image();
      im.onload = function () {
        var W = im.naturalWidth, H = im.naturalHeight;
        var c = document.createElement('canvas'); c.width = W; c.height = H;
        var ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(im, 0, 0);
        var paint = [];
        // 原图像素 + 「结构线」掩码：擦除时跳过表格横线 / 竖线，否则会把图纸框擦断
        var SRC = null, RULE_R = null, RULE_C = null;
        try {
          SRC = ctx.getImageData(0, 0, W, H);
          var sd = SRC.data, rr = new Uint32Array(H), cc = new Uint32Array(W);
          for (var yy0 = 0; yy0 < H; yy0++) {
            var base = yy0 * W * 4;
            for (var xx0 = 0; xx0 < W; xx0++) {
              var q0 = base + xx0 * 4;
              if (sd[q0 + 3] > 40 && (sd[q0] * 0.299 + sd[q0 + 1] * 0.587 + sd[q0 + 2] * 0.114) < 190) {
                rr[yy0]++; cc[xx0]++;
              }
            }
          }
          RULE_R = new Uint8Array(H); RULE_C = new Uint8Array(W);
          for (var yy1 = 0; yy1 < H; yy1++) if (rr[yy1] > W * 0.75) RULE_R[yy1] = 1;
          for (var xx1 = 0; xx1 < W; xx1++) if (cc[xx1] > H * 0.70) RULE_C[xx1] = 1;
        } catch (e) { SRC = null; }
        function eraseBox(ex, ey, ew, eh, col) {
          ex = Math.max(0, Math.round(ex)); ey = Math.max(0, Math.round(ey));
          ew = Math.min(W - ex, Math.round(ew)); eh = Math.min(H - ey, Math.round(eh));
          if (ew <= 0 || eh <= 0) return;
          if (!SRC || !RULE_R) { ctx.fillStyle = col.bg; ctx.fillRect(ex, ey, ew, eh); return; }
          var out = ctx.createImageData(ew, eh), od = out.data;
          for (var yy = 0; yy < eh; yy++) {
            var gy = ey + yy, sRow = (gy * W + ex) * 4, oRow = yy * ew * 4;
            od.set(sd.subarray(sRow, sRow + ew * 4), oRow);        // 先原样拷一份
            if (RULE_R[gy]) continue;                             // 整行是表格横线 → 保留
            for (var xx = 0; xx < ew; xx++) {
              if (RULE_C[ex + xx]) continue;                      // 竖向表格线 → 保留
              var o = oRow + xx * 4;
              od[o] = col.r; od[o + 1] = col.g; od[o + 2] = col.b; od[o + 3] = 255;
            }
          }
          ctx.putImageData(out, ex, ey);
        }
        // 行坐标缺失时退回「整段覆盖」，仍然保持浅底深字
        if (!rows.length || rows[0].full) {
          var col0 = sampleBg(ctx, { x: 2, y: 2, w: W - 4, h: H - 4 }, W, H);
          ctx.fillStyle = col0.bg; ctx.fillRect(0, 0, W, H);
          paint.push({ text: (translated || []).join(' '), x: 6, y: H / 2, fs: Math.max(12, Math.min(24, H / 12)),
            maxW: W - 12 });
        } else {
          var others = rows.map(function (o) { return { x: o.x, y: o.y, w: o.w, h: o.h }; });
          // ① 先算排版（擦除范围 / 字号 / 译文占宽），先不画也先不擦
          rows.forEach(function (r, i) {
            if (r.skip || r.fail) return;        // 图号/型号不翻；译文失败的行原样留着，别擦
            var lim = rowLimits(r, others, W);
            var box = inkExtend(ctx, W, H, { x: r.x, y: r.y, w: r.w, h: r.h }, lim.L, lim.R);
            box.x = Math.max(0, Math.min(W - 2, box.x));
            box.w = Math.max(2, Math.min(W - box.x, box.w));
            var maxW = Math.max(18, Math.min(W - box.x - 2, lim.R - box.x));
            var t = translated[i] || r.text;
            var fs = Math.max(9, Math.min(box.h * 0.78, 34));
            for (var k = 0; k < 7; k++) {
              ctx.font = '500 ' + fs.toFixed(1) + 'px "Microsoft YaHei","Segoe UI",sans-serif';
              if (ctx.measureText(t).width <= maxW || fs <= 9) break;
              fs = Math.max(9, fs * 0.86);
            }
            ctx.font = '500 ' + fs.toFixed(1) + 'px "Microsoft YaHei","Segoe UI",sans-serif';
            var tw = Math.min(ctx.measureText(t).width, maxW);
            // 截图常把顶部标题裁掉一半：基线至少留半个字号，别让译文被上边界切掉
            var cy = Math.max(fs / 2 + 1, Math.min(H - fs / 2 - 1, box.y + box.h / 2));
            paint.push({ text: t, x: box.x, y: cy, fs: fs, maxW: maxW,
              bx: box.x, by: box.y, bw: box.w, bh: box.h, tw: tw });
          });
          // ② 一次性擦除：范围取「原文墨迹」与「译文宽度」的较大者，原文才不会留尾巴；
          //    全部擦完再统一写，避免后一行擦掉前一行译文
          if (window.PD_SHOT_DEBUG) {
            console.log('PAINT ' + JSON.stringify(paint.map(function (p) {
              return { x: Math.round(p.bx), y: Math.round(p.by), w: Math.round(p.bw), h: Math.round(p.bh), fs: Math.round(p.fs), t: p.text.slice(0, 10) };
            })));
          }
          paint.forEach(function (p) {
            var pad = Math.max(1, Math.round(p.bh * 0.06));
            var ex = Math.max(0, p.bx - pad), ey = Math.max(0, p.by - pad);
            if (p.by <= 2) ey = 0;                  // 顶部被裁掉的半截标题，一并擦干净
            var ew = Math.min(W - ex, Math.max(p.bw, p.tw) + pad * 2);
            var eh = Math.min(H - ey, p.bh + pad * 2);
            eraseBox(ex, ey, ew, eh, sampleBg(ctx, { x: ex, y: ey, w: ew, h: eh }, W, H));
          });
        }
        // ③ 全部擦完再统一写译文
        ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.fillStyle = '#1a1a1a';
        paint.forEach(function (p) {
          ctx.font = '500 ' + p.fs.toFixed(1) + 'px "Microsoft YaHei","Segoe UI",sans-serif';
          ctx.fillText(p.text, p.x, p.y, p.maxW);
        });
        resolve(c.toDataURL('image/png'));
      };
      im.onerror = function () { resolve(cd); };
      im.src = cd;
    });
  }
  function renderWx(snap, imgUrl, text, to, nRows) {
    clearWx();
    if (!overlay) return;
    var im = document.createElement('img');
    im.className = 'shot-wx-img'; im.src = imgUrl;
    im.style.left = snap.x + 'px'; im.style.top = snap.y + 'px';
    im.style.width = snap.w + 'px'; im.style.height = snap.h + 'px';
    overlay.appendChild(im);

    var bar = document.createElement('div');
    bar.className = 'shot-wx-bar';
    bar.innerHTML = '<button class="on" data-toggle>🌐 译文</button>' +
      '<button data-copy>📋 复制译文</button><button data-save>💾 保存</button>' +
      '<span class="hint">' + nRows + ' 行原位 → ' + (to === 'zh' ? '中文' : to === 'en' ? '英文' : esc(to)) + '</span>' +
      '<button data-x>✕</button>';
    overlay.appendChild(bar);
    var bw = bar.offsetWidth || 340, bh = bar.offsetHeight || 36;
    var W = overlay.clientWidth, H = overlay.clientHeight;
    var left = Math.max(4, Math.min(W - bw - 4, snap.x));
    var top = snap.y + snap.h + 9;
    if (top + bh > H - 4) top = snap.y - bh - 9;            // 下方不够 → 放图片上方
    if (top < 4) top = Math.max(4, Math.min(snap.y + snap.h - bh - 4, H - bh - 4)); // 都没地方 → 压在图片底部
    bar.style.left = left + 'px'; bar.style.top = top + 'px';

    wxState = { img: im, imgUrl: imgUrl, text: text, showing: 'trans' };
    bar.querySelector('[data-toggle]').addEventListener('click', function () {
      var t = wxState.showing === 'trans' ? 'orig' : 'trans';
      wxState.showing = t;
      im.style.display = t === 'trans' ? '' : 'none';
      this.textContent = t === 'trans' ? '🌐 译文' : '👁 原文';
      this.classList.toggle('on', t === 'trans');
    });
    bar.querySelector('[data-copy]').addEventListener('click', function () { copyText(wxState.text); });
    bar.querySelector('[data-save]').addEventListener('click', function () {
      if (!window.desktop || !window.desktop.shotSaveImage) return;
      window.desktop.shotSaveImage(wxState.imgUrl).then(function (r) {
        if (r && r.ok) toast('已保存到 ' + r.path);
      });
    });
    bar.querySelector('[data-x]').addEventListener('click', function () { clearWx(); placeBar(); });
    hideBar(); hideAuto();
    if (magBox) magBox.style.display = 'none';
    toast('翻译完成 · 点「👁 原文」可切回原图');
  }
  function copyWxImage() {
    if (!wxState || wxState.showing !== 'trans' || !window.desktop || !window.desktop.shotCopyImage) return false;
    window.desktop.shotCopyImage(wxState.imgUrl).then(function (r) {
      if (r && r.ok) { closeOverlay(); toast('已复制译文图到剪贴板'); }
    });
    return true;
  }

  function closeOverlay(keepWindow) {
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('resize', fitImage1to1);
    var had = !!overlay;
    if (overlay) {
      overlay.remove();
      overlay = null; imgEl = null; baseMask = null;
      selBox = null; shotBar = null; dimLabel = null;
      autoBox = null; magBox = null; magCanvas = null; magInfo = null;
      handles = []; sel = null; resizing = null; wxState = null;
    }
    if (had && !keepWindow) { closePix(false); requestClose(); }
  }

  window.ScreenshotUI = { init: init, openAuto: openAutoPanel };
  // 内部函数只为离线自测（scripts/ 里的 canvas 回归用例）暴露，UI 不用
  window.ScreenshotUI._t = { compose: composeTranslated, layout: buildLayout, ink: inkExtend, rows: buildRows };
})();
