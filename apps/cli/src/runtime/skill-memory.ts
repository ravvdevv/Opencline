import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { resolveClineDataDir } from "@cline/shared/storage";
import type { MessageWithMetadata } from "@cline/shared";

/**
 * Procedural skill memory — Hermes-style self-improving layer.
 *
 * OpenCline already has the hot prompt-memory layer (MEMORY.md / USER.md /
 * project memory.md) and the cold session archive (past chat sessions). This
 * module adds the skills layer: reusable, agent-authored procedures captured
 * after completing a multi-step task so they can be reapplied later.
 *
 * Skills are stored as individual markdown files under
 * <clineDir>/data/procedural-skills/. Usage statistics are tracked in
 * <clineDir>/data/procedural-skills/.usage.json and a curator can archive
 * stale skills, mirroring Hermes's skill lifecycle.
 */

export const PROCEDURAL_SKILLS_DIR_NAME = "procedural-skills";
export const SKILL_USAGE_FILE_NAME = ".usage.json";
export const SKILL_ARCHIVE_DIR_NAME = ".archive";

export interface SkillUsage {
  useCount: number;
  viewCount: number;
  lastActivityAt?: string;
  state: "active" | "stale" | "archived";
  pinned: boolean;
}

export interface ProceduralSkill {
  name: string;
  slug: string;
  description: string;
  trigger: string;
  steps: string;
  createdAt: string;
  lastUsed?: string;
}

export function resolveProceduralSkillsDir(): string {
  return join(resolveClineDataDir(), PROCEDURAL_SKILLS_DIR_NAME);
}

export function resolveSkillUsageFile(): string {
  return join(resolveProceduralSkillsDir(), SKILL_USAGE_FILE_NAME);
}

export function resolveSkillArchiveDir(): string {
  return join(resolveProceduralSkillsDir(), SKILL_ARCHIVE_DIR_NAME);
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function skillPath(dir: string, slug: string): string {
  return join(dir, `${slug}.md`);
}

function parseSkillMarkdown(content: string): ProceduralSkill | null {
  const nameMatch = content.match(/^#\s+(.+)/m);
  if (!nameMatch) return null;
  const name = nameMatch[1].trim();
  const slug = slugify(name);
  const field = (label: string): string => {
    const re = new RegExp(`>\\s*${label}:\\s*(.*)`, "i");
    const m = content.match(re);
    return m ? m[1].trim() : "";
  };
  const stepsStart = content.indexOf("## Steps");
  const steps =
    stepsStart >= 0 ? content.slice(stepsStart + "## Steps".length).trim() : "";
  return {
    name,
    slug,
    description: field("Description"),
    trigger: field("Trigger"),
    steps,
    createdAt: field("Created"),
    lastUsed: field("Last used") || undefined,
  };
}

function serializeSkill(skill: ProceduralSkill): string {
  return [
    `# ${skill.name}`,
    "",
    `> Description: ${skill.description}`,
    `> Trigger: ${skill.trigger}`,
    `> Created: ${skill.createdAt}`,
    skill.lastUsed ? `> Last used: ${skill.lastUsed}` : "",
    "",
    "## Steps",
    skill.steps,
    "",
  ]
    .filter((line) => line !== "")
    .join("\n") + "\n";
}

/** Load usage stats for all skills. */
function loadUsage(): Map<string, SkillUsage> {
  const path = resolveSkillUsageFile();
  if (!existsSync(path)) return new Map();
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, SkillUsage>;
    return new Map(Object.entries(raw));
  } catch {
    return new Map();
  }
}

/** Persist usage stats for all skills. */
function saveUsage(usage: Map<string, SkillUsage>): void {
  const dir = resolveProceduralSkillsDir();
  mkdirSync(dir, { recursive: true });
  const obj: Record<string, SkillUsage> = {};
  for (const [slug, u] of usage) obj[slug] = u;
  writeFileSync(resolveSkillUsageFile(), JSON.stringify(obj, null, 2) + "\n", "utf8");
}

function ensureUsage(usage: Map<string, SkillUsage>, slug: string): SkillUsage {
  let u = usage.get(slug);
  if (!u) {
    u = { useCount: 0, viewCount: 0, state: "active", pinned: false };
    usage.set(slug, u);
  }
  return u;
}

/** List all procedural skills, most recently created first, with usage stats. */
export interface ProceduralSkillWithUsage extends ProceduralSkill {
  usage: SkillUsage;
}

export function listProceduralSkillsWithUsage(): ProceduralSkillWithUsage[] {
  const dir = resolveProceduralSkillsDir();
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir).filter((f) => f.endsWith(".md"));
  const usage = loadUsage();
  const skills: ProceduralSkillWithUsage[] = [];
  for (const file of files) {
    try {
      const content = readFileSync(join(dir, file), "utf8");
      const skill = parseSkillMarkdown(content);
      if (skill) {
        ensureUsage(usage, skill.slug);
        skills.push({ ...skill, usage: usage.get(skill.slug)! });
      }
    } catch {
      // ignore unreadable skill files
    }
  }
  saveUsage(usage);
  return skills.sort(
    (a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""),
  );
}

