// The commands ready, check and finish, and the session of a request. returns-command.test.mjs has the command return, and
// changes.test.mjs the changes after the first check.
//
// The commands run in this process, so that a test can give the time and put a fault in. Only the last tests start a real one.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { main } from "../discern.mjs";
import { RUNNING } from "../lines.mjs";
import { evaluate } from "../rules.mjs";
import { disk, main as storeMain, rebuildIndex, recordRun } from "../store.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const CASES = new Map(json(join(root, "evals/check-cases.json")).cases.map((one) => [one.name, one.record]));
/** The record of a case, after a change. The first one breaks no rule. */
function recordOf(name = "third-product-recalled", change = () => {}) {
  const rec = structuredClone(CASES.get(name));
  change(rec);
  return rec;
}
const PRICE = "price-over-the-limit"; // breaks one rule, about the pick
const withNeed = (need, name) => recordOf(name, (rec) => { rec.framed_requirements.need = need; });

const base = realpathSync(mkdtempSync(join(tmpdir(), "discern-session-")));
after(() => rmSync(base, { recursive: true, force: true }));
let stores = 0;
const newStore = () => { const dir = join(base, `store-${++stores}`); mkdirSync(join(dir, "runs/drafts"), { recursive: true }); return dir; };
const request = (dir, name) => join(dir, "runs/drafts", name);
/** Writes the draft of a request, as the agent does. */
function draft(dir, name, rec = recordOf()) {
  mkdirSync(join(request(dir, name), "returns"), { recursive: true });
  writeFileSync(join(request(dir, name), "record.json"), typeof rec === "string" ? rec : JSON.stringify(rec));
}
const shown = (path) => path.replaceAll("\\", "/");
const runs = (dir) => readdirSync(join(dir, "runs")).filter((name) => /^[^.]+\.json$/.test(name)).map((name) => name.slice(0, -5));
const rows = (dir) => (existsSync(join(dir, "index.json")) ? json(join(dir, "index.json")).map((row) => row.id) : []);
/** Each entry below a folder with its text. */
function filesIn(dir) {
  const entries = existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }) : [];
  return Object.fromEntries(entries.map((one) => [shown(join(one.parentPath ?? one.path, one.name)), one.isFile() ? readFileSync(join(one.parentPath ?? one.path, one.name), "latin1") : ""]));
}

/** The exit code of a command, and each text that it printed. The report of finish is one text. */
function captured(action) {
  const out = [], err = [], { log, error } = console;
  Object.assign(console, { log: (text) => out.push(text), error: (text) => err.push(text) });
  try { return { code: action(), out, err }; } finally { Object.assign(console, { log, error }); }
}
const T = (second) => `2026-12-24T10:00:${String(second).padStart(2, "0")}.000Z`;
const run = (dir, words, given = {}) => captured(() => main([...words, "--store", dir], { now: T(0), ...given }));
const factsOf = (report) => report.split("\n").filter((line) => line.startsWith("- ")).map((line) => line.slice(2).replaceAll("\\", ""));
const isReport = (text) => /^\*\*(?:Check:|WARNING|NOT CHECKED)/.test(text);
const reportIn = ({ out }) => out.find(isReport);
const failing = (code, message = code) => Object.assign(new Error(message), { code });
/** A rename that fails for the paths that "hit" picks. */
const badRename = (hit, code = "EIO") => (from, to) => { if (hit(shown(to), shown(from))) throw failing(code); renameSync(from, to); };
const noSession = { rename: badRename((to) => to.endsWith("/session.json"), "EACCES") };

// --- The call ---------------------------------------------------------------------------------------------------------------------------

const BAD_NAME = "A name holds only ASCII letters, digits, hyphen and underscore, and it is no device name such as con.";
const SESSION_FAULT = "The session file of this request cannot be read. Give the request a new name.";

test("a wrong call prints the usage and ends with code 2", () => {
  const dir = newStore();
  draft(dir, "a");
  const before = filesIn(dir);
  const calls = [[], ["other"], ["toString"], ["ready", "a"], ["ready", "--all"], ["check"], ["check", "a", "b"], ["check", "a", "--fast"], ["finish"], ["finish", "a", "b"], ["return", "a"], ["return", "a", "teardown-1", "b"]];
  for (const words of calls) {
    const { code, out, err } = run(dir, words);
    assert.deepEqual([code, out, err.length, err[0].startsWith("usage: ")], [2, [], 1, true], words.join(" "));
  }
  for (const words of [["ready", "--store"], ["ready", "--store", " "], ["ready", "--store", "--x"]]) assert.equal(captured(() => main(words)).code, 2, words.join(" "));
  for (const name of ["..", "../a", "a/b", "a\\b", "a b", "", "a.b", "é", "con", "NUL", "com1"]) for (const words of [["check", name], ["finish", name], ["return", name, "teardown-1"]])
    assert.deepEqual(run(dir, words), { code: 2, out: [BAD_NAME], err: [] }, words.join(" "));
  assert.deepEqual(filesIn(dir), before);
});

test("ready says what can be used, and changes nothing", () => {
  const dir = newStore(), before = filesIn(base);
  for (const store of [dir, join(base, "not/there/yet")]) {
    const { code, out } = run(store, ["ready"]);
    assert.deepEqual([code, out], [0, [`Node: ${process.version} can be used.`, "Packages: can be used.", `Store: ${shown(store)} can be used.`]]);
  }
  assert.deepEqual(filesIn(base), before);

  const linked = newStore(), target = newStore(), inTheWay = join(base, "a-file");
  symlinkSync(target, join(linked, "runs/checks"), "junction");
  writeFileSync(inTheWay, "");
  for (const [store, why] of [[linked, "runs/checks is a link. Discern follows no link inside the store folder"], [inTheWay, `${shown(inTheWay)} is not a folder`]]) {
    const { code, out } = run(store, ["ready"]);
    assert.deepEqual([code, out.at(-1)], [3, `Store: ${shown(store)} cannot be used: ${why}.`]);
  }
});

// Windows calls each folder writable, and the root user can write into each one.
test("ready names a store in which nobody can write", { skip: process.platform === "win32" || process.getuid?.() === 0 }, () => {
  const dir = join(base, "read-only");
  mkdirSync(dir, { mode: 0o500 });
  const { code, out } = run(dir, ["ready"]);
  assert.deepEqual([code, out.at(-1)], [3, `Store: ${shown(dir)} cannot be used: the folder cannot be written (EACCES).`]);
});

// --- check ------------------------------------------------------------------------------------------------------------------------------

