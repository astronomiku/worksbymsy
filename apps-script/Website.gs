// Works by MSY • website connector for worksbymsy.com (Cloudflare Pages)
//
// Add this as a NEW file in the same Apps Script project as your storefront.
// Before saving, DELETE the old doGet() function from your storefront file.
// This file has its own doGet() that still serves the old shop page,
// so the Google Sites embed keeps working until you switch over.
//
// One-time setup (run from the editor, in this order):
//   1. Project Settings → Script properties → add  deployHook = <Cloudflare deploy hook URL>
//   2. Run setupWebsite()  (asks for Drive permission for payment screenshots)
//   3. Deploy → Manage deployments → Edit → Version: New version → Deploy
//      (keep "Execute as: Me" and "Who has access: Anyone")

const PAYMENTS = ['Received','Order Number','GCash reference','Order total','Screenshot','Check'];

function doGet(e) {
  const action = e && e.parameter && e.parameter.action;
  if (action === 'catalog') return json_(siteCatalog_());
  if (action === 'stock') {
    try { return json_(stockSummary()); } catch (_) { return json_([]); }
  }
  return HtmlService.createHtmlOutput(shop_()).setTitle('Works by MSY • Shop')
    .addMetaTag('viewport','width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

// The website sends JSON as text/plain, so browsers skip the CORS preflight.
function doPost(e) {
  let data;
  try { data = JSON.parse(e.postData.contents); }
  catch (_) { return json_({error:'Please reload the page and try again.'}); }
  if (data && data.action === 'order') return json_(order(data.order));
  if (data && data.action === 'proof') return json_(paymentProof_(data));
  return json_({error:'Please reload the page and try again.'});
}

function json_(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}

// Read by the Cloudflare build. Same data the old shop loaded, plus the QR.
function siteCatalog_() {
  try {
    const data = getCatalog();
    data.gcash = 'data:image/jpeg;base64,' + Utilities.base64Encode(gcashImage_().getBytes());
    data.published = new Date().toISOString();
    return data;
  } catch (e) {
    console.error(String(e));
    return {error:'Catalog unavailable.'};
  }
}

// ---------- Payment screenshots ----------

function proofFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('proofFolder');
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (_) { /* recreate below */ }
  }
  const folder = DriveApp.createFolder('Works by MSY • Payment screenshots');
  props.setProperty('proofFolder', folder.getId());
  return folder;
}

