import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {classify,planRules,contributionHistory,priceDistribution} from '../docs/assets/strategy.js';
import {simulateMonthly,comparePlans,validatePlans} from '../docs/assets/compare.js';

const archive=JSON.parse(fs.readFileSync('data/source/daily.json','utf8'));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,a+' != '+b);
const sample='2026-12-25';
const signals=contributionHistory(archive,sample);
const cents=x=>Math.round(100*x);
const decide=(price,previous,{date='day',ma10=price,ma250=2000,peak=price,priorPeak=peak,cap=2200}={})=>
  classify({date,cents:cents(price),sum10:cents(ma10)*10,sum250:cents(ma250)*250,
    peak250:cents(peak),priorPeak:cents(priorPeak),cap},previous);

test('entry needs two consecutive closes within both limits and at or above MA10',()=>{
  assert.deepEqual(Object.keys(planRules),['normal','pause','trim','exit','waiting']);
  for(const cap of [2000,2200]){
    const first=decide(cap,null,{cap});
    assert.equal(first.reason,'confirm');
    assert.equal(first.confirmation,1);
    assert.equal(first.state,'pause');
    const ready=decide(cap,first,{cap});
    assert.equal(ready.state,'normal');
    const blocked=decide(cap+0.01,ready,{cap});
    assert.equal(blocked.reason,'cap');
    assert.equal(blocked.confirmation,0);
    assert.equal(decide(cap,blocked,{cap}).confirmation,1);
  }
  const first=decide(1980,null,{ma250:1800});
  assert.equal(first.confirmation,1);
  assert.equal(decide(1980.01,first,{ma250:1800}).reason,'premium');
  assert.equal(decide(1979.99,first,{ma10:1980}).reason,'trend');
  assert.equal(decide(1979.99,first,{ma10:1980}).confirmation,0);
  assert.throws(()=>contributionHistory(archive,sample,2300),/无效/);
});

test('trim needs both a 20% premium and proximity to the trailing high, then fires once',()=>{
  assert.equal(decide(2399.99).state,'pause');
  assert.equal(decide(2429.99,null,{peak:2700}).state,'pause');
  assert.equal(decide(2430,null,{peak:2700}).event,'trim');
  const first=decide(2400,null,{date:'a'});
  assert.equal(first.event,'trim');
  const higher=decide(2600,first,{date:'b'});
  assert.equal(higher.event,undefined);
  assert.equal(first.watch.peakCents,240000);
  assert.deepEqual(higher.watch,{start:'a',peakDate:'b',peakCents:260000});
  const above=decide(2392.01,higher);
  assert.equal(above.reason,'watch');
  const exit=decide(2392,above);
  assert.equal(exit.event,'exit');
  assert.equal(exit.exitFrom.peakDate,'b');
  assert.equal(exit.confirmation,0);
});

test('a gap below the buy limit exits first, subsequent recovery or a fresh high can rearm',()=>{
  const high=decide(2500);
  const exit=decide(1900,high,{date:'exit'});
  assert.equal(exit.event,'exit');
  const wait=decide(1900,exit);
  assert.equal(wait.state,'pause');
  assert.equal(wait.flatSince,'exit');
  assert.equal(wait.event,undefined);
  const returned=decide(1900,wait);
  assert.equal(returned.event,'resume');
  assert.equal(returned.flatSince,undefined);
  assert.equal(decide(1900,returned).event,undefined);
  assert.equal(decide(2400,returned,{peak:2500}).event,'trim');
  assert.equal(decide(2500,wait,{priorPeak:2500}).state,'pause');
  assert.equal(decide(2500.01,wait,{priorPeak:2500}).event,'trim');
});

test('when MA250 catches up before the pullback, stale peaks cannot cause an exit',()=>{
  const high=decide(2400);
  const cool=decide(2310,high,{ma250:2100});
  assert.equal(cool.state,'pause');
  assert.equal(cool.watch,undefined);
  assert.equal(decide(2000,cool).reason,'confirm');
});

test('daily calculations exclude the base day and all future closes',()=>{
  assert.equal(signals.size,4025);
  assert.equal(signals.get('2010-06-01').count,1);
  assert.equal(signals.get(archive.rows[250][0]).state,'waiting');
  assert.notEqual(signals.get(archive.rows[251][0]).state,'waiting');
  for(const s of signals.values()){
    assert.equal(s.fraction,s.count<=250?null:s.state==='normal'?1:0);
    if(s.fraction)assert.ok(s.close<=s.buyCeiling && s.close>=s.ma10 && s.confirmation===2);
  }
  for(const date of ['2015-09-09','2025-07-10','2025-10-14','2026-01-07','2026-06-30','2026-07-02']){
    const past=contributionHistory(archive,date);
    assert.deepEqual(past.get(date),signals.get(date));
    assert.equal(past.has(sample),false);
    assert.deepEqual(past.get(date),contributionHistory({rows:archive.rows.filter(r=>r[0]<=date)}).get(date));
  }
  assert.equal(signals.get('2025-07-10').buyCeiling,2143.12);
  assert.equal(signals.get('2018-08-13').event,'resume');
  const fixed=contributionHistory(archive,sample,2200);
  assert.equal(fixed.get('2025-07-10').buyCeiling,2198.95);
  assert.equal(fixed.get('2015-09-09').event,'resume');
  assert.equal(contributionHistory(archive,'2015-09-09',2000).get('2015-09-09').reason,'cap');
});

