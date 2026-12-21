import { normalizeDocument, isListBlock } from "./note-model.js";

// Both the native editor and print view render the same validated blocks.
// The resulting DOM is presentation, not persisted HTML.
const FONT_SIZE = { small: "2", normal: "3", large: "4", "extra-large": "5" };
export function renderDocument(value, doc, { print = false, blockNodes = null } = {}) {
  const nodes = [];
  let stack = [];
  for (const block of normalizeDocument(value).blocks) {
    if (!isListBlock(block)) {
      stack = [];
      const node = doc.createElement(block.type === "heading" ? "h2" : block.type === "subheading" ? "h3" : print ? "p" : "div");
      fillBlock(doc, node, block);
      nodes.push(node);
      blockNodes?.push(node);
      continue;
    }
    const depth = block.depth ?? 0;
    stack.length = Math.min(stack.length, depth + 1);
    const tag = block.type === "numbered" ? "ol" : "ul";
    if (stack[depth]?.tag !== tag) {
      const list = doc.createElement(tag);
      if (depth === 0) nodes.push(list);
      else stack[depth - 1].item.append(list);
      stack[depth] = { list, tag };
    }
    const item = doc.createElement("li");
    fillBlock(doc, item, block);
    stack[depth].list.append(item);
    stack[depth].item = item;
    blockNodes?.push(item);
  }
  return nodes;
}

function fillBlock(doc, node, block) {
  if (block.align || node.nodeName === "LI") node.style.textAlign = block.align || "left";
  if (block.spans.every(span => !span.text)) { node.append(doc.createElement("br")); return; }
  for (const span of block.spans) {
    let content = doc.createTextNode(span.text);
    const wrap = (tag, setup) => {
      const outer = doc.createElement(tag);
      setup?.(outer);
      outer.append(content);
      content = outer;
    };
    if (span.bold) wrap("strong");
    if (span.italic) wrap("em");
    if (span.underline) wrap("u");
    if (span.highlight) wrap("span", el => { el.style.backgroundColor = "yellow"; });
    if (span.size && span.size !== "normal") wrap("font", el => el.setAttribute("size", FONT_SIZE[span.size]));
    node.append(content);
  }
}
