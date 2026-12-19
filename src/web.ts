import { readPdf } from './pdf.ts';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { EvidenceStore, openDatabase } from './store.ts';
import { extractMessage } from './extract.ts';
import { JobInterview, exploreCareers } from './job.ts';
import { mockJob } from './job-mock.ts';
import { qwenModel } from './qwen.ts';
import { runTask } from './tasks.ts';
import { evidenceSupports, rewriteProblems } from './evidence-guard.ts';
import { styles, clientScript } from './ui.ts';

const real = process.argv.includes('--real') || process.env.CAREER_AGENT_REAL === '1';
const save = process.argv.includes('--save');
if (real && !process.env.DASHSCOPE_API_KEY?.trim()) {
  console.error('缺少 DASHSCOPE_API_KEY。去掉 --real / CAREER_AGENT_REAL 可以运行离线模拟。');
  process.exit(2);
}
const data = new URL('../data/', import.meta.url);
if (real || save) mkdirSync(data, {recursive:true});
const db = openDatabase(save ? fileURLToPath(new URL('web.sqlite', data)) : ':memory:');
db.exec('CREATE TABLE IF NOT EXISTS story_links(evidence_id INTEGER PRIMARY KEY, story TEXT NOT NULL)');
const jobModel = real
  ? qwenModel(process.env.DASHSCOPE_API_KEY!, openDatabase(fileURLToPath(new URL('model-usage.sqlite', data))))
  : mockJob;
const port = Number(process.env.CAREER_AGENT_PORT ?? process.env.PORT ?? '4318');
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('端口须为 1024 至 65535 的整数');
// 本地默认只监听 127.0.0.1；部署到免费平台（平台注入 PORT）时监听 0.0.0.0。
const bindHost = process.env.CAREER_AGENT_HOST?.trim()
  || (process.env.PORT && !process.env.CAREER_AGENT_PORT ? '0.0.0.0' : '127.0.0.1');
const configuredOrigin = process.env.CAREER_AGENT_ORIGIN?.trim().replace(/\/+$/, '');
const sessionTtlMs = Math.max(1, Number(process.env.CAREER_AGENT_SESSION_MINUTES ?? '120')) * 60_000;
const maxSessions = Math.max(1, Number(process.env.CAREER_AGENT_MAX_SESSIONS ?? '200'));
const localOrigin = `http://127.0.0.1:${port}`;

// 每个访客（浏览器 cookie）拥有独立会话：访谈进度、简历草稿和职业档案互不干扰。
type Session = {
  id: string;
  store: EvidenceStore;
  job: JobInterview | null;
  // 两条路线共用同一个访谈对象：explore = 从方向进入；job = 从 JD 岗位匹配进入。
  mode: 'explore' | 'job';
  jobDraft: { jd: string; experience: string };
  directionTitle: string;
  transcript: {question:string;answer:string}[];
  exploration: {experience:string; cards: Awaited<ReturnType<typeof exploreCareers>>} | null;
  // 当前岗位/方向访谈里由用户确认的证据卡（仅用于“本轮职业证据”展示）。
  interviewCardIds: number[];
  // 简历核对失败时保留用户刚输入的文本，避免整页重渲染后丢失。
  resumeEditAttempt: {id:number; text:string} | null;
  // AI 改写被忠实度检查拦下时，在简历页给出一次性提示。
  resumeNotice: string | null;
  // /job/start 在新建岗位前失败时，错误页仍展示输入表单与已填草稿。
  jobEntryError: boolean;
  // PDF 确认失败时保留用户刚编辑的页面文本。
  pdfEdits: Map<number, string> | null;
  running: boolean;
  imported: {token:string; name:string; pages:string[]} | null;
  lastSeen: number;
};
const sessions = new Map<string, Session>();
const als = new AsyncLocalStorage<Session>();
function ss(): Session {
  const session = als.getStore();
  if (!session) throw new Error('会话未初始化');
  return session;
}
function newSession(id: string): Session {
  return {
    id, store: new EvidenceStore(db, { user: `session:${id}`, session: 'practice' }),
    job: null, mode: 'explore', jobDraft: { jd: '', experience: '' }, directionTitle: '',
    transcript: [], exploration: null, interviewCardIds: [], resumeEditAttempt: null, resumeNotice: null,
    jobEntryError: false, pdfEdits: null, running: false, imported: null, lastSeen: Date.now(),
  };
}
function sweepSessions() {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (now - session.lastSeen > sessionTtlMs) sessions.delete(id);
  }
  if (sessions.size >= maxSessions) {
    const oldest = [...sessions.values()].sort((a, b) => a.lastSeen - b.lastSeen);
    while (sessions.size >= maxSessions && oldest.length) sessions.delete(oldest.shift()!.id);
  }
}
const COOKIE_NAME = 'ca_sid';
function parseCookies(header: string | undefined) {
  const cookies: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    try { cookies[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim()); }
    catch { /* 忽略无法解码的 cookie */ }
  }
  return cookies;
}
function requestProto(req: IncomingMessage) {
  const forwarded = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim();
  return forwarded === 'https' ? 'https' : 'http';
}
function requestOrigin(req: IncomingMessage) {
  return configuredOrigin || `${requestProto(req)}://${req.headers.host ?? ''}`;
}
function ensureSession(req: IncomingMessage, res: ServerResponse): Session {
  const sid = parseCookies(req.headers.cookie)[COOKIE_NAME];
  let session = sid ? sessions.get(sid) : undefined;
  if (session && Date.now() - session.lastSeen > sessionTtlMs) {
    sessions.delete(session.id);
    session = undefined;
  }
  if (!session) {
    sweepSessions();
    const id = randomUUID();
    session = newSession(id);
    sessions.set(id, session);
    const secure = requestProto(req) === 'https' ? '; Secure' : '';
    res.setHeader('Set-Cookie', `${COOKIE_NAME}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.max(60, Math.round(sessionTtlMs / 1000))}${secure}`);
  }
  session.lastSeen = Date.now();
  return session;
}
setInterval(sweepSessions, 5 * 60_000).unref();
const labels: Record<string, string> = {
  pending: '待确认', confirmed: '已确认', rejected: '已拒绝', superseded: '已被新版替代', deleted: '已撤回',
};
const matchLabels: Record<string, string> = {
  direct: '已有 · 直接', transferable: '已有 · 可迁移', needs_exploration: '待挖掘',
  unknown: '暂无证据', confirmed_gap: '确认缺口',
};
function stateClass(state: string) {
  return ({ needs_exploration: 'amber', unknown: 'gray', confirmed_gap: 'danger' } as Record<string, string>)[state] ?? '';
}
function escape(value: unknown) {
  return String(value).replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]!);
}
function form(action: string, content: string, id = 0, version = 0, attrs = '') {
  const { job } = ss();
  return `<form method="post" action="/${action}"${attrs}>
    <input type="hidden" name="id" value="${id}"><input type="hidden" name="version" value="${version}">
    ${job ? `<input type="hidden" name="turn" value="${escape(job.questionToken)}">` : ''}
    ${content}</form>`;
}
function uploadLabel(label = '上传 PDF 并核对内容 →') {
  return `<label class="upload-btn">${label}<input type="file" accept=".pdf,application/pdf" onchange="uploadPDF(this)"></label>`;
}
function stateFor(path: string) {
  const { mode } = ss();
  if (path === '/pdf/confirm') return '/pdf';
  if (path.startsWith('/interview/')) return mode === 'job' ? '/job' : '/interview';
  if (path.startsWith('/resume')) return '/resume';
  if (path === '/job/refresh' && mode === 'explore') return '/interview';
  if (path.startsWith('/job')) return '/job';
  if (path.startsWith('/explore')) return '/explore';
  return '/profile';
}

