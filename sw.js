// Keeps a copy of the game so that it opens without a connection. With one, it
// always asks for the newest files first, so an update never gets stuck here.
// test/files.test.js checks that this list is complete.
const STORE = 'oil-barons-files';
const FILES = [
  './',
  'index.html',
  'style.css',
  'icon.svg',
  'manifest.webmanifest',
  'icons/apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'src/config.js',
  'src/daily.js',
  'src/engine/bot.js',
  'src/engine/core.js',
  'src/engine/events.js',
  'src/engine/game.js',
  'src/engine/map.js',
  'src/engine/modes.js',
  'src/engine/moves.js',
  'src/engine/names.js',
  'src/engine/perks.js',
  'src/engine/rng.js',
  'src/engine/terrain.js',
  'src/online/net.js',
  'src/online/relay.js',
  'src/online/room.js',
  'src/online/view.js',
  'src/ui/board.js',
  'src/ui/chart.js',
  'src/ui/chat.js',
  'src/ui/dom.js',
  'src/ui/drill-view.js',
  'src/ui/help.js',
  'src/ui/install.js',
  'src/ui/lobby.js',
  'src/ui/main.js',
  'src/ui/map-editor.js',
  'src/ui/map-view.js',
  'src/ui/records.js',
  'src/ui/scenery.js',
  'src/ui/setup.js',
  'src/ui/sound.js',
  'src/ui/stats.js',
  'vendor/peerjs.min.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(STORE).then((store) => store.addAll(FILES.map((file) => new Request(file, { cache: 'no-cache' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith((async () => {
    const store = await caches.open(STORE);
    try {
      const answer = await fetch(request.mode === 'navigate' ? request : new Request(request, { cache: 'no-cache' }));
      if (answer.ok) await store.put(request, answer.clone());
      return answer;
    } catch (error) {
      const kept = await store.match(request, { ignoreSearch: true });
      if (kept) return kept;
      throw error;
    }
  })());
});
