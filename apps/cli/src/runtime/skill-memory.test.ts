import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  addProceduralSkill,
  getProceduralSkill,
  listProceduralSkills,
  removeProceduralSkill,
  resolveProceduralSkillsDir,
  searchProceduralSkills,
  touchProceduralSkill,
} from "./skill-memory";

const temporaryDirectories: string[] = [];
const originalClineDataDir = process.env.CLINE_DATA_DIR;

function tempDir(): string {
  const path = mkdtempSync(join(tmpdir(), "opencline-skill-memory-"));
  temporaryDirectories.push(path);
  return path;
}

function useDataDir(configDir: string): void {
  process.env.CLINE_DATA_DIR = join(configDir, "data");
}

afterEach(() => {
  for (const path of temporaryDirectories.splice(0)) {
    rmSync(path, { recursive: true, force: true });
  }
  if (originalClineDataDir === undefined) delete process.env.CLINE_DATA_DIR;
  else process.env.CLINE_DATA_DIR = originalClineDataDir;
});

describe("procedural skill memory", () => {
  it("resolves skills under <clineDir>/data/procedural-skills", () => {
    const configDir = tempDir();
    useDataDir(configDir);
    expect(resolveProceduralSkillsDir()).toBe(
      join(configDir, "data", "procedural-skills"),
    );
  });

  it("adds and lists a skill", () => {
    const configDir = tempDir();
    useDataDir(configDir);
    const result = addProceduralSkill({
      name: "Review a Pull Request",
      description: "Walk through a PR and leave focused feedback.",
      trigger: "pr review pull request",
      steps: "1. Read the diff.\n2. Run tests.\n3. Comment on changes.",
    });
    expect(result.added).toBe(true);
    expect(result.slug).toBe("review-a-pull-request");

    const skills = listProceduralSkills();
    expect(skills).toHaveLength(1);
    expect(skills[0].name).toBe("Review a Pull Request");
    expect(skills[0].description).toBe("Walk through a PR and leave focused feedback.");
    expect(skills[0].trigger).toBe("pr review pull request");
    expect(skills[0].steps).toContain("1. Read the diff.");
    expect(skills[0].createdAt).toBeDefined();
  });

  it("does not duplicate an existing skill slug", () => {
    const configDir = tempDir();
    useDataDir(configDir);
    addProceduralSkill({
      name: "Deploy to Production",
      description: "Deploy the app.",
      trigger: "deploy production",
      steps: "1. Build.\n2. Ship.",
    });
    const result = addProceduralSkill({
      name: "Deploy to Production",
      description: "Deploy the app again.",
      trigger: "deploy prod",
      steps: "1. Build again.\n2. Ship again.",
    });
    expect(result.added).toBe(false);
    expect(listProceduralSkills()).toHaveLength(1);
  });

  it("gets a skill by name or slug", () => {
    const configDir = tempDir();
    useDataDir(configDir);
    addProceduralSkill({
      name: "Lint the Codebase",
      description: "Run ESLint and fix issues.",
      trigger: "lint eslint",
      steps: "1. bun run lint.\n2. Fix errors.",
    });
    expect(getProceduralSkill("Lint the Codebase")?.name).toBe("Lint the Codebase");
    expect(getProceduralSkill("lint-the-codebase")?.name).toBe("Lint the Codebase");
    expect(getProceduralSkill("does-not-exist")).toBeNull();
  });

  it("touches lastUsed", () => {
    const configDir = tempDir();
    useDataDir(configDir);
    addProceduralSkill({
      name: "Format Code",
      description: "Run prettier.",
      trigger: "format prettier",
      steps: "1. bun run format.",
    });
    expect(touchProceduralSkill("Format Code")).toBe(true);
    expect(getProceduralSkill("Format Code")?.lastUsed).toBeDefined();
    expect(touchProceduralSkill("missing")).toBe(false);
  });

  it("removes a skill", () => {
    const configDir = tempDir();
    useDataDir(configDir);
    addProceduralSkill({
      name: "Temp Skill",
      description: "Temporary.",
      trigger: "temp",
      steps: "1. do thing.",
    });
    expect(listProceduralSkills()).toHaveLength(1);
    expect(removeProceduralSkill("Temp Skill")).toBe(true);
    expect(listProceduralSkills()).toHaveLength(0);
    expect(removeProceduralSkill("Temp Skill")).toBe(false);
  });

  it("searches skills by query terms", () => {
    const configDir = tempDir();
    useDataDir(configDir);
    addProceduralSkill({
      name: "Configure ESLint",
      description: "Set up ESLint for TypeScript.",
      trigger: "eslint typescript lint",
      steps: "1. Install eslint.\n2. Add config.",
    });
    addProceduralSkill({
      name: "Deploy Docker",
      description: "Build and push a Docker image.",
      trigger: "docker deploy image",
      steps: "1. docker build.\n2. docker push.",
    });

    const eslint = searchProceduralSkills("ESLint TypeScript");
    expect(eslint.length).toBeGreaterThan(0);
    expect(eslint.some((s) => s.name === "Configure ESLint")).toBe(true);

    const docker = searchProceduralSkills("Docker push");
    expect(docker.some((s) => s.name === "Deploy Docker")).toBe(true);

    const none = searchProceduralSkills("nothing here");
    expect(none).toHaveLength(0);
  });

  it("rejects empty required fields", () => {
    const configDir = tempDir();
    useDataDir(configDir);
    expect(() =>
      addProceduralSkill({
        name: "",
        description: "x",
        trigger: "x",
        steps: "x",
      }),
    ).toThrow("name cannot be empty");
    expect(() =>
      addProceduralSkill({
        name: "A",
        description: "",
        trigger: "x",
        steps: "x",
      }),
    ).toThrow("description cannot be empty");
    expect(() =>
      addProceduralSkill({
        name: "A",
        description: "d",
        trigger: "x",
        steps: "",
      }),
    ).toThrow("steps cannot be empty");
  });
});
