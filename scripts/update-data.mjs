
// Daily public-data updater (no AI). Partial failures -> null, never fabricated.
import {writeFile} from 'node:fs/promises';
const num=v=>{const n=parseFloat(String(v??'').replace(/,/g,''));return isFinite(n)?n:null};
async function get(url,type='json'){try{const r=await fetch(url,{headers:{'user-agent':'marian-garden/1.0'},signal:AbortSignal.timeout(8000)});if(!r.ok)throw new Error(r.status);return type==='json'?await r.json():await r.text()}catch(e){console.error(url,e.message);return null}}
const out={updatedAt:new Date().toISOString(),timezone:'Asia/Taipei',source:'TWSE/TPEx/Stooq/CoinGecko/GoogleNewsRSS',stocks:{},us:{},crypto:{},news:[],errors:[]};
// TWSE all listed
let j=await get('https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL');
if(Array.isArray(j))for(const r of j){const c=num(r.ClosingPrice),o=num(r.OpeningPrice);if(r.Code&&c)out.stocks[r.Code]={name:r.Name,price:c,chg:o?+((c/o-1)*100).toFixed(2):null,volume:num(r.TradeVolume)}}
else out.errors.push('TWSE STOCK_DAY_ALL');
// TPEx mainboard quotes
let t=await get('https://www.tpex.org.tw/openapi/v1/tpex_mainboard_quotes');
if(Array.isArray(t))for(const r of t){const code=r.SecuritiesCompanyCode||r.Code,c=num(r.Close||r.ClosingPrice);if(code&&c&&!out.stocks[code])out.stocks[code]={name:r.CompanyName||r.Name,price:c,chg:null,volume:num(r.TradingShares||r.TradeVolume)}}
else out.errors.push('TPEx quotes');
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
// Crypto
let cg=await get('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum&vs_currencies=usd&include_24hr_change=true');
if(cg){out.crypto={BTC:{usd:cg.bitcoin?.usd??null,chg24h:cg.bitcoin?.usd_24h_change??null},ETH:{usd:cg.ethereum?.usd??null,chg24h:cg.ethereum?.usd_24h_change??null}}}
else out.errors.push('CoinGecko');
// News RSS (Google News zh-TW)
for(const q of ['台股 大盤','美股 盤後','台積電']){
 const xml=await get(`https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=zh-TW&gl=TW&ceid=TW:zh-Hant`,'text');
 if(xml){for(const m of xml.matchAll(/<item>[\s\S]*?<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>[\s\S]*?<link>([\s\S]*?)<\/link>[\s\S]*?<pubDate>([\s\S]*?)<\/pubDate>/g)){
  const title=m[1].replace(/&amp;/g,'&').trim();if(title&&!out.news.some(n=>n.title===title))out.news.push({title,url:m[2].trim(),date:m[3].trim(),topic:q});
  if(out.news.length>=12)break}}
 else out.errors.push('news '+q);
}
if(!out.news.length){for(const u of ['https://feeds.feedburner.com/rsscna/finance','https://money.udn.com/rssfeed/news/1001/5591?ch=money']){const xml=await get(u,'text');if(xml)for(const m of xml.matchAll(/<item>[\s\S]*?<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>[\s\S]*?<link>([\s\S]*?)<\/link>/g)){out.news.push({title:m[1].trim(),url:m[2].trim(),date:'',topic:'財經'});if(out.news.length>=12)break}}}
out.news=out.news.slice(0,12);
await writeFile(new URL('../data.json',import.meta.url),JSON.stringify(out,null,1)+'\n');
console.log('stocks',Object.keys(out.stocks).length,'us',Object.keys(out.us).length,'news',out.news.length,'errors',out.errors);
