// Интеллект-карты: автономное приложение. Без сервера, без внешних запросов.
// Карта = несколько деревьев (roots) на одной странице. У корня дерева: dir (направление ветвей), x и y (положение).
// У узла: t текст, c дети, o развёрнут, k цвет ветки (0-5), s сторона (±1, для режима «в обе стороны»), d своё направление ветви первого уровня, a вложения, h подсказка из шаблона (первый ввод заменяет текст).
// Промты: у корня pt = true, его дети — плоский список карточек «один промт — один квадрат», порядок в списке = номер. p — текст промта (у корня: общий контекст), r — сохранённый ответ нейросети.
(function () {
'use strict';

var NS = 'http://www.w3.org/2000/svg';
var PM = window.MMPM; // задачи, Гант, презентация (pm.js)
var MAX_NODES = 500, MAX_LEN = 120, HIST = 100, FILE_MAX = 25 * 1024 * 1024, NODE_FILES = 10, JSON_FILES_MAX = 30 * 1024 * 1024;
var PROMPT_MAX = 8000, ANSWER_MAX = 20000, PREV_RE = /\{\{\s*ответ\s*\}\}/gi;
var DIRS = ['right', 'left', 'both', 'down', 'up'];
var DIR_RU = { right: 'вправо', left: 'влево', both: 'в обе стороны', down: 'вниз', up: 'вверх' };
var COLORS = ['Синий', 'Бирюзовый', 'Янтарный', 'Пурпурный', 'Малиновый', 'Зелёный'];
var OPEN_OK = /^(image\/(png|jpeg|gif|webp)|application\/pdf|text\/plain|audio\/(mpeg|ogg|wav)|video\/(mp4|webm))$/;
var SAMPLE = 'Запуск продукта\n  Задачи: лендинг, тест цены, заявки\n  Каналы: почта, партнёры, контекстная реклама\n  Риски\n    - сроки подрядчика\n    - рост цен на рекламу\n  Метрики: заявки, конверсия, цена заявки';

var IN_VSCODE = window.parent !== window && /[?&]vscode=1(&|$)/.test(location.search);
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
var S = { map: null, sel: null, ix: null, z: 1, undo: [], redo: [], dim: { w: 0, h: 0 }, editing: false, flagFocus: false, noClick: false };
var Ly = {}; // раскладка последней отрисовки: id -> {L,W,H,X,Y,sd,...}
var canvas = $('canvas'), nodeText = $('nodeText'), statusEl = $('status');

function mk(t) { return { id: uid(), t: t, c: [], o: true }; }
// старые цепочки-деревья раскладываются в список карточек, порядок шагов сохраняется
function flat(r) {
  if (!r.pt) return false;
  if (!r.c.some(function (k) { return k.c.length; })) return false;
  var out = [];
  (function w(n) { n.c.forEach(function (k) { out.push(k); w(k); }); })(r);
  out.forEach(function (k) { k.c = []; k.o = true; delete k.d; delete k.s; });
  r.c = out;
  return true;
}
function reindex() {
  var ix = {};
  // после раскладки в карточки старые координаты деревьев не подходят
  if (S.map.roots.filter(flat).length) S.map.roots.forEach(function (r) { delete r.x; delete r.y; });
  S.map.roots.forEach(function (r, ti) {
    (function walk(n, p, d, br, t) {
      ix[n.id] = { n: n, p: p, d: d, br: br, t: t };
      n.c.forEach(function (k, i) { walk(k, n, d + 1, typeof k.k === 'number' ? k.k : (d === 0 ? (t.pt ? ti : i) % 6 : br), t); });
    })(r, null, 0, 0, r);
  });
  S.ix = ix;
}
function count(n) { var c = 1; n.c.forEach(function (k) { c += count(k); }); return c; }
function countAll() { var c = 0; S.map.roots.forEach(function (r) { c += count(r); }); return c; }
function cur() { return S.ix[S.sel] ? S.ix[S.sel].n : null; }
function treeOf(n) { return S.ix[n.id].t; }
function dirOf(r) { return r.dir || 'right'; }
function isHz(dir) { return dir === 'right' || dir === 'left' || dir === 'both'; }
// Сторона первой ветки в режиме «в обе стороны»: заданная вручную или первая половина вправо, вторая влево
function sideOf(r, k, i) {
  if (k.s === 1 || k.s === -1) return k.s;
  return i < Math.ceil(r.c.length / 2) ? 1 : -1;
}
// Направление ветви первого уровня: своё, иначе общее направление дерева
function branchDir(r, k, i) {
  if (k.d) return k.d;
  var dir = dirOf(r);
  return dir === 'both' ? (sideOf(r, k, i) === 1 ? 'right' : 'left') : dir;
}
// ветвь первого уровня, в которой лежит узел (для корня null)
function branchOf(n) {
  var e = S.ix[n.id]; if (!e.p) return null;
  while (S.ix[e.n.id].d > 1) e = S.ix[e.p.id];
  return e.n;
}

// ---------- сообщения ----------
var toastT = 0;
function toast(t) { var e = $('toast'); e.textContent = t; e.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(function () { e.classList.remove('show'); }, 2200); }
function say(t, err) { statusEl.textContent = t; statusEl.className = 'status' + (err ? ' err' : ''); if (err && document.body.classList.contains('hide')) toast(t); }

// ---------- файлы-вложения (IndexedDB, запасной вариант: память вкладки) ----------
var memFiles = {}, dbP = null, filesPersist = true;
function openDb() {
  if (dbP) return dbP;
  dbP = new Promise(function (res) {
    try {
      var rq = indexedDB.open('mm-files', 1);
      rq.onupgradeneeded = function () { rq.result.createObjectStore('f', { keyPath: 'id' }); };
      rq.onsuccess = function () { res(rq.result); };
      rq.onerror = rq.onblocked = function () { filesPersist = false; res(null); };
    } catch (e) { filesPersist = false; res(null); }
  });
  return dbP;
}
function fput(rec) {
  return openDb().then(function (db) {
    if (!db) { memFiles[rec.id] = rec; return; }
    return new Promise(function (res) {
      try {
        var tx = db.transaction('f', 'readwrite'); tx.objectStore('f').put(rec);
        tx.oncomplete = function () { res(); };
        tx.onerror = tx.onabort = function () { filesPersist = false; memFiles[rec.id] = rec; res(); };
      } catch (e) { filesPersist = false; memFiles[rec.id] = rec; res(); }
    });
  });
}
function fget(id) {
  if (memFiles[id]) return Promise.resolve(memFiles[id]);
  return openDb().then(function (db) {
    if (!db) return null;
    return new Promise(function (res) {
      try { var r = db.transaction('f').objectStore('f').get(id); r.onsuccess = function () { res(r.result || null); }; r.onerror = function () { res(null); }; }
      catch (e) { res(null); }
    });
  });
}
function fdel(id) {
  delete memFiles[id];
  return openDb().then(function (db) { if (db) try { db.transaction('f', 'readwrite').objectStore('f').delete(id); } catch (e) {} });
}
function fkeys(mapId) { // id всех файлов карты
  return openDb().then(function (db) {
    var ids = Object.keys(memFiles).filter(function (k) { return memFiles[k].map === mapId; });
    if (!db) return ids;
    return new Promise(function (res) {
      try {
        var rq = db.transaction('f').objectStore('f').openCursor();
        rq.onsuccess = function () { var c = rq.result; if (c) { if (c.value.map === mapId && ids.indexOf(c.value.id) < 0) ids.push(c.value.id); c.continue(); } else res(ids); };
        rq.onerror = function () { res(ids); };
      } catch (e) { res(ids); }
    });
  });
}
function gcFiles(m) { // убираем файлы, на которые карта больше не ссылается
  var used = {};
  m.roots.forEach(function (r) { (function w(n) { (n.a || []).forEach(function (a) { used[a.id] = 1; }); n.c.forEach(w); })(r); });
  fkeys(m.id).then(function (ids) { ids.forEach(function (id) { if (!used[id]) fdel(id); }); });
}
function safeType(t) { t = String(t || '').toLowerCase().slice(0, 60); return /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(t) ? t : 'application/octet-stream'; }
function fmtSize(b) { return b < 1024 ? b + ' Б' : b < 1048576 ? Math.round(b / 1024) + ' КБ' : (b / 1048576).toFixed(1).replace('.', ',') + ' МБ'; }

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
  var idx = readIndex(), meta = { id: S.map.id, title: S.map.title, updated: S.map.updated, n: countAll() };
  var i = idx.findIndex(function (m) { return m.id === meta.id; });
  if (i < 0) idx.unshift(meta); else idx[i] = meta;
  writeIndex(idx);
  store.set('mm:last', S.map.id);
}
window.addEventListener('pagehide', saveNow);
document.addEventListener('visibilitychange', function () { if (document.hidden) saveNow(); });

function num(v, lo, hi) { v = +v; return isFinite(v) ? Math.max(lo, Math.min(hi, v)) : null; }
function sanitize(n, budget, isRoot) {
  if (!n || typeof n !== 'object' || budget.n <= 0) return null;
  budget.n--;
  var o = { id: uid(), t: String(n.t == null ? '' : n.t).slice(0, MAX_LEN), c: [], o: n.o !== false };
  if (typeof n.k === 'number' && n.k >= 0 && n.k < 6 && n.k % 1 === 0) o.k = n.k;
  if (n.s === 1 || n.s === -1) o.s = n.s;
  if (n.h === true) o.h = true;
  if (typeof n.p === 'string' && n.p) o.p = n.p.slice(0, PROMPT_MAX);
  if (typeof n.r === 'string' && n.r) o.r = n.r.slice(0, ANSWER_MAX);
  if (!isRoot && n.d !== 'both' && DIRS.indexOf(n.d) >= 0) o.d = n.d;
  if (isRoot) {
    if (n.pt === true) o.pt = true;
    if (DIRS.indexOf(n.dir) >= 0) o.dir = n.dir;
    var x = num(n.x, 0, 1e5), y = num(n.y, 0, 1e5);
    if (n.x != null && n.y != null && x !== null && y !== null) { o.x = x; o.y = y; }
  }
  PM.clean(n, o);
  if (Array.isArray(n.a)) {
    var a = [];
    n.a.slice(0, NODE_FILES).forEach(function (f) {
      if (!f || typeof f !== 'object') return;
      var meta = { id: '', n: String(f.n || 'файл').slice(0, 100), ty: safeType(f.ty), s: Math.max(0, +f.s || 0) };
      if (typeof f.d === 'string') { meta.id = uid(); budget.files.push({ meta: meta, d: f.d }); a.push(meta); }
      else if (typeof f.id === 'string' && /^[a-z0-9]{3,40}$/i.test(f.id)) { meta.id = f.id; a.push(meta); }
    });
    if (a.length) o.a = a;
  }
  (Array.isArray(n.c) ? n.c : []).forEach(function (k) { var s = sanitize(k, budget, false); if (s) o.c.push(s); });
  return o;
}
function validMap(m) {
  if (!m || typeof m !== 'object') return null;
  var src = Array.isArray(m.roots) ? m.roots : (m.root ? [m.root] : []);
  var budget = { n: MAX_NODES, files: [] }, roots = [];
  src.slice(0, 50).forEach(function (r) { var s = sanitize(r, budget, true); if (s) roots.push(s); });
  if (!roots.length) return null;
  var v = { id: uid(), title: String(m.title || roots[0].t || 'Без названия').slice(0, 80), roots: roots, updated: Date.now(), _files: budget.files };
  if (typeof m.key === 'string' && /^[a-z0-9-]{1,40}$/.test(m.key)) v.key = m.key;
  if (m.wd === false) v.wd = false;
  return v;
}
// сохраняем встроенные в JSON файлы в хранилище, затем открываем карту
function commitFiles(m) {
  var list = m._files || []; delete m._files;
  return Promise.all(list.map(function (f) {
    var mm = /^data:[^,]*;base64,/.test(f.d);
    if (!mm) return null;
    return fetch(f.d).then(function (r) { return r.blob(); }).then(function (b) {
      if (b.size > FILE_MAX) { f.meta.s = 0; return null; }
      f.meta.s = b.size;
      return fput({ id: f.meta.id, map: m.id, name: f.meta.n, type: f.meta.ty, size: b.size, blob: b.slice(0, b.size, f.meta.ty) });
    }).catch(function () { f.meta.s = 0; });
  })).then(function () { return m; });
}
function loadMap(id) {
  try {
    var m = JSON.parse(store.get('mm:map:' + id));
    if (m && m.root && !m.roots) { m.roots = [m.root]; delete m.root; }
    if (m && Array.isArray(m.roots) && m.roots.length) { m.id = id; return m; }
  } catch (e) {}
  return null;
}
function openMap(m) {
  S.map = m; reindex(); S.sel = m.roots[0].id; S.undo = []; S.redo = []; S.editing = false;
  $('mapTitle').value = m.title;
  draw(); fit(); updUi(); say('');
  saveNow();
  setTimeout(function () { if (S.map === m) gcFiles(m); }, 1500);
}

// Файл карты с ключом key пополняет уже сохранённую карту с тем же ключом: добавляются только новые узлы и деревья,
// правки пользователя не затираются. Узлы сопоставляются по тексту внутри одного родителя.
function mergeByKey(m) {
  if (!m.key || m._files.length) return m;
  saveNow();
  var old = null;
  readIndex().some(function (x) { var s = loadMap(x.id); if (s && s.key === m.key) old = s; return !!old; });
  if (!old) return m;
  var total = 0;
  function size(n) { return n.c.reduce(function (a, k) { return a + size(k); }, 1); }
  function add(list, k) {
    var s = size(k);
    if (total + s > MAX_NODES) return;
    list.push(k); total += s;
  }
  function merge(into, from) {
    from.c.forEach(function (k) {
      var same = into.c.filter(function (x) { return x.t === k.t; })[0];
      if (same) merge(same, k); else { add(into.c, k); into.o = true; }
    });
  }
  old.roots.forEach(flat); m.roots.forEach(flat);
  old.roots.forEach(function (r) { total += size(r); });
  m.roots.forEach(function (r, i) {
    // первое дерево считаем тем же, даже если его корень переименовали
    var same = old.roots.filter(function (x) { return x.t === r.t; })[0] || (i === 0 ? old.roots[0] : null);
    if (same) merge(same, r);
    else { delete r.x; delete r.y; add(old.roots, r); }
  });
  old._files = [];
  return old;
}

// ---------- история ----------
function snapshot() { return JSON.stringify({ r: S.map.roots, s: S.sel }); }
function pushHist() { S.undo.push(snapshot()); if (S.undo.length > HIST) S.undo.shift(); S.redo = []; }
function restore(str) {
  var o = JSON.parse(str); S.map.roots = o.r; reindex(); S.sel = S.ix[o.s] ? o.s : S.map.roots[0].id;
}
function doUndo() {
  if (!S.undo.length) return;
  S.redo.push(snapshot()); restore(S.undo.pop()); S.editing = false; changed(true); say('Действие отменено.');
}
function doRedo() {
  if (!S.redo.length) return;
  S.undo.push(snapshot()); restore(S.redo.pop()); S.editing = false; changed(true); say('Действие возвращено.');
}
function changed(focusNode) { reindex(); if (!S.ix[S.sel]) S.sel = S.map.roots[0].id; S.flagFocus = !!focusNode; draw(); updUi(); scheduleSave(); }
function mutate(fn) { pushHist(); S.editing = false; fn(); changed(false); }

// ---------- операции над деревьями ----------
function addNode(asChild) {
  var n = cur(); if (!n) return;
  if (countAll() >= MAX_NODES) { say('Предел приложения: ' + MAX_NODES + ' узлов.', true); return; }
  var chain = !!treeOf(n).pt;
  if (chain && S.ix[n.id].p) asChild = false;
  var k = mk(chain ? 'Новый промт' : 'Новая мысль');
  mutate(function () {
    if (asChild || !S.ix[n.id].p) { n.o = true; n.c.push(k); }
    else { var p = S.ix[n.id].p; p.c.splice(p.c.indexOf(n) + 1, 0, k); }
    S.sel = k.id;
  });
  say(treeOf(k).pt ? 'Добавлен квадрат. Впишите название, затем текст промта в поле ниже.' : 'Добавлен узел. Введите название и нажмите Enter.');
  editText();
}
function addTree(r, quiet) {
  var n = cur(), t = n ? treeOf(n) : null;
  if (!r) {
    if (countAll() >= MAX_NODES) { say('Предел приложения: ' + MAX_NODES + ' узлов.', true); return; }
    r = mk('Новая тема'); r.dir = t ? dirOf(t) : 'right';
  }
  mutate(function () { S.map.roots.splice(t ? S.map.roots.indexOf(t) + 1 : S.map.roots.length, 0, r); S.sel = r.id; });
  S.flagFocus = false;
  if (!quiet) { say('Добавлено новое дерево (всего ' + S.map.roots.length + '). Введите название и нажмите Enter.'); editText(); }
}
function move(kind) {
  var n = cur(), e = n && S.ix[n.id], p = e && e.p; if (!e) return;
  var list = p ? p.c : S.map.roots, i = list.indexOf(n), ok = true, msg = '';
  if (kind === 'up' && i < 1) ok = false;
  if (kind === 'down' && i >= list.length - 1) ok = false;
  if (kind === 'out' && (!p || (p.pt && !S.ix[p.id].p))) ok = false;
  if (kind === 'in' && i < 1) ok = false;
  if (!ok) return;
  mutate(function () {
    list.splice(i, 1);
    if (kind === 'up') { list.splice(i - 1, 0, n); msg = 'поднят'; }
    if (kind === 'down') { list.splice(i + 1, 0, n); msg = 'опущен'; }
    if (kind === 'out') {
      var g = S.ix[p.id].p;
      if (g) { delete n.d; g.c.splice(g.c.indexOf(p) + 1, 0, n); msg = 'вынесен на уровень выше'; }
      else { n.dir = branchDir(p, n, i); delete n.s; delete n.k; delete n.d; S.map.roots.splice(S.map.roots.indexOf(p) + 1, 0, n); msg = 'вынесен в отдельное дерево'; }
    }
    if (kind === 'in') {
      var q = list[i - 1]; q.o = true; delete n.d; q.c.push(n); msg = 'вложен в верхнего соседа';
      if (!p) { delete n.dir; delete n.x; delete n.y; delete n.pt; }
    }
  });
  say('«' + n.t + '»: ' + msg + '.');
  S.flagFocus = false;
}
function delNode() {
  var n = cur(), e = n && S.ix[n.id], p = e && e.p; if (!e) return;
  var extra = count(n) - 1;
  if (!p) {
    if (S.map.roots.length < 2) return;
    mutate(function () { var i = S.map.roots.indexOf(n); S.map.roots.splice(i, 1); S.sel = S.map.roots[Math.min(i, S.map.roots.length - 1)].id; });
    S.flagFocus = true; draw();
    say('Удалено дерево «' + n.t + '» (' + (extra + 1) + ' узл.). Можно отменить.');
    return;
  }
  mutate(function () { p.c.splice(p.c.indexOf(n), 1); S.sel = p.id; });
  S.flagFocus = true; draw();
  say('Удалён узел «' + n.t + '»' + (extra ? ' и ещё ' + extra + ' вложенных' : '') + '. Можно отменить.');
}
function toggleFold(n) {
  n = n || cur(); if (!n || !n.c.length || (treeOf(n).pt && S.ix[n.id].p)) return; // сами квадраты не сворачиваются
  mutate(function () { n.o = !n.o; });
}
function selectNode(id, focus) {
  S.sel = id; S.flagFocus = !!focus; draw(); updBar();
}
function setDir(dir) {
  var n = cur(); if (!n) return;
  var t = treeOf(n), b = branchOf(n);
  if (b) {
    if (dir === 'both' || branchDir(t, b, t.c.indexOf(b)) === dir) return;
    mutate(function () { b.d = dir; });
    say('Ветвь «' + b.t + '»: ' + DIR_RU[dir] + '. Остальные ветви не изменились.');
  } else {
    if (dirOf(t) === dir && !t.c.some(function (k) { return k.d; })) return;
    mutate(function () { t.dir = dir; t.c.forEach(function (k) { delete k.d; }); });
    say('Все ветви дерева «' + t.t + '»: ' + DIR_RU[dir] + '.');
  }
}
function rotate() {
  var n = cur(); if (!n) return;
  var order = ['right', 'down', 'left', 'up'], t = treeOf(n), b = branchOf(n);
  if (b) { setDir(order[(order.indexOf(branchDir(t, b, t.c.indexOf(b))) + 1) % 4]); return; }
  // всё дерево: каждая ветвь со своим направлением тоже поворачивается на 90°
  mutate(function () {
    function next(d) { return order[(order.indexOf(d) + 1) % 4]; }
    t.c.forEach(function (k) { if (k.d) k.d = next(k.d); });
    t.dir = dirOf(t) === 'both' ? 'down' : next(dirOf(t));
  });
  say('Дерево «' + t.t + '» повёрнуто на 90°.');
}
function setColor(k) {
  var n = cur(), e = n && S.ix[n.id]; if (!e || !e.p) return;
  mutate(function () { if (k === null) delete n.k; else n.k = k; });
  say(k === null ? 'Цвет ветки «' + n.t + '» снова автоматический.' : 'Цвет ветки «' + n.t + '»: ' + COLORS[k].toLowerCase() + '.');
}
function moveTree(dx, dy) {
  var n = cur(); if (!n) return;
  var t = treeOf(n), q = Ly[t.id]; if (!q) return;
  mutate(function () { t.x = Math.max(q.minx, q.ax + dx); t.y = Math.max(q.miny, q.ay + dy); });
}

// ---------- текст -> карта ----------
function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
function clean(s) { return cap(s.replace(/\s+/g, ' ').replace(/[\s.;,:]+$/, '').trim().slice(0, MAX_LEN)); }
function parseText(text, limit) {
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
  var virt = { c: [], lvl: -1 }, stack = [virt], budget = (limit || MAX_NODES) - 1;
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
  rootN.dir = 'right';
  return rootN;
}

// ---------- раскладка и отрисовка ----------
var mctx = document.createElement('canvas').getContext('2d');
var SYS = 'system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif';
var skin = 'metro';
// тон: название, схема, вид линий, шрифт узлов и три цвета для образца в списке
var TONES = [
  { id: '', name: 'Обычный' },
  { id: 'biz', name: 'Бизнес', scheme: 'light', line: 'elbow', font: '"Golos Text",', sm: ['#0f2a4a', '#eef1f5', '#c9a227'] },
  { id: 'future', name: 'Футуризм', scheme: 'dark', line: 'elbow', font: '"Golos Text",', sm: ['#070a18', '#22e4ff', '#ff4fd8'] },
  { id: 'calm', name: 'Спокойный', scheme: 'light', line: 'curve', font: '"Golos Text",', sm: ['#eef1ea', '#a9bfa9', '#4d6b57'] },
  { id: 'sunset', name: 'Закат', scheme: 'dark', line: 'curve', font: '"Golos Text",', sm: ['#2a1530', '#ff7d95', '#ffc15e'] },
  { id: 'notebook', name: 'Блокнот', scheme: 'light', line: 'curve', font: 'Georgia,"Times New Roman",', sm: ['#fbf6e9', '#cddcee', '#2b3a8f'] },
  { id: 'blueprint', name: 'Чертёж', scheme: 'dark', line: 'straight', font: 'ui-monospace,Consolas,"DejaVu Sans Mono",', sm: ['#0b3a6e', '#5d8cc4', '#ffffff'] },
  // пять тонов по кругу Иттена
  { id: 'crystal', name: 'Кристалл', scheme: 'dark', line: 'straight', font: '"Golos Text",', sm: ['#24085c', '#ffd60a', '#ff6ad5'] },
  { id: 'glass', name: 'Витраж', scheme: 'dark', line: 'elbow', font: '"Golos Text",', sm: ['#ff3b30', '#ffd000', '#3d8bff'] },
  { id: 'tropics', name: 'Тропики', scheme: 'dark', line: 'curve', font: '"Golos Text",', sm: ['#00605f', '#ff6a3d', '#a8e10c'] },
  { id: 'lava', name: 'Лава', scheme: 'dark', line: 'curve', font: '"Golos Text",', sm: ['#3a0610', '#ff3d1f', '#ffb300'] },
  { id: 'pop', name: 'Поп-арт', scheme: 'light', line: 'elbow', font: '"Golos Text",', sm: ['#ffd500', '#d6006c', '#0047ab'] },
  // деловые: бизнес, экономика, статистика
  { id: 'capital', name: 'Капитал', scheme: 'dark', line: 'elbow', font: '"Golos Text",', sm: ['#06245c', '#ffc400', '#0a6cff'] },
  { id: 'market', name: 'Биржа', scheme: 'dark', line: 'elbow', font: '"Golos Text",', sm: ['#04140f', '#00e676', '#ff3d57'] },
  { id: 'stats', name: 'Статистика', scheme: 'light', line: 'elbow', font: '"Golos Text",', sm: ['#f4f7ff', '#1546ff', '#ff5a00'] },
  // двухцветные: фон и один второй цвет
  { id: 'ink', name: 'Чернила', scheme: 'light', line: 'curve', font: 'Georgia,"Times New Roman",', sm: ['#f5eeda', '#15224a'] },
  { id: 'cherry', name: 'Вишня', scheme: 'light', line: 'curve', font: '"Golos Text",', sm: ['#ffe6ea', '#8c0f36'] },
  { id: 'lime', name: 'Графит и лайм', scheme: 'dark', line: 'elbow', font: '"Golos Text",', sm: ['#16181d', '#c8f53c'] },
  { id: 'emerald', name: 'Изумруд и персик', scheme: 'dark', line: 'curve', font: '"Golos Text",', sm: ['#0c3a33', '#ffc9a3'] },
  { id: 'cobalt', name: 'Кобальт и лимон', scheme: 'dark', line: 'straight', font: '"Golos Text",', sm: ['#1a2fa8', '#ffe866'] }
];
var tone = TONES[0];
function fontFamily() { return (tone.id ? tone.font : skin === 'metro' ? '"Golos Text",' : '') + SYS; }
function lineStyle() { return tone.id ? tone.line : skin === 'metro' ? 'metro' : 'curve'; }
var FONT = '15px "Golos Text",' + SYS;
var CARD = 220, CARD_GAP = 16, GD = 46, GB = 12, TG = 44, PAD = 16, LH = 19, ATT_W = 36, CP_W = 34;
function wrapText(t, bold, italic) {
  mctx.font = (italic ? 'italic ' : '') + (bold ? 'bold ' : '') + FONT;
  var words = t.split(' '), lines = [], l = '';
  words.forEach(function (w) { var tr = l ? l + ' ' + w : w; if (l && tr.length > 24) { lines.push(l); l = w; } else l = tr; });
  if (l) lines.push(l);
  var mw = 0; lines.forEach(function (s) { mw = Math.max(mw, mctx.measureText(s).width); });
  return { lines: lines.length ? lines : [''], w: Math.ceil(mw) };
}
function cvar(e) { return e.d === 0 ? 'var(--accent)' : 'var(--b' + (e.br + 1) + ')'; }
function el(name, attrs) { var e = document.createElementNS(NS, name); for (var k in attrs) e.setAttribute(k, attrs[k]); return e; }

// Раскладка одного дерева в его локальных координатах (корень в 0,0 по левому верхнему углу).
// Ось «глубины» идёт от корня к листьям, ось «ширины» поперёк; для горизонтальных направлений глубина — X.
// строки по ширине в пикселях; что не поместилось, обрезается многоточием
function fitLines(text, maxW, maxL, font) {
  mctx.font = font;
  var words = String(text).replace(/\s+/g, ' ').trim().split(' '), lines = [], l = '', i = 0;
  while (i < words.length && lines.length <= maxL) {
    var w = words[i], tr = l ? l + ' ' + w : w;
    if (mctx.measureText(tr).width <= maxW) { l = tr; i++; }
    else if (l) { lines.push(l); l = ''; }
    else { // слово длиннее строки
      var c = w.length - 1; while (c > 1 && mctx.measureText(w.slice(0, c)).width > maxW) c--;
      lines.push(w.slice(0, c)); words[i] = w.slice(c);
    }
  }
  if (l) lines.push(l);
  if (lines.length > maxL) {
    lines.length = maxL;
    var t = lines[maxL - 1]; while (t && mctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
    lines[maxL - 1] = t + '…';
  }
  return lines;
}
function cardCols() {
  var w = canvas.clientWidth - PAD * 2;
  return Math.max(1, Math.min(4, Math.floor((w + CARD_GAP) / (CARD + CARD_GAP))));
}
// промты: заголовок набора и под ним сетка квадратов, без линий
function layoutCards(r, cols) {
  var W = cols * CARD + (cols - 1) * CARD_GAP, FB = 'bold ' + FONT;
  var att = r.a && r.a.length ? ATT_W : 0;
  var lines = fitLines(r.t || ' ', W - 28 - att - CP_W - (r.c.length ? 26 : 0), 3, FB), tw = 0;
  mctx.font = FB; lines.forEach(function (s) { tw = Math.max(tw, mctx.measureText(s).width); });
  var H = lines.length * LH + 22;
  Ly[r.id] = { L: lines, tw: Math.ceil(tw), att: att, cp: CP_W, X: 0, Y: 0, W: W, H: H, sd: 1, dir: 'down', cols: cols };
  var kids = r.o ? r.c : [];
  kids.forEach(function (n, i) {
    var num = (i + 1) + '. ';
    Ly[n.id] = {
      L: fitLines(num + (n.t || ' '), CARD - 28, 2, FB), att: n.a && n.a.length ? ATT_W : 0, cp: CP_W, card: true,
      body: fitLines((n.p || '').trim() || 'Нет текста промта', CARD - 28, 7, '13px ' + FONT.slice(5)), empty: !(n.p || '').trim(),
      X: (i % cols) * (CARD + CARD_GAP), Y: H + CARD_GAP + Math.floor(i / cols) * (CARD + CARD_GAP), W: CARD, H: CARD, sd: 1, dir: 'down', cols: cols
    };
  });
  var rows = Math.ceil(kids.length / cols);
  return { nodes: [r].concat(kids), edges: [], bb: { x0: 0, y0: 0, x1: W, y1: H + rows * (CARD + CARD_GAP) } };
}
var META_H = 19;
function layoutTree(r, cols) {
  if (r.pt) return layoutCards(r, cols || cardCols());
  var sch = PM.schedule(S.map || { roots: [r] });
  function vis(n) { return n.o ? n.c : []; }
  (function measure(n, d) {
    var m = wrapText(n.t || ' ', n === r, n.h), att = n.a && n.a.length ? ATT_W : 0, cp = 0;
    var mt = PM.meta(n, sch), th = m.lines.length * LH + 16, W = m.w + 28 + (n.c.length ? 22 : 0) + att + cp, H = th;
    if (mt) { mctx.font = '12px ' + fontFamily(); W = Math.max(W, Math.ceil(mctx.measureText(mt.text).width) + 28 + (mt.st ? 18 : 0) + (n.c.length ? 22 : 0)); H += META_H; }
    Ly[n.id] = { L: m.lines, tw: m.w, att: att, cp: cp, W: W, H: H, th: th, mt: mt };
    vis(n).forEach(function (k) { measure(k, d + 1); });
  })(r, 0);
  var rq = Ly[r.id], nodes = [r], edges = [];
  var bb = { x0: 0, y0: 0, x1: rq.W, y1: rq.H };
  rq.X = 0; rq.Y = 0; rq.sd = 1; rq.dir = dirOf(r);
  var groups = { right: [], left: [], down: [], up: [] };
  vis(r).forEach(function (k) { groups[branchDir(r, k, r.c.indexOf(k))].push(k); });
  // сначала боковые группы, затем верхняя и нижняя: они отодвигаются, чтобы не наезжать на боковые
  ['right', 'left', 'down', 'up'].forEach(function (dir) {
    var ks = groups[dir]; if (!ks.length) return;
    var hz = isHz(dir), sd = (dir === 'left' || dir === 'up') ? -1 : 1;
    function total(a) { var t = -GB; a.forEach(function (k) { t += Ly[k.id].ext + GB; }); return t; }
    function stack(a, E) { var o = (E - total(a)) / 2; a.forEach(function (k) { var q = Ly[k.id]; q.off = o; o += q.ext + GB; }); }
    function ext(n) {
      var q = Ly[n.id], c = vis(n); q.sd = sd; q.dir = dir; q.bs = hz ? q.H : q.W;
      if (!c.length) { q.ext = q.bs; q.cb = q.bs / 2; return; }
      c.forEach(ext);
      q.ext = Math.max(q.bs, total(c)); stack(c, q.ext);
      var f = Ly[c[0].id], l = Ly[c[c.length - 1].id];
      q.cb = Math.min(Math.max(((f.off + f.cb) + (l.off + l.cb)) / 2, q.bs / 2), q.ext - q.bs / 2);
    }
    ks.forEach(ext); stack(ks, total(ks));
    var lv = [];
    (function w(a, d) { a.forEach(function (k) { var q = Ly[k.id]; q.d = d; lv[d] = Math.max(lv[d] || 0, hz ? q.W : q.H); w(vis(k), d + 1); }); })(ks, 0);
    var st = [0]; for (var i = 1; i < lv.length; i++) st[i] = st[i - 1] + lv[i - 1] + GD;
    var f = Ly[ks[0].id], l = Ly[ks[ks.length - 1].id];
    var shift = (hz ? rq.H : rq.W) / 2 - ((f.off + f.cb) + (l.off + l.cb)) / 2;
    var start = sd > 0 ? (hz ? rq.W : rq.H) + GD : -GD; // ближний к корню край первого уровня
    var placed = [];
    ks.forEach(function walk(k) {
      edges.push([r, k]);
      (function put(n, base) {
        var q = Ly[n.id], ds = hz ? q.W : q.H, pos = start + sd * st[q.d] - (sd > 0 ? 0 : ds), bc = base + q.cb;
        if (hz) { q.X = pos; q.Y = bc - q.H / 2; } else { q.Y = pos; q.X = bc - q.W / 2; }
        placed.push(q); nodes.push(n);
        vis(n).forEach(function (c) { edges.push([n, c]); put(c, base + Ly[c.id].off); });
      })(k, shift + Ly[k.id].off);
    });
    if (!hz) {
      var x0 = Math.min.apply(null, placed.map(function (q) { return q.X; })), x1 = Math.max.apply(null, placed.map(function (q) { return q.X + q.W; })), push = 0;
      nodes.forEach(function (n) {
        var o = Ly[n.id]; if (n === r || isHz(o.dir) === false || o.X > x1 + GB || o.X + o.W < x0 - GB) return;
        push = Math.max(push, sd > 0 ? o.Y + o.H + GD - start : start - (o.Y - GD));
      });
      placed.forEach(function (q) { q.Y += sd * push; });
    }
    placed.forEach(function (q) { bb.x0 = Math.min(bb.x0, q.X); bb.y0 = Math.min(bb.y0, q.Y); bb.x1 = Math.max(bb.x1, q.X + q.W); bb.y1 = Math.max(bb.y1, q.Y + q.H); });
  });
  return { nodes: nodes, edges: edges, bb: bb };
}

// линия метро: прямые участки со скруглёнными поворотами, соседние ветки идут общим стволом
function metroPath(x1, y1, x2, y2, hz) {
  if (!hz) { return swap(metroPath(y1, x1, y2, x2, true)); }
  var sx = x2 > x1 ? 1 : -1, dy = y2 - y1, sy = dy > 0 ? 1 : -1, mx = x1 + sx * Math.min(20, Math.abs(x2 - x1) / 2);
  var r = Math.min(14, Math.abs(dy) / 2, Math.abs(mx - x1), Math.abs(x2 - mx));
  if (Math.abs(dy) < 1) return 'M' + x1 + ' ' + y1 + ' L' + x2 + ' ' + y2;
  return 'M' + x1 + ' ' + y1 + ' L' + (mx - sx * r) + ' ' + y1 + ' Q' + mx + ' ' + y1 + ' ' + mx + ' ' + (y1 + sy * r) +
    ' L' + mx + ' ' + (y2 - sy * r) + ' Q' + mx + ' ' + y2 + ' ' + (mx + sx * r) + ' ' + y2 + ' L' + x2 + ' ' + y2;
}
function swap(d) { return d.replace(/(-?[\d.]+) (-?[\d.]+)/g, '$2 $1'); }
function edgePath(a, b) {
  var qa = Ly[a.id], qb = Ly[b.id], ls = lineStyle(), hz = isHz(qb.dir), sd = qb.sd, x1, y1, x2, y2;
  if (hz) {
    x1 = sd > 0 ? qa.X + qa.W : qa.X; y1 = qa.Y + qa.H / 2; x2 = sd > 0 ? qb.X : qb.X + qb.W; y2 = qb.Y + qb.H / 2;
    if (ls === 'metro' || ls === 'elbow') return metroPath(x1, y1, x2, y2, true);
    if (ls === 'straight') return 'M' + x1 + ' ' + y1 + ' L' + x2 + ' ' + y2;
    var mx = (x1 + x2) / 2; return 'M' + x1 + ' ' + y1 + ' C' + mx + ' ' + y1 + ' ' + mx + ' ' + y2 + ' ' + x2 + ' ' + y2;
  }
  x1 = qa.X + qa.W / 2; y1 = sd > 0 ? qa.Y + qa.H : qa.Y; x2 = qb.X + qb.W / 2; y2 = sd > 0 ? qb.Y : qb.Y + qb.H;
  if (ls === 'metro' || ls === 'elbow') return metroPath(x1, y1, x2, y2, false);
  if (ls === 'straight') return 'M' + x1 + ' ' + y1 + ' L' + x2 + ' ' + y2;
  var my = (y1 + y2) / 2; return 'M' + x1 + ' ' + y1 + ' C' + x1 + ' ' + my + ' ' + x2 + ' ' + my + ' ' + x2 + ' ' + y2;
}

// раскрытый набор промтов не накрывает деревья под собой: они временно отъезжают вниз, сохранённые места не меняются
function clearPrompts(boxes) {
  var placed = [], GAP = 28;
  boxes.slice().sort(function (a, b) { return (a.ay + a.T.bb.y0) - (b.ay + b.T.bb.y0); }).forEach(function (b) {
    var bb = b.T.bb, moved = true;
    while (moved) {
      moved = false;
      placed.forEach(function (p) {
        if (!b.r.pt && !p.r.pt) return; // обычные деревья остаются там, куда их поставили
        var pb = p.T.bb;
        if (b.ax + bb.x0 >= p.ax + pb.x1 || p.ax + pb.x0 >= b.ax + bb.x1) return;
        if (b.ay + bb.y0 >= p.ay + pb.y1 + GAP || p.ay + pb.y0 >= b.ay + bb.y1 + GAP) return;
        b.ay = p.ay + pb.y1 + GAP - bb.y0; moved = true;
      });
    }
    placed.push(b);
  });
}
function draw() {
  if (!S.map) return;
  syncPrompt();
  Ly = {};
  var all = [], edges = [], frames = [], cursor = 0, first = true, W = 0, H = 0;
  var boxes = S.map.roots.map(function (r) {
    var T = layoutTree(r), rq = Ly[r.id], minx = -T.bb.x0, miny = -T.bb.y0, ax, ay;
    if (typeof r.x === 'number' && typeof r.y === 'number') { ax = Math.max(r.x, minx); ay = Math.max(r.y, miny); }
    else { ax = minx; ay = first ? miny : cursor + TG - T.bb.y0; }
    first = false;
    cursor = Math.max(cursor, ay + T.bb.y1);
    return { r: r, T: T, rq: rq, minx: minx, miny: miny, ax: ax, ay: ay };
  });
  clearPrompts(boxes);
  boxes.forEach(function (b) {
    var r = b.r, T = b.T, rq = b.rq, ax = b.ax, ay = b.ay;
    rq.ax = ax; rq.ay = ay; rq.minx = b.minx; rq.miny = b.miny;
    T.nodes.forEach(function (n) { var q = Ly[n.id]; q.X += ax + PAD; q.Y += ay + PAD; });
    W = Math.max(W, ax + T.bb.x1); H = Math.max(H, ay + T.bb.y1);
    frames.push({ id: r.id, x: ax + T.bb.x0 + PAD - 10, y: ay + T.bb.y0 + PAD - 10, w: T.bb.x1 - T.bb.x0 + 20, h: T.bb.y1 - T.bb.y0 + 20 });
    all.push.apply(all, T.nodes); edges.push.apply(edges, T.edges);
  });
  W += PAD * 2; H += PAD * 2;
  S.dim = { w: W, h: H };

  var svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
  svg.setAttribute('width', Math.round(W * S.z)); svg.setAttribute('height', Math.round(H * S.z));
  svg.setAttribute('role', 'tree'); svg.setAttribute('aria-label', 'Интеллект-карта: ' + S.map.title + (S.map.roots.length > 1 ? ', деревьев: ' + S.map.roots.length : ''));
  var activeT = S.ix[S.sel] ? S.ix[S.sel].t.id : null;
  if (S.map.roots.length > 1) frames.forEach(function (f) {
    if (f.id !== activeT) return;
    svg.appendChild(el('rect', { 'class': 'frame', x: f.x, y: f.y, width: f.w, height: f.h }));
  });
  var stops = [];
  edges.forEach(function (e) {
    var p = el('path', { 'class': 'edge', d: edgePath(e[0], e[1]) });
    p.setAttribute('data-to', e[1].id); p.style.setProperty('--c', cvar(S.ix[e[1].id])); svg.appendChild(p);
  });
  if (lineStyle() === 'metro') edges.forEach(function (e) { // точка пересадки там, где линия входит в станцию
    var q = Ly[e[1].id], hz = isHz(q.dir);
    var c = el('circle', { 'class': 'stop', 'data-to': e[1].id, r: 5, cx: hz ? (q.sd > 0 ? q.X : q.X + q.W) : q.X + q.W / 2, cy: hz ? q.Y + q.H / 2 : (q.sd > 0 ? q.Y : q.Y + q.H) });
    c.style.setProperty('--c', cvar(S.ix[e[1].id])); stops.push(c);
  });
  var selG = null;
  all.forEach(function (n) {
    var e = S.ix[n.id], q = Ly[n.id], g = el('g', { 'class': 'node' + (e.d === 0 ? ' root' : '') + (n.id === S.sel ? ' sel' : '') + (n.h ? ' hint' : '') + (q.card ? ' card' : '') });
    g.style.setProperty('--c', cvar(e));
    if (q.mt) g.classList.add(q.mt.st ? 'st-' + q.mt.st : 'has-meta');
    if (q.mt && q.mt.late) g.classList.add('late');
    var th = q.th || q.H;
    g.setAttribute('transform', 'translate(' + q.X + ' ' + q.Y + ')');
    g.setAttribute('role', 'treeitem'); g.setAttribute('data-id', n.id);
    g.setAttribute('aria-level', e.d + 1); g.setAttribute('aria-selected', String(n.id === S.sel));
    if (n.c.length && (!e.t.pt || e.d === 0)) g.setAttribute('aria-expanded', String(n.o));
    g.setAttribute('aria-label', (n.t || 'Пустой узел') + (n.a && n.a.length ? ', файлов: ' + n.a.length : ''));
    g.setAttribute('tabindex', n.id === S.sel ? '0' : '-1');
    g.appendChild(el('rect', { 'class': 'bx', width: q.W, height: q.H, rx: 10 }));
    var top = n.c.length && e.t.pt && e.d === 0 ? 11 : 8;
    q.L.forEach(function (s, i) { var t = el('text', { x: 14, y: top + 14 + i * LH - 1 }); if (q.card) t.setAttribute('font-weight', '700'); t.textContent = s; g.appendChild(t); });
    if (q.card) q.body.forEach(function (s, i) {
      var t = el('text', { 'class': 'body' + (q.empty ? ' empty' : ''), x: 14, y: 22 + q.L.length * LH + 12 + i * 17, 'font-size': 13 }); t.textContent = s; g.appendChild(t);
    });
    if (q.att) {
      var ag = el('g', { 'class': 'att', 'data-att': '1', transform: 'translate(' + (q.card ? '14 ' + (q.H - 30) : (14 + q.tw + 8) + ' ' + (th / 2 - 10)) + ')' });
      ag.appendChild(el('rect', { width: 30, height: 20 }));
      ag.appendChild(el('path', { d: 'M21 11.5l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l7.9-7.9', transform: 'translate(3 3) scale(.58)' }));
      var ct = el('text', { x: 18, y: 14.5 }); ct.textContent = String(n.a.length); ag.appendChild(ct);
      g.appendChild(ag);
    }
    if (q.cp) {
      var has = e.d === 0 ? hasSteps(n) : !!(n.p || '').trim();
      var cg = el('g', { 'class': 'cp' + (has ? '' : ' off') + (n.r ? ' done' : ''), 'data-copy': '1', transform: 'translate(' + (q.card ? (q.W - 38) + ' ' + (q.H - 36) : (14 + q.tw + 8 + q.att) + ' ' + (th / 2 - 13)) + ')' });
      var tip = el('title', {}); tip.textContent = e.d === 0 ? 'Копировать все промты набора' : 'Копировать промт'; cg.appendChild(tip);
      cg.appendChild(el('rect', { width: 28, height: 26, rx: 7 }));
      cg.appendChild(el('path', { d: n.r ? 'M8 13.5l4 4 8-9' : 'M11 10h9v11h-9zM8 17V6h9' }));
      g.appendChild(cg);
    }
    if (n.c.length && (!e.t.pt || e.d === 0)) {
      var tg = el('g', { 'class': 'tg', 'data-tg': '1' });
      tg.appendChild(el('circle', { cx: q.W - 16, cy: th / 2, r: 11 }));
      var t2 = el('text', { x: q.W - 16, y: th / 2 + 5, 'aria-hidden': 'true' }); t2.textContent = n.o ? '−' : '+'; tg.appendChild(t2);
      g.appendChild(tg);
    }
    if (q.mt) {
      var mx = 14, my = q.H - 11;
      if (q.mt.st) {
        var mk2 = el('g', { 'class': 'mk ' + q.mt.st, transform: 'translate(20 ' + (my - 4) + ')' });
        mk2.appendChild(el('circle', { r: 5.5 }));
        if (q.mt.st === 'doing') mk2.appendChild(el('path', { d: 'M0 -5.5a5.5 5.5 0 0 1 0 11z' }));
        if (q.mt.st === 'done') mk2.appendChild(el('path', { d: 'M-2.8 0l2 2.2 3.6-4' }));
        g.appendChild(mk2); mx = 32;
      }
      var tm = el('text', { 'class': 'meta', x: mx, y: my, 'font-size': 12 }); tm.textContent = q.mt.text; g.appendChild(tm);
      if (q.mt.pct !== null) {
        g.appendChild(el('rect', { 'class': 'pb', x: 14, y: q.H - 6, width: q.W - 28, height: 2.5 }));
        g.appendChild(el('rect', { 'class': 'pf', x: 14, y: q.H - 6, width: (q.W - 28) * q.mt.pct, height: 2.5 }));
      }
    }
    if (n.id === S.sel) selG = g;
    svg.appendChild(g);
  });
  stops.forEach(function (c) { svg.appendChild(c); });
  var sx = canvas.scrollLeft, sy = canvas.scrollTop;
  canvas.textContent = ''; canvas.appendChild(svg);
  canvas.scrollLeft = sx; canvas.scrollTop = sy;
  if (selG) {
    if (S.flagFocus) selG.focus({ preventScroll: true });
    reveal(selG);
  }
  S.flagFocus = false;
  window.MMWOW.decor(svg);
  window.MMFX.drawn(svg);
  $('zFit').textContent = Math.round(S.z * 100) + '%';
  PM.refresh();
}
function reveal(g) {
  var a = g.getBoundingClientRect(), b = canvas.getBoundingClientRect(), m = 24;
  if (drag && drag.moved) return;
  if (a.left < b.left + m) canvas.scrollLeft -= (b.left + m - a.left);
  else if (a.right > b.right - m) canvas.scrollLeft += (a.right - (b.right - m));
  if (a.top < b.top + m) canvas.scrollTop -= (b.top + m - a.top);
  else if (a.bottom > b.bottom - m) canvas.scrollTop += (a.bottom - (b.bottom - m));
}
function setZoom(z) { S.z = Math.max(0.3, Math.min(2.5, z)); draw(); }
function fit(all) {
  if (!S.map) return;
  S.z = 1; draw();
  var z = Math.min(1, (canvas.clientWidth - 8) / S.dim.w, (canvas.clientHeight - 8) / S.dim.h);
  // при открытии не меньше 0.95 (подписи не мельче 14 px); по кнопке показываем всё целиком
  S.z = Math.max(all === true ? 0.3 : 0.95, z); draw(); canvas.scrollLeft = 0; canvas.scrollTop = 0;
}

// ---------- панель и кнопки ----------
(function buildSwatches() {
  var sw = $('sw'), a = document.createElement('button');
  a.type = 'button'; a.className = 'btn sec auto'; a.setAttribute('data-col', 'auto'); a.setAttribute('aria-pressed', 'false'); a.textContent = 'Авто';
  a.title = 'Цвет по порядку веток'; sw.appendChild(a);
  COLORS.forEach(function (name, i) {
    var b = document.createElement('button'); b.type = 'button'; b.className = 'btn sec'; b.setAttribute('data-col', String(i));
    b.setAttribute('aria-pressed', 'false'); b.setAttribute('aria-label', 'Цвет ветки: ' + name.toLowerCase()); b.title = name;
    var d = document.createElement('span'); d.className = 'dot'; d.style.setProperty('--sc', 'var(--b' + (i + 1) + ')'); b.appendChild(d); sw.appendChild(b);
  });
  sw.addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    setColor(b.getAttribute('data-col') === 'auto' ? null : +b.getAttribute('data-col'));
  });
})();
function updBar() {
  var n = cur(); if (!n) return;
  var e = S.ix[n.id], p = e.p, list = p ? p.c : S.map.roots, i = list.indexOf(n), b = branchOf(n), dir = b ? branchDir(e.t, b, e.t.c.indexOf(b)) : dirOf(e.t);
  var mixed = !b && e.t.c.some(function (k) { return k.d; });
  if (document.activeElement !== nodeText) nodeText.value = n.h ? '' : n.t;
  nodeText.placeholder = n.h ? n.t : S.hint && S.hint.id === n.id ? S.hint.t : 'Текст узла';
  $('addSib').disabled = !p;
  $('del').disabled = !p && S.map.roots.length < 2; $('del').textContent = p ? 'Удалить' : 'Удалить дерево';
  $('mvUp').disabled = !(i > 0); $('mvDown').disabled = !(i < list.length - 1);
  $('mvOut').disabled = !p || !!(p.pt && !S.ix[p.id].p); $('mvIn').disabled = !(i > 0);
  $('btnFold').disabled = !n.c.length; $('btnFold').textContent = n.o ? 'Свернуть' : 'Развернуть';
  $('filesLbl').textContent = 'Файлы' + (n.a && n.a.length ? ' (' + n.a.length + ')' : '');
  var chain = !!e.t.pt;
  $('addChild').textContent = chain ? '+ Промт' : '+ Ветка'; $('addSib').textContent = '+ Рядом';
  // у квадратов нет ветвей: лишние кнопки убираем
  ['addSib', 'mvOut', 'mvIn', 'dirLbl', 'dirSeg', 'btnRot'].forEach(function (id) { $(id).hidden = chain; });
  $('btnFold').hidden = chain && !!p;
  $('copyNode').textContent = !chain ? 'Копировать' : p ? 'Копировать промт' : 'Копировать все';
  $('copyNode').classList.toggle('sec', !chain);
  var cl = !chain ? 'Копировать текст узла' : p ? 'Копировать этот промт' : 'Копировать все промты набора';
  $('copyNode').title = cl; $('copyNode').setAttribute('aria-label', cl);
  syncPrompt();
  $('dirLbl').textContent = b ? 'Эта ветвь' : 'Всё дерево';
  document.querySelectorAll('[data-dir]').forEach(function (x) { var d = x.getAttribute('data-dir'); x.setAttribute('aria-pressed', String(!mixed && d === dir)); x.disabled = !!b && d === 'both'; });
  document.querySelectorAll('#sw button').forEach(function (b) {
    var c = b.getAttribute('data-col'), on = c === 'auto' ? typeof n.k !== 'number' : n.k === +c;
    b.setAttribute('aria-pressed', String(on)); b.disabled = !p;
  });
}
function updUi() { updBar(); $('btnUndo').disabled = !S.undo.length; $('btnRedo').disabled = !S.redo.length; }

