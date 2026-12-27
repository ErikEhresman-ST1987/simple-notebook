// Local compatibility PDF: raster pages use the browser's own font rendering.
// No third-party library, network, storage access, or native print dialog.
import { normalizeDocument, isListBlock } from "./note-model.js";

const WIDTH = 612, HEIGHT = 792, MARGIN = 50.4, SCALE = 2.5;
const SIZE = { small: .85, normal: 1, large: 1.18, "extra-large": 1.42 };
const FONT = 'Georgia, "Times New Roman", "Liberation Serif", "Apple Color Emoji", "Noto Color Emoji", "Hiragino Mincho ProN", "Noto Serif CJK JP", "Noto Sans CJK JP", serif';
const graphemes = value => typeof Intl.Segmenter === "function"
  ? Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(value), part => part.segment)
  : Array.from(value);

// Plan complete lines first. Each fragment retains its original marks and
// visible whitespace; only tab expansion and visual line wrapping are applied.
export function layoutPdf(note, measure) {
  const document = normalizeDocument(note.document);
  const pages = [[]];
  let y = MARGIN;
  const nextPage = () => {
    if (pages.length >= 100) throw new Error("This note exceeds the 100-page local PDF limit. Use native printing instead.");
    pages.push([]); y = MARGIN;
  };
  const counters = [];
  const blocks = document.blocks.slice();
  if (note.title.trim()) blocks.unshift({ type: "title", spans: [{ text: note.title.trim(), bold: true }] });
  for (const block of blocks) {
    const list = isListBlock(block), depth = block.depth || 0;
    let marker = "";
    if (list) {
      counters.length = depth + 1;
      const prior = counters[depth];
      const count = prior?.type === block.type ? prior.count + 1 : 1;
      counters[depth] = { type: block.type, count };
      marker = block.type === "numbered" ? count + "." : ["•", "◦", "▪"][depth % 3];
    } else counters.length = 0;
    const base = block.type === "title" ? 24 : block.type === "heading" ? 17.04 : block.type === "subheading" ? 14.28 : 12;
    const leading = block.type === "title" ? 1.2 : block.type === "heading" ? 1.3 : block.type === "subheading" ? 1.4 : 1.55;
    const left = MARGIN + (list ? (depth + 1) * 20.16 : 0);
    const available = WIDTH - MARGIN - left;
    let line = [], width = 0, first = true;
    function finishLine() {
      const largest = line.reduce((largest, run) => Math.max(largest, run.size), base);
      const height = largest * leading;
      if (y + height > HEIGHT - MARGIN) nextPage();
      const offset = block.align === "right" ? available - width : block.align === "center" ? (available - width) / 2 : 0;
      pages.at(-1).push({ x: left + Math.max(0, offset), y: y + largest, height, fragments: line, marker: first ? marker : "", markerX: left - 4, base });
      y += height; line = []; width = 0; first = false;
    }
    function append(text, style, w) {
      line.push({ ...style, text, width: w }); width += w;
    }
    for (const span of block.spans) {
      const size = base * (SIZE[span.size] || 1);
      const bold = span.bold || ["title", "heading", "subheading"].includes(block.type);
      const style = { size, font: (span.italic ? "italic " : "") + (bold ? "bold " : "") + size + "px " + FONT, underline: !!span.underline, highlight: !!span.highlight };
      const tokens = span.text.replace(/\r\n?/g, "\n").replace(/\t/g, "    ").match(/\n|[^\S\n]+|\S+/gu) || [];
      for (const token of tokens) {
        if (token === "\n") { finishLine(); continue; }
        const w = measure(token, style.font);
        if (w <= available) {
          if (width + w > available && line.length) finishLine();
          append(token, style, w);
        } else {
          // Split oversized words without splitting surrogate pairs or grapheme clusters.
          let part = "";
          for (const glyph of graphemes(token)) {
            const candidate = part + glyph;
            if (width + measure(candidate, style.font) > available && (part || line.length)) {
              if (part) append(part, style, measure(part, style.font));
              finishLine(); part = glyph;
            } else part = candidate;
          }
          if (part) append(part, style, measure(part, style.font));
        }
      }
    }
    finishLine();
    y += block.type === "title" ? 25.2 : block.type === "heading" || block.type === "subheading" ? base * .45 : list ? 4.32 : 8.64;
  }
  return pages;
}

