const optics = document.querySelector('#optics');
async function showModel() {
  const response = await fetch('static/models/optics.bin');
  if (!response.ok) throw Error('模型资源不可用');
  const points = new Int16Array(await response.arrayBuffer());
  const ctx = optics.getContext('2d');
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const stage = optics.closest('.stage');
  let angle = 0.58;
  let w = 0, h = 0, ratio = 1, rafId = 0;

  function resizeCanvas() {
    if (!optics.clientWidth) return;
    ratio = Math.min(devicePixelRatio || 1, 2);
    w = optics.width = optics.clientWidth * ratio;
    h = optics.height = optics.clientHeight * ratio;
  }

  function draw() {
    if (!w || !h) return;
    ctx.clearRect(0, 0, w, h);
    const scale = Math.min(w / 3.9, h / 1.95);
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < points.length; i += 3) {
      const x = points[i] / 9000 + 0.05;
      const y = points[i + 1] / 9000 - 0.30;
      const z = points[i + 2] / 9000 + 0.14;
      const rx = cosA * x + sinA * z;
      const rz = -sinA * x + cosA * z;
      const px = rx;
      const py = 0.88 * y + 0.35 * rz;
      if (i % 6 === 0) ctx.fillStyle = 'rgba(56, 189, 248, 0.26)';
      else ctx.fillStyle = 'rgba(96, 165, 250, 0.24)';
      ctx.fillRect(w / 2 + px * scale, h / 2 - py * scale, ratio * 1.15, ratio * 1.15);
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  function shouldAnimate() {
    return !reduceMotion && !document.hidden && !stage?.hasAttribute('data-frame') && optics.clientWidth > 0;
  }

  function tick() {
    if (!shouldAnimate()) {
      rafId = 0;
      return;
    }
    angle += 0.005;
    draw();
    rafId = requestAnimationFrame(tick);
  }

  function syncAnimation() {
    if (shouldAnimate() && !rafId) {
      rafId = requestAnimationFrame(tick);
    } else if (!shouldAnimate() && rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  new ResizeObserver(() => {
    resizeCanvas();
    draw();
    syncAnimation();
  }).observe(optics);

  if (stage) {
    new MutationObserver(syncAnimation).observe(stage, { attributes: true, attributeFilter: ['data-frame'] });
  }
  document.addEventListener('visibilitychange', syncAnimation);

  resizeCanvas();
  draw();
  syncAnimation();
}
showModel().catch(() => { optics.hidden = true; });

const sections = [...document.querySelectorAll('nav a')];
function indicateSection() {
  const current = sections.filter(a => document.querySelector(a.hash)?.getBoundingClientRect().top < innerHeight * 0.4).pop() || sections[0];
  for (const a of sections) {
    if (a === current) a.setAttribute('aria-current', 'location');
    else a.removeAttribute('aria-current');
  }
}
indicateSection();
window.addEventListener('scroll', indicateSection, { passive: true });