nodeText.addEventListener('focus', function () { S.editing = false; S.hint = null; });
nodeText.addEventListener('input', function () {
  var n = cur(); if (!n) return;
  var v = nodeText.value.replace(/\s+/g, ' ').slice(0, MAX_LEN);
  if (!S.editing) { pushHist(); S.editing = true; }
  if (n.h && v) { S.hint = { id: n.id, t: n.t }; delete n.h; }
  if (!n.h || v) n.t = v;
  draw(); updUi(); scheduleSave();
  nodeText.setAttribute('aria-invalid', 'false');
});
nodeText.addEventListener('blur', function () {
  var n = cur(); S.editing = false;
  // стёртый ответ возвращает подсказку шаблона
  if (n && !n.t.trim() && S.hint && S.hint.id === n.id) { n.t = S.hint.t; n.h = true; S.hint = null; draw(); updUi(); scheduleSave(); return; }
  S.hint = null;
  if (n && !n.t.trim()) { n.t = 'Новая мысль'; draw(); updUi(); scheduleSave(); say('Пустое название заменено на «Новая мысль».'); }
  else if (n) { n.t = n.t.trim(); draw(); updBar(); }
});
nodeText.addEventListener('keydown', function (e) {
  if (e.key === 'Enter') { e.preventDefault(); nodeText.blur(); S.flagFocus = true; draw(); }
  if (e.key === 'Escape') { nodeText.blur(); S.flagFocus = true; draw(); }
});
$('addChild').addEventListener('click', function () { addNode(true); });
$('addSib').addEventListener('click', function () { addNode(false); });
$('addTree').addEventListener('click', function () { addTree(); });
$('mvUp').addEventListener('click', function () { move('up'); });
$('mvDown').addEventListener('click', function () { move('down'); });
$('mvOut').addEventListener('click', function () { move('out'); });
$('mvIn').addEventListener('click', function () { move('in'); });
$('del').addEventListener('click', delNode);
$('btnFold').addEventListener('click', function () { toggleFold(); });
$('btnRot').addEventListener('click', rotate);
document.querySelectorAll('[data-dir]').forEach(function (b) { b.addEventListener('click', function () { setDir(b.getAttribute('data-dir')); }); });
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
function copyWith(text, done) {
  copyText(text).then(function () { toast('Скопировано'); say(done); },
    function () { say('Браузер не разрешил копирование. Выделите текст в поле и скопируйте вручную.', true); });
}

