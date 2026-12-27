// SVG plot with a shared crosshair for cumulative returns and period spreads.
export const blue='#3568ec', gold='#e79726', slate='#7786a2';
export function pct(x,digits=2,sign=true) {
  return x==null || !Number.isFinite(x) ? '—' :
    (sign && x>0?'+':'')+(x*100).toFixed(digits)+'%';
}
export function spark(values,color,id) {
  if (values.length<2) return '';
  const lo=Math.min(...values), span=Math.max(...values)-lo||1;
  const path=values.map((v,i)=>(i?'L':'M')+(i*124/(values.length-1)).toFixed(1)+' '+(40-33*(v-lo)/span).toFixed(1)).join(' ');
  return '<svg viewBox="-2 0 130 48" aria-hidden="true" class="spark"><defs><linearGradient id="'+id+'" x2="0" y2="1"><stop stop-color="'+color+'" stop-opacity=".18"/><stop offset="1" stop-color="'+color+'" stop-opacity="0"/></linearGradient></defs><path fill="url(#'+id+')" d="'+path+' L124 48H0Z"/><path fill="none" stroke="'+color+'" stroke-width="2" stroke-linejoin="round" d="'+path+'"/></svg>';
}
function axis(values) {
  const lo=Math.min(0,...values)*100, hi=Math.max(0,...values)*100;
  const ideal=(hi-lo||4)/4.6;
  const scale=10**Math.floor(Math.log10(ideal));
  const step=[1,1.5,2,2.5,3,4,5,6,8,10].find(s=>s*scale>=ideal)*scale;
  const min=Math.floor(lo/step),max=Math.ceil(hi/step)||(!min?1:0);
  return {min:min*step, max:max*step, ticks:Array.from({length:max-min+1},(_,i)=>(min+i)*step)};
}
function draw(el,rows,lines,bars) {
  const width=el.clientWidth, height=el.clientHeight;
  if (!width || !height || !rows.length) return;
  const small=width<500, top=13, left=small?45:55, right=width-12;
  const low=height-29, bottom=low-(bars?110:0), count=rows.length;
  const step=(right-left)/count;
  const x=i=>left+step*(i+.5);
  const {min,max,ticks}=axis(lines.flatMap(l=>rows.map(r=>r[l.key])));
  const y=v=>top+(max-v*100)*(bottom-top)/(max-min);
  const line=(a,b,c,d,color,dash='')=>'<line x1="'+a+'" y1="'+b+'" x2="'+c+'" y2="'+d+'" stroke="'+color+'" stroke-dasharray="'+dash+'"/>';
  const text=(a,b,t,anchor='end')=>'<text text-anchor="'+anchor+'" x="'+a+'" y="'+b+'">'+t+'</text>';
  let svg='';
  for (const tick of ticks) {
    const yy=y(tick/100);
    svg+=line(left,yy,right,yy,tick?'#e5eaf2':'#c8d1df',tick?'4 4':'')+text(left-9,yy+4,Number(tick.toFixed(3))+'%');
  }
  for (const {key,color,dash} of lines) {
    const points=rows.map((r,i)=>x(i).toFixed(2)+','+y(r[key]).toFixed(2)).join(' ');
    svg+='<polyline points="'+points+'" stroke-linejoin="round" stroke-linecap="round" fill="none" stroke="'+color+'" stroke-width="'+(count>150?1.8:2.4)+'" stroke-dasharray="'+(dash||'')+'"/>';
    svg+='<circle cx="'+x(count-1)+'" cy="'+y(rows.at(-1)[key])+'" r="4.5" stroke="white" stroke-width="1.6" fill="'+color+'"/>';
  }
  if (bars) {
    const mid=low-37;
    const cap=Math.max(1,Math.ceil(Math.max(...rows.map(r=>Math.abs(r.diff)))*100));
    svg+=text(3,bottom+24,'当期收益差（创业板 − 红利，百分点）','start');
    for (const t of [-1,0,1]) {
      const yy=mid-t*34;
      svg+=text(left-9,yy+4,String(t*cap))+line(left,yy,right,yy,t?'#edf0f6':'#c8d1df');
    }
    rows.forEach(({diff},i)=>{
      const h=diff*100/cap*34,w=Math.min(28,step*.64);
      svg+='<rect x="'+(x(i)-w/2)+'" y="'+(mid-Math.max(0,h))+'" width="'+w+'" height="'+Math.max(.6,Math.abs(h))+'" rx="1.3" fill="'+(diff>=0?blue:gold)+'" opacity=".78"/>';
    });
  }
  const labels=Math.min(count,small?4:7);
  for (let k=0;k<labels;k++) {
    const i=labels===1?0:Math.round(k*(count-1)/(labels-1));
    const r=rows[i], date=r.short||r.date.slice(0,7);
    const xx=Math.min(right-23,Math.max(left+11,x(i)));
    svg+=text(xx,height-5,date,'middle');
  }
  el.innerHTML='<svg width="100%" height="100%" aria-hidden="true">'+svg+'<g class="focus"></g></svg><div class="tip" hidden></div>';
  const tip=el.querySelector('.tip'), focus=el.querySelector('.focus');
  let index=count-1;
  function show(i) {
    index=Math.max(0,Math.min(count-1,i));
    const r=rows[index], xx=x(index);
    focus.innerHTML=line(xx,top,xx,low,'#91a2bd','4 3')+lines.map(l=>'<circle cx="'+xx+'" cy="'+y(r[l.key])+'" r="4" fill="'+l.color+'" stroke="white" stroke-width="1.4"/>').join('');
    tip.innerHTML='<b>'+r.date+(r.partial?' · 未完结':'')+'</b>'+lines.map(l=>'<div><span style="color:'+l.color+'">●</span> '+l.name+' <strong>'+pct(r[l.key])+'</strong></div>').join('')+
      (bars?'<hr><div>当期创业板 <strong>'+pct(r.rg)+'</strong></div><div>当期红利 <strong>'+pct(r.rd)+'</strong></div><div>当期差值 <strong>'+(r.diff*100).toFixed(2)+' 个百分点</strong></div>':'');
    tip.hidden=false;
    tip.style.left=Math.max(0,Math.min(width-tip.offsetWidth,xx>width*.55 ? xx-tip.offsetWidth-14 : xx+14))+'px';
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
export function plot(rows,lines,bars=false) {
  const el=document.querySelector('.plot');
  const paint=()=>draw(el,rows,lines,bars);
  const observer=new ResizeObserver(paint);
  observer.observe(el);
  paint();
  return observer;
}
