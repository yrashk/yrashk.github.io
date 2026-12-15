// Offline cache for yrashk.com standalone apps (/emdr and /eyelab, scoped to / so bare and trailing-slash URLs work offline).
// Only intercepts /emdr and /eyelab routes and their assets; leaves the rest of yrashk.com untouched.
const CACHE = "yrashk-emdr-{{cacheVersion}}";
const PRECACHE = [
  "/emdr/",
  "/emdr/index.html",
  "/emdr/manifest.webmanifest",
  "/eyelab/",
  "/eyelab/index.html",
  "/eyelab/manifest.webmanifest",
  "/clock.js",
  "/favicon-32x32.png",
  "/favicon.png",
  "/apple-touch-icon.png",
];

function cleanResponse(res) {
  if (!res || !res.redirected) return res;
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  });
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => Promise.all(
        PRECACHE.map((u) => fetch(new Request(u, { cache: "no-cache" })).then((res) => {
          if (res && res.ok) return cache.put(u, cleanResponse(res));
        }))
      ))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("yrashk-emdr-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Cache Google Fonts + MediaPipe WASM/model bundles used by /emdr and /eyelab so AI & typography work offline too
  const isFontHost = url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com";
  const isMediaPipeAsset =
    (url.hostname === "cdn.jsdelivr.net" && url.pathname.includes("@mediapipe/tasks-vision")) ||
    (url.hostname === "storage.googleapis.com" && (url.pathname.includes("mediapipe-models/face_landmarker") || url.pathname.includes("mediapipe-models/hand_landmarker")));

  if (isFontHost || isMediaPipeAsset) {
    const ref = req.referrer || "";
    const fromApp = ref.includes("/emdr") || ref.includes("/eyelab");
    if (isFontHost && !fromApp) return;
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        const fetched = fetch(req).then((res) => {
          if (res && (res.ok || res.type === "opaque")) cache.put(req, res.clone());
          return res;
        }).catch(() => cached);
        return cached || fetched;
      })
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  // Bare /emdr or /eyelab (no trailing slash): redirect cleanly to trailing slash (works online and offline)
  if (url.pathname === "/emdr" || url.pathname === "/eyelab") {
    event.respondWith(Response.redirect(new URL(url.pathname + "/" + url.search, self.location.origin).href, 302));
    return;
  }

  // Navigation to /emdr/ or /eyelab/ index: network-first bypassing HTTP cache, offline fallback
  const appMatch = url.pathname.match(/^\/(emdr|eyelab)\/(?:index\.html)?$/);
  if (appMatch) {
    const app = appMatch[1];
    const indexPath = `/${app}/index.html`;
    const rootPath = `/${app}/`;
    event.respondWith(
      fetch(new Request(indexPath, { cache: "no-cache" }))
        .then((res) => {
          const clean = cleanResponse(res);
          if (clean && clean.ok) {
            const copy = clean.clone();
            caches.open(CACHE).then((c) => {
              c.put(rootPath, copy.clone());
              c.put(indexPath, copy);
            });
          }
          return clean;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE);
          return (await cache.match(indexPath)) || (await cache.match(rootPath));
        })
    );
    return;
  }

  // App-owned assets and shared clock/icons: stale-while-revalidate with ignoreSearch for ?v= hashes
  const isAppAsset =
    url.pathname.startsWith("/emdr/") ||
    url.pathname.startsWith("/eyelab/") ||
    url.pathname === "/clock.js" ||
    /^\/(favicon|apple-touch-icon)/.test(url.pathname);

  if (isAppAsset) {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const cached = await cache.match(req, { ignoreSearch: true });
        const network = fetch(new Request(req.url, { cache: "no-cache" }))
          .then((res) => {
            if (res && res.ok) cache.put(req, cleanResponse(res.clone()));
            return res;
          })
          .catch(() => cached);
        return cached || network;
      })
    );
  }
});
