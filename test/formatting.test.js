import test from "node:test";
import assert from "node:assert/strict";
import { readDocument, FORMAT_COMMANDS, createEditor, preserveStructuralMarks } from "../src/editor.js";
import { renderDocument } from "../src/document-render.js";
import { documentFromBlocks, normalizeDocument, isValidDocument, documentText } from "../src/note-model.js";
import { createBackup, serializeBackup, parseBackup } from "../src/backup.js";
import { createPrintLayout } from "../src/pdf.js";

// DOM structure double: verifies semantic mapping, not native browser commands or pagination.
class Node {
  constructor(name, text = "") { this.nodeName = name.toUpperCase(); this.nodeType = name.toLowerCase() === "#text" ? 3 : 1; this.value = text; this.style = {}; this.attrs = {}; this.childNodes = []; }
  append(...nodes) { for (const node of nodes) { node.parentNode = this; this.childNodes.push(node); } }
  setAttribute(k,v) { this.attrs[k] = v; }
  getAttribute(k) { return this.attrs[k] ?? null; }
  get textContent() { return this.nodeType === 3 ? this.value : this.childNodes.map(n => n.textContent).join(""); }
}
const doc = { createElement: name => new Node(name), createTextNode: value => new Node("#text", value) };
function el(name, children = [], style = {}) { const node = doc.createElement(name); node.style = style; node.append(...children); return node; }
const t = doc.createTextNode;
const span = (text, marks = {}) => ({ text, bold: false, ...marks });
const block = (type, text, extra = {}) => ({ type, spans: [span(text)], ...extra });
const legacy = { version: 1, blocks: [block("paragraph", "  Old 📝  "), { type: "bullet", spans: [span("bold", {bold:true})] }, block("paragraph", "")] };
const modern = { version: 2, blocks: [
  block("heading", "Heading", {align:"center"}), block("subheading", "Subheading", {align:"right"}),
  {type:"paragraph", spans:[span("small ",{size:"small"}),span("normal "),span("large ",{size:"large"}),span("all 📝 ",{bold:true, italic:true,underline:true,highlight:true,size:"extra-large"})]},
  block("numbered","One"), block("bullet","Nested",{depth:1,align:"right"}), block("numbered","Deep",{depth:2}),
  block("numbered","Two"), block("bullet",""), block("bullet","Child of blank",{depth:1}), block("paragraph"," End  ")
]};
test("legacy and expanded document render and reopen without losing text, marks, or hierarchy", () => {
  for (const value of [legacy,modern]) {
    for (const print of [false,true]) {
      const dom = el("div", renderDocument(value,doc,{print}));
      assert.deepEqual(readDocument(dom,value.version),value);
    }
  }
});
test("editor and PDF share semantic heading, ordered lists, nested hierarchy, color, and size", () => {
  const nodes = renderDocument(modern,doc,{print:true});
  assert.deepEqual(nodes.map(n=>n.nodeName),["H2","H3","P","OL","UL","P"]);
  assert.equal(nodes[0].style.textAlign,"center");
  assert.equal(nodes[3].childNodes[0].childNodes[1].nodeName,"UL");
  assert.equal(nodes[3].childNodes[0].childNodes[1].childNodes[0].childNodes[1].nodeName,"OL");
  assert.equal(nodes[2].childNodes[3].getAttribute("size"),"5");
  assert.equal(nodes[2].childNodes[3].childNodes[0].style.backgroundColor,"yellow");
  assert.deepEqual(createPrintLayout({title:" Title ",document:modern}),{title:"Title",content:modern.blocks});
});
test("browser-style wrappers parse combined marks and explicit normal resets", () => {
  const dom=el("div",[el("div",[
    el("span",[t("styled"),el("span",[t(" reset")],{fontWeight:"normal",fontStyle:"normal",textDecoration:"none",backgroundColor:"transparent",fontSize:"medium"})],
      {fontWeight:"700",fontStyle:"italic",textDecoration:"underline",backgroundColor:"rgb(255, 255, 0)",fontSize:"24px"})],{textAlign:"center"})]);
  assert.deepEqual(readDocument(dom),{version:2,blocks:[{type:"paragraph",align:"center",spans:[span("styled",{bold:true,italic:true,underline:true,highlight:true,size:"extra-large"}),span(" reset")]}]});
});
test("v1 stays v1 for basic edits, v2 stays v2 even if marks removed", () => {
  assert.equal(documentFromBlocks(legacy.blocks).version,1);
  assert.equal(documentFromBlocks(modern.blocks).version,2);
  assert.equal(documentFromBlocks(legacy.blocks,2).version,2);
  assert.ok(documentText(modern).includes("all 📝 "));
});
test("reject unsupported version, mark, size, alignment, or invalid list depth without converting", () => {
  for (const invalid of [
    {...modern,version:3},{...modern,version:1},
    {version:2,blocks:[block("bullet","bad",{depth:1})]},
    {version:2,blocks:[block("bullet","bad",{depth:null})]},
    {version:2,blocks:[block("paragraph","bad",{align:"justify"})]},
    {version:2,blocks:[{type:"paragraph",spans:[span("bad",{size:"huge"})]}]},
    {version:2,blocks:[{type:"paragraph",spans:[span("bad",{italic:"yes"})]}]},
    {version:2,blocks:[{type:"paragraph",spans:[span("bad",{html:"<b>"})]}]},
  ]) { assert.equal(isValidDocument(invalid),false); assert.throws(()=>normalizeDocument(invalid)); }
});
test("unrepresentable ordering in malformed nested list blocks save instead of reordering", () => {
  const dom=el("div",[el("ul",[el("li",[t("Before"),el("ul",[el("li",[t("Nested")])]),t("After")])])]);
  assert.throws(()=>readDocument(dom),/omit or reorder/);
});
const note=(id,document,deleted=false)=>({id,title:id,document,createdAt:"2026-01-01T00:00:00Z",updatedAt:"2026-01-02T00:00:00Z",...(deleted?{deletedAt:"2026-01-03T00:00:00Z"}:{})});
test("legacy envelope stays compatible, mixed active/deleted backup preserves every original field", () => {
  const old=[note("old",legacy),note("trash-old",legacy,true)];
  const mixed=[...old,note("new",modern),note("trash-new",modern,true)];
  for(const [notes,version] of [[old,1],[mixed,2]]) {
    const backup=createBackup(notes);
    assert.equal(backup.formatVersion,version);
    assert.deepEqual(parseBackup(serializeBackup(backup)).notebook.notes,notes);
  }
  const invalid=createBackup(mixed); invalid.formatVersion=1;
  assert.throws(()=>serializeBackup(invalid),/invalid/);
});
test("all non-highlight approved commands have explicit mappings",()=>{
  for(const name of ["bold","italic","underline","paragraph","heading","subheading","bullet","numbered","indent","outdent","left","center","right","small","normal","large","extra-large"]) assert.ok(FORMAT_COMMANDS[name],name);
});