// ---------- цепочки промтов ----------
function hasSteps(n) { return n.c.some(function (k) { return (k.p || '').trim() || hasSteps(k); }); }
// промт одного шага: общий контекст корня + текст, {{ответ}} заменяется ответом предыдущего шага
function stepPrompt(n) {
  var e = S.ix[n.id], body = (n.p || '').trim(), ctx = (e.t.p || '').trim(), i = e.t.c.indexOf(n), prev = i > 0 ? (e.t.c[i - 1].r || '').trim() : '', missing = false;
  if (!body) return null;
  body = body.replace(PREV_RE, function (m) { if (prev) return prev; missing = true; return m; });
  return { text: (ctx ? ctx + '\n\n' : '') + body, missing: missing, first: i === 0 };
}
// все промты набора по порядку номеров
function chainPrompt(n) {
  var path = S.ix[n.id].t.c;
  var steps = [];
  path.forEach(function (s, i) {
    var body = (s.p || '').trim(); if (!body) return;
    steps.push('## Промт ' + (i + 1) + '. ' + s.t + '\n' + body.replace(PREV_RE, function () { return '[результат предыдущего шага]'; }));
  });
  if (!steps.length) return null;
  var ctx = (S.ix[n.id].t.p || '').trim();
  return { n: steps.length, text: (ctx ? ctx + '\n\n' : '') + 'Выполни промты по порядку. Результат каждого используй в следующем.\n\n' + steps.join('\n\n') };
}
function copyStep(n) {
  if (!S.ix[n.id].p) { copyChain(n); return; }
  var s = stepPrompt(n);
  if (!s) { say('В квадрате «' + n.t + '» пока нет текста промта.', true); return; }
  copyWith(s.text, !s.missing ? 'Промт «' + n.t + '» скопирован.' :
    s.first ? 'Скопировано. У первого промта нет предыдущего: {{ответ}} остался как есть.' :
    'Скопировано, но ответ предыдущего промта не сохранён: {{ответ}} остался как есть.');
}
function copyChain(n) {
  var c = chainPrompt(n);
  if (!c) { say('В наборе пока нет ни одного промта.', true); return; }
  copyWith(c.text, 'Промты скопированы (всего: ' + c.n + ').');
}
var prmTab = 'p', prmText = $('prmText');
function syncPrompt() {
  var n = cur(), box = $('prm'); if (!n) return;
  var e = S.ix[n.id], chain = !!e.t.pt, isRoot = !e.p;
  box.hidden = !chain; if (!chain) return;
  var tab = isRoot ? 'p' : prmTab, v = n[tab] || '', key = n.id + tab;
  $('tabP').textContent = isRoot ? 'Общий контекст' : 'Промт ' + (e.t.c.indexOf(n) + 1);
  $('tabR').hidden = isRoot; $('tabR').textContent = 'Ответ' + (n.r ? ' ✓' : '');
  $('tabP').setAttribute('aria-pressed', String(tab === 'p')); $('tabR').setAttribute('aria-pressed', String(tab === 'r'));
  $('cpChain').hidden = isRoot;
  prmText.maxLength = tab === 'p' ? PROMPT_MAX : ANSWER_MAX;
  prmText.placeholder = isRoot ? 'Роль, тема, аудитория, стиль. Добавляется в начало каждого копируемого промта.' :
    tab === 'r' ? 'Вставьте сюда ответ нейросети. Он подставится в следующий промт вместо {{ответ}}.' :
    'Текст промта. {{ответ}} — место для ответа предыдущего промта.';
  prmText.setAttribute('aria-label', isRoot ? 'Общий контекст набора' : tab === 'p' ? 'Текст промта' : 'Ответ нейросети');
  if (document.activeElement !== prmText || prmText.getAttribute('data-key') !== key) { prmText.value = v; prmText.setAttribute('data-key', key); }
}
prmText.addEventListener('focus', function () { S.editing = false; });
prmText.addEventListener('blur', function () { S.editing = false; });
prmText.addEventListener('input', function () {
  var n = cur(); if (!n) return;
  var key = S.ix[n.id].p ? prmTab : 'p';
  if (!S.editing) { pushHist(); S.editing = true; }
  if (prmText.value) n[key] = prmText.value; else delete n[key];
  draw(); updUi(); scheduleSave();
});
$('tabP').addEventListener('click', function () { prmTab = 'p'; S.editing = false; syncPrompt(); });
$('tabR').addEventListener('click', function () { prmTab = 'r'; S.editing = false; syncPrompt(); });
$('cpChain').addEventListener('click', function () { var n = cur(); if (n) copyChain(n); });
$('addChain').addEventListener('click', function () {
  var tp = (window.MM_TEMPLATES || []).filter(function (t) { return t.id === 'chain'; })[0]; if (!tp) return;
  if (countAll() + count(tp.root) > MAX_NODES) { say('Предел приложения: ' + MAX_NODES + ' узлов.', true); return; }
  prmTab = 'p'; useTemplate(tp, true);
});

