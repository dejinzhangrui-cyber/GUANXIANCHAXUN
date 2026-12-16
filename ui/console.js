/**
 * 原生「数据控制台」—— 功能 1:1 对齐原 admin.html。
 *
 * 页签：工作量 / 总量 / 尾项 / 备注 / 状态 / 阀门录入 / 阀门数据 / 操作日志
 *   · 工作量：与原版一致 —— 队伍/日期/范围行、竖排列头(✏️改名/✖删列)、
 *     区域/管工/焊工/普工/各列数量/备注 全部可编辑、➕班组/导入班组/➕列、
 *     💾保存本地草稿 / 📦加入静态库 / 📈范围汇总 / 📥导出 / 📋日报 / 🗑️删除当天、
 *     底部彩色合计盒（管工/焊工/普工 + 各列带单位）、本地草稿提示条
 *   · 备注：刷新/导出/➕添加/📤批量导入/🗑️批量删除；✏️修改=只改这一条原文（不新增/条数不变，保留录入人与时间）；🗑️删整支架
 *   · 状态：data1 + 动态备注合并，⏳待导出优先；📦生成 data1.json 到仓库
 *   · 阀门录入：动态库列表 + ➕添加/📤导入/✏️修改(保留原录入人)/🗑️删除
 *   · 阀门数据：data2 + 动态合并，⏳待导出/✅已同步；📦生成 data2.json / 🗑️清空
 *   · 操作日志：本地记录 + 静态库 data7.json 兜底 + 动态库重建，💾合并写入 data7.json / 清空
 * 顶部：☁️ 一键推送 Git、☠️ 清空整库
 */
