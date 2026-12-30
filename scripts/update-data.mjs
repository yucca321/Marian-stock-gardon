
// Daily public-data updater (no AI). Partial failures -> null, never fabricated.
import {writeFile,readFile} from 'node:fs/promises';
const num=v=>{const n=parseFloat(String(v??'').replace(/,/g,''));return isFinite(n)?n:null};
// Normalize ROC (1151221 / 115/12/21) or Gregorian (20261221 / 2026-12-21) dates to YYYYMMDD; null if unparseable.
const normDate=v=>{const d=String(v??'').replace(/\D/g,'');if(d.length===7)return String(+d.slice(0,3)+1911)+d.slice(3);if(d.length===8)return d;return null};
async function get(url,type='json'){for(let i=0;i<2;i++)try{const r=await fetch(url,{headers:{'user-agent':'marian-garden/1.0'},signal:AbortSignal.timeout(20000)});if(!r.ok)throw new Error(r.status);return type==='json'?await r.json():await r.text()}catch(e){console.error(url,e.message);if(i)return null;await new Promise(r=>setTimeout(r,2000))}}
const out={updatedAt:new Date().toISOString(),timezone:'Asia/Taipei',source:'TWSE/TPEx/Stooq/Yahoo/CoinGecko/GoogleNewsRSS',stocks:{},stocksDate:null,tpexStocksDate:null,screenDate:null,chips:{},chipsDate:null,us:{},asia:{},crypto:{},news:[],futuresK:[],market:null,etfDividend:null,tofu:null,errors:[]};
// TWSE all listed
let j=await get('https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL');
if(Array.isArray(j))for(const r of j){const c=num(r.ClosingPrice),o=num(r.OpeningPrice);const ds=normDate(r.Date);if(ds&&(!out.stocksDate||ds>out.stocksDate))out.stocksDate=ds;if(r.Code&&c)out.stocks[r.Code]={name:r.Name,price:c,chg:(num(r.Change)!=null&&c-num(r.Change)>0)?+(num(r.Change)/(c-num(r.Change))*100).toFixed(2):null,volume:num(r.TradeVolume),date:ds}}
else out.errors.push('TWSE STOCK_DAY_ALL');
// TPEx mainboard quotes
let [t,tp,tm]=await Promise.all([get('https://www.tpex.org.tw/openapi/v1/tpex_mainboard_quotes'),get('https://www.tpex.org.tw/openapi/v1/tpex_3insti_daily_trading'),get('https://www.tpex.org.tw/openapi/v1/tpex_mainboard_margin_balance')]);
if(Array.isArray(t))for(const r of t){const code=r.SecuritiesCompanyCode||r.Code,c=num(r.Close||r.ClosingPrice),ds=normDate(r.Date);if(ds&&(!out.tpexStocksDate||ds>out.tpexStocksDate))out.tpexStocksDate=ds;if(code&&c&&!out.stocks[code])out.stocks[code]={name:r.CompanyName||r.Name,price:c,chg:(num(r.Change)!=null&&c-num(r.Change)>0)?+(num(r.Change)/(c-num(r.Change))*100).toFixed(2):null,volume:num(r.TradingShares||r.TradeVolume),date:ds}}
else out.errors.push('TPEx quotes');

// Per-stock post-market chips: TWSE T86 (streaks, ~14 trading days) + MI_MARGN, TPEx 3insti+margin
const ymd=d=>`${d.getFullYear()}${String(d.getMonth()+1).padStart(2,'0')}${String(d.getDate()).padStart(2,'0')}`;
let cand=[];{let d=new Date(new Date().toLocaleString('en-US',{timeZone:'Asia/Taipei'}));while(cand.length<20){if(d.getDay()>0&&d.getDay()<6)cand.push(ymd(d));d.setDate(d.getDate()-1)}}
let t86days=[];
for(const ds of cand){if(t86days.length>=14)break;
 const j=await get(`https://www.twse.com.tw/fund/T86?response=json&date=${ds}&selectType=ALLBUT0999`);
 if(j?.data?.length)t86days.push({date:ds,data:j.data})}
