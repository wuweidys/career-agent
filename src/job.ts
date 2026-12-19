import { EvidenceStore } from './store.ts';

import { runTask } from './tasks.ts';
import type { Model } from './tasks.ts';
import { selectEvidence } from './evidence-context.ts';
import { denialFact, evidenceSupports } from './evidence-guard.ts';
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
  if (typeof value !== 'string' || !value.trim()) throw new Error('模型输出无法定位到输入原文（依据为空）');
  const span = locateText(value.trim(), source);
  if (!span) throw new Error(`模型输出的依据无法在原文定位。模型返回：「${String(value).slice(0, 160)}」；请重试或换用遵循逐字摘录的模型。`);
  return source.slice(span.start, span.end);
}

function fallbackQuestion(target: Requirement) {
  const label = target.text.length > 60 ? target.text.slice(0, 60) + '…' : target.text;
  return `关于「${label}」，你本人实际做过什么？请说明具体场景和你负责的部分；如果没做过，可以选择“没有做过”。`;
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
      const cited = list(row.cards, 8).map(id => {
        if (typeof id !== 'number' || !evidence.some(item => item.id === id)) {
          throw new Error('匹配只能引用当前已确认的证据');
        }
        return id;
      });
      const supported = state === 'direct' || state === 'transferable';
      if (supported !== Boolean(cited.length)) throw new Error('匹配状态与证据引用不一致');
      // 硬条件（学历、年限等）不能由“可迁移”成立：模型误判时不再整次重算报 400 回滚确认，改为按不支持处理。
      const overreach = requirement.kind === 'eligibility' && state === 'transferable';
      // 程序侧监管：每条引用都要能在证据原文里找到与要求相关的依据，且否定性自述不能当作正向能力证据；
      // 找不到依据就降级为“待挖掘”，不把无关、否定的事实当成结论（例如只确认过一条 SQL 取数，却用它支撑“本科/3 年经验”）。
      const kept = supported && !overreach
        ? cited.filter(id => {
            const fact = evidence.find(item => item.id === id)!.text;
            return !denialFact(fact) && evidenceSupports(requirement, fact);
          })
        : [];
      let finalState: MatchState = overreach ? 'needs_exploration' : state;
      if (!overreach && supported && !kept.length) finalState = 'needs_exploration';
      if (finalState !== 'direct' && finalState !== 'transferable') {
        if (this.denied.has(requirement.id)) return {requirement, state: 'confirmed_gap' as const, cards: []};
        if (this.skipped.has(requirement.id)) return {requirement, state: 'unknown' as const, cards: []};
      }
      return {requirement, state: finalState, cards: kept};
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
    const allowedActions = [...(available.length ? ['ASK'] : []), ...(answer ? ['EXTRACT'] : []), 'STOP'];
    const context = {
      allowedActions, allowedTargets: available, asked: [...this.asked], previousTarget: active,
      previousQuestion: this.question?.text ?? null, latestAnswer: answer, rawExperience: this.experience,
      confirmed, remainingQuestions: 5 - this.totalQuestions,
    };
    let previousError: string | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = object(await runTask(this.model,'decide', { ...context, previousError }));
      if (result.action === 'STOP') { if (!available.some(row => row.id !== active)) return {action: 'STOP'}; break; }
      if (result.action === 'EXTRACT') {
        if (!answer) {
          previousError = '本轮 latestAnswer 为 null，不允许 EXTRACT，只能 ASK 或 STOP';
          continue;
        }
        try {
          const excerpts = result.excerpts === undefined
            ? [sourceText(result.excerpt, answer) && answer]
            : list(result.excerpts, 16).map(value => sourceText(value, answer));
          if (!excerpts.length) throw new Error('没有可确认的候选事实');
          return {action: 'EXTRACT', excerpts};
        } catch (error) {
          previousError = `EXTRACT 的 excerpts 必须逐字来自 latestAnswer 原文（${error instanceof Error ? error.message : '无法定位'}），请改正，或改用 ASK / STOP`;
          continue;
        }
      }
      if (result.action === 'ASK') {
        const target = available.find(row => row.id === result.target);
        if (target && typeof result.question === 'string' && result.question.trim()
          && result.question.length <= 180 && result.question !== this.question?.text) {
           // 只规范模型问题中夹在中文动词前的副词。保留工具名、原始回答与证据。
          const question = result.question.replace(/([\p{Script=Han}])\s*\bpersonally\b\s*(?=[\p{Script=Han}])/giu, '$1亲自');
          if (question === this.question?.text) {
            previousError = '请勿重复上一问';
            continue;
          }
          return {action: 'ASK', target: target.id, question};
        }
        previousError = 'ASK 的 target 必须是 allowedTargets 中的编号，question 为 1–180 字且不能重复上一问；请改正或输出 STOP';
        continue;
      }
      previousError = '只能使用 allowedActions 中的动作；请改正后重新输出';
    }
    // 模型连续两次不遵守允许动作：由程序兜底继续访谈，不把整轮操作以 400 阻断。
    const fallback = available.find(row => row.id !== active) ?? available[0];
    if (!fallback) return {action: 'STOP'};
    return {action: 'ASK', target: fallback.id, question: fallbackQuestion(fallback)};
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
    const active = this.requirements.find(item => item.id === this.question?.target);
    if (active && /^(?:有|是|是的|有的|没有|没有的|没有考过|没有拿到|会|不会|做过|没做过)[。！!\s]*$/u.test(text.trim())) {
      const certificate = /专四|专八|TEM[ -]?[48]/iu.test(active.text + this.question.text);
      if (certificate && /^(?:有|是)/u.test(text.trim()) && this.totalQuestions < 5 && (this.asked.get(active.id) ?? 0) < 2) {
        this.show({action:'ASK', target:active.id, question:'请写明你取得的是英语专业四级、八级，还是其他证书。'});
      } else if (/^(?:没有|不会|没做过)/u.test(text.trim())) {
        await this.dismiss('deny');
      } else if (this.totalQuestions < 5 && (this.asked.get(active.id) ?? 0) < 2) {
        this.show({action:'ASK', target:active.id, question:'能补充具体的名称，或说明你本人做过什么吗？'});
      } else {
        await this.dismiss('skip');
      }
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
    let ids = new Set(ranked.flatMap(row => row.cards));
    // 任务类要求没有引用时先退到全部要求的引用，再退到全部已确认事实：
    // 已确认证据存在时，简历要点入口不应报“没有可用的已确认事实”。
    if (!ids.size) ids = new Set(this.matches.flatMap(row => row.cards));
    const facts = this.store.list().filter(card => card.status === 'confirmed');
    if (!ids.size) ids = new Set(facts.map(card => card.id));
    return [...ids].flatMap(id => {
      const card = facts.find(card => card.id === id);
      return card ? [{text: card.fact, evidenceId: card.evidence_id, version: card.version}] : [];
    });
  }
}
