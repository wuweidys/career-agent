import { contracts, systemInstruction, checkOutput } from '../../src/tasks.ts';
const jd = `通达信｜产品经理
地点：武汉
行业：金融软件
岗位职责
调研业务需求与竞品，完成产品功能设计；协调团队推进版本迭代，关注用户活跃和市场表现；跟踪行业趋势并提出改进方案。
任职要求
本科及以上，3年互联网产品相关经验；具备产品分析、市场洞察、逻辑判断、项目管理和跨部门协作能力；主动学习并推动执行。`;
const messages=[{role:'system',content:`${systemInstruction}\n${contracts.analyze.prompt}`},{role:'user',content:JSON.stringify({jd})}];
for (const model of ['gemma4:31b','gpt-oss:20b']) {
  const t=Date.now();
  try {
    const r=await fetch('https://api.llm7.io/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer unlike-any-other'},body:JSON.stringify({model,messages,max_tokens:1800,temperature:0.2,response_format:{type:'json_object'}}),signal:AbortSignal.timeout(120000)});
    const j=await r.json(); const c=j.choices?.[0]?.message?.content??'';
    console.log('==',model,r.status,(Date.now()-t)+'ms','finish',j.choices?.[0]?.finish_reason,'usage',JSON.stringify(j.usage));
    console.log(c.slice(0,500));
    try{const o=JSON.parse(c);checkOutput('analyze',o);console.log('CONTRACT_OK');}catch(e){console.log('CONTRACT_FAIL',e.message);}
  } catch(e){ console.log('==',model,'ERR',e.message); }
}
