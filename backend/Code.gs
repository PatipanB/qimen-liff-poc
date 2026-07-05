// Qimen POC backend — Google Apps Script Web App.
// Container-bound to the POC Google Sheet (open Sheet → Extensions → Apps Script, paste this).
// Secrets live in Script Properties (Project Settings → Script Properties), not in code:
//   CHANNEL_ID   — LINE Login channel ID (client_id for token verification)
//   ADMIN_SECRET — long random string, shared only with the assistant

const PROPS = PropertiesService.getScriptProperties();
const SHEET_NAME = 'entitlements';

// Apps Script Web Apps cannot set HTTP status codes — doPost always returns 200.
// Errors go in the JSON body as { error: "..." }; the client must check the body, not the status.
function doPost(e) {
  let body;
  try {
    body = JSON.parse(e.postData.contents); // sent as text/plain to dodge CORS preflight, parse manually
  } catch (err) {
    return json_({ error: 'bad_json' });
  }
  try {
    if (body.action === 'checkEntitlement') return json_(checkEntitlement_(body.idToken));
    if (body.action === 'adminGrant') return json_(adminGrant_(body));
    return json_({ error: 'unknown_action' });
  } catch (err) {
    return json_({ error: String(err) });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// --- checkEntitlement ---

function checkEntitlement_(idToken) {
  if (!idToken) return { error: 'missing_id_token' };
  const claims = verifyIdToken_(idToken);
  if (!claims) return { error: 'invalid_token' }; // includes expired tokens — client should re-login
  const row = findByUserId_(claims.sub);
  if (row && row.expiresAt && asDate_(row.expiresAt) >= startOfToday_()) {
    return { tier: 'pro', expiresAt: fmtDate_(row.expiresAt), userId: claims.sub };
  }
  return { tier: 'free', userId: claims.sub }; // userId echoed so the demo page doubles as the §7 onboarding page
}

// LINE verifies signature, expiry, AND that aud === client_id for us. Anything wrong → non-200.
function verifyIdToken_(idToken) {
  const res = UrlFetchApp.fetch('https://api.line.me/oauth2/v2.1/verify', {
    method: 'post',
    payload: {
      id_token: idToken,
      client_id: PROPS.getProperty('CHANNEL_ID'),
    },
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) return null;
  return JSON.parse(res.getContentText()); // { sub, aud, exp, name, ... }
}

// --- adminGrant ---

function adminGrant_(body) {
  const secret = PROPS.getProperty('ADMIN_SECRET');
  if (!secret || body.secret !== secret) return { error: 'forbidden' }; // web app is public — this is the only gate
  if (!body.lineUserId || !body.months) return { error: 'missing_fields' };

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sheet = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
    const data = sheet.getDataRange().getValues();
    const col = headerIndex_(data[0]);
    const today = startOfToday_();
    const expires = new Date(today);
    expires.setMonth(expires.getMonth() + Number(body.months));

    let rowIdx = -1;
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][col.line_user_id]).trim() === body.lineUserId) { rowIdx = i; break; }
    }
    if (rowIdx === -1) {
      rowIdx = data.length;
      sheet.getRange(rowIdx + 1, col.line_user_id + 1).setValue(body.lineUserId);
    }
    sheet.getRange(rowIdx + 1, col.start_date + 1).setValue(today);
    sheet.getRange(rowIdx + 1, col.expires_at + 1).setValue(expires);
    sheet.getRange(rowIdx + 1, col.status_label + 1).setValue('PRO ' + body.months + 'mo');
    sheet.getRange(rowIdx + 1, col.granted_reason + 1).setValue(body.reason || 'paid');
    return { ok: true, expiresAt: fmtDate_(expires) };
  } finally {
    lock.releaseLock();
  }
}

// --- sheet helpers ---

function findByUserId_(sub) {
  const sheet = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
  const data = sheet.getDataRange().getValues();
  const col = headerIndex_(data[0]);
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][col.line_user_id]).trim() === sub) {
      return { expiresAt: data[i][col.expires_at] };
    }
  }
  return null; // ponytail: full scan, fine under 100 rows; index it if the sheet ever grows past thousands
}

function headerIndex_(headerRow) {
  const col = {};
  headerRow.forEach((h, i) => { col[String(h).trim()] = i; });
  return col;
}

// Dates: cells may be real Dates or typed-in text; normalize both.
// Comparison uses the script timezone — appsscript.json must say Asia/Bangkok
// or the midnight cutoff drifts by up to 7 hours.
function asDate_(v) {
  const d = v instanceof Date ? new Date(v) : new Date(String(v));
  d.setHours(0, 0, 0, 0);
  return d;
}

function startOfToday_() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function fmtDate_(v) {
  return Utilities.formatDate(asDate_(v), Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

// --- runnable self-check (Run → selfTest in the editor; needs the sheet + headers to exist) ---

function selfTest() {
  const col = headerIndex_(['name', 'line_user_id', 'expires_at']);
  if (col.line_user_id !== 1) throw new Error('headerIndex_ broken');
  const past = asDate_('2020-01-01');
  const future = asDate_('2099-01-01');
  if (!(past < startOfToday_())) throw new Error('past date not expired');
  if (!(future >= startOfToday_())) throw new Error('future date not pro');
  if (fmtDate_('2099-01-01') !== '2099-01-01') throw new Error('fmtDate_ broken');
  Logger.log('selfTest OK');
}
