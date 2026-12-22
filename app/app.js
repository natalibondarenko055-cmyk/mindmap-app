// Интеллект-карты: автономное приложение. Без сервера, без внешних запросов.
(function () {
'use strict';

var NS = 'http://www.w3.org/2000/svg';
var MAX_NODES = 500, MAX_LEN = 120, HIST = 100;
var SAMPLE = 'Запуск продукта\n  Задачи: лендинг, тест цены, заявки\n  Каналы: почта, партнёры, контекстная реклама\n  Риски\n    - сроки подрядчика\n    - рост цен на рекламу\n  Метрики: заявки, конверсия, цена заявки';

var $ = function (id) { return document.getElementById(id); };
var root = document.documentElement;

// ---------- хранилище (может быть недоступно) ----------
var mem = {}, storeOk = true;
var store = {
  get: function (k) { try { var v = localStorage.getItem(k); return v === null ? (k in mem ? mem[k] : null) : v; } catch (e) { return k in mem ? mem[k] : null; } },
  set: function (k, v) { mem[k] = v; try { localStorage.setItem(k, v); } catch (e) { storeOk = false; } },
  del: function (k) { delete mem[k]; try { localStorage.removeItem(k); } catch (e) { storeOk = false; } }
};
try { localStorage.setItem('mm:t', '1'); localStorage.removeItem('mm:t'); } catch (e) { storeOk = false; }

// ---------- состояние ----------
var uidN = 0;
function uid() { return Date.now().toString(36) + (++uidN).toString(36) + Math.random().toString(36).slice(2, 5); }
var S = { map: null, sel: null, ix: null, z: 1, undo: [], redo: [], dim: { w: 0, h: 0 }, editing: false, flagFocus: false };
var canvas = $('canvas'), nodeText = $('nodeText'), statusEl = $('status');

function mk(t) { return { id: uid(), t: t, c: [], o: true }; }
function reindex() {
  var ix = {};
  (function walk(n, p, d, br) {
    ix[n.id] = { n: n, p: p, d: d, br: br };
    n.c.forEach(function (k, i) { walk(k, n, d + 1, d === 0 ? i % 4 : br); });
  })(S.map.root, null, 0, 0);
  S.ix = ix;
}
function count(n) { var c = 1; n.c.forEach(function (k) { c += count(k); }); return c; }
function cur() { return S.ix[S.sel] ? S.ix[S.sel].n : null; }

// ---------- сообщения ----------
var toastT = 0;
function toast(t) { var e = $('toast'); e.textContent = t; e.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(function () { e.classList.remove('show'); }, 2200); }
function say(t, err) { statusEl.textContent = t; statusEl.className = 'status' + (err ? ' err' : ''); }

// ---------- карты: хранение ----------
function readIndex() { try { return JSON.parse(store.get('mm:index') || '[]'); } catch (e) { return []; } }
function writeIndex(a) { store.set('mm:index', JSON.stringify(a)); }
var saveT = 0;
function scheduleSave() { clearTimeout(saveT); saveT = setTimeout(saveNow, 300); }
function saveNow() {
  clearTimeout(saveT);
  if (!S.map) return;
  S.map.updated = Date.now();
  store.set('mm:map:' + S.map.id, JSON.stringify(S.map));
  var idx = readIndex(), meta = { id: S.map.id, title: S.map.title, updated: S.map.updated, n: count(S.map.root) };
  var i = idx.findIndex(function (m) { return m.id === meta.id; });
  if (i < 0) idx.unshift(meta); else idx[i] = meta;
  writeIndex(idx);
  store.set('mm:last', S.map.id);
}
window.addEventListener('pagehide', saveNow);
document.addEventListener('visibilitychange', function () { if (document.hidden) saveNow(); });

function sanitize(n, budget) {
  if (!n || typeof n !== 'object' || budget.n <= 0) return null;
  budget.n--;
  var o = { id: uid(), t: String(n.t == null ? '' : n.t).slice(0, MAX_LEN), c: [], o: n.o !== false };
  (Array.isArray(n.c) ? n.c : []).forEach(function (k) { var s = sanitize(k, budget); if (s) o.c.push(s); });
  return o;
}
function validMap(m) {
  if (!m || typeof m !== 'object' || !m.root) return null;
  var r = sanitize(m.root, { n: MAX_NODES });
  if (!r) return null;
  return { id: uid(), title: String(m.title || r.t || 'Без названия').slice(0, 80), root: r, updated: Date.now() };
}
function loadMap(id) {
  try { var m = JSON.parse(store.get('mm:map:' + id)); if (m && m.root) { m.id = id; return m; } } catch (e) {}
  return null;
}
function openMap(m, keepHist) {
  S.map = m; reindex(); S.sel = m.root.id; S.undo = []; S.redo = []; S.editing = false;
  $('mapTitle').value = m.title;
  draw(); fit(); updUi(); say('');
  saveNow();
}

// ---------- история ----------
function snapshot() { return JSON.stringify({ r: S.map.root, s: S.sel }); }
function pushHist() { S.undo.push(snapshot()); if (S.undo.length > HIST) S.undo.shift(); S.redo = []; }
function restore(str) {
  var o = JSON.parse(str); S.map.root = o.r; reindex(); S.sel = S.ix[o.s] ? o.s : S.map.root.id;
}
function doUndo() {
  if (!S.undo.length) return;
  S.redo.push(snapshot()); restore(S.undo.pop()); S.editing = false; changed(true); say('Действие отменено.');
}
function doRedo() {
  if (!S.redo.length) return;
  S.undo.push(snapshot()); restore(S.redo.pop()); S.editing = false; changed(true); say('Действие возвращено.');
}
function changed(focusNode) { reindex(); if (!S.ix[S.sel]) S.sel = S.map.root.id; S.flagFocus = !!focusNode; draw(); updUi(); scheduleSave(); }
function mutate(fn) { pushHist(); S.editing = false; fn(); changed(false); }

// ---------- операции над деревом ----------
function addNode(asChild) {
  var n = cur(); if (!n) return;
  if (count(S.map.root) >= MAX_NODES) { say('Предел приложения: ' + MAX_NODES + ' узлов.', true); return; }
  var k = mk('Новая мысль');
  mutate(function () {
    if (asChild || !S.ix[n.id].p) { n.o = true; n.c.push(k); }
    else { var p = S.ix[n.id].p; p.c.splice(p.c.indexOf(n) + 1, 0, k); }
    S.sel = k.id;
  });
  say('Добавлен узел. Введите название и нажмите Enter.');
  nodeText.focus(); nodeText.select();
}
function move(kind) {
  var n = cur(), e = n && S.ix[n.id], p = e && e.p; if (!p) return;
  var i = p.c.indexOf(n), ok = true, msg = '';
  if (kind === 'up' && i < 1) ok = false;
  if (kind === 'down' && i >= p.c.length - 1) ok = false;
  if (kind === 'out' && !S.ix[p.id].p) ok = false;
  if (kind === 'in' && i < 1) ok = false;
  if (!ok) return;
  mutate(function () {
    p.c.splice(i, 1);
    if (kind === 'up') { p.c.splice(i - 1, 0, n); msg = 'поднят'; }
    if (kind === 'down') { p.c.splice(i + 1, 0, n); msg = 'опущен'; }
    if (kind === 'out') { var g = S.ix[p.id].p; g.c.splice(g.c.indexOf(p) + 1, 0, n); msg = 'вынесен на уровень выше'; }
    if (kind === 'in') { var q = p.c[i - 1]; q.o = true; q.c.push(n); msg = 'вложен в верхнего соседа'; }
  });
  say('«' + n.t + '»: ' + msg + '.');
  S.flagFocus = false;
}
function delNode() {
  var n = cur(), e = n && S.ix[n.id], p = e && e.p; if (!p) return;
  var extra = count(n) - 1;
  mutate(function () { p.c.splice(p.c.indexOf(n), 1); S.sel = p.id; });
  S.flagFocus = true; draw();
  say('Удалён узел «' + n.t + '»' + (extra ? ' и ещё ' + extra + ' вложенных' : '') + '. Можно отменить.');
}
function toggleFold(n) {
  n = n || cur(); if (!n || !n.c.length) return;
  mutate(function () { n.o = !n.o; });
}
function visibleOrder() {
  var a = [];
  (function w(n) { a.push(n); if (n.o) n.c.forEach(w); })(S.map.root);
  return a;
}
function selectNode(id, focus) {
  S.sel = id; S.flagFocus = !!focus; draw(); updBar();
}

// ---------- текст -> карта ----------
function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
function clean(s) { return cap(s.replace(/\s+/g, ' ').replace(/[\s.;,:]+$/, '').trim().slice(0, MAX_LEN)); }
function parseText(text) {
  var lines = String(text).replace(/\r/g, '').split('\n').filter(function (l) { return l.trim(); });
  if (!lines.length) return null;
  var unit = 0;
  function indentOf(l) { return l.match(/^\s*/)[0].replace(/\t/g, '    ').length; }
  lines.forEach(function (l) { var m = indentOf(l); if (m > 0 && (!unit || m < unit)) unit = m; });
  var hasHead = lines.some(function (l) { return /^\s*#{1,6}\s+\S/.test(l); });
  var items = [], headLvl = -1;
  lines.forEach(function (l) {
    var s = l.trim(), lvl, marked = false, h = s.match(/^(#{1,6})\s+(.*)$/);
    var ind = unit ? Math.round(indentOf(l) / unit) : 0;
    if (h) { headLvl = h[1].length - 1; lvl = headLvl; s = h[2]; }
    else { var s2 = s.replace(/^([-*•–—+]|\d+[.)])\s+/, ''); marked = s2 !== s; s = s2; lvl = (hasHead ? headLvl + 1 : 0) + ind; }
    var t = clean(s); if (t) items.push({ lvl: lvl, t: t, marked: marked });
  });
  if (!items.length) return null;
  var virt = { c: [], lvl: -1 }, stack = [virt], budget = MAX_NODES - 1;
  items.forEach(function (it) {
    if (budget <= 0) return;
    while (stack.length > 1 && stack[stack.length - 1].lvl >= it.lvl) stack.pop();
    var n = mk(it.t); n.lvl = it.lvl; n.marked = it.marked; budget--;
    stack[stack.length - 1].c.push(n); stack.push(n);
  });
  var top = virt.c, rootN;
  if (top.length === 1 && top[0].c.length) rootN = top[0];
  else if (top.length > 1 && top[0].c.length === 0 && (/:$/.test(lines[0].trim()) || (!top[0].marked && top.slice(1).every(function (x) { return x.marked; })))) { rootN = top[0]; rootN.c = top.slice(1); }
  else if (top.length === 1) {
    // одна строка: разбиваем на предложения
    var sents = lines[0].split(/(?<=[.!?])\s+/).map(clean).filter(Boolean);
    rootN = mk('Главная мысль');
    rootN.c = sents.length > 1 ? sents.map(function (t) { return mk(t); }) : [top[0]];
  } else { rootN = mk('Главная мысль'); rootN.c = top; }
  // «Ключ: значения» у листьев
  (function split(n) {
    n.c.forEach(split);
    var m = !n.c.length && n.t.match(/^([^:]{1,60}):\s*(.+)$/);
    if (m) {
      var parts = m[2].split(/\s*[;,]\s*/).map(clean).filter(Boolean);
      if (parts.length) { n.t = clean(m[1]); n.c = parts.slice(0, 30).map(function (t) { return mk(cap(t)); }); }
    }
  })(rootN);
  var total = count(rootN);
  (function fold(n, d) { n.o = total > 40 ? d < 2 : true; delete n.lvl; delete n.marked; n.c.forEach(function (k) { fold(k, d + 1); }); })(rootN, 0);
  return rootN;
}

// ---------- отрисовка ----------
var mctx = document.createElement('canvas').getContext('2d');
var FONT = '15px system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif';
function wrapText(t) {
  mctx.font = FONT;
  var words = t.split(' '), lines = [], l = '';
  words.forEach(function (w) { var tr = l ? l + ' ' + w : w; if (l && tr.length > 24) { lines.push(l); l = w; } else l = tr; });
  if (l) lines.push(l);
  var mw = 0; lines.forEach(function (s) { mw = Math.max(mw, mctx.measureText(s).width); });
  return { lines: lines.length ? lines : [''], w: Math.ceil(mw) };
}
function cvar(e) { return e.d === 0 ? 'var(--accent)' : 'var(--b' + (e.br + 1) + ')'; }

function draw() {
  if (!S.map) return;
  var GX = 46, GY = 12, PAD = 16, LH = 19, nodes = [], edges = [], ycur = 0;
  function measure(n) {
    var m = wrapText(n.t || ' ');
    n.L = m.lines; n.W = m.w + 28 + (n.c.length ? 22 : 0); n.H = n.L.length * LH + 16;
    if (n.o) n.c.forEach(measure);
  }
  measure(S.map.root);
  var colW = [];
  (function cw(n, d) { colW[d] = Math.max(colW[d] || 0, n.W); if (n.o) n.c.forEach(function (k) { cw(k, d + 1); }); })(S.map.root, 0);
  var colX = [PAD]; for (var i = 1; i < colW.length; i++) colX[i] = colX[i - 1] + colW[i - 1] + GX;
  (function lay(n, d) {
    n.X = colX[d];
    var kids = n.o ? n.c : [];
    if (!kids.length) { n.Y = ycur + n.H / 2; ycur += n.H + GY; }
    else { kids.forEach(function (k) { lay(k, d + 1); }); n.Y = (kids[0].Y + kids[kids.length - 1].Y) / 2; }
    nodes.push(n);
    kids.forEach(function (k) { edges.push([n, k]); });
  })(S.map.root, 0);
  var W = colX[colX.length - 1] + colW[colW.length - 1] + PAD, H = ycur - GY + PAD * 2;
  nodes.forEach(function (n) { n.Y += PAD; });
  S.dim = { w: W, h: H };

  var svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
  svg.setAttribute('width', Math.round(W * S.z)); svg.setAttribute('height', Math.round(H * S.z));
  svg.setAttribute('role', 'tree'); svg.setAttribute('aria-label', 'Интеллект-карта: ' + S.map.root.t);
  edges.forEach(function (e) {
    var a = e[0], b = e[1], x1 = a.X + a.W, x2 = b.X, mx = (x1 + x2) / 2, p = document.createElementNS(NS, 'path');
    p.setAttribute('class', 'edge'); p.setAttribute('d', 'M' + x1 + ' ' + a.Y + ' C' + mx + ' ' + a.Y + ' ' + mx + ' ' + b.Y + ' ' + x2 + ' ' + b.Y);
    p.style.setProperty('--c', cvar(S.ix[b.id])); svg.appendChild(p);
  });
  var selG = null;
  nodes.forEach(function (n) {
    var e = S.ix[n.id], g = document.createElementNS(NS, 'g');
    g.setAttribute('class', 'node' + (e.d === 0 ? ' root' : '') + (n.id === S.sel ? ' sel' : ''));
    g.style.setProperty('--c', cvar(e));
    g.setAttribute('transform', 'translate(' + n.X + ' ' + (n.Y - n.H / 2) + ')');
    g.setAttribute('role', 'treeitem'); g.setAttribute('data-id', n.id);
    g.setAttribute('aria-level', e.d + 1); g.setAttribute('aria-selected', String(n.id === S.sel));
    if (n.c.length) g.setAttribute('aria-expanded', String(n.o));
    g.setAttribute('aria-label', n.t || 'Пустой узел');
    g.setAttribute('tabindex', n.id === S.sel ? '0' : '-1');
    var r = document.createElementNS(NS, 'rect'); r.setAttribute('class', 'bx'); r.setAttribute('width', n.W); r.setAttribute('height', n.H); r.setAttribute('rx', 9); g.appendChild(r);
    n.L.forEach(function (s, i) { var t = document.createElementNS(NS, 'text'); t.setAttribute('x', 14); t.setAttribute('y', 8 + 14 + i * LH - 1); t.textContent = s; g.appendChild(t); });
    if (n.c.length) {
      var tg = document.createElementNS(NS, 'g'); tg.setAttribute('class', 'tg'); tg.setAttribute('data-tg', '1');
      var c = document.createElementNS(NS, 'circle'); c.setAttribute('cx', n.W - 16); c.setAttribute('cy', n.H / 2); c.setAttribute('r', 11); tg.appendChild(c);
      var t2 = document.createElementNS(NS, 'text'); t2.setAttribute('x', n.W - 16); t2.setAttribute('y', n.H / 2 + 5); t2.textContent = n.o ? '−' : '+'; t2.setAttribute('aria-hidden', 'true'); tg.appendChild(t2);
      g.appendChild(tg);
    }
    if (n.id === S.sel) selG = g;
    svg.appendChild(g);
  });
  var sx = canvas.scrollLeft, sy = canvas.scrollTop;
  canvas.textContent = ''; canvas.appendChild(svg);
  canvas.scrollLeft = sx; canvas.scrollTop = sy;
  if (selG) {
    if (S.flagFocus) selG.focus({ preventScroll: true });
    reveal(selG);
  }
  S.flagFocus = false;
  $('zFit').textContent = Math.round(S.z * 100) + '%';
}
function reveal(g) {
  var a = g.getBoundingClientRect(), b = canvas.getBoundingClientRect(), m = 24;
  if (a.left < b.left + m) canvas.scrollLeft -= (b.left + m - a.left);
  else if (a.right > b.right - m) canvas.scrollLeft += (a.right - (b.right - m));
  if (a.top < b.top + m) canvas.scrollTop -= (b.top + m - a.top);
  else if (a.bottom > b.bottom - m) canvas.scrollTop += (a.bottom - (b.bottom - m));
}
function setZoom(z) { S.z = Math.max(0.3, Math.min(2.5, z)); draw(); }
function fit() {
  if (!S.map) return;
  S.z = 1; draw();
  var z = Math.min(1, (canvas.clientWidth - 8) / S.dim.w, (canvas.clientHeight - 8) / S.dim.h);
  // не меньше 0.95: подписи должны оставаться не мельче 14 px, дальше работает прокрутка
  S.z = Math.max(0.95, z); draw(); canvas.scrollLeft = 0; canvas.scrollTop = 0;
}

// ---------- панель и кнопки ----------
function updBar() {
  var n = cur(); if (!n) return;
  var e = S.ix[n.id], p = e.p, i = p ? p.c.indexOf(n) : -1;
  if (document.activeElement !== nodeText) nodeText.value = n.t;
  $('addSib').disabled = !p; $('del').disabled = !p;
  $('mvUp').disabled = !(p && i > 0); $('mvDown').disabled = !(p && i < p.c.length - 1);
  $('mvOut').disabled = !(p && S.ix[p.id].p); $('mvIn').disabled = !(p && i > 0);
  $('btnFold').disabled = !n.c.length; $('btnFold').textContent = n.o ? 'Свернуть' : 'Развернуть';
}
function updUi() { updBar(); $('btnUndo').disabled = !S.undo.length; $('btnRedo').disabled = !S.redo.length; }

nodeText.addEventListener('focus', function () { S.editing = false; });
nodeText.addEventListener('input', function () {
  var n = cur(); if (!n) return;
  var v = nodeText.value.replace(/\s+/g, ' ').slice(0, MAX_LEN);
  if (!S.editing) { pushHist(); S.editing = true; }
  n.t = v; draw(); updUi(); scheduleSave();
  nodeText.setAttribute('aria-invalid', 'false');
});
nodeText.addEventListener('blur', function () {
  var n = cur(); S.editing = false;
  if (n && !n.t.trim()) { n.t = 'Новая мысль'; draw(); updUi(); scheduleSave(); say('Пустое название заменено на «Новая мысль».'); }
  else if (n) { n.t = n.t.trim(); draw(); }
});
nodeText.addEventListener('keydown', function (e) {
  if (e.key === 'Enter') { e.preventDefault(); nodeText.blur(); S.flagFocus = true; draw(); }
  if (e.key === 'Escape') { nodeText.blur(); S.flagFocus = true; draw(); }
});
$('addChild').addEventListener('click', function () { addNode(true); });
$('addSib').addEventListener('click', function () { addNode(false); });
$('mvUp').addEventListener('click', function () { move('up'); });
$('mvDown').addEventListener('click', function () { move('down'); });
$('mvOut').addEventListener('click', function () { move('out'); });
$('mvIn').addEventListener('click', function () { move('in'); });
$('del').addEventListener('click', delNode);
$('btnFold').addEventListener('click', function () { toggleFold(); });
// копирование мысли (текста выбранного узла) одним кликом
function copyText(text) {
  return new Promise(function (ok, bad) {
    function fallback() {
      try {
        var ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', '');
        ta.style.cssText = 'position:fixed;left:-9999px;top:0;font-size:16px'; document.body.appendChild(ta);
        ta.select(); ta.setSelectionRange(0, text.length);
        var r = document.execCommand('copy'); ta.remove(); r ? ok() : bad();
      } catch (e) { bad(); }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok, fallback);
    else fallback();
  });
}
$('copyNode').addEventListener('click', function () {
  var n = cur(); if (!n) return;
  if (!n.t) { say('В узле нет текста.', true); return; }
  copyText(n.t).then(function () { toast('Скопировано'); say('Скопировано: «' + n.t + '»'); },
    function () { say('Браузер не разрешил копирование. Выделите текст в поле и скопируйте вручную.', true); });
});
$('btnUndo').addEventListener('click', doUndo);
$('btnRedo').addEventListener('click', doRedo);
$('zIn').addEventListener('click', function () { setZoom(S.z * 1.2); });
$('zOut').addEventListener('click', function () { setZoom(S.z / 1.2); });
$('zFit').addEventListener('click', fit);
$('mapTitle').addEventListener('input', function () { if (S.map) { S.map.title = $('mapTitle').value.slice(0, 80); scheduleSave(); } });
$('mapTitle').addEventListener('blur', function () { if (S.map && !S.map.title.trim()) { S.map.title = 'Без названия'; $('mapTitle').value = S.map.title; scheduleSave(); } });

// клик по холсту
canvas.addEventListener('click', function (e) {
  var g = e.target.closest && e.target.closest('.node'); if (!g) return;
  var id = g.getAttribute('data-id'), n = S.ix[id] && S.ix[id].n; if (!n) return;
  if (e.target.closest('[data-tg]')) { S.sel = id; toggleFold(n); S.flagFocus = true; draw(); return; }
  selectNode(id, true);
});
canvas.addEventListener('dblclick', function (e) {
  var g = e.target.closest && e.target.closest('.node'); if (!g) return;
  selectNode(g.getAttribute('data-id'), false); nodeText.focus(); nodeText.select();
});
// клавиатура на узле
canvas.addEventListener('keydown', function (e) {
  var g = e.target.closest && e.target.closest('.node'); if (!g) return;
  var n = cur(), ent = n && S.ix[n.id]; if (!n) return;
  var k = e.key, handled = true;
  var order = visibleOrder(), i = order.indexOf(n);
  if (k === 'ArrowDown' || k === 'ArrowUp') {
    // соседи по тому же уровню в порядке отрисовки
    var same = order.filter(function (x) { return S.ix[x.id].d === ent.d; }), j = same.indexOf(n) + (k === 'ArrowDown' ? 1 : -1);
    if (same[j]) selectNode(same[j].id, true);
  } else if (k === 'ArrowLeft') { if (ent.p) selectNode(ent.p.id, true); }
  else if (k === 'ArrowRight') {
    if (n.c.length) { if (!n.o) { n.o = true; changed(true); } else selectNode(n.c[0].id, true); }
  }
  else if (k === 'Enter' && (e.ctrlKey || e.metaKey)) addNode(true);
  else if (k === 'Insert') addNode(true);
  else if (k === 'Enter') { if (ent.p) addNode(false); else addNode(true); }
  else if (k === 'F2') { nodeText.focus(); nodeText.select(); }
  else if (k === ' ') toggleFold();
  else if (k === 'Delete' || k === 'Backspace') delNode();
  else handled = false;
  if (handled) e.preventDefault();
});
document.addEventListener('keydown', function (e) {
  var mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  var inField = /^(INPUT|TEXTAREA)$/.test(document.activeElement && document.activeElement.tagName);
  if (mod && k === 'z' && !inField) { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); }
  else if (mod && k === 'y' && !inField) { e.preventDefault(); doRedo(); }
});
// масштаб: Ctrl+колесо и щипок
canvas.addEventListener('wheel', function (e) { if (e.ctrlKey) { e.preventDefault(); setZoom(S.z * (e.deltaY < 0 ? 1.1 : 1 / 1.1)); } }, { passive: false });
var pinch = null;
function dist(t) { return Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY); }
canvas.addEventListener('touchstart', function (e) { if (e.touches.length === 2) pinch = { d: dist(e.touches), z: S.z }; }, { passive: true });
canvas.addEventListener('touchmove', function (e) {
  if (pinch && e.touches.length === 2) { e.preventDefault(); var z = Math.max(0.3, Math.min(2.5, pinch.z * dist(e.touches) / pinch.d)); if (Math.abs(z - S.z) > 0.02) setZoom(z); }
}, { passive: false });
canvas.addEventListener('touchend', function (e) { if (e.touches.length < 2) pinch = null; });

// ---------- диалоги ----------
function openDlg(d) { if (d.showModal) d.showModal(); else d.setAttribute('open', ''); }
function closeDlg(d) { if (d.close) d.close(); else d.removeAttribute('open'); }
function fmtDate(t) { try { return new Date(t).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' }); } catch (e) { return ''; } }
function renderMaps() {
  var ul = $('mapList'); ul.textContent = '';
  $('storeWarn').hidden = storeOk;
  var idx = readIndex();
  if (!idx.length) { var li = document.createElement('li'); li.textContent = 'Пока нет сохранённых карт.'; ul.appendChild(li); }
  idx.forEach(function (m) {
    var li = document.createElement('li'); if (S.map && m.id === S.map.id) li.className = 'cur';
    var mi = document.createElement('div'); mi.className = 'mi';
    var a = document.createElement('div'); a.className = 'mn'; a.textContent = m.title || 'Без названия';
    var b = document.createElement('div'); b.className = 'md'; b.textContent = (m.n || '?') + ' узл. · ' + fmtDate(m.updated);
    mi.appendChild(a); mi.appendChild(b); li.appendChild(mi);
    var open = document.createElement('button'); open.type = 'button'; open.className = 'btn sec'; open.textContent = 'Открыть';
    open.setAttribute('aria-label', 'Открыть карту «' + m.title + '»');
    open.addEventListener('click', function () { var mm = loadMap(m.id); if (mm) { saveNow(); openMap(mm); closeDlg($('dlgMaps')); } else toast('Не удалось прочитать карту'); });
    var del = document.createElement('button'); del.type = 'button'; del.className = 'btn sec danger'; del.textContent = 'Удалить';
    del.setAttribute('aria-label', 'Удалить карту «' + m.title + '»');
    var armed = false;
    del.addEventListener('click', function () {
      if (!armed) { armed = true; del.textContent = 'Точно?'; setTimeout(function () { armed = false; del.textContent = 'Удалить'; }, 3000); return; }
      deleteMap(m.id);
    });
    li.appendChild(open); li.appendChild(del); ul.appendChild(li);
  });
}
function deleteMap(id) {
  var idx = readIndex().filter(function (m) { return m.id !== id; });
  writeIndex(idx); store.del('mm:map:' + id);
  if (S.map && S.map.id === id) {
    if (idx.length) { var m = loadMap(idx[0].id); if (m) { S.map = null; openMap(m); } }
    else { S.map = null; newBlank(); }
  }
  renderMaps(); toast('Карта удалена');
}
function newBlank() {
  if (S.map) saveNow();
  var r = mk('Главная мысль');
  openMap({ id: uid(), title: 'Новая карта', root: r, updated: Date.now() });
  nodeText.focus(); nodeText.select(); say('Пустая карта создана. Введите название главной мысли и нажмите Enter.');
}
function newFromText(text) {
  var r = parseText(text); if (!r) return null;
  if (S.map) saveNow();
  var m = { id: uid(), title: r.t.slice(0, 80), root: r, updated: Date.now() };
  openMap(m); return m;
}
$('btnMaps').addEventListener('click', function () { renderMaps(); openDlg($('dlgMaps')); });
$('newBlank').addEventListener('click', function () { closeDlg($('dlgMaps')); newBlank(); });
$('newText').addEventListener('click', function () { closeDlg($('dlgMaps')); $('textMsg').textContent = ''; openDlg($('dlgText')); $('textSrc').focus(); });
$('textSample').addEventListener('click', function () { $('textSrc').value = SAMPLE; $('textSrc').setAttribute('aria-invalid', 'false'); $('textMsg').textContent = ''; });
$('textGo').addEventListener('click', function () {
  var v = $('textSrc').value, msg = $('textMsg');
  if (!v.trim()) { msg.textContent = 'Вставьте текст или нажмите «Вставить пример».'; msg.className = 'msg err'; $('textSrc').setAttribute('aria-invalid', 'true'); $('textSrc').focus(); return; }
  if (v.length > 20000) { msg.textContent = 'Текст длиннее 20 000 символов. Сократите его.'; msg.className = 'msg err'; $('textSrc').setAttribute('aria-invalid', 'true'); return; }
  var m = newFromText(v);
  if (!m) { msg.textContent = 'Не удалось найти строки с текстом.'; msg.className = 'msg err'; return; }
  closeDlg($('dlgText')); $('textSrc').value = '';
  say('Карта построена по структуре текста (' + count(m.root) + ' узл.). Её можно править.');
});
$('textSrc').addEventListener('input', function () { $('textSrc').setAttribute('aria-invalid', 'false'); $('textMsg').textContent = ''; $('textMsg').className = 'msg'; });
$('impJson').addEventListener('click', function () { $('fileJson').click(); });
$('fileJson').addEventListener('change', function () {
  var f = this.files && this.files[0]; this.value = ''; if (!f) return;
  if (f.size > 2e6) { toast('Файл слишком большой'); return; }
  var fr = new FileReader();
  fr.onload = function () {
    try {
      var m = validMap(JSON.parse(fr.result));
      if (!m) throw 0;
      saveNow(); openMap(m); closeDlg($('dlgMaps')); say('Карта открыта из файла.');
    } catch (e) { toast('Это не файл карты'); }
  };
  fr.readAsText(f);
});
$('btnHelp').addEventListener('click', function () { openDlg($('dlgHelp')); });

// ---------- экспорт ----------
function mdOf() {
  var out = ['# ' + S.map.root.t];
  (function w(n, d) { n.c.forEach(function (k) { out.push(new Array(d + 1).join('  ') + '- ' + k.t); w(k, d + 1); }); })(S.map.root, 0);
  return out.join('\n') + '\n';
}
function jsonOf() {
  function strip(n) { return { t: n.t, o: n.o, c: n.c.map(strip) }; }
  return JSON.stringify({ title: S.map.title, root: strip(S.map.root) }, null, 2);
}
function fname(ext) { return (S.map.title || 'karta').replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_|_$/g, '').slice(0, 40).toLowerCase() + '.' + ext; }
function download(blob, name) {
  try {
    var u = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(u); }, 1500);
    $('expMsg').textContent = 'Файл «' + name + '» отправлен в загрузки. Если его нет, используйте «Копировать».'; $('expMsg').className = 'msg';
  } catch (e) { $('expMsg').textContent = 'Не удалось скачать файл. Используйте «Копировать».'; $('expMsg').className = 'msg err'; }
}
function copy(text, what) {
  function ok() { $('expMsg').textContent = what + ' скопирован в буфер обмена.'; $('expMsg').className = 'msg'; }
  function bad() { $('expMsg').textContent = 'Браузер не разрешил копирование.'; $('expMsg').className = 'msg err'; }
  try { navigator.clipboard.writeText(text).then(ok, bad); } catch (e) { bad(); }
}
function svgString() {
  var svg = canvas.querySelector('svg'); if (!svg) return null;
  var cs = getComputedStyle(root), c = svg.cloneNode(true);
  var vars = ['--bg', '--surface', '--text', '--line', '--accent', '--accent-text', '--b1', '--b2', '--b3', '--b4'];
  var css = ':root{' + vars.map(function (v) { return v + ':' + cs.getPropertyValue(v).trim(); }).join(';') + '}' +
    'svg{font:' + FONT + '}.node rect.bx{fill:var(--surface);stroke:var(--c);stroke-width:2}.node.root rect.bx{fill:var(--accent);stroke:var(--accent)}' +
    '.node text{fill:var(--text)}.node.root text{fill:var(--accent-text);font-weight:700}.node .tg circle{fill:var(--surface);stroke:var(--c);stroke-width:2}' +
    '.node.root .tg circle{fill:var(--accent-text);stroke:var(--accent-text)}.node .tg text{fill:var(--c);font-weight:700;text-anchor:middle}.node.root .tg text{fill:var(--accent)}' +
    '.node.sel rect.bx{stroke-dasharray:none}.edge{fill:none;stroke:var(--c);stroke-width:2;opacity:.8}';
  var st = document.createElementNS(NS, 'style'); st.textContent = css; c.insertBefore(st, c.firstChild);
  var W = S.dim.w, H = S.dim.h;
  c.setAttribute('xmlns', NS); c.setAttribute('width', W); c.setAttribute('height', H);
  c.removeAttribute('role'); c.removeAttribute('aria-label');
  c.querySelectorAll('[tabindex]').forEach(function (g) { g.removeAttribute('tabindex'); });
  var bg = document.createElementNS(NS, 'rect'); bg.setAttribute('width', W); bg.setAttribute('height', H); bg.setAttribute('fill', cs.getPropertyValue('--bg').trim());
  c.insertBefore(bg, st.nextSibling);
  return new XMLSerializer().serializeToString(c);
}
function exportPng() {
  var xml = svgString(); if (!xml) return;
  var W = S.dim.w, H = S.dim.h, sc = Math.min(2, 8000 / W, 8000 / H, 36e6 / (W * H) > 0 ? Math.sqrt(36e6 / (W * H)) : 2);
  var img = new Image();
  img.onload = function () {
    var cv = document.createElement('canvas'); cv.width = Math.round(W * sc); cv.height = Math.round(H * sc);
    var x = cv.getContext('2d'); x.scale(sc, sc); x.drawImage(img, 0, 0, W, H);
    cv.toBlob(function (b) { if (!b) { $('expMsg').textContent = 'Карта слишком большая для PNG. Скачайте SVG.'; $('expMsg').className = 'msg err'; return; } download(b, fname('png')); }, 'image/png');
  };
  img.onerror = function () { $('expMsg').textContent = 'Не удалось создать PNG. Скачайте SVG.'; $('expMsg').className = 'msg err'; };
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml);
}
$('btnExport').addEventListener('click', function () { $('expMsg').textContent = ''; $('xShare').hidden = !navigator.share; openDlg($('dlgExport')); });
$('xPng').addEventListener('click', exportPng);
$('xSvg').addEventListener('click', function () { var x = svgString(); if (x) download(new Blob([x], { type: 'image/svg+xml' }), fname('svg')); });
$('xMd').addEventListener('click', function () { download(new Blob([mdOf()], { type: 'text/markdown' }), fname('md')); });
$('xJson').addEventListener('click', function () { download(new Blob([jsonOf()], { type: 'application/json' }), fname('json')); });
$('cMd').addEventListener('click', function () { copy(mdOf(), 'Markdown'); });
$('cJson').addEventListener('click', function () { copy(jsonOf(), 'JSON'); });
$('xShare').addEventListener('click', function () { try { navigator.share({ title: S.map.title, text: mdOf() }).catch(function () {}); } catch (e) {} });

// ---------- тема ----------
function setTheme(t, persist) {
  root.setAttribute('data-theme', t);
  $('themeLabel').textContent = 'Тема: ' + (t === 'dark' ? 'тёмная' : 'светлая');
  $('themeIcon').textContent = t === 'dark' ? '☾' : '☀';
  $('btnTheme').setAttribute('aria-pressed', String(t === 'dark'));
  var m = document.querySelector('meta[name=theme-color]'); if (m) m.content = t === 'dark' ? '#0f141c' : '#1d4ed8';
  if (persist) store.set('mm:theme', t);
}
var th = store.get('mm:theme');
setTheme(th === 'dark' || th === 'light' ? th : (matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'), false);
$('btnTheme').addEventListener('click', function () { setTheme(root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark', true); if (S.map) draw(); });

// ---------- запуск ----------
(function start() {
  var idx = readIndex(), m = null, last = store.get('mm:last');
  if (last) m = loadMap(last);
  if (!m && idx.length) m = loadMap(idx[0].id);
  if (m) { m = validOwn(m); openMap(m); }
  else { var r = parseText(SAMPLE); openMap({ id: uid(), title: 'Пример: запуск продукта', root: r, updated: Date.now() }); say('Это пример карты. Нажмите на узел, чтобы править его, или откройте «Карты» → «Новая пустая карта».'); }
  canvas.focus();
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(function () {});
})();
function validOwn(m) { // сохранённая карта: сохраняем id, чистим структуру
  var v = validMap(m); if (!v) return m; v.id = m.id; return v;
}
window.addEventListener('resize', function () { if (S.map && S.z === 1) { /* оставляем как есть */ } });
})();