if(t86days.length){out.chipsDate=t86days[0].date;
 const streak=(code,idx)=>{let s=0;for(const day of t86days){const r=day.data.find(a=>a[0]==code);if(!r)break;const v=(num(r[idx])||0)+(idx==4?(num(r[7])||0):0);if(!v)break;
  if(!s)s=v>0?1:-1;else if((v>0)==(s>0))s+=s>0?1:-1;else break}return s};
 for(const r of t86days[0].data){out.chips[r[0]]={date:t86days[0].date,f:(num(r[4])||0)+(num(r[7])||0),t:num(r[10]),dl:num(r[11]),tot:num(r[18]),fStreak:streak(r[0],4),tStreak:streak(r[0],10)}}
 // margin latest + 5 trading days ago
 const marg=async ds=>{const j=await get(`https://www.twse.com.tw/exchangeReport/MI_MARGN?response=json&date=${ds}&selectType=ALL`);return j?.tables?.[1]?.data||null};
 const m0=await marg(t86days[0].date),m5=t86days[5]?await marg(t86days[5].date):null;
 if(m0)for(const r of m0){const c=out.chips[r[0]];if(c){c.margin=num(r[6]);c.marginChg=(num(r[6])||0)-(num(r[5])||0);c.short=num(r[12]);c.shortChg=(num(r[12])||0)-(num(r[11])||0)}}
 if(m5)for(const r of m5){const c=out.chips[r[0]];if(c)c.margin5=num(r[6])}
}else out.errors.push('TWSE T86');
// TPEx chips (latest only; streaks unavailable -> null)
if(Array.isArray(tp))for(const r of tp){const code=r.SecuritiesCompanyCode;if(!code||out.chips[code])continue;
 const g=k=>num(r[Object.keys(r).find(x=>x.trim()===k)||'']);
 out.chips[code]={date:normDate(r.Date)||'',f:g('Foreign Investors include Mainland Area Investors (Foreign Dealers excluded)-Difference'),t:g('Securities Investment Trust Companies-Difference'),dl:g('Dealers-Difference'),tot:g('Total Difference'),fStreak:null,tStreak:null}}
if(Array.isArray(tm))for(const r of tm){const c=out.chips[r.SecuritiesCompanyCode];if(c&&c.margin==null){c.margin=num(r.MarginPurchaseBalance);c.marginChg=(num(r.MarginPurchaseBalance)||0)-(num(r.MarginPurchaseBalancePreviousDay)||0);c.short=num(r.ShortSaleBalance);c.shortChg=(num(r.ShortSaleBalance)||0)-(num(r.ShortSaleBalancePreviousDay)||0)}}

