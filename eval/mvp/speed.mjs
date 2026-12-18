const targets=[
 {n:'llm7-gemma',url:'https://api.llm7.io/v1/chat/completions',h:{Authorization:'Bearer unlike-any-other'},m:'gemma4:31b'},
 {n:'llm7-gptoss',url:'https://api.llm7.io/v1/chat/completions',h:{Authorization:'Bearer unlike-any-other'},m:'gpt-oss:20b'},
 {n:'poll',url:'https://text.pollinations.ai/openai',h:{},m:'openai-fast'},
 {n:'local',url:'http://127.0.0.1:8081/v1/chat/completions',h:{},m:'qwen3-4b-instruct-2507'},
];
await Promise.all(targets.map(async t=>{const s=Date.now();try{const r=await fetch(t.url,{method:'POST',headers:{'Content-Type':'application/json',...t.h},body:JSON.stringify({model:t.m,messages:[{role:'user',content:'只返回JSON：{"ok":true,"msg":"你好"}'}],max_tokens:50,temperature:0.2}),signal:AbortSignal.timeout(40000)});const x=await r.text();console.log(t.n,r.status,((Date.now()-s)/1000).toFixed(1)+'s',x.replace(/\s+/g,' ').slice(0,140));}catch(e){console.log(t.n,'ERR',e.message)}}));
