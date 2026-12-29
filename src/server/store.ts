import { DatabaseSync } from 'node:sqlite';
import type { SessionSummary, EndReason } from '../shared/protocol.ts';

export interface Actor { userId: string; workspaceId: string }
interface Owned { ownerId: string; workspaceId: string }
export interface SessionRecord extends SessionSummary, Owned { providerId: string }
export interface FileRecord extends Owned { id: string; sessionId: string; kind: 'screenshot' | 'download'; name: string; path: string; size: number; createdAt: number }

/** The only place that decides who may see a record. */
export function canAccess(actor: Actor, record: Owned): boolean {
  return actor.workspaceId === record.workspaceId;
}

export interface Store {
  defaultActor(): Actor;
  addSession(record: SessionRecord): void;
  endSession(id: string, reason: EndReason, at: number): void;
  getSession(id: string): SessionRecord | undefined;
  recentSessions(actor: Actor, limit: number): SessionRecord[];
  /** Marks sessions left over from a server that stopped suddenly. */
  endLeftovers(at: number): void;
  addFile(record: FileRecord): void;
  getFile(id: string): FileRecord | undefined;
  /** Removes and returns the records of files created before the given time. */
  takeFilesBefore(time: number): FileRecord[];
  close(): void;
}

type Row = Record<string, string | number | null>;

export class SqliteStore implements Store {
  readonly #db: DatabaseSync;

  constructor(file: string) {
    this.#db = new DatabaseSync(file);
    this.#db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL REFERENCES users(id),
        workspace_id TEXT NOT NULL REFERENCES workspaces(id),
        provider_id TEXT NOT NULL, engine TEXT NOT NULL, target_name TEXT NOT NULL, target_version TEXT NOT NULL,
        preset_label TEXT NOT NULL, capabilities TEXT NOT NULL,
        created_at INTEGER NOT NULL, ended_at INTEGER, end_reason TEXT);
      CREATE INDEX IF NOT EXISTS sessions_recent ON sessions (workspace_id, created_at DESC);
      CREATE TABLE IF NOT EXISTS files (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id),
        owner_id TEXT NOT NULL REFERENCES users(id),
        workspace_id TEXT NOT NULL REFERENCES workspaces(id),
        kind TEXT NOT NULL, name TEXT NOT NULL, path TEXT NOT NULL, size INTEGER NOT NULL, created_at INTEGER NOT NULL);
      INSERT OR IGNORE INTO workspaces VALUES ('default', 'Default');
      INSERT OR IGNORE INTO users VALUES ('default', 'Default');
    `);
  }

  defaultActor(): Actor {
    return { userId: 'default', workspaceId: 'default' };
  }

  addSession(r: SessionRecord): void {
    this.#db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(
      r.id, r.ownerId, r.workspaceId, r.providerId, r.engine, r.targetName, r.targetVersion, r.presetLabel,
      JSON.stringify(r.capabilities), r.createdAt, r.endedAt, r.endReason);
  }

  endSession(id: string, reason: EndReason, at: number): void {
    this.#db.prepare('UPDATE sessions SET ended_at = ?, end_reason = ? WHERE id = ? AND ended_at IS NULL').run(at, reason, id);
  }

  getSession(id: string): SessionRecord | undefined {
    const row = this.#db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as Row | undefined;
    return row && toSession(row);
  }

  recentSessions(actor: Actor, limit: number): SessionRecord[] {
    const rows = this.#db.prepare('SELECT * FROM sessions WHERE workspace_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?').all(actor.workspaceId, limit) as Row[];
    return rows.map(toSession).filter((record) => canAccess(actor, record));
  }

  endLeftovers(at: number): void {
    this.#db.prepare("UPDATE sessions SET ended_at = ?, end_reason = 'serverStopped' WHERE ended_at IS NULL").run(at);
  }

  addFile(f: FileRecord): void {
    this.#db.prepare('INSERT INTO files VALUES (?,?,?,?,?,?,?,?,?)').run(f.id, f.sessionId, f.ownerId, f.workspaceId, f.kind, f.name, f.path, f.size, f.createdAt);
  }

  getFile(id: string): FileRecord | undefined {
    const row = this.#db.prepare('SELECT * FROM files WHERE id = ?').get(id) as Row | undefined;
    return row && toFile(row);
  }

  takeFilesBefore(time: number): FileRecord[] {
    return (this.#db.prepare('DELETE FROM files WHERE created_at < ? RETURNING *').all(time) as Row[]).map(toFile);
  }

  close(): void {
    this.#db.close();
  }
}

function toSession(row: Row): SessionRecord {
  return {
    id: String(row.id), ownerId: String(row.owner_id), workspaceId: String(row.workspace_id), providerId: String(row.provider_id),
    engine: row.engine as SessionRecord['engine'], targetName: String(row.target_name), targetVersion: String(row.target_version),
    presetLabel: String(row.preset_label), capabilities: JSON.parse(String(row.capabilities)) as SessionRecord['capabilities'],
    state: row.ended_at === null ? 'running' : 'ended', endReason: row.end_reason as EndReason | null,
    createdAt: Number(row.created_at), endedAt: row.ended_at === null ? null : Number(row.ended_at),
  };
}

function toFile(row: Row): FileRecord {
  return {
    id: String(row.id), sessionId: String(row.session_id), ownerId: String(row.owner_id), workspaceId: String(row.workspace_id),
    kind: row.kind as FileRecord['kind'], name: String(row.name), path: String(row.path), size: Number(row.size), createdAt: Number(row.created_at),
  };
}
