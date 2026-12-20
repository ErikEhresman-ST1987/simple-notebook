import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";
import { webcrypto } from "node:crypto";

test("complete shell installation, rejected mixed release, retry and scoped offline activation", async () => {
  const source = await readFile("sw.js","utf8");
  const shell = JSON.parse(source.match(/const SHELL = (\{[\s\S]*?\});/)[1]);
  const base = "https://example.test/simple-notebook/";
  const assets = new Map();
  for (const path of Object.keys(shell)) assets.set(base+path,await readFile(path));
  const cachesData = new Map([["simple-notebook-shell-v12",new Map()],["other-app",new Map()]]);
  const caches = {
    keys: async()=>[...cachesData.keys()],
    delete: async name=>cachesData.delete(name),
    open:async name=>{
      if(!cachesData.has(name))cachesData.set(name,new Map());
      const entries=cachesData.get(name);
      return {put:async(key,value)=>entries.set(key,value.clone()),match:async key=>entries.get(key)?.clone()};
    }
  };
  let mismatch=true,offline=false;
  function worker(code){
    const handlers={};
    const self={registration:{scope:base},addEventListener:(name,fn)=>handlers[name]=fn};
    vm.runInNewContext(code,{self,caches,URL,Request,Response,crypto:webcrypto,Uint8Array,fetch:async req=>{
      assert.equal(req.cache,"no-store");
      if(offline)throw Error("offline");
      const content=assets.get(req.url);
      return content?new Response(mismatch&&req.url.endsWith("editor.js")?"stale content":content):new Response("",{status:404});
    }});
    return {
      lifecycle:async name=>{let p;handlers[name]({waitUntil:value=>p=value});return p;},
      request:async request=>{let p;handlers.fetch({request,respondWith:value=>p=value});return p;}
    };
  }
  const w=worker(source);
  await assert.rejects(w.lifecycle("install"),/version mismatch/);
  assert.deepEqual(await caches.keys(),["simple-notebook-shell-v12","other-app"]);
  mismatch=false;
  await w.lifecycle("install");
  assert.ok((await caches.keys()).includes("simple-notebook-shell-v12"));
  await w.lifecycle("activate");
  assert.ok((await caches.keys()).includes("other-app"));
  assert.ok(!(await caches.keys()).includes("simple-notebook-shell-v12"));
  offline=true;
  const response=await w.request({url:base+"?note=existing",method:"GET",mode:"navigate"});
  assert.equal(await response.text(),String(assets.get(base+"index.html")));
  assert.equal(await w.request({url:base+"release.json?check=1",method:"GET",mode:"cors"}),undefined);
  assert.equal(await w.request({url:"https://example.test/other-app/index.html",method:"GET",mode:"navigate"}),undefined);
  // Safari may evict entries. An exact matching asset can be repaired online;
  // incompatible release bytes must still be rejected without clearing data.
  const activeName = [...cachesData.keys()].find(name=>name.startsWith("simple-notebook-shell-"));
  const activeCache = cachesData.get(activeName);
  activeCache.delete(base+"src/editor.js");
  offline=false; mismatch=true;
  const rejected=await w.request({url:base+"src/editor.js",method:"GET",mode:"cors"});
  assert.equal(rejected.type,"error");
  assert.equal(activeCache.has(base+"src/editor.js"),false);
  mismatch=false;
  const repaired=await w.request({url:base+"src/editor.js",method:"GET",mode:"cors"});
  assert.equal(await repaired.text(),String(assets.get(base+"src/editor.js")));
  assert.equal(activeCache.has(base+"src/editor.js"),true);
  activeCache.delete(base+"index.html");
  offline=true;
  const recovery=await w.request({url:base+"?note=existing",method:"GET",mode:"navigate"});
  assert.match(await recovery.text(),/Keep the app installed/);
  assert.equal(recovery.headers.get("content-type"),"text/html; charset=utf-8");
  offline=false;
  assert.equal(await (await w.request({url:base,method:"GET",mode:"navigate"})).text(),String(assets.get(base+"index.html")));
  offline=true;
  // Candidate C fails offline; B remains available.
  const next=worker(source.replace(/const CACHE_NAME = "[^"]+"/,'const CACHE_NAME = "simple-notebook-shell-next"'));
  await assert.rejects(next.lifecycle("install"),/offline/);
  assert.equal(await (await w.request({url:base+"src/editor.js",method:"GET",mode:"cors"})).text(),String(assets.get(base+"src/editor.js")));
  offline=false;await next.lifecycle("install");await next.lifecycle("activate");offline=true;
  assert.equal(await (await next.request({url:base+"?view=data",method:"GET",mode:"navigate"})).text(),String(assets.get(base+"index.html")));
});
