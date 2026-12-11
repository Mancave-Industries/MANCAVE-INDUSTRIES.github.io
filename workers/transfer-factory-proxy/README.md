# Transfer Factory proxy (Cloudflare Worker)

Server-side fallback for `/transfer-factory/`. It forwards Wikimedia API searches and `upload.wikimedia.org` images with a proper User-Agent and caches them. It accepts CORS only from mancaveindustries.store.

Deploy: `npx wrangler deploy` (needs `CLOUDFLARE_API_TOKEN` with Workers Scripts: Edit).
Then set `window.MCI_TF_PROXY = "https://mci-transfer-factory-proxy.<subdomain>.workers.dev"` in `transfer-factory/index.html`, before `app.js` loads.
