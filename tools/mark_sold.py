"""Marks ManGrenade cans as sold on the site when their Stripe payment link has been used.
Reads STRIPE_READ_KEY (restricted key, Payment Links: Read). Never commit the key."""
import json, os, re, sys, urllib.request, base64

KEY = os.environ.get("STRIPE_READ_KEY", "").strip()
if not KEY:
    print("STRIPE_READ_KEY not set yet - skipping"); sys.exit(0)

def get(url):
    req = urllib.request.Request(url, headers={"Authorization": "Basic " + base64.b64encode((KEY + ":").encode()).decode()})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)

sold = set()
url = "https://api.stripe.com/v1/payment_links?limit=100"
while url:
    page = get(url)
    for pl in page["data"]:
        md = pl.get("metadata") or {}
        if md.get("group") not in ("can-2026-12", "glass-2026-12", "art-2026-12") or not md.get("code"):
            continue
        cs = (pl.get("restrictions") or {}).get("completed_sessions") or {}
        if not pl.get("active") or (cs.get("limit") and cs.get("count", 0) >= cs["limit"]):
            sold.add(md["code"])
    url = ("https://api.stripe.com/v1/payment_links?limit=100&starting_after=" + page["data"][-1]["id"]) if page.get("has_more") else None

html = open("index.html", encoding="utf-8").read()
new = html
for code in sorted(sold):
    pat = re.compile(r'<article class="mg" data-code="%s">(.*?)<a class="buy tag label" href="[^"]*">Buy now</a>' % re.escape(code), re.S)
    new = pat.sub(lambda m: '<article class="mg sold" data-code="%s">%s<span class="sold-tag label">Sold</span>' % (code, m.group(1)), new)

changed_json = []
for jf in ("data/mg26.json", "data/glass.json"):
    data = json.load(open(jf))
    hit = False
    for it in data:
        if it["code"] in sold and not it.get("sold"):
            it["sold"] = True
            hit = True
    if hit:
        json.dump(data, open(jf, "w"), indent=1)
        changed_json.append(jf)

if new != html:
    open("index.html", "w", encoding="utf-8").write(new)
print("sold:", ", ".join(sorted(sold)) or "none", "| page changed:", new != html)