test("check gives the broken rules with what to do, the notes and the number of helper returns", () => {
  const dir = newStore();
  draft(dir, "good"); draft(dir, "price", recordOf(PRICE)); draft(dir, "two", recordOf("pick-recalled-and-over-the-limit"));
  const good = run(dir, ["check", "good"]);
  assert.deepEqual([good.code, good.out[0], good.out.at(-1), good.err], [0, "Check 1. No rule is broken.", "Helper returns seen: 0. Not readable: 0.", []]);
  const notes = good.out.slice(good.out.indexOf("Notes:") + 1, -1);
  assert.deepEqual([notes.length, notes[0]], [2, '- "Cedar Calm" was removed for a recall. Its page is not on the site of a safety agency.']);
  assert.ok(notes[1].startsWith("  Do: look for a better page: "));

  const price = run(dir, ["check", "price"]);
  assert.deepEqual([price.code, ...price.out.slice(0, 4)], [1, "Check 1. 1 rule is broken.",
    '1. price: "Alder Quiet 5" costs 398 USD and your limit is 350 USD.',
    "   Do: choose a product within the limit. If the buyer agreed to a higher limit, record it. The report will show the change.",
    "   Do not: delete the offer or the limit."]);
  const two = run(dir, ["check", "two"]);
  const { broken } = evaluate(recordOf("pick-recalled-and-over-the-limit"), { version: RUNNING });
  const rules = new Set(broken.map(({ part }) => part.split(".")[0]));
  assert.ok(rules.size > 1);
  assert.deepEqual([two.code, two.out[0]], [1, `Check 1. ${rules.size} rules are broken.`]);
  assert.deepEqual(two.out.filter((line) => /^\d+\. /.test(line)).map((line) => line.split(":")[0]), broken.map(({ part }, i) => `${i + 1}. ${part.split(".")[0]}`));
});

test("two broken parts of one rule count one time", () => {
  const dir = newStore();
  draft(dir, "a");
  const both = (part) => ({ part, about: "record", products: [], text: "x", do: "Correct it.", do_not: "" });
  const { out } = run(dir, ["check", "a"], { evaluate: (...args) => ({ ...evaluate(...args), state: "record", broken: [both("citation.failed"), both("citation.unlisted")] }) });
  assert.deepEqual(out.slice(0, 5), ["Check 1. 1 rule is broken.", "1. citation: x", "   Do: correct it.", "2. citation: x", "   Do: correct it."]);
  // One part that is broken for the pick and for another product stands one time in the session.
  draft(dir, "b", recordOf("both-cite-an-unlisted-page"));
  assert.deepEqual(run(dir, ["check", "b"]).out.filter((line) => /^\d\. /.test(line)).map((line) => line.split(":")[0]), ["1. citation", "2. citation"]);
  assert.deepEqual(json(join(request(dir, "b"), "session.json")).first_broken, ["citation.unlisted"]);
});

test("a check with no note has no line for notes", () => {
  const dir = newStore();
  draft(dir, "a");
  assert.deepEqual(run(dir, ["check", "a"], { evaluate: (...args) => ({ ...evaluate(...args), notes: [] }) }).out, ["Check 1. No rule is broken.", "Helper returns seen: 0. Not readable: 0."]);
});

test("a draft that nobody can use gives code 2, and does not count as a check", () => {
  const dir = newStore(), good = recordOf(), { candidates: _, ...wrong } = good;
  draft(dir, "a", '{ "need":');
  assert.deepEqual(run(dir, ["check", "a"]), { code: 2, out: ["The draft is not valid JSON."], err: [] });
  assert.deepEqual(run(dir, ["finish", "a"]), { code: 2, out: ["The draft is not valid JSON."], err: [] });
  for (const [rec, line] of [["[]", /^The draft holds no record\.$/], [wrong, /^The draft does not fit the schema: .*candidates/]]) {
    draft(dir, "a", rec);
    for (const command of ["check", "finish"]) {
      const { code, out } = run(dir, [command, "a"]);
      assert.deepEqual([code, out.length], [2, 1]);
      assert.match(out[0], line);
    }
  }
  rmSync(join(request(dir, "a"), "record.json"));
  assert.deepEqual(run(dir, ["check", "a"]).out, ["The draft cannot be read (ENOENT)."]);
  assert.ok(!existsSync(join(request(dir, "a"), "session.json")));
  draft(dir, "a", good);
  assert.equal(run(dir, ["check", "a"]).out[0], "Check 1. No rule is broken.");

  assert.deepEqual(run(dir, ["check", "none"]), { code: 2, out: ["No draft with this name."], err: [] });
  assert.deepEqual(run(dir, ["finish", "none"]), { code: 2, out: ["No draft with this name. If it was saved, its run file is in runs/ of the store."], err: [] });
  assert.ok(!existsSync(request(dir, "none")));
});

test("a draft behind a link is not read", () => {
  const dir = newStore(), elsewhere = newStore();
  draft(elsewhere, "a");
  symlinkSync(request(elsewhere, "a"), request(dir, "a"), "junction");
  const linked = join(base, "linked-store");
  mkdirSync(join(linked, "runs"), { recursive: true });
  symlinkSync(join(elsewhere, "runs/drafts"), join(linked, "runs/drafts"), "junction");
  const before = filesIn(elsewhere);
  for (const [store, folder] of [[dir, "runs/drafts/a"], [linked, "runs/drafts"]]) {
    for (const command of ["check", "finish"])
      assert.deepEqual(run(store, [command, "a"]), { code: 2, out: [`The draft cannot be read: ${folder} is a link. Discern follows no link inside the store folder.`], err: [] });
    assert.deepEqual(run(store, ["return", "a", "teardown-1"]), { code: 2, out: [SESSION_FAULT], err: [] });
  }
  assert.deepEqual(filesIn(elsewhere), before);
});

test("a fault of Discern gives code 4 and one line without a path", () => {
  const dir = newStore();
  draft(dir, "a");
  const broken = { evaluate: () => { throw new TypeError("C:\\Users\\sam\\x"); } };
  // Also while a file is written: a fault of the program is no answer of the system.
  const late = { rename: () => { throw new TypeError("C:\\Users\\sam\\x"); } };
  for (const words of [["check", "a"], ["finish", "a"]]) for (const given of [broken, late]) assert.deepEqual(run(dir, words, given), { code: 4, out: [], err: ["Stopped by an error (TypeError)."] });
  assert.ok(!existsSync(join(request(dir, "a"), "session.json")));
});

// --- The session --------------------------------------------------------------------------------------------------------------------------

