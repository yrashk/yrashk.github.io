// Offline cache for yrashk.com/emdr (scoped to / so both /emdr and /emdr/ work offline).
// Only intercepts /emdr routes and its shared assets; leaves the rest of yrashk.com untouched.
const CACHE = "yrashk-emdr-{{cacheVersion}}";
const PRECACHE = [
  "/emdr/",
  "/emdr/index.html",
  "/emdr/manifest.webmanifest",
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

  // Cache Google Fonts used by /emdr so typography persists offline too
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    const fromEmdr = (req.referrer || "").includes("/emdr");
    if (!fromEmdr) return;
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

  // Bare /emdr (no trailing slash): redirect cleanly to /emdr/ (works online and offline,
  // avoiding the Service Worker spec error from returning a redirected:true response to a navigation).
  if (url.pathname === "/emdr") {
    event.respondWith(Response.redirect(new URL("/emdr/" + url.search, self.location.origin).href, 302));
    return;
  }

  // Navigation to /emdr/ or /emdr/index.html: network-first bypassing HTTP cache, offline fallback
  if (url.pathname === "/emdr/" || url.pathname === "/emdr/index.html") {
    event.respondWith(
      fetch(new Request("/emdr/index.html", { cache: "no-cache" }))
        .then((res) => {
          const clean = cleanResponse(res);
          if (clean && clean.ok) {
            const copy = clean.clone();
            caches.open(CACHE).then((c) => {
              c.put("/emdr/", copy.clone());
              c.put("/emdr/index.html", copy);
            });
          }
          return clean;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE);
          return (await cache.match("/emdr/index.html")) || (await cache.match("/emdr/"));
        })
    );
    return;
  }

  // EMDR-owned assets and shared clock/icons: stale-while-revalidate with ignoreSearch for ?v= hashes
  const isEmdrAsset =
    url.pathname.startsWith("/emdr/") ||
    url.pathname === "/clock.js" ||
    /^\/(favicon|apple-touch-icon)/.test(url.pathname);

  if (isEmdrAsset) {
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
