// Intraday + night-session snapshot: TWSE MIS (stocks/index, day only) + TAIEX futures near month (TXF, 台指期近一).
// Futures source (穆穆 2026-12-21: unify on WantGoo): WantGoo 台指期近一 WTXP& page + Cnyes TWF:TXF:FUTURES public quote (verified night 2026-12-22 00:22 Taipei),
// fetched server-side by GitHub Actions (browser CORS/bot rules don't apply to page; page reads
// intraday.json). TAIFEX MIS is 429 rate-limited, so it is only a labelled fallback, then
// TAIFEX daily market report (day-session last trade, never passed off as night live).
// Cnyes carries TXF 台指期近一, used as night primary since WantGoo 403 / TAIFEX MIS 429 on 2026-12-22.
// Run by GitHub Actions every 5 min during Taiwan day session (08:45-13:50) AND night session
// (15:00-05:00 next day, TAIFEX after-hours); writes intraday.json with session + source + time.
// No Muse tokens: plain public-source fetch. Post-market data stays in data.json (07:30/16:30).
// Asia reference (2026-12-23 穆穆): Nikkei225+KOSPI fetched here every 5 min into intraday.json asia
// (Taipei 08:00 open, ~08:20 read); premarket session included so 08:00-08:45 updates flow. data.json asia stays fallback.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const now = new Date();
const tp = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Taipei' }));
const mins = tp.getHours() * 60 + tp.getMinutes();
const day = tp.getDay(); // Taipei weekday
const daySession = day >= 1 && day <= 5 && mins >= 8 * 60 + 45 && mins <= 13 * 60 + 50;
// Night session 15:00-05:00: Mon-Fri evenings, Tue-Sat early mornings (belongs to next trading day)
const nightSession = (day >= 1 && day <= 5 && mins >= 15 * 60) || (day >= 2 && day <= 6 && mins <= 5 * 60);
const premarket = day>=1 && day<=5 && mins>5*60 && mins<8*60+45; // 05:00-08:45 盤前:抓夜盤收盤,不跳過(2026-12-23修)
const session = daySession ? 'day' : nightSession ? 'night' : premarket ? 'premarket' : 'closed';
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

const out = { updatedAt: now.toISOString(), timezone: 'Asia/Taipei', session, source: session === 'premarket' ? '台指期近一夜盤收盤（盤前）via GitHub Actions' : session === 'night' ? '台指期近一夜盤（鉅亨/玩股網WTXP&/期交所）via GitHub Actions（個股/加權=日盤收盤保留）' : '台指期近一（期交所/鉅亨/玩股網WTXP&）＋TWSE MIS via GitHub Actions', stocks: {}, errors: [] };

