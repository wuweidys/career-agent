import { contracts, systemInstruction, checkOutput } from '../../src/tasks.ts';
const jd=`通达信｜产品经理
地点：武汉
行业：金融软件
岗位职责
调研业务需求与竞品，完成产品功能设计；协调团队推进版本迭代，关注用户活跃和市场表现；跟踪行业趋势并提出改进方案。
任职要求
本科及以上，3年互联网产品相关经验；具备产品分析、市场洞察、逻辑判断、项目管理和跨部门协作能力；主动学习并推动执行。`;
const messages=[{role:'system',content:`${systemInstruction}\n${contracts.analyze.prompt}`},{role:'user',content:JSON.stringify({jd})}];
const t=Date.now();
const r=await fetch('http://127.0.0.1:8081/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer local'},body:JSON.stringify({model:'qwen3-4b-instruct-2507',messages,max_tokens:1800,temperature:0.2,response_format:{type:'json_object'}}),signal:AbortSignal.timeout(180000)});
const j=await r.json();console.log('status',r.status,'ms',Date.now()-t,'usage',JSON.stringify(j.usage));
const content=j.choices?.[0]?.message?.content??'';console.log(content.slice(0,1500));
try{const o=JSON.parse(content);checkOutput('analyze',o);console.log('CONTRACT_OK');console.log(JSON.stringify(o));}catch(e){console.log('CONTRACT_FAIL',e.message)}