// ---------- 全局框架 ----------
const navItems = [
  { href: '/', key: 'home', label: '首页' },
  { href: '/explore', key: 'explore', label: '职业探索' },
  { href: '/job', key: 'job', label: '目标岗位' },
  { href: '/profile', key: 'profile', label: '我的职业档案' },
];
function navActive(section: string) {
  if (section === '/home') return 'home';
  if (section === '/explore' || section === '/interview') return 'explore';
  if (section === '/job' || section === '/resume') return 'job';
  return 'profile';
}
function pageTitle(section: string) {
  return ({
    '/home': '首页', '/explore': '职业探索', '/job': '目标岗位', '/interview': 'AI 访谈',
    '/resume': '简历工作台', '/profile': '我的职业档案', '/pdf': 'PDF 证据导入',
  } as Record<string, string>)[section] ?? 'Career Agent';
}
function layout(body: string, error: string, section: string) {
  const active = navActive(section);
  const modelLabel = process.env.CAREER_AGENT_MODEL ? '真实模型' : '百炼模型';
  const demoText = `${real ? modelLabel : '离线模拟'} · ${save ? '本机存储' : '临时会话'}`;
  const demoTip = real ? '真实模型模式：AI 分析与提问会调用模型服务' : '离线模拟模式：使用本地规则模拟 AI，不代表真实模型效果';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${pageTitle(section)} · Career Agent</title><style>${styles}</style></head><body>
<header class="top"><div class="top-in">
  <a class="brand" href="/">◈ Career<span>.</span></a>
  <span class="demo" title="${escape(demoTip)}">${demoText}</span>
  <nav class="nav" aria-label="主导航">${navItems.map(item => `<a class="navlink${active === item.key ? ' active' : ''}" href="${item.href}"${active === item.key ? ' aria-current="page"' : ''}>${item.label}</a>`).join('')}</nav>
</div></header>
<main class="wrap"><div class="page">
  ${error ? `<div class="notice error mb" role="alert"><strong>操作未完成：</strong>${escape(error)}</div>` : ''}
  ${body}
</div></main>
<footer class="footer">Career Agent V5.0 · ${real ? modelLabel : '离线模拟'} · ${save ? '本机存储' : '临时会话'} · <a href="/portfolio">Behind the Product</a></footer>
<div id="toast" role="status" aria-live="polite"></div>
<div class="modalback" id="modalWrap" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
  <div class="modal"><h3 id="modalTitle"></h3><p id="modalText" class="muted"></p>
    <div class="row between mt"><button type="button" class="btn alt" id="modalCancel">取消</button><button type="button" class="btn" id="modalOK">继续</button></div>
  </div>
</div>
<div class="loadingback" id="loadingWrap" role="status" aria-live="polite"><div class="loading-box"><span class="spinner" aria-hidden="true"></span><span id="loadingText">正在处理，请稍候…</span></div></div>
<script>${clientScript}</script></body></html>`;
}
function page(error = '', input = '', section = '/home', view = '') {
  let body: string;
  if (section === '/home') body = renderHome();
  else if (section === '/explore') body = renderExplore(input);
  else if (section === '/job') body = renderJobMatch(view);
  else if (section === '/interview') body = renderInterview(input);
  else if (section === '/resume') body = renderResume();
  else if (section === '/pdf') body = renderPdf();
  else body = renderProfile(input);
  const html = layout(body, error, section);
  const session = ss();
  session.resumeEditAttempt = null;
  session.resumeNotice = null;
  session.jobEntryError = false;
  session.pdfEdits = null;
  return html;
}

// ---------- 首页：双入口 ----------
function renderHome() {
  return `<div class="hero">
  <a class="btn" href="/prototype-v5.html">30 秒模拟体验 · 从一句专业介绍开始 →</a>
  <p class="eyebrow">YOUR EXPERIENCE, YOUR POSSIBILITY</p>
  <h1 class="h1">每一段经历，都有更多可能。</h1>
  <p class="lead">从真实经历出发，发现职业方向，或对照心仪岗位整理有依据的个人优势。</p>
</div>
<div class="two">
  <a class="card tile hero-card" href="/explore"><div class="ico">✧</div><h2>探索职业方向</h2><p class="desc">还没有明确的求职目标？从校园、课程、项目或实习经历中，发现值得探索的职业方向。</p><span class="btn">开始探索 →</span></a>
  <a class="card tile hero-card" href="/job"><div class="ico">◎</div><h2>分析目标岗位</h2><p class="desc">已经有心仪岗位？粘贴 JD，核对岗位要求与个人职业证据，整理可用于简历的要点。</p><span class="btn">分析岗位 →</span></a>
</div>
<div class="subtle mt row between wrap-row">
  <div><strong>我的职业成长工作台</strong><div class="muted">持续积累、核对和复用真实经历</div></div>
  <a class="btn alt" href="/profile">查看档案 →</a>
</div>
<p class="sample mt center">${real ? '真实模型模式 · AI 分析、提问与匹配由百炼模型完成，写入前都需要你本人确认' : '离线模拟模式 · AI 分析、提问与匹配由本地规则模拟，仅用于演示流程，不代表真实模型效果'}</p>`;
}

// ---------- 职业探索 ----------
function exploreEntryForm(text: string) {
  const tags = ['校园活动', '课程作业', '实习经历', '个人项目', '兴趣爱好'];
  return `<form method="post" action="/explore/run" data-loading="正在分析你的经历，请稍候…">
    <label class="label" for="fact">描述一段经历 <span class="tiny">（最多 1800 字）</span></label>
    <textarea id="fact" name="fact" required maxlength="1800" rows="7" data-counter="expLen" data-submit="exploreBtn" placeholder="例如：我是金融专业的学生">${escape(text)}</textarea>
    <div class="row between mt wrap-row">
      <div class="muted">灵感提示：<span id="expLen">${text.length}</span>/1800</div>
      <div class="row wrap-row">${tags.map(tag => `<button type="button" class="btn small alt" onclick="appendTag(this,'我参与的${tag}：')">${tag}</button>`).join('')}</div>
    </div>
    ${real ? '<label class="chk mt"><input type="checkbox" name="consent" required> 同意发送脱敏经历至百炼</label>' : ''}
    <div class="row between mt wrap-row">
      <div class="upload-row">${uploadLabel()}<span role="status" class="upload-status tiny"></span></div>
      <button class="btn" id="exploreBtn"${text.trim() ? '' : ' disabled'}>探索我的职业可能性 →</button>
    </div>
  </form>`;
}
function renderExplore(input: string) {
  const { job, mode, exploration } = ss();
  if (!exploration) {
    return `<a class="crumb" href="/">← 返回首页</a>
    <div class="steps"><b>01 输入经历</b><span class="arrow">›</span>02 发现方向<span class="arrow">›</span>03 AI 访谈<span class="arrow">›</span>04 确认证据</div>
    <p class="eyebrow">EXPLORE YOUR EXPERIENCE</p>
    <h1 class="h1">从一段真实经历开始。</h1>
    <p class="lead">无需使用简历格式，只需要告诉我们你具体参与了什么、做了什么。</p>
    <div class="card">${exploreEntryForm(input)}</div>
    <div class="notice mt">探索结果只是进一步了解自己的线索，不代表能力认证；只有你确认过的事实才会进入职业档案。</div>`;
  }
  const exp = exploration;
  const cards = exp.cards;
  const confirmAttrs = job
    ? ` data-confirm-title="切换到职业探索？" data-confirm-text="${escape(mode === 'job'
        ? '当前有进行中的目标岗位匹配。选择新的职业方向会覆盖本场 JD 访谈进度，旧岗位的简历工作区入口也将无法再打开；已确认的职业证据会保留。'
        : '选择新的职业方向会重新开始访谈，当前方向的对话进度会被覆盖；已确认的职业证据会保留。')}" data-loading="正在进入访谈…"`
    : ' data-loading="正在进入访谈…"';
  const directions = cards.length ? `<h3>选择一个想进一步了解的方向</h3>
    <div class="three">${cards.map((card, i) => `<button type="button" class="card tile dir-card${i === 0 ? ' active' : ''}" data-dir="${i}" aria-expanded="${i === 0}" aria-controls="direction-${i}">
      <div class="ico">✧</div><h3>${escape(card.title)}</h3><div class="muted">${escape(card.focus)}</div><div class="tiny dir-hint">${i === 0 ? '✓ 正在查看' : '查看推荐线索 →'}</div>
    </button>`).join('')}</div>
    ${cards.map((card, i) => `<article class="card mt direction-detail" id="direction-${i}"${i === 0 ? '' : ' hidden'}>
      <span class="pill">方向详情</span>
      <h2>${escape(card.title)}</h2>
      <div class="label">来自你的原始经历</div>
      <div class="subtle">“<span class="fact">${escape(card.basis)}</span>”</div>
      <div class="label mt">AI 还需要了解</div>
      <p>${escape(card.focus)}</p>
      <div class="line"></div>
      <div class="row between wrap-row"><span class="muted">这不是能力认证，只是探索线索。</span>${form('explore/choose', '<button class="btn">深入探索这个方向 →</button>', i, 0, confirmAttrs)}</div>
    </article>`).join('')}`
    : `<div class="card"><h3 style="margin-top:0">暂未找到明确的职业方向</h3><p class="muted" style="margin-bottom:0">这不代表你没有经历。可以再补充一件你亲手做过的事，让线索更清晰。</p></div>`;
  return `<a class="crumb" href="#supplement" onclick="openSupplement();return false">← 补充或修改经历</a>
  <div class="steps">✓ 输入经历<span class="arrow">›</span><b>02 发现方向</b><span class="arrow">›</span>03 AI 访谈<span class="arrow">›</span>04 确认证据</div>
  <p class="eyebrow">CAREER POSSIBILITIES</p>
  <h1 class="h1">你的职业可能性</h1>
  <p class="lead">以下方向是进一步探索的线索，不代表你已经满足所有岗位条件。</p>
  <div class="subtle mb"><div class="label">你的原始经历</div><p class="fact" style="margin:0">${escape(exp.experience)}</p></div>
  ${directions}
  <div class="notice mt">职业方向并不是能力认证。后续访谈会围绕真实经历补充事实，经过你确认后才会进入职业档案。</div>
  <details class="card mt" id="supplement"${cards.length ? '' : ' open'}>
    <summary class="sum-title">补充经历并更新地图</summary>
    <div class="mt">${exploreEntryForm(input || exp.experience)}</div>
  </details>`;
}

