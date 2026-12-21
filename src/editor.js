import { documentFromBlocks, documentText, emptyParagraph, sameMarks, isListBlock } from "./note-model.js";
import { renderDocument } from "./document-render.js";

export const FORMAT_COMMANDS = Object.freeze({
  bold: ["bold"], italic: ["italic"], underline: ["underline"],
  paragraph: ["formatBlock", "div"], heading: ["formatBlock", "h2"], subheading: ["formatBlock", "h3"],
  bullet: ["insertUnorderedList"], numbered: ["insertOrderedList"],
  indent: ["indent"], outdent: ["outdent"],
  left: ["justifyLeft"], center: ["justifyCenter"], right: ["justifyRight"],
  small: ["fontSize", "2"], normal: ["fontSize", "3"], large: ["fontSize", "4"], "extra-large": ["fontSize", "5"],
});

export function createEditor(host, initialDocument, onChange, onReadError = () => {}, onFormatError = () => {}) {
  const doc = host.ownerDocument;
  let version = initialDocument.version;
  host.replaceChildren(...renderDocument(initialDocument, doc));
  let savedRange = null;
  let composing = false;
  let formatting = false;
  const inside = node => Boolean(node && host.contains(node));
  const rememberSelection = () => {
    const selection = doc.getSelection();
    if (selection?.rangeCount && inside(selection.anchorNode) && inside(selection.focusNode)) {
      savedRange = selection.getRangeAt(0).cloneRange();
    }
  };
  const read = () => readDocument(host, version);
  const emitChange = () => {
    if (composing || formatting) return;
    rememberSelection();
    try { const model = read(); version = model.version; onChange(model); }
    catch (error) { onReadError(error); }
  };
  const startComposition = () => { composing = true; };
  const endComposition = () => { composing = false; emitChange(); };
  // Never allow the browser to insert clipboard HTML into this editor.
  // Keep native insertion (including its undo history) and the normal validated save path.
  const pastePlainText = event => {
    event.preventDefault();
    if (composing) { onFormatError("Finish the current text entry before pasting."); return; }
    let text;
    try { text = event.clipboardData?.getData("text/plain"); }
    catch { onFormatError("Could not read the clipboard. Copy text and try again."); return; }
    if (!text) { onFormatError("No plain text was available to paste. Copy text and try again."); return; }
    text = text.replace(/\r\n?/g, "\n");
    const selection = doc.getSelection();
    if (!selection?.rangeCount || !inside(selection.anchorNode) || !inside(selection.focusNode)) {
      onFormatError("Tap the note body or select text before pasting.");
      return;
    }
    const range = selection.getRangeAt(0);
    if (!inside(range.startContainer) || !inside(range.endContainer)) {
      onFormatError("Paste only inside the note body.");
      return;
    }
    let before, originalText, snapshot, originalStyle, bookmark, expected;
    try {
      before = read();
      originalText = host.textContent;
      const [start, end] = textBookmark(host, range);
      expected = originalText.slice(0, start) + text + originalText.slice(end);
      snapshot = [...host.childNodes].map(node => node.cloneNode(true));
      originalStyle = host.style.cssText;
      bookmark = rangeBookmark(host, range);
    } catch {
      onFormatError("Resolve the current unsaved text before pasting.");
      return;
    }
    // Browser insertText can express line breaks as blocks and use nonbreaking
    // spaces for visible spaces. Verify the complete surrounding text and the
    // pasted line sequence, not browser-specific DOM or clipboard markup.
    const visible = value => value.replace(/\u00a0/g, " ");
    const flat = value => visible(value).replace(/\n/g, "");
    const validate = () => {
      const after = read();
      if (flat(host.textContent) !== flat(expected) || !visible(documentText(after)).includes(visible(text))) {
        throw new Error("This paste would omit or change text.");
      }
      return after;
    };
    const reset = () => {
      host.replaceChildren(...snapshot.map(node => node.cloneNode(true)));
      host.style.cssText = originalStyle;
      const restored = restoreBookmark(host, bookmark);
      if (!restored) throw new Error("Could not restore the paste selection.");
      selection.removeAllRanges(); selection.addRange(restored);
      savedRange = restored;
      return restored;
    };
    formatting = true;
    try {
      let after;
      try {
        if (!doc.execCommand("insertText", false, text)) throw new Error("Native paste not available.");
        after = validate();
      } catch {
        // Native insertion can fail or normalize whitespace on certain browsers.
        // Restore the original DOM before a text-node-only fallback. A blank note
        // gets real paragraph blocks so the pasted agenda remains easy to format.
        const restored = reset();
        if (documentText(before) === "" && originalText === "") {
          const plain = documentFromBlocks(text.split("\n").map(line => ({
            type: "paragraph", spans: [{ text: line, bold: false }]
          })), before.version);
          host.replaceChildren(...renderDocument(plain, doc));
          const tail = doc.createRange();
          tail.selectNodeContents(host); tail.collapse(false);
          selection.removeAllRanges(); selection.addRange(tail);
        } else {
          restored.deleteContents();
          const node = doc.createTextNode(text);
          restored.insertNode(node);
          restored.setStartAfter(node); restored.collapse(true);
          selection.removeAllRanges(); selection.addRange(restored);
        }
        after = validate();
      }
      version = after.version;
      rememberSelection();
      onFormatError("");
      onChange(after);
    } catch (error) {
      try { reset(); } catch { /* Original DOM was restored even if selection failed. */ }
      onFormatError((error?.message || "Plain-text paste failed.") + " Previous text and formatting retained.");
    } finally { formatting = false; }
  };
  host.addEventListener("paste", pastePlainText);
  host.addEventListener("input", emitChange);
  host.addEventListener("compositionstart", startComposition);
  host.addEventListener("compositionend", endComposition);
  doc.addEventListener("selectionchange", rememberSelection);

  function command(name) {
    if (composing) { onFormatError("Finish the current text entry before formatting."); return false; }
    rememberSelection();
    if (!savedRange || !inside(savedRange.startContainer) || !inside(savedRange.endContainer)) {
      onFormatError("Tap the note body or select text first.");
      return false;
    }
    // The toolbar may have taken focus on iPad; restore only a range owned by this editor.
    if (doc.activeElement !== host) host.focus({ preventScroll: true });
    const selection = doc.getSelection();
    const activeRange = selection.rangeCount ? selection.getRangeAt(0) : null;
    if (!activeRange || !sameRange(activeRange, savedRange)) {
      selection.removeAllRanges();
      selection.addRange(savedRange);
    }
    const listItem = node => (node.nodeType === 1 ? node : node.parentElement)?.closest("li");
    if (["indent", "outdent"].includes(name)) {
      const first = listItem(savedRange.startContainer);
      const last = listItem(savedRange.endContainer);
      if (!first || !last || first.parentElement !== last.parentElement) {
        onFormatError("Select items in the same list to indent or outdent.");
        return false;
      }
      if (name === "indent" && !first.previousElementSibling) {
        onFormatError("Indent a list item beneath a preceding item.");
        return false;
      }
    }
    if (["heading", "subheading", "paragraph"].includes(name)
      && (listItem(savedRange.startContainer) || listItem(savedRange.endContainer))) {
      onFormatError("Turn off the list before changing its paragraph style.");
      return false;
    }
    // Keep a transient DOM checkpoint for this formatting action only. It is
    // never saved as HTML. If a browser command loses text or makes unsupported
    // structure, roll it back before notifying autosave.
    let before;
    const sources = [];
    const modelList = name === "bullet" || name === "numbered";
    try { before = modelList ? readDocument(host, version, sources) : read(); }
    catch { onFormatError("Resolve the current unsaved text before formatting."); return false; }
    const originalText = host.textContent;
    const snapshot = [...host.childNodes].map(node => node.cloneNode(true));
    const originalStyle = host.style.cssText;
    const bookmark = rangeBookmark(host, savedRange);
    // List toggles operate on validated blocks, not WebKit's native list command:
    // Safari may insert unexpected wrappers and strip bold when creating a list.
    let planned, positions;
    if (modelList) {
      try {
        positions = listSelection(host, savedRange, sources);
        planned = toggleListBlocks(before, positions[0].index, positions[1].index, name);
      } catch (error) {
        onFormatError(error.message + " Previous text and formatting retained.");
        return false;
      }
    }
    formatting = true;
    try {
      if (modelList) {
        const blockNodes = [];
        host.replaceChildren(...renderDocument(planned, doc, { blockNodes }));
        host.style.textAlign = "";
        savedRange = restoreListSelection(doc, blockNodes, positions);
        selection.removeAllRanges(); selection.addRange(savedRange);
        const after = readDocument(host, planned.version);
        if (JSON.stringify(after) !== JSON.stringify(planned) || host.textContent.replace(/\n/g, "") !== originalText.replace(/\n/g, "")) {
          throw new Error("Unable to retain all original text and formatting.");
        }
        version = after.version;
        rememberSelection();
        onFormatError("");
        onChange(after);
        return true;
      }
      let applied;
      if (name === "highlight") {
        const query = name => { try { return doc.queryCommandValue(name); } catch { return ""; } };
        const current = query("hiliteColor") || query("backColor");
        const color = isYellow(current) ? "transparent" : "yellow";
        try { applied = doc.execCommand("hiliteColor", false, color); } catch { applied = false; }
        if (!applied) applied = doc.execCommand("backColor", false, color);
      } else {
        const args = FORMAT_COMMANDS[name];
        if (!args) return false;
        applied = doc.execCommand(args[0], false, args[1]);
      }
      if (!applied) throw new Error("This formatting action was not applied.");
      if (host.textContent !== originalText) throw new Error("Formatting would change existing text.");
      let after = read();
      const corrected = preserveStructuralMarks(before, after, name);
      if (JSON.stringify(corrected) !== JSON.stringify(after)) {
        // A native structural command may strip unrelated inline marks. Restore
        // them from the pre-command model, not the mutated native DOM.
        const position = selection.rangeCount ? textBookmark(host, selection.getRangeAt(0)) : null;
        host.replaceChildren(...renderDocument(corrected, doc));
        host.style.cssText = originalStyle;
        savedRange = position ? restoreTextBookmark(host, position) : null;
        if (savedRange) { selection.removeAllRanges(); selection.addRange(savedRange); }
        after = readDocument(host, corrected.version);
        if (JSON.stringify(after) !== JSON.stringify(corrected)) throw new Error("Unable to retain all original formatting.");
      }
      if (["indent", "outdent"].includes(name) && JSON.stringify(before.blocks) === JSON.stringify(after.blocks)) throw new Error("List indentation did not change.");
      version = after.version;
      rememberSelection();
      onFormatError("");
      if (JSON.stringify(before) !== JSON.stringify(after)) onChange(after);
      return true;
    } catch (error) {
      host.replaceChildren(...snapshot);
      host.style.cssText = originalStyle;
      savedRange = restoreBookmark(host, bookmark);
      if (savedRange) { selection.removeAllRanges(); selection.addRange(savedRange); }
      onFormatError(error.message + " Previous text and formatting retained.");
      return false;
    } finally { formatting = false; }
  }

  return {
    command, rememberSelection,
    forgetSelection: () => { savedRange = null; },
    toggleBold: () => command("bold"),
    toggleBullet: () => command("bullet"),
    read: () => {
      if (composing) throw new Error("Text entry is still in progress. Finish typing before leaving.");
      return read();
    },
    destroy: () => {
      host.removeEventListener("paste", pastePlainText);
      host.removeEventListener("input", emitChange);
      host.removeEventListener("compositionstart", startComposition);
      host.removeEventListener("compositionend", endComposition);
      doc.removeEventListener("selectionchange", rememberSelection);
    },
  };
}

