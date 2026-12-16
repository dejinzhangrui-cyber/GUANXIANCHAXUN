/**
 * 注入到查询页副本（pages/index.html）末尾的桌面版增强脚本。
 * 只做一件事：把「🔍 搜图纸」按钮的点击转成给外壳的 postMessage。
 * 用事件委托，所以查询结果后来通过 innerHTML 重绘也不需要重新绑定。
 */
(function () {
  'use strict';

  function findButton(node) {
    while (node && node !== document) {
      if (node.classList && node.classList.contains('dw-find-btn')) return node;
      node = node.parentNode;
    }
    return null;
  }

  document.addEventListener('click', function (e) {
    var btn = findButton(e.target);
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    var iso = btn.getAttribute('data-iso') || '';
    var ver = btn.getAttribute('data-ver') || '';
    if (!iso) return;
    if (window.parent === window) return;   // 浏览器里直接打开页面时忽略
    window.parent.postMessage({
      channel: 'pipeline-desktop',
      type: 'drawing:search',
      query: iso,
      version: ver,
      source: 'query-page'
    }, '*');
  }, true);

  // 告诉外壳按钮所在的页面已经就绪（用于诊断，不阻塞任何功能）
  try {
    window.parent.postMessage({ channel: 'pipeline-desktop', type: 'drawing:ready' }, '*');
  } catch (err) { /* 忽略 */ }
})();