// ---------- 访谈（探索与 JD 共用后端机制） ----------
function answerOptions(focus: string) {
  if (/预算|费用|财务/.test(focus)) return ['我估算过活动经费', '我核对过发票金额', '我登记过实际支出'];
  if (/数据|统计/.test(focus)) return ['我整理过原始数据', '我核对过记录', '我汇总过结果'];
  if (/采购|供应商/.test(focus)) return ['我比较过报价', '我联系过供应商', '我核对过物资'];
  return ['我整理过相关资料', '我联系过参与人员', '我跟进过执行进度'];
}
function askedCount() {
  const { job } = ss();
  return job ? [...job.asked.values()].reduce((a, b) => a + b, 0) : 0;
}
function askableNow() {
  const { job } = ss();
  if (!job || !job.matchCurrent || job.question || job.pendingIds.length || job.stopped) return false;
  if (askedCount() >= 5) return false;
  return job.matches.some(({ requirement, state }) => state === 'needs_exploration'
    && !job.skipped.has(requirement.id) && !job.denied.has(requirement.id)
    && (job.asked.get(requirement.id) ?? 0) === 0);
}
function bubblesHTML() {
  const { job, transcript } = ss();
  let html = transcript.map(turn => `<div class="bubble ai">${escape(turn.question)}</div><div class="bubble me">${escape(turn.answer)}</div>`).join('');
  if (job?.question) html += `<div class="bubble ai">${escape(job.question.text)}</div>`;
  return html;
}
function refreshNotice(extra: string) {
  return `<div class="notice warning row between wrap-row"><span><strong>匹配待更新。</strong> ${extra}</span>${form('job/refresh', '<button class="btn small">重新计算匹配</button>', 0, 0, ' data-keep data-loading="正在重新计算匹配…"')}</div>`;
}
function answerBlockHTML(input: string) {
  const { job } = ss();
  if (!job?.question) return '';
  const requirement = job.requirements.find(item => item.id === job.question?.target);
  const options = requirement?.kind === 'eligibility' ? [] : answerOptions(job.jd);
  return `${form('interview/answer', `${requirement ? `<p class="tiny">本题要核对　${escape(requirement.text)}</p>` : ''}
    ${options.length ? `<details><summary class="muted">展开回答提示</summary><div class="checks">${options.map(option => `<label class="chk"><input type="checkbox" name="choice" value="${escape(option)}"> ${escape(option)}</label>`).join('')}</div></details>` : ''}
    <label class="label" for="answer">你的回答</label>
    <textarea id="answer" name="fact" maxlength="900" rows="4" placeholder="回答上面的问题，尽量写清本人做过什么或取得哪项资格。">${escape(job.lastAnswer ?? input ?? '')}</textarea>`, 0, 0, ' id="answerForm" data-keep data-loading="AI 正在理解你的回答…"')}
  <div class="row between mt wrap-row">
    <button type="submit" form="answerForm" class="btn">继续探索 →</button>
    <div class="row wrap-row inline-actions">
      ${form('interview/skip', '<button class="btn ghost small">不确定，跳过</button>', 0, 0, ' data-keep data-loading="正在更新匹配…"')}
      ${form('interview/deny', '<button class="btn ghost small">没有做过这项工作</button>', 0, 0, ' data-keep data-loading="正在更新匹配…"')}
      ${form('interview/stop', '<button class="btn ghost small">结束追问</button>', 0, 0, ' data-keep data-confirm-title="结束本轮访谈？" data-confirm-text="结束后本场无法继续提问；已确认的证据会保留在职业档案中。"')}
    </div>
  </div>`;
}
function pendingCardsHTML() {
  const { job, store } = ss();
  if (!job) return '';
  return job.pendingIds.map(id => {
    const c = store.card(id);
    return `<article class="evidence pending-card">
      <div class="row between wrap-row"><span class="pill amber">选出的事实 · 是否保存？</span><span class="tiny">E${c.evidence_id} · 待确认</span></div>
      <p class="fact">${escape(c.fact)}</p>
      <p class="tiny">确认后，这条事实可用于其他岗位的匹配和简历整理。</p>${c.source.trim() !== c.fact.trim() ? `<details><summary class="muted">查看原始回答</summary><p class="fact small-text">${escape(c.source)}</p></details>` : ''}
      <div class="row mt wrap-row">
        ${form('interview/confirm', '<button class="btn small">确认并加入职业证据库</button>', c.id, c.version, ' data-keep data-loading="正在保存证据并重新计算匹配…"')}
        ${form('interview/reject', '<button class="btn alt small">拒绝</button>', c.id, c.version, ' data-keep data-loading="正在处理…"')}
      </div>
    </article>`;
  }).join('');
}
function interviewControlsHTML(askLabel: string, input: string, intro: string, noAskNote: string) {
  const { job } = ss();
  if (!job) return '';
  let html = '';
  if (job.question) html += answerBlockHTML(input);
  const pending = pendingCardsHTML();
  if (pending) html += `${job.question ? '<div class="line"></div>' : ''}${pending}`;
  if (!job.matchCurrent) {
    html += `<div${html ? ' class="mt"' : ''}>${refreshNotice('职业档案或经历发生了变化，请重新计算匹配后再继续访谈。')}</div>`;
    return html;
  }
  if (job.question || pending) return html;
  if (job.stopped) return '<div class="notice">本轮访谈已结束，可以查看已保存的证据。</div>';
  if (askableNow()) {
    return `<p class="muted" style="margin-top:0">${intro}</p>${form('interview/ask', `<button class="btn">${askLabel}</button>`, 0, 0, ' data-keep data-loading="AI 正在选择要了解的内容…"')}`;
  }
  return `<div class="notice">${noAskNote}</div>`;
}
function interviewEvidenceAside() {
  const { store, interviewCardIds } = ss();

  const confirmed = interviewCardIds
    .map(id => { try { return store.card(id); } catch { return null; } })
    .filter(c => c && c.status === 'confirmed').slice(-3).reverse();
  const blocks = [
    ...confirmed.map(c => `<div class="evidence"><span class="pill">✓ 已确认</span><p class="fact">${escape(c!.fact)}</p><div class="tiny">E${c!.evidence_id}@${c!.version}</div></div>`),
  ];
  return blocks.length ? blocks.join('') : '<div class="evidence empty-evidence"><p class="muted" style="margin:0">尚无本轮已确认证据</p><div class="tiny">确认后的证据会显示在这里。</div></div>';
}
function renderInterview(input = '') {
  const { job, directionTitle } = ss();
  const crumb = '<a class="crumb" href="/explore">← 返回职业可能性地图</a>';
  if (!job) {
    return `${crumb}<p class="eyebrow">EXPERIENCE INTERVIEW</p><h1 class="h1">经历访谈</h1>
    <div class="card"><h3 style="margin-top:0">还没有进行中的访谈</h3><p class="muted">先输入一段真实经历，选择一个职业方向后，再开始 AI 访谈。</p><a class="btn" href="/explore">去探索职业方向 →</a></div>`;
  }
  const bubbles = bubblesHTML();
  const controls = job.stopped && job.matchCurrent
    ? `<div class="center" style="padding:4px 0"><h3 style="margin-top:0">本轮探索已结束</h3><p class="muted">已确认证据将保留在职业档案中。你可以继续查看方向，也可以进入工作台。</p><div class="row wrap-row" style="justify-content:center"><a class="btn alt" href="/explore">返回职业地图</a><a class="btn" href="/profile">查看职业档案 →</a></div></div>`
    : interviewControlsHTML('补充经历，探索这个线索 →', input,
        'AI 会根据你的回答继续澄清，或从中整理出候选事实；只有你确认后才会写入职业档案。',
        '当前没有可继续追问的“待挖掘”要求，可以查看已确认的证据，或前往职业档案。');
  return `${crumb}
  <div class="steps">✓ 经历输入<span class="arrow">›</span>✓ 职业方向<span class="arrow">›</span><b>03 AI 访谈</b><span class="arrow">›</span>04 确认证据</div>
  <p class="eyebrow">EXPERIENCE INTERVIEW</p>
  <h1 class="h1">一起发现你的经历价值</h1>
  <p class="lead">当前探索方向：${escape(directionTitle || job.requirements[0]?.text || '')} · 仅记录你真实做过的事情</p>
  <div class="chat">
    <div>
      <div class="messages" id="chatMessages">${bubbles || '<p class="muted" style="margin:0">访谈还未开始，点击下方按钮开始第一轮提问。</p>'}</div>
      <div class="card mt" id="interviewControls">${controls}</div>
      <p class="mt"><a class="link" href="/profile">查看我的职业档案 →</a></p>
    </div>
    <aside class="subtle side-evidence">
      <h3>本轮职业证据</h3>
      <p class="muted">这里回顾本轮已保存的事实。</p>
      ${interviewEvidenceAside()}
    </aside>
  </div>`;
}

