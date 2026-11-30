/**
 * Version single-source regression tests (issue #2, defect #7).
 * Run with: npx tsx tests/version-single-source-tests.ts
 *
 * The cheap search fallback used to advertise `blowsh-mcp/2.3.2` while the
 * package was 2.9.2. One literal now lives in `src/version.ts` and this test
 * ties it to `package.json`, so the constant cannot drift again.
 *
 * `src/server.ts` self-starts its transport on import, so it is read as TEXT,
 * never imported (importing it would start a stdio server and hang the suite).
 */

import fs from "node:fs";
import path from "node:path";
import { USER_AGENT, VERSION } from "../src/version.js";

let failures = 0;
let checks = 0;

function check(name: string, passed: boolean, detail = ""): void {
  checks++;
  if (passed) {
    console.log(`${name}: PASS`);
  } else {
    failures++;
    console.log(`${name}: FAIL${detail ? ` — ${detail}` : ""}`);
  }
}

function read(rel: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
}

/** Recursively list every file under a directory. */
function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

/** Numeric semver comparison — string comparison breaks at 2.10.x. */
function semverGt(a: string, b: string): boolean {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da > db) return true;
    if (da < db) return false;
  }
  return false;
}

function main(): void {
  console.log("\n[version — one literal, tied to package.json]");

  const pkg = JSON.parse(read("package.json")) as { version: string };
  check("VERSION equals package.json version", pkg.version === VERSION, `${pkg.version} vs ${VERSION}`);
  check("USER_AGENT reports the same version", USER_AGENT === `blowsh-mcp/${VERSION}`);
  check("the version is newer than the release the issue reported", semverGt(VERSION, "2.9.2"), VERSION);

  console.log("\n[server — the reported version comes from the constant]");
  const server = read("src/server.ts");
  check("server imports VERSION", /import\s*\{\s*VERSION\s*\}\s*from\s*"\.\/version\.js"/.test(server));
  check("server reports VERSION", server.includes("version: VERSION"));
  check("server holds no hardcoded 2.9.x version literal", !/version:\s*"2\.9\.\d+"/.test(server));

  console.log("\n[batch description — sequential, not 'at once']");
  check(
    "the batch description says sequentially",
    server.includes("Fetch up to 10 URLs sequentially, reusing the render cache.")
  );
  check("the old 'in one call' wording is gone", !server.includes("in one call, reusing the render cache"));

  console.log("\n[search fallback — no stale User-Agent]");
  const search = read("src/tools/searchWeb.ts");
  check("search imports USER_AGENT", /import\s*\{\s*USER_AGENT\s*\}\s*from\s*"\.\.\/version\.js"/.test(search));
  check("the stale 2.3.2 User-Agent is gone", !search.includes("blowsh-mcp/2.3.2"));
  check("the fallback sends USER_AGENT", search.includes('"User-Agent": USER_AGENT'));

  console.log("\n[src tree — no module may carry a stale User-Agent]");

  const stale: string[] = [];
  for (const file of walk(path.resolve(process.cwd(), "src"))) {
    if (!file.endsWith(".ts")) continue;
    const rel = path.relative(process.cwd(), file).split(path.sep).join("/");
    if (rel === "src/version.ts") continue; // the drift comment names the old literal
    if (read(rel).includes("blowsh-mcp/2.3.2")) stale.push(rel);
  }
  check("no stale 2.3.2 literal remains under src/", stale.length === 0, stale.join(", "));

  console.log("\n[concurrency wording — no surface may claim parallel rendering]");

  // The engines render one at a time on one browser slot and variants run
  // sequentially. A doc or schema that still says otherwise mis-sizes client
  // expectations, so the wording is asserted like any other contract.
  const docModel = read("docs/data_model.md");
  const arch = read("docs/architecture.md");
  const searchSrc = read("src/tools/searchWeb.ts");
  const serverSrc = read("src/server.ts");
  check(
    "server schema does not claim variants are searched in parallel",
    !serverSrc.includes("Searched in parallel")
  );
  check(
    "searchWeb JSDoc does not claim concurrent engines",
    !searchSrc.includes("rendered concurrently")
  );
  check(
    "searchWeb JSDoc does not claim parallel variants",
    !searchSrc.includes("Query variants run in parallel")
  );
  check(
    "data_model does not claim concurrent engines",
    !docModel.includes("rendered concurrently")
  );
  check(
    "architecture does not claim concurrent pool engines",
    !arch.includes("Mojeek) concurrently")
  );
  check(
    "architecture does not claim parallel variants",
    !arch.includes("query_variants` (parallel")
  );

  console.log("");
  if (failures > 0) {
    console.log(`${failures} of ${checks} check(s) FAILED`);
    process.exitCode = 1;
    return;
  }
  console.log(`all ${checks} checks passed`);
}

main();