$('copyNode').addEventListener('click', function () {
  var n = cur(); if (!n) return;
  if (treeOf(n).pt) { copyStep(n); return; }
  if (!n.t) { say('В узле нет текста.', true); return; }
  copyText(n.t).then(function () { toast('Скопировано'); say('Скопировано: «' + n.t + '»'); },
    function () { say('Браузер не разрешил копирование. Выделите текст в поле и скопируйте вручную.', true); });
});
$('btnUndo').addEventListener('click', doUndo);
$('btnRedo').addEventListener('click', doRedo);
$('zIn').addEventListener('click', function () { setZoom(S.z * 1.2); });
$('zOut').addEventListener('click', function () { setZoom(S.z / 1.2); });
$('zFit').addEventListener('click', function () { fit(true); });
$('mapTitle').addEventListener('input', function () { if (S.map) { S.map.title = $('mapTitle').value.slice(0, 80); scheduleSave(); } });
$('mapTitle').addEventListener('blur', function () { if (S.map && !S.map.title.trim()) { S.map.title = 'Без названия'; $('mapTitle').value = S.map.title; scheduleSave(); } });
// вид панели: где стоит (dock), уменьшена (mini), свёрнута (hide)
var view = { dock: 'bottom', mini: false, hide: false };
try {
  var pv = JSON.parse(store.get('mm:panel') || '{}');
  if (pv.dock === 'left' || pv.dock === 'right') view.dock = pv.dock;
  view.mini = pv.mini === true; view.hide = pv.hide === true;
  if (pv.prmH > 0) view.prmH = pv.prmH;
  if (pv.barH > 0) view.barH = pv.barH;
  if (pv.sideW > 0) view.sideW = pv.sideW;
} catch (e) { /* испорченная запись: остаётся вид по умолчанию */ }
var wide = window.matchMedia('(min-width:721px)');
function applyView() {
  var b = document.body;
  b.setAttribute('data-dock', view.dock);
  $('prmText').style.height = view.prmH ? view.prmH + 'px' : '';
  b.classList.toggle('mini', view.mini); b.classList.toggle('hide', view.hide);
  sizePanel();
  document.querySelectorAll('button[data-dock]').forEach(function (x) { x.setAttribute('aria-pressed', String(x.getAttribute('data-dock') === view.dock)); });
  var m = view.mini ? 'Вернуть обычный размер панели' : 'Уменьшить панель';
  $('pMini').setAttribute('aria-pressed', String(view.mini)); $('pMini').title = m; $('pMini').setAttribute('aria-label', m);
  $('pHide').setAttribute('aria-expanded', String(!view.hide));
  $('pHide').title = view.hide ? 'Показать панель управления' : 'Свернуть панель управления';
  $('pHideLbl').textContent = view.hide ? 'Панель' : 'Свернуть';
  setBarH();
}
function setView(patch) {
  for (var k in patch) view[k] = patch[k];
  store.set('mm:panel', JSON.stringify(view));
  applyView(); if (S.map) draw();
}
// поле текста узла: свёрнутую панель сначала раскрываем
function editText() { if (view.hide) setView({ hide: false }); nodeText.focus(); nodeText.select(); }
document.querySelectorAll('button[data-dock]').forEach(function (x) { x.addEventListener('click', function () { setView({ dock: x.getAttribute('data-dock') }); }); });
$('pMini').addEventListener('click', function () { setView({ mini: !view.mini }); });
$('pHide').addEventListener('click', function () { setView({ hide: !view.hide }); });
// размер поля промта: ручку тянут мышью или пальцем, с клавиатуры — стрелки
var grip = $('prmGrip'), sizing = null;
function sideDock() { return view.dock !== 'bottom' && wide.matches; }
function sizePrm(h) {
  var t = $('prmText');
  // внизу стараемся оставить холст на виду, но в низком окне поле всё равно растёт (панель прокручивается)
  var H = window.innerHeight;
  var max = sideDock() ? H * 0.7 : Math.max(H * 0.4, H - document.querySelector('.top').offsetHeight - ($('bar').offsetHeight - t.offsetHeight) - 80);
  t.style.height = Math.round(Math.max(44, Math.min(h, max))) + 'px';
}
function keepPrm() { view.prmH = parseInt($('prmText').style.height, 10); store.set('mm:panel', JSON.stringify(view)); }
grip.addEventListener('pointerdown', function (e) {
  if (e.button) return;
  e.preventDefault(); grip.setPointerCapture(e.pointerId);
  sizing = { y: e.clientY, h: $('prmText').offsetHeight, k: sideDock() ? 1 : -1, moved: false };
});
grip.addEventListener('pointermove', function (e) { if (sizing) { sizing.moved = true; sizePrm(sizing.h + sizing.k * (e.clientY - sizing.y)); } });
function sizeEnd() { if (sizing && sizing.moved) keepPrm(); sizing = null; }
grip.addEventListener('pointerup', sizeEnd);
grip.addEventListener('pointercancel', sizeEnd);
grip.addEventListener('keydown', function (e) {
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
  e.preventDefault();
  sizePrm($('prmText').offsetHeight + ((e.key === 'ArrowDown') === sideDock() ? 24 : -24)); keepPrm();
});
grip.addEventListener('dblclick', function () { delete view.prmH; $('prmText').style.height = ''; store.set('mm:panel', JSON.stringify(view)); });
// размер всей панели: внизу тянут верхний край (высота), сбоку — край у холста (ширина)
var pgrip = $('pGrip'), psizing = null;
function sizePanel() {
  var side = sideDock(), bar = $('bar'), h = !side && !view.hide && view.barH;
  bar.classList.toggle('sized', !!h); bar.style.height = h ? h + 'px' : '';
  if (side && view.sideW) document.body.style.setProperty('--side', 'min(' + view.sideW + 'px, 70vw)');
  else document.body.style.removeProperty('--side');
  pgrip.setAttribute('aria-orientation', side ? 'vertical' : 'horizontal');
}
function panelSize() { return sideDock() ? $('bar').offsetWidth : $('bar').offsetHeight; }
function setPanel(v) {
  if (sideDock()) view.sideW = Math.round(Math.max(260, Math.min(v, window.innerWidth * 0.7)));
  else view.barH = Math.round(Math.max(96, Math.min(v, window.innerHeight - document.querySelector('.top').offsetHeight - 60)));
  sizePanel(); setBarH();
}
function keepPanel() { store.set('mm:panel', JSON.stringify(view)); if (S.map) draw(); }
pgrip.addEventListener('pointerdown', function (e) {
  if (e.button) return;
  e.preventDefault(); pgrip.setPointerCapture(e.pointerId);
  var side = sideDock();
  psizing = { p: side ? e.clientX : e.clientY, s: panelSize(), k: side && view.dock === 'left' ? 1 : -1, side: side, moved: false };
});
pgrip.addEventListener('pointermove', function (e) {
  if (!psizing) return;
  psizing.moved = true; setPanel(psizing.s + psizing.k * ((psizing.side ? e.clientX : e.clientY) - psizing.p));
});
function panelEnd() { if (psizing && psizing.moved) keepPanel(); psizing = null; }
pgrip.addEventListener('pointerup', panelEnd);
pgrip.addEventListener('pointercancel', panelEnd);
pgrip.addEventListener('keydown', function (e) {
  var side = sideDock(), more = side ? (view.dock === 'left' ? 'ArrowRight' : 'ArrowLeft') : 'ArrowUp';
  var less = side ? (view.dock === 'left' ? 'ArrowLeft' : 'ArrowRight') : 'ArrowDown';
  if (e.key !== more && e.key !== less) return;
  e.preventDefault(); setPanel(panelSize() + (e.key === more ? 24 : -24)); keepPanel();
});
pgrip.addEventListener('dblclick', function () { delete view[sideDock() ? 'sideW' : 'barH']; sizePanel(); setBarH(); keepPanel(); });
if (wide.addEventListener) wide.addEventListener('change', applyView);
// высота нижней панели нужна для положения подсказки и кнопок масштаба
function setBarH() {
  var side = view.dock !== 'bottom' && wide.matches && !view.hide;
  root.style.setProperty('--toph', document.querySelector('.top').offsetHeight + 'px');
  root.style.setProperty('--barh', (side ? 0 : view.hide ? 52 : $('bar').offsetHeight) + 'px');
}
if (window.ResizeObserver) new ResizeObserver(setBarH).observe($('bar')); else window.addEventListener('resize', setBarH);