// US indices via Stooq daily csv (last two rows -> chg%)
await Promise.all(Object.entries({DJI:'^dji',SPX:'^spx',NDQ:'^ndq',SOX:'^sox',TSM:'tsm.us',NVDA:'nvda.us',MU:'mu.us',VIX:'^vix'}).map(async([k,sym])=>{
 const csv=await get(`https://stooq.com/q/d/l/?s=${encodeURIComponent(sym)}&i=d`,'text');
 if(csv){const rows=csv.trim().split('\n').slice(1).filter(Boolean);const last=rows.at(-1)?.split(','),prev=rows.at(-2)?.split(',');
  if(last)out.us[k]={date:last[0],close:num(last[4]),chg:prev&&num(prev[4])?+((num(last[4])/num(prev[4])-1)*100).toFixed(2):null}}
 else { // Yahoo chart fallback
  const y=await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym.replace('^dji','^DJI').replace('^spx','^GSPC').replace('^ndq','^IXIC').replace('^sox','^SOX').replace('tsm.us','TSM').replace('nvda.us','NVDA').replace('mu.us','MU').replace('^vix','^VIX'))}?range=5d&interval=1d`);
  const res=y?.chart?.result?.[0],m=res?.meta,cl=(res?.indicators?.quote?.[0]?.close||[]).filter(v=>v!=null); if(m?.regularMarketPrice)out.us[k]={date:new Date((m.regularMarketTime||Date.now()/1000)*1000).toISOString().slice(0,10),close:m.regularMarketPrice,chg:cl.length>1?+((cl.at(-1)/cl.at(-2)-1)*100).toFixed(2):null};
  else out.errors.push('us '+sym)}
}));
// Asia reference (2026-12-23): Nikkei225 + KOSPI, Taipei 08:00 open, ~08:20 read for TW open scenario (rule-based in page, no AI)
await Promise.all(Object.entries({N225:'^N225',KS11:'^KS11'}).map(async([k,sym])=>{
 for(const host of ['query2','query1']){const y=await get(`https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=1d&interval=5m`);
  const m=y?.chart?.result?.[0]?.meta;
  if(m?.regularMarketPrice!=null){out.asia[k]={close:m.regularMarketPrice,chg:m.regularMarketChangePercent??(m.chartPreviousClose?+((m.regularMarketPrice/m.chartPreviousClose-1)*100).toFixed(2):null),time:new Date((m.regularMarketTime||Date.now()/1000)*1000).toISOString()};return}}
 const csv=await get(`https://stooq.com/q/d/l/?s=${encodeURIComponent(k==='N225'?'^nkx':'^kospi')}&i=d`,'text');
 if(csv&&csv.includes(',')){const rows=csv.trim().split('\n').slice(1).filter(Boolean);const last=rows.at(-1)?.split(','),prev=rows.at(-2)?.split(',');
  if(last&&num(last[4])){out.asia[k]={close:num(last[4]),chg:prev&&num(prev[4])?+((num(last[4])/num(prev[4])-1)*100).toFixed(2):null,time:last[0]+'T00:00:00.000Z'};return}}
 out.errors.push('asia '+sym);
}));
if(out.asia.N225||out.asia.KS11)out.asia={...out.asia,updatedAt:new Date().toISOString(),source:'data.json備援（Yahoo公開報價）'};
// Crypto
let cg=await get('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum&vs_currencies=usd&include_24hr_change=true&include_last_updated_at=true');
if(cg){out.crypto={BTC:{usd:cg.bitcoin?.usd??null,chg24h:cg.bitcoin?.usd_24h_change??null},ETH:{usd:cg.ethereum?.usd??null,chg24h:cg.ethereum?.usd_24h_change??null},updatedAt:cg.bitcoin?.last_updated_at?new Date(cg.bitcoin.last_updated_at*1000).toISOString():new Date().toISOString()}}
else out.errors.push('CoinGecko');
// News RSS (Google News zh-TW) + keyword tracking rules (no AI: weighted hits, grouped, major policy/US data first)
const NEWS_KW=[['重大政策',5,/出口管制|晶片法案|關稅|制裁|禁令/g],['美國數據',5,/PCE|CPI|非農|GDP|聯準會|升息|降息|通膨|殖利率/g],['半導體',4,/輝達|台積電ADR|費半|半導體|AI晶片|晶片/g],['加密貨幣／比特幣',3,/比特幣|以太幣|加密貨幣|虛擬貨幣|穩定幣|Zcash|Bitcoin|Ethereum|crypto|Anthropic|Claude|OpenAI|交易所|錢包/gi],['後量子加密／資安',3,/後量子|量子|密碼學|資安|加密|錢包安全|post-quantum|quantum|cryptography/gi],['台股籌碼',2,/台股|加權|外資|投信|法人|鴻海|廣達|聯發科|伺服器/g],['美股',2,/美股|那指|標普|道瓊/g]];
const NEWS_META={'重大政策':{benefit:'台積電護城河、成熟製程、資安網通軍工',pressure:'AI伺服器合規、設備零件中國占比高',judge:'短空情緒長線偏多，守支撐不追殺'},'美國數據':{benefit:'數據降溫→科技權值',pressure:'數據過熱→高估值AI、費半',judge:'公布前降槓桿，公布後看那指守5MA'},'半導體':{benefit:'台積電、散熱、ABF/CCL龍頭',pressure:'中國曝險設備、弱勢AI零組件',judge:'費半下影站穩才接多'},'台股籌碼':{benefit:'法人連買權值',pressure:'外資賣超高價股',judge:'籌碼轉買加支撐守住才進場'},'加密貨幣／比特幣':{benefit:'後量子加密／資安先看普鴻6590、全景8272、精誠6214、中華資安7765、安碁6690；板卡撼訊6150、青雲2492、映泰2399次層情緒跟漲',pressure:'追高已噴出的幣與概念股',judge:'BTC大動先找新聞原因，題材股等回檔守支撐、不追噴出'},'後量子加密／資安':{benefit:'普鴻6590、全景8272、精誠6214、中華資安7765、安碁6690',pressure:'追高已噴出的資安股',judge:'AI大廠發布＝題材催化，拉回守支撐再看、噴出不追'},'美股':{benefit:'道瓊標普穩台股有撐',pressure:'那指破5MA台指防殺',judge:'美股穩半導體弱選股不追指數'}};
out.newsKeywords=NEWS_KW.map(([g,w,re])=>({group:g,weight:w,pattern:re.source,...NEWS_META[g]}));
const scoreNews=n=>{let t=n.title+' '+n.topic,hits=[],score=0,group='其他';for(const[g,w,re]of NEWS_KW){let m=t.match(re);if(m){score+=w*Math.min(m.length,2);hits.push(g);if(group==='其他')group=g}}if(/暴漲|暴跌|重挫|大漲|大跌|收盤|開盤》/.test(t)&&score<5)score=Math.max(1,score-2);return{...n,score,hits,group,...(NEWS_META[group]||{})}};
const NEWS_QUERIES=[['出口管制 晶片法案','zh'],['PCE CPI 聯準會','zh'],['非農 GDP 美國數據','zh'],['關稅 制裁','zh'],['輝達 台積電ADR 費半','zh'],['台股 大盤','zh'],['美股 盤後','zh'],['Anthropic Claude 加密貨幣 比特幣','zh'],['後量子加密 資安 台股','zh'],['穩定幣 交易所 加密貨幣','zh'],['Bitcoin Zcash Anthropic cryptography quantum wallet','en'],['Anthropic Claude OpenAI crypto','en']];
for(const [q,lang] of NEWS_QUERIES){
 const loc=lang==='en'?'hl=en-US&gl=US&ceid=US:en':'hl=zh-TW&gl=TW&ceid=TW:zh-Hant';
 const xml=await get(`https://news.google.com/rss/search?q=${encodeURIComponent(q)}&${loc}`,'text');
 if(xml){let c=0;for(const m of xml.matchAll(/<item>[\s\S]*?<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>[\s\S]*?<link>([\s\S]*?)<\/link>[\s\S]*?<pubDate>([\s\S]*?)<\/pubDate>/g)){
  const title=m[1].replace(/&amp;/g,'&').trim(),d=m[3].trim(),ts=Date.parse(d);
  if(title&&!isNaN(ts)&&ts<Date.now()-3*864e5)continue; // 舊文過濾:超過3日不佔名額
  if(title&&!out.news.some(n=>n.title===title)){out.news.push({title,url:m[2].trim(),date:d,topic:q});if(++c>=6)break}}}
 else out.errors.push('news '+q);
}
if(!out.news.length){for(const u of ['https://feeds.feedburner.com/rsscna/finance','https://money.udn.com/rssfeed/news/1001/5591?ch=money']){const xml=await get(u,'text');if(xml)for(const m of xml.matchAll(/<item>[\s\S]*?<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>[\s\S]*?<link>([\s\S]*?)<\/link>/g)){out.news.push({title:m[1].trim(),url:m[2].trim(),date:'',topic:'財經'});if(out.news.length>=16)break}}}
out.news=out.news.map(scoreNews).sort((a,b)=>b.score-a.score||String(b.date).localeCompare(String(a.date))).slice(0,24);
// Micro TAIEX near-month daily K coordinates: TWII daily + basis 320
{const y=await get('https://query1.finance.yahoo.com/v8/finance/chart/%5ETWII?range=1y&interval=1d');const r=y?.chart?.result?.[0],q=r?.indicators?.quote?.[0];
 if(r&&q){const meta=r.meta||{};const rows=r.timestamp.map((t,i)=>{let c=q.close[i];const d=new Date(t*1000+8*3600e3),md=meta.regularMarketTime?new Date(meta.regularMarketTime*1000+8*3600e3):null;if(c==null&&meta.regularMarketPrice!=null&&md&&d.getUTCFullYear()===md.getUTCFullYear()&&d.getUTCMonth()===md.getUTCMonth()&&d.getUTCDate()===md.getUTCDate())c=meta.regularMarketPrice;return {t,o:q.open[i],h:q.high[i],l:q.low[i],c}}).filter(a=>[a.o,a.h,a.l,a.c].every(v=>v!=null&&!Number.isNaN(v)));
  out.futuresK=rows.slice(-22).map(a=>{const d=new Date(a.t*1000+8*3600e3);return [String(d.getUTCMonth()+1).padStart(2,'0')+'/'+String(d.getUTCDate()).padStart(2,'0'),Math.round(a.o+320),Math.round(a.h+320),Math.round(a.l+320),Math.round(a.c+320)]});
  const last=rows.at(-1),prev=rows.at(-2),ld=new Date(last.t*1000+8*3600e3);
  let chipsYi=0,marginChg=0;for(const [code,c] of Object.entries(out.chips)){const px=out.stocks[code]?.price;if(px&&c.tot)chipsYi+=c.tot*px/1e8;if(c.marginChg)marginChg+=c.marginChg}
  const usVals=['SPX','NDQ','SOX'].map(k=>out.us[k]?.chg).filter(v=>v!=null);
  out.market={date:ld.getUTCFullYear()+'-'+String(ld.getUTCMonth()+1).padStart(2,'0')+'-'+String(ld.getUTCDate()).padStart(2,'0'),chg:prev?+((last.c/prev.c-1)*100).toFixed(2):null,closes:rows.map(a=>+a.c.toFixed(2)),highs:rows.map(a=>+a.h.toFixed(2)),lows:rows.map(a=>+a.l.toFixed(2)),chipsYi:+chipsYi.toFixed(1),marginChg,usAvg:usVals.length?+(usVals.reduce((a,b)=>a+b,0)/usVals.length).toFixed(2):null}}
 else out.errors.push('TWII futuresK')}
