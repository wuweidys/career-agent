const jd=`通达信｜产品经理\n岗位职责\n调研业务需求与竞品，完成产品功能设计；协调团队推进版本迭代，关注用户活跃和市场表现；跟踪行业趋势并提出改进方案。\n任职要求\n本科及以上，3年互联网产品相关经验；具备产品分析、市场洞察、逻辑判断、项目管理和跨部门协作能力；主动学习并推动执行。`;
const p='你是职业证据助手。只返回JSON。提取最多十个岗位要求，按岗位任务重要性排序。text 必须逐字摘自 JD。硬性任职条件 kind 为 eligibility，职责及技能为 task。JSON: {"requirements":[{"text":"原文","kind":"task"}]}\n\nJD:/n'+jd;
const t=Date.now();
const r=await fetch('https://text.pollinations.ai/openai',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model:'openai-fast',messages:[{role:'user',content:p}],max_tokens:1200}),signal:AbortSignal.timeout(100000)});
const x=await r.text();console.log('status',r.status,Date.now()-t+'ms');console.log(x.slice(0,1500));
