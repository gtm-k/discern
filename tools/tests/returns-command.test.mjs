// The command return, with the commands that come after it: how a helper return is counted from the first call up to the report
// after a reindex. returns.test.mjs tests what a return holds and its form.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { main } from "../discern.mjs";
import { rebuildIndex } from "../store.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const RECORD = json(join(root, "evals/check-cases.json")).cases.find((one) => one.name === "third-product-recalled").record;
const base = realpathSync(mkdtempSync(join(tmpdir(), "discern-returns-")));
after(() => rmSync(base, { recursive: true, force: true }));
let stores = 0;
/** A new store with one request that has a draft. */
function newRequest() {
  const dir = join(base, `store-${++stores}`), folder = join(dir, "runs/drafts/a");
  mkdirSync(join(folder, "returns"), { recursive: true });
  writeFileSync(join(folder, "record.json"), JSON.stringify(RECORD));
  return {
    dir, folder, session: () => json(join(folder, "session.json")),
    put: (name, data) => writeFileSync(join(folder, "returns", `${name}.json`), typeof data === "string" ? data : JSON.stringify(data)),
  };
}
const filesIn = (dir) => Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true }).filter((one) => one.isFile())
  .map((one) => join(one.parentPath ?? one.path, one.name)).map((path) => [path, readFileSync(path, "utf8")]));
function run({ dir }, words, given = {}) {
  const out = [], err = [], { log, error } = console;
  Object.assign(console, { log: (text) => out.push(text), error: (text) => err.push(text) });
  try { return { code: main([...words, "--store", dir], { now: "2026-12-24T10:00:00.000Z", ...given }), out, err }; } finally { Object.assign(console, { log, error }); }
}
const helperLine = (report) => report.replaceAll("\\", "").split("\n").find((line) => line.startsWith("- Helper returns: "));

/** The example return of a role file, with a recall and a broken limit in it. */
function returnOf(role) {
  const data = JSON.parse(readFileSync(join(root, "agents", `${role}.md`), "utf8").match(/^```json\n([\s\S]*?)^```$/m)[1]);
  const product = (data.candidates ?? data.candidate_additions ?? [])[0];
  if (product) product.filter_results = [...(product.filter_results ?? []), { kind: "recall", result: "breaks", detail: "Fire risk.", source_url: "https://recalls.example/notice-1", access_tier: "fetch" }];
  return data;
}

test("a return is counted in the session, and the first check after it is still Check 1", () => {
  const one = newRequest(), text = JSON.stringify(returnOf("harvester"));
  one.put("harvester-1", text); one.put("teardown-1", { agent: "teardown" });
  const first = run(one, ["return", "a", "harvester-1"]);
  assert.deepEqual([first.code, first.err], [0, []]);
  assert.match(first.out[0], /^Recall: ".+" by ".+"\. Page: https:\/\/recalls\.example\/notice-1$/);
  assert.match(first.out.at(-1), /^This return holds \d+ products?, \d+ claims? and \d+ prices?\.$/);
  assert.equal(run(one, ["return", "a", "teardown-1"]).code, 2);
  const sha256 = (value) => createHash("sha256").update(value).digest("hex");
  const returns = [{ name: "harvester-1", sha256: sha256(text), shape_ok: true, readable: true }, { name: "teardown-1", sha256: sha256('{"agent":"teardown"}'), shape_ok: false, readable: true }];
  assert.deepEqual(one.session(), { format: 1, id: null, started: null, checks: 0, first: null, first_broken: [], returns });
  const { code, out } = run(one, ["check", "a"]);
  assert.deepEqual([code, out[0], out.at(-1)], [0, "Check 1. No rule is broken.", "Helper returns seen: 2. Not readable: 0."]);
  assert.ok(out.includes('- The helper return "teardown-1" has a wrong form or could not be read.'));
  assert.deepEqual([one.session().checks, one.session().returns], [1, returns]);
});

test("a return that was gone one time counts in check, in the report, in the run file and after a reindex", () => {
  const one = newRequest(), LINE = "- Helper returns: 1 read, 1 could not be read. Discern did not compare them with this report.";
  assert.deepEqual(run(one, ["return", "a", "teardown-1"]), { code: 2, out: ["returns/teardown-1.json cannot be read (ENOENT)."], err: [] });
  one.put("teardown-1", returnOf("teardown"));
  assert.equal(run(one, ["return", "a", "teardown-1"]).code, 0);
  assert.equal(run(one, ["check", "a"]).out.at(-1), "Helper returns seen: 2. Not readable: 1.");
  const { returns } = one.session(), { code, out } = run(one, ["finish", "a"]);
  assert.deepEqual([code, returns.map(({ readable }) => readable)], [0, [false, true]]);
  const [id] = readdirSync(join(one.dir, "runs")).filter((name) => /^[^.]+\.json$/.test(name)).map((name) => name.slice(0, -5)), file = (name) => join(one.dir, "runs", name);
  const outputs = () => [helperLine(readFileSync(file(`${id}.md`), "utf8")), json(file(`${id}.json`)).recorded.returns, json(file(`checks/${id}.json`)).returns];
  assert.equal(helperLine(out[2]), LINE);
  assert.deepEqual(outputs(), [LINE, { seen: 2, unreadable: 1 }, returns]);
  rebuildIndex({ storeDir: one.dir });
  assert.deepEqual(outputs(), [LINE, { seen: 2, unreadable: 1 }, returns]);
});

