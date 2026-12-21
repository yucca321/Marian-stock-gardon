// Intraday + night-session snapshot: TWSE MIS (stocks/index, day only) + TAIFEX MIS (TXF near month).
// Run by GitHub Actions every 5 min during Taiwan day session (08:45-13:50) AND night session
// (15:00-05:00 next day, TAIFEX after-hours); writes intraday.json with session + source + time.
// No Muse tokens: plain public-source fetch. Post-market data stays in data.json (07:30/16:30).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const now = new Date();
const tp = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Taipei' }));
const mins = tp.getHours() * 60 + tp.getMinutes();
const day = tp.getDay(); // Taipei weekday
const daySession = day >= 1 && day <= 5 && mins >= 8 * 60 + 45 && mins <= 13 * 60 + 50;
// Night session 15:00-05:00: Mon-Fri evenings, Tue-Sat early mornings (belongs to next trading day)
const nightSession = (day >= 1 && day <= 5 && mins >= 15 * 60) || (day >= 2 && day <= 6 && mins <= 5 * 60);
const session = daySession ? 'day' : nightSession ? 'night' : 'closed';
if (session === 'closed' && !process.env.FORCE) { console.log('outside day/night session, skip'); process.exit(0); }

// codes: embedded screening/tracking universe parsed from index.html
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const codes = [...new Set([...html.matchAll(/S\("([0-9A-Z]{4,6})"/g)].map(m => m[1]))];
const ex = ['tse_t00.tw', 'otc_o00.tw', ...codes.flatMap(c => [`tse_${c}.tw`, `otc_${c}.tw`])];

async function getJSON(url, opts) {
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch(url, { ...opts, headers: { 'User-Agent': 'Mozilla/5.0', ...(opts?.headers || {}) }, signal: AbortSignal.timeout(20000) });
      const t = await r.text();
      return JSON.parse(t.slice(t.indexOf('{')));
    } catch (e) { if (i) throw e; await new Promise(s => setTimeout(s, 3000)); }
  }
}
const num = v => { const n = parseFloat(v); return isFinite(n) ? n : null; };

const out = { updatedAt: now.toISOString(), timezone: 'Asia/Taipei', session, source: session === 'night' ? 'TAIFEX MIS night session via GitHub Actions (stocks/index = day close, preserved)' : 'TWSE MIS + TAIFEX MIS via GitHub Actions', stocks: {}, errors: [] };

try {
  if (session === 'night') throw new Error('night session: TWSE closed, day values preserved below');
  const j = await getJSON(`https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=${ex.join('|')}&json=1&delay=0`);
  for (const m of j.msgArray || []) {
    if (!m.c) continue;
    const price = num(m.z) ?? num(m.trade?.z) ?? num(m.b?.split('_')[0]);
    const prev = num(m.y);
    const rec = { name: m.n, price, prev, chg: price && prev ? +((price / prev - 1) * 100).toFixed(2) : null,
      open: num(m.o), high: num(m.h), low: num(m.l), volume: num(m.v) != null ? num(m.v) * 1000 : null, time: m.t || m['%'] };
    if (m.c === 't00') out.index = rec;
    else if (m.c === 'o00') out.otcIndex = rec;
    else if (price) out.stocks[m.c] = rec;
  }
} catch (e) { if (session !== 'night') out.errors.push('TWSE MIS: ' + e.message); }

try {
  const mkBody = mt => JSON.stringify({ MarketType: mt, SymbolType: 'F', KindID: '1', CID: 'TXF', ExpireMonth: '', RowSize: '全部', PageNo: '', SortColumn: '', AscDesc: 'A' });
  const body = mkBody(session === 'night' ? '1' : '0'); // TAIFEX MIS: 0=regular, 1=after-hours (night)
  let j;
  try { j = await getJSON('https://mis.taifex.com.tw/futures/api/getQuoteList', { method: 'POST', headers: { 'Content-Type': 'application/json', Referer: 'https://mis.taifex.com.tw/futures/' }, body }); }
  catch { // TAIFEX MIS intermittently 520/429; curl fallback with retries (available on Actions runners)
    let lastErr;
    for (let i = 0; i < 4 && !j; i++) {
      try {
        const t = execFileSync('curl', ['-s', '-X', 'POST', '-H', 'Content-Type: application/json', '-H', 'User-Agent: Mozilla/5.0', '-H', 'Referer: https://mis.taifex.com.tw/futures/', '-d', body, 'https://mis.taifex.com.tw/futures/api/getQuoteList'], { encoding: 'utf8', timeout: 30000 });
        j = JSON.parse(t.slice(t.indexOf('{')));
      } catch (e) { lastErr = e; await new Promise(r => setTimeout(r, 5000 * (i + 1))); }
    }
    if (!j) throw lastErr;
  }
  const q = (j.RtData?.QuoteList || []).find(x => /-F$/.test(x.SymbolID || ''));
  if (q) out.futures = { name: q.DispCName, price: num(q.CLastPrice), prev: num(q.CRefPrice),
    chg: num(q.CDiffRate), open: num(q.COpenPrice), high: num(q.CHighPrice), low: num(q.CLowPrice),
    volume: num(q.CTotalVolume), time: q.CTime, date: q.CDate, session };
} catch (e) { out.errors.push('TAIFEX MIS: ' + e.message); }

// preserve last good values when a source flakes, marked stale via updatedAt of that part
try { if (existsSync(new URL('../intraday.json', import.meta.url))) {
  const prev = JSON.parse(readFileSync(new URL('../intraday.json', import.meta.url), 'utf8'));
  if (!out.index && prev.index) { out.index = prev.index; out.indexStale = prev.updatedAt; }
  if (!out.futures && prev.futures) { out.futures = prev.futures; out.futuresStale = prev.updatedAt; }
  if (!Object.keys(out.stocks).length && prev.stocks) out.stocks = prev.stocks;
} } catch {}
if (out.futures?.price && out.index?.price) out.basis = Math.round(out.futures.price - out.index.price);
writeFileSync(new URL('../intraday.json', import.meta.url), JSON.stringify(out, null, 1));
console.log('intraday', out.updatedAt, 'index', out.index?.price, 'futures', out.futures?.price, 'stocks', Object.keys(out.stocks).length, out.errors);