test("the first record, the id and the time stay, and the third check asks to stop", () => {
  const dir = newStore();
  draft(dir, "a", recordOf(PRICE));
  run(dir, ["check", "a"], { now: T(1) });
  const first = json(join(request(dir, "a"), "session.json"));
  assert.deepEqual(first, { format: 1, id: "20261224T100001Z-quiet-headphones-for-the-train", started: T(1), checks: 1, first: recordOf(PRICE), first_broken: ["price.max"], returns: [] });
  draft(dir, "a", recordOf(PRICE, (rec) => { rec.framed_requirements.need = "Something else"; rec.beneficiary = { type: "recipient", name: "Kim" }; }));
  const second = run(dir, ["check", "a"], { now: T(30) }), third = run(dir, ["check", "a"], { now: T(40) });
  const line = 'First check: 2026-12-24 10:00 UTC, need "Quiet headphones for the train". For a new request, use a new name.';
  assert.deepEqual([second.out[0], second.out[1], third.out[0], third.out[1]], ["Check 2. 1 rule is broken.", line, "Check 3. 1 rule is broken.", line]);
  assert.deepEqual([second.out.at(-1), third.out.at(-1)], ["Helper returns seen: 0. Not readable: 0.", "Do not correct again. Run finish."]);
  assert.deepEqual(json(join(request(dir, "a"), "session.json")), { ...first, checks: 3 });
  // A typed block "recorded" is of nobody: only a save writes it.
  draft(dir, "b", { ...recordOf(), recorded: { at: T(0), discern_version: "0.2.0" } });
  assert.equal(run(dir, ["check", "b"]).code, 0);
  assert.ok(!("recorded" in json(join(request(dir, "b"), "session.json")).first));
});

test("two requests that were checked in the same second have different ids and do not touch each other", () => {
  const dir = newStore();
  for (const name of ["a", "b", "c"]) { draft(dir, name); run(dir, ["check", name]); }
  const ids = ["a", "b", "c"].map((name) => json(join(request(dir, name), "session.json")).id);
  assert.deepEqual(ids, ["", "-2", "-3"].map((end) => `20261224T100000Z-quiet-headphones-for-the-train${end}`));
  // A save without a session looks at the open requests too, in small and large letters.
  assert.equal(recordRun(recordOf(), { storeDir: dir, now: T(0) }).id, `${ids[0]}-4`);
  const other = filesIn(request(dir, "b"));
  rmSync(request(dir, "c"), { recursive: true });
  assert.equal(run(dir, ["finish", "a"], { now: T(9) }).code, 0);
  assert.deepEqual([filesIn(request(dir, "b")), existsSync(request(dir, "a"))], [other, false]);
  assert.equal(run(dir, ["finish", "b"], { now: T(9) }).code, 0);
  assert.deepEqual(runs(dir).sort(), [ids[0], ids[1], `${ids[0]}-4`].sort());
});

test("a new id differs from the ids of the rows in the list, also if the files of their runs are gone", () => {
  const dir = newStore(), { id } = recordRun(recordOf(), { storeDir: dir, now: T(0) });
  for (const [name] of Object.entries(filesIn(join(dir, "runs")))) if (name.includes(id)) rmSync(name);
  draft(dir, "a");
  run(dir, ["check", "a"]);
  assert.equal(json(join(request(dir, "a"), "session.json")).id, `${id}-2`);
  assert.equal(run(dir, ["finish", "a"], { now: T(9) }).code, 0);
  assert.deepEqual(rows(dir), [id, `${id}-2`]);
});

test("the report says how many checks ran, and finish is no check", () => {
  const TEXT = { 0: "The agent ran no check before this report.", 1: "The agent ran 1 check.", 2: "The agent ran 2 checks.", 5: "The agent ran 5 checks. The method permits 3." };
  for (const [count, text] of Object.entries(TEXT)) {
    const dir = newStore();
    draft(dir, "a");
    for (let n = 0; n < Number(count); n++) run(dir, ["check", "a"]);
    const { code, out } = run(dir, ["finish", "a"]), [id] = runs(dir);
    assert.equal(code, 0);
    const checks = json(join(dir, "runs/checks", `${id}.json`));
    assert.deepEqual([checks.checks, checks.started, checks.first_broken, checks.changes, checks.earlier, checks.returns], [Number(count), T(0), [], [], [], []]);
    assert.deepEqual(factsOf(out.find(isReport)).filter((line) => line.includes("The agent ran")), [text]);
    const saved = readFileSync(join(dir, "runs", `${id}.md`), "utf8");
    assert.deepEqual([saved, json(join(dir, "runs", `${id}.json`)).recorded.returns], [`${out.find(isReport)}\n`, { seen: 0, unreadable: 0 }]);
    rebuildIndex({ storeDir: dir });
    assert.equal(readFileSync(join(dir, "runs", `${id}.md`), "utf8"), saved);
  }
  const dir = newStore(), { id } = recordRun(recordOf(), { storeDir: dir, now: T(0) });
  for (const again of [false, true]) {
    if (again) rebuildIndex({ storeDir: dir });
    assert.ok(!readFileSync(join(dir, "runs", `${id}.md`), "utf8").includes("The agent ran"));
  }
  const { started, checks } = json(join(dir, "runs/checks", `${id}.json`));
  assert.deepEqual([started, checks], [null, null]);
});

test("a session file that is damaged or has another form changes nothing and gives code 2", () => {
  const dir = newStore();
  draft(dir, "a");
  writeFileSync(join(request(dir, "a"), "returns/teardown-1.json"), "{}");
  run(dir, ["check", "a"]);
  const path = join(request(dir, "a"), "session.json"), good = json(path);
  const NONE = { id: null, started: null, checks: 0, first: null, first_broken: [] };
  const bad = [readFileSync(path, "utf8").slice(0, 80), "null", "[]", ...[{ format: 2 }, { id: "../../x" }, { id: "a/b" }, { id: "con" }, { id: 7 }, { id: null }, { ...NONE, checks: 1 }, { ...NONE, started: T(1) }, { ...NONE, first: recordOf() }, { ...NONE, first_broken: ["price.max"] }, { started: "today" }, { started: null },
    { checks: -1 }, { checks: "1" }, { checks: 1.5 }, { first: null }, { first: [] }, { first_broken: null }, { first_broken: ["<b>"] }, { returns: null }, { returns: [{}] },
    { returns: [{ name: "reader-1", sha256: null, shape_ok: false, readable: false }] }, { returns: [{ name: "teardown-1", sha256: 1, shape_ok: false, readable: false }] }].map((change) => JSON.stringify({ ...good, ...change }))];
  for (const text of bad) {
    writeFileSync(path, text);
    const before = filesIn(dir);
    for (const words of [["check", "a"], ["finish", "a"], ["return", "a", "teardown-1"]]) assert.deepEqual(run(dir, words), { code: 2, out: [SESSION_FAULT], err: [] }, text.slice(0, 200));
    assert.deepEqual(filesIn(dir), before, text.slice(0, 200));
  }
  writeFileSync(path, JSON.stringify({ ...good, ...NONE }));
  assert.equal(run(dir, ["check", "a"]).out[0], "Check 1. No rule is broken.");
});

