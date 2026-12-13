# MCI Transfer Factory API (Cloudflare Worker)

The server half of https://mancaveindustries.store/transfer-factory/.

* `POST /plan {brief}`: Claude reads a plain-English brief and returns specific subjects, counts and search queries.
* `POST /find {item, want, exclude}`: searches Wikipedia, Wikimedia Commons, Openverse, the Library of Congress and
  Brave image search for one subject. Claude looks at every candidate and accepts only the right subject, the
  right kind of image (e.g. illustrated band art, an actual newspaper front page) at usable quality. It searches
  again with new queries when candidates are rejected.
* `GET /img?u=&s=`: signed image relay so the browser can draw images onto canvas.
* `GET /health`: shows which secrets are set (never their values).

People are confirmed from the image's caption and source text plus visible context. The model is told not to
identify anyone from facial features.

## Deploy

```
cd workers/transfer-factory
npm install
npx wrangler deploy
```

Then, in Cloudflare dashboard > Workers & Pages > mci-transfer-factory-api > Settings > Variables and Secrets, add
these as **Secrets**:

| Secret | What |
| --- | --- |
| `ANTHROPIC_API_KEY` | Claude API key (console.anthropic.com) |
| `BRAVE_API_KEY` | Brave Search API key (api-dashboard.search.brave.com), web image search |
| `ACCESS_CODE` | Any passphrase; the page asks for it once per device. Without it the API stays locked. |
| `SIGNING_SECRET` | Any long random string, for image links |

Finally, put the Worker URL in `transfer-factory/config.js`:

```
window.MCI_TF_API = "https://mci-transfer-factory-api.<your-subdomain>.workers.dev";
```
