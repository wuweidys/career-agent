// A组：通过真实产品 Web 服务（--real，本机 OpenAI 兼容模型服务）跑 5 份 PDF 简历 × 3 份 JD。
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync, rmSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const ROOT = 'C:/Users/oyf/Desktop/ai产品学习/Career Agent';
const DATA = 'C:/Users/oyf/AppData/Local/Temp/ctd';
const OUT = `${ROOT}/eval/mvp/raw/groupA`;
const raw = s => s.replace(/<[^>]+>/g, ' ').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/\s+/g,' ').trim();
const dec = s => s.replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'");

async function req(port, path, {method='GET', body, headers={}}={}) {
  const r = await fetch(`http://127.0.0.1:${port}${path}`, {method, redirect:'manual', headers:{Origin:`http://127.0.0.1:${port}`, ...headers}, body});
  const text = await r.text();
  return {status:r.status, text, location:r.headers.get('location')};
}
function form(port, path, fields) {
  const p = new URLSearchParams();
  for (const [k,v] of fields) p.append(k,v);
  return req(port, path, {method:'POST', body:p.toString(), headers:{'Content-Type':'application/x-www-form-urlencoded'}});
}
async function waitReady(port) {
  for (let i=0;i<60;i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/`); if (r.ok) return; } catch {}
    await sleep(500);
  }
  throw new Error('server not ready');
}
function parseJob(html) {
  const matches = [...html.matchAll(/<article class="card detail[^"]*" id="req-detail-(\d+)">([\s\S]*?)<\/article>/g)];
  return matches.map(m => {
    const block = m[2];
    const pill = block.match(/<span class="pill[^"]*">([^<]+)<\/span>/);
    const h3 = block.match(/<h3>([\s\S]*?)<\/h3>/);
    const kind = block.match(/<div class="muted">(硬性任职条件|岗位任务或技能)<\/div>/);
    const refs = [...block.matchAll(/<strong>E(\d+)@(\d+)<\/strong><p class="fact"[^>]*>([\s\S]*?)<\/p>/g)].map(x => ({evidence:`E${x[1]}@${x[2]}`, fact: raw(x[3])}));
    return { index:Number(m[1])+1, text: raw(h3?.[1] ?? ''), state: pill?.[1] ?? '', kind: kind?.[1] ?? '', refs };
  });
}
const summary = [];
const pdfParse = {};
const missing = (rid) => ['J01','J02','J03'].filter(j => !existsSync(OUT + '/' + rid + '_' + j + '_result.json'));
for (const rid of ['R01','R02','R03','R04','R05']) {
  if (!missing(rid).length) { console.log('SKIP_EXISTING', rid); continue; }
  const port = 4410 + Number(rid.slice(1));
  const log = [];
  const child = spawn('node', ['src/web.ts', '--real'], { cwd: ROOT, env: { ...process.env,
    DASHSCOPE_API_KEY: 'local-llama', CAREER_AGENT_API_BASE: 'http://127.0.0.1:8081/v1',
    CAREER_AGENT_MODEL: 'qwen3-4b-instruct-2507', CAREER_AGENT_PORT: String(port), CAREER_AGENT_TIMEOUT_MS: '180000', CAREER_AGENT_LOG_FILE: ROOT + '/eval/mvp/raw/groupA-fixed-calls.jsonl' }, stdio: ['ignore','pipe','pipe'] });
  child.stdout.on('data', d => log.push(String(d)));
  child.stderr.on('data', d => log.push(String(d)));
  try {
    await waitReady(port);
    const pdf = readFileSync(`${DATA}/resumes/${rid}.pdf`);
    const up = await req(port, '/pdf/upload', { method:'POST', body: pdf, headers:{'Content-Type':'application/pdf','x-file-name':encodeURIComponent(`${rid}.pdf`)} });
    if (up.status !== 200) throw new Error(`upload ${rid} ${up.status} ${up.text}`);
    const pdfPage = await req(port, '/pdf');
    const token = pdfPage.text.match(/name="token" value="([^"]+)"/)?.[1];
    const texts = [...pdfPage.text.matchAll(/<textarea id="p(\d+)"[^>]*>([\s\S]*?)<\/textarea>/g)].map(x => ({i:Number(x[1]), text:dec(x[2])}));
    pdfParse[rid] = { pages: texts.length, chars: texts.map(t=>t.text.length), text: texts.map(t=>t.text).join('\n') };
    if (!token || !texts.length) throw new Error(`pdf page parse failed ${rid}`);
    const fields = [['token', token], ...texts.flatMap(t => [['page', String(t.i)], [`p${t.i}`, t.text]])];
    const cf = await form(port, '/pdf/confirm', fields);
    if (cf.status !== 303) throw new Error(`pdf confirm ${rid} ${cf.status} ${raw(cf.text).slice(0,200)}`);
    const profile = await req(port, '/profile');
    console.log(rid, 'pdf imported pages=', texts.length, 'profile has card:', /已确认/.test(profile.text));
    for (const jid of ['J01','J02','J03']) {
      if (existsSync(OUT + '/' + rid + '_' + jid + '_result.json')) continue; // SKIP_EXISTING
      const jd = readFileSync(`${DATA}/job_descriptions/${jid}.txt`, 'utf8');
      const t0 = Date.now();
      const st = await form(port, '/job/start', [['jd', jd], ['experience',''], ['consent','on']]);
      const elapsed = Date.now() - t0;
      if (st.status !== 303) {
        writeFileSync(`${OUT}/${rid}_${jid}_error.html`, st.text);
        summary.push({rid, jid, ok:false, status:st.status, error:raw(st.text).slice(0,300), elapsed});
        console.log(rid, jid, 'ERROR', st.status, raw(st.text).slice(0,150));
        continue;
      }
      const page = await req(port, '/job');
      writeFileSync(`${OUT}/${rid}_${jid}_job.html`, page.text);
      const reqs = parseJob(page.text);
      writeFileSync(`${OUT}/${rid}_${jid}_result.json`, JSON.stringify({rid, jid, elapsed, requirements:reqs}, null, 2));
      summary.push({ rid, jid, ok:true, elapsed, requirements: reqs });
      console.log(rid, jid, `${elapsed}ms`, reqs.map(r=>`${r.state}[${r.kind}]{${r.refs.length}}`).join(' | '));
    }
  } catch (e) {
    console.log('FAIL', rid, e.message, log.join('').slice(-400));
    summary.push({rid, ok:false, error:e.message});
  } finally {
    child.kill();
    await sleep(300);
  }
}
writeFileSync(`${ROOT}/eval/mvp/raw/group-a-results.json`, JSON.stringify(summary, null, 2));
writeFileSync(`${ROOT}/eval/mvp/raw/pdf-parse.json`, JSON.stringify(pdfParse, null, 2));
console.log('DONE');
