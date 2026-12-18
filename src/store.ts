import { DatabaseSync } from 'node:sqlite';

type Scope = { user: string; session: string };
type Row = {
  id: number; evidence_id: number; version: number; status: string;
  fact: string; source: string; base: number | null; session: string;
};

export function openDatabase(path = ':memory:') {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 4000;
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY, user TEXT NOT NULL, session TEXT NOT NULL, source TEXT NOT NULL,
      base INTEGER REFERENCES cards(id)
    );
    CREATE TABLE IF NOT EXISTS cards (
      id INTEGER PRIMARY KEY, message_id INTEGER NOT NULL UNIQUE REFERENCES messages(id),
      evidence_id INTEGER NOT NULL, version INTEGER NOT NULL, fact TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending','confirmed','rejected','superseded','deleted'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_current ON cards(evidence_id) WHERE status='confirmed';
    CREATE TABLE IF NOT EXISTS drafts (
      id INTEGER PRIMARY KEY, user TEXT NOT NULL, text TEXT NOT NULL,
      card_id INTEGER NOT NULL REFERENCES cards(id), needs_review INTEGER NOT NULL DEFAULT 0
    );
    CREATE VIEW IF NOT EXISTS card_details AS
      SELECT c.*, m.user, m.session, m.source, m.base FROM cards c JOIN messages m ON m.id=c.message_id;
    CREATE TABLE IF NOT EXISTS answer_parts (
      card_id INTEGER PRIMARY KEY REFERENCES cards(id), answer_id INTEGER NOT NULL REFERENCES messages(id)
    );
    CREATE TABLE IF NOT EXISTS resume_lines (
      id INTEGER PRIMARY KEY, owner TEXT NOT NULL, job TEXT NOT NULL, card_id INTEGER NOT NULL REFERENCES cards(id),
      text TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1, reviewed INTEGER NOT NULL DEFAULT 1,
      UNIQUE(owner,job,card_id)
    );
  `);
  return db;
}

// user 和 session 由本地应用指定。提取器只能返回事实文本和原话。
export class EvidenceStore {
  db: DatabaseSync;
  scope: Scope;
  constructor(db: DatabaseSync, scope: Scope) {
    this.db = db;
    this.scope = scope;
  }

  private transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  card(id: number): Row {
    const row = this.db.prepare(`SELECT * FROM card_details WHERE id=? AND user=?
      AND (session=? OR status IN ('confirmed','superseded','deleted'))`).get(id, this.scope.user, this.scope.session);
    if (!row) throw new Error('找不到可访问的证据卡');
    return row as unknown as Row;
  }

  list(): Row[] {
    return this.db.prepare(`SELECT * FROM card_details WHERE user=?
      AND (session=? OR status IN ('confirmed','superseded','deleted')) ORDER BY id`)
      .all(this.scope.user, this.scope.session) as unknown as Row[];
  }

  record(source: string, base: number | null = null): number {
    if (!source.trim()) throw new Error('请提供完整的事实原话');
    if (base !== null && this.card(base).status !== 'confirmed') throw new Error('只能更正当前已确认版本');
    return Number(this.db.prepare('INSERT INTO messages(user,session,source,base) VALUES (?,?,?,?)')
      .run(this.scope.user, this.scope.session, source, base).lastInsertRowid);
  }

  message(id: number) {
    const row = this.db.prepare('SELECT source,base FROM messages WHERE id=? AND user=? AND session=?')
      .get(id, this.scope.user, this.scope.session);
    if (!row) throw new Error('找不到本会话的消息');
    return row as {source: string; base: number | null};
  }

  propose(messageId: number, output: unknown): Row {
    const {source, base} = this.message(messageId);
    if (!output || typeof output !== 'object' || Array.isArray(output)
        || Object.keys(output).length !== 2 || !('fact' in output) || !('excerpt' in output)
        || typeof output.fact !== 'string' || !output.fact.trim() || typeof output.excerpt !== 'string'
        || output.excerpt !== output.fact || !source.includes(output.excerpt)) {
      throw new Error('本地候选格式无效或无法定位用户原话');
    }
    const fact = output.fact;
    return this.transaction(() => {
      const existing = this.db.prepare('SELECT id FROM cards WHERE message_id=?').get(messageId);
      if (existing) return this.card(Number(existing.id));
      const previous = base === null ? null : this.card(base);
      if (previous && previous.status !== 'confirmed') throw new Error('原版本已变动，请重新查看');
      // 第一条来源消息的 ID 作为稳定的证据 ID；修订沿用该 ID。
      const result = this.db.prepare(`INSERT INTO cards(message_id,evidence_id,version,fact,status)
        VALUES (?,?,?,?,'pending')`).run(messageId, previous?.evidence_id ?? messageId, (previous?.version ?? 0) + 1, fact);
      return this.card(Number(result.lastInsertRowid));
    });
  }

  decide(id: number, version: number, choice: 'confirm' | 'reject') {
    return this.transaction(() => {
      const row = this.card(id);
      if (row.session !== this.scope.session || row.version !== version) throw new Error('卡片版本或会话不符');
      const status = choice === 'confirm' ? 'confirmed' : 'rejected';
      if (row.status === status) return row;
      if (row.status !== 'pending') throw new Error('该卡片已处理，请重新查看');
      if (choice === 'confirm' && row.base !== null) {
        if (this.card(row.base).status !== 'confirmed') throw new Error('原版本已变动，请重新查看');
        this.invalidate(row.base, 'superseded');
      }
      this.db.prepare('UPDATE cards SET status=? WHERE id=?').run(status, id);
      return this.card(id);
    });
  }

  candidates(source: string, excerpts: string[]) {
    if (!excerpts.length || excerpts.length > 16 || excerpts.some(s => !s.trim() || !source.includes(s))) {
      throw new Error('事实必须有对应的回答原文');
    }
    return this.transaction(() => {
      const answer = this.record(source);
      return [...new Set(excerpts)].map((fact, index) => {
        // 原有卡片按来源消息分配稳定 ID，共享的完整回答由 answer_parts 关联。
        const message = index === 0 ? answer : this.record(source);
        const id = Number(this.db.prepare(`INSERT INTO cards(message_id,evidence_id,version,fact,status)
          VALUES (?,?,1,?,'pending')`).run(message,message,fact).lastInsertRowid);
        this.db.prepare('INSERT INTO answer_parts(card_id,answer_id) VALUES (?,?)').run(id,answer);
        return id;
      });
    });
  }

  resumeLines(job: string, refs: {evidenceId:number;version:number}[]) {
    return this.transaction(() => {
      for (const ref of refs) {
        this.db.prepare(`INSERT INTO resume_lines(owner,job,card_id,text)
          SELECT user,?,id,fact FROM card_details WHERE user=? AND evidence_id=? AND version=? AND status='confirmed'
          ON CONFLICT(owner,job,card_id) DO NOTHING`).run(job,this.scope.user,ref.evidenceId,ref.version);
      }
      return this.db.prepare(`SELECT l.id,l.text,l.revision,l.reviewed,c.status,c.fact,c.source,c.evidence_id,c.version
        FROM resume_lines l JOIN card_details c ON c.id=l.card_id WHERE l.owner=? AND l.job=? ORDER BY l.id`)
        .all(this.scope.user,job);
    });
  }

  editLine(job: string, id: number, revision: number, text: string, review: boolean) {
    if (!text.trim() || text.length > 2000) throw new Error('请提供有效的简历表述');
    if (review) {
      const row = this.db.prepare(`SELECT c.fact FROM resume_lines l JOIN cards c ON l.card_id=c.id
        WHERE l.id=? AND l.owner=? AND l.job=?`).get(id,this.scope.user,job);
      const numbers = (value: string) => value.replace(/(?<=\d),(?=\d{3}\b)/g,'').match(/\d+(?:\.\d+)?%?/g) ?? [];
      const supported = new Set(numbers(String(row?.fact ?? '')));
      if (numbers(text).some(n => !supported.has(n))) throw new Error('出现来源未支持的数字，请更正表述或先确认新证据');
    }
    const result = this.db.prepare(`UPDATE resume_lines SET text=?,revision=revision+1,reviewed=?
      WHERE id=? AND owner=? AND job=? AND revision=? AND (?=0 OR text=?)
      AND card_id IN (SELECT id FROM card_details WHERE user=? AND status='confirmed')`)
      .run(text,Number(review),id,this.scope.user,job,revision,Number(review),text,this.scope.user);
    if (!result.changes) throw new Error('内容或来源已变化，请重新查看保存的版本再复核');
  }

  private invalidate(id: number, status: 'superseded' | 'deleted') {
    this.db.prepare('UPDATE cards SET status=? WHERE id=?').run(status, id);
    this.db.prepare('UPDATE drafts SET needs_review=1 WHERE card_id=?').run(id);
  }

  // 阶段 1 的“撤回引用”仅改变可引用性。清除整份本地档案在 CLI 中另有说明。
  withdraw(id: number) {
    this.transaction(() => {
      if (this.card(id).status !== 'confirmed') throw new Error('只能撤回当前已确认版本');
      this.invalidate(id, 'deleted');
    });
  }

  draft(id: number) {
    return this.transaction(() => {
      const row = this.card(id);
      if (row.status !== 'confirmed') throw new Error('草稿只能引用当前已确认版本');
      return Number(this.db.prepare('INSERT INTO drafts(user,text,card_id) VALUES (?,?,?)')
        .run(this.scope.user, row.fact, id).lastInsertRowid);
    });
  }

  drafts() {
    return this.db.prepare(`SELECT d.id,d.text,d.needs_review,c.evidence_id,c.version FROM drafts d
      JOIN cards c ON c.id=d.card_id WHERE d.user=? ORDER BY d.id`).all(this.scope.user);
  }
}
