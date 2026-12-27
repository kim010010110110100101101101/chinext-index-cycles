import {contributionHistory,entryCaps,historyWindow,minHistory} from './strategy.js';

// Each account receives the same monthly cash flow. Purchases and sales use
// the next available opening print. No interest or forced final sale.
export function simulateMonthly(bars,history=null,{sellSignals=true,fee=0,allowEntry=null,onBuy=null}={}){
  let weights=0,sessions=0;
  let cash=0,units=0,months=0,buys=0,sales=0,nav=1,peak=1,drawdown=0;
  let value=0,first=null,last=null,lastExit=null,used=false;
  for(let i=1;i<bars.length;i++){
    const [date,open,,,close]=bars[i],prior=bars[i-1][0];
    const signal=history?.get(prior);
    if(history && !signal)throw Error('缺少上一交易日的信号 '+prior);
    const payday=date.slice(0,7)!==prior.slice(0,7);
    if(!first && !payday)continue;

    // Split each day at the opening cash flow. Deposits never count as gains.
    const before=cash+units*open;
    if(value>0)nav*=before/value;
    if(payday){
      first??=date;
      months++;
      used=false;
      cash+=1000;
    }
    const equity=cash+units*open;
    if(sellSignals && units>0 && (signal?.event==='trim'||signal?.event==='exit')){
      const sell=signal.event==='exit'?units:units/3;
      cash+=sell*open*(1-fee);
      units-=sell;
      sales++;
      if(signal.event==='exit')lastExit=date;
    }
    // A skipped order leaves this month's allowance available, never past months'.
    if(!used && (!history || (signal.fraction===1 && open<=signal.cap && (!allowEntry || allowEntry(prior))))){
      cash-=1000;
      units+=1000/(open*(1+fee));
      onBuy?.(date,prior,open);
      buys++;
      used=true;
    }
    value=cash+units*close;
    weights+=units*close/value;
    sessions++;
    nav*=value/equity;
    peak=Math.max(peak,nav);
    drawdown=Math.min(drawdown,nav/peak-1);
    last=date;
  }
  return {first,last,months,buys,sales,lastExit,paid:months*1000,cash,value,drawdown,exposure:sessions?weights/sessions:null};
}

export function comparisonBars(archive,asOf,from){
  // The signal day itself needs 250 earlier closes. Include a prior day for orders.
  const eligible=archive.rows.slice(minHistory+1).filter(r=>r[0]<=asOf);
  const start=eligible.findIndex(row=>row[0]>=from);
  if(start<0)return [];
  return eligible.slice(Math.max(0,start-1));
}

export function comparePlans(archive,asOf=archive.rows.at(-1)[0],from='2010-06-01',history=contributionHistory(archive,asOf)){
  const bars=comparisonBars(archive,asOf,from);
  const base=simulateMonthly(bars);
  if(!base.months)return [];
  return [
    {id:'monthly',label:'固定月投',...base},
    {id:'dynamic',label:'动态低位＋退出',...simulateMonthly(bars,history)},
    {id:'hold',label:'动态低位不卖出',...simulateMonthly(bars,history,{sellSignals:false})},
    ...entryCaps.map(cap=>({
      id:'fixed'+cap,label:cap.toLocaleString('en-US')+' 点对照',cap,
      ...simulateMonthly(bars,contributionHistory(archive,asOf,cap))
    }))
  ];
}

// Require a full reference window and a following month to prove the last
// observation month closed. Forward outcomes are diagnostics only, never signals.
function summarizeMoves(returns){
  if(!returns.length)return {count:0,positive:0,median:null,worst:null};
  returns.sort((a,b)=>a-b);
  const mid=Math.floor(returns.length/2);
  return {count:returns.length,positive:returns.filter(x=>x>0).length,
    median:(returns[mid]+returns[Math.floor((returns.length-1)/2)])/2,worst:returns[0]};
}

export function completeMonths(archive,asOf){
  const rows=archive.rows.slice(historyWindow+1).filter(r=>r[0]<=asOf);
  const starts=[];
  for(let i=1;i<rows.length;i++){
    if(rows[i][0].slice(0,7)!==rows[i-1][0].slice(0,7))starts.push(i);
  }
  return {rows,starts};
}

export function rollingReview(archive,asOf,history){
  const {rows,starts}=completeMonths(archive,asOf);
  const stats={months:36,count:0,first:null,last:null,beatMonthly:0,lowerDrawdown:0,
    noBuys:0,withSales:0,beatHold:0,lowerThanHold:0};
  for(let i=0;i+stats.months<starts.length;i++){
    const bars=rows.slice(starts[i]-1,starts[i+stats.months]);
    const base=simulateMonthly(bars);
    const plan=simulateMonthly(bars,history);
    stats.count++;
    stats.first??=plan.first;
    stats.last=plan.last;
    if(plan.value>base.value)stats.beatMonthly++;
    if(plan.drawdown>base.drawdown)stats.lowerDrawdown++;
    if(!plan.buys)stats.noBuys++;
    if(plan.sales){
      const hold=simulateMonthly(bars,history,{sellSignals:false});
      stats.withSales++;
      if(plan.value>hold.value)stats.beatHold++;
      if(plan.drawdown>hold.drawdown)stats.lowerThanHold++;
    }
  }
  const low=[],other=[],spaced=[],horizon=6;
  let nextStart=0;
  for(let i=0;i+horizon<starts.length;i++){
    const start=starts[i],end=starts[i+horizon]-1;
    const s=history.get(rows[start-1][0]);
    const change=rows[end][4]/rows[start][1]-1;
    if(s.close<=s.cap){
      low.push(change);
      if(i>=nextStart){
        spaced.push(change);
        nextStart=i+horizon;
      }
    }else other.push(change);
  }
  stats.forward={months:horizon,low:summarizeMoves(low),other:summarizeMoves(other),nonOverlapping:summarizeMoves(spaced)};
  return stats;
}

// Report nearby parameters without choosing one based on realized returns.
export function validatePlans(archive,asOf=archive.rows.at(-1)[0],from='2010-06-01',history=contributionHistory(archive,asOf)){
  const bars=comparisonBars(archive,asOf,from);
  const fee=.001;
  const base=simulateMonthly(bars,null,{fee});
  if(!base.months)return null;
  const sensitivity=[[historyWindow,20],[historyWindow,30],[historyWindow,40],[750,30]].map(([windowDays,percentile])=>{
    const signals=windowDays===historyWindow && percentile===30?history:
      contributionHistory(archive,asOf,null,{windowDays,percentile});
    const {buys,value,drawdown,exposure}=simulateMonthly(bars,signals);
    return {windowDays,percentile,cap:signals.get(base.last).cap,buys,value,drawdown,exposure};
  });
  return {rolling:rollingReview(archive,asOf,history),sensitivity,
    costs:{fee,monthly:base.value,dynamic:simulateMonthly(bars,history,{fee}).value}};
}