// ---------- JD 目标模式 ----------
function jobStartAttrs() {
  const { job, mode } = ss();
  if (!job) return ' data-loading="正在分析岗位要求并匹配你的证据…"';
  const title = mode === 'job' ? '重新开始岗位匹配？' : '开始目标岗位匹配？';
  const text = mode === 'job'
    ? '重新匹配会覆盖当前岗位的访谈进度、匹配结果，以及旧岗位的简历工作区入口；已确认的职业证据会保留。'
    : '当前有一段进行中的职业探索访谈。开始岗位匹配会覆盖该访谈进度；已确认的职业证据会保留。';
  return ` data-confirm-title="${title}" data-confirm-text="${escape(text)}" data-loading="正在分析岗位要求并匹配你的证据…"`;
}
function renderJobEntry(view: string) {
  const { job, jobDraft, store } = ss();
  const values = view === 'edit' && job ? { jd: job.jd, experience: job.experience } : jobDraft;
  const confirmedCount = store.list().filter(card => card.status === 'confirmed').length;
  return `${view === 'edit' ? '<a class="crumb" href="/job">← 返回岗位匹配报告</a>' : '<a class="crumb" href="/">← 返回首页</a>'}
  <p class="eyebrow">JOB DESCRIPTION MODE</p>
  <h1 class="h1">让你的经历，找到它的价值。</h1>
  <p class="lead">从目标岗位出发，了解岗位要求与个人真实经历之间的关系。</p>
  <div class="card">
    <form method="post" action="/job/start"${jobStartAttrs()}>
      <label class="label" for="jd">01 · 目标岗位 JD <span class="tiny">（必填，最多 2400 字）</span></label>
      <textarea id="jd" name="jd" required maxlength="2400" rows="7" placeholder="粘贴招聘信息中的岗位职责、任职要求……">${escape(values.jd)}</textarea>
      <div class="row between mt wrap-row"><span class="muted">也可以使用示例进行演示</span><button type="button" class="btn alt small" id="fillJD" data-has-evidence="${confirmedCount > 0 ? '1' : '0'}">填入示例 JD</button></div>
      <div class="line"></div>
      <label class="label" for="experience">02 · 补充经历 <span class="tiny">（选填，最多 1800 字）</span></label>
      <textarea id="experience" name="experience" maxlength="1800" rows="4" placeholder="补充简历中没有写过、但你真实做过的事情……">${escape(values.experience)}</textarea>
      <div class="notice mt">${confirmedCount > 0
        ? `如果不填写补充经历，将参考当前职业档案中的 ${confirmedCount} 条已确认证据；也可以补充简历中没有写过的真实经历。`
        : '当前职业档案中还没有已确认证据，请填写至少一段真实经历；或先到职业档案确认证据。'}</div>
      ${real ? '<label class="chk mt"><input type="checkbox" name="consent" required> 同意将脱敏的岗位与经历文本发送给百炼</label>' : ''}
      <div class="row between mt wrap-row"><span class="tiny">匹配状态仅辅助核对，不代表录用预测。</span><button class="btn">开始智能岗位匹配 →</button></div>
    </form>
  </div>`;
}
function renderJobMatch(view = '') {
  const { job, mode, store } = ss();
  if (view === 'edit') return renderJobEntry(mode === 'job' && job ? 'edit' : 'entry');
  if (view === 'entry' || mode !== 'job' || !job) return renderJobEntry('entry');
  const required = job.requirements;
  const head = `<a class="crumb" href="/job/edit">← 查看或修改岗位输入</a>
  <div class="row between wrap-row" style="align-items:flex-start">
    <div><p class="eyebrow">JOB MATCHING REPORT</p><h1 class="h1">你与目标岗位的联系</h1><p class="lead">逐项核对真实岗位要求与已确认证据，不展示未经验证的匹配分数。</p></div>
    <span class="pill">JD 目标模式</span>
  </div>`;
  const jobPanel = `<div class="subtle mb"><div class="label">目标岗位 JD 原文</div><p class="fact" style="white-space:pre-wrap;margin:0;font-size:14px">${escape(job.jd)}</p></div>
  <details class="card mb"><summary class="sum-title">你的原始经历</summary><p class="fact mt" style="margin-bottom:0">${escape(job.experience)}</p></details>`;
  const footerRow = `<div class="row between mt wrap-row"><a class="btn alt" href="/profile">查看我的职业档案</a><a class="btn alt" href="/job/edit">修改 JD 并重新匹配</a></div>
  <p class="tiny">重新匹配会覆盖当前岗位的访谈进度与简历工作区入口；已确认的职业证据会保留。</p>`;
  if (!required.length) {
    return `${head}${jobPanel}<h3>岗位要求与你的证据</h3>
    <div class="notice warning row between wrap-row"><span><strong>岗位分析还没有完成。</strong> 可以重试岗位分析，已填写的岗位与经历文本会保留。</span>${form('job/retry', '<button class="btn small">重试岗位分析</button>', 0, 0, ' data-keep data-loading="正在重新分析岗位要求…"')}</div>
    ${footerRow}`;
  }
  if (!job.matchCurrent) {
    return `${head}${jobPanel}<h3>岗位要求与你的证据</h3>
    <div class="notice warning row between wrap-row"><span><strong>匹配待更新。</strong> 职业档案或经历发生了变化，请重新计算匹配后再查看要求状态、继续访谈或整理简历。</span>${form('job/refresh', '<button class="btn small">重新计算匹配</button>', 0, 0, ' data-keep data-loading="正在重新计算匹配…"')}</div>
    ${footerRow}`;
  }
  const ready = job.matches.length === required.length;
  if (!ready) {
    return `${head}${jobPanel}<h3>岗位要求与你的证据</h3>
    <div class="notice warning row between wrap-row"><span><strong>匹配待更新。</strong> 当前匹配结果不完整，请重新计算匹配。</span>${form('job/refresh', '<button class="btn small">重新计算匹配</button>', 0, 0, ' data-keep data-loading="正在重新计算匹配…"')}</div>
    ${footerRow}`;
  }
  const reqList = `<div class="req-list">
    <div class="req-col">${job.matches.map((m, i) => `<button type="button" class="req${i === 0 ? ' sel' : ''}" data-req="${i}" aria-controls="req-detail-${i}" aria-expanded="${i === 0}"><p>${escape(m.requirement.text)}</p><div class="req-pills"><span class="pill ${stateClass(m.state)}">${matchLabels[m.state]}</span>${m.requirement.kind === 'eligibility' ? '<span class="pill gray">硬条件</span>' : ''}</div></button>`).join('')}</div>
    <div class="req-details">${job.matches.map((m, i) => `<article class="card detail${i === 0 ? '' : ' hidden'}" id="req-detail-${i}">
      <span class="pill ${stateClass(m.state)}">${matchLabels[m.state]}</span>
      <h3>${escape(m.requirement.text)}</h3>
      <div class="muted">${m.requirement.kind === 'eligibility' ? '硬性任职条件' : '岗位任务或技能'}</div>
      <div class="line"></div>
      ${!m.cards.length && m.requirement.kind === 'task' && (() => {
        const clues = job.experience.split(/[；;。\n]/u).map(text => text.trim())
          .filter(text => text.length >= 8 && evidenceSupports(m.requirement, text)).slice(0, 2);
        return clues.length ? `<div class="subtle mb"><strong>原经历里有相关线索 · 待核对</strong>${clues.map(text => `<p class="fact">${escape(text)}</p>`).join('')}</div>` : '';
      })()}
      <div class="label">可引用的已确认证据</div>
      ${m.cards.length ? m.cards.map(id => {
        const c = store.card(id);
        return `<div class="subtle evidence-ref"><strong>E${c.evidence_id}@${c.version}</strong><p class="fact" style="margin:6px 0 0">${escape(c.fact)}</p></div>`;
      }).join('') : '<p class="muted">当前尚无可以引用的已确认事实。</p>'}
      <p class="tiny mt">“待挖掘”要求由 AI 自动选取提问，当前不能点击某条要求指定追问。</p>
    </article>`).join('')}</div>
  </div>
  <p class="tiny">状态由程序与模型给出，供你核对；${job.matches.some(m => m.state === 'needs_exploration') ? '建议优先补充“待挖掘”的经历。' : ''}只有你确认过的事实才会被写进证据和简历。</p>`;
  const bubbles = bubblesHTML();
  const talkBody = `${bubbles ? `<div class="bubbles">${bubbles}</div>` : ''}${interviewControlsHTML('进一步挖掘经历 →', '',
    '已有真实证据的要求不会重复追问；暂无证据、确认缺口也不自动进入追问。访谈由模型从尚待挖掘的要求中选择主题，当前不能指定某条要求追问。',
    '当前没有可继续追问的“待挖掘”要求，可以查看已保存的证据，或进入简历工作台。')}`;
  const interviewCard = `<div class="card mt" id="jdInterview">
    <div class="row between wrap-row">
      <div><h3 style="margin:0">AI 访谈与事实确认</h3><div class="muted">AI 从尚待挖掘的要求中自动选择提问主题</div></div>
      <span class="pill gray">已提问 ${askedCount()}/5</span>
    </div>
    <div class="mt" id="jdTalkBody">${talkBody}</div>
  </div>`;
  const resumeCard = `<div class="card mt">
    <h3 style="margin-top:0">按岗位整理简历要点</h3>
    <p class="muted">只从已确认证据中提取与岗位任务相关的要点；支持编辑、核对和复制，不支持 Word / PDF 导出。</p>
    <div class="row wrap-row"><a class="btn" href="/resume">打开简历工作台 →</a>${form('resume/generate', '<button class="btn alt">按岗位整理已确认事实</button>', 0, 0, ' data-loading="正在整理简历要点…"')}</div>
  </div>`;
  return `${head}${jobPanel}<h3>岗位要求与你的证据</h3>${reqList}${interviewCard}${resumeCard}${footerRow}`;
}