function sameRange(a, b) {
  return a.startContainer === b.startContainer && a.startOffset === b.startOffset
    && a.endContainer === b.endContainer && a.endOffset === b.endOffset;
}

// Convert only selected blocks. Existing spans, alignment and unrelated depth
// remain identical. Refuse an orphaned nested item instead of silently moving it.
export function toggleListBlocks(before, start, end, type) {
  if (!["bullet", "numbered"].includes(type) || start < 0 || end < start || end >= before.blocks.length) {
    throw new Error("Tap the note body or select text first.");
  }
  const remove = before.blocks.slice(start, end + 1).every(block => block.type === type);
  const blocks = before.blocks.map((block, index) => {
    if (index < start || index > end) return block;
    const result = { ...block, type: remove ? "paragraph" : type };
    if (remove || !isListBlock(block)) delete result.depth;
    return result;
  });
  try { return documentFromBlocks(blocks, before.version); }
  catch { throw new Error("Select the nested list items too, or outdent them before removing the list."); }
}

function listSelection(host, range, sources) {
  const collapsed = range.startContainer === range.endContainer && range.startOffset === range.endOffset;
  const offsets = textBookmark(host, range);
  const contains = (ancestor, node) => {
    for (; node; node = node.parentNode) if (node === ancestor) return true;
    return false;
  };
  function locate(node, offset, isEnd, absolute) {
    // Element-boundary selections (including Select All) refer to the adjacent
    // child, whereas text-node selections identify the exact line.
    let target = node;
    const preferLast = isEnd || (node.nodeType !== 3 && offset === node.childNodes.length);
    if (node.nodeType !== 3 && node.childNodes.length) {
      target = node.childNodes[preferLast && offset > 0 ? offset - 1 : Math.min(offset, node.childNodes.length - 1)];
    }
    const matches = sources.map((nodes, index) => ({ nodes, index }))
      .filter(({nodes}) => nodes.some(source => contains(source, target)));
    let match = matches.at(-1); // nested LI beats its containing LI
    if (!match || (isList(target) && !collapsed)) {
      const descendants = sources.map((nodes,index) => ({nodes,index}))
        .filter(({nodes}) => nodes.some(source => contains(target, source)));
      match = (preferLast ? descendants.at(-1) : descendants[0]) || match;
    }
    if (!match) throw new Error("Could not identify the selected line.");
    const first = match.nodes[0];
    const prefix = host.ownerDocument.createRange();
    prefix.selectNodeContents(host);
    prefix.setEnd(first, 0);
    return { index: match.index, offset: Math.max(0, absolute - prefix.toString().length) };
  }
  const start = locate(range.startContainer, range.startOffset, false, offsets[0]);
  const end = collapsed ? start : locate(range.endContainer, range.endOffset, true, offsets[1]);
  return [start, end];
}

