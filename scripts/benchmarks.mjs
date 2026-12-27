import fs from 'node:fs';
import {east,tencent} from './feeds.mjs';

const codes=['000001','000300'];
const path='data/source/benchmarks.json';

// A partial archive must be an exact date prefix. Missing closes are never
// forward-filled, and reference prices never enter the primary OHLCV rows.
export function validateBenchmarks(data,archive){
  if(!Array.isArray(data?.codes) || data.codes.join(',')!==codes.join(',') ||
     !Array.isArray(data.rows) || !data.rows.length)throw Error('参考指数代码或记录异常');
  for(const [i,row] of data.rows.entries()){
    if(row.length!==3 || row[0]!==archive.rows[i+1]?.[0])throw Error('参考指数交易日错位 '+row[0]);
    for(const col of [1,2]){
      const price=row[col];
      if(!Number.isFinite(price) || price<=0 || (i && Math.abs(price/data.rows[i-1][col]-1)>.16)){
        throw Error('参考指数收盘异常 '+codes[col-1]+' '+row[0]);
      }
    }
  }
  return data;
}

export async function fetchBenchmarks(archive,old,providers=[['东方财富',east],['腾讯',tencent]]){
  if(old)validateBenchmarks(old,archive);
  const start=Math.max(0,(old?.rows.length??0)-25);
  const expected=archive.rows.slice(start+1).map(r=>r[0]);
  const errors=[];
  for(const [source,fetchBars] of providers){
    try{
      const quotes=await Promise.all(codes.map(c=>fetchBars(c,expected[0],expected.at(-1))));
      const rows=old?.rows.slice(0,start)??[];
      for(const day of expected){
        const saved=old?.rows[rows.length];
        const prices=quotes.map(series=>series.get(day)?.[3]);
        if(prices.some(v=>!Number.isFinite(v) || v<=0))throw Error('缺少参考行情 '+day);
        if(saved && prices.some((v,j)=>Math.abs(v/saved[j+1]-1)>.001))throw Error('参考行情与归档不符 '+day);
        rows.push(saved && source==='腾讯'?saved:[day,...prices]);
      }
      return validateBenchmarks({codes,source,rows},archive);
    }catch(e){
      errors.push(source+' '+e.message);
    }
  }
  throw Error(errors.join(' / '));
}

export function readBenchmarks(archive){
  return fs.existsSync(path)?validateBenchmarks(JSON.parse(fs.readFileSync(path,'utf8')),archive):null;
}

export async function refreshBenchmarks(archive){
  const old=readBenchmarks(archive);
  let updated;
  try{
    updated=await fetchBenchmarks(archive,old);
  }catch(error){
    const message='参考指数未更新，保留上次有效记录。'+error.message;
    console.warn(message);
    if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,message+'\n');
    return;
  }
  const {codes,source,rows}=updated;
  const file=`{\n  "codes": ${JSON.stringify(codes)},\n  "source": "${source}",\n  "rows": [\n    ${rows.map(r=>JSON.stringify(r)).join(',\n    ')}\n  ]\n}\n`;
  fs.writeFileSync(path,file);
  const message=`上证指数和沪深300 · ${source} · 截至 ${rows.at(-1)[0]} 共 ${rows.length} 个交易日`;
  console.log(message);
  if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,message+'\n');
}
