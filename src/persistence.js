export function createPersistence({ save, delay = 650, onStateChange = () => {} }) {
  let timer = null;
  let revision = 0;
  let committed = 0;
  let saving = null;
  const clearTimer = () => { clearTimeout(timer); timer = null; };

  function markDirty() {
    revision += 1;
    onStateChange("unsaved");
    clearTimer();
    timer = setTimeout(() => { void flush().catch(() => {}); }, delay);
  }

  function flush() {
    clearTimer();
    if (saving) return saving;
    if (revision === committed) return Promise.resolve();
    saving = Promise.resolve().then(async () => {
      // Drain edits made while a write was pending before a navigation can finish.
      while (committed !== revision) {
        const target = revision;
        onStateChange("saving");
        try { await save(); }
        catch (error) { onStateChange("error", error); throw error; }
        committed = target;
      }
      clearTimer();
      onStateChange("saved");
    }).finally(() => { saving = null; });
    return saving;
  }

  return { markDirty, flush, dispose: clearTimer, get isDirty() { return revision !== committed; } };
}
