// deChat service worker: makes the app installable, loads instantly, and shows an offline page.
// Chat data (/api) is never cached — it's private and must always be live.
const VERSION = "dechat-v5";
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

// End-to-end encrypted messages arrive with a sealed preview. Open it with this device's key
// (kept in IndexedDB by the app; see src/lib/e2e.ts — same scheme, written out again here).
const b64d = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));


function e2eIdentity() {
  return new Promise((resolve) => {
    const req = indexedDB.open("dechat-e2e", 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("keys");
      req.result.createObjectStore("files");
    };
    req.onerror = () => resolve(null);
    req.onsuccess = () => {
      try {
        const get = req.result.transaction("keys", "readonly").objectStore("keys").get("self");
        get.onsuccess = () => resolve(get.result || null);
        get.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    };
  });
}

async function openPreview(e) {
  const me = await e2eIdentity();
  if (!me) return null;
  const ecdh = { name: "ECDH", namedCurve: "P-256" };
  const theirs = await crypto.subtle.importKey("raw", b64d(e.sp), ecdh, false, []);
  const bits = await crypto.subtle.deriveBits({ name: "ECDH", public: theirs }, me.privateKey, 256);
  const hkdf = await crypto.subtle.importKey("raw", bits, "HKDF", false, ["deriveKey"]);
  const [a, b] = [me.publicKey, e.sp].sort();
  const enc = new TextEncoder();
  const pair = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: enc.encode("dechat-e2e-v1"), info: enc.encode(`pair|${a}|${b}`) },
    hkdf,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  const raw = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64d(e.k.i) }, pair, b64d(e.k.k));
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
  const text = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64d(e.pv.i) }, key, b64d(e.pv.c));
  return (e.prefix || "") + new TextDecoder().decode(text);
}


self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "deChat", body: event.data ? event.data.text() : "" };
  }
  const { title = "deChat", url = "/", tag, badge, e2e } = data;
  let { body = "" } = data;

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
      if (e2e) body = (await openPreview(e2e).catch(() => null)) || body;
      // The message reached this phone: the sender gets ✓✓ (like WhatsApp), even with the app closed.
      const chat = /^\/c\/([0-9a-f-]{36})/.exec(new URL(url, self.location.origin).pathname);
      if (chat)
        await fetch("/api/delivered", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ conversationId: chat[1] }),
        }).catch(() => {});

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
