/**
 * 原生界面的共享数据层。
 *
 * 全部跑在外壳页面（desktop.html）里，所以能直接用 window.desktop 桥接拿设置；
 * 数据走本地服务：静态库 /data/*.json（断网可查）、动态库 /api/*（主备路由由主进程代理）。
 *
 * 这一层只负责「取数 / 写数 / 缓存」，不碰 DOM，方便查询页和控制台复用。
 */
(function () {
  'use strict';

  var APP = {
    user: '',
    backend: 'primary',
    notes: {},        // bracketId_pipeNo -> {bracketId, pipeNo, notes:[{note,time,user,key}]}
    valves: {},       // valveTag -> {weldNo1, weldNo2, serialNo, user, updateTime}
    tails: {},        // subItem_lineNo -> [{id, content, createdAt, user}]
    liveOk: { notes: false, valves: false, tails: false },
    _files: {},
    _weldInfo: null
  };

  function parseR(res) {
    return res.text().then(function (t) {
      try { return JSON.parse(t); } catch (e) { return null; }
    });
  }

  // 静态库：带内存缓存，force=true 时重新拉
  APP.file = function (name, force) {
    if (!force && APP._files[name]) return Promise.resolve(APP._files[name]);
    return fetch('/data/' + name + '?t=' + Date.now(), { cache: 'no-store' })
      .then(parseR)
      .then(function (j) {
        if (j !== null) APP._files[name] = j;
        return j;
      })
      .catch(function () { return APP._files[name] || null; });
  };

  // 源仓库里的真实文件（不走快照缓存）。
  // 工作量 / 状态 / 阀门这些"先写仓库、后推送"的数据必须基于仓库内容，
  // 否则会用旧快照把还没推送的改动覆盖掉。浏览器直开时自动退回快照。
  APP.repoFile = function (name) {
    return fetch('/local/read-json?file=' + encodeURIComponent(name))
      .then(parseR)
      .then(function (j) {
        if (j && j.ok && j.data) {
          APP._files[name] = j.data;         // 同步进内存缓存，页面其它地方也能直接用
          return j.data;
        }
        return APP.file(name, true);
      })
      .catch(function () { return APP.file(name, true); });
  };

  // 动态库（统一注入应用凭据 + 登录 JWT）
  var APP_TOKEN = 'pd-app-f174c8613578189b';
  APP.auth = { user: null, token: '' };
  try {
    APP.auth.token = localStorage.getItem('pd.auth.token') || '';
    APP.auth.user = JSON.parse(localStorage.getItem('pd.auth.user') || 'null');
  } catch (e) {}

  APP.api = function (path, opts) {
    var url = '/api/' + path + (path.indexOf('?') === -1 ? '?' : '&') + '_=' + Date.now();
    opts = opts || {};
    var h = {};
    var src = opts.headers || {};
    if (src && typeof src.forEach === 'function') src.forEach(function (v, k) { h[k] = v; });
    else if (src && typeof src === 'object') Object.keys(src).forEach(function (k) { h[k] = src[k]; });
    h['X-App-Token'] = APP_TOKEN;
    if (APP.auth.token) h['Authorization'] = 'Bearer ' + APP.auth.token;
    opts.headers = h;
    return fetch(url, opts).then(function (r) {
      // 后端 24h 验权后续签的新 token：静默更新本地登录态
      try {
        var nt = r.headers && r.headers.get && r.headers.get('X-New-Token');
        if (nt) { APP.auth.token = nt; localStorage.setItem('pd.auth.token', nt); }
      } catch (e) {}
      if (r.status === 401 && APP.auth.token) {
        APP.auth.token = ''; APP.auth.user = null;
        localStorage.removeItem('pd.auth.token');
        localStorage.removeItem('pd.auth.user');
      }
      return r;
    }).then(parseR).catch(function () { return null; });
  };

  APP.isAdmin = function () {
    return !!(APP.auth.user && (APP.auth.user.role === 'admin' || APP.auth.user.role === 'owner'));
  };
  APP.isOwner = function () { return !!(APP.auth.user && APP.auth.user.role === 'owner'); };
  APP.authLogin = function (username, password) {
    return APP.api('auth?action=login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: username, password: password })
    }).then(function (j) {
      if (j && j.success) {
        APP.auth.token = j.token || '';
        APP.auth.user = j.user || null;
        localStorage.setItem('pd.auth.token', APP.auth.token);
        localStorage.setItem('pd.auth.user', JSON.stringify(APP.auth.user));
      }
      return j;
    });
  };
  APP.authLogout = function () {
    APP.auth.token = ''; APP.auth.user = null;
    localStorage.removeItem('pd.auth.token');
    localStorage.removeItem('pd.auth.user');
  };
  APP.authRequest = function (action, body) {
    return APP.api('auth?action=' + action, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    });
  };

  APP.post = function (path, body) {
    return APP.api(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    });
  };

  // 本机能力（写源仓库文件 / 推送 Git），由主进程 local-api 提供
  APP.local = function (path, body) {
    return fetch('/local/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    }).then(parseR).catch(function () { return null; });
  };

  // 一次性拉动态库（备注 / 阀门 / 尾项），单个失败不影响其它
  APP.refreshLive = function () {
    var n = APP.api('kv?action=get-notes').then(function (j) {
      // 注意：get-notes 返回的是「bracketId_pipeNo -> {notes:[]}」映射，没有 success 字段
      if (j && typeof j === 'object' && !j.error) {
        var out = {};
        Object.keys(j).forEach(function (k) {
          var v = j[k];
          if (v && v.notes && v.notes.length) {
            // 备注按时间倒序，最新的在前
            v.notes.sort(function (a, b) { return String(b.time || '').localeCompare(String(a.time || '')); });
            out[k] = v;
          }
        });
        APP.notes = out;
        APP.liveOk.notes = true;
      }
      return APP.liveOk.notes;
    });

    var v = APP.api('kv?action=get-valves').then(function (j) {
      if (j && j.success && Array.isArray(j.data)) {
        var out = {};
        j.data.forEach(function (item) { out[item.valveTag] = item; });
        APP.valves = out;
        APP.liveOk.valves = true;
      }
      return APP.liveOk.valves;
    });

    var t = APP.api('tails?action=get-all').then(function (j) {
      if (j && typeof j === 'object' && !j.error) {
        APP.tails = j;
        APP.liveOk.tails = true;
      }
      return APP.liveOk.tails;
    });

    return Promise.all([n, v, t]).then(function () {
      return APP.liveOk;
    });
  };

  // 焊口详情（data3 很大，按需加载一次；优先读源仓库真实文件，快照兜底）
  APP.weldInfo = function (isoNo, weldNo) {
    var key = isoNo + '_' + weldNo;
    if (APP._weldInfo && APP._weldInfo[key]) return Promise.resolve(APP._weldInfo[key]);
    return APP.repoFile('data3.json').then(function (map) {
      if (!map) return null;
      APP._weldInfo = map;
      return map[key] || null;
    });
  };

  // ---- 写操作 ----
  APP.saveNote = function (bracketId, pipeNo, note) {
    return APP.post('kv?action=save-note', {
      bracketId: bracketId, pipeNo: pipeNo, note: note,
      timestamp: new Date().toLocaleString(), user: APP.user || '控制台'
    });
  };

  APP.deleteNote = function (key) {
    return APP.api('kv?action=delete-note&key=' + encodeURIComponent(key));
  };

  APP.saveValve = function (v) {
    return APP.post('kv?action=save-valve', {
      valveTag: v.valveTag, weldNo1: v.weldNo1 || '', weldNo2: v.weldNo2 || '',
      serialNo: v.serialNo || '', timestamp: new Date().toLocaleString(), user: APP.user || '控制台'
    });
  };

  APP.deleteValve = function (tag) {
    return APP.api('kv?action=delete-valve&key=' + encodeURIComponent(tag));
  };

  APP.addTail = function (subItem, lineNo, content) {
    return APP.post('tails?action=save', {
      subItem: subItem, lineNo: lineNo, content: content, user: APP.user || '控制台'
    });
  };

  APP.updateTail = function (id, content) {
    return APP.post('tails?action=update', { id: id, content: content });
  };

  APP.deleteTail = function (id) {
    return APP.api('tails?action=delete&id=' + encodeURIComponent(id), { method: 'POST' });
  };

  // 消除尾项（桌面版查询页 + 控制台）
  APP.clearTail = function (id, user) {
    return APP.post('tails?action=clear', { id: id, user: user || APP.user || '' });
  };

  // 撤销尾项消除（桌面版控制台专用，APP 端不显示入口）
  APP.undoClearTail = function (id) {
    return APP.post('tails?action=undo-clear', { id: id });
  };

  // 设置（姓名 / 线路）来自主进程
  APP.loadSettings = function () {
    if (!window.desktop || !window.desktop.settings) return Promise.resolve();
    return window.desktop.settings().then(function (s) {
      if (s) {
        APP.user = s.userName || '';
        APP.backend = s.backend || 'primary';
      }
    });
  };

  // 收到外壳推来的设置变更
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || d.source !== 'desktop-shell') return;
    if (d.type === 'set-user') APP.user = d.userName || '';
    if (d.type === 'set-backend') APP.backend = d.backend || 'primary';
  });

  // ---- 工具 ----
  APP.esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c];
    });
  };

  APP.num = function (n) {
    if (n === null || n === undefined || n === '') return '—';
    var v = Number(n);
    if (!isFinite(v)) return String(n);
    return v.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
  };

  APP.time = function (t) {
    if (!t) return '';
    var s = String(t);
    var d = new Date(s.replace(/\//g, '-').replace(' ', 'T'));
    if (isNaN(d.getTime())) return s;
    function p(x) { return x < 10 ? '0' + x : '' + x; }
    return (d.getMonth() + 1) + '/' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  };

  // 完整时间 YYYY/MM/DD HH:mm:ss，按本机时区显示
  // ISO 的 ...Z 会按 UTC 解析再转本地（如 13:22Z -> 16:22，UTC+3）；本地 toLocaleString 串原样显示
  APP.timeFull = function (t) {
    if (!t) return '';
    var s = String(t);
    // 纯日期不带时间：不经过 Date，避免 UTC 解析造成日期偏移
    if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(s)) {
      var q = s.split(/[-/]/), qp = function (x) { return x.length < 2 ? '0' + x : x; };
      return q[0] + '/' + qp(q[1]) + '/' + qp(q[2]) + ' 00:00:00';
    }
    var d = new Date(s.replace(/\//g, '-').replace(' ', 'T'));
    if (isNaN(d.getTime())) return s;
    function p(x) { return x < 10 ? '0' + x : '' + x; }
    return d.getFullYear() + '/' + p(d.getMonth() + 1) + '/' + p(d.getDate()) +
      ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  };

  APP.toast = function (msg, kind) {
    var el = document.getElementById('toast');
    if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.appendChild(el); }
    el.textContent = msg;
    el.style.background = kind === 'err' ? '#b91c1c' : (kind === 'ok' ? '#15803d' : '#1f2329');
    el.classList.remove('hidden');
    clearTimeout(APP._toastTimer);
    APP._toastTimer = setTimeout(function () { el.classList.add('hidden'); }, 2600);
  };

  APP.download = function (filename, text, mime) {
    var blob = new Blob(['\uFEFF' + text], { type: mime || 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  };

  APP.csv = function (rows) {
    return rows.map(function (r) {
      return r.map(function (c) {
        var s = c === null || c === undefined ? '' : String(c);
        return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      }).join(',');
    }).join('\r\n');
  };

  // ---- 弹层 ----
  // APP.modal({title, sub, body, wide, narrow, foot:[{label, cls, onClick(close, root)}]})
  APP.modal = function (opts) {
    opts = opts || {};
    var mask = document.createElement('div');
    mask.className = 'mask';
    var cls = 'modal' + (opts.wide ? ' wide' : '') + (opts.narrow ? ' narrow' : '') + (opts.full ? ' full' : '');
    mask.innerHTML =
      '<div class="' + cls + '">' +
        '<div class="modal-head"><div style="min-width:0">' +
          '<h3></h3><div class="sub"></div>' +
        '</div><button class="x" title="关闭">×</button></div>' +
        '<div class="modal-body"></div>' +
        (opts.foot && opts.foot.length ? '<div class="modal-foot"></div>' : '') +
      '</div>';
    mask.querySelector('h3').textContent = opts.title || '';
    mask.querySelector('.sub').textContent = opts.sub || '';
    var body = mask.querySelector('.modal-body');
    if (typeof opts.body === 'string') body.innerHTML = opts.body;
    else if (opts.body) body.appendChild(opts.body);

    function close() {
      if (mask.parentNode) mask.parentNode.removeChild(mask);
      document.removeEventListener('keydown', onKey);
    }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    mask.querySelector('.x').addEventListener('click', close);
    mask.addEventListener('mousedown', function (e) { if (e.target === mask) close(); });

    var foot = mask.querySelector('.modal-foot');
    if (foot && opts.foot) {
      var sp = document.createElement('div'); sp.className = 'sp'; foot.appendChild(sp);
      opts.foot.forEach(function (b) {
        var el = document.createElement('button');
        el.className = 'mini' + (b.cls ? ' ' + b.cls : '');
        el.textContent = b.label;
        el.addEventListener('click', function () { b.onClick && b.onClick(close, mask); });
        foot.appendChild(el);
      });
    }
    document.body.appendChild(mask);
    return { close: close, root: mask, body: body };
  };

  APP.confirm = function (msg, okLabel) {
    return new Promise(function (resolve) {
      var m = APP.modal({
        title: '确认操作', narrow: true,
        body: '<div style="font-size:13px;line-height:1.8">' + APP.esc(msg) + '</div>',
        foot: [
          { label: '取消', onClick: function (close) { close(); resolve(false); } },
          { label: okLabel || '确定', cls: 'solid', onClick: function (close) { close(); resolve(true); } }
        ]
      });
      m.root.addEventListener('mousedown', function (e) { if (e.target === m.root) resolve(false); });
    });
  };

  // 单行/多行输入。resolve(文本) 或 null
  APP.prompt = function (opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      var body = document.createElement('div');
      body.innerHTML = '<div class="hint" style="margin-bottom:8px"></div>' +
        (opts.multiline
          ? '<textarea class="inp" style="width:100%"></textarea>'
          : '<input class="inp" style="width:100%">');
      body.querySelector('.hint').textContent = opts.hint || '';
      var field = body.querySelector('input,textarea');
      field.value = opts.value || '';
      field.placeholder = opts.placeholder || '';
      var m = APP.modal({
        title: opts.title || '输入', narrow: true, body: body,
        foot: [
          { label: '取消', onClick: function (close) { close(); resolve(null); } },
          { label: opts.okLabel || '确定', cls: 'solid', onClick: function (close) {
              var v = field.value.trim(); close(); resolve(v);
            } }
        ]
      });
      setTimeout(function () { field.focus(); field.select && field.select(); }, 30);
      field.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && !opts.multiline) { e.preventDefault(); var v = field.value.trim(); m.close(); resolve(v); }
      });
      m.root.addEventListener('mousedown', function (e) { if (e.target === m.root) resolve(null); });
    });
  };

  window.APP = APP;
})();
