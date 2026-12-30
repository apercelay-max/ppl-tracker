// Service worker : c'est lui qui permet d'ouvrir l'app sans réseau.
//
// L'ancienne version ne mettait en cache que '/' et allait au réseau en
// premier : en salle, avec du réseau qui traîne ou pas de réseau du tout,
// l'app pouvait mettre longtemps à s'ouvrir, voire ne pas s'ouvrir.
//
// Vite génère des fichiers au nom haché (index-a1b2c3.js) : un fichier
// statique comme celui-ci ne peut pas connaître leurs noms à l'avance. On les
// lit donc dans index.html (fichier principal et CSS), et le reste est mis en
// cache à la demande, avec deux stratégies selon la nature de la requête.
const CACHE = 'ppl-v3';
// En salle le réseau « traîne » souvent : sans limite, fetch() attend parfois
// des dizaines de secondes avant d'échouer, et l'app reste blanche alors que
// sa copie en cache est prête. Au-delà de ce délai, on sert le cache.
const NETWORK_TIMEOUT_MS = 3000;

const withTimeout = (promise, ms) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
const SHELL = ['/manifest.json', '/icon-192.png', '/apple-touch-icon.png'];
// Les fichiers hachés ne changent jamais : inutile de tenir compte de l'en-tête
// Vary, qui ferait manquer la copie mise en cache par nous-mêmes.
const SAME_FILE = { ignoreVary: true };

// Supprime les fichiers des anciennes versions, sinon ils s'accumulent à chaque
// mise en ligne. On garde tout ce qui est cité, de proche en proche, par la page
// actuelle : le fichier principal nomme les écrans chargés à la demande.
async function purge(cache, html) {
  const assets = (await cache.keys()).filter((r) => new URL(r.url).pathname.startsWith('/assets/'));
  const kept = new Set();
  const texts = [html];
  while (texts.length) {
    const text = texts.pop();
    for (const r of assets) {
      const name = new URL(r.url).pathname.slice('/assets/'.length);
      if (kept.has(name) || !text.includes(name)) continue;
      kept.add(name);
      if (/\.(js|css)$/.test(name)) {
        const res = await cache.match(r, SAME_FILE);
        if (res) texts.push(await res.text());
      }
    }
  }
  await Promise.all(assets
    .filter((r) => !kept.has(new URL(r.url).pathname.slice('/assets/'.length)))
    .map((r) => cache.delete(r, SAME_FILE)));
}

// Range une version de l'appli : d'abord les fichiers que la page demande, la
// page en dernier. Si le réseau lâche en route, l'ancienne version reste entière.
async function storePage(res) {
  if (!res.ok) return;
  const html = await res.text();
  // Un portail Wi-Fi qui répond à la place du site ne doit pas écraser la copie.
  if (!html.includes('id="root"')) return;
  const cache = await caches.open(CACHE);
  const files = Array.from(html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g), (m) => m[1]);
  const old = await cache.match('/index.html');
  const changed = !old || (await old.text()) !== html;
  await Promise.all(files.map(async (u) => {
    if (!(await cache.match(u, SAME_FILE))) await cache.add(u);
  }));
  if (!changed) return;
  await cache.put('/index.html', new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }));
  // Sans fichier haché (serveur de développement), il n'y a rien à comparer.
  if (files.length) await purge(cache, html);
}

self.addEventListener('install', (e) => {
  // addAll échoue en bloc si un seul fichier manque : on les ajoute un par un
  // pour qu'une icône absente n'empêche pas le reste d'être mis en cache.
  // La page et son fichier principal ont été chargés avant que ce service worker
  // ne contrôle quoi que ce soit : sans les ranger ici, l'appli ouverte une seule
  // fois restait blanche sans réseau.
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => Promise.all(SHELL.map((u) => c.add(u).catch(() => null))))
      .then(() => fetch('/index.html', { cache: 'no-cache' }))
      .then(storePage)
      .catch(() => null)
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) =>
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  )
);

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Supabase et compagnie : jamais de cache, ce sont des données vivantes.
  if (url.origin !== self.location.origin) return;

  // Les fichiers de /assets/ portent un hash dans leur nom : leur contenu ne
  // change jamais. Cache d'abord, réseau seulement si absent — c'est ce qui
  // rend l'ouverture instantanée et possible hors ligne.
  if (url.pathname.startsWith('/assets/')) {
    e.respondWith(
      caches.match(req, SAME_FILE).then((hit) => hit || fetch(req).then((res) => {
        // Une 404/500 mise en cache resterait servie à vie (le nom est haché), comme
        // la page d'accueil renvoyée à la place d'un fichier disparu.
        if (res.ok && !(res.headers.get('content-type') || '').includes('text/html')) {
          const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      }))
    );
    return;
  }

  // Le reste (la page elle-même, le manifeste, les icônes) : réseau d'abord
  // pour ne pas servir une version périmée après un déploiement, cache en
  // secours quand il n'y a pas de réseau.
  const isPage = req.mode === 'navigate' && (url.pathname === '/' || url.pathname === '/index.html');
  const network = withTimeout(fetch(req), NETWORK_TIMEOUT_MS).then((res) => {
    if (isPage) {
      e.waitUntil(storePage(res.clone()).catch(() => null));
    } else if (res.ok && req.mode !== 'navigate') {
      const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy));
    }
    return res;
  });
  e.respondWith(
    network.catch(async () => {
      const hit = await caches.match(req.mode === 'navigate' ? '/index.html' : req);
      return hit || Response.error();
    })
  );
});

self.addEventListener('push', (event) => {
    let data = {};
    try {
      data = event.data ? event.data.json() : {};
    } catch (err) {
      data = { title: 'PPL Tracker', body: event.data ? event.data.text() : '' };
    }
    const title = data.title || 'PPL Tracker';
    const options = {
      body: data.body || '',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      data: { url: data.url || '/' },
    };
    event.waitUntil(self.registration.showNotification(title, options));
  });

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data && event.notification.data.url;
  const targetUrl = url || '/';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          // Recharger la page fait repartir l'appli de zéro (en pleine séance, par
          // exemple) : seulement si la notification mène vraiment ailleurs.
          if (url && url !== '/' && new URL(url, self.location.origin).href !== client.url) {
            client.navigate(url);
          }
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
    );
});