// Selection/command double: verifies ownership and rollback logic, not WebKit's native behavior.
function fakeEditor() {
  const root = el("div");
  function offsetFor(target, offset) {
    let total=0;
    const visit=node=>{
      if(node===target) {
        total+=node.nodeType===3?offset:node.childNodes.slice(0,offset).map(n=>n.textContent).join("").length;
        return true;
      }
      if(node.nodeType===3) { total+=node.textContent.length; return false; }
      return node.childNodes.some(visit);
    };
    visit(root); return total;
  }
  const range = (start,end=start) => ({
    startContainer:start,endContainer:end,startOffset:0,endOffset:0,
    cloneRange(){const copy=range(this.startContainer,this.endContainer);copy.startOffset=this.startOffset;copy.endOffset=this.endOffset;return copy;},
    setStart(n,o){this.startContainer=n;this.startOffset=o;},
    setEnd(n,o){this.endContainer=n;this.endOffset=o;},
    selectNodeContents(n){this.setStart(n,0);this.setEnd(n,n.nodeType===3?n.textContent.length:n.childNodes.length);},
    toString(){return root.textContent.slice(offsetFor(this.startContainer,this.startOffset),offsetFor(this.endContainer,this.endOffset));},
    collapse(toStart){if(toStart)this.setEnd(this.startContainer,this.startOffset);else this.setStart(this.endContainer,this.endOffset);},
    deleteContents(){if(this.startContainer!==this.endContainer||this.startContainer.nodeType!==3)throw Error("Unsupported test selection");const n=this.startContainer;n.value=n.value.slice(0,this.startOffset)+n.value.slice(this.endOffset);this.collapse(true);},
    insertNode(node){const n=this.startContainer;if(n.nodeType!==3)throw Error("Unsupported test insertion");const parent=n.parentNode,i=parent.childNodes.indexOf(n);const tail=t(n.value.slice(this.startOffset));n.value=n.value.slice(0,this.startOffset);node.parentNode=parent;tail.parentNode=parent;parent.childNodes.splice(i+1,0,node,tail);},
    setStartAfter(n){this.setStart(n.parentNode,n.parentNode.childNodes.indexOf(n)+1);}
  });
  const selection = {rangeCount:0,removeAllRanges(){this.rangeCount=0;},addRange(r){this.current=r;this.anchorNode=r.startContainer;this.focusNode=r.endContainer;this.rangeCount=1;},getRangeAt(){return this.current;}};
  const events={};
  root.ownerDocument={...doc,getSelection:()=>selection,addEventListener(){},removeEventListener(){},createRange:()=>range(root),queryCommandValue:()=>"",execCommand:()=>false};
  root.focus=()=>{};
  root.contains=n=>{while(n){if(n===root)return true;n=n.parentNode;}return false;};
  root.replaceChildren=(...nodes)=>{for(const node of root.childNodes)node.parentNode=null;root.childNodes=[];root.append(...nodes);};
  root.addEventListener=(name,cb)=>{events[name]=cb;};root.removeEventListener=name=>{delete events[name];};
  return {root,range,selection,events};
}
Node.prototype.cloneNode=function(deep){const node=new Node(this.nodeName,this.value);node.style={...this.style};node.attrs={...this.attrs};if(deep)node.append(...this.childNodes.map(n=>n.cloneNode(true)));return node;};
test("command refuses foreign selection, restores owned selection and publishes valid edit",()=>{
  const {root,range,selection}=fakeEditor(), changes=[], errors=[];
  const editor=createEditor(root,legacy,v=>changes.push(v),()=>{},e=>errors.push(e));
  selection.addRange(range(el("div",[t("foreign")])));
  assert.equal(editor.command("italic"),false);
  assert.equal(changes.length,0);
  selection.addRange(range(root.childNodes[0].childNodes[0]));
  editor.rememberSelection();
  selection.addRange(range(el("div",[t("toolbar")])));
  root.ownerDocument.execCommand=(cmd)=>{
    assert.equal(cmd,"italic");
    assert.ok(root.contains(selection.anchorNode));
    root.childNodes[0].style.fontStyle="italic";
    return true;
  };
  assert.equal(editor.command("italic"),true);
  assert.equal(changes[0].version,2);
  assert.equal(changes[0].blocks[0].spans[0].italic,true);
  assert.equal(errors.at(-1),"");
});
test("native command losing text restores checkpoint and does not notify save",()=>{
  const {root,range,selection}=fakeEditor(), changes=[], errors=[];
  const editor=createEditor(root,legacy,v=>changes.push(v),()=>{},e=>errors.push(e));
  selection.addRange(range(root.childNodes[0].childNodes[0]));
  root.ownerDocument.execCommand=()=>{root.replaceChildren(el("div",[t("lost")]));return true;};
  assert.equal(editor.command("bold"),false);
  assert.deepEqual(editor.read(),legacy);
  assert.equal(changes.length,0);
  assert.match(errors.at(-1),/retained/);
});
test("composition prevents formatting and reading until text entry ends",()=>{
  const {root,range,selection,events}=fakeEditor(), changes=[];
  const editor=createEditor(root,legacy,v=>changes.push(v));
  selection.addRange(range(root.childNodes[0].childNodes[0]));
  events.compositionstart();
  assert.equal(editor.command("italic"),false);
  assert.throws(()=>editor.read(),/in progress/);
  events.input();
  assert.equal(changes.length,0);
  events.compositionend();
  assert.deepEqual(changes,[legacy]);
});