// окно или панель изменились: квадраты переставляются под новую ширину
var colsWas = 0;
if (window.ResizeObserver) new ResizeObserver(function () {
  var c = cardCols(); if (c === colsWas) return;
  colsWas = c;
  if (S.map && S.map.roots.some(function (r) { return r.pt; })) draw();
}).observe(canvas);

// клик по холсту
canvas.addEventListener('click', function (e) {
  if (S.noClick) return;
  var g = e.target.closest && e.target.closest('.node'); if (!g) return;
  var id = g.getAttribute('data-id'), n = S.ix[id] && S.ix[id].n; if (!n) return;
  if (e.target.closest('[data-tg]')) { S.sel = id; toggleFold(n); S.flagFocus = true; draw(); return; }
  if (e.target.closest('[data-att]')) { selectNode(id, false); openFiles(); return; }
  if (e.target.closest('[data-copy]')) { selectNode(id, true); copyStep(n); return; }
  selectNode(id, true);
});
canvas.addEventListener('dblclick', function (e) {
  var g = e.target.closest && e.target.closest('.node'); if (!g || e.target.closest('[data-copy]')) return;
  selectNode(g.getAttribute('data-id'), false); editText();
});
// перетаскивание: дерево за корень, холст за пустое место (мышью)
var drag = null;
canvas.addEventListener('pointerdown', function (e) {
  if (e.button !== 0) return;
  var g = e.target.closest && e.target.closest('.node');
  if (g) {
    if (!g.classList.contains('root') || e.target.closest('[data-tg],[data-att],[data-copy]')) return;
    var id = g.getAttribute('data-id'), q = Ly[id]; if (!q) return;
    drag = { kind: 'tree', id: id, sx: e.clientX, sy: e.clientY, ox: q.ax, oy: q.ay, moved: false, pid: e.pointerId };
  } else if (e.pointerType === 'mouse') {
    drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, sl: canvas.scrollLeft, st: canvas.scrollTop, moved: false, pid: e.pointerId };
  }
});
canvas.addEventListener('pointermove', function (e) {
  if (!drag || e.pointerId !== drag.pid) return;
  var dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
  if (!drag.moved) {
    if (Math.hypot(dx, dy) < 5) return;
    drag.moved = true; try { canvas.setPointerCapture(e.pointerId); } catch (x) {}
    if (drag.kind === 'tree') { pushHist(); S.sel = drag.id; reindex(); updUi(); } else canvas.classList.add('panning');
  }
  if (drag.kind === 'pan') { canvas.scrollLeft = drag.sl - dx; canvas.scrollTop = drag.st - dy; }
  else { var r = S.ix[drag.id] && S.ix[drag.id].n; if (!r) return; r.x = Math.max(0, drag.ox + dx / S.z); r.y = Math.max(0, drag.oy + dy / S.z); draw(); }
});
function endDrag(e) {
  if (!drag || e.pointerId !== drag.pid) return;
  var d = drag; drag = null; canvas.classList.remove('panning');
  if (!d.moved) return;
  S.noClick = true; setTimeout(function () { S.noClick = false; }, 0);
  if (d.kind === 'tree') {
    var r = S.ix[d.id] && S.ix[d.id].n, q = Ly[d.id];
    if (r && q) { r.x = q.ax; r.y = q.ay; }
    S.flagFocus = true; draw(); updUi(); scheduleSave(); say('Дерево перемещено. Можно отменить.');
  }
}
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

