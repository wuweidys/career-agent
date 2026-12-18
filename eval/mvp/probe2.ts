import { contracts, systemInstruction } from '../../src/tasks.ts';
import { readFileSync } from 'node:fs';
const jd = readFileSync('C:/Users/oyf/Desktop/ai产品学习/Career Agent/../../../AppData/Local/Temp/ctd/job_descriptions/J01.txt','utf8');
const TEST='C:/Users/oyf/AppData/Local/Temp/ctd/job_descriptions/J01.txt';
const jdText = `通达信｜产品经理
地点：武汉
行业：金融软件
岗位职责
调研业务需求与竞品，完成产品功能设计；协调团队推进版本迭代，关注用户活跃和市场表现；跟踪行业趋势并提出改进方案。
任职要求
本科及以上，3年互联网产品相关经验；具备产品分析、市场洞察、逻辑判断、项目管理和跨部门协作能力；主动学习并推动执行。`;
const messages=[{role:'system',content:`${systemInstruction}\n${contracts.analyze.prompt}`},{role:'user',content:JSON.stringify({jd:jdText})}];
for(const model of ['gpt-oss:20b','gemma4:31b']){
 const t=Date.now();
 try{const r=await fetch('https://api.llm7.io/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer unlike-any-other'},body:JSON.stringify({model,messages,max_tokens:1800,temperature:0.2,response_format:{type:'json_object'}}),signal:AbortSignal.timeout(90000)});
 const x=await r.text();console.log('==',model,r.status,Date.now()-t+'ms');console.log(x.slice(0,1500));}catch(e){console.log('==',model,'ERR',e.message)}
}
