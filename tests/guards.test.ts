import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, EvidenceStore } from '../src/store.ts';
import { JobInterview } from '../src/job.ts';
import type { Model } from '../src/job.ts';
import { denialFact, evidenceSupports, rewriteProblems } from '../src/evidence-guard.ts';

const sqlFact = '我自己用SQL从埋点表拉过搜索和自选股的点击数据，按周对比过活跃情况，用来验证改版后流程有没有卡点。';
const wechatFact = '也在部门内部的数据小课堂公众号上写过几篇指标解读';
const resumeFact = '林知远 产品经理 测试样本 R01 | 虚构人物 | 教育背景 本科 | 信息管理 | 2019–2023 工作经历 2023.07–2026.11 某金融软件企业｜产品经理 负责用户访谈与需求分析。';

function confirmedStore(t: { after: (fn: () => void) => void }, facts: string[]) {
  const db = openDatabase();
  t.after(() => db.close());
  const store = new EvidenceStore(db, { user: 'guard', session: 'test' });
  for (const fact of facts) {
    const [id] = store.candidates(fact, [fact]);
    store.decide(id, 1, 'confirm');
  }
  return store;
}

test('证据监管：引用事实必须能看到与要求相关的依据，硬条件还要有学历/年限锚点', () => {
  assert.equal(evidenceSupports({ text: '本科及以上', kind: 'eligibility' }, sqlFact), false);
  assert.equal(evidenceSupports({ text: '3年互联网产品相关经验', kind: 'eligibility' }, sqlFact), false);
  assert.equal(evidenceSupports({ text: '具备产品分析、市场洞察、逻辑判断、项目管理和跨部门协作能力', kind: 'task' }, sqlFact), false);
  assert.equal(evidenceSupports({ text: '调研业务需求与竞品，完成产品功能设计', kind: 'task' }, sqlFact), false);
  // 与 SQL 取数确实相关的任务保留
  assert.equal(evidenceSupports({ text: '熟练使用Excel与SQL', kind: 'task' }, sqlFact), true);
  assert.equal(evidenceSupports({ text: '关注用户活跃和市场表现', kind: 'task' }, sqlFact), true);
  // 公众号写作与新媒体属于明显相关的能力迁移
  assert.equal(evidenceSupports({ text: '熟悉新媒体', kind: 'task' }, wechatFact), true);
  assert.equal(evidenceSupports({ text: '本科及以上', kind: 'eligibility' }, wechatFact), false);
  // 整份简历作为证据时，学历与年限锚点都能找到
  assert.equal(evidenceSupports({ text: '本科及以上', kind: 'eligibility' }, resumeFact), true);
  assert.equal(evidenceSupports({ text: '3年互联网产品相关经验', kind: 'eligibility' }, resumeFact), true);
  // 硬条件要求“本科”，只看事实里有没有本科/学位词
  assert.equal(evidenceSupports({ text: '本科及以上', kind: 'eligibility' }, '2019–2023 信息管理 工作三年'), false);
});

test('改写忠实度：新增效果结论或数字、漏掉来源数字都会被拦下', () => {
  const source = wechatFact;
  const rewritten = '在部门内部数据小课堂公众号撰写多篇指标解读文章，提升内容专业性与传播效果';
  const problems = rewriteProblems(source, rewritten);
  assert.ok(problems.some(item => item.includes('提升')));
  assert.ok(problems.some(item => item.includes('专业性')));
  assert.ok(problems.some(item => item.includes('传播效果')));
  assert.deepEqual(rewriteProblems(source, '在部门内部的数据小课堂公众号写过几篇指标解读文章'), []);
  assert.deepEqual(rewriteProblems('整理20份记录', '整理20份记录'), []);
  assert.ok(rewriteProblems('整理20份记录', '整理30份记录').some(item => item.includes('新增数字 30')));
  assert.ok(rewriteProblems('整理20份记录', '整理多份记录').some(item => item.includes('遗漏数字 20')));
  // 原文已有“优化”时允许保留，而不是一刀切
  assert.deepEqual(rewriteProblems('优化了对账流程', '对账流程得到了优化'), []);
});

