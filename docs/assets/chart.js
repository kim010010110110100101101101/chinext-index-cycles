import {startYear} from './research.js';

const format=new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
export const num=v=>v==null?'—':format.format(v);
export const volumeText=v=>v>=1e8?num(v/1e8)+' 亿手':v>=1e4?num(v/1e4)+' 万手':Math.round(v).toLocaleString('en-US')+' 手';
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

const clamp=(v,min,max)=>Math.min(max,Math.max(min,v));
export function geometry(viewWidth,n,freq) {
  const pitch={day:11,week:14,month:17,year:40}[freq];
  const width=Math.max(viewWidth,n*pitch);
  return {width,step:width/n,travel:width-viewWidth};
}

// Padded ticks are display labels only. They never enter price, volume or MA series.
export function timeline(quotes,freq) {
  if(freq!=='year' || !quotes.length)return quotes;
  const count=Math.max(0,Number(quotes[0].label)-startYear);
  const gap=Array.from({length:count},(_,i)=>{
    const label=String(startYear+i);
    return {label,short:label,unpublished:true};
  });
  return gap.concat(quotes);
}

export function plot(quotes,mode,showMA,freq,initial=1,remember=()=>{},onPeriod=()=>{},showZone=false) {
  const rows=timeline(quotes,freq),gap=rows.length-quotes.length;
  const el=document.querySelector('.plot'),nav=document.querySelector('.navigator');
  const slider=nav.querySelector('.pan'),range=nav.querySelector('.shown');
  const back=nav.querySelector('.earlier'),forward=nav.querySelector('.later'),end=nav.querySelector('.to-end');
  const n=rows.length;
  let fraction=initial,lastSize='';
  function paint(){
    const w=el.clientWidth,h=el.clientHeight;
    if(!w || !h || !n || lastSize===w+'x'+h) return;
    lastSize=w+'x'+h;
    const compact=w<500,left=compact?44:58,top=12,view=w-left;
    const volumeBottom=h-30,volumeHeight=compact?62:80;
    const volumeTop=volumeBottom-volumeHeight,bottom=volumeTop-38;
    const peakVolume=Math.max(...quotes.map(r=>r.volume));
    const scale=10**Math.floor(Math.log10(peakVolume));
    const ceiling=Math.ceil(peakVolume/scale*2)*scale/2;
    const barHeight=r=>Math.max(1,volumeHeight*r.volume/ceiling);
    const {width,step,travel}=geometry(view,n,freq);
    const x=i=>(i+.5)*step;
    const quoteX=i=>x(gap+i);
    const keys=showMA?['ma5','ma10']:[];
    if(mode==='line')keys.unshift('close');
    // Keep the same y-axis while the time axis moves.
    const values=quotes.flatMap(r=>[r.high,r.low,...keys.map(k=>r[k])]).filter(v=>v!=null);
    const zone=showZone?quotes.flatMap((r,i)=>r.zone?[{x:quoteX(i),...r.zone}]:[]):[];
    for(const b of zone)values.push(b.p20,b.p30);
    const low=Math.min(...values),high=Math.max(...values);
    const target=(high-low||10)/5;
    const magnitude=10**Math.floor(Math.log10(target));
    const unit=[1,1.5,2,2.5,3,4,5,6,8,10].find(v=>v*magnitude>=target)*magnitude;
    let min=Math.floor(low/unit)*unit,max=Math.ceil(high/unit)*unit;
    if(min===max){min-=unit;max+=unit;}
    const y=v=>top+(max-v)/(max-min)*(bottom-top);
    const line=(a,b,c,d,color,dash='')=>`<line x1="${a}" y1="${b}" x2="${c}" y2="${d}" stroke="${color}" stroke-dasharray="${dash}"/>`;
    const text=(a,b,t,anchor='end')=>`<text text-anchor="${anchor}" x="${a}" y="${b}">${t}</text>`;
    let svg='',axis='';
    for(let i=0;i<=Math.round((max-min)/unit);i++){
      const v=min+i*unit,yy=y(v);
      svg+=line(0,yy,width,yy,'#e1e8f2','4 4');
      axis+=text(left-8,yy+4,Number(v.toFixed(2)).toLocaleString('en-US'));
    }
    const inset=freq==='year'?17:26;
    const spacing=freq==='year'?40:(compact?73:100);
    const labels=Math.min(n,Math.max(2,Math.floor(width/spacing)));
    for(let i=0;i<labels;i++){
      const j=labels===1?0:Math.round(i*(n-1)/(labels-1));
      svg+=text(clamp(x(j),inset,width-inset),h-6,rows[j].short,'middle');
    }
    const body=Math.min(32,Math.max(2,step*.62));
    // Price and volume share one scroll position, one timeline and one cursor.
    for(const f of [0,.5,1]){
      const yTick=volumeBottom-f*volumeHeight,v=ceiling*f;
      const label=v>=1e8?v/1e8+'亿':v>=1e4?v/1e4+'万':v;
      axis+=text(left-8,yTick+4,label);
      svg+=line(0,yTick,width,yTick,'#e1e8f2',f?'4 4':'');
    }
    quotes.forEach((r,i)=>{
      const height=barHeight(r);
      svg+=`<rect class="volume-bar" x="${quoteX(i)-body/2}" y="${volumeBottom-height}" width="${body}" height="${height}" fill="${candleColor(r)}" rx=".7"/>`;
    });
    if(zone.length){
      // Only draw dates with a known historical distribution. A step at the
      // candle boundary keeps the next close out of the preceding interval.
      const edge=key=>zone.map(b=>`${b.x-step/2},${y(b[key])} ${b.x+step/2},${y(b[key])}`).join(' ');
      const upper=edge('p30'),lower=edge('p20').split(' ').reverse().join(' ');
      svg+=`<polygon class="low-zone" fill="#10927e" fill-opacity=".12" points="${upper} ${lower}"/>
        <path d="M${upper}" fill="none" stroke="#148272" stroke-width="1.2" stroke-dasharray="4 3"/>`;
    }
    if(mode==='candle'){
      quotes.forEach((r,i)=>{
        const xx=quoteX(i),color=candleColor(r);
        svg+=line(xx,y(r.high),xx,y(r.low),color);
        svg+=`<rect class="candle" x="${xx-body/2}" y="${y(Math.max(r.open,r.close))}" width="${body}" height="${Math.max(1.4,Math.abs(y(r.close)-y(r.open)))}" fill="${color}" rx=".7"/>`;
      });
    }
    for(const key of keys){
      const pts=quotes.map((r,i)=>r[key]==null?'':quoteX(i).toFixed(2)+','+y(r[key]).toFixed(2)).filter(Boolean);
      if(!pts.length) continue;
      if(key==='close') svg+=`<defs><linearGradient id="area" x2="0" y2="1"><stop stop-color="#487cff" stop-opacity=".15"/><stop offset="1" stop-color="#487cff" stop-opacity="0"/></linearGradient></defs><polygon fill="url(#area)" points="${quoteX(0)},${bottom} ${pts.join(' ')} ${x(n-1)},${bottom}"/>`;
      svg+=`<polyline points="${pts.join(' ')}" fill="none" stroke="${colors[key]}" stroke-width="${key==='close'?2.4:1.7}" stroke-linecap="round" stroke-linejoin="round"/>`;
      if(key==='close'||pts.length===1)svg+=`<circle cx="${x(n-1)}" cy="${y(rows.at(-1)[key])}" r="3.5" fill="${colors[key]}"/>`;
    }
    const yy=y(rows.at(-1).close);
    svg+=line(gap*step,yy,width,yy,'#799ae8','3 4');
    el.innerHTML=`<svg class="fixed-axis" width="${left}" height="${h}" aria-hidden="true">${axis}</svg>
      <div class="viewport" tabindex="-1"><svg width="${width}" height="${h}" aria-hidden="true">${svg}<g class="focus"></g></svg></div>
      ${gap?`<div class="before-launch" style="left:${left}px;top:${top}px;bottom:${h-bottom}px"><span>${startYear} – ${+quotes[0].label-1}<br>创业板指尚未发布</span></div>`:''}
      <div class="volume-key" style="top:${bottom+9}px"></div>
      <div class="tip" role="status" hidden></div>`;
    const scroller=el.querySelector('.viewport'),focus=el.querySelector('.focus'),tip=el.querySelector('.tip');
    const key=el.querySelector('.volume-key'),bars=scroller.querySelectorAll('.volume-bar');
    const before=el.querySelector('.before-launch');
    let activeBar,periodIndex,focused;
    function showPeriod(i,highlight=false){
      if(periodIndex===i && focused===highlight)return;
      periodIndex=i;
      focused=highlight;
      const r=rows[i];
      onPeriod(r,highlight);
      activeBar?.classList.remove('active');
      activeBar=highlight?bars[i-gap]:null;
      activeBar?.classList.add('active');
      if(r.unpublished){
        key.innerHTML=`<span>成交量 —</span><time>${r.label} · 尚未发布</time>`;
        return;
      }
      key.innerHTML=`<span>成交量 <b>${volumeText(r.volume)}</b></span>`+
        (freq==='day'?'':`<span>日均 <b>${volumeText(r.dailyVolume)}</b></span>`)+
        `<time>${r.label}</time>`;
    }
    const ticks=[...scroller.querySelectorAll('text')].map(node=>({node,x:+node.getAttribute('x')}));
    let index=n-1,drag=null,tipScroll=0;
    nav.hidden=!travel;
    scroller.classList.toggle('movable',travel>0);
    slider.max=travel;
    slider.style.setProperty('--thumb',100*view/width+'%');
    const bounds=()=>[
      clamp(Math.floor(scroller.scrollLeft/step+.5),0,n-1),
      clamp(Math.ceil((scroller.scrollLeft+view)/step-.5)-1,0,n-1)
    ];
    function hide(){
      tip.hidden=true;
      focus.innerHTML='';
      showPeriod(bounds()[1]);
    }
    function sync(){
      // Resizing can clamp scrollLeft before ResizeObserver paints the new scale.
      // Keep the prior position until the viewport and scale agree again.
      if(!scroller.isConnected || el.clientWidth!==w)return;
      const pos=clamp(scroller.scrollLeft,0,travel);
      if(before){
        const size=clamp(gap*step-pos,0,view);
        before.hidden=!size;
        before.style.width=size+'px';
        before.firstElementChild.hidden=size<120;
      }
      if(!travel){showPeriod(n-1);return;}
      for(const t of ticks){
        t.node.style.visibility=t.x-pos<inset-1 || t.x-pos>view-inset+1?'hidden':'visible';
      }
      fraction=pos/travel;
      remember(fraction);
      slider.value=pos;
      back.disabled=pos<.5;
      end.disabled=forward.disabled=pos>=travel-.5;
      const [a,b]=bounds();
      range.textContent=rows[a].label+' — '+rows[b].label;
      slider.setAttribute('aria-valuetext',range.textContent);
      if(tip.hidden)showPeriod(b);
      else if(scroller.scrollLeft!==tipScroll)hide();
    }
    function seek(offset){
      scroller.scrollLeft=clamp(offset,0,travel);
      sync();
    }
    scroller.onscroll=sync;
    seek(fraction*travel);
    back.onclick=()=>seek(scroller.scrollLeft-view+step);
    forward.onclick=()=>seek(scroller.scrollLeft+view-step);
    end.onclick=()=>seek(travel);
    slider.oninput=()=>seek(Number(slider.value));
    function show(i){
      if(!tip.hidden && index===i && tipScroll===scroller.scrollLeft)return;
      index=clamp(i,0,n-1);
      const r=rows[index],xx=x(index);
      tipScroll=scroller.scrollLeft;
      showPeriod(index,true);
      focus.innerHTML=line(xx,top,xx,volumeBottom,'#7990b2','4 3');
      if (r.unpublished){
        tip.innerHTML=`<b>${r.label} 年 · 指数尚未发布</b><div>首个交易日为 ${quotes[0].from}</div>`;
      } else {
        focus.innerHTML+=`<circle cx="${xx}" cy="${y(r.close)}" r="4" fill="#3568ec" stroke="white" stroke-width="1.6"/>`;
        tip.innerHTML=`<b>${r.label}${r.inaugural?' · 发布首期':r.partial?' · 未完结':''}</b>`+
        (r.days>1?`<div>${r.from} 至 ${r.date}</div>`:'')+
        [['状态复盘',r.replay.label],...(r.zone?[['低位上沿',num(r.zone.p30)],['收盘分位',pct(r.zone.rank,false)]]:[]),['开盘',num(r.open)],['最高',num(r.high)],['最低',num(r.low)],['收盘',num(r.close)],
         ['涨跌',delta(r.change)+' / '+pct(r.rate)],['振幅',pct(r.amplitude,false)],
         ['成交量',r.volume.toLocaleString('en-US')+' 手'],
         ...(freq==='day'?[]:[['日均成交量',volumeText(r.dailyVolume)]]),
         ...(showMA?[['MA5',num(r.ma5)],['MA10',num(r.ma10)]]:[])].map(([name,v])=>`<div>${name}<strong>${v}</strong></div>`).join('');
      }
      tip.hidden=false;
      const local=left+xx-tipScroll;
      tip.style.left=clamp(local>w*.55?local-tip.offsetWidth-14:local+14,0,w-tip.offsetWidth)+'px';
    }
    const pick=e=>show(Math.floor((e.clientX-scroller.getBoundingClientRect().left+scroller.scrollLeft)/step));
    // Browsers handle touch scrolling, including momentum. Mouse drags use pointer capture.
    scroller.onpointerdown=e=>{
      if(!e.isPrimary || e.button!==0)return;
      hide();
      drag={id:e.pointerId,x:e.clientX,y:e.clientY,pos:scroller.scrollLeft,moved:false};
      scroller.setPointerCapture(e.pointerId);
    };
    scroller.onpointermove=e=>{
      if(!drag){if(e.pointerType==='mouse')pick(e);return;}
      if(drag.id!==e.pointerId)return;
      const dx=e.clientX-drag.x;
      if(Math.hypot(dx,e.clientY-drag.y)>4)drag.moved=true;
      if(drag.moved && travel && e.pointerType!=='touch'){
        scroller.classList.add('dragging');
        seek(drag.pos-dx);
      }
    };
    function release(){
      drag=null;
      scroller.classList.remove('dragging');
    }
    scroller.onpointerup=e=>{
      if(drag?.id!==e.pointerId)return;
      if(!drag.moved)pick(e);
      release();
    };
    scroller.onpointercancel=scroller.onlostpointercapture=release;
    scroller.onpointerleave=e=>{if(e.pointerType!=='touch')hide();};
    el.onfocusout=hide;
    el.onkeydown=e=>{
      if(e.key==='Escape')hide();
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
      e.preventDefault();
      const [a,b]=bounds();
      const origin=tip.hidden?(e.key==='ArrowLeft'?b:a):index;
      const i=e.key==='Home'?0:e.key==='End'?n-1:clamp(origin+(e.key==='ArrowLeft'?-1:1),0,n-1);
      if(i*step<scroller.scrollLeft)seek(i*step);
      else if((i+1)*step>scroller.scrollLeft+view)seek((i+1)*step-view);
      show(i);
    };
  }
  const observer=new ResizeObserver(paint);
  observer.observe(el);
  paint();
  return observer;
}
