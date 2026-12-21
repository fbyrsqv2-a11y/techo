/* オフラインでも開けるようにする。ファイルを直したら CACHE の番号を上げる */
const CACHE = 'techo-v39';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/util.js', 'js/holidays.js', 'js/store.js', 'js/sample.js', 'js/data.js', 'js/google.js',
  'js/ink.js', 'js/pics.js', 'js/lasso.js', 'js/views.js', 'js/sheets.js', 'js/app.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'
];

self.addEventListener('install', e => {
  // ブラウザが覚えている古いファイルを使わず、必ずサーバーから取る
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// 手元にあればすぐ返し、裏で新しいものを取りに行く(フォントも同じ)。アプリのファイルは毎回サーバーに確かめる
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const font = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  if (url.origin !== self.location.origin && !font) return;
  e.respondWith(caches.open(CACHE).then(async c => {
    const hit = await c.match(req, { ignoreSearch: !font });
    const net = fetch(font ? req : new Request(req, { cache: 'no-cache' })).then(res => {
      if (res.ok || res.type === 'opaque') c.put(req, res.clone());
      return res;
    }).catch(() => hit || Response.error());
    if (hit) { e.waitUntil(net); return hit; }
    return net;
  }));
});
