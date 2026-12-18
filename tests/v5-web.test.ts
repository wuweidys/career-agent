import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// V5.0 前端集成测试：真实启动 web.ts，用表单 POST / 303 跳转走完两条主流程。
// 仅使用离线模拟模式，验证页面结构、导航、状态与后端约束的衔接，不代表真实模型效果。
const port = 4600 + (process.pid % 400);
const base = `http://127.0.0.1:${port}`;
let server: ChildProcess;

before(async () => {
  const web = fileURLToPath(new URL('../src/web.ts', import.meta.url));
  server = spawn(process.execPath, [web], { env: { ...process.env, CAREER_AGENT_PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('web 服务启动超时')), 8000);
    server.stdout!.on('data', chunk => {
      if (String(chunk).includes('已启动')) { clearTimeout(timer); resolve(); }
    });
    server.stderr!.on('data', chunk => process.stderr.write(chunk));
    server.on('exit', code => { clearTimeout(timer); reject(new Error(`web 服务提前退出：${code}`)); });
  });
});
after(() => { server?.kill(); });

let cookie = '';
function saveCookie(res: Response) {
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
}
async function get(path: string) {
  const res = await fetch(base + path, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });
  saveCookie(res);
  return { status: res.status, html: await res.text(), location: res.headers.get('location') };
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
function formFields(html: string, action: string, index = 0) {
  const forms = [...html.matchAll(/<form\b[^>]*action="([^"]+)"[^>]*>([\s\S]*?)<\/form>/g)].filter(m => m[1] === action);
  const form = forms[index];
  assert.ok(form, `页面中找不到表单 ${action}`);
  const fields: Record<string, string> = {};
  for (const input of form[2].matchAll(/<input[^>]*name="([^"]+)"[^>]*value="([^"]*)"/g)) fields[input[1]] = input[2];
  return fields;
}

const experience = '我在学校运动会负责活动经费管理和物资采购，预算为3000元；我还参与了活动协调。';
const exploreAnswer = '我负责核对发票并登记支出';
const answer = '我负责使用 Excel 整理活动数据';
const jd = '使用 Excel 整理业务数据并制作基础报表';