try {
  if (session === 'night'||session==='premarket') throw new Error('night/premarket: TWSE closed, day values preserved below');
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
} catch (e) { if (session !== 'night' && session !== 'premarket') out.errors.push('TWSE MIS: ' + e.message); }
// ---- 鉅亨個股批次直抓（2026-12-30 與小房間同步）：選股池全檔、只收台北今天報價 ----
// TWSE MIS 固定名單缺檔且常空回應；Cnyes TWS:代碼:STOCK 80檔一批（上市/上櫃/ETF同格式，實測通）。
async function fetchCnyesStocks() {
  if (session === 'night' || session === 'premarket') return;
  const todayTp = tp.toLocaleDateString('en-CA');
  const syms = ['TSE:TSE01:INDEX', ...codes.map(c => `TWS:${c}:STOCK`)];
  let got = 0;
  for (let i = 0; i < syms.length; i += 80) {
    const batch = syms.slice(i, i + 80);
    const j = await getJSON('https://ws.api.cnyes.com/ws/api/v1/quote/quotes/' + batch.join(','));
    for (const q of j.data || []) {
      const epoch = num(q['200007']); if (!epoch) continue;
      const dt = new Date(epoch * 1000);
      if (dt.toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' }) !== todayTp) continue; // 只收今天，昨收不冒充盤中
      const price = num(q['6']); if (!price) continue;
      const rec = { name: q['200009'] || null, price, prev: num(q['21']), chg: num(q['56']),
        open: num(q['19']), high: num(q['12']), low: num(q['13']),
        volume: num(q['200013']) != null ? num(q['200013']) * 1000 : null,
        time: dt.toLocaleTimeString('en-GB', { timeZone: 'Asia/Taipei', hour12: false }),
        date: todayTp.replaceAll('-', ''), dataTime: dt.toISOString() };
      if (String(q['0'] || '').includes('TSE01')) out.index = rec;
      else if (q['200010']) { out.stocks[q['200010']] = rec; got++; }
    }
  }
  if (!got) throw new Error('Cnyes stocks empty');
  out.stockSource = '鉅亨個股批次報價（今天盤中）';
}
try { await fetchCnyesStocks(); } catch (e) { out.errors.push('Cnyes stocks: ' + String(e.message).slice(0, 120)); }

// ---- 歐美期貨比較條（2026-12-30 與小房間同步）：Yahoo 公開 chart，標交易中/收盤/停住 ----
async function fetchGlobal() {
  const SYMS = [['ES','標普期貨','ES=F'],['NQ','那指100期貨','NQ=F'],['YM','道瓊期貨','YM=F'],['SOX','費半','^SOX'],['TSM','台積電ADR','TSM'],['DAX','德國DAX','^GDAXI'],['FTSE','英國FTSE','^FTSE'],['CAC','法國CAC40','^FCHI'],['STOXX','歐洲Stoxx50','^STOXX50E'],['DXY','美元指數','DX-Y.NYB'],['TNX','美10年債殖利率','^TNX'],['VIX','VIX','^VIX'],['BTC','比特幣','BTC-USD']];
  const rows = await Promise.all(SYMS.map(async ([key, name, sym]) => {
    try {
      const j = await getJSON(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=5m&range=1d`);
      const m = j?.chart?.result?.[0]?.meta; if (!m || m.regularMarketPrice == null) return { key, name, status: 'unverified' };
      const t = (m.regularMarketTime || 0) * 1000, ageMin = (Date.now() - t) / 60000;
      const per = m.currentTradingPeriod?.regular;
      const inSession = per ? (Date.now() / 1000 >= per.start && Date.now() / 1000 <= per.end) : ageMin <= 30;
      return { key, name, price: m.regularMarketPrice, chg: m.regularMarketChangePercent ?? null,
        time: new Date(t).toISOString(), status: !inSession ? 'closed' : ageMin > 30 ? 'stale' : 'live' };
    } catch (e) { return { key, name, status: 'unverified' }; }
  }));
  return { updatedAt: new Date().toISOString(), rows };
}
try { out.global = await fetchGlobal(); } catch (e) { out.errors.push('global: ' + String(e.message).slice(0, 120)); }



// ---- 玩股網台指期近一 WTXP&, 穆穆 2026-12-21) ----
async function fetchWantGooTxf() {
  const url = 'https://www.wantgoo.com/futures/wtxp&';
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
  const block = (text.match(/(?:台指期|臺指期|WTXP)[\s\S]{0,600}/) || [text])[0];
  if (!price) { const m = block.match(/([0-9]{2},[0-9]{3}(?:\.[0-9]+)?)/); if (m) price = n(m[1]); }
  const pct = block.match(/([+-]?[0-9]+(?:\.[0-9]+)?)\s*%/); if (pct) chg = n(pct[1]);
  const grab = (re) => { const m = block.match(re); return m ? n(m[1]) : null; };
  open = grab(/開盤?\s*[:：]?\s*([0-9]{2},?[0-9]{3})/); high = grab(/最高\s*[:：]?\s*([0-9]{2},?[0-9]{3})/);
  low = grab(/最低\s*[:：]?\s*([0-9]{2},?[0-9]{3})/); volume = grab(/成交量?\s*[:：]?\s*([0-9,]+)\s*口/);
  const tm = block.match(/(\d{1,2}:\d{2}(?::\d{2})?)/); if (tm) time = tm[1].length === 5 ? tm[1] + ':00' : tm[1];
  if (!price || price < 10000) throw new Error('WantGoo page parsed no 台指期 price (JS-rendered/bot page, len=' + html.length + ')');
  if (chg != null && price) chgPoints = Math.round(price - price / (1 + chg / 100));
  const tpDate = tp.toLocaleDateString('en-CA');
  const dataTime = time ? new Date(tpDate + 'T' + time + '+08:00').toISOString() : now.toISOString();
  return { name: '台指期近一', code: 'TXF', contract: 'WTXP&', dispName: '玩股網台指期近一 WTXP&',
    price, prev: chgPoints != null ? price - chgPoints : null, chg, chgPoints, open, high, low, volume,
    time, date: tpDate.replaceAll('-', ''), dataTime, fetchedAt: now.toISOString(), session,
    source: '玩股網台指期近一 WTXP&' + (session === 'night' ? '（夜盤）' : ''), sourceUrl: url };
}

// ---- 台指期近一 TAIFEX MIS (fallback; 429 rate-limited 2026-12-21) ----
async function fetchTaifexMisTxf() {
  const body = JSON.stringify({ MarketType: session === 'night' ? '1' : '0', SymbolType: 'F', KindID: '1', CID: 'TXF', ExpireMonth: '', RowSize: '全部', PageNo: '', SortColumn: '', AscDesc: 'A' });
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
  if (!list.length) throw new Error('QuoteList empty/no priced TXF rows, symbols=' + (j.RtData?.QuoteList || []).map(x => x.SymbolID).join(',').slice(0, 200));
  const expireOf = x => { const m = /(\d{6})/.exec(String(x.SymbolID || '') + ' ' + String(x.DispCName || '')); return m ? m[1] : '999999'; };
  list.sort((a, b) =>
    (String(b.DispCName || '').includes('近一') - String(a.DispCName || '').includes('近一')) ||
    expireOf(a).localeCompare(expireOf(b)) ||
    (num(b.CTotalVolume) || 0) - (num(a.CTotalVolume) || 0));
  const q = list[0];
  const cd = String(q.CDate || ''), ct = String(q.CTime || '').padStart(6, '0');
  const hasTime = /^\d{8}$/.test(cd) && /^\d{6}$/.test(ct);
  const dataTime = hasTime ? new Date(`${cd.slice(0,4)}-${cd.slice(4,6)}-${cd.slice(6,8)}T${ct.slice(0,2)}:${ct.slice(2,4)}:${ct.slice(4,6)}+08:00`).toISOString() : now.toISOString();
  return { name: '台指期近一', code: 'TXF', contract: q.SymbolID || ('TXF ' + expireOf(q)), dispName: q.DispCName || null,
    price: num(q.CLastPrice), prev: num(q.CRefPrice), chg: num(q.CDiffRate), chgPoints: num(q.CDiff),
    open: num(q.COpenPrice), high: num(q.CHighPrice), low: num(q.CLowPrice),
    volume: num(q.CTotalVolume), time: hasTime ? `${ct.slice(0,2)}:${ct.slice(2,4)}:${ct.slice(4,6)}` : null, date: cd || null,
    dataTime, fetchedAt: now.toISOString(), session,
    source: session === 'night' ? '期交所 MIS 盤後交易（夜盤）台指期近一 TXF' : '期交所 MIS 一般交易台指期近一 TXF',
    sourceUrl: 'https://mis.taifex.com.tw/futures/' };
}

// Fallback (verified 2026-12-21 16:25 Taipei): TAIFEX daily market report TMF rows, e.g.
// TMF 202701 last 39883 settlement 39892. This is the day-session last trade, NOT a night live
// quote, and is labelled as such; it only fills in when MIS returns nothing.
async function fetchTaifexDailyTxf() {
  const tpDate = tp.toLocaleDateString('en-CA'); // YYYY-MM-DD Taipei
  const qd = tpDate.replaceAll('-', '/');
  const url = `https://www.taifex.com.tw/cht/3/futDailyMarketReport?queryType=2&marketCode=0&commodity_id=TXF&queryDate=${qd}`;
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(25000) });
  const html = await r.text();
  const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map(m =>
    [...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(c => c[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()));
  const curYm = tpDate.slice(0, 4) + tpDate.slice(5, 7);
  const cand = rows.filter(c => c[0] === 'TXF' && /^\d{6}$/.test(c[1] || '') && c[1] >= curYm && num(String(c[5]).replaceAll(',', '')) > 10000)
    .sort((a, b) => a[1].localeCompare(b[1]));
  if (!cand.length) throw new Error('daily report: no TXF near-month row for ' + qd);
  const c = cand[0];
  const n = v => num(String(v ?? '').replaceAll(',', '').replace(/[▲▼]/g, ''));
  const sign = v => String(v).includes('▼') ? -1 : 1;
  const price = n(c[5]), chgPoints = n(c[6]) != null ? sign(c[6]) * n(c[6]) : null;
  const afterClose = mins >= 13 * 60 + 45;
  return { name: '台指期近一', code: 'TXF', contract: 'TXF ' + c[1], dispName: '臺股期貨 ' + c[1],
    price, prev: price != null && chgPoints != null ? price - chgPoints : n(c[11]),
    chg: n(c[7]) != null ? sign(c[7]) * n(c[7]) : null, chgPoints,
    open: n(c[2]), high: n(c[3]), low: n(c[4]), volume: n(c[9]),
    time: afterClose ? '13:45:00' : null, date: tpDate.replaceAll('-', ''),
    dataTime: afterClose ? new Date(tpDate + 'T13:45:00+08:00').toISOString() : now.toISOString(),
    fetchedAt: now.toISOString(), session,
    source: '期交所每日交易行情（一般交易時段最後成交，備援；非夜盤即時）台指期近一 TXF ' + c[1],
    sourceUrl: url, fallback: true };
}


// ---- 鉅亨網台指期近一 TWF:TXF:FUTURES (public, no login; night verified 2026-12-22) ----
async function fetchCnyesTxf() {
  const url='https://ws.api.cnyes.com/ws/api/v1/quote/quotes/TWF:TXF:FUTURES';
  const j=await getJSON(url); const q=(j.data||[])[0];
  if(!q||!(num(q['6'])>10000)) throw new Error('Cnyes TXF no price');
  const epoch=num(q['200007']); const dataTime=epoch?new Date(epoch*1000).toISOString():now.toISOString();
  const tpT=new Date(dataTime).toLocaleTimeString('en-GB',{timeZone:'Asia/Taipei',hour12:false});
  return {name:'台指期近一',code:'TXF',contract:'TXF',dispName:'鉅亨網台指期近一',price:num(q['6']),prev:num(q['21']),chg:num(q['56']),chgPoints:num(q['11']),open:num(q['19']),high:num(q['12']),low:num(q['13']),volume:num(q['800001']),time:tpT,date:tp.toLocaleDateString('en-CA').replaceAll('-',''),dataTime,fetchedAt:now.toISOString(),session,source:'鉅亨網台指期近一公開報價（Refinitiv）'+(session==='night'?'（夜盤）':session==='premarket'?'（夜盤收盤）':''),sourceUrl:url};
}

// Sources (穆穆 2026-12-22 改台指期近一): night Cnyes -> WantGoo WTXP& -> TAIFEX MIS -> daily fallback.
// Day TAIFEX MIS -> Cnyes -> WantGoo WTXP& -> daily. Public no-login only.

// ---- 日韓參考 Nikkei225/KOSPI (Yahoo query2->query1, Stooq備援; 同 update-data 口徑) ----
async function fetchAsiaOne(k,sym){
  for(const host of ['query2','query1']){
    try{const j=await getJSON(`https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=1d&interval=5m`);
      const m=j?.chart?.result?.[0]?.meta;
      if(m?.regularMarketPrice!=null)return{close:m.regularMarketPrice,chg:m.regularMarketChangePercent??(m.chartPreviousClose?+((m.regularMarketPrice/m.chartPreviousClose-1)*100).toFixed(2):null),time:new Date((m.regularMarketTime||Date.now()/1000)*1000).toISOString()};
    }catch(e){}
  }
  try{const r=await fetch(`https://stooq.com/q/d/l/?s=${encodeURIComponent(k==='N225'?'^nkx':'^kospi')}&i=d`,{headers:{'User-Agent':'Mozilla/5.0'},signal:AbortSignal.timeout(20000)});
    const csv=await r.text();
    if(csv&&csv.includes(',')){const rows=csv.trim().split('\n').slice(1).filter(Boolean);const last=rows.at(-1)?.split(','),prev=rows.at(-2)?.split(',');
      if(last&&num(last[4]))return{close:num(last[4]),chg:prev&&num(prev[4])?+((num(last[4])/num(prev[4])-1)*100).toFixed(2):null,time:last[0]+'T00:00:00.000Z'};}
  }catch(e){}
  return null;
}
async function fetchAsia(){
  const [n225,ks11]=await Promise.all([fetchAsiaOne('N225','^N225'),fetchAsiaOne('KS11','^KS11')]);
  const asia={};if(n225)asia.N225=n225;if(ks11)asia.KS11=ks11;
  if(asia.N225&&asia.KS11)return{...asia,updatedAt:new Date().toISOString(),source:'intraday.json每5分鐘更新（Yahoo公開報價）'};
  out.errors.push('asia intraday incomplete N225='+(!!n225)+' KS11='+(!!ks11));
  return null;
}

const chain = (session==='night'||session==='premarket') ? [[fetchCnyesTxf,'Cnyes TXF'],[fetchWantGooTxf,'WantGoo WTXP&'],[fetchTaifexMisTxf,'TAIFEX MIS TXF'],[fetchTaifexDailyTxf,'TAIFEX daily TXF fallback']]
  : [[fetchTaifexMisTxf,'TAIFEX MIS TXF'],[fetchCnyesTxf,'Cnyes TXF'],[fetchWantGooTxf,'WantGoo WTXP&'],[fetchTaifexDailyTxf,'TAIFEX daily TXF fallback']];
for (const [fn,label] of chain) { try { out.futures=await fn(); break; } catch(e){ out.errors.push(label+': '+String(e.message).slice(0,160)); } }
if (out.futures?.source) out.source = out.futures.source + ' via GitHub Actions' + (session === 'night' ? '（個股/加權=日盤收盤保留）' : '');
out.asia=await fetchAsia();
// preserve last good values when a source flakes, marked stale via updatedAt of that part
try { if (existsSync(new URL('../intraday.json', import.meta.url))) {
  const prev = JSON.parse(readFileSync(new URL('../intraday.json', import.meta.url), 'utf8'));
  if (!out.index && prev.index) { out.index = prev.index; out.indexStale = prev.updatedAt; }
  const prevFutOk = prev.futures && (prev.futures.code === 'TXF' || /台指期|TXF/.test(String(prev.futures.name || '') + String(prev.futures.contract || '')));
  if (prevFutOk && (!out.futures || (out.futures.fallback && prev.futures.dataTime && prev.futures.dataTime > out.futures.dataTime))) { out.futures = prev.futures; out.futuresStale = prev.futures.dataTime || prev.updatedAt; }
  if (!Object.keys(out.stocks).length && prev.stocks) out.stocks = prev.stocks;
  if (!out.asia && prev.asia?.N225 && prev.asia?.KS11) out.asia = prev.asia;
  if (!out.global && prev.global) out.global = prev.global;
} } catch {}
// Night basis must use today's spot close, not a pre-close intraday index snapshot
// (2026-12-22: Actions stopped 13:15, preserved index 38,833.91 made basis -455 vs true close 38,667.49).
if (session === 'night'||session==='premarket') {
  try {
    const daily = JSON.parse(readFileSync(new URL('../data.json', import.meta.url), 'utf8'));
    const today = tp.toLocaleDateString('en-CA');
    const closes = daily.market?.closes || [];
    if (daily.market?.date === today && closes.length >= 2) {
      const close = closes.at(-1), prevClose = closes.at(-2);
      out.index = { name: '發行量加權股價指數', price: close, prev: prevClose,
        chg: +((close / prevClose - 1) * 100).toFixed(2), open: null,
        high: daily.market.highs?.at(-1) ?? null, low: daily.market.lows?.at(-1) ?? null,
        volume: null, time: '13:30:00', date: today.replaceAll('-', '') };
      delete out.indexStale;
      // Night stock prices = today's close from post-market data, not stale intraday snapshots.
      if (daily.screenDate === today.replaceAll('-', '')) {
        for (const [code, s] of Object.entries(out.stocks)) {
          const d = daily.stocks?.[code];
          if (d?.price) out.stocks[code] = { ...s, name: d.name || s.name, price: d.price, chg: d.chg, volume: d.volume, time: '13:30:00' };
        }
      }
    }
  } catch {}
}
if(!out.asia){try{const daily=JSON.parse(readFileSync(new URL('../data.json',import.meta.url),'utf8'));if(daily.asia?.N225&&daily.asia?.KS11)out.asia=daily.asia;}catch{}}
out.heartbeat={ranAt:new Date().toISOString(),session,futuresTime:out.futures?.dataTime||null,errors:out.errors.length};
if (out.futures?.price && out.index?.price) out.basis = Math.round(out.futures.price - out.index.price);
writeFileSync(new URL('../intraday.json', import.meta.url), JSON.stringify(out, null, 1));
console.log('intraday', out.updatedAt, 'index', out.index?.price, 'futures TXF', out.futures?.price, out.futures?.contract, out.futures?.source, 'stocks', Object.keys(out.stocks).length, 'asia', out.asia?('KOSPI '+out.asia.KS11?.chg+'% N225 '+out.asia.N225?.chg+'% @'+out.asia.updatedAt):null, out.errors);
