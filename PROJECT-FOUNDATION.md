# Simple Notebook — Project Foundation
Approved 2026-12-20; direction: [Goal Box](GOAL-BOX.md). Module Library Development Principles v3.3 / Planning v2.1, revision 34c919e9b690eb265982a71251e69fbd59f7618f.

## Direction and environment
ErikEhresman-ST1987/simple-notebook, main, GitHub Pages /simple-notebook/. Retain HTML/CSS/native editing, IndexedDB, offline app shell and native print preview. No runtime dependency or framework. iPadOS Safari installed PWA primary; iPhone and desktop secondary.

## Ownership and extension
- note-model.js: authoritative structured content and explicit validation; editor.js: browser DOM translation, never authoritative storage.
- db.js: durable writes and read validation; persistence.js: serialized debounced saves and checkpoints; app.js: route/interaction coordination.
- backup.js/data-view.js: portable validated JSON, explicit confirmation, recently deleted; search.js: derived search; pdf.js: independent native print preview.
- updates.js/version.js/release.json/sw.js: static release and offline shell only, no access to notebook storage.
- SN07 extends the structured model (document v2) with approved fields, shared interpretation in editor/PDF via document-render.js, no arbitrary HTML. Read/validate/migrate copy/validate, then save only when actually edited; preserve v1 reader and all existing content. Verify compatibility before activating any v2 writes. Retain v2 reader in subsequent corrective releases.

## Data safety
Preserve origin/path, IndexedDB simple-notebook v2, notes and metadata stores, IDs, titles, body, timestamps, bold, bullets, deleted flags and last backup. SN06 keeps document/backup version 1. Unknown versions/fields or invalid stored records halt normal reading/export without mutation; recovery file is raw diagnostic JSON, not a normal restore. Explicit new-note add, compare-and-save against last read snapshot to prevent overwriting another session. Restore validates all records and duplicate IDs before atomic replacement; no startup rewrite. Preserve active editor on failed route checkpoint; pagehide is best-effort, not a guarantee against abrupt termination. Backup before updating; do not remove PWA or clear website data.
SN07: backup envelope v2 for any document v2, v1 for legacy-only notebooks; read old/new backups, verify migration with representative fixtures; original v0.5 cannot safely read future v2 notes, so rollback must retain v2 reader once written.

## Offline and releases
Generate version.js, release.json and hash-checked sw.js from package version and complete static file list with npm run prepare-release. Publish complete coherent release together; worker verifies each byte digest before install, serves its own cache only, bypasses release probe, never forcibly reloads or claims existing clients; wait for open sessions to close. Failed install leaves previous shell. Only Simple Notebook cache namespace is cleaned. Keep release/cache/document/backup/DB versions distinct. No dependency on network for writing, searching, backup or print. Module Library references: versioned-offline-build (adapt concepts, not Vite module), pwa-release-order, pwa-stale-asset-recovery, local-first-pwa-release.

## Durable acceptance and recovery
Tests cover legacy records, backup/restore, invalid data, failed/concurrent writes, editor conversion, PDF and search, shell coherence/interruption/retry. Commit and deployed revision verified separately; installed Safari device verification mandatory before marking fully accepted or beginning SN07. Real device: backup, open old note, compare data, edit/reopen, test delete/restore, PDF, version and update check, offline close/reopen and save, inspect toolbar and keyboard. Do not force refresh in active editing. Corrective releases preserve existing storage and documented readers.
