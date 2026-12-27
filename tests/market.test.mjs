import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {readBenchmarks,validateBenchmarks,fetchBenchmarks} from '../scripts/benchmarks.mjs';
import {marketHistory,marketStudy} from '../docs/assets/market.js';
import {contributionHistory} from '../docs/assets/strategy.js';

const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const archive=read('data/source/daily.json');
archive.benchmarks=readBenchmarks(archive);
const asOf='2026-12-25',from='2017-01-01';
const refs=marketHistory(archive,asOf);
const history=contributionHistory(archive,asOf);
const result=marketStudy(archive,asOf,from,history,refs);
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,a+' != '+b);
const prefix=end=>({...archive,rows:archive.rows.filter(([d])=>d<=end),
  benchmarks:{...archive.benchmarks,rows:archive.benchmarks.rows.filter(([d])=>d<=end)}});

test('benchmark rows must track the exact session prefix for both indices',()=>{
  const sample=prefix('2010-06-10');
  assert.equal(validateBenchmarks(sample.benchmarks,sample),sample.benchmarks);
  for(const kind of ['missing','repeated','jump','invalid','symbol']){
    const data=structuredClone(sample.benchmarks);
    if(kind==='missing')data.rows.splice(2,1);
    if(kind==='repeated')data.rows[4]=data.rows[3];
    if(kind==='jump')data.rows[1][2]*=2;
    if(kind==='invalid')data.rows[3][1]=null;
    if(kind==='symbol')data.codes.reverse();
    assert.throws(()=>validateBenchmarks(data,sample));
  }
  assert.equal(marketHistory({...sample,benchmarks:null}).size,0);
  sample.benchmarks.rows.splice(4,1);
  assert.equal(marketHistory(sample).size,4);
  assert.equal(marketStudy(sample,'2010-06-10',from,history,marketHistory(sample)),null);
});

test('incremental refresh saves a pair only after checking both feeds and preserves older closes on fallback',async()=>{
  const sample=prefix('2010-07-30');
  const old=prefix('2010-07-26').benchmarks;
  const original=structuredClone(old);
  const provider=async(code,from,to)=>{
    assert.equal(from,old.rows.at(-25)[0]);
    assert.equal(to,'2010-07-30');
    return new Map(sample.benchmarks.rows.filter(([d])=>d>=from)
      .map(row=>[row[0],[0,0,0,row[code==='000001'?1:2]]]));
  };
  const partial=async(...args)=>{
    const entries=await provider(...args);
    if(args[0]==='000300')entries.delete('2010-07-30');
    return entries;
  };
  const backup=async(...args)=>{
    const entries=await provider(...args);
    entries.get(old.rows.at(-1)[0])[3]+=.01;
    return entries;
  };
  const data=await fetchBenchmarks(sample,old,[['东方财富',partial],['腾讯',backup]]);
  assert.equal(data.source,'腾讯');
  assert.deepEqual(data.rows,sample.benchmarks.rows);
  assert.deepEqual(old,original);
  await assert.rejects(fetchBenchmarks(sample,old,[['东方财富',partial]]),/缺少参考行情/);
});

test('relative changes share the same 20-day base, MA60 includes the signal close',()=>{
  assert.equal(refs.size,4025);
  const first=archive.rows[1][0];
  assert.equal(refs.get(first).quotes[0].move,null);
  assert.equal(refs.get(archive.rows[20][0]).quotes[1].move,null);
  assert.equal(refs.get(archive.rows[59][0]).quotes[2].above,null);
  assert.notEqual(refs.get(archive.rows[60][0]).quotes[2].above,null);
  const snap=refs.get(asOf);
  assert.equal(snap.trend,'三指数均低于 60 日线');
  const [cn,sh,hs]=snap.quotes;
  near(cn.move,-.10418746624331);
  near(sh.move,-.01351729798225);
  near(hs.move,-.03943333349741);
  near(sh.ma60,3655.293833333);
  near(hs.ma60,4064.427833333);
  assert.equal(sh.leading,false);
  assert.deepEqual(snap.quotes.map(q=>q.close),[2189.33,3557.74,3902.84]);
});

