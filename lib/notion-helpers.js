// Shared helpers for the /api endpoints.
// NEW FILE (Dec 2026). Lives outside /api so Vercel doesn't turn it into its own endpoint.
// WHY: Several endpoints repeated the same Notion fetch code, used the server's UTC date
//      (wrong after 6 PM Central), and only read the first 100 rows of a query. These
//      helpers fix those once so every endpoint behaves the same.

const NOTION_VERSION = '2022-06-28';

// Calls the Notion REST API and returns { ok, status, data }.
async function notion(path, method, apiKey, body) {
  const response = await fetch(`https://api.notion.com/v1/${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'Notion-Version': NOTION_VERSION
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await response.json();
  return { ok: response.ok, status: response.status, data };
}

// Queries a database and follows `next_cursor` until every matching row is read.
// OLD: Endpoints used a single query, so anything past the first 50-100 rows was dropped.
// NEW: Reads all pages up to `maxRows` (default 2000) so lists and totals are complete.
async function queryAll(databaseId, apiKey, body, maxRows = 2000) {
  const results = [];
  let cursor;
  do {
    const { ok, data } = await notion(`databases/${databaseId}/query`, 'POST', apiKey, {
      ...body,
      page_size: 100,
      ...(cursor ? { start_cursor: cursor } : {})
    });
    if (!ok) {
      const err = new Error(data.message || 'Notion query failed');
      err.notion = data;
      throw err;
    }
    results.push(...data.results);
    cursor = data.has_more ? data.next_cursor : undefined;
  } while (cursor && results.length < maxRows);
  return results;
}

// Today's date in Central time as YYYY-MM-DD, optionally offset by `daysBack`.
// OLD: new Date().toISOString().split('T')[0] — that is the UTC date, which rolls over
//      to tomorrow at 6 PM Central, so evening shifts vanished from "today" views.
function centralDate(daysBack = 0) {
  const d = new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(d);
  const get = (t) => parts.find(p => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

// The app stores times as "Central wall-clock time written as if it were UTC"
// (see getCentralISOString in App.js). This returns "now" in that same format so
// elapsed-time math on the server matches what drivers' phones recorded.
function centralNowAsUTC() {
  const s = new Date().toLocaleString('en-US', { timeZone: 'America/Chicago' });
  return new Date(s + ' UTC');
}

// Cleans up a typed driver name: trims, collapses spaces, capitalizes each word.
// WHY: "matt ", "Matt" and "MATT" were saved as three different drivers, so a driver
//      who typed their name slightly differently couldn't find their own open shift.
function normalizeName(name) {
  if (!name) return name;
  return String(name)
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

// Supervisor PIN check for supervisor-only endpoints.
// OLD: No check — anyone with the link could pick "Batch Manager" and edit entries.
// NEW: When SUPERVISOR_PIN is set in Vercel, requests must send a matching
//      `x-supervisor-pin` header or they get 401.
// NOTE: If SUPERVISOR_PIN is NOT set, requests are allowed (and a warning is logged)
//      so merging this change can't lock the batch managers out before the PIN exists.
function supervisorAuthorized(req) {
  const expected = process.env.SUPERVISOR_PIN;
  if (!expected) {
    console.warn('SUPERVISOR_PIN is not set — supervisor endpoints are unprotected.');
    return true;
  }
  const sent = req.headers['x-supervisor-pin'] || '';
  return String(sent) === String(expected);
}

function rejectUnauthorized(res) {
  return res.status(401).json({
    success: false,
    error: 'Supervisor PIN required',
    message: 'Your supervisor session has expired or the PIN is wrong. Log out and log back in.'
  });
}

// Standard CORS headers. Adds x-supervisor-pin to the allowed request headers.
function setCors(res, methods) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('Access-Control-Allow-Headers', 'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, x-supervisor-pin');
}

module.exports = {
  notion,
  queryAll,
  centralDate,
  centralNowAsUTC,
  normalizeName,
  supervisorAuthorized,
  rejectUnauthorized,
  setCors
};