test("a check that cannot be counted keeps its code and says so, and finish then saves nothing", () => {
  const dir = newStore();
  draft(dir, "a"); draft(dir, "b", recordOf(PRICE));
  for (const [name, code] of [["a", 0], ["b", 1]]) {
    const { code: got, out } = run(dir, ["check", name], noSession);
    assert.deepEqual([got, out.at(-1)], [code, "This check was not counted: the folder cannot be written (EACCES)."]);
  }
  const before = filesIn(dir), { code, out } = run(dir, ["finish", "a"], noSession);
  assert.equal(code, 3);
  assert.deepEqual([out.length, out[1]], [2, "Not saved: the folder cannot be written (EACCES). The draft is still there."]);
  assert.ok(out[0].startsWith("**Check: no broken rule.** Not saved: the folder cannot be written (EACCES). The check does not prove"), out[0]);
  assert.deepEqual(filesIn(dir), before);
  // The same if a check was counted before, because a later one can be missing in the number.
  run(dir, ["check", "a"]);
  assert.equal(run(dir, ["finish", "a"], noSession).code, 3);
  // The names of other runs decide about the id, and nobody reads them through a link.
  const linked = newStore();
  draft(linked, "a");
  symlinkSync(join(dir, "runs"), join(linked, "runs/checks"), "junction");
  const why = "runs/checks is a link. Discern follows no link inside the store folder";
  assert.deepEqual([run(linked, ["check", "a"]).out.at(-1), run(linked, ["finish", "a"]).out.at(-1)], [`This check was not counted: ${why}.`, `Not saved: ${why}. The draft is still there.`]);
});

// --- Earlier work on the same request ---------------------------------------------------------------------------------------------------

const earlierIn = (report) => factsOf(report).filter((line) => line.startsWith("An earlier "));
test("the report names the newest open request and the newest saved run with the same need", () => {
  const dir = newStore(), at = (hour) => `2026-12-24T${String(hour).padStart(2, "0")}:00:00.000Z`;
  const save = (hour, rec, more = {}) => recordRun(rec, { storeDir: dir, now: at(hour), ...more }).id;
  save(1, recordOf());
  const old = save(2, recordOf()), newest = save(3, recordOf(PRICE)), other = save(4, withNeed("Another need"));
  for (const [name, hour, rec] of [["one", 5, recordOf()], ["two", 6, withNeed(" quiet  HEADPHONES for the train", PRICE)], ["three", 7, withNeed("Another need")]]) {
    draft(dir, name, rec);
    run(dir, ["check", name], { now: at(hour) });
  }
  draft(dir, "never-checked"); writeFileSync(join(request(dir, "never-checked"), "session.json"), JSON.stringify({ format: 1, id: null, started: null, checks: 0, first: null, first_broken: [], returns: [] }));
  draft(dir, "only-finished"); run(dir, ["finish", "only-finished"], { now: at(8), rename: badRename((to) => to.includes("/runs/checks/")) });
  draft(dir, "mine", recordOf());
  const report = reportIn(run(dir, ["finish", "mine"], { now: at(9) }));
  assert.deepEqual(earlierIn(report), ["An earlier check of this request was not finished. It had 1 broken rule (price).", `An earlier run of this request is saved as ${newest}. It had 1 broken rule (price).`]);
  const mine = runs(dir).find((id) => id.startsWith("20261224T090000Z")), checks = json(join(dir, "runs/checks", `${mine}.json`));
  assert.deepEqual(checks.earlier, [{ kind: "session", id: null, rules: ["price"] }, { kind: "run", id: newest, rules: ["price"] }]);
  // The lines are made one time. They stay if the other request and the other run are gone.
  const path = join(dir, "runs/checks", `${mine}.json`), bytes = readFileSync(path);
  rmSync(request(dir, "two"), { recursive: true });
  for (const name of readdirSync(join(dir, "runs"))) if (name.startsWith(newest)) rmSync(join(dir, "runs", name));
  rebuildIndex({ storeDir: dir });
  assert.deepEqual([readFileSync(path), earlierIn(readFileSync(join(dir, "runs", `${mine}.md`), "utf8"))], [bytes, earlierIn(report)]);

  // One that broke no rule, one whose session is saved, and what stands outside of the 24 hours.
  const again = (name, now, rec = recordOf()) => { draft(dir, name, rec); return earlierIn(reportIn(run(dir, ["finish", name], { now }))); };
  assert.deepEqual(again("later", at(10)), ["An earlier check of this request was not finished. It had no broken rule.", `An earlier run of this request is saved as ${mine}. It had no broken rule.`]);
  assert.deepEqual(again("next-day", "2026-12-25T10:00:00.001Z"), []);
  assert.deepEqual(again("before", at(0)), []);
  assert.deepEqual(again("another", at(11), withNeed("Another need")), ["An earlier check of this request was not finished. It had no broken rule.", `An earlier run of this request is saved as ${other}. It had no broken rule.`]);
  assert.ok(old < newest);
});

