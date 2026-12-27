export class FeedUnavailable extends Error {}
export const code = '399006';
// SZSE 399006 uses a base value, not an OHLC trading session.
export const baseRow = ['2010-05-31',null,null,null,1000,null];
export const firstSession = '2010-06-01';
const symbol = code => (code.startsWith('3') ? 'sz' : 'sh') + code;
const browser = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/145.0.0.0 Safari/537.36';

async function read(url, referer, attempts=2) {
  let last;
  for (let i=0; i<attempts; i++) {
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': browser, Referer: referer },
        signal: AbortSignal.timeout(16000)
      });
      if (!response.ok) throw Error('HTTP '+response.status);
      return await response.text();
    } catch (err) {
      last = err;
      if (i+1 < attempts) await new Promise(r=>setTimeout(r,1200));
    }
  }
  throw new FeedUnavailable(last.message,{cause:last});
}
export function chinaDate(now) {
  return new Date(+now+8*3600000).toISOString();
}
export function endOfDay(now) {
  const iso = chinaDate(now);
  return (+iso.slice(11,13) >= 16 ? iso : chinaDate(new Date(+now-86400000))).slice(0,10);
}
export function toBars(rows, instrument, from, until) {
  const result = new Map();
  for (const [date,open,close,high,low,volume] of rows) {
    if (date < from || date > until) continue;
    const bar = [open, high, low, close].map(x=>Number(Number(x).toFixed(2)));
    // Only the primary series archives volume. Reference indices use closes only.
    if (instrument===code) bar.push(Number(volume));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !validBar(bar,instrument===code) || result.has(date))
      throw Error('无效或重复行情 '+instrument+' '+date);
    result.set(date, bar);
  }
  if (!result.size) throw Error('无行情 '+instrument);
  return result;
}
export async function east(code, from, until) {
  const args = new URLSearchParams({
    secid:(symbol(code).startsWith('sh')?'1.':'0.')+code,
    fields1:'f1,f2,f3,f4,f5,f6', fields2:'f51,f52,f53,f54,f55,f56', klt:101, fqt:0,
    beg:from.replaceAll('-',''), end:until.replaceAll('-',''), lmt:1000000
  });
  const {data} = JSON.parse(await read('https://push2his.eastmoney.com/api/qt/stock/kline/get?'+args,'https://quote.eastmoney.com/'));
  if (data?.code !== code || !data.klines?.length) throw Error('东方财富无行情 '+code);
  return toBars(data.klines.map(s=>s.split(',')),code,from,until);
}
// The SZSE market feed has a different column order. Its daily volume is in lots.
export function exchangeBars(json,from,until) {
  const data=json?.data;
  if(data?.code!==code || !Array.isArray(data.picupdata)) throw Error('深交所日线不可用');
  return toBars(data.picupdata.map(([date,open,close,low,high,,,volume])=>
    [date,open,close,high,low,volume]),code,from,until);
}
export async function szseBars(from,until) {
  const url='https://www.szse.cn/api/market/ssjjhq/getHistoryData?marketId=1&cycleType=32&code='+code;
  return exchangeBars(JSON.parse(await read(url,'https://www.szse.cn/')),from,until);
}
export async function tencent(code, from, until) {
  const key = symbol(code), rows = [];
  for (let y=+from.slice(0,4);y<=+until.slice(0,4);y++) {
    const a = [from,y+'-01-01'].sort()[1], b = [until,y+'-12-31'].sort()[0];
    const url = 'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param='+key+',day,'+a+','+b+',640,';
    const j = JSON.parse(await read(url,'https://gu.qq.com/'));
    const day = j.data?.[key]?.day;
    if (!day?.length) throw Error('腾讯无行情 '+key+' '+y);
    rows.push(...day.filter(([d])=>d>=a && d<=b));
  }
  return toBars(rows,code,from,until);
}
async function shanghai(from, until) {
  const url='https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=sh000001&scale=240&ma=no&datalen=2000';
  const rows=JSON.parse(await read(url,'https://finance.sina.com.cn/'));
  return rows.map(r=>r.day).filter(d=>d>=from && d<=until);
}
async function szse(now) {
  const local = new Date(chinaDate(now)), today = chinaDate(now).slice(0,10);
  const months=[0,1].map(i=>new Date(Date.UTC(local.getUTCFullYear(),local.getUTCMonth()-i,1)).toISOString().slice(0,7));
  const days=(await Promise.all(months.map(async m=>{
    const json=JSON.parse(await read('https://www.szse.cn/api/report/exchange/onepersistenthour/monthList?month='+m,'https://www.szse.cn/'));
    const length=new Date(Date.UTC(+m.slice(0,4),+m.slice(5),0)).getUTCDate();
    if (json.data?.length!==length || !json.data.every((r,i)=>r.jyrq===m+'-'+String(i+1).padStart(2,'0') && ['0','1'].includes(r.jybz)))
      throw Error('深交所日历不全');
    return json.data;
  }))).flat();
  if (!days.some(r=>r.jyrq===today)) throw Error('深交所日历过期');
  return days.filter(r=>r.jybz==='1' && r.jyrq<=endOfDay(now)).map(r=>r.jyrq).sort();
}
// Skip scheduled runs on exchange holidays, but still catch up a missed session.
export function skipClosedDay(now,archive,sessions) {
  return sessions.at(-1)<endOfDay(now) && coversSessions(archive,sessions);
}
// An official clock can confirm a long closure when both quote feeds look stale.
export function sseTarget(js, now) {
  const today=chinaDate(now).slice(0,10);
  const current=js.match(/systemDate_global\s*=\s*"([\d-]+)"/)?.[1];
  const open=js.match(/whetherTradeDate_global\s*=\s*(true|false)/)?.[1];
  const previous=js.match(/lastTradeDate_global\s*=\s*"([\d-]+)"/)?.[1];
  if (current!==today || !open || !previous || previous>=today) throw Error('上交所时钟过期');
  return open==='true' && endOfDay(now)===today ? today : previous;
}
export async function calendar(now, from) {
  const until=endOfDay(now);
  const [sz,sh] = await Promise.allSettled([szse(now),shanghai(from,until)]);
  if (sz.value?.length && from >= sz.value[0]) return {sessions:sz.value.filter(d=>d>=from), name:'深交所'};
  let expected=sz.value?.at(-1);
  if (!expected) {
    try {
      const js=await read('https://www.sse.com.cn/js/common/systemDate_global.js','https://www.sse.com.cn/');
      expected=sseTarget(js,now);
    } catch { /* Require both index calendars below. */ }
  }
  let sessions=sh.value;
  let name='新浪上证指数';
  if (!sessions?.length || sessions[0]!==from || (expected && sessions.at(-1)!==expected)) {
    name='东方财富上证指数';
    const closes=await east('000001',from,expected??until).catch(()=>{
      name='腾讯上证指数';
      return tencent('000001',from,expected??until);
    });
    sessions=[...closes.keys()].sort();
  }
  if (expected && sessions.at(-1)!==expected) throw Error('交易所与行情最新日期不一致');
  if (!expected) {
    const other=[...(await tencent('399001',from,until)).keys()].sort();
    if (other.join()!==sessions.join() || Date.parse(until)-Date.parse(other.at(-1))>3*86400000)
      throw Error('交易日历不可用或沪深日期不一致');
    name+='、腾讯深证成指';
  } else if (sz.value?.length) {
    if (sz.value.join()!==sessions.filter(d=>d>=sz.value[0]).join()) throw Error('深交所与指数交易日不符');
    name+='、深交所';
  } else name+='、上交所';
  if (sessions[0]!==from) throw Error('缺少基准日');
  return {sessions,name};
}

