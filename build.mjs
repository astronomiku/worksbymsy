// Works by MSY · static site build
// Cloudflare Pages runs:  node build.mjs   → output folder: dist
//
// Environment variables (Cloudflare Pages → Settings → Variables):
//   APPS_SCRIPT_URL  your Apps Script web app URL ending in /exec   (required)
//   SITE_URL         https://worksbymsy.com                          (optional)
// Local preview without the live shop:  CATALOG_FILE=sample-catalog.json node build.mjs

import {mkdir, writeFile, readFile, cp, rm, readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);
const {storyBlocks} = require('./public/shared.js');

const API = (process.env.APPS_SCRIPT_URL || '').trim();
const SITE = (process.env.SITE_URL || 'https://worksbymsy.com').replace(/\/+$/, '');
const SAMPLE = process.env.CATALOG_FILE;
const EMAIL = 'michiko@worksbymsy.com';
const OUT = 'dist';

if (!API && !SAMPLE) throw Error('Set APPS_SCRIPT_URL (Apps Script web app URL ending in /exec).');

async function fetchCatalog() {
  let last;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(API + '?action=catalog', {redirect: 'follow'});
      if (!res.ok) throw Error('HTTP ' + res.status);
      const data = await res.json();
      if (data.error || !Array.isArray(data.products)) throw Error(data.error || 'Unexpected catalog response');
      return data;
    } catch (e) {
      last = e;
      console.warn(`Catalog attempt ${attempt} failed: ${e.message}`);
      await new Promise(r => setTimeout(r, 4000 * attempt));
    }
  }
  throw Error('Could not load the catalog from Apps Script: ' + last.message);
}

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const jsonScript = v => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, '');
const peso = cents => cents === null ? 'Price on request' :
  '₱' + (cents / 100).toLocaleString('en-PH', {minimumFractionDigits: 0, maximumFractionDigits: 2});

function header(rel, current) {
  const link = (href, label, key) => `<a href="${rel}${href}"${current === key ? ' aria-current="page"' : ''}>${label}</a>`;
  return `<header class="site"><a class="brand" href="${rel || './'}"><img src="${rel}msy-logo.png" alt="works by msy" width="180" height="47"><small>Michiko S. Yamamoto</small></a>` +
    `<nav aria-label="Site">${link(rel ? '' : './', 'shop', 'shop')}${link('apps/', 'apps', 'apps')}${link('about/', 'about', 'about')}</nav></header>`;
}
function footer(rel) {
  return `<footer class="sitefoot"><span>© ${new Date().getFullYear()} Michiko S. Yamamoto · works by msy</span>` +
    `<span>Pay by GCash or BPI · Ships within the Philippines · International shipping by quote</span>` +
    `<span><a href="${rel}pay/">send a payment</a> · <a href="${rel}terms/">terms and copyright</a> · <a href="mailto:${EMAIL}">${EMAIL}</a></span></footer>`;
}
function fill(template, values) {
  return template.replace(/%([A-Z_]+)%/g, (m, key) => key in values ? values[key] : m);
}
function storyHtml(text) {
  return storyBlocks(text).map(b => b.type === 'hr' ? '<hr>' : `<${b.type}>${esc(b.text)}</${b.type}>`).join('\n');
}
function summary(p) {
  const text = storyBlocks(p.desc).filter(b => b.type === 'p').map(b => b.text.replace(/\n/g, ' · ')).join(' ');
  return (p.details ? p.details + '. ' : '') + text.slice(0, 220).replace(/\s+\S*$/, '…');
}

const data = SAMPLE ? JSON.parse(await readFile(SAMPLE, 'utf8')) : await fetchCatalog();

await rm(OUT, {recursive: true, force: true});
await mkdir(OUT + '/img', {recursive: true});
await cp('public', OUT, {recursive: true});

// Photos arrive as watermarked data URIs. Save each once, named by content hash.
const photoUrl = {};
async function saveImage(dataUri) {
  const m = /^data:image\/(jpeg|png);base64,(.+)$/.exec(dataUri || '');
  if (!m) return null;
  const bytes = Buffer.from(m[2], 'base64');
  const name = `img/${createHash('sha1').update(bytes).digest('hex').slice(0, 16)}.${m[1] === 'png' ? 'png' : 'jpg'}`;
  await writeFile(`${OUT}/${name}`, bytes);
  return name;
}
for (const [key, uri] of Object.entries(data.images || {})) photoUrl[key] = await saveImage(uri);
const gcash = data.gcash ? await saveImage(data.gcash) : '';