test("an older run without a check, a run with no row and a run with a damaged features file count too", () => {
  const start = () => { const dir = newStore(), id = recordRun(recordOf(PRICE), { storeDir: dir, now: T(0) }).id; draft(dir, "a"); return { dir, id, path: (end) => join(dir, "runs", id + end) }; };
  const linesAfter = ({ dir }, now = T(9)) => earlierIn(reportIn(run(dir, ["finish", "a"], { now })));
  const plain = ({ id }) => [`An earlier run of this request is saved as ${id}.`];
  // A features file that is cut, is of another run or has another form says nothing about the rules.
  for (const damage of [(text) => text.slice(0, 1), (text) => JSON.stringify({ ...JSON.parse(text), id: "20260101T000000Z-other" }), (text) => JSON.stringify({ ...JSON.parse(text), need: 5 })]) {
    const damaged = start(), path = damaged.path(".features.compare.json");
    writeFileSync(path, damage(readFileSync(path, "utf8")));
    assert.deepEqual(linesAfter(damaged), plain(damaged), String(damage));
  }
  // Version 0.2.0 wrote no block "recorded" and no checks file.
  const old = start(), { recorded: _, ...rec } = json(old.path(".json"));
  writeFileSync(old.path(".json"), JSON.stringify({ ...rec, offers: [] })); rmSync(join(old.dir, "runs/checks"), { recursive: true }); rebuildIndex({ storeDir: old.dir });
  assert.deepEqual(linesAfter(old), plain(old));
  // With no row, and with a list that nobody can use, the time comes from the run file, and from the id only if it holds none.
  for (const lose of [(dir) => writeFileSync(join(dir, "index.json"), "[]"), (dir) => writeFileSync(join(dir, "index.json"), "{"), (dir) => rmSync(join(dir, "index.json"))]) {
    const one = start(); lose(one.dir);
    assert.deepEqual(linesAfter(one), [`${plain(one)[0]} It had 1 broken rule (price).`]);
    const late = start(); lose(late.dir);
    writeFileSync(late.path(".json"), JSON.stringify({ ...json(late.path(".json")), recorded: { at: "2026-12-20T10:00:00.000Z", discern_version: "0.3.0" } }));
    assert.deepEqual(linesAfter(late), []);
    const none = start(); lose(none.dir);
    writeFileSync(none.path(".json"), JSON.stringify({ ...json(none.path(".json")), recorded: undefined }));
    assert.equal(linesAfter(none).length, 1);
  }
  // A row decides the time, so a run file of another time does not.
  const listed = start(), list = json(join(listed.dir, "index.json"));
  writeFileSync(join(listed.dir, "index.json"), JSON.stringify(list.map((row) => ({ ...row, timestamp: "2026-12-20T10:00:00.000Z" }))));
  assert.deepEqual(linesAfter(listed), []);
});

test("a request whose run is saved already is no other request, and a run never names itself", () => {
  const dir = newStore(), held = { rename: badRename((_, from) => from.endsWith("/drafts/a"), "EIO") };
  draft(dir, "a"); run(dir, ["check", "a"]);
  assert.equal(run(dir, ["finish", "a"], { now: T(5), ...held }).code, 0);
  const [id] = runs(dir);
  assert.ok(existsSync(join(request(dir, "a"), "session.json")));
  draft(dir, "b");
  assert.deepEqual(earlierIn(reportIn(run(dir, ["finish", "b"], { now: T(9) }))), [`An earlier run of this request is saved as ${id}. It had no broken rule.`]);
  assert.deepEqual(earlierIn(reportIn(run(dir, ["finish", "a"], { now: T(10) }))), []);
});

test("the newest open request counts by its time and not by its name, and only the need of the saved record is compared", () => {
  const dir = newStore(), at = (hour) => `2026-12-24T${String(hour).padStart(2, "0")}:00:00.000Z`, [before, now] = ["The need of the first check", "The need of the saved record"];
  recordRun(withNeed(before), { storeDir: dir, now: at(1) });
  const { id } = recordRun(withNeed(now, PRICE), { storeDir: dir, now: at(2) });
  for (const [name, hour, rec] of [["a", 6, withNeed(now, PRICE)], ["z", 5, withNeed(now)], ["zz", 7, withNeed(before)], ["mine", 8, withNeed(before)]]) { draft(dir, name, rec); run(dir, ["check", name], { now: at(hour) }); }
  draft(dir, "mine", withNeed(now));
  assert.deepEqual(earlierIn(reportIn(run(dir, ["finish", "mine"], { now: at(9) }))), [
    "An earlier check of this request was not finished. It had 1 broken rule (price).", `An earlier run of this request is saved as ${id}. It had 1 broken rule (price).`]);
});

test("a file with a value of a wrong type is no earlier work, and the run is saved", () => {
  const dir = newStore(), odd = { toString: 1, valueOf: 1 };
  writeFileSync(join(dir, "runs/20261224T090000Z-need.json"), JSON.stringify(withNeed(odd)));
  writeFileSync(join(dir, "runs/20261224T090000Z-time.json"), JSON.stringify({ ...recordOf(), recorded: { at: odd } }));
  writeFileSync(join(dir, "runs/20261224T090000Z-null.json"), "null");
  draft(dir, "odd"); run(dir, ["check", "odd"]);
  const path = join(request(dir, "odd"), "session.json");
  writeFileSync(path, JSON.stringify({ ...json(path), first: withNeed(odd) }));
  draft(dir, "a");
  const { code, out } = run(dir, ["finish", "a"], { now: T(9) });
  assert.deepEqual([code, earlierIn(reportIn({ out }))], [0, []], out.at(-1));
});

// --- finish -----------------------------------------------------------------------------------------------------------------------------

const pageHtml = ({ need }) => `<p>${need}</p>`;
const reindexOf = (dir) => `Run: node tools/store.mjs reindex --store "${shown(dir)}"`;