function validBar(values,withVolume=true) {
  const [open,high,low,close,volume]=values;
  return values.length===(withVolume?5:4) && (!withVolume || Number.isSafeInteger(volume)) &&
    values.every(x=>Number.isFinite(x) && x>0) &&
    high>=Math.max(open,close) && low<=Math.min(open,close);
}
export function validate(data) {
  if (data.code!==code || data.rows[0]?.length!==baseRow.length || baseRow.some((v,i)=>data.rows[0][i]!==v) || data.rows[1]?.[0]!==firstSession)
    throw Error('指数代码、基准日或起始日不一致');
  let previous=data.rows[0];
  for (const row of data.rows.slice(1)) {
    const [date,...values]=row;
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || new Date(date).toISOString().slice(0,10)!==date ||
        [0,6].includes(new Date(date).getUTCDay()) || (previous && previous[0]>=date)) throw Error('交易日异常 '+date);
    if (!validBar(values) || (previous && Math.abs(row[4]/previous[4]-1)>.22)) throw Error('点位或成交量异常 '+date);
    previous=row;
  }
  return data;
}
// A network outage on a closed day is safe only when every expected session is archived.
export function coversSessions(archive,sessions){
  if(!archive || !sessions.length) return false;
  const tail=archive.rows.slice(-sessions.length);
  return sessions.every((date,i)=>tail[i]?.[0]===date);
}
export function mergeBars(old,sessions,bars,secondary) {
  const from=sessions[0];
  const rows=(old?.rows??[baseRow]).filter(r=>r[0]<from);
  const previous=new Map(old?.rows.map(row=>[row[0],row]));
  for (const date of sessions) {
    if (!bars.has(date)) throw Error('缺少行情 '+date);
    rows.push(secondary && previous.has(date)?previous.get(date):[date,...bars.get(date)]);
  }
  if (old?.rows.some(([d],i)=>rows[i]?.[0]!==d)) throw Error('不能删除或错位已归档交易日');
  return validate({code,rows});
}
