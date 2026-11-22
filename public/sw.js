// deChat service worker: makes the app installable, loads instantly, and shows an offline page.
// Chat data (/api) is never cached — it's private and must always be live.
const VERSION = "dechat-v3";
const SHELL = ["/offline.html", "/icons/icon-192.png", "/icons/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  // Pages: always from the network (they depend on who's signed in); offline page if that fails.
  if (req.mode === "navigate") {
    event.respondWith(fetch(req).catch(() => caches.match("/offline.html")));
    return;
  }

  // Build assets are content-hashed, so a cached copy is always correct.
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(VERSION).then((c) => c.put(req, copy));
            }
            return res;
          }),
      ),
    );
  }
});

// ---- Push notifications ----

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "deChat", body: event.data ? event.data.text() : "" };
  }
  const { title = "deChat", body = "", url = "/", tag, badge } = data;

  event.waitUntil(
    (async () => {
      if (typeof badge === "number" && self.navigator.setAppBadge) {
        await (badge > 0 ? self.navigator.setAppBadge(badge) : self.navigator.clearAppBadge()).catch(() => {});
      }
      // Looking at this very chat right now? It's on screen already — don't buzz.
      // Anything else always shows: skipping pushes makes browsers (Safari above all) cancel the subscription.
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const here = new URL(url, self.location.origin).pathname;
      if (url !== "/" && windows.some((w) => w.visibilityState === "visible" && w.focused && new URL(w.url).pathname === here)) return;

      await self.registration.showNotification(title, {
        body,
        tag, // one notification per chat; newer messages replace it
        renotify: !!tag,
        icon: "/icons/icon-192.png",
        badge: "/icons/icon-192.png",
        data: { url },
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const existing = windows.find((w) => new URL(w.url).origin === self.location.origin);
      if (existing) {
        await existing.focus();
        if (existing.url !== url) await existing.navigate(url).catch(() => existing.postMessage({ type: "open", url }));
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});

// Browser rotated the subscription: re-register it so pushes keep arriving.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      const key = await fetch("/api/push").then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (!key) return;
      const sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key.publicKey });
      await fetch("/api/push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription: sub.toJSON() }),
      });
    })(),
  );
});
