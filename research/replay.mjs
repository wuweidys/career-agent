import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
import {writeFileSync} from 'node:fs';
const port=process.argv.includes('--real')?15679:15680,origin='http://127.0.0.1:'+port;
const real=process.argv.includes('--real');
const server=spawn(process.execPath,['research/start.mjs',...(real?['--real']:[])],{stdio:'inherit',env:{...process.env,STUDY_CONSENT:'yes',STUDY_SYNTHETIC:'1',CAREER_AGENT_PORT:String(port),CAREER_AGENT_REAL:'0',CAREER_AGENT_ORIGIN:origin,CAREER_AGENT_MODEL:'qwen3-4b-instruct-2507',CAREER_AGENT_API_BASE:'http://127.0.0.1:18082/v1',DASHSCOPE_API_KEY:'local',CAREER_AGENT_TIMEOUT_MS:'240000'}});
let cookie='',steps=[];
async function visit(path,data){
 const start=Date.now(),r=await fetch(origin+path,{headers:{origin,cookie},method:data?'POST':'GET',body:data?new URLSearchParams(data):undefined,redirect:'manual'});
 cookie=r.headers.get('set-cookie')?.split(';')[0]||cookie;
 const html=await r.text();
 const row={path,status:r.status,ms:Date.now()-start};steps.push(row);console.log(row);
 if(r.status>=400)console.log(html.match(/操作未完成：.{0,140}/)?.[0]);
 assert.equal(r.status,data?303:200);return html;
}
function fields(html,action){
 const form=[...html.matchAll(/<form\b[^>]*action="([^"]+)"[^>]*>([\s\S]*?)<\/form>/g)].find(m=>m[1]===action);
 assert.ok(form,action);return Object.fromEntries([...form[2].matchAll(/<input[^>]*name="([^"]+)"[^>]*value="([^"]*)"/g)].filter(x=>!/(?:checkbox|radio)/i.test(x[0])).map(x=>[x[1],x[2]]));
}
try{
 await wait(1800);assert.equal(server.exitCode,null);await visit('/');await visit('/');
 await visit('/add',{fact:'我在课程小组作业中用 Excel 按年份整理了两家公司的营业收入数据。'});
 await visit('/confirm',fields(await visit('/profile'),'/confirm'));
 await visit('/job/start',{jd:'数据分析实习生。负责用 Excel 整理年度营收数据，需要掌握 SQL 查询。',experience:'课程小组作业涉及 SQL 查询，我的个人分工尚未说明。',consent:'on'});
 const job=await visit('/job');
 console.log('有引用',job.includes('E1@1'));
 await visit('/interview/ask',fields(job,'/interview/ask'));
 const next=await visit('/job');
 assert.ok(next.includes('已提问 1/5'));assert.doesNotMatch(next,/personally/i);console.log('提问计数',next.match(/已提问.{0,10}/)?.[0]);
 console.log(next.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>|<[^>]+>/g,' ').replace(/\s+/g,' ').slice(0,850))
 if(next.includes('action="/interview/answer"')){
 await visit('/interview/answer',{...fields(next,'/interview/answer'),fact:'我只用 Excel 核对了金额单位，没有用过 SQL。'});
 const result=await visit('/job');if(real)assert.ok(result.includes('我只用 Excel 核对了金额单位，没有用过 SQL。'));assert.ok(!result.includes('我汇总过结果。我只用'));console.log('候选确认入口',result.includes('/interview/confirm'));console.log(result.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>|<[^>]+>/g,' ').replace(/\s+/g,' ').slice(420,950));
 }
}finally{server.kill();writeFileSync('data/study/'+(real?'model':'mock')+'-steps.txt',JSON.stringify(steps))}