test("a report that is not saved counts the returns too", () => {
  const one = newRequest(), LINE = "- Helper returns: 1 read, 1 could not be read. Discern did not compare them with this report.";
  run(one, ["return", "a", "teardown-1"]);
  one.put("teardown-1", returnOf("teardown"));
  run(one, ["return", "a", "teardown-1"]);
  const rename = (from, to) => { if (to.endsWith(".md")) throw Object.assign(new Error("x"), { code: "EIO" }); renameSync(from, to); };
  const { code, out } = run(one, ["finish", "a"], { rename });
  assert.deepEqual([code, helperLine(out[0])], [3, LINE]);
});

test("a name that no return can have, and a request that is not there, write nothing", () => {
  const one = newRequest();
  one.put("reader-1", returnOf("teardown"));
  run(one, ["check", "a"]);
  const before = filesIn(one.dir);
  for (const name of ["reader-1", "teardown", "teardown-0", "teardown-01", "../teardown-1", "teardown-1.json"])
    assert.deepEqual(run(one, ["return", "a", name]), { code: 2, out: ["No such return file name: use harvester, teardown or sourcing, a hyphen and a number."], err: [] }, name);
  assert.deepEqual(run(one, ["return", "b", "teardown-1"]), { code: 2, out: ["No draft with this name."], err: [] });
  assert.deepEqual([filesIn(one.dir), existsSync(join(one.dir, "runs/drafts/b"))], [before, false]);
});

test("a return behind a link is not read", () => {
  const one = newRequest(), other = newRequest(), folder = join(one.folder, "returns");
  other.put("teardown-1", returnOf("teardown"));
  rmSync(folder, { recursive: true });
  symlinkSync(join(other.folder, "returns"), folder, "junction");
  assert.equal(run(one, ["return", "a", "teardown-1"]).code, 2);
  assert.deepEqual(one.session().returns, [{ name: "teardown-1", sha256: null, shape_ok: false, readable: false }]);
});

test("a return that cannot be counted is printed, keeps its code, and says so in its last line", () => {
  const one = newRequest();
  one.put("harvester-1", returnOf("harvester"));
  const rename = (from, to) => { if (to.endsWith("session.json")) throw Object.assign(new Error("EACCES: 'C:\\Users\\sam'"), { code: "EACCES" }); renameSync(from, to); };
  const counted = run(newRequestLike(one), ["return", "a", "harvester-1"]), { code, out, err } = run(one, ["return", "a", "harvester-1"], { rename });
  assert.deepEqual([code, out, err], [0, [...counted.out, "This return was not counted: the session file cannot be written (EACCES)."], []]);
  assert.ok(!existsSync(join(one.folder, "session.json")));
});
/** Another request with the same files. */
function newRequestLike(other) {
  const one = newRequest();
  for (const name of readdirSync(join(other.folder, "returns"))) one.put(name.slice(0, -5), readFileSync(join(other.folder, "returns", name), "utf8"));
  return one;
}

test("a text from a page adds no line to return and to the check after it, in each field and in a property name", () => {
  const { bad, good } = json(join(root, "evals/hostile-text.json")), texts = [...bad, ...good].map((one) => one.text), one = newRequest();
  /** The exit code, and the number of lines and of quotation marks that both commands print. */
  const shape = (role, data) => {
    one.put(`${role}-1`, data);
    rmSync(join(one.folder, "session.json"), { force: true });
    return [run(one, ["return", "a", `${role}-1`]), run(one, ["check", "a"])].map(({ code, out, err }) => {
      for (const line of [...out, ...err]) assert.ok(!/[\n\r\u2028\u2029\u001b\u009b\u202e]/.test(line), JSON.stringify(line));
      return [code, out.length, err.length, [...out, ...err].join("").split('"').length];
    });
  };
  /** Each text in a value, as a function that changes it. With "names" each object, as a function that gives it one more property. */
  const placesOf = (value, names) => Object.entries(value).flatMap(([key, inner]) =>
    (typeof inner === "string" ? (names ? [] : [(text) => { value[key] = text; }]) : !inner || typeof inner !== "object" ? []
      : [...placesOf(inner, names), ...(names && !Array.isArray(inner) ? [(text) => { inner[text] = "x"; }] : [])]));
  for (const role of ["harvester", "teardown", "sourcing"]) for (const names of [false, true]) {
    const change = (textAt) => { const data = returnOf(role); placesOf(data, names).forEach((put, i) => { const text = textAt(i); if (text !== undefined) put(text); }); return data; };
    const all = [...placesOf(returnOf(role), names).keys()];
    // The words of a fixed list stay: with another word the form is wrong, and then nobody sees the lines of a right one.
    const free = names ? all : all.filter((at) => shape(role, change((i) => (i === at ? "sample 1" : undefined)))[0][0] === 0);
    assert.ok(free.length > (names ? 2 : 8), role);
    const expected = shape(role, change((i) => (free.includes(i) ? `sample ${i}` : undefined)));
    // Each round gives each place another text, so after the last round each text stood in each place.
    for (const round of texts.keys())
      assert.deepEqual(shape(role, change((i) => (free.includes(i) ? `${texts[(i + round) % texts.length]} ${i}` : undefined))), expected, `${role}, round ${round}`);
  }
});
