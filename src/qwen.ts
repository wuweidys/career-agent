import { DatabaseSync } from 'node:sqlite';
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { contracts, systemInstruction, systemVersion, checkInput, checkOutput } from './tasks.ts';
import type { Model } from './tasks.ts';

// 默认对接百炼 qwen-plus；可用环境变量切换到任意 OpenAI 兼容网关（如本机 llama-server）做验证。
const customBase = process.env.CAREER_AGENT_API_BASE?.trim().replace(/\/+$/, '');
const model = process.env.CAREER_AGENT_MODEL?.trim() || 'qwen-plus-2025-12-01';
const endpoint = customBase ? `${customBase}/chat/completions` : 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions';
const dashscopeExtras = !customBase && process.env.CAREER_AGENT_JSON_MODE !== 'off';
const timeoutMs = Number(process.env.CAREER_AGENT_TIMEOUT_MS) || 30_000;
const logFile = process.env.CAREER_AGENT_LOG_FILE?.trim();
const logCall = (row: Record<string, unknown>) => {
  if (!logFile) return;
  try { mkdirSync(dirname(logFile), { recursive: true }); appendFileSync(logFile, JSON.stringify({ ts: new Date().toISOString(), model, ...row }) + '\n'); } catch { /* 日志失败不影响主流程 */ }
};
const outputLimit = 1800;
// 每单位为一千万分之一元，避免浮点累计。输入 0.8 元/百万，输出 2 元/百万。
const yuan = 10_000_000;
const cost = (input: number, output: number) => input * 8 + output * 20;
export function qwenModel(key: string, ledger: DatabaseSync, send: typeof fetch = fetch): Model {
  if (!key.trim()) throw new Error('没有配置 DASHSCOPE_API_KEY');
  ledger.exec(`PRAGMA busy_timeout=4000;
    CREATE TABLE IF NOT EXISTS model_usage(
      id INTEGER PRIMARY KEY, timestamp TEXT NOT NULL, task TEXT NOT NULL,
      model TEXT NOT NULL, status TEXT NOT NULL, units INTEGER NOT NULL,
      input_tokens INTEGER, output_tokens INTEGER, elapsed_ms INTEGER
    )`);
  const columns = ledger.prepare('PRAGMA table_info(model_usage)').all();
  for (const field of ['system_version','task_version']) {
    if (!columns.some(c => c.name === field)) ledger.exec('ALTER TABLE model_usage ADD COLUMN ' + field + ' TEXT');
  }
  return async (task, context) => {
    checkInput(task, context);
    const messages = [
      {role:'system', content:`${systemInstruction}\n${contracts[task].prompt}`},
      {role:'user', content:JSON.stringify(context)},
    ];
    const inputBound = Buffer.byteLength(JSON.stringify(messages), 'utf8') + 2048;
    if (inputBound > 32000) throw new Error('本轮材料超出模型实验输入限制');
    const reserved = cost(inputBound, outputLimit);
    const entry = ledger.prepare(`INSERT INTO model_usage (timestamp,task,model,status,units,system_version,task_version)
      SELECT ?,?,?,'reserved',?,?,? WHERE
      (SELECT COALESCE(SUM(units),0) FROM model_usage) + ? <= ?`)
      .run(new Date().toISOString(), task, model, reserved, systemVersion, contracts[task].version, reserved, 5 * yuan);
    if (!entry.changes) throw new Error('首轮实验已达到 5 元预算估算上限');
    const started = Date.now();
    let settled = false;
    try {
      const response = await send(endpoint, {
        method:'POST', redirect:'error',
        headers:{Authorization:`Bearer ${key}`, 'Content-Type':'application/json'},
        body:JSON.stringify({model, messages, max_tokens:outputLimit, temperature:0.2,
          ...(dashscopeExtras ? {enable_thinking:false, enable_search:false, response_format:{type:'json_object'}} : {})}),
        signal:AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        const detail = (await response.text().catch(() => '')).trim();
        const safe = detail.length > 300 ? detail.slice(0, 300) + '…' : detail;
        throw new Error(`模型服务请求未成功（HTTP ${response.status}）${safe ? '：' + safe : ''}`);
      }
      const result = await response.json();
      const input = result.usage?.prompt_tokens;
      const output = result.usage?.completion_tokens;
      if (Number.isSafeInteger(input) && input >= 0 && Number.isSafeInteger(output) && output >= 0) {
        ledger.prepare(`UPDATE model_usage SET model=?,status='received',units=?,input_tokens=?,
          output_tokens=?,elapsed_ms=? WHERE id=?`).run(
          typeof result.model === 'string' ? result.model : model, cost(input, output),
          input, output, Date.now() - started, entry.lastInsertRowid);
        settled = true;
      }
      const choice = result.choices?.[0];
      logCall({ task, status:'response', elapsed_ms: Date.now() - started, usage: result.usage ?? null,
        context, content: choice?.message?.content ?? null, finish_reason: choice?.finish_reason ?? null });
      if (choice?.finish_reason !== 'stop' || typeof choice?.message?.content !== 'string') {
        throw new Error('模型输出不完整，请重试');
      }
      const outputObject: unknown = JSON.parse(choice.message.content);
      checkOutput(task, outputObject);
      if (!settled) ledger.prepare(`UPDATE model_usage SET status='usage_missing',elapsed_ms=? WHERE id=?`)
        .run(Date.now() - started, entry.lastInsertRowid);
      return outputObject;
    } catch (error) {
      ledger.prepare(`UPDATE model_usage SET status=?,elapsed_ms=? WHERE id=?`)
        .run(settled ? 'invalid_output' : 'failed_reserved', Date.now() - started, entry.lastInsertRowid);
      logCall({ task, status:'error', elapsed_ms: Date.now() - started, error: error instanceof Error ? error.message : String(error) });
      if (error instanceof SyntaxError) throw new Error('模型返回的 JSON 无法解析');
      if (error instanceof TypeError) throw new Error('无法连接模型服务，请检查网络后重试');
      throw error;
    }
  };
}