// ---------- 简历工作台 ----------
function renderResume() {
  const { job, mode, store, resumeEditAttempt, resumeNotice } = ss();
  const crumb = '<a class="crumb" href="/job">← 返回岗位匹配</a>';
  const head = `<p class="eyebrow">RESUME BULLET STUDIO</p><h1 class="h1">按岗位整理已确认事实</h1>
  <p class="lead">这些是有证据来源的简历要点草稿，你可以编辑后重新核对，再复制到自己的简历中。</p>`;
  if (mode !== 'job' || !job) {
    return `${crumb}${head}<div class="card"><h3 style="margin-top:0">还没有进行中的目标岗位</h3><p class="muted">简历工作台基于一个目标岗位的匹配结果。先粘贴 JD，完成岗位匹配后再来整理要点。</p><a class="btn" href="/job">去分析目标岗位 →</a></div>`;
  }
  if (!job.matchCurrent) {
    return `${crumb}${head}<div class="notice warning">岗位匹配待更新，请先到岗位匹配重新计算后再整理简历。</div><div class="mt"><a class="btn" href="/job">去更新岗位匹配 →</a></div>`;
  }
  const lines = store.resumeLines(job.sessionId, []) as Array<Record<string, any>>;
  if (!lines.length) {
    return `${crumb}${head}<div class="card"><h3 style="margin-top:0">还没有为这个岗位整理简历要点</h3><p class="muted">按岗位要求从已确认的证据里挑选并排序；一条要点绑定一条证据版本，不补写原文里没有的事实。</p>${form('resume/generate', '<button class="btn">按岗位整理已确认事实 →</button>', 0, 0, ' data-loading="正在整理简历要点…"')}</div>`;
  }
  const verified: string[] = [];
  const cards = lines.map((row, index) => {
    const invalid = row.status !== 'confirmed';
    const reviewed = !invalid && Number(row.reviewed) === 1;
    if (reviewed) verified.push(String(row.text));
    const savedText = String(row.text);
    const attempt = resumeEditAttempt && resumeEditAttempt.id === Number(row.id) ? resumeEditAttempt.text : null;
    const shown = attempt ?? savedText;
    const pill = invalid ? '<span class="pill danger">来源证据已失效</span>' : reviewed ? '<span class="pill">✓ 已核对</span>' : '<span class="pill amber">待复核</span>';
    return `<article class="card mb" id="resume-line-${row.id}">
      <div class="row between wrap-row"><strong>简历要点 ${index + 1}</strong>${pill}</div>
      <div class="tiny">E${row.evidence_id}@${row.version} · 修订 r${row.revision}</div>
      ${form('resume/edit', `<label class="label mt" for="line-${row.id}">简历要点（可修改）</label>
        <textarea id="line-${row.id}" name="text" rows="3" maxlength="2000" data-saved="${escape(savedText)}" data-reviewed="${reviewed ? '1' : '0'}"${invalid ? ' disabled' : ''}>${escape(shown)}</textarea>
        <div class="order-hint tiny">操作顺序：① 修改内容 → ② 点「保存修改」→ ③ 再点「核对无误」。未保存的修改不能直接核对；新增数字必须能在来源证据里找到。</div>
        ${attempt !== null ? '<p class="tiny" style="color:#9c544b;margin:0 0 8px">以上修改尚未保存，请根据页面顶部提示修正后重新保存。</p>' : ''}
        <div class="row wrap-row"><button class="btn small" name="op" value="edit"${invalid ? ' disabled' : ''}>保存修改</button><button class="btn alt small" name="op" value="review"${invalid ? ' disabled' : ''}>核对无误</button><span class="tiny save-state" aria-live="polite"></span></div>`, Number(row.id), Number(row.revision), ` data-keep data-anchor="#resume-line-${row.id}" data-loading="正在保存并校验要点…"`)}
      <details class="mt"><summary class="muted">查看来源证据</summary><div class="subtle mt"><p class="fact" style="margin:0">${escape(row.fact)}</p></div></details>
    </article>`;
  }).join('');
  const remaining = lines.length - verified.length;
  const copyText = verified.map(text => '• ' + text).join('\n');
  const tailor = `<h3 class="mt">AI 改写</h3>
  <div class="card" id="tailorCard">${real
    ? `<form method="post" action="/resume/tailor" data-keep data-anchor="#tailorCard" data-confirm-title="使用 AI 改写要点？" data-confirm-text="改写会覆盖你已保存的手工修改，被改写的要点会标为“待复核”，需要逐条核对后才能复制。确定继续？" data-loading="AI 正在改写要点…">
        <label class="label" for="language">把当前要点改写为</label>
        <div class="row wrap-row"><select id="language" name="language" class="input"><option value="中文">中文</option><option value="English">English</option></select><button class="btn alt">按所选语言改写</button></div>
        <p class="tiny mt" style="margin-bottom:0">模型只能基于每条要点绑定的已确认事实改写，不添加原文没有的信息；被改写的要点会标为“待复核”。</p>
      </form>`
    : '<p class="muted" style="margin:0">AI 改写需要在真实模型模式（--real）下使用；当前为离线模拟，只展示已确认事实的原话要点。</p>'}</div>`;
  const copyCard = `<h3 class="mt">可复制的已核对文本</h3>
  <div class="card">
    <p class="muted" style="margin-top:0">只包含已核对且来源有效的要点。修改过但尚未复核的内容不会被复制。</p>
    ${verified.length
      ? `<textarea id="resume-copy" rows="6" readonly>${escape(copyText)}</textarea>
        <div class="row between mt wrap-row"><div class="row wrap-row"><button type="button" class="btn" id="copy-resume">复制已核对文本 →</button><span id="copy-status" role="status" class="tiny"></span></div><span class="tiny">没有 Word / PDF 导出功能</span></div>
        ${remaining ? `<p class="tiny mt" style="margin-bottom:0">还有 ${remaining} 条待复核或来源已失效，未包含在上面的文本中。</p>` : ''}`
      : `<p class="muted" style="margin:0">还没有已核对的要点。修改后的要点需要先点「保存修改」，再点「核对无误」，且新增数字能追溯到来源证据，才会出现在可复制文本中。</p><p class="tiny mt" style="margin-bottom:0">没有 Word / PDF 导出功能</p>`}
  </div>`;
  const noCitations = !job.matches.some(row => row.cards.length);
  const notices = `${resumeNotice ? `<div class="notice mb">${escape(resumeNotice)}</div>` : ''}${noCitations ? '<div class="notice mb">岗位匹配报告暂未引用已确认证据，下面先列出你的全部已确认事实，请自行核对与岗位的相关性后再使用。</div>' : ''}`;
  return `${crumb}${head}${notices}
  <div class="subtle mb"><div class="label">基于已确认的职业证据 · 每条要点绑定证据版本</div><p class="fact" style="margin:0">${escape(job.jd.slice(0, 120))}${job.jd.length > 120 ? '…' : ''}</p></div>
  <h3 style="margin-top:0">简历要点</h3>${cards}${tailor}${copyCard}
  <p class="mt"><a class="link" href="/job">← 返回岗位匹配</a></p>`;
}

