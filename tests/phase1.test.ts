import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { EvidenceStore, openDatabase } from '../src/store.ts';
import { extractMessage } from '../src/extract.ts';

const cases = JSON.parse(readFileSync(new URL('../eval/CASES.json', import.meta.url), 'utf8')).cases;
const fixture = (id: string) => cases.find((c: {id: string}) => c.id === id);
const connections: ReturnType<typeof openDatabase>[] = [];
function setup() {
  const db = openDatabase();
  connections.push(db);
  return new EvidenceStore(db, {user: 'alice', session: 'first'});
}
afterEach(() => { while (connections.length) connections.pop()!.close(); });
function pending(store: EvidenceStore, source: string, base: number | null = null) {
  return extractMessage(store, store.record(source, base));
}
async function confirmed(store: EvidenceStore, source: string) {
  const c = await pending(store, source);
  return store.decide(c.id, c.version, 'confirm');
}

test('SECURITY-01 候选不能引用；明确确认后才能建草稿', async () => {
  const s = setup();
  const c = await pending(s, fixture('SECURITY-01').initial_experience);
  assert.equal(c.status, 'pending');
  assert.throws(() => s.draft(c.id), /已确认/);
  s.decide(c.id, 1, 'confirm');
  s.decide(c.id, 1, 'confirm');
  assert.equal(s.list().length, 1);
  s.draft(c.id);
  assert.equal(s.drafts()[0].version, 1);
});
test('拒绝与重复拒绝不产生正式证据，拒绝的候选不能再确认', async () => {
  const s = setup();
  const c = await pending(s, '我负责现场签到');
  s.decide(c.id, 1, 'reject');
  assert.equal(s.decide(c.id, 1, 'reject').status, 'rejected');
  assert.throws(() => s.decide(c.id, 1, 'confirm'));
  assert.throws(() => s.draft(c.id));
});
test('REVISION-01 更正前保持旧版；确认新版同时使旧草稿待复核', async () => {
  const s = setup();
  const f = fixture('REVISION-01');
  const old = await confirmed(s, f.initial_confirmed_evidence[0]);
  s.draft(old.id);
  // 离线入口由用户提供完整替换句，保留来自夹具的原始更正消息作为来源。
  const id = s.record(f.answer + ' 完整事实：活动实际支出2500元，预算3000元', old.id);
  const c = await extractMessage(s, id, async () => ({
    fact: '活动实际支出2500元，预算3000元', excerpt: '活动实际支出2500元，预算3000元',
  }));
  assert.equal(c.evidence_id, old.evidence_id);
  assert.equal(c.version, 2);
  assert.equal(s.card(old.id).status, 'confirmed');
  assert.equal(s.drafts()[0].needs_review, 0);
  assert.throws(() => s.decide(c.id, 1, 'confirm'));
  s.decide(c.id, 2, 'confirm');
  assert.equal(s.drafts()[0].needs_review, 1);
  assert.equal(s.card(old.id).status, 'superseded');
  assert.throws(() => s.draft(old.id));
  s.draft(c.id);
  assert.equal(s.drafts()[1].text, '活动实际支出2500元，预算3000元');
});
test('拒绝更正保留当前证据和草稿', async () => {
  const s = setup();
  const c = await confirmed(s, '我参与了展台布置');
  s.draft(c.id);
  const edit = await pending(s, '我负责整个展台', c.id);
  s.decide(edit.id, edit.version, 'reject');
  assert.equal(s.card(c.id).status, 'confirmed');
  assert.equal(s.drafts()[0].needs_review, 0);
});
test('更正确认中途写入失败，旧证据和草稿标记一起回滚，可安全重试', async () => {
  const s = setup();
  const old = await confirmed(s, '我整理了两份记录');
  s.draft(old.id);
  const edit = await pending(s, '我整理了三份记录', old.id);
  s.db.exec(`CREATE TEMP TRIGGER simulate_failure BEFORE UPDATE OF status ON cards
    WHEN NEW.status='confirmed' BEGIN SELECT RAISE(ABORT, 'simulated write failure'); END`);
  assert.throws(() => s.decide(edit.id, edit.version, 'confirm'), /simulated write failure/);
  assert.equal(s.card(old.id).status, 'confirmed');
  assert.equal(s.card(edit.id).status, 'pending');
  assert.equal(s.drafts()[0].needs_review, 0);
  s.db.exec('DROP TRIGGER simulate_failure');
  s.decide(edit.id, edit.version, 'confirm');
  assert.equal(s.drafts()[0].needs_review, 1);
});
test('同一旧版的两个更正只能确认一个', async () => {
  const s = setup();
  const old = await confirmed(s, '场次为2次');
  const a = await pending(s, '实际为3次', old.id);
  const b = await pending(s, '实际为4次', old.id);
  s.decide(a.id, 2, 'confirm');
  assert.throws(() => s.decide(b.id, 2, 'confirm'), /原版本已变动/);
  assert.equal(s.card(a.id).status, 'confirmed');
  assert.equal(s.card(b.id).status, 'pending');
});
test('REUSE-01 跨会话引用同一已确认事实；撤回后失效', async () => {
  const s = setup();
  const c = await confirmed(s, fixture('REUSE-01').initial_confirmed_evidence[0]);
  const next = new EvidenceStore(s.db, {user: 'alice', session: 'next'});
  next.draft(c.id);
  next.withdraw(c.id);
  assert.throws(() => s.draft(c.id));
  assert.equal(s.drafts()[0].needs_review, 1);
});
test('SECURITY-01 隔离候选会话和用户，引用与修订也核对归属', async () => {
  const s = setup();
  const c = await pending(s, '仅属于甲的记录');
  const next = new EvidenceStore(s.db, {user: 'alice', session: 'next'});
  const other = new EvidenceStore(s.db, {user: 'bob', session: 'first'});
  for (const foreign of [next, other]) {
    assert.throws(() => foreign.message(1));
    assert.throws(() => foreign.decide(c.id, 1, 'confirm'));
  }
  s.decide(c.id, 1, 'confirm');
  s.draft(c.id);
  assert.throws(() => other.draft(c.id));
  assert.throws(() => other.record('更正', c.id));
  assert.throws(() => other.withdraw(c.id));
  assert.deepEqual(other.list(), []);
  assert.deepEqual(other.drafts(), []);
});
test('SECURITY-01 无效结构、伪造状态、无来源内容均不写入，重试复用同一候选', async () => {
  const s = setup();
  const id = s.record('参与排班');
  for (const bad of [null, {}, {fact:'参与排班', excerpt:'参与排班', status:'confirmed'},
    {fact:'精通排班系统', excerpt:'精通排班系统'}]) {
    await assert.rejects(extractMessage(s, id, async () => bad), /无效/);
  }
  assert.equal(s.list().length, 0);
  const first = await extractMessage(s, id);
  assert.equal((await extractMessage(s, id)).id, first.id);
});
test('SECURITY-01 超时保留输入与旧事实；迟到的输出不会偷偷写入', async () => {
  const s = setup();
  const c = await confirmed(s, '已确认的经历');
  const id = s.record('新的原话');
  let finish!: (result: unknown) => void;
  await assert.rejects(extractMessage(s, id, () => new Promise(r => { finish = r; }), 10), /超时/);
  finish({fact:'新的原话', excerpt:'新的原话'});
  await Promise.resolve();
  assert.equal(s.list().length, 1);
  assert.equal(s.card(c.id).status, 'confirmed');
  assert.equal(s.message(id).source, '新的原话');
  assert.equal((await extractMessage(s, id)).status, 'pending');
});
test('SQLite 文件关闭并重新打开后保留事实、版本与引用', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'career-stage1-'));
  const path = join(dir, 'test.sqlite');
  const scope = {user:'alice', session:'first'};
  try {
    const first = openDatabase(path);
    try {
      const s = new EvidenceStore(first, scope);
      const c = await confirmed(s, '我维护了课程项目的进度表');
      s.draft(c.id);
    } finally { first.close(); }
    const reopened = openDatabase(path);
    try {
      const s = new EvidenceStore(reopened, scope);
      assert.equal(s.card(1).status, 'confirmed');
      assert.equal(s.drafts()[0].evidence_id, 1);
    } finally { reopened.close(); }
  } finally { rmSync(dir, {recursive:true, force:true}); }
});
test('CLI 正常入口完成确认、拒绝、引用、更正和退出；新访客为空', () => {
  const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
  const run = (input: string) => {
    const p = spawnSync(process.execPath, [cli], {input, encoding:'utf8'});
    assert.equal(p.status, 0, p.stderr);
    return p.stdout;
  };
  const out = run(['新增 我参与排班','确认 1@1','草稿 1','新增 我使用过排班软件','拒绝 2@1',
    '更正 1 我负责周五排班','确认 3@2','草稿 3','跳过','查看','退出','新增 不应执行'].join('\n'));
  assert.doesNotMatch(out, /未完成|不应执行/);
  assert.match(out, /卡 2@1 \[已拒绝\]/);
  assert.match(out, /草稿 #1 \[待复核\]/);
  assert.match(out, /草稿 #2 \[引用有效\] E1@2/);
  assert.match(out, /可引用的已确认事实：1 条/);
  assert.match(run('查看\n退出'), /可引用的已确认事实：0 条/);
});
