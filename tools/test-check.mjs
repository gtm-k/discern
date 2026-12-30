// Runs every test file in tools/tests/ and fails if one of them fails, or if there is none.
// Run: node tools/test-check.mjs [folder]
//
// Each file runs in a Node process of its own. So a file may use node:test, plain assertions or
// process.exit, and a file that ends early cannot hide the files after it. The only contract is the
// exit code: 0 is a pass, everything else is a failure.
import { existsSync, readdirSync } from "node:fs";
import { spawn } from "node:child_process";
import { availableParallelism } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const TIME_LIMIT_MS = 20 * 60 * 1000; // a hung file must fail, not block the gate; a busy computer needs many minutes
const dir = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), "tests"));
const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".test.mjs")).sort() : [];

if (files.length === 0) {
  console.error(`FAIL — no *.test.mjs file in ${dir}`);
  process.exit(1);
}

function run(file) {
  return new Promise((done) => {
    const started = Date.now();
    // Without this variable a file with node:test reports like a file that was started by hand.
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const child = spawn(process.execPath, [join(dir, file)], { env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, TIME_LIMIT_MS);
    const finish = (problem) => {
      clearTimeout(timer);
      done({ file, output, problem, seconds: ((Date.now() - started) / 1000).toFixed(1) });
    };
    child.stdout.on("data", (b) => { output += b; });
    child.stderr.on("data", (b) => { output += b; });
    child.on("error", (e) => finish(`could not start (${e.code ?? "unknown"})`));
    child.on("close", (code, signal) => {
      if (timedOut) finish(`stopped after ${TIME_LIMIT_MS / 60000} minutes`);
      else if (code !== 0) finish(signal ? `signal ${signal}` : `exit code ${code}`);
      else finish(null);
    });
  });
}

const results = new Array(files.length);
let next = 0;
const worker = async () => {
  while (next < files.length) {
    const i = next++;
    results[i] = await run(files[i]);
  }
};
await Promise.all(Array.from({ length: Math.min(files.length, Math.max(2, availableParallelism() - 1)) }, worker));

const failed = results.filter((r) => r.problem);
for (const r of results) {
  console.log(`${r.problem ? "FAIL" : "ok  "} ${r.file} (${r.seconds} s)${r.problem ? ` — ${r.problem}` : ""}`);
  if (r.problem) console.log(r.output.trimEnd());
  // A part that did not run must stay visible, also in a green run.
  else for (const line of r.output.split(/\r?\n/)) if (/^skipped\b/.test(line)) console.log(`     ${line}`);
}
if (failed.length) {
  console.error(`\nTEST FILES FAIL — ${failed.length} of ${results.length}: ${failed.map((r) => r.file).join(", ")}`);
  process.exit(1);
}
console.log(`OK — ${results.length} test file(s) passed.`);
