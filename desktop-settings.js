/**
 * 桌面版设置桥（注入到 pages/index.html 与 pages/admin.html）。
 *
 * 作用：让「操作员姓名」和「后端线路」由桌面外壳统一管理，页面本身只做消费。
 *  - 姓名：写入 localStorage.app_current_user（查询页本来就用这个键），
 *          同时同步控制台的 CONSOLE_USER，让备注/阀门录入的「录入人」是真人。
 *  - 线路：桌面版接口都走 /api 由主进程代理，页面无法自己换站，
 *          所以切换动作一律 postMessage 给外壳，由外壳改 settings.json。
 *
 * 在浏览器里直接打开这两个页面时，本脚本会静默退出，不影响原有行为。
 */
(function () {
  'use strict';

  var inDesktop = window.parent && window.parent !== window;
  if (!inDesktop) return;

  function post(msg) {
    try { window.parent.postMessage(Object.assign({ source: 'desktop-page' }, msg), '*'); } catch (e) {}
  }

  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  // 姓名落到页面：查询页/控制台共用 app_current_user
  function applyUser(name) {
    name = String(name || '').trim();
    if (!name) return;
    lsSet('app_current_user', name);

    // 查询页
    if (typeof window.setCurrentUser === 'function') {
      try { window.setCurrentUser(name); } catch (e) {}
    } else if (typeof window.currentUser !== 'undefined') {
      window.currentUser = name;
    }
    if (typeof window.updateUserBadge === 'function') {
      try { window.updateUserBadge(); } catch (e) {}
    }

    // 控制台：CONSOLE_USER 是各保存函数读取的全局变量
    if (typeof window.CONSOLE_USER !== 'undefined') window.CONSOLE_USER = name;

    // 两个页面都在顶部/操作区有姓名显示元素，尽量一并刷新
    ['noteUser', 'userBadge', 'workUserName', 'currentUserEl'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el && !el.textContent.indexOf('👤')) el.textContent = name;
    });
  }

  // 线路：桌面里只改显示 + 记忆，真正转发由主进程负责
  function applyBackend(backend) {
    if (backend !== 'primary' && backend !== 'backup') return;
    lsSet('admin_active_backend', backend);
    if (typeof window.activeBackend !== 'undefined') window.activeBackend = backend;
    if (typeof window.updateBackendBtn === 'function') {
      try { window.updateBackendBtn(); } catch (e) {}
    }
  }

  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || d.source !== 'desktop-shell') return;
    if (d.type === 'set-user') applyUser(d.userName);
    else if (d.type === 'set-backend') applyBackend(d.backend);
  });

  // 页面加载后主动向外壳要一次当前设置（外壳收到 need-settings 会回推）
  function boot() {
    // 先用本地缓存兜底，避免外壳回推前显示空
    var u = '';
    try { u = localStorage.getItem('app_current_user') || ''; } catch (e) {}
    if (u) applyUser(u);
    post({ type: 'need-settings' });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  // 控制台「🌐 主站」按钮：桌面里改成请求外壳切换
  window.addEventListener('DOMContentLoaded', function () {
    var btn = document.getElementById('backendSwitchBtn');
    if (!btn) return;
    btn.addEventListener('click', function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      var next = (window.activeBackend === 'backup') ? 'primary' : 'backup';
      post({ type: 'switch-backend', backend: next });
    }, true);
  });
})();
