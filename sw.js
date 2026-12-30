// 离线缓存：旅行时没有网络也能打开
const CACHE = 'kaikou-v3';
const FILES = ['./', 'index.html', 'css/style.css', 'js/content.js', 'js/daily-talk.js', 'js/daily-life.js', 'js/daily-home.js', 'js/glossary.js', 'js/audio-index.js', 'js/speech.js', 'js/app.js', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== 'kaikou-audio').map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// 音频文件名带内容指纹，不会变：先用缓存，听过一次就能离线播放
// 其他文件：先用网络（每次检查有没有新版本），没有网络时用缓存
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.includes('/audio/')) {
    e.respondWith(caches.open('kaikou-audio').then(c => c.match(e.request).then(hit => hit || fetch(e.request).then(res => { if (res.ok) c.put(e.request, res.clone()); return res; }))));
    return;
  }
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