test("finish prints the two places, the report, what is true about the store and each step that failed, and the rest as an error", () => {
  const dir = newStore();
  draft(dir, "a");
  run(dir, ["check", "a"]);
  const [id] = [json(join(request(dir, "a"), "session.json")).id], file = (end) => shown(join(dir, "runs", id + end));
  // A broken run file, a row that fits no run, a git repository above the store, a record without a comparison, and a list that stays.
  writeFileSync(join(dir, "runs/20260101T000000Z-broken.json"), "{");
  recordRun(recordOf(), { storeDir: dir, now: "2026-11-01T10:00:00.000Z" });
  writeFileSync(join(dir, "index.json"), JSON.stringify(json(join(dir, "index.json")).map((row) => ({ ...row, pick: "Another" }))));
  mkdirSync(join(dir, ".git"));
  const git = "This store is inside a git repository. Runs can hold private text. Check that git ignores this folder.";
  const { code, out, err } = run(dir, ["finish", "a"], { pageHtml, makeComparison: () => { throw new TypeError("x"); } });
  assert.deepEqual([code, out.length], [0, 5]);
  assert.deepEqual([out[0], out[1], out[3], out[4]], [`Saved report: ${file(".md")}`, `Visual page: ${file(".html")}`,
    `1 earlier run is not in the list of runs. reindex adds it or names its fault. ${reindexOf(dir)}`, git]);
  assert.ok(out[2].startsWith(`**Check: no broken rule.** Run ${id}, saved by Discern ${RUNNING}. The check does not prove that a claim is true.\n\n`));
  assert.equal(`${out[2]}\n`, readFileSync(join(dir, "runs", `${id}.md`), "utf8"));
  assert.deepEqual(err, ["No comparison was made, because an unexpected error stopped it (TypeError)."]);
  assert.ok(!existsSync(request(dir, "a")));

  // The page that the program makes has its line too. A run that is not saved names no place, and the warning about git stays.
  draft(dir, "b");
  writeFileSync(join(dir, "index.json"), "{");
  const plain = run(dir, ["finish", "b"], { now: T(5) });
  assert.ok(plain.out[1].startsWith("Visual page: "));
  assert.deepEqual([plain.code, plain.err, plain.out.length, ...plain.out.slice(3)], [0, [], 5, git, `Saved. The list of runs was not updated (damaged). ${reindexOf(dir)}`]);
  draft(dir, "c");
  const unsaved = run(dir, ["finish", "c"], { now: T(6), pageHtml, rename: badRename((to) => to.endsWith(".md")) });
  assert.deepEqual([unsaved.code, unsaved.err, unsaved.out.length, ...unsaved.out.slice(1)], [3, [], 3, git, "Not saved: the folder cannot be written (EIO). The draft is still there."]);
  assert.ok(unsaved.out[0].startsWith("**Check: no broken rule.** Not saved: the folder cannot be written (EIO). The check does not prove"));
  // Something else in the place of the page: the page is not named, and the error output says why.
  draft(dir, "d");
  run(dir, ["check", "d"], { now: T(7) });
  mkdirSync(join(dir, "runs", `${id.replace("100000Z", "100007Z")}.html`));
  const taken = run(dir, ["finish", "d"], { now: T(8), pageHtml });
  assert.ok(taken.code === 0 && !taken.out.some((text) => text.startsWith("Visual page:")) && taken.err.some((line) => line.includes(".html stays as it is")), taken.err.join());
});

/** Each step of a save by the file that its rename makes. The folder of the request is the last one. */
const STEPS = [
  ["the checks file", (to) => to.includes("/runs/checks/")], ["the report", (to) => to.endsWith(".md")], ["the comparison", (to) => /\/[^.]+\.compare\.json$/.test(to)],
  ["the features file", (to) => to.endsWith(".features.compare.json")], ["the run file", (to) => /\/runs\/[^./]+\.json$/.test(to)],
  ["the list", (to) => to.endsWith("/index.json")], ["the page", (to) => to.endsWith(".html")],
];
const NOT_SAVED = "Not saved: the folder cannot be written (EIO). The draft is still there.";
test("a fault before or after each step has its line, and the next finish or reindex completes the run", () => {
  for (const [step, [what, hit]] of STEPS.entries()) for (const isDone of [false, true]) {
    const dir = newStore(), at = `${what}, fault ${isDone ? "after" : "before"} the rename`;
    draft(dir, "a");
    run(dir, ["check", "a"]);
    const { id } = json(join(request(dir, "a"), "session.json"));
    const rename = (from, to) => { if (!hit(shown(to))) return renameSync(from, to); if (isDone) renameSync(from, to); throw failing("EIO"); };
    const first = run(dir, ["finish", "a"], { now: T(5), pageHtml, rename }), isSaved = step > 4;
    assert.equal(first.code, isSaved ? 0 : 3, at);
    const line = [`Saved. The list of runs was not updated (EIO). ${reindexOf(dir)}`, `Saved. The visual page could not be made (EIO). ${reindexOf(dir)}`][step - 5] ?? NOT_SAVED;
    assert.deepEqual([first.out.at(-1), first.out.filter((text) => /^(?:Not s|S)aved[.:] /.test(text)).length], [line, 1], at);
    assert.equal(existsSync(request(dir, "a")), !isSaved, at);
    assert.equal(first.out.some((text) => text.startsWith("Visual page: ")), step === 5, at);
    const second = run(dir, ["finish", "a"], { now: T(9), pageHtml });
    if (isSaved) assert.deepEqual(second, { code: 2, out: ["No draft with this name. If it was saved, its run file is in runs/ of the store."], err: [] }, at);
    else assert.deepEqual([second.code, second.out[0], second.err], [0, `Saved report: ${shown(join(dir, "runs", `${id}.md`))}`, []], at);
    assert.equal(captured(() => storeMain(["reindex", "--store", dir])).code, 0, at);
    assert.deepEqual([runs(dir), rows(dir), existsSync(request(dir, "a"))], [[id], [id], false], at);
  }
});

test("if the list and the page cannot be written there are two lines, and the draft is gone", () => {
  const dir = newStore();
  draft(dir, "a");
  const { code, out } = run(dir, ["finish", "a"], { pageHtml, rename: badRename((to) => /index\.json$|\.html$/.test(to)) });
  assert.deepEqual([code, ...out.slice(2)], [0, `Saved. The list of runs was not updated (EIO). ${reindexOf(dir)}`, `Saved. The visual page could not be made (EIO). ${reindexOf(dir)}`]);
  assert.ok(!existsSync(request(dir, "a")));
});

test("a draft that stays after the save is deleted by the next finish, which prints the saved report", () => {
  for (const loses of [false, true]) {
    const dir = newStore();
    draft(dir, "a");
    const rename = badRename((to, from) => from.endsWith("/drafts/a") || (loses && to.endsWith("index.json")), "EIO");
    const first = run(dir, ["finish", "a"], { pageHtml, rename }), [id] = runs(dir), page = `${id}.html`;
    assert.deepEqual([first.code, first.out.at(-1), rows(dir)], [0, `Saved. The draft folder could not be deleted: ${shown(request(dir, "a"))} (EIO).`, loses ? [] : [id]]);
    // The next finish prints the file, and makes no new report.
    const report = `${first.out[2]}\nA line that only the file has.`;
    writeFileSync(join(dir, "runs", `${id}.md`), `${report}\n`);
    const before = filesIn(join(dir, "runs"));
    // Nothing else is written, also if the page is not there any more.
    if (loses) { rmSync(join(dir, "runs", page)); delete before[shown(join(dir, "runs", page))]; }
    const second = run(dir, ["finish", "a"], { now: T(9), pageHtml });
    assert.deepEqual([second.code, second.out, second.err], [0, [...first.out.slice(0, 2), report].filter((text) => !(loses && text.startsWith("Visual page:"))), []]);
    assert.deepEqual([rows(dir), existsSync(request(dir, "a"))], [[id], false]);
    assert.deepEqual(filesIn(join(dir, "runs")), Object.fromEntries(Object.entries(before).filter(([name]) => !name.includes("/drafts/a"))));
  }
});

