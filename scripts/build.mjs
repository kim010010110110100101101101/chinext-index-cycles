import fs from 'node:fs';
import {validate} from './feeds.mjs';
import {study} from '../docs/assets/research.js';

const read=path=>fs.readFileSync(path,'utf8').replaceAll('\r\n','\n');
const save=(path,body)=>fs.writeFileSync(path,body.replaceAll('\r\n','\n'));
const source=validate(JSON.parse(read('data/source/daily.json')));
const status=JSON.parse(read('data/source/status.json'));
if (status.asOf!==source.rows.at(-1)[0]) throw Error('状态与行情日期不一致');
const archive=JSON.stringify({...source,status});
save('docs/data/archive.json',archive+'\n');
const views=study(source);
save('docs/data/periods.json',JSON.stringify({code:source.code,asOf:status.asOf,views},
  (k,x)=>typeof x==='number'?Number(x.toFixed(10)):x,2)+'\n');
const js=['research','chart','app'].map(name=>read('docs/assets/'+name+'.js')
  .replace(/^import .*;$/gm,'').replace(/^export /gm,'')).join('\n');
const offline=read('docs/index.html')
  .replace('<link rel="stylesheet" href="assets/style.css">',()=>'<style>'+read('docs/assets/style.css')+'</style>')
  .replace('<script type="module" src="assets/app.js"></script>',()=>'<script type="module">\nwindow.ARCHIVE='+archive.replaceAll('<','\\u003c')+';\n'+js+'\n</script>');
if (!offline.includes('window.ARCHIVE=') || offline.includes('href="assets/')) throw Error('离线页面打包失败');
save('创业板指点位与周期_展示页.html',offline);
console.log('已生成创业板指日周月季数据及离线版',status.asOf);
