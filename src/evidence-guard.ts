// 程序侧的证据—要求对应监管与改写忠实度检查（纯文本规则，不调用模型）。
// 原则：模型输出无法在文字上核对时，宁可把判断降级为“待挖掘”，或保留原要点，
// 也不把无关证据、无证据的效果结论写进匹配报告和简历。

// 这些是几乎不含岗位信息的通用词，不算“能支撑要求”的依据。
const GENERIC = new Set([
  '负责','参与','使用','进行','完成','协助','配合','相关','工作','经验','能力','具备',
  '熟悉','掌握','良好','优先','以及','能够','以上','至少','或者','需要','要求','岗位',
  '职责','任职','我们','你的','其他','一定','有效','相关','支持','推动','跟进','处理',
  '日常','各类','一些','通过','根据','并且','同时','可以','具有','拥有','善于','熟练',
]);

const NUMBER = /\d+(?:\.\d+)?%?/g;

export function numbersIn(text: string) {
  return text.replace(/(?<=\d),(?=\d{3}\b)/g, '').match(NUMBER) ?? [];
}

export function terms(text: string) {
  const lowered = text.toLowerCase();
  const result = new Set<string>();
  for (const word of lowered.match(/[a-z][a-z0-9+#.]*/g) ?? []) {
    if (word.length >= 2) result.add(word);
  }
  for (const number of numbersIn(lowered)) result.add(number);
  for (const run of lowered.match(/\p{Script=Han}+/gu) ?? []) {
    for (let i = 0; i < run.length - 1; i++) {
      const pair = run.slice(i, i + 2);
      if (!GENERIC.has(pair)) result.add(pair);
    }
  }
  return result;
}

// 少量通用同义表达：避免“公众号写作”与“新媒体”这类明显相关、字面却不重合的引用被误降级。
const RELATED = [
  /新媒体|公众号|推文|社交平台|短视频|内容平台/,
  /数据工具|sql|excel|python|tableau|power bi|spss/,
];

const DEGREE = /本科|学士|硕士|博士|研究生|大专|专科|学历/;

// 否定性自述（如“没有写过 SQL，也不会 Python，没直接查过数据库”）：可留在职业档案里说明自己不会什么，
// 但不能被当成“已有·直接/可迁移”的正向能力证据引用。按分句（顿号列举不拆句）统计，否定句占一半及以上即视为否定性事实。
const NEGATION = /(?:没有|没|不会|未能|未|从未|不曾|不懂|不熟悉|不具备|缺乏|不归|不属于|不负责)/;
export function denialFact(fact: string) {
  const clauses = fact.split(/[，。；,.;:：!?！？\n]/).map(item => item.trim()).filter(item => item.length >= 2);
  if (!clauses.length) return false;
  const negated = clauses.filter(item => NEGATION.test(item)).length;
  return negated >= 1 && negated * 2 >= clauses.length;
}

function eligibilityAnchorsSatisfied(requirement: string, fact: string) {
  if (DEGREE.test(requirement) && !DEGREE.test(fact)) return false;
  if (/\d+\s*年/.test(requirement) && !/年|(?:19|20)\d{2}/.test(fact)) return false;
  return true;
}

// 引用的事实里必须能看出与要求相关的词；硬条件（学历/年限）还必须有对应的事实锚点。
export function evidenceSupports(requirement: { text: string; kind: 'task' | 'eligibility' }, fact: string) {
  if (requirement.kind === 'eligibility' && !eligibilityAnchorsSatisfied(requirement.text, fact)) return false;
  const required = terms(requirement.text);
  const provided = terms(fact);
  for (const term of required) if (provided.has(term)) return true;
  return RELATED.some(group => group.test(requirement.text.toLowerCase()) && group.test(fact.toLowerCase()));
}

// 改写常常顺手加上“提升专业性 / 传播效果 / 优化”等来源没有的效果判断；出现时整条改写不采用。
const CLAIM_WORDS = [
  '提升','提高','增强','优化','改善','降低','减少','增加','增长','显著','大幅','有效',
  '专业性','传播效果','影响力','转化率','满意度','节省','实现','确保','保证','推动',
  '助力','赋能','促进','强化','丰富','完善',
];

export function rewriteProblems(source: string, rewrite: string): string[] {
  const problems: string[] = [];
  if (!rewrite.trim()) problems.push('改写为空');
  const sourceNumbers = new Set(numbersIn(source));
  const rewriteNumbers = new Set(numbersIn(rewrite));
  for (const number of rewriteNumbers) {
    if (!sourceNumbers.has(number)) problems.push(`新增数字 ${number}`);
  }
  for (const number of sourceNumbers) {
    if (!rewriteNumbers.has(number)) problems.push(`遗漏数字 ${number}`);
  }
  const normalizedSource = source.replace(/\s+/g, '');
  for (const word of CLAIM_WORDS) {
    if (rewrite.includes(word) && !normalizedSource.includes(word)) problems.push(`新增结论「${word}」`);
  }
  return problems;
}
