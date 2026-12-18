import { EvidenceStore } from './store.ts';

import { runTask } from './tasks.ts';
import type { Model } from './tasks.ts';
import { selectEvidence } from './evidence-context.ts';
export type { Model, Task } from './tasks.ts';
const states = ['direct', 'transferable', 'needs_exploration', 'unknown'] as const;
type MatchState = typeof states[number] | 'confirmed_gap';
type Requirement = { id: number; text: string; kind: 'task' | 'eligibility' };
type Match = { requirement: Requirement; state: MatchState; cards: number[] };
type Question = { target: number; text: string };
type Next = { action: 'ASK'; target: number; question: string }
  | { action: 'EXTRACT'; excerpts: string[] } | { action: 'STOP' };

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || !value || Array.isArray(value)) throw new Error('模型返回了无效对象');
  return value as Record<string, unknown>;
}

function list(value: unknown, limit: number) {
  if (!Array.isArray(value) || value.length > limit) throw new Error('模型返回了无效列表');
  return value as unknown[];
}

// 模型摘录时常把“；”写成“。”或增删空格；定位时容忍空白与标点差异，但仍返回原文中的连续片段。
const LOCATE_IGNORE = /[\s\u3000，。；、,.;:：！？!?"'“”‘’（）()【】\[\]《》<>—\-_·]/;
function locateText(value: string, source: string): { start: number; end: number } | null {
  const direct = source.indexOf(value);
  if (direct >= 0) return { start: direct, end: direct + value.length };
  let norm = '';
  const map: number[] = [];
  for (let i = 0; i < source.length; i++) {
    if (LOCATE_IGNORE.test(source[i])) continue;
    norm += source[i]; map.push(i);
  }
  let target = '';
  for (const ch of value) if (!LOCATE_IGNORE.test(ch)) target += ch;
  if (target.length < 2) return null;
  const at = norm.indexOf(target);
  if (at < 0) return null;
  // 收紧到原文中对应片段的起止字符，去掉首尾附带标点
  return { start: map[at], end: map[at + target.length - 1] + 1 };
}
function sourceText(value: unknown, source: string) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('模型输出无法定位到输入原文');
  const span = locateText(value.trim(), source);
  if (!span) throw new Error('模型输出无法定位到输入原文');
  return source.slice(span.start, span.end);
}

export async function exploreCareers(model: Model, experience: string) {
  if (!experience.trim() || experience.length > 1800) throw new Error('请输入一段经历，最多 1,800 字');
  const output = object(await runTask(model,'explore', {experience}));
  return list(output.directions, 5).map(value => {
    const row = object(value);
    if (typeof row.title !== 'string' || !row.title.trim() || row.title.length > 60
      || typeof row.focus !== 'string' || !row.focus.trim() || row.focus.length > 120) {
      throw new Error('职业方向格式无效');
    }
    return {title:row.title, focus:row.focus, basis:sourceText(row.basis, experience)};
  });
}

export class JobInterview {
  readonly sessionId = crypto.randomUUID();
  get questionToken() { return this.sessionId + '/' + this.totalQuestions; }
  requirements: Requirement[] = [];
  matches: Match[] = [];
  question: Question | null = null;
  pendingIds: number[] = [];
  get pending() { return this.pendingIds[0] ?? null; }
  stopped = false;
  asked = new Map<number, number>();
  skipped = new Set<number>();
  denied = new Set<number>();
  lastAnswer: string | null = null;
  matchCurrent = false;
  private totalQuestions = 0;

  readonly store: EvidenceStore;
  readonly model: Model;
  readonly jd: string;
  readonly experience: string;

  constructor(store: EvidenceStore, model: Model, jd: string, experience: string) {
    this.store = store;
    this.model = model;
    this.jd = jd;
    this.experience = experience;
  }

  private evidence() {
    return this.store.list().filter(card => card.status === 'confirmed')
      .map(card => ({ id: card.id, text: card.fact, version: card.version }));
  }

