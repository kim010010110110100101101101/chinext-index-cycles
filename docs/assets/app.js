import {planRules,contributionHistory,awaitingClose,periodReplay,historyWindow} from './strategy.js';
import {comparePlans,validatePlans} from './compare.js';
import {marketHistory,marketStudy} from './market.js';
import {study,periods,swings,startYear,shiftMonth} from './research.js';
import {num,delta,pct,spark,plot,volumeText} from './chart.js';

const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const data=window.ARCHIVE ?? await (await fetch('./data/archive.json',{cache:'no-cache'})).json();
const days=data.rows.slice(1).map(r=>r[0]),latest=days.at(-1);
const query=new URLSearchParams(location.search);
let freq=Object.hasOwn(periods,query.get('freq'))?query.get('freq'):'month';
let date=days.includes(query.get('date'))?query.get('date'):latest;
let mode=query.get('chart')==='line'?'line':'candle', showMA=query.get('ma')!=='0';
let threshold=[5,10,15,20].includes(+query.get('threshold'))?+query.get('threshold'):10;
let showZone=query.get('zone')!=='0';
let lookback=120;
let views,observer,signals,stale,context;
let benchmarkMonths=120,scenario='sh60';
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
      ${row.zone?`<span>低位上沿 <b>${num(row.zone.p30)}</b></span>`:''}
      <span>月投比例 <b>${budget}</b></span></div>`;
}

function rules(selected){
  return `<div class="rule-grid">${planStates.map(state=>{
    const rule=planRules[state];
    return `<div class="rule${state===selected?' applicable':''}"><b>${rule.label}</b><span>${rule.condition}</span>
       <p>${rule.action}</p></div>`;
  }).join('')}</div>
  <p class="note"><b>低位参考区</b>　将当天之前最近 1,250 个交易日的收盘点位从低到高排列，取第 20 和第 30 百分位作为区间两端。按样本数乘相应比例后向上取整确定名次。历史不足时用已有样本，至少需要此前 250 日。收盘分位为历史样本中不高于当日收盘的比例。</p>
  <p class="note"><b>低位确认</b>　低于区间下沿仍可参与判断。三条买入条件须连续两个交易日同时满足，任意一条失效就暂停新增并重新计数。月投比例仅适用于当月尚未买入的情况。每月最多投入一次，当月没有机会则保留现金，以后不补投。</p>
  <p class="note"><b>高位退出</b>　每轮首次进入高位只减仓一次，之后跟踪本轮最高收盘，回落达 8% 优先清仓。若回落不足 8% 时已降至 250 日均线的 110% 以内，停止跟踪。清仓后买入仍需低位确认。</p>
  <p class="note">清仓后尚未恢复定投时，只有在高位条件满足且突破此前 250 日最高收盘时才重启风险提醒。减仓和清仓按信号后的下一交易日考虑执行。提醒仅供有持仓者参考，空仓时无需卖出。看板不会读取实际仓位或下单。</p>
  <p class="note">历史低位随样本变化，不能预测底部。均线确认后仍可能下跌，提前退出也可能错过持续上涨。这些阈值为研究假设，使用 399006 指数进行历史模拟，未验证未来表现。</p>`;
}
function riskHistory(){
  const events=[...signals.values()].filter(s=>s.event).reverse();
  if(!events.length)return '';
  return `<div class="exit-history"><b>历史提醒</b><small>有持仓时才卖出 · 点击日期复盘</small>
    ${events.map(s=>{
      const note=s.event==='exit'?`自 ${num(s.exitFrom.peakCents/100)} 点回落 ${pct(1-s.close*100/s.exitFrom.peakCents,false)}`:
        s.event==='trim'?`高于 250 日均线 ${pct(s.deviation,false)}`:'低位连续两日确认';
      return `<div>${dateLink(s.date)} <b>${s.operation}</b> ${num(s.close)} 点 <span>${note}</span></div>`;
    }).join('')}</div>`;
}
function planReason(s){
  if(s.state==='waiting')return `此前有 ${s.count-1} 个交易日，需要至少 250 日。`;
  if(s.event==='exit')return `从 ${s.exitFrom.peakDate} 的 ${num(s.exitFrom.peakCents/100)} 点回落 ${pct(1-s.close*100/s.exitFrom.peakCents,false)}，已达到 8% 清仓线。`;
  if(s.watch)return `${s.watch.start} 起跟踪 · 最高收盘 ${num(s.watch.peakCents/100)} 点 · 清仓线 ${num(s.exitLevel)} 点`;
  return `收盘需 ≤ ${num(s.buyCeiling)} 点 · 连续达标 ${s.confirmation}/2 日 · 每月最多投入一次`;
}
function planAction(s){
  if(s.reason==='watch')return '继续跟踪高位回落，已减仓或空仓时无需重复卖出。';
  if(s.reason==='cap')return `收盘高于低位区上沿 ${num(s.close-s.cap)} 点，${s.close<s.ma10?'且低于 10 日均线。':'继续等待。'}`;
  if(s.reason==='premium')return '收盘仍高于 250 日均线的 110%，暂停新增。';
  if(s.reason==='trend')return '点位已达标，收盘仍低于 10 日均线，等待企稳。';
  if(s.reason==='confirm')return '首日达标，再等一个交易日确认。';
  return planRules[s.state].action;
}

function evidence(rolling){
  const r=rolling,f=r.forward;
  if(!f.low.count && !f.other.count)return '<p class="note">滚动检验需要完整的 1,250 日历史和已结束的后续月份。</p>';
  return `<section class="evidence">
    <h2>历史低位之后，指数表现如何？</h2>
    <p class="note">使用截至 ${date} 的全部可检验历史。每个月末仅按当时的第 30 百分位分组，从次月首个交易日开盘算到第六个月末收盘，不加入均线或卖出条件。</p>
    ${table('月末收盘|样本数|半年上涨次数|半年涨跌幅中位数|最差半年涨跌幅',
      [['低位上沿及以下',f.low],['高于低位上沿',f.other],['低位样本去除重叠',f.nonOverlapping]].map(([name,m])=>`<tr>
      <td>${name}</td><td>${m.count}</td><td>${m.positive}</td><td>${pct(m.median)}</td><td>${pct(m.worst)}</td></tr>`))}
    <p class="note">从最早的低位月份开始，每次观察满半年再取下一个低位样本。去重后只剩 ${f.nonOverlapping.count} 次，可能集中在少数行情中，历史上涨比例不能当作下一次上涨概率。</p>
    ${r.count?`<h2>更换开始月份，结论是否稳定？</h2>
    <p class="note">${r.first} 至 ${r.last}，每月从空仓开始连续模拟 36 个月。每组均使用此前完整的 ${historyWindow.toLocaleString('en-US')} 日样本。相邻窗口重叠，未纳入截止日所在月。</p>
    <div class="checks">
      <div><b>${r.beatMonthly} / ${r.count}</b>期末资产高于固定月投</div>
      <div><b>${r.lowerDrawdown} / ${r.count}</b>最大回撤小于固定月投</div>
      <div><b>${r.noBuys} / ${r.count}</b>全程没有买入</div>
    </div>
    ${r.withSales?`<p class="note">其中 ${r.withSales} 组发生过卖出。对比相同买点并一直持有，退出规则在 ${r.lowerThanHold} 组降低了回撤，在 ${r.beatHold} 组提高了期末资产。</p>`:''}`:''}
  </section>`;
}
function comparison(){
  const first=lookback===0?days[0]:shiftMonth(date.slice(0,7)+'-01',1-lookback);
  const results=comparePlans(data,date,first,signals);
  if(!results.length)return '<p class="note">尚无完整的模拟起点，需要先获得至少 250 日的历史样本并进入下一个月。</p>';
  const {sensitivity,costs,rolling}=validatePlans(data,date,first,signals);
  const [base,plan]=results;
  const cash=v=>Math.round(v).toLocaleString('en-US');
  return `<p class="note">${base.first} 至 ${base.last} · 每月存入 1,000 元 · 共 ${base.months} 期，累计 ${cash(base.paid)} 元</p>
    ${table('方案|期末总资产（元）|最大回撤|平均仓位|买入月数|卖出次数|期末现金（元）|最近模拟清仓日',results.map(r=>`<tr class="${r.id==='dynamic'?'selected':''}">
      <td>${r.label}</td><td><b>${cash(r.value)}</b></td><td>${pct(r.drawdown,false)}</td><td>${pct(r.exposure,false)}</td><td>${r.buys}</td><td>${r.sales}</td><td>${cash(r.cash)}</td><td>${r.lastExit??'—'}</td></tr>`),'accounts')}
    <p class="note"><b>动态方案平均仓位 ${pct(plan.exposure,false)}</b>，按每日收盘持仓市值占总资产的比例取平均。持有现金也会降低回撤。两档固定点数仅作为对照。动态低位不卖出组沿用相同买点，单独检验卖出的影响。</p>
    <p class="note">均从空仓开始。固定月投按每月首日开盘买入并持有。其他方案按前一交易日信号，每月首次符合条件且开盘不超过前一日点位上限时投入一次。减仓和清仓按下一交易日开盘模拟。总资产含现金，最大回撤按剔除入金影响的每日收盘净值计算。</p>
    <p class="note">主表使用指数模拟 ETF，允许小数份额，未计费用、滑点、分红、现金利息及跟踪误差。若每次买卖按 ${pct(costs.fee,false)} 估算成本，动态退出方案期末 ${cash(costs.dynamic)} 元，固定月投 ${cash(costs.monthly)} 元。</p>
    <h2>换一个低位标准</h2>
    <p class="note">仅改变回看天数或分位上限，其余条件相同。参数固定，未按最高历史收益挑选。历史较短时使用当时可得的样本。</p>
    ${table('历史窗口|分位上限|截止日上限（点）|买入月数|平均仓位|期末总资产（元）|最大回撤',sensitivity.map(r=>`<tr class="${r.windowDays===historyWindow && r.percentile===30?'selected':''}">
      <td>${r.windowDays.toLocaleString('en-US')} 日</td><td>${r.percentile}%</td><td>${num(r.cap)}</td><td>${r.buys}</td><td>${pct(r.exposure,false)}</td><td>${cash(r.value)}</td><td>${pct(r.drawdown,false)}</td></tr>`),'sensitivity')}
    ${evidence(rolling)}`;
}
function planCard(){
  const s=signals.get(date);
  const outdated=date===latest && stale;
  const caption=date!==latest?'历史复盘':outdated?'上次收盘':'收盘参考';
  const status=outdated?'待更新':s.reason==='watch'?s.operation:s.label;
  const description=outdated?`最近信号为“${s.operation}”，请等待更新后再判断。`:
    planAction(s);
  const reason=outdated?'':planReason(s);
  return `<section class="card plan" data-date="${date}" data-state="${outdated?'stale':s.state}" aria-label="创业板 ETF 定投参考">
    <div class="plan-row">
      <div class="verdict">
        <div class="plan-head"><h2>创业板 ETF 定投</h2><b class="flag">${status}</b><small>${caption} · ${s.date}</small></div>
        <p>${description}</p><small>${reason}</small>
      </div>
      <div class="price-zone">${s.distribution?`
        <span>低位参考区 · 前 ${s.distribution.days.toLocaleString('en-US')} 日</span>
        <b>${num(s.distribution.p20)} – ${num(s.distribution.p30)} 点</b>
        <span>收盘分位 ${pct(s.distribution.rank,false)}</span>`:'低位参考区 · 样本不足'}
      </div>
      <div class="plan-stats">
        ${[['10 日均线',num(s.ma10)],['250 日均线',num(s.ma250)],['偏离 250 日均线',pct(s.deviation)],['距 250 日收盘高点',pct(s.drawdown)]].map(([k,v])=>`<div>${k}<b>${v}</b></div>`).join('')}
      </div>
    </div>
    ${marketStrip()}
    <div class="state-replay" role="group" aria-label="定投状态复盘"></div>
    <details><summary>定投规则与回测</summary>
      <div class="row backtest"><h2>月度定投模拟</h2>
        <select id="lookback" aria-label="回测区间">${[[6,'近 6 个月'],[36,'近 3 年'],[120,'近 10 年'],[0,'全部历史']].map(([n,t])=>`<option value="${n}" ${lookback===n?'selected':''}>${t}</option>`).join('')}</select>
      </div>
      <div id="comparison"></div>
      <h2>收盘判断规则</h2>${rules(outdated?null:s.state)}${riskHistory()}
    </details>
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
  const keepOpen=$('.plan details')?.open && $('.plan')?.dataset.date===date;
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
        <label class="zone-toggle"><input type="checkbox" id="zone" ${showZone?'checked':''}> 低位区</label>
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
      <p class="note">点击截止日复盘。定投参考取截止日的收盘信号。每轮高位只提醒减仓一次，后续显示高位跟踪。期内的提醒可在上方规则中查看。区间起算点为 ${rows[0].base} 的 ${num(rows[0].previous)} 点。${rows[0].inaugural?'发布首期仅覆盖 2010-06-01 起的实际行情，按发布基点计算涨跌。':''}</p>
    </section>`;
  const key=date+'-'+freq;
  const replay=$('.state-replay');
  const quotes=rows.map(r=>({...r,short:short(r),zone:signals.get(r.date).distribution,replay:periodReplay(r,signals,stale?latest:null)}));
  observer=plot(quotes,mode,showMA,freq,offsets.get(key),x=>offsets.set(key,x),
    (row,focused)=>{replay.innerHTML=stateReplay(row,focused);},showZone);
  const details=$('.plan details');
  const updateComparison=()=>{
    const results=$('#comparison');
    results.innerHTML=comparison();
    results.querySelectorAll('.scroll').forEach(enableTableDrag);
  };
  details.ontoggle=()=>{if(details.open && details.isConnected && !$('#comparison').hasChildNodes())updateComparison();};
  if(keepOpen)details.open=true;
  $('#lookback').onchange=e=>{lookback=Number(e.target.value);updateComparison();};
  $('#zone').onchange=e=>{showZone=e.target.checked;render();};
  $('#ma').onchange=e=>{showMA=e.target.checked;render();};
  $('#download').onclick=()=>csv(rows);
}
function csv(rows) {
  const header=['创业板指399006周期','前收盘日','首个交易日','截止日','交易日数','周期状态','前收盘','开盘','最高','最高日期','最低','最低日期','收盘','涨跌点数','涨跌幅(%)','振幅(%)','MA5','MA10','成交量(手)','日均成交量(手)','截止日定投参考','计划投入比例(%)','当日操作','状态起始日','连续达标日数','买入上限P30(点)','10日均线','250日均线','收盘达标上限(点)','跟踪清仓线(点)','低位区下沿P20(点)','收盘分位(%)','历史样本日数'];
  const cells=rows.map(r=>{
    const signal=signals.get(r.date);
    return [r.label,r.base,r.from,r.date,r.days,r.inaugural?'发布首期':r.partial?'未完结':'完整',r.previous,r.open,r.high,r.highDate,r.low,r.lowDate,r.close,
      r.change,(r.rate*100).toFixed(6),(r.amplitude*100).toFixed(6),r.ma5?.toFixed(2)??'',r.ma10?.toFixed(2)??'',r.volume,r.dailyVolume.toFixed(2),
      signal.label,signal.fraction==null?'':signal.fraction*100,signal.operation,signal.since,
      signal.state==='waiting'?'':signal.confirmation,signal.cap,signal.ma10?.toFixed(2)??'',signal.ma250?.toFixed(2)??'',
      signal.buyCeiling??'',signal.exitLevel??'',signal.distribution?.p20??'',
      signal.distribution?(signal.distribution.rank*100).toFixed(4):'',signal.distribution?.days??''];
  });
  const blob=new Blob(['\ufeff'+[header,...cells].map(r=>r.join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
  const link=document.createElement('a');
  link.href=URL.createObjectURL(blob);
  link.download='399006-'+freq+'-'+date+'.csv';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),2000);
}
function marketStrip(){
  const snapshot=context.get(date);
  return `<div class="market-strip">
    <b>近 20 日涨跌</b>
    ${snapshot?`<div>${snapshot.quotes.map(q=>`<span>${q.name} <strong class="${tone(q.move)}">${pct(q.move)}</strong></span>`).join('')}</div>
      <span>${snapshot.trend}</span>`:'<span>当日参照行情暂缺</span>'}
    <a href="#benchmarks">大盘对照 →</a>
  </div>`;
}

function relativeChart(){
  const rows=[...context.values()].slice(-21);
  if(rows.length<21)return '<p class="note">累计满 21 个交易日后可对比近 20 日涨跌幅。</p>';
  const paths=rows[0].quotes.map((q,j)=>rows.map(r=>r.quotes[j].close/q.close-1));
  const hi=Math.max(...paths.flat()),lo=Math.min(...paths.flat());
  const step=Math.max(.01,Math.ceil((hi-lo)/.04)/100);
  const max=Math.ceil(hi/step)*step,min=Math.floor(lo/step)*step-(hi===lo?step:0);
  const y=v=>100*(max-v)/(max-min);
  let grid='';
  for(let k=0;k<=Math.round((max-min)/step);k++){
    const value=max-step*k;
    grid+=`<i style="top:${y(value)}%" class="${Math.abs(value)<1e-8?'zero':''}"></i><span style="top:${y(value)}%">${Math.round(value*100)}%</span>`;
  }
  return `<div class="relative-chart" role="img" aria-label="三个指数以同一基准日计算的近 20 个交易日累计涨跌幅">
    ${grid}<svg viewBox="0 0 500 100" preserveAspectRatio="none" aria-hidden="true">
      ${paths.map((series,j)=>`<polyline class="series-${j}" points="${series.map((v,i)=>i*25+','+y(v)).join(' ')}" vector-effect="non-scaling-stroke"/>`).join('')}
    </svg><div class="row"><time>${rows[0].date}</time><time>${date}</time></div></div>`;
}

function marketOverview(snapshot){
  const [cn,sh,hs]=snapshot.quotes;
  const gap=q=>`${cn.move>=q.move?'高于':'低于'}${q.name} ${num(Math.abs(cn.move-q.move)*100)} 个百分点`;
  return `<section class="card panel overview">
    <div class="row"><h2>近 20 个交易日走势</h2><small>${snapshot.trend}</small></div>
    <div class="market-grid">${relativeChart()}
      <div class="indices">${snapshot.quotes.map((q,j)=>`<div class="series-${j}">
        <div class="row"><b>${q.name}</b><span>${num(q.close)}</span><strong class="${tone(q.move)}">${pct(q.move)}</strong></div>
        <small>60 日均线 ${num(q.ma60)}${q.ma60?'　偏离 '+pct(q.close/q.ma60-1):''}</small>
      </div>`).join('')}</div>
    </div>
    <p class="note">${cn.move!=null?`创业板指近 20 日涨跌幅${gap(sh)}，${gap(hs)}。`:''}两项参照只用于观察市场环境，首页定投状态仍由创业板指决定。</p>
  </section>`;
}

function affectedEntries(plan){
  const rows=plan.blocked.slice().reverse();
  if(!rows.length)return '<p class="note">这段时间内，该条件没有改变原方案的买入日期。</p>';
  const pending=rows.filter(p=>!p.later && p.month===date.slice(0,7)).length;
  const move=x=>`<td class="${tone(x)}">${pct(x)}</td>`;
  return `<p class="note">原方案中有 ${rows.length} 个买点受到影响，${plan.delayed} 次推迟至同月稍后买入，${rows.length-plan.delayed-pending} 个月没有买入。${pending?'本月仍在等待。':''}每次按 1,000 元模拟。</p>
    ${table('信号日|原买入日|增加条件后|原买点后 20 日|原买点后 60 日',rows.map(p=>`<tr>
      <td>${dateLink(p.prior)}</td><td>${p.date}</td><td>${p.later??(p.month===date.slice(0,7)?'本月待定':'当月未买')}</td>
      ${move(p.move20)}${move(p.move60)}</tr>`),'limit')}
    <p class="note">点击信号日复盘当时环境。后续涨跌按原买入日开盘至第 20、60 个交易日收盘计算，买入日计第一天。观察期不足留空。该列只评价原买点，不参与信号计算。</p>`;
}

function benchmarks(){
  const snapshot=context.get(date);
  if(!snapshot){
    $('#content').innerHTML=`<section class="card panel"><h2>参照行情暂缺</h2>
      <p class="note">${date} 的上证指数或沪深300收盘尚未对齐。${context.size?`最近可复盘日期为 ${dateLink([...context.keys()].at(-1))}。`:''}创业板参考不受影响。</p></section>`;
    return;
  }
  const from=benchmarkMonths===0?days[0]:shiftMonth(date.slice(0,7)+'-01',1-benchmarkMonths);
  const result=marketStudy(data,date,from,signals,context);
  if(!result){
    $('#content').innerHTML=marketOverview(snapshot)+'<section class="card panel"><p class="note">需要先积累 250 个交易日，并在获得首个判断结果后进入下一个月，才能进行定投对照。</p></section>';
    return;
  }
  const {plans,rolling:r}=result,base=plans[0],choices=plans.slice(1);
  const money=x=>Math.round(x).toLocaleString('en-US');
  $('#content').innerHTML=marketOverview(snapshot)+`<section class="card panel data-table market-test">
    <div class="row"><h2>增加一道买入条件会怎样？</h2>
      <select id="market-months" aria-label="大盘对照区间">${[[36,'近 3 年'],[120,'近 10 年'],[0,'全部历史']].map(([n,t])=>`<option value="${n}" ${benchmarkMonths===n?'selected':''}>${t}</option>`).join('')}</select>
    </div>
    <p class="note">${base.first} 至 ${base.last} · 每月存入 1,000 元 · 累计 ${money(base.paid)} 元 · 仅模拟买卖创业板</p>
    ${table('买入条件|期末资产（元）|比原方案（元）|最大回撤|平均仓位|买入月数|卖出次数',plans.map(p=>`<tr class="${p===base?'selected':''}"><td>${p.label}</td>
      <td><b>${money(p.value)}</b></td><td>${p===base?'—':money(p.value-base.value)}</td><td>${display(p.drawdown)}</td><td>${display(p.exposure)}</td><td>${p.buys}</td><td>${p.sales}</td></tr>`),'filter-results')}
    <p class="note">每种方案只增加一项条件，在创业板低位连续两天确认后检查。60 日线使用该行指数自身的均线。相对强弱要求创业板指近 20 日涨跌幅不低于对应指数。次日开盘超限则继续等待，每月最多投入一次，卖出规则相同。总资产含现金，未扣费用，低仓位也会降低回撤。</p>
    ${r.count?`<h3>换一个起投月份</h3><p class="note">${r.first} 至 ${r.last}，每月从空仓开始模拟 36 个月，共 ${r.count} 组。下表统计相对原方案的组数。相邻窗口重叠，不能当作独立试验。</p>
    ${table('新增条件|期末资产更高|持平|期末资产更低|回撤更小|回撤更大',choices.map(p=>{
      const t=r.filters[p.id];
      return `<tr><td>${p.label}</td><td>${t.win}</td><td>${t.tie}</td><td>${t.loss}</td><td>${t.smaller}</td><td>${t.larger}</td></tr>`;
    }))}
    <p class="note">此处采用截止日前全部完整窗口，每组开始时已累积 1,250 日历史。新条件可减少入场机会，可能错过反弹。</p>`:''}
  </section>
  <section class="card panel data-table market-test">
    <div class="row"><h2>哪些买点发生了变化？</h2>
      <select id="market-filter" aria-label="查看新增买入条件">${choices.map(p=>`<option value="${p.id}" ${scenario===p.id?'selected':''}>${p.label}</option>`).join('')}</select>
    </div>
    <div id="affected">${affectedEntries(choices.find(p=>p.id===scenario))}</div>
  </section>`;
  $('#market-months').onchange=e=>{benchmarkMonths=Number(e.target.value);render();};
  $('#market-filter').onchange=e=>{
    scenario=e.target.value;
    $('#affected').innerHTML=affectedEntries(choices.find(p=>p.id===scenario));
    const box=$('#affected .scroll');
    if(box)enableTableDrag(box);
  };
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
    <p>创业板指是本看板的研究和模拟投资标的。最新收盘日 ${latest}，共 ${days.length} 个交易日，基日为 ${data.rows[0][0]}，基点为 1,000 点。本次更新的日线来源为${data.status.source}，交易日核对使用${data.status.calendar}。深证成指仅用于核对交易日。</p>
    <p>优先使用<a href="https://quote.eastmoney.com/zs399006.html">东方财富</a>日线，备用来源为<a href="https://www.szse.cn/">深交所</a>近期日线，仅补充新增交易日。交易日优先采用深交所日历。GitHub Actions 每周一至周五北京时间 16:13 更新，18:13 和 22:13 补查。按交易日历跳过无新增行情的休市日，实际执行可能受队列影响。16 时前排除当天行情，缺少交易日、点位或成交量异常时保留上一版。<a href="https://github.com/kim010010110110100101101101/chinext-index-cycles/actions">查看运行记录</a></p>
    <h2>点位与周期</h2>
    <p>自 ${days[0]} 起保存每日开盘、最高、最低、收盘和成交量。日线看近 3 个月，周线看近 1 年，月线看近 10 年，年线时间轴从 2000 年开始。日线和 ISO 周线按期末日期筛选，保留完整首周。月线取最近 120 个自然月。年线保留 2000 年以来已有的全部年份，含当年。2000—2009 年没有创业板指行情，图表标明空档，统计和导出不计入这些年份。年度涨跌以上年最后交易日收盘为基准。按<a href="https://www.szse.cn/api/report/ShowReport/data?SHOWTYPE=JSON&amp;CATALOGID=1812&amp;TABKEY=tab1&amp;txtQueryDate=399006">深交所指数列表</a>，创业板指于 2010-06-01 发布。首年从发布日开始，以基点计算涨跌。发布首年和首周不计入完整周期统计。复盘只使用所选日期及此前的记录，非交易日回退到最近的前一个交易日。</p>
    <p>图表默认停在所选日期的末期。状态复盘只显示一条记录，默认取可见区间最右侧的一期。悬停、点按或按方向键可查看对应周期最后一个交易日的状态。移开鼠标或按 Esc 返回可见区间末期。数据超过一屏时，可以按住图表左右拖动、在手机上滑动或拖动时间滑条。左右方向键逐期查看，Home 和 End 跳至两端。拖动只改变图上显示的时间，区间统计和导出保留全部所选周期。</p>
    <p>各期取第一天开盘、最后一天收盘和期内盘中最高最低点。遇相同极值记录最后出现日。涨跌点数为期末收盘减上期收盘，涨跌幅再除以上期收盘。振幅为最高与最低点之差除以上期收盘。区间位置为（当前收盘 − 区间最低）÷（区间最高 − 区间最低），并非历史分位数。</p>
    <p>K 线和成交量柱的红色表示收盘高于开盘，绿色表示低于开盘。卡片与明细用红绿表示与前收盘相比的涨跌，颜色可能与 K 线不同。蓝色虚线标示最新收盘。MA5、MA10 为最近 5、10 期收盘的算术平均，随周期切换，历史不足时留空。</p>
    <h2>大盘对照</h2>
    <p>上证指数（000001）代表沪市整体走势，沪深300（000300）补充沪深两市大盘股的表现。两者有重合成分，不能看作独立证据。仅保存与创业板交易日对齐的收盘值，优先使用东方财富，腾讯行情备用。${data.benchmarks?`参照数据截至 ${data.benchmarks.rows.at(-1)[0]}，最近更新来源为${data.benchmarks.source}。`:'参照数据暂缺。'}不会用其他指数替代缺失点位，也不会因参照行情缺失而暂停创业板更新。</p>
    <p>20 日涨跌幅用所选收盘与此前第 20 个交易日收盘比较。60 日均线含当日收盘。<a href="#benchmarks">大盘对照</a>单独检验在原有买入条件成立后，增加一项市场确认会怎样影响买入、回撤与期末资产。主策略保留创业板自身的规则。切换对照方案不改变定投信号。</p>
    <h2>成交量</h2>
    <p>量柱对应 399006 行情中的成交量，单位为手。周、月、年成交量按期内各交易日加总。日均成交量等于总量除以实际交易日数，未完结期只统计到所选日期。移动鼠标或点按量柱可查看精确手数，CSV 也保留原始手数。</p>
    <p>部分早期月份的东方财富和深交所成交量有差异，历史数据统一按东方财富日线汇总。跨年比较时请留意这一差异。</p>
    <h2>创业板 ETF 定投参考</h2>
    <p>定投使用的 10 日和 250 日均线分别取截至所选收盘日最近 10、250 个交易日收盘的算术平均。偏离幅度为收盘点位除以 250 日均线再减 1。距高点的幅度用最近 250 个交易日的最高收盘计算，作为高位减仓的判断条件之一。清仓依据高位跟踪开始后的最高收盘计算。此前不足 250 个交易日时不生成信号。绿色阴影取各期截止日当时可见的低位参考区。判断使用未四舍五入的数值。</p>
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
  const page=['#market','#research','#benchmarks','#method'].includes(location.hash)?location.hash.slice(1):'market';
  observer?.disconnect();
  views=study(data,date);
  $$('nav a').forEach(a=>a.hash==='#'+page?a.setAttribute('aria-current','page'):a.removeAttribute('aria-current'));
  const i=days.indexOf(date);
  if(signals?.size!==i+1){
    signals=contributionHistory(data,date);
    context=marketHistory(data,date);
  }
  $('#date').value=date;
  $('#next').disabled=i===days.length-1;
  $('#previous').disabled=!i;
  $('#reset').hidden=date===latest;
  const url=new URL(location.href);
  url.search='';
  if (!showZone) url.searchParams.set('zone','0');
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
  ({market,research,benchmarks,method})[page]();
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
