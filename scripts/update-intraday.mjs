// Intraday + night-session snapshot: TWSE MIS (stocks/index, day only) + micro TAIEX futures near month (TMF, 微台指近一).
// Futures source (穆穆 2026-12-21: unify on WantGoo): WantGoo 微台指近一 WTMP& page,
// fetched server-side by GitHub Actions (browser CORS/bot rules don't apply to page; page reads
// intraday.json). TAIFEX MIS is 429 rate-limited, so it is only a labelled fallback, then
// TAIFEX daily market report (day-session last trade, never passed off as night live).
// Cnyes only carries TXF (大台指期, TWF:TXF:FUTURES verified 2026-12-21; TWF:TMF:FUTURES 404) so it is NOT used for 微台.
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

const out = { updatedAt: now.toISOString(), timezone: 'Asia/Taipei', session, source: session === 'night' ? '玩股網微台指近一 WTMP&（夜盤）via GitHub Actions（個股/加權=日盤收盤保留）' : '玩股網微台指近一 WTMP&＋TWSE MIS via GitHub Actions', stocks: {}, errors: [] };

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


// ---- 玩股網微台指近一 WTMP& (primary, 穆穆 2026-12-21) ----
async function fetchWantGooTmf() {
  const url = 'https://www.wantgoo.com/futures/wtmp&';
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', 'Accept': 'text/html,application/xhtml+xml', 'Accept-Language': 'zh-TW,zh;q=0.9' }, signal: AbortSignal.timeout(25000) });
  if (!r.ok) throw new Error('WantGoo HTTP ' + r.status);
  const html = await r.text();
  const text = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
  const n = v => num(String(v ?? '').replaceAll(',', ''));
  // embedded JSON / meta patterns first, then visible quote block near WTMP/微型台指
  let price = null, chg = null, chgPoints = null, open = null, high = null, low = null, volume = null, time = null;
  const jm = html.match(/"(?:close|last|price|Close|LastPrice)"\s*:\s*"?([0-9]{4,6}(?:\.[0-9]+)?)/);
  if (jm && n(jm[1]) > 10000) price = n(jm[1]);
  const block = (text.match(/(?:微型台指|微台指|WTMP)[\s\S]{0,600}/) || [text])[0];
  if (!price) { const m = block.match(/([0-9]{2},[0-9]{3}(?:\.[0-9]+)?)/); if (m) price = n(m[1]); }
  const pct = block.match(/([+-]?[0-9]+(?:\.[0-9]+)?)\s*%/); if (pct) chg = n(pct[1]);
  const grab = (re) => { const m = block.match(re); return m ? n(m[1]) : null; };
  open = grab(/開盤?\s*[:：]?\s*([0-9]{2},?[0-9]{3})/); high = grab(/最高\s*[:：]?\s*([0-9]{2},?[0-9]{3})/);
  low = grab(/最低\s*[:：]?\s*([0-9]{2},?[0-9]{3})/); volume = grab(/成交量?\s*[:：]?\s*([0-9,]+)\s*口/);
  const tm = block.match(/(\d{1,2}:\d{2}(?::\d{2})?)/); if (tm) time = tm[1].length === 5 ? tm[1] + ':00' : tm[1];
  if (!price || price < 10000) throw new Error('WantGoo page parsed no 微台 price (JS-rendered/bot page, len=' + html.length + ')');
  if (chg != null && price) chgPoints = Math.round(price - price / (1 + chg / 100));
  const tpDate = tp.toLocaleDateString('en-CA');
  const dataTime = time ? new Date(tpDate + 'T' + time + '+08:00').toISOString() : now.toISOString();
  return { name: '微台指近一', code: 'TMF', contract: 'WTMP&', dispName: '玩股網微台指近一 WTMP&',
    price, prev: chgPoints != null ? price - chgPoints : null, chg, chgPoints, open, high, low, volume,
    time, date: tpDate.replaceAll('-', ''), dataTime, fetchedAt: now.toISOString(), session,
    source: '玩股網微台指近一 WTMP&' + (session === 'night' ? '（夜盤）' : ''), sourceUrl: url };
}

// ---- 微台指近一 TAIFEX MIS (fallback; 429 rate-limited 2026-12-21) ----
async function fetchTaifexMisTmf() {
  const body = JSON.stringify({ MarketType: session === 'night' ? '1' : '0', SymbolType: 'F', KindID: '1', CID: 'TMF', ExpireMonth: '', RowSize: '全部', PageNo: '', SortColumn: '', AscDesc: 'A' });
  let j, lastErr;
  try { j = await getJSON('https://mis.taifex.com.tw/futures/api/getQuoteList', { method: 'POST', headers: { 'Content-Type': 'application/json', Referer: 'https://mis.taifex.com.tw/futures/' }, body }); }
  catch (e) { lastErr = e; }
  if (!j) { // TAIFEX MIS intermittently 520/429/Cloudflare; curl fallback with retries (available on Actions runners)
    for (let i = 0; i < 2 && !j; i++) {
      try {
        const t = execFileSync('curl', ['-s', '-X', 'POST', '-H', 'Content-Type: application/json', '-H', 'User-Agent: Mozilla/5.0', '-H', 'Referer: https://mis.taifex.com.tw/futures/', '-d', body, 'https://mis.taifex.com.tw/futures/api/getQuoteList'], { encoding: 'utf8', timeout: 15000 });
        j = JSON.parse(t.slice(t.indexOf('{')));
      } catch (e) { lastErr = e; await new Promise(r => setTimeout(r, 3000 * (i + 1))); }
    }
  }
  if (!j) throw lastErr || new Error('no response');
  const list = (j.RtData?.QuoteList || []).filter(x => num(x.CLastPrice) > 10000);
  if (!list.length) throw new Error('QuoteList empty/no priced TMF rows, symbols=' + (j.RtData?.QuoteList || []).map(x => x.SymbolID).join(',').slice(0, 200));
  const expireOf = x => { const m = /(\d{6})/.exec(String(x.SymbolID || '') + ' ' + String(x.DispCName || '')); return m ? m[1] : '999999'; };
  list.sort((a, b) =>
    (String(b.DispCName || '').includes('近一') - String(a.DispCName || '').includes('近一')) ||
    expireOf(a).localeCompare(expireOf(b)) ||
    (num(b.CTotalVolume) || 0) - (num(a.CTotalVolume) || 0));
  const q = list[0];
  const cd = String(q.CDate || ''), ct = String(q.CTime || '').padStart(6, '0');
  const hasTime = /^\d{8}$/.test(cd) && /^\d{6}$/.test(ct);
  const dataTime = hasTime ? new Date(`${cd.slice(0,4)}-${cd.slice(4,6)}-${cd.slice(6,8)}T${ct.slice(0,2)}:${ct.slice(2,4)}:${ct.slice(4,6)}+08:00`).toISOString() : now.toISOString();
  return { name: '微台指近一', code: 'TMF', contract: q.SymbolID || ('TMF ' + expireOf(q)), dispName: q.DispCName || null,
    price: num(q.CLastPrice), prev: num(q.CRefPrice), chg: num(q.CDiffRate), chgPoints: num(q.CDiff),
    open: num(q.COpenPrice), high: num(q.CHighPrice), low: num(q.CLowPrice),
    volume: num(q.CTotalVolume), time: hasTime ? `${ct.slice(0,2)}:${ct.slice(2,4)}:${ct.slice(4,6)}` : null, date: cd || null,
    dataTime, fetchedAt: now.toISOString(), session,
    source: session === 'night' ? '期交所 MIS 盤後交易（夜盤）微台指近一 TMF' : '期交所 MIS 一般交易微台指近一 TMF',
    sourceUrl: 'https://mis.taifex.com.tw/futures/' };
}

// Fallback (verified 2026-12-21 16:25 Taipei): TAIFEX daily market report TMF rows, e.g.
// TMF 202701 last 39883 settlement 39892. This is the day-session last trade, NOT a night live
// quote, and is labelled as such; it only fills in when MIS returns nothing.
async function fetchTaifexDailyTmf() {
  const tpDate = tp.toLocaleDateString('en-CA'); // YYYY-MM-DD Taipei
  const qd = tpDate.replaceAll('-', '/');
  const url = `https://www.taifex.com.tw/cht/3/futDailyMarketReport?queryType=2&marketCode=0&commodity_id=TMF&queryDate=${qd}`;
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(25000) });
  const html = await r.text();
  const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map(m =>
    [...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(c => c[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()));
  const curYm = tpDate.slice(0, 4) + tpDate.slice(5, 7);
  const cand = rows.filter(c => c[0] === 'TMF' && /^\d{6}$/.test(c[1] || '') && c[1] >= curYm && num(String(c[5]).replaceAll(',', '')) > 10000)
    .sort((a, b) => a[1].localeCompare(b[1]));
  if (!cand.length) throw new Error('daily report: no TMF near-month row for ' + qd);
  const c = cand[0];
  const n = v => num(String(v ?? '').replaceAll(',', '').replace(/[▲▼]/g, ''));
  const sign = v => String(v).includes('▼') ? -1 : 1;
  const price = n(c[5]), chgPoints = n(c[6]) != null ? sign(c[6]) * n(c[6]) : null;
  const afterClose = mins >= 13 * 60 + 45;
  return { name: '微台指近一', code: 'TMF', contract: 'TMF ' + c[1], dispName: '微型臺指期貨 ' + c[1],
    price, prev: price != null && chgPoints != null ? price - chgPoints : n(c[11]),
    chg: n(c[7]) != null ? sign(c[7]) * n(c[7]) : null, chgPoints,
    open: n(c[2]), high: n(c[3]), low: n(c[4]), volume: n(c[9]),
    time: afterClose ? '13:45:00' : null, date: tpDate.replaceAll('-', ''),
    dataTime: afterClose ? new Date(tpDate + 'T13:45:00+08:00').toISOString() : now.toISOString(),
    fetchedAt: now.toISOString(), session,
    source: '期交所每日交易行情（一般交易時段最後成交，備援；非夜盤即時）微台指近一 TMF ' + c[1],
    sourceUrl: url, fallback: true };
}

// Dual source (穆穆 2026-12-21): day session TAIFEX, night session WantGoo WTMP& (微台近一).
// WTXP& is 大台台指期盤後, NOT 微台 — never substituted; 微台近一 is the quoted contract.
const primary = session === 'night' ? fetchWantGooTmf : fetchTaifexMisTmf;
const secondary = session === 'night' ? fetchTaifexMisTmf : fetchWantGooTmf;
try { out.futures = await primary(); }
catch (e) {
  out.errors.push((session === 'night' ? 'WantGoo WTMP&: ' : 'TAIFEX MIS TMF: ') + String(e.message).slice(0, 160));
  try { out.futures = await secondary(); }
  catch (e2) {
    out.errors.push((session === 'night' ? 'TAIFEX MIS TMF: ' : 'WantGoo WTMP&: ') + String(e2.message).slice(0, 160));
    try { out.futures = await fetchTaifexDailyTmf(); }
    catch (e3) { out.errors.push('TAIFEX daily TMF fallback: ' + e3.message); }
  }
}

if (out.futures?.source) out.source = out.futures.source + ' via GitHub Actions' + (session === 'night' ? '（個股/加權=日盤收盤保留）' : '');
// preserve last good values when a source flakes, marked stale via updatedAt of that part
try { if (existsSync(new URL('../intraday.json', import.meta.url))) {
  const prev = JSON.parse(readFileSync(new URL('../intraday.json', import.meta.url), 'utf8'));
  if (!out.index && prev.index) { out.index = prev.index; out.indexStale = prev.updatedAt; }
  const prevFutOk = prev.futures && (prev.futures.code === 'TMF' || /微台|TMF/.test(String(prev.futures.name || '') + String(prev.futures.contract || '')));
  if (prevFutOk && (!out.futures || (out.futures.fallback && prev.futures.dataTime && prev.futures.dataTime > out.futures.dataTime))) { out.futures = prev.futures; out.futuresStale = prev.futures.dataTime || prev.updatedAt; }
  if (!Object.keys(out.stocks).length && prev.stocks) out.stocks = prev.stocks;
} } catch {}
if (out.futures?.price && out.index?.price) out.basis = Math.round(out.futures.price - out.index.price);
writeFileSync(new URL('../intraday.json', import.meta.url), JSON.stringify(out, null, 1));
console.log('intraday', out.updatedAt, 'index', out.index?.price, 'futures TMF', out.futures?.price, out.futures?.contract, out.futures?.source, 'stocks', Object.keys(out.stocks).length, out.errors);
