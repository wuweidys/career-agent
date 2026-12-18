import { readFileSync, existsSync, readdirSync } from 'node:fs';
const DIR = 'C:/Users/oyf/Desktop/ai产品学习/Career Agent/eval/mvp/raw/groupA';
const gt = {};
for (const line of readFileSync('C:/Users/oyf/AppData/Local/Temp/ctd/ground_truth.csv','utf8').replace(/^\uFEFF/,'').trim().split(/\r?\n/).slice(1)) {
  const [rid,jid,label,name,reason] = line.split(',');
  gt[`${rid}_${jid}`] = {label:Number(label), name, reason};
}
const R0 = ['R01','R02','R03','R04','R05'], J0 = ['J01','J02','J03'];
const rows = [];
for (const rid of R0) for (const jid of J0) {
  const f = `${DIR}/${rid}_${jid}_result.json`;
  const err = existsSync(`${DIR}/${rid}_${jid}_error.html`);
  if (!existsSync(f)) { rows.push({key:`${rid}_${jid}`, rid, jid, status: err?'error':'missing', gt: gt[`${rid}_${jid}`]}); continue; }
  const j = JSON.parse(readFileSync(f,'utf8'));
  const reqs = j.requirements;
  const c = {direct:0, transferable:0, needs_exploration:0, unknown:0};
  for (const r of reqs) { const s = r.state.includes('直接')?'direct':r.state.includes('可迁移')?'transferable':r.state.includes('待挖掘')?'needs_exploration':'unknown'; c[s]++; }
  rows.push({key:`${rid}_${jid}`, rid, jid, status:'ok', elapsed:j.elapsed, n:reqs.length, ...c, reqs, gt: gt[`${rid}_${jid}`]});
}
if (process.argv.includes('--json')) { console.log(JSON.stringify(rows,null,1)); process.exit(0); }
console.log('| 组合 | 人工参考 | 要求条数 | 直接证据 | 可迁移 | 待挖掘 | 暂无证据 | 耗时s |');
console.log('|---|---|---|---|---|---|---|---|');
for (const r of rows) {
  if (r.status !== 'ok') { console.log(`| ${r.rid}×${r.jid} | ${r.gt.label} ${r.gt.name} | - | - | - | - | - | 运行失败 |`); continue; }
  console.log(`| ${r.rid}×${r.jid} | ${r.gt.label} ${r.gt.name} | ${r.n} | ${r.direct} | ${r.transferable} | ${r.needs_exploration} | ${r.unknown} | ${(r.elapsed/1000).toFixed(0)} |`);
}
for (const jid of J0) {
  const list = rows.filter(r=>r.jid===jid && r.status==='ok').map(r=>({rid:r.rid, strong:r.direct+r.transferable, d:r.direct, t:r.transferable, gt:r.gt.label})).sort((a,b)=>b.d-a.d || b.strong-a.strong || b.gt-a.gt);
  console.log(`\n${jid} 实测强证据排序: ` + list.map(x=>`${x.rid}(${x.strong}:${x.d}+${x.t}, 参考${x.gt})`).join(' > '));
}
