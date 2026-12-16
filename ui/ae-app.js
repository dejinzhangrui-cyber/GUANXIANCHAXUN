/**
 * ae-app.js — 独立"自动化编辑器"全功能复刻。
 * 每个功能一个真正的独立 BrowserWindow，由 URL ?win=<type> 决定渲染哪个窗口。
 * 数据 100% 兼容原版 script.json。所有原生能力走 window.desktop 桥。
 */
(function () {
  'use strict';

  var QS = new URLSearchParams(location.search);
  var WIN = QS.get('win') || 'launcher';
  var TASK = QS.get('task') || '';
  var SCOPE = QS.get('scope') || 'default_scene';
  var IDX = parseInt(QS.get('idx') || '0', 10);
  var EIDX = parseInt(QS.get('eidx') || '0', 10);
  var KEY = QS.get('key') || '';

  var root = document.getElementById('root');

  // ---------- 通用工具 ----------
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function toast(msg) {
    var t = document.getElementById('toast'); if (!t) return;
    t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.add('hidden'); }, 2600);
  }
  function call(name) {
    var d = window.desktop || {};
    if (!d.aeCall) return Promise.reject(new Error('桥接不可用：aeCall'));
    return d.aeCall.apply(d, [name].concat(Array.prototype.slice.call(arguments, 1)));
  }
  function sub(action, type, opts) {
    var d = window.desktop || {};
    if (d.aeSub) return d.aeSub(action, type, opts || {});
    return Promise.resolve(false);
  }
  function closeMe() { var d = window.desktop || {}; if (d.aeWin) d.aeWin('close'); else window.close(); }
  function setTitle(t) { var d = window.desktop || {}; if (d.aeWin) d.aeWin('title', t); else document.title = t; }
  function onChanged(cb) { var d = window.desktop || {}; if (d.aeOnChanged) d.aeOnChanged(cb); }
  function onLog(cb) { var d = window.desktop || {}; if (d.aeOnLog) d.aeOnLog(cb); }
  function onState(cb) { var d = window.desktop || {}; if (d.aeOnState) d.aeOnState(cb); }
  function load() { return call('load', TASK); }
  function save(script, after) {
    return call('save', TASK, script).then(function () { if (after) after(); })
      .catch(function (e) { toast('保存失败：' + e.message); });
  }
  function freshVars(s) {
    s.var_list = s.var_list || []; s.image_list = s.image_list || []; s.color_list = s.color_list || [];
    s.scene_list = s.scene_list || []; s.common_event = s.common_event || [];
    s.common_event_low = s.common_event_low || []; s.default_scene = s.default_scene || [];
    s.ori_infos = s.ori_infos || []; s.window_info = s.window_info || {};
    return s;
  }
  function nextId(arr) { var m = 0; (arr || []).forEach(function (x) { if (x.id > m) m = x.id; }); return m + 1; }
  /** 取某个"事件容器"：固定分类直接是数组；自定义界面是 scene_list[i].event_list */
  function listOf(s, scope, idx) {
    if (scope === 'scene_list' && idx >= 0) {
      s.scene_list = s.scene_list || [];
      var sc = s.scene_list[idx] || (s.scene_list[idx] = { name: '界面' + (idx + 1), id: '', item_group: { type: 0, relation: 1, item_list: [] }, action_list: [], event_list: [] });
      if (!sc.event_list) sc.event_list = [];
      return sc.event_list;
    }
    if (!s[scope]) s[scope] = [];
    return s[scope];
  }

  /** 页面内输入/确认对话框（模态，替代失效的 prompt/confirm） */
  function ask(opt) {
    return new Promise(function (resolve) {
      var wrap = document.createElement('div'); wrap.className = 'overlay';
      wrap.innerHTML = '<div class="dlg ask-dlg">' +
        '<div class="dlg-hd"><span>' + esc(opt.title || '请输入') + '</span><button class="dlg-x">✕</button></div>' +
        '<div class="dlg-body form">' +
        (opt.input === false ? '' : '<label><span>' + esc(opt.label || '名称') + '</span><input class="ask-input" type="text" value="' + esc(opt.value || '') + '" style="flex:1"></label>') +
        (opt.extra || []).map(function (x, i) { return '<label><span>' + esc(x.l) + '</span><input class="ask-extra" data-k="' + esc(x.k) + '" type="text" value="' + esc(x.v === undefined ? '' : x.v) + '" style="flex:1"></label>'; }).join('') +
        (opt.check ? '<label class="chk"><input class="ask-check" type="checkbox"' + (opt.checkValue ? ' checked' : '') + '> ' + esc(opt.check) + '</label>' : '') +
        (opt.text ? '<div class="ask-text">' + esc(opt.text) + '</div>' : '') +
        '</div><div class="dlg-foot"><span class="spacer"></span><button class="ask-cancel">取消</button><button class="ask-ok primary">确定</button></div></div>';
      document.body.appendChild(wrap);
      var inp = wrap.querySelector('.ask-input');
      var chk = wrap.querySelector('.ask-check');
      function done(v) { wrap.remove(); resolve(v); }
      wrap.querySelector('.dlg-x').onclick = function () { done(null); };
      wrap.querySelector('.ask-cancel').onclick = function () { done(null); };
      wrap.querySelector('.ask-ok').onclick = function () {
        if (opt.input === false) done(true);
        else {
          var extra = {};
          Array.prototype.forEach.call(wrap.querySelectorAll('.ask-extra'), function (e) { extra[e.getAttribute('data-k')] = e.value; });
          done({ value: inp ? inp.value : '', check: chk ? chk.checked : false, extra: extra });
        }
      };
      if (inp) { setTimeout(function () { inp.focus(); inp.select(); }, 30);
        inp.onkeyup = function (e) { if (e.key === 'Enter') wrap.querySelector('.ask-ok').click(); if (e.key === 'Escape') done(null); }; }
    });
  }

  // ============================================================
  // 类型定义（与原版 type 编号完全一致）
  // ============================================================
  var BTN = [['1', '鼠标左键'], ['2', '鼠标右键'], ['3', '鼠标中键']];
  var HAS = [['1', '存在'], ['2', '不存在']];
  var REL = [['1', '等于'], ['2', '不等于'], ['3', '大于'], ['4', '小于']];
  var EKEY = [['0', '按下并抬起'], ['1', '按下'], ['2', '抬起']];
  var SCOPES = [
    { key: 'common_event', name: '通用事件' },
    { key: 'common_event_low', name: '通用事件(低)' },
    { key: 'default_scene', name: '默认界面' }
  ];
  function scopeName(k) { var f = SCOPES.filter(function (s) { return s.key === k; })[0]; return f ? f.name : k; }

  var COND_TYPES = {
    1: { label: '找图', fields: [
      { k: 'image_id', t: 'img', l: '图片' }, { k: 'state', t: 'sel', l: '存在状态', o: HAS },
      { k: 'search_id', t: 'img', l: '范围图（可选）', opt: true }, { k: 'sim', t: 'num', l: '相似度', step: '0.01', def: '0.8' },
      { k: 'timeout', t: 'num', l: '超时(秒)', step: '0.1', def: '0' }, { k: 'reset_timeout', t: 'chk', l: '超时重置' }
    ] },
    2: { label: '变量', fields: [
      { k: 'variable_id', t: 'var', l: '变量' }, { k: 'is_variable_compare', t: 'chk', l: '与变量比较' },
      { k: 'compare_value', t: 'txt', l: '比较值' }, { k: 'state', t: 'sel', l: '关系', o: REL }
    ] },
    3: { label: '找色', fields: [
      { k: 'color_id', t: 'color', l: '颜色' }, { k: 'x', t: 'num', l: 'X' }, { k: 'y', t: 'num', l: 'Y' },
      { k: 'color', t: 'txt', l: '颜色值(16进制)' }, { k: 'sim', t: 'num', l: '相似度', step: '0.01', def: '0.9' },
      { k: 'count', t: 'num', l: '数量' }
    ] },
    4: { label: '屏幕文字', fields: [
      { k: 'text', t: 'txt', l: '包含文字' }, { k: 'sim', t: 'num', l: '相似度', step: '0.01', def: '0.9' },
      { k: 'timeout', t: 'num', l: '超时(秒)', step: '0.1' }
    ] },
    5: { label: '计时器', fields: [
      { k: 'timer_id', t: 'num', l: '计时器ID' }, { k: 'seconds', t: 'num', l: '秒数', step: '0.1' },
      { k: 'state', t: 'sel', l: '条件', o: [['1', '到达'], ['2', '未到达']] }
    ] },
    6: { label: '标签', fields: [
      { k: 'label_id', t: 'label', l: '标签' }, { k: 'state', t: 'sel', l: '状态', o: HAS }
    ] },
    7: { label: 'JS条件', fields: [ { k: 'js', t: 'area', l: 'JavaScript(返回 true/false)' } ] },
    8: { label: '报警', fields: [ { k: 'text', t: 'txt', l: '报警内容' }, { k: 'seconds', t: 'num', l: '持续(秒)', step: '0.1' } ] },
    9: { label: '随机数', fields: [
      { k: 'variable_id', t: 'var', l: '变量' }, { k: 'min', t: 'num', l: '最小值' }, { k: 'max', t: 'num', l: '最大值' }
    ] }
  };

  // 动作类型 —— 右键菜单分组与原版完全一致
  var ACT_GROUPS = [
    { name: '模拟', items: [
      { type: 2, label: '点击图片' }, { type: 20, label: '点击标签' }, { type: 3, label: '点击颜色' },
      { type: 21, label: '点击范围' }, { type: 7, label: '鼠标抬起' }, { type: 11, label: '模拟按键' },
      { type: 8, label: '鼠标滚轮' }, { type: 9, label: '滑动' }, { type: 6, label: '输入文字' },
      { type: 13, label: '结束任务' }
    ] },
    { name: '变量', items: [ { type: 5, label: '变量赋值' } ] },
    { name: '延迟', items: [ { type: 4, label: '延迟' } ] },
    { name: '插件', items: [ { type: 15, label: '插件动作' } ] },
    { name: '启动应用', items: [ { type: 12, label: '启动应用' } ] },
    { name: '执行JS代码', items: [ { type: 14, label: '执行JS代码' } ] },
    { name: '重置所有变量', items: [ { type: 10, label: '重置所有变量' } ] }
  ];
  var ACT_TYPES = {
    1: { label: '点击坐标', fields: [
      { k: 'variable_id', t: 'coord', l: '坐标变量' }, { k: 'button', t: 'sel', l: '按键', o: BTN },
      { k: 'click_times', t: 'num', l: '次数', def: '1' }, { k: 'interval', t: 'num', l: '间隔(ms)' },
      { k: 'press_time', t: 'num', l: '点击时长(ms)' }, { k: 'postpone', t: 'num', l: '延时(秒)', step: '0.1' }
    ] },
    2: { label: '点击图片', fields: [
      { k: 'image_id', t: 'img', l: '图片' }, { k: 'search_id', t: 'img', l: '范围图（可选）', opt: true },
      { k: 'button', t: 'sel', l: '按键', o: BTN }, { k: 'click_times', t: 'num', l: '次数', def: '1' },
      { k: 'interval', t: 'num', l: '间隔(ms)' }, { k: 'press_time', t: 'num', l: '点击时长(ms)' },
      { k: 'offset_x', t: 'num', l: '偏移X' }, { k: 'offset_y', t: 'num', l: '偏移Y' },
      { k: 'postpone', t: 'num', l: '延时(秒)', step: '0.1' }
    ] },
    3: { label: '点击颜色', fields: [
      { k: 'color_id', t: 'color', l: '颜色' }, { k: 'color', t: 'txt', l: '颜色值' },
      { k: 'button', t: 'sel', l: '按键', o: BTN }, { k: 'click_times', t: 'num', l: '次数', def: '1' },
      { k: 'postpone', t: 'num', l: '延时(秒)', step: '0.1' }
    ] },
    4: { label: '延迟', fields: [ { k: 'ms', t: 'num', l: '毫秒', def: '500' } ] },
    5: { label: '变量', fields: [
      { k: 'variable_id', t: 'var', l: '变量' }, { k: 'change_type', t: 'sel', l: '操作', o: [['1', '减少'], ['3', '增加'], ['2', '赋值']] },
      { k: 'change_value', t: 'txt', l: '值' }, { k: 'is_variable_change', t: 'chk', l: '用变量赋值' }
    ] },
    6: { label: '输入文字', fields: [ { k: 'text', t: 'txt', l: '文本' }, { k: 'postpone', t: 'num', l: '延时(秒)', step: '0.1' } ] },
    7: { label: '鼠标抬起', fields: [ { k: 'button', t: 'sel', l: '按键', o: BTN } ] },
    8: { label: '鼠标滚轮', fields: [ { k: 'delta', t: 'num', l: '滚动量(正负)' }, { k: 'postpone', t: 'num', l: '延时(秒)', step: '0.1' } ] },
    9: { label: '滑动', fields: [
      { k: 'x1', t: 'num', l: '起点X' }, { k: 'y1', t: 'num', l: '起点Y' },
      { k: 'x2', t: 'num', l: '终点X' }, { k: 'y2', t: 'num', l: '终点Y' }, { k: 'ms', t: 'num', l: '用时(ms)' }
    ] },
    10: { label: '重置所有变量', fields: [] },
    11: { label: '模拟按键', fields: [
      { k: 'key', t: 'key', l: '键值(VK)' }, { k: 'group_key', t: 'key', l: '组合键(可选)' },
      { k: 'event_type', t: 'sel', l: '方式', o: EKEY }, { k: 'press_time', t: 'num', l: '按下时长(ms)' },
      { k: 'postpone', t: 'num', l: '延时(秒)', step: '0.1' }
    ] },
    12: { label: '启动应用', fields: [ { k: 'path', t: 'txt', l: '程序路径' }, { k: 'args', t: 'txt', l: '参数' } ] },
    13: { label: '结束任务', fields: [] },
    14: { label: '执行JS代码', fields: [ { k: 'js', t: 'area', l: 'JavaScript' } ] },
    15: { label: '插件动作', fields: [ { k: 'plugin', t: 'txt', l: '插件' }, { k: 'func', t: 'txt', l: '方法' }, { k: 'params', t: 'area', l: '参数(JSON)' } ] },
    20: { label: '点击标签', fields: [
      { k: 'label_id', t: 'label', l: '标签' }, { k: 'button', t: 'sel', l: '按键', o: BTN },
      { k: 'click_times', t: 'num', l: '次数', def: '1' }, { k: 'postpone', t: 'num', l: '延时(秒)', step: '0.1' }
    ] },
    21: { label: '点击范围', fields: [
      { k: 'variable_id', t: 'coord', l: '范围变量' }, { k: 'button', t: 'sel', l: '按键', o: BTN },
      { k: 'click_times', t: 'num', l: '次数', def: '1' }, { k: 'postpone', t: 'num', l: '延时(秒)', step: '0.1' }
    ] }
  };

  // 当前手头脚本（各窗口按需 load，编辑后 save）
  var S = null;

  // ---------- 字段渲染（条件/动作编辑器共用） ----------
  function optsFor(t, opt) {
    if (!S) return '';
    var arr;
    if (t === 'img') arr = S.image_list.map(function (x) { return [x.id, x.name || x.file || ('图' + x.id)]; });
    else if (t === 'var') arr = S.var_list.filter(function (x) { return x.type === 1; }).map(function (x) { return [x.id, x.name || ('变量' + x.id)]; });
    else if (t === 'coord') arr = S.var_list.filter(function (x) { return x.type === 2; }).map(function (x) { return [x.id, x.name || x.rect || ('坐标' + x.id)]; });
    else if (t === 'label') arr = S.var_list.filter(function (x) { return x.type === 3; }).map(function (x) { return [x.id, x.name || ('标签' + x.id)]; });
    else if (t === 'color') arr = S.color_list.map(function (x) { return [x.id, x.name || x.color || ('颜色' + x.id)]; });
    else arr = [];
    return (opt ? '<option value="0">（无）</option>' : '') + arr.map(function (o) {
      return '<option value="' + o[0] + '">' + esc(o[1]) + '</option>';
    }).join('');
  }
  function fieldHtml(f, obj) {
    var v = obj[f.k]; if (v === undefined || v === null) v = f.def || '';
    var name = 'data-k="' + f.k + '"';
    var html = '<label class="fld"><span>' + esc(f.l) + '</span>';
    switch (f.t) {
      case 'sel': html += '<select ' + name + '>' + (f.opt ? '<option value="0">（无）</option>' : '') + f.o.map(function (o) {
        return '<option value="' + o[0] + '"' + (String(v) === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
      }).join('') + '</select>'; break;
      case 'chk': html += '<input type="checkbox" ' + name + (v ? ' checked' : '') + '>'; break;
      case 'img': case 'var': case 'coord': case 'label': case 'color':
        html += '<select ' + name + '>' + optsFor(f.t, f.opt) + '</select>';
        // 选中已存的值
        html = html.replace('<option value="' + v + '"', '<option value="' + v + '" selected');
        break;
      case 'key': html += '<input type="number" ' + name + ' value="' + esc(v) + '" placeholder="VK键码">'; break;
      case 'area': html += '<textarea ' + name + ' rows="4">' + esc(v) + '</textarea>'; break;
      default: html += '<input type="' + (f.t === 'num' ? 'number' : 'text') + '" ' + name +
        (f.step ? ' step="' + f.step + '"' : '') + ' value="' + esc(v) + '">';
    }
    return html + '</label>';
  }
  function typeOpts(defs, cur) {
    return Object.keys(defs).map(function (k) {
      return '<option value="' + k + '"' + (String(k) === String(cur) ? ' selected' : '') + '>' + defs[k].label + '</option>';
    }).join('');
  }

  // ============================================================
  // 窗口 1：启动器（任务列表）
  // ============================================================
  function renderLauncher() {
    setTitle('自动化编辑器');
    root.innerHTML =
      '<div class="screen launcher">' +
      '<div class="menubar"><div class="menu-root">文件<div class="menu-pop">' +
      '<div data-act="new">新建任务</div><div data-act="import">导入任务…</div><div data-act="export">导出任务…</div>' +
      '<div class="sep"></div><div data-act="exit">退出</div></div></div></div>' +
      '<div class="account"><span class="avatar">A</span><span class="who">本地工作区</span></div>' +
      '<div class="tabs"><button class="tab active">本地</button></div>' +
      '<div class="tasklist" id="taskList"></div>' +
      '<div class="foot"><button class="wide primary" id="taskNew">新建任务</button></div>' +
      '</div>';
    function showTasks() {
      call('list').then(function (tasks) {
        var box = document.getElementById('taskList');
        box.innerHTML = (tasks || []).map(function (t) {
          return '<div class="task-item" data-id="' + esc(t.id) + '"><span class="ico">▣</span>' +
            '<span class="nm">' + esc(t.name || ('任务' + t.id)) + '</span>' +
            '<button class="del" data-del="' + esc(t.id) + '">🗑</button></div>';
        }).join('') || '<div class="empty">暂无任务，点下方「新建任务」</div>';
        Array.prototype.forEach.call(box.querySelectorAll('.task-item'), function (el) {
          el.onclick = function (e) {
            if (e.target.getAttribute('data-del')) return;
            var id = el.getAttribute('data-id');
            sub('open', 'main', { task: id, key: 'main', title: '自动化编辑器' });
          };
        });
        Array.prototype.forEach.call(box.querySelectorAll('[data-del]'), function (b) {
          b.onclick = function (e) {
            e.stopPropagation();
            ask({ title: '删除任务', input: false, text: '确定删除此任务？不可恢复。' }).then(function (ok) {
              if (ok) call('delete', b.getAttribute('data-del')).then(showTasks);
            });
          };
        });
      }).catch(function (e) { toast('加载失败：' + e.message); });
    }
    function newTask() {
      ask({ title: '新建任务', label: '任务名称', value: '新任务' }).then(function (r) {
        if (!r || !r.value.trim()) return;
        call('new', r.value.trim()).then(function (id) {
          showTasks(); sub('open', 'main', { task: id, key: 'main', title: '自动化编辑器' });
        }).catch(function (e) { toast('新建失败：' + e.message); });
      });
    }
    document.getElementById('taskNew').onclick = newTask;
    Array.prototype.forEach.call(document.querySelectorAll('.menu-root'), function (m) {
      m.onclick = function () { m.classList.toggle('open'); };
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-act]'), function (d) {
      d.onclick = function () {
        var a = d.getAttribute('data-act'); document.querySelectorAll('.menu-root').forEach(function (x) { x.classList.remove('open'); });
        if (a === 'new') newTask();
        else if (a === 'import') call('import').then(function (r) { if (r) { showTasks(); toast('已导入：' + r.name); } }).catch(function (e) { toast(e.message); });
        else if (a === 'export') toast('请到主窗口导出');
        else if (a === 'exit') closeMe();
      };
    });
    showTasks();
  }

  // ============================================================
  // 窗口 2：主编辑窗口（资源栏 + 窗口绑定 + 事件列表 + 新建界面）
  // ============================================================
  function renderMain() {
    root.innerHTML =
      '<div class="screen main">' +
      '<div class="toolbar">' +
      '<button class="tool" id="tbSave" title="保存">💾</button>' +
      '<button class="tool" id="tbSet" title="设置">⚙</button><span class="sep"></span>' +
      '<button class="tool run" id="tbRun" title="运行">▶</button>' +
      '<button class="tool stop" id="tbStop" title="停止">⏹</button>' +
      '<button class="tool" id="tbMon" title="监控曲线">📈</button><span class="sep"></span>' +
      '<button class="tool sm" id="tbRes" title="资源">🖼 资源</button>' +
      '<button class="tool sm" id="tbVar" title="变量">𝑥 变量</button>' +
      '<button class="tool sm" id="tbExp" title="导出">导出</button>' +
      '</div>' +
      '<div class="reslabel">资源</div>' +
      '<div class="winbar"><span class="lbl">窗口：</span><span class="wintitle" id="winTitle">未绑定</span>' +
      '<button class="winextra" id="winMenuBtn">▾</button><button class="pickbtn" id="btnPick" title="选择窗口">↖</button>' +
      '<div class="winmenu hidden" id="winMenu">' +
      '<div data-win="pick">选择窗口</div><div data-win="full">全屏模式</div>' +
      '<div data-win="info">查看/修改窗口信息</div><div data-win="res">修改分辨率</div></div></div>' +
      '<div class="events" id="eventList"></div>' +
      '<div class="foot"><button class="wide" id="sceneNew">新建界面</button></div>' +
      '<div class="statusline" id="statusLine">就绪</div>' +
      '</div>';

    function renderEvents() {
      var box = document.getElementById('eventList'); if (!S) return;
      var html = '';
      // 三个固定分类：通用事件 / 通用事件(低) / 默认界面。点击进去是该分类的事件列表。
      SCOPES.forEach(function (sc) {
        html += '<div class="event-cat" data-scope="' + sc.key + '" data-idx="-1">' + esc(sc.name) + '</div>';
      });
      // 自定义界面（scene_list）—— 原版"新建界面"就是往这里加，主界面可直接删除/重命名
      (S.scene_list || []).forEach(function (s, i) {
        html += '<div class="event-scene" data-scope="scene_list" data-idx="' + i + '">&nbsp;&nbsp;' + esc(s.name || ('界面' + (i + 1))) + '</div>';
      });
      box.innerHTML = html;
      Array.prototype.forEach.call(box.querySelectorAll('[data-scope]'), function (el) {
        el.onclick = function () {
          var sc = el.getAttribute('data-scope'), idx = parseInt(el.getAttribute('data-idx'), 10);
          var nm = idx < 0 ? scopeName(sc) : ((S[sc] && S[sc][idx] && S[sc][idx].name) || scopeName(sc));
          sub('open', 'scene', { task: TASK, scope: sc, idx: idx, key: 'scene|' + sc + '|' + idx, title: nm });
        };
        el.oncontextmenu = function (e) {
          e.preventDefault();
          var sc = el.getAttribute('data-scope'), idx = parseInt(el.getAttribute('data-idx'), 10);
          if (idx < 0) return; // 固定分类不可删
          var arr = S[sc] || [];
          showCtx(e.clientX, e.clientY, [
            { label: '重命名', fn: function () {
              ask({ title: '重命名界面', label: '名称', value: arr[idx].name || '' }).then(function (r) {
                if (r && r.value.trim()) { arr[idx].name = r.value.trim(); save(S, renderEvents); }
              });
            } },
            { label: '复制', fn: function () { arr.push(JSON.parse(JSON.stringify(arr[idx]))); save(S, renderEvents); } },
            { label: '编辑界面标识', fn: function () {
              sub('open', 'sceneident', { task: TASK, scope: sc, idx: idx, key: 'sceneident|' + sc + '|' + idx, title: '界面标识 - ' + (arr[idx].name || idx) });
            } },
            { label: '删除', fn: function () {
              ask({ title: '删除界面', input: false, text: '确定删除此界面？其下事件一并删除。' }).then(function (ok) {
                if (ok) { arr.splice(idx, 1); save(S, renderEvents); }
              });
            } }
          ]);
        };
      });
    }
    function refreshWinTitle() {
      var w = S.window_info || {};
      document.getElementById('winTitle').textContent = w.title || w.class_name || '未绑定';
    }
    function reload() { return load().then(function (s) { S = freshVars(s); renderEvents(); refreshWinTitle(); }); }
    reload();

    // 事件绑定
    document.getElementById('tbSave').onclick = function () { save(S, function () { toast('已保存'); }); };
    document.getElementById('tbSet').onclick = function () { sub('open', 'settings', { task: TASK, key: 'settings', title: '设置' }); };
    document.getElementById('tbRun').onclick = function () {
      call('start', TASK, 'background').then(function () { toast('已开始运行'); document.getElementById('statusLine').textContent = '运行中'; })
        .catch(function (e) { toast('运行失败：' + e.message); });
    };
    document.getElementById('tbStop').onclick = function () { call('stop').then(function () { toast('已停止'); document.getElementById('statusLine').textContent = '就绪'; }); };
    document.getElementById('tbMon').onclick = function () { sub('open', 'monitor', { task: TASK, key: 'monitor', title: '运行监控' }); };
    document.getElementById('tbRes').onclick = function () { sub('open', 'res', { task: TASK, key: 'res', title: '截图列表' }); };
    document.getElementById('tbVar').onclick = function () { sub('open', 'vars', { task: TASK, key: 'vars', title: '查看变量' }); };
    document.getElementById('tbExp').onclick = function () { call('export', TASK).then(function (p) { if (p) toast('已导出：' + p); }); };
    document.getElementById('btnPick').onclick = pickWindow;
    document.getElementById('winMenuBtn').onclick = function (e) { e.stopPropagation(); document.getElementById('winMenu').classList.toggle('hidden'); };
    document.addEventListener('click', function () { document.getElementById('winMenu').classList.add('hidden'); });
    Array.prototype.forEach.call(document.querySelectorAll('[data-win]'), function (d) {
      d.onclick = function () {
        var a = d.getAttribute('data-win');
        if (a === 'pick') pickWindow();
        else if (a === 'full') { S.window_info = { hwnd: 0, title: '', class_name: '', is_fullmatch_title: false }; save(S, refreshWinTitle); toast('已设为全屏'); }
        else if (a === 'info') sub('open', 'wininfo', { task: TASK, key: 'wininfo', title: '窗口信息' });
        else if (a === 'res') sub('open', 'wininfo', { task: TASK, key: 'wininfo', title: '修改分辨率', mode: 'res' });
      };
    });
    document.getElementById('sceneNew').onclick = function () {
      sub('open', 'newscene', { task: TASK, scope: 'scene_list', key: 'newscene', title: '新建界面' });
    };
    function pickWindow() {
      toast('请切到目标窗口，2 秒后抓取…');
      setTimeout(function () {
        call('pickWindow').then(function (w) {
          if (!w) { toast('未抓到窗口'); return; }
          S.window_info = { hwnd: w.hwnd, class_name: w.class_name, title: w.title, child_class_name: '', child_title: '',
            is_fullmatch_title: true, regex_match: false, modify_size: false, width: w.width || 0, height: w.height || 0 };
          save(S, refreshWinTitle); toast('已绑定：' + w.title);
        }).catch(function (e) { toast('抓取失败：' + e.message); });
      }, 2000);
    }
    onChanged(function () { reload(); });
    onLog(function (m) { document.getElementById('statusLine').textContent = m; });
  }

  // ============================================================
  // 窗口 3：界面事件窗口（事件 1/2/3 列表 + 添加事件）
  // ============================================================
  function renderScene() {
    setTitle(IDX < 0 ? scopeName(SCOPE) : '事件');
    root.innerHTML = '<div class="screen scene">' +
      '<div class="scene-list" id="evList"></div>' +
      '<div class="scene-tools"><span id="foldBtn" title="展开/折叠">⌄</span></div>' +
      '<div class="foot"><button class="wide" id="addEvent">添加事件</button></div></div>';
    var arr = null;
    function getArr() { return listOf(S, SCOPE, IDX); }
    function renderList() {
      arr = getArr();
      var box = document.getElementById('evList');
      box.innerHTML = arr.map(function (ev, i) {
        return '<div class="ev-row" data-i="' + i + '">' + (i + 1) + '</div>';
      }).join('');
      Array.prototype.forEach.call(box.querySelectorAll('.ev-row'), function (el) {
        el.onclick = function () {
          var i = parseInt(el.getAttribute('data-i'), 10);
          var name = arr[i].name || (i + 1);
          sub('open', 'event', { task: TASK, scope: SCOPE, idx: IDX, eidx: i, key: 'event|' + SCOPE + '|' + IDX + '|' + i, title: String(name) });
        };
        el.oncontextmenu = function (e) {
          e.preventDefault(); var i = parseInt(el.getAttribute('data-i'), 10);
          showCtx(e.clientX, e.clientY, [
            { label: '编辑', fn: function () { sub('open', 'event', { task: TASK, scope: SCOPE, idx: IDX, eidx: i, key: 'event|' + SCOPE + '|' + IDX + '|' + i, title: String(arr[i].name || (i + 1)) }); } },
            { label: '重命名', fn: function () { ask({ title: '重命名事件', label: '名称', value: arr[i].name || '' }).then(function (r) { if (r && r.value.trim()) { arr[i].name = r.value.trim(); save(S, renderList); } }); } },
            { label: '复制', fn: function () { arr.push(JSON.parse(JSON.stringify(arr[i]))); save(S, renderList); } },
            { label: '删除', fn: function () { ask({ title: '删除', input: false, text: '确定删除此事件？' }).then(function (ok) { if (ok) { arr.splice(i, 1); save(S, renderList); } }); } }
          ]);
        };
      });
    }
    document.getElementById('addEvent').onclick = function () {
      sub('open', 'newscene', { task: TASK, scope: SCOPE, idx: IDX, kind: 'event', key: 'newscene|event', title: '新建事件' });
    };
    load().then(function (s) { S = freshVars(s); var arr = listOf(S, SCOPE, IDX); if (!arr.length) arr.push({ name: (SCOPE === 'scene_list' ? '事件' : scopeName(SCOPE)), id: '', item_group: { type: 0, relation: 1, id: '', item_list: [] }, action_list: [] }); renderList(); });
    onChanged(function () { load().then(function (s) { S = freshVars(s); arr = getArr() || []; renderList(); }); });
  }

  // ============================================================
  // 窗口 4：新建界面 / 新建事件 对话框
  // ============================================================
  function renderNewScene() {
    var isEvent = QS.get('kind') === 'event';
    root.innerHTML = '<div class="screen dialog">' +
      '<div class="form" style="padding:18px">' +
      '<label><span>' + (isEvent ? '输入事件名称' : '输入界面名称') + '</span><input id="nsName" type="text" placeholder="' + (isEvent ? '输入事件名称' : '输入界面名称') + '"></label>' +
      (isEvent ? '<label class="chk"><input id="nsClip" type="checkbox" disabled> 剪切板复制</label>' : '') +
      '</div><div class="foot"><button id="nsCancel">取消</button><button id="nsOk" class="primary">确定</button></div></div>';
    document.getElementById('nsCancel').onclick = closeMe;
    document.getElementById('nsOk').onclick = function () {
      var name = document.getElementById('nsName').value.trim() || (isEvent ? '新事件' : '新界面');
      load().then(function (s) {
        S = freshVars(s);
        var sc = { name: name, id: '', disabled: false, item_group: { type: 0, relation: 1, id: '', item_list: [] }, action_list: [] };
        if (isEvent) {
          var list = listOf(S, SCOPE, IDX);
          list.push(sc);
        } else {
          // 新建界面：原版是往 scene_list 加一个自定义界面（含界面标识 + 事件列表）
          S.scene_list = S.scene_list || [];
          S.scene_list.push({ name: name, id: '', item_group: { type: 0, relation: 1, id: '', item_list: [] }, action_list: [], event_list: [] });
        }
        return save(S, function () { sub('closeall'); });
      }).catch(function (e) { toast('失败：' + e.message); });
    };
    setTimeout(function () { document.getElementById('nsName').focus(); }, 50);
  }

  // ============================================================
  // 窗口 5：事件编辑窗口（条件列表 + 动作列表 + 添加条件/动作）
  // ============================================================
  function renderEvent() {
    root.innerHTML = '<div class="screen evedit">' +
      '<div class="ev-scroll"><div class="item-group" id="condBox"></div></div>' +
      '<div class="foot row"><button id="addCond">添加条件</button><button id="addAct" class="primary">添加动作</button></div>' +
      '</div>';
    var scene = null;
    function arr() { return (listOf(S, SCOPE, IDX) || [])[EIDX]; }
    function renderItems() {
      scene = arr(); if (!scene) { document.getElementById('condBox').innerHTML = '<div class="empty">事件不存在</div>'; return; }
      scene.item_group = scene.item_group || { type: 0, relation: 1, item_list: [] };
      scene.item_group.item_list = scene.item_group.item_list || [];
      scene.action_list = scene.action_list || [];
      var html = '';
      scene.item_group.item_list.forEach(function (it, i) {
        var def = COND_TYPES[it.type] || COND_TYPES[1];
        html += '<div class="ed-item" data-kind="cond" data-i="' + i + '">' +
          '<span class="ed-num">' + (i + 1) + '</span><span class="ed-text">' + describe('cond', it, def) + '</span>' +
          '<button class="ed-up" title="上移">↑</button><button class="ed-down" title="下移">↓</button>' +
          '<button class="ed-info" title="编辑">ⓘ</button><button class="ed-del" title="删除">⊖</button></div>';
      });
      scene.action_list.forEach(function (it, i) {
        var def = ACT_TYPES[it.type] || ACT_TYPES[2];
        html += '<div class="ed-item" data-kind="act" data-i="' + i + '">' +
          '<span class="ed-num">' + (i + 1) + '</span><span class="ed-text">' + describe('act', it, def) + '</span>' +
          '<button class="ed-up" title="上移">↑</button><button class="ed-down" title="下移">↓</button>' +
          '<button class="ed-info" title="编辑">ⓘ</button><button class="ed-del" title="删除">⊖</button></div>';
      });
      document.getElementById('condBox').innerHTML = html || '<div class="empty">（空）</div>';
      Array.prototype.forEach.call(document.querySelectorAll('.ed-item'), function (el) {
        var kind = el.getAttribute('data-kind'), i = parseInt(el.getAttribute('data-i'), 10);
        var list = kind === 'cond' ? scene.item_group.item_list : scene.action_list;
        function move(dir) { var j = i + dir; if (j < 0 || j >= list.length) return; var t = list[i]; list[i] = list[j]; list[j] = t; save(S, renderItems); }
        el.querySelector('.ed-up').onclick = function () { move(-1); };
        el.querySelector('.ed-down').onclick = function () { move(1); };
        el.querySelector('.ed-del').onclick = function () { list.splice(i, 1); save(S, renderItems); };
        el.querySelector('.ed-info').onclick = function () {
          var itm = list[i] || {};
          var isImg = (kind === 'cond' && itm.type === 1) || (kind === 'act' && itm.type === 2);
          if (isImg) {
            sub('open', 'imageedit', { task: TASK, scope: SCOPE, idx: IDX, eidx: EIDX, ei: i, kind: kind,
              key: 'imageedit|' + SCOPE + '|' + EIDX + '|' + kind + '|' + i, title: '编辑图片条件&动作' });
          } else {
            sub('open', kind === 'cond' ? 'cond' : 'act', {
              task: TASK, scope: SCOPE, idx: IDX, eidx: EIDX, ei: i,
              key: (kind === 'cond' ? 'cond' : 'act') + '|' + SCOPE + '|' + EIDX + '|' + kind + '|' + i,
              title: (kind === 'cond' ? '条件 - ' : '动作 - ') + (kind === 'cond' ? COND_TYPES : ACT_TYPES)[itm.type].label
            });
          }
        };
      });
    }
    function describe(kind, it, def) {
      var parts = [def.label];
      def.fields.forEach(function (f) {
        if (it[f.k] === undefined || it[f.k] === '' || it[f.k] === 0) return;
        var val = it[f.k];
        var label = '';
        if (f.o) { var m = f.o.filter(function (o) { return o[0] === String(val); })[0]; label = m ? m[1] : val; }
        else if (f.t === 'img') { var im = (S.image_list || []).filter(function (x) { return x.id == val; })[0]; label = im ? (im.name || im.file) : val; }
        else if (f.t === 'var' || f.t === 'coord' || f.t === 'label') { var v = (S.var_list || []).filter(function (x) { return x.id == val; })[0]; label = v ? (v.name || val) : val; }
        else label = val;
        parts.push(esc(f.l) + ':' + esc(label));
      });
      return parts.join(' · ');
    }
    document.getElementById('addCond').onclick = function () {
      var items = Object.keys(COND_TYPES).map(function (k) {
        return { label: COND_TYPES[k].label, fn: function () {
          var it = { type: parseInt(k, 10), relation: 1, state: 1 };
          if (+k === 1) it.image_id = (S.image_list[0] || {}).id || 0;
          scene.item_group.item_list.push(it); save(S, renderItems);
        } };
      });
      showCtxLast(items, document.getElementById('addCond'));
    };
    document.getElementById('addAct').onclick = function () {
      var items = ACT_GROUPS.map(function (g) {
        return { label: g.name, sub: g.items.filter(function (x) { return ACT_TYPES[x.type]; }).map(function (x) {
          return { label: x.label, fn: function () {
            var it = { type: x.type };
            if (x.type === 2) { it.image_id = (S.image_list[0] || {}).id || 0; it.button = 1; it.click_times = 1; }
            if (x.type === 1) { it.button = 1; it.click_times = 1; }
            if (x.type === 4) it.ms = 500;
            scene.action_list.push(it); save(S, renderItems);
          } };
        }) };
      });
      showCtxLast(items, document.getElementById('addAct'));
    };
    load().then(function (s) { S = freshVars(s); renderItems(); });
    onChanged(function () { load().then(function (s) { S = freshVars(s); renderItems(); }); });
  }

  // ============================================================
  // 窗口 6：条件 / 动作 编辑器
  // ============================================================
  function renderItemEditor(kind) {
    var defs = kind === 'cond' ? COND_TYPES : ACT_TYPES;
    var ei = parseInt(QS.get('ei') || '0', 10);
    var IDENT = QS.get('ident') === '1';
    var obj = null;
    function identObj() {
      var sc = (S.scene_list || [])[IDX] || {};
      sc.item_group = sc.item_group || { item_list: [] }; sc.action_list = sc.action_list || [];
      return sc;
    }
    root.innerHTML = '<div class="screen itemeditor">' +
      '<div class="form" style="padding:14px">' +
      (kind === 'cond' ? '<label><span>条件类型</span><select id="ieType">' + typeOpts(defs, 1) + '</select></label>' : '<label><span>动作类型</span><select id="ieType">' + typeOpts(defs, 2) + '</select></label>') +
      '<div id="ieFields" class="ie-fields"></div>' +
      '</div><div class="foot"><button id="ieCancel">取消</button><button id="ieOk" class="primary">确定</button></div></div>';
    function current() {
      var list;
      if (IDENT) { var sc = identObj(); list = kind === 'cond' ? sc.item_group.item_list : sc.action_list; }
      else { var sc2 = (listOf(S, SCOPE, IDX) || [])[EIDX] || {}; sc2.item_group = sc2.item_group || { item_list: [] }; sc2.action_list = sc2.action_list || []; list = kind === 'cond' ? sc2.item_group.item_list : sc2.action_list; }
      return list[ei];
    }
    function renderFields(type) {
      var def = defs[type] || defs[Object.keys(defs)[0]];
      var o = obj || {};
      document.getElementById('ieFields').innerHTML = def.fields.map(function (f) { return fieldHtml(f, o); }).join('') || '<div class="hint">（无参数）</div>';
    }
    load().then(function (s) {
      S = freshVars(s); obj = JSON.parse(JSON.stringify(current() || {}));
      var type = obj.type || (kind === 'cond' ? 1 : 2);
      document.getElementById('ieType').value = String(type);
      renderFields(type);
    });
    document.getElementById('ieType').onchange = function () { obj = { type: parseInt(this.value, 10) }; if (kind === 'cond') { obj.relation = 1; obj.state = 1; } renderFields(obj.type); };
    document.getElementById('ieCancel').onclick = closeMe;
    document.getElementById('ieOk').onclick = function () {
      var type = parseInt(document.getElementById('ieType').value, 10);
      obj = obj || {}; obj.type = type;
      Array.prototype.forEach.call(document.querySelectorAll('#ieFields [data-k]'), function (inp) {
        var k = inp.getAttribute('data-k');
        var lab = inp.closest('.fld');
        var ftype = inp.type === 'checkbox' ? 'chk' : inp.tagName === 'SELECT' ? 'sel' : inp.tagName === 'TEXTAREA' ? 'area' : inp.type === 'number' || inp.type === 'key' ? 'num' : 'txt';
        if (ftype === 'chk') obj[k] = inp.checked;
        else if (ftype === 'num') obj[k] = parseFloat(inp.value) || 0;
        else obj[k] = inp.value;
      });
      load().then(function (s) {
        S = freshVars(s); var list;
        if (IDENT) { var sc0 = identObj(); list = kind === 'cond' ? sc0.item_group.item_list : sc0.action_list; }
        else { var sc = listOf(S, SCOPE, IDX)[EIDX]; list = kind === 'cond' ? sc.item_group.item_list : sc.action_list; }
        if (ei >= 0 && ei < list.length) list[ei] = obj; else list.push(obj);
        return save(S, function () { sub('closeall'); });
      }).catch(function (e) { toast('失败：' + e.message); });
    };
  }

  // ============================================================
  // 窗口：界面标识编辑（自定义界面：判断条件 + 界面标识动作）
  // ============================================================
  function renderSceneIdent() {
    root.innerHTML = '<div class="screen evedit">' +
      '<div class="sceneident-hint">界面标识：运行时先判断这些条件，成立则执行"界面标识动作"，再循环本界面的事件。</div>' +
      '<div class="ev-scroll"><div class="ident-sec"><div class="ident-title">界面标识条件</div><div id="identConds"></div></div>' +
      '<div class="ident-sec"><div class="ident-title">界面标识动作</div><div id="identActs"></div></div></div>' +
      '<div class="foot row"><button id="idAddCond">添加条件</button><button id="idAddAct" class="primary">添加动作</button></div></div>';
    var sc = null;
    function obj() { return (listOf(S, SCOPE, IDX) && S.scene_list && S.scene_list[IDX]) || {}; }
    function render() {
      sc = obj();
      sc.item_group = sc.item_group || { type: 0, relation: 1, item_list: [] };
      sc.action_list = sc.action_list || [];
      function draw(box, list, kind) {
        box.innerHTML = list.map(function (it, i) {
          var def = (kind === 'cond' ? COND_TYPES : ACT_TYPES)[it.type] || (kind === 'cond' ? COND_TYPES[1] : ACT_TYPES[2]);
          return '<div class="ed-item" data-kind="' + kind + '" data-i="' + i + '"><span class="ed-num">' + (i + 1) + '</span>' +
            '<span class="ed-text">' + describe(kind, it, def) + '</span><button class="ed-up">↑</button><button class="ed-down">↓</button>' +
            '<button class="ed-info">ⓘ</button><button class="ed-del">⊖</button></div>';
        }).join('') || '<div class="empty">（无）</div>';
        Array.prototype.forEach.call(box.querySelectorAll('.ed-item'), function (el) {
          var k = el.getAttribute('data-kind'), i = +el.getAttribute('data-i');
          var arr = k === 'cond' ? sc.item_group.item_list : sc.action_list;
          function mv(d) { var j = i + d; if (j < 0 || j >= arr.length) return; var t = arr[i]; arr[i] = arr[j]; arr[j] = t; save(S, render); }
          el.querySelector('.ed-up').onclick = function () { mv(-1); };
          el.querySelector('.ed-down').onclick = function () { mv(1); };
          el.querySelector('.ed-del').onclick = function () { arr.splice(i, 1); save(S, render); };
          el.querySelector('.ed-info').onclick = function () {
            var itm = arr[i] || {};
            var isImg = (k === 'cond' && itm.type === 1) || (k === 'act' && itm.type === 2);
            if (isImg) {
              sub('open', 'imageedit', { task: TASK, scope: SCOPE, idx: IDX, eidx: -1, ei: i, kind: k, ident: 1,
                key: 'imageedit|ident|' + IDX + '|' + k + '|' + i, title: '编辑图片条件&动作' });
            } else {
              sub('open', k === 'cond' ? 'cond' : 'act', { task: TASK, scope: SCOPE, idx: IDX, eidx: -1, ei: i, ident: 1,
                key: 'ident|' + (k === 'cond' ? 'cond' : 'act') + '|' + IDX + '|' + i, title: (k === 'cond' ? '条件 - ' : '动作 - ') + ((k === 'cond' ? COND_TYPES : ACT_TYPES)[itm.type] || {}).label });
            }
          };
        });
      }
      function it0(x) { return x || {}; }
      draw(document.getElementById('identConds'), sc.item_group.item_list, 'cond');
      draw(document.getElementById('identActs'), sc.action_list, 'act');
    }
    document.getElementById('idAddCond').onclick = function () {
      showCtxLast(Object.keys(COND_TYPES).map(function (k) { return { label: COND_TYPES[k].label, fn: function () {
        var it = { type: +k, relation: 1, state: 1 }; if (+k === 1) it.image_id = (S.image_list[0] || {}).id || 0;
        sc.item_group.item_list.push(it); save(S, render);
      } }; }), document.getElementById('idAddCond'));
    };
    document.getElementById('idAddAct').onclick = function () {
      showCtxLast(ACT_GROUPS.map(function (g) { return { label: g.name, sub: g.items.filter(function (x) { return ACT_TYPES[x.type]; }).map(function (x) {
        return { label: x.label, fn: function () { sc.action_list.push({ type: x.type }); save(S, render); } };
      }) }; }), document.getElementById('idAddAct'));
    };
    load().then(function (s) { S = freshVars(s); render(); });
    onChanged(function () { load().then(function (s) { S = freshVars(s); render(); }); });
  }

  // ============================================================
  // 图片条件&动作合并编辑器（原版"编辑图片条件&动作"，图8全字段）
  // 左：原图预览 + 框选查找范围/点击偏移；右：条件 + 动作 全部参数
  // ============================================================
  function renderImageEdit() {
    var ei = parseInt(QS.get('ei') || '0', 10);
    var KIND = QS.get('kind') || 'cond';
    var IDENT = QS.get('ident') === '1';
    var imgList = [];
    var cur = null, curImg = null, state = { sel: null, mode: 'find' };
    root.innerHTML =
      '<div class="screen img-editor">' +
      '<div class="imged-left">' +
      '<div class="imged-bar"><select id="ieImgSel" style="flex:1"></select><button id="ieShot" class="tiny">截屏</button><button id="ieImport" class="tiny">导入原图</button></div>' +
      '<div class="imged-stage" id="ieStage"><canvas id="ieCanvas"></canvas><div class="crop-sel hidden" id="ieSel"></div></div>' +
      '<div class="imged-ctrl">' +
      '<label>相似度 <input id="ieSim" type="number" min="0.5" max="1" step="0.01" value="0.8" style="width:62px"></label>' +
      '<label>匹配方式 <select id="ieType"><option value="0">普通</option><option value="1">HSI</option><option value="2">黑白</option></select></label>' +
      '<label>阈值 <input id="ieThr" type="number" value="150" style="width:60px"></label>' +
      '<label>半径 <input id="ieRadius" type="range" min="0" max="255" value="150"></label>' +
      '<label>过滤色 <select id="ieFilter" style="width:90px"></select></label>' +
      '<label class="chk"><input type="checkbox" id="ieUseFilter"> 启用过滤</label>' +
      '</div>' +
      '<div class="imged-cropbtns"><button id="ieCropFind">框选设为查找范围</button><button id="ieCropOffset">框选设为点击偏移</button><button id="ieClearSel">清除框选</button></div>' +
      '<div class="imged-rect">框选：<b id="ieRect">未选择</b>　查找范围：<b id="ieFindRect">-</b>　点击偏移：<b id="ieOffset">-</b></div>' +
      '</div>' +
      '<div class="imged-right">' +
      '<div class="ie-sec"><div class="ie-tt">条件（找图图片作为判断条件）</div>' +
      '<label class="chk"><input type="checkbox" id="ieCondOn"> 启用条件</label>' +
      '<label><span>存在状态</span><select id="ieState"><option value="1">存在</option><option value="2">不存在</option></select></label>' +
      '<label><span>超时(秒)</span><input id="ieTimeout" type="number" step="0.1" value="0" style="width:90px"></label>' +
      '<label class="chk"><input type="checkbox" id="ieReset"> 条件成立重新计时</label>' +
      '<label><span>查找范围(默认裁剪区)</span><select id="ieSearchId" style="width:150px"></select></label>' +
      '<div class="hint">超时：状态持续达到指定秒数才返回真，0 表示立即判断。</div></div>' +
      '<div class="ie-sec"><div class="ie-tt">动作（找到后点击图片）</div>' +
      '<label class="chk"><input type="checkbox" id="ieActOn"> 启用动作</label>' +
      '<label><span>鼠标操作</span><span class="inline"><label class="chk"><input type="radio" name="ieMouseOp" value="click" checked> 点击</label><label class="chk"><input type="radio" name="ieMouseOp" value="down"> 按下</label><label class="chk"><input type="radio" name="ieMouseOp" value="move"> 移动</label></span></label>' +
      '<label><span>鼠标按键</span><span class="inline"><label class="chk"><input type="radio" name="ieBtn" value="1" checked> 左键</label><label class="chk"><input type="radio" name="ieBtn" value="2"> 右键</label></span></label>' +
      '<label><span>等待时长(秒)</span><input id="iePostpone" type="number" step="0.1" value="0" style="width:90px"></label>' +
      '<label><span>点击时长(秒)</span><input id="iePress" type="number" step="0.05" value="0" style="width:90px"></label>' +
      '<label><span>点击次数</span><input id="ieTimes" type="number" value="1" style="width:80px"></label>' +
      '<label><span>点击间隔(秒)</span><input id="ieInterval" type="number" step="0.1" value="0" style="width:90px"></label>' +
      '<div class="hint">点击偏移：从原图框选一块，点击该区域相对图片的中心。0 表示点图片中心。</div></div>' +
      '</div>' +
      '<div class="foot"><button id="ieCancel">取消</button><button id="ieOk" class="primary">确定</button></div>' +
      '</div>';

    function curObj() {
      if (IDENT) {
        var sc = (S.scene_list || [])[IDX] || {};
        sc.item_group = sc.item_group || { item_list: [] }; sc.action_list = sc.action_list || [];
        return { conds: sc.item_group.item_list, acts: sc.action_list };
      }
      var e = (listOf(S, SCOPE, IDX) || [])[EIDX] || {};
      e.item_group = e.item_group || { item_list: [] }; e.action_list = e.action_list || [];
      return { conds: e.item_group.item_list, acts: e.action_list };
    }
    function fillImgSel() {
      var sel = document.getElementById('ieImgSel');
      imgList = S.image_list || [];
      sel.innerHTML = imgList.map(function (x) { return '<option value="' + x.id + '">' + esc(x.name || x.file || ('图' + x.id)) + '</option>'; }).join('') || '<option value="0">（无图片，请到资源→截图裁剪）</option>';
      document.getElementById('ieSearchId').innerHTML = '<option value="0">（默认）</option>' + (S.var_list || []).filter(function (v) { return v.type === 2; }).map(function (v) { return '<option value="' + v.id + '">' + esc(v.name || v.rect || v.id) + '</option>'; }).join('');
      document.getElementById('ieFilter').innerHTML = '<option value="0">（无）</option>' + (S.color_list || []).map(function (c) { return '<option value="' + c.id + '">' + esc(c.name || c.value || c.id) + '</option>'; }).join('');
    }
    function loadImg(id) {
      curImg = imgList.filter(function (x) { return x.id == id; })[0] || null;
      if (!curImg) { document.getElementById('ieCanvas').width = 0; return; }
      call('readImage', TASK, 'ori/' + (curImg.ori || curImg.file)).then(function (du) {
        var im = new Image();
        im.onload = function () { var c = document.getElementById('ieCanvas'); c.width = im.width; c.height = im.height; c.getContext('2d').drawImage(im, 0, 0); };
        im.onerror = function () { call('readImage', TASK, 'image/' + curImg.file).then(function (du2) { var im2 = new Image(); im2.onload = function () { var c = document.getElementById('ieCanvas'); c.width = im2.width; c.height = im2.height; c.getContext('2d').drawImage(im2, 0, 0); }; im2.src = du2; }).catch(function () {}); };
        im.src = du;
      }).catch(function () {});
      if (curImg) {
        document.getElementById('ieSim').value = curImg.sim != null ? curImg.sim : 0.8;
        document.getElementById('ieType').value = String(curImg.type || 0);
        document.getElementById('ieThr').value = curImg.threshold || 150;
        document.getElementById('ieFindRect').textContent = curImg.rect || '-';
      }
    }
    function applyObj() {
      var o = curObj();
      cur = (KIND === 'cond' ? o.conds : o.acts)[ei] || {};
      document.getElementById('ieCondOn').checked = KIND === 'cond';
      document.getElementById('ieActOn').checked = KIND === 'act';
      if (KIND === 'cond') {
        document.getElementById('ieState').value = String(cur.state || 1);
        document.getElementById('ieTimeout').value = cur.timeout || 0;
        document.getElementById('ieReset').checked = !!cur.reset_timeout;
        document.getElementById('ieSearchId').value = String(cur.search_id || 0);
        if (cur.image_id) document.getElementById('ieImgSel').value = String(cur.image_id);
      } else {
        document.getElementById('iePostpone').value = cur.postpone || 0;
        document.getElementById('iePress').value = cur.press_time || 0;
        document.getElementById('ieTimes').value = cur.click_times || 1;
        document.getElementById('ieInterval').value = cur.interval || 0;
        var mo = cur.mouse_op || 'click'; var rb = document.querySelector('[name=ieMouseOp][value=' + mo + ']'); if (rb) rb.checked = true;
        var bb = document.querySelector('[name=ieBtn][value=' + (cur.button || 1) + ']'); if (bb) bb.checked = true;
        document.getElementById('ieOffset').textContent = cur.offset_rect || '-';
        if (cur.image_id) document.getElementById('ieImgSel').value = String(cur.image_id);
      }
      loadImg((document.getElementById('ieImgSel').value) || (cur.image_id) || 1);
    }
    document.getElementById('ieImgSel').onchange = function () { loadImg(this.value); };
    document.getElementById('ieShot').onclick = function () { call('capture', TASK).then(function () { reload(); }); };
    document.getElementById('ieImport').onclick = function () { call('importOri', TASK).then(function () { reload(); }); };
    // 框选
    var sel = document.getElementById('ieSel'), canvas = document.getElementById('ieCanvas'), start = null;
    canvas.onmousedown = function (e) { if (!canvas.width) return; var r = canvas.getBoundingClientRect(); start = { x: e.clientX - r.left, y: e.clientY - r.top }; sel.classList.remove('hidden'); };
    document.addEventListener('mousemove', function (e) {
      if (!start) return; var r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      var x1 = Math.max(0, Math.min(start.x, x)), y1 = Math.max(0, Math.min(start.y, y)), x2 = Math.min(canvas.width, Math.max(start.x, x)), y2 = Math.min(canvas.height, Math.max(start.y, y));
      sel.style.left = x1 + 'px'; sel.style.top = y1 + 'px'; sel.style.width = (x2 - x1) + 'px'; sel.style.height = (y2 - y1) + 'px';
      state.sel = [Math.round(x1), Math.round(y1), Math.round(x2 - x1), Math.round(y2 - y1)];
      document.getElementById('ieRect').textContent = state.sel.join(',');
    });
    document.addEventListener('mouseup', function () { start = null; });
    document.getElementById('ieCropFind').onclick = function () { if (state.sel) document.getElementById('ieFindRect').textContent = state.sel.join(','); };
    document.getElementById('ieCropOffset').onclick = function () { if (state.sel) document.getElementById('ieOffset').textContent = state.sel.join(','); };
    document.getElementById('ieClearSel').onclick = function () { state.sel = null; sel.classList.add('hidden'); document.getElementById('ieRect').textContent = '未选择'; };
    document.getElementById('ieCancel').onclick = closeMe;
    document.getElementById('ieOk').onclick = function () {
      call('load', TASK).then(function (s) {
        S = freshVars(s); var o = curObj();
        var id = parseInt(document.getElementById('ieImgSel').value, 10) || 0;
        var condOn = document.getElementById('ieCondOn').checked;
        var actOn = document.getElementById('ieActOn').checked;
        function num(i, d) { var v = parseFloat(document.getElementById(i).value); return isNaN(v) ? d : v; }
        var findRect = document.getElementById('ieFindRect').textContent;
        var offset = document.getElementById('ieOffset').textContent;
        // 更新图片资源属性
        if (curImg) {
          curImg.sim = num('ieSim', 0.8); curImg.type = parseInt(document.getElementById('ieType').value, 10) || 0;
          curImg.threshold = num('ieThr', 150); curImg.filter_color = parseInt(document.getElementById('ieFilter').value, 10) || 0;
          curImg.filter_sim = document.getElementById('ieUseFilter').checked ? curImg.sim : 0;
          if (findRect && findRect !== '-') curImg.rect = findRect;
        }
        function saveOne(dst, idx, make) {
          var old = dst[idx] || {}; var merged = make(old);
          if (idx >= 0 && idx < dst.length) dst[idx] = merged; else dst.push(merged);
        }
        if (KIND === 'cond' && condOn) {
          saveOne(o.conds, ei, function (x) { x.type = 1; x.relation = 1; x.image_id = id;
            x.state = parseInt(document.getElementById('ieState').value, 10) || 1;
            x.timeout = num('ieTimeout', 0); x.reset_timeout = document.getElementById('ieReset').checked;
            x.search_id = parseInt(document.getElementById('ieSearchId').value, 10) || 0;
            var fr = document.getElementById('ieFindRect').textContent; if (fr && fr !== '-') x.find_rect = fr;
            return x; });
        }
        if (actOn) {
          var mo = (document.querySelector('[name=ieMouseOp]:checked') || {}).value || 'click';
          var btn = parseInt((document.querySelector('[name=ieBtn]:checked') || {}).value, 10) || 1;
          var act = { type: 2, image_id: id, mouse_op: mo, button: btn,
            postpone: num('iePostpone', 0), press_time: num('iePress', 0), click_times: num('ieTimes', 1) || 1, interval: num('ieInterval', 0) };
          if (offset && offset !== '-') act.offset_rect = offset;
          // 找到当前事件里的"点击图片"动作并替换；没有则追加
          var ai = -1; o.acts.forEach(function (a, i2) { if (a.type === 2 && a.image_id === id && ai < 0) ai = i2; });
          if (KIND === 'act' && ei >= 0 && o.acts[ei] && o.acts[ei].type === 2) ai = ei;
          if (ai >= 0) o.acts[ai] = act; else o.acts.push(act);
        }
        return save(S, function () { sub('closeall'); });
      }).catch(function (e) { toast('失败：' + e.message); });
    };
    reload();
    onChanged(function () { reload(); });
  }

  // ============================================================
  // 窗口 7：设置（图3 完整复刻）
  // ============================================================
  function renderSettings() {
    var SPEEDS = ['龟速', '慢速', '中速', '快速', '极速'];
    root.innerHTML = '<div class="screen settings">' +
      '<div class="form" style="padding:14px;overflow:auto">' +
      '<label><span>扩大默认查找范围</span><span class="inline"><input id="stExpand" type="number" min="0" value="0" style="width:80px"><button id="stRefresh" class="tiny">⟳</button></span></label>' +
      '<label class="chk"><input id="stRecord" type="checkbox"> 录制回放</label>' +
      '<div class="group-box"><div class="group-title">多窗口运行策略</div>' +
      '<label class="chk"><input type="radio" name="strat" value="parallel"> 并行</label>' +
      '<label class="chk"><input type="radio" name="strat" value="serial" checked> 串行</label>' +
      '<div class="hint">注：并行运行速度快、占用资源高；串行运行效率慢、占用资源少</div></div>' +
      '<label><span>运行速度</span><span class="inline"><input id="stSpeed" type="range" min="0" max="4" value="4" style="width:220px"><span id="stSpeedLbl">极速</span></span></label>' +
      '<div class="group-box"><div class="group-title">事件循环</div>' +
      '<label><span>触发模式</span><select id="stEventMode"><option value="single">单事件（命中即进入下一轮）</option><option value="sequence">顺序（命中后继续往下）</option></select></label>' +
      '<label><span>循环间隔(ms)</span><input id="stLoop" type="number" min="0" value="200" style="width:100px"></label>' +
      '<div class="hint">单事件：每轮只执行一个命中的事件；顺序：每轮把所有命中事件依次执行。</div></div>' +
      '<div class="group-box"><div class="group-title">后台设置</div>' +
      '<label class="chk"><input id="stBackAct" type="checkbox"> 后台键鼠</label>' +
      '<label class="chk"><input id="stBackCap" type="checkbox"> 后台截屏</label>' +
      '<div class="hint">后台设置说明：<br>1、目标窗口不能最小化，部分应用不支持<br>2、使用ADB和全屏模式不需要设置此项<br>3、可选择插件替代编辑器后台功能</div></div>' +
      '<div class="group-box"><div class="group-title">热键设置</div>' +
      '<label><span>截屏</span><input id="hkShot" value="Alt+Shift+S"></label>' +
      '<label><span>启动任务</span><input id="hkStart" value="F8"></label>' +
      '<label><span>停止任务</span><input id="hkStop" value="F10"></label></div>' +
      '</div><div class="foot"><button id="stCancel">取消</button><button id="stOk" class="primary">确定</button></div>';
    load().then(function (s) {
      S = freshVars(s);
      document.getElementById('stExpand').value = s.expand_size || 0;
      document.getElementById('stRecord').checked = !!s.record_replay;
      var st = s.concurrency === false ? 'serial' : 'parallel';
      Array.prototype.forEach.call(document.querySelectorAll('[name=strat]'), function (r) { r.checked = r.value === st; });
      var sp = s.run_speed === undefined ? 4 : s.run_speed;
      document.getElementById('stSpeed').value = sp; document.getElementById('stSpeedLbl').textContent = SPEEDS[sp] || '极速';
      document.getElementById('stEventMode').value = s.event_mode === 'sequence' ? 'sequence' : 'single';
      document.getElementById('stLoop').value = s.loop_interval || 200;
      document.getElementById('stBackAct').checked = !!s.back_act;
      document.getElementById('stBackCap').checked = !!s.back_capture;
      var hk = s.hotkeys || {};
      document.getElementById('hkShot').value = hk.shot || 'Alt+Shift+S';
      document.getElementById('hkStart').value = hk.start || 'F8';
      document.getElementById('hkStop').value = hk.stop || 'F10';
    });
    document.getElementById('stSpeed').oninput = function () { document.getElementById('stSpeedLbl').textContent = SPEEDS[+this.value]; };
    document.getElementById('stCancel').onclick = closeMe;
    document.getElementById('stOk').onclick = function () {
      load().then(function (s) {
        S = freshVars(s);
        S.expand_size = parseInt(document.getElementById('stExpand').value, 10) || 0;
        S.record_replay = document.getElementById('stRecord').checked;
        var r = document.querySelector('[name=strat]:checked'); S.concurrency = r ? r.value === 'parallel' : true;
        S.run_speed = parseInt(document.getElementById('stSpeed').value, 10);
        S.event_mode = document.getElementById('stEventMode').value;
        S.loop_interval = parseInt(document.getElementById('stLoop').value, 10) || 200;
        S.back_act = document.getElementById('stBackAct').checked;
        S.back_capture = document.getElementById('stBackCap').checked;
        S.hotkeys = { shot: document.getElementById('hkShot').value, start: document.getElementById('hkStart').value, stop: document.getElementById('hkStop').value };
        return save(S, closeMe);
      });
    };
  }

  // ============================================================
  // 窗口 8：查看变量（图5）
  // ============================================================
  function renderVars() {
    root.innerHTML = '<div class="screen vars">' +
      '<div class="var-head"><input id="varSearch" placeholder="搜索" style="flex:1"><button id="varAdd" class="addplus" title="新建变量">＋</button></div>' +
      '<div class="var-check"><label class="chk"><input id="ckVar" type="checkbox" checked> 变量</label><label class="chk"><input id="ckRange" type="checkbox" checked> 范围</label></div>' +
      '<div class="var-list" id="varList"></div>' +
      '<div class="foot"><button id="varCancel">取消</button><button id="varOk" class="primary">确定</button></div></div>';
    function render() {
      var kw = document.getElementById('varSearch').value.trim();
      var showVar = document.getElementById('ckVar').checked, showRange = document.getElementById('ckRange').checked;
      var items = [];
      if (showVar) (S.var_list || []).filter(function (v) { return v.type === 1; }).forEach(function (v) { items.push({ id: v.id, name: '@' + (v.name || v.id), kind: 'var' }); });
      if (showRange) (S.var_list || []).filter(function (v) { return v.type === 2; }).forEach(function (v) { items.push({ id: v.id, name: (v.name || v.rect || v.id), kind: 'range' }); });
      items = items.filter(function (x) { return !kw || x.name.indexOf(kw) >= 0; });
      document.getElementById('varList').innerHTML = items.map(function (x) {
        return '<div class="var-row" data-id="' + x.id + '" data-kind="' + x.kind + '">' + esc(x.name) + '</div>';
      }).join('') || '<div class="empty">（无变量）</div>';
      Array.prototype.forEach.call(document.querySelectorAll('.var-row'), function (el) {
        el.ondblclick = function () {
          var id = parseInt(el.getAttribute('data-id'), 10), k = el.getAttribute('data-kind');
          var v = (S.var_list || []).filter(function (x) { return x.id === id; })[0];
          sub('open', 'newvar', { task: TASK, editId: id, vtype: k === 'range' ? 2 : (v && v.type) || 1, key: 'newvar|' + id, title: '编辑变量' });
        };
      });
    }
    document.getElementById('varSearch').oninput = render;
    document.getElementById('ckVar').onchange = render;
    document.getElementById('ckRange').onchange = render;
    document.getElementById('varAdd').onclick = function () { sub('open', 'newvar', { task: TASK, key: 'newvar|new', title: '新建变量' }); };
    document.getElementById('varCancel').onclick = closeMe;
    document.getElementById('varOk').onclick = closeMe;
    load().then(function (s) { S = freshVars(s); render(); });
    onChanged(function () { load().then(function (s) { S = freshVars(s); render(); }); });
  }

  // ============================================================
  // 窗口 9：新建变量（图5 —— 变量/计时器/定时器/随机 四Tab）
  // ============================================================
  function renderNewVar() {
    var editId = QS.get('editId') || '';
    var initType = parseInt(QS.get('vtype') || '1', 10);
    var TABS = [['1', '变量'], ['5', '计时器'], ['6', '定时器'], ['9', '随机']];
    root.innerHTML = '<div class="screen newvar">' +
      '<div class="tabs2">' + TABS.map(function (t) { return '<button class="tab2" data-t="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</div>' +
      '<div class="form" style="padding:14px"><label><span>名称：</span><input id="nvName" style="flex:1"></label>' +
      '<label><span>默认值：</span><input id="nvVal" style="flex:1"></label>' +
      '<div id="nvExtra"></div>' +
      '<div class="nv-radio"><label class="chk"><input type="radio" name="nvScope" value="normal" checked> 普通</label>' +
      '<label class="chk"><input type="radio" name="nvScope" value="config"> 配置</label>' +
      '<label class="chk"><input type="radio" name="nvScope" value="global"> 全局</label></div>' +
      '</div><div class="foot"><button id="nvCancel">取消</button><button id="nvOk" class="primary">确定</button></div></div>';
    var curType = initType;
    function switchTab(t) {
      curType = t;
      Array.prototype.forEach.call(document.querySelectorAll('.tab2'), function (b) { b.classList.toggle('active', b.getAttribute('data-t') === String(t)); });
      var extra = '';
      if (t === '5' || t === '6') extra = '<label><span>时间(秒)：</span><input id="nvSeconds" type="number" step="0.1" value="1"></label>';
      if (t === '9') extra = '<label><span>最小：</span><input id="nvMin" type="number" value="0"></label><label><span>最大：</span><input id="nvMax" type="number" value="100"></label>';
      document.getElementById('nvExtra').innerHTML = extra;
    }
    Array.prototype.forEach.call(document.querySelectorAll('.tab2'), function (b) { b.onclick = function () { switchTab(b.getAttribute('data-t')); }; });
    load().then(function (s) {
      S = freshVars(s);
      if (editId) {
        var v = (S.var_list || []).filter(function (x) { return x.id == editId; })[0];
        if (v) {
          document.getElementById('nvName').value = v.name || '';
          document.getElementById('nvVal').value = v.value || '';
          switchTab(v.type || initType);
          if (document.getElementById('nvSeconds') && v.seconds) document.getElementById('nvSeconds').value = v.seconds;
          var scope = v.is_config ? 'config' : v.is_global ? 'global' : 'normal';
          var r = document.querySelector('[name=nvScope][value=' + scope + ']'); if (r) r.checked = true;
        }
      } else switchTab(initType);
    });
    document.getElementById('nvCancel').onclick = closeMe;
    document.getElementById('nvOk').onclick = function () {
      load().then(function (s) {
        S = freshVars(s);
        var name = document.getElementById('nvName').value.trim() || '变量';
        var scope = (document.querySelector('[name=nvScope]:checked') || {}).value || 'normal';
        var v = {
          type: curType, id: editId ? parseInt(editId, 10) : nextId(S.var_list),
          name: name, value: document.getElementById('nvVal').value,
          is_local: false, is_config: scope === 'config', is_global: scope === 'global',
          line_count: -1, style: 0, condition_values: [], action_values: []
        };
        if (document.getElementById('nvSeconds')) v.seconds = parseFloat(document.getElementById('nvSeconds').value) || 1;
        if (document.getElementById('nvMin')) { v.min = parseFloat(document.getElementById('nvMin').value) || 0; v.max = parseFloat(document.getElementById('nvMax').value) || 100; }
        if (editId) {
          var i = S.var_list.findIndex(function (x) { return x.id == editId; });
          if (i >= 0) S.var_list[i] = v; else S.var_list.push(v);
        } else S.var_list.push(v);
        return save(S, function () { sub('close', 'newvar', { key: KEY }); });
      });
    };
  }

  // ============================================================
  // 窗口 10：资源 / 截图列表（图1 左下）
  // ============================================================
  function renderRes() {
    var TABS = [
      { k: 'ori', n: '原图' }, { k: 'img', n: '截图' }, { k: 'var', n: '变量' },
      { k: 'range', n: '范围' }, { k: 'color', n: '颜色' }, { k: 'config', n: '配置' }, { k: 'model', n: '模型' }
    ];
    var tab = QS.get('tab') || 'img';
    root.innerHTML = '<div class="screen reswin">' +
      '<div class="restabs">' + TABS.map(function (t) { return '<button class="restab" data-tab="' + t.k + '">' + t.n + '</button>'; }).join('') + '</div>' +
      '<div class="resbody" id="resBody"></div>' +
      '<div class="foot"><button id="resClose">关闭</button></div></div>';
    function setTab(k) {
      tab = k;
      Array.prototype.forEach.call(document.querySelectorAll('.restab'), function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === k); });
      renderBody();
    }
    Array.prototype.forEach.call(document.querySelectorAll('.restab'), function (b) {
      b.onclick = function () { setTab(b.getAttribute('data-tab')); };
    });
    document.getElementById('resClose').onclick = closeMe;
    function reload(cb) { return load().then(function (s) { S = freshVars(s); (cb || renderBody)(); }); }

    // ---- 图片类（原图 / 截图） ----
    function renderPictures(kind) {
      var isOri = kind === 'ori';
      var list = isOri ? (S.ori_infos || []) : (S.image_list || []);
      var imgs = list.map(function (x, i) {
        var file = isOri ? x.name : x.file;
        var dir = isOri ? 'ori' : 'image';
        var cap = isOri ? (x.name || ('原图' + (i + 1))) : (x.name || x.file);
        return '<div class="res-cell" data-i="' + i + '"><img class="thumb" src="/taskfile?task=' + encodeURIComponent(TASK) + '&f=' + encodeURIComponent(dir + '/' + file) + '"><div class="cap">' + esc(cap) + '</div></div>';
      }).join('') || '<div class="empty">（空）</div>';
      document.getElementById('resBody').innerHTML =
        '<div class="res-head"><button class="tiny" id="rpShot">📷 截屏</button><button class="tiny" id="rpImport">导入图片</button>' +
        '<button class="tiny" id="rpDel">删除选中</button><button class="tiny" id="rpRen">重命名</button></div>' +
        '<div class="res-tip">' + (isOri ? '原图：整屏截图底图，可从截图页裁剪出模板。' : '截图：找图用的模板图片，双击可在图片编辑器中打开。') + '</div>' +
        '<div class="res-grid" id="resGrid">' + imgs + '</div>';
      var sel = -1;
      Array.prototype.forEach.call(document.querySelectorAll('#resGrid .res-cell'), function (c) {
        c.onclick = function () {
          sel = parseInt(c.getAttribute('data-i'), 10);
          Array.prototype.forEach.call(document.querySelectorAll('#resGrid .res-cell'), function (x) { x.classList.remove('sel'); });
          c.classList.add('sel');
        };
        if (!isOri) c.ondblclick = function () {
          var im = S.image_list[parseInt(c.getAttribute('data-i'), 10)];
          toast('图片 #' + im.id + ' ' + (im.name || im.file) + '（在找图条件/动作中选择，可点ⓘ编辑参数）');
        };
      });
      document.getElementById('rpShot').onclick = function () { call('capture', TASK).then(function () { reload(); }).catch(function (e) { toast(e.message); }); };
      document.getElementById('rpImport').onclick = function () { call('importOri', TASK).then(function () { reload(); }).catch(function (e) { toast(e.message); }); };
      document.getElementById('rpDel').onclick = function () {
        if (sel < 0) { toast('先选中一项'); return; }
        var file = isOri ? list[sel].name : list[sel].file;
        ask({ title: '删除', input: false, text: '确定删除 ' + file + '？' }).then(function (ok) {
          if (!ok) return;
          call('deleteImage', TASK, (isOri ? 'ori/' : 'image/') + file).then(function () { sel = -1; reload(); }).catch(function (e) { toast(e.message); });
        });
      };
      document.getElementById('rpRen').onclick = function () {
        if (sel < 0) { toast('先选中一项'); return; }
        var item = list[sel];
        ask({ title: '重命名', label: '名称', value: item.name || '' }).then(function (r) {
          if (r) { item.name = r.value.trim(); save(S, renderBody); }
        });
      };
    }

    // ---- 变量类（变量 / 范围 / 颜色 / 配置 / 模型） ----
    var VARCFG = {
      var:    { title: '变量', type: 1, filter: null },
      range:  { title: '范围', type: 2, filter: null },
      config: { title: '配置', type: 1, filter: function (x) { return x.is_config; } },
      model:  { title: '模型/标签', type: 3, filter: null }
    };
    function renderVarsTab(kind) {
      if (kind === 'color') return renderColors();
      var cfg = VARCFG[kind];
      var all = (S.var_list || []).filter(function (x) { return Number(x.type) === cfg.type && (!cfg.filter || cfg.filter(x)); });
      var rows = all.map(function (v, i) {
        return '<tr data-i="' + i + '"><td>' + esc(v.name || ('项' + (i + 1))) + '</td><td>' + esc(v.value === undefined ? '' : v.value) + '</td>' +
          '<td><button class="row-edit">编辑</button><button class="row-del">删除</button></td></tr>';
      }).join('') || '<tr><td colspan="3" class="empty">（空，点下方添加）</td></tr>';
      document.getElementById('resBody').innerHTML =
        '<div class="res-tip">' + cfg.title + '：可被条件与动作引用。名称/值可随时修改。</div>' +
        '<table class="restbl"><thead><tr><th>名称</th><th>值</th><th>操作</th></tr></thead><tbody id="resRows">' + rows + '</tbody></table>' +
        '<div class="res-head"><button class="tiny" id="rvAdd">+ 添加' + cfg.title + '</button></div>';
      function editVar(idx) {
        var v = idx >= 0 ? all[idx] : { type: cfg.type, id: nextId(S.var_list), name: '', value: cfg.type === 2 ? '0,0,100,100' : '',
          is_local: false, is_config: kind === 'config', line_count: -1, style: 0, condition_values: [], action_values: [] };
        ask({ title: (idx >= 0 ? '编辑' : '添加') + cfg.title, label: '名称', value: v.name || '',
          check: kind === 'config' ? '配置变量（启动前设定，运行中不可改）' : null, checkValue: !!v.is_config,
          extra: [{ k: 'value', l: cfg.type === 2 ? '范围 x,y,w,h' : '默认值', v: v.value }] }).then(function (r) {
          if (!r) return;
          v.name = r.value.trim(); v.value = r.extra && r.extra.value !== undefined ? r.extra.value : v.value;
          if (kind === 'config') v.is_config = !!r.check;
          S.var_list = S.var_list || [];
          var pos = S.var_list.indexOf(v);
          if (pos < 0) S.var_list.push(v);
          save(S, renderBody);
        });
      }
      Array.prototype.forEach.call(document.querySelectorAll('#resRows tr[data-i]'), function (tr) {
        var i = parseInt(tr.getAttribute('data-i'), 10);
        tr.querySelector('.row-edit').onclick = function () { editVar(i); };
        tr.querySelector('.row-del').onclick = function () {
          ask({ title: '删除', input: false, text: '确定删除 ' + (all[i].name || '此项') + '？' }).then(function (ok) {
            if (!ok) return;
            var pos = S.var_list.indexOf(all[i]); if (pos >= 0) S.var_list.splice(pos, 1);
            save(S, renderBody);
          });
        };
      });
      document.getElementById('rvAdd').onclick = function () { editVar(-1); };
    }
    function renderColors() {
      var all = S.color_list || [];
      var rows = all.map(function (c, i) {
        return '<tr data-i="' + i + '"><td>' + esc(c.name || ('颜色' + (i + 1))) + '</td><td><span class="color-chip" style="background:#' + esc(c.color || '000000') + '"></span> ' + esc(c.color || '') + '</td>' +
          '<td><button class="row-edit">编辑</button><button class="row-del">删除</button></td></tr>';
      }).join('') || '<tr><td colspan="3" class="empty">（空）</td></tr>';
      document.getElementById('resBody').innerHTML =
        '<div class="res-tip">颜色：供找色/点击颜色条件动作引用。格式 16 进制 RRGGBB。</div>' +
        '<table class="restbl"><thead><tr><th>名称</th><th>颜色值</th><th>操作</th></tr></thead><tbody id="resRows">' + rows + '</tbody></table>' +
        '<div class="res-head"><button class="tiny" id="rvAdd">+ 添加颜色</button><button class="tiny" id="rcPick">屏幕取色</button></div>';
      function editColor(idx) {
        var c = idx >= 0 ? all[idx] : { id: nextId(S.color_list), name: '', color: 'FF0000' };
        ask({ title: (idx >= 0 ? '编辑' : '添加') + '颜色', label: '名称', value: c.name || '',
          extra: [{ k: 'color', l: '颜色值(RRGGBB)', v: c.color }] }).then(function (r) {
          if (!r) return;
          c.name = r.value.trim(); c.color = (r.extra && r.extra.color || c.color).replace(/^#/, '');
          S.color_list = S.color_list || [];
          if (S.color_list.indexOf(c) < 0) S.color_list.push(c);
          save(S, renderBody);
        });
      }
      Array.prototype.forEach.call(document.querySelectorAll('#resRows tr[data-i]'), function (tr) {
        var i = parseInt(tr.getAttribute('data-i'), 10);
        tr.querySelector('.row-edit').onclick = function () { editColor(i); };
        tr.querySelector('.row-del').onclick = function () {
          ask({ title: '删除', input: false, text: '确定删除 ' + (all[i].name || '颜色') + '？' }).then(function (ok) {
            if (!ok) return; S.color_list.splice(i, 1); save(S, renderBody);
          });
        };
      });
      document.getElementById('rvAdd').onclick = function () { editColor(-1); };
      document.getElementById('rcPick').onclick = function () {
        ask({ title: '屏幕取色', label: '坐标 x,y', value: '0,0' }).then(function (r) {
          if (!r) return;
          var p = r.value.split(',').map(Number);
          call('pickColor', p[0] || 0, p[1] || 0).then(function (col) {
            if (col) toast('取到颜色：' + col + '（请手动添加到颜色列表）');
          }).catch(function (e) { toast('取色失败：' + e.message); });
        });
      };
    }
    function renderBody() {
      if (tab === 'ori' || tab === 'img') return renderPictures(tab);
      return renderVarsTab(tab);
    }
    load().then(function (s) { S = freshVars(s); setTab(tab); });
    onChanged(function () { load().then(function (s) { S = freshVars(s); renderBody(); }); });
  }

  // ============================================================
  // 窗口 11：监控
  // ============================================================
  function renderMonitor() {
    root.innerHTML = '<div class="screen monitor">' +
      '<div class="mon-stats" id="monStats">未运行</div>' +
      '<textarea id="monLog" class="mon-log" readonly></textarea>' +
      '<div class="foot"><button id="monClear">清空日志</button><span class="spacer"></span><button id="monClose">关闭</button></div></div>';
    var logs = [];
    onLog(function (m) { logs.push(new Date().toLocaleTimeString() + '  ' + m); if (logs.length > 500) logs.shift(); document.getElementById('monLog').value = logs.join('\n'); });
    onState(function (s) { document.getElementById('monStats').textContent = (s === 'running' ? '运行中' : '未运行'); });
    document.getElementById('monClear').onclick = function () { logs = []; document.getElementById('monLog').value = ''; };
    document.getElementById('monClose').onclick = closeMe;
  }

  // ============================================================
  // 窗口 12：图片框选裁剪
  // ============================================================
  function renderCrop() {
    root.innerHTML = '<div class="screen crop">' +
      '<div class="crop-bar"><select id="cropSrc" style="flex:1"></select><button id="cropImport" class="tiny">导入整屏图</button><button id="cropShot" class="tiny">截屏</button>' +
      '<label>相似度 <input id="cropSim" type="number" min="0.5" max="1" step="0.01" value="0.8" style="width:64px"></label></div>' +
      '<div class="crop-stage" id="cropStage"><canvas id="cropCanvas"></canvas><div class="crop-sel hidden" id="cropSel"></div></div>' +
      '<div class="crop-info"><span>框选：<b id="cropRect">未选择</b></span><label>名称 <input id="cropName" placeholder="如：确认按钮" style="width:160px"></label></div>' +
      '<div class="foot"><span class="hint">在原图上拖拽框选要找的图</span><span class="spacer"></span><button id="cropCancel">取消</button><button id="cropSave" class="primary">保存为模板图</button></div></div>';
    var state = { src: '', rect: null, dataUrl: '' };
    function loadList(prefer) {
      call('listImages', TASK).then(function (files) {
        var oris = (files || []).filter(function (f) { return f.indexOf('ori/') === 0; });
        document.getElementById('cropSrc').innerHTML = oris.map(function (f) { return '<option value="' + esc(f) + '">' + esc(f) + '</option>'; }).join('') || '<option value="">（无原图）</option>';
        if (prefer && oris.indexOf(prefer) >= 0) document.getElementById('cropSrc').value = prefer;
        if (document.getElementById('cropSrc').value) loadImg(document.getElementById('cropSrc').value);
      });
    }
    function loadImg(name) {
      if (!name) return;
      call('readImage', TASK, name).then(function (du) {
        state.src = name; state.dataUrl = du;
        var img = new Image();
        img.onload = function () { var c = document.getElementById('cropCanvas'); c.width = img.width; c.height = img.height; c.getContext('2d').drawImage(img, 0, 0); };
        img.src = du;
      }).catch(function (e) { toast(e.message); });
    }
    document.getElementById('cropSrc').onchange = function () { loadImg(this.value); };
    document.getElementById('cropImport').onclick = function () { call('importOri', TASK).then(function () { loadList(); }); };
    document.getElementById('cropShot').onclick = function () { call('capture', TASK).then(function (n) { if (n) loadList('ori/' + n); }); };
    document.getElementById('cropCancel').onclick = closeMe;
    document.getElementById('cropSave').onclick = function () {
      if (!state.rect) { toast('请先框选区域'); return; }
      var name = document.getElementById('cropName').value.trim() || ('模板' + Date.now());
      call('saveCrop', TASK, { dataUrl: state.dataUrl, name: name, sim: parseFloat(document.getElementById('cropSim').value) || 0.8,
        rect: state.rect.join(','), ori: state.src.split('/').pop() })
        .then(function () { toast('已保存模板图'); closeMe(); }).catch(function (e) { toast('失败：' + e.message); });
    };
    // 框选
    var sel = document.getElementById('cropSel'), canvas = document.getElementById('cropCanvas'), start = null;
    canvas.onmousedown = function (e) {
      if (!canvas.width) return;
      var r = canvas.getBoundingClientRect(); start = { x: e.clientX - r.left, y: e.clientY - r.top }; sel.classList.remove('hidden');
    };
    document.addEventListener('mousemove', function (e) {
      if (!start) return;
      var r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      var x1 = Math.min(start.x, x), y1 = Math.min(start.y, y), x2 = Math.max(start.x, x), y2 = Math.max(start.y, y);
      sel.style.left = x1 + 'px'; sel.style.top = y1 + 'px'; sel.style.width = (x2 - x1) + 'px'; sel.style.height = (y2 - y1) + 'px';
      state.rect = [Math.round(x1), Math.round(y1), Math.round(x2 - x1), Math.round(y2 - y1)];
      document.getElementById('cropRect').textContent = state.rect.join(',');
    });
    document.addEventListener('mouseup', function () { start = null; });
    loadList();
  }

  // ============================================================
  // 窗口 13：选择窗口
  // ============================================================
  function renderPickWin() {
    root.innerHTML = '<div class="screen dialog"><div class="hint" style="padding:20px;line-height:1.8">' +
      '请把要控制的窗口切到最前面。<br>点击下方按钮后 2 秒自动抓取当前前台窗口的类名和标题。</div>' +
      '<div class="foot"><button id="pwCancel">取消</button><button id="pwPick" class="primary">拾取当前窗口</button></div></div>';
    document.getElementById('pwCancel').onclick = closeMe;
    document.getElementById('pwPick').onclick = function () {
      toast('2 秒后抓取…');
      setTimeout(function () {
        call('pickWindow').then(function (w) {
          if (!w) { toast('未抓到'); return; }
          load().then(function (s) {
            s = freshVars(s);
            s.window_info = { hwnd: w.hwnd, class_name: w.class_name, title: w.title, child_class_name: '', child_title: '',
              is_fullmatch_title: true, regex_match: false, modify_size: false, width: w.width || 0, height: w.height || 0 };
            return save(s, function () { toast('已绑定：' + w.title); closeMe(); });
          });
        }).catch(function (e) { toast(e.message); });
      }, 2000);
    };
  }

  // ============================================================
  // 窗口 14：窗口信息 / 修改分辨率
  // ============================================================
  function renderWinInfo() {
    var isRes = QS.get('mode') === 'res';
    root.innerHTML = '<div class="screen dialog"><div class="form" style="padding:16px">' +
      (isRes ? '<label><span>宽度</span><input id="wiW" type="number" value="1280"></label><label><span>高度</span><input id="wiH" type="number" value="1024"></label>' :
        '<label><span>窗口标题</span><input id="wiTitle"></label><label><span>窗口类名</span><input id="wiClass"></label>' +
        '<label class="chk"><input id="wiFull" type="checkbox"> 标题全匹配</label>' +
        '<label class="chk"><input id="wiRegex" type="checkbox"> 正则匹配</label>' +
        '<label class="chk"><input id="wiModify" type="checkbox"> 启动时修改大小</label>' +
        '<label><span>宽度</span><input id="wiW" type="number" value="1280"></label><label><span>高度</span><input id="wiH" type="number" value="1024"></label>') +
      '</div><div class="foot"><button id="wiCancel">取消</button><button id="wiOk" class="primary">确定</button></div></div>';
    load().then(function (s) {
      S = freshVars(s); var w = S.window_info || {};
      if (document.getElementById('wiTitle')) { document.getElementById('wiTitle').value = w.title || ''; document.getElementById('wiClass').value = w.class_name || '';
        document.getElementById('wiFull').checked = !!w.is_fullmatch_title; document.getElementById('wiRegex').checked = !!w.regex_match; document.getElementById('wiModify').checked = !!w.modify_size; }
      document.getElementById('wiW').value = w.width || 1280; document.getElementById('wiH').value = w.height || 1024;
    });
    document.getElementById('wiCancel').onclick = closeMe;
    document.getElementById('wiOk').onclick = function () {
      load().then(function (s) {
        S = freshVars(s); var w = S.window_info || {};
        if (document.getElementById('wiTitle')) { w.title = document.getElementById('wiTitle').value; w.class_name = document.getElementById('wiClass').value;
          w.is_fullmatch_title = document.getElementById('wiFull').checked; w.regex_match = document.getElementById('wiRegex').checked; w.modify_size = document.getElementById('wiModify').checked; }
        w.width = parseInt(document.getElementById('wiW').value, 10) || 1280; w.height = parseInt(document.getElementById('wiH').value, 10) || 1024;
        S.window_info = w; return save(S, closeMe);
      });
    };
  }

  // ============================================================
  // 右键菜单
  // ============================================================
  function showCtx(x, y, items) {
    var old = document.querySelector('.ctx-menu'); if (old) old.remove();
    var m = document.createElement('div'); m.className = 'ctx-menu';
    m.innerHTML = items.map(function (it, i) {
      if (it.sub) return '<div class="ctx-sub" data-ci="' + i + '">' + esc(it.label) + '<span class="ctx-arrow">▸</span><div class="ctx-submenu">' +
        it.sub.map(function (s, j) { return '<div class="ctx-item" data-si="' + i + '_' + j + '">' + esc(s.label) + '</div>'; }).join('') + '</div></div>';
      return '<div class="ctx-item" data-ci="' + i + '">' + esc(it.label) + '</div>';
    }).join('');
    document.body.appendChild(m);
    m.style.left = Math.min(x, window.innerWidth - 220) + 'px';
    m.style.top = Math.min(y, window.innerHeight - 340) + 'px';
    // 关键修复：不能在捕获阶段 mousedown 就 remove 菜单，否则后续 click 事件的目标已被摘出 DOM，
    // 所有菜单项的 onclick 都不会触发（这就是"按钮点不了"的根因）。
    // 改为冒泡阶段，且只有点在菜单外面才关闭。
    function onDown(ev) { if (!m.contains(ev.target)) close(); }
    function close() { m.remove(); document.removeEventListener('mousedown', onDown, false); }
    setTimeout(function () { document.addEventListener('mousedown', onDown, false); }, 0);
    Array.prototype.forEach.call(m.querySelectorAll('[data-ci]'), function (el) { el.onclick = function () { var i = +el.getAttribute('data-ci'); if (items[i] && items[i].fn) items[i].fn(); close(); }; });
    Array.prototype.forEach.call(m.querySelectorAll('[data-si]'), function (el) { el.onclick = function (e) { e.stopPropagation(); var p = el.getAttribute('data-si').split('_'); var it = items[+p[0]]; if (it && it.sub && it.sub[+p[1]] && it.sub[+p[1]].fn) it.sub[+p[1]].fn(); close(); }; });
  }
  function showCtxLast(items, btn) {
    var r = btn ? btn.getBoundingClientRect() : { left: 100, bottom: 300 };
    showCtx(r.left, r.bottom + 2, items);
  }

  // ============================================================
  // 路由
  // ============================================================
  var ROUTES = {
    launcher: renderLauncher, main: renderMain, scene: renderScene,
    newscene: renderNewScene, sceneident: renderSceneIdent, imageedit: renderImageEdit, event: renderEvent, cond: function () { renderItemEditor('cond'); }, act: function () { renderItemEditor('act'); },
    settings: renderSettings, vars: renderVars, newvar: renderNewVar, res: renderRes,
    monitor: renderMonitor, crop: renderCrop, pickwin: renderPickWin, wininfo: renderWinInfo
  };
  function start() { (ROUTES[WIN] || renderLauncher)(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
