// WILDCRAFT standalone web copy, offline shell (v1.56.0).
// The service worker must never fight the signed OTA loader:
// manifest.json and server.json are network-only, so an update or
// a newly deployed game server is seen the moment there is signal,
// and navigations are network-first with the cached shell behind
// them. Hashed assets and content-addressed update files never
// change under their names, so those are cache-first. Saves live
// in IndexedDB and are not touched here at all.
const CACHE = "wildcraft-shell-v2";
const SHELL = ["./", "./index.html", "./loader.js", "./manifest.webmanifest",
  "./icon-192.png", "./icon-512.png",
  "./assets/index-80zb3hmb.js", "./assets/index-nn82nwkr.css"];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.endsWith("/manifest.json") || url.pathname.endsWith("/server.json")) return;
  if (e.request.mode === "navigate") {
    e.respondWith(fetch(e.request).then((r) => {
      if (r.ok) {
        const copy = r.clone();
        caches.open(CACHE).then((c) => c.put("./index.html", copy));
      }
      return r;
    }).catch(() => caches.match("./index.html")));
    return;
  }
  const immutable = url.pathname.includes("/assets/") || url.pathname.includes("/files/");
  e.respondWith(caches.match(e.request).then((hit) => {
    if (hit && immutable) return hit;
    return fetch(e.request).then((r) => {
      if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return r;
    }).catch(() => hit || Response.error());
  }));
});
