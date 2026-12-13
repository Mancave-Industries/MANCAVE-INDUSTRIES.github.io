# MCI Transfer Factory

Static page (no build): `index.html`, `app.js`, `catalog.js` (starter collections) and `config.js` (API address).
The AI search and checking run on the Worker in `workers/transfer-factory/` (see its README for setup).

Flow: brief, then plan (Claude), then find and check every image (Claude vision, multi-source), then review, then an
A4 PDF (up to 300 dpi, image placed at print size) plus a separate CSV/JSON source and licence register.
