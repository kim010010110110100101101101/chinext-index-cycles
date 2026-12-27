import fs from 'node:fs';
import {base, codes, calendar, east, tencent, actions, validate} from './feeds.mjs';

const path='data/source/daily.json';
const old=fs.existsSync(path) ? validate(JSON.parse(fs.readFileSync(path,'utf8'))) : null;
const now=new Date();
const from=old?.rows.at(-25)?.[0] ?? base;
const {sessions,name}=await calendar(now,from);
const until=sessions.at(-1);
if (sessions[0]!==from || !until || (old && old.rows.at(-1)[0]>until)) throw Error('交易日历不全或过期');
console.log(name,from,until,sessions.length);
const fallback=[];
async function load(code) {
  const check=bars=>{
    const gap=sessions.find(d=>!bars.has(d));
    if (gap) throw Error(code+' 缺少行情 '+gap);
    return bars;
  };
  try { return check(await east(code,from,until)); }
  catch(err) {
    console.warn('东方财富',code,err.message);
    fallback.push(code);
    return check(await tencent(code,from,until));
  }
}
const bars=[];
for (let i=0;i<codes.length;i+=2) bars.push(...await Promise.all(codes.slice(i,i+2).map(load)));
const dividends=(await Promise.all(codes.slice(3).map(code=>actions(code,until)))).flat()
  .sort((a,b)=>a.date.localeCompare(b.date) || a.code.localeCompare(b.code));
const rows=(old?.rows ?? []).filter(r=>r[0]<from);
const previous=new Map(old?.rows.map(row=>[row[0],row]));
for (const d of sessions) {
  const row=[d,...bars.map((m,i)=>fallback.includes(codes[i]) && previous.has(d) ? previous.get(d)[i+1] : m.get(d))];
  rows.push(row);
}
const current=validate({codes,rows,dividends});
if (old) {
  if (old.rows.some(([d],i)=>rows[i]?.[0]!==d)) throw Error('不能删除或错位已归档交易日');
  for (const e of old.dividends) {
    if (!dividends.some(x=>e.date===x.date && x.code===e.code && x.cash===e.cash))
      throw Error('需复核历史分红 '+e.code+' '+e.date);
  }
}
const meta={asOf:until,calendar:name,fallback:fallback.sort()};
const summary='共同收盘日 '+until+' · '+(rows.length-1)+' 个收益日 · '+dividends.length+' 次分红 · '+name+' · 腾讯补充 '+(meta.fallback.join(', ')||'无');
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,summary+'\n');
fs.writeFileSync(path,JSON.stringify(current,null,2)+'\n');
fs.writeFileSync('data/source/status.json',JSON.stringify(meta,null,2)+'\n');