test('the 2026 peak triggers a holder alert and no new buys in the ensuing slide',()=>{
  for(const cap of [null,2200,2000]){
    const h=contributionHistory(archive,sample,cap);
    assert.equal(h.get('2026-01-07').event,'trim');
    assert.equal(h.get('2026-06-30').operation,'高位跟踪');
    assert.equal(h.get('2026-06-30').exitLevel,4022.23);
    assert.equal(h.get('2026-07-02').exitFrom.peakDate,'2026-06-25');
    assert.equal(h.get('2026-07-02').operation,'清仓提醒');
    assert.equal(h.get('2026-07-03').operation,'空仓等待');
    assert.ok([...h.values()].filter(s=>s.date>='2026-07-01').every(s=>s.fraction===0));
    const last=h.get(sample);
    assert.equal(last.label,'暂停定投');
    assert.equal(last.reason,cap===2200?'trend':'cap');
    assert.equal(last.confirmation,0);
    near(last.ma10,2302.073);
    near(last.ma250,3293.94048);
    near(last.deviation,2189.33/3293.94048-1);
    near(last.drawdown,2189.33/4371.99-1);
  }
});

const bar=(date,open,close=open)=>[date,open,null,null,close];
const buy={fraction:1,cap:2000};
const hold={fraction:0};
const simulate=(bars,states)=>simulateMonthly(bars,new Map(states.map((s,i)=>[bars[i][0],s])));

test('month budget waits for a prior signal and an eligible open, without catching up missed months',()=>{
  const bars=[bar('2023-12-29',1500),bar('2024-01-02',1100),bar('2024-02-01',2001),
    bar('2024-02-02',1000,900),bar('2024-02-05',1000,1100),bar('2024-03-01',2000,2100)];
  const r=simulate(bars,[hold,buy,buy,buy,buy]);
  assert.equal(r.months,3);
  assert.equal(r.buys,2);
  assert.equal(r.cash,1000);
  near(r.value,1000+1.5*2100);
  near(r.drawdown,-.05);
  assert.throws(()=>simulate(bars,[]),/缺少/);
});

test('next-open trim sells a third, exit sells the balance, zero shares prevent further sales',()=>{
  const bars=[bar('2024-01-31',100),bar('2024-02-01',100,125),bar('2024-02-02',150,120),
    bar('2024-02-05',105,80),bar('2024-02-06',70),bar('2024-03-01',60)];
  const result=simulate(bars,[buy,{event:'trim'},{event:'exit'},{event:'exit'},{event:'trim'}]);
  assert.equal(result.sales,2);
  assert.equal(result.lastExit,'2024-02-05');
  near(result.cash,1000+10/3*150+20/3*105);
  near(result.value,result.cash);
  near(result.drawdown,1200/1300-1);
});

test('new cash at the open does not disguise the overnight drawdown',()=>{
  const result=simulateMonthly([bar('2023-12-29',100),bar('2024-01-02',100),bar('2024-02-01',50)]);
  assert.equal(result.buys,2);
  assert.equal(result.paid,2000);
  assert.equal(result.value,1500);
  near(result.drawdown,-.5);
});

test('like-for-like accounts use only available history and never sell on empty alerts',()=>{
  assert.deepEqual(comparePlans(archive,'2010-12-31'),[]);
  const recent=comparePlans(archive,sample,'2026-07-01');
  assert.deepEqual(recent.map(r=>[r.buys,r.sales,r.cash]),[[6,0,0],[0,0,6000],[0,0,6000],[0,0,6000],[0,0,6000]]);
  const decade=comparePlans(archive,sample,'2017-01-01');
  assert.deepEqual(decade.map(r=>[r.id,r.paid,r.buys,r.sales,Math.round(r.value),r.lastExit]),[
    ['monthly',120000,120,0,123325,null],['dynamic',120000,26,6,128064,'2025-10-15'],['hold',120000,26,0,128944,null],
    ['fixed2200',120000,48,6,128763,'2025-10-15'],['fixed2000',120000,43,6,127753,'2025-10-15']
  ]);
  near(decade[0].drawdown,-.5704591188);
  near(decade[1].drawdown,-.0716185111);
  near(decade[1].exposure,.0491580545);
  near(decade[3].drawdown,-.3819307859);
  assert.deepEqual(comparePlans(archive,'2025-10-14'),comparePlans({rows:archive.rows.filter(r=>r[0]<='2025-10-14')}));
  const json=JSON.parse(fs.readFileSync('docs/data/periods.json','utf8'));
  for(const [i,r] of comparePlans(archive).entries()){
    const stored=json.monthlyComparison[i];
    assert.equal(stored.id,r.id);
    near(stored.exposure,r.exposure);
    assert.equal(stored.buys,r.buys);
    near(stored.value,r.value);
    near(stored.drawdown,r.drawdown);
  }
});