function jobModel(responses: {
  requirements: Array<{ text: string; kind: 'task' | 'eligibility' }>;
  matches: Array<{ target: number; state: string; cards: number[] }>;
  decide: (context: Record<string, unknown>, call: number) => Record<string, unknown>;
}) {
  let calls = 0;
  const decideContexts: Record<string, unknown>[] = [];
  const model: Model = async (task, context) => {
    if (task === 'analyze') return { requirements: responses.requirements };
    if (task === 'match') return { matches: responses.matches };
    if (task === 'decide') {
      calls++;
      decideContexts.push(context);
      return responses.decide(context, calls);
    }
    throw new Error('unexpected task ' + task);
  };
  return { model, decideContexts, calls: () => calls };
}

test('追问动作越权：模型违规输出 EXTRACT 时带原因重试，仍违规则程序兜底提问', async t => {
  const store = confirmedStore(t, [sqlFact]);
  const scripted = jobModel({
    requirements: [{ text: '调研业务需求与竞品', kind: 'task' }],
    matches: [{ target: 1, state: 'needs_exploration', cards: [] }],
    decide: () => ({ action: 'EXTRACT', excerpts: [sqlFact] }),
  });
  const job = new JobInterview(store, scripted.model, '调研业务需求与竞品', '我做过用户访谈');
  await job.start();
  await job.ask();
  assert.equal(scripted.calls(), 2, '第一次违规后应重试一次');
  assert.deepEqual(scripted.decideContexts[0].allowedActions, ['ASK', 'STOP']);
  assert.equal(scripted.decideContexts[0].previousError, null);
  assert.match(String(scripted.decideContexts[1].previousError), /latestAnswer 为 null/);
  assert.equal(job.question?.target, 1);
  assert.match(job.question!.text, /调研业务需求与竞品/);
  assert.equal(job.stopped, false);
});

test('追问动作越权：重试时模型改正为 ASK，则采用模型的问题', async t => {
  const store = confirmedStore(t, [sqlFact]);
  const scripted = jobModel({
    requirements: [{ text: '调研业务需求与竞品', kind: 'task' }],
    matches: [{ target: 1, state: 'needs_exploration', cards: [] }],
    decide: (_context, call) => call === 1
      ? { action: 'EXTRACT', excerpts: [sqlFact] }
      : { action: 'ASK', target: 1, question: '你亲自调研过哪些业务需求？' },
  });
  const job = new JobInterview(store, scripted.model, '调研业务需求与竞品', '我做过用户访谈');
  await job.start();
  await job.ask();
  assert.equal(scripted.calls(), 2);
  assert.equal(job.question?.text, '你亲自调研过哪些业务需求？');
});

test('追问动作越权：回答后 EXTRACT 摘录无法定位时不抛 400，继续兜底访谈', async t => {
  const store = confirmedStore(t, [sqlFact]);
  const scripted = jobModel({
    requirements: [{ text: '调研业务需求与竞品', kind: 'task' }],
    matches: [{ target: 1, state: 'needs_exploration', cards: [] }],
    decide: (context, call) => call === 1
      ? { action: 'ASK', target: 1, question: '你亲自调研过哪些业务需求？' }
      : { action: 'EXTRACT', excerpt: '回答里根本没有这句话' },
  });
  const job = new JobInterview(store, scripted.model, '调研业务需求与竞品', '我做过用户访谈');
  await job.start();
  await job.ask();
  await job.answer('我做过一些问卷');
  assert.deepEqual(job.pendingIds, []);
  assert.equal(job.question?.target, 1);
  assert.match(job.question!.text, /关于「调研业务需求与竞品」/);
  assert.equal(scripted.calls(), 3, '提问 1 次 + 回答后违规重试 1 次（共 2 次尝试）= 3');
});

test('证据监管：唯一已确认事实被套到无关要求上时，降级为待挖掘并清空引用', async t => {
  const store = confirmedStore(t, [sqlFact]);
  const scripted = jobModel({
    requirements: [
      { text: '本科及以上', kind: 'eligibility' },
      { text: '调研业务需求与竞品', kind: 'task' },
      { text: '熟练使用SQL', kind: 'task' },
    ],
    matches: [
      { target: 1, state: 'direct', cards: [1] },
      { target: 2, state: 'transferable', cards: [1] },
      { target: 3, state: 'direct', cards: [1] },
    ],
    decide: () => ({ action: 'STOP' }),
  });
  const job = new JobInterview(store, scripted.model, '本科及以上；调研业务需求与竞品；熟练使用SQL', '一段经历');
  await job.start();
  assert.deepEqual(job.matches.map(row => row.state), ['needs_exploration', 'needs_exploration', 'direct']);
  assert.deepEqual(job.matches.map(row => row.cards), [[], [], [1]]);
  // 同样输入下，程序兜底后“追问”仍能针对被降级的要求发起
  assert.ok(job.matches.slice(0, 2).every(row => row.requirement.kind !== 'task' || row.state === 'needs_exploration'));
});

