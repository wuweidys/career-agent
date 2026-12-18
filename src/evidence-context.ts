type Fact = {id:number; text:string; version:number};

function terms(text: string) {
  const tokens = new Set<string>();
  for (const word of text.toLowerCase().match(/[a-z0-9]+|[\p{Script=Han}]+/gu) ?? []) {
    if (/^[a-z0-9]/.test(word)) tokens.add(word);
    else for (let i = 1; i < word.length; i++) tokens.add(word.slice(i-1,i+1));
  }
  return tokens;
}

// 每项要求独立选取，避免一个长职责把其他职责的证据挤出上下文。
export function selectEvidence(facts: Fact[], topics: string[], task: 'match'|'decide') {
  const indexed = facts.map(fact => ({fact, tokens:terms(fact.text)}));
  const selected = new Map<number,Fact>();
  for (const topic of topics) {
    const query = [...terms(topic)];
    const perTopic = indexed.map(({fact,tokens}) => ({
      fact, score:query.filter(term => tokens.has(term)).length,
    })).filter(row => row.score > 0)
      .sort((a,b) => b.score - a.score || b.fact.id - a.fact.id)
      .slice(0, task === 'match' ? 4 : 2);
    for (const {fact} of perTopic) selected.set(fact.id,fact);
  }
  // 小档案零命中时仅匹配环节扩大范围，让模型有机会识别不同措辞的可迁移事实。
  if (task === 'match' && !selected.size && facts.length <= 4) return facts;
  return [...selected.values()];
}
