// Keeps the temperature round usable with no signal. Everything else goes to the network as usual.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  if (e.request.mode === "navigate") {
    e.respondWith(fetch(e.request).catch(async () => {
      if (url.pathname !== "/temps/round" && (await caches.match("/temps/round"))) return Response.redirect("/temps/round");
      return (await caches.match("/temps/round")) ?? Response.error();
    }));
  } else if (url.pathname.startsWith("/_next/static/")) {
    e.respondWith(fetch(e.request).catch(async () => (await caches.match(e.request)) ?? Response.error()));
  }
});