test('简历要点回退：匹配没有引用任何证据时仍可整理出全部已确认事实', async t => {
  const store = confirmedStore(t, ['工作里没有用SQL取过数', sqlFact]);
  const job = new JobInterview(store, jobModel({
    requirements: [{ text: '本科及以上', kind: 'eligibility' }],
    matches: [{ target: 1, state: 'needs_exploration', cards: [] }],
    decide: () => ({ action: 'STOP' }),
  }).model, '本科及以上', '一段经历');
  await job.start();
  // 不会再出现“有已确认证据却报没有可用的已确认事实”
  assert.deepEqual(job.resume().map(row => row.text), ['工作里没有用SQL取过数', sqlFact]);
  assert.ok(job.resume().every(row => row.version === 1));
});

test('证书短回答先澄清具体证书，不把“有”写成职业证据', async t => {
  const store = confirmedStore(t, []);
  const model: Model = async () => { throw new Error('短回答澄清不应依赖模型'); };
  const interview = new JobInterview(store, model, '英语专业四级或八级', '负责英文邮件');
  interview.startDirection('持有专四或专八');
  interview.question = {target:1, text:'是否取得专四或专八？'};
  await interview.answer('有');
  assert.match(interview.question?.text ?? '', /请写明你取得的是英语专业四级、八级/);
  assert.equal(interview.pendingIds.length, 0);
  assert.equal(store.list().length, 0);
});

test('否定性自述不作为正向能力证据：被引用时降级为待挖掘并清空引用', async t => {
  const denial = '我没有写过 SQL，也不会 Python，数据都是各平台导出成 Excel 再处理的，没直接查过数据库。';
  assert.equal(denialFact(denial), true);
  assert.equal(denialFact('不过专门的SEO推广、关键词优化和付费投放我没做过，投放预算也不归我管。'), true);
  assert.equal(denialFact(wechatFact), false);
  assert.equal(denialFact('主要用的是微信公众号和企业微信客户社群。短视频和直播账号我没自己操盘过，主要是直播活动里做策划和邀约嘉宾。'), false);
  const store = confirmedStore(t, [denial]);
  const scripted = jobModel({
    requirements: [
      { text: '具备文案、沟通及数据工具使用能力', kind: 'task' },
      { text: '熟练使用SQL', kind: 'task' },
    ],
    matches: [
      { target: 1, state: 'direct', cards: [1] },
      { target: 2, state: 'direct', cards: [1] },
    ],
    decide: () => ({ action: 'STOP' }),
  });
  const job = new JobInterview(store, scripted.model, '具备文案、沟通及数据工具使用能力；熟练使用SQL', '一段经历');
  await job.start();
  assert.deepEqual(job.matches.map(row => row.state), ['needs_exploration', 'needs_exploration']);
  assert.deepEqual(job.matches.map(row => row.cards), [[], []]);
});

test('确认新证据重算时硬条件被误判“可迁移”：降级为待挖掘，不让整次确认报错回滚', async t => {
  const db = openDatabase();
  t.after(() => db.close());
  const store = new EvidenceStore(db, { user: 'guard2', session: 'test' });
  const [pendingId] = store.candidates(wechatFact, [wechatFact]);
  const scripted = jobModel({
    requirements: [
      { text: '本科及以上', kind: 'eligibility' },
      { text: '熟悉新媒体', kind: 'task' },
    ],
    matches: [
      { target: 1, state: 'transferable', cards: [pendingId] },
      { target: 2, state: 'direct', cards: [pendingId] },
    ],
    decide: () => ({ action: 'STOP' }),
  });
  const job = new JobInterview(store, scripted.model, '本科及以上；熟悉新媒体', '一段经历');
  job.requirements = [
    { id: 1, text: '本科及以上', kind: 'eligibility' },
    { id: 2, text: '熟悉新媒体', kind: 'task' },
  ];
  job.pendingIds = [pendingId];
  await job.review(pendingId, 1, true);
  assert.equal(store.card(pendingId).status, 'confirmed');
  assert.equal(job.matchCurrent, true);
  assert.deepEqual(job.matches.map(row => row.state), ['needs_exploration', 'direct']);
  assert.deepEqual(job.matches.map(row => row.cards), [[], [pendingId]]);
});
