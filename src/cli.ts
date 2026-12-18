import { createInterface } from 'node:readline';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { EvidenceStore, openDatabase } from './store.ts';
import { extractMessage } from './extract.ts';

const help = `每次输入一行。卡号和版本请使用屏幕显示的值，例如 1@1。
  新增 一条完整的事实原话
  确认 卡号@版本          拒绝 卡号@版本
  更正 原卡号 新的完整表述
  草稿 已确认卡号         撤回 已确认卡号
  查看                   重试 消息号
  跳过                   帮助                   退出`;
const args = process.argv.slice(2);
if (args.length > 1 || (args.length && !['--save', '--help'].includes(args[0]))) {
  console.error('用法：node src/cli.ts [--save | --help]');
  process.exit(2);
}
if (args.includes('--help')) {
  console.log(help + '\n默认会话仅在内存中。--save 表示同意将输入、候选、草稿和历史版本写入本机个人练习库。');
  process.exit(0);
}
let path = ':memory:';
if (args.includes('--save')) {
  const dir = new URL('../data/', import.meta.url);
  mkdirSync(dir, { recursive: true });
  path = fileURLToPath(new URL('practice.sqlite', dir));
}
const db = openDatabase(path);
const store = new EvidenceStore(db, {user: 'local-practice', session: 'local-notebook'});
const labels: Record<string,string> = {
  pending: '待确认', confirmed: '已确认', rejected: '已拒绝', superseded: '已被新版替代', deleted: '已撤回',
};
function display(row: ReturnType<EvidenceStore['card']>) {
  console.log(`卡 ${row.id}@${row.version} [${labels[row.status]}] 证据 E${row.evidence_id}：${row.fact}`);
}
function number(input: string) {
  if (!/^[1-9]\d*$/.test(input) || !Number.isSafeInteger(Number(input))) throw new Error('请输入屏幕上的正整数编号');
  return Number(input);
}
async function extract(id: number) {
  try {
    display(await extractMessage(store, id));
  } catch (error) {
    console.log(`原始输入已保留，可输入“重试 ${id}”。`);
    throw error;
  }
}
async function run(line: string) {
  const [cmd, ...words] = line.trim().split(/\s+/u);
  const rest = line.trim().slice(cmd.length).trim();
  switch (cmd) {
    case '新增':
      return extract(store.record(rest));
    case '更正': {
      const base = number(words[0]);
      return extract(store.record(rest.slice(words[0].length).trim(), base));
    }
    case '确认':
    case '拒绝': {
      const match = /^(\d+)@(\d+)$/.exec(rest);
      if (!match) throw new Error('请指定卡号@版本');
      return display(store.decide(number(match[1]), number(match[2]), cmd === '确认' ? 'confirm' : 'reject'));
    }
    case '重试': return extract(number(rest));
    case '草稿':
      console.log(`已建本地引用草稿 #${store.draft(number(rest))}，输入“查看”可检查引用。`);
      return;
    case '撤回':
      store.withdraw(number(rest));
      console.log('已撤回引用，相关草稿待复核。');
      return;
    case '查看': {
      const rows = store.list();
      rows.forEach(display);
      console.log(`可引用的已确认事实：${rows.filter(row => row.status === 'confirmed').length} 条`);
      for (const d of store.drafts()) {
        console.log(`草稿 #${d.id} [${d.needs_review ? '待复核' : '引用有效'}] E${d.evidence_id}@${d.version}：${d.text}`);
      }
      return;
    }
    case '跳过': console.log('已跳过，证据未变动。'); return;
    case '帮助': console.log(help); return;
    case '': return;
    default: throw new Error('未知命令，输入“帮助”查看用法');
  }
}

console.log('Career Agent｜阶段 1 · 离线模拟（无模型调用）');
console.log(path === ':memory:' ? '访客模式：退出后清除本次练习。' : `本机单人练习库：${path}`);
console.log(help);
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
try {
  if (process.stdin.isTTY) process.stdout.write('> ');
  for await (const line of input) {
    if (line.trim() === '退出') break;
    try { await run(line); }
    catch (error) { console.log(`未完成：${error instanceof Error ? error.message : String(error)}`); }
    if (process.stdin.isTTY) process.stdout.write('> ');
  }
} finally {
  input.close();
  db.close();
}
