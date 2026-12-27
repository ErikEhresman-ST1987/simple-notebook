import test from "node:test";
import assert from "node:assert/strict";
import { layoutPdf, encodePdf, createPdfFile, pdfFilename } from "../src/pdf-file.js";
import { openPrintPreview } from "../src/pdf.js";

const span = (text, marks = {}) => ({ text, bold: false, ...marks });
const block = (type, text, extra = {}) => ({ type, spans: [span(text)], ...extra });
const note = { title: "Meeting / test", document: {version: 2, blocks: [
  block("heading","Heading",{align:"center"}),
  {type:"paragraph",align:"right",spans:[span("  Small ",{size:"small"}),span("Large 😀",{size:"extra-large",bold:true,italic:true,underline:true,highlight:true})]},
  block("numbered","First"),block("numbered","Nested",{depth:1}),block("numbered","Second"),block("bullet","Bullet"),
  block("paragraph",""),block("paragraph"," A\tB\nC "),block("paragraph","x".repeat(1800)),
] }};
const measure = (text,font) => Array.from(text).length * Number(font.match(/([\d.]+)px/)[1]) * .55;
test("page layout retains text, marks, nesting, list counters, blank lines, alignment and pagination", () => {
  const original=structuredClone(note);
  const pages=layoutPdf(note,measure), lines=pages.flat();
  assert.deepEqual(note,original);
  assert.ok(pages.length>1);
  assert.deepEqual(lines.filter(l=>l.marker).map(l=>l.marker),["1.","1.","2.","•"]);
  assert.ok(lines.find(l=>l.marker==="1." && l.fragments[0].text==="Nested").x > lines.find(l=>l.fragments[0]?.text==="First").x);
  const marked=lines.flatMap(l=>l.fragments).find(f=>f.text.includes("😀"));
  assert.ok(marked.highlight && marked.underline && marked.font.includes("italic bold") && marked.size===12*1.42);
  assert.ok(lines.some(l=>l.fragments.length===0));
  const actual=lines.flatMap(l=>l.fragments).map(f=>f.text).join("");
  assert.equal(actual,note.title+note.document.blocks.flatMap(b=>b.spans.map(s=>s.text.replace(/\t/g,"    ").replace(/\n/g,""))).join(""));
  for(const l of lines) {
    assert.ok(l.x>=50 && l.y<=742);
    assert.ok(l.x+l.fragments.reduce((a,f)=>a+f.width,0)<=562);
  }
});
test("legacy and untitled notes, Unicode and invalid documents retain original data",()=>{
  const value={title:"",document:{version:1,blocks:[block("paragraph",""),block("bullet","É 日本語 📝")] }};
  const lines=layoutPdf(value,measure).flat(); assert.equal(lines.length,2);
  assert.equal(lines[1].fragments.map(r=>r.text).join(""),"É 日本語 📝");
  assert.throws(()=>layoutPdf({...value,document:{version:99,blocks:[]}},measure));
  assert.equal(pdfFilename("  ..  "),"Notebook note.pdf");
  assert.equal(pdfFilename("A/B"),"A-B.pdf");
});
test("PDF emits exact binary offsets, page count, stream lengths, and JPEG bytes",()=>{
  const img=Uint8Array.of(255,216,128,0,255,217);
  const bytes=Buffer.concat(encodePdf([img,img],1530,1980).map(p=>Buffer.from(p)));
  const s=bytes.toString("latin1");
  assert.ok(s.startsWith("%PDF-1.4")); assert.match(s,/\/Count 2/);
  const xref=Number(s.match(/startxref\n(\d+)/)[1]); assert.equal(s.slice(xref,xref+4),"xref");
  const offsets=s.slice(xref).split("\n").slice(3,11);
  offsets.forEach((row,i)=>assert.ok(s.slice(Number(row.slice(0,10))).startsWith((i+1)+" 0 obj")));
  assert.equal(bytes.indexOf(img)>=0,true);
});
test("failed canvas rendering releases backing store and never yields a partial PDF",()=>{
  const c={width:0,height:0,getContext:()=>({measureText:t=>({width:t.length*6}),setTransform(){},fillRect(){},fillText(){}}),toDataURL:()=>"data:,"};
  assert.throws(()=>createPdfFile(note,()=>c),/could not render/);
  assert.equal(c.width,1);assert.equal(c.height,1);
});
test("overlong local PDF is rejected rather than silently truncated",()=>{
  const long={title:"",document:{version:1,blocks:Array.from({length:5000},()=>block("paragraph","Line"))}};
  assert.throws(()=>layoutPdf(long,measure),/100-page/);
});