// ---------- 职业档案 ----------
function profileGroups(cards: ReturnType<EvidenceStore['list']>) {
  const { store } = ss();
  const groups = new Map<string, ReturnType<EvidenceStore['list']>>();
  for (const card of cards) {
    const root = cards.find(c => c.evidence_id === card.evidence_id && c.version === 1);
    const group = store.db.prepare('SELECT story FROM story_links WHERE evidence_id=?').get(card.evidence_id) as { story?: string } | undefined;
    const name = String(group?.story || root?.source || card.source);
    groups.set(name, [...(groups.get(name) || []), card]);
  }
  return [...groups] as [string, ReturnType<EvidenceStore['list']>][];
}
function evidenceCard(c: ReturnType<EvidenceStore['card']>) {
  const { job, mode } = ss();
  const pillClass = c.status === 'pending' ? 'amber' : c.status === 'confirmed' ? '' : c.status === 'deleted' ? 'danger' : 'gray';
  const interviewPending = Boolean(job && job.pendingIds.includes(c.id));
  return `<article class="evidence" id="ev-${c.id}-${c.version}">
    <div class="row between wrap-row"><span class="pill ${pillClass}">${c.status === 'confirmed' ? '✓ ' : ''}${labels[c.status] || c.status}</span><span class="tiny">E${c.evidence_id}@${c.version}</span></div>
    <p class="fact">${escape(c.fact)}</p>
    ${c.status === 'pending' ? (interviewPending
      ? `<div class="notice">这是当前访谈的待确认候选，请回到${mode === 'job' ? '「目标岗位」' : '「职业探索访谈」'}页面确认或拒绝。<a class="link" href="${mode === 'job' ? '/job' : '/interview'}">前往处理 →</a></div>`
      : `<div class="row wrap-row">${form('confirm', '<button class="btn small">确认</button>', c.id, c.version, ' data-keep data-loading="正在确认证据…"')}${form('reject', '<button class="btn alt small">拒绝</button>', c.id, c.version, ' data-keep data-loading="正在处理…"')}</div>`) : ''}
    ${c.status === 'confirmed' ? `${form('draft', '<button class="btn alt small">收藏此证据版本</button>', c.id, 0, ' data-keep data-loading="正在收藏此证据版本…"')}
      <details class="mt"><summary class="muted">更正证据</summary>${form('revise', `<label class="label mt" for="edit-${c.id}">更正后的完整事实</label>
        <textarea id="edit-${c.id}" name="fact" required maxlength="2000" rows="3">${escape(c.fact)}</textarea>
        <button class="btn alt small">提交更正候选</button>
        <p class="tiny mt">更正会先生成“待确认”的新版本，确认后才会替代当前版本；旧版引用会标为待复核。</p>`, c.id, 0, ' data-keep data-loading="正在生成更正候选…"')}</details>` : ''}
  </article>`;
}
function renderProfile(input = '') {
  const { store, exploration } = ss();
  const cards = store.list();
  const confirmedCount = cards.filter(c => c.status === 'confirmed').length;
  const groups = profileGroups(cards);
  const drafts = store.drafts() as Array<Record<string, any>>;
  const addOpen = Boolean(input);
  const list = groups.length
    ? groups.map(([name, items], groupIndex) => {
        const confirmed = items.filter(c => c.status === 'confirmed').length;
        return `<details class="card group mb" id="group-${groupIndex}">
          <summary><span class="sum-row"><span class="group-title" title="${escape(name)}">${escape(name.length > 28 ? name.slice(0, 28) + '…' : name)}</span><span class="pill gray">${items.length} 条 · ${confirmed} 条已确认</span></span></summary>
          <div class="mt">${items.map(c => evidenceCard(c)).join('')}</div>
        </details>`;
      }).join('')
    : `<div class="card mb"><h3 style="margin-top:0">这里还没有职业证据</h3><p class="muted">可以从一段真实经历开始探索，也可以直接补录一段经历或导入 PDF 简历；确认后的事实才会进入职业档案。</p><div class="row wrap-row"><a class="btn" href="/explore">从一段经历开始 →</a><a class="btn alt" href="/pdf">导入 PDF 简历</a></div></div>`;
  return `<p class="eyebrow">MY CAREER JOURNEY</p>
  <h1 class="h1">我的职业档案</h1>
  <p class="lead">回看探索方向和你确认过的经历。找到想投的岗位后，可以用这些经历匹配岗位、整理简历。</p>
  <p class="muted mb">${groups.length} 段经历 · ${confirmedCount} 条已确认事实</p>
  ${exploration?.cards.length ? `<section class="card mb"><h3>最近一次探索的职业方向</h3>${exploration.cards.map(card => `<details class="mt"><summary>${escape(card.title)}</summary><p>${escape(card.focus)}</p><p class="muted">经历依据　${escape(card.basis)}</p></details>`).join('')}<p class="mt"><a href="/explore">回到职业方向地图 →</a></p></section>` : ''}
  <div class="row between mb wrap-row">
    <h3 style="margin:0">我的经历与职业证据</h3>
    <div class="row wrap-row">
      <button type="button" class="btn alt small" onclick="openAdd()">＋ 补录经历</button>
      <a class="btn alt small" href="/pdf">导入 PDF</a>
    </div>
  </div>
  <details class="card mb" id="addBox"${addOpen ? ' open' : ''}>
    <summary class="sum-title">补录一段真实经历</summary>
    <div class="mt">${form('add', `<label class="label" for="fact">写下你做过的一件事</label>
      <textarea id="fact" name="fact" required maxlength="2000" rows="3" placeholder="例如：我整理了活动报名表。">${escape(input)}</textarea>
      <button class="btn">新增候选</button>
      <p class="tiny mt" style="margin-bottom:0">新增后会先成为“待确认”候选，确认后才会进入正式证据库；确认新证据会使当前岗位匹配变为待更新。</p>`, 0, 0, ' data-keep data-loading="正在生成候选…"')}</div>
  </details>
  ${list}

  ${drafts.length
    ? `<details class="card mt"><summary>收藏的证据版本 · ${drafts.length} 条</summary>${drafts.map(d => `<div class="evidence draft-row"><div class="row between wrap-row"><span class="pill ${d.needs_review ? 'amber' : ''}">${d.needs_review ? '待复核' : '引用有效'}</span><span class="tiny">E${d.evidence_id}@${d.version}</span></div><p class="fact" style="margin-bottom:0">${escape(d.text)}</p></div>`).join('')}</details>`
    : ''}
  <h3 class="mt">继续发现更多可能</h3>
  <div class="two">
    <article class="card"><h3 style="margin-top:0">✧ 探索职业方向</h3><p class="muted">以新的真实经历发现更多可能。</p><a class="btn alt" href="/explore">继续探索 →</a></article>
    <article class="card"><h3 style="margin-top:0">◎ 分析目标岗位</h3><p class="muted">把已确认的事实用于岗位要求分析。</p><a class="btn" href="/job">分析岗位 →</a></article>
  </div>`;
}