// переход по карте стрелками: в направлении ветвей
function navKey(k, n, e, q) {
  var vec = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[k], target = null;
  if (e.t.pt) { // квадраты: влево и вправо по номерам, вверх и вниз по рядам
    var list = e.t.c, i = list.indexOf(n), cols = q.cols, ti = S.map.roots.indexOf(e.t);
    if (!e.p && !n.o && n.c.length && vec[0] + vec[1] > 0) { n.o = true; changed(true); return; }
    if (!e.p) target = vec[0] + vec[1] > 0 ? list[0] || S.map.roots[ti + 1] : S.map.roots[ti - 1];
    else if (vec[0]) target = list[i + vec[0]] || (i + vec[0] < 0 ? e.p : null);
    else if (vec[1] < 0) target = i < cols ? e.p : list[i - cols];
    else target = list[i + cols] || (Math.floor(i / cols) < Math.floor((list.length - 1) / cols) ? list[list.length - 1] : S.map.roots[ti + 1]);
  }
  else if (!e.p) { // корень: идём к первой ветви в сторону стрелки, иначе к соседнему дереву
    var want = k.slice(5).toLowerCase();
    var kid = n.c.filter(function (c, i) { return branchDir(n, c, i) === want; })[0];
    if (kid) { if (!n.o) { n.o = true; changed(true); return; } target = kid; }
    else target = S.map.roots[S.map.roots.indexOf(n) + vec[0] + vec[1]];
  } else {
    var hz = isHz(q.dir), along = hz ? vec[0] : vec[1], across = hz ? vec[1] : vec[0];
    if (along === q.sd) {
      if (n.c.length) { if (!n.o) { n.o = true; changed(true); return; } target = n.c[0]; }
    } else if (along) target = e.p;
    else {
      var grp = e.p.c.filter(function (x) { return Ly[x.id] && Ly[x.id].dir === q.dir; });
      target = grp[grp.indexOf(n) + across];
    }
  }
  if (target) selectNode(target.id, true);
}
// клавиатура на узле
canvas.addEventListener('keydown', function (e) {
  var g = e.target.closest && e.target.closest('.node'); if (!g) return;
  var n = cur(), ent = n && S.ix[n.id], q = n && Ly[n.id]; if (!n || !q) return;
  var k = e.key, handled = true;
  if (e.altKey && /^Arrow/.test(k)) moveTree(k === 'ArrowLeft' ? -24 : k === 'ArrowRight' ? 24 : 0, k === 'ArrowUp' ? -24 : k === 'ArrowDown' ? 24 : 0);
  else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyC' && treeOf(n).pt) copyStep(n);
  else if (/^Arrow/.test(k)) navKey(k, n, ent, q);
  else if (k === 'Enter' && (e.ctrlKey || e.metaKey)) addNode(true);
  else if (k === 'Insert') addNode(true);
  else if (k === 'Enter') { if (ent.p) addNode(false); else addNode(true); }
  else if (k === 'F2') { editText(); }
  else if (k === ' ') toggleFold();
  else if (e.code === 'KeyT' && !e.ctrlKey && !e.metaKey && !e.altKey && !treeOf(n).pt) PM.openTask();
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

// ---------- вложения: диалог ----------
var urls = [], filesTok = 0;
function freeUrls() { urls.forEach(function (u) { URL.revokeObjectURL(u); }); urls = []; }
function fileMsg(t, err) { var m = $('fileMsg'); m.textContent = t; m.className = 'msg' + (err ? ' err' : ''); }
function renderFiles() {
  freeUrls(); var tok = ++filesTok, n = cur(), ul = $('fileList'); ul.textContent = '';
  $('filesFor').textContent = n ? '«' + (n.t || 'Без названия') + '»' : '';
  $('fileWarn').hidden = filesPersist;
  var a = (n && n.a) || [];
  $('fileAdd').disabled = a.length >= NODE_FILES;
  if (!a.length) { var li0 = document.createElement('li'); li0.textContent = 'Файлов пока нет.'; ul.appendChild(li0); return; }
  a.forEach(function (m, i) {
    var li = document.createElement('li'), th = document.createElement('div'), fi = document.createElement('div'), fa = document.createElement('div');
    th.className = 'th'; th.setAttribute('aria-hidden', 'true');
    var ext = (m.n.indexOf('.') > 0 ? m.n.split('.').pop() : 'файл').slice(0, 4).toUpperCase(); th.textContent = ext;
    fi.className = 'fi'; fa.className = 'fa';
    var nm = document.createElement('div'); nm.className = 'fn'; nm.textContent = m.n; nm.title = m.n;
    var mt = document.createElement('div'); mt.className = 'fm'; mt.textContent = fmtSize(m.s); fi.appendChild(nm); fi.appendChild(mt);
    var rm = document.createElement('button'); rm.type = 'button'; rm.className = 'btn sec danger'; rm.textContent = 'Убрать';
    rm.setAttribute('aria-label', 'Убрать файл «' + m.n + '» из узла');
    rm.addEventListener('click', function () {
      mutate(function () { n.a.splice(i, 1); if (!n.a.length) delete n.a; });
      say('Файл «' + m.n + '» убран из узла. Можно отменить.'); renderFiles();
    });
    fa.appendChild(rm);
    li.appendChild(th); li.appendChild(fi); li.appendChild(fa); ul.appendChild(li);
    fget(m.id).then(function (rec) {
      if (tok !== filesTok) return;
      if (!rec || !rec.blob) { mt.textContent = 'Файл недоступен на этом устройстве'; return; }
      var u = URL.createObjectURL(rec.blob); urls.push(u); mt.textContent = fmtSize(rec.blob.size);
      if (/^image\/(png|jpeg|gif|webp|svg\+xml)$/.test(m.ty)) { var im = document.createElement('img'); im.alt = ''; im.src = u; th.textContent = ''; th.appendChild(im); }
      if (OPEN_OK.test(m.ty)) {
        var o = document.createElement('a'); o.className = 'btn sec'; o.href = u; o.target = '_blank'; o.rel = 'noopener'; o.textContent = 'Открыть';
        o.setAttribute('aria-label', 'Открыть файл «' + m.n + '»'); fa.insertBefore(o, rm);
      }
      var d = document.createElement('a'); d.className = 'btn sec'; d.href = u; d.download = m.n; d.textContent = 'Скачать';
      d.setAttribute('aria-label', 'Скачать файл «' + m.n + '»'); fa.insertBefore(d, rm);
    });
  });
}
function openFiles() { fileMsg(''); renderFiles(); openDlg($('dlgFiles')); }
function attachFiles(list, n) {
  if (!n || !list || !list.length || !S.map) return;
  var mapId = S.map.id, room = NODE_FILES - (n.a ? n.a.length : 0), ok = [], big = 0, full = 0;
  Array.prototype.slice.call(list).forEach(function (f) {
    if (f.size > FILE_MAX || f.size === 0) big++; else if (ok.length >= room) full++; else ok.push(f);
  });
  var warn = (big ? big + ' файл(ов) пропущено: пустой или больше 25 МБ. ' : '') + (full ? 'На узел можно не больше ' + NODE_FILES + ' файлов. ' : '');
  if (!ok.length) { fileMsg(warn || 'Нет файлов для прикрепления.', true); say(warn, true); return; }
  var metas = ok.map(function (f) { return { id: uid(), n: (f.name || 'файл').slice(0, 100), ty: safeType(f.type), s: f.size }; });
  Promise.all(ok.map(function (f, i) {
    return fput({ id: metas[i].id, map: mapId, name: metas[i].n, type: metas[i].ty, size: f.size, blob: f.slice(0, f.size, metas[i].ty) });
  })).then(function () {
    if (!S.map || S.map.id !== mapId || !S.ix[n.id]) return;
    mutate(function () { n.a = (n.a || []).concat(metas); });
    var msg = 'Прикреплено файлов: ' + metas.length + '.' + (warn ? ' ' + warn : '') + (filesPersist ? '' : ' Хранилище недоступно: файлы пропадут при закрытии вкладки.');
    say(msg, !!warn); fileMsg(msg, !!warn); toast('Прикреплено: ' + metas.length);
    if ($('dlgFiles').open) renderFiles();
  });
}
$('btnFiles').addEventListener('click', openFiles);
$('fileAdd').addEventListener('click', function () { $('fileAttach').click(); });
$('fileAttach').addEventListener('change', function () { var l = this.files; attachFiles(l, cur()); this.value = ''; });
$('dlgFiles').addEventListener('close', freeUrls);
// перетаскивание файлов на узел (или на выбранный узел, если отпустили мимо)
function hasFiles(e) { return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0; }
canvas.addEventListener('dragover', function (e) { if (hasFiles(e)) { e.preventDefault(); canvas.classList.add('drop'); } });
canvas.addEventListener('dragleave', function () { canvas.classList.remove('drop'); });
canvas.addEventListener('drop', function (e) {
  if (!hasFiles(e)) return;
  e.preventDefault(); canvas.classList.remove('drop');
  var g = e.target.closest && e.target.closest('.node'), id = g ? g.getAttribute('data-id') : S.sel;
  if (S.ix[id]) { S.sel = id; reindex(); }
  attachFiles(e.dataTransfer.files, cur());
});

// ---------- поиск по всем деревьям ----------
function findNodes(q) {
  var out = []; q = q.trim().toLowerCase(); if (!q) return out;
  S.map.roots.forEach(function (r) {
    (function w(n) {
      var file = (n.a || []).filter(function (a) { return a.n.toLowerCase().indexOf(q) >= 0; })[0];
      if ((n.t + '\n' + (n.p || '') + '\n' + (n.r || '') + '\n' + (n.no || '') + '\n' + (n.tg || '')).toLowerCase().indexOf(q) >= 0 || file) out.push({ n: n, t: r, file: file });
      n.c.forEach(w);
    })(r);
  });
  return out;
}
function goTo(id) {
  var e = S.ix[id]; if (!e) return;
  var closed = []; for (var p = e.p; p; p = S.ix[p.id].p) if (!p.o) closed.push(p);
  closeDlg($('dlgFind'));
  if (closed.length) mutate(function () { closed.forEach(function (p) { p.o = true; }); });
  selectNode(id, true);
}
function renderFind() {
  var ul = $('findList'), q = $('findSrc').value, res = findNodes(q); ul.textContent = '';
  $('findMsg').textContent = q.trim() ? (res.length ? 'Найдено: ' + res.length + (res.length > 50 ? ', показаны первые 50' : '') : 'Ничего не найдено. Попробуйте часть слова.') : '';
  res.slice(0, 50).forEach(function (m) {
    var li = document.createElement('li'), b = document.createElement('button'); b.type = 'button'; b.className = 'btn sec hit';
    var a = document.createElement('span'); a.textContent = m.n.t || 'Пустой узел';
    var s = document.createElement('small'); s.textContent = 'Дерево «' + m.t.t + '»' + (m.file ? ' · файл ' + m.file.n : '');
    b.appendChild(a); b.appendChild(s); b.addEventListener('click', function () { goTo(m.n.id); });
    li.appendChild(b); ul.appendChild(li);
  });
}
function openFind() { if (document.querySelector('dialog[open]')) return; renderFind(); openDlg($('dlgFind')); $('findSrc').select(); }
$('btnFind').addEventListener('click', openFind);
$('findSrc').addEventListener('input', renderFind);
$('findSrc').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); var m = findNodes(this.value)[0]; if (m) goTo(m.n.id); } });
document.addEventListener('keydown', function (e) { if ((e.ctrlKey || e.metaKey) && e.code === 'KeyF') { e.preventDefault(); openFind(); } });
// вставка файла или снимка экрана из буфера обмена в выбранный узел
document.addEventListener('paste', function (e) {
  var f = e.clipboardData && e.clipboardData.files;
  if (!f || !f.length || (document.querySelector('dialog[open]') && !$('dlgFiles').open)) return;
  e.preventDefault(); attachFiles(f, cur());
});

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
    open.addEventListener('click', function () { var mm = loadMap(m.id); if (mm) { saveNow(); openMap(validOwn(mm)); closeDlg($('dlgMaps')); } else toast('Не удалось прочитать карту'); });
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
  fkeys(id).then(function (ids) { ids.forEach(fdel); });
  if (S.map && S.map.id === id) {
    if (idx.length) { var m = loadMap(idx[0].id); if (m) { S.map = null; openMap(validOwn(m)); } }
    else { S.map = null; newBlank(); }
  }
  renderMaps(); toast('Карта удалена');
}
function newBlank() {
  if (S.map) saveNow();
  var r = mk('Главная мысль'); r.dir = 'right';
  openMap({ id: uid(), title: 'Новая карта', roots: [r], updated: Date.now() });
  editText(); say('Пустая карта создана. Введите название главной мысли и нажмите Enter.');
}
function newFromText(text) {
  var r = parseText(text); if (!r) return null;
  if (S.map) saveNow();
  var m = { id: uid(), title: r.t.slice(0, 80), roots: [r], updated: Date.now() };
  openMap(m); return m;
}
$('btnMaps').addEventListener('click', function () { renderMaps(); openDlg($('dlgMaps')); });
$('newBlank').addEventListener('click', function () { closeDlg($('dlgMaps')); newBlank(); });
$('newText').addEventListener('click', function () { closeDlg($('dlgMaps')); $('textMsg').textContent = ''; openDlg($('dlgText')); $('textSrc').focus(); });
$('textSample').addEventListener('click', function () { $('textSrc').value = SAMPLE; $('textSrc').setAttribute('aria-invalid', 'false'); $('textMsg').textContent = ''; });
function textCheck() {
  var v = $('textSrc').value, msg = $('textMsg');
  if (!v.trim()) { msg.textContent = 'Вставьте текст или нажмите «Вставить пример».'; msg.className = 'msg err'; $('textSrc').setAttribute('aria-invalid', 'true'); $('textSrc').focus(); return null; }
  if (v.length > 20000) { msg.textContent = 'Текст длиннее 20 000 символов. Сократите его.'; msg.className = 'msg err'; $('textSrc').setAttribute('aria-invalid', 'true'); return null; }
  return v;
}
$('textGo').addEventListener('click', function () {
  var v = textCheck(); if (v === null) return;
  var m = newFromText(v);
  if (!m) { $('textMsg').textContent = 'Не удалось найти строки с текстом.'; $('textMsg').className = 'msg err'; return; }
  closeDlg($('dlgText')); $('textSrc').value = '';
  say('Карта построена по структуре текста (' + countAll() + ' узл.). Её можно править.');
});
$('textAdd').addEventListener('click', function () {
  var v = textCheck(); if (v === null) return;
  if (!S.map) return;
  var room = MAX_NODES - countAll();
  if (room < 2) { $('textMsg').textContent = 'На карте уже ' + countAll() + ' узлов из ' + MAX_NODES + '. Удалите лишнее или создайте новую карту.'; $('textMsg').className = 'msg err'; return; }
  var r = parseText(v, room);
  if (!r) { $('textMsg').textContent = 'Не удалось найти строки с текстом.'; $('textMsg').className = 'msg err'; return; }
  closeDlg($('dlgText')); $('textSrc').value = '';
  addTree(r, true);
  say('Добавлено дерево «' + r.t + '» (' + count(r) + ' узл.). Всего деревьев: ' + S.map.roots.length + '.');
});
$('textSrc').addEventListener('input', function () { $('textSrc').setAttribute('aria-invalid', 'false'); $('textMsg').textContent = ''; $('textMsg').className = 'msg'; });
$('impJson').addEventListener('click', function () { $('fileJson').click(); });
$('fileJson').addEventListener('change', function () {
  var f = this.files && this.files[0]; this.value = ''; if (!f) return;
  if (f.size > 60e6) { toast('Файл слишком большой'); return; }
  var fr = new FileReader();
  fr.onload = function () {
    var m = null;
    try { m = validMap(JSON.parse(fr.result)); } catch (e) {}
    if (!m) { toast('Это не файл карты'); return; }
    commitFiles(mergeByKey(m)).then(function (mm) { saveNow(); openMap(mm); closeDlg($('dlgMaps')); say('Карта открыта из файла.'); });
  };
  fr.readAsText(f);
});
$('btnHelp').addEventListener('click', function () { openDlg($('dlgHelp')); });

