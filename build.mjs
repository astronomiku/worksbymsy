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
import {execFileSync} from 'node:child_process';
import {Marked} from './lib/marked.mjs';

const require = createRequire(import.meta.url);
const {storyBlocks} = require('./public/shared.js');

const API = (process.env.APPS_SCRIPT_URL || '').trim();
const SITE = (process.env.SITE_URL || 'https://worksbymsy.com').replace(/\/+$/, '');
const SAMPLE = process.env.CATALOG_FILE;
const EMAIL = 'michiko@worksbymsy.com';
const OUT = 'dist';
// Blog posts are written in Pages CMS and live in this GitHub repo.
const THOUGHTS_REPO = process.env.THOUGHTS_REPO || 'astronomiku/thoughts';
const THOUGHTS_DIR = process.env.THOUGHTS_DIR; // local folder instead of downloading (for testing)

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
    `<nav aria-label="Site">${link(rel ? '' : './', 'shop', 'shop')}${link('apps/', 'apps', 'apps')}${link('thoughts/', 'thoughts', 'thoughts')}${link('about/', 'about', 'about')}</nav></header>`;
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

const thoughtPages = await buildThoughts();
const pages = ['', 'about/', 'apps/', ...thoughtPages, ...products.map(p => `works/${p.slug}/`)];
await writeFile(`${OUT}/sitemap.xml`, '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
  pages.map(p => `  <url><loc>${SITE}/${p}</loc></url>`).join('\n') + '\n</urlset>\n');
await writeFile(`${OUT}/robots.txt`, `User-agent: *\nAllow: /\nDisallow: /pay/\nSitemap: ${SITE}/sitemap.xml\n`);

const files = (await readdir(`${OUT}/img`)).length;
console.log(`Built ${products.length} works, ${thoughtPages.filter(p => /\/\d{4}\//.test(p)).length} posts, ${files} images${data.published ? ', catalog from ' + data.published : ''}.`);


// ---------- thoughts (blog) ----------
// Reads the Jekyll posts that Pages CMS saves in the thoughts repo and publishes them at /thoughts/.
// Post URLs match the old Jekyll ones: /thoughts/YYYY/MM/DD/slug/

async function thoughtsSource() {
  if (THOUGHTS_DIR) return THOUGHTS_DIR;
  const tmp = '.thoughts-src';
  await rm(tmp, {recursive: true, force: true});
  await mkdir(tmp, {recursive: true});
  let last;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(`https://codeload.github.com/${THOUGHTS_REPO}/tar.gz/refs/heads/main`);
      if (!res.ok) throw Error('HTTP ' + res.status);
      await writeFile(`${tmp}/repo.tgz`, Buffer.from(await res.arrayBuffer()));
      execFileSync('tar', ['xzf', 'repo.tgz', '--strip-components=1'], {cwd: tmp});
      return tmp;
    } catch (e) {
      last = e;
      console.warn(`Thoughts download attempt ${attempt} failed: ${e.message}`);
      await new Promise(r => setTimeout(r, 3000 * attempt));
    }
  }
  throw Error('Could not download the thoughts posts from GitHub: ' + last.message);
}

function frontMatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) return {meta: {}, body: text};
  const meta = {};
  let listKey = null;
  const unquote = v => {
    v = v.trim();
    if (/^".*"$/.test(v)) { try { return JSON.parse(v); } catch (_) { return v.slice(1, -1); } }
    if (/^'.*'$/.test(v)) return v.slice(1, -1).replace(/''/g, "'");
    return v;
  };
  for (const line of m[1].split(/\r?\n/)) {
    const item = /^\s+-\s*(.*)$/.exec(line) || /^-\s+(.*)$/.exec(line);
    if (item && listKey) { meta[listKey].push(unquote(item[1])); continue; }
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const [, key, raw] = kv;
    if (raw === '') { meta[key] = []; listKey = key; continue; }
    listKey = null;
    if (/^\[.*\]$/.test(raw.trim())) meta[key] = raw.trim().slice(1, -1).split(',').map(unquote).filter(Boolean);
    else meta[key] = unquote(raw);
  }
  return {meta, body: m[2]};
}

// Dates without a time zone are Manila time, like the Jekyll site.
function manilaDate(value, fallback) {
  if (value) {
    let v = String(value).trim().replace(' ', 'T');
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) v += 'T00:00';
    if (!/(Z|[+-]\d{2}:?\d{2})$/.test(v)) v = v.replace(/\s.*$/, '') + '+08:00';
    v = v.replace(/ ([+-]\d{2})(\d{2})$/, '$1:$2');
    const d = new Date(v);
    if (!isNaN(d)) return d;
  }
  return fallback;
}
function manilaParts(d) {
  const s = new Date(d.getTime() + 8 * 3600e3).toISOString();
  return {y: s.slice(0, 4), m: s.slice(5, 7), d: s.slice(8, 10), iso: s.slice(0, 10)};
}
function longDate(d) {
  return d.toLocaleDateString('en-US', {timeZone: 'Asia/Manila', year: 'numeric', month: 'long', day: 'numeric'}).toLowerCase();
}
function tagId(t) { return 't-' + encodeURIComponent(t).replace(/%20/g, '-'); }

