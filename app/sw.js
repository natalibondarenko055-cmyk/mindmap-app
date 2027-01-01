// Кэш оболочки приложения: после первого открытия работает без интернета.
var CACHE = 'mm-app-v19';
var FILES = ['./', 'index.html', 'style.css', 'tones.css', 'effects.css', 'effects.js', 'wow.js', 'app.js', 'templates.js', 'pm.js', 'fonts/unbounded-cyrillic.woff2', 'fonts/unbounded-latin.woff2', 'fonts/golos-cyrillic.woff2', 'fonts/golos-latin.woff2', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', function (e) { e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES.map(function (f) { return new Request(f, { cache: 'reload' }); })); }).then(function () { return self.skipWaiting(); })); });
self.addEventListener('activate', function (e) {
  // удаляем только свои старые кэши: на том же домене могут жить другие приложения
  e.waitUntil(caches.keys().then(function (ks) { return Promise.all(ks.filter(function (k) { return k.indexOf('mm-app-') === 0 && k !== CACHE; }).map(function (k) { return caches.delete(k); })); }).then(function () { return self.clients.claim(); }));
});
// сначала сеть, чтобы обновления были видны сразу; без интернета отдаём копию из кэша
self.addEventListener('fetch', function (e) {
  var r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== location.origin) return;
  e.respondWith(fetch(r, { cache: 'no-cache' }).then(function (res) {
    if (res.ok) { var cp = res.clone(); caches.open(CACHE).then(function (c) { c.put(r, cp); }); }
    return res;
  }).catch(function () { return caches.match(r, { ignoreSearch: true }); }));
});
