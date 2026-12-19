import { writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { channel } from 'node:diagnostics_channel';
import { randomUUID } from 'node:crypto';
const events = new Map(Object.entries({
  'GET /':'home', 'GET /explore':'explore_view', 'GET /job':'job_view',
  'POST /explore/run':'directions_ready','POST /explore/choose':'direction_selected',
  'POST /job/start':'job_started','POST /job/retry':'job_retry',
  'POST /interview/ask':'ask_processed','POST /interview/answer':'answer_processed',
  'POST /interview/deny':'denied','POST /interview/skip':'skipped',
  'POST /interview/reject':'candidate_rejected','POST /interview/confirm':'candidate_confirmed',
  'POST /resume/generate':'resume_generated'
}));
export function createCounter(){
  const seen = new Map();
  const totals = {};
  return {
    record(session,method,path,status){
      const key = events.get(method+' '+path);
      if(!key || !session || ![200,303,400,409,500].includes(status))return false;
      const success = method==='GET'?status===200:status===303;
      const label = success ? key : key+'_http_'+status;
      if(!seen.has(session)) seen.set(session,new Set());
      const steps = seen.get(session);
      const row = totals[label] ??= {events:0,sessions:0};
      row.events++;
      if(!steps.has(label)){row.sessions++;steps.add(label)}
      return true;
    },
    report(){return structuredClone(totals)}
  }
}
export function observe(mode){
  const tracker=createCounter();
  const folder=new URL('../data/study/',import.meta.url);
  mkdirSync(folder,{recursive:true});
  const id=randomUUID();
  const tmp=new URL(id+'.tmp',folder),file=new URL(id+'.json',folder);
  channel('http.server.response.finish').subscribe(({request:req,response:res})=>{
    try{
      const cookie=res.getHeader('set-cookie') || req.headers.cookie || '';
      const session=String(cookie).match(/(?:^|;\s*)ca_sid=([a-f0-9-]{36})(?:;|$)/)?.[1];
      if(!tracker.record(session,req.method,req.url,res.statusCode))return;
      writeFileSync(tmp,JSON.stringify({mode,counts:tracker.report()},null,2));
      renameSync(tmp,file);
    }catch{console.warn('本轮统计未保存，请检查 data/study 目录权限。')}
  });
}
