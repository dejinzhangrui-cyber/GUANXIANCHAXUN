/* 在线版导航：右下角悬浮「首页 / 切换界面」入口 */
(function () {
  function addNav() {
    if (document.getElementById('siteNav')) return;
    var box = document.createElement('div');
    box.id = 'siteNav';
    box.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:99999;display:flex;flex-direction:column;gap:8px;font-family:inherit';
    var items = [
      { t: '🏠', h: '/', title: '回首页' },
      { t: '🔄', h: location.pathname.indexOf('desktop') >= 0 ? '/pages/index.html' : '/desktop.html', title: '切换界面' }
    ];
    items.forEach(function (it) {
      var a = document.createElement('a');
      a.href = it.h; a.title = it.title;
      a.style.cssText = 'width:42px;height:42px;border-radius:50%;background:#0f766e;color:#fff;display:flex;align-items:center;justify-content:center;font-size:19px;text-decoration:none;box-shadow:0 3px 12px rgba(0,0,0,.3);opacity:.9';
      a.textContent = it.t;
      a.onmouseover = function(){a.style.opacity='1'};
      a.onmouseout = function(){a.style.opacity='.9'};
      box.appendChild(a);
    });
    document.body.appendChild(box);
  }
  if (document.body) addNav();
  else document.addEventListener('DOMContentLoaded', addNav);
})();