// Overlay TWSE official index closes (Yahoo TWII can lag a trading day -> judge stuck on old date)
{const now=new Date(new Date().toLocaleString('en-US',{timeZone:'Asia/Taipei'}));
 const yms=[0,1].map(back=>{const d=new Date(now.getFullYear(),now.getMonth()-back,1);return d.getFullYear()+String(d.getMonth()+1).padStart(2,'0')+'01'});
 const js=await Promise.all(yms.map(ym=>get('https://www.twse.com.tw/exchangeReport/FMTQIK?response=json&date='+ym)));
 const allData=js.flatMap(j=>j?.data||[]);
 if(allData.length&&out.market){const rows=allData.map(r=>{const m=String(r[0]).trim().match(/^(\d{3})\/(\d{2})\/(\d{2})$/);return {d:m?`${+m[1]+1911}-${m[2]}-${m[3]}`:String(r[0]).replace(/\//g,'-'),c:num(r[4])}}).filter(r=>r.c).sort((a,b)=>a.d.localeCompare(b.d));
  const last=rows.at(-1);
  if(last&&last.d>out.market.date){out.market.closes.push(last.c);out.market.highs.push(last.c);out.market.lows.push(last.c);out.market.chg=rows.length>1?+((last.c/rows.at(-2).c-1)*100).toFixed(2):out.market.chg;out.market.date=last.d;
   const md=last.d.slice(5).replace('-','/');out.futuresK.push([md,Math.round(last.c+320),Math.round(last.c+320),Math.round(last.c+320),Math.round(last.c+320)]);out.futuresK=out.futuresK.slice(-22)}
  else if(last&&last.d===out.market.date){out.market.closes[out.market.closes.length-1]=last.c;if(rows.length>1)out.market.chg=+((last.c/rows.at(-2).c-1)*100).toFixed(2)}}}
 // ETF ex-dividend calendar (TWSE TWT48U_ALL, public post-market). Pool: quarterly high-dividend + 0050/006208.
// Unannounced Jan dates stay null -> page shows waiting-for-announcement, never fabricated.
{const pool=['0056','00878','00919','00713','00918','0050','006208'];
 const names={'0056':'元大高股息','00878':'國泰永續高股息','00919':'群益台灣精選高息','00713':'元大台灣高息低波','00918':'大華優利高填息30','0050':'元大台灣50','006208':'富邦台50'};
 const j=await get('https://openapi.twse.com.tw/v1/exchangeReport/TWT48U_ALL');
 if(Array.isArray(j)){
  const roc=d=>{const m=String(d||'').match(/^(\d{3})(\d{2})(\d{2})$/);return m?`${+m[1]+1911}-${m[2]}-${m[3]}`:null};
  const today=new Date(new Date().toLocaleString('en-US',{timeZone:'Asia/Taipei'}));today.setHours(0,0,0,0);
  const dayMs=864e5, diff=ds=>Math.round((new Date(ds+'T00:00:00')-today)/dayMs);
  const cal=pool.map(code=>{const rows=j.filter(r=>r.Code===code).map(r=>({date:roc(r.Date),cash:num(r.CashDividend),name:r.Name})).filter(r=>r.date).sort((a,b)=>a.date.localeCompare(b.date));
   const next=rows.find(r=>diff(r.date)>=0), prev=[...rows].reverse().find(r=>diff(r.date)<0);
   const pick=next||prev;
   if(!pick)return {code,name:names[code],date:'未公告',cash:null,state:'等1月公告觸發'};
   const dd=diff(pick.date);
   const state=dd<0?'12月已除息・只觀察填息不追':dd===0?'今日除息・只觀察收盤站穩不追':dd<=15?'除息窗口・依ETF填息條件評估':'已公告・等卡位窗口';
   return {code,name:pick.name||names[code],date:pick.date,cash:pick.cash,state}});
  const dense14=j.filter(r=>/^00/.test(r.Code||'')&&roc(r.Date)&&diff(roc(r.Date))>=0&&diff(roc(r.Date))<=14).length;
  out.etfDividend={source:'TWSE TWT48U_ALL 除權除息預告表',calendar:cal,dense14};
 }else out.errors.push('TWSE TWT48U_ALL')}

// 吃豆腐 B 股期價差盤後榜（2026-12-23 穆穆點頭；權證小哥公開門檻1%強提示、0.5~1%觀察）
// 來源：TAIFEX OpenAPI 股期日行情 + 期交所標的名單(兩碼->證券) + 本檔現股收盤。盤後榜，下單前看即時買賣價。
try{
 const [futRows,listHtml]=await Promise.all([get('https://openapi.taifex.com.tw/v1/DailyMarketReportFut'),get('https://www.taifex.com.tw/cht/2/stockLists','text')]);
 if(Array.isArray(futRows)&&listHtml){
  const map={};
  for(const m of listHtml.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)){
   const cells=[...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(c=>c[1].replace(/<[^>]+>/g,'').trim());
   if(cells.length>=12&&/^[A-Z0-9]{2}$/.test(cells[0])&&cells[2])map[cells[0]+'F']={code:cells[2],name:cells[3],shares:num(cells[11])};
  }
  const byContract={};
  for(const r of futRows){
   if(r.TradingSession!=='一般'||!map[r.Contract])continue;
   const month=r['ContractMonth(Week)'];if(!month||month.includes('/'))continue;
   if(!byContract[r.Contract]||month<byContract[r.Contract]['ContractMonth(Week)'])byContract[r.Contract]=r;
  }
  const pairs=[];
  for(const [contract,r] of Object.entries(byContract)){
   const meta=map[contract],spot=out.stocks[meta.code]?.price,last=num(r.Last),vol=num(r.Volume);
   if(!spot||!last||vol==null||vol<50)continue;
   const pct=+(((last-spot)/spot)*100).toFixed(2),abs=Math.abs(pct);
   if(abs<=0.5)continue;
   const net=+(abs-0.45).toFixed(2);if(net<=0)continue;
   const month=r['ContractMonth(Week)'];
   const y=+month.slice(0,4),mo=+month.slice(4,6);
   // 結算日近似：到期月第三個週三
   let settle=new Date(y,mo-1,1);let add=(3-settle.getDay()+7)%7;settle.setDate(1+add+14);
   const dataD=new Date(+r.Date.slice(0,4),+r.Date.slice(4,6)-1,+r.Date.slice(6,8));
   const daysToExpiry=Math.round((settle-dataD)/864e5);
   let score=Math.min(60,net*40)+(abs>1?20:0)+(daysToExpiry<=10?10:0);
   score=Math.round(Math.min(100,score));
   const lots=meta.shares===2000?'空2張現股':meta.shares===100?'空0.5張現股(50股)':meta.shares===10000?'空10張現股':meta.shares===1000?'空1張現股':'空等值現股';
   const lotsLong=lots.replace('空','買');
   pairs.push({code:meta.code,name:meta.name,contract,month,spot,fut:last,spreadPct:pct,netEdgePct:net,volume:vol,shares:meta.shares,daysToExpiry,score,
    level:abs>1?'強提示':'觀察',
    pair:pct<0?`買1口股期＋${lots}`:`賣1口股期＋${lotsLong}`,
    exit:'價差縮回|價差比|<0.2%雙邊平倉'});
  }
  pairs.sort((a,b)=>b.score-a.score||Math.abs(b.spreadPct)-Math.abs(a.spreadPct));
  const date=futRows.find(r=>r.Date)?.Date||null;
  out.tofu={date,source:'TAIFEX OpenAPI股期日行情＋期交所標的名單＋現股收盤（盤後榜）',pairs:pairs.slice(0,15),
   note:'門檻：|價差比|>1%強提示、0.5~1%觀察；淨邊際扣0.45%稅費滑價估計；量<50口不列；除權息/調整型契約可能假價差，下單前核對即時買賣價與一口股數'};
 }else out.errors.push('tofu stock futures');
}catch(e){out.errors.push('tofu '+e.message)}

out.screenDate=out.chipsDate||out.stocksDate;
// STOCK_DAY_ALL can lag a trading day (seen 2026-12-22: prices still 12/18 while chips/market 12/21).
// Overlay screened-universe prices from TWSE MIS (last close at night) so screening shows latest day.
if(out.chipsDate&&(!out.stocksDate||out.stocksDate<out.chipsDate)){
 try{const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
  const codes=[...new Set([...html.matchAll(/S\("([0-9A-Z]{4,6})"/g)].map(m=>m[1]))];
  const ex=codes.flatMap(c=>[`tse_${c}.tw`,`otc_${c}.tw`]);
  const mj=await get(`https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=${ex.join('|')}&json=1&delay=0`);
  const hit=new Set();for(const m of mj?.msgArray||[]){const price=num(m.z)??num(m.trade?.z);const prev=num(m.y);const md=normDate(m.d);if(md&&md<out.chipsDate)continue;if(m.c&&price&&codes.includes(m.c)&&!hit.has(m.c)){out.stocks[m.c]={name:m.n||out.stocks[m.c]?.name,price,chg:prev?+((price/prev-1)*100).toFixed(2):null,volume:num(m.v)!=null?num(m.v)*1000:null,date:md||out.chipsDate};hit.add(m.c)}}
  const need=Math.ceil(codes.length*0.8);
  if(hit.size>=need)out.stocksDate=out.chipsDate;
  else out.errors.push(`MIS price overlay coverage ${hit.size}/${codes.length} <80%, stocksDate kept ${out.stocksDate}`);
 }catch(e){out.errors.push('MIS price overlay '+e.message)}}
// 處置股/注意股官方名單（2026-12-30 與小房間同步；四來源、處置優先、期間已結束不標）
try{
 const reg={};const today8=ymd(new Date(new Date().toLocaleString('en-US',{timeZone:'Asia/Taipei'})));
 const put=(code,v)=>{if(!/^\d{4}$/.test(code||''))return;const old=reg[code];if(!old||(v.kind==='disposition'&&old.kind!=='disposition'))reg[code]=v};
 const pun=await get('https://openapi.twse.com.tw/v1/announcement/punish');
 if(Array.isArray(pun))for(const r of pun){const per=String(r.DispositionPeriod||'');const m=per.match(/(\d{3})\/(\d{2})\/(\d{2})[～~](\d{3})\/(\d{2})\/(\d{2})/);
  const end=m?String(+m[4]+1911)+m[5]+m[6]:null;if(end&&end<today8)continue;
  const iv=String(r.Detail||'').match(/每[一二三四五六七八九十\d]+分鐘/);
  put(r.Code,{kind:'disposition',label:'⛔ 處置股',period:per,interval:iv?iv[0]+'撮合':(r.DispositionMeasures||''),reason:r.ReasonsOfDisposition||'',date:normDate(r.Date)})}
 const tpDis=await get('https://www.tpex.org.tw/openapi/v1/tpex_disposal_information');
 if(Array.isArray(tpDis))for(const r of tpDis){const code=r.SecuritiesCompanyCode||r.Code;const perParts=String(r.DispositionPeriod||'').split('~');const end=normDate(perParts[1]||r.DispositionPeriodEnd||'');
  if(end&&end<today8)continue;const old=reg[code];
  const v={kind:'disposition',label:'⛔ 處置股',period:String(r.DispositionPeriod||'').replace('~','～'),interval:'約每2分鐘撮合',reason:r.DispositionReasons||r.ReasonsOfDisposition||'',date:normDate(r.Date)};
  if(!old||(old.kind==='disposition'&&String(v.period)>String(old.period)))put(code,v)}
 const end8=ymd(new Date()),startD=new Date();startD.setDate(startD.getDate()-10);const start8=ymd(startD);
 const notice=await get(`https://www.twse.com.tw/rwd/zh/announcement/notice?response=json&startDate=${start8}&endDate=${end8}`);
 if(notice?.data?.length){const latest=notice.data.map(r=>normDate(r[5])).filter(Boolean).sort().at(-1);
  for(const r of notice.data){if(normDate(r[5])!==latest)continue;put(r[1],{kind:'attention',label:'⚠ 注意股',date:latest,reason:String(r[4]||'').replace(/<[^>]+>/g,'').slice(0,120)})}}
 const tpWarn=await get('https://www.tpex.org.tw/openapi/v1/tpex_trading_warning_information');
 if(Array.isArray(tpWarn)&&tpWarn.length){const latest=tpWarn.map(r=>normDate(r.Date)).filter(Boolean).sort().at(-1);
  for(const r of tpWarn){if(normDate(r.Date)!==latest)continue;put(r.SecuritiesCompanyCode||r.Code,{kind:'attention',label:'⚠ 注意股',date:latest,reason:String(r.TradingInformation||r.Reason||'').replace(/<[^>]+>/g,'').slice(0,120)})}}
 out.regulation={updatedAt:new Date().toISOString(),map:reg};
 console.log('regulation',Object.keys(reg).length);
}catch(e){out.errors.push('regulation '+e.message)}
// 歐美期貨比較條（盤後備援；盤中由 intraday.json 每5分鐘更新）
try{
 const SYMS=[['ES','標普期貨','ES=F'],['NQ','那指100期貨','NQ=F'],['YM','道瓊期貨','YM=F'],['SOX','費半','^SOX'],['TSM','台積電ADR','TSM'],['DAX','德國DAX','^GDAXI'],['FTSE','英國FTSE','^FTSE'],['CAC','法國CAC40','^FCHI'],['STOXX','歐洲Stoxx50','^STOXX50E'],['DXY','美元指數','DX-Y.NYB'],['TNX','美10年債殖利率','^TNX'],['VIX','VIX','^VIX'],['BTC','比特幣','BTC-USD']];
 const rows=await Promise.all(SYMS.map(async([key,name,sym])=>{
  const j=await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=5m&range=1d`);
  const m=j?.chart?.result?.[0]?.meta;if(!m||m.regularMarketPrice==null)return{key,name,status:'unverified'};
  const t=(m.regularMarketTime||0)*1000,ageMin=(Date.now()-t)/60000,per=m.currentTradingPeriod?.regular;
  const inSession=per?(Date.now()/1000>=per.start&&Date.now()/1000<=per.end):ageMin<=30;
  return{key,name,price:m.regularMarketPrice,chg:m.regularMarketChangePercent??null,time:new Date(t).toISOString(),status:!inSession?'closed':ageMin>30?'stale':'live'}}));
 out.global={updatedAt:new Date().toISOString(),rows};
}catch(e){out.errors.push('global '+e.message)}

// Pre-write monotonic guard: a regressed/failed fetch must never overwrite a newer data.json.
let old=null,retained=false;try{old=JSON.parse(await readFile(new URL('../data.json',import.meta.url),'utf8'))}catch(e){}
if(old){
 if(!out.news.length&&old.news?.length)out.news=old.news;
 if(!Object.keys(out.us).length&&old.us)out.us=old.us;
 if(!(out.asia.N225&&out.asia.KS11)&&old.asia?.N225&&old.asia?.KS11)out.asia=old.asia;
 if(!out.crypto.BTC&&old.crypto)out.crypto=old.crypto;
 if(!out.tofu?.pairs?.length&&old.tofu?.pairs?.length)out.tofu=old.tofu;
 if(!out.regulation&&old.regulation)out.regulation=old.regulation;
 if(!out.global&&old.global)out.global=old.global;
 const oldChips=Object.keys(old.chips||{}).length,newChips=Object.keys(out.chips||{}).length;
 const oldChipsDate=normDate(old.chipsDate),newChipsDate=normDate(out.chipsDate);
 if(oldChips&&(!newChips||(oldChipsDate&&(!newChipsDate||newChipsDate<oldChipsDate))||newChips<oldChips*0.5)){
  console.error(`chips regressed (new ${newChips}@${newChipsDate} vs old ${oldChips}@${oldChipsDate}); retaining old chips`);
  retained=true;out.chips=old.chips;out.chipsDate=old.chipsDate;out.errors.push('chips retained from previous data.json')}
 const oldStocksDate=normDate(old.stocksDate),newStocksDate=normDate(out.stocksDate);
 if(old.stocks&&Object.keys(old.stocks).length&&oldStocksDate&&(!newStocksDate||newStocksDate<oldStocksDate)){
  console.error(`stocks regressed (${newStocksDate} < ${oldStocksDate}); retaining old stocks`);
  retained=true;out.stocks=old.stocks;out.stocksDate=old.stocksDate;out.errors.push('stocks retained from previous data.json')}
 if(old.market?.date&&(!out.market?.date||out.market.date<old.market.date)){out.market=old.market;if(old.futuresK?.length)out.futuresK=old.futuresK;out.errors.push('market retained from previous data.json')}
}
out.heartbeat={ranAt:new Date().toISOString(),screenDate:normDate(out.chipsDate)||normDate(out.stocksDate),errors:out.errors.length};
out.screenDate=normDate(out.chipsDate)||normDate(out.stocksDate);
const oldScreen=old?normDate(old.screenDate||old.chipsDate||old.stocksDate):null;
if(retained&&oldScreen&&out.screenDate===oldScreen){
 console.error('screenDate did not advance and data was retained; data.json left untouched (no fake fresh updatedAt)');
 process.exit(0)}
if(oldScreen&&(!out.screenDate||out.screenDate<oldScreen)){
 console.error(`ABORT: new screenDate ${out.screenDate} older than existing ${oldScreen}; data.json left untouched`);
 process.exit(1)}
await writeFile(new URL('../data.json',import.meta.url),JSON.stringify(out,null,1)+'\n');
console.log('chips',Object.keys(out.chips).length,out.chipsDate,'stocks',Object.keys(out.stocks).length,'us',Object.keys(out.us).length,'news',out.news.length,'errors',out.errors);
