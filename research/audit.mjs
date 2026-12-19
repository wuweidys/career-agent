import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const read=name=>JSON.parse(readFileSync(new URL('../eval/mvp/raw/'+name,import.meta.url),'utf8'));
const before=read('baseline-group-a-results.json');
const rows=before.map(a=>{
 const k=a.rid+'_'+a.jid;
 const b=read('groupA/'+k+'_result.json');
 assert.equal(b.rid,a.rid);assert.equal(b.jid,a.jid);
 return [k,Number(a.ok),Number(a.requirements?.some(r=>r.refs.length>0)??false),Number(Array.isArray(b.requirements)&&b.requirements.length>0&&b.ok!==false),Number(b.requirements.some(r=>r.refs.length>0)),b.elapsed]
});
assert.equal(new Set(rows.map(r=>r[0])).size,15);assert.equal(rows.length,15);
console.log('基线出报告、基线有引用、复测出报告、复测有引用', [1,2,3,4].map(i=>rows.reduce((a,r)=>a+r[i],0)));
console.log('复测耗时中位数(ms)',rows.map(r=>r[5]).sort((a,b)=>a-b)[7]);
writeFileSync(new URL('./配对评测.csv',import.meta.url),'\ufeff组合,基线出报告,基线含引用,复测出报告,复测含引用,复测耗时毫秒\r\n'+rows.sort().map(r=>r.join(',')).join('\r\n'));

