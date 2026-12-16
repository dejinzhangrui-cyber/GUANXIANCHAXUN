/**
 * 原生「管线查询」视图 —— 结构、页签、字段、功能全部对齐原手机页。
 *
 * 五个页签（与原版一致）：
 *   ① 工作量：工作量 / 总量 二级页；日期切换、日期范围汇总（合计 + 各焊工汇总）
 *   ② 管线：子项号筛选、搜索、刷新；结果卡片带 支架状态 / 阀门状态 / 尾项 / 焊口详情
 *   ③ 支架：支架号搜索、前缀快捷、刷新；结果卡片带状态与备注编辑；下方支架总量统计
 *   ④ 阀门：阀门位号搜索、前缀快捷、刷新；结果卡片带阀门录入；下方阀门总量（到货/安装/按规格）
 *   ⑤ 壁厚：公称直径 + 壁厚代码查询、DN 快捷网格；弯头计算器（1.5D 长半径）
 */
(function () {
  'use strict';

  var esc = APP.esc;
  var S = {
    tab: 'work',
    data: [],            // data.json
    loaded: false,
    subs: [],
    work: null,          // data6.json
    workDate: '',
    workSub: 'work',
    d4: null,            // data4.json
    d1: null,            // data1.json（支架状态）
    d2: null,            // data2.json（阀门）
    d5: null,            // data5.json（阀门到货）
    d8: null,            // schedule.json（壁厚）
    elbow: null,         // elbow.json
    hits: [],
    bHits: null,
    vHit: null,
    dn: '', sch: '',
    pipeQ: '', subFilter: ''
  };

  function $(id) { return document.getElementById(id); }
  function root() { return $('qPanes'); }

  // ==================================================================
  //  工具
  // ==================================================================
  function fmtNum(v) {
    v = Number(v) || 0;
    return (v % 1 === 0) ? String(v) : v.toFixed(2);
  }

  function workUnit(name) {
    if (!name) return '个';
    if (name.indexOf('重量') !== -1) return 'kg';
    if (name.indexOf('阀门') !== -1 || name.indexOf('台') !== -1) return '台';
    if (name.indexOf('管道') !== -1 || name.indexOf('寸') !== -1) return '寸';
    if (name.indexOf('支架') !== -1) return '个';
    return '个';
  }

  function statusClass(s) {
    if (!s) return 'other';
    if (s.indexOf('到货已领') !== -1 || s.indexOf('已安装') !== -1 || s.indexOf('已验收') !== -1 || s.indexOf('已预制') !== -1) return 'ok';
    if (s.indexOf('到货未领') !== -1 || s.indexOf('待检验') !== -1 || s.indexOf('施工中') !== -1) return 'warn';
    if (s.indexOf('未到货') !== -1 || s.indexOf('未安装') !== -1 || s.indexOf('未预制') !== -1) return 'bad';
    return 'other';
  }

  function today(offset) {
    var d = new Date();
    if (offset) d.setDate(d.getDate() + offset);
    function p(x) { return x < 10 ? '0' + x : '' + x; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  // ==================================================================
  //  页签框架
  // ==================================================================
  var TABS = [
    { key: 'work', label: '📊 工作量' },
    { key: 'pipe', label: '🔧 管线' },
    { key: 'bracket', label: '🏗️ 支架' },
    { key: 'valve', label: '🚪 阀门' },
    { key: 'thick', label: '📏 壁厚' },
    { key: 'commission', label: '📋 委托' }
  ];

  function buildShell() {
    var tabs = $('qTabs');
    tabs.innerHTML = TABS.map(function (t) {
      return '<button class="qtab' + (t.key === S.tab ? ' active' : '') + '" data-qtab="' + t.key + '">' + t.label + '</button>';
    }).join('');
    tabs.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-qtab]') : null;
      if (b) go(b.getAttribute('data-qtab'));
    });

    root().innerHTML =
      paneWork() + panePipe() + paneBracket() + paneValve() + paneThick() + paneCommission();
    bindWork(); bindPipe(); bindBracket(); bindValve(); bindThick(); bindCommission();
    go(S.tab);
  }

  function go(key, focusInput) {
    S.tab = key;
    Array.prototype.forEach.call($('qTabs').querySelectorAll('.qtab'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-qtab') === key);
    });
    Array.prototype.forEach.call(root().querySelectorAll('.q-pane'), function (p) {
      p.classList.toggle('hide', p.getAttribute('data-pane') !== key);
    });
    if (key === 'work') loadWork();   // 每次切到工作量都重读源仓库，避免内存缓存旧数据
    if (key === 'pipe' && !S.loaded) loadPipe();
    if (key === 'bracket') { if (!S.d1) loadD1().then(drawBracketTotal); else drawBracketTotal(); }
    if (key === 'valve') { if (!S.d2) loadD2().then(drawValveTotal); else drawValveTotal(); }
    if (key === 'thick' && !S.d8) loadThick();
    if (key === 'commission') loadCommission();
    // 快捷键唤出时直接聚焦并全选管线输入框，省掉鼠标点一下
    if (key === 'pipe' && focusInput) {
      setTimeout(function () {
        var inp = $('pInput');
        if (!inp) return;
        inp.focus();
        inp.select();
      }, 60);
    }
  }

  // ==================================================================
  //  ① 工作量
  // ==================================================================
  // 无数据时的默认列（与新版日报一致），保证空数据也能看到完整框架
  var DEFAULT_WK_COLS = [
    { col_key: '管道安装', col_name: '管道安装' },
    { col_key: '支架安装', col_name: '支架安装' },
    { col_key: '安装重量', col_name: '安装重量' },
    { col_key: '包含2寸以下', col_name: '包含2寸以下' }
  ];

  function paneWork() {
    return '<div class="q-pane hide" data-pane="work">' +
      '<div class="qp-subtabs">' +
        '<button class="active" data-wsub="work">工作量</button>' +
        '<button data-wsub="total">总量</button>' +
      '</div>' +
      '<div class="qp-body">' +
        '<div data-wpage="work">' +
          '<div class="qp-bar">' +
            '<div class="qp-date"><div class="l">📅 显示日期</div><div class="v" id="wDate">加载中…</div></div>' +
            '<select class="inp" id="wDateSel" style="max-width:170px"></select>' +
            '<button class="mini" id="wChangeDate">改日期</button>' +
            '<button class="mini" id="wRefresh">🔄 刷新</button>' +
            '<span class="grow"></span>' +
            '<span class="hint">📈 日期范围汇总</span>' +
            '<input class="inp" type="date" id="wFrom" style="width:145px">' +
            '<span class="hint">~</span>' +
            '<input class="inp" type="date" id="wTo" style="width:145px">' +
            '<button class="mini solid" id="wRangeBtn">查询</button>' +
          '</div>' +
          '<div class="qp-scroll" id="wContent"><div class="empty">正在加载工作量…</div></div>' +
        '</div>' +
        '<div data-wpage="total" class="hide">' +
          '<div class="qp-scroll" id="tContent"><div class="empty">正在加载总量…</div></div>' +
        '</div>' +
      '</div>' +
    '</div>';
  }

  function bindWork() {
    var pane = root().querySelector('[data-pane="work"]');
    pane.querySelector('.qp-subtabs').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-wsub]') : null;
      if (!b) return;
      S.workSub = b.getAttribute('data-wsub');
      Array.prototype.forEach.call(this.querySelectorAll('button'), function (x) {
        x.classList.toggle('active', x.getAttribute('data-wsub') === S.workSub);
      });
      pane.querySelector('[data-wpage="work"]').classList.toggle('hide', S.workSub !== 'work');
      pane.querySelector('[data-wpage="total"]').classList.toggle('hide', S.workSub !== 'total');
      if (S.workSub === 'total') drawTotal();
    });
    $('wFrom').value = today(-14);
    $('wTo').value = today(0);
    $('wRangeBtn').addEventListener('click', openRangeSummary);
    $('wChangeDate').addEventListener('click', function () {
      APP.prompt({
        title: '选择要显示的日期', hint: '格式 YYYY-MM-DD，例如 2026-11-12',
        value: S.workDate || today(0)
      }).then(function (d) {
        if (!d) return;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) { APP.toast('日期格式不对', 'err'); return; }
        showWorkDay(d);
      });
    });
    $('wDateSel').addEventListener('change', function () { if (this.value) showWorkDay(this.value); });
    $('wRefresh').addEventListener('click', function () {
      APP.toast('正在从源仓库刷新工作量…');
      loadWork();
    });
  }

  function loadWork() {
    // 直接读源仓库真实文件，不用内存缓存——控制台写入后这里立刻能看到最新
    APP.repoFile('data6.json').then(function (d) {
      // 数据没有也照常渲染完整框架（数值显示 0），功能全部可用
      var wk = (d && d.days) ? d : { days: {}, teams: [], columns: DEFAULT_WK_COLS };
      S.work = wk;
      var dates = Object.keys(wk.days).sort();
      var sel = $('wDateSel');
      var opts = dates.slice().reverse().map(function (x) {
        return '<option value="' + x + '">' + x + '</option>';
      }).join('');
      if (!opts) opts = '<option value="' + today(0) + '">' + today(0) + '</option>';
      sel.innerHTML = opts;
      showWorkDay(dates[dates.length - 1] || today(0));
      if (S.workSub === 'total') drawTotal();
    }).catch(function () {
      // 读取失败同样给空框架
      S.work = { days: {}, teams: [], columns: DEFAULT_WK_COLS };
      $('wDateSel').innerHTML = '<option value="' + today(0) + '">' + today(0) + '</option>';
      showWorkDay(today(0));
    });
  }

  function showWorkDay(date) {
    S.workDate = date;
    $('wDate').textContent = date;
    var sel = $('wDateSel');
    if (sel.value !== date) sel.value = date;
    var d6 = S.work;
    if (!d6 || !d6.days) return;
    var day = d6.days[date];
    // 优先用当天冻结的班组快照，避免历史日期显示成当前人员
    var teams = (day && day.teams && day.teams.length) ? day.teams : (d6.teams || []);
    var columns = (day && day.columns && day.columns.length) ? day.columns
      : ((d6.columns && d6.columns.length) ? d6.columns : DEFAULT_WK_COLS);
    var records = {};
    if (day) Object.keys(day.records || {}).forEach(function (k) {
      records[k] = { quantity: Number(day.records[k].quantity) || 0, note: day.records[k].note || '' };
    });
    var label = !day ? '（暂无数据）'
      : (day._snapshotFrom === 'export' ? '（历史快照：按导出时班组补录）' : '（当天实际区域人员）');
    $('wContent').innerHTML = workHtml(teams, columns, records, label);
  }

  function workHtml(teams, columns, records, dateLabel) {
    teams = teams || [];
    if (!columns || !columns.length) columns = DEFAULT_WK_COLS;

    var totals = {};
    columns.forEach(function (c) { totals[c.col_key] = 0; });
    teams.forEach(function (t) {
      columns.forEach(function (c) {
        var rec = records[t.id + '_' + c.col_key];
        if (rec) totals[c.col_key] += Number(rec.quantity) || 0;
      });
    });

    var fitters = {}, welders = {}, helpers = {};
    teams.forEach(function (t) {
      if (t.fitter && t.fitter.trim()) fitters[t.fitter.trim()] = 1;
      if (t.welder && t.welder.trim()) welders[t.welder.trim()] = 1;
      if (t.helper && t.helper.trim()) helpers[t.helper.trim()] = 1;
    });

    var h = '';
    // 当日合计（全空时显示默认列的 0 值，保证框架完整）
    var anyVal = columns.some(function (c) { return totals[c.col_key]; });
    h += '<div class="qp-total"><div class="qp-total-title">当日合计<span class="qp-tag">' + esc(dateLabel) + '</span></div><div class="qp-total-list">';
    columns.forEach(function (c) {
      var v = totals[c.col_key] || 0;
      if (!anyVal && v === 0 && columns !== DEFAULT_WK_COLS) return;
      h += '<div class="qp-trow"><span>' + esc(c.col_name) + '</span><b>' + fmtNum(v) + '<i>' + workUnit(c.col_name) + '</i></b></div>';
    });
    h += '</div></div>';

    // 人数
    h += '<div class="qp-people">' +
      '<div><span>👤 管工</span><b>' + Object.keys(fitters).length + '</b></div>' +
      '<div><span>🔧 焊工</span><b>' + Object.keys(welders).length + '</b></div>' +
      '<div><span>👷 普工</span><b>' + Object.keys(helpers).length + '</b></div>' +
    '</div>';

    // 班组卡片（无数据时给占位提示，框架不空）
    if (!teams.length) {
      h += '<div class="qp-card"><div class="qp-card-head"><b>暂无班组数据</b></div>' +
        '<div class="hint" style="padding:6px 0">数据上传后，这里按班组显示当日工作量。可先在「数据控制台」录入。</div></div>';
    }
    teams.forEach(function (t, idx) {
      var works = '', note = '';
      columns.forEach(function (c) {
        var rec = records[t.id + '_' + c.col_key];
        if (rec && Number(rec.quantity) > 0) {
          works += '<div class="qp-wrow"><span>' + esc(c.col_name) + '</span><b>' + fmtNum(rec.quantity) + '<i>' + workUnit(c.col_name) + '</i></b></div>';
        }
        if (rec && rec.note && rec.note.trim() && !note) note = rec.note.trim();
      });
      var people = '';
      if (t.fitter && t.fitter.trim()) people += '<span class="qp-ptag"><i>管</i>' + esc(t.fitter) + '</span>';
      if (t.welder && t.welder.trim()) people += '<span class="qp-ptag"><i>焊</i>' + esc(t.welder) + '</span>';
      if (t.helper && t.helper.trim()) people += '<span class="qp-ptag"><i>普</i>' + esc(t.helper) + '</span>';

      h += '<div class="qp-card">' +
        '<div class="qp-card-head"><b>📍 ' + esc(t.area || '') + '</b><span class="qp-idx">' + (idx + 1) + '</span></div>' +
        '<div class="qp-ptags">' + (people || '<span class="hint">无人员信息</span>') + '</div>' +
        '<div class="qp-wrows">' + (works || '<div class="qp-wrow"><span class="hint">无工作量数据</span></div>') + '</div>' +
        (note ? '<div class="qp-note">📝 ' + esc(note) + '</div>' : '') +
      '</div>';
    });
    return h;
  }

  // 总量（data4）
  function drawTotal() {
    if (S.d4) return renderTotal(S.d4);
    APP.file('data4.json').then(function (d) {
      S.d4 = d || { list: [], summary: {} };
      renderTotal(S.d4);
    });
  }

  function renderTotal(d4) {
    var s = d4.summary || {};
    var h = '<div class="qp-sec">🏗️ 各工区总量</div>';
    h += '<div class="qp-total"><div class="qp-total-title">总合计<span class="qp-tag">全部工区</span></div><div class="qp-total-list">' +
      '<div class="qp-trow"><span>十四化建总量</span><b>' + fmtNum(s.total) + '<i>寸</i></b></div>' +
      '<div class="qp-trow"><span>焊接完成</span><b>' + fmtNum(s.welded) + '<i>寸</i></b></div>' +
      '<div class="qp-trow"><span>焊接未完成</span><b>' + fmtNum(s.unwelded) + '<i>寸</i></b></div>' +
    '</div></div>';
    if (s.total) {
      h += '<div class="qp-kpis">' +
        '<div><span>完成率</span><b>' + (Math.round(s.welded / s.total * 1000) / 10) + '%</b></div>' +
        '<div><span>工区数</span><b>' + (d4.list || []).length + '</b></div>' +
      '</div>';
    }
    (d4.list || []).forEach(function (a, i) {
      h += '<div class="qp-card">' +
        '<div class="qp-card-head"><b>📍 工区 ' + esc(a.area) + '</b><span class="qp-idx">' + (i + 1) + '</span></div>' +
        '<div class="qp-wrows">' +
          '<div class="qp-wrow"><span>总量</span><b>' + fmtNum(a.total) + '<i>寸</i></b></div>' +
          '<div class="qp-wrow"><span>✅ 焊接完成</span><b>' + fmtNum(a.welded) + '<i>寸</i></b></div>' +
          '<div class="qp-wrow"><span>❌ 焊接未完成</span><b style="color:#b91c1c">' + fmtNum(a.unwelded) + '<i>寸</i></b></div>' +
        '</div>' +
        (a.note ? '<div class="qp-note">📝 ' + esc(a.note) + '</div>' : '') +
      '</div>';
    });
    $('tContent').innerHTML = h;
  }

  // 日期范围汇总：合计总量 + 各焊工汇总
  function collectRange(d6, from, to) {
    var totals = {}, welders = {}, days = 0, cols = {};
    Object.keys(d6.days || {}).sort().forEach(function (date) {
      if (date < from || date > to) return;
      days++;
      var day = d6.days[date];
      var records = day.records || {};
      var teams = day.teams || d6.teams || [];
      var idWelder = {};
      teams.forEach(function (t) { idWelder[String(t.id)] = (t.welder || '').trim(); });
      Object.keys(records).forEach(function (k) {
        var parts = k.split('_');
        var teamId = parts[0];
        var unit = parts.slice(1).join('_');
        var qty = Number(records[k].quantity) || 0;
        totals[unit] = (totals[unit] || 0) + qty;
        (d6.columns || []).forEach(function (c) { if (c.col_key === unit) cols[unit] = c; });
        (day.columns || []).forEach(function (c) { if (c.col_key === unit) cols[unit] = c; });
        var w = idWelder[teamId];
        if (w) {
          if (!welders[w]) welders[w] = { name: w, qty: {}, total: 0 };
          welders[w].qty[unit] = (welders[w].qty[unit] || 0) + qty;
          welders[w].total += qty;
        }
      });
    });
    return { totals: totals, welders: welders, cols: cols, days: days };
  }

  function openRangeSummary() {
    var from = $('wFrom').value, to = $('wTo').value;
    if (!from || !to) { APP.toast('请选择起止日期', 'err'); return; }
    if (from > to) { APP.toast('起始日期不能大于结束日期', 'err'); return; }
    var m = APP.modal({
      title: '📈 范围汇总', sub: from + ' ~ ' + to, wide: true,
      body: '<div class="empty">汇总中…</div>',
      foot: [
        { label: '导出 CSV', onClick: function () { exportRange(m._res, from, to); } }
      ]
    });
    function run() {
      if (!S.work) {
        APP.repoFile('data6.json').then(function (d) {
          S.work = d;
          run();
        });
        return;
      }
      var res = collectRange(S.work, from, to);
      m._res = res;
      m.body.innerHTML = rangeHtml(res, from, to);
    }
    run();
  }

  function rangeHtml(res, from, to) {
    var h = '<div class="qp-total"><div class="qp-total-title">📊 合计总量<span class="qp-tag">' + esc(from + ' ~ ' + to) + ' · ' + res.days + ' 天</span></div><div class="qp-total-list">';
    var any = false;
    Object.keys(res.totals).forEach(function (unit) {
      var v = res.totals[unit];
      if (!v) return;
      any = true;
      var name = res.cols[unit] ? res.cols[unit].col_name : unit;
      h += '<div class="qp-trow"><span>' + esc(name) + '</span><b>' + fmtNum(v) + '<i>' + workUnit(name) + '</i></b></div>';
    });
    if (!any) h += '<div class="qp-wrow"><span class="hint">该范围无工作量数据</span></div>';
    h += '</div></div>';

    var names = Object.keys(res.welders).sort(function (a, b) { return res.welders[b].total - res.welders[a].total; });
    h += '<div class="qp-sec">🔧 各焊工工作量汇总（' + names.length + ' 人）</div>';
    if (!names.length) return h + '<div class="empty">该范围无焊工数据</div>';
    names.forEach(function (name, idx) {
      var w = res.welders[name];
      h += '<div class="qp-card"><div class="qp-card-head"><b>🔧 ' + esc(name) + '</b><span class="qp-idx">' + (idx + 1) + '</span></div><div class="qp-wrows">';
      Object.keys(w.qty).forEach(function (unit) {
        if (!w.qty[unit]) return;
        var cname = res.cols[unit] ? res.cols[unit].col_name : unit;
        h += '<div class="qp-wrow"><span>' + esc(cname) + '</span><b>' + fmtNum(w.qty[unit]) + '<i>' + workUnit(cname) + '</i></b></div>';
      });
      h += '<div class="qp-wrow qp-sub"><span>小计</span><b>' + fmtNum(w.total) + '</b></div>';
      h += '</div></div>';
    });
    return h;
  }

  function exportRange(res, from, to) {
    if (!res) return;
    var rows = [['焊工'].concat(Object.keys(res.totals).map(function (u) { return res.cols[u] ? res.cols[u].col_name : u; })).concat(['小计'])];
    var units = Object.keys(res.totals);
    Object.keys(res.welders).sort(function (a, b) { return res.welders[b].total - res.welders[a].total; }).forEach(function (n) {
      var w = res.welders[n];
      rows.push([n].concat(units.map(function (u) { return w.qty[u] || ''; })).concat([w.total]));
    });
    rows.push(['合计'].concat(units.map(function (u) { return res.totals[u]; })).concat(['']));
    APP.download('工作量汇总_' + from + '_' + to + '.csv', APP.csv(rows));
    APP.toast('已导出 CSV', 'ok');
  }

  // ==================================================================
  //  ② 管线
  // ==================================================================
  function panePipe() {
    return '<div class="q-pane hide" data-pane="pipe">' +
      '<div class="qp-bar">' +
        '<span class="hint">子项号</span>' +
        '<select class="inp" id="pSub" style="min-width:150px"><option value="">全部</option></select>' +
        '<input class="inp grow lg" id="pInput" placeholder="输入管线号或焊口号，回车查询" autocomplete="off" spellcheck="false">' +
        '<button class="mini solid" id="pGo" style="padding:8px 18px">查询</button>' +
        '<button class="mini" id="pClear">清空</button>' +
        '<button class="mini" id="pRefresh">🔄 刷新管线数据</button>' +
        '<span class="count" id="pCount"></span>' +
      '</div>' +
      '<div class="qp-scroll" id="pList"><div class="empty"><span class="big-ico">🔎</span>输入管线号开始查询<br><span class="hint">本地快照断网可查；备注、阀门、尾项联网时自动补齐</span></div></div>' +
    '</div>';
  }

  function bindPipe() {
    $('pGo').addEventListener('click', searchPipe);
    $('pInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') searchPipe(); });
    $('pClear').addEventListener('click', function () {
      $('pInput').value = ''; $('pSub').value = '';
      S.pipeQ = ''; S.subFilter = '';
      $('pList').innerHTML = '<div class="empty"><span class="big-ico">🔎</span>输入管线号开始查询</div>';
      $('pCount').textContent = '';
      $('pInput').focus();
    });
    $('pSub').addEventListener('change', function () {
      S.subFilter = this.value;
      if (S.pipeQ || S.subFilter) searchPipe();
    });
    $('pRefresh').addEventListener('click', function () {
      var b = this; b.disabled = true; b.textContent = '⏳ 刷新中…';
      Promise.all([APP.file('data.json', true), APP.repoFile('data1.json'), APP.repoFile('data2.json')])
        .then(function (r) {
          S.data = Array.isArray(r[0]) ? r[0] : S.data;
          S.d1 = r[1]; S.d2 = r[2];
          return APP.refreshLive();
        })
        .then(function (live) {
          b.disabled = false; b.textContent = '🔄 刷新管线数据';
          APP.toast('已刷新：备注 ' + (live.notes ? 'OK' : '离线') + ' / 阀门 ' + (live.valves ? 'OK' : '离线') + ' / 尾项 ' + (live.tails ? 'OK' : '离线'),
            live.notes && live.valves ? 'ok' : 'err');
          if (S.pipeQ || S.subFilter) searchPipe();
        });
    });
  }

  function loadPipe() {
    APP.file('subitems.json').then(function (subs) {
      if (!Array.isArray(subs)) return;
      S.subs = subs;
      $('pSub').innerHTML = '<option value="">全部</option>' + subs.map(function (s) {
        return '<option value="' + esc(s) + '">' + esc(s) + '</option>';
      }).join('');
    });
    APP.file('data.json').then(function (d) {
      S.data = Array.isArray(d) ? d : [];
      S.loaded = true;
      if (S.pipeQ || S.subFilter) searchPipe();
    });
    APP.refreshLive();
  }

  function searchPipe() {
    var q = ($('pInput').value || '').trim();
    var sub = $('pSub').value || '';
    S.pipeQ = q; S.subFilter = sub;
    if (!q && !sub) {
      $('pList').innerHTML = '<div class="empty"><span class="big-ico">🔎</span>输入管线号开始查询</div>';
      $('pCount').textContent = '';
      return;
    }
    if (!S.loaded) { $('pList').innerHTML = '<div class="empty">数据加载中…</div>'; return; }

    var lower = q ? q.toUpperCase() : '';
    // 与原手机页一致：只按「管线号 / 已焊接焊口」匹配
    var hits = S.data.filter(function (it) {
      if (sub && it.subItem !== sub) return false;
      if (!lower) return true;
      var lineMatch = it.lineNo && it.lineNo.toUpperCase().indexOf(lower) !== -1;
      var weldMatch = it.welds && it.welds.toUpperCase().indexOf(lower) !== -1;
      return lineMatch || weldMatch;
    });
    S.hits = hits;
    if (!hits.length) {
      $('pList').innerHTML = '<div class="empty"><span class="big-ico">🔎</span>未找到</div>';
      $('pCount').textContent = '';
      return;
    }
    $('pCount').textContent = '找到 ' + hits.length + ' 条结果';
    $('pList').innerHTML = hits.map(function (it, i) { return pipeCard(it, i, lower); }).join('');
    $('pList').scrollTop = 0;
  }

  function pipeCard(it, idx, q) {
    var welds = String(it.welds || '').split(/\s+/).filter(Boolean);
    var badges = welds.map(function (w) {
      var hit = q && w.toUpperCase().indexOf(q) !== -1 ? ' hit' : '';
      return '<span class="weld' + hit + '" data-act="weld" data-i="' + idx + '" data-w="' + esc(w) + '">' + esc(w) + ' 🔍</span>';
    }).join('');

    var tailKey = (it.subItem || '') + '_' + (it.lineNo || '');
    var tails = APP.tails[tailKey] || [];
    var tailHtml = tails.length
      ? tails.map(function (t, i) {
          var cleared = !!(t.clearedBy || t.clearedAt);
          var inner = '<span>尾项' + (i + 1) + '  ' + esc(t.content) + '</span>' +
            (t.user ? '<i>— ' + esc(t.user) + '</i>' : '');
          if (cleared) {
            return '<div class="qp-tail cleared">' + inner +
              '<i style="color:#15803d">✅ 已消除 · ' + esc(t.clearedBy || '未知') + '</i></div>';
          }
          return '<div class="qp-tail">' + inner +
            (t.id ? '<button class="mini green" data-act="clear-tail" data-tid="' + esc(t.id) + '" style="margin-left:6px;padding:1px 6px;font-size:11px">✅ 消除尾项</button>' : '') +
            '</div>';
        }).join('')
      : '';

    return '<div class="qp-rc">' +
      row('子项号', '<span style="color:#7c3aed">' + esc(it.subItem) + '</span>') +
      row('管线号', '<span class="qp-line">' + esc(it.lineNo) + '</span>' +
        '<button class="mini green" data-act="brackets" data-i="' + idx + '">📊 所有支架状态</button>') +
      row('单线图号', '<span class="mono">' + esc(it.isoNo || '—') + '</span>' +
        '<button class="mini" data-act="copy" data-i="' + idx + '">📋 复制</button>' +
        '<button class="mini" data-act="drawing" data-i="' + idx + '">🔍 搜图纸</button>') +
      row('阀门', '<button class="mini green" data-act="valves" data-i="' + idx + '">🚪 所有阀门状态</button>' +
        '<span class="hint">本图号全部阀门录入状态</span>') +
      row('图纸版本', esc(it.version || '—')) +
      row('探伤比例', esc(it.testRatio || '未设置')) +
      row('保温厚度', esc(it.insulationThickness || '未设置')) +
      '<div class="qp-tail-box">' + tailHtml +
        '<button class="mini green" data-act="tail" data-i="' + idx + '">➕ 添加尾项</button>' +
      '</div>' +
      row('已焊接焊口', '<span class="qp-welds">' + (badges || '<span class="hint">无</span>') + '</span>') +
    '</div>';
  }

  function row(label, valueHtml) {
    return '<div class="qp-row"><span class="qp-label">' + label + '</span><span class="qp-value">' + valueHtml + '</span></div>';
  }

  // ==================================================================
  //  ③ 支架
  // ==================================================================
  function paneBracket() {
    return '<div class="q-pane hide" data-pane="bracket">' +
      '<div class="qp-bar">' +
        '<input class="inp grow lg" id="bInput" placeholder="输入支架号，如 14-SUP-00047" autocomplete="off" spellcheck="false">' +
        '<button class="mini solid" id="bGo" style="padding:8px 18px">查支架</button>' +
        '<button class="mini" id="bRefresh">🔄 刷新支架数据</button>' +
        '<span class="count" id="bCount"></span>' +
      '</div>' +
      '<div class="qp-quick" id="bQuick">' +
        ['14-SUP-', '19-SUP-', '21-SUP-', '23-SUP-', '25-SUP-', '29-SUP-', '38-SUP-'].map(function (p) {
          return '<button data-bq="' + p + '">' + p + '</button>';
        }).join('') +
      '</div>' +
      '<div class="qp-scroll" id="bList"><div class="empty"><span class="big-ico">🏗️</span>输入支架号查询对应管线与状态</div></div>' +
      '<div class="qp-scroll qp-total-area" id="bTotal"></div>' +
    '</div>';
  }

  function bindBracket() {
    $('bQuick').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-bq]') : null;
      if (!b) return;
      $('bInput').value = b.getAttribute('data-bq');
      $('bInput').focus();
    });
    $('bGo').addEventListener('click', searchBracket);
    $('bInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') searchBracket(); });
    $('bTotal').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-bstat]') : null;
      if (b) openBracketStat();
    });
    $('bRefresh').addEventListener('click', function () {
      var b = this; b.disabled = true; b.textContent = '⏳ 刷新中…';
      APP.repoFile('data1.json').then(function (d) {
        S.d1 = d || {};
        b.disabled = false; b.textContent = '🔄 刷新支架数据';
        drawBracketTotal();
        var q = $('bInput').value.trim();
        if (q) searchBracket();
        APP.toast('支架数据已刷新', 'ok');
      });
    });
  }

  function loadD1() {
    return APP.repoFile('data1.json').then(function (d) { S.d1 = d || {}; return S.d1; });
  }

  function searchBracket() {
    var q = ($('bInput').value || '').trim();
    if (!q) {
      $('bList').innerHTML = '<div class="empty"><span class="big-ico">🏗️</span>输入支架号查询对应管线与状态</div>';
      $('bCount').textContent = '';
      return;
    }
    var lower = q.toUpperCase();
    var run = function () {
      var matched = S.data.filter(function (item) {
        return item.brackets && item.brackets.toUpperCase().indexOf(lower) !== -1;
      });
      if (!matched.length) {
        $('bList').innerHTML = '<div class="empty"><span class="big-ico">🔎</span>未找到支架</div>';
        $('bCount').textContent = '';
        return;
      }
      // 取一个真实支架号：先精确、再包含、最后首个
      var bracket = '';
      matched.forEach(function (item) {
        if (bracket) return;
        item.brackets.split(/[,，\s]+/).forEach(function (b) { if (!bracket && b.toUpperCase() === lower) bracket = b; });
      });
      if (!bracket) {
        matched.forEach(function (item) {
          if (bracket) return;
          item.brackets.split(/[,，\s]+/).forEach(function (b) { if (!bracket && b.toUpperCase().indexOf(lower) !== -1) bracket = b; });
        });
      }
      if (!bracket) bracket = matched[0].brackets.split(/[,，\s]+/)[0];
      var exact = S.data.filter(function (item) {
        return item.brackets && item.brackets.toUpperCase().indexOf(bracket.toUpperCase()) !== -1;
      });
      S.bHits = { bracket: bracket, items: exact };
      $('bCount').textContent = '支架 "' + bracket + '" 对应 ' + exact.length + ' 条管线';
      $('bList').innerHTML = exact.map(function (item, i) { return bracketCard(item, bracket, i); }).join('');
      $('bList').scrollTop = 0;
      APP.refreshLive().then(function () {
        if (S.bHits && S.bHits.bracket === bracket) {
          $('bList').innerHTML = exact.map(function (item, i) { return bracketCard(item, bracket, i); }).join('');
        }
      });
    };
    if (!S.loaded) {
      APP.file('data.json').then(function (d) {
        S.data = Array.isArray(d) ? d : [];
        S.loaded = true;
        run();
      });
    } else run();
  }

  function bracketCard(item, bracket, idx) {
    var key = bracket + '_' + item.lineNo;
    var st = (S.d1 || {})[key] || {};
    var nv = (APP.notes[key] && APP.notes[key].notes) || [];
    var statusHtml = st.status
      ? '<span class="chip ' + statusClass(st.status) + '">' + esc(st.status) + '</span>' +
        (st.user ? '<span class="hint" style="margin-left:8px">— ' + esc(st.user) + '</span>' : '')
      : '<span class="hint">未设置</span>';
    var noteHtml = nv.length
      ? '<span style="font-size:12.5px">' + esc(nv[0].note) + '</span>' +
        (nv[0].user ? '<span class="hint" style="margin-left:8px">— ' + esc(nv[0].user) + '</span>' : '') +
        (nv.length > 1 ? '<span class="hint" style="margin-left:8px">共 ' + nv.length + ' 条</span>' : '')
      : '<span class="hint">暂无备注</span>';

    return '<div class="qp-rc">' +
      row('管线号', '<span class="qp-line">' + esc(item.lineNo) + '</span>') +
      row('子项号', '<span style="color:#7c3aed">' + esc(item.subItem) + '</span>') +
      row('单线图号', '<span class="mono">' + esc(item.isoNo || '—') + '</span>' +
        '<button class="mini" data-act="drawing-no" data-iso="' + esc(item.isoNo || '') + '" data-ver="' + esc(item.version || '') + '">🔍 搜图纸</button>') +
      row('支架号', '<span style="color:#5b21b6;font-weight:600">' + esc(bracket) + '</span>' +
        (window.BracketForm ? BracketForm.button(bracket) : '')) +
      row('📊 状态', statusHtml) +
      '<div class="qp-row qp-row-note"><span class="qp-label">📝 备注</span><span class="qp-value">' + noteHtml +
        '<button class="mini green" data-act="bnote" data-k="' + esc(key) + '" data-b="' + esc(bracket) + '" data-p="' + esc(item.lineNo) + '">✏️ 备注</button>' +
      '</span></div>' +
    '</div>';
  }

  // 支架总量（成品 / 自制 / 特殊）：页内只留一行摘要，完整明细点击弹框看
  function drawBracketTotal() {
    var data1 = S.d1 || {};
    var stat = computeBracketStats(data1);
    var h = '<div class="qp-sec">🔧 支架总量</div>';
    h += '<div class="qp-total"><div class="qp-total-title">支架总览<span class="qp-tag">共 ' + stat.total + ' 个</span>' +
      '<button class="mini qp-more" data-bstat="1">📋 完整明细</button></div>';
    h += '<div class="qp-chips">' +
      '<button data-bstat="1">📦 成品支架 <b>' + stat.product.total + '</b></button>' +
      '<button data-bstat="1">🔧 自制支架 <b>' + stat.made.total + '</b></button>' +
      '<button data-bstat="1">⭐ 特殊支架 <b>' + stat.special.total + '</b></button>' +
      '</div></div>';
    $('bTotal').innerHTML = h;
  }

  function bracketStatHtml(stat) {
    var h = '<div class="qp-total"><div class="qp-total-title">📦 成品支架<span class="qp-tag">共 ' + stat.product.total + ' 个</span></div><div class="qp-total-list">';
    h += trow('✅ 到货', stat.product.arrived);
    h += trow('　　到货已领', stat.product.arrivedClaimed, true);
    h += trow('　　到货未领', stat.product.arrivedNotClaimed, true);
    h += trow('　　已到现场', stat.product.onSite, true);
    h += trow('　　已安装', stat.product.installed, true);
    h += trow('　　已焊接', stat.product.welded, true);
    h += trow('　　其他到货', stat.product.otherArrived, true);
    h += trow('❌ 未到货', stat.product.notArrived, false, 'red');
    h += trow('⚠️ 其他（状态空/识别不出）', stat.product.other, false, 'amber');
    h += '</div></div>';

    h += '<div class="qp-total"><div class="qp-total-title">🔧 自制支架<span class="qp-tag">共 ' + stat.made.total + ' 个</span></div><div class="qp-total-list">';
    h += trow('✅ 已预制', stat.made.made);
    h += trow('　　已预制', stat.made.preMade, true);
    h += trow('　　已到现场', stat.made.onSite, true);
    h += trow('　　已安装', stat.made.installed, true);
    h += trow('　　已焊接', stat.made.welded, true);
    h += trow('　　其他', stat.made.otherMade, true);
    h += trow('❌ 未预制', stat.made.notMade, false, 'red');
    h += trow('⚠️ 其他（状态空/识别不出）', stat.made.other, false, 'amber');
    h += '</div></div>';

    h += '<div class="qp-total"><div class="qp-total-title">⭐ 特殊支架<span class="qp-tag">共 ' + stat.special.total + ' 个</span></div><div class="qp-total-list">';
    h += trow('合计', stat.special.total);
    h += '</div></div>';
    return h;
  }

  function openBracketStat() {
    if (!S.d1) { loadD1().then(openBracketStat); return; }
    var stat = computeBracketStats(S.d1 || {});
    APP.modal({
      title: '📊 支架总览明细', sub: '共 ' + stat.total + ' 个 · 成品 ' + stat.product.total +
        ' / 自制 ' + stat.made.total + ' / 特殊 ' + stat.special.total, wide: true,
      body: bracketStatHtml(stat)
    });
  }

  function trow(label, v, weak, color, gap) {
    var style = (gap ? 'margin-top:6px;' : '') + (weak ? 'font-weight:400;' : '');
    var c = color === 'red' ? 'color:#b91c1c' : (color === 'amber' ? 'color:#b45309' : '');
    return '<div class="qp-trow" style="' + style + c + '"><span>' + label + '</span><b>' + v + '<i>个</i></b></div>';
  }

  function computeBracketStats(data1) {
    var stat = {
      total: 0,
      product: { total: 0, arrived: 0, arrivedClaimed: 0, arrivedNotClaimed: 0, onSite: 0, installed: 0, welded: 0, otherArrived: 0, notArrived: 0, other: 0 },
      made: { total: 0, made: 0, preMade: 0, onSite: 0, installed: 0, welded: 0, otherMade: 0, notMade: 0, other: 0 },
      special: { total: 0 }
    };
    Object.keys(data1 || {}).forEach(function (key) {
      var item = data1[key];
      var raw = (item && item.status) ? String(item.status) : '';
      if (!raw) return;
      var status = raw.replace(/己/g, '已').trim();
      var isSpecial = status.indexOf('特殊') !== -1;
      var isProduct = status.indexOf('成品') !== -1;
      var isMade = status.indexOf('自制') !== -1;
      var parts = status.split('-');
      var state = parts.length >= 3 ? parts.slice(2).join('-').trim() : '';

      if (isSpecial) { stat.special.total++; stat.total++; return; }

      if (isProduct) {
        stat.product.total++; stat.total++;
        if (state.indexOf('未到货') !== -1 || state.indexOf('未到') !== -1) { stat.product.notArrived++; return; }
        if (state.indexOf('到货已领') !== -1) { stat.product.arrived++; stat.product.arrivedClaimed++; return; }
        if (state.indexOf('到货未领') !== -1) { stat.product.arrived++; stat.product.arrivedNotClaimed++; return; }
        if (state.indexOf('已到') !== -1) { stat.product.arrived++; stat.product.onSite++; return; }
        if (state.indexOf('已安装') !== -1) { stat.product.arrived++; stat.product.installed++; return; }
        if (state.indexOf('已焊接') !== -1) { stat.product.arrived++; stat.product.welded++; return; }
        if (state.indexOf('已') !== -1) { stat.product.arrived++; stat.product.otherArrived++; return; }
        stat.product.other++;
        return;
      }
      if (isMade) {
        stat.made.total++; stat.total++;
        if (state.indexOf('未预制') !== -1) { stat.made.notMade++; return; }
        if (state.indexOf('已焊接') !== -1) { stat.made.welded++; stat.made.made++; return; }
        if (state.indexOf('已预制') !== -1) { stat.made.made++; stat.made.preMade++; return; }
        if (state.indexOf('已安装') !== -1) { stat.made.made++; stat.made.installed++; return; }
        if (state.indexOf('已到') !== -1) { stat.made.made++; stat.made.onSite++; return; }
        if (state.indexOf('已') !== -1) { stat.made.made++; stat.made.otherMade++; return; }
        stat.made.other++;
      }
    });
    return stat;
  }

  // ==================================================================
  //  ④ 阀门
  // ==================================================================
  function paneValve() {
    return '<div class="q-pane hide" data-pane="valve">' +
      '<div class="qp-bar">' +
        '<input class="inp grow lg" id="vInput" placeholder="输入阀门位号，如 552-GV-1001" autocomplete="off" spellcheck="false">' +
        '<button class="mini solid" id="vGo" style="padding:8px 18px">查阀门</button>' +
        '<button class="mini" id="vRefresh">🔄 刷新阀门数据</button>' +
        '<span class="count" id="vCount"></span>' +
      '</div>' +
      '<div class="qp-quick" id="vQuick">' +
        ['552-GV-', '566-GV-', '563-GV-', '570-GV-', '565-GV-', '554-GV-'].map(function (p) {
          return '<button data-vq="' + p + '">' + p + '</button>';
        }).join('') +
      '</div>' +
      '<div class="qp-scroll" id="vList"><div class="empty"><span class="big-ico">🚪</span>输入阀门位号查询并录入焊口 / 序列号</div></div>' +
      '<div class="qp-scroll qp-total-area" id="vTotal"></div>' +
    '</div>';
  }

  function bindValve() {
    $('vQuick').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-vq]') : null;
      if (!b) return;
      $('vInput').value = b.getAttribute('data-vq');
      $('vInput').focus();
    });
    $('vGo').addEventListener('click', searchValve);
    $('vInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') searchValve(); });
    // 模糊匹配候选按钮：点选后填入完整位号并查询
    $('vList').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-vpick]') : null;
      if (!b) return;
      $('vInput').value = b.getAttribute('data-vpick');
      searchValve();
    });
    $('vTotal').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-vstat]') : null;
      if (b) openValveStat();
    });
    $('vRefresh').addEventListener('click', function () {
      var b = this; b.disabled = true; b.textContent = '⏳ 刷新中…';
      Promise.all([APP.repoFile('data2.json'), APP.file('data5.json', true)]).then(function (r) {
        S.d2 = r[0] || {}; S.d5 = r[1] || { list: [] };
        b.disabled = false; b.textContent = '🔄 刷新阀门数据';
        drawValveTotal();
        var q = $('vInput').value.trim();
        if (q) searchValve();
        APP.toast('阀门数据已刷新', 'ok');
      });
    });
  }

  function loadD2() {
    return Promise.all([APP.repoFile('data2.json'), APP.file('data5.json')]).then(function (r) {
      S.d2 = r[0] || {}; S.d5 = r[1] || { list: [] };
      return S.d2;
    });
  }

  function valveDetail(tag) {
    var base = (S.d2 || {})[tag];
    if (!base) return null;
    var live = APP.valves[tag] || {};
    return {
      subItem: base.subItem || '',
      lineNo: base.lineNo || '',
      valveName: base.valveName || '',
      valveTag: base.valveTag || tag,
      valveId: base.valveId || '',
      diameter: base.diameter || '',
      pressure: base.pressure || '',
      weldNo1: (live.weldNo1 !== undefined && live.weldNo1 !== '' ? live.weldNo1 : base.weldNo1) || '',
      weldNo2: (live.weldNo2 !== undefined && live.weldNo2 !== '' ? live.weldNo2 : base.weldNo2) || '',
      serialNo: (live.serialNo !== undefined && live.serialNo !== '' ? live.serialNo : base.serialNo) || '',
      user: live.user || base.user || ''
    };
  }

  function searchValve() {
    var q = ($('vInput').value || '').trim();
    if (!q) {
      $('vList').innerHTML = '<div class="empty"><span class="big-ico">🚪</span>输入阀门位号查询并录入焊口 / 序列号</div>';
      $('vCount').textContent = '';
      return;
    }
    var run = function () {
      var d = valveDetail(q);
      if (!d) {
        // 精确未命中 → 前缀/包含模糊匹配，列出候选位号供点击
        var qu = q.toUpperCase();
        var keys = Object.keys(S.d2 || {});
        var cand = keys.filter(function (k) { return k.toUpperCase().indexOf(qu) === 0; });
        if (cand.length === 0) cand = keys.filter(function (k) { return k.toUpperCase().indexOf(qu) !== -1; });
        cand.sort();
        if (cand.length) {
          $('vCount').textContent = '匹配 ' + cand.length + ' 个，点选查看';
          var shown = cand.slice(0, 300);
          $('vList').innerHTML = '<div class="qp-rc"><div class="qp-row"><span class="qp-label">' +
            '🔎 含 "<b>' + esc(q) + '</b>" 的位号（' + cand.length + '）</span></div>' +
            '<div style="display:flex;flex-wrap:wrap;gap:6px;padding:8px 4px">' +
            shown.map(function (k) {
              return '<button class="mini" data-vpick="' + esc(k) + '" style="padding:5px 10px">' + esc(k) + '</button>';
            }).join('') + '</div>' +
            (cand.length > shown.length ? '<div class="hint" style="padding:4px">仅显示前 ' + shown.length + ' 个，请输入更完整位号缩小范围</div>' : '') +
            '</div>';
          return;
        }
        $('vList').innerHTML = '<div class="empty"><span class="big-ico">🔎</span>未找到阀门位号 "<b>' + esc(q) + '</b>"<br>' +
          '<span class="hint">请检查阀门位号是否完整</span></div>';
        $('vCount').textContent = '';
        return;
      }
      S.vHit = d;
      $('vCount').textContent = '阀门位号：' + q;
      $('vList').innerHTML = '<div class="qp-rc">' +
        row('子项号', esc(d.subItem || '—')) +
        row('管线号', '<span class="qp-line">' + esc(d.lineNo || '—') + '</span>') +
        row('阀门名称', esc(d.valveName || '—')) +
        row('阀门位号', '<span style="color:#065f46;font-weight:600">' + esc(d.valveTag) + '</span>') +
        row('阀门ID', esc(d.valveId || '—')) +
        row('直径', d.diameter ? 'DN' + esc(d.diameter) : '—') +
        row('公称压力', esc(d.pressure || '—')) +
        row('焊口号1', d.weldNo1 ? esc(d.weldNo1) : '<span class="hint">未录入</span>') +
        row('焊口号2', d.weldNo2 ? esc(d.weldNo2) : '<span class="hint">未录入</span>') +
        row('阀门序列号', d.serialNo ? esc(d.serialNo) : '<span class="hint">未录入</span>') +
        row('录入人', d.user ? esc(d.user) : '<span class="hint">未记录</span>') +
        '<div class="qp-row qp-row-note"><span class="qp-label">📝 录入</span><span class="qp-value">' +
          '<button class="mini green" data-act="ventry" data-tag="' + esc(q) + '">✏️ 录入数据</button>' +
        '</span></div>' +
      '</div>';
    };
    if (!S.d2) loadD2().then(function () { APP.refreshLive().then(run); });
    else run();
  }

  // 阀门总量：页内只留一行摘要，明细 + 按规格明细全部收进弹框
  function drawValveTotal() {
    var stat = computeValveStats(S.d2 || {}, d5Map());
    S.vStat = stat;
    var h = '<div class="qp-sec">🚚 阀门总量</div>';
    h += '<div class="qp-total"><div class="qp-total-title">到货 / 安装总览<span class="qp-tag">共 ' + stat.total + ' 台</span>' +
      '<button class="mini qp-more" data-vstat="1">📋 完整明细 / 按规格</button></div>';
    h += '<div class="qp-chips">' +
      '<button data-vstat="1" style="color:#059669">📦 已到货 <b>' + stat.totalArrived + '</b></button>' +
      '<button data-vstat="1" style="color:#dc2626">❌ 未到货 <b>' + (stat.total - stat.totalArrived) + '</b></button>' +
      '<button data-vstat="1" style="color:#2563eb">✅ 已安装 <b>' + stat.installed + '</b></button>' +
      '<button data-vstat="1" style="color:#dc2626">⬜ 未安装 <b>' + stat.notInstalled + '</b></button>' +
      '</div></div>';
    $('vTotal').innerHTML = h;
  }

  function openValveStat() {
    if (!S.d2) { loadD2().then(openValveStat); return; }
    var stat = S.vStat || computeValveStats(S.d2 || {}, d5Map());
    var h = '<div class="qp-total"><div class="qp-total-title">🚚 全部到货情况<span class="qp-tag">已到 ' + stat.totalArrived + ' 台</span></div><div class="qp-total-list">';
    h += trow2('✅ 已到货', stat.totalArrived, '台');
    h += trow2('❌ 未到货', stat.total - stat.totalArrived, '台', 'red');
    h += '</div></div>';
    h += '<div class="qp-total"><div class="qp-total-title">🚪 安装状态总览<span class="qp-tag">共 ' + stat.total + ' 台</span></div><div class="qp-total-list">';
    h += trow2('✅ 已安装', stat.installed, '台');
    h += trow2('❌ 未安装', stat.notInstalled, '台', 'red');
    h += '</div></div>';
    h += '<div class="qp-sec">📋 按规格明细（已安装 / 已到货 / 未到货 · 共 ' + stat.specList.length + ' 种）</div>';
    h += '<div style="margin:6px 0 8px"><input class="inp" id="vSpecQ" placeholder="🔍 输入阀门代码或直径搜索" style="width:100%"></div>';
    h += '<div id="vSpecList">' + vSpecHtml(stat.specList) + '</div>';
    var m = APP.modal({
      title: '📊 阀门到货 / 安装明细',
      sub: '共 ' + stat.total + ' 台 · 已到 ' + stat.totalArrived + ' · 已装 ' + stat.installed,
      wide: true, body: h
    });
    m.root.querySelector('#vSpecQ').addEventListener('input', function () {
      var q = this.value.trim().toUpperCase();
      var list = stat.specList.filter(function (x) {
        if (!q) return true;
        return [x.name, x.valveId, x.diameter].join(' ').toUpperCase().indexOf(q) !== -1;
      });
      m.root.querySelector('#vSpecList').innerHTML = vSpecHtml(list);
    });
  }

  function trow2(label, v, unit, color) {
    var c = color === 'red' ? 'color:#b91c1c' : '';
    return '<div class="qp-trow" style="' + c + '"><span>' + label + '</span><b>' + v + '<i>' + unit + '</i></b></div>';
  }

  function vSpecHtml(list) {
    if (!list.length) return '<div class="empty">没有匹配的规格</div>';
    return list.map(function (x) {
      var notArrived = Math.max(0, x.total - x.arrived);
      return '<div class="qp-card">' +
        '<div class="qp-card-head"><b>🔹 ' + esc(x.name) + ' <span class="chip">' + esc(x.valveId) + '</span></b>' +
          '<span class="hint">DN' + esc(x.diameter) + '</span></div>' +
        '<div class="qp-spec">' +
          '<div><span>总量</span><b>' + x.total + '</b><i>台</i></div>' +
          '<div><span style="color:#2563eb">✅ 已安装</span><b style="color:#2563eb">' + x.installed + '</b><i>台</i></div>' +
          '<div><span style="color:#059669">📦 已到货</span><b style="color:#059669">' + x.arrived + '</b><i>台</i></div>' +
          '<div><span style="color:#dc2626">❌ 未到货</span><b style="color:#dc2626">' + notArrived + '</b><i>台</i></div>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  function d5Map() {
    var map = {};
    ((S.d5 && S.d5.list) || []).forEach(function (item) {
      var key = (item.name || '') + '|' + (item.valveId || '') + '|' + (item.diameter || '');
      map[key] = Number(item.arrived) || 0;
    });
    return map;
  }

  function computeValveStats(data2, d5) {
    var stat = { total: 0, installed: 0, notInstalled: 0, totalArrived: 0, specList: [] };
    var specMap = {};
    Object.keys(data2 || {}).forEach(function (tag) {
      var v = data2[tag];
      if (!v) return;
      stat.total++;
      // 已录序列号 = 已安装（与原版一致）
      var live = APP.valves[tag] || {};
      var serialNo = (live.serialNo || v.serialNo || '').trim();
      var isInstalled = !!serialNo;
      if (isInstalled) stat.installed++; else stat.notInstalled++;

      var name = v.valveName || '';
      var valveId = v.valveId || '';
      var diameter = v.diameter || '';
      var groupKey = name + '|' + valveId + '|' + diameter;
      if (!specMap[groupKey]) {
        specMap[groupKey] = { name: name, valveId: valveId, diameter: diameter, total: 0, installed: 0, notInstalled: 0, arrived: 0, _q: false };
      }
      specMap[groupKey].total++;
      if (isInstalled) specMap[groupKey].installed++; else specMap[groupKey].notInstalled++;
      if (!specMap[groupKey]._q) {
        specMap[groupKey].arrived = d5[groupKey] !== undefined ? Number(d5[groupKey]) : 0;
        specMap[groupKey]._q = true;
      }
    });
    Object.keys(specMap).forEach(function (k) {
      var i = specMap[k];
      stat.specList.push({
        name: i.name, valveId: i.valveId, diameter: i.diameter,
        total: i.total, installed: i.installed, notInstalled: i.notInstalled,
        arrived: i.total
      });
    });
    stat.specList.sort(function (a, b) {
      if (a.name !== b.name) return a.name.localeCompare(b.name);
      if (a.valveId !== b.valveId) return a.valveId.localeCompare(b.valveId);
      return (parseInt(a.diameter) || 0) - (parseInt(b.diameter) || 0);
    });
    // 到货全部按已到货显示（阀门台账内全部视为已到货）
    stat.totalArrived = stat.total;
    return stat;
  }

  // ==================================================================
  //  ⑤ 壁厚
  // ==================================================================
  var DN_LIST = ['DN6','DN8','DN10','DN15','DN20','DN25','DN32','DN40','DN50','DN65','DN80','DN90','DN100','DN125','DN150','DN200','DN250','DN300','DN350','DN400','DN450','DN500','DN550','DN600','DN650','DN700','DN750','DN800','DN850','DN900','DN950','DN1000'];
  var SCH_LIST = ['SCH5S','SCH10S','SCH40S','SCH80S','SCH10','SCH20','SCH30','STD','SCH40','SCH60','XS','SCH80','SCH100','SCH120','SCH140','SCH160','XXS'];

  function paneThick() {
    return '<div class="q-pane hide" data-pane="thick">' +
      '<div class="qp-bar">' +
        '<input class="inp grow lg" id="tInput" placeholder="输入公称直径，如 DN100 或 100" autocomplete="off" spellcheck="false">' +
        '<button class="mini solid" id="tGo" style="padding:8px 18px">查询</button>' +
        '<button class="mini" id="tRefresh">🔄 刷新壁厚表</button>' +
        '<span class="count" id="tCount"></span>' +
      '</div>' +
      '<div class="qp-scroll">' +
        '<div class="qp-sec">💡 快速选择公称直径</div>' +
        '<div class="qp-dn">' + DN_LIST.map(function (d) { return '<button data-dn="' + d + '">' + d + '</button>'; }).join('') + '</div>' +
        '<div class="qp-sec">💡 选择壁厚代码</div>' +
        '<div class="qp-sch">' + SCH_LIST.map(function (s) { return '<button data-sch="' + s + '">' + s + '</button>'; }).join('') + '</div>' +
        '<div id="tResult"></div>' +
        bendCard() +
      '</div>' +
    '</div>';
  }

  function bendCard() {
    var nps = ['1/2','3/4','1','1-1/4','1-1/2','2','2-1/2','3','4','5','6','8','10','12','14','16','18','20','24'];
    return '<div class="qp-bend">' +
      '<div class="qp-bend-head">⚙️ 弯头计算器 <span>1.5D</span></div>' +
      '<div class="hint" style="margin-bottom:10px">ASME B16.9 长半径 · 任意角度 · 支持自定义管径</div>' +
      '<div class="qp-field"><label>📋 标准公称尺寸 (NPS)</label>' +
        '<select class="inp" id="bendNps">' + nps.map(function (n) {
          return '<option value="' + n + '"' + (n === '4' ? ' selected' : '') + '>' + n + '"</option>';
        }).join('') + '</select></div>' +
      '<div class="qp-field"><label>✏️ 或手动输入公称尺寸</label>' +
        '<input class="inp" id="bendCustom" placeholder="例如 1-1/4, 2.5, 4, 6"></div>' +
      '<div class="qp-field"><label>📐 弯头角度 (°)</label>' +
        '<input class="inp" id="bendAngle" type="number" value="90" min="1" max="179.9" step="0.1"></div>' +
      '<div class="qp-ops"><button class="mini solid" id="bendCalc" style="padding:7px 20px">计算</button>' +
        '<button class="mini" id="bendReset">重置</button>' +
        '<span class="chip" id="bendR">R = 152.4 mm</span></div>' +
      '<div class="qp-bend-res">' +
        '<div><span>🔹 中心到端面 A</span><b id="bendA">152.4<i>mm</i></b></div>' +
        '<div><span>📏 弧长 L</span><b id="bendL">239.39<i>mm</i></b></div>' +
      '</div>' +
      '<div class="qp-err hide" id="bendErr"></div>' +
    '</div>';
  }

  function loadThick() {
    Promise.all([APP.file('schedule.json'), APP.file('elbow.json')]).then(function (r) {
      S.d8 = r[0] || {};
      S.elbow = r[1] || {};
      $('tCount').textContent = Object.keys(S.d8).length + ' 个口径';
      initBend();
    });
  }

  function bindThick() {
    $('tGo').addEventListener('click', searchThick);
    $('tInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') searchThick(); });
    $('tRefresh').addEventListener('click', function () {
      var b = this; b.disabled = true; b.textContent = '⏳ 刷新中…';
      Promise.all([APP.file('schedule.json', true), APP.file('elbow.json', true)]).then(function (r) {
        S.d8 = r[0] || {}; S.elbow = r[1] || {};
        b.disabled = false; b.textContent = '🔄 刷新壁厚表';
        APP.toast('壁厚表已刷新', 'ok');
      });
    });
    $('tInput').closest('.q-pane').addEventListener('click', function (e) {
      var t = e.target.closest ? e.target.closest('[data-dn],[data-sch]') : null;
      if (!t) return;
      if (t.hasAttribute('data-dn')) {
        S.dn = t.getAttribute('data-dn');
        Array.prototype.forEach.call(this.querySelectorAll('[data-dn]'), function (b) { b.classList.toggle('active', b === t); });
        $('tInput').value = S.dn;
        if (S.d8 && S.d8[S.dn]) renderThick(S.dn, S.d8[S.dn]);
      } else {
        S.sch = t.getAttribute('data-sch');
        Array.prototype.forEach.call(this.querySelectorAll('[data-sch]'), function (b) { b.classList.toggle('active', b === t); });
        if (S.dn && S.d8 && S.d8[S.dn]) renderThick(S.dn, S.d8[S.dn]);
      }
    });
  }

  // ==================================================================
  //  ⑥ 委托（只读查询：静态库 commission.json + 动态库点口状态）
  // ==================================================================
  var C = { items: [], live: {}, repair: {}, loaded: false, q: '', date: '', filter: '', rpFilter: '' };

  function cId(r) {
    return r.id || ['图纸号', '管线号', '焊口号', '直径', '焊工号', '日期'].map(function (k) { return r[k] || ''; }).join('|');
  }
  function cDot(r) {
    var live = C.live[cId(r)];
    if (live && live['状态']) return { s: live['状态'], d: live['日期'] || '', u: live.user || '' };
    var s = r['点口状态'] || '';
    if (s && s !== '未点') return { s: s, d: r['点口日期'] || '', u: r['点口操作人'] || '' };
    return { s: '', d: '', u: '' };
  }
  function cNeedRepair(r) {
    var rt = String(r['RT状态'] || '');
    return !!rt && rt !== '合格';
  }
  function cRepair(r) {
    var v = C.repair[cId(r)];
    if (v && v['状态']) return { s: v['状态'], d: v['日期'] || '', u: v.user || '' };
    var s = r['返修状态'] || '';
    if (s) return { s: s, d: r['返修日期'] || '', u: r['返修操作人'] || '' };
    if (cNeedRepair(r)) return { s: '未返修', d: '', u: '' };
    return { s: '', d: '', u: '' };
  }

  function paneCommission() {
    return '<div class="q-pane hide" data-pane="commission">' +
      '<div class="qp-bar">' +
        '<input class="inp grow lg" id="cmInput" placeholder="图纸号 / 管线号 / 焊口号 / 焊工号" autocomplete="off" spellcheck="false">' +
        '<select class="inp" id="cmDate"><option value="">全部日期</option></select>' +
        '<select class="inp" id="cmFilter"><option value="">全部点口</option><option value="已点">已点</option><option value="未点">未点</option></select>' +
        '<select class="inp" id="cmRpFilter"><option value="">全部返修</option><option value="未返修">未返修</option><option value="已返修">已返修</option><option value="返修已点">返修已点</option></select>' +
        '<button class="mini" id="cmRefresh">🔄 刷新</button>' +
        '<span class="count" id="cmCount"></span>' +
      '</div>' +
      '<div class="qp-scroll" id="cmList"><div class="empty">正在加载委托单…</div></div>' +
    '</div>';
  }

  function loadCommission(force) {
    if (C.loaded && !force) { drawCommission(); return; }
    Promise.all([
      APP.repoFile('commission.json').catch(function () { return null; }),
      APP.api('kv?action=get-commission').catch(function () { return null; }),
      APP.api('kv?action=get-repair').catch(function () { return null; })
    ]).then(function (res) {
      C.items = (res[0] && Array.isArray(res[0].items)) ? res[0].items : [];
      C.live = (res[1] && res[1].success && res[1].data) ? res[1].data : {};
      C.repair = (res[2] && res[2].success && res[2].data) ? res[2].data : {};
      C.loaded = true;
      var ds = {}; C.items.forEach(function (r) { if (r['日期']) ds[String(r['日期'])] = 1; });
      var dsel = $('cmDate');
      if (dsel) dsel.innerHTML = '<option value="">全部日期</option>' + Object.keys(ds).sort().reverse().map(function (d) {
        return '<option value="' + esc(d) + '"' + (C.date === d ? ' selected' : '') + '>' + esc(d) + '</option>';
      }).join('');
      drawCommission();
    }).catch(function (e) {
      $('cmList').innerHTML = '<div class="empty">' + esc(e.message || '加载失败') + '</div>';
    });
  }

  function drawCommission() {
    var box = $('cmList'); if (!box) return;
    var q = C.q.toUpperCase();
    var list = C.items.filter(function (r) {
      if (C.date && String(r['日期'] || '') !== C.date) return false;
      var s = cDot(r).s;
      if (C.filter === '已点' && s !== '已点') return false;
      if (C.filter === '未点' && s === '已点') return false;
      if (C.rpFilter && cRepair(r).s !== C.rpFilter) return false;
      if (!q) return true;
      return ['图纸号', '管线号', '焊口号', '焊工号'].some(function (k) {
        return String(r[k] || '').toUpperCase().indexOf(q) !== -1;
      });
    });
    var done = C.items.filter(function (r) { return cDot(r).s === '已点'; }).length;
    $('cmCount').textContent = C.items.length + ' 份委托 · 已点 ' + done + ' / 未点 ' + (C.items.length - done);
    if (!list.length) { box.innerHTML = '<div class="empty">没有符合条件的委托</div>'; return; }

    // 字段分色，与 APP 端一致
    var C_DRAW = '#85B7EB', C_PAGE = '#EF9F27', C_LINE = '#5DCAA5', C_WELD = '#AFA9EC',
        C_DIA = '#F0997B', C_WORKER = '#ED93B1', C_RTOK = '#97C459', C_RTBAD = '#EF9F27',
        C_DONE = '#5DCAA5', C_TODO = '#E24B4A';
    box.innerHTML = list.slice(0, 400).map(function (r) {
      var d = cDot(r), rp = cRepair(r), rt = String(r['RT状态'] || '');
      var rpColor = rp.s === '返修已点' ? C_DONE : (rp.s === '已返修' ? C_RTBAD : C_TODO);
      return '<div class="qp-card">' +
        '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">' +
          '<span data-cdraw="' + esc(r['图纸号'] || '') + '" style="color:' + C_DRAW + ';font-size:12px;font-weight:600;cursor:pointer;min-width:0;flex:1;white-space:normal;word-break:break-all;overflow-wrap:anywhere;line-height:1.35">' + esc(r['图纸号'] || '—') + '</span>' +
          '<span style="color:' + C_PAGE + ';font-size:12px;flex-shrink:0">' + esc(r['图纸页码'] || '') + '</span>' +
        '</div>' +
        '<div style="font-size:13px;margin-top:4px;color:var(--text)"><span style="color:' + C_LINE + '">' + esc(r['管线号'] || '') + '</span> · <span style="color:' + C_WELD + ';font-weight:600">' + esc(r['焊口号'] || '') + '</span></div>' +
        '<div style="font-size:11px;margin-top:4px"><span style="color:' + C_DIA + '">直径 ' + esc(r['直径'] || '') + '</span> · <span style="color:' + C_WORKER + '">焊工 ' + esc(r['焊工号'] || '') + '</span> · <span style="color:var(--muted)">' + esc(r['日期'] || '') + '</span></div>' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-top:7px;padding-top:7px;border-top:1px solid var(--line-soft);font-size:11px">' +
          '<span style="color:' + (rt === '合格' ? C_RTOK : C_RTBAD) + '">RT状态 ' + esc(rt || '—') + '</span>' +
          '<span style="color:' + (d.s === '已点' ? C_DONE : C_TODO) + ';font-weight:600">' + (d.s === '已点' ? '已点 ' + esc(d.d) + (d.u ? ' · ' + esc(d.u) : '') : '未点') + '</span>' +
        '</div>' +
        (cNeedRepair(r) ? '<div style="display:flex;justify-content:space-between;align-items:center;margin-top:5px;font-size:11px"><span style="color:var(--muted)">返修状态</span><span style="color:' + rpColor + ';font-weight:600">' + esc(rp.s ? rp.s + (rp.d ? ' ' + rp.d : '') + (rp.u ? ' · ' + rp.u : '') : '—') + '</span></div>' : '') +
      '</div>';
    }).join('') + (list.length > 400 ? '<div class="hint" style="text-align:center;padding:10px">仅显示前 400 条，请用筛选缩小范围</div>' : '');
  }

  function bindCommission() {
    $('cmInput').oninput = function () { C.q = this.value; drawCommission(); };
    $('cmDate').onchange = function () { C.date = this.value; drawCommission(); };
    $('cmFilter').onchange = function () { C.filter = this.value; drawCommission(); };
    $('cmRpFilter').onchange = function () { C.rpFilter = this.value; drawCommission(); };
    $('cmRefresh').onclick = function () { C.filter = ''; C.rpFilter = ''; $('cmFilter').value = ''; $('cmRpFilter').value = ''; loadCommission(true); };
    $('cmList').addEventListener('click', function (e) {
      var t = e.target.closest ? e.target.closest('[data-cdraw]') : null;
      if (!t) return;
      var no = t.getAttribute('data-cdraw') || '';
      if (window.ShellDrawings && window.ShellDrawings.search) window.ShellDrawings.search(no, '');
      else APP.toast('图纸搜索未就绪', 'err');
    });
  }

  function searchThick() {
    var v = ($('tInput').value || '').trim();
    if (!v) { $('tResult').innerHTML = '<div class="empty">请输入公称直径</div>'; return; }
    var key = v.toUpperCase().indexOf('DN') === 0 ? v.toUpperCase() : 'DN' + v.toUpperCase();
    var data = (S.d8 || {})[key];
    if (!data) { $('tResult').innerHTML = '<div class="empty">未找到 ' + esc(key) + '</div>'; return; }
    S.dn = key;
    Array.prototype.forEach.call(root().querySelectorAll('[data-dn]'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-dn') === key);
    });
    renderThick(key, data);
  }

  function renderThick(dnKey, data) {
    var thick = (S.sch && data[S.sch] !== undefined) ? data[S.sch] : '';
    var h = '<div class="qp-rc">' +
      '<div class="qp-thick-head">' +
        '<div><span>公称直径</span><b>' + esc(dnKey) + '<i>mm</i></b></div>' +
        '<div><span>外径</span><b>' + esc(data['外径'] || '—') + '<i>mm</i></b></div>' +
      '</div>' +
      row('壁厚代码', S.sch || '<span class="hint">请选择</span>') +
      (thick !== '' ? row('壁厚', '<b style="font-size:15px">' + thick + '<i style="font-size:11px;color:#6b7280"> mm</i></b>') : '') +
    '</div>';
    $('tResult').innerHTML = h;
  }

  // 弯头计算器
  function initBend() {
    var nps = $('bendNps'), custom = $('bendCustom'), angle = $('bendAngle');
    var A = $('bendA'), L = $('bendL'), R = $('bendR'), err = $('bendErr');
    if (!nps) return;

    function toRad(d) { return d * Math.PI / 180; }
    function fmt(n) { return Number(n.toFixed(2)).toString(); }

    function parseNps(input) {
      if (!input) return null;
      var s = input.trim().replace(/["']/g, '');
      var elbow = S.elbow || {};
      if (elbow[s] !== undefined) return { type: 'standard', value: elbow[s] };
      if (s.indexOf('/') !== -1 && s.indexOf('-') === -1) {
        var p = s.split('/');
        if (p.length === 2) {
          var n = parseFloat(p[0]), d = parseFloat(p[1]);
          if (!isNaN(n) && !isNaN(d) && d !== 0) {
            var v = n / d;
            for (var k in elbow) {
              if (Math.abs(parseFloat(k) - v) < 0.001) return { type: 'standard', value: elbow[k] };
            }
            return { type: 'custom', value: v };
          }
        }
      }
      if (s.indexOf('-') !== -1 && s.indexOf('/') !== -1) {
        var p2 = s.split('-');
        if (p2.length === 2) {
          var whole = parseFloat(p2[0]);
          var fp = p2[1].split('/');
          if (fp.length === 2) {
            var n2 = parseFloat(fp[0]), d2 = parseFloat(fp[1]);
            if (!isNaN(whole) && !isNaN(n2) && !isNaN(d2) && d2 !== 0) {
              var v2 = whole + n2 / d2;
              for (var k2 in elbow) {
                if (Math.abs(parseFloat(k2) - v2) < 0.001) return { type: 'standard', value: elbow[k2] };
              }
              return { type: 'custom', value: v2 };
            }
          }
        }
      }
      var num = parseFloat(s);
      if (!isNaN(num) && num > 0) {
        for (var k3 in elbow) {
          if (Math.abs(parseFloat(k3) - num) < 0.001) return { type: 'standard', value: elbow[k3] };
        }
        return { type: 'custom', value: num };
      }
      return null;
    }

    function calc() {
      err.classList.add('hide');
      var info = null;
      var cv = custom.value.trim();
      if (cv !== '') {
        info = parseNps(cv);
        if (!info) return showErr('无法解析输入的公称尺寸');
      } else {
        var Rv = (S.elbow || {})[nps.value];
        if (Rv === undefined) return showErr('数据异常');
        info = { type: 'standard', value: Rv };
      }
      var R2 = info.type === 'standard' ? info.value : 1.5 * info.value * 25.4;
      var av = angle.value.trim();
      if (av === '') return showErr('请输入角度');
      var ang = parseFloat(av);
      if (isNaN(ang) || ang <= 0 || ang >= 180) return showErr('角度需在 0°~180° 之间');
      var rad = toRad(ang);
      A.innerHTML = fmt(R2 * Math.tan(rad / 2)) + '<i>mm</i>';
      L.innerHTML = fmt(R2 * rad) + '<i>mm</i>';
      R.textContent = 'R = ' + fmt(R2) + ' mm' + (info.type === 'custom' ? '（自定义）' : '');
      R.className = 'chip ' + (info.type === 'custom' ? 'warn' : 'ok');
    }

    function showErr(msg) {
      err.textContent = msg;
      err.classList.remove('hide');
      A.innerHTML = '—<i>mm</i>';
      L.innerHTML = '—<i>mm</i>';
      R.textContent = 'R = —';
    }

    $('bendCalc').addEventListener('click', calc);
    $('bendReset').addEventListener('click', function () {
      nps.value = '4'; custom.value = ''; angle.value = '90';
      err.classList.add('hide');
      calc();
    });
    nps.addEventListener('change', function () { custom.value = ''; calc(); });
    var timer = null;
    function auto() {
      clearTimeout(timer);
      timer = setTimeout(function () {
        var av = angle.value.trim();
        if (av !== '' && !isNaN(parseFloat(av))) {
          var a = parseFloat(av);
          if (a > 0 && a < 180) calc();
        }
      }, 300);
    }
    angle.addEventListener('input', auto);
    custom.addEventListener('input', auto);
    calc();
  }

  // ==================================================================
  //  弹层：支架状态 / 阀门状态 / 备注 / 阀门录入 / 焊口 / 尾项
  // ==================================================================
  function bracketIds(it) {
    var seen = {}, ids = [];
    function add(raw) {
      var id = String(raw == null ? '' : raw).replace(/[^\x00-\x7F].*$/, '').replace(/[^0-9A-Za-z\-]/g, '').trim();
      if (!id || seen[id]) return;
      seen[id] = 1; ids.push(id);
    }
    // 图号 isoNo 唯一、管线号跨区域重复：只取 data.json 里同图号记录的 brackets。
    // 不用「状态库里所有 _管线号 结尾的 key」兜底，否则会把别的图的支架串进来。
    var src = [it];
    try {
      var iso = it.isoNo || '';
      if (iso && S.data && S.data.length) {
        var byIso = S.data.filter(function (p) { return p.isoNo === iso; });
        if (byIso.length) src = byIso;
      }
    } catch (e) {}
    src.forEach(function (p) {
      String(p.brackets || '').split(/[,，\s]+/).forEach(add);
    });
    ids.sort(function (a, b) { return a < b ? -1 : (a > b ? 1 : 0); });
    return ids;
  }

  var BRACKET_CATS = ['全部', '已安装', '已焊接', '已到', '已预制', '其他'];
  function category(s) {
    if (!s) return '其他';
    if (s.indexOf('已安装') !== -1 || s.indexOf('已验收') !== -1) return '已安装';
    if (s.indexOf('已焊接') !== -1 || s.indexOf('己焊接') !== -1 ||
        s.indexOf('焊接完成') !== -1 || s.indexOf('己焊完') !== -1) return '已焊接';
    // 到货/到货已领/到货未领/未到货 全部归「其他」，不进「已到」
    if (s.indexOf('到货') !== -1) return '其他';
    if (s.indexOf('已到') !== -1 || s.indexOf('己到') !== -1) return '已到';
    if (s.indexOf('已预制') !== -1) return '已预制';
    return '其他';
  }

  function showBrackets(it) {
    var m = APP.modal({
      title: '📊 ' + (it.lineNo || '') + ' · 所有支架状态', wide: true,
      sub: (it.isoNo ? it.isoNo + ' ｜ ' : '') + (it.subItem ? '子项 ' + it.subItem + ' ｜ ' : '') + '读取中…',
      body: '<div class="empty">读取中…</div>',
      foot: [
        { label: '📋 复制全部', onClick: function () { copyBracketList(m._rows, it); } },
        { label: '🔄 刷新状态', onClick: function () { reloadBrackets(it, m); } }
      ]
    });
    m._bracketFilter = '全部';
    m.body.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-bstat]') : null;
      if (!b) return;
      m._bracketFilter = b.getAttribute('data-bstat') || '全部';
      renderBracketBody(it, m);
    });
    fillBrackets(it, m);
  }

  function fillBrackets(it, m) {
    var ensure = S.d1 ? Promise.resolve(S.d1) : loadD1();
    ensure.then(function () {
      var ids = bracketIds(it);
      var rows = ids.map(function (id) {
        var rec = (S.d1 || {})[id + '_' + (it.lineNo || '')] || {};
        var nv = (APP.notes[id + '_' + (it.lineNo || '')] && APP.notes[id + '_' + (it.lineNo || '')].notes) || [];
        return { id: id, status: rec.status || '', user: rec.user || '', time: rec.updateTime || '', notes: nv };
      });
      m._rows = rows;
      renderBracketBody(it, m);
    });
  }

  function renderBracketBody(it, m) {
    var rows = m._rows || [];
    var filter = m._bracketFilter || '全部';
    var counts = {};
    rows.forEach(function (r) { var c = category(r.status); counts[c] = (counts[c] || 0) + 1; });
    var filters = BRACKET_CATS.map(function (c) {
      var n = c === '全部' ? rows.length : (counts[c] || 0);
      return '<button type="button" data-bstat="' + c + '"' + (filter === c ? ' class="active"' : '') +
        '>' + c + ' <b>' + n + '</b></button>';
    }).join('');
    var setCount = rows.filter(function (r) { return !!r.status; }).length;

    var h = '<div class="qp-total"><div class="qp-total-title">共 <b>' + rows.length + '</b> 个支架，已录状态 <b>' + setCount +
      '</b> 个，未设置 <b>' + (rows.length - setCount) + '</b> 个</div>' +
      '<div class="qp-chips qpf">' + filters + '</div></div>';

    var shown = filter === '全部' ? rows : rows.filter(function (r) { return category(r.status) === filter; });
    if (!rows.length) {
      h += '<div class="empty">这条管线没有登记支架<br><span class="hint">data.json 的 brackets 为空，状态库里也没有该管线号记录</span></div>';
    } else if (!shown.length) {
      h += '<div class="empty">「' + esc(filter) + '」分类暂无支架</div>';
    } else {
      h += shown.map(function (r, i) {
        var cls = statusClass(r.status);
        var noteHtml = r.notes.length
          ? '<div class="qp-note-box">' + r.notes.slice(0, 5).map(function (n) {
              return '<div>' + esc(n.note) + (n.user ? ' <span style="color:#6b7280">— ' + esc(n.user) + '</span>' : '') +
                '<span style="color:#9ca3af;font-size:10.5px;margin-left:6px">' + esc(APP.time(n.time)) + '</span></div>';
            }).join('') + (r.notes.length > 5 ? '<div class="hint">还有 ' + (r.notes.length - 5) + ' 条更早备注</div>' : '') + '</div>'
          : '';
        return '<div class="qp-bitem">' +
          '<div style="min-width:0;flex:1">' +
            '<div class="qp-bid">' + (i + 1) + '. ' + esc(r.id) +
              (window.BracketForm ? BracketForm.button(r.id) : '') + '</div>' +
            (r.user || r.time ? '<div class="hint">' + esc([r.user ? '录入：' + r.user : '', r.time].filter(Boolean).join(' · ')) + '</div>' : '') +
            noteHtml +
          '</div>' +
          '<div class="qp-bright">' +
            '<span class="chip ' + cls + '">' + esc(r.status || '未设置') + '</span>' +
            '<div style="margin-top:6px"><button class="mini" data-act="note" data-b="' + esc(r.id) + '" data-p="' + esc(it.lineNo || '') + '">➕ 备注</button>' +
            (r.notes.length ? ' <button class="mini danger" data-act="clr-note" data-b="' + esc(r.id) + '" data-p="' + esc(it.lineNo || '') + '">清空</button>' : '') +
            '</div>' +
          '</div>' +
        '</div>';
      }).join('');
    }
    m.body.innerHTML = h;
    m.root.querySelector('.sub').textContent =
      (it.isoNo ? it.isoNo + ' ｜ ' : '') + (it.subItem ? '子项 ' + it.subItem + ' ｜ ' : '') +
      '共 ' + rows.length + ' 个支架' + (filter === '全部' ? '' : ' · 筛选：' + filter);
  }

  function reloadBrackets(it, m) {
    APP.repoFile('data1.json').then(function (d) {
      S.d1 = d || {};
      return APP.refreshLive();
    }).then(function () {
      if (m) fillBrackets(it, m);
      drawBracketTotal();
      APP.toast('支架状态已刷新', 'ok');
    });
  }

  function copyBracketList(rows, it) {
    rows = rows || [];
    var lines = [(it.lineNo || '') + ' 全部支架状态（' + rows.length + ' 个）'];
    if (it.isoNo) lines.push('单线图号：' + it.isoNo);
    lines.push('');
    rows.forEach(function (r, i) {
      lines.push((i + 1) + '. ' + r.id + ' — ' + (r.status || '未设置') +
        (r.user || r.time ? '（' + [r.user, r.time].filter(Boolean).join(' ') + '）' : ''));
    });
    var text = lines.join('\n');
    navigator.clipboard.writeText(text).then(function () { APP.toast('已复制 ' + rows.length + ' 个支架状态', 'ok'); })
      .catch(function () { APP.toast('复制失败', 'err'); });
  }

  // 阀门状态总览（同单线图号下所有管线）
  function showValves(it) {
    var m = APP.modal({
      title: '🚪 ' + (it.lineNo || '') + ' · 所有阀门状态', wide: true,
      sub: (it.isoNo ? it.isoNo + ' ｜ ' : '') + (it.subItem ? '子项 ' + it.subItem + ' ｜ ' : '') + '读取中…',
      body: '<div class="empty">读取中…</div>',
      foot: [{ label: '📋 复制全部', onClick: function () { copyValves(m._rows, it); } }]
    });
    var ensure = S.d2 ? Promise.resolve(S.d2) : loadD2();
    ensure.then(function () {
      render();
      // 在线录入数据回来后补一次渲染（不阻塞首屏）
      APP.refreshLive().then(function () { if (m.root.parentNode) render(); });
    });

    function render() {
      var lines = {};
      if (it.lineNo) lines[it.lineNo] = 1;
      S.data.forEach(function (p) {
        if (it.isoNo && p.isoNo === it.isoNo && p.lineNo) lines[p.lineNo] = 1;
      });
      var tags = Object.keys(S.d2 || {}).filter(function (k) {
        var v = S.d2[k] || {};
        // 图纸编号(isoNo)为主匹配键，管线号(lineNo)为辅，两者任一命中即归入该管线
        if (v.isoNo && it.isoNo && v.isoNo === it.isoNo) return true;
        // 同图号下所有管线的 lineNo 集合
        if (v.lineNo && lines[v.lineNo]) return true;
        // 图纸管线号(短格式)兼容：去前缀后比对
        var short = v.lineNoShort || '';
        if (!short && v.lineNo) short = v.lineNo.replace(/^33\d\d[-/]/, '');
        if (short) {
          var hit = false;
          Object.keys(lines).forEach(function (ln) {
            if (ln.replace(/^33\d\d[-/]/, '') === short) hit = true;
          });
          if (hit) return true;
        }
        return false;
      });
      tags.sort(function (a, b) { return a.localeCompare(b, 'en', { numeric: true }); });
      var rows = tags.map(function (k) {
        var base = S.d2[k] || {};
        var live = APP.valves[k] || {};
        var w1 = (live.weldNo1 || base.weldNo1 || '').trim();
        var w2 = (live.weldNo2 || base.weldNo2 || '').trim();
        var serial = (live.serialNo || base.serialNo || '').trim();
        return {
          tag: k, name: base.valveName || '',
          spec: [base.diameter ? 'DN' + base.diameter : '', base.pressure || '', base.valveId || ''].filter(Boolean).join(' · '),
          w1: w1, w2: w2, serial: serial, user: live.user || base.user || '',
          when: live.updateTime || '',
          cat: serial ? '已录序列号' : ((w1 || w2) ? '已录焊口' : '未录入')
        };
      });
      m._rows = rows;
      var counts = {};
      rows.forEach(function (r) { counts[r.cat] = (counts[r.cat] || 0) + 1; });
      var h = '<div class="qp-total"><div class="qp-total-title">共 ' + rows.length + ' 个阀门</div><div class="qp-chips">' +
        '<span class="chip ok">已录序列号 ' + (counts['已录序列号'] || 0) + '</span>' +
        '<span class="chip warn">已录焊口 ' + (counts['已录焊口'] || 0) + '</span>' +
        '<span class="chip bad">未录入 ' + (counts['未录入'] || 0) + '</span>' +
      '</div></div>';
      if (!rows.length) {
        h += '<div class="empty">这条管线没有阀门记录</div>';
      } else {
        h += rows.map(function (r, i) {
          var cls = r.cat === '已录序列号' ? 'ok' : (r.cat === '未录入' ? 'bad' : 'warn');
          var bits = [];
          if (r.w1 || r.w2) bits.push('焊口 ' + [r.w1, r.w2].filter(Boolean).join(' / '));
          if (r.serial) bits.push('序列号 ' + r.serial);
          if (r.user) bits.push('录入 ' + r.user);
          if (r.when) bits.push(APP.time(r.when));
          return '<div class="qp-bitem">' +
            '<div style="min-width:0;flex:1">' +
              '<div class="qp-bid">' + (i + 1) + '. ' + esc(r.tag) + '</div>' +
              (r.name || r.spec ? '<div class="hint">' + esc([r.name, r.spec].filter(Boolean).join(' · ')) + '</div>' : '') +
              (bits.length ? '<div class="hint">' + esc(bits.join(' · ')) + '</div>' : '') +
            '</div>' +
            '<div class="qp-bright"><span class="chip ' + cls + '">' + r.cat + '</span>' +
              '<div style="margin-top:6px"><button class="mini" data-act="ventry" data-tag="' + esc(r.tag) + '">✏️ 录入</button></div>' +
            '</div>' +
          '</div>';
        }).join('');
      }
      m.body.innerHTML = h;
      m.root.querySelector('.sub').textContent =
        (it.isoNo ? it.isoNo + ' ｜ ' : '') + (it.subItem ? '子项 ' + it.subItem + ' ｜ ' : '') + '共 ' + rows.length + ' 个阀门';
    }
  }

  function copyValves(rows, it) {
    var lines = [['阀门位号', '阀门名称', '规格', '焊口号1', '焊口号2', '序列号', '录入人', '更新时间', '状态']];
    (rows || []).forEach(function (r) {
      lines.push([r.tag, r.name, r.spec, r.w1, r.w2, r.serial, r.user, r.when, r.cat]);
    });
    APP.download('阀门状态_' + ((it && it.lineNo) || '') + '.csv', APP.csv(lines));
    APP.toast('已导出 CSV', 'ok');
  }

  // 备注编辑（新增 / 修改录入人 / 删除）
  function editNote(bracketId, pipeNo) {
    var key = bracketId + '_' + pipeNo;
    var nv = (APP.notes[key] && APP.notes[key].notes) || [];
    var body = document.createElement('div');
    body.innerHTML =
      '<div class="qp-row"><span class="qp-label">支架号</span><span class="qp-value mono">' + esc(bracketId) + '</span></div>' +
      '<div class="qp-row"><span class="qp-label">管线号</span><span class="qp-value mono">' + esc(pipeNo) + '</span></div>' +
      '<div class="qp-row"><span class="qp-label">录入人</span><span class="qp-value">' +
        '<input class="inp" id="ntUser" style="width:150px" value="' + esc(APP.user || '') + '">' +
        '<span class="hint">写入这条备注的署名</span></span></div>' +
      '<div style="margin-top:10px"><textarea class="inp" id="ntText" style="width:100%;min-height:96px" placeholder="例如：已安装 / 已焊接 / 待检"></textarea></div>' +
      (nv.length ? '<div style="margin-top:12px"><div class="hint" style="margin-bottom:6px">历史备注（' + nv.length + ' 条，最新的在前）</div>' +
        nv.map(function (n) {
          return '<div class="qp-note-box" style="margin-bottom:4px"><div>' + esc(n.note) +
            (n.user ? ' <span style="color:#6b7280">— ' + esc(n.user) + '</span>' : '') +
            '<span style="color:#9ca3af;font-size:10.5px;margin-left:6px">' + esc(APP.time(n.time)) + '</span></div></div>';
        }).join('') + '</div>' : '');

    var m = APP.modal({
      title: '📝 支架备注', narrow: true,
      sub: bracketId + ' / ' + pipeNo, body: body,
      foot: [
        { label: '🗑️ 清空', cls: 'danger', onClick: function (close) {
            clearNote(bracketId, pipeNo, close);
          } },
        { label: '保存', cls: 'solid', onClick: function (close) {
            var txt = m.root.querySelector('#ntText').value.trim();
            if (!txt) { APP.toast('备注内容不能为空', 'err'); return; }
            var u = m.root.querySelector('#ntUser').value.trim();
            if (u) APP.user = u;
            APP.saveNote(bracketId, pipeNo, txt).then(function (r) {
              if (r && r.success) {
                close();
                APP.toast('备注已保存', 'ok');
                APP.refreshLive().then(rerenderAll);
              } else APP.toast('保存失败：' + ((r && r.message) || '离线或接口异常'), 'err');
            });
          } }
      ]
    });
    setTimeout(function () { m.root.querySelector('#ntText').focus(); }, 40);
  }

  function clearNote(bracketId, pipeNo, onDone) {
    APP.confirm('清空「' + bracketId + ' / ' + pipeNo + '」的全部备注？删除后不可恢复。', '清空').then(function (ok) {
      if (!ok) return;
      APP.api('kv?action=delete-note&bracketId=' + encodeURIComponent(bracketId) + '&pipeNo=' + encodeURIComponent(pipeNo))
        .then(function (r) {
          if (r && r.success) {
            if (onDone) onDone();
            APP.toast('已清空 ' + (r.deleted || 0) + ' 条', 'ok');
            APP.refreshLive().then(rerenderAll);
          } else APP.toast('删除失败', 'err');
        });
    });
  }

  // 阀门录入
  function valveEntry(tag) {
    var d = valveDetail(tag) || { valveTag: tag };
    var body = document.createElement('div');
    body.innerHTML =
      '<div class="qp-row"><span class="qp-label">阀门位号</span><span class="qp-value mono" style="font-weight:600">' + esc(tag) + '</span></div>' +
      (d.valveName ? '<div class="qp-row"><span class="qp-label">阀门名称</span><span class="qp-value">' + esc(d.valveName) + '</span></div>' : '') +
      '<div class="form-row" style="margin-top:12px"><label>焊口号 1</label><input class="inp" id="veW1" value="' + esc(d.weldNo1 || '') + '"></div>' +
      '<div class="form-row"><label>焊口号 2</label><input class="inp" id="veW2" value="' + esc(d.weldNo2 || '') + '"></div>' +
      '<div class="form-row"><label>序列号</label><input class="inp" id="veSerial" value="' + esc(d.serialNo || '') + '"></div>' +
      '<div class="form-row"><label>录入人</label><input class="inp" id="veUser" value="' + esc(APP.user || '') + '"></div>' +
      '<div class="hint">保存后立即写入动态库，手机端与网页版同时可见。</div>';

    var m = APP.modal({
      title: '🚪 阀门录入', narrow: true, sub: tag, body: body,
      foot: [
        { label: '取消', onClick: function (close) { close(); } },
        { label: '💾 保存', cls: 'solid', onClick: function (close) {
            var u = m.root.querySelector('#veUser').value.trim();
            if (u) APP.user = u;
            APP.saveValve({
              valveTag: tag,
              weldNo1: m.root.querySelector('#veW1').value.trim(),
              weldNo2: m.root.querySelector('#veW2').value.trim(),
              serialNo: m.root.querySelector('#veSerial').value.trim()
            }).then(function (r) {
              if (r && r.success) {
                close();
                APP.toast('已保存：' + tag, 'ok');
                APP.refreshLive().then(rerenderAll);
              } else APP.toast('保存失败：' + ((r && r.message) || '离线或接口异常'), 'err');
            });
          } }
      ]
    });
  }

  // 焊口详情
  function showWeld(it, weld) {
    APP.weldInfo(it.isoNo, weld).then(function (info) {
      if (!info) {
        APP.modal({
          title: '🔍 焊口 ' + weld, narrow: true, sub: it.isoNo || '',
          body: '<div class="empty">data3.json 里没有这个焊口的记录<br><span class="hint">可能尚未录入焊工 / 焊口信息</span></div>'
        });
        return;
      }
      APP.modal({
        title: '🔍 焊口 ' + weld, narrow: true, sub: it.isoNo || '',
        body: '<div class="qp-row" style="align-items:flex-start"><span class="qp-label">焊口信息</span>' +
            '<span class="qp-value" style="white-space:pre-wrap;line-height:1.8">' + esc(info['焊口信息'] || '—') + '</span></div>' +
          '<div class="qp-row" style="align-items:flex-start"><span class="qp-label">焊工信息</span>' +
            '<span class="qp-value" style="white-space:pre-wrap;line-height:1.8">' + esc(info['焊工信息'] || '—') + '</span></div>'
      });
    });
  }

  // 尾项
  function addTail(it) {
    APP.prompt({
      title: '添加尾项', hint: it.lineNo + ' ｜ 子项 ' + it.subItem, multiline: true,
      placeholder: '例如：S04/S05 未找到，重新预制'
    }).then(function (txt) {
      if (!txt) return;
      APP.addTail(it.subItem, it.lineNo, txt).then(function (r) {
        if (r && r.success) {
          APP.toast('尾项已添加', 'ok');
          APP.refreshLive().then(rerenderAll);
        } else APP.toast('添加失败：' + ((r && (r.error || r.message)) || '离线'), 'err');
      });
    });
  }

  // 消除尾项（现场工人消掉；备注状态绿色显示消除人）
  function clearTail(id) {
    if (!id) return;
    if (!APP.user) {
      APP.toast('请先在「数据状态 / 设置」里设置姓名', 'err');
      return;
    }
    APP.confirm('确定消除这条尾项？消除后会记录你的姓名。', '消除').then(function (ok) {
      if (!ok) return;
      APP.clearTail(id, APP.user).then(function (r) {
        if (r && r.success) {
          APP.toast('✅ 尾项已消除', 'ok');
          APP.refreshLive().then(rerenderAll);
        } else APP.toast('消除失败：' + ((r && (r.error || r.message)) || '离线'), 'err');
      }).catch(function (e) { APP.toast('消除失败：' + (e.message || e), 'err'); });
    });
  }

  // 数据变更后刷新当前视图
  function rerenderAll() {
    if (S.tab === 'pipe' && (S.pipeQ || S.subFilter)) searchPipe();
    if (S.tab === 'bracket' && S.bHits) searchBracket();
    if (S.tab === 'valve' && S.vHit) searchValve();
    if (S.tab === 'valve') drawValveTotal();
  }

  // ==================================================================
  //  全局事件委托
  // ==================================================================
  document.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!t) return;
    var act = t.getAttribute('data-act');
    var i = Number(t.getAttribute('data-i'));
    var it = S.hits[i];

    if (act === 'drawing-no') {
      if (window.ShellDrawings && window.ShellDrawings.search) {
        window.ShellDrawings.search(t.getAttribute('data-iso'), t.getAttribute('data-ver'));
      } else APP.toast('图纸搜索未就绪', 'err');
      return;
    }
    if (act === 'note') { editNote(t.getAttribute('data-b'), t.getAttribute('data-p')); return; }
    if (act === 'clr-note') { clearNote(t.getAttribute('data-b'), t.getAttribute('data-p')); return; }
    if (act === 'ventry') { valveEntry(t.getAttribute('data-tag')); return; }
    if (act === 'bnote') { editNote(t.getAttribute('data-b'), t.getAttribute('data-p')); return; }
    if (act === 'bracket-form') {
      if (window.BracketForm) BracketForm.open(t.getAttribute('data-b'));
      return;
    }
    if (act === 'clear-tail') { clearTail(t.getAttribute('data-tid')); return; }

    if (!it) return;
    if (act === 'copy') {
      navigator.clipboard.writeText(it.isoNo || '').then(function () { APP.toast('已复制单线图号', 'ok'); })
        .catch(function () { APP.toast('复制失败', 'err'); });
    } else if (act === 'drawing') {
      if (window.ShellDrawings && window.ShellDrawings.search) window.ShellDrawings.search(it.isoNo || '', it.version || '');
      else APP.toast('图纸搜索未就绪', 'err');
    } else if (act === 'brackets') {
      showBrackets(it);
    } else if (act === 'valves') {
      showValves(it);
    } else if (act === 'weld') {
      showWeld(it, t.getAttribute('data-w'));
    } else if (act === 'tail') {
      addTail(it);
    }
  });

  // ==================================================================
  //  对外
  // ==================================================================
  window.QueryView = {
    init: function () {
      buildShell();
      APP.loadSettings();
    },
    refresh: function () { rerenderAll(); },
    go: go
  };
})();
