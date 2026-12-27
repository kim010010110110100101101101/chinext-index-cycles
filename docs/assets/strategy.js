// A scheduled contribution rule, using the underlying index's completed daily closes.
// Multipliers apply to the next planned contribution, never to existing holdings.
export const planRules = {
  trim:{label:'考虑减仓',fraction:0,phase:'大幅偏高',condition:'收盘比 250 日均线高至少 35%',action:'暂停新增。仅当 ETF 仓位超过预设上限时，考虑调回目标比例。'},
  pause:{label:'暂停定投',fraction:0,phase:'偏高',condition:'收盘比 250 日均线高 20% 至不足 35%',action:'本期暂停新增，保留预算。已有仓位按原计划管理。'},
  half:{label:'减半定投',fraction:.5,phase:'深度回撤',condition:'收盘比 250 日均线低至少 20%，且低于 60 日均线',action:'下个定投日按原预算投入 50%，其余留作现金。'},
  normal:{label:'正常定投',fraction:1,phase:'常规定投区间',condition:'未触发减半、暂停或减仓条件',action:'下个定投日按原预算投入 100%，不补投此前留存的现金。'},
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

// Use integer hundredths of an index point so exact thresholds are inclusive.
export function classify(cents,sum60,sum250) {
  const scaled=cents*250*100;
  if(scaled>=135*sum250)return 'trim';
  if(scaled>=120*sum250)return 'pause';
  if(scaled<=80*sum250 && cents*60<sum60)return 'half';
  return 'normal';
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
    const state=count<250?'waiting':classify(cents,sum60,sum250);
    const {label,fraction}=planRules[state];
    const since=previous?.state===state?previous.since:date;
    const ma60=count>=60?sum60/6000:null;
    const ma250=count>=250?sum250/25000:null;
    const signal={date,close,count,state,label,fraction,since,ma60,ma250,
      deviation:ma250==null?null:close/ma250-1,
      drawdown:ma250==null?null:cents/Math.max(...closes.slice(-250))-1};
    history.set(date,signal);
    previous=signal;
  }
  return history;
}