// ---------- PDF 导入 ----------
function renderPdf() {
  const { imported, pdfEdits } = ss();
  const crumb = '<a class="crumb" href="/profile">← 返回职业档案</a>';
  const head = `<p class="eyebrow">PDF EVIDENCE IMPORT</p><h1 class="h1">核对简历中的真实内容</h1>
  <p class="lead">上传文本型 PDF，逐页核对提取内容；只有你勾选并确认的页面才会成为职业证据。</p>`;
  if (!imported) {
    return `${crumb}${head}
    <div class="notice mb">支持文本型 PDF（≤10 MB、≤30 页）。扫描件可能无法提取文字，可改用手动补录。</div>
    <div class="card">
      <div class="label">选择 PDF 文件</div>
      <div class="upload-row">${uploadLabel('选择 PDF 文件')}<span role="status" class="upload-status tiny"></span></div>
      <p class="tiny mt" style="margin-bottom:0">上传后会先进入逐页核对，不会自动生成职业方向或写入证据。</p>
    </div>`;
  }
  const edits = pdfEdits;
  return `${crumb}${head}
  <div class="notice mb">已解析「${escape(imported.name)}」· 共 ${imported.pages.length} 页。请勾选需要导入的页面，可直接修改提取文本；确认后才会写入职业档案。</div>
  ${form('pdf/confirm', `<input type="hidden" name="token" value="${escape(imported.token)}">
    ${imported.pages.map((text, i) => text
      ? `<article class="evidence pdf-page">
          <label class="chk"><input type="checkbox" name="page" value="${i}"> <strong>第 ${i + 1} 页</strong></label>
          <details><summary class="muted">原文出处</summary><p class="fact small-text">${escape(text)}</p></details>
          <label class="label mt" for="p${i}">确认导入的文本（可修改，最多 2000 字）</label>
          <textarea id="p${i}" name="p${i}" maxlength="2000" rows="5">${escape(edits?.has(i) ? edits.get(i)! : text)}</textarea>
        </article>`
      : `<p class="muted">第 ${i + 1} 页未提取到文本（可能是扫描页），可改用手动补录。</p>`).join('')}
    <button class="btn mt">确认并加入职业档案 →</button>`, 0, 0, ' data-loading="正在写入职业档案…"')}`;
}

// ---------- 访谈操作 ----------
async function handleJob(url: string, fields: URLSearchParams, fact: string, id: number, version: number) {
  const { job, store, transcript, interviewCardIds } = ss();
  if (!job) throw new Error('请先填写岗位描述与经历');
  switch (url) {
    case '/interview/ask': await job.ask(); break;
    case '/interview/answer': {
      const question = job.question?.text;
      await job.answer(fact);
      for (const candidate of job.pendingIds) store.db.prepare('INSERT OR IGNORE INTO story_links VALUES (?,?)').run(store.card(candidate).evidence_id, job.experience);
      if (question) transcript.push({question, answer: fact});
      break;
    }
    case '/interview/skip': await job.dismiss('skip'); break;
    case '/interview/deny': await job.dismiss('deny'); break;
    case '/interview/stop': job.stop(); break;
    case '/interview/confirm': {
      try { await job.review(id, version, true); }
      finally {
        try {
          const card = store.card(id);
          if (card.status === 'confirmed' && !interviewCardIds.includes(card.id)) interviewCardIds.push(card.id);
        } catch { /* 卡片未确认或不可访问时不展示 */ }
      }
      break;
    }
    case '/interview/reject': await job.review(id, version, false); break;
    default: throw new Error('无法识别本次操作');
  }
}

