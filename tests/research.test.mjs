import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {validate,parseActions,toBars,endOfDay} from '../scripts/feeds.mjs';
import {aggregate,tape,study,pairs,bucket,shiftMonth,statistics,runs,simulate} from '../docs/assets/research.js';

const archive=JSON.parse(fs.readFileSync('data/source/daily.json','utf8'));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9, a+' != '+b);
const sample='2026-12-25';

test('archive is synchronous, sorted and contains valid quotes',()=>{
  validate(archive);
  assert.equal(archive.rows.filter(([d])=>d<=sample).length,724);
  const copy=structuredClone(archive);
  copy.rows[7][2]=null;
  assert.throws(()=>validate(copy));
  assert.throws(()=>toBars([['2026-01-01',0,50],['2026-01-01',0,49]],'000015','2026-01-01','2026-01-02'));
});

test('China cutoff never takes a noon quote',()=>{
  assert.equal(endOfDay(new Date('2026-02-01T11:59:59Z')),'2026-01-31');
  assert.equal(endOfDay(new Date('2026-02-01T12:00:00Z')),'2026-02-01');
});
test('calendar month clipping, ISO year and quarter rollover',()=>{
  assert.equal(shiftMonth('2024-05-31',-3),'2024-02-29');
  assert.equal(shiftMonth('2024-02-29',-12),'2023-02-28');
  assert.deepEqual(bucket('2024-12-30','week'),{label:'2025-W01',end:'2025-01-03'});
  assert.equal(bucket('2025-04-01','quarter').end,'2025-06-30');
});
test('reference windows, full boundary groups, first return and incomplete periods',()=>{
  const {views}=study(archive,'sse',sample);
  assert.deepEqual(Object.values(views).map(v=>v.rows.length),[60,52,36,12]);
  assert.equal(views.week.rows[0].base,'2025-12-19');
  assert.equal(views.day.rows[0].base,'2026-09-24');
  assert.equal(views.month.stats.complete,35);
  assert.equal(views.quarter.stats.complete,11);
  assert.equal(views.week.stats.complete,52);
  const m=views.month.rows;
  near(m[0].rg,m[0].g/1891.37-1);
  near(m.at(-1).rg,2189.33/2542.18-1);
  near(m.at(-1).totalD,3356.84/2797.82-1);
  assert.equal(views.month.stats.flips,15);
  assert.equal(views.month.stats.n,35);
  assert.equal(views.month.stats.a,18);
  assert.equal(views.month.stats.b,17);
});
test('as-of truncation does not leak future prices, dividends or signals',()=>{
  const date='2025-01-15';
  const short={...archive,rows:archive.rows.filter(r=>r[0]<=date),dividends:archive.dividends.filter(e=>e.date<=date)};
  assert.deepEqual(study(archive,'sseETF',date),study(short,'sseETF'));
  const first=study(archive,'sse','2024-01-02');
  assert.equal(first.trial,null);
  assert.equal(first.views.week.stats.n,0);
  assert.equal(first.daily.at(-1).signal,null);
});
test('dividends use ex-date per share, unknown conversions stop update',()=>{
  const html='<th>分红发放日</th><tr><td>2024</td><td>2024-01-22</td><td>2024-01-23</td><td>每10份派现金1.3100元</td></tr></table>拆分折算比例暂无</table>';
  assert.deepEqual(parseActions(html,'510880',sample),[{code:'510880',date:'2024-01-23',cash:.131}]);
  assert.throws(()=>parseActions(html.replace('暂无','2025-01-01'),'510880',sample));
  const x=tape(archive,'sseETF','2024-01-23');
  near(x.at(-1).ud/x.at(-2).ud,(x.at(-1).d+.131)/x.at(-2).d);
  near(x.at(-1).ug/x.at(-2).ug,x.at(-1).g/x.at(-2).g);
});
test('each pair compounds to identical wealth in every frequency',()=>{
  for (const key of Object.keys(pairs)) {
    const t=tape(archive,key,sample);
    const m=t.at(-1);
    near(m.m20,(m.ug/t.at(-21).ug)/(m.ud/t.at(-21).ud)-1);
    assert.equal(m.signal,-1);
    for (const f of ['day','week','month','quarter']) {
      const rows=aggregate(t,f);
      for (const k of ['g','d']) {
        const compound=rows.reduce((v,r)=>v*(1+r['r'+k]),1);
        near(compound,m['u'+k]/t.find(r=>r.date===rows[0].base)['u'+k]);
      }
    }
  }
});
test('exact runs probability agrees with exhaustive random orderings',()=>{
  const cases=Array.from({length:256},(_,n)=>Array.from({length:8},(_,i)=>n&(1<<i)?1:-1));
  for (const c of cases) {
    const t=runs(c);
    if (!t.a || !t.b) {assert.equal(t.p,null);continue;}
    const subset=cases.filter(s=>s.filter(x=>x===1).length===t.a);
    const counts=subset.map(s=>s.slice(1).filter((x,i)=>x!==s[i]).length);
    near(t.p,counts.filter(x=>x>=t.flips).length/counts.length);
    near(t.expected,counts.reduce((a,b)=>a+b,0)/counts.length/7);
  }
});
test('ties removed, incomplete observations do not affect statistics',()=>{
  const s=statistics([{rg:1,rd:-1,leader:1},{rg:0,rd:0,leader:0},{rg:-1,rd:1,leader:-1},{rg:9,rd:9,leader:1,partial:true}]);
  assert.equal(s.flips,1);assert.equal(s.n,2);assert.equal(s.complete,3);near(s.correlation,-1);
});
test('trade next close after return accrual, passive benchmark drifts, fees self-financing',()=>{
  const sig=[1,-1,-1,-1].map((signal,date)=>({signal,date}));
  const funds=[1,3,6,24].map((ug,date)=>({ug,ud:1,date}));
  const [long,rev,passive]=simulate(sig,funds,0).books;
  near(long.profit,1);near(rev.profit,3);near(passive.profit,3.5);
  assert.equal(long.changes,1);
  const [costly]=simulate(sig,funds,10).books;
  near(costly.profit+1,2/1.001*.999/1.001);
  assert.ok(costly.profit<long.profit);
});
test('published archive and offline document match the validated input',()=>{
  const built=JSON.parse(fs.readFileSync('docs/data/archive.json','utf8'));
  assert.deepEqual(built.rows,archive.rows);
  assert.equal(built.status.asOf,archive.rows.at(-1)[0]);
  for (const key of Object.keys(pairs)) {
    const json=JSON.parse(fs.readFileSync('docs/data/'+key+'.json','utf8'));
    assert.equal(json.views.day.rows.at(-1).date,built.status.asOf);
    assert.ok(json.simulation.books.every(b=>b.drawdown<=0 && b.cost>=0));
  }
  const file=fs.readFileSync('创业板与红利轮动_展示页.html','utf8');
  assert.ok(file.includes('window.ARCHIVE='));
  assert.doesNotMatch(file,/src="assets\/|href="assets\//);
});

test('SSE backup confirms holiday closure and rejects a stale clock',async()=>{
  const {sseTarget}=await import('../scripts/feeds.mjs');
  const js='var systemDate_global = "2027-01-03"; var whetherTradeDate_global=false; var lastTradeDate_global="2026-12-31";';
  assert.equal(sseTarget(js,new Date('2027-01-03T14:00:00Z')),'2026-12-31');
  assert.throws(()=>sseTarget(js,new Date('2027-01-04T00:05:00Z')));
  const open=js.replace('2027-01-03','2027-01-04').replace('false','true');
  assert.equal(sseTarget(open,new Date('2027-01-04T01:00:00Z')),'2026-12-31');
  assert.equal(sseTarget(open,new Date('2027-01-04T14:00:00Z')),'2027-01-04');
});
