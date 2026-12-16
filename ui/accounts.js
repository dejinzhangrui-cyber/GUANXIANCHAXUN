/**
 * 账号管理页（工作区内嵌）：只有超级管理员 owner 可见可用。
 * 普通 / 管理员账号登录后也看不到本页。
 */
(function () {
  'use strict';
  var built = false;
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function toast(msg) {
    var t = $('toast'); if (!t) return;
    t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(t._t); t._t = setTimeout(function () { t.classList.add('hidden'); }, 3200);
  }
  function roleName(r) {
    return r === 'owner' ? '超级管理员' : (r === 'admin' ? '管理员' : '普通账号');
  }
  function fmtTime(s) {
    if (!s) return '—';
    var d = new Date(s);
    if (isNaN(d.getTime())) return esc(s);
    function p(n) { return n < 10 ? '0' + n : '' + n; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
      ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function loginView() {
    var box = $('accountsBody');
    if (!box) return;
    box.innerHTML =
      '<div style="max-width:420px;margin:40px auto;padding:24px;border:1px solid var(--border-light);border-radius:10px;background:var(--bg-card)">' +
      '<h3 style="margin-top:0">🔐 超级管理员登录</h3>' +
      '<p class="hint">账号管理只有超级管理员能进入</p>' +
      '<label style="display:block;margin:12px 0;font-size:13px">账号<br><input id="acUser" class="dialog-input" style="width:100%;box-sizing:border-box;margin-top:4px" autocomplete="off"></label>' +
      '<label style="display:block;margin:12px 0;font-size:13px">密码<br><input id="acPass" type="password" class="dialog-input" autocomplete="off" spellcheck="false" style="width:100%;box-sizing:border-box;margin-top:4px"></label>' +
      '<div id="acErr" style="color:#dc2626;font-size:12px;min-height:18px"></div>' +
      '<button class="mini primary" style="margin-top:8px;padding:8px 20px" onclick="AccountsView.login()">登录</button>' +
      '</div>';
  }

  function listView() {
    var box = $('accountsBody');
    if (!box) return;
    var u = APP.auth.user || {};
    APP.authRequest('list-users', {}).then(function (j) {
      if (!j || !j.success) {
        if (j && j.status === 401) { APP.authLogout(); loginView(); }
        else toast((j && j.message) || '读取账号失败');
        return;
      }
      var rows = (j.users || []).map(function (x) {
        var self = Number(x.id) === Number(u.uid);
        var roleSel = x.role === 'owner' ? roleName('owner') :
          '<select class="mini" onchange="AccountsView.setRole(' + x.id + ',this.value)" style="padding:2px 6px">' +
            '<option value="user"' + (x.role === 'user' ? ' selected' : '') + '>普通账号</option>' +
            '<option value="admin"' + (x.role === 'admin' ? ' selected' : '') + '>管理员</option>' +
          '</select>';
        var ops = [];
        if (x.role !== 'owner' || self) ops.push('<button class="mini" onclick="AccountsView.edit(' + x.id + ')">修改</button>');
        if (x.role !== 'owner' && !self) {
          ops.push('<button class="mini" onclick="AccountsView.toggle(' + x.id + ',' + (x.enabled ? 'false' : 'true') + ')">' + (x.enabled ? '禁用' : '启用') + '</button>');
          ops.push('<button class="mini" onclick="AccountsView.resetPwd(' + x.id + ')">重置密码</button>');
          ops.push('<button class="mini" onclick="AccountsView.del(' + x.id + ')">删除</button>');
        }
        return '<tr>' +
          '<td>' + esc(x.username) + '</td>' +
          '<td>' + esc(x.name) + '</td>' +
          '<td>' + roleSel + '</td>' +
          '<td>' + (x.enabled ? '<span style="color:#16a34a">启用</span>' : '<span style="color:#dc2626">已禁用</span>') + '</td>' +
          '<td>' + fmtTime(x.lastLogin) + '</td>' +
          '<td>' + (ops.length ? ops.join(' ') : '<span class="hint">不可操作</span>') + '</td></tr>';
      }).join('');
      box.innerHTML =
        '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px">' +
        '<div><b>当前登录：</b>' + esc(u.name || u.username || '') + '（超级管理员）</div>' +
        '<div style="display:flex;gap:8px">' +
        '<button class="mini primary" onclick="AccountsView.addDialog()">➕ 新增账号</button>' +
        '<button class="mini" onclick="APP.authLogout();AccountsView.show()">退出登录</button></div></div>' +
        '<table class="acct-tb"><thead><tr>' +
        '<th style="width:15%">账号</th><th style="width:12%">姓名</th><th style="width:13%">角色</th>' +
        '<th style="width:9%">状态</th><th style="width:20%">最后登录</th><th>操作</th>' +
        '</tr></thead><tbody>' + rows + '</tbody></table>';
    }).catch(function () { toast('网络异常'); });
  }

  function build() {
    if (built) return;
    built = true;
    // 页面容器由 desktop.html 提供
  }
  function show() {
    build();
    if (!APP.isOwner()) {
      loginView();
      return;
    }
    listView();
  }

  window.AccountsView = {
    init: build,
    show: show,
    login: function () {
      var u = ($('acUser') || {}).value || '';
      var p = ($('acPass') || {}).value || '';
      if (!u.trim() || !p) { var e = $('acErr'); if (e) e.textContent = '请输入账号和密码'; return; }
      APP.authLogin(u.trim(), p).then(function (j) {
        if (!j || !j.success) { var e = $('acErr'); if (e) e.textContent = (j && j.message) || '登录失败'; return; }
        if (!APP.isOwner()) {
          APP.authLogout();
          var e2 = $('acErr'); if (e2) e2.textContent = '该账号不是超级管理员';
          return;
        }
        listView();
        toast('✅ 登录成功');
      }).catch(function () { toast('网络异常'); });
    },
    addDialog: function () {
      var body =
        '<div style="display:grid;gap:10px;max-width:420px">' +
        '<label>账号 <input id="newUser" class="dialog-input" style="width:100%;box-sizing:border-box;margin-top:4px" autocomplete="off"></label>' +
        '<label>姓名 <input id="newName" class="dialog-input" style="width:100%;box-sizing:border-box;margin-top:4px"></label>' +
        '<label>初始密码 <input id="newPass" type="password" class="dialog-input" autocomplete="new-password" spellcheck="false" style="width:100%;box-sizing:border-box;margin-top:4px"></label>' +
        '<label>角色 <select id="newRole" class="mini" style="width:100%;padding:6px;margin-top:4px">' +
          '<option value="user">普通账号（同游客功能）</option>' +
          '<option value="admin">管理员（可改/删/撤销尾项）</option>' +
        '</select></label>' +
        '<div class="hint">密码至少 6 位，新增后账号即可登录。</div>' +
        '</div>';
      APP.modal({
        title: '新增账号', sub: '创建后立即可用',
        body: body, narrow: true,
        foot: [
          { label: '取消', onClick: function (close) { close(); } },
          { label: '新增', cls: 'solid', onClick: function (close, root) {
            var u = (root.querySelector('#newUser') || {}).value || '';
            var n = (root.querySelector('#newName') || {}).value || '';
            var p = (root.querySelector('#newPass') || {}).value || '';
            var r = (root.querySelector('#newRole') || {}).value || 'user';
            if (!u.trim() || !n.trim() || !p) { toast('账号、姓名、密码必填'); return; }
            if (p.length < 6) { toast('密码至少 6 位'); return; }
            APP.authRequest('add-user', { username: u.trim(), name: n.trim(), password: p, role: r }).then(function (j) {
              if (!j || !j.success) { toast((j && j.message) || '新增失败'); return; }
              close();
              toast('✅ 已新增 ' + n.trim());
              listView();
            }).catch(function () { toast('网络异常'); });
          } }
        ]
      });
    },
    toggle: function (id, enable) {
      APP.authRequest(enable ? 'enable-user' : 'disable-user', { id: id }).then(function (j) {
        if (!j || !j.success) { toast((j && j.message) || '操作失败'); return; }
        toast('✅ 已更新');
        listView();
      });
    },
    resetPwd: function (id) {
      APP.prompt({ title: '重置密码', hint: '输入新密码（至少6位）', placeholder: '新密码' }).then(function (p) {
        if (!p) return;
        if (p.length < 6) { toast('密码至少6位'); return; }
        APP.authRequest('reset-password', { id: id, password: p }).then(function (j) {
          if (!j || !j.success) { toast((j && j.message) || '重置失败'); return; }
          toast('✅ 密码已重置');
          listView();
        });
      });
    },
    setRole: function (id, role) {
      APP.authRequest('set-role', { id: id, role: role }).then(function (j) {
        if (!j || !j.success) { toast((j && j.message) || '设置失败'); listView(); return; }
        toast('✅ 角色已更新');
        listView();
      });
    },
    edit: function (id) {
      APP.authRequest('list-users', {}).then(function (j) {
        if (!j || !j.success) { toast((j && j.message) || '读取账号失败'); return; }
        var x = (j.users || []).filter(function (a) { return Number(a.id) === Number(id); })[0];
        if (!x) { toast('账号不存在'); return; }
        var self = Number(x.id) === Number((APP.auth.user || {}).uid);
        var body =
          '<div style="display:grid;gap:10px;max-width:420px">' +
          '<label>账号 <input id="edUser" class="dialog-input" style="width:100%;box-sizing:border-box;margin-top:4px" value="' + esc(x.username) + '"></label>' +
          '<label>姓名 <input id="edName" class="dialog-input" style="width:100%;box-sizing:border-box;margin-top:4px" value="' + esc(x.name) + '"></label>' +
          '<label>角色 <select id="edRole" class="mini" style="width:100%;padding:6px;margin-top:4px"' + (x.role === 'owner' ? ' disabled' : '') + '>' +
            '<option value="user"' + (x.role === 'user' ? ' selected' : '') + '>普通账号</option>' +
            '<option value="admin"' + (x.role === 'admin' ? ' selected' : '') + '>管理员</option>' +
          '</select></label>' +
          '<div class="hint">账号名改了以后要用新账号登录。' + (self ? '当前账号改完后会自动重新生效。' : '') + '</div>' +
          '</div>';
        var m = APP.modal({
          title: '修改账号', sub: x.username + ' · ' + x.name,
          body: body, narrow: true,
          foot: [
            { label: '取消', onClick: function (close) { close(); } },
            { label: '保存', cls: 'solid', onClick: function (close, root) {
              var nu = (root.querySelector('#edUser') || {}).value || '';
              var nn = (root.querySelector('#edName') || {}).value || '';
              var nr = x.role === 'owner' ? 'owner' : ((root.querySelector('#edRole') || {}).value || x.role);
              if (!nu.trim() || !nn.trim()) { toast('账号和姓名不能为空'); return; }
              APP.authRequest('update-user', { id: id, username: nu.trim(), name: nn.trim(), role: nr }).then(function (r) {
                if (!r || !r.success) { toast((r && r.message) || '修改失败'); return; }
                if (r.token) {
                  APP.auth.token = r.token;
                  APP.auth.user = { uid: r.user.id, username: r.user.username, name: r.user.name, role: r.user.role };
                  localStorage.setItem('pd.auth.token', APP.auth.token);
                  localStorage.setItem('pd.auth.user', JSON.stringify(APP.auth.user));
                }
                close();
                toast('✅ 账号已更新');
                listView();
              });
            } }
          ]
        });
      }).catch(function () { toast('网络异常'); });
    },
    del: function (id) {
      APP.confirm('确定删除这个账号吗？删除后无法恢复。', '删除').then(function (ok) {
        if (!ok) return;
        APP.authRequest('delete-user', { id: id }).then(function (j) {
          if (!j || !j.success) { toast((j && j.message) || '删除失败'); return; }
          toast('✅ 账号已删除');
          listView();
        });
      });
    }
  };
  try { build(); } catch (e) { console.error('[accounts] init failed', e); }
})();
