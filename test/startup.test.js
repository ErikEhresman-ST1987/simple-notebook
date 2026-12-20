import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFile} from "node:fs/promises";

test("startup remains visible and offers non-destructive recovery if app module never starts",async()=>{
  const html=await readFile("index.html","utf8");
  const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const nodes=Object.fromEntries(["startup-panel","startup-status","startup-actions","startup-retry","startup-check"].map(id=>[id,{isConnected:true,hidden:true,textContent:""}]));
  let watchdog, registers=0, updates=0,reloads=0;
  vm.runInNewContext(script,{document:{getElementById:id=>nodes[id]},window:{addEventListener(){}},
    navigator:{serviceWorker:{register:async()=>{registers++;return{update:async()=>updates++};}}},
    location:{reload:()=>reloads++},setTimeout:fn=>{watchdog=fn;}});
  assert.equal(registers,1);
  watchdog();
  assert.equal(nodes["startup-actions"].hidden,false);
  assert.match(nodes["startup-status"].textContent,/longer than expected/);
  await nodes["startup-check"].onclick();
  assert.equal(updates,1);
  assert.match(nodes["startup-status"].textContent,/Close all Notebook windows/);
  nodes["startup-retry"].onclick();
  assert.equal(reloads,1);
  // A healthy app replaces the startup panel; the watchdog cannot alter its content.
  nodes["startup-panel"].isConnected=false;
  nodes["startup-status"].textContent="unchanged";
  watchdog();
  assert.equal(nodes["startup-status"].textContent,"unchanged");
});
