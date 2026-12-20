import test from "node:test";
import assert from "node:assert/strict";
import { getAllNotes, getRawNotes, getNote, putNote, replaceAllNotes } from "../src/db.js";
import { createBackup, parseBackup, serializeBackup } from "../src/backup.js";

// Minimal asynchronous transaction double: tests application's transaction decisions,
// not browser IndexedDB durability/atomicity.
const note = (id,deleted=false) => ({
  id,title:"Old "+id,createdAt:"2026-01-01T00:00:00.000Z",updatedAt:"2026-01-02T00:00:00.000Z",
  document:{version:1,blocks:[{type:"paragraph",spans:[{text:"Old ",bold:false},{text:"bold",bold:true}]},{type:"bullet",spans:[{text:"Bullet",bold:false}]}]},
  ...(deleted?{deletedAt:"2026-01-03T00:00:00.000Z"}:{})
});
let records = new Map([["a",note("a")],["b",note("b",true)]]);
let failWrite=false;
let opened;
const database={
  transaction(name,mode){
    assert.equal(name,"notes");
    let pending=0,aborted=false,completed=false;
    const clone=new Map([...records].map(([k,v])=>[k,structuredClone(v)]));
    const tx={error:null,abort(){aborted=true;queueMicrotask(()=>tx.onabort?.());},objectStore(){
      function request(fn){
        const request={};pending++;
        setImmediate(()=>{
          if(aborted)return;
          try{request.result=fn();request.onsuccess?.();}
          catch(error){tx.error=error;aborted=true;tx.onabort?.();return;}
          pending--;
          if(!pending&&!aborted&&!completed){completed=true;if(mode==="readwrite")records=clone;tx.oncomplete?.();}
        });
        return request;
      }
      return {
        getAll:()=>request(()=>structuredClone([...clone.values()])),
        get:id=>request(()=>structuredClone(clone.get(id))),
        clear:()=>request(()=>clone.clear()),
        put:value=>request(()=>{if(failWrite)throw Error("simulated quota");clone.set(value.id,structuredClone(value));}),
        add:value=>request(()=>{if(clone.has(value.id))throw Error("duplicate");clone.set(value.id,structuredClone(value));})
      };
    }};
    return tx;
  }
};
globalThis.indexedDB={open(name,version){opened=[name,version];const req={result:database};queueMicrotask(()=>req.onsuccess());return req;}};

test("legacy active/deleted records stay intact, failed restore is transactional, stale edit cannot overwrite",async()=>{
  const before=[note("a"),note("b",true)];
  assert.deepEqual(await getAllNotes(),before);
  assert.deepEqual(opened,["simple-notebook",2]);
  assert.equal(await getNote("b"),null);
  const backup=parseBackup(serializeBackup(createBackup(await getAllNotes())));
  assert.deepEqual(backup.notebook.notes,before);
  failWrite=true;
  await assert.rejects(replaceAllNotes([note("c")]),/simulated quota/);
  failWrite=false;
  assert.deepEqual(await getRawNotes(),before);
  await replaceAllNotes(backup.notebook.notes);
  const first=await getNote("a");
  const newer={...first,title:"Newer title"};
  await putNote(newer,first);
  await assert.rejects(putNote({...first,title:"Stale title"},first),/another window/);
  assert.deepEqual(await getNote("a"),newer);
  const formatted={...note("v2"),document:{version:2,blocks:[{type:"heading",align:"center",spans:[{text:"New",bold:true,italic:true,underline:true,highlight:true,size:"large"}]},{type:"numbered",spans:[{text:"List",bold:false}]}]}};
  const mixed=[newer,note("b",true),formatted,{...formatted,id:"v2-deleted",deletedAt:"2026-01-03T00:00:00.000Z"}];
  await replaceAllNotes(mixed);
  assert.deepEqual(await getAllNotes(),mixed);
  const mixedBackup=parseBackup(serializeBackup(createBackup(await getAllNotes())));
  assert.equal(mixedBackup.formatVersion,2);
  failWrite=true;
  await assert.rejects(replaceAllNotes(before),/simulated quota/);
  failWrite=false;
  assert.deepEqual(await getRawNotes(),mixed);
  await replaceAllNotes(mixedBackup.notebook.notes);
  assert.deepEqual(await getAllNotes(),mixed);
  const invalid={...note("c"),document:{version:99,blocks:[]}};
  records.set("c",invalid);
  await assert.rejects(getAllNotes(),/retained|No data was changed/);
  await assert.rejects(getNote("c"),/retained/);
  assert.deepEqual((await getRawNotes()).at(-1),invalid);
});
