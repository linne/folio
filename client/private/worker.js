const cacheName = "folio-shell-__VERSION__";
const shell = /*__SHELL__*/ [];
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(cacheName).then(async (cache) => {
      for (const path of shell) {
        const reply = await fetch(path, {
          credentials: "omit",
          cache: "reload",
          redirect: "error",
        });
        if (!reply.ok || reply.redirected || reply.type !== "basic")
          throw Error("Incomplete shell");
        await cache.put(path, reply);
      }
    }),
  );
});
self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys())
        if (name.startsWith("folio-shell-") && name !== cacheName)
          await caches.delete(name);
      await self.clients.claim();
    })(),
  ),
);
self.addEventListener("message", (event) => {
  if (event.data === "update")
    event.waitUntil(
      (async () => {
        const tabs = await self.clients.matchAll({
          type: "window",
          includeUncontrolled: true,
        });
        if (tabs.length === 1 && tabs[0].id === event.source.id)
          await self.skipWaiting();
        else event.source.postMessage("close-others");
      })(),
    );
});
self.addEventListener("fetch", (event) => {
  const r = event.request,
    u = new URL(r.url);
  if (r.method !== "GET" || u.origin !== self.location.origin || u.search)
    return;
  if (r.mode === "navigate" && u.pathname === "/") {
    event.respondWith(
      (async () => {
        try {
          const reply = await fetch(r);
          if (reply.status < 500) return reply;
        } catch {}
        return (
          (await (await caches.open(cacheName)).match("/offline.html")) ||
          Response.error()
        );
      })(),
    );
  } else if (shell.includes(u.pathname))
    event.respondWith(
      (async () =>
        (await (await caches.open(cacheName)).match(u.pathname)) || fetch(r))(),
    );
});