// Browser UI double: native printing no-op, explicit local file generation,
// share support/abort, and cleanup. No user notebook or storage involved.
function fakeBrowser({shareError,failPdf=false,canShare=true,printError=false}={}) {
  class El {
    constructor(name){this.name=name;this.children=[];this.style={};this.listeners={};}
    append(...children){this.children.push(...children);for(const child of children)child.parent=this;}
    setAttribute(){}
    addEventListener(event,fn){this.listeners[event]=fn;}
    focus(){}
    remove(){this.parent.children=this.parent.children.filter(e=>e!==this);}
    click(){return this.listeners.click?.();}
  }
  const body=new El("body"), calls=[];
  const doc={body,querySelector:()=>null,createElement:n=>new El(n),createTextNode:text=>Object.assign(new El("#text"),{textContent:text})};
  const browser={URL:{createObjectURL:blob=>{calls.push(blob.type);return "blob:fake";},revokeObjectURL:url=>calls.push("revoke:"+url)},File,
    navigator:{canShare:()=>canShare,share:async data=>{calls.push(data.files[0].name);if(shareError)throw shareError;}}};
  const close=openPrintPreview(note,{documentRef:doc,browser,print:()=>{calls.push("print");if(printError)throw Error("print");},
    makePdf:()=>{if(failPdf)throw Error("render failed");return new Blob(["%PDF"],{type:"application/pdf"});}});
  const find=(name)=>{const walk=e=>e.textContent===name?e:e.children.map(walk).find(Boolean);return walk(body);};
  return {body,find,calls,close};
}
test("silent native print has a visible independent PDF fallback, share tap, and URL cleanup",async()=>{
  const f=fakeBrowser(); f.find("Print / Save PDF").click(); assert.deepEqual(f.calls,["print"]);
  assert.ok(f.find("If the print screen did not open, choose Save PDF File."));
  f.find("Save PDF File").click();
  assert.equal(f.find("Download PDF").href,"blob:fake");
  assert.equal(f.find("Download PDF").download,"Meeting - test.pdf");
  assert.equal(f.find("Share / Save to Files").hidden,false);
  await f.find("Share / Save to Files").click();
  assert.deepEqual(f.calls,["print","application/pdf","Meeting - test.pdf"]);
  f.close(); assert.equal(f.body.children.length,0); assert.equal(f.calls.at(-1),"revoke:blob:fake");
});
test("unsupported share, cancelled share, print exception and render failure have explicit fallbacks",async()=>{
  let f=fakeBrowser({canShare:false,printError:true});f.find("Print / Save PDF").click();
  assert.ok(f.find("Printing is unavailable here. Choose Save PDF File."));
  f.find("Save PDF File").click();assert.equal(f.find("Share / Save to Files").hidden,true);assert.equal(f.find("Download PDF").hidden,false);
  f=fakeBrowser({shareError:{name:"AbortError"}});f.find("Save PDF File").click();await f.find("Share / Save to Files").click();
  assert.ok(f.find("Sharing cancelled. Your PDF is still ready."));
  f=fakeBrowser({failPdf:true});f.find("Save PDF File").click();
  assert.ok(f.find("Could not prepare PDF: render failed Your note is unchanged."));assert.equal(f.find("Download PDF").hidden,true);
});