(function () {
  'use strict';

  var esc = APP.esc;
  var built = false;
  var tabsEl, bodyEl;
  var state = { tab: 'work' };
  var PAGE = 100;              // 与原版 PAGE_SIZE 一致
  var OPLOG_PAGE = 30;

  var TABS = [
    { key: 'work', label: '📊 工作量' },
    { key: 'reports', label: '🧾 焊接报表' },
    { key: 'total', label: '📈 总量' },
    { key: 'tails', label: '📌 尾项' },
    { key: 'notes', label: '📝 备注' },
    { key: 'status', label: '📊 状态' },
    { key: 'valveEntry', label: '🚪 阀门录入' },
    { key: 'valves', label: '🔧 阀门数据' },
    { key: 'commission', label: '📋 委托单管理' },
    { key: 'oplog', label: '📜 操作日志' }
  ];

  function el(id) { return document.getElementById(id); }

  // ---------- 1.3 的全局统计条（页签栏下方，所有页签共用） ----------
  // 口径与 admin.html refreshAllStatus() / updateWorkStats() 完全一致：
  //   data1/data2 = 静态库顶层键数；备注 = get-notes 键数；阀门录入 = get-valves 条数；
  //   尾项 = 各子项数组长度之和；工作量 = data6.days 里各天 records 键数之和。
  var STAT_ITEMS = [
    { k: 'd1', label: 'data1.json', cls: 'status' },
    { k: 'd2', label: 'data2.json', cls: 'valve-data' },
    { k: 'notes', label: '备注', cls: 'notes' },
    { k: 'valves', label: '阀门录入', cls: 'valves' },
    { k: 'tails', label: '尾项', cls: 'tails' },
    { k: 'work', label: '工作量', cls: 'work' }
  ];
  var statData = {};
  var statAt = 0;

  // 统计条目分散到各页签工具条（[data-s] 标记，paintStat 全局刷新）
  function statHtml(k) {
    var s = STAT_ITEMS.filter(function (x) { return x.k === k; })[0];
    return '<span class="tstat ' + s.cls + '"><i></i>' + s.label + ' <b data-s="' + s.k + '">—</b></span>';
  }

  // 顶栏保留：尾项 / 备注 / 阀门录入（data1/data2/工作量 已挪进各自页签）
  function renderTopStats() {
    var box = el('cStats');
    if (!box) return;
    box.innerHTML = statHtml('tails') + statHtml('notes') + statHtml('valves') +
      '<button class="c-stat-refresh" id="cStatsRefresh" title="刷新统计">↻</button>';
    var b = el('cStatsRefresh');
    if (b) b.addEventListener('click', function () {
      refreshStats();
      APP.toast('统计已刷新', 'ok');
    });
  }

  function paintStat(k) {
    var nodes = document.querySelectorAll('[data-s="' + k + '"]');
    if (!nodes.length) return;
    var n = statData[k];
    var html = (n === null || n === undefined ? '—' : n) + '<small>条</small>';
    Array.prototype.forEach.call(nodes, function (v) { v.innerHTML = html; });
  }

  function paintAllStats() {
    STAT_ITEMS.forEach(function (s) { paintStat(s.k); });
  }

  function setStat(k, n) { statData[k] = n; paintStat(k); }

  function paintWorkCount(j) {
    var n = 0;
    Object.keys(j.days).forEach(function (d) { n += Object.keys((j.days[d] && j.days[d].records) || {}).length; });
    setStat('work', n);
  }

  function refreshStats() {
    statAt = Date.now();
    APP.repoFile('data1.json').then(function (j) { setStat('d1', j ? Object.keys(j).length : null); });
    APP.repoFile('data2.json').then(function (j) { setStat('d2', j ? Object.keys(j).length : null); });
    // 工作量：先显示缓存数字（WK.d6 / 内存快照里的 data6），后台再刷仓库真实值；
    // 刷新失败或拿不到有效数据时保留旧数字，不清成「—」（只有从未拿到过才显示「—」）
    var cached6 = (typeof WK !== 'undefined' && WK.d6) ? WK.d6 : (APP._files && APP._files['data6.json']) || null;
    if (cached6 && cached6.days) paintWorkCount(cached6);
    APP.repoFile('data6.json').then(function (j) {
      if (!j || !j.days) return; // 无效数据：保留旧值
      paintWorkCount(j);
    }).catch(function () { /* 失败保留旧值 */ });
    APP.api('kv?action=get-notes').then(function (j) {
      setStat('notes', (j && typeof j === 'object' && !j.error) ? Object.keys(j).length : null);
    });
    APP.api('kv?action=get-valves').then(function (j) {
      setStat('valves', (j && j.success && Array.isArray(j.data)) ? j.data.length : null);
    });
    APP.api('tails?action=get-all').then(function (j) {
      if (!j || typeof j !== 'object' || j.error) { setStat('tails', null); return; }
      var n = 0;
      Object.keys(j).forEach(function (k) { if (Array.isArray(j[k])) n += j[k].length; });
      setStat('tails', n);
    });
  }

  // 与原版导出格式一致：YYYY-MM-DD HH:mm:ss
  function nowText() {
    var d = new Date();
    function p(n) { return ('0' + n).slice(-2); }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' +
      p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }
  function alive(tab) {
    return state.tab === tab && !!document.getElementById('cGrid');
  }

  // ---------- 焊接报表（APP 报工作量上传 → 动态库 → 后台归档静态库） ----------
  var WR_COLS = ['序号', '子项号', '管线号', '页码', '管段号', '焊口号', '管径', '壁厚', '焊接类型', '焊工号',
    '材料名称1', '材质1', '炉批号1', '材料名称2', '材质2', '炉批号2', '备注'];
  // 看明细按行类型分表头（焊口/支架/阀门），每列带 get 取值（table() 只认 c.get / c.key）
  // 与 APP 报工作量的 WR_FIELDS_* 对齐：子项号/备注状态/焊口/序列号都要在明细、导出、修改表单里显示
  var WR_COLSETS = {
    weld: ['序号', '子项号', '管线号', '页码', '管段号', '焊口号', '管径', '壁厚', '焊接类型', '焊工号',
      '材料名称1', '材质1', '炉批号1', '材料名称2', '材质2', '炉批号2', '施工分类', '备注'],
    bracket: ['序号', '施工分类', '子项号', '管线号', '支架号', '焊工号', '安装重量', '预制重量', '备注状态'],
    valve: ['序号', '子项号', '管线号', '阀门位号', '焊口1', '焊口2', '阀门序列号']
  };
  // 支架列按实际施工分类动态出列：只有安装→只安装重量；只有预制→只预制重量；都有→两列
  function rptBracketCols(bracketRows) {
    var hasInstall = false, hasPrefab = false;
    (bracketRows || []).forEach(function (r) {
      if (rptWeightField(r) === '预制重量') hasPrefab = true; else hasInstall = true;
    });
    var cols = ['序号', '施工分类', '子项号', '管线号', '支架号', '焊工号'];
    if (hasInstall) cols.push('安装重量');
    if (hasPrefab) cols.push('预制重量');
    if (!hasInstall && !hasPrefab) cols.push('安装重量');
    cols.push('备注状态');
    return cols;
  }
  var WR_TYPE_LABEL = { weld: '焊口', bracket: '支架', valve: '阀门' };
  // 明细行 type 统一归一成英文 key：手机端报表存中文「焊口/支架/阀门」，历史静态库存英文。
  // 不归一会导致：导出按英文分类时全部匹配不上（明细 sheet 空白）、明细弹窗把支架/阀门归错到焊口。
  function rptRowType(row) {
    var t = (row && row.type) ? row.type : 'weld';
    if (t === '焊口' || t === 'weld') return 'weld';
    if (t === '支架' || t === 'bracket') return 'bracket';
    if (t === '阀门' || t === 'valve') return 'valve';
    return 'weld';
  }
  // 明细取值：新字段优先，老报表「重量kg」按施工分类归入对应列
  function rptCellVal(row, c) {
    if (row[c] != null && String(row[c]).trim() !== '') return row[c];
    if ((c === '安装重量' || c === '预制重量') && row['重量kg'] != null && rptWeightField(row) === c) {
      return row['重量kg'];
    }
    return '';
  }
  // 汇总 key → 显示名（APP 上传时存进报表的 summary）
  var WR_SUM_KEYS = [
    ['管道安装', '管道安装'], ['管道预制', '管道预制'], ['支架安装', '支架安装'],
    ['支架预制', '支架预制'], ['安装重量', '安装重量'], ['预制重量', '预制重量'],
    ['阀门', '阀门'],
    ['小寸', '含2寸以下'], ['丢失重焊', '含丢失重焊'],
    ['以前安装焊接', '以前安装焊接']
  ];
  function wrFmtNum(v) { var n = Number(v) || 0; return (Math.round(n * 100) / 100).toString(); }
  function summaryText(s) {
    if (!s || typeof s !== 'object') return '—';
    // 老报表只有「重量kg」：归入安装重量
    if (s['重量kg'] && !s['安装重量'] && !s['预制重量']) {
      s = Object.assign({}, s);
      s['安装重量'] = s['重量kg'];
    }
    var parts = [];
    WR_SUM_KEYS.forEach(function (kv) {
      var v = Number(s[kv[0]]) || 0;
      if (!v) return;
      var unit = (kv[0] === '管道安装' || kv[0] === '管道预制' || kv[0] === '小寸' || kv[0] === '丢失重焊') ? '寸'
        : (kv[0] === '安装重量' || kv[0] === '预制重量' ? 'kg' : '个');
      parts.push(kv[1] + ' ' + wrFmtNum(v) + unit);
    });
    return parts.length ? parts.join(' · ') : '—';
  }
  function todayStr() {
    var d = new Date();
    function p(n) { return ('0' + n).slice(-2); }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  // 修改历史报表：重算汇总用（与 APP 端 wrInch/wrCalcSummary 同规则）
  var WR_OD_INCH = { '21.3':0.5,'26.7':0.75,'33.4':1,'42.2':1.25,'48.3':1.5,'60.3':2,'73':2.5,'88.9':3,
    '101.6':3.5,'114.3':4,'141.3':5,'168.3':6,'219.1':8,'273':10,'323.8':12,'355.6':14,'406.4':16,
    '457.2':18,'508':20,'559':22,'609.6':24,'660':26,'711.2':28,'762':30,'813':32,'864':34,'914':36,'965':38,'1016':40 };
  function rptNum(v) { var n = parseFloat(v); return isNaN(n) ? 0 : n; }
  function rptInch(od) {
    var k = String(od || '').trim();
    var v = WR_OD_INCH[k];
    if (v != null) return v;
    var n = parseFloat(k);
    return isNaN(n) ? 0 : n;
  }
  function rptWeightField(row) {
    return (row && row['施工分类'] === '支架预制') ? '预制重量' : '安装重量';
  }
  function rptRowWeight(row) {
    if (!row) return '';
    var f = rptWeightField(row);
    if (row[f] != null && String(row[f]).trim() !== '') return row[f];
    if (row['重量kg'] != null) return row['重量kg'];   // 老报表兼容
    return '';
  }
  function rptCalcSummary(rows) {
    var s = { '管道安装': 0, '管道预制': 0, '支架安装': 0, '支架预制': 0, '安装重量': 0, '预制重量': 0, '阀门': 0, '小寸': 0, '丢失重焊': 0, '以前安装焊接': 0 };
    (rows || []).forEach(function (r) {
      var t = (r && r.type) || 'weld';
      if (t === 'weld') {
        var cat = r['施工分类'] === '管道预制' ? '管道预制' : '管道安装';
        var inch = rptInch(r['管径']);
        s[cat] += inch;
        if (rptNum(r['管径']) < 60.3 && rptNum(r['管径']) > 0) s['小寸'] += inch;
        if (String(r['备注'] || '').indexOf('丢失重焊') !== -1) s['丢失重焊'] += inch;
      } else if (t === 'bracket') {
        // 以前安装：只更新支架状态，不计安装/预制和重量，只单独计个数
        if (r['施工分类'] === '以前安装') { s['以前安装焊接'] += 1; return; }
        var kg = rptNum(rptRowWeight(r));
        if (r['施工分类'] === '支架预制') { s['支架预制'] += 1; s['预制重量'] += kg; }
        else { s['支架安装'] += 1; s['安装重量'] += kg; }
      } else if (t === 'valve') { s['阀门'] += 1; }
    });
    return s;
  }

  function build() {
    if (built) return;
    built = true;
    tabsEl = el('cTabs');
    bodyEl = el('cBody');
    tabsEl.innerHTML = TABS.map(function (t) {
      return '<button class="tab" data-tab="' + t.key + '">' + t.label + '</button>';
    }).join('');
    tabsEl.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('.tab') : null;
      if (!b) return;
      go(b.getAttribute('data-tab'));
    });
    renderTopStats();
    bindTopBar();
  }

  function bindTopBar() {
    var push = el('cGitPush');
    var flush = el('cFlush');
    if (push) push.addEventListener('click', function () {
      var b = this; b.disabled = true; b.textContent = '⏳ 推送中…';
      APP.local('git-push', {}).then(function (r) {
        b.disabled = false; b.textContent = '☁️ 推送 Git';
        if (r && r.ok) {
          var info = el('cGitInfo');
          if (info) info.textContent = '✅ 已推送';
          APP.toast('已推送到线上', 'ok');
        } else {
          APP.toast('推送失败：' + ((r && r.error) || '未知错误'), 'err');
        }
      });
    });
    if (flush) flush.addEventListener('click', flushAll);
  }

  function flushAll() {
    APP.confirm('⚠️ 清空整库会删除动态库里的【全部备注、阀门录入】数据，且不可恢复。\n\n确认继续？', '继续').then(function (ok) {
      if (!ok) return;
      APP.prompt({
        title: '二次确认', hint: '这是不可逆操作。请输入 FLUSH 四个字母确认。',
        placeholder: 'FLUSH'
      }).then(function (txt) {
        if (!txt || txt.toUpperCase() !== 'FLUSH') { APP.toast('已取消', ''); return; }
        // 后端 kv.js 只接受 POST + body {confirm:'FLUSH'}，用 GET 会被 405 拒绝（旧版这里一直是坏的）
        APP.post('kv?action=flush-db', { confirm: 'FLUSH' }).then(function (r) {
          if (r && r.success) {
            APP.notes = {}; APP.valves = {};
            APP.toast('整库已清空', 'ok');
            APP.refreshLive().then(function () { refreshStats(); go(state.tab); });
          } else APP.toast('清空失败：' + ((r && (r.message || r.error)) || '接口异常'), 'err');
        });
      });
    });
  }

  function go(key) {
    state.tab = key;
    Array.prototype.forEach.call(tabsEl.querySelectorAll('.tab'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-tab') === key);
    });
    bodyEl.innerHTML = '<div class="c-pane"><div class="hint">加载中…</div></div>';
    var fn = RENDER[key];
    if (fn) fn(bodyEl.querySelector('.c-pane'));
    paintAllStats(); // 新页签工具条里的统计条目用缓存值立刻补画
    // 首次进入 / 有缺项 / 距上次超过 20 秒切页时自动刷新统计
    var missing = STAT_ITEMS.some(function (s) { return statData[s.k] === undefined || statData[s.k] === null; });
    if (Date.now() - statAt > (missing ? 3000 : 20000)) refreshStats();
  }

  function paneShell(pane, opts) {
    opts = opts || {};
    pane.innerHTML =
      '<div class="toolbar">' +
        (opts.left || '') +
        '<span class="count" id="cCount"></span>' +
        '<span class="grow"></span>' +
        (opts.right || '') +
        '<span id="cPagerSlot" style="display:inline-flex;align-items:center"></span>' +
      '</div>' +
      '<div class="c-grid" id="cGrid"><div class="hint" style="padding:16px">加载中…</div></div>';
    return pane;
  }

  function table(cols, rows) {
    var head = '<tr>' + cols.map(function (c) {
      return '<th' + (c.num ? ' style="text-align:right"' : '') + (c.w ? ' style="width:' + c.w + '"' : '') + '>' + esc(c.label) + '</th>';
    }).join('') + '</tr>';
    var bodyHtml = rows.map(function (r, i) {
      return '<tr>' + cols.map(function (c) {
        var v = c.get ? c.get(r, i) : r[c.key];
        var cls = c.num ? ' class="num"' : (c.mono ? ' class="mono"' : '');
        return '<td' + cls + '>' + (c.html ? c.html(r, v, i) : esc(v === undefined || v === null ? '' : v)) + '</td>';
      }).join('') + '</tr>';
    }).join('');
    return '<table class="tb"><thead>' + head + '</thead><tbody>' + (bodyHtml || '') + '</tbody></table>';
  }

  function pager(pages, cur, onChange) {
    if (pages <= 1) return '';
    return '<div class="pager" style="padding:0">' +
      '<button class="mini" data-pg-prev' + (cur <= 1 ? ' disabled' : '') + '>上一页</button>' +
      '<span>第 ' + cur + ' / ' + pages + ' 页</span>' +
      '<button class="mini" data-pg-next' + (cur >= pages ? ' disabled' : '') + '>下一页</button></div>';
  }

  function bindPager(grid, stateObj, draw) {
    grid.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-pg-prev],[data-pg-next]') : null;
      if (!b) return;
      if (b.hasAttribute('data-pg-prev') && stateObj.page > 1) { stateObj.page--; draw(); }
      if (b.hasAttribute('data-pg-next') && stateObj.page < stateObj.pages) { stateObj.page++; draw(); }
    });
  }

  function setCount(txt) { var c = el('cCount'); if (c) c.textContent = txt; }

  function paginate(rows) {
    var pages = Math.max(1, Math.ceil(rows.length / PAGE));
    if (this.page > pages) this.page = pages;
    if (this.page < 1) this.page = 1;
    return { slice: rows.slice((this.page - 1) * PAGE, this.page * PAGE), pages: pages, total: rows.length };
  }

  // ==================================================================
  //  操作日志（本地记录 + 动态库重建，与原版 pd.opLog.v1 兼容）
  // ==================================================================
  var OPLOG_KEY = 'pd.opLog.v1';
  var OPLOG_MAX = 5000;
  var opLogEntries = [];

  function opLogNow() {
    var d = new Date();
    function p(n) { return ('0' + n).slice(-2); }
    var time = d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' +
      p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
    return {
      ts: d.getTime(), time: time, date: time.slice(0, 10),
      id: time + '_' + Math.random().toString(36).slice(2, 8)
    };
  }
  function opLogSave() {
    try {
      if (opLogEntries.length > OPLOG_MAX) opLogEntries = opLogEntries.slice(-OPLOG_MAX);
      localStorage.setItem(OPLOG_KEY, JSON.stringify(opLogEntries));
    } catch (e) {
      try {
        opLogEntries = opLogEntries.slice(-Math.floor(opLogEntries.length / 2));
        localStorage.setItem(OPLOG_KEY, JSON.stringify(opLogEntries));
      } catch (e2) {}
    }
  }
  function opLogLocal() {
    try {
      var arr = JSON.parse(localStorage.getItem(OPLOG_KEY) || '[]');
      opLogEntries = Array.isArray(arr) ? arr : [];
    } catch (e) { opLogEntries = []; }
  }
  function logOp(kind, action, target, detail) {
    var n = opLogNow();
    opLogEntries.push({
      id: n.id, ts: n.ts, time: n.time, date: n.date,
      kind: kind, action: action, target: target, detail: detail || '',
      user: APP.user || ''
    });
    opLogSave();
  }
  // 统一去重键：时间 + 类型 + 对象 + 内容
  function opLogKey(e) {
    return [e.time || '', e.kind || '', e.target || '', e.detail || ''].join('|');
  }
  function opLogTs(e) {
    if (e.ts) return e.ts;
    var t = Date.parse(String(e.time || '').replace(/-/g, '/'));
    return isNaN(t) ? 0 : t;
  }
  function opLogStaticRows(data7) {
    if (!data7) return [];
    if (Array.isArray(data7.logs)) return data7.logs;
    if (!data7.byDate) return [];
    var arr = [];
    Object.keys(data7.byDate).forEach(function (d) {
      var g = data7.byDate[d] || {};
      (g.entries || []).forEach(function (e) { arr.push(e); });
    });
    return arr;
  }
  // 静态兜底：data7.json 是已经落盘/推上线的历史操作日志。
  // 动态库被清空（flush-db）后「从动态库重建」就没了来源，历史仍然要从这里拿回来。
  function opLogMergeStatic(data7) {
    var arr = opLogStaticRows(data7);
    if (!arr.length) return 0;
    var seen = {};
    opLogEntries.forEach(function (e) { seen[opLogKey(e)] = 1; });
    var added = 0;
    arr.forEach(function (e) {
      if (!e || !e.time) return;
      var k = opLogKey(e);
      if (seen[k]) return;
      seen[k] = 1;
      opLogEntries.push({
        id: e.id || (String(e.time) + '_s' + added),
        ts: opLogTs(e), time: e.time, date: e.date || String(e.time).slice(0, 10),
        kind: e.kind || '', action: e.action || '保存',
        target: e.target || '', detail: e.detail || '', user: e.user || ''
      });
      added++;
    });
    if (added) opLogSave();
    return added;
  }
  // 从动态库重建（手机端录入不经过控制台，抓不到，靠合并补齐），按 时间+类型+对象+内容 去重
  function opLogRebuildFromLive() {
    var seen = {};
    opLogEntries.forEach(function (e) { seen[opLogKey(e)] = 1; });
    var add = [];
    Object.keys(APP.notes || {}).forEach(function (k) {
      var g = APP.notes[k];
      (g.notes || []).forEach(function (n) {
        var key2 = String(n.time || '') + '|支架备注|' + (g.bracketId || '') + '_' + (g.pipeNo || '') + '|' + String(n.note || '');
        if (seen[key2]) return;
        seen[key2] = 1;
        add.push({ time: n.time || '', kind: '支架备注', action: '保存', target: (g.bracketId || '') + '_' + (g.pipeNo || ''), detail: n.note || '', user: n.user || '' });
      });
    });
    Object.keys(APP.valves || {}).forEach(function (tag) {
      var v = APP.valves[tag];
      var detail = [v.weldNo1 ? '焊口1:' + v.weldNo1 : '', v.weldNo2 ? '焊口2:' + v.weldNo2 : '', v.serialNo ? '序列号:' + v.serialNo : ''].filter(Boolean).join(' ');
      var key2 = String(v.updateTime || '') + '|阀门录入|' + tag + '|' + detail;
      if (seen[key2]) return;
      seen[key2] = 1;
      add.push({ time: v.updateTime || '', kind: '阀门录入', action: '保存', target: tag, detail: detail, user: v.user || '' });
    });
    if (add.length) {
      add = add.filter(function (e) { return e.time; });
      opLogEntries = opLogEntries.concat(add);
      opLogSave();
    }
  }
  // 把「仓库已有的 data7 行」与「本地当前日志」合并成一份不丢历史的完整列表。
  // 生成 data7.json 必须走这里，不能用本地列表直接覆盖，否则本地为空时历史会被抹掉。
  function mergeOpLogRows(oldRows, localRows) {
    var seen = {}, merged = [];
    (oldRows || []).concat(localRows || []).forEach(function (e) {
      if (!e || !e.time) return;
      var k = opLogKey(e);
      if (seen[k]) return;
      seen[k] = 1;
      merged.push({
        id: e.id || (String(e.time) + '_m' + merged.length),
        ts: opLogTs(e), time: e.time,
        date: e.date || String(e.time).slice(0, 10),
        kind: e.kind || '', action: e.action || '保存',
        target: e.target || '', detail: e.detail || '', user: e.user || ''
      });
    });
    return merged;
  }
  function buildData7From(list) {
    var byDate = {};
    list.forEach(function (e) {
      if (!byDate[e.date]) byDate[e.date] = { count: 0, note: 0, valve: 0, entries: [] };
      var d = byDate[e.date];
      d.count++;
      if (e.kind === '支架备注') d.note++; else if (e.kind === '阀门录入') d.valve++;
      d.entries.push(e);
    });
    return {
      version: 1,
      updatedAt: nowText(),
      source: 'admin-console-op-log',
      count: list.length,
      byDate: byDate,
      logs: list
    };
  }
  function buildData7() { return buildData7From(opLogEntries); }

  var RENDER = {};

  // ==================================================================
  //  工作量（与原版一致）
  // ==================================================================
  var WK = {
    d6: null, date: '', mode: 'day', from: '', to: '',
    draft: {}, teams: [], cols: [], recs: {}, hint: '', teamName: ''
  };

  // 工作量备注历史：去重、最近优先、最多 30 条，供 datalist 点选出历史
  var WK_NOTE_KEY = 'wk.note.history.v1';
  function wkLoadNoteHistory() {
    try { var a = JSON.parse(localStorage.getItem(WK_NOTE_KEY) || '[]'); return Array.isArray(a) ? a : []; }
    catch (e) { return []; }
  }
  function wkSaveNoteHistory(val) {
    val = String(val || '').trim();
    if (!val) return;
    var a = wkLoadNoteHistory();
    if (a.indexOf(val) !== -1) return;   // 已存在的历史不再提前/重复，避免选完又冒一条
    a.unshift(val);
    if (a.length > 30) a = a.slice(0, 30);
    try { localStorage.setItem(WK_NOTE_KEY, JSON.stringify(a)); } catch (e) {}
  }
  function wkNoteDatalist() {
    return '<datalist id="wkNoteHist">' + wkLoadNoteHistory().map(function (v) {
      return '<option value="' + esc(v) + '"></option>';
    }).join('') + '</datalist>';
  }

  function wkLoadDraft() {
    try { WK.draft = JSON.parse(localStorage.getItem('workDraft') || '{}') || {}; } catch (e) { WK.draft = {}; }
  }
  function wkSaveDraft() {
    try { localStorage.setItem('workDraft', JSON.stringify(WK.draft)); } catch (e) {}
  }
  function wkMark() {
    if (WK.mode !== 'day' || !WK.date) return;
    var d = WK.draft[WK.date] || (WK.draft[WK.date] = {});
    d.teams = JSON.parse(JSON.stringify(WK.teams));
    d.columns = JSON.parse(JSON.stringify(WK.cols));
    d.records = {};
    Object.keys(WK.recs).forEach(function (k) {
      d.records[k] = { quantity: Number(WK.recs[k].quantity) || 0, note: WK.recs[k].note || '' };
    });
    d.teamName = wkTeamName();
    wkSaveDraft();
    drawPending();
  }
  function wkEnsure() {
    if (WK.d6) return Promise.resolve(WK.d6);
    return APP.repoFile('data6.json').then(function (d) {
      if (!d || !d.days) throw new Error('data6.json 格式不对');
      WK.d6 = d;
      WK.d6.columns = WK.d6.columns || [];
      WK.d6.teams = WK.d6.teams || [];
      WK.d6.days = WK.d6.days || {};
      return WK.d6;
    });
  }
  // 队伍名：优先当天草稿 → 静态库当天快照 → 全局默认值（兼容旧版只存 localStorage）
  function wkTeamName() {
    var d = (WK.draft && WK.date) ? WK.draft[WK.date] : null;
    // 草稿里只要有这个字段就以它为准（包括用户主动清空成空串），否则会被静态库旧值"复活"
    if (d && Object.prototype.hasOwnProperty.call(d, 'teamName')) return String(d.teamName || '').trim();
    try {
      var day = (WK.d6 && WK.d6.days) ? WK.d6.days[WK.date] : null;
      if (day && typeof day.teamName === 'string' && day.teamName.trim()) return day.teamName.trim();
    } catch (e) {}
    try { return (localStorage.getItem('workTeamName') || '').trim(); } catch (e) { return ''; }
  }
  // 输入即自动保存：只改 draft 里的 teamName 字段，绝不覆盖同日已有的班组/列/数量
  function wkSetTeamName(v) {
    var name = String(v || '').trim();
    WK.teamName = name;
    try { localStorage.setItem('workTeamName', name); } catch (e) {}
    if (WK.mode === 'day' && WK.date) {
      var d = WK.draft[WK.date] || (WK.draft[WK.date] = {});
      d.teamName = name;
      wkSaveDraft();
      drawPending();
    }
    var hint = el('cwTeamSaved');
    if (hint) hint.textContent = name ? '✓ 已自动保存' : '';
  }
  function syncTeamInput() {
    var inp = el('cwTeamName');
    if (!inp) return;
    var v = wkTeamName();
    if (inp.value !== v) inp.value = v;
    var hint = el('cwTeamSaved');
    if (hint) hint.textContent = v ? '✓ 已自动保存' : '';
  }

  RENDER.work = function (pane) {
    pane.innerHTML =
      '<div class="wk-wrap" id="wWrap">' +
        '<div class="toolbar" id="wBar"><span class="hint">加载中…</span></div>' +
        '<div class="wk-filters" id="wFilters"></div>' +
        '<div class="wk-pending" id="wPending" style="display:none"></div>' +
        '<div class="c-grid" id="cGrid"><div class="hint" style="padding:16px">加载中…</div></div>' +
        '<div class="wk-totals-wrap" id="wTotals" style="display:none"></div>' +
      '</div>';

    wkLoadDraft();
    function p(x) { return x < 10 ? '0' + x : '' + x; }
    var d0 = new Date();
    if (!WK.date) WK.date = d0.getFullYear() + '-' + p(d0.getMonth() + 1) + '-' + p(d0.getDate());

    wkEnsure().then(function () {
      if (!alive('work')) return;
      drawBar();
      drawFilters();
      wkLoadDay(WK.date);
    }).catch(function (e) {
      if (!alive('work')) return;
      el('cGrid').innerHTML = '<div class="empty">' + esc(e.message || '加载失败') + '</div>';
    });
  };

  function drawPending() {
    var box = el('wPending');
    if (!box) return;
    var dates = Object.keys(WK.draft || {}).sort();
    if (dates.length) {
      box.style.display = 'block';
      box.innerHTML = '📝 有 ' + dates.length + ' 天（' + esc(dates.join('、')) + '）的本地改动还没加入静态库。填完点「📦 加入静态库」写入 data6.json。';
    } else box.style.display = 'none';
  }

  function drawFilters() {
    var box = el('wFilters');
    if (!box) return;
    box.innerHTML =
      '<label>👥 队伍：<input type="text" id="cwTeamName" placeholder="如：山东成成" style="width:150px" value="' + esc(wkTeamName()) + '">' +
        '<span id="cwTeamSaved" style="font-size:11px;color:#16a34a;margin-left:6px;white-space:nowrap"></span></label>' +
      '<label>📅 日期：<input type="date" id="cwDate" value="' + esc(WK.date) + '"></label>' +
      '<label>📆 范围：<input type="date" id="cwFrom" value="' + esc(WK.from || '') + '"> ~ <input type="date" id="cwTo" value="' + esc(WK.to || '') + '"></label>' +
      '<span class="tstat work" style="margin-left:auto"><i></i>工作量 <b data-s="work">—</b></span>';
    var ti = el('cwTeamName');
    function onTeamInput() { wkSetTeamName(this.value); }
    ti.addEventListener('input', onTeamInput);
    ti.addEventListener('change', onTeamInput);
    ti.addEventListener('blur', onTeamInput);
    syncTeamInput();
    el('cwDate').addEventListener('change', function () {
      if (this.value) wkLoadDay(this.value);
    });
    var cf = el('cwFrom'); if (cf) cf.addEventListener('change', function () { WK.from = this.value; });
    var ct = el('cwTo'); if (ct) ct.addEventListener('change', function () { WK.to = this.value; });
  }

  function drawBar() {
    var bar = el('wBar');
    if (!bar) return;
    var ro = WK.mode !== 'day';
    bar.innerHTML =
      '<button class="mini" id="wkRefresh">🔄 刷新</button>' +
      (ro ? '' :
        '<button class="mini" id="wkReloadTeams">👥 班组</button>' +
        '<button class="mini" id="wkAddTeam">➕ 班组</button>' +
        '<button class="mini" id="wkImportTeams">📤 导入班组</button>' +
        '<button class="mini blue" id="wkFillReport">📥 从报表填入</button>' +
        '<button class="mini" id="wkAddCol">➕ 列</button>' +
        '<button class="mini" id="wkSaveLocal">💾 保存本地</button>' +
        '<button class="mini solid" id="wkCommit">📦 加入静态库</button>' +
        '<button class="mini" id="wkPush">☁️ 推送 Git</button>' +
        '<button class="mini blue" id="wkRange">📈 汇总</button>' +
        '<button class="mini" id="wkExport">📥 导出</button>' +
        '<button class="mini purple" id="wkReport">📋 日报</button>' +
        '<button class="mini danger" id="wkDelDay">🗑️ 删除当天</button>') +
      '<span class="count" id="cCount"></span>';

    el('wkRefresh').addEventListener('click', function () {
      var b = this; b.disabled = true;
      WK.d6 = null;
      wkEnsure().then(function () {
        b.disabled = false;
        if (WK.mode === 'day') wkLoadDay(WK.date); else wkRangeGo();
        APP.toast('静态库已刷新', 'ok');
      });
    });
    if (ro) {
      setCount(WK.hint);
      return;
    }
    el('wkReloadTeams').addEventListener('click', function () {
      WK.teams = JSON.parse(JSON.stringify(WK.d6.teams || []));
      WK.cols = JSON.parse(JSON.stringify(WK.d6.columns || []));
      wkMark();
      drawWorkTable();
      APP.toast('已从静态库重载班组/列', 'ok');
    });
    el('wkAddTeam').addEventListener('click', function () {
      var body = document.createElement('div');
      body.innerHTML =
        '<div class="form-row"><label>区域 *</label><input class="inp" id="atArea"></div>' +
        '<div class="form-row"><label>管工</label><input class="inp" id="atFitter"></div>' +
        '<div class="form-row"><label>焊工</label><input class="inp" id="atWelder"></div>' +
        '<div class="form-row"><label>普工</label><input class="inp" id="atHelper"></div>';
      var m = APP.modal({
        title: '➕ 添加班组', narrow: true, body: body,
        foot: [
          { label: '取消', onClick: function (c) { c(); } },
          { label: '添加', cls: 'solid', onClick: function (c) {
              var area = m.root.querySelector('#atArea').value.trim();
              if (!area) { APP.toast('区域不能为空', 'err'); return; }
              WK.teams.push({
                id: wkNextTeamId(), area: area,
                fitter: m.root.querySelector('#atFitter').value.trim(),
                welder: m.root.querySelector('#atWelder').value.trim(),
                helper: m.root.querySelector('#atHelper').value.trim(),
                sort_order: 0
              });
              c(); wkMark(); drawWorkTable();
              APP.toast('已添加班组（本地草稿）', 'ok');
            } }
        ]
      });
    });
    el('wkImportTeams').addEventListener('click', function () {
      APP.prompt({
        title: '📤 导入班组', multiline: true,
        hint: '每行一个班组：区域,管工,焊工,普工（逗号分隔，可从 Excel 直接粘贴）',
        placeholder: '004厨房,王琦,李全卫,普工张三'
      }).then(function (txt) {
        if (!txt) return;
        var items = [];
        txt.split(/\r?\n/).forEach(function (line) {
          var parts = line.split(',').map(function (s) { return s.trim(); });
          if (parts[0]) items.push({ area: parts[0], fitter: parts[1] || '', welder: parts[2] || '', helper: parts[3] || '' });
        });
        if (!items.length) { APP.toast('没有有效数据', 'err'); return; }
        var id = wkNextTeamId();
        items.forEach(function (it) {
          it.id = id++; it.sort_order = 0;
          WK.teams.push(it);
        });
        wkMark(); drawWorkTable();
        APP.toast('已导入 ' + items.length + ' 个班组（本地草稿）', 'ok');
      });
    });
    el('wkAddCol').addEventListener('click', function () {
      APP.prompt({ title: '➕ 新增列', hint: '输入新列名称（如「管道安装寸口」）', placeholder: '列名' }).then(function (name) {
        if (!name) return;
        WK.cols.push({ id: Date.now(), col_key: 'c' + Date.now().toString(36), col_name: name.trim(), sort_order: WK.cols.length + 1 });
        wkMark(); drawWorkTable();
        APP.toast('已添加列（本地草稿）', 'ok');
      });
    });
    el('wkSaveLocal').addEventListener('click', function () {
      wkMark();
      APP.toast('💾 已保存到本地草稿（' + WK.date + '）。确认无误后点「📦 加入静态库」写入 data6.json', 'ok');
    });
    el('wkCommit').addEventListener('click', commitWorkToStatic);
    el('wkPush').addEventListener('click', function () {
      var b = this; b.disabled = true;
      APP.confirm('☁️ 一键推送到 Git 库？\n\n会提交并推送仓库里【所有】未提交的改动。全队手机 APP 下次打开自动热更新。', '推送').then(function (ok) {
        b.disabled = false;
        if (!ok) return;
        APP.local('git-push', {}).then(function (r) {
          if (r && r.ok) APP.toast('✅ 推送完成', 'ok');
          else APP.toast('推送失败：' + ((r && r.error) || ''), 'err');
        });
      });
    });
    el('wkRange').addEventListener('click', function () {
      showWorkSummaryModal();
    });
    el('wkExport').addEventListener('click', exportWork);
    el('wkReport').addEventListener('click', copyWorkReport);
    el('wkDelDay').addEventListener('click', deleteWorkDay);
    el('wkFillReport').addEventListener('click', wkFillFromReport);
  }

  function wkNextTeamId() {
    var max = 0;
    WK.teams.concat(WK.d6 ? WK.d6.teams : []).forEach(function (t) {
      var n = parseInt(t.id, 10);
      if (isFinite(n) && n > max) max = n;
    });
    return max + 1;
  }

  // ===== 从当天焊接报表一键填入工作量（按管工名匹配，无则新建班组） =====
  var WK_FILL_MAP = {
    '管道安装': '管道安装', '管道预制': '管道预制',
    '支架安装': '支架安装', '支架预制': '支架预制',
    '安装重量': '安装重量', '预制重量': '预制重量',
    '阀门': '阀门安装', '小寸': '包含2寸以下', '丢失重焊': '包含丢失重焊寸'
  };
  function wkFindCol(name) {
    var i;
    for (i = 0; i < WK.cols.length; i++) {
      if (WK.cols[i].col_name === name || WK.cols[i].col_key === name) return WK.cols[i];
    }
    // 容错：包含匹配（如列名带空格/单位）
    for (i = 0; i < WK.cols.length; i++) {
      var n = String(WK.cols[i].col_name || '');
      if (n.indexOf(name) !== -1 || name.indexOf(n) !== -1 && n) return WK.cols[i];
    }
    return null;
  }
  function wkFillFromReport() {
    if (WK.mode !== 'day') { APP.toast('请切换到单日工作量视图', 'err'); return; }
    var today = todayStr();
    APP.api('work?action=report-list&from=' + encodeURIComponent(today) + '&to=' + encodeURIComponent(today))
      .then(function (res) {
        var list = (res && res.success && Array.isArray(res.data)) ? res.data : [];
        // 普通账号只看自己，管理员看全部；未登录时不过滤（避免登录态丢失导致报表全被隐藏）
        if (!rptIsAdmin() && rptLoginName()) list = list.filter(function (r) { return (r.submitter || '') === rptLoginName(); });
        if (!list.length) { APP.toast('今天还没有焊接报表可填入', 'err'); return; }
        // 按管工分组
        var groups = {};
        list.forEach(function (r) {
          var fitter = String(r.fitter || r.submitter || '').trim();
          if (!fitter) return;
          if (!groups[fitter]) groups[fitter] = { area: '', fitter: fitter, welders: [], helpers: [], summary: {}, notes: [] };
          var g = groups[fitter];
          if (!g.area && r.area) g.area = r.area;
          var ws = Array.isArray(r.welder) ? r.welder : String(r.welder || '').split(/[、,，]/);
          var hs = Array.isArray(r.helper) ? r.helper : String(r.helper || '').split(/[、,，]/);
          ws.forEach(function (w) { w = String(w).trim(); if (w && g.welders.indexOf(w) === -1) g.welders.push(w); });
          hs.forEach(function (h) { h = String(h).trim(); if (h && g.helpers.indexOf(h) === -1) g.helpers.push(h); });
          var s = r.summary || {};
          Object.keys(WK_FILL_MAP).forEach(function (k) { g.summary[k] = (g.summary[k] || 0) + (Number(s[k]) || 0); });
          if (r.total_note) g.notes.push(String(r.total_note).trim());
        });
        var keys = Object.keys(groups);
        if (!keys.length) { APP.toast('报表里没有管工名，无法匹配', 'err'); return; }
        var added = 0, updated = 0;
        keys.forEach(function (fitter) {
          var g = groups[fitter];
          // 找已存在的管工行；没有就新建
          var team = null;
          WK.teams.forEach(function (t) { if (!team && String(t.fitter || '').trim() === fitter) team = t; });
          if (!team) {
            team = { id: wkNextTeamId(), area: g.area, fitter: fitter,
              welder: g.welders.join('、'), helper: g.helpers.join('、'), sort_order: WK.teams.length + 1 };
            WK.teams.push(team);
            added++;
          } else {
            updated++;
            // 以报表为准：区域/焊工/普工直接覆盖，报表里没有就清空
            team.area = g.area || '';
            team.welder = g.welders.join('、');
            team.helper = g.helpers.join('、');
          }
          // 填入汇总各列（覆盖该行对应列）
          var firstCol = WK.cols[0];
          Object.keys(WK_FILL_MAP).forEach(function (k) {
            var col = wkFindCol(WK_FILL_MAP[k]);
            if (!col) return;
            var v = g.summary[k] || 0;
            if (!v) return;
            var key = team.id + '_' + col.col_key;
            WK.recs[key] = WK.recs[key] || { quantity: 0, note: '' };
            WK.recs[key].quantity = Math.round(v * 100) / 100;
          });
          // 总备注写入备注列（与表格读取一致：取首个有 note 的记录）
          var note = g.notes.join(' / ');
          if (note) {
            var ncol = firstCol || WK.cols[0];
            if (ncol) {
              var nkey = team.id + '_' + ncol.col_key;
              WK.recs[nkey] = WK.recs[nkey] || { quantity: 0, note: '' };
              WK.recs[nkey].note = note;
            }
          }
        });
        wkMark();
        drawWorkTable();
        APP.toast('已填入 ' + keys.length + ' 位管工（新建 ' + added + ' / 更新 ' + updated + '），可再改后加入静态库', 'ok');
      }).catch(function () { APP.toast('拉取焊接报表失败', 'err'); });
  }

  function wkLoadDay(date) {
    WK.mode = 'day';
    WK.date = date;
    var dEl = el('cwDate');
    if (dEl && dEl.value !== date) dEl.value = date;
    return wkEnsure().then(function () {
      if (!alive('work')) return;
      var day = WK.d6.days[date] || null;
      WK.teams = JSON.parse(JSON.stringify((day && day.teams && day.teams.length ? day.teams : WK.d6.teams) || []));
      WK.cols = JSON.parse(JSON.stringify((day && day.columns && day.columns.length ? day.columns : WK.d6.columns) || []));
      WK.recs = {};
      if (day && day.records) {
        Object.keys(day.records).forEach(function (k) {
          WK.recs[k] = { quantity: Number(day.records[k].quantity) || 0, note: day.records[k].note || '' };
        });
      }
      var draft = WK.draft[date];
      if (draft) {
        if (draft.teams && draft.teams.length) WK.teams = JSON.parse(JSON.stringify(draft.teams));
        if (draft.columns && draft.columns.length) WK.cols = JSON.parse(JSON.stringify(draft.columns));
        if (draft.records) Object.keys(draft.records).forEach(function (k) {
          WK.recs[k] = { quantity: Number(draft.records[k].quantity) || 0, note: draft.records[k].note || '' };
        });
      }
      WK.hint = date + ' · 显示当天实际区域/人员' + (day ? '（静态库快照）' : '（新的一天，沿用当前班组）');
      drawBar();
      drawWorkTable();
      drawPending();
      syncTeamInput();   // 切日期时把该日期已保存的队伍名回填到输入框
    });
  }

  // 聚合某日期范围内的班组工作量（按 区域|管工|焊工|普工 去重合并），返回可直接喂给表格/弹窗的数据
  function buildRangeData() {
    var groups = {}, seq = 0, days = 0;
    Object.keys(WK.d6.days).sort().forEach(function (date) {
      if (date < WK.from || date > WK.to) return;
      days++;
      collectRangeDay(date, WK.d6.days[date], null, groups, { seq: function () { return ++seq; } });
    });
    // 列取范围内并集
    var seen = {}, cols = [];
    function addCol(c) { if (c && c.col_key && !seen[c.col_key]) { seen[c.col_key] = 1; cols.push(JSON.parse(JSON.stringify(c))); } }
    (WK.d6.columns || []).forEach(addCol);
    Object.keys(WK.d6.days).forEach(function (date) {
      if (date < WK.from || date > WK.to) return;
      (WK.d6.days[date].columns || []).forEach(addCol);
    });
    if (!cols.length) cols = JSON.parse(JSON.stringify(WK.d6.columns || []));
    var teams = Object.keys(groups).map(function (k) { return groups[k]; });
    var recs = {};
    teams.forEach(function (g) {
      Object.keys(g.qty).forEach(function (unit) {
        recs[g.id + '_' + unit] = { quantity: g.qty[unit], note: (g.notes || []).slice(-3).join(' / ') };
      });
    });
    return { teams: teams, recs: recs, cols: cols, days: days };
  }

  // 取某天的实际数据：本地草稿优先（用户刚录入还没加入静态库），否则取静态库当天
  function wkDayData(date) {
    var draft = WK.draft[date];
    if (draft && ((draft.teams && draft.teams.length) || draft.records)) return draft;
    return WK.d6.days[date] || null;
  }

  // 「📈 汇总」核心：按【起止日期】从数据库（data6.json 静态库）汇总
  //   合计总量 = 该范围内所有焊工各列数量之和；每个出现的焊工单独合计其各列总量
  function buildWelderSummary(from, to) {
    var dayKeys = Object.keys(WK.d6.days).sort();
    var firstDay = dayKeys[0] || '', lastDay = dayKeys[dayKeys.length - 1] || '';
    from = from || firstDay; to = to || lastDay;
    var days = dayKeys.filter(function (d) { return (!from || d >= from) && (!to || d <= to); });
    // 列取范围内并集
    var seen = {}, cols = [];
    function addCol(c) { if (c && c.col_key && !seen[c.col_key]) { seen[c.col_key] = 1; cols.push(JSON.parse(JSON.stringify(c))); } }
    (WK.d6.columns || []).forEach(addCol);
    days.forEach(function (d) { var day = wkDayData(d); if (day && day.columns) day.columns.forEach(addCol); });
    if (!cols.length) cols = JSON.parse(JSON.stringify(WK.d6.columns || []));
    // 焊工 -> {name, qty:{col_key:q}, areas:{}, count}
    var welders = {}, grand = {};
    cols.forEach(function (c) { grand[c.col_key] = 0; });
    days.forEach(function (date) {
      var day = wkDayData(date);
      var teams = (day && day.teams && day.teams.length) ? day.teams : (WK.d6.teams || []);
      var records = (day && day.records) ? day.records : {};
      teams.forEach(function (t) {
        var wname = (t.welder || '').trim();
        if (!wname) return; // 只统计带焊工名的记录
        if (!welders[wname]) welders[wname] = { name: wname, qty: {}, areas: {}, count: 0 };
        var w = welders[wname];
        w.count++;
        if ((t.area || '').trim()) w.areas[(t.area || '').trim()] = 1;
        var prefix = String(t.id) + '_';
        Object.keys(records).forEach(function (k) {
          if (k.indexOf(prefix) !== 0) return;
          var unit = k.slice(prefix.length);
          var q = Number(records[k].quantity) || 0;
          w.qty[unit] = (w.qty[unit] || 0) + q;
          grand[unit] = (grand[unit] || 0) + q;
        });
      });
    });
    var list = Object.keys(welders).map(function (n) { return welders[n]; })
      .sort(function (a, b) { return b.count - a.count || (a.name < b.name ? -1 : 1); });
    return { from: from, to: to, days: days, cols: cols, welders: list, grand: grand };
  }

  // 「📈 汇总」弹窗：按起止日期范围，显示合计总量 + 每个焊工单独合计，可复制
  function showWorkSummaryModal() {
    if (!WK.d6) { APP.toast('静态库未加载，请先刷新', 'err'); return; }
    var dayKeys = Object.keys(WK.d6.days).sort();
    var firstDay = dayKeys[0] || WK.date, lastDay = dayKeys[dayKeys.length - 1] || WK.date;
    var defFrom = WK.from || WK.date, defTo = WK.to || WK.date;
    var lastSummary = null;
    var fmt = function (v) { return (v % 1 === 0) ? String(v) : (v ? v.toFixed(2) : '0'); };
    function renderSummary(from, to) {
      var s = buildWelderSummary(from, to);
      lastSummary = s;
      if (!s.welders.length) {
        return '<div class="empty" style="padding:18px">该日期范围内没有带「焊工」的工作量记录。' +
          '<br>起止：' + esc(s.from) + ' ~ ' + esc(s.to) + ' · 共 ' + s.days.length + ' 天</div>';
      }
      var head = '<tr><th>焊工</th>' + s.cols.map(function (c) { return '<th>' + esc(c.col_name) + '</th>'; }).join('') + '<th>班组数</th></tr>';
      var body = s.welders.map(function (w) {
        return '<tr><td>' + esc(w.name) + '</td>' +
          s.cols.map(function (c) { return '<td style="text-align:right;font-variant-numeric:tabular-nums">' + fmt(w.qty[c.col_key] || 0) + '</td>'; }).join('') +
          '<td style="text-align:center">' + w.count + '</td></tr>';
      }).join('');
      var grand = '<tr class="sum-row"><td>合计总量</td>' +
        s.cols.map(function (c) { return '<td style="text-align:right">' + fmt(s.grand[c.col_key] || 0) + '</td>'; }).join('') +
        '<td style="text-align:center">' + s.welders.length + ' 人</td></tr>';
      var banner = '起止日期 ' + esc(s.from) + ' ~ ' + esc(s.to) + ' · 共 ' + s.days.length + ' 天 · ' + s.welders.length + ' 位焊工';
      return '<div style="font-size:12px;margin-bottom:8px;color:var(--muted)">' + banner + '</div>' +
        '<div style="overflow:auto;max-height:60vh"><table class="tb" style="min-width:460px"><thead>' + head + '</thead><tbody>' + body + grand + '</tbody></table></div>';
    }
    function copyCur() {
      if (!lastSummary) return;
      var s = lastSummary;
      var lines = [];
      lines.push('工作量范围汇总：' + s.from + ' ~ ' + s.to + '（共 ' + s.days.length + ' 天，' + s.welders.length + ' 位焊工）');
      lines.push('');
      lines.push(['焊工'].concat(s.cols.map(function (c) { return c.col_name; })).concat(['班组数']).join('\t'));
      s.welders.forEach(function (w) {
        lines.push([w.name].concat(s.cols.map(function (c) { return fmt(w.qty[c.col_key] || 0); })).concat([w.count]).join('\t'));
      });
      lines.push(['合计总量'].concat(s.cols.map(function (c) { return fmt(s.grand[c.col_key] || 0); })).concat([s.welders.length + ' 人']).join('\t'));
      copyPlainText(lines.join('\n'), '✅ 汇总已复制', '📈 汇总文本（请手动复制）');
    }
    var body = document.createElement('div');
    body.innerHTML =
      '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:10px">' +
        '<label>起 <input type="date" id="smFrom" value="' + esc(defFrom) + '" style="padding:4px 6px"></label>' +
        '<label>止 <input type="date" id="smTo" value="' + esc(defTo) + '" style="padding:4px 6px"></label>' +
        '<button class="mini solid" id="smGo">生成汇总</button>' +
        '<span style="font-size:12px;color:var(--muted)">数据库日期范围：' + esc(firstDay) + ' ~ ' + esc(lastDay) + '</span>' +
      '</div>' +
      '<div id="smResult"></div>';
    var m = APP.modal({
      title: '📈 工作量范围汇总（按焊工）', body: body, wide: true,
      foot: [
        { label: '📋 复制', cls: 'solid', onClick: function (c) { copyCur(); c(); } },
        { label: '关闭', onClick: function (c) { c(); } }
      ]
    });
    function render() {
      var from = m.root.querySelector('#smFrom').value;
      var to = m.root.querySelector('#smTo').value;
      m.root.querySelector('#smResult').innerHTML = renderSummary(from, to);
    }
    m.root.querySelector('#smGo').addEventListener('click', render);
    render();
  }

  function wkRangeGo() {
    var r = buildRangeData();
    WK.mode = 'range';
    WK.cols = r.cols;
    WK.teams = r.teams;
    WK.recs = r.recs;
    WK.hint = WK.from + ' ~ ' + WK.to + ' · ' + r.days + ' 天 / ' + WK.teams.length + ' 组（按当天实际区域人员汇总，只读）';
    drawBar();
    drawWorkTable();
    drawPending();
  }

  function collectRangeDay(date, day, draft, groups, state) {
    var teams = (draft && draft.teams && draft.teams.length) ? draft.teams
      : ((day && day.teams && day.teams.length) ? day.teams : (WK.d6.teams || []));
    var records = (draft && draft.records) ? draft.records : ((day && day.records) || {});
    teams.forEach(function (t) {
      var gkey = [t.area || '', t.fitter || '', t.welder || '', t.helper || ''].join('|');
      if (!groups[gkey]) {
        state.seq++;
        groups[gkey] = { id: 'g' + state.seq, area: t.area || '', fitter: t.fitter || '',
          welder: t.welder || '', helper: t.helper || '', qty: {}, notes: [] };
      }
      var g = groups[gkey], prefix = String(t.id) + '_';
      Object.keys(records).forEach(function (k) {
        if (k.indexOf(prefix) !== 0) return;
        var unit = k.slice(prefix.length);
        g.qty[unit] = (g.qty[unit] || 0) + (Number(records[k].quantity) || 0);
        if (records[k].note) g.notes.push(records[k].note);
      });
    });
  }

  function drawWorkTable() {
    if (!alive("work")) return;
    var grid = el('cGrid');
    if (!grid) return;
    var ro = WK.mode !== 'day';
    var dis = ro ? ' disabled' : '';

    var head = '<tr>' +
      '<th style="width:86px">区域</th><th style="width:72px">管工</th><th style="width:72px">焊工</th><th style="width:72px">普工</th>' +
      WK.cols.map(function (c) {
        return '<th class="wk-vert" style="width:64px"><span class="vname">' + esc(c.col_name) + '</span>' +
          (ro ? '' : '<span class="vops"><a href="javascript:void(0)" data-col-ren="' + esc(c.col_key) + '" data-col-name="' + esc(c.col_name) + '" title="改名">✏️</a>' +
          '<a href="javascript:void(0)" data-col-del="' + esc(c.col_key) + '" data-col-name="' + esc(c.col_name) + '" title="删列">✖</a></span>') +
          '</th>';
      }).join('') +
      '<th style="width:240px">备注</th>' +
      (ro ? '' : '<th style="width:48px">操作</th>') +
      '</tr>';

    var body = WK.teams.map(function (t) {
      var cells = WK.cols.map(function (c) {
        var rec = WK.recs[t.id + '_' + c.col_key] || {};
        var v = rec.quantity ? rec.quantity : '';
        return '<td style="text-align:center;padding:3px 2px">' +
          '<input class="wk-num" type="text" inputmode="decimal" placeholder="' + esc(c.col_name) + '" value="' + esc(v) + '"' + dis +
          ' data-id="' + esc(t.id) + '" data-col="' + esc(c.col_key) + '"></td>';
      }).join('');
      var note = '';
      WK.cols.forEach(function (c) {
        var rec = WK.recs[t.id + '_' + c.col_key];
        if (rec && rec.note && !note) note = rec.note;
      });
      return '<tr>' +
        ['area', 'fitter', 'welder', 'helper'].map(function (f) {
          return '<td><input class="cell-inp" value="' + esc(t[f] || '') + '"' + dis +
            ' data-id="' + esc(t.id) + '" data-kind="' + f + '"></td>';
        }).join('') +
        cells +
        '<td><input class="cell-inp" value="' + esc(note) + '"' + dis +
          ' data-id="' + esc(t.id) + '" data-kind="note" list="wkNoteHist" placeholder="点选或输入"></td>' +
        (ro ? '' : '<td style="text-align:center"><button class="mini danger" data-team-del="' + esc(t.id) + '" style="padding:2px 7px">🗑️</button></td>') +
      '</tr>';
    }).join('');

    // 顶部工具条 / 中间表格 / 底部合计统一装进同一宽度的居中容器，缩放时一起按比例变化
    var tableW = 86 + 72 * 3 + 240 + (ro ? 0 : 48) + WK.cols.length * 64;
    var wrap = el('wWrap');
    if (wrap) { wrap.style.width = tableW + 'px'; wrap.style.maxWidth = '100%'; }
    grid.innerHTML = '<div style="padding:0 0 4px"><table class="tb" id="wTable" style="width:100%"><thead>' + head + '</thead><tbody>' +
      (body || '<tr><td colspan="9" style="padding:22px;text-align:center;color:#9ca3af">👥 还没有班组，点「➕ 班组」或「📤 导入班组」</td></tr>') +
      '</tbody></table></div>' + wkNoteDatalist();
    drawTotals();
    if (WK.mode === 'day') setCount(WK.date + ' · ' + WK.teams.length + ' 个班组 · ' + Object.keys(WK.recs).length + ' 条记录');
    else setCount(WK.hint);

    // 编辑事件（与原版一致：change 后落草稿）
    grid.addEventListener('change', function (e) {
      var inp = e.target;
      if (!inp.classList) return;
      if (inp.classList.contains('wk-num')) {
        var t2 = findTeam(inp.getAttribute('data-id'));
        var colKey = inp.getAttribute('data-col');
        if (!t2 || !colKey) return;
        var key = t2.id + '_' + colKey;
        WK.recs[key] = WK.recs[key] || { quantity: 0, note: '' };
        WK.recs[key].quantity = Number(inp.value) || 0;
        drawTotals();
        wkMark();
      } else if (inp.classList.contains('cell-inp')) {
        var kind = inp.getAttribute('data-kind');
        var t = findTeam(inp.getAttribute('data-id'));
        if (!t || !kind) return;
        if (kind === 'note') {
          if (!WK.cols.length) return;
          var key2 = t.id + '_' + WK.cols[0].col_key;
          WK.recs[key2] = WK.recs[key2] || { quantity: 0, note: '' };
          WK.recs[key2].note = inp.value;
          if (inp.value.trim()) wkSaveNoteHistory(inp.value);   // 只存历史，不实时重建 datalist，避免选完又弹出一条
        } else {
          t[kind] = inp.value;
        }
        wkMark();
      }
    });
    grid.addEventListener('click', function (e) {
      var ren = e.target.closest ? e.target.closest('[data-col-ren]') : null;
      var del = e.target.closest ? e.target.closest('[data-col-del]') : null;
      var teamDel = e.target.closest ? e.target.closest('[data-team-del]') : null;
      if (ren) {
        var name0 = ren.getAttribute('data-col-name');
        APP.prompt({ title: '✏️ 改列名', hint: '只改显示名，历史数据不会丢', value: name0 }).then(function (nn) {
          if (!nn || nn === name0) return;
          var col = findCol(ren.getAttribute('data-col-ren'));
          if (col) col.col_name = nn.trim();
          wkMark(); drawWorkTable();
        });
      } else if (del) {
        var cname = del.getAttribute('data-col-name');
        APP.confirm('确认删除列「' + cname + '」？\n（会同时删除当前日期下该列的数据）', '删除').then(function (ok) {
          if (!ok) return;
          var col = findCol(del.getAttribute('data-col-del'));
          WK.cols = WK.cols.filter(function (c) { return c !== col; });
          if (col) {
            Object.keys(WK.recs).forEach(function (k) {
              if (k.slice(-col.col_key.length) === col.col_key) delete WK.recs[k];
            });
          }
          wkMark(); drawWorkTable();
        });
      } else if (teamDel) {
        var t = findTeam(teamDel.getAttribute('data-team-del'));
        if (!t) return;
        APP.confirm('确认删除班组「' + (t.area || '') + '」？\n（同时删除当前日期下它的工作量格子）', '删除').then(function (ok) {
          if (!ok) return;
          WK.teams = WK.teams.filter(function (x) { return String(x.id) !== String(t.id); });
          Object.keys(WK.recs).forEach(function (k) {
            if (k.indexOf(String(t.id) + '_') === 0) delete WK.recs[k];
          });
          wkMark(); drawWorkTable();
        });
      }
    });
  }

  function findTeam(id) {
    return WK.teams.filter(function (t) { return String(t.id) === String(id); })[0] || null;
  }
  function findCol(key) {
    return WK.cols.filter(function (c) { return String(c.col_key) === String(key); })[0] || null;
  }

  function wkTotalsData() {
    var totals = {};
    WK.cols.forEach(function (c) { totals[c.col_key] = 0; });
    WK.teams.forEach(function (t) {
      WK.cols.forEach(function (c) {
        var rec = WK.recs[t.id + '_' + c.col_key];
        totals[c.col_key] += Number(rec ? rec.quantity : 0) || 0;
      });
    });
    var p = { fitter: 0, welder: 0, helper: 0 };
    WK.teams.forEach(function (t) {
      if ((t.fitter || '').trim()) p.fitter++;
      if ((t.welder || '').trim()) p.welder++;
      if ((t.helper || '').trim()) p.helper++;
    });
    return { totals: totals, people: p };
  }

  function getUnitByColName(name) {
    if (!name) return '个';
    if (name.indexOf('重量') !== -1) return 'kg';
    if (name.indexOf('阀门') !== -1) return '台';
    if (name.indexOf('台') !== -1) return '台';
    if (name.indexOf('管道') !== -1) return '寸';
    if (name.indexOf('寸') !== -1) return '寸';
    if (name.indexOf('支架') !== -1) return '个';
    if (name.indexOf('个数') !== -1) return '个';
    return '个';
  }
  function isExcludedFromReport(colName) {
    if (!colName) return false;
    return colName.indexOf('包含') !== -1 && colName.indexOf('2寸以下') !== -1;
  }

  function drawTotals() {
    if (state.tab !== "work") return;
    var box = el('wTotals');
    if (!box) return;
    box.style.display = 'block';
    var d = wkTotalsData();
    var html = '<div class="wk-totals"><div class="wk-totals-title">📊 合计</div>';
    html += '<div class="wk-totals-group-label">人数</div>';
    html += '<div class="work-total-box people"><div class="tlabel">管工</div><div class="tvalue">' + d.people.fitter + '</div></div>';
    html += '<div class="work-total-box people"><div class="tlabel">焊工</div><div class="tvalue">' + d.people.welder + '</div></div>';
    html += '<div class="work-total-box people"><div class="tlabel">普工</div><div class="tvalue">' + d.people.helper + '</div></div>';
    if (WK.cols.length) html += '<div class="wk-totals-group-label">工作量</div>';
    WK.cols.forEach(function (col) {
      var v = d.totals[col.col_key] || 0;
      var disp = (v % 1 === 0) ? v : v.toFixed(2);
      html += '<div class="work-total-box" title="' + esc(col.col_name) + '"><div class="tlabel">' + esc(col.col_name) + '</div><div class="tvalue">' + disp +
        '<span class="u">' + getUnitByColName(col.col_name) + '</span></div></div>';
    });
    box.innerHTML = html + '</div>';
  }

  function commitWorkToStatic() {
    if (WK.mode !== 'day') { APP.toast('范围汇总模式下不能写入，请先选某一天', 'err'); return; }
    var date = WK.date;
    wkMark();
    var draft = WK.draft[date];
    if (!draft || (!Object.keys(draft.records || {}).length && !draft.teams && !draft.teamName)) {
      APP.toast('⚠️ 没有本地改动', 'err'); return;
    }
    wkEnsure().then(function () {
      var old = WK.d6.days[date] || {};
      var oldRecs = old.records || {};
      var newRecs = draft.records || {};

      // 合并写入（不是替换）：
      //   · 已有记录的其它 班组×项目 一律保留
      //   · 本次视图里出现的键才覆盖；空值不覆盖原有数值
      //   · 班组/列按 id/col_key 合并，不删任何历史成员
      var merged = {};
      Object.keys(oldRecs).forEach(function (k) { merged[k] = oldRecs[k]; });
      var added = 0, updated = 0, kept = 0;
      Object.keys(newRecs).forEach(function (k) {
        var rec = newRecs[k] || {};
        var qty = Number(rec.quantity) || 0;
        var note = rec.note || '';
        var prev = merged[k];
        if (!prev) {
          if (qty || note) { merged[k] = { quantity: qty, note: note }; added++; }
          else kept++;
        } else if (qty || note) {
          if (Number(prev.quantity) !== qty || (prev.note || '') !== note) {
            merged[k] = { quantity: qty, note: note };
            updated++;
          } else kept++;
        } else kept++;   // 本次为空且原来有值 → 保留原值，不清空
      });

      function unionById(a, b, key) {
        var out = (a || []).slice();
        var seen = {};
        out.forEach(function (x) { if (x && x[key] !== undefined) seen[String(x[key])] = 1; });
        (b || []).forEach(function (x) {
          if (!x) return;
          var k = String(x[key]);
          if (seen[k]) {
            // 已存在：只更新名称/人员等字段，不动结构
            var idx = out.findIndex(function (y) { return String(y[key]) === k; });
            if (idx >= 0) out[idx] = JSON.parse(JSON.stringify(x));
          } else { out.push(JSON.parse(JSON.stringify(x))); seen[k] = 1; }
        });
        return out;
      }

      WK.d6.days[date] = {
        teams: unionById(old.teams, draft.teams || WK.teams || [], 'id'),
        columns: unionById(old.columns, draft.columns || WK.cols || [], 'col_key'),
        records: merged,
        teamName: wkTeamName(),
        savedAt: nowText()
      };
      var maxDate = Object.keys(WK.d6.days).sort().pop();
      if (date >= maxDate) {
        WK.d6.teams = JSON.parse(JSON.stringify(WK.d6.days[date].teams));
        WK.d6.columns = JSON.parse(JSON.stringify(WK.d6.days[date].columns));
      }
      WK.d6.updatedAt = nowText();

      var msg = '把 ' + date + ' 的数据合并写入 data6.json？\n\n' +
        '· 新增 ' + added + ' 条、更新 ' + updated + ' 条；其它已有的天与记录全部保留\n' +
        '· 当天的区域 / 人员 / 列名会冻结成快照\n' +
        '· 源仓库旧文件自动备份';
      return APP.confirm(msg, '写入').then(function (ok) {
        if (!ok) return;
        return APP.local('write-json', { file: 'data6.json', data: WK.d6 }).then(function (r) {
          if (r && r.ok) {
            delete WK.draft[date]; wkSaveDraft(); drawPending();
            APP.toast('✅ ' + date + ' 已合并写入（新增 ' + added + ' / 更新 ' + updated + '，共 ' + Object.keys(merged).length + ' 条）。记得点「☁️ 推送 Git」', 'ok');
            WK.d6 = null;
            wkLoadDay(date);
            refreshStats();          // 统计条「工作量」跟着新写入的记录数更新
          } else APP.toast('写入失败：' + ((r && r.error) || '未知错误'), 'err');
        });
      });
    }).catch(function (e) { APP.toast('写入失败：' + e.message, 'err'); });
  }

  function deleteWorkDay() {
    if (WK.mode !== 'day' || !WK.date) { APP.toast('请先选日期', 'err'); return; }
    APP.confirm('⚠️ 确认删除 ' + WK.date + ' 的所有工作量记录？此操作不可恢复！', '删除').then(function (ok) {
      if (!ok) return;
      APP.confirm('⚠️⚠️ 再次确认：真的要删除吗？', '删除').then(function (ok2) {
        if (!ok2) return;
        delete WK.draft[WK.date]; wkSaveDraft();
        wkEnsure().then(function () {
          if (WK.d6.days[WK.date]) {
            delete WK.d6.days[WK.date];
            WK.d6.updatedAt = nowText();
            return APP.local('write-json', { file: 'data6.json', data: WK.d6 });
          }
          return null;
        }).then(function () {
          drawPending();
          wkLoadDay(WK.date);
          refreshStats();
          APP.toast('🗑️ 已删除 ' + WK.date + ' 的记录', 'ok');
        }).catch(function (e) { APP.toast('删除失败：' + e.message, 'err'); });
      });
    });
  }

  function exportWork() {
    if (!WK.teams.length) { APP.toast('没有班组数据', 'err'); return; }
    var rows = [];
    WK.teams.forEach(function (team) {
      var row = [team.area || '', team.fitter || '', team.welder || '', team.helper || ''];
      WK.cols.forEach(function (col) {
        var rec = WK.recs[team.id + '_' + col.col_key];
        row.push(rec ? (rec.quantity || '') : '');
      });
      var note = '';
      WK.cols.forEach(function (col) {
        var rec = WK.recs[team.id + '_' + col.col_key];
        if (rec && rec.note && !note) note = rec.note;
      });
      row.push(note);
      rows.push(row);
    });
    var head = ['区域', '管工', '焊工', '普工'].concat(WK.cols.map(function (c) { return c.col_name; })).concat(['备注']);
    rows.unshift(head);
    xlsxExport(head, rows.slice(1), '工作量_' + (WK.mode === 'day' ? WK.date : WK.from + '_' + WK.to) + '.xlsx');
  }

  // 1.3 的「一键复制总量」文本：总未完成 + 各工区未完成（日报末尾也追加同一段）
  function totalUndoneLines(d) {
    var s = (d && d.summary) || {};
    var out = ['总未完成:' + (s.unwelded || 0) + '寸'];
    ((d && d.list) || []).forEach(function (a) {
      out.push(a.area + '  未完成' + (Number(a.unwelded) || 0) + '寸');
    });
    return out;
  }

  // 复制纯文本；剪贴板不可用时弹框手动复制。日报与「一键复制总量」共用
  function copyPlainText(text, okMsg, title) {
    function done(ok) {
      if (ok) { APP.toast(okMsg, 'ok'); return; }
      APP.modal({
        title: title || '📋 文本（请手动复制）',
        body: '<pre style="white-space:pre-wrap;font-size:12px;line-height:1.7;user-select:text;-webkit-user-select:text">' + esc(text) + '</pre>',
        foot: [{ label: '关闭', onClick: function (c) { c(); } }]
      });
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });
    } else done(false);
  }

  // 有效数量：只有 >0 才算数；小于 0、0、空白、非数字一律视为「没填数量」。
  // 日报里这类人直接用备注作工作内容，合计也不让负数把正数抵掉。
  function reportQty(rec) {
    var q = Number(rec ? rec.quantity : 0);
    return isFinite(q) && q > 0 ? q : 0;
  }

  function copyWorkReport() {
    if (WK.mode !== 'day') { APP.toast('汇总视图不能生成日报，请先选某一天', 'err'); return; }
    if (!WK.teams.length) { APP.toast('没有班组数据', 'err'); return; }
    if (!WK.cols.length) { APP.toast('没有列配置', 'err'); return; }
    var NOTE_KEYWORDS = ['管台焊接', '返修焊口', '借到', '结构', '支架'];
    function noteMatches(note) {
      if (!note) return false;
      for (var i = 0; i < NOTE_KEYWORDS.length; i++) if (note.indexOf(NOTE_KEYWORDS[i]) !== -1) return true;
      return false;
    }
    var lines = [];
    var teamName = wkTeamName();
    if (teamName) lines.push('队伍:' + teamName);
    var welderCount = 0;
    WK.teams.forEach(function (t) { if ((t.welder || '').trim()) welderCount++; });
    lines.push('焊工人数:' + welderCount + '人');
    var d = new Date(WK.date);
    lines.push(d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日');
    lines.push('');
    var seq = 0;
    WK.teams.forEach(function (team) {
      var welderName = (team.welder || '').trim();
      if (!welderName) return;
      var parts = [];
      WK.cols.forEach(function (col) {
        if (isExcludedFromReport(col.col_name)) return;
        var qty = reportQty(WK.recs[team.id + '_' + col.col_key]);
        if (qty > 0) {
          parts.push(col.col_name + ((qty % 1 === 0) ? qty : qty.toFixed(2)) + getUnitByColName(col.col_name));
        }
      });
      var note = '';
      WK.cols.forEach(function (col) {
        var rec = WK.recs[team.id + '_' + col.col_key];
        if (rec && rec.note && !note) note = rec.note.trim();
      });
      // 数量全部小于 0 / 空白 → 直接用备注当工作内容（不加「备注：」，不限关键词）
      // 有有效数量时仍按数量走，备注只在命中关键词时另起一行附加（保持 1.3 行为）
      if (parts.length === 0 && !note) return;
      seq++;
      // 日报只列姓名，不带区域（区域是内部分组，发出去的日报不需要）
      lines.push(seq + '. ' + welderName);
      if (parts.length === 0) {
        lines.push('   ' + note);
      } else {
        lines.push('   ' + parts.join('，'));
        if (note && noteMatches(note)) lines.push('   备注：' + note);
      }
    });
    if (seq === 0) { APP.toast('没有符合条件的焊工数据', 'err'); return; }
    lines.push('');
    lines.push('合计：');
    WK.cols.forEach(function (col) {
      if (isExcludedFromReport(col.col_name)) return;
      var sum = 0;
      WK.teams.forEach(function (t) {
        sum += reportQty(WK.recs[t.id + '_' + col.col_key]);
      });
      if (sum > 0) lines.push('   ' + col.col_name + ((sum % 1 === 0) ? sum : sum.toFixed(2)) + getUnitByColName(col.col_name));
    });
    // 末尾带上总量页的未完成清单（1.3 里是「一键复制总量」单独复制的，这里合并进日报）
    APP.file('data4.json').then(function (d4) {
      var extra = '';
      if (d4 && d4.summary) {
        lines = lines.concat(totalUndoneLines(d4));
        extra = '（含未完成量）';
      } else {
        APP.toast('⚠️ 总量数据未加载，本次日报不含未完成量', 'err');
      }
      copyPlainText(lines.join('\n'), '✅ 已复制 ' + seq + ' 条焊工日报' + extra, '📋 日报文本（请手动复制）');
    });
  }

  // ==================================================================
  //  总量
  // ==================================================================
  RENDER.total = function (pane) {
    paneShell(pane, { right: '<button class="mini purple" id="cTotalCopy">📋 一键复制总量</button>' +
                            '<button class="mini" id="cTotalExport">📊 导出 Excel</button>' });
    APP.file('data4.json').then(function (d) {
      if (!alive('total')) return;
      var list = (d && d.list) || [];
      var sum = (d && d.summary) || {};
      var kpi = '<div class="kpi" style="margin-bottom:10px">' +
        '<div class="k"><div class="l">总量（寸口）</div><div class="v">' + APP.num(sum.total) + '</div></div>' +
        '<div class="k"><div class="l">已焊接</div><div class="v green">' + APP.num(sum.welded) + '</div></div>' +
        '<div class="k"><div class="l">未焊接</div><div class="v amber">' + APP.num(sum.unwelded) + '</div></div>' +
        '<div class="k"><div class="l">完成率</div><div class="v">' +
          (sum.total ? (Math.round(sum.welded / sum.total * 1000) / 10) + '%' : '—') + '</div></div>' +
      '</div>';
      var cols = [
        { label: '工区', key: 'area', w: '70px' },
        { label: '总寸口', get: function (r) { return APP.num(r.total); }, num: true },
        { label: '已焊接', get: function (r) { return APP.num(r.welded); }, num: true },
        { label: '未焊接', get: function (r) { return APP.num(r.unwelded); }, num: true },
        { label: '完成率', get: function (r) { return r.total ? (Math.round(r.welded / r.total * 1000) / 10) + '%' : '—'; }, num: true },
        { label: '备注', key: 'note' }
      ];
      el('cGrid').innerHTML = kpi + table(cols, list);
      setCount(list.length + ' 个工区');
      var cp = el('cTotalCopy');
      if (cp) cp.addEventListener('click', function () {
        copyPlainText(totalUndoneLines(d).join('\n'), '✅ 未完成量已复制', '📋 总量文本（请手动复制）');
      });
      var exp = el('cTotalExport');
      if (exp) exp.addEventListener('click', function () {
        var rows = [['工区', '总寸口', '已焊接', '未焊接', '未焊接占比', '备注']];
        list.forEach(function (r) {
          rows.push([r.area, r.total, r.welded, r.unwelded, r.total ? (Math.round(r.unwelded / r.total * 1000) / 10) + '%' : '', r.note || '']);
        });
        rows.push(['合计', sum.total, sum.welded, sum.unwelded, sum.total ? (Math.round(sum.unwelded / sum.total * 1000) / 10) + '%' : '', '']);
        xlsxExport(['工区', '总寸口', '已焊接', '未焊接', '未焊接占比', '备注'], rows.slice(1), '总量汇总.xlsx');
      });
    });
  };

  // ==================================================================
  //  尾项（分页 + 批量删除 + 导入）
  // ==================================================================
  var tailQ = '';
  var tailPage = 1;
  var tailSel = {};
  var tailClearedOnly = false;   // 仅看已消除

  RENDER.tails = function (pane) {
    paneShell(pane, {
      left: '<input class="inp" id="cTailQ" placeholder="搜索管线号 / 子项 / 内容 / 录入人" style="width:230px" value="' + esc(tailQ) + '">' +
            '<button class="mini" id="cTailCleared">' + (tailClearedOnly ? '✅ 仅看已消除' : '⬜ 全部尾项') + '</button>' +
            '<button class="mini" id="cTailAdd">➕ 添加</button>' +
            '<button class="mini" id="cTailImport">📥 导入</button>' +
            '<button class="mini" id="cTailClearSel">✅ 消除选中</button>' +
            '<button class="mini danger" id="cTailDelSel">🗑️ 删除选中</button>',
      right: statHtml('tails') +
             '<span class="chip" id="cTailClearedCount" title="全部尾项中已消除的条数">已消除 —</span>' +
             '<button class="mini" id="cTailRefresh">🔄 刷新</button>' +
             '<button class="mini" id="cTailExport">📊 导出 Excel</button>'
    });
    function rowsAll() {
      var out = [];
      Object.keys(APP.tails || {}).forEach(function (k) {
        var parts = k.split('_');
        var sub = parts[0] || '', line = parts.slice(1).join('_');
        (APP.tails[k] || []).forEach(function (t) {
          out.push({ key: k, sub: sub, line: line, id: t.id, content: t.content, user: t.user, when: t.createdAt,
                     clearedBy: t.clearedBy || '', clearedAt: t.clearedAt || '' });
        });
      });
      return out;
    }
    var ps = { page: 1, pages: 1 };
    function draw() {
      if (!alive("tails")) return;
      var rows = rowsAll();
      var clearedN = rows.filter(function (r) { return !!(r.clearedBy || r.clearedAt); }).length;
      var clearedEl = el('cTailClearedCount');
      if (clearedEl) clearedEl.innerHTML = '已消除 <b>' + clearedN + '</b>';
      var q = tailQ.toUpperCase();
      if (tailClearedOnly) {
        rows = rows.filter(function (r) { return !!(r.clearedBy || r.clearedAt); });
      }
      if (q) {
        rows = rows.filter(function (r) {
          return [r.sub, r.line, r.content, r.user, r.clearedBy].join(' ').toUpperCase().indexOf(q) !== -1;
        });
      }
      rows.sort(function (a, b) { return String(b.when || '').localeCompare(String(a.when || '')); });
      pane._rows = rows;
      var pg = paginate.call(ps, rows);
      ps.pages = pg.pages;
      var slice = pg.slice;

      var cols = [
        {
          label: '', w: '34px',
          get: function (r) { return r.id; },
          html: function (r) {
            return '<input type="checkbox" data-tail-sel="' + esc(r.id) + '"' + (tailSel[r.id] ? ' checked' : '') + '>';
          }
        },
        {
          // 序号：数据已按时间倒序（最新在前），这里反过来编号——最新的显示最大号，最旧的=1（排在最下面）
          label: '#', w: '46px', num: true,
          get: function (r, i) { return pg.total - ((ps.page - 1) * PAGE + i); }
        },
        { label: '子项号', get: function (r) { return r.sub; }, mono: true, w: '125px' },
        { label: '管线号', get: function (r) { return r.line; }, mono: true, w: '125px' },
        { label: '尾项内容', key: 'content' },
        { label: '录入人', get: function (r) { return r.user || '—'; }, w: '80px' },
        { label: '状态', w: '120px', get: function (r) { return (r.clearedBy || r.clearedAt) ? ('✅ 已消除 · ' + (r.clearedBy || '未知')) : '未消除'; } },
        { label: '时间', get: function (r) { return APP.timeFull(r.when); }, w: '150px' },
        {
          label: '操作', w: '150px', get: function (r) { return r.id; },
          html: function (r) {
            var undo = (r.clearedBy || r.clearedAt)
              ? '<button class="mini" data-tail-undo="' + esc(r.id) + '">↩️ 撤销消除</button> ' : '';
            return '<button class="mini" data-tail-edit="' + r.id + '">改</button> ' +
                   '<button class="mini danger" data-tail-del="' + r.id + '">删</button> ' + undo;
          }
        }
      ];

      el('cGrid').innerHTML = table(cols, slice);
      var pslot = el('cPagerSlot'); if (pslot) pslot.innerHTML = pager(pg.pages, ps.page);
      setCount('共 ' + pg.total + ' 条 · 已选 ' + Object.keys(tailSel).filter(function (k) { return tailSel[k]; }).length);
    }
    draw();
    bindPager(pane, ps, draw);
    el('cTailQ').addEventListener('input', function () { tailQ = this.value.trim(); ps.page = 1; draw(); });
    el('cTailCleared').addEventListener('click', function () {
      tailClearedOnly = !tailClearedOnly;
      this.textContent = tailClearedOnly ? '✅ 仅看已消除' : '⬜ 全部尾项';
      ps.page = 1; draw();
    });
    el('cTailRefresh').addEventListener('click', function () {
      this.disabled = true;
      APP.refreshLive().then(function () { draw(); APP.toast('已刷新', 'ok'); });
    });
    el('cGrid').addEventListener('change', function (e) {
      var cb = e.target.closest ? e.target.closest('[data-tail-sel]') : null;
      if (!cb) return;
      var id = cb.getAttribute('data-tail-sel');
      if (cb.checked) tailSel[id] = true; else delete tailSel[id];
      setCount('共 ' + (pane._rows || []).length + ' 条 · 已选 ' + Object.keys(tailSel).filter(function (k) { return tailSel[k]; }).length);
    });
    el('cTailExport').addEventListener('click', function () {
      var rows = [];
      (pane._rows || []).forEach(function (r) {
        var cleared = !!(r.clearedBy || r.clearedAt);
        var status = cleared ? ('✅ 已消除 · ' + (r.clearedBy || '未知')) : '未消除';
        var clearedAt = cleared && r.clearedAt ? APP.timeFull(r.clearedAt) : '';
        rows.push([r.sub, r.line, r.content, r.user || '', APP.timeFull(r.when), status, clearedAt]);
      });
      xlsxExport(['子项号', '管线号', '尾项内容', '录入人', '时间', '状态', '消除时间'], rows, '尾项清单_' + localDate() + '.xlsx');
    });
    el('cTailAdd').addEventListener('click', function () {
      APP.prompt({ title: '添加尾项', hint: '三行：子项号 / 管线号 / 内容', multiline: true, placeholder: '12600-12-3307\n552-ATM-0018\nS04 未找到，重新预制' })
        .then(function (txt) {
          if (!txt) return;
          var parts = txt.split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
          if (parts.length < 3) { APP.toast('需要三行：子项号 / 管线号 / 内容', 'err'); return; }
          APP.addTail(parts[0], parts[1], parts.slice(2).join(' ')).then(function (r) {
            if (r && r.success) APP.refreshLive().then(function () { draw(); APP.toast('已添加', 'ok'); });
            else APP.toast('添加失败：' + ((r && (r.error || r.message)) || '离线'), 'err');
          });
        });
    });
    el('cTailImport').addEventListener('click', function () {
      var body = document.createElement('div');
      body.innerHTML = '<div class="hint" style="margin-bottom:8px">每行一条：子项号,管线号,尾项内容[,录入人]（逗号或制表符分隔，支持从 Excel 直接粘贴）</div>' +
        '<textarea class="inp" id="tImp" style="width:100%;min-height:180px" placeholder="12600-12-3307,552-ATM-0018,S04 未找到，重新预制"></textarea>';
      var m = APP.modal({
        title: '📥 批量导入尾项', wide: true, body: body,
        foot: [
          { label: '取消', onClick: function (c) { c(); } },
          { label: '开始导入', cls: 'solid', onClick: function (c) {
              var txt = m.root.querySelector('#tImp').value || '';
              var lines = txt.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
              var items = lines.map(function (l) {
                var p = l.split(/\t|,/).map(function (s) { return s.trim(); });
                return p.length >= 3 ? { sub: p[0], line: p[1], content: p.slice(2).join(',') } : null;
              }).filter(Boolean);
              if (!items.length) { APP.toast('没有可导入的行（至少三列）', 'err'); return; }
              c();
              var done = 0, fail = 0;
              function next(i) {
                if (i >= items.length) {
                  APP.toast('导入完成：成功 ' + done + ' / 失败 ' + fail, fail ? 'err' : 'ok');
                  APP.refreshLive().then(draw);
                  return;
                }
                var it = items[i];
                APP.addTail(it.sub, it.line, it.content).then(function (r) {
                  if (r && r.success) done++; else fail++;
                  next(i + 1);
                });
              }
              next(0);
            } }
        ]
      });
    });
    el('cTailDelSel').addEventListener('click', function () {
      var ids = Object.keys(tailSel).filter(function (k) { return tailSel[k]; });
      if (!ids.length) { APP.toast('先勾选要删除的尾项', 'err'); return; }
      APP.confirm('删除选中的 ' + ids.length + ' 条尾项？删除后不可恢复。', '删除').then(function (ok) {
        if (!ok) return;
        var done = 0;
        function next(i) {
          if (i >= ids.length) {
            tailSel = {};
            APP.toast('已删除 ' + done + ' 条', 'ok');
            APP.refreshLive().then(draw);
            return;
          }
          APP.deleteTail(ids[i]).then(function (r) { if (r && r.success) done++; next(i + 1); });
        }
        next(0);
      });
    });
    el('cTailClearSel').addEventListener('click', function () {
      var sel = Object.keys(tailSel).filter(function (k) { return tailSel[k]; });
      if (!sel.length) { APP.toast('先勾选要消除的尾项', 'err'); return; }
      // 只消除尚未消除的，已消除的跳过
      var ids = sel.filter(function (id) {
        var row = (pane._rows || []).filter(function (r) { return String(r.id) === String(id); })[0];
        return row && !(row.clearedBy || row.clearedAt);
      });
      if (!ids.length) { APP.toast('选中的尾项都已消除', 'err'); return; }
      APP.confirm('消除选中的 ' + ids.length + ' 条尾项？', '消除').then(function (ok) {
        if (!ok) return;
        var done = 0;
        function next(i) {
          if (i >= ids.length) {
            tailSel = {};
            APP.toast('已消除 ' + done + ' 条', 'ok');
            APP.refreshLive().then(draw);
            return;
          }
          APP.clearTail(ids[i]).then(function (r) { if (r && r.success) done++; next(i + 1); });
        }
        next(0);
      });
    });
    el('cGrid').addEventListener('click', function (e) {
      var t = e.target.closest ? e.target.closest('[data-tail-edit],[data-tail-del],[data-tail-undo]') : null;
      if (!t) return;
      var editId = t.getAttribute('data-tail-edit');
      var delId = t.getAttribute('data-tail-del');
      var undoId = t.getAttribute('data-tail-undo');
      if (undoId) {
        APP.confirm('撤销这条尾项的消除状态？', '撤销').then(function (ok) {
          if (!ok) return;
          APP.undoClearTail(undoId).then(function (r) {
            if (r && r.success) APP.refreshLive().then(function () { draw(); APP.toast('已撤销消除', 'ok'); });
            else APP.toast('撤销失败', 'err');
          });
        });
        return;
      }
      if (editId) {
        var row = (pane._rows || []).filter(function (r) { return String(r.id) === editId; })[0];
        APP.prompt({ title: '修改尾项', value: row ? row.content : '', multiline: true }).then(function (txt) {
          if (!txt) return;
          APP.updateTail(editId, txt).then(function (r) {
            if (r && r.success) APP.refreshLive().then(function () { draw(); APP.toast('已修改', 'ok'); });
            else APP.toast('修改失败', 'err');
          });
        });
      } else if (delId) {
        APP.confirm('删除这条尾项？删除后不可恢复。', '删除').then(function (ok) {
          if (!ok) return;
          APP.deleteTail(delId).then(function (r) {
            if (r && r.success) APP.refreshLive().then(function () { draw(); APP.toast('已删除', 'ok'); });
            else APP.toast('删除失败', 'err');
          });
        });
      }
    });
  };

  // ==================================================================
  //  备注（与原版一致：添加/导入/批量删除/改原文不新增/删整支架）
  // ==================================================================
  var noteQ = '';
  var notePageSt = { page: 1, pages: 1 };

  function noteGroups() {
    var out = [];
    Object.keys(APP.notes || {}).forEach(function (key) {
      var item = APP.notes[key];
      if (!item || !item.notes || !item.notes.length) return;
      var notes = item.notes.slice().sort(function (a, b) {
        return String(b.time || '').localeCompare(String(a.time || ''));
      });
      out.push({
        key: key, bracketId: item.bracketId || '', pipeNo: item.pipeNo || '',
        notes: notes, count: notes.length, latestTime: notes[0].time || ''
      });
    });
    out.sort(function (a, b) { return String(b.latestTime || '').localeCompare(String(a.latestTime || '')); });
    return out;
  }

  RENDER.notes = function (pane) {
    paneShell(pane, {
      left: '<input class="inp" id="cNoteQ" placeholder="🔍 搜索支架号 / 管线号 / 备注 / 录入人" style="width:240px" value="' + esc(noteQ) + '">' +
            '<button class="mini solid" id="cNoteAdd">➕ 添加</button>' +
            '<button class="mini" id="cNoteImport">📤 导入</button>' +
            '<button class="mini danger" id="cNoteBatchDel">🗑️ 批量删除</button>',
      right: statHtml('notes') +
             '<button class="mini" id="cNoteRefresh">🔄 刷新</button>' +
             '<button class="mini" id="cNoteExport">📥 导出</button>'
    });
    function draw() {
      if (!alive("notes")) return;
      var rows = noteGroups();
      var q = noteQ.toUpperCase();
      if (q) {
        rows = rows.filter(function (r) {
          var hay = [r.bracketId, r.pipeNo].join(' ').toUpperCase();
          if (hay.indexOf(q) !== -1) return true;
          return r.notes.some(function (n) {
            return ((n.note || '') + ' ' + (n.user || '')).toUpperCase().indexOf(q) !== -1;
          });
        });
      }
      pane._rows = rows;
      var pg = paginate.call(notePageSt, rows);
      notePageSt.pages = pg.pages;

      var cols = [
        { label: '#', get: function (r, i) { return (notePageSt.page - 1) * PAGE + i + 1; }, w: '44px', num: true },
        { label: '支架号', get: function (r) { return r.bracketId; }, mono: true, w: '140px' },
        { label: '管线号', get: function (r) { return r.pipeNo; }, mono: true, w: '120px' },
        {
          label: '备注历史（新 → 旧）', get: function (r) { return r.notes; },
          html: function (r) {
            return '<div class="note-hist">' + r.notes.map(function (n, ni) {
              return '<span>' + esc(n.note) + ' <i>' + esc(n.time || '') + '</i>' +
                (n.user ? '<em>— ' + esc(n.user) + '</em>' : '') +
                '<button class="note-edit-one" data-note-one="' + esc(r.key) + '" data-note-idx="' + ni +
                '" title="只改这一条原文（不新增）">✏️</button></span>';
            }).join('') + '</div>';
          }
        },
        { label: '条数', get: function (r) { return r.count; }, w: '48px', num: true },
        { label: '最新时间', get: function (r) { return r.latestTime || '—'; }, w: '125px' },
        {
          label: '操作', w: '92px', get: function (r) { return r.key; },
          html: function (r) {
            return '<button class="mini" data-note-edit="' + esc(r.key) + '">✏️ 修改</button> ' +
                   '<button class="mini danger" data-note-del="' + esc(r.key) + '">🗑️</button>';
          }
        }
      ];
      el('cGrid').innerHTML = table(cols, pg.slice);
      var pslotN = el('cPagerSlot'); if (pslotN) pslotN.innerHTML = pager(pg.pages, notePageSt.page);
      setCount('✅ 共 ' + pg.total + ' 个支架 / ' + rows.reduce(function (a, r) { return a + r.count; }, 0) + ' 条备注');
    }
    if (Object.keys(APP.notes || {}).length) draw();
    APP.refreshLive().then(function () { if (alive('notes')) draw(); });
    bindPager(pane, notePageSt, draw);
    el('cNoteQ').addEventListener('input', function () { noteQ = this.value.trim(); notePageSt.page = 1; draw(); });
    el('cNoteRefresh').addEventListener('click', function () {
      this.disabled = true;
      APP.refreshLive().then(function () { draw(); APP.toast('已刷新', 'ok'); });
    });
    el('cNoteExport').addEventListener('click', function () {
      var rows = (pane._rows || []);
      if (!rows.length) { APP.toast('没有数据', 'err'); return; }
      var out = [];
      var idx = 0;
      rows.forEach(function (item) {
        item.notes.forEach(function (n) {
          idx++;
          out.push([idx, item.bracketId || '', item.pipeNo || '', n.note || '', n.user || '', n.time || '']);
        });
      });
      xlsxExport(['序号', '支架号', '管线号', '备注内容', '录入人', '时间'], out, '备注_' + new Date().toISOString().slice(0, 10) + '.xlsx');
    });
    // ➕ 添加
    el('cNoteAdd').addEventListener('click', function () {
      var body = document.createElement('div');
      body.innerHTML =
        '<div class="form-row"><label>支架号 *</label><input class="inp" id="anB"></div>' +
        '<div class="form-row"><label>管线号 *</label><input class="inp" id="anP"></div>' +
        '<div class="form-row"><label>备注内容 *</label><textarea class="inp" id="anT"></textarea></div>';
      var m = APP.modal({
        title: '➕ 添加备注', narrow: true, body: body,
        foot: [
          { label: '取消', onClick: function (c) { c(); } },
          { label: '保存', cls: 'solid', onClick: function (c) {
              var b = m.root.querySelector('#anB').value.trim();
              var p2 = m.root.querySelector('#anP').value.trim();
              var t = m.root.querySelector('#anT').value.trim();
              if (!b || !p2 || !t) { APP.toast('请填写完整信息', 'err'); return; }
              saveNoteRaw(b, p2, t, APP.user).then(function (r) {
                if (r && r.success) {
                  c(); logOp('支架备注', '新增', b + '_' + p2, t);
                  APP.refreshLive().then(function () { draw(); APP.toast('✅ 添加成功', 'ok'); });
                } else APP.toast('保存失败：' + ((r && r.message) || '接口异常'), 'err');
              });
            } }
        ]
      });
    });
    // 📤 批量导入
    el('cNoteImport').addEventListener('click', function () {
      var body = document.createElement('div');
      body.innerHTML = '<div class="hint" style="margin-bottom:8px">每行一条：支架号,管线号,备注内容（备注内容里可以有逗号）</div>' +
        '<textarea class="inp" id="nImp" style="width:100%;min-height:170px" placeholder="12600-20-SUP-50858,552-LS-0006,已预制"></textarea>';
      var m = APP.modal({
        title: '📤 批量导入备注', wide: true, body: body,
        foot: [
          { label: '取消', onClick: function (c) { c(); } },
          { label: '开始导入', cls: 'solid', onClick: function (c) {
              var txt = m.root.querySelector('#nImp').value || '';
              var items = [];
              txt.split(/\r?\n/).filter(function (l) { return l.trim(); }).forEach(function (line) {
                var parts = line.split(',');
                if (parts.length >= 3) items.push({ bracketId: parts[0].trim(), pipeNo: parts[1].trim(), note: parts.slice(2).join(',').trim() });
              });
              if (!items.length) { APP.toast('没有有效数据', 'err'); return; }
              APP.confirm('确认导入 ' + items.length + ' 条备注？', '导入').then(function (ok) {
                if (!ok) return;
                c();
                batchWriteNotes(items, function () {
                  APP.refreshLive().then(function () { draw(); });
                });
              });
            } }
        ]
      });
    });
    // 🗑️ 批量删除
    el('cNoteBatchDel').addEventListener('click', function () {
      var body = document.createElement('div');
      body.innerHTML = '<div class="hint" style="margin-bottom:8px">每行一条：支架号,管线号（会删除该支架在此管线下的【全部】备注）</div>' +
        '<textarea class="inp" id="nDel" style="width:100%;min-height:170px" placeholder="12600-20-SUP-50858,552-LS-0006"></textarea>';
      var m = APP.modal({
        title: '🗑️ 批量删除备注', wide: true, body: body,
        foot: [
          { label: '取消', onClick: function (c) { c(); } },
          { label: '开始删除', cls: 'danger', onClick: function (c) {
              var txt = m.root.querySelector('#nDel').value || '';
              var items = [];
              txt.split(/\r?\n/).filter(function (l) { return l.trim(); }).forEach(function (line) {
                var parts = line.split(/[,\t]/).map(function (s) { return s.trim(); });
                if (parts.length >= 2 && parts[0] && parts[1]) items.push({ bracketId: parts[0], pipeNo: parts[1] });
              });
              if (!items.length) { APP.toast('没有有效数据', 'err'); return; }
              APP.confirm('确认删除 ' + items.length + ' 条备注？', '删除').then(function (ok) {
                if (!ok) return;
                c();
                var success = 0, failed = 0, i = 0;
                function next() {
                  if (i >= items.length) {
                    APP.toast('✅ 完成：成功 ' + success + '，失败 ' + failed, failed ? 'err' : 'ok');
                    APP.refreshLive().then(draw);
                    return;
                  }
                  deleteNoteAll(items[i].bracketId, items[i].pipeNo).then(function (r) {
                    if (r && r.success) success++; else failed++;
                    i++; next();
                  });
                }
                next();
              });
            } }
        ]
      });
    });
    // 行操作：✏️ 改原文（只替换这一条，不新增、不追加、条数不变）
    function openNoteEdit(g, idx) {
      if (!g || !g.notes || !g.notes.length) return;
      if (idx < 0 || idx >= g.notes.length) idx = 0;
      var target = g.notes[idx] || {};
      var body = document.createElement('div');
      body.innerHTML =
        '<div class="hint" style="margin-bottom:6px">支架号：' + esc(g.bracketId) + ' · 管线号：' + esc(g.pipeNo) +
          '　（共 ' + g.notes.length + ' 条，正在改第 ' + (idx + 1) + ' 条）</div>' +
        '<div class="hint" style="margin-bottom:8px">原录入人：<b style="color:#1a56c4">' + esc(target.user || '（未记录）') +
          '</b>　原时间：' + esc(target.time || '—') + '<br>只改这一条的文字，条数、时间、录入人都不变，不会新增备注。</div>' +
        '<textarea class="inp" id="enT" style="width:100%">' + esc(target.note || '') + '</textarea>';
      var m = APP.modal({
        title: '✏️ 修改备注（改原文）', narrow: true, body: body,
        foot: [
          { label: '取消', onClick: function (c) { c(); } },
          { label: '保存', cls: 'solid', onClick: function (c) {
              var nn = m.root.querySelector('#enT').value.trim();
              if (!nn) { APP.toast('备注内容不能为空', 'err'); return; }
              if (nn === String(target.note || '').trim()) { c(); APP.toast('内容没变', ''); return; }
              replaceNoteInPlace(g, idx, nn).then(function (r) {
                if (r && r.success) {
                  c(); logOp('支架备注', '修改', g.bracketId + '_' + g.pipeNo, nn);
                  APP.refreshLive().then(function () { draw(); APP.toast('✅ 已改原文（仍是 ' + r.count + ' 条）', 'ok'); });
                } else APP.toast('保存失败：' + ((r && r.message) || '接口异常'), 'err');
              });
            } }
        ]
      });
    }
    el('cGrid').addEventListener('click', function (e) {
      var one = e.target.closest ? e.target.closest('[data-note-one]') : null;
      var ed = e.target.closest ? e.target.closest('[data-note-edit]') : null;
      var del = e.target.closest ? e.target.closest('[data-note-del]') : null;
      if (one) {
        var g0 = (pane._rows || []).filter(function (r) { return r.key === one.getAttribute('data-note-one'); })[0];
        if (g0) openNoteEdit(g0, parseInt(one.getAttribute('data-note-idx'), 10) || 0);
        return;
      }
      if (ed) {
        var g = (pane._rows || []).filter(function (r) { return r.key === ed.getAttribute('data-note-edit'); })[0];
        if (g) openNoteEdit(g, 0);
      } else if (del) {
        var g2 = (pane._rows || []).filter(function (r) { return r.key === del.getAttribute('data-note-del'); })[0];
        if (!g2) return;
        APP.confirm('确认删除该支架所有备注？\n' + g2.bracketId + ' _ ' + g2.pipeNo, '删除').then(function (ok) {
          if (!ok) return;
          deleteNoteAll(g2.bracketId, g2.pipeNo).then(function (r) {
            if (r && r.success) {
              logOp('支架备注', '删除', g2.bracketId + '_' + g2.pipeNo, '');
              APP.refreshLive().then(function () { draw(); APP.toast('✅ 已删除', 'ok'); });
            } else APP.toast('删除失败', 'err');
          });
        });
      }
    });
  };

  function saveNoteRaw(bracketId, pipeNo, note, user, timestamp) {
    return APP.post('kv?action=save-note', {
      bracketId: bracketId, pipeNo: pipeNo, note: note,
      user: (user === undefined || user === null) ? (APP.user || '') : user,
      timestamp: timestamp || nowText()
    });
  }
  function deleteNoteAll(bracketId, pipeNo) {
    // 本地桌面服务只实现了 GET/POST，DELETE 会直接 501（表现为"删除失败"）。
    // key 与 get-notes 返回的 key 一致：bracketId_pipeNo；后端同时兼容 bracketId/pipeNo 参数。
    return APP.post('kv?action=delete-note', {
      key: String(bracketId || '') + '_' + String(pipeNo || ''),
      bracketId: bracketId,
      pipeNo: pipeNo
    });
  }

  // 「修改备注」= 只改这一条的原文：不新增、不追加、条数不变，历史时间与录入人原样保留。
  // 线上后端 kv.js 没有单条更新接口（每条备注是一个独立 Redis key，get-notes 不返回 key），
  // 所以做法是：删掉该支架整组 → 按原顺序/原时间/原录入人逐条写回，只把目标那条换成新文字。
  // 写回前备份到 localStorage；后端 key 用 Date.now() 生成，逐条串行并留 30ms 间隔避免同毫秒覆盖。
  function replaceNoteInPlace(g, idx, newText) {
    var backup = g.notes.map(function (n) {
      return { note: n.note || '', time: n.time || '', user: n.user || '' };
    });
    if (idx < 0 || idx >= backup.length) return Promise.resolve({ success: false, message: '目标备注不存在' });
    var next = backup.map(function (n, i) {
      return { note: i === idx ? newText : n.note, time: n.time, user: n.user };
    });
    try {
      localStorage.setItem('pd.noteRewriteBackup.v1', JSON.stringify({
        at: Date.now(), bracketId: g.bracketId, pipeNo: g.pipeNo, notes: backup
      }));
    } catch (e) {}

    function writeAll(list) {
      var i = 0, failed = 0;
      function step() {
        if (i >= list.length) return Promise.resolve(failed);
        var n = list[i++];
        // 后端把空 note 当作「删除整组」指令，空历史条目直接跳过
        if (!String(n.note).trim()) return step();
        return saveNoteRaw(g.bracketId, g.pipeNo, n.note, n.user, n.time)
          .then(function (r) {
            if (!r || !r.success) failed++;
            return new Promise(function (res) { setTimeout(res, 30); });
          })
          .then(step)
          .catch(function () { failed++; return step(); });
      }
      return step();
    }

    return deleteNoteAll(g.bracketId, g.pipeNo).then(function (d) {
      if (!d || !d.success) return { success: false, message: '删除旧备注失败，原数据未改动' };
      return writeAll(next).then(function (failed) {
        if (failed) {
          // 有写入失败：再删一次，把原文按原样写回，避免留下半截数据
          return deleteNoteAll(g.bracketId, g.pipeNo).then(function () {
            return writeAll(backup);
          }).then(function () {
            return { success: false, message: '写入失败，已按备份恢复原备注，请刷新核对' };
          });
        }
        try { localStorage.removeItem('pd.noteRewriteBackup.v1'); } catch (e) {}
        return { success: true, count: next.length };
      });
    }).catch(function (e) {
      return { success: false, message: (e && e.message) || '接口异常' };
    });
  }
  function batchWriteNotes(items, done) {
    var BATCH = 20, DELAY = 1000, success = 0, failed = 0, index = 0;
    function nextBatch() {
      if (index >= items.length) {
        APP.toast('✅ 完成：成功 ' + success + '，失败 ' + failed, failed ? 'err' : 'ok');
        if (done) done();
        return;
      }
      var batch = items.slice(index, index + BATCH);
      var chain = Promise.resolve();
      batch.forEach(function (it) {
        chain = chain.then(function () {
          return saveNoteRaw(it.bracketId, it.pipeNo, it.note, APP.user).then(function (r) {
            if (r && r.success) { success++; logOp('支架备注', '新增', it.bracketId + '_' + it.pipeNo, it.note); }
            else failed++;
          });
        });
      });
      chain.then(function () {
        index += BATCH;
        setCount('📤 已导入 ' + Math.min(index, items.length) + ' / ' + items.length);
        setTimeout(nextBatch, DELAY);
      });
    }
    nextBatch();
  }

  // ==================================================================
  //  状态（data1 + 动态备注合并，⏳待导出优先，📦生成 data1.json）
  // ==================================================================
  var stQ = '';
  var stPageSt = { page: 1, pages: 1 };

  // ---- 导入表格对比（与网页版 admin.html 共用 localStorage key）----
  var STATUS_IMPORT_KEY = 'statusImportMap_v1';
  var statusImportMap = {};
  try { statusImportMap = JSON.parse(localStorage.getItem(STATUS_IMPORT_KEY) || '{}') || {}; } catch (e) { statusImportMap = {}; }
  function saveStatusImport() {
    try { localStorage.setItem(STATUS_IMPORT_KEY, JSON.stringify(statusImportMap)); } catch (e) {}
  }
  function xlsxCellText(v) {
    if (v == null) return '';
    if (v instanceof Date) {
      var p = function (n) { return n < 10 ? '0' + n : '' + n; };
      return v.getFullYear() + '/' + p(v.getMonth() + 1) + '/' + p(v.getDate()) +
        ' ' + p(v.getHours()) + ':' + p(v.getMinutes()) + ':' + p(v.getSeconds());
    }
    return String(v).trim();
  }
  function xlsxFindCol(head, names) {
    for (var i = 0; i < head.length; i++) {
      for (var j = 0; j < names.length; j++) {
        if (String(head[i] || '').trim().indexOf(names[j]) !== -1) return i;
      }
    }
    return -1;
  }
  var EXPORT_DIR_KEY = 'pd.exportDir';
  function getExportDir() {
    try { return localStorage.getItem(EXPORT_DIR_KEY) || ''; } catch (e) { return ''; }
  }
  function localDate() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  // 由 headers + rows(二维数组) 生成带自适应列宽的 worksheet
  function xlsxSheet(headers, rows) {
    var aoa = [headers];
    rows.forEach(function (r) {
      aoa.push(headers.map(function (_, i) {
        var v = r[i];
        return { v: (v == null ? '' : String(v)), t: 's' };
      }));
    });
    var ws = XLSX.utils.aoa_to_sheet(aoa);
    // 列宽自适应：按每列最长内容估算（中文按2个字符宽），加少量余量
    ws['!cols'] = headers.map(function (_, i) {
      var w = String(headers[i]).length * 1.2 + 4;
      rows.forEach(function (r) {
        var v = r[i] == null ? '' : String(r[i]);
        var len = 0;
        for (var k = 0; k < v.length; k++) len += v.charCodeAt(k) > 127 ? 2 : 1;
        if (len + 2 > w) w = len + 2;
      });
      return { wch: Math.min(Math.max(Math.round(w), 6), 60) };
    });
    return ws;
  }
  // 保存 workbook（桌面走主进程保存框，浏览器直下）
  function xlsxSave(wb, filename, count) {
    if (window.desktop && window.desktop.exportSave) {
      // base64 字符串跨 pywebview 进程传输最稳；Uint8Array 会被序列化成空对象导致 0 字节文件
      var data = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });
      window.desktop.exportSave(filename, data, getExportDir()).then(function (r) {
        if (!r) { APP.toast('已导出 ' + count + ' 条', 'ok'); return; }
        if (r.canceled) { APP.toast('已取消保存'); return; }
        if (r.error) { APP.toast('保存失败：' + r.error, 'err'); return; }
        APP.toast('已导出 ' + count + ' 条 → ' + r.path, 'ok');
      });
      return;
    }
    XLSX.writeFile(wb, filename);
    APP.toast('已导出 ' + count + ' 条', 'ok');
  }
  function xlsxExport(headers, rows, filename) {
    if (typeof XLSX === 'undefined') { APP.toast('xlsx 库未加载', 'err'); return; }
    var wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, xlsxSheet(headers, rows), 'Sheet1');
    xlsxSave(wb, filename, rows.length);
  }
  // 多 sheet 导出：sheets = [{name, headers, rows}, ...]
  function xlsxExportSheets(sheets, filename) {
    if (typeof XLSX === 'undefined') { APP.toast('xlsx 库未加载', 'err'); return; }
    var wb = XLSX.utils.book_new();
    var total = 0;
    sheets.forEach(function (sh) {
      XLSX.utils.book_append_sheet(wb, xlsxSheet(sh.headers, sh.rows), sh.name);
      total += sh.rows.length;
    });
    xlsxSave(wb, filename, total);
  }
  function importStatusXlsx(ev) {
    var file = ev.target.files && ev.target.files[0];
    ev.target.value = '';
    if (!file) return;
    if (typeof XLSX === 'undefined') { APP.toast('xlsx 库未加载', 'err'); return; }
    APP.toast('正在解析 ' + file.name + ' ...');
    file.arrayBuffer().then(function (buf) {
      var wb = XLSX.read(buf, { type: 'array', cellDates: true });
      var ws = wb.Sheets[wb.SheetNames[0]];
      var aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
      if (aoa.length < 2) { APP.toast('表格没有数据行', 'err'); return; }
      var head = aoa[0].map(function (h) { return String(h || '').trim(); });
      var cB = xlsxFindCol(head, ['支架号']), cP = xlsxFindCol(head, ['管线号']);
      var cS = xlsxFindCol(head, ['状态']), cU = xlsxFindCol(head, ['录入人']), cT = xlsxFindCol(head, ['更新时间', '时间']);
      if (cB < 0 || cP < 0 || cS < 0) { APP.toast('表头缺「支架号/管线号/状态」列', 'err'); return; }
      return APP.repoFile('data1.json').then(function (lib) {
        lib = lib || {};
        var map = {}, changed = 0, noKey = 0;
        for (var i = 1; i < aoa.length; i++) {
          var row = aoa[i];
          var b = xlsxCellText(row[cB]), p = xlsxCellText(row[cP]);
          if (!b || !p) continue;
          var key = b + '_' + p;
          var cur = lib[key];
          if (!cur) { noKey++; continue; }
          var newStatus = xlsxCellText(row[cS]);
          var oldStatus = cur.status || '';
          if (newStatus === oldStatus) continue;
          map[key] = {
            old: oldStatus, new: newStatus,
            user: cU >= 0 ? xlsxCellText(row[cU]) : (cur.user || ''),
            time: cT >= 0 ? xlsxCellText(row[cT]) : (cur.updateTime || '')
          };
          changed++;
        }
        statusImportMap = map;
        saveStatusImport();
        if (state.tab === 'status') go('status');
        APP.toast('导入对比完成：' + changed + ' 条有变化' + (noKey ? '，' + noKey + ' 条库中不存在(已跳过)' : '') + '。点「生成 data1.json」写入仓库', 'ok');
      });
    }).catch(function (e) { APP.toast('导入失败：' + e.message, 'err'); });
  }
  function clearStatusImport() {
    var n = Object.keys(statusImportMap).length;
    if (!n) { APP.toast('没有待生成的导入改动', 'err'); return; }
    APP.confirm('清除全部 ' + n + ' 条导入对比结果？', '清除').then(function (ok) {
      if (!ok) return;
      statusImportMap = {};
      saveStatusImport();
      if (state.tab === 'status') go('status');
      APP.toast('已清除导入对比', 'ok');
    });
  }

  function buildStatusRows() {
    // 归一化 key：手机备注的管线号常带子项号前缀（如 3312-552-ATM-0015），
    // 静态库 data1.json 存的是不带前缀的（552-ATM-0015）。只取管线号后 3 段做匹配，
    // 否则备注会变成孤立行，丢掉原状态与重量，也无法显示「原→新」红色对比。
    function normKey(b, p) {
      var seg = String(p || '').trim().split('-').filter(function (x) { return x !== ''; });
      if (seg.length > 3) seg = seg.slice(-3);
      return String(b || '').trim() + '_' + seg.join('-');
    }
    var notesMap = {};
    var notesNorm = {};
    Object.keys(APP.notes || {}).forEach(function (key) {
      var item = APP.notes[key];
      if (!item || !item.notes || !item.notes.length) return;
      var b = item.bracketId, p2 = item.pipeNo;
      if (!b || !p2) return;
      var info = {
        note: (item.notes[0].note || '').trim(),
        time: item.notes[0].time || '',
        user: item.notes[0].user || ''
      };
      notesMap[b + '_' + p2] = info;
      var nk = normKey(b, p2);
      if (!notesNorm[nk] || String(info.time) > String(notesNorm[nk].time || '')) notesNorm[nk] = info;
    });
    var out = [];
    var d1 = APP._files['data1.json'] || {};
    // 静态库按归一化 key 建索引，供备注（带前缀）反查原状态
    var d1Norm = {};
    Object.keys(d1).forEach(function (k) {
      var ps = k.split('_');
      d1Norm[normKey(ps[0], ps.slice(1).join('_'))] = k;
    });
    Object.keys(d1).forEach(function (key) {
      var item = d1[key] || {};
      var parts = key.split('_');
      var bracketId = parts[0];
      var pipeNo = parts.slice(1).join('_');
      var staticStatus = item.status || '';
      var staticTime = item.updateTime || '';
      // 精确 key 优先，带/不带子项前缀都能命中同一条静态记录
      var noteInfo = notesMap[key] || notesNorm[normKey(bracketId, pipeNo)];
      var hasNote = !!noteInfo;
      var displayStatus;
      if (hasNote) {
        var lastDash = staticStatus.lastIndexOf('-');
        var prefix = lastDash === -1 ? '' : staticStatus.substring(0, lastDash + 1);
        displayStatus = prefix + noteInfo.note;
      } else displayStatus = staticStatus;
      out.push({
        key: key, bracketId: bracketId, pipeNo: pipeNo,
        status: displayStatus,
        // 待导出时记下静态库原状态，界面显示「原 → 新」
        oldStatus: hasNote ? staticStatus : '',
        updateTime: hasNote ? (noteInfo.time || staticTime) : staticTime,
        user: hasNote ? (noteInfo.user || '') : (item.user || ''),
        hasPending: hasNote
      });
    });
    Object.keys(notesMap).forEach(function (key) {
      var parts = key.split('_');
      // 精确或归一化命中静态库的，已在上一段合并，不再重复生成孤立行
      if (d1[key] || d1Norm[normKey(parts[0], parts.slice(1).join('_'))]) return;
      var info = notesMap[key];
      out.push({
        key: key, bracketId: parts[0], pipeNo: parts.slice(1).join('_'),
        status: info.note, updateTime: info.time || '', user: info.user || '', hasPending: true
      });
    });
    // 叠加「导入表格」对比结果：有变化的显示 旧——>新，录入人/时间用 Excel 里的
    var impKeys = Object.keys(statusImportMap || {});
    if (impKeys.length) {
      out.forEach(function (r) {
        var c = statusImportMap[r.key];
        if (!c) return;
        r.oldStatus = r.status;
        r.status = c.new;
        r.user = c.user || r.user;
        r.updateTime = c.time || r.updateTime;
        r.hasImport = true;
      });
      impKeys.forEach(function (key) {
        if (out.some(function (r) { return r.key === key; })) return;
        var c = statusImportMap[key], parts = key.split('_');
        out.push({
          key: key, bracketId: parts[0], pipeNo: parts.slice(1).join('_'),
          oldStatus: c.old, status: c.new, user: c.user || '', updateTime: c.time || '',
          hasPending: false, hasImport: true
        });
      });
    }
    out.sort(function (a, b) {
      var pa = a.hasImport ? 2 : (a.hasPending ? 1 : 0);
      var pb = b.hasImport ? 2 : (b.hasPending ? 1 : 0);
      return pa === pb ? 0 : (pa > pb ? -1 : 1);
    });
    return out;
  }

  RENDER.status = function (pane) {
    paneShell(pane, {
      left: '<input class="inp" id="cStQ" placeholder="🔍 搜索支架号 / 管线号 / 状态" style="width:240px" value="' + esc(stQ) + '">',
      right: statHtml('d1') +
             '<button class="mini" id="cStRefresh">🔄 刷新</button>' +
             '<button class="mini" id="cStExport">📥 导出 Excel</button>' +
             '<button class="mini solid" id="cStImport">📤 导入表格</button>' +
             '<input type="file" id="cStImportFile" accept=".xlsx" style="display:none">' +
             '<button class="mini" id="cStClear">🧹 清除导入</button>' +
             '<button class="mini purple" id="cStGen">📦 生成 data1.json 到仓库</button>'
    });
    function draw() {
      if (!alive("status")) return;
      var rows = buildStatusRows();
      var q = stQ.toUpperCase();
      if (q) {
        rows = rows.filter(function (r) {
          return [r.bracketId, r.pipeNo, r.status, r.user].join(' ').toUpperCase().indexOf(q) !== -1;
        });
      }
      pane._rows = rows;
      var pg = paginate.call(stPageSt, rows);
      stPageSt.pages = pg.pages;
      var cols = [
        { label: '#', get: function (r, i) { return (stPageSt.page - 1) * PAGE + i + 1; }, w: '44px', num: true },
        { label: '支架号', get: function (r) { return r.bracketId; }, mono: true, w: '140px' },
        { label: '管线号', get: function (r) { return r.pipeNo; }, mono: true, w: '120px' },
        {
          label: '状态', get: function (r) { return r.status; },
          html: function (r) {
            var changed = r.hasImport || r.hasPending;
            var statusHtml = changed && r.oldStatus
              ? '<span style="color:#dc2626;text-decoration:line-through">' + esc(r.oldStatus) + '</span>' +
                ' <span style="color:#9ca3af">——&gt;</span> ' +
                '<span style="color:#16a34a;font-weight:600">' + esc(r.status) + '</span>'
              : '<span style="color:#07C160;font-weight:600">' + esc(r.status) + '</span>';
            return statusHtml +
              (r.hasImport ? ' <span class="chip warn" style="margin-left:5px">⏳ 待生成</span>' : '') +
              (r.hasPending ? ' <span class="chip warn" style="margin-left:5px">⏳ 待导出</span>' : '');
          }
        },
        { label: '录入人', get: function (r) { return r.user ? '👤 ' + r.user : '<span style="color:#9ca3af">未记录</span>'; },
          html: function (r) {
            return r.user ? '<span style="color:#1a56c4;font-weight:600">👤 ' + esc(r.user) + '</span>' : '<span style="color:#9ca3af">未记录</span>';
          }, w: '110px' },
        { label: '更新时间', get: function (r) { return r.updateTime || '—'; }, w: '140px' }
      ];
      el('cGrid').innerHTML = table(cols, pg.slice);
      var pslotS = el('cPagerSlot'); if (pslotS) pslotS.innerHTML = pager(pg.pages, stPageSt.page);
      var pend = rows.filter(function (s) { return s.hasPending; }).length;
      var imp = rows.filter(function (s) { return s.hasImport; }).length;
      setCount('✅ 已加载 ' + pg.total + ' 条（待导出 ' + pend + ' 条' + (imp ? '，待生成 ' + imp + ' 条' : '') + '）');
    }
    // 秒开：有缓存先立即画一帧；动态库网络与本地仓库文件并行刷新，完成后重画
    if (APP._files['data1.json']) draw();
    Promise.all([APP.refreshLive(), APP.repoFile('data1.json')]).then(function () { if (alive('status')) draw(); });
    bindPager(pane, stPageSt, draw);
    el('cStQ').addEventListener('input', function () { stQ = this.value.trim(); stPageSt.page = 1; draw(); });
    el('cStRefresh').addEventListener('click', function () {
      this.disabled = true;
      var btn = this;
      Promise.all([APP.refreshLive(), APP.repoFile('data1.json')]).then(function () {
        btn.disabled = false; draw(); APP.toast('已刷新', 'ok');
      });
    });
    el('cStExport').addEventListener('click', function () {
      var rows = [];
      (pane._rows || []).forEach(function (r) {
        rows.push([r.bracketId, r.pipeNo, r.status, r.oldStatus || '', r.user || '', r.updateTime, r.hasImport ? '待生成' : (r.hasPending ? '待导出' : '')]);
      });
      xlsxExport(['支架号', '管线号', '状态', '原状态', '录入人', '更新时间', '标记'], rows,
        '支架状态_' + new Date().toISOString().slice(0, 10) + '.xlsx');
    });
    el('cStImport').addEventListener('click', function () { el('cStImportFile').click(); });
    el('cStImportFile').addEventListener('change', importStatusXlsx);
    el('cStClear').addEventListener('click', clearStatusImport);
    el('cStGen').addEventListener('click', function () {
      var b = this; b.disabled = true;
      APP.refreshLive().then(function () { return APP.repoFile('data1.json'); }).then(function (oldMap) {
        var notesObj = APP.notes;
        var newStatusMap = JSON.parse(JSON.stringify(oldMap || {}));
        var updated = 0, skipped = 0;
        var impKeys = Object.keys(statusImportMap || {});
        if (impKeys.length) {
          // 优先：导入表格的对比结果（保留 Excel 里的录入人和更新时间）
          impKeys.forEach(function (key) {
            if (!oldMap || !oldMap[key]) { skipped++; return; }
            var c = statusImportMap[key];
            var item = { status: c.new, updateTime: c.time || oldMap[key].updateTime || '' };
            if (c.user) item.user = c.user;
            newStatusMap[key] = item;
            updated++;
          });
        } else {
          Object.keys(notesObj || {}).forEach(function (key) {
            var item = notesObj[key];
            if (!item || !item.notes || !item.notes.length) return;
            var notes = item.notes.slice().sort(function (a, b2) { return String(b2.time || '').localeCompare(String(a.time || '')); });
            var noteText = (notes[0].note || '').trim();
            if (noteText === '') return;
            var statusKey = (item.bracketId || '') + '_' + (item.pipeNo || '');
            if (!oldMap || !oldMap[statusKey]) { skipped++; return; }
            var oldStatus = oldMap[statusKey].status || '';
            var lastDash = oldStatus.lastIndexOf('-');
            newStatusMap[statusKey] = {
              status: (lastDash === -1) ? noteText : (oldStatus.substring(0, lastDash + 1) + noteText),
              updateTime: notes[0].time || nowText(),
              user: notes[0].user || ''
            };
            updated++;
          });
        }
        return APP.confirm('生成并【覆盖源仓库】的 data1.json？\n\n更新 ' + updated + ' 条，跳过 ' + skipped + ' 条。\n原文件会自动备份到 dist/backup/。', '写入').then(function (ok) {
          if (!ok) { b.disabled = false; return; }
          APP.local('write-json', { file: 'data1.json', data: newStatusMap }).then(function (r) {
            b.disabled = false;
            if (r && r.ok) {
              APP.toast('✅ 已覆盖源仓库 data1.json（更新 ' + updated + ' 条）。记得点「☁️ 推送 Git」', 'ok');
              APP.repoFile('data1.json');
            } else APP.toast('写入失败：' + ((r && r.error) || ''), 'err');
          });
        });
      }).catch(function (e) { b.disabled = false; APP.toast('失败：' + e.message, 'err'); });
    });
  };

  // ==================================================================
  //  阀门录入（动态库：添加/导入/修改保留原录入人/删除/导出）
  // ==================================================================
  var vq = '';
  var vqPageSt = { page: 1, pages: 1 };

  RENDER.valveEntry = function (pane) {
    paneShell(pane, {
      left: '<input class="inp" id="cVq" placeholder="🔍 搜索阀门位号 / 序列号 / 录入人" style="width:240px" value="' + esc(vq) + '">' +
            '<button class="mini solid" id="cVqAdd">➕ 添加</button>' +
            '<button class="mini" id="cVqImport">📤 导入</button>',
      right: statHtml('valves') +
             '<button class="mini" id="cVqRefresh">🔄 刷新</button>' +
             '<button class="mini" id="cVqExport">📥 导出</button>'
    });
    function rowsAll() {
      return Object.keys(APP.valves || {}).map(function (tag) { return APP.valves[tag]; });
    }
    function draw() {
      if (!alive("valveEntry")) return;
      var rows = rowsAll().slice().sort(function (a, b) {
        return String(b.updateTime || '').localeCompare(String(a.updateTime || ''));
      });
      var q = vq.toUpperCase();
      if (q) {
        rows = rows.filter(function (r) {
          return [r.valveTag, r.weldNo1, r.weldNo2, r.serialNo, r.user].join(' ').toUpperCase().indexOf(q) !== -1;
        });
      }
      pane._rows = rows;
      var pg = paginate.call(vqPageSt, rows);
      vqPageSt.pages = pg.pages;
      var cols = [
        { label: '#', get: function (r, i) { return (vqPageSt.page - 1) * PAGE + i + 1; }, w: '44px', num: true },
        { label: '阀门位号', get: function (r) { return r.valveTag; }, mono: true, w: '140px' },
        { label: '焊口号1', get: function (r) { return r.weldNo1 || '—'; }, w: '80px' },
        { label: '焊口号2', get: function (r) { return r.weldNo2 || '—'; }, w: '80px' },
        { label: '序列号', get: function (r) { return r.serialNo || '—'; } },
        { label: '录入人', get: function (r) { return r.user; },
          html: function (r) {
            return r.user ? '<span style="color:#1a56c4;font-weight:600">👤 ' + esc(r.user) + '</span>' : '<span style="color:#9ca3af">未记录</span>';
          }, w: '110px' },
        { label: '更新时间', get: function (r) { return r.updateTime || '—'; }, w: '140px' },
        {
          label: '操作', w: '92px', get: function (r) { return r.valveTag; },
          html: function (r) {
            return '<button class="mini" data-vl-edit="' + esc(r.valveTag) + '">✏️ 修改</button> ' +
                   '<button class="mini danger" data-vl-del="' + esc(r.valveTag) + '">🗑️</button>';
          }
        }
      ];
      el('cGrid').innerHTML = table(cols, pg.slice);
      var pslotV = el('cPagerSlot'); if (pslotV) pslotV.innerHTML = pager(pg.pages, vqPageSt.page);
      setCount('✅ 共 ' + pg.total + ' 条阀门录入');
    }
    if (Object.keys(APP.valves || {}).length) draw();
    APP.refreshLive().then(function () { if (alive('valveEntry')) draw(); });
    bindPager(pane, vqPageSt, draw);
    el('cVq').addEventListener('input', function () { vq = this.value.trim(); vqPageSt.page = 1; draw(); });
    el('cVqRefresh').addEventListener('click', function () {
      this.disabled = true;
      APP.refreshLive().then(function () { draw(); APP.toast('已刷新', 'ok'); });
    });
    el('cVqExport').addEventListener('click', function () {
      var rows = [];
      (pane._rows || []).forEach(function (r, i) {
        rows.push([i + 1, r.valveTag, r.weldNo1 || '', r.weldNo2 || '', r.serialNo || '', r.user || '', r.updateTime || '']);
      });
      xlsxExport(['序号', '阀门位号', '焊口号1', '焊口号2', '阀门序列号', '录入人', '更新时间'], rows, '阀门动态库_' + new Date().toISOString().slice(0, 10) + '.xlsx');
    });
    el('cVqAdd').addEventListener('click', function () {
      var body = document.createElement('div');
      body.innerHTML =
        '<div class="form-row"><label>阀门位号 *</label><input class="inp" id="avTag"></div>' +
        '<div class="form-row"><label>焊口号1</label><input class="inp" id="avW1"></div>' +
        '<div class="form-row"><label>焊口号2</label><input class="inp" id="avW2"></div>' +
        '<div class="form-row"><label>阀门序列号</label><input class="inp" id="avSerial"></div>';
      var m = APP.modal({
        title: '➕ 添加阀门录入', narrow: true, body: body,
        foot: [
          { label: '取消', onClick: function (c) { c(); } },
          { label: '保存', cls: 'solid', onClick: function (c) {
              var t2 = m.root.querySelector('#avTag').value.trim();
              var w1 = m.root.querySelector('#avW1').value.trim();
              var w2 = m.root.querySelector('#avW2').value.trim();
              var sn = m.root.querySelector('#avSerial').value.trim();
              if (!t2) { APP.toast('阀门位号不能为空', 'err'); return; }
              if (!w1 && !w2 && !sn) { APP.toast('至少填写一项', 'err'); return; }
              APP.saveValve({ valveTag: t2, weldNo1: w1, weldNo2: w2, serialNo: sn }).then(function (r) {
                if (r && r.success) {
                  c();
                  logOp('阀门录入', '新增', t2, sn || w1 || '');
                  APP.refreshLive().then(function () { draw(); APP.toast('✅ 添加成功', 'ok'); });
                } else APP.toast('保存失败：' + ((r && r.message) || '接口异常'), 'err');
              });
            } }
        ]
      });
    });
    el('cVqImport').addEventListener('click', function () {
      var body = document.createElement('div');
      body.innerHTML = '<div class="hint" style="margin-bottom:8px">每行一条：阀门位号,焊口号1,焊口号2,序列号（可只填前两列）</div>' +
        '<textarea class="inp" id="vImp" style="width:100%;min-height:170px" placeholder="552-GV-0147,S09,,B24040030-92-261"></textarea>';
      var m = APP.modal({
        title: '📤 批量导入阀门录入', wide: true, body: body,
        foot: [
          { label: '取消', onClick: function (c) { c(); } },
          { label: '开始导入', cls: 'solid', onClick: function (c) {
              var txt = m.root.querySelector('#vImp').value || '';
              var items = [];
              txt.split(/\r?\n/).filter(function (l) { return l.trim(); }).forEach(function (line) {
                var p = line.split(',');
                if (p.length >= 2 || (p[0] && p[0].trim())) items.push({
                  valveTag: (p[0] || '').trim(),
                  weldNo1: p[1] ? p[1].trim() : '',
                  weldNo2: p[2] ? p[2].trim() : '',
                  serialNo: p[3] ? p[3].trim() : ''
                });
              });
              items = items.filter(function (x) { return x.valveTag; });
              if (!items.length) { APP.toast('没有有效数据', 'err'); return; }
              APP.confirm('确认导入 ' + items.length + ' 条阀门录入？', '导入').then(function (ok) {
                if (!ok) return;
                c();
                var BATCH = 20, DELAY = 1000, success = 0, failed = 0, index = 0;
                function nextBatch() {
                  if (index >= items.length) {
                    APP.toast('✅ 完成：成功 ' + success + '，失败 ' + failed, failed ? 'err' : 'ok');
                    APP.refreshLive().then(draw);
                    return;
                  }
                  var batch = items.slice(index, index + BATCH);
                  var chain = Promise.resolve();
                  batch.forEach(function (it) {
                    chain = chain.then(function () {
                      return APP.saveValve(it).then(function (r) {
                        if (r && r.success) { success++; logOp('阀门录入', '新增', it.valveTag, it.serialNo || it.weldNo1 || ''); }
                        else failed++;
                      });
                    });
                  });
                  chain.then(function () {
                    index += BATCH;
                    setCount('📤 已导入 ' + Math.min(index, items.length) + ' / ' + items.length);
                    setTimeout(nextBatch, DELAY);
                  });
                }
                nextBatch();
              });
            } }
        ]
      });
    });
    el('cGrid').addEventListener('click', function (e) {
      var ed = e.target.closest ? e.target.closest('[data-vl-edit]') : null;
      var del = e.target.closest ? e.target.closest('[data-vl-del]') : null;
      if (ed) {
        var tag = ed.getAttribute('data-vl-edit');
        var r0 = (pane._rows || []).filter(function (x) { return x.valveTag === tag; })[0] || {};
        var body = document.createElement('div');
        body.innerHTML =
          '<div class="hint" style="margin-bottom:6px">阀门位号：' + esc(tag) + '</div>' +
          '<div class="hint" style="margin-bottom:8px">原录入人：<b style="color:#1a56c4">' + esc(r0.user || '（未记录）') + '</b>（修改后保留）</div>' +
          '<div class="form-row"><label>焊口号1</label><input class="inp" id="evW1" value="' + esc(r0.weldNo1 || '') + '"></div>' +
          '<div class="form-row"><label>焊口号2</label><input class="inp" id="evW2" value="' + esc(r0.weldNo2 || '') + '"></div>' +
          '<div class="form-row"><label>阀门序列号</label><input class="inp" id="evSerial" value="' + esc(r0.serialNo || '') + '"></div>';
        var m = APP.modal({
          title: '✏️ 修改阀门录入（保留原录入人）', narrow: true, body: body,
          foot: [
            { label: '取消', onClick: function (c) { c(); } },
            { label: '保存', cls: 'solid', onClick: function (c) {
                var w1 = m.root.querySelector('#evW1').value.trim();
                var w2 = m.root.querySelector('#evW2').value.trim();
                var sn = m.root.querySelector('#evSerial').value.trim();
                if (!w1 && !w2 && !sn) { APP.toast('请至少填写一项', 'err'); return; }
                APP.post('kv?action=save-valve', {
                  valveTag: tag, weldNo1: w1, weldNo2: w2, serialNo: sn,
                  user: r0.user || '', timestamp: nowText()
                }).then(function (r) {
                  if (r && r.success) {
                    c(); logOp('阀门录入', '修改', tag, sn || w1);
                    APP.refreshLive().then(function () { draw(); APP.toast('✅ 修改成功', 'ok'); });
                  } else APP.toast('修改失败：' + ((r && r.message) || ''), 'err');
                });
              } }
          ]
        });
      } else if (del) {
        var tag2 = del.getAttribute('data-vl-del');
        APP.confirm('确认删除该阀门所有录入？\n' + tag2, '删除').then(function (ok) {
          if (!ok) return;
          APP.deleteValve(tag2).then(function (r) {
            if (r && r.success) {
              logOp('阀门录入', '删除', tag2, '');
              APP.refreshLive().then(function () { draw(); APP.toast('✅ 已删除', 'ok'); });
            } else APP.toast('删除失败', 'err');
          });
        });
      }
    });
  };

  // ==================================================================
  //  阀门数据（data2 + 动态合并，⏳待导出/✅已同步，生成 data2.json / 清空）
  // ==================================================================
  var vdQ = '';
  var vdPageSt = { page: 1, pages: 1 };

  RENDER.valves = function (pane) {
    paneShell(pane, {
      left: '<input class="inp" id="cVdQ" placeholder="🔍 搜索阀门位号 / 管线号 / 序列号" style="width:240px" value="' + esc(vdQ) + '">',
      right: statHtml('d2') +
             '<button class="mini" id="cVdRefresh">🔄 刷新</button>' +
             '<button class="mini purple" id="cVdGen">📦 生成 data2.json 到仓库</button>' +
             '<button class="mini" id="cVdExport">📥 导出</button>' +
             '<button class="mini danger" id="cVdClear">🗑️ 清空</button>'
    });
    function buildRows() {
      var staticMap = APP._files['data2.json'] || {};
      var upstashMap = APP.valves || {};
      var out = [];
      Object.keys(staticMap).forEach(function (tag) {
        var base = staticMap[tag] || {};
        var up = upstashMap[tag];
        out.push({
          valveTag: tag, lineNo: base.lineNo || '', valveName: base.valveName || '',
          weldNo1: up ? (up.weldNo1 || '') : (base.weldNo1 || ''),
          weldNo2: up ? (up.weldNo2 || '') : (base.weldNo2 || ''),
          serialNo: up ? (up.serialNo || '') : (base.serialNo || ''),
          user: up ? (up.user || '') : (base.user || ''),
          updateTime: up ? (up.updateTime || '') : '',
          hasPending: !!up
        });
      });
      Object.keys(upstashMap).forEach(function (tag) {
        if (!staticMap[tag]) {
          var up = upstashMap[tag];
          out.push({
            valveTag: tag, lineNo: '', valveName: '',
            weldNo1: up.weldNo1 || '', weldNo2: up.weldNo2 || '', serialNo: up.serialNo || '',
            user: up.user || '', updateTime: up.updateTime || '', hasPending: true
          });
        }
      });
      out.sort(function (a, b) { return a.hasPending === b.hasPending ? 0 : (a.hasPending ? -1 : 1); });
      return out;
    }
    function draw() {
      if (!alive("valves")) return;
      var rows = buildRows();
      var q = vdQ.toUpperCase();
      if (q) {
        rows = rows.filter(function (r) {
          return [r.valveTag, r.lineNo, r.valveName, r.serialNo, r.user].join(' ').toUpperCase().indexOf(q) !== -1;
        });
      }
      pane._rows = rows;
      var pg = paginate.call(vdPageSt, rows);
      vdPageSt.pages = pg.pages;
      var cols = [
        { label: '#', get: function (r, i) { return (vdPageSt.page - 1) * PAGE + i + 1; }, w: '44px', num: true },
        { label: '阀门位号', get: function (r) { return r.valveTag; }, mono: true, w: '130px' },
        { label: '管线号', get: function (r) { return r.lineNo || '—'; }, mono: true, w: '110px' },
        { label: '阀门名称', get: function (r) { return r.valveName || '—'; }, w: '90px' },
        { label: '焊口号1', get: function (r) { return r.weldNo1 || '—'; }, w: '70px' },
        { label: '焊口号2', get: function (r) { return r.weldNo2 || '—'; }, w: '70px' },
        { label: '序列号', get: function (r) { return r.serialNo || '—'; } },
        { label: '录入人', get: function (r) { return r.user; },
          html: function (r) {
            return r.user ? '<span style="color:#1a56c4;font-weight:600">👤 ' + esc(r.user) + '</span>' : '<span style="color:#9ca3af">未记录</span>';
          }, w: '100px' },
        {
          label: '状态', w: '84px', get: function (r) { return r.hasPending; },
          html: function (r) {
            return r.hasPending
              ? '<span class="chip warn">⏳ 待导出</span>'
              : '<span class="chip ok">✅ 已同步</span>';
          }
        }
      ];
      el('cGrid').innerHTML = table(cols, pg.slice);
      var pslotVd = el('cPagerSlot'); if (pslotVd) pslotVd.innerHTML = pager(pg.pages, vdPageSt.page);
      var pend = rows.filter(function (v) { return v.hasPending; }).length;
      setCount('✅ 已加载 ' + pg.total + ' 条（待导出 ' + pend + ' 条）');
    }
    // 秒开：有缓存先立即画一帧；动态库网络与本地仓库文件并行刷新，完成后重画
    if (APP._files['data2.json']) draw();
    Promise.all([APP.refreshLive(), APP.repoFile('data2.json')]).then(function () { if (alive('valves')) draw(); });
    bindPager(pane, vdPageSt, draw);
    el('cVdQ').addEventListener('input', function () { vdQ = this.value.trim(); vdPageSt.page = 1; draw(); });
    el('cVdRefresh').addEventListener('click', function () {
      this.disabled = true;
      var btn = this;
      Promise.all([APP.refreshLive(), APP.repoFile('data2.json')]).then(function () {
        btn.disabled = false; draw(); APP.toast('已刷新', 'ok');
      });
    });
    el('cVdExport').addEventListener('click', function () {
      var rows = [];
      (pane._rows || []).forEach(function (r, i) {
        rows.push([i + 1, r.valveTag, r.lineNo, r.valveName, r.weldNo1, r.weldNo2, r.serialNo, r.user || '', APP.timeFull(r.updateTime), r.hasPending ? '待导出' : '已同步']);
      });
      xlsxExport(['序号', '阀门位号', '管线号', '阀门名称', '焊口号1', '焊口号2', '序列号', '录入人', '时间', '状态'], rows, '阀门数据_' + new Date().toISOString().slice(0, 10) + '.xlsx');
    });
    el('cVdGen').addEventListener('click', function () {
      var b = this; b.disabled = true;
      APP.refreshLive().then(function () { return APP.repoFile('data2.json'); }).then(function (staticMap) {
        var newMap = JSON.parse(JSON.stringify(staticMap || {}));
        var updated = 0, added = 0;
        Object.keys(APP.valves || {}).forEach(function (tag) {
          var item = APP.valves[tag];
          if (!tag) return;
          if (newMap[tag]) {
            newMap[tag].weldNo1 = item.weldNo1 || newMap[tag].weldNo1 || '';
            newMap[tag].weldNo2 = item.weldNo2 || newMap[tag].weldNo2 || '';
            newMap[tag].serialNo = item.serialNo || newMap[tag].serialNo || '';
            newMap[tag].user = item.user || newMap[tag].user || '';
            updated++;
          } else {
            newMap[tag] = {
              subItem: '', lineNo: '', valveName: '', valveTag: tag,
              valveId: '', diameter: '', pressure: '',
              weldNo1: item.weldNo1 || '', weldNo2: item.weldNo2 || '', serialNo: item.serialNo || '',
              user: item.user || ''
            };
            added++;
          }
        });
        return APP.confirm('生成并【覆盖源仓库】的 data2.json？\n\n更新 ' + updated + ' 条，新增 ' + added + ' 条。\n原文件会自动备份到 dist/backup/。', '写入').then(function (ok) {
          if (!ok) { b.disabled = false; return; }
          APP.local('write-json', { file: 'data2.json', data: newMap }).then(function (r) {
            b.disabled = false;
            if (r && r.ok) {
              APP.toast('✅ 已覆盖源仓库 data2.json（更新 ' + updated + ' / 新增 ' + added + '）。记得点「☁️ 推送 Git」', 'ok');
              APP.repoFile('data2.json').then(function () { draw(); });
            } else APP.toast('写入失败：' + ((r && r.error) || ''), 'err');
          });
        });
      }).catch(function (e) { b.disabled = false; APP.toast('失败：' + e.message, 'err'); });
    });
    el('cVdClear').addEventListener('click', function () {
      APP.confirm('⚠️ 确认清空动态库所有阀门录入？', '继续').then(function (ok) {
        if (!ok) return;
        APP.confirm('⚠️⚠️ 再次确认？', '清空').then(function (ok2) {
          if (!ok2) return;
          APP.api('kv?action=delete-valve&all=1', { method: 'DELETE' }).then(function (r) {
            if (r && r.success) {
              APP.toast('✅ ' + (r.message || '已清空'), 'ok');
              APP.refreshLive().then(function () { return APP.repoFile('data2.json'); }).then(draw);
            } else APP.toast('清空失败', 'err');
          });
        });
      });
    });
  };

  // ==================================================================
  //  委托单管理（静态库 commission.json + 动态库点口状态）
  // ==================================================================
  var COM_FIELDS = ['队伍', '区域', '图纸号', '图纸页码', '管线号', '焊口号', '直径', '焊工号',
    'VT委托编号', 'RT委托编号（旧）', 'RT委托编号（新）', '日期', 'RT状态', 'VT状态'];
  // 桌面 RT委托.xlsx 实际列名 -> 标准委托字段（兼容多种表头）
  var COM_ALIAS = {
    '队伍': ['队伍'],
    '区域': ['区域', '区域号', '工区号'],
    '图纸号': ['图纸号'],
    '图纸页码': ['图纸页码', '页码'],
    '管线号': ['管线号'],
    '焊口号': ['焊口号', '焊缝编号'],
    '直径': ['直径', '外径1'],
    '焊工号': ['焊工号', '焊工号根层'],
    '日期': ['日期', '焊接时间', '焊接日期'],
    'RT状态': ['RT状态', '状态'],
    'VT状态': ['VT状态'],
    'VT委托编号': ['VT委托编号'],
    'RT委托编号（旧）': ['RT委托编号（旧）'],
    'RT委托编号（新）': ['RT委托编号（新）']
  };
  var COM_REQUIRED = ['图纸号', '管线号', '焊口号'];  // 必须命中的列
  // Excel 里"检测时间"等额外列也保留进记录
  var COM_EXTRA = ['检测时间'];
  var COM_DOT_COLS = ['点口状态', '点口日期', '点口操作人', '点口来源'];
  var COM_REPAIR_COLS = ['返修状态', '返修日期', '返修历史'];
  var comQ = '';
  var comDate = '';
  var comFilter = '';
  var comRepairFilter = '';
  var comPage = 1;
  var comLib = null;            // 静态库原文
  var comLive = {};             // 动态库点口 { id: {状态,日期,user} }
  var comRepair = {};           // 动态库返修 { id: {状态,日期,user,历史} }
  var comDirty = false;

  function comId(r) {
    return r.id || [r['图纸号'], r['管线号'], r['焊口号'], r['直径'], r['焊工号'], r['日期']].join('|');
  }
  // 稳定业务键：图纸号|管线号|焊口号。桌面静态库、手机静态库、云端 notes 的 id 段数/字段值
  // 因版本不同可能不一致，但这三段始终相同，用它兜底匹配动态库记录。
  function comBizKey(x) {
    if (x && typeof x === 'object') {
      return [x['图纸号'], x['管线号'], x['焊口号']].join('|');
    }
    return String(x || '').split('|').slice(0, 3).join('|');
  }
  function comKvHit(map, id, r, preferKey) {
    if (!map) return null;
    // preferKey: 'repair' 优先带返修状态的记录，'dot' 优先带点口的，避免同键多条时命中空记录
    function useful(v) {
      if (!v || typeof v !== 'object') return false;
      if (preferKey === 'repair') return !!(v['返修状态'] || v['返修人'] || v['状态']);
      // 手机端点口写英文 status/date/user（app-auth.js），桌面/旧库写中文状态/日期；两边都认
      if (preferKey === 'dot') return !!(v['状态'] || v['点口状态'] || v.status || v['日期'] || v['点口日期'] || v.date);
      return true;
    }
    if (map[id] && useful(map[id])) return { key: id, val: map[id] };
    var bk = comBizKey(r || id);
    if (!bk || bk === '||') return map[id] ? { key: id, val: map[id] } : null;
    var fallback = map[id] ? { key: id, val: map[id] } : null;
    for (var k in map) {
      if (comBizKey(k) !== bk) continue;
      if (useful(map[k])) return { key: k, val: map[k] };
      if (!fallback) fallback = { key: k, val: map[k] };
    }
    return fallback;
  }
  function comDotOf(r) {
    var id = comId(r);
    var hit = comKvHit(comLive, id, r, 'dot'), live = hit && hit.val;
    // 兼容三套字段：桌面中文 状态/日期、手机英文 status/date、静态库 点口状态/点口日期
    if (live && (live['状态'] || live['点口状态'] || live.status)) {
      return { s: live['状态'] || live['点口状态'] || live.status,
               d: live['日期'] || live['点口日期'] || live.date || '',
               u: live.user || live['点口操作人'] || '', src: '动态库' };
    }
    var s = r['点口状态'] || '';
    if (s && s !== '未点') return { s: s, d: r['点口日期'] || '', u: r['点口操作人'] || '', src: '静态库' };
    return { s: '', d: '', u: '', src: '' };
  }
  function comNeedRepair(r) {
    var rt = String(r['RT状态'] || '');
    return !!rt && rt !== '合格';
  }
  function comRepairHist(o) {
    var keys = ['历史', 'history', '返修历史'];
    for (var i = 0; i < keys.length; i++) {
      var h = o && o[keys[i]];
      if (Array.isArray(h) && h.length) return h;
    }
    return [];
  }
  function comRepairHistText(h) {
    if (typeof h === 'string') return h;
    if (!h) return '';
    var st = h['状态'] || h.status || '';
    var d = h['日期'] || h.date || '';
    var u = h.user || h['操作人'] || '';
    return st + (d ? ' ' + d : '') + (u ? ' · ' + u : '');
  }
  function comRepairOf(r) {
    var id = comId(r);
    var vHit = comKvHit(comRepair, id, r, 'repair'), v = vHit && vHit.val;
    if (v && (v['状态'] || v['返修状态'])) {
      var h = comRepairHist(v);
      if (!h.length) h = comRepairHist(r);
      return { s: v['状态'] || v['返修状态'], d: v['日期'] || v['返修日期'] || '',
               u: v.user || v['返修人'] || '', h: h, src: '动态库' };
    }
    // 手机端把返修写在 kv:com:（save-commission → comLive），字段是中文键
    // 返修状态/返修人/返修日期；id 段数与桌面不一致，用业务键兜底匹配。
    var mHit = comKvHit(comLive, id, r, 'repair'), m = mHit && mHit.val;
    if (m && (m['返修状态'] || m['返修人'])) {
      var mh = comRepairHist(m);
      if (!mh.length) mh = comRepairHist(r);
      return { s: m['返修状态'] || '已返修', d: m['返修日期'] || '',
               u: m['返修人'] || m.user || '', h: mh, src: '手机' };
    }
    var s = r['返修状态'] || '';
    if (s) return { s: s, d: r['返修日期'] || '', u: r['返修操作人'] || '', h: comRepairHist(r), src: '静态库' };
    if (comNeedRepair(r)) return { s: '未返修', d: '', u: '', h: [], src: '' };
    return { s: '', d: '', u: '', h: [], src: '' };
  }
  function comItems() { return (comLib && Array.isArray(comLib.items)) ? comLib.items : []; }
  function comVisible() {
    var q = comQ.toUpperCase();
    return comItems().filter(function (r) {
      if (comDate && String(r['日期'] || '') !== comDate) return false;
      var dot = comDotOf(r).s;
      if (comFilter === '已点' && dot !== '已点') return false;
      if (comFilter === '未点' && dot === '已点') return false;
      if (comRepairFilter && comRepairOf(r).s !== comRepairFilter) return false;
      if (!q) return true;
      return COM_FIELDS.concat(COM_EXTRA).some(function (f) { return String(r[f] || '').toUpperCase().indexOf(q) !== -1; });
    });
  }
  function comDates() {
    var set = {};
    comItems().forEach(function (r) { if (r['日期']) set[r['日期']] = 1; });
    return Object.keys(set).sort().reverse();
  }

  RENDER.commission = function (pane) {
    paneShell(pane, {
      left: '<input class="inp" id="cComQ" placeholder="🔍 图纸号 / 管线号 / 焊口号 / 焊工号" style="width:230px" value="' + esc(comQ) + '">' +
            '<select class="inp" id="cComDate"><option value="">全部日期</option>' +
            comDates().map(function (d) { return '<option value="' + esc(d) + '"' + (comDate === d ? ' selected' : '') + '>' + esc(d) + '</option>'; }).join('') + '</select>' +
            '<select class="inp" id="cComFilter"><option value="">全部点口</option><option value="已点"' + (comFilter === '已点' ? ' selected' : '') + '>已点</option><option value="未点"' + (comFilter === '未点' ? ' selected' : '') + '>未点</option></select>' +
            '<select class="inp" id="cComRepairFilter"><option value="">全部返修</option>' + ['未返修', '已返修', '返修已点'].map(function (v) {
              return '<option value="' + v + '"' + (comRepairFilter === v ? ' selected' : '') + '>' + v + '</option>';
            }).join('') + '</select>',
      right: '<button class="mini solid" id="cComImport">📂 读取桌面表格</button>' +
             '<button class="mini" id="cComRefresh">🔄 刷新</button>' +
             '<button class="mini" id="cComExportUnrepair">📤 导出未返修</button>' +
             '<button class="mini solid" id="cComSave">🔀 更新委托（落盘）</button>' +
             '<button class="mini" id="cComMerge">📦 合并到静态库</button>' +
             '<button class="mini danger" id="cComClear">🗑 清除动态库</button>' +
             '<button class="mini danger" id="cComAdd">➕ 新增行</button>'
    });

    function draw() {
      if (!alive('commission')) return;
      var all = comItems();
      var list = comVisible();
      var paged = list.slice((comPage - 1) * PAGE, comPage * PAGE);
      var pages = Math.max(1, Math.ceil(list.length / PAGE));
      if (comPage > pages) comPage = pages;
      var dots = all.filter(function (r) { return comDotOf(r).s === '已点'; }).length;
      var pending = all.filter(function (r) { return comNeedRepair(r); }).length;
      el('cCount').textContent = '📋 ' + all.length + ' 份委托 · 已点 ' + dots + ' / 未点 ' + (all.length - dots) +
        ' · 待返修 ' + pending + (comDirty ? ' · ⚠️有改动未保存' : '');
      var cols = [
        { label: '序号', w: '46px', get: function (r, i) { return String((comPage - 1) * PAGE + i + 1); } },
        { label: '图纸号', w: '200px', key: '图纸号' },
        { label: '页码', w: '52px', key: '图纸页码' },
        { label: '管线号', w: '120px', key: '管线号' },
        { label: '焊口号', w: '62px', key: '焊口号' },
        { label: '直径', w: '56px', key: '直径' },
        { label: '焊工号', w: '62px', key: '焊工号' },
        { label: '日期', w: '84px', key: '日期' },
        { label: 'RT状态', w: '84px', key: 'RT状态' },
        { label: '检测时间', w: '92px', key: '检测时间' },
        { label: '点口状态', w: '78px', get: function (r) { return comDotOf(r).s || '未点'; } },
        { label: '点口日期', w: '84px', get: function (r) { return comDotOf(r).d; } },
        { label: '点口人', w: '72px', get: function (r) { return comDotOf(r).u; } },
        { label: '返修状态', w: '78px', get: function (r) { return comRepairOf(r).s || '—'; } },
        { label: '返修日期', w: '84px', get: function (r) { return comRepairOf(r).d; } },
        { label: '返修人', w: '72px', get: function (r) { return comRepairOf(r).u; } },
        { label: '返修历史', w: '200px', get: function (r) { return comRepairOf(r).h.map(comRepairHistText).join(' → '); } },
        { label: '来源', w: '60px', get: function (r) { return comDotOf(r).src; } },
        { label: '操作', w: '190px', html: function (r, v) { return v; }, get: function (r) {
          var d = comDotOf(r), rp = comRepairOf(r), id = esc(comId(r));
          var h = d.src === '动态库'
            ? '<button class="mini" data-com-dot="' + id + '">改点口</button> <button class="mini danger" data-com-undo="' + id + '">撤销</button>'
            : '<button class="mini" data-com-dot="' + id + '">改点口</button> <button class="mini" data-com-edit="' + id + '">✏️</button>';
          if (rp.src === '动态库' || rp.src === '手机') h += ' <button class="mini danger" data-com-rundo="' + id + '">↩撤销返修</button>';
          return h;
        } }
      ];
      var rows = paged.map(function (r) {
        var o = {}; Object.keys(r).forEach(function (k) { o[k] = r[k]; });
        return o;
      });
      el('cGrid').innerHTML = table(cols, rows) || '<div class="hint" style="padding:20px;text-align:center">没有符合条件的委托</div>';
      var pager = el('cPagerSlot');
      if (pager) pager.innerHTML = '<button class="mini" id="cComPrev"' + (comPage <= 1 ? ' disabled' : '') + '>上一页</button>' +
        '<span style="margin:0 6px">' + comPage + ' / ' + pages + '</span>' +
        '<button class="mini" id="cComNext"' + (comPage >= pages ? ' disabled' : '') + '>下一页</button>';
      var pv = el('cComPrev'), nx = el('cComNext');
      if (pv) pv.onclick = function () { comPage--; draw(); };
      if (nx) nx.onclick = function () { comPage++; draw(); };
      el('cGrid').onclick = function (e) {
        var b = e.target.closest ? e.target.closest('button') : null;
        if (!b) return;
        var dot = b.getAttribute('data-com-dot'), undo = b.getAttribute('data-com-undo'), edit = b.getAttribute('data-com-edit'), rundo = b.getAttribute('data-com-rundo');
        if (dot) comDotDialog(dot);
        else if (undo) comUndoDot(undo);
        else if (rundo) comUndoRepair(rundo);
        else if (edit) comEditDialog(edit);
      };
    }

    function load() {
      Promise.all([
        APP.repoFile('commission.json').catch(function () { return null; }),
        APP.api('kv?action=get-commission').catch(function () { return null; }),
        APP.api('kv?action=get-repair').catch(function () { return null; })
      ]).then(function (res) {
        comLib = res[0] || { version: 1, items: [] };
        if (!Array.isArray(comLib.items)) comLib.items = [];
        // 兼容两种返回：新版 {success,data} / 旧版裸对象 {id:{...}}。
        // bridge.py 的 get-commission / get-repair 返回的就是裸对象，之前按 {success,data}
        // 解析会整包丢掉，导致桌面看不到手机在 kv:com: 标的返修和动态库点口。
        function _asKvMap(x) {
          if (!x || typeof x !== 'object') return {};
          var m = (x.success && x.data) ? x.data : (x.data || x);
          if (!m || typeof m !== 'object') return {};
          if ('success' in m) delete m.success;
          if ('data' in m) delete m.data;
          if ('error' in m) delete m.error;
          return m;
        }
        comLive = _asKvMap(res[1]);
        comRepair = _asKvMap(res[2]);
        comDirty = false;
        draw();
        var dsel = el('cComDate');
        if (dsel) {
          var current = dsel.value;
          dsel.innerHTML = '<option value="">全部日期</option>' + comDates().map(function (d) {
            return '<option value="' + esc(d) + '"' + (current === d ? ' selected' : '') + '>' + esc(d) + '</option>';
          }).join('');
          if (current) dsel.value = current;
        }
      });
    }

    // 从固定路径桌面 Excel（D:\桌面\RT委托.xlsx）读取并同步到 commission.json
    function comImportExcel() {
      var btn = el('cComImport');
      if (!window.desktop || !desktop.commissionReadExcel) { APP.toast('当前环境不支持读取桌面表格', 'err'); return; }
      btn.disabled = true;
      desktop.commissionReadExcel().then(function (res) {
        if (!res || !res.ok) { btn.disabled = false; APP.toast('读取桌面表格失败：' + ((res && res.error) || '文件不存在'), 'err'); return; }
        // 优先用后端 openpyxl 解析好的 rows；无 rows 时退回前端 XLSX 解析 base64
        var aoa = (res.rows && res.rows.length) ? res.rows : null;
        if (!aoa) {
          if (typeof XLSX === 'undefined') { btn.disabled = false; APP.toast('xlsx 库未加载', 'err'); return; }
          try { var wb = XLSX.read(res.data, { type: 'base64' }); var ws = wb.Sheets[wb.SheetNames[0]];
            aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false }); }
          catch (e) { btn.disabled = false; APP.toast('解析 Excel 失败：' + e.message, 'err'); return; }
        }
        if (!aoa.length) { btn.disabled = false; APP.toast('Excel 是空的', 'err'); return; }
        var head = aoa[0].map(function (h) { return String(h == null ? '' : h).trim(); });
        // 按别名匹配列（表头首列为空时视为队伍）
        var colOf = {};
        Object.keys(COM_ALIAS).forEach(function (f) {
          var names = COM_ALIAS[f], ci = -1;
          for (var a = 0; a < names.length && ci < 0; a++) {
            for (var i = 0; i < head.length; i++) {
              if (head[i] === names[a] || (names[a] === '队伍' && i === 0 && !head[i])) { ci = i; break; }
            }
          }
          colOf[f] = ci;
        });
        // 额外列（检测时间等）
        COM_EXTRA.forEach(function (f) {
          var ci = -1; for (var i = 0; i < head.length; i++) { if (head[i] === f) { ci = i; break; } }
          colOf[f] = ci;
        });
        var missing = COM_REQUIRED.filter(function (f) { return colOf[f] < 0; });
        if (missing.length) { btn.disabled = false; APP.toast('Excel 缺关键列：' + missing.join('、'), 'err'); return; }
        var seen = {}, exItems = [];
        for (var ri = 1; ri < aoa.length; ri++) {
          var row = aoa[ri] || [], obj = {}, any = false;
          COM_FIELDS.concat(COM_EXTRA).forEach(function (f) {
            var v = colOf[f] < 0 ? '' : xlsxCellText(row[colOf[f]]);
            obj[f] = v; if (v) any = true;
          });
          if (!any) continue;
          var base = [obj['图纸号'], obj['管线号'], obj['焊口号'], obj['直径'], obj['焊工号'], obj['日期']].join('|');
          seen[base] = (seen[base] || 0) + 1;
          obj.id = base + (seen[base] > 1 ? '#' + seen[base] : '');
          exItems.push(obj);
        }
        if (!exItems.length) { btn.disabled = false; APP.toast('Excel 里没有有效委托行', 'err'); return; }
        // 合并：Excel 为准；点口状态三字段保留静态库现值；Excel 里没有的同步删除
        var old = comItems(), oldById = {};
        old.forEach(function (r) { oldById[comId(r)] = r; });
        var merged = exItems.map(function (x) {
          var o = oldById[x.id], c = {};
          Object.keys(o || {}).forEach(function (k) { c[k] = o[k]; });
          COM_FIELDS.concat(COM_EXTRA).forEach(function (f) { c[f] = x[f]; });
          if (!o) c.id = x.id;
          return c;
        });
        var exIds = {}; merged.forEach(function (r) { exIds[comId(r)] = 1; });
        var removed = old.filter(function (r) { return !exIds[comId(r)]; }).length;
        var changed = merged.filter(function (r) {
          var o = oldById[comId(r)];
          if (!o) return true;
          return COM_FIELDS.concat(COM_EXTRA).some(function (f) { return String(o[f] || '') !== String(r[f] || ''); });
        }).length;
        btn.disabled = false;
        APP.confirm('桌面表格 ' + exItems.length + ' 份委托\n新增/更新 ' + changed + ' 份 · 同步删除 ' + removed + ' 份（Excel 里没有的）\n\n点口状态保留不动，确认写入 commission.json 落盘？', '同步').then(function (ok) {
          if (!ok) return;
          var b = el('cComImport'); if (b) b.disabled = true;
          comLib.items = merged;
          comLib.updatedAt = nowText();
          comLib.source = '桌面委托单管理（同步 ' + (res.path || '桌面/RT委托.xlsx') + '）';
          APP.local('write-json', { file: 'commission.json', data: comLib }).then(function (r) {
            if (b) b.disabled = false;
            if (!r || !r.ok) { APP.toast('写入失败：' + ((r && r.error) || ''), 'err'); return; }
            comDirty = false;
            APP.repoFile('commission.json');
            draw();
            APP.toast('✅ 已同步：' + changed + ' 份新增/更新 · ' + removed + ' 份删除，记得推送 Git', 'ok');
          });
        });
      }).catch(function (e) { btn.disabled = false; APP.toast('读取失败：' + e.message, 'err'); });
    }

    function comDotDialog(id) {
      var r = comItems().filter(function (x) { return comId(x) === id; })[0];
      if (!r) return;
      var d = comDotOf(r);
      APP.prompt({ title: '改点口状态', hint: '管线号 ' + (r['管线号'] || '') + ' · 焊口号 ' + (r['焊口号'] || '') +
        ' · 当前 ' + (d.s || '未点') + (d.d ? ' ' + d.d : '') + '\n输入 已点 或 未点，写入动态库', value: d.s || '未点' }).then(function (v) {
        if (!v) return;
        v = String(v).trim();
        if (v !== '已点' && v !== '未点') { APP.toast('只能填 已点 或 未点', 'err'); return; }
        var payload = { id: id, status: v, date: v === '已点' ? new Date().toISOString().slice(0, 10) : '', user: APP.user || '控制台' };
        APP.api('kv?action=save-commission', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
        }).then(function (j) {
          if (!j || !j.success) { APP.toast('写入失败：' + ((j && j.message) || '接口异常'), 'err'); return; }
          if (v === '未点') delete comLive[id];
          else comLive[id] = { '状态': v, '日期': payload.date, user: payload.user };
          APP.toast(v === '已点' ? '✅ 已点（写入动态库）' : '✅ 已撤销点口', 'ok');
          draw();
        });
      });
    }

    function comUndoDot(id) {
      APP.confirm('撤销这条动态库点口记录？（静态库来源的请直接改表格）', '撤销').then(function (ok) {
        if (!ok) return;
        APP.api('kv?action=delete-commission&id=' + encodeURIComponent(id), { method: 'DELETE' }).then(function (j) {
          if (!j || !j.success) { APP.toast('撤销失败', 'err'); return; }
          delete comLive[id];
          APP.toast('✅ 已撤销', 'ok');
          draw();
        });
      });
    }

    function comUndoRepair(id) {
      // 手机端返修写在 kv:com:（comLive），桌面动态库返修在 kv:repair:（comRepair），
      // 撤销要删对地方：手机来源清空 commission 记录的返修字段，桌面来源删 repair 记录。
      // 两端 id 段数不一致，用业务键拿匹配到的真实云端 key。
      var row = comItems().filter(function (x) { return comId(x) === id; })[0] || null;
      var mHit = comKvHit(comLive, id, row, 'repair'), rHit = comKvHit(comRepair, id, row, 'repair');
      var fromPhone = !!(mHit && mHit.val && (mHit.val['返修状态'] || mHit.val['返修人']));
      APP.confirm(fromPhone
        ? '撤销手机端标的这条返修？只清云端返修字段，静态库不动。'
        : '撤销 APP 端的这条返修记录？只删动态库记录，不写历史、不改日期，静态库不动。', '撤销返修').then(function (ok) {
        if (!ok) return;
        if (fromPhone) {
          var cloudKey = mHit.key;
          var payload = { id: cloudKey, key: cloudKey, '返修状态': '', '返修人': '', '返修日期': '' };
          APP.api('kv?action=save-commission', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
          }).then(function (j) {
            if (!j || !j.success) { APP.toast('撤销失败：' + ((j && j.message) || ''), 'err'); return; }
            if (comLive[cloudKey]) { comLive[cloudKey]['返修状态'] = ''; comLive[cloudKey]['返修人'] = ''; comLive[cloudKey]['返修日期'] = ''; }
            APP.toast('✅ 已撤销手机返修', 'ok');
            draw();
          });
          return;
        }
        var cloudKey2 = rHit ? rHit.key : id;
        APP.api('kv?action=delete-repair&id=' + encodeURIComponent(cloudKey2), { method: 'DELETE' }).then(function (j) {
          if (!j || !j.success) { APP.toast('撤销失败：' + ((j && j.message) || ''), 'err'); return; }
          delete comRepair[cloudKey2];
          APP.toast('✅ 已撤销返修', 'ok');
          draw();
        });
      });
    }

    function comEditDialog(id) {
      var idx = -1;
      comItems().forEach(function (r, i) { if (comId(r) === id) idx = i; });
      if (idx < 0) return;
      var r = comItems()[idx];
      var fields = COM_FIELDS.concat(COM_EXTRA).concat(['点口状态', '点口日期']);
      var defs = fields.map(function (f) { return r[f] == null ? '' : String(r[f]); });
      APP.prompt({ title: '✏️ 编辑委托', multiline: true, hint: '字段序号：\n' + fields.map(function (f, i) { return (i + 1) + '. ' + f + '：' + defs[i]; }).join('\n') +
        '\n\n输入「序号=新值」多行，q 取消', value: '' }).then(function (v) {
        if (!v || String(v).trim() === 'q') return;
        var lines = String(v).split(/\r?\n/), changed = 0;
        lines.forEach(function (line) {
          var m = String(line).match(/^\s*(\d+)\s*=\s*(.*)$/);
          if (!m) return;
          var i = parseInt(m[1], 10) - 1;
          if (i < 0 || i >= fields.length) return;
          r[fields[i]] = m[2].trim(); changed++;
        });
        if (!changed) { APP.toast('没有改动', 'err'); return; }
        comDirty = true; draw();
        APP.toast('已改 ' + changed + ' 项，记得点「🔄 更新委托」落盘', 'ok');
      });
    }

    el('cComQ').oninput = function () { comQ = this.value; comPage = 1; draw(); };
    el('cComDate').onchange = function () { comDate = this.value; comPage = 1; draw(); };
    el('cComFilter').onchange = function () { comFilter = this.value; comPage = 1; draw(); };
    el('cComRepairFilter').onchange = function () { comRepairFilter = this.value; comPage = 1; draw(); };
    el('cComRefresh').onclick = function () { comQ = ''; comDate = ''; comFilter = ''; comRepairFilter = ''; comPage = 1; load(); };
    el('cComExportUnrepair').onclick = function () {
      var rows = comItems().filter(function (r) { return comNeedRepair(r) && comRepairOf(r).s === '未返修'; });
      if (!rows.length) { APP.toast('没有未返修的委托', 'err'); return; }
      var headers = ['图纸号', '图纸页码', '管线号', '焊口号', '直径', '焊工号', '日期', 'RT状态', '返修状态', '返修人', '点口状态'];
      var data = rows.map(function (r) {
        var rp = comRepairOf(r), dot = comDotOf(r);
        return [r['图纸号'] || '', r['图纸页码'] || '', r['管线号'] || '', r['焊口号'] || '', r['直径'] || '',
          r['焊工号'] || '', r['日期'] || '', r['RT状态'] || '', rp.s || '', rp.u || '', dot.s || ''];
      });
      xlsxExport(headers, data, '未返修委托_' + localDate() + '.xlsx');
    };
    el('cComImport').onclick = comImportExcel;
    el('cComAdd').onclick = function () {
      var r = {};
      COM_FIELDS.concat(COM_EXTRA).forEach(function (f) { r[f] = ''; });
      r['日期'] = new Date().toISOString().slice(0, 10);
      r.id = 'NEW-' + Date.now();
      comItems().push(r);
      comDirty = true;
      APP.toast('已加一行（id=' + r.id + '），点「🔄 更新委托」落盘', 'ok');
      draw();
    };
    el('cComSave').onclick = function () {
      var b = this; b.disabled = true;
      if (!comLib) { b.disabled = false; return; }
      APP.confirm('把表格当前 ' + comItems().length + ' 份委托写入 commission.json 落盘？\n原文件自动备份到 dist/backup/。', '写入').then(function (ok) {
        if (!ok) { b.disabled = false; return; }
        comLib.updatedAt = nowText();
        comLib.source = '桌面委托单管理';
        APP.local('write-json', { file: 'commission.json', data: comLib }).then(function (r) {
          b.disabled = false;
          if (r && r.ok) { comDirty = false; draw(); APP.toast('✅ 已落盘 commission.json，记得点「☁️ 推送 Git」', 'ok'); APP.repoFile('commission.json'); }
          else APP.toast('写入失败：' + ((r && r.error) || ''), 'err');
        });
      });
    };
    el('cComMerge').onclick = function () {
      var b = this; b.disabled = true;
      var dotN = Object.keys(comLive).length, rpN = Object.keys(comRepair).length, updated = 0;
      if (!dotN && !rpN) { b.disabled = false; APP.toast('动态库没有可合并的记录', 'err'); return; }
      APP.confirm('把动态库 ' + dotN + ' 条点口 + ' + rpN + ' 条返修状态合并进 commission.json 落盘？\n\n动态库记录保留不删除，仍优先显示；需要清除请点「清除动态库」。', '合并').then(function (ok) {
        if (!ok) { b.disabled = false; return; }
        comItems().forEach(function (r) {
          var id = comId(r);
          var vHit = comKvHit(comLive, id, r, 'dot'), rpHit = comKvHit(comRepair, id, r, 'repair');
          var v = vHit && vHit.val, rp = rpHit && rpHit.val;
          if (v) {
            r['点口状态'] = v['状态'] || v['点口状态'] || v.status || '';
            r['点口日期'] = v['日期'] || v['点口日期'] || v.date || '';
            r['点口操作人'] = v.user || v['点口操作人'] || '';
          }
          if (rp) {
            r['返修状态'] = rp['状态'] || rp['返修状态'] || '';
            r['返修日期'] = rp['日期'] || rp['返修日期'] || '';
            r['返修操作人'] = rp.user || rp['返修人'] || '';
            r['返修历史'] = rp['历史'] || rp['返修历史'] || [];
          }
          // 手机端返修在 comLive（kv:com:），合并落盘时一并带上，避免手机标的返修丢在动态库
          if (v && (v['返修状态'] || v['返修人']) && !rp) {
            r['返修状态'] = v['返修状态'] || '';
            r['返修日期'] = v['返修日期'] || '';
            r['返修操作人'] = v['返修人'] || '';
            r['返修历史'] = v['返修历史'] || [];
          }
          if (v || rp) updated++;
        });
        comLib.updatedAt = nowText();
        APP.local('write-json', { file: 'commission.json', data: comLib }).then(function (wr) {
          b.disabled = false;
          if (!wr || !wr.ok) { APP.toast('写入失败：' + ((wr && wr.error) || ''), 'err'); return; }
          APP.repoFile('commission.json');
          APP.toast('✅ 已合并 ' + updated + ' 条到静态库并落盘（动态库保留，仍优先显示），记得推送 Git', 'ok');
          draw();
        });
      });
    };
    el('cComClear').onclick = function () {
      var b = this, n = Object.keys(comLive).length + Object.keys(comRepair).length;
      if (!n) { APP.toast('动态库已经是空的', 'err'); return; }
      b.disabled = true;
      APP.confirm('确定清除全部动态库记录？\n点口 ' + Object.keys(comLive).length + ' 条 + 返修 ' + Object.keys(comRepair).length + ' 条\n\n静态库不受影响，此操作不可恢复。', '清除').then(function (ok) {
        if (!ok) { b.disabled = false; return; }
        APP.api('kv?action=clear-commission', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: 'CLEAR' })
        }).then(function (j) {
          b.disabled = false;
          if (!j || !j.success) { APP.toast('清除失败：' + ((j && j.message) || '接口异常'), 'err'); return; }
          comLive = {}; comRepair = {};
          APP.toast('✅ 已清除动态库（静态库不变）', 'ok');
          draw();
        }).catch(function (e) { b.disabled = false; APP.toast('清除失败：' + e.message, 'err'); });
      });
    };

    load();
  };

  // ==================================================================
  //  操作日志
  // ==================================================================
  var logQ = '';
  var logKind = '';
  var logPageSt = { page: 1, pages: 1 };

  RENDER.oplog = function (pane) {
    paneShell(pane, {
      left: '<input class="inp" id="cLogQ" placeholder="🔍 搜索位号 / 内容 / 录入人" style="width:220px" value="' + esc(logQ) + '">' +
            '<select class="inp" id="cLogKind"><option value="">全部类型</option><option value="支架备注">支架备注</option><option value="阀门录入">阀门录入</option></select>',
      right: '<button class="mini" id="cLogRefresh">🔄 刷新</button>' +
             '<button class="mini purple" id="cLogGen">💾 生成 data7.json 到源仓库</button>' +
             '<button class="mini danger" id="cLogClear">🗑️ 清空本地日志</button>'
    });
    el('cLogKind').value = logKind;
    function draw() {
      if (!alive("oplog")) return;
      var rows = opLogEntries.slice();
      var q = logQ.toUpperCase();
      if (q) {
        rows = rows.filter(function (r) {
          return [r.kind, r.target, r.detail, r.user].join(' ').toUpperCase().indexOf(q) !== -1;
        });
      }
      if (logKind) rows = rows.filter(function (r) { return r.kind === logKind; });
      rows.sort(function (a, b) { return (b.ts || 0) - (a.ts || 0) || String(b.time || '').localeCompare(String(a.time || '')); });
      pane._rows = rows;
      var pg = paginate.call(logPageSt, rows);
      logPageSt.pages = pg.pages;
      var cols = [
        { label: '时间', get: function (r) { return r.time; }, w: '140px' },
        { label: '类型', get: function (r) { return r.kind || '—'; }, w: '86px' },
        { label: '动作', get: function (r) { return r.action || '—'; }, w: '56px' },
        { label: '对象', get: function (r) { return r.target || '—'; }, mono: true },
        { label: '内容', get: function (r) { return r.detail || '—'; } },
        { label: '录入人', get: function (r) { return r.user || '—'; }, w: '90px' }
      ];
      el('cGrid').innerHTML = table(cols, pg.slice);
      var pslotL = el('cPagerSlot'); if (pslotL) pslotL.innerHTML = pager(pg.pages, logPageSt.page);
      setCount('📜 共 ' + pg.total + ' 条（本地保留最多 ' + OPLOG_MAX + ' 条）');
    }
    // 先把本地已有记录画出来，不等网络；再异步合并「静态库 data7.json + 动态库」两个来源。
    // 动态库被清空、或本地缓存因换端口/重装丢失时，历史仍然能补回来。
    function reload() {
      return Promise.all([
        APP.repoFile('data7.json').catch(function () { return null; }),
        APP.refreshLive().catch(function () { return null; })
      ]).then(function (res) {
        var added = opLogMergeStatic(res[0]);
        opLogRebuildFromLive();
        if (alive('oplog')) draw();
        return added;
      });
    }
    opLogLocal();
    draw();
    reload();
    bindPager(pane, logPageSt, draw);
    el('cLogQ').addEventListener('input', function () { logQ = this.value.trim(); logPageSt.page = 1; draw(); });
    el('cLogKind').addEventListener('change', function () { logKind = this.value; logPageSt.page = 1; draw(); });
    el('cLogRefresh').addEventListener('click', function () {
      var b = this; b.disabled = true;
      reload().then(function () { b.disabled = false; APP.toast('已刷新（含静态库历史）', 'ok'); });
    });
    el('cLogGen').addEventListener('click', function () {
      var b = this; b.disabled = true;
      reload().then(function () {
        return APP.repoFile('data7.json').catch(function () { return null; });
      }).then(function (old) {
        b.disabled = false;
        var oldRows = opLogStaticRows(old);
        var oldKeys = {};
        oldRows.forEach(function (e) { if (e && e.time) oldKeys[opLogKey(e)] = 1; });
        var oldUnique = Object.keys(oldKeys).length;

        // 合并写入，不覆盖历史：仓库原有 + 本地新增，按统一去重键合并
        var merged = mergeOpLogRows(oldRows, opLogEntries);
        if (merged.length < oldUnique) {
          APP.toast('异常：合并后比仓库原有条数还少，已取消写入，避免覆盖历史', 'err'); return;
        }
        if (!merged.length) { APP.toast('暂无操作日志，无需生成', 'err'); return; }
        var added = merged.length - oldUnique;
        var data = buildData7From(merged);
        APP.confirm('把操作日志【合并写入】源仓库 data7.json？\n\n仓库现有 ' + oldUnique +
          ' 条，本次新增 ' + added + ' 条，写入后共 ' + merged.length +
          ' 条。\n原文件自动备份到 dist/backup/，历史不会被覆盖。', '写入').then(function (ok) {
          if (!ok) return;
          APP.local('write-json', { file: 'data7.json', data: data }).then(function (r) {
            if (r && r.ok) APP.toast('✅ 已合并写入 data7.json（共 ' + merged.length + ' 条）。记得点「☁️ 推送 Git」', 'ok');
            else APP.toast('写入失败：' + ((r && r.error) || ''), 'err');
          });
        });
      });
    });
    el('cLogClear').addEventListener('click', function () {
      APP.confirm('确认清空本地操作日志？\n（不会删除 data7.json；刷新后静态库里的历史会重新显示）', '清空').then(function (ok) {
        if (!ok) return;
        opLogEntries = []; opLogSave();
        APP.toast('✅ 本地操作日志已清空', 'ok');
        draw();
      });
    });
  };

  // ==================================================================
  //  焊接报表：APP 报工作量上传 → 动态库 weld_reports → 后台归档 weldReports.json
  // ==================================================================
  var RPT = { date: '', list: [], liveList: [], staticList: [], staticDays: {}, allList: [], detail: null, viewName: '', names: [], isHist: false, srcFilter: 'live' };
  if (!RPT.date) RPT.date = todayStr();

  function rptLoginName() {
    return (APP.auth && APP.auth.user && APP.auth.user.name) ? APP.auth.user.name : '';
  }
  function rptIsAdmin() { return typeof APP.isAdmin === 'function' && APP.isAdmin(); }
  function rptIsHist() { return RPT.date !== todayStr(); }

  RENDER.reports = function (pane) {
    paneShell(pane, {
      left: '<span class="hint" style="margin-right:4px">报表日期</span>' +
            '<input class="inp" type="date" id="cRptDate" value="' + esc(RPT.date) + '" style="width:150px">' +
            '<span class="hint" style="margin:0 4px">姓名</span>' +
            '<select id="cRptName" class="inp" style="width:120px"><option value="">全部</option></select>' +
            '<button class="mini" id="cRptToday">今天</button>',
      right: '<button class="mini" id="cRptRefresh">🔄 刷新</button>' +
             '<button class="mini purple" id="cRptExport">📥 导出 Excel</button>'
    });
    var grid = el('cGrid');

    function fmtTime(v) {
      if (!v) return '—';
      // ISO UTC（动态库 created_at/updated_at）转本地时区显示；已是本地格式或纯日期的静态库记录原样/兜底
      var out = APP.timeFull(v);
      return out || String(v).replace('T', ' ');
    }
    function toDate(v) {
      if (!v) return '—';
      if (v instanceof Date) {
        function p(n) { return ('0' + n).slice(-2); }
        return v.getFullYear() + '-' + p(v.getMonth() + 1) + '-' + p(v.getDate());
      }
      if (typeof v === 'object') return toDate(v.date || v.value || v.time || '');
      var s = String(v);
      return s.slice(0, 10);
    }
    function rowsOf(r) {
      if (!r || !Array.isArray(r.rows)) return [];
      return r.rows;
    }
    // 按 srcFilter 把当前列表指向对应库的记录（_idx 供 ✏️改 定位）
    function applySrc() {
      var src = RPT.srcFilter === 'static' ? RPT.staticList
              : RPT.srcFilter === 'all' ? RPT.allList
              : (RPT.liveList || []);
      RPT.list = src.map(function (r, i) { r._idx = i; return r; });
    }
    function visibleList() {
      var list = RPT.list;   // 已按 srcFilter 指向动态库或静态库各自的列表
      var me = rptLoginName();
      // 未登录（登录态丢失）时不再按人过滤，否则 submitter 有值的报表会被全部隐藏、
      // 表现为「手机上传了桌面却看不到」。此时显示全部，保证数据可见。
      if (!me && !rptIsAdmin()) return list;
      // 普通账号只看自己，管理员可看全部或按姓名筛选
      if (!rptIsAdmin()) return list.filter(function (r) { return (r.submitter || '') === me; });
      if (RPT.viewName) return list.filter(function (r) { return (r.submitter || '') === RPT.viewName; });
      return list;
    }
    function draw() {
      if (!alive('reports')) return;
      var list = visibleList();
      var totalRows = 0;
      list.forEach(function (r) { totalRows += rowsOf(r).length; });
      var staticCount = RPT.staticList.length;
      var liveRows = 0;
      (RPT.liveList || []).forEach(function (r) { liveRows += rowsOf(r).length; });

      var cols = [
        { label: '日期', get: function (r) { return toDate(r.report_date || r.created_at || r.updated_at || r.date); }, w: '96px' },
        { label: '提交人', get: function (r) { return r.submitter || '游客'; }, w: '90px' },
        { label: '施工区域', get: function (r) { return r.area || '—'; }, w: '110px' },
        { label: '管工', get: function (r) { return r.fitter || '—'; }, w: '92px' },
        { label: '焊工', get: function (r) { return r.welder || '—'; }, w: '92px' },
        { label: '普工', get: function (r) { return r.helper || '—'; }, w: '92px' },
        { label: '汇总', get: function (r) { return summaryText(r.summary); }, w: '260px' },
        { label: '总备注', get: function (r) { return r.total_note || '—'; }, w: '140px' },
        { label: '明细行数', get: function (r) { return rowsOf(r).length; }, w: '80px', num: true },
        { label: '上传时间', get: function (r) { return fmtTime(r.created_at); }, w: '150px' },
        { label: '来源', get: function (r) { return r._rptSrc === 'static' ? '静态库' : '动态库'; }, w: '70px' },
        { label: '操作', w: '180px', html: function (r, v, i) {
            var edit = '<button class="mini" data-rpt-edit="' + esc(r.id || r.submitter || i) + '" data-rpt-edit-i="' + (typeof r._idx === 'number' ? r._idx : i) + '">✏️ 改</button> ';
            var del = (r._rptSrc !== 'static')
              ? '<button class="mini danger" data-rpt-del="' + esc(r.id) + '">删</button>' : '';
            return '<button class="mini" data-rpt-detail="' + esc(r.id) + '">看明细</button> ' + edit + del;
          } }
      ];
      var isAll = RPT.srcFilter === 'all';
      var html = '<div class="toolbar" style="border:none;padding:4px 0">' +
        '<span class="chip rpt-chip' + (RPT.srcFilter === 'live' ? ' on' : '') + '" data-rpt-src="live" title="只看动态库报表">动态库 <b>' + ((RPT.liveList || []).length) + '</b> 份 / <b>' + liveRows + '</b> 行</span>' +
        '<span class="chip rpt-chip' + (RPT.srcFilter === 'static' ? ' on' : '') + '" data-rpt-src="static" title="只看静态库报表">静态库 <b>' + staticCount + '</b> 份</span>' +
        '<span class="chip rpt-chip' + (isAll ? ' on' : '') + '" data-rpt-src="all" title="本地仓库 weldReports.json 所有日期的报表">📑 全部（仓库）<b>' + RPT.allList.length + '</b> 份</span>' +
        '<span class="grow"></span>' +
        (isAll ? '' :
        // 任何日期都能归档：当天可以随传随写，历史日期也可以事后补写静态库
        '<button class="mini purple" id="cRptArchive">📦 把 ' + esc(RPT.date) + ' 写入静态库</button>' +
        // 任何日期都可清动态库副本（report-clear 按日期删动态库，不动静态库；后端要管理员权限）
        '<button class="mini danger" id="cRptClear">🗑️ 清除 ' + esc(RPT.date) + ' 报表</button>') +
        '</div>';
      html += table(cols, list) || '<div class="hint" style="padding:20px;text-align:center">' +
        (isAll ? '仓库 weldReports.json 里还没有任何报表' : esc(RPT.date) + (RPT.srcFilter === 'static' ? ' 静态库里没有报表' : ' 动态库里没有上传报表')) + '</div>';

      grid.innerHTML = html;
      var dp = el('cRptDate');
      if (dp) dp.disabled = isAll;
      setCount(isAll ? '🧾 仓库全部日期 · ' + list.length + ' 份报表'
                     : '🧾 ' + RPT.date + ' · ' + list.length + ' 份报表（' + (RPT.srcFilter === 'static' ? '静态库' : '动态库') + '）');
      bindDetail();
    }

    // 📄 看明细：直接弹框显示（焊口/支架/阀门分表），不再放页面底部
    function rptDetailModal(rec) {
      var rows = rowsOf(rec);
      var groups = { weld: [], bracket: [], valve: [] };
      rows.forEach(function (row) {
        var t = rptRowType(row);
        groups[t].push(row);
      });
      var detailHtml = '';
      ['weld', 'bracket', 'valve'].forEach(function (t) {
        if (!groups[t].length) return;
        var colNames = t === 'bracket' ? rptBracketCols(groups[t]) : WR_COLSETS[t];
        var dcols = colNames.map(function (c) {
          return { label: c, get: function (row) { return rptCellVal(row, c); } };
        });
        detailHtml += '<h3 style="font-size:13px;margin:10px 0 4px">' + WR_TYPE_LABEL[t] + '明细（' + groups[t].length + ' 行）</h3>' +
          '<div class="rpt-detail-tbl">' + table(dcols, groups[t]) + '</div>';
      });
      APP.modal({
        title: '📄 报表明细',
        sub: (rec.report_date || RPT.date) + ' · ' + (rec._rptSrc === 'static' ? '静态库' : '动态库') +
          ' · 提交人 ' + (rec.submitter || '游客') +
          '（' + (rec.fitter || '—') + ' / ' + (rec.welder || '—') + ' / ' + (rec.helper || '—') + '）· 共 ' + rows.length + ' 行',
        full: true,
        body: detailHtml || '<div class="hint" style="padding:8px 0">该报表没有明细行</div>',
        foot: [{ label: '关闭', onClick: function (close) { close(); } }]
      });
    }

    function bindDetail() {
      Array.prototype.forEach.call(grid.querySelectorAll('[data-rpt-detail]'), function (b) {
        b.addEventListener('click', function () {
          var id = this.getAttribute('data-rpt-detail');
          var d = RPT.list.filter(function (r) { return String(r.id) === String(id); })[0];
          if (d) rptDetailModal(d);
        });
      });
      Array.prototype.forEach.call(grid.querySelectorAll('[data-rpt-del]'), function (b) {
        b.addEventListener('click', function () {
          var id = this.getAttribute('data-rpt-del');
          APP.confirm('删除这份报表？删除后该报表从动态库移除，不可恢复。', '删除').then(function (ok) {
            if (!ok) return;
            APP.post('work?action=report-delete', { id: id, confirm: 'DELETE' }).then(function (r) {
              if (r && r.success) { APP.toast('已删除 1 份报表', 'ok'); load(); }
              else APP.toast('删除失败：' + ((r && (r.error || r.message)) || '接口异常'), 'err');
            });
          });
        });
      });
      Array.prototype.forEach.call(grid.querySelectorAll('[data-rpt-edit]'), function (b) {
        b.addEventListener('click', function () {
          rptEdit(Number(this.getAttribute('data-rpt-edit-i')));
        });
      });
      var arc = el('cRptArchive');
      if (arc) arc.addEventListener('click', archive);
      var clr = el('cRptClear');
      if (clr) clr.addEventListener('click', clearDay);
      // 来源 chip：单选式（动态库 / 静态库），各库只显示各自有的报表，不再有「全部」合并视图
      Array.prototype.forEach.call(grid.querySelectorAll('[data-rpt-src]'), function (b) {
        b.addEventListener('click', function () {
          var src = this.getAttribute('data-rpt-src');
          if (RPT.srcFilter === src) return;
          RPT.srcFilter = src;
          applySrc();
          draw();
        });
      });
    }

    function load() {
      RPT.detail = null;
      RPT.isHist = rptIsHist();
      // 任何日期都同时拉动态库 + 静态库，两库各自显示（不合并去重）；「📑 全部（仓库）」只读本地仓库静态库
      var jobs = [
        RPT.srcFilter === 'all' ? Promise.resolve(null)
          : APP.api('work?action=report-list&from=' + encodeURIComponent(RPT.date) + '&to=' + encodeURIComponent(RPT.date)).catch(function () { return null; }),
        APP.repoFile('weldReports.json').catch(function () { return null; })
      ];
      return Promise.all(jobs).then(function (res) {
        RPT.staticDays = (res[1] && res[1].days) ? res[1].days : {};
        var live = (res[0] && res[0].success && Array.isArray(res[0].data)) ? res[0].data : [];
        // 仓库所有日期展开成一份列表（每条带各自的 report_date，按日期倒序）
        RPT.allList = [];
        Object.keys(RPT.staticDays).forEach(function (d) {
          var arr = RPT.staticDays[d];
          arr = Array.isArray(arr) ? arr : (arr && Array.isArray(arr.reports) ? arr.reports : []);
          arr.forEach(function (r) {
            var c = {}; Object.keys(r).forEach(function (kk) { c[kk] = r[kk]; });
            if (!c.report_date) c.report_date = d;
            c._rptSrc = 'static';
            RPT.allList.push(c);
          });
        });
        RPT.allList.sort(function (a, b) {
          var da = String(a.report_date || ''), db = String(b.report_date || '');
          return da < db ? 1 : (da > db ? -1 : 0);
        });
        var sd = RPT.staticDays[RPT.date];
        var stat = Array.isArray(sd) ? sd.slice() : (sd && Array.isArray(sd.reports) ? sd.reports.slice() : []);
        RPT.liveList = live.map(function (r) {
          var c = {}; Object.keys(r).forEach(function (kk) { c[kk] = r[kk]; });
          c._rptSrc = 'live';
          return c;
        });
        RPT.staticList = stat.map(function (r) {
          var c = {}; Object.keys(r).forEach(function (kk) { c[kk] = r[kk]; });
          c._rptSrc = 'static';
          return c;
        });
        applySrc();
        // 姓名下拉：动态库 + 仓库所有日期提交人并集
        var names = [];
        RPT.liveList.concat(RPT.allList).forEach(function (r) {
          var n = r.submitter || ''; if (n && names.indexOf(n) === -1) names.push(n);
        });
        RPT.names = names;
        var sel = el('cRptName');
        if (sel) {
          var keep = RPT.viewName;
          sel.innerHTML = '<option value="">全部</option>' + names.map(function (n) {
            return '<option value="' + esc(n) + '">' + esc(n) + '</option>';
          }).join('');
          if (keep && names.indexOf(keep) !== -1) sel.value = keep;
          else if (!rptIsAdmin() && names.indexOf(rptLoginName()) !== -1) { RPT.viewName = rptLoginName(); sel.value = rptLoginName(); }
          else { RPT.viewName = ''; sel.value = ''; }
        }
        draw();
        return RPT.list;
      });
    }

    function archive() {
      // 归档写入两库合并集：按提交人去重、同一人取时间最新一份（静态库没有的动态库记录补入，
      // 动态库已清掉的静态库记录保留），避免覆盖时丢历史
      function rptTs(r) {
        var v = r && (r.updated_at || r.created_at) ? String(r.updated_at || r.created_at) : '';
        v = v.replace('T', ' ');
        return v.length >= 19 ? v.slice(0, 19) : v;
      }
      var byName = {};
      RPT.staticList.forEach(function (r) {
        var k = r.submitter || '游客';
        if (!byName[k] || rptTs(r) > rptTs(byName[k])) byName[k] = r;
      });
      RPT.liveList.forEach(function (r) {
        var k = r.submitter || '游客';
        if (!byName[k] || rptTs(r) > rptTs(byName[k])) byName[k] = r;
      });
      var merged = Object.keys(byName).map(function (k) { return byName[k]; });
      if (!merged.length) { APP.toast(RPT.date + ' 没有可归档的报表', 'err'); return; }
      APP.confirm('把 ' + RPT.date + ' 的 ' + merged.length + ' 份报表（共 ' +
        merged.reduce(function (n, r) { return n + rowsOf(r).length; }, 0) +
        ' 行焊口明细）写入静态库 weldReports.json？\n\n会覆盖静态库里该日期的旧副本；写入后记得点「☁️ 推送 Git」。', '写入').then(function (ok) {
        if (!ok) return;
        var lib = { version: 1, updatedAt: nowText(), source: 'APP 报工作量上传（桌面控制台归档）', days: RPT.staticDays };
        // 剥掉界面临时字段（_rptSrc/_idx），静态库文件里只留原始数据
        function stripTmp(r) {
          var c = {}; Object.keys(r).forEach(function (kk) { if (kk.charAt(0) !== '_') c[kk] = r[kk]; });
          return c;
        }
        // 按记录自身 report_date 归位（归一成 yyyy-mm-dd，正常都等于所选日期；
        // 万一某条不一致，写进它自己的日期，避免把别的日期的报表覆盖进当前日期）
        var byDay = {};
        merged.forEach(function (r) {
          var dk = r.report_date ? String(r.report_date).slice(0, 10) : RPT.date;
          if (!/^\d{4}-\d{2}-\d{2}$/.test(dk)) dk = RPT.date;
          (byDay[dk] = byDay[dk] || []).push(stripTmp(r));
        });
        Object.keys(byDay).forEach(function (dk) { lib.days[dk] = byDay[dk]; });
        var mainDay = byDay[RPT.date] ? byDay[RPT.date].length : 0;
        APP.local('write-json', { file: 'weldReports.json', data: lib }).then(function (r) {
          if (r && r.ok) {
            RPT.staticDays = lib.days;
            // 静态库列表同步刷新，切到静态库 chip 立刻能看到刚写入的
            RPT.staticList = (byDay[RPT.date] || []).map(function (r) {
              var c = {}; Object.keys(r).forEach(function (kk) { c[kk] = r[kk]; });
              c._rptSrc = 'static';
              return c;
            });
            applySrc();
            draw();
            APP.toast('✅ 已写入静态库 weldReports.json（' + mainDay + ' 份）。记得推送 Git', 'ok');
          } else APP.toast('写入失败：' + ((r && r.error) || '接口异常'), 'err');
        });
      });
    }

    function clearDay() {
      var liveN = (RPT.liveList && RPT.liveList.length) ? RPT.liveList.length : 0;
      if (!liveN) { APP.toast(RPT.date + ' 动态库里没有报表', 'err'); return; }
      APP.confirm('⚠️ 清除动态库里 ' + RPT.date + ' 的全部 ' + liveN +
        ' 份报表？\n\n· 不可恢复（请确认已先「写入静态库」）\n· 静态库 weldReports.json 不受影响\n· 需要管理员权限', '清除').then(function (ok) {
        if (!ok) return;
        APP.post('work?action=report-clear', { date: RPT.date, confirm: 'CLEAR' }).then(function (r) {
          if (r && r.success) {
            APP.toast('✅ 已清除 ' + (r.deleted || 0) + ' 份 ' + RPT.date + ' 的报表', 'ok');
            load();
          } else APP.toast('清除失败：' + ((r && (r.error || r.message)) || '接口异常（需要管理员权限？）'), 'err');
        });
      });
    }

    // ✏️ 修改报表：只改明细行 + 总备注；提交人/日期/区域/人员/上传时间一律原样不动
    // 动态库 → report-save 按「日期+提交人」覆盖原记录；静态库 → 写本地 weldReports.json
    function rptEdit(idx) {
      var rec = RPT.list[idx];
      if (!rec) return;
      var isLive = rec._rptSrc !== 'static';
      var editRows = rowsOf(rec).map(function (row) {
        var c = {};
        Object.keys(row || {}).forEach(function (kk) { c[kk] = row[kk]; });
        return c;
      });
      function rowFields(t) {
        return WR_COLSETS[t].filter(function (f) { return f !== '序号'; });
      }
      function rowsHtml() {
        var html = '';
        editRows.forEach(function (row, ri) {
          var t = rptRowType(row);
          html += '<div style="border:1px solid var(--line);border-radius:8px;padding:8px 10px;margin-bottom:8px">' +
            '<div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">' +
            '<b style="font-size:12px;color:var(--blue)">' + WR_TYPE_LABEL[t] + ' · 第 ' + (ri + 1) + ' 行</b>' +
            '<span class="grow"></span>' +
            '<button class="mini danger" data-redel="' + ri + '">🗑️ 删行</button></div>' +
            '<div style="display:flex;flex-wrap:wrap;gap:6px">';
          rowFields(t).forEach(function (f) {
            html += '<label style="font-size:11px;color:var(--muted)">' + esc(f) +
              '<input class="inp re-fit" data-ri="' + ri + '" data-f="' + esc(f) + '" value="' + esc(rptCellVal(row, f)) + '"></label>';
          });
          html += '</div></div>';
        });
        return html || '<div class="hint" style="padding:8px 0">没有明细行，点下方按钮添加</div>';
      }
      function footHtml() {
        return '<div style="display:flex;gap:6px;margin:4px 0 10px">' +
          '<button class="mini" data-radd="weld">➕ 焊口行</button>' +
          '<button class="mini" data-radd="bracket">➕ 支架行</button>' +
          '<button class="mini" data-radd="valve">➕ 阀门行</button></div>';
      }
      var m = APP.modal({
        title: '✏️ 修改报表内容',
        sub: (rec.report_date || RPT.date) + ' · 提交人 ' + (rec.submitter || '游客') +
          ' · 只改明细和总备注，提交人/日期/施工区域/人员/上传时间均不变',
        wide: true,
        body: '<div style="font-size:12px;color:var(--muted);margin-bottom:8px">' +
          '施工区域：' + esc(rec.area || '—') + '　管工：' + esc(rec.fitter || '—') +
          '　焊工：' + esc(rec.welder || '—') + '　普工：' + esc(rec.helper || '—') + '</div>' +
          '<div style="margin-bottom:10px"><label style="font-size:12px;display:block">总备注' +
          '<input class="inp" id="reNote" value="' + esc(rec.total_note || '') + '" style="width:100%"></label></div>' +
          '<div id="reRows">' + footHtml() + rowsHtml() + '</div>',
        foot: [
          { label: '取消', onClick: function (close) { close(); } },
          { label: '💾 保存修改', cls: 'solid', onClick: function (close) { save(close); } }
        ]
      });
      var box = m.root.querySelector('#reRows');
      function refreshRows() { box.innerHTML = footHtml() + rowsHtml(); }
      box.addEventListener('click', function (e) {
        var add = e.target.closest ? e.target.closest('[data-radd]') : null;
        var del = e.target.closest ? e.target.closest('[data-redel]') : null;
        if (add) {
          var t = add.getAttribute('data-radd');
          var nr = { type: t };
          rowFields(t).forEach(function (f) { nr[f] = ''; });
          editRows.push(nr);
          refreshRows();
        } else if (del) {
          editRows.splice(Number(del.getAttribute('data-redel')), 1);
          refreshRows();
        }
      });
      box.addEventListener('change', function (e) {
        var inp = e.target;
        if (!inp.getAttribute || !inp.getAttribute('data-ri')) return;
        var ri = Number(inp.getAttribute('data-ri'));
        var f = inp.getAttribute('data-f');
        if (editRows[ri] && f) editRows[ri][f] = inp.value;
      });
      function save(close) {
        var getv = function (id) { var n = m.root.querySelector('#' + id); return n ? n.value.trim() : ''; };
        // 序号按类型重新编号
        var counters = { weld: 0, bracket: 0, valve: 0 };
        editRows.forEach(function (row) {
          var t = rptRowType(row);
          counters[t] += 1;
          row['序号'] = counters[t];
        });
        // 原记录所有字段原样保留，只覆盖明细行 / 总备注 / 由明细重算的汇总
        var rec2 = {};
        Object.keys(rec).forEach(function (k) { if (k !== '_rptSrc') rec2[k] = rec[k]; });
        rec2.total_note = getv('reNote');
        rec2.rows = editRows;
        rec2.summary = rptCalcSummary(rec2.rows);

        if (isLive) {
          // 动态库：走 report-save 按「日期 + 提交人」覆盖原记录。
          // 提交人/日期/施工区域/管工/焊工/普工全部用原值，只改内容。
          var payload = {
            report_date: rec2.report_date || RPT.date,
            area: rec2.area || '',
            fitter: rec2.fitter || '',
            welder: rec2.welder || '',
            helper: rec2.helper || '',
            submitter: rec2.submitter || '',
            totalNote: rec2.total_note,
            rows: rec2.rows,
            summary: rec2.summary
          };
          APP.api('work?action=report-save', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          }).then(function (r) {
            if (r && r.success) {
              close();
              APP.toast('✅ 已修改动态库报表内容（提交人/日期/人员/上传时间未变）', 'ok');
              load();
            } else APP.toast('保存失败：' + ((r && (r.message || r.error)) || '接口异常'), 'err');
          }).catch(function (e) { APP.toast('保存失败：网络错误', 'err'); });
          return;
        }

        // 静态库：只替换该日期下同一份记录的内容字段，其它字段（含时间戳）原样。
        // day 键用记录自身日期归一成 yyyy-mm-dd（report_date 可能是完整 ISO 串，直接当键会查不到，
        // 查不到时绝不追加到别的日期名下——那会把别的日期的报表复制进当前日期）
        var dayKey = rec2.report_date ? String(rec2.report_date).slice(0, 10) : RPT.date;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) dayKey = RPT.date;
        var day = RPT.staticDays[dayKey];
        var arr = Array.isArray(day) ? day : (day && Array.isArray(day.reports) ? day.reports : []);
        var fi = -1;
        for (var i2 = 0; i2 < arr.length; i2++) {
          if (rec2.id != null && String(arr[i2].id) === String(rec2.id)) { fi = i2; break; }
          if (rec2.id == null && (arr[i2].submitter || '') === (rec2.submitter || '')) { fi = i2; break; }
        }
        if (fi < 0) {
          APP.toast('保存失败：静态库 ' + dayKey + ' 下找不到这份记录，未做任何修改', 'err');
          return;
        }
        var keep = {};
        Object.keys(arr[fi]).forEach(function (kk) { keep[kk] = arr[fi][kk]; });
        keep.total_note = rec2.total_note;
        keep.rows = rec2.rows;
        keep.summary = rec2.summary;
        arr[fi] = keep;
        RPT.staticDays[dayKey] = arr;
        var days = {};
        Object.keys(RPT.staticDays).forEach(function (d) {
          days[d] = RPT.staticDays[d].map(function (r) {
            var c = {};
            Object.keys(r).forEach(function (kk) { if (kk !== '_rptSrc') c[kk] = r[kk]; });
            return c;
          });
        });
        var lib = { version: 1, updatedAt: nowText(), source: '桌面控制台修改历史报表', days: days };
        APP.local('write-json', { file: 'weldReports.json', data: lib }).then(function (r) {
          if (r && r.ok) {
            close();
            APP.toast('✅ 已修改静态库报表内容。记得点「☁️ 推送 Git」', 'ok');
            load();
          } else APP.toast('写入失败：' + ((r && r.error) || '接口异常'), 'err');
        });
      }
    }

    el('cRptDate').addEventListener('change', function () {
      RPT.date = this.value || todayStr(); RPT.viewName = '';
      if (RPT.srcFilter === 'all') RPT.srcFilter = 'live';   // 选了具体日期就退出「全部（仓库）」视图
      load();
    });
    el('cRptName').addEventListener('change', function () { RPT.viewName = this.value || ''; RPT.detail = null; draw(); });
    el('cRptToday').addEventListener('click', function () {
      RPT.date = todayStr(); el('cRptDate').value = RPT.date; RPT.viewName = '';
      if (RPT.srcFilter === 'all') RPT.srcFilter = 'live';
      load();
    });
    el('cRptRefresh').addEventListener('click', function () {
      var b = this; b.disabled = true;
      load().then(function () { b.disabled = false; APP.toast('报表已刷新', 'ok'); });
    });
    el('cRptExport').addEventListener('click', function () {
      var isAll = RPT.srcFilter === 'all';
      var types = [
        { t: 'weld', name: WR_TYPE_LABEL.weld, cols: WR_COLSETS.weld },
        { t: 'bracket', name: WR_TYPE_LABEL.bracket, cols: WR_COLSETS.bracket },
        { t: 'valve', name: WR_TYPE_LABEL.valve, cols: WR_COLSETS.valve }
      ];
      var peopleCols = ['管工', '焊工', '普工'];
      var any = false;
      var sheets = types.map(function (cfg) {
        var matched = [];
        visibleList().forEach(function (r) {
          rowsOf(r).forEach(function (row) {
            if (rptRowType(row) === cfg.t) matched.push({ row: row, rec: r });
          });
        });
        var dataCols = cfg.t === 'bracket' ? rptBracketCols(matched.map(function (m) { return m.row; })) : cfg.cols;
        // 日期放最前，管工/焊工/普工施工人名挪到日期后、序号前（单日/全部导出统一）
        var headers = ['日期'].concat(peopleCols, dataCols);
        var rows = [];
        matched.forEach(function (m) {
          any = true;
          var row = m.row, r = m.rec;
          rows.push(headers.map(function (c) {
            if (c === '日期') return toDate(r.report_date || r.created_at || r.updated_at || r.date);
            if (c === '管工') return r.fitter == null ? '' : String(r.fitter);
            if (c === '焊工') return r.welder == null ? '' : String(r.welder);
            if (c === '普工') return r.helper == null ? '' : String(r.helper);
            var v = rptCellVal(row, c);
            return v == null ? '' : String(v);
          }));
        });
        return { name: cfg.name, headers: headers, rows: rows };
      });
      // 第 4 个 sheet「总备注」：每份报表一行（汇总 + 总备注），单日 / 全部模式都带
      var noteHeaders = ['日期', '提交人', '施工区域', '管工', '焊工', '普工', '汇总', '总备注'];
      var noteRows = [];
      visibleList().forEach(function (r) {
        any = true;
        noteRows.push([
          toDate(r.report_date || r.created_at || r.updated_at || r.date),
          r.submitter || '',
          r.area || '',
          r.fitter == null ? '' : String(r.fitter),
          r.welder == null ? '' : String(r.welder),
          r.helper == null ? '' : String(r.helper),
          summaryText(r.summary),
          r.total_note == null ? '' : String(r.total_note)
        ]);
      });
      sheets.push({ name: '总备注', headers: noteHeaders, rows: noteRows });
      if (!any) { APP.toast(isAll ? '仓库里还没有可导出的报表' : (RPT.date + ' 没有可导出的明细'), 'err'); return; }
      xlsxExportSheets(sheets, isAll ? '焊接报表_全部.xlsx' : ('焊接报表_' + RPT.date + '.xlsx'));
    });

    load();
  };

  window.ConsoleView = {
    show: function () {
      build();
      if (!state.tab) state.tab = 'work';
      go(state.tab);
    },
    onUserChanged: function () { /* 署名在保存时实时读取 APP.user */ }
  };
})();