/** List all procedural skills (backward-compatible, no usage stats). */
export function listProceduralSkills(): ProceduralSkill[] {
  return listProceduralSkillsWithUsage().map(({ usage, ...s }) => s);
}

/** Add a new procedural skill. Returns false if a skill with that slug exists. */
export function addProceduralSkill(input: {
  name: string;
  description: string;
  trigger: string;
  steps: string;
}): { slug: string; added: boolean; path: string } {
  const name = input.name.trim();
  if (!name) throw new Error("Skill name cannot be empty.");
  const description = input.description.trim();
  const trigger = input.trigger.trim();
  const steps = input.steps.trim();
  if (!description) throw new Error("Skill description cannot be empty.");
  if (!steps) throw new Error("Skill steps cannot be empty.");

  const dir = resolveProceduralSkillsDir();
  mkdirSync(dir, { recursive: true });
  const slug = slugify(name);
  const path = skillPath(dir, slug);
  if (existsSync(path)) return { slug, added: false, path };

  const skill: ProceduralSkill = {
    name,
    slug,
    description,
    trigger,
    steps,
    createdAt: new Date().toISOString(),
  };
  writeFileSync(path, serializeSkill(skill), "utf8");

  // Register initial usage stats.
  const usage = loadUsage();
  ensureUsage(usage, slug);
  saveUsage(usage);

  return { slug, added: true, path };
}