export function createPdfFile(note, createCanvas = () => document.createElement("canvas")) {
  const canvas = createCanvas();
  canvas.width = WIDTH * SCALE; canvas.height = HEIGHT * SCALE;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Local PDF rendering is unavailable.");
  try {
    const layout = layoutPdf(note, (text, font) => { context.font = font; return context.measureText(text).width; });
    const images = [];
    for (const page of layout) {
      context.setTransform(SCALE, 0, 0, SCALE, 0, 0);
      context.fillStyle = "#fff"; context.fillRect(0, 0, WIDTH, HEIGHT);
      context.textBaseline = "alphabetic";
      for (const line of page) {
        if (line.marker) {
          context.font = line.base + "px " + FONT;
          context.fillStyle = "#111"; context.textAlign = "right";
          context.fillText(line.marker, line.markerX, line.y);
        }
        context.textAlign = "left";
        let x = line.x;
        for (const run of line.fragments) {
          context.font = run.font;
          if (run.highlight) {
            context.fillStyle = "#ffff00";
            context.fillRect(x, line.y - run.size, run.width, run.size * 1.22);
          }
          context.fillStyle = "#111";
          context.fillText(run.text, x, line.y);
          if (run.underline) context.fillRect(x, line.y + run.size * .09, run.width, Math.max(.6, run.size * .055));
          x += run.width;
        }
      }
      const url = canvas.toDataURL("image/jpeg", .93);
      if (!url.startsWith("data:image/jpeg;base64,")) throw new Error("The browser could not render a PDF page.");
      const bytes = Uint8Array.from(atob(url.split(",")[1]), c => c.charCodeAt(0));
      if (bytes.length < 4 || bytes[0] !== 255 || bytes[1] !== 216) throw new Error("The browser returned an invalid PDF page image.");
      images.push(bytes);
    }
    return new Blob(encodePdf(images, canvas.width, canvas.height), { type: "application/pdf" });
  } finally {
    // Release the large backing store even if rendering fails.
    canvas.width = canvas.height = 1;
  }
}

// PDF 1.4 with one JPEG image per page. Offsets are byte counts, not JS
// character counts. Only fixed PDF syntax and JPEG bytes enter the file.
export function encodePdf(images, pixelWidth, pixelHeight) {
  if (!images.length) throw new Error("No PDF pages were produced.");
  const encoder = new TextEncoder(), parts = [], offsets = [0];
  let position = 0;
  const push = value => { const bytes = typeof value === "string" ? encoder.encode(value) : value; parts.push(bytes); position += bytes.length; };
  const object = (id, ...body) => {
    offsets[id] = position; push(id + " 0 obj\n"); body.forEach(push); push("\nendobj\n");
  };
  push("%PDF-1.4\n"); push(Uint8Array.of(37, 226, 227, 207, 211, 10));
  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  object(2, "<< /Type /Pages /Count " + images.length + " /Kids [" + images.map((_, i) => (3 + i * 3) + " 0 R").join(" ") + "] >>");
  images.forEach((image, i) => {
    const page = 3 + i * 3, stream = page + 1, imageId = page + 2;
    object(page, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im0 " + imageId + " 0 R >> >> /Contents " + stream + " 0 R >>");
    const commands = "q\n612 0 0 792 0 0 cm\n/Im0 Do\nQ\n";
    object(stream, "<< /Length " + encoder.encode(commands).length + " >>\nstream\n", commands, "endstream");
    object(imageId, "<< /Type /XObject /Subtype /Image /Width " + pixelWidth + " /Height " + pixelHeight + " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " + image.length + " >>\nstream\n", image, "\nendstream");
  });
  const xref = position;
  push("xref\n0 " + offsets.length + "\n0000000000 65535 f \n");
  for (const offset of offsets.slice(1)) push(String(offset).padStart(10, "0") + " 00000 n \n");
  push("trailer\n<< /Size " + offsets.length + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n");
  return parts;
}

export function pdfFilename(title) {
  const name = title.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, "-").replace(/^[. ]+|[. ]+$/g, "").slice(0, 100);
  return (name || "Notebook note") + ".pdf";
}
