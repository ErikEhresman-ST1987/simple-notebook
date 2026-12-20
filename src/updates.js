import { VERSION } from "./version.js";

export async function checkForUpdates({ registration, fetchRelease, readVersion }) {
  const release = await fetchRelease();
  if (!release || typeof release.version !== "string" || !/^\d+\.\d+\.\d+$/.test(release.version)) {
    throw new Error("Invalid release information.");
  }
  if (!registration) throw new Error("Offline update service is not ready.");
  await registration.update();
  if (release.version === VERSION) {
    const activeVersion = registration.active ? await readVersion(registration.active) : null;
    return activeVersion === VERSION
      ? "Up to date · Version " + VERSION
      : "Version " + VERSION + " is current. Offline shell not yet confirmed; close and reopen online, then check again.";
  }
  // A worker may be installed but waiting for all open notebook sessions to close.
  const candidate = registration.waiting || registration.installing;
  const waiting = candidate ? await readVersion(candidate) : null;
  if (waiting === release.version && candidate.state === "installed") {
    return "Version " + waiting + " ready. Close every Simple Notebook window, then reopen online. No notes will be cleared.";
  }
  return "Version " + release.version + " published. Update not yet ready — keep this version and try again.";
}

function workerVersion(worker) {
  return new Promise(resolve => {
    const channel = new MessageChannel();
    const finish = value => { clearTimeout(timer); channel.port1.close(); resolve(value); };
    const timer = setTimeout(() => finish(null), 1500);
    channel.port1.onmessage = event => finish(event.data?.version ?? null);
    try { worker.postMessage({ type: "NOTEBOOK_VERSION" }, [channel.port2]); }
    catch { finish(null); }
  });
}

export function createUpdatePanel() {
  const panel = document.createElement("section");
  panel.className = "data-panel";
  const heading = document.createElement("h2"); heading.textContent = "Application";
  const version = document.createElement("p"); version.className = "metadata-line"; version.textContent = "Installed version: " + VERSION;
  const button = document.createElement("button"); button.type = "button"; button.className = "secondary-button"; button.textContent = "Check for Updates";
  const status = document.createElement("p"); status.className = "operation-status"; status.setAttribute("role", "status");
  button.addEventListener("click", async () => {
    button.disabled = true;
    status.textContent = "Checking for updates…";
    try {
      if (!navigator.onLine) { status.textContent = "Offline · Version " + VERSION; return; }
      if (!("serviceWorker" in navigator)) throw new Error("Service workers unavailable.");
      const registration = await navigator.serviceWorker.getRegistration(new URL("./", location.href));
      status.textContent = await checkForUpdates({
        registration,
        fetchRelease: async () => {
          const response = await fetch(new URL("release.json?check=" + Date.now(), location.href), {cache:"no-store"});
          if (!response.ok) throw new Error("Release check failed.");
          return response.json();
        },
        readVersion: workerVersion,
      });
    } catch {
      status.textContent = "Could not check or install an update. Your current version and notes have been retained. Try again online.";
    } finally { button.disabled = false; }
  });
  panel.append(heading, version, button, status);
  return panel;
}
