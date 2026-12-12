import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  appendMessage,
  endSession,
  listSessions,
  resolveSessionArchiveDir,
  searchSessions,
  startSession,
} from "./session-archive";

const temporaryDirectories: string[] = [];
const originalClineDir = process.env.CLINE_DIR;
const originalClineDataDir = process.env.CLINE_DATA_DIR;

function tempDir(): string {
  const path = mkdtempSync(join(tmpdir(), "opencline-session-archive-"));
  temporaryDirectories.push(path);
  return path;
}

// CLINE_DATA_DIR is checked by resolveClineDataDir() before the module-level
// CLINE_DIR cache, so setting it isolates each test from vitest's setup dir.
function useDataDir(configDir: string): void {
  process.env.CLINE_DIR = configDir;
  process.env.CLINE_DATA_DIR = join(configDir, "data");
}

afterEach(() => {
  for (const path of temporaryDirectories.splice(0)) {
    rmSync(path, { recursive: true, force: true });
  }
  if (originalClineDir === undefined) delete process.env.CLINE_DIR;
  else process.env.CLINE_DIR = originalClineDir;
  if (originalClineDataDir === undefined) delete process.env.CLINE_DATA_DIR;
  else process.env.CLINE_DATA_DIR = originalClineDataDir;
});

describe("session archive (cold recall)", () => {
  it("resolves sessions under <clineDir>/data/sessions by default", () => {
    const configDir = tempDir();
    useDataDir(configDir);
    expect(resolveSessionArchiveDir()).toBe(join(configDir, "data", "sessions"));
  });

  it("creates a session with metadata and an empty message log", () => {
    const cwd = tempDir();
    const configDir = tempDir();
    useDataDir(configDir);
    const sessionId = startSession(cwd);
    const dir = join(configDir, "data", "sessions");
    const meta = JSON.parse(readFileSync(join(dir, `${sessionId}.session.json`), "utf8"));
    expect(meta.id).toBe(sessionId);
    expect(meta.cwd).toBe(resolve(cwd));
    expect(meta.startedAt).toBeDefined();
    expect(meta.endedAt).toBeUndefined();
    expect(readFileSync(join(dir, `${sessionId}.messages.jsonl`), "utf8")).toBe("");
  });

  it("appends messages to a session's log", () => {
    const cwd = tempDir();
    const configDir = tempDir();
    useDataDir(configDir);
    const sessionId = startSession(cwd);
    appendMessage(sessionId, "user", "how do I use Bun?");
    appendMessage(sessionId, "assistant", "Use bun run <script>.");
    const log = readFileSync(join(configDir, "data", "sessions", `${sessionId}.messages.jsonl`), "utf8");
    const lines = log.split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
    expect(lines).toHaveLength(2);
    expect(lines[0].role).toBe("user");
    expect(lines[0].content).toBe("how do I use Bun?");
    expect(lines[1].role).toBe("assistant");
    expect(lines[1].content).toBe("Use bun run <script>.");
    expect(lines[0].ts).toBeDefined();
  });

  it("ends a session", () => {
    const cwd = tempDir();
    const configDir = tempDir();
    useDataDir(configDir);
    const sessionId = startSession(cwd);
    endSession(sessionId);
    const meta = JSON.parse(readFileSync(join(configDir, "data", "sessions", `${sessionId}.session.json`), "utf8"));
    expect(meta.endedAt).toBeDefined();
  });

  it("throws when appending to a missing session", () => {
    const configDir = tempDir();
    useDataDir(configDir);
    expect(() => appendMessage("does-not-exist", "user", "hi")).toThrow("not found");
  });

  it("searches across sessions by query terms", () => {
    const cwd = tempDir();
    const configDir = tempDir();
    useDataDir(configDir);
    const sessionId = startSession(cwd);
    appendMessage(sessionId, "user", "how do I configure ESLint for TypeScript?");
    appendMessage(sessionId, "assistant", "Create an .eslintrc.json file.");
    const other = startSession(cwd);
    appendMessage(other, "user", "deploy to production with Docker");

    const matches = searchSessions("ESLint TypeScript", 20);
    expect(matches.length).toBeGreaterThan(0);
    expect(matches.some((m) => m.sessionId === sessionId && m.text.includes("ESLint"))).toBe(true);

    const unrelated = searchSessions("Docker deploy", 20);
    expect(unrelated.some((m) => m.sessionId === other && m.text.includes("Docker"))).toBe(true);
  });

  it("returns empty when no sessions exist", () => {
    const configDir = tempDir();
    useDataDir(configDir);
    expect(searchSessions("anything", 20)).toHaveLength(0);
    expect(listSessions(20)).toHaveLength(0);
  });

  it("lists sessions most recent first with message counts", async () => {
    const cwd = tempDir();
    const configDir = tempDir();
    useDataDir(configDir);
    const first = startSession(cwd);
    appendMessage(first, "user", "one");
    // ensure a distinct timestamp for the second session
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = startSession(cwd);
    appendMessage(second, "user", "two");
    appendMessage(second, "assistant", "ack");

    const sessions = listSessions(20);
    expect(sessions).toHaveLength(2);
    expect(sessions[0].id).toBe(second);
    expect(sessions[0].messageCount).toBe(2);
    expect(sessions[1].id).toBe(first);
    expect(sessions[1].messageCount).toBe(1);
  });
});
