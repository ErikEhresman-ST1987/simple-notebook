import { renderDocument } from "./document-render.js";
import { normalizeDocument } from "./note-model.js";
import { createPdfFile, pdfFilename } from "./pdf-file.js";

export function createPrintLayout(note) {
  const document = normalizeDocument(note.document);
  // Keep the legacy layout projection for compatibility; v2 retains complete blocks.
  if (document.version === 2) return { title: note.title.trim(), content: structuredClone(document.blocks) };
  const content = [];
  let bullets = null;
  for (const block of document.blocks) {
    if (block.type === "bullet") {
      if (!bullets) { bullets = { type: "bullets", items: [] }; content.push(bullets); }
      bullets.items.push(structuredClone(block.spans));
    } else {
      bullets = null;
      content.push({ type: "paragraph", spans: structuredClone(block.spans) });
    }
  }
  return { title: note.title.trim(), content };
}

export function openPrintPreview(note, {
  documentRef = document, print = () => window.print(),
  makePdf = value => createPdfFile(value, () => documentRef.createElement("canvas")),
  browser = documentRef.defaultView,
} = {}) {
  documentRef.querySelector(".pdf-preview")?.remove();
  const preview = documentRef.createElement("section");
  preview.className = "pdf-preview";
  preview.setAttribute("role", "dialog");
  preview.setAttribute("aria-modal", "true");
  preview.setAttribute("aria-label", "PDF preview");

  const toolbar = documentRef.createElement("header");
  toolbar.className = "pdf-preview-toolbar";
  const heading = documentRef.createElement("div");
  heading.append(
    element(documentRef, "h2", "PDF Preview"),
    element(documentRef, "p", "Print normally, or create a local PDF file if the print screen does not open."),
  );
  const actions = documentRef.createElement("div");
  actions.className = "pdf-preview-actions";
  const closeButton = button(documentRef, "Close", "secondary-button");
  const printButton = button(documentRef, "Print / Save PDF", "primary-button");
  const fileButton = button(documentRef, "Save PDF File", "primary-button");
  actions.append(closeButton, printButton, fileButton);
  toolbar.append(heading, actions);

  const article = documentRef.createElement("article");
  article.className = "print-note";
  const title = note.title.trim();
  if (title) article.append(element(documentRef, "h1", title));
  article.append(...renderDocument(note.document, documentRef, { print: true }));

  const filePanel = documentRef.createElement("div");
  filePanel.className = "pdf-file-panel";
  filePanel.hidden = true;
  const feedback = element(documentRef, "p", "");
  feedback.setAttribute("role", "status");
  const shareButton = button(documentRef, "Share / Save to Files", "primary-button");
  shareButton.hidden = true;
  const download = element(documentRef, "a", "Download PDF");
  download.className = "secondary-button";
  download.hidden = true;
  filePanel.append(feedback, shareButton, download);
  preview.append(toolbar, filePanel, article);
  documentRef.body.append(preview);
  const previousOverflow = documentRef.body.style.overflow;
  documentRef.body.style.overflow = "hidden";
  let fileUrl = null, pdfFile = null;
  const close = () => {
    if (fileUrl) browser.URL.revokeObjectURL(fileUrl);
    fileUrl = null; pdfFile = null;
    preview.remove();
    documentRef.body.style.overflow = previousOverflow;
  };
  closeButton.addEventListener("click", close);
  printButton.addEventListener("click", () => {
    filePanel.hidden = false;
    try {
      // Keep the call in the original tap; OS printing can silently do nothing.
      print();
      feedback.textContent = "If the print screen did not open, choose Save PDF File.";
    } catch {
      feedback.textContent = "Printing is unavailable here. Choose Save PDF File.";
    }
  });
  fileButton.addEventListener("click", () => {
    filePanel.hidden = false;
    if (fileUrl) {
      feedback.textContent = "PDF ready. " + (shareButton.hidden ? "Download it below." : "Share to Files or download it below.");
      return;
    }
    try {
      const blob = makePdf(note);
      const name = pdfFilename(note.title);
      const url = browser.URL.createObjectURL(blob);
      fileUrl = url;
      download.href = url;
      download.download = name;
      download.hidden = false;
      // Separate tap preserves the share API's required user activation.
      try {
        pdfFile = new browser.File([blob], name, { type: "application/pdf" });
        shareButton.hidden = !(browser.navigator.share && browser.navigator.canShare?.({ files: [pdfFile] }));
      } catch { shareButton.hidden = true; }
      feedback.textContent = "PDF ready. " + (shareButton.hidden ? "Download it below." : "Share to Files or download it below.") + " This compatibility PDF uses high-resolution page images; text is not selectable.";
    } catch (error) {
      feedback.textContent = "Could not prepare PDF: " + (error?.message || "Please retry.") + " Your note is unchanged.";
    }
  });
  shareButton.addEventListener("click", async () => {
    if (!pdfFile) return;
    try {
      await browser.navigator.share({ files: [pdfFile] });
      feedback.textContent = "Share sheet completed. Check your chosen destination.";
    } catch (error) {
      feedback.textContent = error?.name === "AbortError"
        ? "Sharing cancelled. Your PDF is still ready."
        : "Sharing did not complete. Try Download PDF.";
    }
  });
  printButton.focus({ preventScroll: true });
  return close;
}

function element(documentRef, tag, text) {
  const node = documentRef.createElement(tag);
  node.textContent = text;
  return node;
}

function button(documentRef, text, className) {
  const node = element(documentRef, "button", text);
  node.type = "button";
  node.className = className;
  return node;
}