function restoreListSelection(doc, blockNodes, positions) {
  function point({ index, offset }) {
    const block = blockNodes[index];
    const nodes = [];
    function visit(node) {
      if (isList(node)) return; // descendant list items belong to other blocks
      if (node.nodeType === 3) nodes.push(node);
      else for (const child of node.childNodes) visit(child);
    }
    visit(block);
    for (const node of nodes) {
      if (offset <= node.textContent.length) return [node, offset];
      offset -= node.textContent.length;
    }
    return nodes.length ? [nodes.at(-1), nodes.at(-1).textContent.length] : [block, 0];
  }
  const range = doc.createRange();
  range.setStart(...point(positions[0]));
  range.setEnd(...point(positions[1]));
  return range;
}

const STRUCTURAL_COMMANDS = new Set(["paragraph","heading","subheading","bullet","numbered","indent","outdent","left","center","right"]);
const blockText = block => block.spans.map(span => span.text).join("");
// Structural formatting is not permission to modify unrelated inline marks.
// If the block boundaries are unchanged, carry over the exact validated spans.
export function preserveStructuralMarks(before, after, command) {
  if (!STRUCTURAL_COMMANDS.has(command)) return after;
  const aligned = before.blocks.length === after.blocks.length && before.blocks.every((block,i) => blockText(block) === blockText(after.blocks[i]));
  if (!aligned) {
    const flatten = model => { const spans = []; for (const block of model.blocks) for (const span of block.spans) appendSpan(spans, span.text.replace(/\n/g, ""), span); return spans; };
    if (JSON.stringify(flatten(before)) !== JSON.stringify(flatten(after))) throw new Error("This action would change unrelated text formatting.");
    return after;
  }
  const blocks = after.blocks.map((block,i) => {
    const result = { ...block, spans: before.blocks[i].spans };
    if (["indent","outdent","bullet","numbered"].includes(command)) {
      delete result.align;
      if (before.blocks[i].align) result.align = before.blocks[i].align;
    }
    return result;
  });
  return documentFromBlocks(blocks, after.version);
}
function textBookmark(host, range) {
  function offset(node,index) {
    const prefix = host.ownerDocument.createRange();
    prefix.selectNodeContents(host); prefix.setEnd(node,index);
    return prefix.toString().length;
  }
  return [offset(range.startContainer,range.startOffset),offset(range.endContainer,range.endOffset)];
}
function restoreTextBookmark(host,[start,end]) {
  const doc=host.ownerDocument, walker=doc.createTreeWalker(host,4);
  const nodes=[]; let node;
  while ((node=walker.nextNode())) nodes.push(node);
  function point(offset) {
    for (const node of nodes) {
      if (offset <= node.textContent.length) return [node,offset];
      offset-=node.textContent.length;
    }
    return [host,host.childNodes.length];
  }
  const range=doc.createRange();
  range.setStart(...point(start)); range.setEnd(...point(end));
  return range;
}

