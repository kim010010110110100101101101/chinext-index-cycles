// Unadjusted closes. Distributions are handled separately on each ex date.
export const codes = ['399006', '000015', '000922', '159915', '510880', '515180'];
export const base = '2023-12-29';
const symbol = code => (/^[31]/.test(code) ? 'sz' : 'sh') + code;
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
  throw last;
}
export function chinaDate(now) {
  return new Date(+now+8*3600000).toISOString();
}
export function endOfDay(now) {
  const iso = chinaDate(now);
  return (+iso.slice(11,13) >= 20 ? iso : chinaDate(new Date(+now-86400000))).slice(0,10);
}
export function toBars(rows, code, from, until) {
  const result = new Map();
  for (const [date,,value] of rows) {
    if (date < from || date > until) continue;
    const v = Number(value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(v) || !(v>0) || result.has(date))
      throw Error('无效或重复行情 '+code+' '+date);
    result.set(date, Number(v.toFixed(/^[15]/.test(code) ? 3 : 2)));
  }
  if (!result.size) throw Error('无行情 '+code);
  return result;
}
export async function east(code, from, until) {
  const args = new URLSearchParams({
    secid:(symbol(code).startsWith('sh')?'1.':'0.')+code,
    fields1:'f1,f2,f3,f4,f5,f6', fields2:'f51,f52,f53', klt:101, fqt:0,
    beg:from.replaceAll('-',''), end:until.replaceAll('-',''), lmt:1000000
  });
  const {data} = JSON.parse(await read('https://push2his.eastmoney.com/api/qt/stock/kline/get?'+args,'https://quote.eastmoney.com/'));
  if (data?.code !== code || !data.klines?.length) throw Error('东方财富无行情 '+code);
  return toBars(data.klines.map(s=>s.split(',')),code,from,until);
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
    sessions=[...(await tencent('000001',from,expected??until)).keys()].sort();
    name='腾讯上证指数';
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
export function parseActions(html, code, until) {
  const table = html.split('分红发放日')[1]?.split('</table>')[0];
  const splits = html.split('拆分折算比例')[1]?.split('</table>')[0];
  if (!table || !splits) throw Error('分红表格式异常 '+code);
  const rows = [...table.matchAll(/<tr[^>]*>(.*?)<\/tr>/gs)].map(m=>m[1]);
  if (!rows.length) throw Error('分红表为空 '+code);
  const cash = [];
  for (const row of rows) {
    if (row.includes('暂无分红信息')) continue;
    const values=[...row.matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map(m=>m[1].trim());
    const date=values[2], amount=values[3]?.match(/每([\d.]+)份派现金([\d.]+)元/);
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || !amount || !(+amount[2]>0 && +amount[1]>0)) throw Error('分红字段异常 '+code);
    if (date>base && date<=until) cash.push({code,date,cash:Number((+amount[2]/+amount[1]).toFixed(8))});
  }
  if (!/暂无|[0-9]{4}-[0-9]{2}-[0-9]{2}/.test(splits)) throw Error('拆分表异常 '+code);
  for (const [date] of splits.matchAll(/\d{4}-\d{2}-\d{2}/g)) {
    if (date>base && date<=until) throw Error('请先核对份额折算 '+code+' '+date);
  }
  return cash;
}
export async function actions(code, until) {
  const html=await read('https://fundf10.eastmoney.com/fhsp_'+code+'.html','https://fundf10.eastmoney.com/');
  return parseActions(html,code,until);
}
export function validate(data) {
  if (data.codes.join()!==codes.join() || data.rows[0]?.[0]!==base || data.rows[1]?.[0]!=='2024-01-02')
    throw Error('基准、起始日或代码不一致');
  const days = new Set();
  let prev;
  for (const row of data.rows) {
    const [date,...prices]=row;
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || new Date(date).toISOString().slice(0,10)!==date ||
        [0,6].includes(new Date(date).getUTCDay()) || (prev && prev[0]>=date)) throw Error('交易日异常 '+date);
    if (prices.length!==codes.length || prices.some((v,i)=>!Number.isFinite(v) || v<=0 ||
        (prev && Math.abs(v/prev[i+1]-1)>.22))) throw Error('行情异常，请核对除权或缺值 '+date);
    days.add(date);
    prev=row;
  }
  const seen=new Set();
  for (const {code,date,cash} of data.dividends) {
    if (!codes.slice(3).includes(code) || !days.has(date) || !Number.isFinite(cash) || cash<=0 || seen.has(code+date))
      throw Error('分红异常 '+code+' '+date);
    seen.add(code+date);
  }
  return data;
}
