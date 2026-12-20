import { getRawNotes, getNote, listNotes, moveNoteToDeleted, putNote } from "./db.js";
import { createDataView } from "./data-view.js";
import { createEditor } from "./editor.js";
import { createNote, displayTitle, previewText } from "./note-model.js";
import { openPrintPreview } from "./pdf.js";
import { createPersistence } from "./persistence.js";
import { searchNotes } from "./search.js";

const app = document.querySelector("#app");
let activeCleanup = async () => {};
let activeUrl = location.href;
let routing = Promise.resolve();
window.addEventListener("popstate", route);
route();
registerServiceWorker();

function route() {
  const target = location.href;
  routing = routing.then(() => transition(target));
  return routing;
}

async function transition(target) {
  try { await activeCleanup(); }
  catch {
    // In particular, browser Back must not discard a draft after a failed write.
    history.replaceState({}, "", activeUrl);
    return;
  }
  activeCleanup = async () => {};
  activeUrl = target;
  const parameters = new URL(target).searchParams;
  const noteId = parameters.get("note");
  try {
    if (noteId) await renderEditor(noteId);
    else if (parameters.get("view") === "data") await renderData();
    else await renderNotebook();
  }
  catch (error) { renderError(error); }
}

async function renderNotebook() {
  document.title = "Simple Notebook";
  const notes = await listNotes();
  const view = element("section", "notebook-view");
  const header = element("header", "notebook-header");
  const headingWrap = element("div");
  headingWrap.append(element("p", "eyebrow", "Simple Notebook"), element("h1", "", "Notebook"));
  const headerActions = element("div", "notebook-actions");
  const dataButton = button("Data & Recovery", "secondary-button");
  dataButton.addEventListener("click", navigateData);
  const newButton = button("New Note", "primary-button");
  newButton.addEventListener("click", async () => {
    newButton.disabled = true;
    const note = createNote();
    await putNote(note);
    navigateToNote(note.id);
  });
  headerActions.append(dataButton, newButton);
  header.append(headingWrap, headerActions);
  view.append(header);

  if (!notes.length) {
    const empty = element("div", "empty-state");
    empty.append(element("h2", "", "A quiet place to write"), element("p", "", "Create a note and begin writing. It saves automatically on this device."));
    view.append(empty);
  } else {
    const searchRegion = element("div", "search-region");
    const searchLabel = element("label", "visually-hidden", "Search notes");
    searchLabel.htmlFor = "note-search";
    const searchInput = document.createElement("input");
    searchInput.id = "note-search";
    searchInput.className = "search-input";
    searchInput.type = "search";
    searchInput.placeholder = "Search notes";
    searchInput.autocomplete = "off";
    searchInput.setAttribute("enterkeyhint", "search");
    const resultStatus = element("p", "search-status");
    resultStatus.setAttribute("role", "status");
    searchRegion.append(searchLabel, searchInput, resultStatus);
    const list = element("div", "note-list");
    list.setAttribute("role", "list");
    const renderResults = () => {
      const results = searchNotes(notes, searchInput.value);
      list.replaceChildren(...results.map(noteCard));
      const searching = searchInput.value.trim().length > 0;
      resultStatus.textContent = searching
        ? results.length ? `${results.length} note${results.length === 1 ? "" : "s"} found` : "No notes found"
        : "";
      list.hidden = results.length === 0;
    };
    searchInput.addEventListener("input", renderResults);
    renderResults();
    view.append(searchRegion, list);
  }
  app.replaceChildren(view);
}

async function renderData() {
  document.title = "Data & Recovery — Simple Notebook";
  app.replaceChildren(await createDataView({ onBack: navigateHome, onRestoreComplete: navigateAfterDataChange }));
}