test("native list outdent stripping highlight retains original inline marks and alignment",()=>{
  const before={version:2,blocks:[block("numbered","First"),{type:"numbered",depth:1,align:"center",spans:[span("Second",{bold:true,italic:true,underline:true,highlight:true,size:"extra-large"})]},block("numbered","Third")]};
  const after=structuredClone(before);
  delete after.blocks[1].depth;delete after.blocks[1].spans[0].highlight;delete after.blocks[1].align;
  const fixed=preserveStructuralMarks(before,after,"outdent");
  assert.deepEqual(fixed.blocks[1],{type:"numbered",align:"center",spans:before.blocks[1].spans});
  assert.deepEqual(preserveStructuralMarks(before,after,"highlight"),after);
});

function clipboard(plain, html) {
  const calls=[];
  const event={prevented:false,preventDefault(){this.prevented=true;},clipboardData:{getData(type){calls.push(type);return type==="text/plain"?plain:html;}}};
  return {event,calls};
}
const plainAgenda="  Meeting agenda 📝\n\n1.  Review\n2.  Discuss\n";
const blank={version:1,blocks:[block("paragraph","")]};
test("Word paste reads only plain text, normalizes CRLF, preserves blank lines and trailing line",()=>{
  const {root,range,selection,events}=fakeEditor(), changes=[], errors=[];
  const editor=createEditor(root,blank,v=>changes.push(v),()=>{},e=>errors.push(e));
  selection.addRange(range(root.childNodes[0],root.childNodes[0]));
  const {event,calls}=clipboard(plainAgenda.replaceAll("\n","\r\n"),'<p class="MsoNormal" style="font-family:Calibri"><o:p>WORD HTML</o:p></p>');
  root.ownerDocument.execCommand=(cmd,ui,value)=>{
    assert.equal(cmd,"insertText"); assert.equal(value,plainAgenda);
    root.replaceChildren(...value.split("\n").map(line=>el("div",[t(line)])));
    events.input(); return true;
  };
  events.paste(event);
  assert.equal(event.prevented,true); assert.deepEqual(calls,["text/plain"]);
  assert.equal(changes.length,1); assert.equal(documentText(changes[0]),plainAgenda);
  assert.equal(changes[0].version,1); assert.equal(errors.at(-1),"");
  assert.deepEqual(editor.read(),changes[0]);
  editor.destroy();assert.equal(events.paste,undefined);
});
test("email/web paste replaces only the selection, preserving surrounding note text and original marks",()=>{
  const {root,range,selection,events}=fakeEditor(), changes=[];
  const value={version:2,blocks:[{type:"paragraph",spans:[span("Before ",{bold:true}),span("OLD"),span(" after",{italic:true})]}]};
  createEditor(root,value,v=>changes.push(v));
  const n=root.childNodes[0].childNodes[1];
  const r=range(n);r.setEnd(n,3);selection.addRange(r);
  const {event,calls}=clipboard("Email & <site>","<a style='color:red' href='https://example.test'>rich</a>");
  root.ownerDocument.execCommand=(cmd,ui,content)=>{assert.equal(cmd,"insertText");n.value=content;events.input();return true;};
  events.paste(event);
  assert.deepEqual(calls,["text/plain"]);assert.equal(event.prevented,true);
  assert.equal(changes.length,1);assert.deepEqual(changes[0].blocks[0].spans,[span("Before ",{bold:true}),span("Email & <site>"),span(" after",{italic:true})]);
});
test("native paste unavailable: blank note fallback preserves literal tabs, spaces and paragraphs",()=>{
  const {root,range,selection,events}=fakeEditor(), changes=[];
  createEditor(root,blank,v=>changes.push(v));
  selection.addRange(range(root.childNodes[0]));
  const {event,calls}=clipboard("A\tB\n\n C ","<table><tr><td>A</td><td>B</td></tr></table>");
  events.paste(event);assert.deepEqual(calls,["text/plain"]);
  assert.equal(changes.length,1);assert.equal(documentText(changes[0]),"A\tB\n\n C ");
  assert.equal(changes[0].blocks.length,3);
});
test("native paste loses surrounding text: rollback then exact text-node fallback",()=>{
  const {root,range,selection,events}=fakeEditor(), changes=[];
  createEditor(root,legacy,v=>changes.push(v));
  const n=root.childNodes[0].childNodes[0],r=range(n);r.setStart(n,2);r.setEnd(n,5);selection.addRange(r);
  const {event}=clipboard("X","<b>wrong</b>");
  root.ownerDocument.execCommand=()=>{root.replaceChildren(el("div",[t("lost")]));events.input();return true;};
  events.paste(event);
  assert.equal(changes.length,1);
  assert.equal(documentText(changes[0]),"  X 📝  \nbold\n");
  assert.equal(changes[0].blocks[1].spans[0].bold,true);
});
test("HTML-only, foreign selection, and paste during composition are refused without changing saved notes",()=>{
  const {root,range,selection,events}=fakeEditor(), changes=[],errors=[];
  const editor=createEditor(root,legacy,v=>changes.push(v),()=>{},e=>errors.push(e));
  selection.addRange(range(root.childNodes[0]));
  let p=clipboard("","<img src='x'>");events.paste(p.event);
  assert.equal(p.event.prevented,true);assert.deepEqual(p.calls,["text/plain"]);
  selection.addRange(range(el("div",[t("foreign")])));p=clipboard("text","<b>text</b>");events.paste(p.event);
  assert.equal(p.event.prevented,true);
  selection.addRange(range(root.childNodes[0]));events.compositionstart();p=clipboard("text","<b>text</b>");events.paste(p.event);
  assert.equal(p.event.prevented,true);assert.deepEqual(p.calls,[]);
  assert.equal(changes.length,0);assert.equal(errors.length,3);
  events.compositionend();assert.deepEqual(editor.read(),legacy);
});

