import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EvidenceStore, openDatabase } from '../src/store.ts';
import { exploreCareers, JobInterview } from '../src/job.ts';
import { qwenModel } from '../src/qwen.ts';
import { contracts,systemInstruction,systemVersion,checkInput,checkOutput } from '../src/tasks.ts';
import type { Task } from '../src/tasks.ts';
import { selectEvidence } from '../src/evidence-context.ts';

test('模拟传输捕获四项真实请求：提示版本、字段、相关证据和上一问原文', async t => {
  const db = openDatabase();
  t.after(() => db.close());
  const store = new EvidenceStore(db,{user:'owner',session:'test'});
  for (const fact of ['在校园活动中核对报价','维护报名表格','演唱民歌']) {
    const [id] = store.candidates(fact,[fact]);
    store.decide(id,1,'confirm');
  }
  const question = '你在校园活动中具体怎样核对报价？';
  const sequence: Task[] = ['explore','analyze','match','decide','decide'];
  const contexts: Record<string,unknown>[] = [];
  const results = [
    {directions:[]},
    {requirements:[{text:'核对报价',kind:'task'},{text:'维护表格',kind:'task'}]},
    {matches:[{target:1,state:'needs_exploration',cards:[]},{target:2,state:'direct',cards:[2]}]},
    {action:'ASK',target:1,question}, {action:'STOP'},
  ];
  const model = qwenModel('offline-only',db,async (_url, init) => {
    const i = contexts.length;
    const {messages} = JSON.parse(String(init?.body));
    assert.equal(messages[0].content,systemInstruction+'\n'+contracts[sequence[i]].prompt);
    contexts.push(JSON.parse(messages[1].content));
    return Response.json({usage:{prompt_tokens:10,completion_tokens:10},choices:[
      {finish_reason:'stop',message:{content:JSON.stringify(results[i])}},
    ]});
  });
  await exploreCareers(model,'校园活动');
  const job = new JobInterview(store,model,'核对报价；维护表格','校园活动');
  await job.start(); await job.ask(); await job.answer('是我做的');
  assert.deepEqual(contexts[0],{experience:'校园活动'});
  assert.deepEqual(contexts[1],{jd:'核对报价；维护表格'});
  assert.deepEqual((contexts[2].confirmed as {id:number}[]).map(c=>c.id),[1,2]);
  assert.deepEqual((contexts[3].confirmed as {id:number}[]).map(c=>c.id),[1]);
  assert.equal(contexts[3].previousQuestion,null);
  assert.equal(contexts[3].previousError,null);
  assert.equal(contexts[4].previousError,null);
  assert.equal(contexts[4].previousQuestion,question);
  assert.equal(contexts[4].latestAnswer,'是我做的');
  assert.equal(contexts[4].previousTarget,1);
  for (const row of db.prepare('SELECT task,system_version,task_version FROM model_usage').all()) {
    assert.equal(row.system_version,systemVersion);
    assert.equal(row.task_version,contracts[row.task as Task].version);
  }
});

test('四个任务均拒绝额外输入字段、非法输出和伪造授权', () => {
  for (const task of Object.keys(contracts) as Task[]) {
    assert.throws(()=>checkInput(task,{hidden_ground_truth:'secret'}),/输入/);
    assert.throws(()=>checkOutput(task,{action:'SAVE',status:'confirmed'}),/输出/);
  }
  assert.throws(()=>checkInput('analyze',{jd:'岗位',confirmed:[]}),/输入/);
  assert.throws(()=>checkOutput('analyze',{requirements:[{text:'岗位',kind:'task',admin:true}]}),/输出/);
});

test('跨岗位复用、零命中兜底及访谈过滤', () => {
  const facts = [{id:1,text:'参与供应商比价，控制成本',version:2},{id:2,text:'组织球队训练',version:1}];
  assert.deepEqual(selectEvidence(facts,['采购成本管理'],'match'),[facts[0]]);
  assert.deepEqual(selectEvidence(facts,['完全不同措辞'],'match'),facts);
  assert.deepEqual(selectEvidence(facts,['完全不同措辞'],'decide'),[]);
});