test('the rolling quantiles exactly match independently sorted prior closes, including ties',()=>{
  const feed=priceDistribution(250),past=[];
  for(let i=0;i<900;i++){
    const n=150000+(17*i)%113;
    const result=feed(n);
    const ordered=past.slice(-250).sort((a,b)=>a-b);
    if(i<250)assert.equal(result,null);
    else assert.deepEqual(result,{days:250,p20:ordered[49]/100,p30:ordered[74]/100,
      p40:ordered[99]/100,rank:ordered.filter(v=>v<=n).length/250});
    past.push(n);
  }
  for(const i of [251,252,1000,1250,1251,1252,3000,4025]){
    const prev=archive.rows.slice(Math.max(1,i-1250),i).map(r=>r[4]).sort((a,b)=>a-b);
    const {distribution:d,cap,close}=signals.get(archive.rows[i][0]);
    assert.equal(d.days,prev.length);
    for(const q of [20,30,40])assert.equal(d['p'+q],prev[Math.ceil(prev.length*q/100)-1]);
    assert.equal(d.p30,cap);
    near(d.rank,prev.filter(p=>p<=close).length/prev.length);
  }
  assert.deepEqual(signals.get(sample).distribution,{days:1250,p20:1987.3,p30:2152.42,p40:2241.98,rank:.3304});
});

test('changing the current close changes its rank but never moves its own cutoff',()=>{
  const rows=archive.rows.slice(0,4026);
  const price=signals.get(sample).cap;
  rows[4025]=[sample,price,price,price,price,100];
  const current=contributionHistory({rows}).get(sample);
  assert.equal(current.cap,price);
  assert.notEqual(current.reason,'cap');
  assert.ok(current.distribution.rank<signals.get(sample).distribution.rank);
  assert.equal(decide(2051.24,null,{cap:2051.24}).confirmation,1);
});

test('sell controls use identical buys and cost sensitivity charges only filled orders',()=>{
  const bars=[bar('2024-01-31',100),bar('2024-02-01',100),bar('2024-02-02',120)];
  const history=new Map([['2024-01-31',buy],['2024-02-01',{event:'exit'}]]);
  const sells=simulateMonthly(bars,history,{fee:.001});
  const holds=simulateMonthly(bars,history,{fee:.001,sellSignals:false});
  near(holds.value,1200/1.001);
  near(sells.value,holds.value*.999);
  near(holds.exposure,1);
  near(sells.exposure,.5);
  assert.equal(holds.buys,sells.buys);
  assert.equal(holds.sales,0);
});

test('historical checks require complete months, equal warmup and no future closes',()=>{
  assert.equal(validatePlans(archive,'2011-01-04'),null);
  const early=validatePlans(archive,'2016-01-29');
  assert.equal(early.rolling.count,0);
  assert.equal(early.rolling.forward.other.count,0);
  const first=validatePlans(archive,'2016-02-01');
  assert.equal(first.rolling.forward.other.count,1);
  const idx=archive.rows.findIndex(r=>r[0]==='2015-08-03');
  const end=archive.rows.find(r=>r[0]==='2016-01-29');
  near(first.rolling.forward.other.median,end[4]/archive.rows[idx][1]-1);
  const asOf='2024-07-12';
  assert.deepEqual(validatePlans(archive,asOf),validatePlans({rows:archive.rows.filter(r=>r[0]<=asOf)}));
  const result=validatePlans(archive,sample,'2017-01-01');
  const {rolling:r,sensitivity, costs}=result;
  assert.deepEqual([r.count,r.beatMonthly,r.lowerDrawdown,r.noBuys,r.withSales,r.beatHold,r.lowerThanHold],
    [101,54,101,15,57,11,37]);
  assert.equal(r.first,'2015-08-03');
  assert.equal(r.last,'2026-11-30');
  const {low,other,nonOverlapping}=r.forward;
  assert.deepEqual([low.count,low.positive,other.count,other.positive,nonOverlapping.count,nonOverlapping.positive],
    [28,24,103,40,6,5]);
  assert.deepEqual(sensitivity.map(s=>[s.cap,s.buys]),[[1987.3,12],[2152.42,26],[2241.98,30],[1950.01,44]]);
  near(costs.dynamic,127995.95365672608);
  assert.equal(JSON.parse(fs.readFileSync('docs/data/periods.json','utf8')).validation.rolling.count,
    validatePlans(archive).rolling.count);
});