/** Read a procedural skill by name or slug. */
export function getProceduralSkill(nameOrSlug: string): ProceduralSkill | null {
  const dir = resolveProceduralSkillsDir();
  if (!existsSync(dir)) return null;
  const slug = slugify(nameOrSlug);
  const direct = skillPath(dir, slug);
  if (existsSync(direct)) {
    try {
      const skill = parseSkillMarkdown(readFileSync(direct, "utf8"));
      if (skill) {
        const usage = loadUsage();
        ensureUsage(usage, slug);
        usage.get(slug)!.viewCount++;
        usage.get(slug)!.lastActivityAt = new Date().toISOString();
        saveUsage(usage);
        return skill;
      }
      return null;
    } catch {
      return null;
    }
  }
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".md"))) {
    try {
      const content = readFileSync(join(dir, file), "utf8");
      const skill = parseSkillMarkdown(content);
      if (skill && (skill.slug === slug || skill.name === nameOrSlug)) {
        const usage = loadUsage();
        ensureUsage(usage, skill.slug);
        usage.get(skill.slug)!.viewCount++;
        usage.get(skill.slug)!.lastActivityAt = new Date().toISOString();
        saveUsage(usage);
        return skill;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

/** Mark a skill as last-used now. Returns false if not found. */
export function touchProceduralSkill(nameOrSlug: string): boolean {
  const skill = getProceduralSkill(nameOrSlug);
  if (!skill) return false;
  const dir = resolveProceduralSkillsDir();
  const path = skillPath(dir, skill.slug);
  try {
    const content = readFileSync(path, "utf8");
    const now = new Date().toISOString();
    const updated = content.includes("> Last used:")
      ? content.replace(/(> Last used: ).*/, `$1${now}`)
      : content.replace(/(> Created: ).*/, `$&\n> Last used: ${now}`);
    writeFileSync(path, updated, "utf8");

    const usage = loadUsage();
    const u = ensureUsage(usage, skill.slug);
    u.useCount++;
    u.lastActivityAt = now;
    saveUsage(usage);
    return true;
  } catch {
    return false;
  }
}

/** Remove a procedural skill by name or slug. Returns false if not found. */
export function removeProceduralSkill(nameOrSlug: string): boolean {
  const skill = getProceduralSkill(nameOrSlug);
  if (!skill) return false;
  const dir = resolveProceduralSkillsDir();
  try {
    unlinkSync(skillPath(dir, skill.slug));
    const usage = loadUsage();
    usage.delete(skill.slug);
    saveUsage(usage);
    return true;
  } catch {
    return false;
  }
}

/** Search skills by name, description, trigger, or steps. */
export function searchProceduralSkills(
  query: string,
  limit = 20,
): ProceduralSkill[] {
  const terms = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? [])];
  if (!terms.length) return [];
  const all = listProceduralSkills();
  const scored = all
    .map((skill) => {
      const haystack = `${skill.name} ${skill.description} ${skill.trigger} ${skill.steps}`.toLowerCase();
      const score = terms.reduce(
        (total, term) => total + (haystack.includes(term) ? 1 : 0),
        0,
      );
      return { skill, score };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.skill.name.localeCompare(b.skill.name));
  return scored.slice(0, Math.max(1, limit)).map(({ skill }) => skill);
}

/** Check if any trigger term from a skill appears in the input text. */
export function skillTriggerMatches(skill: ProceduralSkill, input: string): boolean {
  const normalized = input.toLowerCase();
  const terms = skill.trigger.toLowerCase().split(/\s+/).filter(Boolean);
  return terms.length > 0 && terms.some((term) => normalized.includes(term));
}

/** Find all skills whose triggers match the input text. Increments view count on matches. */
export function findMatchingSkills(input: string): ProceduralSkill[] {
  const skills = listProceduralSkillsWithUsage();
  const matched = skills.filter((skill) => skillTriggerMatches(skill, input));
  if (matched.length > 0) {
    const usage = loadUsage();
    const now = new Date().toISOString();
    for (const skill of matched) {
      const u = ensureUsage(usage, skill.slug);
      u.viewCount++;
      u.lastActivityAt = now;
    }
    saveUsage(usage);
  }
  return matched.map(({ usage, ...s }) => s);
}

/** Extract tool-use steps from assistant messages for auto-capture. */
export function extractToolSteps(messages: MessageWithMetadata[]): string[] {
  const steps: string[] = [];
  let stepIndex = 0;
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    const content = message.content;
    if (typeof content === "string") continue;
    for (const block of content) {
      if (block.type === "tool_use") {
        stepIndex++;
        const inputStr = JSON.stringify(block.input ?? {});
        const truncated = inputStr.length > 120 ? inputStr.slice(0, 120) + "…" : inputStr;
        steps.push(`${stepIndex}. ${block.name}(${truncated})`);
      }
    }
  }
  return steps;
}

/**
 * Try to auto-capture a procedural skill from a completed turn.
 * Returns the saved skill if one was created, null otherwise.
 */
export function captureSkillFromTurn(
  userInput: string,
  messages: MessageWithMetadata[],
): ProceduralSkill | null {
  const toolSteps = extractToolSteps(messages);
  if (toolSteps.length === 0) return null;

  const name = `Auto-captured: ${userInput.trim().slice(0, 60)}`;
  const existing = getProceduralSkill(name);
  if (existing) return existing;

  // Derive trigger keywords from the user input
  const triggerWords = userInput
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 3)
    .slice(0, 5)
    .join(" ");

  try {
    const result = addProceduralSkill({
      name,
      description: `Auto-captured from: ${userInput}`,
      trigger: triggerWords,
      steps: toolSteps.join("\n"),
    });
    if (result.added) {
      return getProceduralSkill(result.slug);
    }
    return getProceduralSkill(result.slug);
  } catch {
    return null;
  }
}

/** Days of inactivity before a skill is considered stale. */
export const STALE_AFTER_DAYS = 30;

export interface CuratorStatus {
  totalSkills: number;
  activeSkills: number;
  staleSkills: number;
  archivedSkills: number;
  pinnedSkills: number;
  totalUses: number;
  totalViews: number;
  mostUsed: { name: string; useCount: number } | null;
  staleList: { name: string; slug: string; lastActivityAt?: string; daysIdle: number }[];
}

/** Get curator status: usage stats and stale skill list. */
export function getCuratorStatus(): CuratorStatus {
  const skills = listProceduralSkillsWithUsage();
  const archivedDir = resolveSkillArchiveDir();
  let archivedSkills = 0;
  if (existsSync(archivedDir)) {
    archivedSkills = readdirSync(archivedDir).filter((f) => f.endsWith(".md")).length;
  }

  const now = new Date();
  const staleList: CuratorStatus["staleList"] = [];
  let totalUses = 0;
  let totalViews = 0;
  let mostUsed: { name: string; useCount: number } | null = null;

  for (const skill of skills) {
    const u = skill.usage;
    totalUses += u.useCount;
    totalViews += u.viewCount;
    if (u.pinned && mostUsed === null) mostUsed = { name: skill.name, useCount: u.useCount };
    else if (!mostUsed || u.useCount > mostUsed.useCount) {
      mostUsed = { name: skill.name, useCount: u.useCount };
    }

    if (u.state === "active" && u.lastActivityAt) {
      const last = new Date(u.lastActivityAt);
      const daysIdle = Math.floor((now.getTime() - last.getTime()) / (1000 * 60 * 60 * 24));
      if (daysIdle >= STALE_AFTER_DAYS && !u.pinned) {
        staleList.push({
          name: skill.name,
          slug: skill.slug,
          lastActivityAt: u.lastActivityAt,
          daysIdle,
        });
      }
    }
  }

  // Sort stale by most idle first
  staleList.sort((a, b) => b.daysIdle - a.daysIdle);

  return {
    totalSkills: skills.length,
    activeSkills: skills.filter((s) => s.usage.state === "active").length,
    staleSkills: staleList.length,
    archivedSkills,
    pinnedSkills: skills.filter((s) => s.usage.pinned).length,
    totalUses,
    totalViews,
    mostUsed,
    staleList,
  };
}

