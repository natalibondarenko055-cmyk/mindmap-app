// Управление проектом: задачи, сроки, диаграмма Ганта, презентация, разбиение ветки через нейросеть, CSV и ICS.
// Поля узла: st статус, pr приоритет (1-3), ds начало (ГГГГ-ММ-ДД), du дней, tk ключ задачи, af ключ задачи-предшественника, no заметка, tg метки.
(function () {
'use strict';

var NS = 'http://www.w3.org/2000/svg';
var ST = { todo: 'К выполнению', doing: 'В работе', done: 'Готово' };
var PR = { 1: 'Низкий', 2: 'Средний', 3: 'Высокий' };
var MON = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
var MONF = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
var A = null; // доступ к приложению, задаётся в init
var $ = function (id) { return document.getElementById(id); };

// ---------- даты: номер дня ----------
function day(s) { var m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s || ''); return m ? Math.round(Date.UTC(+m[1], m[2] - 1, +m[3]) / 864e5) : null; }
function date(d) { return new Date(d * 864e5); }
function iso(d) { return date(d).toISOString().slice(0, 10); }
function today() { var n = new Date(); return Math.round(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()) / 864e5); }
function weekend(d) { var w = date(d).getUTCDay(); return w === 0 || w === 6; }
function short(d) { return date(d).getUTCDate() + ' ' + MON[date(d).getUTCMonth()]; }

