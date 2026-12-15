/* ============================================================================
   智慧工作综合系统 · 手机版 Service Worker
   ---------------------------------------------------------------------------
   作用：把网页本体（html/css/js/图）缓存到手机里。
   · 页面在手机上装好后，即使没网、电脑没开，也能打开应用（数据本来就在手机里）
   · 更新应用 = 换掉这些缓存文件；数据在 IndexedDB，不受影响
   · 版本号改了才会启用新缓存（改应用时记得把下面的 CACHE 版本一起改）
   ========================================================================= */
const CACHE = 'zhgz-phone-v3.2.4';
const ASSETS = [
  './',
  'index.html',
  'css/style.css',
  'js/crypto.js',
  'js/local.js',
  'js/work.js',
  'js/todo.js',
  'js/app.js',
  'favicon.png',
  'apple-touch-icon.png',
  'logo-192.png',
  'logo-512.png',
  'img/logo-src.png',
  'img/nav-key.png',
  'img/hot.png',
  'img/adjust.png',
  'img/quick-key.png',
  'img/quick-post.png',
  'img/quick-todo.png',
  'img/hero-bg.jpg',
  'img/gate-bg.jpg',
  'img/gate-logo.png',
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

  // sync.json 也永远直连：它是"电脑现在的公网地址"，必须每次拿最新的
  if (url.pathname.endsWith('sync.json')) return;

  // 同步接口（/api/...）也绝对不能被接管：
  // 下面这段会把请求重新构造一遍（new Request(url, {...})），
  // 那样会把 X-Phone-Token 这个头丢掉 → 电脑只会回 401「访问令不对」。
  // 手机版页面跑在电脑上（/ 或 /phone/）时正好是同源的，必须放行。
  if (url.pathname.indexOf('/api/') === 0) return;

  // 统一策略：先联网拿最新版，断网时再用缓存 → 没网也能打开。
  // 两个坑（都踩过）：
  // 1) GitHub Pages 给网页文件设了 10 分钟缓存，不绕开就会出现
  //    "HTML 是新的、脚本还是旧的"（按钮点了没反应）；
  // 2) navigation 请求不能 fetch(req, {cache:...})——浏览器会抛错，
  //    一抛错就退回缓存，于是永远拿不到新 HTML。
  // 所以这里统一用 URL 重新构造请求 + cache:'no-store'。
  const isNav = req.mode === 'navigate';
  const cacheKey = isNav ? 'index.html' : req;
  const fresh = new Request(url.href, {
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'follow',
  });
  event.respondWith(
    fetch(fresh)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(cacheKey, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(cacheKey).then((hit) => hit ||
        (isNav ? caches.match('./') : undefined)))
  );
});

/* 新版本接管后，自动让旧页面刷一次（只在本次会话里做一次，避免来回刷） */
self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});
