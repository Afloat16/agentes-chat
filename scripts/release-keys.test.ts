import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const FOLDER = join(import.meta.dir, "../.github/workflows");
type Step = { name?: string; run?: string };
type Job = { environment?: string | { name?: string }; "cache-mode"?: string; steps?: Step[] };
type Workflow = { jobs: Record<string, Job>; "cache-mode"?: string };
const environmentOf = ({ environment }: Job) =>
  (typeof environment === "string" ? environment : environment?.name) ?? "";
const read = (file: string) => Bun.YAML.parse(readFileSync(join(FOLDER, file), "utf8")) as Workflow;
const stepNamed = (workflow: Workflow, name: string) => {
  const step = Object.values(workflow.jobs)
    .flatMap((job) => job.steps ?? [])
    .find((s) => s.name === name);
  if (!step?.run) throw new Error(`No step "${name}"`);
  return step.run;
};

/** Whether anything in it reads a secret besides the run's own token, by name, by index or all of them at once. */
function readsSecrets(value: unknown): boolean {
  if (typeof value === "string") {
    return [...value.matchAll(/\$\{\{.*?\}\}/gs)].some(([expression]) =>
      /(?<![\w.'"-])secrets\b/i.test(expression.replace(/\bsecrets\.GITHUB_TOKEN\b/g, "")),
    );
  }
  if (!value || typeof value !== "object") return false;
  return Object.entries(value).some(([key, v]) => (key === "secrets" && v === "inherit") || readsSecrets(v));
}

/** `chrome-web-store`, `release`, or `release` for a release and `test-build`, which has no key, for a test build. */
const KEEPS_KEYS = /^(chrome-web-store|release|\$\{\{ .+ && 'release' \|\| 'test-build' \}\})$/;

function outsideAnEnvironment({ jobs, ...rest }: Workflow): string[] {
  const loose = Object.entries(jobs).filter(([, job]) => {
    return readsSecrets(job) && !KEEPS_KEYS.test(environmentOf(job));
  });
  return [...(readsSecrets(rest) ? ["(whole workflow)"] : []), ...loose.map(([id]) => id)];
}

describe("the release jobs read their keys from the release environment", () => {
  for (const file of readdirSync(FOLDER)) {
    test(file, () => expect(outsideAnEnvironment(read(file))).toEqual([]));
  }

  const expression = (inner: string) => `\${{ ${inner} }}`;
  test("a job that reads a key without naming it is found", () => {
    const job = (key: string, environment?: Job["environment"]) => ({ environment, steps: [{ env: { KEY: key } }] });
    const workflow = {
      env: { KEY: expression("secrets.ASC_API_KEY_P8") },
      jobs: {
        none: job(expression("secrets.ASC_API_KEY_P8")),
        other: job(expression("secrets.ASC_API_KEY_P8"), "test-build"),
        empty: job(expression("secrets.ASC_API_KEY_P8"), { name: expression("inputs.a && 'release' || ''") }),
        index: job(expression("inputs.a && secrets['ASC_API_KEY_P8']")),
        all: job(expression("toJSON(secrets)")),
        calls: { secrets: "inherit" },
        token: job(expression("secrets.GITHUB_TOKEN")),
        needs: job(expression("needs.secrets.result")),
        release: job(expression("secrets.ASC_API_KEY_P8"), { name: "release" }),
        either: job(expression("secrets.ASC_API_KEY_P8"), {
          name: expression("inputs.a && 'release' || 'test-build'"),
        }),
      },
    };
    expect(outsideAnEnvironment(workflow as unknown as Workflow)).toEqual([
      "(whole workflow)",
      ...["none", "other", "empty", "index", "all", "calls"],
    ]);
  });
});

describe("a job of the release environment uses nothing from Actions' cache", () => {
  for (const file of readdirSync(FOLDER)) {
    const workflow = read(file);
    const jobs = Object.entries(workflow.jobs).filter(([, job]) => /\brelease\b/.test(environmentOf(job)));
    if (!jobs.length) continue;
    test(file, () => {
      const modes = jobs.map(([id, job]) => [id, job["cache-mode"] ?? workflow["cache-mode"]]);
      expect(modes).toEqual(jobs.map(([id]) => [id, "none"]));
    });
  }
});

describe("a release on a ref the environment refuses says where one may run", () => {
  const cases: Record<string, string[]> = {
    "desktop.yml": ["refs/heads/main", "refs/heads/release/desktop-1.2.3"],
    "android.yml": ["refs/heads/main", "refs/heads/release/phone-1.2.3"],
    "ios.yml": ["refs/heads/main", "refs/heads/release/phone-1.2.3"],
    "browser-extension.yml": ["refs/heads/main"],
  };
  const refs = [...new Set(Object.values(cases).flat()), "refs/heads/feat/a", "refs/tags/main", "refs/heads/main-2"];
  for (const [file, allowed] of Object.entries(cases)) {
    test(file, () => {
      const script = stepNamed(read(file), "This ref may use the release keys");
      for (const ref of refs) {
        const run = Bun.spawnSync(["bash", "-e", "-c", script], { env: { ...process.env, GITHUB_REF: ref } });
        expect([ref, run.exitCode]).toEqual([ref, allowed.includes(ref) ? 0 : 1]);
        if (run.exitCode) expect(run.stdout.toString()).toContain("::error::The release keys are given only on main");
      }
    });
  }
});

test("a desktop release branch is compared with the branch main, not with a tag named origin/main", () => {
  const dir = mkdtempSync(join(tmpdir(), "release-branch-"));
  const git = (...args: string[]) => {
    const run = Bun.spawnSync(["git", "-c", "user.name=a", "-c", "user.email=a@example.com", ...args], { cwd: dir });
    if (run.exitCode) throw new Error(run.stderr.toString());
  };
  try {
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "main");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    writeFileSync(join(dir, "other.txt"), "not on main");
    git("add", "other.txt");
    git("commit", "-q", "-m", "other");
    git("tag", "origin/main");
    const run = Bun.spawnSync(
      ["bash", "-eo", "pipefail", "-c", stepNamed(read("desktop.yml"), "Bump the version, commit and tag")],
      {
        cwd: dir,
        env: { ...process.env, HAS_KEY: "true", RELEASE: "fix", GITHUB_REF: "refs/heads/release/desktop-1.2.3" },
      },
    );
    expect(run.stdout.toString()).toContain("nothing else. Not so: other.txt");
    expect(run.exitCode).toBe(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("nothing is published that another updater key signed", () => {
  const minisign = (keyId: string) =>
    btoa(`untrusted comment: a\n${Buffer.concat([Buffer.from(`Ed${keyId}`), Buffer.alloc(32)]).toString("base64")}\n`);
  for (const [file, folder] of [
    ["desktop.yml", "out"],
    ["ci.yml", "native"],
  ] as const) {
    test(file, () => {
      const dir = mkdtempSync(join(tmpdir(), "updater-key-"));
      try {
        const app = join(dir, "apps/desktop/src-tauri");
        mkdirSync(app, { recursive: true });
        mkdirSync(join(dir, folder));
        writeFileSync(
          join(app, "tauri.conf.json"),
          JSON.stringify({ plugins: { updater: { pubkey: minisign("12345678") } } }),
        );
        const exitWith = (keyId: string) => {
          writeFileSync(join(dir, folder, "b.sig"), minisign(keyId));
          return Bun.spawnSync(
            ["bash", "-eo", "pipefail", "-c", stepNamed(read(file), "Signed with the key the apps carry")],
            { cwd: dir, env: { ...process.env, GITHUB_WORKSPACE: dir, RUNNER_TEMP: dir } },
          ).exitCode;
        };
        writeFileSync(join(dir, folder, "a.sig"), minisign("12345678"));
        expect(exitWith("12345678")).toBe(0);
        expect(exitWith("87654321")).toBe(1);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }
});
