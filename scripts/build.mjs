import fs from 'node:fs';
import {validate} from './feeds.mjs';
import {study,startYear} from '../docs/assets/research.js';
import {contributionHistory} from '../docs/assets/strategy.js';
import {comparePlans,validatePlans} from '../docs/assets/compare.js';

const read=path=>fs.readFileSync(path,'utf8').replaceAll('\r\n','\n');
const save=(path,body)=>fs.writeFileSync(path,body.replaceAll('\r\n','\n'));
const source=validate(JSON.parse(read('data/source/daily.json')));
const status=JSON.parse(read('data/source/status.json'));
if (status.asOf!==source.rows.at(-1)[0]) throw Error('状态与行情日期不一致');
const archive=JSON.stringify({...source,status});
save('docs/data/archive.json',archive+'\n');
const views=study(source);
const contribution=contributionHistory(source).get(status.asOf);
const monthlyComparison=comparePlans(source);
const validation=validatePlans(source);
if(process.env.GITHUB_STEP_SUMMARY){
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,`创业板 ETF 定投参考 · ${status.asOf} · ${contribution.operation} · 自 ${contribution.since} 起\n`);
}
save('docs/data/periods.json',JSON.stringify({code:source.code,asOf:status.asOf,startYear,contribution,monthlyComparison,validation,views},
  (k,x)=>typeof x==='number'?Number(x.toFixed(10)):x,2)+'\n');
const js=['research','strategy','compare','chart','app'].map(name=>read('docs/assets/'+name+'.js')
  .replace(/^import .*;$/gm,'').replace(/^export /gm,'')).join('\n');
// Keep the UI and strategy in the same HTML response. A previously cached
// module must not be reused with a newer dashboard or a different ruleset.
const page=read('scripts/page.html')
  .replace('<!-- STYLES -->',()=>'<style>'+read('docs/assets/style.css')+'</style>');
function renderPage(prelude=''){
  const html=page.replace('<!-- APPLICATION -->',()=>'<script type="module">\n'+prelude+js+'\n</script>');
  if(!html.includes('<style>') || !html.includes('<script type="module">'))throw Error('页面打包失败');
  return html;
}
save('docs/index.html',renderPage());
save('创业板指点位与周期_展示页.html',renderPage('window.ARCHIVE='+archive.replaceAll('<','\\u003c')+';\n'));
console.log('已生成创业板指日周月年数据及离线版',status.asOf);
