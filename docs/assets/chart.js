const format=new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
export const num=v=>v==null?'—':format.format(v);
export const delta=v=>(v>0?'+':'')+num(v);
export const pct=(v,signed=true)=>v==null?'—':(signed && v>0?'+':'')+(v*100).toFixed(2)+'%';
const colors={close:'#3169dc',ma5:'#de9021',ma10:'#865ac8'};
const candleColor=r=>r.close>r.open?'#db5257':r.close<r.open?'#0a9a79':'#718198';
export function spark(rows) {
  if (rows.length<2) return '';
  const values=rows.map(r=>r.close);
  const lo=Math.min(...values),span=Math.max(...values)-lo||1;
  const path=values.map((v,i)=>(i?'L':'M')+(i*112/(values.length-1)).toFixed(1)+' '+(36-32*(v-lo)/span).toFixed(1)).join(' ');
  return `<svg class="spark" aria-hidden="true" viewBox="-2 0 116 42" preserveAspectRatio="none"><path d="${path} L112 42H0Z" fill="currentColor" opacity=".08"/><path d="${path}" stroke="currentColor" fill="none" stroke-width="1.8" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`;
}
function draw(el,rows,mode,showMA) {
  const w=el.clientWidth,h=el.clientHeight;
  if (!w || !h || !rows.length) return;
  const compact=w<500, left=compact?44:58, right=w-12, top=12,bottom=h-30;
  const n=rows.length, step=(right-left)/n;
  const x=i=>left+(i+.5)*step;
  const keys=showMA?['ma5','ma10']:[];
  if (mode==='line') keys.unshift('close');
  const values=rows.flatMap(r=>[r.high,r.low,...keys.map(k=>r[k])]).filter(v=>v!=null);
  const low=Math.min(...values),high=Math.max(...values);
  const target=(high-low||10)/5;
  const magnitude=10**Math.floor(Math.log10(target));
  const unit=[1,1.5,2,2.5,3,4,5,6,8,10].find(v=>v*magnitude>=target)*magnitude;
  let min=Math.floor(low/unit)*unit,max=Math.ceil(high/unit)*unit;
  if (min===max) {min-=unit;max+=unit;}
  const y=v=>top+(max-v)/(max-min)*(bottom-top);
  const line=(a,b,c,d,color,dash='')=>`<line x1="${a}" y1="${b}" x2="${c}" y2="${d}" stroke="${color}" stroke-dasharray="${dash}"/>`;
  const text=(a,b,t,anchor='end')=>`<text text-anchor="${anchor}" x="${a}" y="${b}">${t}</text>`;
  let svg='';
  for(let i=0;i<=Math.round((max-min)/unit);i++){
    const v=min+i*unit,yy=y(v);
    svg+=line(left,yy,right,yy,'#e1e8f2','4 4')+text(left-9,yy+4,Number(v.toFixed(2)).toLocaleString('en-US'));
  }
  const labels=Math.min(n,compact?4:rows[0].short.length===4?10:7);
  for(let i=0;i<labels;i++){
    const j=labels===1?0:Math.round(i*(n-1)/(labels-1));
    const xx=Math.max(left+10,Math.min(right-20,x(j)));
    svg+=text(xx,h-6,rows[j].short,'middle');
  }
  if (mode==='candle') {
    const width=Math.min(32,Math.max(2,step*.62));
    rows.forEach((r,i)=>{
      const xx=x(i), color=candleColor(r);
      svg+=line(xx,y(r.high),xx,y(r.low),color);
      svg+=`<rect x="${xx-width/2}" y="${y(Math.max(r.open,r.close))}" width="${width}" height="${Math.max(1.4,Math.abs(y(r.close)-y(r.open)))}" fill="${color}" rx=".7"/>`;
    });
  }
  for(const key of keys){
    const pts=rows.map((r,i)=>r[key]==null?'':x(i).toFixed(2)+','+y(r[key]).toFixed(2)).filter(Boolean);
    if(!pts.length) continue;
    if(key==='close') svg+=`<defs><linearGradient id="area" x2="0" y2="1"><stop stop-color="#487cff" stop-opacity=".15"/><stop offset="1" stop-color="#487cff" stop-opacity="0"/></linearGradient></defs><polygon fill="url(#area)" points="${x(0)},${bottom} ${pts.join(' ')} ${x(n-1)},${bottom}"/>`;
    svg+=`<polyline points="${pts.join(' ')}" fill="none" stroke="${colors[key]}" stroke-width="${key==='close'?2.4:1.7}" stroke-linecap="round" stroke-linejoin="round"/>`;
    if(key==='close'||pts.length===1) svg+=`<circle cx="${x(n-1)}" cy="${y(rows.at(-1)[key])}" r="3.5" fill="${colors[key]}"/>`;
  }
  const yy=y(rows.at(-1).close);
  svg+=line(left,yy,right,yy,'#799ae8','3 4');
  el.innerHTML=`<svg width="100%" height="100%" aria-hidden="true">${svg}<g class="focus"></g></svg><div class="tip" hidden></div>`;
  const focus=el.querySelector('.focus'),tip=el.querySelector('.tip');
  let index=n-1;
  function show(i){
    index=Math.max(0,Math.min(n-1,i));
    const r=rows[index],xx=x(index);
    focus.innerHTML=line(xx,top,xx,bottom,'#7990b2','4 3')+`<circle cx="${xx}" cy="${y(r.close)}" r="4" fill="#3568ec" stroke="white" stroke-width="1.6"/>`;
    tip.innerHTML=`<b>${r.label}${r.partial?' · 未完结':''}</b>`+
      (r.days>1?`<div>${r.from} 至 ${r.date}</div>`:'')+
      [['开盘',num(r.open)],['最高',num(r.high)],['最低',num(r.low)],['收盘',num(r.close)],
       ['涨跌',delta(r.change)+' / '+pct(r.rate)],['振幅',pct(r.amplitude,false)],
       ...(showMA?[['MA5',num(r.ma5)],['MA10',num(r.ma10)]]:[])].map(([name,v])=>`<div>${name}<strong>${v}</strong></div>`).join('');
    tip.hidden=false;
    tip.style.left=Math.max(0,Math.min(w-tip.offsetWidth,xx>w*.55?xx-tip.offsetWidth-14:xx+14))+'px';
  }
  function hide(){tip.hidden=true;focus.innerHTML='';}
  el.onpointermove=el.onpointerdown=e=>show(Math.floor((e.clientX-el.getBoundingClientRect().left-left)/step));
  el.onpointerleave=e=>{if(e.pointerType!=='touch')hide();};
  el.onblur=hide;
  el.onkeydown=e=>{
    if (e.key==='Escape') hide();
    if (['ArrowLeft','ArrowRight'].includes(e.key)) {
      e.preventDefault();
      show(index+(e.key==='ArrowLeft'?-1:1));
    }
  };
}
export function plot(rows,mode,showMA) {
  const el=document.querySelector('.plot');
  const paint=()=>draw(el,rows,mode,showMA);
  const observer=new ResizeObserver(paint);
  observer.observe(el);
  paint();
  return observer;
}