async function buildThoughts() {
  const src = await thoughtsSource();
  const marked = new Marked({gfm: true, breaks: true}); // breaks = kramdown hard_wrap
  const files = (await readdir(`${src}/_posts`).catch(() => [])).filter(f => /\.(md|markdown|html)$/i.test(f));
  const posts = [];
  for (const file of files) {
    const fm = /^(\d{4})-(\d{2})-(\d{2})-(.+)\.(md|markdown|html)$/i.exec(file);
    if (!fm) continue;
    const {meta, body} = frontMatter(await readFile(`${src}/_posts/${file}`, 'utf8'));
    if (String(meta.published) === 'false') continue;
    const date = manilaDate(meta.date, new Date(`${fm[1]}-${fm[2]}-${fm[3]}T00:00+08:00`));
    const slug = fm[4].toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
    const parts = manilaParts(date);
    const path = `thoughts/${parts.y}/${parts.m}/${parts.d}/${slug}/`;
    const cleaned = body.replace(/\{%-?\s*(raw|endraw)\s*-?%\}/g, '');
    const html = /\.html$/i.test(file) ? cleaned : marked.parse(cleaned);
    const text = html.replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();
    const image = /<img[^>]+src="([^"]+)"/.exec(html);
    const tags = (Array.isArray(meta.tags) ? meta.tags : meta.tags ? [meta.tags] : []).map(t => String(t).trim()).filter(Boolean);
    posts.push({title: meta.title || slug, date, parts, path, html, text, tags, image: image && image[1]});
  }
  posts.sort((a, b) => b.date - a.date);

  // Uploaded pictures: Pages CMS links them as /thoughts/assets/uploads/...
  await cp(`${src}/assets`, `${OUT}/thoughts/assets`, {recursive: true}).catch(() => {});

  const tmpl = await readFile('src/thoughts.html', 'utf8');
  const abs = u => !u ? '' : /^https?:/.test(u) ? u : SITE + (u.startsWith('/') ? u : '/' + u);
  const excerpt = p => p.text.length > 160 ? p.text.slice(0, 160).replace(/\s+\S*$/, '…') : p.text;
  const topics = new Map();
  for (const p of posts) for (const t of p.tags) (topics.get(t) || topics.set(t, []).get(t)).push(p);
  const topicNames = [...topics.keys()].sort();
  const chips = (tags, rel) => tags.length
    ? `<div class="chips">${tags.map(t => `<a href="${rel}thoughts/topics/#${tagId(t)}">${esc(t)}</a>`).join('')}</div>` : '';
  const monthName = d => d.toLocaleDateString('en-US', {timeZone: 'Asia/Manila', month: 'long'}).toLowerCase();

  // Sidebar: title, all posts, topics, archive by year and month (newest open), like the old blog.
  function sidebar(rel) {
    let archive = '', year = '', month = '';
    posts.forEach((p, i) => {
      if (p.parts.y + p.parts.m !== month) {
        if (i) archive += '</details>';
        if (p.parts.y !== year) {
          if (i) archive += '</details>';
          archive += `<details class="year"${i ? '' : ' open'}><summary>${p.parts.y}</summary>`;
        }
        archive += `<details class="month"${i ? '' : ' open'}><summary>${monthName(p.date)}</summary>`;
      }
      archive += `<a class="sidebar-nav-item" href="${rel}${p.path}"><span>${esc(p.title)}</span><small>${p.parts.d}</small></a>`;
      year = p.parts.y; month = p.parts.y + p.parts.m;
    });
    if (posts.length) archive += '</details></details>';
    return `<aside class="sidebar" id="top"><div class="sidebar-inner">` +
      `<div class="sidebar-about"><h1><a href="${rel}thoughts/">thoughts</a></h1><p>michiko yamamoto</p></div>` +
      `<nav class="sidebar-nav" aria-label="Journal navigation"><a class="all-link" href="${rel}thoughts/">all posts</a>` +
      (topicNames.length ? `<details class="topics" open><summary>topics</summary>${chips(topicNames, rel)}</details>` : '') +
      (posts.length ? `<div class="archive-label">archive</div>${archive}` : '') +
      `</nav></div></aside>`;
  }
  const page = async (path, rel, values) => {
    await mkdir(`${OUT}/${path}`, {recursive: true});
    await writeFile(`${OUT}/${path}index.html`, fill(tmpl, {
      SITE, REL: rel, CANONICAL: `${SITE}/${path}`, OG_TYPE: 'website',
      HEADER: header(rel, 'thoughts'), FOOTER: footer(rel), SIDEBAR: sidebar(rel), ...values,
      OG_IMAGE: values.OG_IMAGE ? `<meta property="og:image" content="${esc(values.OG_IMAGE)}">` : ''
    }));
  };
  const article = (p, rel, link) => `<article class="post" id="${p.path.replace(/\W+/g, '-')}">` +
    `<time class="post-date" datetime="${p.parts.iso}">${longDate(p.date)}</time>` +
    `<h2 class="post-title">${link ? `<a href="${rel}${p.path}">${esc(p.title)}</a>` : esc(p.title)}</h2>\n${p.html}${chips(p.tags, rel)}</article>`;

  // Post list: 10 whole posts per page, newest first. Page 1 is /thoughts/, then /thoughts/page2/ …
  const PER_PAGE = 10;
  const pageCount = Math.max(1, Math.ceil(posts.length / PER_PAGE));
  const listPaths = [];
  for (let n = 1; n <= pageCount; n++) {
    const path = n === 1 ? 'thoughts/' : `thoughts/page${n}/`;
    const rel = n === 1 ? '../' : '../../';
    const items = posts.slice((n - 1) * PER_PAGE, n * PER_PAGE);
    const href = k => k === 1 ? `${rel}thoughts/` : `${rel}thoughts/page${k}/`;
    const pager = pageCount > 1 ? `<nav class="pager" aria-label="Post pages">` +
      `<span>${n > 1 ? `<a href="${href(n - 1)}">← newer posts</a>` : ''}</span><span>${n} of ${pageCount}</span>` +
      `<span>${n < pageCount ? `<a href="${href(n + 1)}">older posts →</a>` : ''}</span></nav>` : '';
    await page(path, rel, {
      TITLE: n === 1 ? 'thoughts · michiko yamamoto' : `thoughts, page ${n} · michiko yamamoto`,
      OG_TITLE: 'thoughts', DESCRIPTION: 'thoughts by michiko yamamoto',
      BODY: `<main class="posts" id="first-post">${items.length ? items.map(p => article(p, rel, true)).join('\n') : '<p>nothing here yet.</p>'}</main>` +
        pager + `<div class="foot"><a href="#first-post">back to top ↑</a></div>`
    });
    listPaths.push(path);
  }

  // One page per post
  for (const p of posts) {
    const rel = '../../../../../';
    await page(p.path, rel, {
      TITLE: `${esc(p.title)} · thoughts · michiko yamamoto`, OG_TITLE: esc(p.title), OG_TYPE: 'article',
      DESCRIPTION: esc(excerpt(p)), OG_IMAGE: abs(p.image),
      BODY: article(p, rel, false) + `<a class="back" href="${rel}thoughts/">← all posts</a>`
    });
  }

  // Topics: every topic with its posts
  await page('thoughts/topics/', '../../', {
    TITLE: 'topics · thoughts · michiko yamamoto', OG_TITLE: 'topics', DESCRIPTION: 'thoughts by michiko yamamoto, by topic',
    BODY: '<main><h2 class="post-title">topics</h2>\n' + (topicNames.length ? topicNames.map(t =>
      `<section class="topic-group" id="${tagId(t)}"><h2>${esc(t)}</h2>` +
      topics.get(t).map(p => `<a href="../../${p.path}"><time datetime="${p.parts.iso}">${longDate(p.date)}</time>${esc(p.title)}</a>`).join('') +
      '</section>').join('\n') : '<p>No topics yet.</p>') + `<a class="back" href="../../thoughts/">← all posts</a></main>`
  });

  // RSS feed
  const x = s => esc(s).replace(/'/g, '&apos;');
  await writeFile(`${OUT}/thoughts/feed.xml`, `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel>` +
    `<title>thoughts · michiko yamamoto</title><link>${SITE}/thoughts/</link><description>thoughts by michiko yamamoto</description>\n` +
    posts.slice(0, 20).map(p => `<item><title>${x(p.title)}</title><link>${SITE}/${p.path}</link><guid>${SITE}/${p.path}</guid>` +
      `<pubDate>${p.date.toUTCString()}</pubDate><description>${x(p.html.replace(/(src|href)="\//g, `$1="${SITE}/`))}</description></item>`).join('\n') +
    '\n</channel></rss>\n');

  if (!THOUGHTS_DIR) await rm(src, {recursive: true, force: true});
  return [...listPaths, 'thoughts/topics/', ...posts.map(p => p.path)];
}