// ---------- шаблоны ----------
// миниатюра: та же раскладка, что и на холсте, без текста
function preview(src) {
  var r = validMap({ roots: [src] }).roots[0], keep = Ly; Ly = {};
  var T = layoutTree(r, 3), b = T.bb, svg = el('svg', { viewBox: (b.x0 - 8) + ' ' + (b.y0 - 8) + ' ' + (b.x1 - b.x0 + 16) + ' ' + (b.y1 - b.y0 + 16), 'aria-hidden': 'true' });
  var col = {};
  r.c.forEach(function (k, i) { (function w(n) { col[n.id] = 'var(--b' + (r.pt ? 1 : i % 6 + 1) + ')'; n.c.forEach(w); })(k); });
  T.edges.forEach(function (e) { var p = el('path', { d: edgePath(e[0], e[1]) }); p.style.stroke = col[e[1].id]; svg.appendChild(p); });
  T.nodes.forEach(function (n) {
    var q = Ly[n.id], x = el('rect', { x: q.X, y: q.Y, width: q.W, height: q.H, rx: 10 });
    x.style.fill = col[n.id] || 'var(--accent)'; if (n.h) x.style.opacity = '.3'; svg.appendChild(x);
  });
  Ly = keep;
  return svg;
}
function useTemplate(tp, add) {
  if (add) {
    var room = MAX_NODES - countAll(), need = count(tp.root);
    if (need > room) { $('tplMsg').textContent = 'Не хватает места: на карте можно добавить ещё ' + room + ' узл., а в шаблоне ' + need + '.'; $('tplMsg').className = 'msg err'; return; }
  }
  var m = validMap({ title: tp.name, roots: [tp.root] }); delete m._files;
  PM.rekey(m.roots[0]);
  closeDlg($('dlgTpl'));
  if (add) addTree(m.roots[0], true);
  else { if (S.map) saveNow(); openMap(m); fit(true); if (S.z < 0.6) setZoom(0.6); }
  var g = canvas.querySelector('.node[data-id="' + S.sel + '"]');
  if (g) { // корень шаблона в середину экрана
    var a = g.getBoundingClientRect(), c = canvas.getBoundingClientRect();
    canvas.scrollLeft += a.left + a.width / 2 - c.left - c.width / 2; canvas.scrollTop += a.top + a.height / 2 - c.top - c.height / 2;
  }
  say(tp.root.pt ? 'Набор промтов готов. Значок в квадрате копирует его промт; тексты правятся в поле внизу.' :
    'Шаблон «' + tp.name + '» ' + (add ? 'добавлен деревом' : 'открыт новой картой') + '. Нажмите на серую подсказку и впишите свой ответ в поле внизу.');
}
function renderTemplates() {
  var ul = $('tplList'); ul.textContent = ''; $('tplMsg').textContent = ''; $('tplMsg').className = 'msg';
  (window.MM_TEMPLATES || []).forEach(function (tp) {
    var li = document.createElement('li'), th = document.createElement('div'), h = document.createElement('h3'), p = document.createElement('p'), row = document.createElement('div');
    th.className = 'pv'; th.appendChild(preview(tp.root)); h.textContent = tp.name; p.textContent = tp.desc; row.className = 'ta';
    [['Новая карта', false, 'btn'], ['Добавить', true, 'btn sec']].forEach(function (x) {
      var b = document.createElement('button'); b.type = 'button'; b.className = x[2]; b.textContent = x[0];
      b.setAttribute('aria-label', (x[1] ? 'Добавить на текущую карту: ' : 'Новая карта: ') + tp.name);
      b.addEventListener('click', function () { useTemplate(tp, x[1]); }); row.appendChild(b);
    });
    li.appendChild(th); li.appendChild(h); li.appendChild(p); li.appendChild(row); ul.appendChild(li);
  });
}
function openTemplates() { renderTemplates(); openDlg($('dlgTpl')); }
$('btnTpl').addEventListener('click', openTemplates);
$('barTpl').addEventListener('click', openTemplates);
$('mapsTpl').addEventListener('click', function () { closeDlg($('dlgMaps')); openTemplates(); });

