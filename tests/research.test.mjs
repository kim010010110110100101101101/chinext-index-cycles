import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {validate,toBars,exchangeBars,endOfDay,sseTarget,mergeBars,coversSessions} from '../scripts/feeds.mjs';
import {aggregate,study,bucket,shiftMonth,runs,swings} from '../docs/assets/research.js';

const archive=JSON.parse(fs.readFileSync('data/source/daily.json','utf8'));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,a+' != '+b);
const sample='2026-12-25';
const views=study(archive,sample);

test('archive has a single instrument with dated OHLCV bars',()=>{
  validate(archive);
  assert.deepEqual(Object.keys(archive).sort(),['code','rows']);
  assert.equal(archive.code,'399006');
  const history=archive.rows.filter(([d])=>d<=sample);
  assert.equal(history.length,4026);
  assert.deepEqual(history.at(-1),[sample,2226.02,2250.14,2189.33,2189.33,155396267]);
  const copy=structuredClone(archive);
  copy.rows[7][2]=copy.rows[7][3]-1;
  assert.throws(()=>validate(copy));
  copy.rows[7]=copy.rows[6];
  assert.throws(()=>validate(copy));
});
test('Eastmoney quotes normalize OHLC and read volume before turnover',()=>{
  const raw=[['2026-01-05','3229.930','3294.550','3295.290','3229.930','271932811','658127000000']];
  const parse=rows=>toBars(rows,'399006','2026-01-01',sample);
  assert.deepEqual(parse(raw).get('2026-01-05'),[3229.93,3295.29,3229.93,3294.55,271932811]);
  assert.throws(()=>parse([...raw,...raw]));
  assert.throws(()=>parse([['2026-01-05',100,101,99,95]]));
});
test('secondary quotes only add new dates and cannot hide gaps',()=>{
  const old={code:'399006',rows:archive.rows.slice(0,4)};
  const sessions=archive.rows.slice(2,5).map(r=>r[0]);
  const bars=new Map(archive.rows.slice(2,5).map(([d,...v])=>[d,v]));
  bars.get(sessions[0])[1]+=1;
  assert.deepEqual(mergeBars(old,sessions,bars,true).rows,archive.rows.slice(0,5));
  assert.throws(()=>mergeBars(old,[sessions[0],sessions[2]],bars,true));
  bars.delete(sessions[2]);
  assert.throws(()=>mergeBars(old,sessions,bars,false));
});
test('offline reuse requires the complete calendar tail without gaps or newer sessions',()=>{
  const old={rows:archive.rows.slice(0,5)};
  const sessions=old.rows.slice(1).map(r=>r[0]);
  assert.ok(coversSessions(old,sessions));
  assert.ok(coversSessions(old,sessions.slice(-2)));
  assert.ok(!coversSessions(old,[sessions[0],sessions[2],sessions[3]]));
  assert.ok(!coversSessions(old,[...sessions,archive.rows[5][0]]));
  assert.ok(!coversSessions(old,sessions.slice(0,-1)));
  assert.ok(!coversSessions(null,sessions));
  assert.ok(!coversSessions(old,[]));
});

