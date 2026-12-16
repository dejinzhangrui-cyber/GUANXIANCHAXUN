/* ============================================================
 * 支架形式 -> 支架图单页 PDF（桌面版 Electron）
 * ------------------------------------------------------------
 * 数据来自 /ui/bracketFormData.js 内联的 window.BRACKET_FORM_DATA：
 *   form   : {支架号: 形式}  如 12600-20-SUP-00273 -> Z-RS17A
 *   models : {型号key: {name, pages, files:[{file,page}]}}
 * 单页 PDF 目录可在「数据状态 / 设置」页配置，默认 C:\Users\haodejin\Desktop\图纸\支架图单页
 *
 * 对外：
 *   BracketForm.button(支架号)  返回小按钮 HTML（data-act=bracket-form，交给 query.js 全局委托）
 *   BracketForm.open(支架号)    弹出列表面板（多页列多条，点一条用 shell 打开）
 *   BracketForm.getDir()/setDir(dir)  读写 PDF 目录（localStorage）
 * ============================================================ */
(function () {
  'use strict';

  var DATA = window.BRACKET_FORM_DATA || { form: {}, models: {} };
  var DIR_KEY = 'pd.bracketPdfDir.v2';
  var DEFAULT_DIR = 'C:\\Users\\haodejin\\Desktop\\图纸\\支架图单页';
  var panel = null;
  var currentFiles = [];

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function q(s) {
    return String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  }
  function getDir() {
    try { return localStorage.getItem(DIR_KEY) || DEFAULT_DIR; } catch (e) { return DEFAULT_DIR; }
  }
  function setDir(dir) {
    dir = String(dir || '').trim();
    try { if (dir) localStorage.setItem(DIR_KEY, dir); else localStorage.removeItem(DIR_KEY); } catch (e) {}
    return getDir();
  }
  function formKey(form) {
    var s = String(form || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    var m = s.match(/^(Z[A-Z]*\d+)[A-Z]*$/);
    return m ? m[1] : s;
  }
  // 特殊支架按完整支架号定位，避免 12/20 区同号 SPS 串图
  function getSps(bracketId) {
    return (DATA.sps && DATA.sps[bracketId]) || null;
  }
  function getForm(bracketId) {
    var sp = getSps(bracketId);
    if (sp) return sp.form || '';
    return (DATA.form && DATA.form[bracketId]) || '';
  }
  function joinPath(dir, file) {
    var d = String(dir || '').replace(/[\\/]+$/, '');
    return d + (d.indexOf('\\') >= 0 ? '\\' : '/') + String(file || '');
  }
  function toast(msg) {
    try { if (window.APP && APP.toast) APP.toast(msg, 'err'); else console.log('[支架形式] ' + msg); }
    catch (e) { console.log('[支架形式] ' + msg); }
  }

  // 按钮 HTML —— 交给 query.js 全局事件委托（data-act=bracket-form）
  function button(bracketId) {
    var form = getForm(bracketId);
    if (!form) return '';
    return '<button class="mini" data-act="bracket-form" data-b="' + esc(bracketId) + '" ' +
      'style="margin-left:6px" title="打开对应支架图">📐 ' + esc(form) + ' →</button>';
  }

  function ensureCss() {
    if (document.getElementById('bfStyle')) return;
    var st = document.createElement('style');
    st.id = 'bfStyle';
    st.textContent = [
      '.bf-overlay{display:none;position:fixed;top:0;left:0;right:0;bottom:0;z-index:100000;background:rgba(0,0,0,.45)}',
      '.bf-overlay.active{display:flex;align-items:center;justify-content:center}',
      '.bf-panel{width:100%;max-width:560px;max-height:86vh;background:var(--card,#fff);color:var(--text,#111827);display:flex;flex-direction:column;border-radius:12px;box-shadow:0 12px 40px rgba(0,0,0,.3);overflow:hidden}',
      '.bf-head{display:flex;align-items:center;justify-content:space-between;padding:14px 18px;border-bottom:1px solid var(--line,#e5e7eb)}',
      '.bf-title{font-size:16px;font-weight:600;word-break:break-all}',
      '.bf-x{border:0;background:transparent;color:var(--muted,#6b7280);font-size:22px;line-height:1;padding:2px 8px;cursor:pointer}',
      '.bf-meta{padding:10px 18px;color:var(--muted,#6b7280);font-size:12px;border-bottom:1px solid var(--line,#e5e7eb)}',
      '.bf-list{flex:1;overflow-y:auto;padding:12px 16px 16px}',
      '.bf-empty{padding:36px 18px;text-align:center;color:var(--muted,#6b7280);line-height:1.9}',
      '.bf-item{background:var(--bg,#f9fafb);border:1px solid var(--line,#e5e7eb);border-radius:8px;padding:12px;margin-bottom:10px;cursor:pointer}',
      '.bf-item:hover{border-color:var(--green,#07C160)}',
      '.bf-row1{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px}',
      '.bf-page{font-size:12px;font-weight:600;padding:2px 8px;border-radius:4px;background:var(--green,#07C160);color:#fff}',
      '.bf-name{font-size:13px;word-break:break-all;line-height:1.6}',
      '.bf-path{font-size:11px;color:var(--muted,#9ca3af);word-break:break-all;margin-top:4px}'
    ].join('\n');
    document.head.appendChild(st);
  }

  function ensurePanel() {
    if (panel) return panel;
    ensureCss();
    panel = document.createElement('div');
    panel.className = 'bf-overlay';
    panel.innerHTML =
      '<div class="bf-panel">' +
        '<div class="bf-head"><div class="bf-title" id="bfTitle">📐 支架形式</div>' +
          '<button class="bf-x" id="bfClose" aria-label="关闭">✕</button></div>' +
        '<div class="bf-meta" id="bfMeta"></div>' +
        '<div class="bf-list" id="bfList"></div>' +
      '</div>';
    document.body.appendChild(panel);
    document.getElementById('bfClose').addEventListener('click', close);
    panel.addEventListener('click', function (e) { if (e.target === panel) close(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && panel.classList.contains('active')) close(); });
    document.getElementById('bfList').addEventListener('click', function (e) {
      var el = e.target.closest ? e.target.closest('[data-i]') : null;
      if (el) openFile(parseInt(el.getAttribute('data-i'), 10));
    });
    return panel;
  }

  function open(bracketId) {
    var form = getForm(bracketId);
    if (!form) { toast('该支架未登记形式'); return; }
    var sp = getSps(bracketId);
    var key = sp ? bracketId : formKey(form);
    var model = sp
      ? { name: form, files: [{ file: sp.file || (bracketId + '.pdf'), page: 1 }] }
      : ((DATA.models && DATA.models[key]) || null);
    var p = ensurePanel();
    p.classList.add('active');
    document.getElementById('bfTitle').textContent = '📐 ' + bracketId + ' · ' + form;
    var list = document.getElementById('bfList');
    var meta = document.getElementById('bfMeta');
    if (!model || !model.files || !model.files.length) {
      currentFiles = [];
      meta.textContent = '';
      list.innerHTML = '<div class="bf-empty">形式「' + esc(form) + '」没有对应的支架图页。<br>（型号 ' + esc(key) + ' 在书签里未找到）</div>';
      return;
    }
    currentFiles = model.files;
    var dir = getDir();
    meta.textContent = '共 ' + model.files.length + ' 页 · 点击任一页打开 · 目录：' + dir;
    list.innerHTML = model.files.map(function (f, i) {
      var path = joinPath(dir, f.file);
      return '<div class="bf-item" data-i="' + i + '">' +
               '<div class="bf-row1"><span class="bf-page">第 ' + (f.page || (i + 1)) + ' 页</span>' +
                 '<span style="font-size:11px;color:var(--muted,#6b7280)">点此打开 →</span></div>' +
               '<div class="bf-name">' + esc(f.file) + '</div>' +
               '<div class="bf-path">' + esc(path) + '</div>' +
             '</div>';
    }).join('');
    list.scrollTop = 0;
  }

  function close() {
    if (panel) panel.classList.remove('active');
  }

  function openFile(idx) {
    var f = currentFiles[idx];
    if (!f) return;
    var path = joinPath(getDir(), f.file);
    if (!window.desktop || !window.desktop.drawingOpen) { toast('请在桌面应用中打开'); return; }
    window.desktop.drawingOpen(path).then(function (r) {
      if (r) toast('打开失败：' + r + '（目录：' + getDir() + '）');
      else close();
    }).catch(function (e) { toast('打开失败：' + (e && e.message ? e.message : e)); });
  }

  window.BracketForm = {
    open: open,
    close: close,
    button: button,
    getForm: getForm,
    formKey: formKey,
    getDir: getDir,
    setDir: setDir,
    defaultDir: DEFAULT_DIR,
    ready: function () { return !!(window.BRACKET_FORM_DATA); }
  };
})();
