# worksbymsy.com

Static shop for Works by MSY. Your Google Sheet stays the place where you manage
products, prices, stock and orders. Cloudflare Pages serves a fast static copy of it.

```
Google Sheet ──► Apps Script (Website.gs) ──► Cloudflare build (build.mjs) ──► worksbymsy.com
                     ▲                                                              │
                     └──────── orders and payment screenshots (POST) ◄──────────────┘
```

- **Edit the Sheet** → within about 15 minutes the site rebuilds itself.
  Changed only a photo? Run `publishSite` in Apps Script to update right away.
- **Orders** still go through your existing `order()` function: same stock holds,
  same Orders and Order Items rows, same emails.
- **New:** after ordering, buyers see the GCash QR and the exact total, then upload
  their screenshot and GCash reference number. Screenshots are saved to a private
  Drive folder, logged in a new **Payments** tab, and emailed to you.
- **You still mark orders Paid yourself**, only after you find the reference number
  and exact amount in your GCash history. Setting Paid sends the buyer's
  "payment received" email as before.

## Folder

| Path | What it is |
|---|---|
| `apps-script/Website.gs` | Add to your Apps Script project |
| `build.mjs` | Cloudflare runs this to build the site |
| `src/` | Page templates (shop, work page, about, apps, terms, pay) |
| `public/` | Files copied as they are (CSS, shared JS, headers) |
| `dist/` | Build output. Not committed. |

## 1. Apps Script (10 minutes)

1. Open your storefront project in Apps Script.
2. In your existing file, **delete the `doGet()` function** (the one that returns
   `HtmlService.createHtmlOutput(shop_())`). `Website.gs` has a replacement
   that still serves the old shop page, so the Google Site keeps working.
3. **+ → Script**, name it `Website`, paste in `apps-script/Website.gs`, and save.
4. Leave this tab open. You'll add the deploy hook in step 3 below.

## 2. GitHub and Cloudflare Pages (10 minutes)

1. Push this folder to `github.com/astronomiku/worksbymsy`. `.gitignore` already
   leaves out `dist/` and `node_modules/`.
2. In Cloudflare: **Workers & Pages → Create → Pages → Connect to Git** and pick the repo.
   - Build command: `node build.mjs`
   - Build output directory: `dist`
   - Environment variables:
     - `APPS_SCRIPT_URL` = your web app URL (Apps Script → Deploy → Manage deployments → copy the URL ending in `/exec`)
     - `SITE_URL` = `https://worksbymsy.com`
     - `NODE_VERSION` = `20`
3. Don't deploy yet. The first build needs the new Apps Script version (step 3).

## 3. Connect them

1. Cloudflare Pages project → **Settings → Builds → Deploy hooks → Add**.
   Name it `sheet`, branch `main`, and copy the URL.
2. Apps Script → **Project Settings → Script properties → Add**:
   `deployHook` = that URL.
3. Apps Script → **Deploy → Manage deployments → pencil icon → Version: New version → Deploy.**
   Keep *Execute as: Me* and *Who has access: Anyone*. The URL stays the same.
4. Run **`setupWebsite`** once from the editor. It asks for Drive permission (needed
   to save screenshots), creates the Payments tab and the screenshot folder,
   turns on auto-publishing, and starts the first build.
5. In Cloudflare, check that the build finished, then open the `*.pages.dev` address.

## 4. Test before going live

1. Place a real order for one postcard to your own email.
2. Pay it with GCash, upload the screenshot, and check:
   the Payments tab row, the Drive file, and the email to you.
3. Set that order to Cancelled (or refund yourself) so its stock is released.

## 5. Domain

Once the `worksbymsy.com` zone shows **Active** in Cloudflare:
Pages project → **Custom domains → Set up a domain** → `worksbymsy.com`, and again for `www.worksbymsy.com`.
Then put a single line on the old Google Site: "The shop has moved to worksbymsy.com."

## Before launch: fill in

- `src/about.html`: paste your full About text (marked TODO).
- `src/terms.html`: paste your Terms of Use and Copyright text (marked TODO).
- `src/apps.html`: add the Quietly Sudoku App Store link (marked TODO).
- The *thoughts* and *onward* pages from the old site aren't in this version yet.

## Preview without the live Sheet

```
CATALOG_FILE=sample-catalog.json node build.mjs
npx serve dist        # or: cd dist && python3 -m http.server
```
With no `APPS_SCRIPT_URL`, the site runs in preview mode and nothing is sent.

## Notes

- Photos still go through your watermark encoder in Apps Script, and the build saves
  the watermarked copies only.
- Stock is baked into each build and refreshed live in the browser every 2 minutes.
  `order()` always re-checks stock, so a stale page can't oversell.
- The Cloudflare free plan allows 500 builds a month. Auto-publish only builds when
  Products, Shipping or stock actually changed.

## Thoughts (blog)

Posts are written in Pages CMS and saved to the GitHub repo `astronomiku/thoughts` (folder `_posts`).
Each build downloads that repo and publishes the posts at https://worksbymsy.com/thoughts/
(same addresses as the old Jekyll blog: /thoughts/YYYY/MM/DD/title/), plus /thoughts/topics/ and an RSS feed at /thoughts/feed.xml.

- Untick "Show on blog" in Pages CMS to hide a post.
- Pictures uploaded in Pages CMS are copied from the repo's `assets` folder.
- The Apps Script checks the repo every 15 minutes (`thoughtsVersion_`) and rebuilds the site when there's a new commit.
  To publish right away instead, run `publishSite` in Apps Script.
- Local test with a folder copy of the repo: `THOUGHTS_DIR=../thoughts CATALOG_FILE=sample-catalog.json node build.mjs`
