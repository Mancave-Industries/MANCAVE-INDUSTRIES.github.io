# MCI Transfer Factory

`/transfer-factory/`: batch builder for A4 image-transfer prints. Plain HTML/JS, no build step.

- `index.html`: page and styles
- `catalog.js`: subject lists per collection (edit freely; `TEXT:` lines are MCI typography)
- `app.js`: search (Wikimedia Commons, plus English Wikipedia lead images under the non-free policy), treatments, review, PDF export and the source register

Registers are kept in the browser's localStorage, separately from the PDF, and can be downloaded as CSV or JSON.
Server-side fallback: `../workers/transfer-factory-proxy/` (set `window.MCI_TF_PROXY` once deployed).
