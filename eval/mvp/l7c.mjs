for(const model of ['glm-5.3-flash','Qwen3.8-Flash','deepseek-v4.1-flash','gemma4:31b']){
 const s=Date.now();try{const r=await fetch('https://api.llm7.io/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer unlike-any-other'},body:JSON.stringify({model,messages:[{role:'user',content:'只回复JSON {"ok":true}'}],max_tokens:60}),signal:AbortSignal.timeout(40000)});const x=await r.text();console.log('==',model,r.status,Date.now()-s+'ms',x.slice(0,240).replace(/\n/g,' '));}catch(e){console.log('==',model,'ERR',e.message)}
}
