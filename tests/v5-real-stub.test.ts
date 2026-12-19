import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { fileURLToPath } from 'node:url';

// 用本地桩（OpenAI 兼容接口）启动真实模型模式的 web.ts，复现 12-18 报告里的 4B 违规输出：
// 追问时返回 EXTRACT、只确认一条公众号事实却把它挂到“本科”上、AI 改写添加“提升内容专业性”。
// 这是程序约束的回归测试，不代表真实模型质量；真实模型复测仍需另行运行。
const webPort = 5000 + (process.pid % 300);
const base = `http://127.0.0.1:${webPort}`;
const stubPort = webPort + 350;
const wechatFact = '也在部门内部的数据小课堂公众号上写过几篇指标解读';
let stub: Server;
let server: ChildProcess;
let decideCalls = 0;

function startStub(): Promise<void> {
  return new Promise(resolve => {
    stub = createServer((req, res) => {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => {
        const payload = JSON.parse(body);
        const system = String(payload.messages?.[0]?.content ?? '');
        const user = JSON.parse(String(payload.messages?.[1]?.content ?? '{}'));
        let content: unknown;
        if (system.includes('把 JD 的岗位职责')) {
          content = { requirements: [
            { text: '本科及以上', kind: 'eligibility' },
            { text: '负责公众号内容运营', kind: 'task' },
          ] };
        } else if (system.includes('逐项判断 confirmed')) {
          content = { matches: [
            { target: 1, state: 'direct', cards: [1] }, // 只确认过公众号写作，却引用为“本科”证据
            { target: 2, state: 'direct', cards: [1] },
          ] };
        } else if (system.includes('只使用 allowedActions')) {
          decideCalls++;
          // 4B 的已知违规：被要求提问（latestAnswer=null）时仍输出 EXTRACT
          content = { action: 'EXTRACT', excerpts: [wechatFact] };
        } else if (system.includes('根据岗位JD')) {
          content = { lines: [{ id: 1, version: 1, text: '在部门内部数据小课堂公众号撰写多篇指标解读文章，提升内容专业性与传播效果' }] };
        } else {
          res.writeHead(500).end('unexpected task');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          model: 'stub-4b', usage: { prompt_tokens: 200, completion_tokens: 60 },
          choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(content) } }],
        }));
      });
    });
    stub.listen(stubPort, '127.0.0.1', () => resolve());
  });
}

before(async () => {
  await startStub();
  const web = fileURLToPath(new URL('../src/web.ts', import.meta.url));
  server = spawn(process.execPath, [web, '--real'], {
    env: {
      ...process.env, CAREER_AGENT_PORT: String(webPort), DASHSCOPE_API_KEY: 'stub-key',
      CAREER_AGENT_API_BASE: `http://127.0.0.1:${stubPort}/v1`, CAREER_AGENT_MODEL: 'stub-4b',
      CAREER_AGENT_TIMEOUT_MS: '10000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('web 服务启动超时')), 10000);
    server.stdout!.on('data', chunk => { if (String(chunk).includes('已启动')) { clearTimeout(timer); resolve(); } });
    server.stderr!.on('data', chunk => process.stderr.write(chunk));
    server.on('exit', code => { clearTimeout(timer); reject(new Error(`web 服务提前退出：${code}`)); });
  });
});
after(() => { server?.kill(); stub?.close(); });

let cookie = '';
function saveCookie(res: Response) {
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
}
async function get(path: string) {
  const res = await fetch(base + path, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });
  saveCookie(res);
  return { status: res.status, html: await res.text() };
}
async function post(path: string, data: Record<string, string | string[]> = {}) {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(data)) {
    if (Array.isArray(value)) value.forEach(item => body.append(key, item));
    else body.append(key, value);
  }
  const res = await fetch(base + path, {
    method: 'POST', body, redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: base, ...(cookie ? { Cookie: cookie } : {}) },
  });
  saveCookie(res);
  return { status: res.status, html: await res.text(), location: res.headers.get('location') };
}
function formFields(html: string, action: string) {
  const form = [...html.matchAll(/<form\b[^>]*action="([^"]+)"[^>]*>([\s\S]*?)<\/form>/g)].find(m => m[1] === action);
  assert.ok(form, `页面中找不到表单 ${action}`);
  const fields: Record<string, string> = {};
  for (const input of form[2].matchAll(/<input[^>]*name="([^"]+)"[^>]*value="([^"]*)"/g)) fields[input[1]] = input[2];
  return fields;
}

test('真实模式桩：追问违规 EXTRACT 由程序兜底；无关引用降级；改写加结论不采用', async () => {
  const added = await post('/add', { fact: wechatFact });
  assert.equal(added.status, 303);
  const profile = await get('/profile');
  const confirm = formFields(profile.html, '/confirm');
  assert.equal((await post('/confirm', { id: confirm.id, version: confirm.version })).status, 303);

  const jd = '本科及以上；负责公众号内容运营，写指标解读文章';
  const started = await post('/job/start', { jd, experience: '在校做过公众号', consent: 'on' });
  assert.equal(started.status, 303, started.html.slice(0, 200));
  assert.equal(started.location, '/job');
  const report = await get('/job');
  // “本科及以上”引用公众号事实被程序降级为待挖掘；公众号任务保留并引用 E1
  assert.match(report.html, /进一步挖掘经历 →/);
  assert.match(report.html, /待挖掘/);
  assert.match(report.html, /E1@1/);

  // 点击追问：桩模型坚持返回 EXTRACT，旧版这里会 400；现在必须正常给出问题
  const ask = formFields(report.html, '/interview/ask');
  const asked = await post('/interview/ask', { turn: ask.turn });
  assert.equal(asked.status, 303);
  const afterAsk = await get('/job');
  assert.match(afterAsk.html, /已提问 1\/5/);
  assert.match(afterAsk.html, /关于「本科及以上」/);
  assert.equal(decideCalls, 2, '违规后应带着 previousError 重试一次再兜底');

  const generated = await post('/resume/generate');
  assert.equal(generated.status, 303);
  const resume = await get('/resume');
  assert.match(resume.html, /简历要点 1/);
  assert.match(resume.html, /E1@1 · 修订 r1/);

  const tailored = await post('/resume/tailor', { language: '中文' });
  assert.equal(tailored.status, 303, tailored.html.slice(0, 200));
  const afterTailor = await get('/resume');
  assert.match(afterTailor.html, /未采用该改写/);
  assert.doesNotMatch(afterTailor.html, /提升内容专业性与传播效果/, '超出证据的改写不能写入要点');
  assert.match(afterTailor.html, new RegExp(wechatFact), '应保留原已确认事实作为要点');
  assert.match(afterTailor.html, /✓ 已核对/);
});
