/**
 * ae.js — 自动化编辑器工作区（复刻版，集成在管线工作台内）。
 * 复刻原版布局：资源栏 / 窗口绑定 / 事件列表 / 场景编辑 / 运行控制。
 * 数据格式兼容 autoeditor 的 script.json，全部本地、无登录、无联网。
 * 所有原生能力走 window.desktop 的 ae:* IPC。
 */
(function () {
  'use strict';
  var built = false;
  var state = {
    tasks: [], taskId: null, script: null, mode: 'background',
    running: false, bound: false, win: null, log: []
  };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function toast(msg) {
    var t = $('toast'); if (!t) return;
    t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.add('hidden'); }, 3200);
  }
  function bridge() { return window.desktop || {}; }
  function call(name) {
    var d = bridge();
    if (!d[name]) return Promise.reject(new Error('桥接不可用：' + name));
    return d[name].apply(d, Array.prototype.slice.call(arguments, 1));
  }
  function log(msg) {
    var t = new Date();
    var ts = ('0' + t.getHours()).slice(-2) + ':' + ('0' + t.getMinutes()).slice(-2) + ':' + ('0' + t.getSeconds()).slice(-2);
    state.log.push(ts + '  ' + msg);
    if (state.log.length > 300) state.log.shift();
    var box = $('aeLog');
    if (box) { box.value = state.log.join('\n'); box.scrollTop = box.scrollHeight; }
  }

  // ---------- 布局 ----------
  function build() {
    if (built) return;
    built = true;
    var root = $('ae-root'); if (!root) return;
    root.innerHTML =
      '<div style="display:flex;gap:14px;align-items:flex-start">' +
      '  <!-- 左列：任务 + 窗口 + 事件 -->' +
      '  <div style="width:300px;flex:none">' +
      '    <div class="ae-panel">' +
      '      <div class="ae-hd">任务 <span style="float:right;color:var(--muted);font-size:11px" id="aeTaskCount"></span></div>' +
      '      <div style="display:flex;gap:6px;margin:8px 0">' +
      '        <select class="dw-input" id="aeTaskSel" style="flex:1"></select>' +
      '        <button class="btn sm" id="aeTaskNew" title="新建任务">＋</button>' +
      '        <button class="btn sm" id="aeTaskDel" title="删除任务">🗑</button>' +
      '      </div>' +
      '      <div style="display:flex;gap:6px">' +
      '        <button class="btn sm" id="aeImport">📥 导入脚本.json</button>' +
      '        <button class="btn sm" id="aeExport">📤 导出</button>' +
      '      </div>' +
      '    </div>' +
      '    <div class="ae-panel" style="margin-top:10px">' +
      '      <div class="ae-hd">资源 / 运行</div>' +
      '      <div style="display:flex;gap:6px;margin:8px 0">' +
      '        <button class="btn primary sm" id="aeRun" style="flex:1">▶ 运行</button>' +
      '        <button class="btn sm" id="aeStop" style="flex:1">⏸ 停止</button>' +
      '        <button class="btn sm" id="aeSave" title="保存脚本">💾</button>' +
      '      </div>' +
      '      <div class="ae-win" id="aeWinLine">窗口：未绑定</div>' +
      '      <div style="display:flex;gap:5px;margin-top:8px;flex-wrap:wrap">' +
      '        <button class="btn sm" id="aePickWin">🎯 选择窗口</button>' +
      '        <button class="btn sm" id="aeWinInfo">查看/修改窗口信息</button>' +
      '        <button class="btn sm" id="aeFullscreen">全屏模式</button>' +
      '        <button class="btn sm" id="aeAdb" title="预留 ADB 接口">ADB 模式</button>' +
      '      </div>' +
      '      <div style="margin-top:8px;font-size:12px;color:var(--muted)">绑定模式：' +
      '        <label style="margin-left:6px"><input type="radio" name="aemode" value="background" checked> 后台（不影响前台）</label>' +
      '        <label style="margin-left:6px"><input type="radio" name="aemode" value="foreground"> 前台</label>' +
      '      </div>' +
      '    </div>' +
      '    <div class="ae-panel" style="margin-top:10px">' +
      '      <div class="ae-hd">界面 / 事件</div>' +
      '      <div id="aeScenes" style="margin-top:8px"></div>' +
      '      <button class="btn sm" id="aeNewScene" style="margin-top:8px;width:100%">＋ 新建界面</button>' +
      '    </div>' +
      '  </div>' +
      '  <!-- 右列：场景编辑 + 日志 -->' +
      '  <div style="flex:1;min-width:0">' +
      '    <div class="ae-panel">' +
      '      <div class="ae-hd">场景编辑 <span id="aeSceneTitle" style="float:right;color:var(--muted);font-size:11px"></span></div>' +
      '      <div id="aeEditor" style="margin-top:10px"><div class="dw-empty">请先在左侧选择一个界面/事件</div></div>' +
      '    </div>' +
      '    <div class="ae-panel" style="margin-top:10px">' +
      '      <div class="ae-hd">运行日志</div>' +
      '      <textarea id="aeLog" readonly style="width:100%;height:180px;margin-top:8px;box-sizing:border-box;font-family:Consolas,monospace;font-size:12px"></textarea>' +
      '    </div>' +
      '  </div>' +
      '</div>';

    $('aeTaskSel').addEventListener('change', function () { loadTask(this.value); });
    $('aeTaskNew').addEventListener('click', newTask);
    $('aeTaskDel').addEventListener('click', delTask);
    $('aeImport').addEventListener('click', importScript);
    $('aeExport').addEventListener('click', exportScript);
    $('aeSave').addEventListener('click', saveTask);
    $('aeRun').addEventListener('click', runTask);
    $('aeStop').addEventListener('click', stopTask);
    $('aePickWin').addEventListener('click', pickWin);
    $('aeWinInfo').addEventListener('click', editWinInfo);
    $('aeFullscreen').addEventListener('click', function () { log('全屏模式：脚本 window_info 留空即整屏搜索'); });
    $('aeAdb').addEventListener('click', function () { toast('ADB 模式接口预留，PC 挂机请用窗口绑定'); });
    $('aeNewScene').addEventListener('click', newScene);
    var radios = root.querySelectorAll('input[name="aemode"]');
    for (var i = 0; i < radios.length; i++) radios[i].addEventListener('change', function () {
      state.mode = this.value;
      call('ae:mode', state.mode).catch(function () {});
      log('绑定模式切换为：' + (state.mode === 'background' ? '后台' : '前台') + '（下次运行生效）');
    });
  }

  // ---------- 任务 ----------
  function renderTasks() {
    var sel = $('aeTaskSel'); if (!sel) return;
    var cur = state.taskId;
    sel.innerHTML = state.tasks.map(function (t) {
      return '<option value="' + esc(t.id) + '"' + (String(t.id) === String(cur) ? ' selected' : '') + '>' + esc(t.name || ('任务' + t.id)) + '</option>';
    }).join('') || '<option value="">（无任务）</option>';
    $('aeTaskCount').textContent = state.tasks.length + ' 个';
  }
  function loadTasks() {
    return call('ae:list').then(function (r) {
      state.tasks = r || [];
      renderTasks();
      if (state.tasks.length) return loadTask(state.tasks[0].id);
      state.taskId = null; state.script = null; renderScenes();
    }).catch(function (e) { log('加载任务失败：' + e.message); });
  }
  function loadTask(id) {
    if (!id) return Promise.resolve();
    state.taskId = id;
    return call('ae:load', id).then(function (s) {
      state.script = s;
      renderScenes();
      var w = s.window_info || {};
      $('aeWinLine').textContent = '窗口：' + (w.title || w.class_name || '未绑定');
      log('已加载任务：' + (s.name || id));
    }).catch(function (e) { log('读取任务失败：' + e.message); });
  }
  function newTask() {
    var name = prompt('新任务名称：', '新任务');
    if (!name) return;
    call('ae:new', name).then(function (id) { return loadTasks().then(function () { loadTask(id); }); })
      .catch(function (e) { toast('新建失败：' + e.message); });
  }
  function delTask() {
    if (!state.taskId) return;
    if (!confirm('删除任务「' + (state.script && state.script.name || state.taskId) + '」？')) return;
    call('ae:delete', state.taskId).then(function () { state.taskId = null; state.script = null; return loadTasks(); })
      .catch(function (e) { toast('删除失败：' + e.message); });
  }
  function saveTask() {
    if (!state.taskId || !state.script) { toast('请先选择任务'); return; }
    call('ae:save', state.taskId, state.script).then(function () { toast('已保存'); log('脚本已保存'); })
      .catch(function (e) { toast('保存失败：' + e.message); });
  }
  function importScript() {
    call('ae:import').then(function (r) {
      if (!r) return;
      log('已导入：' + (r.name || '脚本'));
      return loadTasks();
    }).catch(function (e) { toast('导入失败：' + e.message); });
  }
  function exportScript() {
    if (!state.taskId) { toast('请先选择任务'); return; }
    call('ae:export', state.taskId).then(function (p) { toast('已导出：' + p); })
      .catch(function (e) { toast('导出失败：' + e.message); });
  }

  // ---------- 窗口绑定 ----------
  function pickWin() {
    toast('请把目标窗口切到最前，3 秒后自动抓取…');
    return call('ae:pick-window').then(function (w) {
      if (!w) { toast('未抓到窗口'); return; }
      state.win = w;
      if (!state.script) return;
      state.script.window_info = {
        hwnd: w.hwnd, class_name: w.class_name, title: w.title,
        child_class_name: '', child_title: '', is_fullmatch_title: true,
        modify_size: false, width: w.width || 0, height: w.height || 0
      };
      $('aeWinLine').textContent = '窗口：' + w.title;
      log('已选窗口：' + w.title + '（' + w.class_name + '）');
    }).catch(function (e) { toast('抓取失败：' + e.message); });
  }
  function editWinInfo() {
    if (!state.script || !state.script.window_info) { toast('请先选择窗口'); return; }
    var w = state.script.window_info;
    var title = prompt('窗口标题（支持部分匹配）：', w.title || '');
    if (title === null) return;
    w.title = title;
    $('aeWinLine').textContent = '窗口：' + (w.title || w.class_name || '未绑定');
    toast('窗口信息已更新（记得保存）');
  }

  // ---------- 场景 ----------
  function allScenes() {
    if (!state.script) return [];
    var s = state.script;
    var out = [];
    (s.common_event || []).forEach(function (x) { out.push({ x: x, kind: '通用事件' }); });
    (s.common_event_low || []).forEach(function (x) { out.push({ x: x, kind: '通用事件(低)' }); });
    (s.default_scene || []).forEach(function (x) { out.push({ x: x, kind: '默认界面' }); });
    (s.scene_list || []).forEach(function (x) { out.push({ x: x, kind: '界面' }); });
    return out;
  }
  function renderScenes() {
    var box = $('aeScenes'); if (!box) return;
    var arr = allScenes();
    if (!arr.length) { box.innerHTML = '<div class="dw-empty">无场景</div>'; return; }
    box.innerHTML = arr.map(function (o, i) {
      var conds = (o.x.item_group && o.x.item_group.item_list || []).length;
      var acts = (o.x.action_list || []).length;
      return '<div class="ae-scene' + (state._scene === i ? ' active' : '') + '" data-i="' + i + '">' +
        '<div class="nm">' + esc(o.x.name || (o.kind + ' ' + (i + 1))) + '</div>' +
        '<div class="meta">' + o.kind + ' · ' + conds + ' 条件 / ' + acts + ' 动作</div></div>';
    }).join('');
    var nodes = box.querySelectorAll('.ae-scene');
    for (var i = 0; i < nodes.length; i++) nodes[i].addEventListener('click', function () {
      state._scene = Number(this.getAttribute('data-i'));
      renderScenes(); renderEditor();
    });
  }
  function newScene() {
    if (!state.script) { toast('请先选择任务'); return; }
    var name = prompt('新界面名称：', '新界面');
    if (!name) return;
    state.script.default_scene = state.script.default_scene || [];
    state.script.default_scene.push({ name: name, id: '', item_group: { type: 0, relation: 1, item_list: [] }, action_list: [] });
    renderScenes();
    state._scene = allScenes().length - 1;
    renderScenes(); renderEditor();
    log('已新建界面：' + name + '（记得保存）');
  }
  function curScene() {
    var arr = allScenes();
    return (state._scene !== undefined && arr[state._scene]) ? arr[state._scene].x : null;
  }
  function renderEditor() {
    var box = $('aeEditor'); if (!box) return;
    var sc = curScene();
    if (!sc) { box.innerHTML = '<div class="dw-empty">请先在左侧选择一个界面/事件</div>'; $('aeSceneTitle').textContent = ''; return; }
    $('aeSceneTitle').textContent = sc.name || '';
    var imgs = {};
    (state.script.image_list || []).forEach(function (im) { imgs[im.id] = im.name || im.file || im.id; });
    var conds = (sc.item_group && sc.item_group.item_list || []).map(function (it, i) {
      var t = it.type === 1 ? '找图' : it.type === 2 ? '变量' : it.type === 3 ? '颜色' : '类型' + it.type;
      var d = it.type === 1 ? ('图：' + (imgs[it.image_id] || it.image_id)) :
              it.type === 2 ? ('变量' + it.variable_id + ' = ' + esc(it.compare_value)) : esc(it.value || '');
      return '<div class="ae-row"><span class="ae-tag">' + t + '</span> ' + d +
        ' <span class="ae-state">状态' + (it.state === undefined ? 1 : it.state) + '</span></div>';
    }).join('') || '<div class="dw-empty">无条件（始终触发）</div>';
    var acts = (sc.action_list || []).map(function (a, i) {
      var t = a.type === 1 ? '点击坐标' : a.type === 2 ? '点击图片' : a.type === 3 ? '变量' :
              a.type === 4 ? '延时' : a.type === 5 ? '按键' : '类型' + a.type;
      var d = a.type === 1 ? ('(' + a.x + ',' + a.y + ')') :
              a.type === 2 ? ('图：' + (imgs[a.image_id] || a.image_id) + ' × ' + (a.click_times || 1)) :
              a.type === 3 ? ('变量' + a.variable_id) :
              a.type === 4 ? ((a.ms || 0) + 'ms') : a.type === 5 ? ('键 ' + a.vk) : '';
      return '<div class="ae-row"><span class="ae-tag act">' + t + '</span> ' + d + '</div>';
    }).join('') || '<div class="dw-empty">无动作</div>';
    box.innerHTML =
      '<div style="font-size:12px;color:var(--muted);margin-bottom:6px">条件组（' +
      (sc.item_group && sc.item_group.relation === 2 ? '或 OR' : '与 AND') + '）</div>' +
      '<div class="ae-block">' + conds + '</div>' +
      '<div style="font-size:12px;color:var(--muted);margin:12px 0 6px">动作列表</div>' +
      '<div class="ae-block">' + acts + '</div>' +
      '<div style="margin-top:12px;display:flex;gap:6px">' +
      '  <button class="btn sm" id="aeAddCond">＋ 条件</button>' +
      '  <button class="btn sm" id="aeAddAct">＋ 动作</button>' +
      '  <button class="btn sm" id="aeDelScene">删除界面</button>' +
      '</div>' +
      '<div style="margin-top:10px;font-size:11px;color:var(--muted)">完整的可视化条件/动作编辑器正在补全；当前可直接导入原版 script.json 并运行。</div>';
    $('aeAddCond').addEventListener('click', function () { toast('条件编辑面板将在下一步补全'); });
    $('aeAddAct').addEventListener('click', function () { toast('动作编辑面板将在下一步补全'); });
    $('aeDelScene').addEventListener('click', function () {
      if (!confirm('删除界面「' + (sc.name || '') + '」？')) return;
      var idx = -1;
      ['common_event','common_event_low','default_scene','scene_list'].some(function (k) {
        var a = state.script[k] || [];
        var p = a.indexOf(sc); if (p >= 0) { a.splice(p, 1); idx = k; return true; } return false;
      });
      state._scene = undefined; renderScenes(); renderEditor();
    });
  }

  // ---------- 运行 ----------
  function runTask() {
    if (!state.taskId) { toast('请先选择任务'); return; }
    call('ae:start', state.taskId, state.mode).then(function () {
      state.running = true; log('引擎已启动');
    }).catch(function (e) { toast('启动失败：' + e.message); log('启动失败：' + e.message); });
  }
  function stopTask() {
    call('ae:stop').then(function () { state.running = false; log('引擎已停止'); })
      .catch(function (e) { toast('停止失败：' + e.message); });
  }

  function show() {
    build();
    if (!state._inited) { state._inited = true; loadTasks(); }
    var d = bridge();
    if (d.aeOnLog && !state._logHook) {
      state._logHook = true;
      d.aeOnLog(function (m) { log(m); });
    }
    if (d.aeOnState && !state._stateHook) {
      state._stateHook = true;
      d.aeOnState(function (s) { state.running = (s === 'running'); });
    }
  }

  window.AEView = { show: show };
})();