test('China cutoff excludes intraday quotes and handles long closures',()=>{
  assert.equal(endOfDay(new Date('2026-02-01T11:59:59Z')),'2026-01-31');
  assert.equal(endOfDay(new Date('2026-02-01T12:00:00Z')),'2026-02-01');
  const js='var systemDate_global = "2027-01-03"; var whetherTradeDate_global=false; var lastTradeDate_global="2026-12-31";';
  assert.equal(sseTarget(js,new Date('2027-01-03T14:00:00Z')),'2026-12-31');
  assert.throws(()=>sseTarget(js,new Date('2027-01-04T00:05:00Z')));
});
test('calendar month clipping, ISO week year and calendar year',()=>{
  assert.equal(shiftMonth('2024-05-31',-3),'2024-02-29');
  assert.equal(shiftMonth('2024-02-29',-12),'2023-02-28');
  assert.deepEqual(bucket('2024-12-30','week'),{label:'2025-W01',end:'2025-01-03'});
  assert.deepEqual(bucket('2024-12-30','year'),{label:'2024',end:'2024-12-31'});
});
test('reference windows keep full boundary groups and exclude partial periods from counts',()=>{
  assert.deepEqual(Object.values(views).map(v=>v.rows.length),[60,52,120,17]);
  assert.deepEqual(Object.values(views).map(v=>v.stats.complete),[60,52,119,15]);
  assert.equal(views.week.rows[0].base,'2025-12-19');
  assert.equal(views.day.rows[0].base,'2026-09-24');
  assert.equal(views.month.rows.at(-1).partial,true);
  assert.equal(views.month.stats.streaks.at(-1).date,'2026-11-30');
  assert.equal(views.month.stats.up,57);
});
test('periods use first open, intraday extremes and prior close',()=>{
  const sampleBars=[
    ['2024-01-31',99,104,97,100,900],['2024-02-01',102,108,101,103,10],
    ['2024-02-02',104,114,95,105,20],['2024-02-29',103,109,96,106,30]];
  const [m]=aggregate(sampleBars,'month');
  assert.deepEqual([m.open,m.high,m.low,m.close,m.change,m.days],[102,114,95,106,6,3]);
  assert.equal(m.highDate,'2024-02-02');
  assert.deepEqual([m.volume,m.dailyVolume],[60,20]);
  near(m.rate,.06);near(m.amplitude,.19);
  assert.deepEqual(Object.values(views).map(v=>v.rows.at(-1).change),[-48.71,-149.06,-352.85,-1013.84]);
  near(views.month.stats.position,(2189.33-1184.91)/(4380.41-1184.91));
});
test('rates compound to the same point change from each window base',()=>{
  for (const {rows,stats} of Object.values(views)){
    near(rows.reduce((prod,r)=>prod*(1+r.rate),1),stats.close/stats.previous);
    near(rows.reduce((s,r)=>s+r.change,0),stats.change);
    assert.equal(stats.up+stats.down+stats.flat,stats.complete);
  }
});
test('replay ignores future extremes and uses pre-window observations for moving averages',()=>{
  const date='2025-01-15';
  assert.deepEqual(study(archive,date),study({rows:archive.rows.filter(r=>r[0]<=date)}));
  const first=study(archive,'2010-06-01');
  assert.equal(first.week.stats.complete,0);
  assert.equal(first.week.stats.upRatio,null);
  assert.equal(first.day.rows[0].ma5,null);
  const idx=archive.rows.findIndex(r=>r[0]===views.day.rows[0].date);
  near(views.day.rows[0].ma10,archive.rows.slice(idx-9,idx+1).reduce((a,r)=>a+r[4],0)/10);
});
test('flat closes break runs and unfinished changes are skipped',()=>{
  const rs=[1,1,0,1,-1,-1,-1].map((change,i)=>({change,date:i,previous:10,close:10+change,days:1,partial:i===6}));
  assert.deepEqual(runs(rs).map(g=>[g.direction,g.count]),[[1,2],[0,1],[1,1],[-1,2]]);
});
test('reversal threshold confirms a pivot later, never ahead of the confirming close',()=>{
  const bars=[100,110,120,115,108,101,112].map((x,i)=>[i,x,x,x,x]);
  assert.equal(swings(bars.slice(0,4),.10)[0].confirmed,null);
  const legs=swings(bars,.10);
  assert.deepEqual(legs.map(g=>[g.from,g.date,g.confirmed]),[[0,2,4],[2,5,6],[5,6,null]]);
  assert.equal(legs[1].days,3);
  assert.equal(legs[1].change,-19);
  assert.deepEqual(swings(bars,.30),[]);
  assert.throws(()=>swings(bars,0));
});
test('published files contain only the single index archive and period statistics',()=>{
  const built=JSON.parse(fs.readFileSync('docs/data/archive.json','utf8'));
  assert.deepEqual(built.rows,archive.rows);
  assert.equal(built.status.asOf,archive.rows.at(-1)[0]);
  const json=JSON.parse(fs.readFileSync('docs/data/periods.json','utf8'));
  assert.deepEqual(fs.readdirSync('docs/data').sort(),['archive.json','periods.json']);
  const current=study(archive);
  for (const f of ['day','week','month','year']){
    const view=json.views[f];
    assert.equal(view.rows.at(-1).date,built.status.asOf);
    assert.deepEqual(view.rows.map(r=>r.volume),current[f].rows.map(r=>r.volume));
    assert.equal(view.stats.volume,current[f].stats.volume);
  }
  const file=fs.readFileSync('创业板指点位与周期_展示页.html','utf8');
  assert.ok(file.includes('window.ARCHIVE='));
  assert.doesNotMatch(file,/src="assets\/|href="assets\//);
});

test('annual bars use the last close of the previous calendar year and exclude the open year from statistics',()=>{
  const {rows,stats}=views.year;
  assert.deepEqual(rows.map(r=>r.label),Array.from({length:17},(_,i)=>String(2010+i)));
  assert.equal(rows[0].base,'2010-05-31');
  assert.equal(rows[0].previous,1000);
  assert.equal(rows[0].date,'2010-12-31');
  assert.equal(rows[0].change,137.66);
  assert.ok(rows[0].inaugural && rows[0].partial);
  assert.equal(rows[1].previous,1137.66);
  assert.equal(rows[1].inaugural,false);
  assert.equal(views.month.rows[0].base,'2016-12-30');
  assert.equal(views.month.rows[0].label,'2017-01');
  assert.equal(views.month.rows.at(-1).label,'2026-12');
  assert.deepEqual(rows.map(r=>r.days),[143,244,243,238,245,244,244,244,243,244,243,243,242,242,242,243,238]);
  const latest=rows.at(-1);
  assert.deepEqual([latest.from,latest.base,latest.date,latest.end],['2026-01-05','2025-12-31',sample,'2026-12-31']);
  assert.deepEqual([latest.open,latest.high,latest.low,latest.close],[3229.93,4380.41,2155.01,2189.33]);
  near(latest.rate,2189.33/3203.17-1);
  near(latest.ma10,2286.247);
  assert.equal(latest.partial,true);
  assert.deepEqual([stats.up,stats.down,stats.complete],[8,7,15]);
  assert.equal(stats.streaks.at(-1).date,'2025-12-31');
});
test('the twenty-year window rolls at the first session of the next year, including the current year only once',()=>{
  const bars=Array.from({length:23},(_,i)=>[String(2005+i)+'-12-31',100,103,99,101,700]);
  const twenty=aggregate(bars,'year');
  assert.deepEqual([twenty.length,twenty[0].label,twenty.at(-1).label,twenty.at(-1).partial],[20,'2008','2027',false]);
  const next=aggregate([...bars,['2028-01-04',102,105,100,104,998]],'year');
  assert.deepEqual([next.length,next[0].label,next.at(-1).label,next.at(-1).partial],[20,'2009','2028',true]);
  assert.equal(next.at(-1).change,3);
  const replay=study(archive,'2020-05-06').year;
  assert.equal(replay.rows.length,11);
  assert.equal(replay.rows.at(-1).date,'2020-05-06');
  assert.equal(replay.stats.complete,9);
});

test('publication base has no fabricated trading range and is added once on full refresh',()=>{
  const early=archive.rows.slice(1,4);
  const rebuilt=mergeBars(null,early.map(r=>r[0]),new Map(early.map(([d,...v])=>[d,v])),false);
  assert.deepEqual(rebuilt.rows[0],['2010-05-31',null,null,null,1000,null]);
  const first=study(archive,'2010-06-01');
  assert.equal(first.day.rows[0].change,-26.77);
  assert.equal(first.year.rows[0].open,986.02);
  assert.equal(first.year.rows[0].high,994.79);
  assert.equal(first.year.stats.complete,0);
  const june=study(archive,'2010-06-30');
  assert.equal(june.month.stats.complete,1);
  assert.equal(june.week.rows[0].inaugural,true);
  assert.equal(june.month.rows[0].inaugural,false);
});
test('month window includes exactly 120 calendar months and advances in January',()=>{
  const jan=study(archive,'2025-01-06').month;
  assert.equal(jan.rows[0].label,'2015-02');
  assert.equal(jan.rows.at(-1).label,'2025-01');
  assert.equal(jan.rows.length,120);
  assert.equal(jan.stats.complete,119);
});
test('panning width depends on number of bars and available screen space',async()=>{
  const {geometry}=await import('../docs/assets/chart.js');
  assert.equal(geometry(700,17,'year').travel,0);
  for(const [size,n,f] of [[290,17,'year'],[680,120,'month'],[260,60,'day']]){
    const g=geometry(size,n,f);
    assert.ok(g.travel>0);
    near(g.travel+size,g.step*n);
  }
});

test('SZSE daily data uses low before high and volume in lots before turnover',()=>{
  const quote=[sample,'2226.02','2189.33','2189.33','2250.14','-48.71','-2.18',155396267,307385208340];
  const read=code=>exchangeBars({data:{code,picupdata:[quote]}},sample,sample);
  assert.deepEqual(read('399006').get(sample),[2226.02,2250.14,2189.33,2189.33,155396267]);
  assert.throws(()=>read('399001'));
  assert.deepEqual(toBars([[sample,'2226.02','2189.33','2250.14','2189.33']],'000001',sample,sample).get(sample),
    [2226.02,2250.14,2189.33,2189.33]);
});

test('volume must be available and a positive integer for every session',()=>{
  for(const bad of [undefined,null,'',0,-1,12.3,'unknown',Number.MAX_SAFE_INTEGER+1]){
    assert.throws(()=>toBars([[sample,100,101,102,99,bad]],'399006',sample,sample));
    const rows=[archive.rows[0],[...archive.rows[1].slice(0,5),bad]];
    assert.throws(()=>validate({code:'399006',rows}),/成交量/);
    assert.throws(()=>aggregate(rows,'year'),/成交量/);
  }
});

test('volume and per-session averages match raw lots in every period and window',()=>{
  assert.deepEqual(Object.values(views).map(v=>v.rows.at(-1).volume),[155396267,787422067,3215187305,51073860800]);
  assert.equal(views.year.rows[0].volume,223162624);
  for(const {stats,rows} of Object.values(views)){
    const daily=archive.rows.filter(r=>r[0]>=stats.from && r[0]<=sample);
    const sum=bars=>bars.reduce((s,r)=>s+r[5],0);
    assert.equal(stats.volume,sum(daily));
    assert.equal(stats.days,daily.length);
    assert.equal(stats.dailyVolume,sum(daily)/daily.length);
    for(const r of rows){
      const sessions=daily.filter(b=>b[0]>=r.from && b[0]<=r.date);
      assert.equal(r.volume,sum(sessions));
      assert.equal(r.dailyVolume,r.volume/sessions.length);
    }
  }
});

test('replay counts only actual trading days, including a partial year and excluding the reference close',()=>{
  for(const [date,lots] of [['2010-06-01',1356285],['2026-01-05',271932811]]){
    const {year,month}=study(archive,date);
    for(const v of [year,month]){
      const r=v.rows.at(-1);
      assert.equal(r.days,1);
      assert.equal(r.volume,lots);
      assert.equal(r.dailyVolume,lots);
    }
  }
});