test('comparison thresholds include ties, without a look ahead on relative performance',()=>{
  const a=structuredClone(prefix('2010-10-11'));
  a.rows.slice(1).forEach(r=>r[4]=1050);
  a.benchmarks.rows.forEach(r=>{r[1]=2200;r[2]=4000;});
  const day=a.rows[60][0];
  assert.ok(marketHistory(a,day).get(day).quotes.every(q=>q.above && q.leading));
  a.benchmarks.rows[59][2]+=.01;
  assert.equal(marketHistory(a,day).get(day).quotes[2].leading,false);
  assert.equal(marketHistory(a,day).get(day).quotes[1].leading,true);
});

test('only prior-day permission affects a purchase, and delayed buys are distinct from omitted months',()=>{
  const {plans,rolling}=result;
  assert.deepEqual(plans.map(p=>[p.id,p.buys,Math.round(p.value),p.blocked.length,p.delayed]),[
    ['original',26,128064,0,0],['sh60',16,125107,17,7],['hs60',18,125580,15,7],
    ['cn60',12,123586,18,4],['vsSH',16,124610,16,6],['vsHS',15,124320,18,7]
  ]);
  assert.ok(plans.every(p=>p.months===120 && p.paid===120000 && p.sales===6));
  const sh=plans[1];
  near(sh.drawdown,-.05989654432281);
  assert.ok(sh.blocked.every(p=>!refs.get(p.prior).quotes[1].above && history.get(p.prior).fraction===1));
  const postponed=sh.blocked.find(p=>p.date==='2024-09-05');
  assert.equal(postponed.later,'2024-09-26');
  const missed=sh.blocked.find(p=>p.date==='2024-01-02');
  assert.equal(missed.prior,'2023-12-29');
  assert.equal(missed.later,null);
  near(missed.move20,-.1403955490148331);
  assert.equal(rolling.count,101);
  assert.deepEqual(rolling.filters.sh60,{win:17,loss:68,tie:16,smaller:84,larger:0});
  for(const r of Object.values(rolling.filters))assert.equal(r.win+r.loss+r.tie,rolling.count);
});

test('replay excludes all future prices, even for postponed dates and forward diagnostics',()=>{
  const day='2024-09-09',a=prefix(day);
  const sliced=marketStudy(a,day,from,contributionHistory(a),marketHistory(a));
  assert.deepEqual(sliced,marketStudy(archive,day,from,history,refs));
  const last=sliced.plans[1].blocked.at(-1);
  assert.equal(last.date,'2024-09-05');
  assert.equal(last.later,null);
  assert.equal(last.move20,null);
  assert.equal(last.move60,null);
  const before=prefix('2024-09-04');
  const current=marketHistory({...a,benchmarks:before.benchmarks});
  assert.equal(marketStudy(a,day,from,history,current),null);
  assert.deepEqual(contributionHistory(a),contributionHistory({...a,benchmarks:null}));
});

test('build publishes the same common closes and no stale market result',()=>{
  const data=read('docs/data/archive.json'),summary=read('docs/data/periods.json');
  assert.deepEqual(data.benchmarks,archive.benchmarks);
  const current=marketHistory(archive).get(summary.asOf);
  if(!current){
    assert.equal(summary.marketSnapshot,null);
    assert.equal(summary.marketComparison,null);
  }else{
    assert.equal(summary.marketComparison.asOf,summary.asOf);
    assert.equal(summary.marketSnapshot.date,summary.asOf);
    near(summary.marketSnapshot.quotes[1].move,current.quotes[1].move);
    near(summary.marketComparison.plans[0].value,summary.monthlyComparison[1].value);
  }
});
