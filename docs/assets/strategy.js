// Fixed examples are retained solely as backtest controls.
export const entryCaps=[2200,2000];
export const historyWindow=1250;
export const minHistory=250;

// Insertion after equal values also gives the fraction at or below today's close.
function upperBound(sorted,x){
  let lo=0,hi=sorted.length;
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(sorted[mid]<=x)lo=mid+1;
    else hi=mid;
  }
  return lo;
}

// Read today's reference levels BEFORE inserting its close. Prices are in cents.
export function priceDistribution(windowDays=historyWindow){
  if(!Number.isInteger(windowDays) || windowDays<minHistory)throw Error('历史窗口不足');
  const sorted=[],ring=[];
  let cursor=0;
  return cents=>{
    const size=sorted.length;
    const rank=upperBound(sorted,cents);
    const point=q=>sorted[Math.ceil(size*q/100)-1]/100;
    const stats=size<minHistory?null:{
      days:size,p20:point(20),p30:point(30),p40:point(40),rank:rank/size
    };
    sorted.splice(rank,0,cents);
    if(size===windowDays)sorted.splice(upperBound(sorted,ring[cursor])-1,1);
    ring[cursor]=cents;
    cursor=(cursor+1)%windowDays;
    return stats;
  };
}
export const planRules={
  normal:{label:'正常定投',condition:'连续两天收盘均不高于历史第 30 百分位，不高于 250 日均线的 110%，且不低于 10 日均线',action:'若本月尚未定投，下一交易日可按本月预算投入一次，开盘超过前一日上限则等待。'},
  pause:{label:'暂停定投',condition:'点位超限、相对位置偏高或企稳不足两天',action:'本期保留现金，等买入条件满足。'},
  trim:{label:'考虑减仓',condition:'收盘高出 250 日均线至少 20%，且距近 250 日最高收盘不超过 10%',action:'暂停新增。有持仓时，下个交易日可考虑减去本策略份额的三分之一。'},
  exit:{label:'清仓',condition:'减仓提醒后，收盘从本轮最高收盘回落至少 8%',action:'下个交易日考虑退出本策略剩余 ETF 份额。已空仓无需操作。'},
  waiting:{label:'样本不足',condition:'不足 250 个交易日',action:'暂不生成操作建议。'}
};

// The browser has no forward holiday calendar. Flag a missing weekday close as
// pending rather than presenting an older signal as if it were calculated today.
export function awaitingClose(asOf,now=Date.now()){
  // The date changes at 16:00 China time (08:00 UTC).
  const due=new Date(Number(now)-8*3600000);
  while([0,6].includes(due.getUTCDay())) due.setUTCDate(due.getUTCDate()-1);
  return asOf<due.toISOString().slice(0,10);
}

// Prices and sums use hundredths of a point. Test conditions before rounding.
export function classify({date,cents,sum10,sum250,peak250,priorPeak,cap},previous){
  const scaled=cents*250*100;
  const inBudget=cents<=Math.round(cap*100);
  const cool=scaled<=110*sum250;
  const stable=cents*10>=sum10;
  const reason=!inBudget?'cap':!cool?'premium':!stable?'trend':'confirm';
  const confirmation=reason==='confirm'?Math.min(2,(previous?.confirmation??0)+1):0;
  const hot=scaled>=120*sum250 && cents*100>=90*peak250;
  // A risk signal is relevant to holders only. After an exit allow a new risk
  // cycle only on a fresh 250-session high or after an actual buy window.
  const flatSince=previous?.flatSince;
  let watch=previous?.watch;
  if(watch){
    if(cents>watch.peakCents)watch={...watch,peakDate:date,peakCents:cents};
    if(cents*100<=watch.peakCents*92){
      return {state:'exit',event:'exit',confirmation:0,reason:'drawdown',
        flatSince:flatSince??date,exitFrom:watch};
    }
    if(!cool)return {state:'trim',reason:'watch',watch,flatSince,confirmation:0};
  }
  if(hot && (!flatSince || cents>priorPeak)){
    watch={start:date,peakDate:date,peakCents:cents};
    return {state:'trim',event:'trim',reason:'high',watch,flatSince,confirmation:0};
  }
  if(confirmation===2){
    return {state:'normal',reason:'ready',confirmation,...(flatSince?{event:'resume'}:{})};
  }
  return {state:'pause',reason,flatSince,confirmation};
}

// A candle ends on its last actual trading day, including during a partial period.
export function periodReplay(row,signals,pendingDate){
  if(row.unpublished)return null;
  if(row.date===pendingDate)return {state:'stale',label:'待更新',fraction:null};
  const {state,label,operation,fraction}=signals.get(row.date);
  return {state,label:operation??label,fraction};
}

export function contributionHistory(archive,asOf=archive.rows.at(-1)[0],fixedCap=null,{windowDays=historyWindow,percentile=30}={}){
  if(fixedCap!==null && !entryCaps.includes(fixedCap))throw Error('无效的买入上限');
  if(![20,30,40].includes(percentile))throw Error('无效的历史分位');
  const update=fixedCap===null?priceDistribution(windowDays):null;
  const history=new Map(),closes=[];
  let sum10=0,sum60=0,sum250=0,previous;
  for(const [date,,,,close] of archive.rows.slice(1)){
    if(date>asOf)break;
    const cents=Math.round(close*100);
    closes.push(cents);
    const count=closes.length;
    sum10+=cents-(closes.at(-11)??0);
    sum60+=cents-(closes.at(-61)??0);
    sum250+=cents-(closes.at(-251)??0);
    const peak250=count>=250?Math.max(...closes.slice(-250)):null;
    const priorPeak=previous?.peak250Cents;
    const distribution=update?.(cents)??null;
    const cap=fixedCap??distribution?.['p'+percentile]??null;
    const decision=count<250 || cap===null?{state:'waiting',reason:'history',confirmation:0}:
      classify({date,cents,sum10,sum250,peak250,priorPeak,cap},previous);
    const {state,event,watch}=decision;
    const {label}=planRules[state];
    const fraction=state==='waiting'?null:state==='normal'?1:0;
    const operation=event==='resume'?'恢复定投':event==='exit'?'清仓提醒':event==='trim'?'减仓提醒':
      state==='trim'?'高位跟踪':state==='pause' && decision.flatSince?'空仓等待':label;
    const since=previous?.state===state?previous.since:date;
    const ma10=count>=10?sum10/1000:null;
    const ma60=count>=60?sum60/6000:null;
    const ma250=count>=250?sum250/25000:null;
    const signal={date,close,count,cap,distribution,...decision,label,operation,fraction,since,ma10,ma60,ma250,
      peak250Cents:peak250, deviation:ma250==null?null:close/ma250-1,
      drawdown:peak250==null?null:cents/peak250-1,
      buyCeiling:ma250==null || cap==null?null:Math.min(cap,Math.floor(sum250*110/25000)/100)};
    if(watch)signal.exitLevel=Math.floor(watch.peakCents*92/100)/100;
    history.set(date,signal);
    previous=signal;
  }
  return history;
}
