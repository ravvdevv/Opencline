import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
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
 * <clineDir>/data/procedural-skills/. Unlike prompt memory there is no single
 * bounded snapshot; each skill is its own file and skills are curated manually
 * (or by the agent) rather than auto-injected into the system prompt.
 */

export const PROCEDURAL_SKILLS_DIR_NAME = "procedural-skills";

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

/** List all procedural skills, most recently created first. */
export function listProceduralSkills(): ProceduralSkill[] {
  const dir = resolveProceduralSkillsDir();
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir).filter((f) => f.endsWith(".md"));
  const skills: ProceduralSkill[] = [];
  for (const file of files) {
    try {
      const content = readFileSync(join(dir, file), "utf8");
      const skill = parseSkillMarkdown(content);
      if (skill) skills.push(skill);
    } catch {
      // ignore unreadable skill files
    }
  }
  return skills.sort(
    (a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""),
  );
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
      return parseSkillMarkdown(readFileSync(direct, "utf8"));
    } catch {
      return null;
    }
  }
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".md"))) {
    try {
      const content = readFileSync(join(dir, file), "utf8");
      const skill = parseSkillMarkdown(content);
      if (skill && (skill.slug === slug || skill.name === nameOrSlug)) {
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

/** Find all skills whose triggers match the input text. */
export function findMatchingSkills(input: string): ProceduralSkill[] {
  return listProceduralSkills().filter((skill) => skillTriggerMatches(skill, input));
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
