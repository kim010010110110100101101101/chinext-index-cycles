import {comparisonBars,completeMonths,simulateMonthly} from './compare.js';

const indices=[['399006','创业板指'],['000001','上证指数'],['000300','沪深300']];

// Use only the common session prefix. A missing trading day invalidates all
// subsequent comparisons, without changing any ChiNext signal.
export function marketHistory(archive,asOf=archive.rows.at(-1)[0]){
  const result=new Map(),ref=archive.benchmarks;
  if(ref?.codes?.join(',')!=='000001,000300')return result;
  const prices=[],sums=[0,0,0];
  for(const [i,[date,sh,hs]] of ref.rows.entries()){
    const row=archive.rows[i+1];
    if(date>asOf || row?.[0]!==date || ![sh,hs].every(x=>Number.isFinite(x)&&x>0))break;
    const current=[row[4],sh,hs].map(x=>Math.round(x*100));
    prices.push(current);
    const quotes=indices.map(([code,name],j)=>{
      const close=current[j],prior=prices[i-20]?.[j];
      sums[j]+=close-(prices[i-60]?.[j]??0);
      return {code,name,close:close/100,
        move:prior?close/prior-1:null,ma60:i>=59?sums[j]/6000:null,
        above:i>=59?close*60>=sums[j]:null,
        leading:prior?current[0]*prior>=close*prices[i-20][0]:null};
    });
    const [cn,sse,csi]=quotes;
    let trend='样本不足 60 日';
    if(cn.above!=null){
      trend=sse.above!==csi.above?'两项参照走势分化':
        sse.above?(cn.above?'三指数均在 60 日线及以上':'仅创业板低于 60 日线'):
        (cn.above?'仅创业板站上 60 日线':'三指数均低于 60 日线');
    }
    result.set(date,{date,quotes,trend});
  }
  return result;
}

// Apply an extra condition only after the existing two-day confirmation.
// The portfolio simulator still uses the following open and the same sales.
const scenarios=[
  ['original','原定投规则',null],
  ['sh60','上证指数 ≥ 60 日线',q=>q[1].above],
  ['hs60','沪深300 ≥ 60 日线',q=>q[2].above],
  ['cn60','创业板指 ≥ 60 日线',q=>q[0].above],
  ['vsSH','20 日不弱于上证',q=>q[1].leading],
  ['vsHS','20 日不弱于沪深300',q=>q[2].leading]
];

export function marketStudy(archive,asOf,from,signals,market){
  if(!market.has(asOf))return null;
  const bars=comparisonBars(archive,asOf,from);
  const rules=scenarios.map(([id,label,test])=>({
    id,label,allowEntry:test?day=>test(market.get(day).quotes):null
  }));
  const purchases=[];
  const position=new Map(bars.map(([date],i)=>[date,i]));
  const plans=rules.map(({id,label,allowEntry})=>{
    const buys=new Map();
    const account=simulateMonthly(bars,signals,{allowEntry,onBuy:(date,prior,open)=>{
      const month=date.slice(0,7);
      buys.set(month,date);
      if(!allowEntry){
        const i=position.get(date);
        const change=n=>bars[i+n-1]?bars[i+n-1][4]/open-1:null;
        purchases.push({month,date,prior,move20:change(20),move60:change(60)});
      }
    }});
    const blocked=purchases.filter(p=>buys.get(p.month)!==p.date)
      .map(p=>({...p,later:buys.get(p.month)??null}));
    return {id,label,...account,blocked,delayed:blocked.filter(p=>p.later).length};
  });
  if(!plans[0].months)return null;
  const {rows,starts}=completeMonths(archive,asOf);
  const rolling={months:36,first:null,last:null,count:0,filters:{}};
  for(const {id} of rules.slice(1)){
    rolling.filters[id]={win:0,loss:0,tie:0,smaller:0,larger:0};
  }
  for(let i=0;i+rolling.months<starts.length;i++){
    const cohort=rows.slice(starts[i]-1,starts[i+rolling.months]);
    const original=simulateMonthly(cohort,signals);
    rolling.first??=original.first;
    rolling.last=original.last;
    rolling.count++;
    for(const {id,allowEntry} of rules.slice(1)){
      const r=simulateMonthly(cohort,signals,{allowEntry});
      const tally=rolling.filters[id];
      const difference=Math.round(r.value*100)-Math.round(original.value*100);
      tally[difference>0?'win':difference<0?'loss':'tie']++;
      if(r.drawdown>original.drawdown+1e-10)tally.smaller++;
      if(r.drawdown<original.drawdown-1e-10)tally.larger++;
    }
  }
  return {asOf,plans,rolling};
}
