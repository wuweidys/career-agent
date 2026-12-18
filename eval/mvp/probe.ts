import { contracts, systemInstruction } from '../../src/tasks.ts';
const jd = `通达信｜产品经理
地点：武汉
行业：金融软件
岗位职责
调研业务需求与竞品，完成产品功能设计；协调团队推进版本迭代，关注用户活跃和市场表现；跟踪行业趋势并提出改进方案。
任职要求
本科及以上，3年互联网产品相关经验；具备产品分析、市场洞察、逻辑判断、项目管理和跨部门协作能力；主动学习并推动执行。`;
const messages=[{role:'system',content:`${systemInstruction}\n${contracts.analyze.prompt}`},{role:'user',content:JSON.stringify({jd})}];
const t=Date.now();
const r=await fetch('https://text.pollinations.ai/openai',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model:'openai-fast',messages,max_tokens:1800,temperature:0.2}),signal:AbortSignal.timeout(120000)});
const txt=await r.text();
console.log('status',r.status,'ms',Date.now()-t);
console.log(txt.slice(0,1600));
