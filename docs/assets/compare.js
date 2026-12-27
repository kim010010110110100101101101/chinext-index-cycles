import {contributionHistory,entryCaps} from './strategy.js';

// Each account receives the same monthly cash flow. Purchases and sales use
// the next available opening print. No interest, fees or forced final sale.
export function simulateMonthly(bars,history=null){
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
    if(units>0 && (signal?.event==='trim'||signal?.event==='exit')){
      const sell=signal.event==='exit'?units:units/3;
      cash+=sell*open;
      units-=sell;
      sales++;
      if(signal.event==='exit')lastExit=date;
    }
    // A skipped order leaves this month's allowance available, never past months'.
    if(!used && (!history || (signal.fraction===1 && open<=signal.cap))){
      cash-=1000;
      units+=1000/open;
      buys++;
      used=true;
    }
    value=cash+units*close;
    nav*=value/equity;
    peak=Math.max(peak,nav);
    drawdown=Math.min(drawdown,nav/peak-1);
    last=date;
  }
  return {first,last,months,buys,sales,lastExit,paid:months*1000,cash,value,drawdown};
}

export function comparePlans(archive,asOf=archive.rows.at(-1)[0],from='2010-06-01'){
  // The 250th trading day is the first eligible decision, not an execution day.
  const eligible=archive.rows.slice(250).filter(r=>r[0]<=asOf);
  const start=eligible.findIndex(row=>row[0]>=from);
  if(start<0)return [];
  const bars=eligible.slice(Math.max(0,start-1));
  const base=simulateMonthly(bars);
  if(!base.months)return [];
  return [{cap:null,...base},...entryCaps.map(cap=>({
    cap,...simulateMonthly(bars,contributionHistory(archive,asOf,cap))
  }))];
}