/** List skills that are stale (idle >= STALE_AFTER_DAYS, not pinned). */
export function listStaleSkills(): CuratorStatus["staleList"] {
  return getCuratorStatus().staleList;
}

/** Archive a skill: move its .md to .archive/ and mark state as archived. */
export function archiveSkill(nameOrSlug: string): boolean {
  const skill = getProceduralSkill(nameOrSlug);
  if (!skill) return false;

  const srcDir = resolveProceduralSkillsDir();
  const archiveDir = resolveSkillArchiveDir();
  mkdirSync(archiveDir, { recursive: true });

  const srcPath = skillPath(srcDir, skill.slug);
  const dstPath = skillPath(archiveDir, skill.slug);
  try {
    // If a file with same slug exists in archive, add a numeric suffix
    let finalDst = dstPath;
    let counter = 1;
    while (existsSync(finalDst)) {
      finalDst = skillPath(archiveDir, `${skill.slug}-${counter}`);
      counter++;
    }
    // Read and rewrite with archived marker
    const content = readFileSync(srcPath, "utf8");
    const archived = content.replace(
      /(> Last used: ).*/,
      `$1${new Date().toISOString()}\n> Archived: ${new Date().toISOString()}`,
    );
    writeFileSync(finalDst, archived, "utf8");
    unlinkSync(srcPath);

    // Update usage state
    const usage = loadUsage();
    const u = ensureUsage(usage, skill.slug);
    u.state = "archived";
    u.lastActivityAt = new Date().toISOString();
    saveUsage(usage);
    return true;
  } catch {
    return false;
  }
}

/** Restore an archived skill back to active. */
export function restoreSkill(nameOrSlug: string): boolean {
  const archiveDir = resolveSkillArchiveDir();
  if (!existsSync(archiveDir)) return false;

  const slug = slugify(nameOrSlug);
  let srcPath = skillPath(archiveDir, slug);
  if (!existsSync(srcPath)) {
    // Try matching by name
    const files = readdirSync(archiveDir).filter((f) => f.endsWith(".md"));
    for (const file of files) {
      try {
        const content = readFileSync(join(archiveDir, file), "utf8");
        const skill = parseSkillMarkdown(content);
        if (skill && (skill.slug === slug || skill.name === nameOrSlug)) {
          srcPath = join(archiveDir, file);
          break;
        }
      } catch {
        // ignore
      }
    }
    if (!existsSync(srcPath)) return false;
  }

  const dstDir = resolveProceduralSkillsDir();
  mkdirSync(dstDir, { recursive: true });
  const dstPath = skillPath(dstDir, slug);
  try {
    const content = readFileSync(srcPath, "utf8");
    // Remove archived marker line
    const restored = content.replace(/\n> Archived: .*/, "");
    writeFileSync(dstPath, restored, "utf8");
    unlinkSync(srcPath);

    // Update usage state back to active
    const skill = parseSkillMarkdown(restored);
    if (skill) {
      const usage = loadUsage();
      const u = ensureUsage(usage, skill.slug);
      u.state = "active";
      saveUsage(usage);
    }
    return true;
  } catch {
    return false;
  }
}

/** Prune archived skills older than maxAgeDays. Returns number removed. */
export function pruneArchivedSkills(maxAgeDays = 90): number {
  const archiveDir = resolveSkillArchiveDir();
  if (!existsSync(archiveDir)) return 0;
  const now = new Date();
  let removed = 0;
  for (const file of readdirSync(archiveDir).filter((f) => f.endsWith(".md"))) {
    try {
      const stat = statSync(join(archiveDir, file));
      const mtime = new Date(stat.mtime);
      const daysOld = Math.floor((now.getTime() - mtime.getTime()) / (1000 * 60 * 60 * 24));
      if (daysOld >= maxAgeDays) {
        unlinkSync(join(archiveDir, file));
        removed++;
      }
    } catch {
      // ignore
    }
  }
  return removed;
}
