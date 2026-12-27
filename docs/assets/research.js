// All rates are decimals. Round only in the UI and machine-readable exports.
export const spans = {day:3, week:12, month:36, quarter:36};
export const periods = {day:'日', week:'周', month:'月', quarter:'季'};
export const instruments = {
  '399006':'创业板指', '000015':'上证红利', '000922':'中证红利',
  '159915':'创业板ETF', '510880':'红利ETF', '515180':'红利ETF易方达'
};
export const pairs = {
  sse:['399006','000015'], csi:['399006','000922'],
  sseETF:['159915','510880'], csiETF:['159915','515180']
};
export function shiftMonth(date, months) {
  const [y,m,d]=date.split('-').map(Number);
  return new Date(Date.UTC(y,m-1+months,Math.min(d,new Date(Date.UTC(y,m+months,0)).getUTCDate()))).toISOString().slice(0,10);
}
function iso(date) {return date.toISOString().slice(0,10);}
export function bucket(date, freq) {
  const [y,m]=date.split('-').map(Number);
  if (freq==='day') return {label:date, end:date};
  if (freq==='month') return {label:date.slice(0,7),end:iso(new Date(Date.UTC(y,m,0)))};
  if (freq==='quarter') {
    const q=Math.ceil(m/3);
    return {label:y+' Q'+q,end:iso(new Date(Date.UTC(y,q*3,0)))};
  }
  const th=new Date(date);
  th.setUTCDate(th.getUTCDate()+4-(th.getUTCDay()||7));
  const year=th.getUTCFullYear();
  const week=Math.ceil(((+th-Date.UTC(year,0,1))/86400000+1)/7);
  return {label:year+'-W'+String(week).padStart(2,'0'),end:iso(new Date(+th+86400000))};
}
export function tape(data, pair, asOf) {
  const [ga,da]=pairs[pair].map(k=>data.codes.indexOf(k)+1);
  if (!ga || !da) throw Error('缺少代码');
  const cash=new Map(data.dividends.map(e=>[e.code+e.date,e.cash]));
  const result=[];
  for (const row of data.rows) {
    const [date]=row;
    if (asOf && date>asOf) break;
    const prev=result.at(-1);
    const g=row[ga], d=row[da];
    const cg=cash.get(pairs[pair][0]+date)??0, cd=cash.get(pairs[pair][1]+date)??0;
    const ug=prev ? prev.ug*((g+cg)/prev.g) : 1;
    const ud=prev ? prev.ud*((d+cd)/prev.d) : 1;
    const rel=k=>result.length<k ? null : (ug/result.at(-k).ug)/(ud/result.at(-k).ud)-1;
    const m20=rel(20), m60=rel(60);
    const signal=m60==null ? null : m20>.02 && m60>0 ? 1 : m20<-.02 && m60<0 ? -1 : 0;
    result.push({date,g,d,ug,ud,m20,m60,signal});
  }
  return result;
}
export function aggregate(series, freq) {
  const latest=series.at(-1).date;
  const cutoff=shiftMonth(latest,-spans[freq]);
  const groups=[];
  for (let i=1;i<series.length;i++) {
    const {label,end}=bucket(series[i].date,freq);
    if (groups.at(-1)?.label!==label) groups.push({label,end,start:i});
    groups.at(-1).stop=i;
  }
  const visible=groups.filter(p=>series[p.stop].date>=cutoff);
  if (!visible.length) return [];
  const origin=series[visible[0].start-1];
  return visible.map(({label,end,start,stop})=>{
    const before=series[start-1], last=series[stop];
    const rg=last.ug/before.ug-1, rd=last.ud/before.ud-1;
    const diff=rg-rd;
    return {label,from:series[start].date,date:last.date,base:before.date,
      partial:stop===series.length-1 && last.date<end, days:stop-start+1,
      g:last.g,d:last.d,rg,rd,diff,leader:Math.abs(diff)<1e-12?0:Math.sign(diff),
      totalG:last.ug/origin.ug-1,totalD:last.ud/origin.ud-1,
      m20:last.m20,m60:last.m60,signal:last.signal};
  });
}
function choose(n,k) {
  if (k<0 || k>n) return 0;
  let value=1;
  for (let i=1;i<=Math.min(k,n-k);i++) value*= (n+1-i)/i;
  return value;
}
// Exact upper tail of the number of runs, conditional on the two leader counts.
export function runs(leaders) {
  const xs=leaders.filter(x=>x!==0);
  const n=xs.length, a=xs.filter(x=>x>0).length, b=n-a;
  const flips=xs.slice(1).filter((x,i)=>x!==xs[i]).length;
  const rate=n>1 ? flips/(n-1) : null;
  if (!a || !b) return {a,b,n,flips,rate,expected:null,p:null};
  let count=0;
  for (let r=flips+1;r<=n;r++) {
    const k=Math.floor(r/2);
    count+=r%2===0 ? 2*choose(a-1,k-1)*choose(b-1,k-1)
      : choose(a-1,k)*choose(b-1,k-1)+choose(a-1,k-1)*choose(b-1,k);
  }
  return {a,b,n,flips,rate,expected:2*a*b/(n*(n-1)),p:Math.min(1,count/choose(n,a))};
}
export function statistics(rows) {
  const complete=rows.filter(r=>!r.partial), n=complete.length;
  const mean=k=>complete.reduce((s,r)=>s+r[k],0)/n;
  const x=mean('rg'), y=mean('rd');
  let xy=0,xx=0,yy=0,opposite=0;
  for (const {rg,rd} of complete) {
    xy+=(rg-x)*(rd-y); xx+=(rg-x)**2; yy+=(rd-y)**2;
    if (rg*rd<0) opposite++;
  }
  return {...runs(complete.map(r=>r.leader)),complete:n,
    correlation:xx*yy>0 ? xy/Math.sqrt(xx*yy) : null,opposite:n?opposite/n:null};
}

