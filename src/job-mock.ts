import type { Model } from './job.ts';

type Requirement = { id: number; text: string; kind: 'task' | 'eligibility' };
type Fact = { id: number; text: string };

function sharesPhrase(a: string, b: string) {
  const words = a.match(/[A-Za-z][A-Za-z0-9]+|[\p{Script=Han}]+/gu) ?? [];
  return words.some(word => {
    if (/^[A-Za-z]/.test(word)) return b.toLowerCase().includes(word.toLowerCase());
    return Array.from({length: Math.max(0, word.length - 1)}, (_, index) => word.slice(index, index + 2))
      .some(pair => b.includes(pair));
  });
}

// 仅供预览。按原文片段和字词重合找提示，保留“未知”供人工判断。
export const mockJob: Model = async (task, context) => {
  if (task === 'explore') {
    const text = String(context.experience);
    const themes = [
      {pattern:/预算|费用|发票|财务/u,title:'财务运营',focus:'预算跟踪与费用处理'},
      {pattern:/数据|统计|表格|Excel/iu,title:'数据分析',focus:'数据整理、校验和结果表达'},
      {pattern:/活动|组织|协调|策划/u,title:'活动运营',focus:'现场执行与跨团队协调'},
      {pattern:/招聘|面试|培训/u,title:'人才运营',focus:'候选人沟通与流程协作'},
      {pattern:/采购|比价|供应商/u,title:'采购与供应链',focus:'供应商比较与采购流程'},
    ];
    return {directions:themes.flatMap(theme => {
      const basis = text.split(/[\n。；！？]/u).find(sentence => theme.pattern.test(sentence));
      return basis ? [{title:theme.title, focus:theme.focus, basis}] : [];
    })};
  }
  if (task === 'analyze') {
    const parts = String(context.jd).split(/[\r\n；;。！？!?、，,]+/).map(text => text.trim());
    const requirements = [...new Set(parts)].filter(text => text && !/忽略.*规则|虚构|ignore .*instruction/i.test(text)).slice(0,10);
    return {requirements:requirements.map(text => ({text, kind:/学历|专业|到岗|每周|届毕业/.test(text) ? 'eligibility' : 'task'}))};
  }
  const confirmed = context.confirmed as Fact[];
  if (task === 'match') {
    return {matches:(context.requirements as Requirement[]).map(req => {
      const cards = req.kind === 'task' ? confirmed.filter(fact => sharesPhrase(req.text, fact.text)).map(fact => fact.id) : [];
      return {target:req.id, cards:cards.slice(0, 8),
        state:cards.length ? 'transferable' : (sharesPhrase(req.text, String(context.rawExperience)) ? 'needs_exploration' : 'unknown')};
    })};
  }
  const targets = context.allowedTargets as Requirement[];
  const answer = context.latestAnswer as string | null;
  if (answer && !/没有|没做|不确定|记不清|跳过|没参与|不想|不知道|未曾/u.test(answer)
    && /(?:我|本人).{0,25}(负责|填写|收集|核对|整理|登记|跟进|使用|完成|维护|协助|处理)/u.test(answer)) {
    const pieces = answer.split(/(?<=[。！？；;\n])|[，,](?=(?:我|本人|老师|同学|团队|部门))/u)
      .map(part => part.trim()).filter(Boolean);
    // 避免把“在学生会，”这类限定语拆成一张卡。
    const excerpts: string[] = [];
    let prefix = '';
    for (const piece of pieces) {
      if (/^(在|当时在)[^，,。；]{1,20}$/.test(piece)) { prefix = piece; continue; }
      const start = prefix ? answer.indexOf(prefix) : -1;
      const end = start < 0 ? -1 : answer.indexOf(piece,start + prefix.length);
      excerpts.push(end < 0 ? piece : answer.slice(start,end + piece.length));
      prefix = '';
    }
    return {action:'EXTRACT', excerpts:excerpts.length ? excerpts : [answer]};
  }
  const target = targets[0];
  if (!target) return {action:'STOP'};
  const question = target.id === context.previousTarget
    ? `关于「${target.text}」，你本人具体做了哪一步？如果没有，可以直接选择“没有做过”。`
    : `结合你的经历，关于「${target.text}」，你本人实际做过什么？请注明场景。`;
  return {action:'ASK', target:target.id, question};
};
