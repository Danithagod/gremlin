// Pack Gremlin as one npm package, gremlin-tester (PRD §15.4). Not published: this writes
// .pack/gremlin-tester-<version>.tgz to install with `npm i ./.pack/gremlin-tester-<version>.tgz`.
//
// Layout of the package:
//   dist/                 the CLI (bin: gremlin-tester, gremlin)
//   studio/               the Studio's built files, fonts included
//   lib/<name>/           the internal packages; their "@gremlin/<name>" imports are rewritten
//                         to relative paths, so any package manager installs it the same way
// Third-party packages are ordinary dependencies.
//
// Usage: bun run build && node scripts/pack.mjs
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, ".pack");
const STAGE = path.join(OUT, "gremlin-tester");
const INTERNAL = ["core", "brain", "target-web", "engine", "server", "mcp"];
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const root = readJson(path.join(ROOT, "package.json"));
const cli = readJson(path.join(ROOT, "apps", "cli", "package.json"));
const version = cli.version;

// Compiled output only: no tests, source maps or build info.
const keep = (src) => !/\.test\.js$|\.d\.ts$|\.map$|\.tsbuildinfo$/.test(src);
function copyDir(from, to) {
  if (!fs.existsSync(from)) throw new Error(`Missing ${path.relative(ROOT, from)}. Run: bun run build`);
  fs.cpSync(from, to, { recursive: true, filter: keep });
}

fs.rmSync(STAGE, { recursive: true, force: true });
fs.mkdirSync(STAGE, { recursive: true });

copyDir(path.join(ROOT, "apps", "cli", "dist"), path.join(STAGE, "dist"));
copyDir(path.join(ROOT, "apps", "studio", "dist"), path.join(STAGE, "studio"));

// Third-party dependencies of every internal package, plus the Playwright test runner the
// reproduction scripts use.
const deps = {};
const addDeps = (pkg) => {
  for (const [name, range] of Object.entries(pkg.dependencies ?? {})) {
    if (!String(range).startsWith("workspace:")) deps[name] = range;
  }
};
addDeps(cli);
for (const name of INTERNAL) {
  const dir = path.join(ROOT, "packages", name);
  const pkg = readJson(path.join(dir, "package.json"));
  addDeps(pkg);
  copyDir(path.join(dir, "dist"), path.join(STAGE, "lib", name));
}

// "@gremlin/<name>" → a relative path to lib/<name>/index.js, in every staged .js file.
const entry = (name) => path.join(STAGE, "lib", name, "index.js");
const IMPORT = new RegExp(`(["'])@gremlin/(${INTERNAL.join("|")})\\1`, "g");
function rewrite(dir) {
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, item.name);
    if (item.isDirectory()) rewrite(file);
    else if (file.endsWith(".js")) {
      const code = fs.readFileSync(file, "utf8");
      const out = code.replace(IMPORT, (_, q, name) => {
        let rel = path.relative(path.dirname(file), entry(name)).split(path.sep).join("/");
        if (!rel.startsWith(".")) rel = `./${rel}`;
        return `${q}${rel}${q}`;
      });
      if (out !== code) fs.writeFileSync(file, out);
    }
  }
}
rewrite(path.join(STAGE, "dist"));
rewrite(path.join(STAGE, "lib"));
const left = [];
for (const dir of ["dist", "lib"]) {
  const scan = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((i) => {
    const f = path.join(d, i.name);
    if (i.isDirectory()) scan(f);
    else if (f.endsWith(".js") && /["']@gremlin\//.test(fs.readFileSync(f, "utf8"))) left.push(path.relative(STAGE, f));
  });
  scan(path.join(STAGE, dir));
}
if (left.length) throw new Error(`Unrewritten @gremlin imports in: ${left.join(", ")}`);
deps["@playwright/test"] = root.devDependencies["@playwright/test"];


const pkg = {
  name: "gremlin-tester",
  version,
  description: "Gremlin UI Tester: an MCP server and Studio for exploratory testing. Your coding agent tests your web app in a real browser, Gremlin confirms each bug by replaying it, and reviews the design by principle.",
  type: "module",
  // The licence is the repository's own choice: the root package.json's "license" field and its
  // LICENSE file. Without one the package says UNLICENSED, which npm accepts but grants no rights.
  license: root.license ?? "UNLICENSED",
  repository: { type: "git", url: "git+https://github.com/Danithagod/gremlin.git" },
  homepage: "https://github.com/Danithagod/gremlin#readme",
  bugs: { url: "https://github.com/Danithagod/gremlin/issues" },
  keywords: ["mcp", "mcp-server", "model-context-protocol", "testing", "ui-testing", "exploratory-testing", "playwright", "qa", "e2e", "accessibility", "design-review", "coding-agent", "ai-agent", "opencode"],
  bin: { "gremlin-tester": "dist/index.js", gremlin: "dist/index.js" },
  files: ["dist", "lib", "studio", "README.md", ...(fs.existsSync(path.join(ROOT, "LICENSE")) ? ["LICENSE"] : [])],
  engines: { node: ">=22" },
  dependencies: Object.fromEntries(Object.entries(deps).sort(([a], [b]) => a.localeCompare(b))),
};
fs.writeFileSync(path.join(STAGE, "package.json"), JSON.stringify(pkg, null, 2));
if (fs.existsSync(path.join(ROOT, "LICENSE"))) fs.copyFileSync(path.join(ROOT, "LICENSE"), path.join(STAGE, "LICENSE"));

fs.writeFileSync(
  path.join(STAGE, "README.md"),
  `# gremlin-tester · Gremlin UI Tester

Gremlin explores a web app you own in a real browser, finds bugs, and confirms each one by
replaying it in fresh browsers. Use it from your coding agent over MCP, or watch it in the Studio.

\`\`\`
npm i -D gremlin-tester            # or: bun add -d gremlin-tester
npx playwright install chromium  # once, if Chromium is not installed
npx gremlin-tester init            # adds Gremlin to OpenCode as an MCP server
npx gremlin-tester studio          # the Studio: start runs, watch them live
\`\`\`

Gremlin needs a model: OpenCode's background server (\`opencode service start\`) with an open
model such as \`nexus-fireworks/auto\`, or a key in \`GREMLIN_LLM_API_KEY\` (the environment, or
this project's \`.env\`). Runs are written to \`.gremlin/\`: add it to \`.gitignore\`.

Only local addresses can be tested, unless you list an origin in \`GREMLIN_ALLOW_ORIGINS\` in
your own environment (a project's \`.env\` cannot set it, nor \`GREMLIN_LLM_BASE_URL\`).
Gremlin is for apps you own.
`,
);

const tgz = execSync(`npm pack --silent --pack-destination "${OUT}"`, { cwd: STAGE, encoding: "utf8" }).trim().split(/\r?\n/).at(-1);
const file = path.join(OUT, tgz);
console.log(`Packed ${path.relative(ROOT, file)} (${(fs.statSync(file).size / 1024).toFixed(0)} KB)`);