  async start() {
    if (!this.jd.trim() || !this.experience.trim() || this.jd.length > 2400 || this.experience.length > 1800) {
      throw new Error('请输入岗位描述（最多 2,400 字）和原始经历（最多 1,800 字）');
    }
    const result = object(await runTask(this.model,'analyze', { jd: this.jd }));
    const unique = new Set<string>();
    const requirements: Requirement[] = [];
    for (const value of list(result.requirements, 10)) {
      const row = object(value);
      const text = sourceText(row.text, this.jd);
      if (row.kind !== 'task' && row.kind !== 'eligibility') throw new Error('岗位要求分类无效');
      if (unique.has(text)) throw new Error('岗位要求重复');
      unique.add(text);
      requirements.push({ id: requirements.length + 1, text, kind: row.kind });
    }
    if (!requirements.length) throw new Error('没有识别到岗位要求，请补充具体职责');
    this.requirements = requirements;
    await this.refresh();
  }

  startDirection(focus: string) {
    const requirement: Requirement = {id:1, text:focus, kind:'task'};
    this.requirements = [requirement];
    this.matches = [{requirement, state:'needs_exploration', cards:[]}];
    this.matchCurrent = true;
  }

  async refresh() {
    if (!this.requirements.length) throw new Error('请先分析岗位');
    this.matchCurrent = false;
    const evidence = selectEvidence(this.evidence(),this.requirements.map(r => r.text),'match');
    const result = object(await runTask(this.model,'match', {
      requirements: this.requirements, confirmed: evidence, rawExperience: this.experience,
      denied: [...this.denied], skipped: [...this.skipped],
    }));
    const records = list(result.matches, this.requirements.length);
    if (records.length !== this.requirements.length) throw new Error('匹配结果未覆盖全部岗位要求');
    const used = new Set<number>();
    const matches = records.map(value => {
      const row = object(value);
      const requirement = this.requirements.find(item => item.id === row.target);
      if (!requirement || used.has(requirement.id)) throw new Error('匹配里的岗位要求编号无效或重复');
      used.add(requirement.id);
      const state = states.find(state => state === row.state);
      if (!state) throw new Error('匹配状态无效');
      const cards = list(row.cards, 8).map(id => {
        if (typeof id !== 'number' || !evidence.some(item => item.id === id)) {
          throw new Error('匹配只能引用当前已确认的证据');
        }
        return id;
      });
      const supported = state === 'direct' || state === 'transferable';
      if (supported !== Boolean(cards.length)) throw new Error('匹配状态与证据引用不一致');
      if (requirement.kind === 'eligibility' && state === 'transferable') throw new Error('硬条件不能由迁移经验满足');
      if (!supported && this.denied.has(requirement.id)) return {requirement, state: 'confirmed_gap' as const, cards: []};
      if (!supported && this.skipped.has(requirement.id)) return {requirement, state: 'unknown' as const, cards: []};
      return {requirement, state, cards};
    });
    this.matches = matches.sort((a, b) => a.requirement.id - b.requirement.id);
    this.matchCurrent = true;
  }