test("a draft that was renamed and not deleted is named with its new name", () => {
  const dir = newStore(), real = disk.rmSync;
  draft(dir, "a");
  disk.rmSync = (path, options) => { if (options?.recursive) throw failing("EIO"); return real(path, options); };
  let first;
  try { first = run(dir, ["finish", "a"]); } finally { disk.rmSync = real; }
  const [left] = readdirSync(join(dir, "runs")).filter((name) => name.startsWith(".tmp-"));
  assert.deepEqual([first.code, first.out.at(-1)], [0, `Saved. The draft folder could not be deleted: ${shown(join(dir, "runs", left))} (EIO).`]);
  assert.equal(run(dir, ["finish", "a"]).code, 2);
  assert.ok(captured(() => storeMain(["reindex", "--store", dir])).out.includes(`Left by a crash: runs/${left}. Delete it when no Discern command runs.`));
  assert.equal(runs(dir).length, 1);
});

test("after a stop at any step of finish the next one saves the run one time", () => {
  const start = () => { const dir = newStore(); draft(dir, "a"); run(dir, ["check", "a"]); return dir; };
  /** Runs finish. From step "at" on nothing reaches the disk any more, as if the process had stopped there. */
  const stopped = (dir, at) => {
    const real = { ...disk };
    let steps = 0;
    for (const name of Object.keys(disk)) disk[name] = (...args) => { if (typeof args[0] === "string" && !args[0].startsWith(dir)) return real[name](...args); if (steps++ >= at) throw failing("EIO"); return real[name](...args); };
    try { run(dir, ["finish", "a"], { now: T(5), pageHtml }); } finally { Object.assign(disk, real); }
    return steps;
  };
  const count = stopped(start(), Infinity);
  assert.ok(count > 40);
  for (let at = 0; at < count; at++) {
    const dir = start(), { id } = json(join(request(dir, "a"), "session.json"));
    stopped(dir, at);
    const isOpen = existsSync(request(dir, "a"));
    assert.ok(isOpen || runs(dir).length === 1, `step ${at}: the draft is gone, and no run is there`);
    assert.equal(run(dir, ["finish", "a"], { now: T(9), pageHtml }).code, isOpen ? 0 : 2, `step ${at}`);
    rebuildIndex({ storeDir: dir });
    assert.deepEqual([runs(dir), rows(dir), existsSync(request(dir, "a"))], [[id], [id], false], `step ${at}`);
  }
});

test("the same id with another record stays as it is", () => {
  const dir = newStore();
  draft(dir, "a");
  run(dir, ["finish", "a"], { rename: badRename((_, from) => from.endsWith("/drafts/a")) });
  const before = filesIn(dir);
  writeFileSync(join(request(dir, "a"), "record.json"), JSON.stringify(recordOf(PRICE)));
  const { code, out } = run(dir, ["finish", "a"], { now: T(9) });
  assert.deepEqual([code, out.length, out[1]], [3, 2, "This run was already saved with other content. Give the request a new name."]);
  assert.match(out[0].split("\n")[0], /^\*\*WARNING: .+\*\* Not saved: this run was already saved with other content\.$/);
  assert.deepEqual(earlierIn(out[0]), []); // the saved run has the same need, and it is this request
  const now = filesIn(dir), own = shown(join(request(dir, "a"), "record.json"));
  assert.deepEqual({ ...now, [own]: "" }, { ...before, [own]: "" });
});

test("the message of a system error never reaches the output, and its code does", () => {
  const dir = newStore(), message = "EACCES: permission denied, open 'C:\\Users\\sam\\secret'";
  draft(dir, "a");
  const calls = [["check", "a"], ["finish", "a"]].map((words) => run(dir, words, { rename: () => { throw failing("EACCES", message); } }));
  assert.deepEqual(calls.map(({ out }) => out.at(-1)), ["This check was not counted: the folder cannot be written (EACCES).", "Not saved: the folder cannot be written (EACCES). The draft is still there."]);
  for (const { out, err } of calls) assert.ok(!/sam|permission denied/.test([...out, ...err].join("\n")));
});

test("a store outside the Discern folder stands in the lines around the report and never in the report", () => {
  const dir = newStore();
  draft(dir, "a"); draft(dir, "b");
  const [saved, unsaved] = [run(dir, ["finish", "a"], { rename: badRename((to) => to.endsWith("index.json")) }), run(dir, ["finish", "b"], noSession)];
  for (const { out } of [saved, unsaved]) assert.ok(!out.find(isReport).includes(shown(dir)) && !out.find(isReport).includes(dir));
  assert.deepEqual([saved.out[0].includes(shown(dir)), saved.out.at(-1).endsWith(`--store "${shown(dir)}"`)], [true, true]);
  // A sign that a shell reads as an instruction does not stand in the command.
  const odd = join(base, "odd $(x)");
  draft(odd, "a");
  assert.deepEqual(run(odd, ["finish", "a"], { rename: badRename((to) => to.endsWith("index.json")) }).out.slice(-2),
    ["Saved. The list of runs was not updated (EIO). Run: node tools/store.mjs reindex --store <folder>", `The folder is: ${shown(odd)}`]);
});

test("the files of a deleted run hold no word of it any more", () => {
  const dir = newStore(), WORD = "Zyzzyva";
  draft(dir, "a", withNeed(WORD)); run(dir, ["check", "a"]);
  draft(dir, "a", withNeed(`${WORD} two`));
  run(dir, ["finish", "a"], { now: T(5), pageHtml });
  draft(dir, "left", withNeed(WORD)); run(dir, ["check", "left"], { now: T(6) });
  writeFileSync(join(request(dir, "left"), "returns/teardown-1.json"), WORD);
  writeFileSync(join(dir, "runs/.tmp-0a1b2c3d4e5f"), WORD);
  const [id] = runs(dir), holding = () => Object.entries(filesIn(dir)).filter(([name, text]) => (name + text).toLowerCase().includes(WORD.toLowerCase())).map(([name]) => name.slice(shown(dir).length + 1));
  const own = [".json", ".md", ".html", ".compare.json", ".features.compare.json"].map((end) => `runs/${id}${end}`);
  for (const name of [...own, `runs/checks/${id}.json`, "index.json", "runs/drafts/left/record.json", "runs/drafts/left/session.json", "runs/drafts/left/returns/teardown-1.json", "runs/.tmp-0a1b2c3d4e5f"])
    assert.ok(holding().includes(name), name);
  for (const name of [...own, `runs/checks/${id}.json`, "runs/drafts/left", "runs/.tmp-0a1b2c3d4e5f"]) rmSync(join(dir, name), { recursive: true });
  assert.equal(captured(() => storeMain(["reindex", "--store", dir])).code, 0);
  assert.deepEqual(holding(), []);
});