// ---------- поля задач ----------
function newKey() { return Math.random().toString(36).slice(2, 10); }
function clean(src, out) {
  if (ST.hasOwnProperty(src.st)) out.st = src.st;
  if (src.pr === 1 || src.pr === 2 || src.pr === 3) out.pr = src.pr;
  if (typeof src.ds === 'string' && day(src.ds) !== null && day(src.ds) > 0 && day(src.ds) < 80000) out.ds = src.ds;
  if (src.du >= 1) out.du = Math.min(999, Math.round(src.du));
  ['tk', 'af'].forEach(function (k) { if (typeof src[k] === 'string' && /^[a-z0-9-]{1,24}$/i.test(src[k])) out[k] = src[k]; });
  if (typeof src.no === 'string' && src.no) out.no = src.no.slice(0, 4000);
  if (typeof src.tg === 'string' && src.tg.trim()) out.tg = src.tg.slice(0, 120);
}
var FIELDS = ['st', 'pr', 'ds', 'du', 'tk', 'af', 'no', 'tg'];
function tags(n) { return (n.tg || '').split(/[,#]+/).map(function (t) { return t.trim(); }).filter(Boolean).slice(0, 5); }
function walk(roots, fn) { roots.forEach(function (r) { (function w(n, p, d, t) { fn(n, p, d, t); n.c.forEach(function (k) { w(k, n, d + 1, t); }); })(r, null, 0, r); }); }
// копия шаблона получает свои ключи, чтобы связи не пересекались с уже добавленными задачами
function rekey(root) {
  var map = {};
  walk([root], function (n) { if (n.tk) { map[n.tk] = newKey(); n.tk = map[n.tk]; } });
  walk([root], function (n) { if (n.af) n.af = map[n.af] || n.af; if (n.st && !n.ds && !n.af) n.ds = iso(today()); });
}

// расписание всех задач карты: key -> {s, e} в номерах дней
function schedule(map) {
  var skip = map.wd !== false, byKey = {}, memo = {}, busy = {};
  function work(d) { while (skip && weekend(d)) d++; return d; }
  walk(map.roots, function (n) { if (n.st && n.tk) byKey[n.tk] = n; });
  function calc(n) {
    if (memo[n.tk]) return memo[n.tk];
    busy[n.tk] = true;
    var own = day(n.ds), p = n.af && byKey[n.af], s;
    if (p && !busy[p.tk]) { var after = calc(p).e + 1; s = own === null ? after : Math.max(own, after); }
    else s = own === null ? today() : own;
    s = work(s);
    var e = s; for (var i = 1; i < (n.du || 1); i++) e = work(e + 1);
    busy[n.tk] = false;
    return (memo[n.tk] = { s: s, e: e });
  }
  Object.keys(byKey).forEach(function (k) { calc(byKey[k]); });
  return memo;
}
// сводка по ветке: сколько задач внутри и сколько готово, общий срок
function rollup(n, sch) {
  var r = { all: 0, done: 0, s: null, e: null };
  (function w(x) {
    x.c.forEach(function (k) {
      if (k.st) {
        r.all++; if (k.st === 'done') r.done++;
        var q = sch[k.tk]; if (q) { r.s = r.s === null ? q.s : Math.min(r.s, q.s); r.e = r.e === null ? q.e : Math.max(r.e, q.e); }
      }
      w(k);
    });
  })(n);
  return r;
}
// строка под названием узла
function meta(n, sch) {
  var parts = [], sum = n.c.length ? rollup(n, sch) : null;
  if (n.st) {
    var q = sch[n.tk];
    if (q) parts.push(q.s === q.e ? short(q.s) : short(q.s) + ' – ' + short(q.e));
    if (n.pr === 3) parts.push('важно');
  }
  if (sum && sum.all) parts.push(sum.done + '/' + sum.all);
  tags(n).forEach(function (t) { parts.push('#' + t); });
  if (n.no) parts.push('✎ заметка');
  if (!parts.length && !n.st) return null;
  var late = !!(n.st && n.st !== 'done' && sch[n.tk] && sch[n.tk].e < today());
  if (late) parts.unshift('просрочено');
  return { text: parts.join('  ·  '), st: n.st || '', late: late, pct: sum && sum.all ? sum.done / sum.all : null };
}

// ---------- изменение задачи ----------
function ensureKey(n) { if (!n.tk) n.tk = newKey(); }
function makeTask(n, st) {
  n.st = st || 'todo'; ensureKey(n);
  if (!n.ds && !n.af) n.ds = iso(today());
}
var taskId = null;
function target() { var e = A.S.ix[taskId]; return e ? e.n : null; }
function depends(from, onKey, byKey) { // зависит ли from от задачи onKey (защита от кольца)
  var seen = {};
  while (from && from.af && !seen[from.tk]) { if (from.af === onKey) return true; seen[from.tk] = 1; from = byKey[from.af]; }
  return false;
}
function fillTask() {
  var n = target(); if (!n) return;
  $('tkName').textContent = '«' + (n.t || 'Без названия') + '»';
  $('tkSt').value = n.st || ''; $('tkPr').value = n.pr || '';
  $('tkDs').value = n.ds || ''; $('tkDu').value = n.du || 1;
  $('tkTg').value = n.tg || ''; $('tkNo').value = n.no || '';
  var byKey = {}, list = [];
  walk(A.S.map.roots, function (x) { if (x.st && x.tk) { byKey[x.tk] = x; list.push(x); } });
  var af = $('tkAf'); af.textContent = '';
  af.appendChild(new Option('— не зависит —', ''));
  list.forEach(function (x) { if (x !== n && !(n.tk && depends(x, n.tk, byKey))) af.appendChild(new Option(x.t, x.tk)); });
  af.value = n.af && byKey[n.af] ? n.af : '';
  $('tkPlan').hidden = !n.st;
  var q = n.st && schedule(A.S.map)[n.tk];
  $('tkWhen').textContent = q ? 'По плану: ' + short(q.s) + ' – ' + short(q.e) + (A.S.map.wd !== false ? ', без выходных' : '') : '';
}
function openTask(id) {
  taskId = id || A.S.sel; if (!target()) return;
  fillTask(); A.openDlg($('dlgTask'));
}
function edit(fn) { var n = target(); if (!n) return; A.mutate(function () { fn(n); }); fillTask(); }
function bindTask() {
  $('tkSt').addEventListener('change', function () { var v = this.value; edit(function (n) { if (v) makeTask(n, v); else delete n.st; }); });
  $('tkPr').addEventListener('change', function () { var v = +this.value; edit(function (n) { if (v) n.pr = v; else delete n.pr; }); });
  $('tkDs').addEventListener('change', function () { var v = this.value; edit(function (n) { if (day(v) !== null) n.ds = v; else delete n.ds; }); });
  $('tkDu').addEventListener('change', function () { var v = Math.max(1, Math.min(999, Math.round(+this.value) || 1)); edit(function (n) { n.du = v; }); });
  $('tkAf').addEventListener('change', function () { var v = this.value; edit(function (n) { if (v) { n.af = v; delete n.ds; } else { delete n.af; n.ds = n.ds || iso(today()); } }); });
  $('tkTg').addEventListener('change', function () { var v = this.value.trim(); edit(function (n) { if (v) n.tg = v.slice(0, 120); else delete n.tg; }); });
  $('tkNo').addEventListener('change', function () { var v = this.value; edit(function (n) { if (v.trim()) n.no = v.slice(0, 4000); else delete n.no; }); });
  $('btnTask').addEventListener('click', function () { openTask(); });
}

// ---------- диаграмма Ганта ----------
var gantt = false, DW = 32, RH = 40, HH = 52, gDrag = null;
function el(name, attrs, text) { var e = document.createElementNS(NS, name); for (var k in attrs) e.setAttribute(k, attrs[k]); if (text != null) e.textContent = text; return e; }
function ganttRows() {
  var rows = [], sch = schedule(A.S.map);
  A.S.map.roots.forEach(function (r, ti) {
    (function w(n, d, col) {
      var sum = rollup(n, sch);
      if (!n.st && !sum.all) return;
      rows.push({ n: n, d: d, col: col, q: n.st ? sch[n.tk] : null, sum: sum });
      n.c.forEach(function (k, i) { w(k, d + 1, typeof k.k === 'number' ? k.k : d === 0 ? i % 6 : col); });
    })(r, 0, -1);
  });
  return rows;
}
function fit(text, px) { var max = Math.floor(px / 7.6); return text.length > max ? text.slice(0, Math.max(1, max - 1)) + '…' : text; }
function color(col) { return col < 0 ? 'var(--accent)' : 'var(--b' + (col + 1) + ')'; }
function ganttSvg(rows, LW, minW) {
  var s = null, e = null;
  rows.forEach(function (r) {
    var a = r.q ? r.q.s : r.sum.s, b = r.q ? r.q.e : r.sum.e;
    if (a !== null) { s = s === null ? a : Math.min(s, a); e = e === null ? b : Math.max(e, b); }
  });
  s -= 2; e = Math.max(e + 7, s + 28, s + Math.ceil(((minW || 0) - LW) / DW) - 1); // сетка не уже окна
  var days = e - s + 1, W = LW + days * DW, H = HH + rows.length * RH + 8, t = today(), skip = A.S.map.wd !== false;
  var svg = el('svg', { 'class': 'gsvg', viewBox: '0 0 ' + W + ' ' + H, width: W, height: H, role: 'group', 'aria-label': 'Диаграмма Ганта' });
  var grid = el('g', {}), bars = el('g', {}), left = el('g', { 'class': 'gleft' }), head = el('g', { 'class': 'ghead' });
  function X(d) { return LW + (d - s) * DW; }
  head.appendChild(el('rect', { 'class': 'gbg', x: 0, y: 0, width: W, height: HH }));
  for (var d = s; d <= e; d++) {
    var dt = date(d), first = dt.getUTCDate() === 1 || d === s;
    if (skip && weekend(d)) grid.appendChild(el('rect', { 'class': 'gwe', x: X(d), y: HH, width: DW, height: H - HH }));
    if (DW >= 20 || dt.getUTCDay() === 1) {
      grid.appendChild(el('line', { 'class': 'gline', x1: X(d), x2: X(d), y1: HH, y2: H }));
      head.appendChild(el('text', { 'class': 'gday' + (d === t ? ' now' : ''), x: X(d) + (DW >= 20 ? DW / 2 : 2), y: 42, 'text-anchor': DW >= 20 ? 'middle' : 'start' }, dt.getUTCDate()));
    }
    if (first && (d !== s || date(d + 5).getUTCMonth() === dt.getUTCMonth())) head.appendChild(el('text', { 'class': 'gmon', x: X(d) + 4, y: 18 }, MONF[dt.getUTCMonth()] + ' ' + dt.getUTCFullYear()));
  }
  if (t >= s && t <= e) grid.appendChild(el('line', { 'class': 'gnow', x1: X(t) + DW / 2, x2: X(t) + DW / 2, y1: HH, y2: H }));
  left.appendChild(el('rect', { 'class': 'gbg', x: 0, y: 0, width: LW, height: H }));
  left.appendChild(el('line', { 'class': 'gsep', x1: LW, x2: LW, y1: 0, y2: H }));
  left.appendChild(el('text', { 'class': 'gmon', x: 14, y: 32 }, 'Задачи'));
  var pos = {};
  rows.forEach(function (r, i) {
    var y = HH + i * RH, n = r.n, sel = n.id === A.S.sel;
    grid.appendChild(el('line', { 'class': 'gline', x1: LW, x2: W, y1: y + RH, y2: y + RH }));
    var lab = el('g', { 'class': 'glab' + (sel ? ' sel' : ''), 'data-id': n.id });
    lab.appendChild(el('rect', { x: 0, y: y, width: LW - 1, height: RH }));
    var x = 12 + Math.min(r.d, 4) * 12;
    var dot = el('circle', { 'class': 'gdot ' + (n.st || 'group'), cx: x + 5, cy: y + RH / 2, r: 5.5 }); dot.style.setProperty('--c', color(r.col)); lab.appendChild(dot);
    lab.appendChild(el('text', { x: x + 18, y: y + RH / 2 + 5, 'class': n.st ? '' : 'gh' }, fit(n.t || 'Без названия', LW - x - 22)));
    left.appendChild(lab);
    var g;
    if (r.q) {
      var bx = X(r.q.s), bw = (r.q.e - r.q.s + 1) * DW;
      pos[n.tk] = { x0: bx, x1: bx + bw, y: y + RH / 2, id: n.id };
      g = el('g', { 'class': 'gbar ' + n.st + (sel ? ' sel' : '') + (n.st !== 'done' && r.q.e < t ? ' late' : ''), 'data-id': n.id, tabindex: 0, role: 'button',
        'aria-label': n.t + ': ' + short(r.q.s) + ' – ' + short(r.q.e) + ', ' + ST[n.st] + '. Стрелки сдвигают начало, с Shift меняют длительность, Enter открывает задачу.' });
      g.style.setProperty('--c', color(r.col));
      g.appendChild(el('rect', { 'class': 'hit', x: bx, y: y, width: bw, height: RH }));
      g.appendChild(el('rect', { 'class': 'gb', x: bx + 2, y: y + 9, width: bw - 4, height: RH - 18, rx: 11 }));
      if (n.st === 'done') g.appendChild(el('path', { 'class': 'tick', d: 'M' + (bx + 9) + ' ' + (y + RH / 2) + 'l4 4 7-8' }));
      g.appendChild(el('rect', { 'class': 'grip-e', 'data-edge': 1, x: bx + bw - 12, y: y + 6, width: 14, height: RH - 12 }));
      g.appendChild(el('title', {}, n.t + ' · ' + short(r.q.s) + ' – ' + short(r.q.e) + ' · ' + ST[n.st] + (n.pr ? ' · приоритет: ' + PR[n.pr].toLowerCase() : '')));
      bars.appendChild(g);
    } else if (r.sum.s !== null) {
      var sx = X(r.sum.s), sw = (r.sum.e - r.sum.s + 1) * DW, pct = r.sum.done / r.sum.all;
      g = el('g', { 'class': 'gsum' }); g.style.setProperty('--c', color(r.col));
      g.appendChild(el('path', { d: 'M' + sx + ' ' + (y + 24) + 'v-8h' + sw + 'v8' }));
      g.appendChild(el('line', { x1: sx, x2: sx + sw * pct, y1: y + 16, y2: y + 16 }));
      g.appendChild(el('text', { x: sx + sw + 8, y: y + 25 }, Math.round(pct * 100) + '%'));
      bars.appendChild(g);
    }
  });
  var links = el('g', {});
  rows.forEach(function (r) {
    var n = r.n, a = n.af && pos[n.af], b = r.q && pos[n.tk]; if (!a || !b) return;
    var mx = a.x1 + 6, down = b.y > a.y ? 1 : -1;
    links.appendChild(el('path', { 'class': 'glink', d: 'M' + (a.x1 - 2) + ' ' + a.y + 'H' + mx + 'V' + (b.y - down * 16) + 'H' + (b.x0 + 12) + 'V' + (b.y - down * 11) }));
  });
  [grid, links, bars, head, left].forEach(function (g) { svg.appendChild(g); });
  return { svg: svg, s: s, W: W, H: H, head: head, left: left };
}
var view = null;
function drawGantt() {
  if (!gantt || !A.S.map) return;
  var box = $('gScroll'), sx = box.scrollLeft, sy = box.scrollTop, rows = ganttRows();
  var focus = box.contains(document.activeElement) ? document.activeElement.getAttribute('data-id') : null;
  box.textContent = '';
  var tasks = rows.filter(function (r) { return r.q; }), done = tasks.filter(function (r) { return r.n.st === 'done'; }).length;
  var late = tasks.filter(function (r) { return r.n.st !== 'done' && r.q.e < today(); }).length;
  $('gSum').textContent = tasks.length ? 'Готово ' + done + ' из ' + tasks.length + ' (' + Math.round(done / tasks.length * 100) + '%)' + (late ? ' · просрочено: ' + late : '') : '';
  $('gProg').style.width = (tasks.length ? done / tasks.length * 100 : 0) + '%';
  $('gEmpty').hidden = !!tasks.length;
  box.hidden = !tasks.length;
  if (!tasks.length) { view = null; return; }
  view = ganttSvg(rows, box.clientWidth < 600 ? 140 : 250, box.clientWidth);
  box.appendChild(view.svg);
  box.scrollLeft = sx; box.scrollTop = sy; stick();
  if (focus) { var f = box.querySelector('.gbar[data-id="' + focus + '"]'); if (f) f.focus({ preventScroll: true }); }
}
function stick() { // шапка с датами и колонка названий остаются на месте при прокрутке
  if (!view) return;
  var b = $('gScroll');
  view.head.setAttribute('transform', 'translate(0 ' + b.scrollTop + ')');
  view.left.setAttribute('transform', 'translate(' + b.scrollLeft + ' 0)');
}
function setGantt(on) {
  gantt = on;
  document.body.classList.toggle('gantt', on);
  $('viewMap').setAttribute('aria-pressed', String(!on)); $('viewGantt').setAttribute('aria-pressed', String(on));
  $('gSkip').checked = A.S.map.wd !== false;
  if (on) drawGantt(); else A.draw();
}
function shift(n, dStart, dDur) {
  var q = schedule(A.S.map)[n.tk]; if (!q) return;
  A.mutate(function () {
    if (dStart) { var s = q.s + dStart; while (A.S.map.wd !== false && weekend(s)) s += dStart > 0 ? 1 : -1; n.ds = iso(s); }
    if (dDur) n.du = Math.max(1, Math.min(999, (n.du || 1) + dDur));
  });
}
function bindGantt() {
  var box = $('gScroll');
  $('viewMap').addEventListener('click', function () { setGantt(false); });
  $('viewGantt').addEventListener('click', function () { setGantt(true); });
  box.addEventListener('scroll', stick);
  $('gSkip').addEventListener('change', function () { var v = this.checked; A.mutate(function () { A.S.map.wd = v; }); });
  $('gZoom').addEventListener('click', function () { DW = DW > 20 ? 12 : 32; this.textContent = DW > 20 ? 'Показать недели' : 'Показать дни'; drawGantt(); });
  $('gMake').addEventListener('click', function () { var id = A.S.sel, n = A.S.ix[id].n; A.mutate(function () { makeTask(n); }); openTask(id); });
  $('gDemo').addEventListener('click', function () { A.openTemplate('project'); $('gSkip').checked = A.S.map.wd !== false; });
  $('gPng').addEventListener('click', function () { exportGantt(); });
  box.addEventListener('pointerdown', function (e) {
    var g = e.target.closest('.gbar'); if (!g || e.button) return;
    var rect = g.querySelector('.gb');
    gDrag = { id: g.getAttribute('data-id'), x: e.clientX, edge: !!e.target.closest('[data-edge]'), rect: rect, x0: +rect.getAttribute('x'), w0: +rect.getAttribute('width'), d: 0, pid: e.pointerId };
    try { box.setPointerCapture(e.pointerId); } catch (x) {}
  });
  box.addEventListener('pointermove', function (e) {
    if (!gDrag || e.pointerId !== gDrag.pid) return;
    gDrag.d = Math.round((e.clientX - gDrag.x) / DW);
    if (gDrag.edge) gDrag.rect.setAttribute('width', Math.max(DW - 4, gDrag.w0 + gDrag.d * DW));
    else gDrag.rect.setAttribute('x', gDrag.x0 + gDrag.d * DW);
  });
  function end(e) {
    if (!gDrag || e.pointerId !== gDrag.pid) return;
    var g = gDrag; gDrag = null;
    var n = A.S.ix[g.id] && A.S.ix[g.id].n; if (!n) return;
    A.S.sel = g.id;
    if (!g.d || e.type === 'pointercancel') { A.select(g.id); return; }
    if (g.edge) { // длительность считаем в рабочих днях по новой дате конца
      var q = schedule(A.S.map)[n.tk], last = q.e + g.d, du = 0;
      for (var d = q.s; d <= last; d++) if (A.S.map.wd === false || !weekend(d)) du++;
      A.mutate(function () { n.du = Math.max(1, du); });
    } else shift(n, g.d, 0);
  }
  box.addEventListener('pointerup', end);
  box.addEventListener('pointercancel', end);
  box.addEventListener('click', function (e) { var g = e.target.closest('.glab'); if (g) A.select(g.getAttribute('data-id')); });
  box.addEventListener('dblclick', function (e) { var g = e.target.closest('.gbar,.glab'); if (g) openTask(g.getAttribute('data-id')); });
  box.addEventListener('keydown', function (e) {
    var g = e.target.closest && e.target.closest('.gbar'); if (!g) return;
    var id = g.getAttribute('data-id'), n = A.S.ix[id].n, dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (dir) { e.preventDefault(); A.S.sel = id; shift(n, e.shiftKey ? 0 : dir, e.shiftKey ? dir : 0); }
    else if (e.key === 'Enter') { e.preventDefault(); openTask(id); }
  });
}
function exportGantt() {
  var rows = ganttRows(); if (!rows.length) return;
  var v = ganttSvg(rows, 250);
  A.savePng(v.svg, v.W, v.H, A.fname('gantt.png'));
}

// ---------- CSV и календарь ----------
function taskList() {
  var sch = schedule(A.S.map), out = [];
  walk(A.S.map.roots, function (n) {
    if (!n.st) return;
    var path = [], e = A.S.ix[n.id];
    while (e && e.p) { path.unshift(e.p.t); e = A.S.ix[e.p.id]; }
    out.push({ n: n, q: sch[n.tk], path: path.join(' / ') });
  });
  return out;
}
function csv() {
  function cell(v) { v = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; }
  var rows = [['Задача', 'Раздел', 'Статус', 'Приоритет', 'Начало', 'Конец', 'Дней', 'Метки', 'Заметка']];
  taskList().forEach(function (x) { var n = x.n; rows.push([n.t, x.path, ST[n.st], PR[n.pr] || '', iso(x.q.s), iso(x.q.e), n.du || 1, tags(n).join(', '), n.no || '']); });
  return '﻿' + rows.map(function (r) { return r.map(cell).join(';'); }).join('\r\n') + '\r\n';
}
function icsText(v) { return String(v).replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/[,;]/g, '\\$&'); }
function fold(line) { // строки календаря не длиннее 75 байт
  var out = '', len = 0;
  Array.from(line).forEach(function (ch) {
    var b = new TextEncoder().encode(ch).length;
    if (len + b > 74) { out += '\r\n '; len = 1; }
    out += ch; len += b;
  });
  return out;
}
function ics() {
  var stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
  var out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//mindmap-app//RU', 'CALSCALE:GREGORIAN'];
  taskList().forEach(function (x) {
    out.push('BEGIN:VEVENT', 'UID:' + x.n.tk + '@mindmap-app', 'DTSTAMP:' + stamp,
      'DTSTART;VALUE=DATE:' + iso(x.q.s).replace(/-/g, ''), 'DTEND;VALUE=DATE:' + iso(x.q.e + 1).replace(/-/g, ''),
      'SUMMARY:' + icsText((x.n.st === 'done' ? '✓ ' : '') + x.n.t),
      'DESCRIPTION:' + icsText([x.path, ST[x.n.st], x.n.no || ''].filter(Boolean).join('\n')), 'END:VEVENT');
  });
  out.push('END:VCALENDAR');
  return out.map(fold).join('\r\n') + '\r\n';
}
function bindExport() {
  function go(make, type, ext) {
    if (!taskList().length) { $('expMsg').textContent = 'На карте нет задач. Выберите узел и нажмите «Задача».'; $('expMsg').className = 'msg err'; return; }
    A.download(new Blob([make()], { type: type }), A.fname(ext));
  }
  $('xCsv').addEventListener('click', function () { go(csv, 'text/csv', 'csv'); });
  $('xIcs').addEventListener('click', function () { go(ics, 'text/calendar', 'ics'); });
}

// ---------- презентация ----------
var P = null;
function slides() {
  var out = [{ title: A.S.map.title, ids: null }];
  A.S.map.roots.forEach(function (r) {
    function sub(n) { var a = [n.id]; if (n.o) n.c.forEach(function (k) { a = a.concat(sub(k)); }); return a; }
    if (A.S.map.roots.length > 1) out.push({ title: r.t, ids: sub(r) });
    (r.o ? r.c : []).forEach(function (k) { out.push({ title: k.t, ids: [r.id].concat(sub(k)), focus: sub(k) }); });
  });
  return out;
}
function box(ids) {
  var L = A.layout(), b = null;
  ids.forEach(function (id) {
    var q = L[id]; if (!q) return;
    b = b ? { x0: Math.min(b.x0, q.X), y0: Math.min(b.y0, q.Y), x1: Math.max(b.x1, q.X + q.W), y1: Math.max(b.y1, q.Y + q.H) } : { x0: q.X, y0: q.Y, x1: q.X + q.W, y1: q.Y + q.H };
  });
  return b;
}
function show(i) {
  P.i = Math.max(0, Math.min(P.list.length - 1, i));
  var s = P.list[P.i], on = {};
  (s.focus || s.ids || []).forEach(function (id) { on[id] = 1; });
  P.svg.querySelectorAll('.node').forEach(function (g) { g.classList.toggle('dim', !!s.ids && !on[g.getAttribute('data-id')]); });
  P.svg.querySelectorAll('.edge,.stop,.flow').forEach(function (g) { var id = g.getAttribute('data-to'); g.classList.toggle('dim', !!s.ids && !on[id]); });
  var d = A.S.dim, b = s.ids ? box(s.focus || s.ids) : null, to;
  if (b) { var w = Math.max(b.x1 - b.x0 + 120, 520), h = Math.max(b.y1 - b.y0 + 120, 300); to = [(b.x0 + b.x1 - w) / 2, (b.y0 + b.y1 - h) / 2, w, h]; }
  else to = [0, 0, d.w, d.h];
  $('pTitle').textContent = s.title; $('pCount').textContent = (P.i + 1) + ' / ' + P.list.length;
  $('pPrev').disabled = P.i === 0; $('pNext').disabled = P.i === P.list.length - 1;
  cancelAnimationFrame(P.raf);
  var from = P.vb || to, t0 = null, still = matchMedia('(prefers-reduced-motion:reduce)').matches;
  // камера: разгон и торможение, а при дальнем перелёте — отъезд в середине пути
  if (!P.vb && !still) P.vb = from = [to[0] - to[2] * .3, to[1] - to[3] * .3, to[2] * 1.6, to[3] * 1.6];
  var dist = Math.hypot(to[0] + to[2] / 2 - from[0] - from[2] / 2, to[1] + to[3] / 2 - from[1] - from[3] / 2);
  var lift = Math.min(.6, dist / Math.max(from[2] + to[2], 1));
  (function step(ts) {
    var k = still ? 1 : t0 === null ? 0 : Math.min(1, (ts - t0) / 1300);
    if (ts !== undefined && t0 === null) t0 = ts;
    var ez = k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2, v = from.map(function (a, j) { return a + (to[j] - a) * ez; });
    var out = lift * Math.sin(Math.PI * ez);
    v = [v[0] - v[2] * out / 2, v[1] - v[3] * out / 2, v[2] * (1 + out), v[3] * (1 + out)];
    P.svg.setAttribute('viewBox', v.join(' ')); P.vb = v;
    if (k < 1) P.raf = requestAnimationFrame(step);
  })();
}
function present() {
  if (gantt) setGantt(false);
  var src = $('canvas').querySelector('svg'); if (!src) return;
  var svg = src.cloneNode(true);
  svg.removeAttribute('width'); svg.removeAttribute('height'); svg.removeAttribute('role');
  svg.querySelectorAll('[tabindex]').forEach(function (g) { g.removeAttribute('tabindex'); });
  svg.querySelectorAll('.frame,.cp').forEach(function (g) { g.remove(); });
  svg.querySelectorAll('.sel').forEach(function (g) { g.classList.remove('sel'); });
  svg.querySelectorAll('.fx-in,.fx-draw,.fx-far').forEach(function (g) { g.classList.remove('fx-in', 'fx-draw', 'fx-far'); });
  $('pStage').textContent = ''; $('pStage').appendChild(svg);
  P = { svg: svg, list: slides(), i: 0, vb: null, raf: 0 };
  A.openDlg($('dlgShow')); show(0); $('pNext').focus();
}
function bindShow() {
  $('btnShow').addEventListener('click', present);
  $('pNext').addEventListener('click', function () { show(P.i + 1); });
  $('pPrev').addEventListener('click', function () { show(P.i - 1); });
  $('pFull').addEventListener('click', function () {
    if (document.fullscreenElement) document.exitFullscreen();
    else if ($('dlgShow').requestFullscreen) $('dlgShow').requestFullscreen().catch(function () {});
  });
  $('dlgShow').addEventListener('keydown', function (e) {
    var k = e.key;
    if (k === 'ArrowRight' || k === 'PageDown' || (k === ' ' && e.target.tagName !== 'BUTTON')) { e.preventDefault(); show(P.i + 1); }
    else if (k === 'ArrowLeft' || k === 'PageUp') { e.preventDefault(); show(P.i - 1); }
  });
  $('pStage').addEventListener('click', function () { show(P.i + 1); });
  $('dlgShow').addEventListener('close', function () { cancelAnimationFrame(P.raf); $('pStage').textContent = ''; if (document.fullscreenElement) document.exitFullscreen(); });
}

// ---------- разбить ветку на шаги через нейросеть (без ключей: копируем запрос, вставляем ответ) ----------
var aiId = null;
function aiPrompt(id) {
  var e = A.S.ix[id], n = e.n, path = [];
  for (var p = e.p; p; p = A.S.ix[p.id].p) path.unshift(p.t);
  return 'Разбей «' + n.t + '» на понятный выполнимый план: 3–7 шагов, при необходимости с подшагами (не глубже двух уровней).' +
    (path.length ? '\nКонтекст: ' + path.join(' → ') + '.' : '') +
    (n.c.length ? '\nУже есть (не повторяй): ' + n.c.map(function (k) { return k.t; }).join('; ') + '.' : '') +
    (n.no ? '\nЗаметка: ' + n.no : '') +
    '\nОтветь только списком без вступления: каждый пункт с «- », подшаги с отступом в два пробела. Пункт — до 8 слов.';
}
function aiAdd() {
  var e = A.S.ix[aiId]; if (!e) return;
  var lines = $('aiAns').value.replace(/\r/g, '').split('\n').filter(function (l) { return l.trim() && !/^\s*```/.test(l); });
  // оставляем только пункты списка, если они есть: вступления нейросети не нужны
  var marked = lines.filter(function (l) { return /^\s*([-*•–—]|\d+[.)])\s+/.test(l); });
  if (marked.length) lines = marked;
  var room = A.MAX_NODES - A.countAll();
  var tree = lines.length && room > 0 ? A.parseText('Ветка\n' + lines.map(function (l) { return '  ' + l.replace(/\*\*/g, ''); }).join('\n'), room + 1) : null;
  if (!tree || !tree.c.length) { $('aiMsg').textContent = room > 0 ? 'Вставьте ответ нейросети списком.' : 'На карте достигнут предел узлов.'; $('aiMsg').className = 'msg err'; return; }
  var asTasks = $('aiTasks').checked, n = e.n;
  A.closeDlg($('dlgAi'));
  A.mutate(function () {
    var prev = null, own = n.st && schedule(A.S.map)[n.tk]; // подзадачи начинаются не раньше своей задачи
    tree.c.forEach(function (k) {
      if (asTasks) { makeTask(k); if (own) k.ds = iso(own.s); if (prev) { k.af = prev.tk; delete k.ds; } prev = k; }
      n.c.push(k);
    });
    n.o = true;
  });
  $('aiAns').value = '';
  A.say('Добавлено веток: ' + tree.c.length + (asTasks ? ', задачи идут друг за другом' : '') + '. Можно отменить.');
}
function bindAi() {
  $('btnAi').addEventListener('click', function () {
    aiId = A.S.sel; var e = A.S.ix[aiId]; if (!e || e.t.pt) return;
    $('aiReq').value = aiPrompt(aiId); $('aiMsg').textContent = ''; A.openDlg($('dlgAi'));
  });
  $('aiCopy').addEventListener('click', function () {
    A.copyText($('aiReq').value).then(function () { $('aiMsg').textContent = 'Запрос скопирован. Вставьте его в Claude или другую нейросеть.'; $('aiMsg').className = 'msg'; },
      function () { $('aiReq').select(); $('aiMsg').textContent = 'Скопируйте выделенный текст вручную.'; $('aiMsg').className = 'msg err'; });
  });
  $('aiGo').addEventListener('click', aiAdd);
}

window.MMPM = {
  clean: clean, FIELDS: FIELDS, schedule: schedule, meta: meta, rekey: rekey, openTask: openTask, ST: ST,
  refresh: function () {
    if (!A) return;
    $('btnAi').disabled = !!(A.S.ix[A.S.sel] && A.S.ix[A.S.sel].t.pt);
    $('btnTask').disabled = $('btnAi').disabled;
    var n = A.S.ix[A.S.sel] && A.S.ix[A.S.sel].n;
    $('taskLbl').textContent = n && n.st ? ST[n.st] : 'Задача';
    drawGantt();
  },
  init: function (api) {
    A = api; bindTask(); bindGantt(); bindExport(); bindShow(); bindAi();
    window.MMPM.refresh();
    if (window.ResizeObserver) new ResizeObserver(function () { if (gantt && !gDrag) drawGantt(); }).observe($('gantt'));
  }
};
})();