test("bullet on a bold iPad-style line preserves marks and caret without native list command", () => {
  const {root,range,selection}=fakeEditor(), changes=[],errors=[];
  const value={version:1,blocks:[{type:"paragraph",spans:[span("This is a test",{bold:true})]}]};
  const editor=createEditor(root,value,v=>changes.push(v),()=>{},e=>errors.push(e));
  // WebKit may represent the line as a naked styled span followed by a BR.
  const text=t("This is a test");
  root.replaceChildren(el("span",[text],{fontWeight:"700"}),el("br"));
  const r=range(text);r.setStart(text,14);r.collapse(true);selection.addRange(r);
  root.ownerDocument.execCommand=()=>{throw Error("Native list command must not run");};
  assert.equal(editor.command("bullet"),true);
  assert.deepEqual(editor.read(),{version:1,blocks:[{type:"bullet",spans:value.blocks[0].spans}]});
  assert.equal(selection.anchorNode.textContent,"This is a test");
  assert.equal(selection.getRangeAt(0).startOffset,14);
  assert.equal(editor.command("numbered"),true);
  assert.equal(editor.read().version,2);
  assert.equal(editor.command("numbered"),true);
  assert.deepEqual(editor.read(),{...value,version:2});
  assert.equal(changes.length,3);assert.equal(errors.at(-1),"");
});

