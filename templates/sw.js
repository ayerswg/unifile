/**
 * Unifile Service Worker
 *
 * Caches all app assets for offline use.
 * Uses a cache-first strategy for app shell, network-first for data.
 */

// CACHE_PREFIX namespaces caches per build type (e.g. "unifile-abc") so multiple
// unifile PWAs installed on the same origin (markdown, abc, …) don't evict each
// other's caches.  CACHE_VERSION appends a content hash so updates supersede.
const CACHE_PREFIX  = 'UNIFILE_CACHE_PREFIX';
const CACHE_VERSION = 'UNIFILE_CACHE_VERSION';
const APP_SHELL = [
  './',
  './index.html',
  './app.js',
  './app.css',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './apple-touch-icon.png',
  // The quine build of this app: a backup (`<name>-<version>.html`) is this
  // file with the document's data in it, so it must work offline too.
  './quine.html'
];

// One document per instance: `<scope><name>/` is the instance named <name>.
// Its page is the app's own index.html, and its manifest is the app's manifest
// renamed after the document (so the installed icon carries the document's
// name).  The same names the page accepts (templates/pwa.html).
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.]*(?:-[A-Za-z0-9_.]+)*$/;
const RESERVED = /\.(html?|js|css|json|png|webmanifest|ico|txt)$/i;

function instanceRequest(url) {
  const scope = new URL(self.registration.scope).pathname;
  if (!url.pathname.startsWith(scope)) return null;
  const rest = url.pathname.slice(scope.length).split('/');
  if (rest.length !== 2) return null;
  let name = rest[0];
  try { name = decodeURIComponent(name); } catch (e) { return null; }
  if (!(name.length <= 64 && NAME_RE.test(name) && !RESERVED.test(name))) return null;
  const file = rest[1];
  if (file === '' || file === 'index.html') return { name, kind: 'page' };
  if (file === 'manifest.json') return { name, kind: 'manifest' };
  return null;
}

async function instanceManifest(name) {
  const res = (await caches.match('./manifest.json')) || (await fetch('./manifest.json'));
  const m = await res.json();
  m.name = name;
  m.short_name = name;
  m.start_url = './';
  m.scope = './';
  const scope = self.registration.scope;
  m.icons = (m.icons || []).map(i => ({ ...i, src: new URL(i.src.replace(/^(\.\.\/|\.\/)/, ''), scope).href }));
  return new Response(JSON.stringify(m, null, 2), { headers: { 'Content-Type': 'application/manifest+json' } });
}

// ---------------------------------------------------------------------------
// Install – pre-cache the app shell
// ---------------------------------------------------------------------------

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then(cache => {
      // `cache: 'reload'` bypasses the HTTP cache so a new worker never precaches
      // a STALE shell asset.  Without this, an "update" could reload without
      // bumping the version: the new worker would cache the old app.js that the
      // browser/CDN still had cached, so nothing actually changed on reload.
      return cache.addAll(APP_SHELL.map(path => new Request(path, { cache: 'reload' })));
    }).then(() => {
      return self.skipWaiting();
    })
  );
});

// Allow the page to force an immediately-waiting worker to activate (used by the
// in-app "Update" button so the swap doesn't wait for all tabs to close).
self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});

// ---------------------------------------------------------------------------
// Activate – delete old caches
// ---------------------------------------------------------------------------

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then(keys => {
      return Promise.all(
        keys
          // Only prune stale caches for THIS build type — leave other unifile
          // PWAs' caches (different prefix) intact.
          .filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_VERSION)
          .map(key => caches.delete(key))
      );
    }).then(() => self.clients.claim())
  );
});

// ---------------------------------------------------------------------------
// Fetch – cache-first for app shell assets
// ---------------------------------------------------------------------------

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Only handle same-origin requests
  if (url.origin !== location.origin) return;

  // Skip non-GET requests
  if (event.request.method !== 'GET') return;

  const inst = instanceRequest(url);
  if (inst) {
    event.respondWith(inst.kind === 'manifest'
      ? instanceManifest(inst.name)
      : caches.match('./index.html').then(r => r || fetch(event.request)));
    return;
  }

  event.respondWith(
    caches.match(event.request).then(cached => {
      if (cached) return cached;

      return fetch(event.request).then(response => {
        // Cache successful responses for app assets
        if (response.ok && APP_SHELL.some(path => url.pathname.endsWith(path.replace('./', '')))) {
          const responseClone = response.clone();
          caches.open(CACHE_VERSION).then(cache => {
            cache.put(event.request, responseClone);
          });
        }
        return response;
      }).catch(() => {
        // Return a basic offline page if available
        return caches.match('./index.html');
      });
    })
  );
});