const rank = c => /original painting/i.test(c) ? 0 : /postcard/i.test(c) ? 2 : 1;
const used = new Set();
const products = data.products
  .map(p => {
    let slug = String(p.sku).toLowerCase().replace(/[^a-z0-9-]+/g, '-');
    while (used.has(slug)) slug += '-x';
    used.add(slug);
    return {
      sku: p.sku, slug, name: p.name, category: p.category, desc: p.desc || '', details: p.details || '',
      cents: Number.isFinite(p.cents) ? p.cents : null, stock: p.stock, ordered: !!p.ordered,
      untracked: !!p.untracked, parts: p.parts, limits: p.limits,
      photos: (p.photos || []).map(k => photoUrl[k]).filter(Boolean)
    };
  })
  .sort((a, b) => rank(a.category) - rank(b.category) || a.category.localeCompare(b.category));

const first = products.find(p => p.photos.length);
const ogDefault = first ? `${SITE}/${first.photos[0]}` : '';

// Shop page
const index = fill(await readFile('src/index.html', 'utf8'), {
  SITE, OG_IMAGE: ogDefault, HEADER: header('', 'shop'), FOOTER: footer(''),
  CATALOG: jsonScript({api: API, gcash, shipping: data.shipping, products}),
  NOSCRIPT: products.map(p => `<li><a href="works/${p.slug}/">${esc(p.name)} · ${esc(p.category)}</a></li>`).join('')
});
await writeFile(`${OUT}/index.html`, index);

// One page per work, for search engines and sharing
const workTemplate = await readFile('src/work.html', 'utf8');
for (const p of products) {
  const url = `${SITE}/works/${p.slug}/`;
  const images = p.photos.map(src => `${SITE}/${src}`);
  const available = p.stock > 0;
  const ld = {
    '@context': 'https://schema.org', '@type': 'Product', name: p.name, url,
    image: images, description: summary(p), category: p.category,
    brand: {'@type': 'Brand', name: 'Works by MSY'}
  };
  if (p.cents !== null) ld.offers = {
    '@type': 'Offer', priceCurrency: 'PHP', price: (p.cents / 100).toFixed(2), url,
    availability: available ? 'https://schema.org/InStock' : 'https://schema.org/SoldOut'
  };
  const button = available && p.cents !== null
    ? `<a class="btn" href="../../?add=${encodeURIComponent(p.sku)}">add to cart</a>`
    : `<span class="btn off">${p.ordered ? 'reserved' : 'sold out'}</span>`;
  const html = fill(workTemplate, {
    TITLE: esc(p.name), CATEGORY: esc(p.category), DESCRIPTION: esc(summary(p)), URL: url, SLUG: p.slug,
    OG_IMAGE: images[0] || ogDefault, JSONLD: jsonScript(ld), DETAILS: esc(p.details),
    PRICE: esc(peso(p.cents)), BUTTON: button, STORY: storyHtml(p.desc === p.details ? '' : p.desc),
    PHOTOS: p.photos.map((src, i) => `<img src="../../${src}" alt="${esc(p.name)}${i ? ' · photo ' + (i + 1) : ''}"${i ? ' loading="lazy"' : ''}>`).join(''),
    HEADER: header('../../', 'shop'), FOOTER: footer('../../')
  });
  await mkdir(`${OUT}/works/${p.slug}`, {recursive: true});
  await writeFile(`${OUT}/works/${p.slug}/index.html`, html);
}

// Other pages
for (const name of ['about', 'apps', 'terms', 'pay']) {
  const html = fill(await readFile(`src/${name}.html`, 'utf8'), {
    SITE, HEADER: header('../', name === 'apps' || name === 'about' ? name : ''), FOOTER: footer('../'),
    GCASH: gcash ? '../' + gcash : '', API_JSON: JSON.stringify(API)
  });
  await mkdir(`${OUT}/${name}`, {recursive: true});
  await writeFile(`${OUT}/${name}/index.html`, html);
}

const pages = ['', 'about/', 'apps/', ...products.map(p => `works/${p.slug}/`)];
await writeFile(`${OUT}/sitemap.xml`, '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
  pages.map(p => `  <url><loc>${SITE}/${p}</loc></url>`).join('\n') + '\n</urlset>\n');
await writeFile(`${OUT}/robots.txt`, `User-agent: *\nAllow: /\nDisallow: /pay/\nSitemap: ${SITE}/sitemap.xml\n`);

const files = (await readdir(`${OUT}/img`)).length;
console.log(`Built ${products.length} works, ${files} images${data.published ? ', catalog from ' + data.published : ''}.`);