async function renderEditor(noteId) {
  const note = await getNote(noteId);
  if (!note) { history.replaceState({}, "", location.pathname); await renderNotebook(); return; }

  document.title = `${displayTitle(note)} — Simple Notebook`;
  const view = element("section", "editor-view");
  const toolbar = element("header", "editor-toolbar");
  const backButton = button("Notebook", "back-button");
  backButton.setAttribute("aria-label", "Back to Notebook");
  const pdfButton = button("PDF", "pdf-button");
  pdfButton.setAttribute("aria-label", "Export note as PDF");
  pdfButton.title = "Export as PDF";
  const deleteButton = button("Delete", "delete-note-button");
  deleteButton.setAttribute("aria-label", "Move note to Recently Deleted");
  const status = element("span", "save-status", "Saved");
  status.setAttribute("role", "status");
  const actions = element("div", "toolbar-actions");
  actions.append(pdfButton, deleteButton, status);
  const topRow = element("div", "editor-top-row");
  topRow.append(backButton, actions);
  const formatting = element("div", "format-toolbar");
  formatting.setAttribute("role", "group");
  formatting.setAttribute("aria-label", "Note formatting");
  const formatStatus = element("p", "format-status");
  formatStatus.setAttribute("role", "status");
  formatStatus.hidden = true;
  toolbar.append(topRow, formatting, formatStatus);
  const saveError = element("p", "save-error-message");
  saveError.setAttribute("role", "alert");
  saveError.hidden = true;

  const paper = element("article", "paper");
  const title = document.createElement("input");
  title.className = "title-input";
  title.type = "text";
  title.placeholder = "Title (optional)";
  title.value = note.title;
  title.setAttribute("aria-label", "Note title");
  const editorHost = element("div", "writing-surface");
  editorHost.contentEditable = "true";
  editorHost.setAttribute("role", "textbox");
  editorHost.setAttribute("aria-multiline", "true");
  editorHost.setAttribute("aria-label", "Note text");
  editorHost.setAttribute("data-placeholder", "Begin writing…");
  editorHost.spellcheck = true;
  paper.append(title, editorHost);
  view.append(toolbar, saveError, paper);
  app.replaceChildren(view);

  let draft = structuredClone(note);
  let lastStored = structuredClone(note);
  let bodyChanged = false;
  let editor;
  let closePrintPreview = () => {};
  const persistence = createPersistence({
    save: async () => {
      draft.title = title.value;
      if (bodyChanged) draft.document = editor.read();
      draft.updatedAt = new Date().toISOString();
      const snapshot = structuredClone(draft);
      await putNote(snapshot, lastStored);
      lastStored = snapshot;
      document.title = `${displayTitle(draft)} — Simple Notebook`;
    },
    onStateChange: (state, error) => {
      status.textContent = state === "unsaved" ? "Unsaved" : state === "saving" ? "Saving…" : state === "error" ? "Save failed" : "Saved";
      status.dataset.state = state;
      status.title = state === "error" ? (error?.message ?? "Save failed. Your text remains in the editor.") : "";
      saveError.hidden = state !== "error";
      saveError.textContent = state === "error" ? "Save failed. Your text remains in the editor. " + (error?.message ?? "Try again before leaving.") : "";
    },
  });
  editor = createEditor(
    editorHost,
    draft.document,
    (documentModel) => { bodyChanged = true; draft.document = documentModel; persistence.markDirty(); },
    () => {
      bodyChanged = true;
      persistence.markDirty();
      status.textContent = "Save blocked — text retained";
      status.dataset.state = "error";
    },
    message => { formatStatus.textContent = message; formatStatus.hidden = !message; },
  );

  title.addEventListener("input", persistence.markDirty);
  title.addEventListener("focus", editor.forgetSelection);
  const addControls = controls => {
    const group = element("div", "format-group");
    for (const [command, label, caption] of controls) {
      const control = button(label, "format-button format-" + command);
      control.title = caption;
      control.setAttribute("aria-label", caption);
      control.addEventListener("pointerdown", event => { editor.rememberSelection(); event.preventDefault(); });
      control.addEventListener("click", () => editor.command(command));
      group.append(control);
    }
    formatting.append(group);
  };
  addControls([["bold","B","Bold"],["italic","I","Italic"],["underline","U","Underline"],["highlight","▰","Toggle yellow highlight"]]);
  addControls([["paragraph","Text","Normal paragraph"],["heading","H1","Heading"],["subheading","H2","Subheading"]]);
  addControls([["small","S","Small text"],["normal","M","Normal text size"],["large","L","Large text"],["extra-large","XL","Extra large text"]]);
  addControls([["bullet","•","Bulleted list"],["numbered","1.","Numbered list"],["outdent","⇤","Outdent list item"],["indent","⇥","Indent list item"]]);
  addControls([["left","Left","Align left"],["center","Center","Align center"],["right","Right","Align right"]]);
  pdfButton.addEventListener("click", async () => {
    pdfButton.disabled = true;
    try {
      releaseEditorFocus();
      await persistence.flush();
      closePrintPreview();
      closePrintPreview = openPrintPreview(draft);
    } catch {
      status.textContent = "PDF export failed — note retained";
      status.dataset.state = "error";
    } finally { pdfButton.disabled = false; }
  });
  deleteButton.addEventListener("click", async () => {
    if (!confirm(`Move “${displayTitle(draft)}” to Recently Deleted?`)) return;
    deleteButton.disabled = true;
    try {
      releaseEditorFocus();
      await persistence.flush();
      await moveNoteToDeleted(draft.id);
      navigateHome();
    } catch {
      deleteButton.disabled = false;
      status.textContent = "Delete failed — note retained";
      status.dataset.state = "error";
    }
  });
  backButton.addEventListener("click", async () => {
    backButton.disabled = true;
    try { releaseEditorFocus(); await persistence.flush(); navigateHome(); }
    catch { backButton.disabled = false; status.textContent = "Save failed — still on note"; }
  });

  const checkpoint = () => void persistence.flush().catch(() => {});
  const onVisibility = () => { if (document.visibilityState === "hidden") checkpoint(); };
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", checkpoint);
  activeCleanup = async () => {
    releaseEditorFocus();
    await persistence.flush();
    closePrintPreview();
    title.removeEventListener("input", persistence.markDirty);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pagehide", checkpoint);
    editor.destroy();
    persistence.dispose();
  };
}

