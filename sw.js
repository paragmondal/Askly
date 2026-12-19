/**
 * Askly Service Worker
 *
 * Caches the app shell (HTML, CSS, JS, icons) so Askly installs cleanly
 * as a mobile app and loads even when offline. API requests are never cached.
 */

const CACHE_NAME = "askly-shell-v1";
const APP_SHELL = [
  "/",
  "/index.html",
  "/style.css",
  "/script.js",
  "/manifest.json",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
];

// Cache the app shell on install.
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

// Remove old caches when a new version activates.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

// Serve cached shell assets offline, while always sending API calls to the network.
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // Never cache serverless API calls or non-GET requests.
  if (event.request.method !== "GET" || url.pathname.startsWith("/.netlify/functions/")) {
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((networkRes) => {
        // Update cache in the background for same-origin static files.
        if (networkRes && networkRes.status === 200 && url.origin === self.location.origin) {
          const copy = networkRes.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return networkRes;
      })
      .catch(() => caches.match(event.request).then((cached) => cached || caches.match("/index.html")))
  );
});
