export const DOCUMENT_VERSION = 2;

export function emptyDocument() {
  return { version: 1, blocks: [emptyParagraph()] };
}

export function emptyParagraph() {
  return { type: "paragraph", spans: [{ text: "", bold: false }] };
}

export function createNote(now = new Date()) {
  const timestamp = now.toISOString();
  return { id: crypto.randomUUID(), title: "", document: emptyDocument(), createdAt: timestamp, updatedAt: timestamp };
}

export function normalizeDocument(value) {
  if (!isValidDocument(value)) throw new Error("Unsupported or invalid note document. Original data has been retained.");
  return { version: value.version, blocks: value.blocks.map((block) => {
    const result = { type: block.type, spans: normalizeSpans(block.spans) };
    if (block.align && block.align !== "left") result.align = block.align;
    if (block.depth) result.depth = block.depth;
    return result;
  }) };
}

export const TEXT_SIZES = ["small", "normal", "large", "extra-large"];
export const MAX_LIST_DEPTH = 8;
export function isListBlock(block) { return block.type === "bullet" || block.type === "numbered"; }

function normalizeSpans(spans) {
  const normalized = [];
  for (const span of spans) {
    const marks = { bold: span.bold };
    for (const mark of ["italic", "underline", "highlight"]) if (span[mark]) marks[mark] = true;
    if (span.size && span.size !== "normal") marks.size = span.size;
    const previous = normalized.at(-1);
    if (previous && sameMarks(previous, marks)) previous.text += span.text;
    else normalized.push({ text: span.text, ...marks });
  }
  return normalized;
}

export function sameMarks(a, b) {
  return ["bold", "italic", "underline", "highlight"].every(key => Boolean(a[key]) === Boolean(b[key]))
    && (a.size ?? "normal") === (b.size ?? "normal");
}

// Legacy-only edits can remain v1. Once a note uses v2, never demote it.
export function documentFromBlocks(blocks, previousVersion = 1) {
  const value = { version: previousVersion, blocks };
  if (previousVersion === 1 && !isValidDocument(value)) value.version = 2;
  return normalizeDocument(value);
}

export function documentText(document) {
  return normalizeDocument(document).blocks.map((block) => block.spans.map((span) => span.text).join("")).join("\n");
}

export function displayTitle(note) {
  const explicit = note.title?.trim();
  if (explicit) return explicit;
  return documentText(note.document).split("\n")[0].trim() || "Untitled Note";
}

export function previewText(note) {
  const lines = documentText(note.document).split("\n");
  return lines.slice(note.title?.trim() ? 0 : 1).join(" ").trim();
}

export function isValidStoredNote(note) {
  return Boolean(
    note &&
    typeof note.id === "string" && note.id.length > 0 &&
    typeof note.title === "string" &&
    isTimestamp(note.createdAt) &&
    isTimestamp(note.updatedAt) &&
    (note.deletedAt === undefined || isTimestamp(note.deletedAt)) &&
    isValidDocument(note.document)
  );
}

export function isValidDocument(document) {
  if (!document || ![1, DOCUMENT_VERSION].includes(document.version) ||
      !onlyKeys(document, ["version", "blocks"]) ||
      !Array.isArray(document.blocks) || !document.blocks.length) return false;
  let previousDepth = -1;
  for (const block of document.blocks) {
    if (!block || !Array.isArray(block.spans) || !block.spans.length) return false;
    const modern = document.version === 2;
    if (!(modern ? ["paragraph", "bullet", "numbered", "heading", "subheading"] : ["paragraph", "bullet"]).includes(block.type)) return false;
    if (!onlyKeys(block, modern ? ["type", "spans", "align", "depth"] : ["type", "spans"])) return false;
    if (block.align !== undefined && !["left", "center", "right"].includes(block.align)) return false;
    const depth = block.depth ?? 0;
    if (block.depth !== undefined && (!isListBlock(block) || !Number.isInteger(block.depth) || depth < 0 || depth > MAX_LIST_DEPTH)) return false;
    if (isListBlock(block)) {
      if (depth > previousDepth + 1) return false;
      previousDepth = depth;
    } else previousDepth = -1;
    for (const span of block.spans) {
      if (!span || typeof span.text !== "string" || typeof span.bold !== "boolean" ||
          !onlyKeys(span, modern ? ["text", "bold", "italic", "underline", "highlight", "size"] : ["text", "bold"])) return false;
      for (const key of ["italic", "underline", "highlight"]) if (span[key] !== undefined && typeof span[key] !== "boolean") return false;
      if (span.size !== undefined && !TEXT_SIZES.includes(span.size)) return false;
    }
  }
  return true;
}

function isTimestamp(value) {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function onlyKeys(value, keys) { return Object.keys(value).every((key) => keys.includes(key)); }
