// Fractions apply to a scheduled purchase, never to existing holdings.
export const planRules = {
  normal:{label:'正常定投',fraction:1,phase:'常规定投区间',condition:'收盘低于 250 日均线的 120%，且不在空仓等待期',action:'下个定投日按原预算投入 100%，不补投此前留存的现金。'},
  pause:{label:'暂停定投',fraction:0,phase:'偏高',condition:'收盘比 250 日均线高 20% 至不足 35%',action:'本期暂停新增，保留预算。已有仓位按原计划管理。'},
  trim:{label:'考虑减仓',fraction:0,phase:'大幅偏高',condition:'收盘比 250 日均线高至少 35%',action:'暂停新增。仅当 ETF 仓位超过预设上限时，考虑调回目标比例。'},
  exit:{label:'清仓',fraction:0,phase:'高位回落',condition:'收盘先高出 250 日均线至少 50%，再从此后的最高收盘回落至少 10%',action:'下个交易日考虑一次性退出本策略的 ETF 持仓，已空仓则等待。'},
  waiting:{label:'样本不足',fraction:null,phase:'等待数据',condition:'不足 250 个交易日',action:'暂不生成操作建议。'}
};

// The browser has no forward holiday calendar. Flag a missing weekday close as
// pending rather than presenting an older signal as if it were calculated today.
export function awaitingClose(asOf,now=Date.now()){
  // The date changes at 16:00 China time (08:00 UTC).
  const due=new Date(Number(now)-8*3600000);
  while([0,6].includes(due.getUTCDay())) due.setUTCDate(due.getUTCDate()-1);
  return asOf<due.toISOString().slice(0,10);
}

// Use hundredths of an index point for exact comparisons. Keep past snapshots
// immutable so later highs and recovery days cannot change an earlier signal.
export function classify(date,cents,sum250,previous){
  const scaled=cents*250*100;
  if(previous?.state==='exit'){
    const recoveryDays=scaled<=110*sum250?previous.recoveryDays+1:0;
    if(recoveryDays<5)return {state:'exit',recoveryDays,watch:previous.watch};
    return {state:'normal',event:'resume',recoveryDays};
  }

  let watch=previous?.watch;
  if(!watch && scaled>=150*sum250)watch={start:date,peakDate:date,peakCents:cents};
  if(watch){
    if(cents>watch.peakCents)watch={...watch,peakDate:date,peakCents:cents};
    // A fast fall can cross both the exit and the ordinary buy thresholds.
    if(cents*100<=watch.peakCents*90)return {state:'exit',event:'exit',recoveryDays:0,watch};
    if(scaled<120*sum250)watch=null;
  }
  const state=scaled>=135*sum250?'trim':scaled>=120*sum250?'pause':'normal';
  return watch?{state,watch}:{state};
}

// A candle ends on its last actual trading day, including during a partial period.
export function periodReplay(row,signals,pendingDate){
  if(row.unpublished)return null;
  if(row.date===pendingDate)return {state:'stale',label:'待更新',fraction:null};
  const {state,label,operation,fraction}=signals.get(row.date);
  return {state,label:operation??label,fraction};
}

export function contributionHistory(archive,asOf=archive.rows.at(-1)[0]){
  const history=new Map();
  const closes=[];
  let sum60=0,sum250=0,previous;
  for(const [date,,,,close] of archive.rows.slice(1)){
    if(date>asOf)break;
    const cents=Math.round(close*100);
    closes.push(cents);
    const count=closes.length;
    sum60+=cents-(closes.at(-61)??0);
    sum250+=cents-(closes.at(-251)??0);
    const decision=count<250?{state:'waiting'}:classify(date,cents,sum250,previous);
    const {state,event}=decision;
    const {label,fraction}=planRules[state];
    const operation=event==='resume'?'恢复定投':event==='exit'?'清仓一次':state==='exit'?'维持空仓':label;
    const since=previous?.state===state?previous.since:date;
    const ma60=count>=60?sum60/6000:null;
    const ma250=count>=250?sum250/25000:null;
    const signal={date,close,count,...decision,label,operation,fraction,since,ma60,ma250,
      deviation:ma250==null?null:close/ma250-1,
      drawdown:ma250==null?null:cents/Math.max(...closes.slice(-250))-1};
    // The displayed trigger is the largest two-decimal close that qualifies.
    if(state==='exit')signal.recoveryLevel=Math.floor(sum250*110/(250*100))/100;
    else if(decision.watch)signal.exitLevel=Math.floor(decision.watch.peakCents*90/100)/100;
    history.set(date,signal);
    previous=signal;
  }
  return history;
}