// DOM paths are used only for rollback of one failed command, not persistence.
function rangeBookmark(host, range) {
  function path(node) {
    const indexes = [];
    while (node !== host) {
      indexes.unshift([...node.parentNode.childNodes].indexOf(node));
      node = node.parentNode;
    }
    return indexes;
  }
  return [path(range.startContainer), range.startOffset, path(range.endContainer), range.endOffset];
}
function restoreBookmark(host, [first, start, last, end]) {
  try {
    const resolve = path => path.reduce((node, index) => node.childNodes[index], host);
    const range = host.ownerDocument.createRange();
    range.setStart(resolve(first), start); range.setEnd(resolve(last), end);
    return range;
  } catch { return null; }
}

const BLOCKS = new Set(["DIV", "P", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE", "UL", "OL", "LI"]);
const isList = node => node.nodeName === "UL" || node.nodeName === "OL";
const isBlock = node => BLOCKS.has(node.nodeName);
const hasBlock = node => Boolean(node.childNodes && [...node.childNodes].some(n => isBlock(n) || hasBlock(n)));
const headingType = node => /^(H1|H2)$/.test(node.nodeName) ? "heading" : /^H[3-6]$/.test(node.nodeName) ? "subheading" : null;
const attr = (node, key) => node.getAttribute?.(key) ?? null;
const colorText = value => String(value ?? "").toLowerCase().replace(/\s/g, "");
function isYellow(value) { return ["yellow", "#ffff00", "#ff0", "rgb(255,255,0)", "rgba(255,255,0,1)"].includes(colorText(value)); }

// Native WebKit/Chromium may generate semantic tags, inline CSS or legacy font tags.
function fontSize(node) {
  const font = node.nodeName === "FONT" ? attr(node, "size") : null;
  const size = String(node.style?.fontSize || font || "").toLowerCase();
  const mapping = { "1":"small", "2":"small", "3":"normal", "4":"large", "5":"extra-large", "6":"extra-large", "7":"extra-large",
    "xx-small":"small", "x-small":"small", small:"small", medium:"normal", large:"large", "x-large":"extra-large", "xx-large":"extra-large",
    "smaller":"small", "larger":"large" };
  if (mapping[size]) return mapping[size];
  const match = size.match(/^([\d.]+)(px|pt|em|rem|%)$/);
  if (!match) return null;
  let n = Number(match[1]);
  if (match[2] === "pt") n *= 4/3;
  else if (match[2] === "em" || match[2] === "rem") n *= 16;
  else if (match[2] === "%") n *= 0.16;
  return n <= 14 ? "small" : n <= 17 ? "normal" : n <= 21 ? "large" : "extra-large";
}
function marksFor(node, inherited) {
  const marks = { ...inherited };
  const style = node.style ?? {};
  if (["B", "STRONG"].includes(node.nodeName)) marks.bold = true;
  if (style.fontWeight) marks.bold = style.fontWeight === "bold" || style.fontWeight === "bolder" || Number.parseInt(style.fontWeight, 10) >= 600;
  if (["EM", "I"].includes(node.nodeName)) marks.italic = true;
  if (style.fontStyle) marks.italic = /italic|oblique/.test(style.fontStyle);
  if (node.nodeName === "U") marks.underline = true;
  const decoration = style.textDecorationLine || style.textDecoration;
  if (decoration) marks.underline = decoration.includes("underline");
  if (node.nodeName === "MARK") marks.highlight = true;
  if (style.backgroundColor) marks.highlight = isYellow(style.backgroundColor);
  const size = fontSize(node);
  if (size) marks.size = size;
  return marks;
}
function alignment(node, inherited) {
  const value = node.style?.textAlign || attr(node, "align");
  return ["left", "center", "right"].includes(value) ? value : inherited;
}
function appendSpan(spans, text, marks) {
  if (!text) return;
  const span = { text, bold: Boolean(marks.bold) };
  for (const key of ["italic", "underline", "highlight"]) if (marks[key]) span[key] = true;
  if (marks.size && marks.size !== "normal") span.size = marks.size;
  const last = spans.at(-1);
  if (last && sameMarks(last, span)) last.text += text;
  else spans.push(span);
}
function makeBlock(type, spans, align, depth = 0) {
  const block = { type, spans: spans.length ? spans : emptyParagraph().spans };
  if (align && align !== "left") block.align = align;
  if (depth) block.depth = depth;
  return block;
}

export function readDocument(host, previousVersion = 1, sources = []) {
  const blocks = [];
  extractContainer(host, blocks, "paragraph", { bold: false }, alignment(host, "left"), sources);
  const model = documentFromBlocks(blocks.length ? blocks : [emptyParagraph()], previousVersion);
  // Compare exact character order and whitespace other than inserted structural line breaks.
  // A mismatch rejects the conversion; never overwrite the last good note.
  const plain = model.blocks.flatMap(b => b.spans.map(s => s.text)).join("");
  if ((host.textContent ?? "").replace(/\n/g, "") !== plain.replace(/\n/g, "")) {
    throw new Error("Editor conversion was stopped because it could omit or reorder visible text.");
  }
  return model;
}
function extractContainer(container, blocks, type, marks, align, sources) {
  const start = blocks.length;
  let spans = [], nodes = [];
  const flush = (force = false) => {
    if (spans.length || force) {
      blocks.push(makeBlock(type, spans, align));
      sources.push(nodes.length ? nodes : [container]);
    }
    spans = []; nodes = [];
  };
  for (const child of container.childNodes ?? []) {
    if (child.nodeName === "BR") { nodes.push(child); flush(true); continue; }
    if (isBlock(child) || hasBlock(child)) {
      flush();
      const nextMarks = marksFor(child, marks), nextAlign = alignment(child, align);
      if (isList(child)) extractList(child, blocks, nextMarks, nextAlign, 0, sources);
      else if (child.nodeName === "LI") extractItem(child, blocks, "bullet", nextMarks, nextAlign, 0, sources);
      else extractContainer(child, blocks, headingType(child) || type, nextMarks, nextAlign, sources);
    } else { nodes.push(child); collectInline(child, spans, marks); }
  }
  flush();
  if (blocks.length === start) { blocks.push(makeBlock(type, [], align)); sources.push([container]); }
}
function collectInline(node, spans, inherited) {
  if (node.nodeType === 3) { appendSpan(spans, node.textContent ?? "", inherited); return; }
  if (node.nodeName === "BR") { appendSpan(spans, "\n", inherited); return; }
  if (isList(node)) return;
  const marks = marksFor(node, inherited);
  for (const child of node.childNodes ?? []) collectInline(child, spans, marks);
}
function extractList(list, blocks, marks, align, depth, sources) {
  const type = list.nodeName === "OL" ? "numbered" : "bullet";
  function visit(container, inherited, inheritedAlign) {
    for (const child of container.childNodes ?? []) {
      const next = marksFor(child, inherited), nextAlign = alignment(child, inheritedAlign);
      if (child.nodeName === "LI") extractItem(child, blocks, type, next, nextAlign, depth, sources);
      else if (isList(child)) extractList(child, blocks, next, nextAlign, depth + 1, sources);
      else if (child.childNodes?.length) visit(child, next, nextAlign);
    }
  }
  visit(list, marks, align);
}
function extractItem(item, blocks, type, marks, align, depth, sources) {
  const nested = [];
  const spans = [];
  let itemAlign = align;
  function walk(node, inherited, currentAlign) {
    if (isList(node)) { nested.push([node, inherited, currentAlign]); return; }
    if (node.nodeType === 3) {
      if (!spans.length && node.textContent) itemAlign = currentAlign;
      appendSpan(spans, node.textContent ?? "", inherited);
      return;
    }
    if (node.nodeName === "BR") {
      // Placeholder BR at the end of an empty item is not content.
      const following = [...(node.parentNode?.childNodes ?? [])].slice([...(node.parentNode?.childNodes ?? [])].indexOf(node) + 1);
      if (spans.length || following.some(child => !isList(child) && child.textContent)) appendSpan(spans, "\n", inherited);
      return;
    }
    const next = marksFor(node, inherited), nextAlign = alignment(node, currentAlign);
    if (isBlock(node) && spans.length && !spans.at(-1).text.endsWith("\n") && node.textContent && !hasBlock(node)) appendSpan(spans, "\n", inherited);
    for (const child of node.childNodes ?? []) walk(child, next, nextAlign);
  }
  for (const child of item.childNodes ?? []) walk(child, marks, align);
  blocks.push(makeBlock(type, spans, itemAlign, depth));
  sources.push([item]);
  for (const [list, inherited, listAlign] of nested) extractList(list, blocks, marksFor(list, inherited), alignment(list, listAlign), depth + 1, sources);
}
