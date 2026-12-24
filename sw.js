// Opens from the saved copy at once (online or offline), then refreshes that
// copy in the background. A new deploy shows up the second time you open the app.
const CACHE = 'picman-shell';
const FILES = ['./', 'style.css', 'js/app.js', 'js/notan.js', 'js/collage.js', 'js/crop.js', 'js/sign.js', 'js/store.js',
  'js/study.js', 'js/lines.js', 'js/compare.js',
  'manifest.webmanifest',
  'fonts/bricolage-grotesque.woff2', 'fonts/dm-serif-display.woff2', 'fonts/caveat.woff2', 'fonts/anton.woff2', 'fonts/shrikhand.woff2', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

// All files or none, so an update is never half applied.
async function refresh() {
  const got = await Promise.all(FILES.map(async f => {
    const res = await fetch(f, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`${f}: ${res.status}`);
    return [f, res];
  }));
  const cache = await caches.open(CACHE);
  await Promise.all(got.map(([f, res]) => cache.put(f, res)));
}

self.addEventListener('install', e => e.waitUntil(refresh().then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const { request } = e;
  if (request.method !== 'GET' || !request.url.startsWith(self.registration.scope)) return;
  const page = request.mode === 'navigate';
  e.respondWith(caches.open(CACHE)
    .then(c => c.match(page ? './' : request, { ignoreSearch: true }))
    .then(hit => hit || fetch(request)));
  // Wait a little so this page load finishes from the old copy first.
  if (page) e.waitUntil(new Promise(r => setTimeout(r, 3000)).then(refresh).catch(() => {}));
});