test("multi-line list selection retains all marks, blank lines and adjacent text",()=>{
  const {root,range,selection}=fakeEditor(), changes=[];
  const value={version:2,blocks:[block("paragraph","Before"),{type:"paragraph",align:"center",spans:[span("Mixed ",{bold:true}),span("marks",{italic:true,underline:true,highlight:true,size:"extra-large"})]},block("paragraph",""),block("paragraph","Last"),block("paragraph","After")]};
  const editor=createEditor(root,value,v=>changes.push(v));
  const first=root.childNodes[1].childNodes[0].childNodes[0], last=root.childNodes[3].childNodes[0];
  const r=range(first,last);r.setStart(first,1);r.setEnd(last,2);selection.addRange(r);
  assert.equal(editor.command("bullet"),true);
  const expected={...value,blocks:value.blocks.map((b,i)=>i>=1&&i<=3?{...b,type:"bullet"}:b)};
  assert.deepEqual(editor.read(),expected);
  assert.equal(selection.getRangeAt(0).startOffset,1);
  assert.equal(selection.getRangeAt(0).endOffset,2);
  assert.equal(editor.command("bullet"),true);
  assert.deepEqual(editor.read(),value);
  assert.equal(changes.length,2);
});

test("empty line and second line after Safari BR get their own list caret",()=>{
  const {root,range,selection}=fakeEditor(),changes=[];
  const editor=createEditor(root,blank,v=>changes.push(v));
  selection.addRange(range(root.childNodes[0]));
  assert.equal(editor.command("bullet"),true);
  assert.equal(selection.anchorNode.nodeName,"LI");
  assert.deepEqual(editor.read(),{version:1,blocks:[block("bullet","")]});
  const first=t("First"), second=t("Second");
  root.replaceChildren(el("div",[first,el("br"),second]));
  const r=range(second);r.setStart(second,0);r.collapse(true);selection.addRange(r);
  assert.equal(editor.command("bullet"),true);
  assert.deepEqual(editor.read(),{version:1,blocks:[block("paragraph","First"),block("bullet","Second")]});
  assert.equal(selection.anchorNode.textContent,"Second");assert.equal(selection.getRangeAt(0).startOffset,0);
});