function noteCard(note) {
  const card = element("button", "note-card");
  card.type = "button";
  card.setAttribute("role", "listitem");
  const date = element("time", "note-card-date", formatDate(note.updatedAt));
  date.dateTime = note.updatedAt;
  card.append(element("span", "note-card-title", displayTitle(note)), element("span", "note-card-preview", previewText(note) || "No additional text"), date);
  card.addEventListener("click", () => navigateToNote(note.id));
  return card;
}

function navigateToNote(id) { history.pushState({}, "", `?note=${encodeURIComponent(id)}`); void route(); }
function navigateHome() { history.pushState({}, "", location.pathname); void route(); }
function navigateData() { history.pushState({}, "", "?view=data"); void route(); }
function navigateAfterDataChange(destination = "home") {
  history.replaceState({}, "", destination === "data" ? "?view=data" : location.pathname);
  void route();
}
function releaseEditorFocus() {
  const focused = document.activeElement;
  if (focused instanceof HTMLElement && focused !== document.body) focused.blur();
}
function formatDate(iso) { return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: new Date(iso).getFullYear() === new Date().getFullYear() ? undefined : "numeric" }).format(new Date(iso)); }
function element(tag, className = "", text = "") { const node = document.createElement(tag); if (className) node.className = className; if (text) node.textContent = text; return node; }
function button(text, className) { const node = element("button", className, text); node.type = "button"; return node; }
function renderError(error) {
  console.error(error);
  const panel = element("section", "error-state");
  panel.append(element("h1", "", "Simple Notebook couldn’t open"), element("p", "", error?.message || "Your notebook data has not been intentionally changed. Close and reopen the app, then try again."));
  const recovery = button("Export recovery data", "secondary-button");
  const recoveryStatus = element("p", "operation-status");
  recovery.addEventListener("click", async () => {
    try {
      const notes = await getRawNotes();
      const file = new File([JSON.stringify({ format: "simple-notebook-raw-recovery", notes }, null, 2)], "Simple-Notebook-Recovery.json", { type: "application/json" });
      if (navigator.share && navigator.canShare?.({files:[file]})) await navigator.share({files:[file]});
      else {
        const url = URL.createObjectURL(file);
        const link = element("a"); link.href = url; link.download = file.name; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      recoveryStatus.textContent = "Recovery file offered. Keep it for assistance; it is not a normal restore file.";
    } catch (e) { recoveryStatus.textContent = "Recovery export did not finish. No records were changed."; }
  });
  panel.append(recovery, recoveryStatus);
  app.replaceChildren(panel);
}
function registerServiceWorker() { if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).catch(console.error)); }
