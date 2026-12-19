import {observe} from './metrics.mjs';
if(process.env.STUDY_CONSENT!=='yes')throw Error('先告知测试者并获得同意，再设置 STUDY_CONSENT=yes');
if(process.argv.includes('--save'))throw Error('研究模式只使用临时会话');
process.env.CAREER_AGENT_HOST='127.0.0.1';
delete process.env.CAREER_AGENT_LOG_FILE;
observe((process.env.STUDY_SYNTHETIC==='1'?'synthetic-':'participant-')+(process.argv.includes('--real')||process.env.CAREER_AGENT_REAL==='1'?'model':'mock'));
await import('../src/web.ts');

