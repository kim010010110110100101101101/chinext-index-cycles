import {planRules,contributionHistory,awaitingClose,periodReplay} from './strategy.js';
import {study,periods,swings,startYear} from './research.js';
import {num,delta,pct,spark,plot,volumeText} from './chart.js';

const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const data=window.ARCHIVE ?? await (await fetch('./data/archive.json',{cache:'no-cache'})).json();
const days=data.rows.slice(1).map(r=>r[0]),latest=days.at(-1);
const query=new URLSearchParams(location.search);
let freq=Object.hasOwn(periods,query.get('freq'))?query.get('freq'):'month';
let date=days.includes(query.get('date'))?query.get('date'):latest;
let mode=query.get('chart')==='line'?'line':'candle', showMA=query.get('ma')!=='0';
let threshold=[5,10,15,20].includes(+query.get('threshold'))?+query.get('threshold'):10;
let views,observer,signals,stale;
const offsets=new Map();
const band={day:'近 3 个月',week:'近 1 年',month:'近 10 年',year:startYear+' 年起'};
const current={day:'当日',week:'本周',month:'本月',year:'本年'};
const tone=x=>x>0?'up':x<0?'down':'';
const dir=x=>x>0?'上涨':x<0?'下跌':'持平';
const pending=r=>r.inaugural?'<small class="partial">发布首期</small>':r.partial?'<small class="partial">未完结</small>':'';
const dateLink=d=>`<button class="date-link" data-date="${d}" title="复盘到 ${d}">${d}</button>`;
const table=(head,rows,cls='')=>`<div class="scroll ${cls}"><table><thead><tr>${head.split('|').map(x=>'<th>'+x+'</th>').join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
const tabs=()=>`<div class="switch freq" role="group" aria-label="观察周期">${Object.entries(periods).map(([k,v])=>`<button data-freq="${k}" aria-pressed="${freq===k}">${v}</button>`).join('')}</div>`;
const display=x=>x==null?'—':pct(x,false);
const volumeCell=v=>`<span title="${Math.round(v).toLocaleString('en-US')} 手">${volumeText(v)}</span>`;
const summaryPair=(key,val)=>`<div class="row"><span>${key}</span><b>${val}</b></div>`;

const planStates=['normal','pause','trim','exit'];
function stateReplay(row,focused){
  const title=`<div class="replay-title"><b>状态复盘</b><small>${periods[freq]}线 · ${focused?'所选周期':'区间末期'}</small></div>`;
  if(row.unpublished)return title+`<div class="replay-period">${row.label} 年 · 指数尚未发布</div>`;
  const s=row.replay;
  const period=row.from===row.date?row.date:row.from+' 至 '+row.date;
  const budget=s.fraction==null?'—':s.fraction*100+'%';
  return title+`<div class="replay-period">
      <time datetime="${row.date}">${period}</time>
      <span class="state-item" data-state="${s.state}">${s.label}</span>
    </div>
    <div class="replay-values"><span>收盘 <b>${num(row.close)}</b> 点</span>
      <span>计划投入 <b>${budget}</b></span></div>`;
}

function rules(selected){
  return `<div class="rule-grid">${planStates.map(state=>{
    const rule=planRules[state];
    return `<div class="rule${state===selected?' applicable':''}"><b>${rule.label}</b><span>${rule.condition}</span>
       <p>${rule.action}</p></div>`;
  }).join('')}</div>
  <p class="note"><b>清仓优先。</b>从首次达到 250 日均线的 150% 当天起跟踪最高收盘。若回落达 10%，触发一次清仓。若回落尚不足 10% 时收盘已低于 250 日均线的 120%，则取消跟踪。</p>
  <p class="note"><b>恢复定投。</b>清仓后从下一交易日开始计数。连续 5 个交易日收盘不超过各自 250 日均线的 110%，才在下个计划定投日恢复，期间保持空仓。任一天超出门槛就重新计数。</p>
  <p class="note">只对本策略的 ETF 仓位进行判断。清仓以外的信号按周或月定投日执行，使用此前最近一次收盘数据。已到仓位上限时暂停新增，减仓只处理超配部分。每个交易日收盘后更新，切换图表周期不影响判断。</p>
  <p class="note">规则使用创业板指 399006 的收盘点位，适用于跟踪该指数的 ETF。阈值是研究假设，未经收益优化。清仓后可能错过反弹。未计入费率、跟踪误差、溢折价及个人投资期限，指数仍可能继续下跌。</p>`;
}
function exitHistory(){
  const cycles=[];
  for(const s of signals.values()){
    if(s.event==='exit')cycles.push({date:s.date});
    if(s.event==='resume')cycles.at(-1).resume=s.date;
  }
  if(!cycles.length)return '';
  return `<div class="exit-history"><b>清仓与恢复记录</b><small>点击日期复盘</small>
    ${cycles.reverse().map(c=>`<div>清仓 ${dateLink(c.date)} <span>→</span> ${c.resume?'恢复 '+dateLink(c.resume):'空仓等待中'}</div>`).join('')}</div>`;
}
function planReason(s,rule){
  if(s.state==='waiting')return `已收录 ${s.count} 个交易日，需要 250 日。`;
  if(s.state==='exit'){
    if(s.event==='exit')return `从 ${s.watch.peakDate} 的 ${num(s.watch.peakCents/100)} 点回落 ${pct(1-s.close*100/s.watch.peakCents,false)}，触发清仓。`;
    return `${s.since} 触发清仓 · 恢复进度 ${s.recoveryDays}/5 日 · 今日门槛 ≤ ${num(s.recoveryLevel)} 点`;
  }
  if(s.watch)return `高位跟踪中 · 最高收盘 ${num(s.watch.peakCents/100)} 点 · 回落 10% 至 ${num(s.exitLevel)} 点触发清仓`;
  if(s.event==='resume')return '连续 5 个交易日满足恢复条件，空仓等待结束。';
  return `${rule.phase} · ${s.since} 起 · ${rule.condition}`;
}
function planCard(){
  const s=signals.get(date),rule=planRules[s.state];
  const outdated=date===latest && stale;
  const caption=date!==latest?'历史复盘':outdated?'上次收盘':'收盘参考';
  const status=outdated?'待更新':s.label;
  const description=outdated?`最近信号为“${s.operation}”，请等待更新后再判断。`:
    s.state==='exit' && !s.event?'维持空仓，暂停新增。已清仓无需再次卖出。':rule.action;
  const reason=outdated?'':planReason(s,rule);
  return `<section class="card plan" data-state="${outdated?'stale':s.state}" aria-label="创业板 ETF 定投参考">
    <div class="plan-row">
      <div class="verdict">
        <div class="plan-head"><h2>创业板 ETF 定投</h2><b class="flag">${status}</b><small>${caption} · ${s.date}</small></div>
        <p>${description}</p><small>${reason}</small>
      </div>
      <div class="plan-stats">
        ${[['60 日均线',num(s.ma60)],['250 日均线',num(s.ma250)],['偏离 250 日均线',pct(s.deviation)],['距 250 日收盘高点',pct(s.drawdown)]].map(([k,v])=>`<div>${k}<b>${v}</b></div>`).join('')}
      </div>
    </div>
    <div class="state-replay" role="group" aria-label="定投状态复盘"></div>
    <details><summary>定投规则与风险</summary>${rules(outdated?null:s.state)}${exitHistory()}</details>
  </section>`;
}

function cards(){
  return `<div class="cards">${Object.entries(views).map(([k,{rows}])=>{
    const last=rows.at(-1);
    return `<button class="card quote" data-freq="${k}" aria-pressed="${k===freq}" title="切换至${periods[k]}线">
      <span class="tag">${current[k]}涨跌${pending(last)}</span>
      <strong class="${tone(last.change)}">${delta(last.change)}<small> 点</small></strong>
      <span class="${tone(last.change)}">${pct(last.rate)}</span>
      ${spark(rows.slice(-20))}
    </button>`;
  }).join('')}</div>`;
}
function sidebar(s) {
  return `<aside class="card panel insight">
    <div class="row"><h2>区间位置</h2><small>${band[freq]}</small></div>
    ${freq==='year'&&views.year.rows[0].inaugural?'<p class="origin">2000—2009 年指数尚未发布。实际数据自 2010-06-01 起，统计和导出仅含已发布行情。</p>':''}
    <div class="metric"><strong>${s.position==null?'—':(100*s.position).toFixed(1)+'%'}</strong><span>收盘在高低点之间的位置</span></div>
    <div class="range">${s.position==null?'':`<i style="left:${100*s.position}%"></i>`}</div>
    <div class="row ends"><div>最低 ${num(s.low)}<small>${s.lowDate}</small></div><div>最高 ${num(s.high)}<small>${s.highDate}</small></div></div>
    <div class="details">
      ${summaryPair('区间涨跌',`<span class="${tone(s.change)}">${delta(s.change)} 点 · ${pct(s.rate)}</span>`)}
      ${summaryPair('距区间高点',pct(s.fromHigh))}
      ${summaryPair('较区间低点',pct(s.fromLow))}
      ${summaryPair('高低点差',num(s.range)+' 点')}
      ${summaryPair('区间成交量',volumeCell(s.volume))}
      ${summaryPair('日均成交量',volumeCell(s.dailyVolume))}
    </div>
    <div class="aside-footer">
      <div class="row"><b>完整周期</b><small>${s.complete} 期</small></div>
      <div class="row ratio"><span class="up">上涨 ${s.up}</span><span>持平 ${s.flat}</span><span class="down">下跌 ${s.down}</span></div>
      <a class="more" href="#research">查看连续涨跌与波段 →</a>
    </div>
  </aside>`;
}
function market() {
  const {rows,stats}=views[freq],last=rows.at(-1);
  const short=r=>freq==='day'?r.date.slice(5):freq==='year'?r.label:r.date.slice(0,7).replace('-','.');
  $('#content').innerHTML=cards()+planCard()+`<div class="main-grid">
    <section class="card panel chart">
      <div class="row"><h2>点位走势</h2>${tabs()}</div>
      <div class="sub">${band[freq]} · ${freq==='year'?'实际数据 ':''}${rows[0].from} 至 ${last.date} · ${rows.length} 期${last.partial&&!last.inaugural?'<small class="partial">末期未完结</small>':''}</div>
      <div class="row options">
        <div class="switch chart-mode" role="group" aria-label="图表类型">
          <button data-mode="candle" aria-pressed="${mode==='candle'}">K 线</button><button data-mode="line" aria-pressed="${mode==='line'}">收盘线</button>
        </div>
        <label><input type="checkbox" id="ma" ${showMA?'checked':''}> 均线</label>
        ${showMA?`<div class="legend"><div class="ma5">MA5 <b>${num(last.ma5)}</b></div><div class="ma10">MA10 <b>${num(last.ma10)}</b></div></div>`:''}
      </div>
      <div class="plot" tabindex="0" role="group" aria-label="创业板指${periods[freq]}线和成交量，左右拖动或按方向键逐期查看"></div>
      <div class="navigator" hidden>
        <div class="pan-row">
          <button class="earlier" aria-label="向前翻页" title="向前翻页">‹</button>
          <input class="pan" type="range" aria-label="左右拖动调整可见时间范围" min="0" step="1">
          <button class="later" aria-label="向后翻页" title="向后翻页">›</button>
        </div>
        <div class="pan-info"><span class="shown"></span><span class="drag-help">左右拖动查看</span><button class="to-end link">回到末期</button></div>
      </div>
      <div class="ohlc"><span>${current[freq]}</span>${[['开',last.open],['高',last.high],['低',last.low],['收',last.close]].map(([k,v])=>`<span>${k} <b>${num(v)}</b></span>`).join('')}</div>
    </section>
    ${sidebar(stats)}
    </div>
    <section class="card panel data-table">
      <div class="row"><h2>分期明细 <small>${periods[freq]}线 · ${rows.length} 期</small></h2>
        <button id="download" class="outline"><svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 2v10m-4-4 4 4 4-4M3 12v5h14v-5"/></svg>导出 CSV</button></div>
      ${table('周期|截止日|定投参考|开盘|最高|最低|收盘|涨跌点数|涨跌幅|振幅|成交量'+(freq==='day'?'':'|日均成交量')+'|交易日数',rows.slice().reverse().map(r=>`<tr>
        <td>${r.label}${pending(r)}</td><td>${dateLink(r.date)}</td><td class="plan-cell" data-state="${signals.get(r.date).state}">${signals.get(r.date).operation}</td>
        <td>${num(r.open)}</td><td title="${r.highDate}">${num(r.high)}</td><td title="${r.lowDate}">${num(r.low)}</td><td><b>${num(r.close)}</b></td>
        <td class="${tone(r.change)}">${delta(r.change)}</td><td class="${tone(r.change)}">${pct(r.rate)}</td>
        <td>${display(r.amplitude)}</td><td>${volumeCell(r.volume)}</td>
        ${freq==='day'?'':`<td>${volumeCell(r.dailyVolume)}</td>`}<td>${r.days}</td></tr>`),'limit')}
      <p class="note">点击截止日复盘。定投参考取截止日的收盘信号。清仓只触发一次，期内的清仓与恢复日期可在上方规则中查看。区间起算点为 ${rows[0].base} 的 ${num(rows[0].previous)} 点。${rows[0].inaugural?'发布首期仅覆盖 2010-06-01 起的实际行情，按发布基点计算涨跌。':''}</p>
    </section>`;
  const key=date+'-'+freq;
  const replay=$('.state-replay');
  const quotes=rows.map(r=>({...r,short:short(r),replay:periodReplay(r,signals,stale?latest:null)}));
  observer=plot(quotes,mode,showMA,freq,offsets.get(key),x=>offsets.set(key,x),
    (row,focused)=>{replay.innerHTML=stateReplay(row,focused);});
  $('#ma').onchange=e=>{showMA=e.target.checked;render();};
  $('#download').onclick=()=>csv(rows);
}
function csv(rows) {
  const header=['创业板指399006周期','前收盘日','首个交易日','截止日','交易日数','周期状态','前收盘','开盘','最高','最高日期','最低','最低日期','收盘','涨跌点数','涨跌幅(%)','振幅(%)','MA5','MA10','成交量(手)','日均成交量(手)','截止日定投参考','计划投入比例(%)','当日操作','状态起始日','恢复连续达标日数'];
  const cells=rows.map(r=>{
    const signal=signals.get(r.date);
    return [r.label,r.base,r.from,r.date,r.days,r.inaugural?'发布首期':r.partial?'未完结':'完整',r.previous,r.open,r.high,r.highDate,r.low,r.lowDate,r.close,
      r.change,(r.rate*100).toFixed(6),(r.amplitude*100).toFixed(6),r.ma5?.toFixed(2)??'',r.ma10?.toFixed(2)??'',r.volume,r.dailyVolume.toFixed(2),
      signal.label,signal.fraction==null?'':signal.fraction*100,signal.operation,signal.since,signal.recoveryDays??''];
  });
  const blob=new Blob(['\ufeff'+[header,...cells].map(r=>r.join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
  const link=document.createElement('a');
  link.href=URL.createObjectURL(blob);
  link.download='399006-'+freq+'-'+date+'.csv';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),2000);
}
function research() {
  const {stats:s}=views[freq];
  const rows=swings(data.rows.slice(1).filter(r=>r[0]<=date),threshold/100);
  const completed=rows.filter(r=>r.confirmed);
  const describe=d=>{
    const matched=completed.filter(r=>Math.sign(r.change)===d);
    return matched.length?`${matched.length} 段，平均 ${(matched.reduce((a,b)=>a+b.days,0)/matched.length).toFixed(1)} 个交易日`:'暂无完整波段';
  };
  $('#content').innerHTML=`<section class="card panel data-table">
    <div class="row"><h2>四个周期的涨跌分布</h2><a href="#method">统计方法 →</a></div>
    ${table('周期|完整期数|上涨|下跌|持平|上涨占比|平均涨跌幅|平均振幅|最长连涨|最长连跌',Object.entries(views).map(([k,{stats:t}])=>`<tr class="${k===freq?'selected':''}">
      <td><button data-freq="${k}" class="link">${periods[k]} · ${band[k]}</button></td>
      <td>${t.complete}</td><td class="up">${t.up}</td><td class="down">${t.down}</td><td>${t.flat}</td><td>${display(t.upRatio)}</td>
      <td>${pct(t.meanRate)}</td><td>${display(t.meanAmplitude)}</td><td>${t.maxUp} 期</td><td>${t.maxDown} 期</td></tr>`))}
    <p class="note">统计仅计完整周期，剔除发布首周、首年和未完结的周期。日、周、月、年的观察期限不同，最长连续涨跌仅在对应窗口内计算。</p>
    </section>
    <section class="card panel data-table">
      <div class="row"><h2>${periods[freq]}线连续涨跌记录</h2>${tabs()}</div>
      ${s.streaks.length?table('方向|连续期数|开始日|截止日|起始前收|期末收盘|涨跌点数|累计涨跌幅',s.streaks.slice().reverse().map(r=>`<tr>
        <td class="${tone(r.direction)}">${dir(r.direction)}</td><td>${r.count}</td><td>${r.from}</td><td>${dateLink(r.date)}</td>
        <td>${num(r.previous)}</td><td>${num(r.close)}</td><td class="${tone(r.change)}">${delta(r.change)}</td><td class="${tone(r.change)}">${pct(r.rate)}</td></tr>`),'limit'):'<p class="note">暂无完整周期。</p>'}
    </section>
    <section class="card panel data-table">
      <div class="row"><h2>收盘点位波段</h2><label>反转幅度 <select id="threshold">${[5,10,15,20].map(n=>`<option value="${n}" ${n===threshold?'selected':''}>${n}%</option>`).join('')}</select></label></div>
      <p class="note">从 ${days[0]} 至所选日期按每日收盘识别。自阶段高点回落或自阶段低点反弹达到 ${threshold}% 才确认转折。最新一段仍在进行，不计入平均。</p>
      <div class="swings"><span class="up">上涨 · ${describe(1)}</span><span class="down">下跌 · ${describe(-1)}</span></div>
      ${rows.length?table('方向|起点日|终点日|终点确认日|交易日间隔|起点|终点|涨跌点数|涨跌幅',rows.slice().reverse().map(r=>`<tr>
        <td class="${tone(r.change)}">${dir(r.change)}</td><td>${r.from}</td><td>${dateLink(r.date)}</td><td>${r.confirmed?dateLink(r.confirmed):'<small class="partial">进行中</small>'}</td>
        <td>${r.days}</td><td>${num(r.previous)}</td><td>${num(r.close)}</td><td class="${tone(r.change)}">${delta(r.change)}</td><td class="${tone(r.change)}">${pct(r.rate)}</td></tr>`),'limit'):'<p class="note">选定区间内还没有确认转折。</p>'}
      <p class="note">点击确认日，可查看当时已经成立的波段。波段终点在事后才能确认，历史长度不能预测下次转折时间。</p>
    </section>`;
  $('#threshold').onchange=e=>{threshold=Number(e.target.value);render();};
}

function method(){
  $('#content').innerHTML=`<section class="card panel prose">
    <h2>创业板指 · 399006</h2>
    <p>只研究深圳证券交易所创业板指的点位与成交量。最新收盘日 ${latest}，共 ${days.length} 个交易日，基日为 ${data.rows[0][0]}，基点为 1,000 点。本次更新的日线来源为${data.status.source}，交易日核对使用${data.status.calendar}。备选日历指数只用于核对开市日期。</p>
    <p>优先使用<a href="https://quote.eastmoney.com/zs399006.html">东方财富</a>日线，备用来源为<a href="https://www.szse.cn/">深交所</a>近期日线，仅补充新增交易日。交易日优先采用深交所日历。GitHub Actions 每周一至周五北京时间 16:13 更新，18:13 和 22:13 补查。按交易日历跳过无新增行情的休市日，实际执行可能受队列影响。16 时前排除当天行情，缺少交易日、点位或成交量异常时保留上一版。<a href="https://github.com/kim010010110110100101101101/chinext-index-cycles/actions">查看运行记录</a></p>
    <h2>点位与周期</h2>
    <p>自 ${days[0]} 起保存每日开盘、最高、最低、收盘和成交量。日线看近 3 个月，周线看近 1 年，月线看近 10 年，年线时间轴从 2000 年开始。日线和 ISO 周线按期末日期筛选，保留完整首周。月线取最近 120 个自然月。年线保留 2000 年以来已有的全部年份，含当年。2000—2009 年没有创业板指行情，图表标明空档，统计和导出不计入这些年份。年度涨跌以上年最后交易日收盘为基准。按<a href="https://www.szse.cn/api/report/ShowReport/data?SHOWTYPE=JSON&amp;CATALOGID=1812&amp;TABKEY=tab1&amp;txtQueryDate=399006">深交所指数列表</a>，创业板指于 2010-06-01 发布。首年从发布日开始，以基点计算涨跌。发布首年和首周不计入完整周期统计。复盘只使用所选日期及此前的记录，非交易日回退到最近的前一个交易日。</p>
    <p>图表默认停在所选日期的末期。状态复盘只显示一条记录，默认取可见区间最右侧的一期。悬停、点按或按方向键可查看对应周期最后一个交易日的状态。移开鼠标或按 Esc 返回可见区间末期。数据超过一屏时，可以按住图表左右拖动、在手机上滑动或拖动时间滑条。左右方向键逐期查看，Home 和 End 跳至两端。拖动只改变图上显示的时间，区间统计和导出保留全部所选周期。</p>
    <p>各期取第一天开盘、最后一天收盘和期内盘中最高最低点。遇相同极值记录最后出现日。涨跌点数为期末收盘减上期收盘，涨跌幅再除以上期收盘。振幅为最高与最低点之差除以上期收盘。区间位置为（当前收盘 − 区间最低）÷（区间最高 − 区间最低），并非历史分位数。</p>
    <p>K 线和成交量柱的红色表示收盘高于开盘，绿色表示低于开盘。卡片与明细用红绿表示与前收盘相比的涨跌，颜色可能与 K 线不同。蓝色虚线标示最新收盘。MA5、MA10 为最近 5、10 期收盘的算术平均，随周期切换，历史不足时留空。</p>
    <h2>成交量</h2>
    <p>量柱对应 399006 行情中的成交量，单位为手。周、月、年成交量按期内各交易日加总。日均成交量等于总量除以实际交易日数，未完结期只统计到所选日期。移动鼠标或点按量柱可查看精确手数，CSV 也保留原始手数。</p>
    <p>部分早期月份的东方财富和深交所成交量有差异，历史数据统一按东方财富日线汇总。跨年比较时请留意这一差异。</p>
    <h2>创业板 ETF 定投参考</h2>
    <p>60 日和 250 日均线分别取截至所选收盘日最近 60、250 个交易日收盘的算术平均。偏离幅度为收盘点位除以 250 日均线再减 1。距高点的幅度用最近 250 个交易日的最高收盘计算，仅供了解回撤程度。清仓依据高位跟踪开始后的最高收盘计算。样本不足 250 日时不生成信号。判断使用未四舍五入的数值。</p>
    ${rules()}
    <h2>连续涨跌与波段</h2>
    <p>周五、自然月末、年末前的最后一期暂标未完结。遇末日休市，在下一期出现时确认。图表和均线包括暂未完结期，涨跌分布、连续期数只用完整期。持平会中断连涨或连跌。平均涨跌幅为各期算术平均。</p>
    <p>波段用全部可用日收盘识别，与图表窗口独立。从起点跟踪最高及最低收盘。首次反向波动达到阈值时确认一个起始极值，此后交替跟踪新高或新低，直到反向幅度达标才确认上一个极值，同价取最近一天。交易日间隔不含起点日。未确认的末段展示至所选日的净变化，确认前的首段不统计。</p>
    <p>默认 10% 是研究参数，可改为 5%、15% 或 20%。阈值大小直接影响波段数量和长度。回看可能包含行情源的事后修订，统计不提供买卖建议。</p>
  </section>`;
}
function enableTableDrag(box){
  let anchor=null;
  box.onpointerdown=e=>{
    if(e.pointerType!=='mouse' || e.button!==0 || box.scrollWidth<=box.clientWidth || e.target.closest('button,a'))return;
    if(e.clientY>=box.getBoundingClientRect().top+box.clientHeight)return;
    anchor={x:e.clientX,pos:box.scrollLeft};
    box.setPointerCapture(e.pointerId);
    box.classList.add('dragging');
  };
  box.onpointermove=e=>{if(anchor)box.scrollLeft=anchor.pos+anchor.x-e.clientX;};
  box.onlostpointercapture=()=>{anchor=null;box.classList.remove('dragging');};
}
function render() {
  const page=['#market','#research','#method'].includes(location.hash)?location.hash.slice(1):'market';
  observer?.disconnect();
  views=study(data,date);
  $$('nav a').forEach(a=>a.hash==='#'+page?a.setAttribute('aria-current','page'):a.removeAttribute('aria-current'));
  const i=days.indexOf(date);
  if(signals?.size!==i+1)signals=contributionHistory(data,date);
  $('#date').value=date;
  $('#next').disabled=i===days.length-1;
  $('#previous').disabled=!i;
  $('#reset').hidden=date===latest;
  const url=new URL(location.href);
  url.search='';
  if (date!==latest) url.searchParams.set('date',date);
  if (freq!=='month') url.searchParams.set('freq',freq);
  if (mode!=='candle') url.searchParams.set('chart',mode);
  if (!showMA) url.searchParams.set('ma','0');
  if (threshold!==10) url.searchParams.set('threshold',threshold);
  if (location.protocol!=='file:') history.replaceState(null,'',url);
  stale=awaitingClose(latest);
  $('#fresh').textContent='数据截至 '+latest;
  $('#fresh').classList.toggle('stale',stale);
  $('#notice').hidden=!stale && date===latest;
  $('#notice').textContent=date!==latest?'正在复盘 '+date+' 的收盘数据。':'尚无新的收盘记录，可能遇到节假日休市或更新延迟。请查看数据说明及运行记录。';
  const last=views.day.rows.at(-1);
  $('#close').innerHTML=`<strong>${num(last.close)}</strong> 点 <span class="${tone(last.rate)}">${pct(last.rate)}</span>`;
  ({market,research,method})[page]();
  for(const scroller of $$('.scroll')) enableTableDrag(scroller);
}
$('#date').min=days[0];
$('#date').max=latest;
$('#date').onchange=e=>{date=days.findLast(d=>d<=e.target.value)??days[0];render();};
$('#reset').onclick=()=>{date=latest;render();};
$('#previous').onclick=()=>{date=days[days.indexOf(date)-1];render();};
$('#next').onclick=()=>{date=days[days.indexOf(date)+1];render();};
document.addEventListener('click',e=>{
  const b=e.target.closest('button');
  if (!b) return;
  if (b.dataset.freq) freq=b.dataset.freq;
  else if (b.dataset.mode) mode=b.dataset.mode;
  else if (b.dataset.date) {date=b.dataset.date;window.scrollTo(0,0);}
  else return;
  render();
});
window.addEventListener('hashchange',()=>{render();window.scrollTo(0,0);});
render();
