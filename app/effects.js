// Эффекты: рост карты, волна смены тона, живые линии, фокус на ветке, гравитация. Полёт камеры в «Показе» — в pm.js.
// Ничего из этого не меняет саму карту и не попадает в выгрузку.
(function () {
'use strict';
var NS = 'http://www.w3.org/2000/svg';
var $ = function (id) { return document.getElementById(id); };
var A = null; // доступ к приложению, задаётся в init
var on = { grow: true, wave: true, flow: true, focus: false };
try { var saved = JSON.parse(localStorage.getItem('mm:fx')); for (var key in on) if (saved && typeof saved[key] === 'boolean') on[key] = saved[key]; } catch (e) {}
function keep() { try { localStorage.setItem('mm:fx', JSON.stringify(on)); } catch (e) {} }
function still() { return matchMedia('(prefers-reduced-motion:reduce)').matches; }
function el(name, attrs) { var e = document.createElementNS(NS, name); for (var k in attrs) e.setAttribute(k, attrs[k]); return e; }

// ---------- 1. рост ----------
// карта перерисовывается часто, поэтому помним время «рождения» узла и после перерисовки продолжаем с того же места
var born = {}, DUR = 520, GROW_MAX = 250;
function grow(svg) {
  var now = performance.now(), nodes = svg.querySelectorAll('.node'), next = {}, fresh = [], pos = {};
  nodes.forEach(function (g) {
    var id = g.getAttribute('data-id'), m = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(g.getAttribute('transform'));
    pos[id] = { x: +m[1], y: +m[2], g: g };
    if (id in born) next[id] = born[id]; else fresh.push(id);
  });
  born = next;
  var animate = on.grow && !still() && nodes.length <= GROW_MAX;
  var base = Math.min.apply(null, fresh.map(function (id) { return +pos[id].g.getAttribute('aria-level'); }));
  fresh.forEach(function (id, i) { born[id] = animate ? now + (+pos[id].g.getAttribute('aria-level') - base) * 220 + Math.min(i, 30) * 30 : -1e9; });
  svg.querySelectorAll('.edge').forEach(function (p) {
    var id = p.getAttribute('data-to'), left = born[id] + DUR - now; if (!(left > 0)) return;
    p.setAttribute('pathLength', '1'); p.classList.add('fx-draw'); p.style.animationDelay = (born[id] - now) + 'ms';
  });
  svg.querySelectorAll('.node,.stop').forEach(function (g) {
    var id = g.getAttribute('data-id') || g.getAttribute('data-to'), left = born[id] + DUR - now; if (!(left > 0)) return;
    var e = A.S.ix[id], from = e && e.p && pos[e.p.id], q = pos[id];
    if (from && g.classList.contains('node')) { g.style.setProperty('--dx', (from.x - q.x) * .6 + 'px'); g.style.setProperty('--dy', (from.y - q.y) * .6 + 'px'); }
    g.classList.add('fx-in'); g.style.animationDelay = (born[id] - now) + 'ms';
  });
}

// ---------- 3. живые линии ----------
function flow(svg) {
  var edges = svg.querySelectorAll('.edge');
  if (!on.flow || still() || edges.length > 200) return;
  var t = performance.now();
  edges.forEach(function (p, i) {
    if (p.classList.contains('fx-draw')) return;
    var f = el('path', { 'class': 'flow', d: p.getAttribute('d'), 'data-to': p.getAttribute('data-to') });
    f.style.setProperty('--c', p.style.getPropertyValue('--c'));
    f.style.animationDelay = -((t + i * 370) % 2400) + 'ms';
    p.after(f);
  });
}

// ---------- 10. фокус ----------
function focus(svg) {
  if (!on.focus) return;
  var e = A.S.ix[A.S.sel]; if (!e) return;
  var lit = {};
  (function down(n) { lit[n.id] = 1; n.c.forEach(down); })(e.n);
  for (var p = e.p; p; p = A.S.ix[p.id].p) lit[p.id] = 1;
  svg.querySelectorAll('.node,.edge,.flow,.stop').forEach(function (g) {
    if (!lit[g.getAttribute('data-id') || g.getAttribute('data-to')]) g.classList.add('fx-far');
  });
}
function setFocus(v) {
  on.focus = v; keep(); sync(); A.draw();
  if (v) A.toast(A.S.ix[A.S.sel] && A.S.ix[A.S.sel].p ? 'Фокус на ветке' : 'Фокус включён: выберите ветку');
}

// ---------- 2. волна ----------
function wave(change, from) {
  if (!on.wave || still() || !document.startViewTransition) { change(); return; }
  var r = from.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
  var R = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  document.startViewTransition(change).ready.then(function () {
    document.documentElement.animate({ clipPath: ['circle(0 at ' + x + 'px ' + y + 'px)', 'circle(' + R + 'px at ' + x + 'px ' + y + 'px)'] },
      { duration: 750, easing: 'cubic-bezier(.4,0,.2,1)', pseudoElement: '::view-transition-new(root)' });
  }).catch(function () {}); // переход отменён следующим нажатием: вид уже сменился
}

// ---------- 19. гравитация ----------
// узлы становятся шарами на пружинах; тяжёлые (важные и с большими ветками) тонут, лёгкие всплывают
var G = null;
function short(s, n) { return s.length > n ? s.slice(0, n - 1) + '…' : s; }
function lines(text) {
  var out = [], l = '';
  text.split(' ').forEach(function (w) { var t = l ? l + ' ' + w : w; if (l && t.length > 11) { out.push(l); l = w; } else l = t; });
  out.push(l);
  if (out.length > 3) { out.length = 3; out[2] += '…'; }
  return out.map(function (s) { return short(s, 13); });
}
function openGravity() {
  if (!A.S.map) return;
  var d = $('dlgGrav'), stage = $('grStage');
  A.openDlg(d); stage.textContent = '';
  var W = stage.clientWidth, H = stage.clientHeight, balls = [], links = [];
  var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': 'Узлы карты в виде шаров на пружинах' });
  var lg = el('g', {}), bg = el('g', {}); svg.appendChild(lg); svg.appendChild(bg);
  var scale = Math.max(.55, Math.min(1, Math.sqrt(W * H / (Object.keys(A.S.ix).length * 11000))));
  A.S.map.roots.forEach(function (root, ri) {
    (function walk(n, parent, br, depth, angle, spread) {
      var count = 0; (function c(x) { x.c.forEach(function (k) { count++; c(k); }); })(n);
      var w = 1 + (n.pr || 0) + Math.min(count, 10) * .35 + (parent ? 0 : 2);
      var r = (parent ? 38 + Math.min(w, 7) * 6 : 76) * scale, col = parent ? 'var(--b' + (br + 1) + ')' : 'var(--accent)';
      var cx = W * (ri + 1) / (A.S.map.roots.length + 1);
      var b = { x: cx + Math.cos(angle) * depth * 110 * scale, y: H / 2 + Math.sin(angle) * depth * 110 * scale, vx: 0, vy: 0, r: r, w: w, root: !parent, hx: cx };
      b.g = el('g', { 'class': 'ball' + (parent ? '' : ' main') }); b.g.style.setProperty('--c', col);
      b.g.appendChild(el('circle', { r: r }));
      var ls = lines(n.t || '…'), size = Math.max(9, Math.min(15, r / 3.2));
      ls.forEach(function (s, i) { var t = el('text', { y: (i - (ls.length - 1) / 2) * size * 1.15 + size * .35, 'font-size': size }); t.textContent = s; b.g.appendChild(t); });
      var tip = el('title', {}); tip.textContent = n.t; b.g.appendChild(tip);
      bg.appendChild(b.g); balls.push(b);
      if (parent) { var line = el('line', { 'class': 'spring' }); line.style.setProperty('--c', col); lg.appendChild(line); links.push({ a: parent, b: b, len: parent.r + r + 36 * scale, e: line }); }
      var kids = n.o === false ? [] : n.c;
      kids.forEach(function (k, i) {
        var step = spread / kids.length;
        walk(k, b, typeof k.k === 'number' ? k.k : parent ? br : i % 6, depth + 1, angle - spread / 2 + step * (i + .5), Math.min(step, 2));
      });
    })(root, null, 0, 0, 0, Math.PI * 2);
  });
  var mean = balls.reduce(function (s, b) { return s + b.w; }, 0) / balls.length;
  stage.appendChild(svg);
  G = { svg: svg, balls: balls, links: links, W: W, H: H, mean: mean, drag: null, raf: 0 };
  svg.addEventListener('pointerdown', function (e) {
    var g = e.target.closest('.ball'); if (!g) return;
    G.drag = G.balls.filter(function (b) { return b.g === g; })[0]; point(e); svg.setPointerCapture(e.pointerId);
  });
  function point(e) { var m = svg.getScreenCTM().inverse(); G.px = m.a * e.clientX + m.e; G.py = m.d * e.clientY + m.f; }
  svg.addEventListener('pointermove', function (e) { if (G && G.drag) point(e); });
  ['pointerup', 'pointercancel'].forEach(function (t) { svg.addEventListener(t, function () { if (G) G.drag = null; }); });
  tick();
}
function tick() {
  if (!G) return;
  var B = G.balls, i, j;
  G.links.forEach(function (l) {
    var dx = l.b.x - l.a.x, dy = l.b.y - l.a.y, d = Math.hypot(dx, dy) || 1, f = (d - l.len) * .008, fx = dx / d * f, fy = dy / d * f;
    l.a.vx += fx; l.a.vy += fy; l.b.vx -= fx; l.b.vy -= fy;
  });
  for (i = 0; i < B.length; i++) for (j = i + 1; j < B.length; j++) { // шары не слипаются
    var a = B[i], b = B[j], dx = b.x - a.x || .1, dy = b.y - a.y, d = Math.hypot(dx, dy), min = a.r + b.r + 6;
    var f = d < min ? (min - d) * .04 : d < min * 2.5 ? 30 / (d * d) : 0;
    if (f) { a.vx -= dx / d * f; a.vy -= dy / d * f; b.vx += dx / d * f; b.vy += dy / d * f; }
  }
  B.forEach(function (b) {
    b.vy += Math.max(-1.5, Math.min(2.5, b.w - G.mean)) * .14; // тяжёлые вниз, лёгкие вверх
    if (b.root) { b.vx += (b.hx - b.x) * .002; b.vy += (G.H / 2 - b.y) * .004; }
    b.vx *= .92; b.vy *= .92;
    var sp = Math.hypot(b.vx, b.vy); if (sp > 30) { b.vx *= 30 / sp; b.vy *= 30 / sp; }
    if (b === G.drag) { b.vx = (G.px - b.x) * .4; b.vy = (G.py - b.y) * .4; }
    b.x += b.vx; b.y += b.vy;
    if (b.x < b.r) { b.x = b.r; b.vx *= -.5; } if (b.x > G.W - b.r) { b.x = G.W - b.r; b.vx *= -.5; }
    if (b.y < b.r) { b.y = b.r; b.vy *= -.5; } if (b.y > G.H - b.r) { b.y = G.H - b.r; b.vy *= -.5; }
    b.g.setAttribute('transform', 'translate(' + b.x.toFixed(1) + ' ' + b.y.toFixed(1) + ')');
  });
  G.links.forEach(function (l) { l.e.setAttribute('x1', l.a.x); l.e.setAttribute('y1', l.a.y); l.e.setAttribute('x2', l.b.x); l.e.setAttribute('y2', l.b.y); });
  G.raf = requestAnimationFrame(tick);
}

function sync() {
  $('btnFocus').setAttribute('aria-pressed', String(on.focus));
  $('fxGrow').checked = on.grow; $('fxWave').checked = on.wave; $('fxFlow').checked = on.flow;
}
window.MMFX = {
  drawn: function (svg) { if (!A) return; grow(svg); flow(svg); focus(svg); },
  wave: wave,
  // копия карты для выгрузки и «Показа» — без следов эффектов
  strip: function (svg) {
    svg.querySelectorAll('.flow').forEach(function (p) { p.remove(); });
    svg.querySelectorAll('.fx-in,.fx-draw,.fx-far').forEach(function (g) { g.classList.remove('fx-in', 'fx-draw', 'fx-far'); g.style.animationDelay = ''; });
  },
  init: function (api) {
    A = api; sync();
    $('btnFocus').addEventListener('click', function () { setFocus(!on.focus); });
    $('btnGrav').addEventListener('click', openGravity);
    $('btnFx').addEventListener('click', function () { A.openDlg($('dlgFx')); });
    [['fxGrow', 'grow'], ['fxWave', 'wave'], ['fxFlow', 'flow']].forEach(function (p) {
      $(p[0]).addEventListener('change', function () { on[p[1]] = this.checked; keep(); A.draw(); });
    });
    $('fxReplay').addEventListener('click', function () { A.closeDlg($('dlgFx')); born = {}; on.grow = true; keep(); sync(); A.draw(); });
    $('grShake').addEventListener('click', function () { if (G) G.balls.forEach(function (b) { b.vx += (Math.random() - .5) * 40; b.vy += (Math.random() - .5) * 40; }); });
    $('dlgGrav').addEventListener('close', function () { if (G) cancelAnimationFrame(G.raf); G = null; $('grStage').textContent = ''; });
    document.addEventListener('keydown', function (e) {
      if (e.code !== 'KeyF' || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]') || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      setFocus(!on.focus);
    });
    born = {}; A.draw();
  }
};
})();
