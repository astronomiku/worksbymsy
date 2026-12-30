// Works by MSY · shared helpers for the shop and the payment page.

// Same rules as shippingFee_ in the Apps Script. The server checks the fee again.
function shippingFee(cfg, cart, zone) {
  const z = cfg.zones.indexOf(zone);
  if (z < 0 || !cart.length) return null;
  if (zone === 'International') return 'quote';
  let total = 0, cards = false, paintings = 0, sum = 0, highest = 0, missing = false, priced = true;
  for (const line of cart) {
    const row = cfg.items.find(item => item.sku === line.sku);
    if (!row) return null;
    if (line.cents === null) priced = false;
    else total += line.cents * line.qty;
    if (row.card && cards) continue;
    if (row.card) cards = true;
    else paintings += line.qty;
    const fee = row.fees[z];
    if (!Number.isSafeInteger(fee) || fee < 0) missing = true;
    else {
      highest = Math.max(highest, fee);
      sum += fee * (row.card ? 1 : line.qty);
    }
  }
  if (z === 0 && priced && total >= cfg.threshold) return 0;
  if (missing) return null;
  if (paintings + Number(cards) <= 1 || cfg.policy === 'Add fees') return sum;
  if (cfg.policy === 'Highest fee') return highest;
  return null;
}

// Turns the Description cell into paragraphs. A line with only --- becomes a divider.
// A short one-line paragraph with no closing punctuation becomes a small heading,
// e.g. "What you'll receive" or "CARE AND FRAMING".
function storyBlocks(text) {
  const blocks = [];
  const clean = String(text || '').replace(/\r/g, '').replace(/^[ \t]*-{3,}[ \t]*$/gm, '\n---\n');
  clean.split(/\n\s*\n/).forEach(chunk => {
    let lines = chunk.split('\n').map(s => s.trim()).filter(Boolean);
    // An ALL-CAPS line inside a paragraph is a heading too.
    while (lines.length > 1) {
      const k = lines.findIndex(s => s.length <= 40 && /[A-Z]/.test(s) && s === s.toUpperCase() && !/[a-z]/.test(s) && !/\d/.test(s));
      if (k < 0) break;
      if (k > 0) blocks.push({type:'p', text:lines.slice(0, k).join('\n')});
      blocks.push({type:'h4', text:lines[k]});
      lines = lines.slice(k + 1);
    }
    if (!lines.length) return;
    if (lines.length === 1 && lines[0] === '---') { blocks.push({type:'hr'}); return; }
    const one = lines.length === 1 ? lines[0] : '';
    if (blocks.length && one && one.length <= 40 && !/[.!?"”:)]$/.test(one)) blocks.push({type:'h4', text:one});
    else blocks.push({type:'p', text:lines.join('\n')});
  });
  return blocks;
}

function renderStory(node, text) {
  node.replaceChildren();
  for (const block of storyBlocks(text)) {
    const el = document.createElement(block.type);
    if (block.text) el.textContent = block.text;
    node.appendChild(el);
  }
}

function post(body) {
  return fetch(API, {
    method: 'POST',
    headers: {'Content-Type': 'text/plain;charset=utf-8'},
    body: JSON.stringify(body)
  }).then(r => r.json());
}

// Resizes a screenshot to at most 1600 px and re-encodes it as JPEG for upload.
async function shrinkImage(file) {
  if (!/^image\//.test(file.type)) throw Error('Please attach an image file.');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(Error('That image could not be opened. Please try a PNG or JPEG screenshot.'));
      i.src = url;
    });
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}

if (typeof module !== 'undefined') module.exports = {shippingFee, storyBlocks};
