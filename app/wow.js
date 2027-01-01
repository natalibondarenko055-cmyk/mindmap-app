// Тона по кругу Иттена: своя форма блоков в каждом тоне и живые частицы поверх холста.
(function () {
'use strict';
var NS = 'http://www.w3.org/2000/svg';
var root = document.documentElement;
function el(name, attrs) { var e = document.createElementNS(NS, name); for (var k in attrs) e.setAttribute(k, attrs[k]); return e; }
function path(cls, d) { return el('path', { 'class': cls, d: d }); }
function poly(cls, pts) { return path(cls, 'M' + pts.map(function (p) { return p[0] + ' ' + p[1]; }).join('L') + 'Z'); }

// ---------- формы блоков ----------
// rect.bx остаётся для попаданий и раскладки (в этих тонах он прозрачный), видимая форма рисуется поверх него
var SHAPES = {
  // самоцвет: острые боковые грани, светлый верх и тёмный низ
  crystal: function (w, h) {
    var k = Math.min(14, h / 3), m = h / 2;
    return [poly('shape', [[-k, m], [4, 0], [w - 4, 0], [w + k, m], [w - 4, h], [4, h]]),
      poly('hi', [[-k, m], [4, 0], [w - 4, 0], [w + k, m], [w - 10, m * .55], [10, m * .55]]),
      poly('lo', [[-k, m], [10, h - m * .4], [w - 10, h - m * .4], [w + k, m], [w - 4, h], [4, h]])];
  },
  // витраж: срезанные углы, толстый свинцовый переплёт, блик наискосок
  glass: function (w, h) {
    var c = Math.min(11, h / 3), b = Math.min(w * .42, 80);
    return [poly('shape', [[c, -3], [w - c, -3], [w + 3, c], [w + 3, h - c], [w - c, h + 3], [c, h + 3], [-3, h - c], [-3, c]]),
      poly('hi', [[c, 0], [b, 0], [b * .55, h], [c, h], [0, h - c], [0, c]]),
      path('lead', 'M' + b + ' -3L' + b * .55 + ' ' + (h + 3) + 'M' + (w - 26) + ' ' + (h + 3) + 'L' + (w + 3) + ' ' + h * .35)];
  },
  // лист: два круглых угла, два острых, и прожилка
  tropics: function (w, h) {
    var r = Math.min(26, h * .7);
    return [path('shape', 'M' + r + ' 0H' + (w + 2) + 'Q' + (w + 4) + ' 0 ' + (w + 2) + ' 2V' + (h - r) + 'Q' + w + ' ' + h + ' ' + (w - r) + ' ' + h + 'H-2Q-4 ' + h + ' -2 ' + (h - 2) + 'V' + r + 'Q0 0 ' + r + ' 0Z'),
      path('hi', 'M4 ' + (h - 3) + 'Q' + w * .45 + ' ' + (h - 12) + ' ' + (w - 6) + ' 4')];
  },
  // объёмный кубик: передняя, верхняя и боковая грани
  lava: function (w, h) {
    var d = 8;
    return [poly('top3d', [[0, 0], [d, -d], [w + d, -d], [w, 0]]), poly('side3d', [[w, 0], [w + d, -d], [w + d, h - d], [w, h]]),
      el('rect', { 'class': 'shape', x: 0, y: 0, width: w, height: h })];
  },
  // наклейка поп-арт: жёсткая тень и белый кант
  pop: function (w, h) {
    return [el('rect', { 'class': 'drop', x: 6, y: 6, width: w, height: h, rx: 7 }), el('rect', { 'class': 'shape', x: 0, y: 0, width: w, height: h, rx: 7 }),
      el('rect', { 'class': 'hi', x: 3, y: 3, width: Math.max(0, w - 6), height: Math.max(0, h - 6), rx: 5 })];
  },
  // деловая папка: загнутый угол и золотой корешок
  capital: function (w, h) {
    var c = Math.min(14, h / 3);
    return [poly('shape', [[0, 0], [w - c, 0], [w, c], [w, h], [0, h]]), poly('fold', [[w - c, 0], [w, c], [w - c, c]]),
      el('rect', { 'class': 'spine', x: -3, y: 0, width: 7, height: h })];
  },
  // стрелка цепочки создания стоимости
  market: function (w, h) {
    var k = Math.min(13, h / 3), m = h / 2;
    return [poly('shape', [[-6, 0], [w, 0], [w + k, m], [w, h], [-6, h], [1, m]]), path('hi', 'M-3 1.5H' + (w - 1))];
  },
  // карточка отчёта: белый лист с цветной шапкой и осью слева
  stats: function (w, h) {
    return [el('rect', { 'class': 'shape', x: 0, y: -3, width: w, height: h + 3, rx: 4 }), el('rect', { 'class': 'band', x: 0, y: -3, width: w, height: 7, rx: 3 }),
      path('axis', 'M6 9V' + (h - 4) + 'H' + (w - 6))];
  }
};
function decor(svg) {
  var make = SHAPES[root.getAttribute('data-tone')];
  if (!make) return;
  svg.querySelectorAll('.node').forEach(function (g) {
    var bx = g.querySelector('rect.bx');
    var parts = make(+bx.getAttribute('width'), +bx.getAttribute('height'));
    var deco = el('g', { 'class': 'deco', 'aria-hidden': 'true' });
    parts.forEach(function (p) { deco.appendChild(p); });
    bx.after(deco);
  });
}

// ---------- частицы ----------
var KINDS = {
  crystal: { n: 55, colors: ['#ffd60a', '#ffffff', '#ff6ad5', '#35e0ff'] },
  glass: { n: 22, colors: ['#ff3b30', '#ffd000', '#3d8bff'] },
  tropics: { n: 40, colors: ['#ffd60a', '#a8ff3e', '#ff9f1c'] },
  lava: { n: 60, colors: ['#ffb300', '#ff5a00', '#ff1f3d'] },
  pop: { n: 34, colors: ['#d6006c', '#0047ab', '#6a0dad', '#c1121f', '#00704a'] },
  capital: { n: 26, colors: ['#ffc400', '#ffe27a', '#ff9d00'] },
  market: { n: 46, colors: ['#00e676', '#ff3d57'] },
  stats: { n: 40, colors: ['#1546ff', '#ff5a00', '#00a86b', '#d6006c'] }
};
var cv = document.createElement('canvas'), x = cv.getContext('2d');
cv.id = 'wowFx'; cv.setAttribute('aria-hidden', 'true'); document.body.appendChild(cv);
var stage = document.getElementById('canvas');
var parts = [], sparks = [], raf = 0, last = 0, W = 0, H = 0, enabled = true;
try { enabled = localStorage.getItem('mm:wow') !== '0'; } catch (e) {}
function kind() { return KINDS[root.getAttribute('data-tone')]; }
function still() { return matchMedia('(prefers-reduced-motion:reduce)').matches; }
function rnd(a, b) { return a + Math.random() * (b - a); }
function spawn(k, i) {
  return { i: i, x: rnd(0, W), y: rnd(0, H), r: rnd(2, 6), p: rnd(0, 6.28), s: rnd(.4, 1.4), c: k.colors[i % k.colors.length] };
}
function star(px, py, r) {
  x.beginPath(); x.moveTo(px, py - r);
  x.quadraticCurveTo(px, py, px + r, py); x.quadraticCurveTo(px, py, px, py + r);
  x.quadraticCurveTo(px, py, px - r, py); x.quadraticCurveTo(px, py, px, py - r); x.fill();
}
function dot(px, py, r) { x.beginPath(); x.arc(px, py, r, 0, 6.29); x.fill(); }
var DRAW = {
  crystal: function (q, t) { var a = Math.max(0, Math.sin(t * q.s * 1.8 + q.p)); x.globalAlpha = a * .9; star(q.x, q.y, q.r * (1 + a)); },
  // осколки стекла медленно плывут и поворачиваются
  glass: function (q, t, dt) {
    q.y -= q.s * 7 * dt; if (q.y < -30) { q.y = H + 30; q.x = rnd(0, W); }
    x.globalAlpha = .3; x.save(); x.translate(q.x, q.y); x.rotate(t * .25 * q.s + q.p);
    x.beginPath(); x.moveTo(0, -q.r * 4); x.lineTo(q.r * 2.4, q.r * 2); x.lineTo(-q.r * 2, q.r); x.fill(); x.restore();
  },
  // светлячки
  tropics: function (q, t, dt) {
    q.x += Math.sin(t * q.s + q.p) * 18 * dt; q.y += Math.cos(t * q.s * .7 + q.p) * 14 * dt - 4 * dt; if (q.y < -10) q.y = H + 10;
    var a = .45 + .4 * Math.sin(t * 2 * q.s + q.p);
    x.globalAlpha = a * .25; dot(q.x, q.y, q.r * 2.6); x.globalAlpha = a; dot(q.x, q.y, q.r * .7);
  },
  // искры от лавы
  lava: function (q, t, dt) {
    q.y -= q.s * 38 * dt; q.x += Math.sin(t * 2 + q.p) * 12 * dt; if (q.y < -10) { q.y = H + 10; q.x = rnd(0, W); }
    x.globalAlpha = Math.min(1, q.y / H + .1) * .85; dot(q.x, q.y, q.r * .55);
  },
  // конфетти
  pop: function (q, t, dt) {
    q.y += q.s * 26 * dt; q.x += Math.sin(t * q.s + q.p) * 14 * dt; if (q.y > H + 12) { q.y = -12; q.x = rnd(0, W); }
    x.globalAlpha = .75; x.save(); x.translate(q.x, q.y); x.rotate(t * q.s * 2 + q.p);
    x.fillRect(-q.r, -q.r * .5, q.r * 2, q.r * Math.abs(Math.sin(t * 3 * q.s + q.p)) + 1); x.restore();
  },
  // монеты поднимаются и крутятся
  capital: function (q, t, dt) {
    q.y -= q.s * 22 * dt; if (q.y < -14) { q.y = H + 14; q.x = rnd(0, W); }
    var r = q.r + 3, wide = Math.max(1, r * Math.abs(Math.cos(t * 2 * q.s + q.p)));
    x.globalAlpha = .55; x.beginPath(); x.ellipse(q.x, q.y, wide, r, 0, 0, 6.29); x.fill();
    x.strokeStyle = '#7a4b00'; x.lineWidth = 1; x.beginPath(); x.ellipse(q.x, q.y, wide * .6, r * .6, 0, 0, 6.29); x.stroke();
  },
  // бегущие свечи внизу холста: это украшение, а не котировки
  market: function (q, t) {
    var step = (W + 20) / parts.length, px = ((q.i * step - t * 22) % (W + 20) + W + 20) % (W + 20) - 10;
    var wave = function (i) { return Math.sin(i * .37) * .6 + Math.sin(i * 1.13) * .4; };
    var a = H - 55 - wave(q.i) * 30, b = H - 55 - wave(q.i + 1) * 30;
    x.fillStyle = b < a ? '#00e676' : '#ff3d57'; x.globalAlpha = .45;
    x.fillRect(px - .5, Math.min(a, b) - 8, 1, Math.abs(a - b) + 16); x.fillRect(px - 4, Math.min(a, b), 8, Math.abs(a - b) + 2);
  },
  // гистограмма по форме колокола «дышит» внизу холста
  stats: function (q, t) {
    var n = parts.length, z = (q.i + .5) / n * 6 - 3, step = W / n;
    var h = Math.exp(-z * z / 2) * Math.min(110, H * .3) * (.9 + .1 * Math.sin(t * 1.6 + q.i * .5));
    x.fillStyle = '#1546ff'; x.globalAlpha = .2; x.fillRect(q.i * step + 1, H - h, step - 2, h);
    x.fillStyle = q.c; x.globalAlpha = .8; dot(q.i * step + step / 2, H - h - 7 - Math.sin(t * q.s + q.p) * 4, 2.2);
  }
};
function frame(now) {
  var k = kind();
  if (!k || !enabled) { raf = 0; cv.hidden = true; return; }
  var dt = Math.min(.05, (now - last) / 1000) || .016, t = now / 1000; last = now;
  var r = stage.getBoundingClientRect();
  cv.style.left = r.left + 'px'; cv.style.top = r.top + 'px';
  if (r.width !== W || r.height !== H) {
    var dpr = Math.min(2, devicePixelRatio || 1); W = r.width; H = r.height;
    cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px'; x.setTransform(dpr, 0, 0, dpr, 0, 0);
    parts = [];
  }
  var n = Math.round(k.n * Math.max(.4, Math.min(1.2, W * H / 7e5)));
  while (parts.length < n) parts.push(spawn(k, parts.length));
  x.clearRect(0, 0, W, H);
  var paint = DRAW[root.getAttribute('data-tone')];
  parts.forEach(function (q) { x.fillStyle = q.c; paint(q, t, dt); });
  // графики фона не должны лежать поверх текста: вырезаем места блоков
  var tn = root.getAttribute('data-tone');
  if (tn === 'market' || tn === 'stats') stage.querySelectorAll('.node rect.bx').forEach(function (bx) {
    var b = bx.getBoundingClientRect(); x.clearRect(b.left - r.left - 3, b.top - r.top - 4, b.width + 6, b.height + 7);
  });
  sparks = sparks.filter(function (s) {
    s.life -= dt * 1.3; if (s.life <= 0) return false;
    s.vy += 260 * dt; s.x += s.vx * dt; s.y += s.vy * dt;
    x.globalAlpha = s.life; x.fillStyle = s.c; star(s.x - r.left, s.y - r.top, s.r * (.5 + s.life)); return true;
  });
  x.globalAlpha = 1;
  raf = requestAnimationFrame(frame);
}
function run() {
  var show = !!kind() && enabled && !still();
  cv.hidden = !show;
  if (!show) { cancelAnimationFrame(raf); raf = 0; sparks = []; return; }
  if (!raf) { W = 0; last = performance.now(); raf = requestAnimationFrame(frame); }
}
function burst(cx, cy, n) {
  var k = kind(); if (!k || !raf) return;
  for (var i = 0; i < n; i++) {
    var a = rnd(0, 6.28), v = rnd(60, 280);
    sparks.push({ x: cx, y: cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 90, r: rnd(3, 8), life: rnd(.6, 1), c: k.colors[i % k.colors.length] });
  }
}
// смена тона: новые частицы и залп из центра холста
new MutationObserver(function () {
  parts = []; sparks = []; run();
  var r = stage.getBoundingClientRect(); burst(r.left + r.width / 2, r.top + r.height / 2, 90);
}).observe(root, { attributes: true, attributeFilter: ['data-tone'] });
stage.addEventListener('pointerdown', function (e) { if (e.target.closest('.node')) burst(e.clientX, e.clientY, 22); }, true);
var box = document.getElementById('fxWow');
box.checked = enabled;
box.addEventListener('change', function () { enabled = this.checked; try { localStorage.setItem('mm:wow', enabled ? '1' : '0'); } catch (e) {} run(); });
window.MMWOW = { decor: decor };
run();
})();