// The close at t determines orders at t+1 close. Accrue t+1 returns FIRST.
// Rebalance only on a change of state. Starting from cash costs one buy.
export function simulate(signals, funds, bps=5) {
  if (signals.length!==funds.length || signals.some((s,i)=>s.date!==funds[i].date)) throw Error('交易日未对齐');
  if (!Number.isFinite(bps) || bps<0 || bps>100) throw Error('无效费率');
  const fee=bps/10000;
  const start=signals.findIndex(s=>s.signal!=null)+1;
  if (!start || start>=funds.length) return null;
  const books=[1,-1,0].map(direction=>({direction,g:0,d:0,peak:1,drawdown:0,changes:0,cost:0,history:[]}));
  for (let i=start;i<funds.length;i++) {
    const prev=funds[i-1], cur=funds[i];
    for (const book of books) {
      book.g*=cur.ug/prev.ug;
      book.d*=cur.ud/prev.ud;
      const target=(1+book.direction*signals[i-1].signal)/2;
      if (target!==book.target) {
        const first=i===start;
        const gross=first ? 1 : book.g+book.d;
        // Solve net = gross - fee * (absolute purchases + absolute sales).
        const side=Math.sign(gross*target-book.g);
        const net=first ? gross/(1+fee)
          : (gross+fee*side*(book.g-book.d))/(1+fee*side*(2*target-1));
        book.g=net*target;
        book.d=net*(1-target);
        book.cost+=gross-net;
        book.target=target;
        if (!first) book.changes++;
      }
      const value=book.g+book.d;
      book.peak=Math.max(book.peak,value);
      book.drawdown=Math.min(book.drawdown,value/book.peak-1);
      book.history.push({date:cur.date,value:value-1,target:book.target});
      book.profit=value-1;
    }
  }
  return {start:funds[start].date,end:funds.at(-1).date,books};
}
export function study(data,pair,asOf,bps=5) {
  const daily=tape(data,pair,asOf);
  const views={};
  for (const f of Object.keys(spans)) {
    const rows=aggregate(daily,f);
    views[f]={rows,stats:statistics(rows)};
  }
  const fundPair=pair.slice(0,3)+'ETF';
  const funds=pair===fundPair?daily:tape(data,fundPair,asOf);
  return {daily,views,fundPair,trial:simulate(daily,funds,bps)};
}