// ---------- экспорт ----------
function fileNames(n) { return n.a && n.a.length ? ' (файлы: ' + n.a.map(function (a) { return a.n; }).join(', ') + ')' : ''; }
function mdOf() {
  var out = [];
  S.map.roots.forEach(function (r, i) {
    out.push((i ? '\n' : '') + '# ' + r.t + fileNames(r));
    function body(n, pad) {
      if (!r.pt) return;
      [['p', ''], ['r', 'Ответ:']].forEach(function (f) {
        if (!n[f[0]]) return;
        out.push('');
        if (f[1]) out.push(pad + f[1]);
        n[f[0]].split('\n').forEach(function (l) { out.push(pad + '> ' + l); });
        out.push('');
      });
    }
    body(r, '');
    (function w(n, d) { n.c.forEach(function (k) { var pad = new Array(d + 1).join('  '); out.push(pad + '- ' + (k.st ? (k.st === 'done' ? '[x] ' : '[ ] ') : '') + k.t + fileNames(k));
      if (k.no) k.no.split('\n').forEach(function (l) { out.push(pad + '  ' + l); }); body(k, pad + '  '); w(k, d + 1); }); })(r, 0);
  });
  return out.join('\n') + '\n';
}
function toDataUrl(blob) {
  return new Promise(function (res) { var fr = new FileReader(); fr.onload = function () { res(fr.result); }; fr.onerror = function () { res(null); }; fr.readAsDataURL(blob); });
}
// JSON: с файлами (встроены как base64) или только с названиями файлов
function jsonOf(withFiles) {
  var jobs = [];
  function strip(n) {
    var o = { t: n.t, o: n.o };
    if (n.h) o.h = true;
    if (n.p) o.p = n.p;
    if (n.r) o.r = n.r;
    if (typeof n.k === 'number') o.k = n.k;
    if (n.s) o.s = n.s;
    if (n.d) o.d = n.d;
    PM.FIELDS.forEach(function (f) { if (n[f]) o[f] = n[f]; });
    if (n.a && n.a.length) o.a = n.a.map(function (a) {
      var e = { n: a.n, ty: a.ty, s: a.s };
      if (withFiles) jobs.push(fget(a.id).then(function (rec) { return rec && rec.blob ? toDataUrl(rec.blob) : null; }).then(function (d) { if (d) e.d = d; }));
      return e;
    });
    o.c = n.c.map(strip);
    return o;
  }
  var roots = S.map.roots.map(function (r) { var o = strip(r); o.dir = dirOf(r); if (r.pt) o.pt = true; if (typeof r.x === 'number') { o.x = Math.round(r.x); o.y = Math.round(r.y); } return o; });
  return Promise.all(jobs).then(function () { return JSON.stringify({ title: S.map.title, key: S.map.key, wd: S.map.wd, roots: roots }, null, 2); });
}
function filesTotal() { var s = 0; S.map.roots.forEach(function (r) { (function w(n) { (n.a || []).forEach(function (a) { s += a.s || 0; }); n.c.forEach(w); })(r); }); return s; }
function fname(ext) { return (S.map.title || 'karta').replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_|_$/g, '').slice(0, 40).toLowerCase() + '.' + ext; }
function download(blob, name) {
  if (IN_VSCODE) { window.parent.postMessage({ type: 'mm:save', name: name, blob: blob }, '*'); $('expMsg').textContent = 'Выберите в VS Code, куда сохранить «' + name + '».'; $('expMsg').className = 'msg'; return; }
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
// шрифт вшивается в картинку, иначе внутри SVG-изображения он недоступен
var fontCss = '';
['golos-cyrillic', 'golos-latin'].forEach(function (f, i) {
  fetch('fonts/' + f + '.woff2').then(function (r) { if (!r.ok) throw 0; return r.blob(); }).then(toDataUrl).then(function (d) {
    if (d) fontCss += "@font-face{font-family:'Golos Text';font-weight:400 900;src:url(" + d + ") format('woff2');unicode-range:" + (i ? 'U+0-FF,U+2000-206F' : 'U+400-45F,U+490-491,U+2116') + '}';
  }).catch(function () {});
});
function svgString(src, W0, H0) {
  var svg = src || canvas.querySelector('svg'); if (!svg) return null;
  var cs = getComputedStyle(root), c = svg.cloneNode(true);
  var vars = ['--bg', '--surface', '--text', '--line', '--muted', '--accent', '--accent-text', '--accent-soft', '--b1', '--b2', '--b3', '--b4', '--b5', '--b6', '--ink'];
  var css = fontCss + ':root{' + vars.map(function (v) { return v + ':' + cs.getPropertyValue(v).trim(); }).join(';') + '}' +
    'svg{font:15px ' + fontFamily() + '}' + pictureCss() + '.node text.body{fill:var(--muted)}.node rect.bx{fill:var(--surface);stroke:var(--c);stroke-width:1.75}.node:not(.root) rect.bx{fill:color-mix(in srgb,var(--c) 9%,var(--surface))}' +
    '.node.root rect.bx{fill:var(--accent);stroke:var(--accent);rx:14px}' +
    '.node text{fill:var(--text)}.node.root text{fill:var(--accent-text);font-weight:700}.node .tg circle{fill:var(--surface);stroke:var(--c);stroke-width:2}' +
    '.node.hint rect.bx{stroke-dasharray:4 4}.node.hint text{fill:var(--muted);font-style:italic}.node.hint .tg text{fill:var(--c);font-style:normal}' +
    '.node.root .tg circle{fill:var(--accent-text);stroke:var(--accent-text)}.node .tg text{fill:var(--c);font-weight:700;text-anchor:middle}.node.root .tg text{fill:var(--accent)}' +
    '.node.sel rect.bx{stroke-dasharray:none}.edge{fill:none;stroke:var(--c);stroke-width:2;opacity:.8}' +
    '.att rect{fill:var(--accent-soft);rx:9px}.att path{fill:none;stroke:var(--text);stroke-width:2;stroke-linecap:round;stroke-linejoin:round}.att text{fill:var(--text);font-size:12px;font-weight:700}' +
    '.node.root .att rect{fill:rgba(255,255,255,.22)}.node.root .att path{stroke:var(--accent-text)}.node.root .att text{fill:var(--accent-text)}';
  var st = document.createElementNS(NS, 'style'); st.textContent = css + (src ? '' : skinCss()); c.insertBefore(st, c.firstChild);
  var W = W0 || S.dim.w, H = H0 || S.dim.h;
  c.setAttribute('xmlns', NS); c.setAttribute('width', W); c.setAttribute('height', H);
  c.removeAttribute('role'); c.removeAttribute('aria-label');
  c.querySelectorAll('[tabindex]').forEach(function (g) { g.removeAttribute('tabindex'); });
  window.MMFX.strip(c);
  c.querySelectorAll('.frame,.cp').forEach(function (f) { f.remove(); });
  var bg = document.createElementNS(NS, 'rect'); bg.setAttribute('width', W); bg.setAttribute('height', H); bg.setAttribute('fill', cs.getPropertyValue('--bg').trim());
  c.insertBefore(bg, st.nextSibling);
  return new XMLSerializer().serializeToString(c);
}
// правила из style.css, нужные картинке: узлы, линии, Гант
function cssRules(test) {
  var out = '';
  Array.prototype.forEach.call(document.styleSheets, function (sh) {
    try { Array.prototype.forEach.call(sh.cssRules, function (r) { if (r.selectorText && test(r.selectorText)) out += r.cssText.replace(/\[data-skin="?metro"?\] /g, ''); }); } catch (e) {}
  });
  return out;
}
function pictureCss() { return cssRules(function (s) { return /^\.(g[a-z-]+|mk|meta|pb|pf|node\.st-|node\.late|node \.(mk|meta|pb|pf))/.test(s); }); }
function skinCss() {
  var pre = tone.id ? '[data-tone="' + tone.id + '"] ' : skin === 'metro' ? '[data-skin="metro"] ' : '';
  if (!pre) return '';
  return cssRules(function (s) { return s.indexOf(pre) === 0 && /^\.(node|edge|stop)/.test(s.slice(pre.length)) && !/:hover|\.sel|focus/.test(s); }).split(pre).join('');
}
function exportPng() { savePng(null, S.dim.w, S.dim.h, fname('png')); }
function savePng(src, W, H, name) {
  var xml = svgString(src, W, H); if (!xml) return;
  var sc = Math.min(2, 8000 / W, 8000 / H, 36e6 / (W * H) > 0 ? Math.sqrt(36e6 / (W * H)) : 2);
  var img = new Image();
  img.onload = function () {
    var cv = document.createElement('canvas'); cv.width = Math.round(W * sc); cv.height = Math.round(H * sc);
    var x = cv.getContext('2d'); x.scale(sc, sc); x.drawImage(img, 0, 0, W, H);
    cv.toBlob(function (b) { if (!b) { $('expMsg').textContent = 'Карта слишком большая для PNG. Скачайте SVG.'; $('expMsg').className = 'msg err'; return; } download(b, name); if (src) toast('Картинка готова: ' + name); }, 'image/png');
  };
  img.onerror = function () { $('expMsg').textContent = 'Не удалось создать PNG. Скачайте SVG.'; $('expMsg').className = 'msg err'; };
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml);
}
$('btnExport').addEventListener('click', function () { $('expMsg').textContent = ''; $('xShare').hidden = !navigator.share; openDlg($('dlgExport')); });
$('xPng').addEventListener('click', exportPng);
$('xSvg').addEventListener('click', function () { var x = svgString(); if (x) download(new Blob([x], { type: 'image/svg+xml' }), fname('svg')); });
$('xMd').addEventListener('click', function () { download(new Blob([mdOf()], { type: 'text/markdown' }), fname('md')); });
$('xJson').addEventListener('click', function () {
  var total = filesTotal(), withFiles = total <= JSON_FILES_MAX;
  jsonOf(withFiles).then(function (s) {
    download(new Blob([s], { type: 'application/json' }), fname('json'));
    if (!withFiles) { $('expMsg').textContent += ' Вложения (' + fmtSize(total) + ') слишком велики для JSON: сохранены только их названия.'; }
  });
});
$('cMd').addEventListener('click', function () { copy(mdOf(), 'Markdown'); });
$('cJson').addEventListener('click', function () { jsonOf(false).then(function (s) { copy(s, 'JSON'); }); });
$('xShare').addEventListener('click', function () { try { navigator.share({ title: S.map.title, text: mdOf() }).catch(function () {}); } catch (e) {} });

// ---------- установка на рабочий стол ----------
var installEvt = null;
if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) $('btnInstall').hidden = true;
window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); installEvt = e; });
window.addEventListener('appinstalled', function () { installEvt = null; $('btnInstall').hidden = true; toast('Значок установлен'); });
$('btnInstall').addEventListener('click', function () {
  // если браузер умеет ставить сам, показываем его окно; иначе инструкцию
  if (!installEvt) { openDlg($('dlgInstall')); return; }
  var ev = installEvt; installEvt = null; ev.prompt();
});

// ---------- тема ----------
function setTheme(t, persist) {
  root.setAttribute('data-theme', t);
  $('themeLabel').textContent = 'Тема: ' + (t === 'dark' ? 'тёмная' : 'светлая');
  $('themeIcon').textContent = t === 'dark' ? '☾' : '☀';
  $('btnTheme').setAttribute('aria-pressed', String(t === 'dark'));
  var m = document.querySelector('meta[name=theme-color]'); if (m) m.content = t === 'dark' ? '#10121a' : '#14151a';
  if (persist) store.set('mm:theme', t);
}
var th = store.get('mm:theme');
setTheme(th === 'dark' || th === 'light' ? th : (matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'), false);
$('btnTheme').addEventListener('click', function () { setTheme(root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark', true); if (S.map) draw(); });

// ---------- стиль оформления ----------
function setSkin(v, persist) {
  skin = v === 'classic' ? 'classic' : 'metro';
  root.setAttribute('data-skin', tone.id ? 'tone' : skin);
  FONT = '15px ' + fontFamily();
  $('btnSkin').title = 'Стиль сейчас: ' + (skin === 'metro' ? 'метро' : 'классика') + '. Нажмите, чтобы сменить'; $('btnSkin').setAttribute('aria-pressed', String(skin === 'metro'));
  if (persist) store.set('mm:skin', skin);
}
setSkin(store.get('mm:skin'), false);
$('btnSkin').addEventListener('click', function () { setSkin(skin === 'metro' ? 'classic' : 'metro', true); if (S.map) { draw(); setBarH(); } });
// ---------- тона: одна кнопка меняет весь вид ----------
// тон перекрывает стиль и тему, но не стирает их: в тоне «Обычный» возвращается прежний выбор
function setTone(id, persist) {
  tone = TONES.filter(function (t) { return t.id === id; })[0] || TONES[0];
  if (tone.id) root.setAttribute('data-tone', tone.id); else root.removeAttribute('data-tone');
  var saved = store.get('mm:theme');
  setTheme(tone.scheme || (saved === 'dark' || saved === 'light' ? saved : (matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')), false);
  setSkin(store.get('mm:skin'), false);
  $('btnSkin').hidden = $('btnTheme').hidden = !!tone.id;
  $('btnTone').innerHTML = '<span class="tp">Тон: </span>' + tone.name;
  var m = document.querySelector('meta[name=theme-color]'); if (m && tone.id) m.content = tone.sm[0];
  Array.prototype.forEach.call($('toneList').children, function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-id') === tone.id)); });
  if (persist) store.set('mm:tone', tone.id);
}
function pickTone(id) { window.MMFX.wave(function () { setTone(id, true); if (S.map) { draw(); setBarH(); } }, $('btnTone')); }
TONES.forEach(function (t) {
  var b = document.createElement('button'), sm = document.createElement('span');
  b.type = 'button'; b.className = 'btn sec'; b.setAttribute('data-id', t.id); sm.className = 'sm'; sm.setAttribute('aria-hidden', 'true');
  (t.sm || ['#f2efe6', '#14151a', '#d92d20']).forEach(function (c) { var i = document.createElement('i'); i.style.background = c; sm.appendChild(i); });
  b.appendChild(sm); b.appendChild(document.createTextNode(t.name)); $('toneList').appendChild(b);
});
setTone(store.get('mm:tone') || '', false);
$('btnTone').addEventListener('click', function () { var next = TONES[(TONES.indexOf(tone) + 1) % TONES.length]; pickTone(next.id); toast('Тон: ' + next.name); });
$('btnTones').addEventListener('click', function () { openDlg($('dlgTone')); });
$('toneList').addEventListener('click', function (e) { var b = e.target.closest('button'); if (!b) return; closeDlg($('dlgTone')); pickTone(b.getAttribute('data-id')); });
// после загрузки шрифта размеры узлов пересчитываются
if (document.fonts && document.fonts.load) Promise.all([document.fonts.load('15px "Golos Text"', 'Аа'), document.fonts.load('bold 15px "Golos Text"', 'Аа')]).then(function () { if (S.map) draw(); }).catch(function () {});

// ---------- мост с расширением VS Code ----------
// Включается только по адресу с ?vscode=1 внутри рамки. Принимает сообщения лишь от родительского окна и всегда создаёт новую карту, не меняя существующие.
function startBridge() {
  $('btnInstall').hidden = true;
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (e.source !== window.parent || !d) return;
    if (d.type === 'mm:text' && typeof d.text === 'string') {
      document.querySelectorAll('dialog[open]').forEach(closeDlg);
      var m = newFromText(d.text.slice(0, 20000));
      if (!m) { toast('В тексте нет строк для карты'); return; }
      if (d.title) { m.title = String(d.title).slice(0, 80); $('mapTitle').value = m.title; saveNow(); }
      say('Карта построена из текста VS Code (' + countAll() + ' узл.).');
    } else if (d.type === 'mm:json' && typeof d.text === 'string') {
      var j = null;
      try { j = validMap(JSON.parse(d.text)); } catch (err) {}
      if (!j) { toast('Это не файл карты'); return; }
      document.querySelectorAll('dialog[open]').forEach(closeDlg);
      commitFiles(mergeByKey(j)).then(function (mm) { openMap(mm); say('Карта открыта из файла проекта.'); });
    }
  });
  // вложения узлов тоже сохраняем через VS Code: обычное скачивание в его окне не работает
  $('fileList').addEventListener('click', function (e) {
    var a = e.target.closest('a[download]'); if (!a) return;
    e.preventDefault();
    fetch(a.href).then(function (r) { return r.blob(); }).then(function (b) { download(b, a.download); });
  });
  window.parent.postMessage({ type: 'mm:ready' }, '*');
}

// ---------- запуск ----------
function validOwn(m) { // сохранённая карта: сохраняем id и файлы, чистим структуру
  var v = validMap(m); if (!v) return m; v.id = m.id; delete v._files; return v;
}
(function start() {
  applyView();
  var idx = readIndex(), m = null, last = store.get('mm:last');
  if (last) m = loadMap(last);
  if (!m && idx.length) m = loadMap(idx[0].id);
  if (m) { m = validOwn(m); openMap(m); }
  else { var r = parseText(SAMPLE); openMap({ id: uid(), title: 'Пример: запуск продукта', roots: [r], updated: Date.now() }); say('Это пример карты. Нажмите на узел, чтобы править его, или добавьте ещё одно дерево кнопкой «Дерево».'); }
  window.MMFX.init({ S: S, draw: draw, toast: toast, openDlg: openDlg, closeDlg: closeDlg });
  PM.init({
    S: S, MAX_NODES: MAX_NODES, draw: draw, mutate: mutate, say: say, openDlg: openDlg, closeDlg: closeDlg,
    select: function (id) { selectNode(id, false); }, layout: function () { return Ly; }, countAll: countAll, parseText: parseText,
    copyText: copyText, download: download, fname: fname, savePng: savePng,
    openTemplate: function (id) { var tp = window.MM_TEMPLATES.filter(function (t) { return t.id === id; })[0]; if (tp) { useTemplate(tp, false); PM.refresh(); } }
  });
  canvas.focus();
  if (IN_VSCODE) startBridge();
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(function () {});
})();
})();
