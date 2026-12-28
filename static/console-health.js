// GitHub Pages static demo: no backend attached, console shows waiting states.
(function () {
  var links = document.querySelector('.topbar .links');
  if (!links) return;
  var badge = document.createElement('span');
  badge.id = 'svcStatus';
  badge.className = 'badge wait';
  badge.textContent = '静态演示版 · 等待眼镜连接';
  links.insertBefore(badge, links.firstChild);
})();
