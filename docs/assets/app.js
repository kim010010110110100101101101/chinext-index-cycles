import {study,periods,pairs,instruments} from './research.js';
import {blue,gold,slate,pct,spark,plot} from './chart.js';

const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const query=new URLSearchParams(location.search);
const data=window.ARCHIVE ?? await (await fetch('./data/archive.json')).json();
const days=data.rows.slice(1).map(r=>r[0]);
const latest=days.at(-1);
let pair=Object.hasOwn(pairs,query.get('pair'))?query.get('pair'):'sse';
let freq=Object.hasOwn(periods,query.get('freq'))?query.get('freq'):'month';
let date=days.includes(query.get('date'))?query.get('date'):latest;
let fee=[0,5,10,20].includes(Number(query.get('fee')??5))?Number(query.get('fee')??5):5;
let result,observer;
const etf=()=>pair.endsWith('ETF');
const word=()=>freq==='quarter'?'季度':periods[freq]+'度';
const round=(x,n=2)=>x==null?'—':x.toFixed(n);
const fmt=x=>x.toLocaleString('en-US',{minimumFractionDigits:etf()?3:2,maximumFractionDigits:etf()?3:2});
const rate=x=>pct(x,1,false);
const tone=x=>x>0?'up':x<0?'down':'';
const sig=x=>x==null?'样本不足':x>0?'创业板占优':x<0?'红利占优':'信号中性';
const side=x=>x>0?'blue':x<0?'gold':'muted';
const dot=color=>`<i class="dot" style="background:${color}"></i>`;
const pp=x=>x==null?'—':(x>0?'+':'')+round(100*x);
const band={day:'近 3 个月',week:'近 1 年',month:'近 3 年',quarter:'近 3 年'};
const tabs=()=>`<div class="switch freq" role="group" aria-label="观察周期">${Object.entries(periods).map(([k,v])=>`<button data-freq="${k}" aria-pressed="${freq===k}">${v}</button>`).join('')}</div>`;
const table=(head,rows,cls='')=>`<div class="scroll ${cls}"><table><thead><tr>${head.split('|').map(x=>'<th>'+x+'</th>').join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
const legend=(lines,last)=>`<div class="legend">${lines.map(l=>`<div>${dot(l.color)}${l.name} <b style="color:${l.color===gold?'var(--gold)':l.color}">${pct(last[l.key])}</b></div>`).join('')}</div>`;
const verdict=s=>s.p==null?'样本不足':s.p<.05?'切换较频繁':'轮动证据不足';
const conclusion=s=>s.p==null?'完整样本不足，暂时无法检验。':s.p<.05?'领先方切换比随机排列更频繁，单次检验达到 5% 水平。':'尚无充分证据表明两者会比随机排列更频繁地轮流领先。';

function cards() {
  const d=result.daily, last=d.at(-1), prev=d.at(-2);
  const quotes=pairs[pair].map((code,i)=>{
    const color=i?gold:blue, key=i?'d':'g', unit=i?'ud':'ug', change=last[unit]/prev[unit]-1;
    return `<article class="card quote">
      <h3>${dot(color)}${instruments[code]}<small>${code}</small></h3>
      <strong class="number">${fmt(last[key])}</strong>
      <div class="caption"><span class="${tone(change)}">${pct(change)}</span> 当日${etf()?'含息':''}涨跌</div>
      ${spark(d.slice(-21).map(r=>r[unit]),color,'s'+code)}
    </article>`;
  });
  return `<div class="cards">${quotes.join('')}
    <article class="card signal">
      <div class="row"><h3>相对强弱信号</h3><a href="#test">查看回测 →</a></div>
      <strong class="verdict ${side(last.signal)}">${sig(last.signal)}</strong>
      <div class="caption">20 日 <b>${pct(last.m20)}</b><span class="divider"></span>60 日 <b>${pct(last.m60)}</b></div>
    </article></div>`;
}
function sidebar(s) {
  return `<aside class="card panel insight">
    <div class="row"><h2>${word()}轮动观察</h2><small>${s.complete} 个完整周期</small></div>
    <div class="leaders">
      <div class="row"><span>${dot(blue)}创业板领先 <b>${s.a}</b></span><span><b>${s.b}</b> 红利领先${dot(gold)}</span></div>
      <div class="balance" style="background:${s.n?gold:'#e6eaf2'}"><i style="width:${s.n?s.a/s.n*100:0}%"></i></div>
    </div>
    <div class="metric"><span>领先方切换率</span><div><strong class="number">${rate(s.rate)}</strong> <small>${s.flips} / ${Math.max(0,s.n-1)} 次</small></div></div>
    <div class="details">
      <div class="row"><span>随机排列预期</span><b>${rate(s.expected)}</b></div>
      <div class="row"><span>收益相关系数</span><b>${round(s.correlation,3)}</b></div>
      <div class="row"><span>涨跌方向相反</span><b>${rate(s.opposite)}</b></div>
    </div>
    <div class="interpret"><b>${verdict(s)}</b><p>${conclusion(s)}</p></div>
    <a class="more" href="#research">查看四个周期的检验 →</a>
  </aside>`;
}
function market() {
  const {rows,stats}=result.views[freq], last=rows.at(-1);
  const lines=pairs[pair].map((c,i)=>({name:instruments[c],color:i?gold:blue,key:i?'totalD':'totalG'}));
  const short=r=>freq==='day'?r.date.slice(5):freq==='quarter'?r.label.slice(2).replace(' ',''):r.date.slice(0,7).replace('-','.');
  $('#content').innerHTML=cards()+`<div class="main-grid">
    <section class="card panel chart">
      <div class="row"><h2>累计收益对比</h2>${tabs()}</div>
      <div class="sub">${band[freq]} · ${rows[0].base.replaceAll('-','.')} — ${date.replaceAll('-','.')} · ${rows.length} 期${last.partial?'（末期未完结）':''}</div>
      ${legend(lines,last)}
      <div class="plot" tabindex="0" role="img" aria-label="累计收益与当期收益差，方向键逐期移动"></div>
    </section>
    ${sidebar(stats)}
    </div>
    <section class="card panel data-table">
      <div class="row"><h2>分期明细 <small>${word()} · ${rows.length} 期</small></h2>
      <button id="download" class="outline"><svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 2v10m-4-4 4 4 4-4M3 12v5h14v-5"/></svg>导出 CSV</button></div>
      ${table('周期|截止日|创业板收盘|当期涨跌|红利收盘|当期涨跌|差值（百分点）|领先方',rows.slice().reverse().map(r=>`<tr>
        <td>${r.label}${r.partial?'<small class="partial">未完结</small>':''}</td>
        <td><button class="date-link" data-date="${r.date}" title="复盘至该日">${r.date}</button></td>
        <td>${fmt(r.g)}</td><td class="${tone(r.rg)}">${pct(r.rg)}</td>
        <td>${fmt(r.d)}</td><td class="${tone(r.rd)}">${pct(r.rd)}</td>
        <td>${pp(r.diff)}</td><td class="${side(r.leader)}">${r.leader>0?'创业板':r.leader<0?'红利':'持平'}</td></tr>`),'limit')}
      <p class="note">点截止日可复盘。收盘以${etf()?'元计，收益假设除息日按收盘价再投资':'指数点计，收益不含现金分红'}。收益差为创业板减红利。</p>
    </section>`;
  observer=plot(rows.map(r=>({...r,short:short(r)})),lines,true);
  $('#download').onclick=()=>csv(rows);
}
function csv(rows) {
  const [g,d]=pairs[pair];
  const header=['周期','期初基准日','首个交易日','截止日','交易日数','未完结',g+'收盘',d+'收盘',g+'收益率(%)',d+'收益率(%)','差值(百分点)','创业板累计(%)','红利累计(%)','20日相对动量(%)','60日相对动量(%)','信号'];
  const cells=rows.map(r=>[r.label,r.base,r.from,r.date,r.days,r.partial?'是':'否',r.g,r.d,
    ...[r.rg,r.rd,r.diff,r.totalG,r.totalD,r.m20,r.m60].map(x=>x==null?'':round(x*100,6)),sig(r.signal)]);
  const blob=new Blob(['\ufeff'+[header,...cells].map(r=>r.join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
  const link=document.createElement('a');
  link.href=URL.createObjectURL(blob);
  link.download=g+'-'+d+'-'+freq+'-'+date+'.csv';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),2000);
}
function research() {
  const views=result.views, {rows,stats:s}=views[freq];
  $('#content').innerHTML=`<section class="card panel data-table">
    <div class="row"><h2>领先方是否经常切换？</h2><a href="#method">检验方法 →</a></div>
    <p class="note">选取每期收益较高的一方，检验相邻两期更换领先方的次数是否超过随机排列的预期。</p>
    ${table('周期|完整期数|切换次数|切换率|随机预期|单侧 p 值|收益相关|结论',Object.entries(views).map(([key,{stats:t}])=>`<tr class="${key===freq?'selected':''}">
      <td><button data-freq="${key}" class="link">${periods[key]} · ${band[key]}</button></td>
      <td>${t.complete}</td><td>${t.flips} / ${Math.max(0,t.n-1)}</td><td>${rate(t.rate)}</td>
      <td>${rate(t.expected)}</td><td>${round(t.p,4)}</td><td>${round(t.correlation,3)}</td><td>${verdict(t)}</td></tr>`))}
    <p class="note">固定双方各自领先的次数，随机打乱先后顺序。p 值越小，随机出现同样多或更多切换的机会越低。这里按单次 5% 判断，未做多重检验校正。</p>
    </section>
    <section class="card panel timeline">
      <div class="row"><h2>${word()}领先记录</h2>${tabs()}</div>
      <div class="legend"><div>${dot(blue)}创业板领先 ${s.a} 期</div><div>${dot(gold)}红利领先 ${s.b} 期</div></div>
      <div class="tiles">${rows.map(r=>`<button data-date="${r.date}" class="tile ${side(r.leader)} ${r.partial?'open':''}" title="${r.date} · 创业板 ${pct(r.rg)} · 红利 ${pct(r.rd)}">
        <span>${r.label}${r.partial?' *':''}</span><b>${pp(r.diff)}</b></button>`).join('')}</div>
      <p class="note">格内为本期收益差，单位为百分点。蓝色为创业板领先，橙色为红利领先。带 * 的未完结周期不参与统计。点击格子可复盘。</p>
      <div class="interpret"><b>${verdict(s)}</b><p>${conclusion(s)} 同期一涨一跌占 ${rate(s.opposite)}。相邻两期领先方的变化和同期涨跌方向是两个不同的问题。</p></div>
    </section>`;
}

function simulation() {
  const {trial,fundPair}=result;
  if (!trial) {
    $('#content').innerHTML='<section class="card panel">至少需要 60 个交易日形成信号，再经一个交易日执行。请选择更晚的复盘日。</section>';
    return;
  }
  const lines=['跟随强势方','反向切换','等权持有'].map((name,i)=>({name,key:'v'+i,color:[blue,gold,slate][i],dash:i===2?'6 4':''}));
  const [trend,reverse,bench]=trial.books;
  const curve=trend.history.map(({date,value},i)=>({date,v0:value,v1:reverse.history[i].value,v2:bench.history[i].value}));
  const annual=[];
  for (const [i,r] of curve.entries()) {
    const y=r.date.slice(0,4);
    if (annual.at(-1)?.year!==y) annual.push({year:y,begin:curve[i-1],from:r.date});
    annual.at(-1).end=r;
  }
  $('#content').innerHTML=`<section class="card panel chart trial">
    <div class="row"><h2>轮动策略累计收益</h2><label>单边成本 <select id="fee">${[0,5,10,20].map(n=>`<option value="${n}" ${fee===n?'selected':''}>${n} bp</option>`).join('')}</select></label></div>
    <div class="sub">${trial.start} 至 ${trial.end} · ${etf()?'ETF 含息':'价格指数'}信号 · 交易 ${pairs[fundPair].join(' 与 ')}，含分红再投资</div>
    ${legend(lines,curve.at(-1))}
    <div class="plot" tabindex="0" role="img" aria-label="累计收益回测，方向键逐日移动"></div>
    <div class="interpret"><b>跟随强势方相对等权持有 ${pp(trend.profit-bench.profit)} 个百分点</b>
    <p>信号变化后的下一个交易日收盘调仓。中性时调至各半，信号不变时继续持有。等权基准仅在建仓时各半。回测使用全部可用历史，结果属于样本内模拟。</p></div>
    </section>
    <section class="card panel data-table"><div class="row"><h2>收益与风险</h2><a href="#method">回测假设 →</a></div>
    ${table('策略|累计收益|相对等权（百分点）|最大回撤|调仓次数|成本 / 初始本金',trial.books.map((b,i)=>`<tr><td>${dot(lines[i].color)}${lines[i].name}</td><td>${pct(b.profit)}</td><td>${pp(b.profit-bench.profit)}</td><td>${pct(b.drawdown)}</td><td>${b.changes}</td><td>${pct(b.cost,2,false)}</td></tr>`))}
    <h2>逐年表现</h2>
    ${table('区间|跟随强势方|反向切换|等权持有',annual.map(a=>`<tr><td>${a.from} 至 ${a.end.date}</td>${lines.map(l=>'<td>'+pct((1+a.end[l.key])/(1+(a.begin?.[l.key]??0))-1)+'</td>').join('')}</tr>`))}
    <p class="note">按实际模拟区间分年，首尾年可能不完整。调仓次数不含初次建仓，成本包含建仓与每次买卖。1 bp 为万分之一。</p></section>`;
  observer=plot(curve,lines);
  $('#fee').onchange=e=>{fee=Number(e.target.value);render();};
}
function method() {
  const meta=data.status;
  $('#content').innerHTML=`<section class="card panel prose">
    <h2>行情与保存期限</h2>
    <p>共同收盘日为 ${latest}，共 ${days.length} 个收益日。交易日核对使用${meta.calendar}，行情来自<a href="https://quote.eastmoney.com/">东方财富</a>，备选为<a href="https://gu.qq.com/">腾讯证券</a>。本次使用备用行情的代码为${meta.fallback.join('、')||'无'}。</p>
    <p>基准收盘日为 2023-12-29，自 2024-01-02 起保留每日原始记录。日线近 3 个月、周线近 1 年、月线和季线近 3 年。按期末交易日筛选，边界首期保留整期及上期收盘作为基准。选择日期可复盘，非交易日回退到此前最近交易日。历史数据可能经事后修订。</p>
    <p>周按 ISO 周分组，月、季按自然日历。末期尚未到周五、月末或季末时标为未完结，下一周期出现后确认上期结束。遇周末或节假日，确认可能延后。最新一期计入曲线，检验只用完整周期。</p>
    <h2>指数与 ETF</h2>
    <p>价格指数比较创业板指 399006 与上证红利 000015 或中证红利 000922，不包含现金分红。ETF 口径使用创业板 ETF 159915 与对应的红利 ETF 510880 或 515180。卡片列示实际收盘，收益按每日（收盘价 + 每份除息额）÷ 前收盘价连乘，假设除息日收盘将现金再投资。基金费用、跟踪误差和折溢价都会造成差异。</p>
    <p>分红与拆分来自天天基金的 ${data.codes.slice(3).map(c=>`<a href="https://fundf10.eastmoney.com/fhsp_${c}.html">${c}</a>`).join('、')}。截至所选日期的每份现金分红如下。</p>
    ${table('除息日|基金|每份分红（元）',data.dividends.filter(e=>e.date<=date).map(e=>`<tr><td>${e.date}</td><td>${e.code}</td><td>${e.cash.toFixed(4)}</td></tr>`))}
    <h2>如何检验轮动</h2>
    <p>每期收益为本期末相对上期末的涨跌，差值为创业板收益减红利收益。累计收益统一以上图首期前一个交易日为起点。同期收益用 Pearson 相关，反向占比统计一涨一跌的完整期数占比。</p>
    <p>每期由收益更高的一方领先，剔除未完结期和完全持平期。剩余 n 期中各自领先 a、b 期，切换率等于相邻领先方改变的次数除以 n−1。固定次数随机排列，预期切换率为 2ab / [n(n−1)]。采用 Wald–Wolfowitz 游程检验的精确单侧上尾，检验切换是否异常频繁。单边全胜时不检验。短窗口和多次比较会降低结论可靠性。</p>
    <h2>信号与模拟交易</h2>
    <p>将创业板累计净值除以红利累计净值，观察这个比值过去 20 和 60 个交易日的涨跌。20 日涨幅超过 2% 且 60 日为正时，创业板占优。20 日跌幅超过 2% 且 60 日为负时，红利占优。其他情形为中性。固定阈值用于探索，未做参数寻优。</p>
    <p>信号按日计算，次日收盘才执行。跟随策略持有强势 ETF，反向策略持有另一只。中性时调至各半，之后仅在状态改变时调仓。等权对照以各 50% 买入并持有。收益均计 ETF 分红，默认每笔买入或卖出收取成交额的 0.05%，期末按持仓计价，未扣平仓费。忽略税费、流动性、整手限制和分红到账延迟。最大回撤按每日扣费后净值相对历史峰值计算。</p>
    <p>自动更新每天北京时间 22:13 运行，工作日 09:35 与 12:35 补查。20 时前不采纳当日行情。数据缺失、历史分红变化或出现折算时停止发布，保留上一版。<a href="https://github.com/kim010010110110100101101101/chinext-dividend-rotation/actions">查看运行记录</a></p>
  </section>`;
}
function render() {
  const page=['#market','#research','#test','#method'].includes(location.hash)?location.hash.slice(1):'market';
  observer?.disconnect();
  result=study(data,pair,date,fee);
  $$('nav a').forEach(a=>a.hash==='#'+page?a.setAttribute('aria-current','page'):a.removeAttribute('aria-current'));
  const i=days.indexOf(date);
  $('#date').value=date;
  $('#pair').value=pair.slice(0,3);
  $('#next').disabled=i===days.length-1;
  $('#previous').disabled=!i;
  $('#reset').hidden=date===latest;
  $$('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(etf()===(b.dataset.mode==='fund'))));
  const url=new URL(location.href);
  url.search='';
  if (date!==latest) url.searchParams.set('date',date);
  if (freq!=='month') url.searchParams.set('freq',freq);
  if (pair!=='sse') url.searchParams.set('pair',pair);
  if (fee!==5) url.searchParams.set('fee',fee);
  if (location.protocol!=='file:') history.replaceState(null,'',url);
  const stale=Date.now()-Date.parse(latest+'T20:00:00+08:00')>4*86400000;
  $('#fresh').textContent='数据截至 '+latest;
  $('#fresh').classList.toggle('stale',stale);
  $('#notice').hidden=!stale && date===latest;
  $('#notice').textContent=date!==latest?'正在复盘 '+date+' 的收盘数据。':'最新收盘距今超过四天，可能遇到长假或更新延迟。请查看数据说明及运行记录。';
  ({market,research,test:simulation,method})[page]();
}
$('#date').min=days[0];
$('#date').max=latest;
$('#date').onchange=e=>{date=days.findLast(d=>d<=e.target.value)??days[0];render();};
$('#pair').onchange=e=>{pair=e.target.value+(etf()?'ETF':'');render();};
$('#reset').onclick=()=>{date=latest;render();};
$('#previous').onclick=()=>{date=days[days.indexOf(date)-1];render();};
$('#next').onclick=()=>{date=days[days.indexOf(date)+1];render();};
document.addEventListener('click',e=>{
  const b=e.target.closest('button');
  if (!b) return;
  if (b.dataset.freq) freq=b.dataset.freq;
  else if (b.dataset.mode) pair=pair.slice(0,3)+(b.dataset.mode==='fund'?'ETF':'');
  else if (b.dataset.date) {date=b.dataset.date;window.scrollTo(0,0);}
  else return;
  render();
});
window.addEventListener('hashchange',()=>{render();window.scrollTo(0,0);});
render();
