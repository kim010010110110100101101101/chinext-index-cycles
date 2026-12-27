import fs from 'node:fs';
import {refreshBenchmarks,readBenchmarks} from './benchmarks.mjs';
import {setDefaultAutoSelectFamilyAttemptTimeout} from 'node:net';
import {firstSession,code,calendar,skipClosedDay,east,szseBars,validate,mergeBars,FeedUnavailable,coversSessions} from './feeds.mjs';

// Allow a remote runner time to connect before Node tries the next address.
setDefaultAutoSelectFamilyAttemptTimeout(3000);
const path='data/source/daily.json';
const old=fs.existsSync(path)?validate(JSON.parse(fs.readFileSync(path,'utf8'))):null;
const from=old?.rows.at(-25)?.[0]??firstSession;
const now=new Date();
const {sessions,name}=await calendar(now,from);
const until=sessions.at(-1);
if (sessions[0]!==from || !until || (old && old.rows.at(-1)[0]>until)) throw Error('交易日历不全或过期');

if (process.env.GITHUB_EVENT_NAME==='schedule' && skipClosedDay(now,old,sessions) &&
    readBenchmarks(old)?.rows.at(-1)[0]===until) {
  const message=`${name}未发现新增交易日，已有数据截至 ${until}，跳过本次发布。`;
  console.log(message);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT,'skip=true\n');
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,message+'\n');
  process.exit(0);
}

let source='东方财富', current;
try {
  current=mergeBars(old,sessions,await east(code,from,until),false);
} catch (err) {
  console.warn('切换备用日线',err.message);
  source='深交所';
  try {
    current=mergeBars(old,sessions,await szseBars(from,until),true);
  } catch (backupError) {
    if (!(err instanceof FeedUnavailable && backupError instanceof FeedUnavailable && coversSessions(old,sessions))) {
      throw backupError;
    }
    const message=`两处行情源连接失败，${name}交易日历与归档完全一致，沿用截至 ${until} 的已验证行情。`;
    console.warn(message);
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,message+'\n');
    await refreshBenchmarks(old);
    process.exit(0);
  }
}
const status={asOf:until,calendar:name,source};
const summary='创业板指 '+code+' · '+until+' 收盘 '+current.rows.at(-1)[4].toFixed(2)+' 点 · 成交量 '+current.rows.at(-1)[5]+' 手 · '+(current.rows.length-1)+' 个交易日 · '+source+' · '+name;
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,summary+'\n');
fs.writeFileSync(path,JSON.stringify(current,null,2)+'\n');
fs.writeFileSync('data/source/status.json',JSON.stringify(status,null,2)+'\n');
await refreshBenchmarks(current);