test("nested list changes preserve hierarchy and reject orphaning an unselected child",()=>{
  const {root,range,selection}=fakeEditor(),changes=[],errors=[];
  const value={version:2,blocks:[block("bullet","Parent"),{type:"bullet",depth:1,spans:[span("Child",{bold:true})]},block("bullet","Sibling")]};
  const editor=createEditor(root,value,v=>changes.push(v),()=>{},e=>errors.push(e));
  const parent=root.childNodes[0].childNodes[0],child=parent.childNodes[1].childNodes[0].childNodes[0].childNodes[0];
  selection.addRange(range(parent.childNodes[0]));
  assert.equal(editor.command("bullet"),false);assert.match(errors.at(-1),/nested list items/);
  assert.deepEqual(editor.read(),value);assert.equal(changes.length,0);
  const r=range(child);r.setStart(child,3);r.collapse(true);selection.addRange(r);
  assert.equal(editor.command("numbered"),true);
  assert.deepEqual(editor.read(),{...value,blocks:[value.blocks[0],{...value.blocks[1],type:"numbered"},value.blocks[2]]});
  assert.equal(selection.anchorNode.textContent,"Child");assert.equal(selection.getRangeAt(0).startOffset,3);
});

test("select-all element boundaries format all lines including the last nested item",()=>{
  const {root,range,selection}=fakeEditor();
  const value={version:2,blocks:[block("paragraph","First"),block("bullet","Parent"),block("bullet","Child",{depth:1})]};
  const editor=createEditor(root,value,()=>{});
  const r=range(root);r.setEnd(root,root.childNodes.length);selection.addRange(r);
  assert.equal(editor.command("numbered"),true);
  assert.deepEqual(editor.read(),{...value,blocks:value.blocks.map(b=>({...b,type:"numbered"}))});
  assert.equal(selection.getRangeAt(0).endContainer.textContent,"Child");
  assert.equal(selection.getRangeAt(0).endOffset,5);
});
