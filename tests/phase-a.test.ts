import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EvidenceStore, openDatabase } from '../src/store.ts';
import { JobInterview } from '../src/job.ts';
import { mockJob } from '../src/job-mock.ts';

test('同一回答两项事实分别决定，原话可追溯，只有确认的部分进入岗位稿', async t => {
  const db = openDatabase();
  t.after(() => db.close());
  const store = new EvidenceStore(db, {user:'a',session:'1'});
  const job = new JobInterview(store,mockJob,'核对金额；登记费用','我协助核对金额和登记费用');
  await job.start();
  await job.ask();
  const source = '我核对金额；我登记费用。';
  await job.answer(source);
  const [first, second] = job.pendingIds;
  assert.equal(job.pendingIds.length,2);
  assert.equal(store.card(second).source,source);
  assert.equal(db.prepare('SELECT COUNT(DISTINCT answer_id) AS n FROM answer_parts').get()?.n,1);
  await job.review(second,1,false);
  await job.review(first,1,true);
  assert.equal(job.resume().length,1);
  assert.match(job.resume()[0].text,/核对金额/);
  assert.doesNotMatch(job.resume()[0].text,/登记费用/);
});

test('编辑、过期保存、数字检查、人工复核和来源失效均使用实际岗位稿', t => {
  const db = openDatabase();
  t.after(() => db.close());
  const store = new EvidenceStore(db, {user:'a',session:'1'});
  const [card] = store.candidates('我整理了20份记录。',['我整理了20份记录。']);
  const evidence = store.decide(card,1,'confirm');
  const lines = () => store.resumeLines('运营',[{evidenceId:evidence.evidence_id,version:1}]);
  const id = Number(lines()[0].id);
  store.editLine('运营',id,1,'整理30份记录',false);
  assert.equal(lines()[0].reviewed,0);
  assert.throws(() => store.editLine('运营',id,2,'整理30份记录',true),/数字/);
  assert.throws(() => store.editLine('运营',id,1,'整理20份记录',false),/版本/);
  store.editLine('运营',id,2,'整理20份记录',false);
  store.editLine('运营',id,3,'整理20份记录',true);
  assert.equal(lines()[0].reviewed,1);
  store.withdraw(card);
  assert.equal(lines()[0].status,'deleted');
  assert.throws(() => store.editLine('运营',id,4,'整理20份记录',true));
});
