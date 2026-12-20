import test from "node:test";
import assert from "node:assert/strict";
import { createPersistence } from "../src/persistence.js";

test("debounced changes result in one save", async () => {
  let saves = 0;
  const persistence = createPersistence({ save: async () => { saves += 1; }, delay: 10 });
  persistence.markDirty();
  persistence.markDirty();
  persistence.markDirty();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(saves, 1);
  persistence.dispose();
});

test("an immediate checkpoint saves pending work", async () => {
  let saves = 0;
  const states = [];
  const persistence = createPersistence({
    save: async () => { saves += 1; },
    delay: 1_000,
    onStateChange: (state) => states.push(state),
  });
  persistence.markDirty();
  await persistence.flush();
  assert.equal(saves, 1);
  assert.deepEqual(states, ["unsaved", "saving", "saved"]);
  persistence.dispose();
});

test("a failed save remains dirty for retry", async () => {
  let shouldFail = true;
  const persistence = createPersistence({
    save: async () => {
      if (shouldFail) throw new Error("temporary failure");
    },
    delay: 1_000,
  });
  persistence.markDirty();
  await assert.rejects(persistence.flush(), /temporary failure/);
  assert.equal(persistence.isDirty, true);
  shouldFail = false;
  await persistence.flush();
  assert.equal(persistence.isDirty, false);
  persistence.dispose();
});

test("a checkpoint drains an edit made during the first write", async () => {
  const states = [];
  const gates = [];
  const p = createPersistence({delay: 60_000, save: () => new Promise(resolve => gates.push(resolve)), onStateChange:s=>states.push(s)});
  p.markDirty();
  const first = p.flush();
  await new Promise(setImmediate);
  p.markDirty();
  const checkpoint = p.flush();
  gates[0]();
  await new Promise(setImmediate);
  assert.equal(p.isDirty, true);
  assert.equal(states.includes("saved"), false);
  gates[1]();
  await Promise.all([first, checkpoint]);
  assert.equal(p.isDirty, false);
  assert.equal(states.at(-1), "saved");
  p.dispose();
});
test("debounced failed save is handled and remains dirty", async () => {
  let failed = false;
  const p = createPersistence({delay: 1, save:async()=>{throw Error("disk");},onStateChange:s=>{if(s==="error") failed=true;}});
  await new Promise(resolve=>{p.markDirty();setTimeout(resolve,30);});
  assert.equal(failed,true);
  assert.equal(p.isDirty,true);
  p.dispose();
});