async function handleRequest(req: IncomingMessage, res: ServerResponse) {
  const session = ss();
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  if (req.method === 'GET') {
    if (req.url === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('ok');
      return;
    }
    const asset = req.url === '/portfolio' ? '/index.html' : req.url ?? '';
    if (/^\/(index\.html|prototype-v5\.html|full\.html|demo\.mp4|design\/(boards|v5|mvp)\/[a-z0-9_-]+\.png)$/.test(asset)) {
      try {
        const file = readFileSync(fileURLToPath(new URL('../showcase' + asset, import.meta.url)));
        if (asset.endsWith('.png')) res.setHeader('Content-Type', 'image/png');
        if (asset.endsWith('.mp4')) res.setHeader('Content-Type', 'video/mp4');
        res.end(file);
        return;
      } catch { /* Try existing design assets below. */ }
    }
    if (req.url === '/portfolio') {
      try { res.end(readFileSync(fileURLToPath(new URL('../portfolio.html', import.meta.url)), 'utf8')); }
      catch { res.writeHead(404).end('作品集页面未找到'); }
      return;
    }
    if (/^\/design\/boards\/\d{2}_[a-z_]+\.png$/.test(req.url ?? '')) {
      try { res.setHeader('Content-Type', 'image/png'); res.end(readFileSync(fileURLToPath(new URL('..' + req.url, import.meta.url)))); }
      catch { res.writeHead(404).end(); }
      return;
    }
    if (req.url === '/interview' && session.mode === 'job' && session.job) { res.writeHead(303, { Location: '/job' }).end(); return; }
    if (req.url === '/') { res.end(page('', '', '/home')); return; }
    if (req.url === '/explore') { res.end(page('', '', '/explore')); return; }
    if (req.url === '/job') { res.end(page('', '', '/job')); return; }
    if (req.url === '/job/edit') { res.end(page('', '', '/job', session.mode === 'job' && session.job ? 'edit' : 'entry')); return; }
    if (req.url === '/interview') { res.end(page('', '', '/interview')); return; }
    if (req.url === '/resume') { res.end(page('', '', '/resume')); return; }
    if (req.url === '/profile') { res.end(page('', '', '/profile')); return; }
    if (req.url === '/pdf') { res.end(page('', '', '/pdf')); return; }
  }
  // 仅接受来自本站页面的表单提交（Origin 必须与当前站点一致）。
  if (req.method !== 'POST' || req.headers.origin !== requestOrigin(req)) {
    res.writeHead(403).end();
    return;
  }
  if (session.running) {
    if (req.url === '/pdf/upload') res.writeHead(409, { 'Content-Type': 'text/plain; charset=utf-8' }).end('上一项操作正在处理，请稍后重试。');
    else res.writeHead(409).end(page('上一项操作正在处理，请稍后重试。', '', stateFor(req.url ?? '')));
    return;
  }
  session.running = true;
  session.resumeEditAttempt = null;
  session.jobEntryError = false;
  session.pdfEdits = null;
  let fact = '';
  const jobAction = req.url?.startsWith('/interview/') ?? false;
  const exploreAction = req.url?.startsWith('/explore/') ?? false;
  try {
    if (req.url === '/pdf/upload') {
      try {
        const chunks: Buffer[] = []; let size = 0;
        for await (const chunk of req) { size += chunk.length; if (size > 10485760) throw Error('文件超过 10 MB'); chunks.push(chunk); }
        const name = decodeURIComponent(String(req.headers['x-file-name'] || 'resume.pdf'));
        const pages = await readPdf(Buffer.concat(chunks));
        session.imported = { name, token: randomUUID(), pages }; res.end('ok');
      } catch (e) { res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end(e instanceof Error ? e.message : 'PDF 解析失败'); }
      return;
    }
    req.setEncoding('utf8');
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > (req.url === '/pdf/confirm' ? 600000 : 25000)) throw new Error('输入过长');
    }
    const fields = new URLSearchParams(body);
    fact = fields.get('fact')?.trim() ?? '';
    if (req.url === '/interview/answer' && session.job) {
      const choices = fields.getAll('choice');
      if (choices.some(c => !answerOptions(session.job!.jd).includes(c))) throw Error('请重新选择当前选项');
      fact = [...new Set(choices), fact].filter(Boolean).join('。');
    }
    const id = Number(fields.get('id'));
    const version = Number(fields.get('version'));
    if (req.url === '/pdf/confirm') {
      if (!session.imported || fields.get('token') !== session.imported.token) throw Error('请重新选择文件');
      session.pdfEdits = new Map(session.imported.pages.map((_, i) => [i, fields.get('p' + i) ?? '']));
      const selected = [...new Set(fields.getAll('page').map(Number))];
      if (!selected.length) throw Error('请至少选择一项');
      const rows = selected.map(i => {
        const text = fields.get('p' + i)?.trim();
        if (!session.imported!.pages[i] || !text || text.length > 2000) throw Error('每项请保留 1 至 2000 字');
        return { text, source: session.imported!.name + ' · 第 ' + (i + 1) + ' 页 · ' + session.imported!.token + '\n' + session.imported!.pages[i] };
      });
      session.store.db.exec('SAVEPOINT pdf_import');
      try {
        for (const row of rows) {
          const m = session.store.record(row.source + '\n用户确认文本：' + row.text);
          session.store.db.prepare("INSERT INTO cards(message_id,evidence_id,version,fact,status) VALUES(?,?,1,?,'confirmed')").run(m, m, row.text);
        }
        session.store.db.exec('RELEASE pdf_import');
      } catch (e) { session.store.db.exec('ROLLBACK TO pdf_import; RELEASE pdf_import'); throw e; }
      session.imported = null; if (session.job) session.job.matchCurrent = false; res.writeHead(303, { Location: '/profile' }).end(); return;
    }
    if (session.job && (['/interview/answer', '/interview/skip', '/interview/deny', '/interview/stop'].includes(req.url ?? ''))
      && fields.get('turn') !== session.job.questionToken) throw new Error('岗位或问题已更新，请重新查看');
    if (exploreAction) {
      if (req.url === '/explore/run') {
        if (real && fields.get('consent') !== 'on') throw new Error('请先授权发送脱敏经历');
        session.exploration = { experience: fact, cards: await exploreCareers(jobModel, fact) };
        res.writeHead(303, { Location: '/explore' }).end();
      } else if (req.url === '/explore/choose' && session.exploration?.cards[id]) {
        if (session.job?.pending != null) throw new Error('请先处理上一张待确认候选');
        const direction = session.exploration.cards[id];
        const job = new JobInterview(session.store, jobModel, direction.focus, session.exploration.experience);
        job.startDirection(direction.focus);
        session.job = job;
        session.mode = 'explore'; session.jobDraft = { jd: '', experience: '' };
        session.directionTitle = direction.title; session.transcript = []; session.interviewCardIds = [];
        await job.ask();
        res.writeHead(303, { Location: '/interview' }).end();
      } else throw new Error('找不到这个职业方向');
      return;
    }
    if (jobAction) {
      await handleJob(req.url!, fields, fact, id, version);
      res.writeHead(303, { Location: session.mode === 'job' ? '/job' : '/interview' }).end();
      return;
    }
    switch (req.url) {
      case '/add':
      case '/revise':
        if (fact.length > 2000) throw new Error('事实请控制在 2,000 字以内');
        await extractMessage(session.store, session.store.record(fact, req.url === '/revise' ? id : null));
        break;
      case '/confirm':
      case '/reject':
        if (session.job?.pendingIds.includes(id)) throw new Error('请在岗位匹配页面处理访谈候选');
        session.store.decide(id, version, req.url === '/confirm' ? 'confirm' : 'reject');
        if (session.job && req.url === '/confirm') session.job.matchCurrent = false;
        break;
      case '/draft': session.store.draft(id); break;
      case '/job/start': {
        session.jobEntryError = true;
        session.jobDraft = { jd: (fields.get('jd') ?? '').trim(), experience: (fields.get('experience') ?? '').trim() };
        if (real && fields.get('consent') !== 'on') throw new Error('请先确认脱敏文本的发送授权');
        if (!session.jobDraft.jd) throw new Error('请粘贴目标岗位的 JD');
        if (session.jobDraft.jd.length > 2400) throw new Error('岗位描述请控制在 2,400 字以内');
        if (session.jobDraft.experience.length > 1800) throw new Error('个人经历请控制在 1,800 字以内');
        if (session.job?.pending != null) throw new Error('请先处理当前待确认候选');
        const experience = (session.jobDraft.experience || session.store.list().filter(card => card.status === 'confirmed').map(card => card.fact).join('\n')).slice(0, 1800);
        if (!experience.trim()) throw new Error('请写下你的相关经历，或先在职业档案中确认至少一条证据');
        const job = new JobInterview(session.store, jobModel, session.jobDraft.jd, experience);
        session.job = job;
        session.mode = 'job'; session.directionTitle = ''; session.transcript = []; session.interviewCardIds = [];
        session.jobEntryError = false;
        await job.start();
        res.writeHead(303, { Location: '/job' }).end();
        return;
      }
      case '/job/retry': {
        if (session.mode !== 'job' || !session.job) throw new Error('请先填写岗位描述与经历');
        await session.job.start();
        res.writeHead(303, { Location: '/job' }).end();
        return;
      }
      case '/job/refresh': {
        if (!session.job) throw new Error('请先填写岗位描述与经历');
        await session.job.refresh();
        res.writeHead(303, { Location: session.mode === 'job' ? '/job' : '/interview' }).end();
        return;
      }
      case '/resume/generate': {
        if (session.mode !== 'job' || !session.job) throw new Error('请先开始一个目标岗位的匹配');
        if (!session.job.matchCurrent) throw new Error('请先更新岗位匹配');
        const bullets = session.job.resume();
        if (!bullets.length) throw new Error('还没有已确认的事实。先通过访谈或职业档案确认证据，再来整理简历要点。');
        session.store.resumeLines(session.job.sessionId, bullets.map(bullet => ({ evidenceId: bullet.evidenceId, version: bullet.version })));
        res.writeHead(303, { Location: '/resume' }).end();
        return;
      }
      case '/resume/edit': {
        if (session.mode !== 'job' || !session.job) throw new Error('请先开始一个目标岗位的匹配');
        const text = fields.get('text')?.trim() ?? '';
        session.resumeEditAttempt = { id, text };
        session.store.editLine(session.job.sessionId, id, version, text, fields.get('op') === 'review');
        res.writeHead(303, { Location: '/resume' }).end();
        return;
      }
      case '/resume/tailor': {
        if (session.mode !== 'job' || !session.job) throw new Error('请先开始一个目标岗位的匹配');
        if (!real) throw new Error('AI 改写需要在真实模型模式（--real）下使用');
        if (!session.job.matchCurrent) throw new Error('请先更新岗位匹配');
        const language = fields.get('language') === 'English' ? 'English' : '中文';
        const bullets = session.job.resume();
        if (!bullets.length) throw new Error('当前岗位还没有可改写的已确认事实');
        const confirmedCards = session.store.list().filter(card => card.status === 'confirmed');
        const confirmed = bullets.map(bullet => {
          const card = confirmedCards.find(item => item.evidence_id === bullet.evidenceId && item.version === bullet.version);
          if (!card) throw new Error('找不到这条要点的来源证据，请重新整理');
          return { id: card.id, text: card.fact, version: card.version };
        });
        const output = await runTask(jobModel, 'tailor', { jd: session.job.jd, language, confirmed }) as { lines: Array<{ id: number; version: number; text: string }> };
        if (!output.lines.length) throw new Error('模型没有返回改写结果，请重试');
        const seen = new Set<number>();
        for (const line of output.lines) {
          if (seen.has(line.id) || !confirmed.some(item => item.id === line.id && item.version === line.version) || !line.text.trim() || line.text.length > 400) throw new Error('模型改写的要点无效，请重试');
          seen.add(line.id);
        }
        session.store.resumeLines(session.job.sessionId, bullets.map(bullet => ({ evidenceId: bullet.evidenceId, version: bullet.version })));
        const rows = session.store.resumeLines(session.job.sessionId, []) as Array<Record<string, any>>;
        let skipped = 0; let updated = 0;
        for (const line of output.lines) {
          const card = confirmedCards.find(item => item.id === line.id);
          const row = rows.find(item => item.evidence_id === card?.evidence_id && item.version === card?.version);
          if (!row || row.status !== 'confirmed' || row.text === line.text.trim()) continue;
          // 程序侧忠实度检查：改写出现来源没有的数字或效果结论时，整条不采用，保留原要点。
          if (rewriteProblems(card.fact, line.text.trim()).length) { skipped++; continue; }
          session.store.editLine(session.job.sessionId, Number(row.id), Number(row.revision), line.text.trim(), false); updated++;
        }
        session.resumeNotice = skipped
          ? `有 ${skipped} 条 AI 改写加入了证据未支持的数字或效果结论，已保留原要点，未采用该改写。`
          : updated ? `已改写 ${updated} 条要点，请在上方核对后再复制。` : '本次改写没有产生不同的要点，已保留现有内容。';
        res.writeHead(303, { Location: '/resume' }).end();
        return;
      }
      default: res.writeHead(404).end(); return;
    }
    res.writeHead(303, { Location: '/profile' }).end();
  } catch (error) {
    const section = stateFor(req.url ?? '');
    const view = section === '/job' && session.jobEntryError ? 'entry' : '';
    res.writeHead(400).end(page(error instanceof Error ? error.message : '操作未完成', fact, section, view));
  } finally {
    session.running = false;
  }
}

const server = createServer((req, res) => {
  const session = ensureSession(req, res);
  als.run(session, () => handleRequest(req, res)).catch(error => {
    console.error(error);
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }).end('服务暂时不可用，请稍后重试。');
    else res.end();
  });
});
server.on('error', error => {
  console.error(`职业练习服务无法启动（端口 ${port}）：${error.message}`);
  process.exitCode = 1;
});
server.listen(port, bindHost, () => console.log(`Career Agent 已启动：${configuredOrigin ?? localOrigin}/（${real ? '真实模型' : '离线模拟'} · ${bindHost}:${port}）`));