test('V5 首页双入口、全局导航与空状态', async () => {
  const home = await get('/');
  assert.equal(home.status, 200);
  assert.match(home.html, /<title>首页 · Career Agent<\/title>/);
  assert.match(home.html, /href="\/explore"[\s\S]*?探索职业方向/);
  assert.match(home.html, /href="\/job"[\s\S]*?分析目标岗位/);
  assert.match(home.html, /href="\/profile"[\s\S]*?查看档案/);
  for (const [href, label] of [['/', '首页'], ['/explore', '职业探索'], ['/job', '目标岗位'], ['/profile', '我的职业档案']]) {
    assert.match(home.html, new RegExp(`class="navlink[^"]*" href="${href.replace('/', '\\/')}"[^>]*>${label}<`));
  }
  assert.match(home.html, /离线模拟/);
  assert.doesNotMatch(home.html, /匹配百分比|匹配度 \d+%|导出 Word/);

  const job = await get('/job');
  assert.match(job.html, /01 · 目标岗位 JD/);
  assert.match(job.html, /02 · 补充经历/);
  assert.match(job.html, /开始智能岗位匹配/);
  assert.match(job.html, /id="fillJD"/);
  assert.match(job.html, /匹配状态仅辅助核对，不代表录用预测/);
  assert.doesNotMatch(job.html, /data-confirm-title="/, '无进行中会话时不需要确认弹窗');

  const profile = await get('/profile');
  assert.match(profile.html, /每一段经历，都算数。/);
  assert.match(profile.html, /这里还没有职业证据/);
  assert.match(profile.html, /＋ 补录经历/);
  assert.match(profile.html, /href="\/pdf"/);

  const health = await get('/healthz');
  assert.equal(health.status, 200);
  assert.equal(health.html, 'ok');
});

test('职业探索：经历输入 → 方向地图 → AI 访谈 → 候选确认 → 档案', async () => {
  const entry = await get('/explore');
  assert.match(entry.html, /01 输入经历/);
  assert.match(entry.html, /<textarea id="fact" name="fact" required maxlength="1800"/);
  assert.match(entry.html, /探索我的职业可能性/);

  const run = await post('/explore/run', { fact: experience });
  assert.equal(run.status, 303);
  assert.equal(run.location, '/explore');
  const map = await get('/explore');
  assert.match(map.html, /你的职业可能性/);
  assert.match(map.html, /你的原始经历/);
  assert.match(map.html, /dir-card/);
  assert.match(map.html, /来自你的原始经历/);
  assert.match(map.html, /深入探索这个方向 →/);
  assert.match(map.html, /data-dir="0"/);
  assert.match(map.html, /补充经历并更新地图/);
  assert.doesNotMatch(map.html, /data-confirm-title="/, '尚无进行中会话时切换方向无需确认');

  const choose = await post('/explore/choose', { id: '0', version: '0' });
  assert.equal(choose.status, 303);
  assert.equal(choose.location, '/interview');
  const interview = await get('/interview');
  assert.match(interview.html, /当前探索方向：财务运营/);
  assert.match(interview.html, /03 AI 访谈/);
  assert.match(interview.html, /本轮职业证据/);
  assert.match(interview.html, /不确定，跳过/);
  assert.match(interview.html, /没有做过这项工作/);
  assert.match(interview.html, /结束追问/);
  assert.match(interview.html, /data-confirm-title="结束本轮访谈？"/);
  const answerForm = formFields(interview.html, '/interview/answer');
  assert.ok(answerForm.turn, '回答表单应带 turn 防并发');

  const reply = await post('/interview/answer', { fact: exploreAnswer, turn: answerForm.turn });
  assert.equal(reply.status, 303);
  assert.equal(reply.location, '/interview');
  const pending = await get('/interview');
  assert.match(pending.html, /发现新的职业证据 · 待你确认/);
  assert.match(pending.html, /查看完整回答/);
  assert.match(pending.html, new RegExp(exploreAnswer));
  assert.match(pending.html, /待确认/);
  const confirm = formFields(pending.html, '/interview/confirm');
  const confirmed = await post('/interview/confirm', { id: confirm.id, version: confirm.version, turn: confirm.turn });
  assert.equal(confirmed.status, 303);
  const done = await get('/interview');
  assert.match(done.html, /✓ 已确认/);
  assert.match(done.html, /E1@1/);
  assert.match(done.html, /当前没有可继续追问/);
  assert.doesNotMatch(done.html, /action="\/interview\/ask"/);

  const profile = await get('/profile');
  assert.match(profile.html, /<strong>1<\/strong><span>已确认证据<\/span>/);
  assert.match(profile.html, new RegExp(exploreAnswer));
  assert.match(profile.html, /创建引用草稿/);
  assert.match(profile.html, /更正证据/);
});

test('JD 模式：风险提示、岗位匹配、访谈确认、自动更新', async () => {
  // 探索路线留下了进行中的访谈对象，进入 /job 时表单应带确认提示
  const beforeStart = await get('/job');
  assert.match(beforeStart.html, /data-confirm-title="开始目标岗位匹配？"/);

  const started = await post('/job/start', { jd, experience: '我参与学校活动并整理过一些资料' });
  assert.equal(started.status, 303);
  assert.equal(started.location, '/job');
  const report = await get('/job');
  assert.match(report.html, /你与目标岗位的联系/);
  assert.match(report.html, /岗位要求与你的证据/);
  assert.match(report.html, /待挖掘/);
  assert.match(report.html, /已提问 0\/5/);
  assert.match(report.html, /进一步挖掘经历 →/);
  assert.match(report.html, /data-req="0"/);
  assert.match(report.html, /不能点击某条要求指定追问/);
  assert.match(report.html, /打开简历工作台/);
  assert.match(report.html, /按岗位整理已确认事实/);
  assert.doesNotMatch(report.html, /data-ask-req/, '不能提供指定某条要求追问的入口');
  assert.doesNotMatch(report.html.replace(/<style>[\s\S]*?<\/style>|<script>[\s\S]*?<\/script>/g, ''), /\d+\s*%/, '不展示匹配百分比');

  // 修改 JD 入口是可回退的独立输入视图，提交时再确认
  const edit = await get('/job/edit');
  assert.match(edit.html, /返回岗位匹配报告/);
  assert.match(edit.html, /data-confirm-title="重新开始岗位匹配？"/);
  assert.match(edit.html, new RegExp(jd));

  const askForm = formFields(report.html, '/interview/ask');
  const asked = await post('/interview/ask', { turn: askForm.turn });
  assert.equal(asked.status, 303);
  const questionPage = await get('/job');
  assert.match(questionPage.html, /已提问 1\/5/);
  assert.match(questionPage.html, /哪些事情是你亲自做过的？/);
  assert.match(questionPage.html, /继续探索 →/);
  assert.match(questionPage.html, /Excel|整理/);
  const answerForm = formFields(questionPage.html, '/interview/answer');
  assert.notEqual(answerForm.turn, askForm.turn, '每次提问后 turn 应更新');

  const replied = await post('/interview/answer', { fact: answer, turn: answerForm.turn });
  assert.equal(replied.status, 303);
  const withCandidate = await get('/job');
  assert.match(withCandidate.html, /发现新的职业证据 · 待你确认/);
  assert.match(withCandidate.html, /确认并加入职业证据库/);
  assert.match(withCandidate.html, /待挖掘/, '确认前匹配仍为待挖掘');

  // 访谈候选在档案页不出现可提交的确认/拒绝表单，而是引导回访谈页
  const profileWithPending = await get('/profile');
  assert.match(profileWithPending.html, /这是当前访谈的待确认候选/);
  assert.match(profileWithPending.html, /前往处理 →/);

  const confirm = formFields(withCandidate.html, '/interview/confirm');
  const confirmed = await post('/interview/confirm', { id: confirm.id, version: confirm.version, turn: confirm.turn });
  assert.equal(confirmed.status, 303);
  const updated = await get('/job');
  assert.match(updated.html, /已有 · 可迁移/);
  assert.match(updated.html, /E2@1/);
  assert.match(updated.html, new RegExp(answer));
  assert.match(updated.html, /已提问 1\/5/);
  assert.doesNotMatch(updated.html, /action="\/interview\/ask"/, '要求已支持后不再显示追问按钮');

  // 进行中 JD 会话下，探索方向表单带覆盖风险提示
  const exploreResult = await get('/explore');
  assert.match(exploreResult.html, /data-confirm-title="切换到职业探索？"/);
  assert.match(exploreResult.html, /覆盖本场 JD 访谈进度/);
});

test('简历工作台：生成 → 保存 → 数字校验失败保留输入 → 核对 → 复制区只含已核对要点', async () => {
  const gen = await post('/resume/generate');
  assert.equal(gen.status, 303);
  assert.equal(gen.location, '/resume');
  const resume = await get('/resume');
  assert.match(resume.html, /简历要点 1/);
  assert.match(resume.html, /✓ 已核对/);
  assert.match(resume.html, /E2@1 · 修订 r1/);
  assert.match(resume.html, /操作顺序：① 修改内容 → ② 点「保存修改」→ ③ 再点「核对无误」/);
  assert.match(resume.html, /id="resume-line-\d+"/);
  assert.match(resume.html, /data-keep data-anchor="#resume-line-\d+"/);
  assert.match(resume.html, /ca:pos:v1/);
  assert.match(resume.html, /复制已核对文本 →/);
  assert.match(resume.html, /没有 Word \/ PDF 导出功能/);
  assert.match(resume.html, /AI 改写需要在真实模型模式/);
  assert.match(resume.html, new RegExp('• ' + answer));
  assert.match(resume.html, /navigator\.clipboard\.writeText/);
  assert.doesNotMatch(resume.html, /export|下载.*简历/i);

  const original = formFields(resume.html, '/resume/edit');
  const badNumber = `${answer}，支出5000元`;
  const saved = await post('/resume/edit', { ...original, text: badNumber, op: 'edit' });
  assert.equal(saved.status, 303);
  const pendingPage = await get('/resume');
  assert.match(pendingPage.html, /待复核/);
  assert.match(pendingPage.html, /修订 r2/);
  assert.doesNotMatch(pendingPage.html, /• [^<]*5000元/, '未核对要点不能出现在可复制文本中');
  assert.match(pendingPage.html, /还没有已核对的要点/);

  const line = formFields(pendingPage.html, '/resume/edit');
  const rejected = await post('/resume/edit', { ...line, text: badNumber, op: 'review' });
  assert.equal(rejected.status, 400);
  assert.match(rejected.html, /出现来源未支持的数字/);
  assert.match(rejected.html, /以上修改尚未保存/);
  assert.match(rejected.html, /支出5000元/, '核对失败后应保留用户刚输入的文本');

  const resaved = await post('/resume/edit', { ...line, text: answer, op: 'edit' });
  assert.equal(resaved.status, 303);
  const afterResave = await get('/resume');
  assert.match(afterResave.html, /修订 r3/);
  const third = formFields(afterResave.html, '/resume/edit');
  const reviewed = await post('/resume/edit', { ...third, text: answer, op: 'review' });
  assert.equal(reviewed.status, 303);
  const finalPage = await get('/resume');
  assert.match(finalPage.html, /✓ 已核对/);
  assert.match(finalPage.html, new RegExp('• ' + answer));
  assert.doesNotMatch(finalPage.html, /还有 1 条待复核/);
});

test('档案变动使匹配过期，重新计算后恢复；PDF 导入页与补录入口可用', async () => {
  const added = await post('/add', { fact: '我整理了活动票据' });
  assert.equal(added.status, 303);
  assert.equal(added.location, '/profile');
  const profile = await get('/profile');
  assert.match(profile.html, /补录一段真实经历/);
  assert.match(profile.html, /待确认/);
  const confirm = formFields(profile.html, '/confirm');
  const confirmed = await post('/confirm', { id: confirm.id, version: confirm.version });
  assert.equal(confirmed.status, 303);
  assert.match((await get('/profile')).html, /已确认/);

  const staleJob = await get('/job');
  assert.match(staleJob.html, /匹配待更新。/);
  assert.match(staleJob.html, /重新计算匹配/);
  assert.doesNotMatch(staleJob.html, /data-req="0"/, '匹配过期时不展示旧要求状态');
  const staleResume = await get('/resume');
  assert.match(staleResume.html, /岗位匹配待更新，请先到岗位匹配重新计算后再整理简历。/);

  const refresh = formFields(staleJob.html, '/job/refresh');
  const refreshed = await post('/job/refresh', refresh as Record<string, string>);
  assert.equal(refreshed.status, 303);
  const recovered = await get('/job');
  assert.match(recovered.html, /data-req="0"/);
  assert.match(recovered.html, /已有 · 可迁移/);

  const pdf = await get('/pdf');
  assert.match(pdf.html, /PDF EVIDENCE IMPORT/);
  assert.match(pdf.html, /支持文本型 PDF（≤10 MB、≤30 页）/);
  assert.match(pdf.html, /选择 PDF 文件/);
  const resume = await get('/resume');
  assert.match(resume.html, /简历要点 1/);
  assert.match(resume.html, /✓ 已核对/);
});

test('错误页保留输入与上下文：空 JD 不破坏已有流程，未选择 PDF 页面给出错误', async () => {
  const badStart = await post('/job/start', { jd: '', experience: '' });
  assert.equal(badStart.status, 400);
  assert.match(badStart.html, /操作未完成/);
  assert.match(badStart.html, /请粘贴目标岗位的 JD/);
  // 仍停留在输入视图，草稿不会覆盖当前报告
  assert.match(badStart.html, /01 · 目标岗位 JD/);

  const pdfConfirm = await post('/pdf/confirm', { token: 'invalid', page: '0' });
  assert.equal(pdfConfirm.status, 400);
  assert.match(pdfConfirm.html, /请重新选择文件/);

  const missing = await get('/not-a-page');
  assert.equal(missing.status, 403);
  const home = await get('/');
  assert.match(home.html, /探索职业方向/);
});

function minimalPdf(text: string) {
  const stream = `BT /F1 12 Tf 20 100 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((body, index) => { offsets.push(pdf.length); pdf += `${index + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

test('PDF 导入：逐页核对、失败保留编辑文本、确认后写入档案并使岗位匹配待更新', async () => {
  const pdfBytes = minimalPdf('Activity budget and invoice check');
  const upload = await fetch(base + '/pdf/upload', {
    method: 'POST', body: pdfBytes, redirect: 'manual',
    headers: { 'Content-Type': 'application/pdf', 'X-File-Name': encodeURIComponent('resume-demo.pdf'), Origin: base, Cookie: cookie },
  });
  saveCookie(upload);
  assert.equal(upload.status, 200);
  assert.equal(await upload.text(), 'ok');

  const review = await get('/pdf');
  assert.match(review.html, /resume-demo\.pdf/);
  assert.match(review.html, /第 1 页/);
  assert.match(review.html, /Activity budget and invoice check/);
  assert.match(review.html, /确认并加入职业档案 →/);
  const token = review.html.match(/name="token" value="([^"]+)"/)?.[1];
  assert.ok(token, '确认页应带导入 token');

  // 未勾选页面：报错并保留用户刚编辑的文本
  const noPage = await post('/pdf/confirm', { token: token!, p0: 'Edited budget text for import' });
  assert.equal(noPage.status, 400);
  assert.match(noPage.html, /请至少选择一项/);
  assert.match(noPage.html, /Edited budget text for import/);

  const confirmed = await post('/pdf/confirm', { token: token!, page: ['0'], p0: 'Edited budget text for import' });
  assert.equal(confirmed.status, 303);
  assert.equal(confirmed.location, '/profile');
  const profile = await get('/profile');
  assert.match(profile.html, /Edited budget text for import/);
  assert.match(profile.html, /已确认/);
  assert.match(profile.html, /resume-demo\.pdf/);

  // PDF 导入属于档案变动，当前岗位匹配应提示待更新
  const stale = await get('/job');
  assert.match(stale.html, /匹配待更新。/);
  assert.doesNotMatch(stale.html, /data-req="0"/);
});

test('多访客会话隔离：不同 cookie 的经历、证据与档案互不干扰', async () => {
  const cookieA = cookie;
  assert.ok(cookieA, '前序流程应已获得会话 cookie');
  cookie = '';
  const empty = await get('/profile');
  const cookieB = cookie;
  assert.ok(cookieB && cookieB !== cookieA, '应为新访客分配独立会话 cookie');
  assert.match(empty.html, /这里还没有职业证据/);

  const added = await post('/add', { fact: '另一访客补录的专属经历' });
  assert.equal(added.status, 303);
  const bPending = await get('/profile');
  assert.match(bPending.html, /另一访客补录的专属经历/);
  const confirm = formFields(bPending.html, '/confirm');
  const confirmed = await post('/confirm', { id: confirm.id, version: confirm.version });
  assert.equal(confirmed.status, 303);
  const bDone = await get('/profile');
  assert.match(bDone.html, /✓ 已确认/);
  assert.match(bDone.html, /另一访客补录的专属经历/);

  // 访客 A 的档案、岗位状态不受 B 影响
  cookie = cookieA;
  const aProfile = await get('/profile');
  assert.match(aProfile.html, /Edited budget text for import/);
  assert.doesNotMatch(aProfile.html, /另一访客补录的专属经历/);
  const aJob = await get('/job');
  assert.match(aJob.html, /匹配待更新。/);

  cookie = '';
  const fresh = await get('/profile');
  assert.match(fresh.html, /这里还没有职业证据/);
  assert.doesNotMatch(fresh.html, /另一访客补录的专属经历/);
  cookie = cookieA;
});
