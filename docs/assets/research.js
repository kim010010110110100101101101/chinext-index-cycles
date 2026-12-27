export const spans = {day:3, week:12, month:120};
export const startYear = 2000;
export const periods = {day:'日', week:'周', month:'月', year:'年'};
export function shiftMonth(date, months) {
  const [y,m,d]=date.split('-').map(Number);
  return new Date(Date.UTC(y,m-1+months,Math.min(d,new Date(Date.UTC(y,m+months,0)).getUTCDate()))).toISOString().slice(0,10);
}
function iso(date) {return date.toISOString().slice(0,10);}
export function bucket(date, freq) {
  const [y,m]=date.split('-').map(Number);
  if (freq==='day') return {label:date, end:date};
  if (freq==='month') return {label:date.slice(0,7),end:iso(new Date(Date.UTC(y,m,0)))};
  if (freq==='year') return {label:String(y),end:y+'-12-31'};
  if (freq!=='week') throw Error('未知周期 '+freq);
  const th=new Date(date);
  th.setUTCDate(th.getUTCDate()+4-(th.getUTCDay()||7));
  const year=th.getUTCFullYear();
  const week=Math.ceil(((+th-Date.UTC(year,0,1))/86400000+1)/7);
  return {label:year+'-W'+String(week).padStart(2,'0'),end:iso(new Date(+th+86400000))};
}

// OHLC uses index points, volume uses lots. Never substitute zero for missing data.
const points=x=>Number(x.toFixed(2));
const mean=values=>values.length?values.reduce((a,b)=>a+b,0)/values.length:null;
export function aggregate(bars,freq) {
  const latest=bars.at(-1)[0];
  const all=[];
  for (let i=1;i<bars.length;i++) {
    const [date,open,high,low,close,volume]=bars[i];
    if(!Number.isSafeInteger(volume) || volume<=0) throw Error('缺少有效成交量 '+date);
    const {label,end}=bucket(date,freq);
    if (all.at(-1)?.label!==label) {
      all.push({label,from:date,end,days:0,volume:0,base:bars[i-1][0],previous:bars[i-1][4],
        open,high,low,highDate:date,lowDate:date});
    }
    const row=all.at(-1);
    row.date=date;
    row.days++;
    row.volume+=volume;
    row.close=close;
    if (high>=row.high) {row.high=high;row.highDate=date;}
    if (low<=row.low) {row.low=low;row.lowDate=date;}
  }
  for (const [i,row] of all.entries()) {
    row.dailyVolume=row.volume/row.days;
    row.change=points(row.close-row.previous);
    row.rate=row.change/row.previous;
    row.amplitude=points(row.high-row.low)/row.previous;
    // Publication started on a Tuesday in June. Its first week and year are incomplete.
    row.inaugural=row.from==='2010-06-01' && (freq==='year'||freq==='week');
    row.partial=row.inaugural || (row.date===latest && row.date<row.end);
    // Do not count the base-only close as a full period.
    for (const n of [5,10]) {
      row['ma'+n]=i+1<n ? null : mean(all.slice(i+1-n,i+1).map(r=>r.close));
    }
  }
  // Only the chart shows the pre-launch gap. Never create synthetic trading rows.
  if (freq==='year') return all.filter(r=>Number(r.label)>=startYear);
  if (freq==='month') return all.slice(-spans.month);
  const cutoff=shiftMonth(latest,-spans[freq]);
  return all.filter(r=>r.date>=cutoff);
}

// A flat close breaks both directions. Only finalized periods enter this list.
export function runs(rows) {
  const groups=[];
  for (const r of rows) {
    if (r.partial) continue;
    const direction=Math.sign(r.change);
    if (!direction || groups.at(-1)?.direction!==direction) {
      groups.push({direction,from:r.from,base:r.base,previous:r.previous,count:0,days:0});
    }
    const g=groups.at(-1);
    g.count++;
    g.days+=r.days;
    g.date=r.date;
    g.close=r.close;
    g.change=points(g.close-g.previous);
    g.rate=g.change/g.previous;
  }
  return groups;
}
export function overview(rows) {
  const first=rows[0],last=rows.at(-1);
  const high=rows.reduce((a,b)=>a.high>b.high?a:b);
  const low=rows.reduce((a,b)=>a.low<b.low?a:b);
  const range=points(high.high-low.low), change=points(last.close-first.previous);
  const days=rows.reduce((sum,r)=>sum+r.days,0);
  const volume=rows.reduce((sum,r)=>sum+r.volume,0);
  const done=rows.filter(r=>!r.partial);
  const streaks=runs(done);
  const up=done.filter(r=>r.change>0).length;
  const down=done.filter(r=>r.change<0).length;
  const longest=d=>Math.max(0,...streaks.filter(g=>g.direction===d).map(g=>g.count));
  return {from:first.from,base:first.base,previous:first.previous,close:last.close,
    days,volume,dailyVolume:volume/days,
    high:high.high,highDate:high.highDate,low:low.low,lowDate:low.lowDate,
    range,position:range?(last.close-low.low)/range:null,
    change,rate:change/first.previous,fromHigh:last.close/high.high-1,fromLow:last.close/low.low-1,
    complete:done.length,up,down,flat:done.length-up-down,upRatio:done.length?up/done.length:null,
    meanRate:mean(done.map(r=>r.rate)),meanAmplitude:mean(done.map(r=>r.amplitude)),
    maxUp:longest(1),maxDown:longest(-1),streaks};
}
export function study(data,asOf=data.rows.at(-1)[0]) {
  const bars=data.rows.filter(r=>r[0]<=asOf);
  if (bars.length<2) throw Error('没有可用的复盘交易日');
  const views={};
  for (const freq of Object.keys(periods)) {
    const rows=aggregate(bars,freq);
    views[freq]={rows,stats:overview(rows)};
  }
  return views;
}

// Close-to-close reversals. Never backdate the day a pivot became knowable.
export function swings(bars,threshold=.10) {
  if (!(threshold>0 && threshold<1)) throw Error('无效反转阈值');
  let direction=0,peak=0,trough=0;
  const pivots=[];
  const mark=(index,kind,i)=>pivots.push({index,kind,date:bars[index][0],level:bars[index][4],confirmed:bars[i][0]});
  for (let i=1;i<bars.length;i++) {
    const close=bars[i][4];
    if (close>=bars[peak][4]) peak=i;
    if (close<=bars[trough][4]) trough=i;
    if (direction>=0 && (bars[peak][4]-close)/bars[peak][4]>=threshold-1e-12) {
      mark(peak,'high',i);
      direction=-1;
      trough=i;
    } else if (direction<=0 && (close-bars[trough][4])/bars[trough][4]>=threshold-1e-12) {
      mark(trough,'low',i);
      direction=1;
      peak=i;
    }
  }
  return pivots.map((p,i)=>{
    const q=pivots[i+1];
    const end=q?.index??bars.length-1, [date,,,,close]=bars[end];
    const change=points(close-p.level);
    return {from:p.date,previous:p.level,date,close,change,rate:change/p.level,
      days:end-p.index,confirmed:q?.confirmed??null,fromConfirmed:p.confirmed};
  });
}
