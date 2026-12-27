import fs from 'node:fs';
import {firstSession,code,calendar,east,szseBars,validate,mergeBars} from './feeds.mjs';

const path='data/source/daily.json';
const old=fs.existsSync(path)?validate(JSON.parse(fs.readFileSync(path,'utf8'))):null;
const from=old?.rows.at(-25)?.[0]??firstSession;
const {sessions,name}=await calendar(new Date(),from);
const until=sessions.at(-1);
if (sessions[0]!==from || !until || (old && old.rows.at(-1)[0]>until)) throw Error('交易日历不全或过期');

let source='东方财富', current;
try {
  current=mergeBars(old,sessions,await east(code,from,until),false);
} catch (err) {
  console.warn('切换备用日线',err.message);
  source='深交所';
  current=mergeBars(old,sessions,await szseBars(from,until),true);
}
const status={asOf:until,calendar:name,source};
const summary='创业板指 '+code+' · '+until+' 收盘 '+current.rows.at(-1)[4].toFixed(2)+' 点 · 成交量 '+current.rows.at(-1)[5]+' 手 · '+(current.rows.length-1)+' 个交易日 · '+source+' · '+name;
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,summary+'\n');
fs.writeFileSync(path,JSON.stringify(current,null,2)+'\n');
fs.writeFileSync('data/source/status.json',JSON.stringify(status,null,2)+'\n');
