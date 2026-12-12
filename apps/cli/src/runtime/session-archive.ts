import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { resolveSessionDataDir } from "@cline/shared/storage";
import type { ContentBlock, MessageRole } from "@cline/shared";

/**
 * Session archive — Hermes-style cold recall layer.
 *
 * OpenCline's prompt memory (MEMORY.md / USER.md / project memory.md) is the hot
 * layer: always in context, bounded, and frozen at session start. This module adds
 * the cold layer: past chat sessions are persisted as JSONL message logs under
 * <clineDir>/data/sessions/ and can be searched when the agent needs episodic
 * recall ("did we discuss X before?", "what happened with the auth service?").
 *
 * Sessions are deliberately opt-in / manual for now — startSession() and
 * appendMessage() can be called by the interactive loop or by CLI commands.
 * Auto-recording during interactive turns can be layered on top later.
 */

export const SESSION_METADATA_SUFFIX = ".session.json";
export const SESSION_MESSAGES_SUFFIX = ".messages.jsonl";

export interface SessionMessage {
  id: string;
  role: MessageRole;
  content: string;
  ts: string;
}

export interface SessionRecord {
  id: string;
  cwd: string;
  startedAt: string;
  endedAt?: string;
}

export type SessionSearchResult = {
  sessionId: string;
  sessionCwd: string;
  line: number;
  text: string;
  score: number;
  ts: string;
};

export function resolveSessionArchiveDir(): string {
  return resolveSessionDataDir();
}

/** Create a new session and return its id. Initializes an empty message log. */
export function startSession(cwd = process.cwd()): string {
  const dir = resolveSessionArchiveDir();
  mkdirSync(dir, { recursive: true });
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const record: SessionRecord = { id, cwd: resolve(cwd), startedAt: now };
  writeFileSync(join(dir, `${id}${SESSION_METADATA_SUFFIX}`), JSON.stringify(record, null, 2) + "\n", "utf8");
  writeFileSync(join(dir, `${id}${SESSION_MESSAGES_SUFFIX}`), "", "utf8");
  return id;
}

/** Stringify message content (plain text or an array of content blocks). */
function contentToString(content: string | ContentBlock[]): string {
  if (typeof content === "string") return content;
  return content
    .map((block) => {
      if (block.type === "text") return block.text;
      if (block.type === "tool_use") return `[tool_use ${block.name}]`;
      if (block.type === "tool_result")
        return `[tool_result ${block.tool_use_id ?? ""}]`;
      if (block.type === "thinking") return block.thinking ?? "";
      return JSON.stringify(block);
    })
    .join("\n");
}

/** Append one message to an existing session's message log. */
export function appendMessage(
  sessionId: string,
  role: SessionMessage["role"],
  content: string | ContentBlock[],
): void {
  const dir = resolveSessionArchiveDir();
  const path = join(dir, `${sessionId}${SESSION_MESSAGES_SUFFIX}`);
  if (!existsSync(path)) {
    throw new Error(`Session ${sessionId} not found. Start a session first.`);
  }
  const message: SessionMessage = {
    id: crypto.randomUUID(),
    role,
    content: contentToString(content),
    ts: new Date().toISOString(),
  };
  appendFileSync(path, JSON.stringify(message) + "\n", "utf8");
}

/** Mark a session as ended. No-op if the session does not exist. */
export function endSession(sessionId: string): void {
  const dir = resolveSessionArchiveDir();
  const path = join(dir, `${sessionId}${SESSION_METADATA_SUFFIX}`);
  if (!existsSync(path)) return;
  const record = JSON.parse(readFileSync(path, "utf8")) as SessionRecord;
  record.endedAt = new Date().toISOString();
  writeFileSync(path, JSON.stringify(record, null, 2) + "\n", "utf8");
}

/**
 * Search across all past sessions for messages matching the query terms.
 * Results are scored by term overlap, then sorted by recency.
 */
export function searchSessions(
  query: string,
  limit = 20,
): SessionSearchResult[] {
  const dir = resolveSessionArchiveDir();
  if (!existsSync(dir)) return [];
  const terms = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? [])];
  if (!terms.length) return [];
  const results: SessionSearchResult[] = [];
  const files = readdirSync(dir).filter((f) => f.endsWith(SESSION_MESSAGES_SUFFIX));
  for (const file of files) {
    const sessionId = file.slice(0, -SESSION_MESSAGES_SUFFIX.length);
    const metaPath = join(dir, `${sessionId}${SESSION_METADATA_SUFFIX}`);
    let sessionCwd = "";
    let startedAt = "";
    if (existsSync(metaPath)) {
      try {
        const meta = JSON.parse(readFileSync(metaPath, "utf8")) as SessionRecord;
        sessionCwd = meta.cwd;
        startedAt = meta.startedAt;
      } catch {
        // ignore unreadable metadata
      }
    }
    const lines = readFileSync(join(dir, file), "utf8").split(/\r?\n/);
    let lineNum = 0;
    for (const line of lines) {
      lineNum++;
      if (!line.trim()) continue;
      const normalized = line.toLowerCase();
      const score = terms.reduce((total, term) => total + (normalized.includes(term) ? 1 : 0), 0);
      if (score <= 0) continue;
      let text = line;
      let ts = startedAt;
      try {
        const parsed = JSON.parse(line) as SessionMessage;
        text = parsed.content;
        ts = parsed.ts;
      } catch {
        // keep raw line as text
      }
      results.push({ sessionId, sessionCwd, line: lineNum, text, score, ts });
    }
  }
  return results
    .sort((a, b) => b.score - a.score || b.ts.localeCompare(a.ts) || a.line - b.line)
    .slice(0, Math.max(1, limit));
}

/** List recent sessions with their message counts, most recent first. */
export function listSessions(
  limit = 20,
): Array<SessionRecord & { messageCount: number }> {
  const dir = resolveSessionArchiveDir();
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir).filter((f) => f.endsWith(SESSION_METADATA_SUFFIX));
  const sessions: Array<SessionRecord & { messageCount: number }> = [];
  for (const file of files) {
    const sessionId = file.slice(0, -SESSION_METADATA_SUFFIX.length);
    const metaPath = join(dir, file);
    let record: SessionRecord;
    try {
      record = JSON.parse(readFileSync(metaPath, "utf8")) as SessionRecord;
    } catch {
      continue;
    }
    const msgPath = join(dir, `${sessionId}${SESSION_MESSAGES_SUFFIX}`);
    let messageCount = 0;
    if (existsSync(msgPath)) {
      messageCount = readFileSync(msgPath, "utf8").split(/\r?\n/).filter((l) => l.trim()).length;
    }
    sessions.push({ ...record, messageCount });
  }
  return sessions.sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, Math.max(1, limit));
}
