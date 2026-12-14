/* ============================================================================
   智慧工作综合系统 · 手机版 Service Worker
   ---------------------------------------------------------------------------
   作用：把网页本体（html/css/js/图）缓存到手机里。
   · 页面在手机上装好后，即使没网、电脑没开，也能打开应用（数据本来就在手机里）
   · 更新应用 = 换掉这些缓存文件；数据在 IndexedDB，不受影响
   · 版本号改了才会启用新缓存（改应用时记得把下面的 CACHE 版本一起改）
   ========================================================================= */
const CACHE = 'zhgz-phone-v2.0.2';
const ASSETS = [
  './',
  'index.html',
  'css/style.css',
  'js/crypto.js',
  'js/local.js',
  'js/work.js',
  'js/app.js',
  'favicon.png',
  'apple-touch-icon.png',
  'logo-192.png',
  'logo-512.png',
  'manifest.webmanifest',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(ASSETS).catch(() => null))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // 只接管自己的静态资源；别的站点（比如电脑地址）一律直连
  if (url.origin !== self.location.origin) return;

  // version.json 永远直连（它是"有没有新版本"的判断依据，不能被缓存骗了）
  if (url.pathname.endsWith('version.json')) return;

  // 统一策略：先联网拿最新版，断网时再用缓存 → 没网也能打开。
  // 关键：加 no-store 绕开浏览器的 HTTP 缓存（GitHub Pages 给网页文件设了 10 分钟缓存，
  // 不绕开就会出现"HTML 更新了、脚本还是旧的"这种半新半旧状态）。
  const cacheKey = req.mode === 'navigate' ? 'index.html' : req;
  event.respondWith(
    fetch(req, { cache: 'no-store' })
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(cacheKey, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(cacheKey).then((hit) => hit ||
        (req.mode === 'navigate' ? caches.match('./') : hit)))
  );
});

/* 新版本接管后，自动让旧页面刷一次（只在本次会话里做一次，避免来回刷） */
self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});
