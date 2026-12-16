/**
 * 自动化页：全局快捷键（可自定义 + 冲突检测）、自动点击规则、截图 OCR/翻译设置。
 * 全部走 window.desktop 桥接；坐标用相对绑定窗口偏移，仅目标程序前台时生效。
 */
(function () {
  'use strict';
  var built = false;
  var DEFAULT_HOTKEY = 'Ctrl+`';
  var state = {
    rules: [], hotkey: DEFAULT_HOTKEY, shotkey: 'Ctrl+Alt+T',
    tencent: {}, shotcfg: {}, picking: false
  };

  // 系统保留键黑名单（与这些组合冲突的全局键不可用）
  var RESERVED = ['f1', 'f11', 'f12', 'ctrl+alt+del', 'alt+tab', 'ctrl+tab', 'alt+f4',
    'ctrl+w', 'ctrl+c', 'ctrl+v', 'ctrl+x', 'ctrl+a', 'ctrl+z', 'ctrl+s',
    'printscreen', 'ctrl+shift+esc', 'win'];

  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function $(id) { return document.getElementById(id); }
  function toast(msg) {
    var t = $('toast'); if (!t) return;
    t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.add('hidden'); }, 3200);
  }
  function msg(id, text, ok) {
    var el = $(id); if (!el) return;
    el.textContent = text;
    el.style.color = ok === false ? '#dc2626' : (ok === true ? '#16a34a' : 'var(--muted)');
  }

  // 把键盘事件转成 Electron Accelerator 字符串。
  // 波浪键用 e.code 判断：部分输入法下 Ctrl+` 的 e.key 会是 Dead / Process，只看 key 会录成废键。
  function fmtAccel(e) {
    var mods = [];
    if (e.ctrlKey) mods.push('Ctrl');
    if (e.altKey) mods.push('Alt');
    if (e.shiftKey) mods.push('Shift');
    if (e.metaKey) mods.push('Meta');
    if (!mods.length) return null;                       // 全局键必须带修饰键
    var k = e.key;
    if (['Control', 'Alt', 'Shift', 'Meta'].indexOf(k) !== -1) return null;
    if (e.code === 'Backquote' || k === '`' || k === '~' || k === 'Dead' || k === 'Process') {
      k = e.shiftKey ? '~' : '`';
    }
    if (k === ' ') k = 'Space';
    if (k === 'Escape' || k === 'Esc') return null;
    var key = k.length === 1 ? k.toUpperCase() : k;
    return mods.join('+') + '+' + key;
  }

  // exceptId: '__toggle__' / '__shot__' / 规则 id —— 自己跟自己比不算冲突
  function conflictOf(acc, exceptId) {
    acc = String(acc || '').trim();
    if (!acc) return null;                               // 空快捷键不触发规则，但不该禁用保存
    if (RESERVED.indexOf(acc.toLowerCase()) !== -1) return '系统保留键，不可用';
    if (exceptId !== '__toggle__' && acc === state.hotkey) return '与「唤出/隐藏」键冲突';
    if (exceptId !== '__shot__' && acc === state.shotkey) return '与「截图」键冲突';
    for (var i = 0; i < state.rules.length; i++) {
      var r = state.rules[i];
      if (r.id !== exceptId && String(r.hotkey || '').trim() === acc) {
        return '与第 ' + (i + 1) + ' 条规则冲突';
      }
    }
    return null;
  }
  function errTagOf(inp) {
    if (!inp || !inp.closest) return null;
    var rule = inp.closest('.ac-rule');
    if (rule) return rule.querySelector('.acc-err');
    var row = inp.closest('.switch-row');
    if (row) return row.querySelector('.acc-err');
    return null;
  }
  function refreshConflicts() {
    var bad = false;
    var inputs = document.querySelectorAll('[data-acc-input]');
    for (var i = 0; i < inputs.length; i++) {
      var inp = inputs[i];
      var val = inp.value.trim();
      var err = conflictOf(val, inp.dataset.rid);
      var tag = errTagOf(inp);
      if (!tag) continue;
      if (err) {
        tag.textContent = '⚠ ' + err; tag.style.display = 'block'; tag.style.color = '#dc2626'; bad = true;
      } else if (!val && inp.dataset.rid && inp.dataset.rid !== '__toggle__' && inp.dataset.rid !== '__shot__') {
        tag.textContent = '未设快捷键：这条规则不会被触发';
        tag.style.display = 'block'; tag.style.color = '#b45309';
      } else {
        tag.style.display = 'none';
      }
    }
    var save = $('acSave'); if (save) save.disabled = bad;
    return bad;
  }

  // ---------- 快捷键录入 ----------
  function bindRecorder(btn, input, exceptId, onSet) {
    // 只读框点一下也能开始录入（之前用户点输入框没反应，以为改不了）
    if (input) input.addEventListener('click', function () {
      if (btn.dataset.rec !== '1') btn.click();
    });
    btn.addEventListener('click', function () {
      if (btn.dataset.rec === '1') {                   // 再点一次 = 取消录入
        document.removeEventListener('keydown', onKey, true);
        btn.dataset.rec = '0'; btn.textContent = '🎹 录入';
        return;
      }
      btn.dataset.rec = '1';
      btn.textContent = '🎹 按下组合键…';
      function stop() {
        document.removeEventListener('keydown', onKey, true);
        btn.dataset.rec = '0'; btn.textContent = '🎹 录入';
      }
      function onKey(e) {
        e.preventDefault(); e.stopPropagation();
        if (e.key === 'Escape') { stop(); return; }
        // 规则允许 Delete/Backspace 清空快捷键；全局唤出/截图键不允许为空
        if ((e.key === 'Delete' || e.key === 'Backspace') && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
          if (exceptId === '__toggle__' || exceptId === '__shot__') return;
          stop(); input.value = ''; refreshConflicts(); if (onSet) onSet(''); return;
        }
        var acc = fmtAccel(e);
        if (!acc) return;                              // 只按了修饰键，继续等
        stop();
        input.value = acc;
        refreshConflicts();
        if (onSet) onSet(acc);
      }
      document.addEventListener('keydown', onKey, true);
    });
  }

  // ---------- 渲染骨架 ----------
  function build() {
    if (built) return; built = true;
    var root = $('automation-root');
    root.innerHTML =
      '<div style="padding:18px;overflow:auto;height:100%">' +
      '<h2 style="margin:0 0 4px;font-size:17px">⚡ 自动化</h2>' +
      '<p class="note" style="margin:0 0 14px">全局快捷键、自动点击、截图 OCR/翻译。所有配置保存在本机，不触碰线上。</p>' +

      '<div class="panel"><h3>① 全局快捷键</h3>' +
      '  <div class="switch-row"><div style="flex:1"><div>唤出 / 隐藏窗口</div>' +
      '    <div class="desc">默认 <b>Ctrl+`</b>（数字 1 左边那颗波浪键）。点「🎹 录入」按下新组合后<b>立即生效并写盘</b>，不用再点保存。' +
      '    ⚠️ VS Code 内部也用 Ctrl+` 开关终端，全局注册后在该软件里会被本工具接管；系统层面没有冲突。</div></div>' +
      '    <div style="display:flex;gap:8px;align-items:center">' +
      '      <input id="hkToggle" data-acc-input data-rid="__toggle__" class="dw-input" style="width:150px;text-align:center" readonly>' +
      '      <button class="btn sm" id="hkToggleRec">🎹 录入</button></div>' +
      '    <div class="acc-err" style="display:none;color:#dc2626;font-size:11px"></div></div>' +
      '  <div id="hkMsg" style="font-size:12px;color:var(--muted);margin:-2px 0 8px"></div>' +
      '  <div class="switch-row"><div style="flex:1"><div>截图 OCR / 翻译</div>' +
      '    <div class="desc">默认 Ctrl+Alt+T（本机已可自行改）。鼠标在哪块屏就截哪块屏，1:1 原图像素，框选后出工具条；ESC / 右键 / 再按一次热键取消。</div></div>' +
      '    <div style="display:flex;gap:8px;align-items:center">' +
      '      <input id="hkShot" data-acc-input data-rid="__shot__" class="dw-input" style="width:150px;text-align:center" readonly>' +
      '      <button class="btn sm" id="hkShotRec">🎹 录入</button></div>' +
      '    <div class="acc-err" style="display:none;color:#dc2626;font-size:11px"></div></div>' +
      '  <div id="hkShotMsg" style="font-size:12px;color:var(--muted)"></div>' +
      '</div>' +

      '<div class="panel"><h3>② 自动点击 <span id="acActive" class="badge factory" style="margin-left:8px"></span></h3>' +
      '  <div class="desc" style="margin-bottom:8px">仅当「绑定程序」在前台时，按对应快捷键自动点击设置的相对坐标；窗口移动 / 分辨率变化也跟随，不跑偏。绑定留空则所有程序都生效。' +
      '「🎯 取当前前台」隐藏 3 秒自动抓前台程序；「📍 拾取坐标」会把绑定程序<b>最大化并置顶</b>，你在它上面真实点一下，那一刻的坐标就被记下并<b>自动保存</b>。没绑定程序时会顺手把你点到的程序绑上。' +
      '<b>规则快捷键现在会被本工具全局接管</b>，不会再把 Ctrl+2 之类的组合键漏给浏览器去切/开标签；每次点击前还会等 Ctrl / Shift / Alt 松开，避免变成「Ctrl+点击」在新标签打开链接。</div>' +
      '  <div id="acReg" class="desc" style="margin:-2px 0 8px;color:var(--muted)"></div>' +
      '  <div id="acRules"></div>' +
      '  <button class="btn primary sm" id="acAdd" style="margin-top:8px">＋ 新增规则</button>' +
      '  <button class="btn sm" id="acSave" style="margin-top:8px">💾 保存规则</button>' +
      '  <span id="acMsg" style="margin-left:10px;font-size:12px;color:var(--muted)"></span>' +
      '</div>' +

      '<div class="panel"><h3>③ 截图 OCR / 翻译</h3>' +
      '  <div class="desc" style="margin-bottom:8px">框选后按 <b>Shift+C</b> 或点工具条「📋 提取文字」进入 PixPin 式识别窗口：左「原始图像」/ 右可编辑「识别结果」，Ctrl+C 复制、ESC 关闭。按 <b>T</b> 或点「🌐 翻译」是微信式效果：先去掉表格线/引线让每一行文字框更准 → 逐行翻译 → 用原图底色盖掉原文、<b>在原来的每一行位置按原行高写译文</b>（行数、位置、字号都跟着原文，不重排），可一键切回原文，双击复制译文图。</div>' +
      '  <div class="switch-row"><div style="flex:1"><div>文字识别：原生引擎（全应用只有一个）</div>' +
      '    <div class="desc"><b>ONNX Runtime + PP-OCRv4</b>，中英混合，模型随程序安装。截图识别与返修台账用的是同一个引擎实例：纯本地、不联网、不出图、每行坐标精确。启动约 0.3 秒预热，之后每次识别约 0.15 秒。腾讯云在线 OCR 与 tesseract 已彻底移除，不再需要任何密钥。</div></div></div>' +
      '  <div class="switch-row"><div style="flex:1"><div>🎯 精准翻译引擎（要最准就填一个免费 Key）</div>' +
      '    <div class="desc"><b>优先级：TokenHub 混元翻译模型 ＞ 智谱 GLM 免费大模型 ＞ 免费公共通道</b>。' +
      '微信截图翻译底层就是混元系能力，所以①最准：腾讯云 <b>TokenHub 控制台</b>创建 API Key 填第一格（hy-mt2-lite，按量计费、有免费试用包）。' +
      '②也准且<b>永久免费</b>：智谱开放平台 <b>open.bigmodel.cn/usercenter/apikeys</b> 注册（需实名）建 Key 填第二格，默认模型 <b>glm-4-flash</b>（官方免费模型、国内直连、无需信用卡；免费档 1 并发，偶发 429 会自动降级）。' +
      '两格都不填才用 MyMemory 公共通道（最弱，术语容易翻错，文字发到境外）。三个引擎共用「工程图纸术语 + 一行对一行」提示词。</div></div></div>' +
      '  <div style="display:flex;gap:10px;flex-wrap:wrap;margin:6px 0;align-items:center">' +
      '    <input id="txHubKey" class="dw-input" type="password" style="width:280px" placeholder="TokenHub API Key（混元翻译，最准）">' +
      '    <input id="txZpKey" class="dw-input" type="password" style="width:280px" placeholder="智谱 API Key（永久免费）">' +
      '    <input id="txZpModel" class="dw-input" style="width:160px" placeholder="glm-4-flash">' +
      '    <button class="btn sm" id="txHubSave">💾 保存翻译引擎</button></div>' +
      '  <div class="switch-row"><div style="flex:1"><div>原文识别语言</div>' +
      '    <div class="desc">固定为<b>中英混合</b>（原生模型同时认中文和英文，不需要再选）。</div></div></div>' +
      '  <div class="switch-row"><div style="flex:1"><div>翻译成</div>' +
      '    <div class="desc">译文使用的语言。</div></div>' +
      '    <select id="txLang" class="dw-input" style="width:170px">' +
      '      <option value="zh">中文</option><option value="en">英文</option>' +
      '      <option value="ja">日文</option><option value="ko">韩文</option></select></div>' +
      '  <div class="switch-row"><div style="flex:1"><div>翻译通道</div>' +
      '    <div class="desc">本地离线引擎 = 本机 NLLB 模型，图纸不出电脑、断网可用；在线通道质量更好但需联网。</div></div>' +
      '    <select id="txMtMode" class="dw-input" style="width:170px">' +
      '      <option value="auto">自动（在线优先，断网用本地）</option>' +
      '      <option value="local">只用本地（不上传）</option>' +
      '      <option value="online">只用在线</option></select></div>' +
      '  <div class="switch-row"><div style="flex:1"><div>本地离线引擎</div>' +
      '    <div class="desc" id="txMtState">正在检测…</div></div>' +
      '    <button class="btn sm" id="txMtTest">测一句</button></div>' +
      '  <div style="display:flex;gap:10px;align-items:center;margin:10px 0 4px">' +
      '    <button class="btn sm" id="txCheck">🔍 检测引擎</button>' +
      '    <span class="desc" style="margin:0">查一次原生 OCR 是否就绪 + 翻译实际走哪条通道</span></div>' +
      '  <div id="txSvc" class="desc" style="margin:0 0 6px"></div>' +
      '  <div id="txMsg" style="font-size:12px;color:var(--muted)"></div>' +
      '</div>' +
      '</div>';

    bindRecorder($('hkToggleRec'), $('hkToggle'), '__toggle__', saveToggleHotkey);
    bindRecorder($('hkShotRec'), $('hkShot'), '__shot__', saveShotKey);
    $('acAdd').addEventListener('click', function () { addRule(); });
    $('acSave').addEventListener('click', saveRules);
    $('txCheck').addEventListener('click', checkSvc);
    $('txHubSave').addEventListener('click', saveShotCfg);
    $('txHubKey').addEventListener('change', saveShotCfg);
    $('txZpKey').addEventListener('change', saveShotCfg);
    $('txZpModel').addEventListener('change', saveShotCfg);
    $('txLang').addEventListener('change', saveShotCfg);

    $('txMtMode').addEventListener('change', saveShotCfg);
    $('txMtTest').addEventListener('click', testMt);
  }

  // ---------- 全局键即时生效 ----------
  function saveToggleHotkey(acc) {
    var conflict = conflictOf(acc, '__toggle__');
    if (conflict) {
      $('hkToggle').value = state.hotkey;
      msg('hkMsg', '❌ ' + conflict + '，已还原为 ' + state.hotkey, false);
      refreshConflicts();
      return;
    }
    if (!window.desktop || !window.desktop.hotkeySet) {
      msg('hkMsg', '❌ 请在桌面应用中操作', false); return;
    }
    msg('hkMsg', '正在注册 ' + acc + ' …');
    window.desktop.hotkeySet(acc).then(function (r) {
      if (r && r.ok) {
        state.hotkey = r.hotkey;
        $('hkToggle').value = r.hotkey;
        msg('hkMsg', '✅ 已立即生效：' + r.hotkey + '（已写盘，重启后仍有效）', true);
      } else {
        state.hotkey = (r && r.hotkey) || state.hotkey;
        $('hkToggle').value = state.hotkey;
        msg('hkMsg', '❌ ' + ((r && r.error) || '注册失败') + '，已还原为 ' + state.hotkey, false);
      }
      refreshConflicts();
    }).catch(function (e) {
      $('hkToggle').value = state.hotkey;
      msg('hkMsg', '❌ 注册失败：' + e.message, false);
      refreshConflicts();
    });
  }
  function saveShotKey(acc) {
    var conflict = conflictOf(acc, '__shot__');
    if (conflict) {
      $('hkShot').value = state.shotkey;
      msg('hkShotMsg', '❌ ' + conflict + '，已还原为 ' + state.shotkey, false);
      refreshConflicts();
      return;
    }
    var cfg = state.shotcfg || {};
    cfg.hotkey = acc;
    state.shotkey = acc;
    if (!window.desktop || !window.desktop.shotcfgSet) return;
    window.desktop.shotcfgSet(cfg).then(function (r) {
      var hot = (r && r.hotkey) || acc;
      state.shotkey = hot;
      $('hkShot').value = hot;
      msg('hkShotMsg', '✅ 截图键已立即生效：' + hot, true);
      refreshConflicts();
    }).catch(function (e) { msg('hkShotMsg', '❌ 保存失败：' + e.message, false); });
  }

  // ---------- 自动点击规则 ----------
  function coordText(r) {
    var x = r.ratio ? (r.relXR === undefined ? r.relX : r.relXR) : r.relX;
    var y = r.ratio ? (r.relYR === undefined ? r.relY : r.relYR) : r.relY;
    if (!x && !y) return '未拾取';
    if (r.ratio) return '已拾取（比例 X=' + (Math.round(x * 1000) / 1000) + ' Y=' + (Math.round(y * 1000) / 1000) + '）';
    return '已拾取（偏移 X=' + Math.round(x) + ' Y=' + Math.round(y) + '）';
  }
  function addRule() {
    state.rules.push({
      id: 'r' + Date.now() + Math.floor(Math.random() * 1000),
      name: '新规则', hotkey: '', exePath: '', relX: 0, relY: 0, ratio: false, enabled: true
    });
    renderRules(); refreshConflicts();
  }
  function renderRules() {
    var box = $('acRules'); if (!box) return;
    if (!state.rules.length) { box.innerHTML = '<div class="dw-empty">还没有规则，点「新增规则」。</div>'; return; }
    box.innerHTML = state.rules.map(function (r) {
      var idx = r.id;
      return '<div class="ac-rule" data-rid="' + idx + '" style="border:1px solid var(--line);border-radius:9px;padding:10px;margin-bottom:8px;background:#fafbfc">' +
        '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
        '  <input class="dw-input" data-f="name" value="' + esc(r.name) + '" style="width:130px" placeholder="规则名">' +
        '  <label style="font-size:12px;color:var(--muted)">快捷键</label>' +
        '  <input class="dw-input" data-acc-input data-rid="' + idx + '" data-f="hotkey" value="' + esc(r.hotkey) + '" readonly style="width:120px;text-align:center">' +
        '  <button class="btn sm ac-rec">🎹 录入</button>' +
        '  <label style="font-size:12px;color:var(--muted)">绑定程序</label>' +
        '  <input class="dw-input" data-f="exePath" value="' + esc(r.exePath) + '" style="width:230px" placeholder="如 C:\\..\\msedge.exe 或 msedge">' +
        '  <button class="btn sm ac-browse">浏览</button>' +
        '  <button class="btn sm ac-pick-exe" title="切到目标程序后自动抓取它的路径">🎯 取当前前台</button>' +
        '  <label style="font-size:12px;color:var(--muted)">比例模式</label>' +
        '  <input type="checkbox" data-f="ratio" ' + (r.ratio ? 'checked' : '') + '>' +
        '  <label style="font-size:12px;color:var(--muted)">启用</label>' +
        '  <input type="checkbox" data-f="enabled" ' + (r.enabled ? 'checked' : '') + '>' +
        '  <button class="btn sm ac-del" style="margin-left:auto;color:#dc2626">删除</button>' +
        '</div>' +
        '<div style="display:flex;gap:8px;align-items:center;margin-top:8px">' +
        '  <button class="btn sm ac-pick">📍 拾取坐标</button>' +
        '  <span class="ac-coord" data-coord style="font-size:12px;color:#16a34a">' + esc(coordText(r)) + '</span>' +
        '  <span class="acc-err" style="display:none;color:#dc2626;font-size:11px"></span>' +
        '</div>' +
        '<input type="file" accept=".exe" class="ac-file" style="display:none">' +
        '</div>';
    }).join('');

    box.querySelectorAll('.ac-rule').forEach(function (el) {
      var rid = el.dataset.rid;
      var recBtn = el.querySelector('.ac-rec');
      var accInp = el.querySelector('[data-acc-input]');
      // 关键修复：以前这里没传 onSet，录入只改了 input.value，state.rules 里仍是空串；
      // 点「保存规则」时 buildRules() 又把空串写回磁盘，于是快捷键永远保存不上。
      // 现在录入即写状态 + 立即自动落盘，和「拾取坐标」一样不用再点保存。
      bindRecorder(recBtn, accInp, rid, function (acc) {
        var c = acc ? conflictOf(acc, rid) : null;
        if (c) {
          var old = (state.rules.filter(function (x) { return x.id === rid; })[0] || {}).hotkey || '';
          accInp.value = old;
          toast('❌ ' + c + '，这个快捷键没有保存');
          refreshConflicts();
          return;
        }
        syncRule(rid, 'hotkey', acc);
        refreshConflicts();
        persistRules(acc ? ('✅ 快捷键 ' + acc + ' 已自动保存并生效') : '✅ 已清空快捷键并保存');
      });
      el.querySelectorAll('[data-f]').forEach(function (inp) {
        inp.addEventListener('input', function () { syncRule(rid, inp.dataset.f, inp.type === 'checkbox' ? inp.checked : inp.value); });
        inp.addEventListener('change', function () { syncRule(rid, inp.dataset.f, inp.type === 'checkbox' ? inp.checked : inp.value); });
      });
      el.querySelector('.ac-del').addEventListener('click', function () {
        state.rules = state.rules.filter(function (x) { return x.id !== rid; }); renderRules(); refreshConflicts();
      });
      var fileInp = el.querySelector('.ac-file');
      el.querySelector('.ac-browse').addEventListener('click', function () { fileInp.click(); });
      fileInp.addEventListener('change', function () {
        if (fileInp.files && fileInp.files[0]) {
          syncRule(rid, 'exePath', fileInp.files[0].path);
          var inp = el.querySelector('[data-f="exePath"]'); if (inp) inp.value = fileInp.files[0].path;
        }
      });
      el.querySelector('.ac-pick-exe').addEventListener('click', function () { pickExe(rid, el); });
      el.querySelector('.ac-pick').addEventListener('click', function () { pickCoord(rid, el); });
    });
  }
  function syncRule(rid, f, v) {
    state.rules.forEach(function (r) { if (r.id === rid) r[f] = v; });
  }
  function updateCoordLabel(rid, el) {
    var r = state.rules.filter(function (x) { return x.id === rid; })[0];
    var c = el.querySelector('[data-coord]');
    if (r && c) c.textContent = coordText(r);
  }

  // 带可见倒计时的拾取流程：隐藏窗口 → 用户切到目标程序/摆好鼠标 → 到点取样 → 窗口自动回来
  function runCountdown(coord, seconds, text, done) {
    var left = seconds;
    coord.style.color = '#b45309';
    coord.textContent = text.replace('{n}', left);
    var timer = setInterval(function () {
      left -= 1;
      if (left > 0) { coord.textContent = text.replace('{n}', left); return; }
      clearInterval(timer);
      done();
    }, 1000);
  }
  function finishPick(coord, text, color) {
    state.picking = false;
    coord.textContent = text;
    coord.style.color = color;
    // 关键：无论成功失败都把窗口找回来，否则用户以为「拾取不了」且再也看不到结果
    if (window.desktop && window.desktop.show) window.desktop.show();
  }

  function pickExe(rid, el) {
    if (state.picking) return;
    state.picking = true;
    var coord = el.querySelector('[data-coord]');
    if (!coord) { state.picking = false; return; }
    if (window.desktop && window.desktop.hide) window.desktop.hide();
    runCountdown(coord, 3, '窗口已隐藏：切到目标程序（Alt+Tab），{n} 秒后自动抓取其路径…', function () {
      if (!window.desktop || !window.desktop.autoclickActive) { finishPick(coord, '绑定失败：桥接不可用', '#dc2626'); return; }
      window.desktop.autoclickActive().then(function (exe) {
        if (!exe) { finishPick(coord, '未检测到前台程序（请确认目标程序在最前面）', '#dc2626'); return; }
        syncRule(rid, 'exePath', exe);
        var inp = el.querySelector('[data-f="exePath"]');
        if (inp) inp.value = exe;
        finishPick(coord, '✓ 已绑定 ' + exe.split('\\').pop() + '　正在自动保存…', '#16a34a');
        persistRules('✅ 已绑定并自动保存');
      }).catch(function (e) { finishPick(coord, '绑定失败：' + e.message, '#dc2626'); });
    });
  }

  function pickCoord(rid, el) {
    if (state.picking) return;
    var rule = state.rules.filter(function (x) { return x.id === rid; })[0];
    if (!rule) return;
    var hadExe = !!rule.exePath;
    state.picking = true;
    var coord = el.querySelector('[data-coord]');
    if (!coord) { state.picking = false; return; }
    var target = hadExe ? ('「' + rule.exePath.split('\\').pop() + '」') : '目标程序';
    coord.textContent = '已把 ' + target + ' 最大化并置前：在里面【真实点击一下】要自动点击的位置即完成拾取（按唤出键可取消）…';
    coord.style.color = '#b45309';
    if (window.desktop && window.desktop.hide) window.desktop.hide();
    if (!window.desktop || !window.desktop.autoclickPick) { finishPick(coord, '拾取失败：桥接不可用', '#dc2626'); return; }
    // 这个 Promise 会一直等到「用户下一次真实左键点击」才返回
    window.desktop.autoclickPick(rule.exePath || '').then(function (r) {
      if (!r || !r.ok) { finishPick(coord, (r && r.error) || '拾取失败', '#dc2626'); return; }
      var cur = state.rules.filter(function (x) { return x.id === rid; })[0] || rule;
      if (cur.ratio) {
        syncRule(rid, 'relXR', r.relXR); syncRule(rid, 'relYR', r.relYR);
        syncRule(rid, 'relX', r.relXR); syncRule(rid, 'relY', r.relYR);
      } else {
        syncRule(rid, 'relX', r.relX); syncRule(rid, 'relY', r.relY);
      }
      var autoBound = false;
      if (!hadExe && r.exe) {
        syncRule(rid, 'exePath', r.exe);
        var inp = el.querySelector('[data-f="exePath"]');
        if (inp) inp.value = r.exe;
        autoBound = true;
      }
      updateCoordLabel(rid, el);
      finishPick(coord,
        '✓ 已拾取你点击的位置' + (autoBound ? '，并绑定 ' + r.exe.split('\\').pop() : '') + '　正在自动保存…',
        '#16a34a');
      // 用户反馈「点保存不保存」：拾取成功直接落盘，不再依赖手动点保存
      persistRules('✅ 已拾取并自动保存（无需再点保存）');
    }).catch(function (e) { finishPick(coord, '拾取失败：' + e.message, '#dc2626'); });
  }

  function buildRules() {
    return state.rules.map(function (r) {
      var c = {
        id: r.id, name: r.name, hotkey: String(r.hotkey || '').trim(),
        exePath: String(r.exePath || '').trim(), ratio: !!r.ratio, enabled: !!r.enabled
      };
      var x = r.ratio && r.relXR !== undefined ? r.relXR : (r.relX || 0);
      var y = r.ratio && r.relYR !== undefined ? r.relYR : (r.relY || 0);
      if (r.ratio) { x = Math.min(1, Math.max(0, Number(x) || 0)); y = Math.min(1, Math.max(0, Number(y) || 0)); }
      else { x = Number(x) || 0; y = Number(y) || 0; }
      c.relX = x; c.relY = y;
      return c;
    });
  }
  function persistRules(label) {
    if (!window.desktop || !window.desktop.autoclickSave) { toast('请在桌面应用中操作'); return Promise.resolve(false); }
    return window.desktop.autoclickSave(buildRules()).then(function (r) {
      msg('acMsg', (r && r.ok) ? (label || '✅ 已保存并生效') : '❌ 保存失败（磁盘不可写？）', !!(r && r.ok));
      refreshAcStatus();
      return !!(r && r.ok);
    }).catch(function (e) { msg('acMsg', '❌ 保存失败：' + e.message, false); return false; });
  }
  function saveRules() {
    if (refreshConflicts()) { toast('存在冲突的快捷键，请先修正'); return; }
    persistRules('✅ 已保存并生效');
  }

  function refreshAcStatus() {
    if (!window.desktop || !window.desktop.autoclickStatus) return;
    window.desktop.autoclickStatus().then(function (s) {
      var el = $('acReg'); if (!el) return;
      var keys = (s && s.registered) || [];
      var fg = String((s && s.foreground) || '').split('\\').pop() || '未知';
      el.textContent = keys.length
        ? '🔒 已全局接管：' + keys.join('、') + '　·　这些键不会再传给浏览器　·　当前前台：' + fg
        : '⚠️ 暂无规则键被接管；若显示「被占用」，请换一个组合键。';
    }).catch(function () {});
  }

  function checkSvc() {
    if (!window.desktop || !window.desktop.engineCheck) return;
    $('txSvc').textContent = '正在检测引擎…';
    window.desktop.engineCheck().then(function (r) {
      if (!r) { $('txSvc').textContent = '检测失败：无返回'; return; }
      var engine = r.engine === 'hunyuan' ? '✅ 混元 TokenHub（hy-mt2-lite，最准）'
        : r.engine === 'zhipu' ? '✅ 智谱 GLM（' + ((r.zhipu && r.zhipu.model) || 'glm-4-flash') + '，永久免费模型）'
          : (r.engine === 'local' ? '本机离线模型（混元 HY-MT1.5-1.8B，不上传）' : '免费公共通道（MyMemory，术语最弱）');
      var langs = (r.ocr && r.ocr.langs) ? ('（' + r.ocr.langs + '）') : '';
      var ocr = r.ocr && r.ocr.ok ? ('原生 OCR ✅ 就绪' + langs + '（ONNX，不联网、不上传）')
        : '原生 OCR ❌ 未就绪' + (r.ocr && r.ocr.msg ? '（' + r.ocr.msg + '）' : '');
      var hub = r.hunyuan ? (r.hunyuan.ok ? '　|　混元 ✅ 可用' : '　|　混元 ❌ ' + r.hunyuan.code) : '';
      $('txSvc').textContent = '识别：' + ocr + '　|　翻译：' + engine + hub + '　|　TMT 已退市。';
    }).catch(function (e) { $('txSvc').textContent = '检测失败：' + e.message; });
  }

  // ---------- 截图设置 ----------
  function saveShotCfg() {
    if (!window.desktop) return;
    var cfg = state.shotcfg || {};
    cfg.targetLang = $('txLang').value;
    cfg.ocrLang = 'chi_sim+eng';
    cfg.tokenhubKey = ($('txHubKey').value || '').trim();
    cfg.zhipuKey = ($('txZpKey').value || '').trim();
    cfg.zhipuModel = ($('txZpModel').value || '').trim() || 'glm-4-flash';
    cfg.mtMode = $('txMtMode').value || 'auto';
    var hk = ($('hkShot').value || '').trim();
    if (hk) cfg.hotkey = hk;
    state.shotcfg = cfg;
    window.desktop.shotcfgSet(cfg).then(function (r) {
      if (r && r.hotkey) state.shotkey = r.hotkey;
      msg('txMsg', '✅ 截图设置已保存', true);
      refreshConflicts();
    }).catch(function (e) { msg('txMsg', '❌ 保存失败：' + e.message, false); });
  }

  // ---------- 本地离线翻译引擎 ----------
  function refreshMtState() {
    var el = $('txMtState');
    if (!el || !window.desktop || !window.desktop.mtStatus) return;
    window.desktop.mtStatus().then(function (r) {
      if (r && r.ok) {
        el.innerHTML = '✅ 已就绪：<b>' + (r.model || 'NLLB') + '</b>，完全离线、图纸不出本机';
        el.style.color = '#15803d';
      } else if (r && r.probing) {
        // 解释器还在后台探测（不再同步等它，免得整页卡住），过一会自己再问一次
        el.textContent = '正在检测本地引擎…';
        el.style.color = 'var(--muted)';
        clearTimeout(refreshMtState._t);
        refreshMtState._t = setTimeout(refreshMtState, 2500);
      } else {
        el.innerHTML = '⚠️ 未就绪（缺' + ((r && r.model) ? 'Python 环境' : '模型文件（约 2.4GB，放在 %APPDATA%\\pipeline-desktop\\mt\\）') + '）';
        el.style.color = '#b45309';
      }
    }).catch(function () { el.textContent = '检测失败'; });
  }
  function testMt() {
    var el = $('txMtState');
    if (!el || !window.desktop || !window.desktop.mtTest) return;
    el.textContent = '本地引擎翻译中（首次要加载模型，约 5~15 秒）…';
    el.style.color = 'var(--muted)';
    var t0 = Date.now();
    window.desktop.mtTest('PIPE SUPPORT DN80 PN16', 'zh').then(function (r) {
      el.innerHTML = '✅ ' + ((Date.now() - t0) / 1000).toFixed(1) + 's → <b>' + String(r || '') + '</b>';
      el.style.color = '#15803d';
    }).catch(function (e) {
      el.textContent = '❌ 本地引擎不可用：' + ((e && e.message) || e);
      el.style.color = '#b91c1c';
    });
  }

  // ---------- 数据刷新 ----------
  function show() {
    // 防御：即便 build 因故未运行，切到本页时也确保骨架已渲染（不会白屏）
    try { build(); } catch (e) { console.error('[automation] build failed in show()', e); }
    if (!window.desktop) return;
    refreshAcStatus();
    window.desktop.hotkeyGet().then(function (r) {
      if (r && r.hotkey) state.hotkey = r.hotkey;
      $('hkToggle').value = state.hotkey;
      refreshConflicts();
    }).catch(function () {});
    window.desktop.shotcfgGet().then(function (c) {
      state.shotcfg = c || {};
      state.shotkey = (c && c.hotkey) || 'Ctrl+Alt+T';
      $('hkShot').value = state.shotkey;
      if (c && c.targetLang) $('txLang').value = c.targetLang;

      $('txHubKey').value = (c && c.tokenhubKey) || '';
      $('txZpKey').value = (c && c.zhipuKey) || '';
      $('txZpModel').value = (c && c.zhipuModel) || 'glm-4-flash';
      $('txMtMode').value = (c && c.mtMode) || 'auto';
      refreshMtState();
      refreshConflicts();
    }).catch(function () {});
    window.desktop.autoclickList().then(function (list) {
      state.rules = (Array.isArray(list) ? list : []).map(function (r) {
        var o = {
          id: r.id || ('r' + Math.random()), name: r.name || '新规则', hotkey: r.hotkey || '',
          exePath: r.exePath || '', ratio: !!r.ratio, enabled: r.enabled !== false,
          relX: Number(r.relX) || 0, relY: Number(r.relY) || 0
        };
        // 磁盘里比例模式存的也是 relX/relY，回填 relXR/relYR，
        // 否则「不重新拾取直接点保存」会把已有坐标清零。
        if (o.ratio) { o.relXR = o.relX; o.relYR = o.relY; }
        return o;
      });
      renderRules(); refreshConflicts();
    }).catch(function () {});
    window.desktop.autoclickActive().then(function (exe) {
      var el = $('acActive');
      if (el) { el.textContent = exe ? '当前前台：' + exe.split('\\').pop() : '当前前台：无'; }
    }).catch(function () {});
  }

  window.AutomationView = { init: build, show: show };

  // 自初始化：不依赖外层 inline 脚本。即便其它初始化（截图浮层等）报错中断，
  // 本页也会在脚本加载时独立渲染，避免出现白屏。build 内部有 built 守卫，重复调用安全。
  try { build(); } catch (e) { console.error('[automation] self-init failed', e); }
})();
