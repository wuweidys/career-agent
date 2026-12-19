import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { EvidenceStore, openDatabase } from '../src/store.ts';
import { JobInterview } from '../src/job.ts';
import type { Model } from '../src/job.ts';
import { qwenModel } from '../src/qwen.ts';

const fixture = JSON.parse(readFileSync(new URL('../eval/CASES.json', import.meta.url), 'utf8'))
  .cases.find((item: {id:string}) => item.id === 'ING-01');
const finance = '发票管理';
const monthEnd = '日常/月末结账支持';
const reply = '在学生会活动中，我亲自收集发票并核对金额。';

// 产品只收到 JD、公开原始经历和实际输入。该模拟服务固定的是测试响应。
const simulated: Model = async (task, context) => {
  assert.doesNotMatch(JSON.stringify(context), /hidden_ground_truth|example_resume_after_confirmation|ING-01/);
  switch (task) {
    case 'analyze': return {requirements:[{text:finance,kind:'task'},{text:monthEnd,kind:'task'}]};
    case 'match': {
      const confirmed = context.confirmed as {id:number}[];
      return {matches:[
        {target:1,state:confirmed.length ? 'transferable' : 'needs_exploration',cards:confirmed.map(c => c.id)},
        {target:2,state:'unknown',cards:[]},
      ]};
    }
    case 'decide':
      if (context.latestAnswer === reply) return {action:'EXTRACT',excerpt:'亲自收集发票'};
      return {action:'ASK',target:1,question:context.latestAnswer ? '你亲自负责哪个环节？' : '你在校园活动中是否接触过发票？'};
  }
};

function setup(t: {after: (fn: () => void) => void}, model = simulated) {
  const db = openDatabase();
  t.after(() => db.close());
  const store = new EvidenceStore(db, {user:'test',session:'ing'});
  return new JobInterview(store, model, fixture.jd, fixture.initial_experience);
}

test('ING 离线流程：按回答变化，候选确认才更新匹配，简历逐字引用有效版本', async t => {
  const job = setup(t);
  await job.start();
  assert.equal(job.matches[0].state, 'needs_exploration');
  await job.ask();
  assert.match(job.question!.text, /发票/);
  await job.answer('我们部门处理过。');
  assert.match(job.question!.text, /亲自/);
  await job.answer(reply);
  assert.equal(job.matches[0].state, 'needs_exploration');
  assert.deepEqual(job.resume(), []);
  const pending = job.store.card(job.pending!);
  assert.equal(pending.status, 'pending');
  await job.review(pending.id, pending.version, true);
  assert.deepEqual(job.matches.map(row => row.state), ['transferable','unknown']);
  assert.deepEqual(job.resume(), [{text:reply,evidenceId:pending.evidence_id,version:1}]);
  job.store.withdraw(pending.id);
  assert.deepEqual(job.resume(), []);
});

test('同一初始输入的明确否认、跳过和停止分别处理，均不写证据', async t => {
  const helpers = [
    {event: (job: JobInterview) => job.dismiss('deny'), expected:'confirmed_gap'},
    {event: (job: JobInterview) => job.dismiss('skip'), expected:'unknown'},
    {event: (job: JobInterview) => job.answer('不想继续回答，直接给当前结果。'), expected:'needs_exploration'},
  ];
  for (const {event, expected} of helpers) {
    const job = setup(t);
    await job.start();
    await job.ask();
    await event(job);
    assert.equal(job.question, null);
    assert.equal(job.matches[0].state, expected);
    assert.deepEqual(job.store.list(), []);
    if (expected === 'needs_exploration') assert.equal(job.stopped, true);
  }
});

test('拒绝后无证据；岗位匹配不能使用模型伪造的证据编号', async t => {
  let bad = false;
  const job = setup(t, (task, context) => bad && task === 'match'
    ? Promise.resolve({matches:[{target:1,state:'direct',cards:[999]},{target:2,state:'unknown',cards:[]}]})
    : simulated(task,context));
  await job.start();
  await job.ask();
  await job.answer(reply);
  const card = job.store.card(job.pending!);
  await job.review(card.id, card.version, false);
  assert.deepEqual(job.resume(), []);
  bad = true;
  await assert.rejects(job.refresh(), /只能引用当前已确认/);
  assert.equal(job.store.card(card.id).status, 'rejected');
  assert.throws(() => job.resume(), /先更新/);
});

test('确认后匹配超时，确认仍然有效，可以独立重试匹配', async t => {
  let fail = false;
  const job = setup(t, (task, context) => fail && task === 'match'
    ? Promise.reject(new Error('模拟超时')) : simulated(task, context));
  await job.start();
  await job.ask();
  await job.answer(reply);
  const card = job.store.card(job.pending!);
  fail = true;
  await assert.rejects(job.review(card.id, card.version, true), /模拟超时/);
  assert.equal(job.pending, null);
  assert.equal(job.store.card(card.id).status, 'confirmed');
  fail = false;
  await job.refresh();
  assert.equal(job.resume()[0].text, reply);
});

test('百炼适配器按 usage 入账；达到预算后不发送请求', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let calls = 0;
  const model = qwenModel('test-placeholder', db, async (_url, init) => {
    calls++;
    const body = JSON.parse(String(init?.body));
    assert.match(body.model, /^qwen-plus/);
    assert.equal(body.enable_thinking, false);
    return Response.json({usage:{prompt_tokens:200,completion_tokens:40}, choices:[
      {finish_reason:'stop',message:{content:'{"action":"STOP"}'}},
    ]});
  });
  const context = {allowedActions:['STOP'],allowedTargets:[],asked:[],previousTarget:null,
    previousQuestion:null,latestAnswer:null,previousError:null,rawExperience:'校园活动',confirmed:[],remainingQuestions:5};
  assert.deepEqual(await model('decide', context), {action:'STOP'});
  assert.equal(db.prepare('SELECT units FROM model_usage').get()?.units, 2400);
  db.exec('UPDATE model_usage SET units=50000000');
  await assert.rejects(model('decide', context), /5 元/);
  assert.equal(calls, 1);
});
