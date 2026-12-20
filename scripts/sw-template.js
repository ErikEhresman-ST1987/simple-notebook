// Do not skipWaiting or claim clients: old notebook sessions may contain unsaved edits.
const scope = new URL(self.registration.scope);
const urlFor = path => new URL(path, scope).href;
self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    try {
      for (const [path, expected] of Object.entries(SHELL)) {
        const request = new Request(urlFor(path), { cache: "no-store" });
        const response = await fetch(request);
        if (!response.ok) throw new Error("Shell unavailable: " + path);
        const bytes = await response.clone().arrayBuffer();
        const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
          .map(byte => byte.toString(16).padStart(2, "0")).join("");
        if (digest !== expected) throw new Error("Shell version mismatch: " + path);
        await cache.put(urlFor(path), response);
      }
    } catch (error) {
      await caches.delete(CACHE_NAME);
      throw error;
    }
  })());
});
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    // Normal activation waits until the previous worker has no clients.
    // Leave other apps' caches alone.
    for (const name of await caches.keys()) {
      if (name.startsWith("simple-notebook-shell-") && name !== CACHE_NAME) await caches.delete(name);
    }
  })());
});
self.addEventListener("message", event => {
  if (event.data?.type === "NOTEBOOK_VERSION") event.ports[0]?.postMessage({ version: VERSION });
});
self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  const path = url.pathname.slice(scope.pathname.length);
  if (path === "release.json") return; // network only
  const shellPath = request.mode === "navigate" && (path === "" || path === "index.html") ? "index.html" : path;
  if (!Object.hasOwn(SHELL, shellPath)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Do not replace a missing shell file with potentially incompatible network bytes.
    return (await cache.match(urlFor(shellPath))) || Response.error();
  })());
});
