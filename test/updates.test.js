import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { checkForUpdates } from "../src/updates.js";
import { VERSION } from "../src/version.js";

test("current version is reported only after successful network/worker check", async () => {
  let checked=0;
  assert.match(await checkForUpdates({fetchRelease:async()=>({version:VERSION}),registration:{update:async()=>checked++,active:{}},readVersion:async()=>VERSION}),/Up to date/);
  assert.equal(checked,1);
  await assert.rejects(checkForUpdates({fetchRelease:async()=>({version:VERSION}),registration:{update:async()=>{throw Error("offline");}}}),/offline/);
});
test("new version remains waiting for closing sessions; mismatched worker is not ready", async () => {
  const registration={update:async()=>{},waiting:{state:"installed"}};
  const args={registration,fetchRelease:async()=>({version:"9.0.0"})};
  assert.match(await checkForUpdates({...args,readVersion:async()=>"9.0.0"}),/Close every/);
  assert.match(await checkForUpdates({...args,readVersion:async()=>VERSION}),/not yet ready/);
});
test("generated shell includes matching hashes and release version", async () => {
  const source=await readFile("sw.js","utf8");
  const hashes=JSON.parse(source.match(/const SHELL = (\{[\s\S]*?\});/)[1]);
  for(const [path,hash] of Object.entries(hashes)) assert.equal(createHash("sha256").update(await readFile(path)).digest("hex"),hash,path);
  assert.equal(JSON.parse(await readFile("release.json","utf8")).version,VERSION);
  assert.equal(JSON.parse(await readFile("package.json","utf8")).version,VERSION);
  assert.ok(hashes["src/updates.js"]);
});