test("for a store inside the Discern folder each text has short paths, and the report names files as a person in this folder does", async () => {
  // A copy of the program with its packages, because a test writes nothing into the repository.
  const copy = join(base, "whole-copy"), dir = join(copy, "store");
  for (const name of ["tools", "schemas", "VERSION", "package.json", "node_modules"]) cpSync(join(root, name), join(copy, name), { recursive: true, dereference: true, filter: (path) => !/[\\/]tests$/.test(path) });
  const { main: command } = await import(pathToFileURL(join(copy, "tools/discern.mjs")).href), call = (words, given) => captured(() => command(words, { now: T(0), ...given }));
  const many = recordOf(undefined, (rec) => { rec.framed_requirements.must_haves.push(...Array.from({ length: 9 }, (_, i) => `small ${i}`)); });
  mkdirSync(dir);
  draft(dir, "a");
  const checked = call(["check", "a"]), { id } = json(join(request(dir, "a"), "session.json"));
  draft(dir, "a", many);
  draft(dir, "b", recordOf(PRICE));
  mkdirSync(join(dir, "index.json")); // the list cannot be written
  const texts = [call(["ready"]), checked, call(["finish", "a"]), call(["check", "b"]), call(["finish", "b"], { rename: badRename((to) => /runs\/[^/]+\.json$/.test(to), "EACCES") }), call(["finish", "c"])];
  assert.deepEqual(texts.map((one) => one.code), [0, 0, 0, 1, 3, 2]);
  const all = texts.flatMap(({ out, err }) => [...out, ...err]).join("\n");
  for (const path of [copy, shown(copy), base, shown(base), "--store"]) assert.ok(!all.includes(path), path);
  assert.match(all, /^.*Run: node tools\/store\.mjs reindex$/m);
  for (const text of ["Store: store can be used.", `Saved report: store/runs/${id}.md`, `and 1 more, in store/runs/checks/${id}.json`, "The list of runs was not updated"]) assert.ok(all.replaceAll("\\", "").includes(text), `${text}\n${all}`);
});

// --- Without packages, and the real command -----------------------------------------------------------------------------------------------

test("without the packages check tests the rules, and finish prints a report that is not saved", () => {
  // A copy of the program without node_modules.
  const copy = join(base, "copy"), stores = newStore();
  for (const name of ["tools", "schemas", "VERSION", "package.json"]) cpSync(join(root, name), join(copy, name), { recursive: true, filter: (path) => !/[\\/]tests$/.test(path) });
  draft(stores, "a"); draft(stores, "b", recordOf(PRICE));
  writeFileSync(join(request(stores, "a"), "returns/teardown-1.json"), JSON.stringify({ agent: "teardown", results: [] }));
  const script = join(base, "without-packages.mjs");
  writeFileSync(script, `
import { renameSync } from "node:fs";
import { main } from ${JSON.stringify(pathToFileURL(join(copy, "tools/discern.mjs")).href)};
const results = [], { log } = console;
const held = { rename: (from, to) => { if (to.endsWith("session.json")) throw Object.assign(new Error("x"), { code: "EACCES" }); renameSync(from, to); } };
for (const [words, given] of [[["ready"]], [["check", "a"]], [["check", "b"]], [["return", "a", "teardown-1"]], [["check", "a"]], [["check", "a"], held], [["finish", "a"]], [["finish", "a"]]]) {
  const out = [];
  console.log = (text) => out.push(text);
  results.push({ code: main([...words, "--store", process.argv[2]], given), out });
}
log(JSON.stringify(results));
`);
  const { stdout, stderr } = spawnSync(process.execPath, [script, stores], { cwd: base, encoding: "utf8" });
  assert.equal(stderr, "");
  const [ready, good, price, returned, second, third, finish, again] = JSON.parse(stdout);
  const untested = 'The data format was not tested: run "npm install".', stop = "Do not correct again. Run finish.";
  assert.deepEqual([ready.code, ready.out[1]], [3, 'Packages: missing. Run "npm install" in the Discern folder.']);
  assert.deepEqual([good.code, good.out[0], good.out.at(-1)], [0, "Check 1. No rule is broken.", untested]);
  assert.deepEqual([price.code, price.out[0], price.out.at(-1)], [1, "Check 1. 1 rule is broken.", untested]);
  assert.deepEqual([returned.code, returned.out.at(-1)], [3, 'The form was not tested: run "npm install".']);
  assert.deepEqual([second.out[0], second.out.at(-2)], ["Check 2. No rule is broken.", "Helper returns seen: 1. Not readable: 0."]);
  assert.deepEqual([third.code, ...third.out.slice(-3)], [0, untested, "This check was not counted: the folder cannot be written (EACCES).", stop]);
  const reason = 'the data format was not tested. Run "npm install" in the Discern folder, then run the same command again';
  assert.deepEqual([finish.code, finish.out.length, finish.out[1]], [3, 2, `Not saved: ${reason}. The draft is still there.`]);
  assert.ok(finish.out[0].startsWith(`**Check: no broken rule.** Not saved: ${reason}. `));
  assert.ok(finish.out[0].includes("- The agent ran 2 checks."));
  assert.deepEqual(again, finish);
  assert.deepEqual([json(join(request(stores, "a"), "session.json")).checks, runs(stores)], [2, []]);
});

test("the real command writes only into the store that it gets, from any folder", () => {
  const dir = newStore(), own = () => (existsSync(join(root, "store")) ? readdirSync(join(root, "store"), { recursive: true }).sort() : []);
  draft(dir, "a", recordOf(PRICE));
  const before = own();
  const call = (...words) => { const { status, stdout, stderr } = spawnSync(process.execPath, [join(root, "tools/discern.mjs"), ...words, "--store", `../${dir.split(/[\\/]/).at(-1)}`], { cwd: dir, encoding: "utf8" }); return [status, stdout.split("\n")[0], stderr]; };
  assert.deepEqual(call("check", "a"), [1, "Check 1. 1 rule is broken.", ""]);
  const [code, line, err] = call("finish", "a"), [id] = runs(dir);
  assert.deepEqual([code, line, err], [0, `Saved report: ${shown(join(dir, "runs", `${id}.md`))}`, ""]);
  assert.deepEqual(call("other").slice(0, 2), [2, ""]);
  assert.deepEqual([own(), rows(dir)], [before, [id]]);
});
