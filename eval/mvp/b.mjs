// B组交互客户端：通过真实产品 HTTP 接口逐步操作并打印精简状态。
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
const [cmd, portArg, ...args] = process.argv.slice(2);
const port = Number(portArg || 4420);
const ORIGIN = `http://127.0.0.1:${port}`;
const dec = s => s.replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'");
const raw = s => dec(s.replace(/<[^>]+>/g,' ')).replace(/\s+/g,' ').trim();
async function get(path='/') { const r = await fetch(ORIGIN+path, {redirect:'manual'}); return {status:r.status, text:await r.text()}; }
async function post(path, fields) {
  const p = new URLSearchParams(); for (const [k,v] of fields) p.append(k,v);
  const r = await fetch(ORIGIN+path, {method:'POST', redirect:'manual', headers:{Origin:ORIGIN,'Content-Type':'application/x-www-form-urlencoded'}, body:p.toString()});
  const text = await r.text();
  return {status:r.status, location:r.headers.get('location'), text};
}
function summarize(html) {
  const out = [];
  const err = html.match(/<div class="notice error[^>]*>([\s\S]*?)<\/div>/);
  if (err) out.push('!! ERROR: ' + raw(err[1]));
  const title = html.match(/<h1 class="h1">([\s\S]*?)<\/h1>/);
  if (title) out.push('# ' + raw(title[1]));
  if (/expLen|探索我的职业可能性/.test(html)) out.push('PAGE: 探索输入页');
  const dirs = [...html.matchAll(/<button[^>]*class="card tile dir-card[^"]*"[^>]*>[\s\S]*?<h3>([\s\S]*?)<\/h3><div class="muted">([\s\S]*?)<\/div>/g)];
  if (dirs.length) { out.push('PAGE: 方向地图'); dirs.forEach((d,i)=>out.push(`方向[${i}] ${raw(d[1])} — ${raw(d[2])}`)); }
  const reqs = [...html.matchAll(/<article class="card detail[^"]*" id="req-detail-(\d+)">([\s\S]*?)<\/article>/g)];
  if (reqs.length) { out.push('PAGE: 岗位匹配报告'); for (const m of reqs) { const b=m[2]; const st=raw(b.match(/<span class="pill[^"]*">([^<]+)<\/span>/)?.[1]||''); const t=raw(b.match(/<h3>([\s\S]*?)<\/h3>/)?.[1]||''); const k=raw(b.match(/<div class="muted">([^<]+)<\/div>/)?.[1]||''); const refs=[...b.matchAll(/<strong>E(\d+)@(\d+)<\/strong>/g)].map(x=>`E${x[1]}@${x[2]}`); out.push(`  [${m[1]}] ${t} | ${k} | ${st} | refs=${refs.join(',')||'-'}`); } }
  if (/岗位匹配待更新|匹配待更新/.test(html)) out.push('!! 匹配待更新');
  const bubbles = [...html.matchAll(/<div class="bubble (ai|me)">([\s\S]*?)<\/div>/g)].map(x=>[x[1], raw(x[2])]);
  if (bubbles.length) { out.push('PAGE: 访谈对话'); for (const [who,t] of bubbles) out.push(`  ${who==='ai'?'AI问':'我答'}: ${t}`); }
  const asked = html.match(/已提问 (\d+)\/5/); if (asked) out.push(`  已提问 ${asked[1]}/5`);
  const pend = [...html.matchAll(/<article class="evidence pending-card">([\s\S]*?)<\/article>/g)];
  for (const m of pend) {
    const b=m[1]; const id=b.match(/name="id" value="(\d+)"/)?.[1]; const ver=b.match(/name="version" value="(\d+)"/)?.[1];
    const facts=[...b.matchAll(/<p class="fact">([\s\S]*?)<\/p>/g)].map(x=>raw(x[1]));
    out.push(`  [待确认候选] id=${id} version=${ver} fact=${facts.join(' / ')}`);
  }
  if (/本轮访谈已结束|本轮探索已结束/.test(html)) out.push('  (访谈已结束)');
  const actions = [];
  if (/interview\/ask/.test(html)) actions.push('可 ask');
  if (/interview\/answer/.test(html)) actions.push('可 answer');
  if (/interview\/skip/.test(html)) actions.push('可 skip/deny');
  if (/resume\/generate/.test(html)) actions.push('可 generate');
  if (/resume\/tailor/.test(html)) actions.push('可 tailor');
  if (actions.length) out.push('  可操作: ' + actions.join(', '));
  const lines = [...html.matchAll(/<article class="card mb">([\s\S]*?)<\/article>/g)].filter(m=>/简历要点/.test(m[1]));
  if (lines.length) { out.push('PAGE: 简历工作台'); lines.forEach(b=>{ const txt=raw(b[0].match(/<strong>简历要点[\s\S]*?<\/strong>/)?.[0]||''); const ta=dec(b[0].match(/<textarea[^>]*>([\s\S]*?)<\/textarea>/)?.[1]||''); const pill=raw(b[0].match(/<span class="pill[^"]*">([^<]+)<\/span>/)?.[1]||''); const meta=raw(b[0].match(/<div class="tiny">([\s\S]*?)<\/div>/)?.[1]||''); out.push(`  [${txt}] ${pill} ${meta}: ${ta}`); }); }
  const reqErr = html.match(/操作未完成：<\/strong>([^<]*)/); if (reqErr) out.push('!! ' + reqErr[1]);
  if (/当前没有可继续追问|当前尚无可以引用|不展示未经验证/.test(html)) {}
  return out.join('\n');
}
async function show(path, res) {
  const html = res?.text ?? (await get(path)).text;
  const stamp = new Date().toISOString().replace(/[:.]/g,'-');
  const dir = 'C:/Users/oyf/Desktop/ai产品学习/Career Agent/eval/mvp/raw/groupB';
  writeFileSync(`${dir}/${stamp}_${cmd}.html`, html);
  console.log(`[${res?.status ?? 200}${res?.location ? ' → '+res.location : ''}]`);
  console.log(summarize(html));
}
async function turn() { for (const p of ['/job','/interview']) { const r = await fetch(ORIGIN+p); const t = await r.text(); const m = t.match(/name="turn" value="([^"]+)"/); if (m) return m[1]; } return ''; }
const readArg = a => a === '-' ? '' : readFileSync(a, 'utf8');
const statePath = () => (cmd==='job'||cmd==='refresh'||cmd==='generate'||cmd==='resume'||cmd==='edit'||cmd==='tailor') ? '/job' : '/interview';
async function main() {
switch (cmd) {
  case 'home': await show('/', await get('/')); break;
  case 'explore': {
    const res = await post('/explore/run', [['fact', readArg(args[0])], ['consent','on']]);
    if (res.status !== 303) return show('/explore', res);
    await show('/explore', await get('/explore')); break;
  }
  case 'choose': { const res = await post('/explore/choose', [['id', args[0]], ['version','0']]); if (res.status!==303) return show('/explore', res); await show('/interview', await get('/interview')); break; }
  case 'ask': { const res = await post('/interview/ask', []); if (res.status!==303) return show(statePath(), res); await show(statePath(), await get(statePath())); break; }
  case 'answer': { const res = await post('/interview/answer', [['turn', await turn()],['fact', readArg(args[0])]]); if (res.status!==303) return show(statePath(), res); await show(statePath(), await get(statePath())); break; }
  case 'confirm': { const res = await post('/interview/confirm', [['id', args[0]], ['version', args[1]]]); if (res.status!==303) return show(statePath(), res); await show(statePath(), await get(statePath())); break; }
  case 'reject': { const res = await post('/interview/reject', [['id', args[0]], ['version', args[1]]]); if (res.status!==303) return show(statePath(), res); await show(statePath(), await get(statePath())); break; }
  case 'skip': { const res = await post('/interview/skip', [['turn', await turn()]]); if (res.status!==303) return show(statePath(), res); await show(statePath(), await get(statePath())); break; }
  case 'deny': { const res = await post('/interview/deny', [['turn', await turn()]]); if (res.status!==303) return show(statePath(), res); await show(statePath(), await get(statePath())); break; }
  case 'stop': { const res = await post('/interview/stop', [['turn', await turn()]]); if (res.status!==303) return show(statePath(), res); await show(statePath(), await get(statePath())); break; }
  case 'job': { const res = await post('/job/start', [['jd', readArg(args[0])], ['experience', args[1]==='-'?'':readArg(args[1])], ['consent','on']]); if (res.status!==303) return show('/job', res); await show('/job', await get('/job')); break; }
  case 'refresh': { const res = await post('/job/refresh', []); if (res.status!==303) return show('/job', res); await show('/job', await get('/job')); break; }
  case 'generate': { const res = await post('/resume/generate', []); if (res.status!==303) return show('/resume', res); await show('/resume', await get('/resume')); break; }
  case 'resume': await show('/resume', await get('/resume')); break;
  case 'edit': { const res = await post('/resume/edit', [['id', args[0]], ['version', args[1]], ['text', readArg(args[2])], ['op', args[3]||'edit']]); if (res.status!==303) return show('/resume', res); await show('/resume', await get('/resume')); break; }
  case 'tailor': { const res = await post('/resume/tailor', [['language', args[0]||'中文']]); if (res.status!==303) return show('/resume', res); await show('/resume', await get('/resume')); break; }
  default: console.log('unknown cmd');
}
}
await main();
