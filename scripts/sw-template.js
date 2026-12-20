// Do not skipWaiting or claim clients: old notebook sessions may contain unsaved edits.
const scope = new URL(self.registration.scope);
const urlFor = path => new URL(path, scope).href;
// A missing cached asset may be repaired only with exactly matching release bytes.
async function verifiedResponse(path) {
  const response = await fetch(new Request(urlFor(path), { cache: "no-store" }));
  if (!response.ok) throw new Error("Shell unavailable: " + path);
  const bytes = await response.clone().arrayBuffer();
  const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
    .map(byte => byte.toString(16).padStart(2, "0")).join("");
  if (digest !== SHELL[path]) throw new Error("Shell version mismatch: " + path);
  return response;
}
function recoveryResponse() {
  // No note/database code; never reset or replace storage to recover a shell.
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Simple Notebook — Recovery</title><main style="max-width:560px;margin:12vh auto;padding:24px;font:17px system-ui"><h1>Simple Notebook</h1><p>The offline application files could not be opened safely.</p><p>Your notes have not been changed by this recovery screen. Keep the app installed. Connect to Wi-Fi, check for updates, close all Notebook windows and reopen.</p><button onclick="location.reload()">Try Again</button> <button id="update">Check for Updates</button><p id="status" role="status"></p></main><script>document.getElementById("update").onclick=async function(){var status=document.getElementById("status");try{var r=await navigator.serviceWorker.register("./sw.js",{updateViaCache:"none"});await r.update();status.textContent="Update check requested. Close all Notebook windows and reopen online."}catch(e){status.textContent="Update check did not finish. Keep your app installed and try again."}};</script></html>`, {headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}});
}
self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    try {
      for (const path of Object.keys(SHELL)) await cache.put(urlFor(path), await verifiedResponse(path));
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
    try {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(urlFor(shellPath));
      if (cached) return cached;
      const response = await verifiedResponse(shellPath);
      // Cache storage may itself be impaired; verified bytes can still be served.
      try { await cache.put(urlFor(shellPath), response.clone()); } catch {}
      return response;
    } catch {
      // Never substitute a mismatched release. Give navigation a visible recovery screen.
      return request.mode === "navigate" ? recoveryResponse() : Response.error();
    }
  })());
});
