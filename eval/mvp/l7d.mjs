const r=await fetch('https://api.llm7.io/v1/models',{headers:{Authorization:'Bearer unlike-any-other'}});const j=await r.json();const ms=(j.data||[]).filter(m=>m.model_type==='chat' && m.tier!=='pro');
console.log(ms.map(m=>[m.id,m.tier,JSON.stringify(m.pricing||{}),m.context_window?.tokens,m.capabilities?.json_mode].join(' | ')).join('\n'));