function paymentProof_(data) {
  const fail = 'Check your order number and the email you used for the order.';
  const ref = String(data.ref || '').trim().toUpperCase();
  const email = String(data.email || '').trim().toLowerCase();
  const gcashRef = String(data.gcashRef || '').replace(/[\s-]+/g, '');
  if (!/^MSY-[0-9A-F]{8}-[0-9A-F]{3}$/.test(ref) || !singleEmail_(email)) return {error:fail};
  if (!/^[0-9]{6,20}$/.test(gcashRef)) return {error:'Enter the GCash reference number. It is the long number on your receipt.'};
  const match = /^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(String(data.image || ''));
  if (!match) return {error:'Attach your payment screenshot as a JPEG or PNG.'};
  const bytes = Utilities.base64Decode(match[2]);
  const isJpeg = bytes[0] === -1 && bytes[1] === -40;
  const isPng = bytes[0] === -119 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71;
  if ((!isJpeg && !isPng) || bytes.length < 2000) return {error:'That file does not look like a screenshot. Please try again.'};
  if (bytes.length > 5 * 1024 * 1024) return {error:'That image is too large. Please send a smaller screenshot.'};
  try {
    return locked_(() => {
      const book = book_(), orders = book.getSheetByName('Orders');
      const count = orders.getLastRow() - 1;
      const hit = count > 0 && orders.getRange(2, 2, count, 1)
        .createTextFinder(ref).matchEntireCell(true).findNext();
      if (!hit) return {error:fail};
      const row = hit.getRow();
      const r = orders.getRange(row, 1, 1, 20).getValues()[0];
      if (String(r[3]).replace(/^'/, '').trim().toLowerCase() !== email) return {error:fail};
      const status = String(r[13]).trim();
      if (['Paid','Preparing','Shipped','Completed'].includes(status)) return {error:'This order is already marked as paid. Thank you!'};
      if (status === 'Cancelled') return {error:'This order was cancelled. Please email Michiko before paying.'};
      if (r[16] === 'International' && status !== 'Awaiting Payment') return {error:'Please wait for the shipping quote before paying.'};
      const payments = tab_(book, 'Payments', PAYMENTS);
      const earlier = rows_(payments, 2).filter(x => x[1] === ref).length;
      if (earlier >= 3) return {error:'This order already has payment screenshots. Please email Michiko.'};
      const name = ref + '-' + (earlier + 1) + (isJpeg ? '.jpg' : '.png');
      const file = proofFolder_().createFile(Utilities.newBlob(bytes, isJpeg ? 'image/jpeg' : 'image/png', name));
      const hold = r[19];
      const expired = hold instanceof Date && hold.getTime() < Date.now();
      payments.appendRow([new Date(), ref, plain_(gcashRef), r[12], file.getUrl(),
        expired ? 'Hold expired · check stock, then verify in GCash' : 'Verify in GCash, then set Orders status to Paid']);
      SpreadsheetApp.flush();
      try {
        const php = n => typeof n === 'number' ? '₱' + n.toLocaleString('en-PH', {minimumFractionDigits:2}) : String(n);
        MailApp.sendEmail({
          to: OWNER, replyTo: email,
          subject: 'Payment screenshot · ' + ref,
          body: ['Order ' + ref, 'Order total: ' + php(r[12]), 'GCash reference: ' + gcashRef, '',
            expired ? 'The 48-hour hold has expired. Check that the items are still available.' : '',
            'Before marking this order Paid, open GCash and confirm that this reference number and the exact amount are in your transaction history. A screenshot alone is not proof of payment.',
            '', 'Screenshot: ' + file.getUrl()].filter(Boolean).join('\n'),
          attachments: [file.getBlob()]
        });
      } catch (_) { console.warn('Owner email for payment ' + ref + ' failed. The Payments tab has the record.'); }
      return {ok:true};
    });
  } catch (e) {
    console.error(String(e));
    return {error:'The upload did not go through. Please try again, or email the screenshot to Michiko.'};
  }
}

// ---------- Publishing to Cloudflare ----------

function setupWebsite() {
  owner_();
  const hook = PropertiesService.getScriptProperties().getProperty('deployHook');
  if (!/^https:\/\/api\.cloudflare\.com\//.test(hook || '')) {
    throw Error('Add the script property deployHook with your Cloudflare deploy hook URL first.');
  }
  proofFolder_();
  locked_(() => tab_(book_(), 'Payments', PAYMENTS));
  const triggers = ScriptApp.getProjectTriggers();
  if (!triggers.some(t => t.getHandlerFunction() === 'autoPublish_')) {
    ScriptApp.newTrigger('autoPublish_').timeBased().everyMinutes(15).create();
  }
  publish_(true);
  console.log('Website connected. Edits to Products and Shipping publish automatically within about 15 minutes.');
}

// Run this after changing only a photo, or whenever you want the site updated now.
function publishSite() {
  owner_();
  publish_(true);
  console.log('Publishing started. The site updates in about a minute.');
}

function autoPublish_() {
  try { publish_(false); } catch (e) { console.warn(String(e)); }
}

function publish_(force) {
  const props = PropertiesService.getScriptProperties();
  const hook = props.getProperty('deployHook');
  if (!hook) throw Error('Missing deployHook script property.');
  const signature = siteSignature_();
  if (!force && signature === props.getProperty('publishedSignature')) return false;
  const response = UrlFetchApp.fetch(hook, {method:'post', muteHttpExceptions:true});
  if (response.getResponseCode() >= 300) throw Error('Cloudflare did not accept the deploy hook (' + response.getResponseCode() + ').');
  props.setProperty('publishedSignature', signature);
  return true;
}

// Detects text, price, stock and shipping changes. Photo-only changes need publishSite().
function siteSignature_() {
  const book = book_();
  const plain = v => v && typeof v.getContentUrl === 'function'
    ? 'image:' + (v.getAltTextTitle() || '') + (v.getUrl() || '')
    : v instanceof Date ? v.getTime() : v;
  const sheets = ['Products','Shipping'].map(name => {
    const s = book.getSheetByName(name);
    return s ? s.getDataRange().getValues().map(row => row.map(plain)) : null;
  });
  sheets.push(stockSummary());
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(sheets));
  return Utilities.base64Encode(digest);
}
