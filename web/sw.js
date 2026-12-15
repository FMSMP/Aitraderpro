/* AI Trader Pro — offline shell. Only static files are cached; market data / API calls always go to the network. */
const CACHE = 'aitrader-shell-v3';
const SHELL = ['./', 'index.html', 'css/style.css', 'manifest.webmanifest', 'assets/favicon.svg',
  'js/format.js', 'js/data.js', 'js/indicators.js', 'js/engine.js', 'js/api.js', 'js/charts.js', 'js/ui.js',
  'js/views-markets.js', 'js/views-trading.js', 'js/views-tools.js', 'js/app.js',
  'assets/fonts/vazirmatn_regular.ttf', 'assets/fonts/vazirmatn_medium.ttf', 'assets/fonts/vazirmatn_bold.ttf'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/')) return;
  // network-first so a new deploy is picked up immediately; cache is the offline fallback
  e.respondWith(fetch(req).then(res => {
    const copy = res.clone();
    caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
    return res;
  }).catch(() => caches.match(req).then(r => r || caches.match('index.html'))));
});