  private async decide(answer: string | null, active: number | null): Promise<Next> {
    const targets = this.matches.filter(({requirement, state}) =>
      state === 'needs_exploration' && !this.skipped.has(requirement.id)
      && !this.denied.has(requirement.id) && ((this.asked.get(requirement.id) ?? 0) === 0
        || (answer !== null && active === requirement.id && this.asked.get(requirement.id) === 1)))
      .map(row => row.requirement);
    const available = this.totalQuestions < 5 ? targets : [];
    if (!available.length && answer === null) return {action: 'STOP'};
    const topics = available.map(requirement => requirement.text);
    const previous = this.requirements.find(requirement => requirement.id === active);
    if (previous) topics.push(previous.text);
    if (this.question) topics.push(this.question.text);
    const confirmed = selectEvidence(this.evidence(), topics, 'decide');
    const result = object(await runTask(this.model,'decide', {
      allowedActions: [...(available.length ? ['ASK'] : []), ...(answer ? ['EXTRACT'] : []), 'STOP'],
      allowedTargets: available, asked: [...this.asked], previousTarget: active,
      previousQuestion: this.question?.text ?? null, latestAnswer: answer, rawExperience: this.experience, confirmed,
      remainingQuestions: 5 - this.totalQuestions,
    }));
    if (result.action === 'STOP') return {action: 'STOP'};
    if (result.action === 'EXTRACT' && answer) {
      const excerpts = result.excerpts === undefined
        ? [sourceText(result.excerpt, answer) && answer]
        : list(result.excerpts, 16).map(value => sourceText(value, answer));
      if (!excerpts.length) throw new Error('没有可确认的候选事实');
      return {action: 'EXTRACT', excerpts};
    }
    const target = available.find(row => row.id === result.target);
    if (result.action === 'ASK' && target && typeof result.question === 'string'
      && result.question.trim() && result.question.length <= 180
      && result.question !== this.question?.text) {
      return {action: 'ASK', target: target.id, question: result.question};
    }
    throw new Error('模型建议的操作超出了本轮允许的范围');
  }

  private show(next: Exclude<Next, {action:'EXTRACT'}>) {
    if (next.action === 'STOP') {
      this.stop();
      return;
    }
    this.question = {target: next.target, text: next.question};
    this.asked.set(next.target, (this.asked.get(next.target) ?? 0) + 1);
    this.totalQuestions++;
  }

  async ask() {
    if (!this.matchCurrent || this.question || this.pending !== null || this.stopped) {
      throw new Error('请先处理当前问题或证据候选');
    }
    const next = await this.decide(null, null);
    if (next.action !== 'EXTRACT') this.show(next);
  }

  async answer(text: string) {
    if (!this.question || this.stopped || !text.trim() || text.length > 900) {
      throw new Error('请回答当前问题，最多 900 字');
    }
    if (/^(?:停止|结束|不想继续(?:回答)?|直接给[^。]*结果)(?:[，,]\s*直接给[^。]*结果)?[。！!，,\s]*$/.test(text.trim())) {
      this.stop();
      return;
    }
    this.lastAnswer = text;
    const next = await this.decide(text, this.question.target);
    if (next.action === 'EXTRACT') {
      this.pendingIds = this.store.candidates(text,next.excerpts);
      this.question = null;
    } else {
      this.show(next);
    }
    this.lastAnswer = null;
  }

  stop() {
    this.stopped = true;
    this.question = null;
  }

  async dismiss(choice: 'skip' | 'deny') {
    if (!this.question) throw new Error('当前没有待回答的问题');
    (choice === 'deny' ? this.denied : this.skipped).add(this.question.target);
    this.question = null;
    await this.refresh();
  }

  async review(id: number, version: number, confirm: boolean) {
    if (!this.pendingIds.includes(id)) throw new Error('这张卡不是本轮的待确认候选');
    this.store.decide(id, version, confirm ? 'confirm' : 'reject');
    this.pendingIds = this.pendingIds.filter(candidate => candidate !== id);
    if (confirm) await this.refresh();
  }

  resume() {
    if (!this.matchCurrent) throw new Error('请先更新岗位匹配');
    const ranked = this.matches.filter(row => row.requirement.kind === 'task')
      .sort((a, b) => Number(b.state === 'direct') - Number(a.state === 'direct'));
    const ids = new Set(ranked.flatMap(row => row.cards));
    const facts = this.store.list().filter(card => card.status === 'confirmed');
    return [...ids].flatMap(id => {
      const card = facts.find(card => card.id === id);
      return card ? [{text: card.fact, evidenceId: card.evidence_id, version: card.version}] : [];
    });
  }
}
