// The store: a save that is never half done and changes only its own run, and a reindex that makes everything
// else again and that one bad file cannot stop.
//
// The stores go into a temporary folder. Set DISCERN_KEEP_STORES to a new folder to keep them, for example
// to open each one with an older viewer. Folders that start with "raw-" hold on purpose what such a viewer cannot show.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import {
  cpSync, existsSync, lstatSync, lutimesSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync,
  rmSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { basename, dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { disk, findStore, main, makeId, rebuildIndex, recordRun, temporaryName } from "../store.mjs";
import { cleanText, commandLines, idProblem } from "../clean.mjs";
import { buildComparison, ComparisonUnavailable } from "../compare.mjs";
import { RULES } from "../lines.mjs";
import { renderReport } from "../render.mjs";
import { evaluate } from "../rules.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => disk.readFileSync(p, "utf8"); // through the object of the store, so asSystem holds for it too
const json = (p) => JSON.parse(read(p));
const copy = (o) => JSON.parse(JSON.stringify(o));
const hash = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
const golden = (name) => json(join(root, "evals/golden", `${name}.json`));
const headphones = golden("electronics-headphones");
const VERSION = read(join(root, "VERSION")).trim();

const keep = process.env.DISCERN_KEEP_STORES;
const base = realpathSync(keep ? (mkdirSync(keep, { recursive: true }), keep) : mkdtempSync(join(tmpdir(), "discern-store-")));
after(() => { if (!keep) rmSync(base, { recursive: true, force: true }); });
const newStore = (name) => { const dir = join(base, name); mkdirSync(join(dir, "runs"), { recursive: true }); return dir; };
const inRuns = (dir, name) => join(dir, "runs", name);
const rows = (dir) => json(join(dir, "index.json"));
const shown = (path) => (process.platform === "win32" ? path.replaceAll("\\", "/") : path);
const linkTo = (target, path) => symlinkSync(target, path, "junction"); // a junction on Windows, else a symbolic link
const temporary = (dir) => readdirSync(join(dir, "runs")).filter((f) => f.startsWith(".tmp-"));
const cli = (args, cwd = base, tool = join(root, "tools/store.mjs")) => {
  const r = spawnSync(process.execPath, [tool, ...args], { cwd, encoding: "utf8" });
  return { status: r.status, out: r.stdout, err: r.stderr };
};
/** The exit code and the lines of a command that runs in this process, so that a fault can be put in. */
function command(...args) {
  const out = [], err = [], { log, error } = console;
  Object.assign(console, { log: (line) => out.push(line), error: (line) => err.push(line) });
  try { return { code: main(args), out, err }; } finally { Object.assign(console, { log, error }); }
}

const MARKS = (count) => `Marks: ${count} ${count === 1 ? "run" : "runs"} checked. 0 with a broken rule about a pick, 0 record only, 0 old.`;
/** What reindex gives, without its last line, which counts the runs with a broken rule. */
function reindexOf(dir) {
  const { code, out, err } = command("reindex", "--store", dir);
  assert.match(out.at(-1), /^Marks: \d+ runs? checked\. \d+ with a broken rule about a pick, \d+ record only, \d+ old\./);
  return { code, out: out.slice(0, -1), err };
}

// What a 0.2 viewer reads must fit the schemas of 0.2.0.
const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const [oldIndex, oldCompare] = ["store-index", "store-compare"].map((n) => ajv.compile(json(join(root, `evals/compat/0.2.0/${n}.schema.json`))));
function fitsOldViewer(dir) {
  const list = rows(dir);
  assert.ok(oldIndex(list), JSON.stringify(oldIndex.errors));
  for (const row of list) {
    assert.equal("compare" in row, existsSync(inRuns(dir, `${row.id}.compare.json`)), `${row.id}: the row and the file disagree`);
    if (row.compare) assert.ok(oldCompare(json(join(dir, row.compare))), JSON.stringify(oldCompare.errors));
  }
  return list;
}
const save = (dir, rec, second = 0, more = {}) =>
  recordRun(rec, { storeDir: dir, now: `2026-12-24T10:00:${String(second).padStart(2, "0")}.250Z`, ...more });

/** Another pick under the same id, as if somebody changed the run file. */
function changePick(path) {
  const rec = json(path);
  const plain = ({ product, maker, durable_ids }) => ({ product, maker, ...(durable_ids ? { durable_ids } : {}) });
  [rec.pick, rec.runners_up[0]] = [plain(rec.runners_up[0]), plain(rec.pick)];
  writeFileSync(path, JSON.stringify(rec));
  return rec.pick.product;
}

/** Runs `action` while `other` stands in the place of one function that the store uses. It gets the real function first. */
function withOther(name, other, action) {
  const real = disk[name];
  disk[name] = (...args) => other(real, ...args);
  try { return action(); } finally { disk[name] = real; }
}
/** Runs `action` while one function that the store uses fails with `code` for each call that `hit` picks. */
const withFault = (name, hit, code, action) => withOther(name, (real, path, ...rest) => {
  if (hit(String(path), ...rest)) throw Object.assign(new Error(`${code}: ${path}`), { code, path });
  return real(path, ...rest);
}, action);

const theirs = () => golden("gift-recipient");
const clothes = () => golden("clothing-natural-materials");
const reindexCommand = (dir) => `Run: node tools/store.mjs reindex --store "${shown(dir)}"`;
const NOT_LISTED = { 1: "1 earlier run is not in the list of runs. reindex adds it or names its fault.", 2: "2 earlier runs are not in the list of runs. reindex adds them or names their faults.",
  3: "3 earlier runs are not in the list of runs. reindex adds them or names their faults." };
const notUpdated = (why, dir) => `Saved. The list of runs was not updated (${why}). ${reindexCommand(dir)}`;
const NOT_MADE = (code) => ({ file: "index.json", reason: `The list of runs was not made (${code}). Rows can be older than their reports. Run reindex again` });
const stays = (file, why) => `${file} stays as it is, because ${why}. Move it out of runs/, then run reindex again`;
const IS_LINK = "it is a link, and Discern follows no link inside the store folder";

const NO_CHECKS = (id) => `${id}: no checks file, so its report does not say what changed.`;

const OLDER = " (older form)"; // stands in a report or a comparison that an older version made of the same record
/** The result of the rules for a record, as a save or reindex works it out. */
const resultOf = (rec) => evaluate(rec, { version: rec.recorded?.discern_version });
const comparisonOf = (id, rec) => JSON.stringify({ ...buildComparison(resultOf(rec)), id }, null, 2) + "\n";
/** The report of a saved run. With its checks file it also says what changed since the save. */
function reportOf(dir, rec, id, { checks = null, noComparison = null } = {}) {
  const { discern_version: version } = rec.recorded ?? {};
  return renderReport(rec, { version, id, saved: true, store: dir, session: checks, delivered: checks?.delivered, no_comparison: noComparison, result: resultOf(rec) }) + "\n";
}
const NO_COMPARISON = /^There is no comparison file: (.*)\.$/m; // the reason stands in the report too
/** Each row opens a report of its own record, and the comparison that it names is the one of that record. Both may have the older form. */
function rowsFit(dir, at = "") {
  const list = rows(dir), text = (file) => read(join(dir, file)).replaceAll(OLDER, "");
  for (const row of list) {
    const rec = json(join(dir, row.json)), path = join(dir, "runs/checks", `${row.id}.json`), report = text(row.md);
    const checks = existsSync(path) ? json(path) : null; // where the system sees no large letters it can be the one of another id
    const [, noComparison] = report.match(NO_COMPARISON) ?? [];
    assert.equal(report, reportOf(dir, rec, row.id, { checks: checks?.id === row.id ? checks : null, noComparison }), `${at}: the report of ${row.id}`);
    if (!row.compare || !existsSync(join(dir, row.compare))) continue;
    assert.equal(text(row.compare), comparisonOf(row.id, rec), `${at}: the comparison of ${row.id}`);
    assert.ok(!NO_COMPARISON.test(report), `${at}: the report of ${row.id} says that there is no comparison`);
  }
  return list;
}
/** The text of index.json, of each entry in runs/ and of each checks file. For a link it is the place that it leads to. */
function filesIn(dir) {
  const inside = (folder) => (existsSync(join(dir, folder)) && lstatSync(join(dir, folder)).isDirectory() ? readdirSync(join(dir, folder)).map((name) => `${folder}/${name}`) : []);
  const files = [...inside("runs").filter((name) => name !== "runs/checks"), ...inside("runs/checks"), ...(existsSync(join(dir, "index.json")) ? ["index.json"] : [])];
  return Object.fromEntries(files.map((name) => {
    const path = join(dir, name), entry = lstatSync(path);
    return [name, entry.isSymbolicLink() ? readlinkSync(path) : entry.isDirectory() ? "a folder" : readFileSync(path, "latin1")];
  }));
}

// --- Reindex with a bad file ---------------------------------------------------------------------------
test("a broken run file does not stop the reindex of the others", () => {
  const dir = newStore("one-broken");
  const ids = ["electronics-headphones", "clothing-natural-materials", "gift-recipient"].map((n, i) => save(dir, golden(n), i).id);
  const broken = inRuns(dir, "20260701T000000Z-cut.json");
  writeFileSync(broken, read(inRuns(dir, `${ids[0]}.json`)).slice(0, 300));
  const files = [broken, ...ids.map((id) => inRuns(dir, `${id}.json`))];
  const before = files.map(hash);
  rmSync(join(dir, "index.json"));

  const r = cli(["reindex", "--store", dir]);
  assert.equal(r.status, 1);
  assert.match(r.out, /^reindexed 3$/m);
  assert.match(r.err, /^Skipped runs\/20260701T000000Z-cut\.json: it is not valid JSON\.$/m);
  assert.deepEqual(files.map(hash), before, "reindex changed a run file");
  assert.deepEqual(fitsOldViewer(dir).map((x) => x.id), ids);

  // A file that is JSON but no record, and a file name that no row can hold a path for.
  writeFileSync(inRuns(dir, "20260702T000000Z-other.json"), '{ "outcome": "RECOMMEND" }');
  const { count, problems } = rebuildIndex({ storeDir: dir });
  assert.equal(count, 3);
  assert.equal(problems.length, 2);
  assert.match(problems[1].reason, /^it does not fit the schema: .*required property 'beneficiary'/);
});

const canBeFile = (name) => process.platform !== "win32" || !/[\\/:\n]/.test(name);
test("the shared list says which names can be the id of a run", () => {
  const { good, bad, bad_in_node } = json(join(root, "evals/id-cases.json"));
  assert.ok(good.length >= 13 && bad.length >= 28 && bad_in_node.length >= 2);
  for (const id of good) assert.equal(idProblem(id), null, JSON.stringify(id));
  for (const id of [...bad, ...bad_in_node]) assert.equal(typeof idProblem(id), "string", JSON.stringify(id));

  const dir = newStore("raw-good-names");
  for (const id of good) writeFileSync(inRuns(dir, `${id}.json`), JSON.stringify(headphones));
  const all = rebuildIndex({ storeDir: dir });
  assert.deepEqual([all.count, all.problems, all.messages], [good.length, [], []]);
  assert.deepEqual(rows(dir).map((r) => r.id).sort(), [...good].sort());
});

test("a file name that cannot be an id is no run, and reindex names it", () => {
  const dir = newStore("raw-bad-names");
  const text = JSON.stringify(headphones);
  const { bad: inBoth, bad_in_node } = json(join(root, "evals/id-cases.json"));
  const bad = [...inBoth, ...bad_in_node];
  // "CON" and "con" are one file on Windows, so each name comes one time.
  const names = [...new Map(bad.filter((id) => !id.includes("/") && canBeFile(id)).map((id) => [id.toLowerCase(), `${id}.json`])).values(), "sofa.JSON"];
  for (const name of names) writeFileSync(inRuns(dir, name), text);
  const { count, problems, messages } = rebuildIndex({ storeDir: dir });
  assert.deepEqual([count, messages], [0, []]);
  assert.deepEqual(problems.map((p) => p.file).sort(), names.map((name) => `runs/${name}`).sort());
  const why = Object.fromEntries(problems.map((p) => [p.file, p.reason]));
  assert.ok(problems.every((p) => p.reason.startsWith("its file name cannot be used as a run id (")));
  assert.match(why["runs/a.features.json"] ?? why["runs/a.Features.json"], /\(it ends with \.features\)$/);
  assert.match(why["runs/con.2026.json"], /\(it is a device name of Windows\)$/);
  assert.match(why["runs/a\u202eb.json"], /\(it holds a character that Discern would change\)$/);
  assert.match(why["runs/sofa.JSON"], /\(its ending is not \.json in small letters\)$/);
  for (const name of names) assert.equal(read(inRuns(dir, name)), text, name);

  // They are no earlier runs, so a save does not count them. A row that an older version wrote goes at the next reindex.
  const { id, messages: none } = save(dir, headphones);
  assert.deepEqual(none, []);
  const [row] = rows(dir), old = { ...row, id: "a.features", json: "runs/a.features.json", md: "runs/a.features.md" };
  writeFileSync(join(dir, "index.json"), JSON.stringify([row, old]));
  const next = save(dir, theirs(), 5);
  assert.deepEqual(rows(dir).map((r) => r.id), [id, "a.features", next.id]);
  rebuildIndex({ storeDir: dir });
  assert.deepEqual(rows(dir).map((r) => r.id), [id, next.id]);
});

/** A text inside so many lists that a function which calls itself for each level cannot read it. */
const deep = (text, levels = 20_000) => "[".repeat(levels) + text + "]".repeat(levels);
const asComparison = (id, rec = headphones) => JSON.stringify({ ...buildComparison(resultOf(rec)), id });
test("a save and reindex replace a comparison only with proof that it is the one of this run", () => {
  const utf16 = (text) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]);
  const run = JSON.stringify(theirs());
  const cases = {
    "a run": ["a.compare.json", run, "it holds a run"],
    "a run, with capitals in the ending": ["a.compare.JSON", run, "it holds a run"],
    "a run, with capitals in the middle": ["a.COMPARE.json", run, "it holds a run"],
    "a run in another encoding": ["a.compare.json", utf16(run), "it is not valid JSON"],
    "a run with a key typed in another way": ["a.compare.json", run.replace('"framed_requirements"', '"framed_\\u0072equirements"'), "it holds a run"],
    "a run that also has the fields of a comparison": ["a.compare.json", JSON.stringify({ ...JSON.parse(asComparison("a")), ...theirs() }), "it holds a run"],
    "a run inside a list": ["a.compare.json", `[${run}]`, "it holds a run"],
    "a run below more levels than the stack holds": ["a.compare.json", deep(run), "it holds a run"],
    "a list with many levels": ["a.compare.json", deep(""), "it does not hold a comparison"],
    "a part of a run": ["a.compare.json", '{"beneficiary":{}}', "it holds a run"],
    "another part of a run": ["a.compare.json", '{"framed_requirements":{}}', "it holds a run"],
    "a third part of a run": ["a.compare.json", '{"x":[{"candidates":[]}]}', "it holds a run"],
    "a cut run": ["a.compare.json", run.slice(0, 200), "it is not valid JSON"],
    "a cut run, with capitals": ["a.Compare.Json", run.slice(0, 200), "it is not valid JSON"],
    "the comparison of another run": ["a.compare.json", asComparison("b"), "it holds the comparison of another run"],
    "something else": ["a.compare.json", '{"notes":[]}', "it does not hold a comparison"],
    "an empty file": ["a.compare.json", "", "it is not valid JSON"],
    "null": ["a.compare.json", "null", "it does not hold a comparison"],
  };
  for (const [i, [label, [name, content, why]]] of Object.entries(cases).entries()) {
    for (const alone of [false, true]) { // with the run "a" beside it, and without
      const dir = newStore(`raw-replace-${i}-${alone ? "alone" : "beside"}`);
      if (!alone) writeFileSync(inRuns(dir, "a.json"), JSON.stringify(headphones));
      writeFileSync(inRuns(dir, name), content);
      const before = hash(inRuns(dir, name));
      for (const round of [1, 2]) {
        const { problems, messages } = rebuildIndex({ storeDir: dir });
        assert.equal(hash(inRuns(dir, name)), before, `${label}: lost`);
        const said = [...messages, ...problems.map((p) => `${p.file}: ${p.reason}`)].join("\n");
        assert.ok(said.toLowerCase().includes(`runs/${name}`.toLowerCase()), `${label}: not named, got ${said}`);
        if (!alone && name === "a.compare.json") {
          assert.deepEqual(problems, [{ file: "runs/a.json", listed: true, reason: `its comparison was not written: ${stays("runs/a.compare.json", why)}` }], label);
          assert.ok(!("compare" in rows(dir)[0]), label);
        }
        assert.ok(alone || existsSync(inRuns(dir, "a.md")), "the report does not depend on it");
        save(dir, headphones, round);
        assert.equal(hash(inRuns(dir, name)), before, `${label}: lost by a save`);
      }
    }
  }
});

test("a new id is different from each file and each row, also in other letters", () => {
  const dir = newStore("raw-new-id");
  const id = makeId(headphones, "2026-12-24T10:00:01.250Z"), row = { ...rowOfNew(dir), id: `${id}-4` };
  for (const name of [`${id}.compare.json`, `${id.toLowerCase()}-2.JSON`, `${id}-3.html`]) writeFileSync(inRuns(dir, name), "text");
  writeFileSync(join(dir, "index.json"), JSON.stringify([row, { ...row, id: `${id.toLowerCase()}-5` }]));
  assert.equal(save(dir, headphones, 1).id, `${id}-6`);
  assert.deepEqual(rows(dir).map((r) => r.id), [`${id}-4`, `${id.toLowerCase()}-5`, `${id}-6`], "the rows that were there stay");
  // Without an answer about the names nothing is saved.
  const closed = () => withFault("readdirSync", (path) => path === join(dir, "runs"), "EACCES", () => save(dir, headphones, 2));
  assert.throws(closed, { message: "Not saved: the folder cannot be read (EACCES)." });
});

/** The row of a run that is saved into a store of its own. */
function rowOfNew(dir) {
  const other = `${dir}-row`;
  save(other, theirs());
  return rows(other)[0];
}

/** Puts something into the place of an output in the moment when a save looks there. */
const putLate = (path, put) => (action) => withFault("lstatSync", (at) => { if (at === path && !existsSync(path)) put(path); return false; }, "", action);

test("a file that comes into the place of the comparison during a save stays and is named", () => {
  const dir = newStore("raw-late");
  const id = makeId(headphones, "2026-12-24T10:00:05.250Z"), late = inRuns(dir, `${id}.compare.json`), run = JSON.stringify(theirs());
  const saved = putLate(late, () => writeFileSync(late, run))(() => save(dir, headphones, 5));
  assert.deepEqual(saved, { id, faults: [], messages: [`Saved, but its comparison was not written: ${stays(`runs/${id}.compare.json`, "it holds a run")}.`] });
  assert.equal(read(late), run);
  assert.ok(!("compare" in rows(dir)[0]));
});

test("a save that cannot make its report, or cannot clear a place, saves no run and names the file", () => {
  const id = makeId(headphones, "2026-12-24T10:00:05.250Z"), older = () => comparisonOf(id, headphones).replace('"need": "', '"need": "Older ');
  const cases = [
    [".md", (path) => mkdirSync(path), null, "stays as it is, because it is not a normal file"],
    [".md", (path) => linkTo(base, path), null, `stays as it is, because ${IS_LINK}`],
    [".compare.json", (path) => writeFileSync(path, older()), "rmSync", "cannot be removed (EIO)"],
    [".compare.json", (path) => writeFileSync(path, older()), "readFileSync", "cannot be read (EIO)"],
  ];
  for (const [i, [end, put, fault, why]] of cases.entries()) {
    const dir = newStore(`raw-late-${i}`), path = inRuns(dir, id + end);
    const run = () => putLate(path, put)(() => save(dir, headphones, 5));
    assert.throws(() => (fault ? withFault(fault, (at) => at === path, "EIO", run) : run()), { message: `Not saved: runs/${id}${end} ${why}.` });
    assert.deepEqual([readdirSync(join(dir, "runs")), readdirSync(inRuns(dir, "checks")), existsSync(join(dir, "index.json"))], [[id + end, "checks"], [`${id}.json`], false]);
  }
});

test("beside a run that cannot be read, each file in the place of an output is named too", () => {
  const dir = newStore("raw-two-bad");
  writeFileSync(inRuns(dir, "a.json"), "{ cut");
  const said = () => rebuildIndex({ storeDir: dir }).problems.map((p) => [p.listed, p.reason]), cut = [false, "it is not valid JSON"];
  for (const [text, why] of [[JSON.stringify(theirs()), "it holds a run"], [deep(""), "it does not hold a comparison"]]) {
    writeFileSync(inRuns(dir, "a.compare.json"), text);
    assert.deepEqual(said(), [cut, [false, stays("runs/a.compare.json", why)]]);
  }
  assert.deepEqual(withFault("lstatSync", (path) => path === inRuns(dir, "a.compare.json"), "EIO", said), [cut, [false, "runs/a.compare.json cannot be read (EIO)"]]);
});

// --- Links ------------------------------------------------------------------------------------------------
test("no link below the store folder is followed", () => {
  const outside = join(base, "raw-outside");
  mkdirSync(outside);
  writeFileSync(join(outside, "old.json"), JSON.stringify(headphones));
  const all = () => readdirSync(outside, { recursive: true }).sort();
  const before = all();
  for (const name of ["runs", "runs/drafts", "runs/checks"]) {
    const dir = join(base, `raw-link-${name.replace("/", "-")}`);
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    linkTo(outside, join(dir, name));
    const why = `${name} is a link. Discern follows no link inside the store folder.`;
    assert.throws(() => save(dir, headphones), { message: `Not saved: ${why}` });
    assert.throws(() => rebuildIndex({ storeDir: dir }), { message: `The list of runs was not made: ${why}` });
    const r = cli(["reindex", "--store", dir]);
    assert.deepEqual([r.status, r.err.trim()], [1, `The list of runs was not made: ${why}`]);
    assert.deepEqual(all(), before, "something was written outside the store");
    assert.ok(!existsSync(join(dir, "index.json")));
  }
  // The store folder itself may be a link: a person chose it.
  const real = newStore("link-target");
  linkTo(real, join(base, "raw-link-store"));
  save(join(base, "raw-link-store"), headphones);
  assert.equal(rebuildIndex({ storeDir: real }).count, 1);
});

test("only a normal file is a run", () => {
  const dir = newStore("raw-no-file");
  const { id } = save(dir, headphones);
  const outside = join(base, "raw-outside-run.json");
  writeFileSync(outside, JSON.stringify(headphones));
  linkTo(process.platform === "win32" ? base : outside, inRuns(dir, "linked.json"));
  mkdirSync(inRuns(dir, "folder.json"));
  const { count, problems } = rebuildIndex({ storeDir: dir });
  assert.equal(count, 1);
  assert.deepEqual(problems, [
    { file: "runs/folder.json", listed: false, reason: "it is not a normal file" },
    { file: "runs/linked.json", listed: false, reason: "it is a link, and Discern follows no link inside the store folder" },
  ]);
  assert.deepEqual(rows(dir).map((r) => r.id), [id]);
});

// --- A save changes only its own run ------------------------------------------------------------------------
test("a save changes only its own run and counts the runs with no row", () => {
  const dir = newStore("raw-own-run");
  const ids = [headphones, theirs(), headphones, theirs(), headphones, theirs()].map((rec, i) => save(dir, rec, i).id);
  const [changed, , renamed, without, closed, linked] = ids, file = (id, end) => inRuns(dir, id + end);
  changePick(file(changed, ".json"));
  renameSync(file(renamed, ".json"), file(renamed.toLowerCase(), ".json"));
  changePick(file(renamed.toLowerCase(), ".json"));
  rmSync(file(linked, ".compare.json")); linkTo(base, file(linked, ".compare.json"));
  const list = rows(dir), gone = { ...list[0], id: "gone", json: "runs/gone.json", md: "runs/gone.md", need: "Old\u001b need" };
  const before = [...list.filter((r) => ![without, closed].includes(r.id)), { ...list[1], pick: "Another pick" }, gone];
  writeFileSync(join(dir, "index.json"), JSON.stringify(before));
  const { "index.json": _, ...files } = filesIn(dir);

  const opened = [];
  const { id, messages } = withFault("readFileSync", (path) => { if (path.startsWith(dir)) opened.push(path.slice(dir.length + 1)); return path === file(closed, ".json"); }, "EACCES", () => save(dir, clothes(), 9));
  const { "index.json": __, ...now } = filesIn(dir);
  assert.deepEqual(Object.keys(now).filter((name) => !(name in files)).sort(), [...[".compare.json", ".features.compare.json", ".html", ".json", ".md"].map((end) => `runs/${id}${end}`), `runs/checks/${id}.json`]);
  for (const name of Object.keys(files)) assert.equal(now[name], files[name], name);
  assert.deepEqual(rows(dir).slice(0, -1), before);
  assert.deepEqual([rows(dir).at(-1).id, rows(dir).at(-1).pick], [id, clothes().pick.product]);
  assert.deepEqual(messages, [`${NOT_LISTED[3]} ${reindexCommand(dir)}`]);
  assert.deepEqual(opened, ["index.json"], "a file of an older run was opened");
});

test("a row holds what its record says", () => {
  const dir = newStore("whole-rows"), need = "A birthday gift for somebody who already has a good coffee machine, a grinder and a scale";
  const gift = { ...theirs(), outcome: "INSUFFICIENT_EVIDENCE", reason_code: "THIN_EVIDENCE", confidence_overall: 0.31 };
  gift.framed_requirements.need = need; gift.candidates[0].category_taxonomy = "home/kitchen/coffee"; delete gift.pick;
  const cases = [
    [headphones, { need: "Over-ear noise-cancelling headphones for travel and focus", category_taxonomy: "electronics/audio/headphones/over-ear-anc", beneficiary_type: "self",
      outcome: "RECOMMEND", reason_code: "NONE", pick: "Sony WH-1000XM5", confidence_overall: 0.82 }],
    [gift, { need, category_taxonomy: "home/kitchen/coffee", beneficiary_type: "recipient", outcome: "INSUFFICIENT_EVIDENCE", reason_code: "THIN_EVIDENCE", pick: null, confidence_overall: 0.31 }],
    [clothes(), { need: "Everyday casual button-up shirts", beneficiary_type: "self", outcome: "RECOMMEND_WITH_CAVEATS", reason_code: "NONE", pick: "Organic Cotton Oxford", confidence_overall: 0.7 }],
  ];
  const expected = cases.map(([rec, row], i) => {
    const { id } = save(dir, rec, i), path = `runs/${id}`;
    return { id, timestamp: `2026-12-24T10:00:0${i}.250Z`, ...row, json: `${path}.json`, md: `${path}.md`, compare: `${path}.compare.json` };
  });
  assert.deepEqual(rows(dir), expected);
  rmSync(join(dir, "index.json")); rebuildIndex({ storeDir: dir });
  assert.deepEqual(rows(dir), expected, "after reindex");
});

test("a save into a store with many runs opens only the list, and its row stands at the end", () => {
  const dir = newStore("many");
  for (let i = 10; i < 60; i++) writeFileSync(inRuns(dir, `20270101T0000${i}Z-later.json`), JSON.stringify(headphones));
  assert.equal(rebuildIndex({ storeDir: dir }).count, 50);
  const opened = [];
  const saved = withFault("readFileSync", (path) => { if (path.startsWith(dir)) opened.push(path.slice(dir.length + 1)); return false; }, "", () => save(dir, headphones));
  assert.deepEqual([opened, saved.messages], [["index.json"], []]);
  assert.deepEqual([rows(dir).length, rows(dir).at(-1).id], [51, saved.id]);
  rebuildIndex({ storeDir: dir });
  assert.equal(fitsOldViewer(dir)[0].id, saved.id, "reindex puts the oldest run first");
});

test("the first save into an empty folder gives no message", () => {
  const dir = join(base, "fresh");
  assert.deepEqual(save(dir, headphones).messages, []);
  assert.equal(fitsOldViewer(dir).length, 1);
});

// --- A list that cannot be used -----------------------------------------------------------------------------
test("a missing list is made with the new row, and the other runs are counted", () => {
  for (const [lost, count] of [[1, NOT_LISTED[1]], [2, NOT_LISTED[2]]]) {
    const dir = newStore(`list-missing-${lost}`);
    for (let i = 0; i < lost; i++) save(dir, headphones, i);
    rmSync(join(dir, "index.json"));
    const { id, messages } = save(dir, theirs(), 9);
    assert.deepEqual([rows(dir).map((r) => r.id), messages], [[id], [`${count} ${reindexCommand(dir)}`]]);
    assert.equal(rebuildIndex({ storeDir: dir }).count, lost + 1);
    fitsOldViewer(dir);
  }
});

test("a list that cannot be used keeps its bytes, the run is saved, and reindex makes the list again", () => {
  const damage = {
    "cut": (p) => writeFileSync(p, read(p).slice(0, read(p).length / 2)),
    "empty": (p) => writeFileSync(p, ""),
    "wrong-shape": (p) => writeFileSync(p, "{}"),
    "one-good-row-and-one-bad": (p) => writeFileSync(p, JSON.stringify([json(p)[0], { bad: true }])),
    "byte-order-mark": (p) => writeFileSync(p, "\uFEFF" + read(p)),
    "no-answer": ["lstatSync", "EIO"],
    "no-access": ["readFileSync", "EACCES"],
    "a-link": (p) => { rmSync(p); linkTo(process.platform === "win32" ? base : join(base, "raw-elsewhere.json"), p); },
    "not-written": ["renameSync", "ENOSPC"],
  };
  for (const [name, change] of Object.entries(damage)) {
    const dir = newStore(`list-${name}`), path = join(dir, "index.json");
    const ids = [save(dir, headphones, 1).id, save(dir, theirs(), 2).id];
    if (typeof change === "function") change(path);
    const before = filesIn(dir)["index.json"];
    const [fn, code] = typeof change === "function" ? ["lstatSync", null] : change;
    const rename = (from, to) => { if (fn === "renameSync" && to === path) throw Object.assign(new Error(to), { code }); renameSync(from, to); };
    const { id, messages } = withFault(fn === "renameSync" ? "lstatSync" : fn, (at) => fn !== "renameSync" && code && at === path, code, () => save(dir, clothes(), 3, { rename }));
    assert.deepEqual(messages, [notUpdated(code ?? (name === "a-link" ? IS_LINK : "damaged"), dir)], name);
    assert.deepEqual([filesIn(dir)["index.json"], existsSync(inRuns(dir, `${id}.json`))], [before, true], name);
    if (name === "a-link") unlinkSync(path);
    const { count, problems, messages: said, changes, marks } = rebuildIndex({ storeDir: dir });
    assert.deepEqual([count, problems, said, changes, marks], [3, [], [], [], MARKS(3)], name);
    assert.deepEqual(fitsOldViewer(dir).map((r) => r.id), [...ids, id], name);
    rowsFit(dir, name);
  }
});

test("a save that cannot compare the names with the list says so", () => {
  const dir = newStore("not-compared");
  save(dir, headphones, 1);
  let looks = 0;
  const { id, messages } = withFault("readdirSync", (path) => path === join(dir, "runs") && ++looks === 2, "EIO", () => save(dir, theirs(), 2));
  assert.deepEqual(messages, [`Saved. The list of runs was not compared with runs/ (EIO). ${reindexCommand(dir)}`]);
  assert.equal(fitsOldViewer(dir)[1].id, id);
});

// --- Each stop and each fault ----------------------------------------------------------------------------------
/** Each function of the object through which store.mjs reaches the disk, with what a fault there means. */
const STEPS = {
  lstatSync: "no answer", readdirSync: "no answer", realpathSync: "no answer", readFileSync: "cannot be read", rmSync: "cannot be removed", mkdirSync: "cannot be written",
  openSync: "cannot be written", writeFileSync: "cannot be written", fsyncSync: "cannot be written", closeSync: "cannot be written", renameSync: "cannot be written",
};
const isChange = (name) => !["no answer", "cannot be read"].includes(STEPS[name]);

/** Runs `action` and lists its steps in the store. Step `at` fails, or the process seems to stop there: then no step works any more. */
function atStep(dir, at, stops, action) {
  const real = { ...disk }, steps = [];
  let dead = false;
  for (const name of Object.keys(disk)) disk[name] = (...args) => {
    if (typeof args[0] === "string" && !args[0].startsWith(dir)) return real[name](...args);
    const fails = steps.push([name, args[0]]) - 1 === at || dead;
    dead ||= fails && stops;
    const fault = Object.assign(new Error(`EIO: ${args[0]}`), { code: "EIO", path: args[0] });
    if (fails && name !== "closeSync") throw fault; // the system closes a file in any case
    const result = real[name](...args);
    if (fails) throw fault;
    return result;
  };
  try { return { steps, result: action() }; } catch (error) { return { steps, error }; } finally { Object.assign(disk, real); }
}

/** Writes files as filesIn gives them. */
function putFiles(dir, files) {
  mkdirSync(join(dir, "runs/checks"), { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text, "latin1");
}
const rebuilt = new Map();
/** The files of a store that reindex makes from nothing but these run files and their checks files. */
function cleanRebuild(files) {
  const key = JSON.stringify(files);
  if (!rebuilt.has(key)) {
    const dir = newStore(`rebuilt-${rebuilt.size}`);
    putFiles(dir, files);
    assert.deepEqual(rebuildIndex({ storeDir: dir }).problems, []);
    fitsOldViewer(dir); rowsFit(dir);
    rebuilt.set(key, filesIn(dir));
  }
  return rebuilt.get(key);
}
const isRun = (name) => /^runs\/[^./]+\.json$/.test(name);
/** The run files, and the checks files of these runs. */
const runFilesOf = (files) => Object.fromEntries(Object.entries(files).filter(([name]) => isRun(name) || (name.startsWith("runs/checks/") && name.replace("checks/", "") in files)));

/** What must be true after a stop and after a fault. */
function checkStore(dir, before, at) {
  const now = filesIn(dir);
  for (const [name, text] of Object.entries(runFilesOf(before))) assert.equal(now[name], text, `${at}: ${name} changed`); // the checks files too
  rowsFit(dir, at);
  for (const [name, text] of Object.entries(now)) {
    if (name.endsWith(".md") && !text.includes(OLDER))
      for (const end of ["compare.json", "features.compare.json"]) assert.ok(!now[name.replace(/md$/, end)]?.includes(OLDER), `${at}: an old ${end} beside a new report`);
  }
}

/** What a command says that came to its end although one step failed. */
const SAYS = {
  record({ result, error }, now, list, at) {
    const id = result?.id;
    if (error) return assert.match(error.message, /^Not saved: .+ \(EIO\)\.$/, at);
    assert.ok(`runs/${id}.json` in now, at);
    assert.match(result.messages.join("\n"), /\(EIO\)/, `${at}: nobody is told`);
    assert.ok(list.some((row) => row.id === id) || result.messages[0].startsWith("Saved. The list of runs was not updated (EIO)."), at);
  },
  reindex({ result, error }, now, list, at, { before, without, step }) {
    if (error) { // only a fault of a folder can stop everything
      assert.match(error.message, /^The list of runs was not made: .+ \(EIO\)\.$/, at);
      return assert.ok(["runs", "drafts", "checks"].includes(basename(step[1])), `${at}: one file stopped the others`);
    }
    assert.match([...result.messages, ...result.problems.map((p) => p.reason)].join("\n"), /\(EIO\)/, `${at}: nobody is told`);
    const isMade = result.problems.at(-1)?.file !== "index.json";
    if (!isMade) assert.deepEqual([result.problems.at(-1), now["index.json"]], [NOT_MADE("EIO"), before["index.json"]], at);
    for (const name of Object.keys(now).filter(isRun)) {
      const id = basename(name, ".json"), isNew = (end) => Boolean(now[`runs/${id}${end}`] && !now[`runs/${id}${end}`].includes(OLDER));
      const isDone = isNew(".md") && isNew(".features.compare.json") && (isNew(".compare.json") || (without && !now[`runs/${id}.compare.json`]));
      const told = result.problems.some((p) => p.file === name && (p.reason.includes(`runs/${id}.`) || p.reason === "it cannot be read (EIO)"));
      assert.ok(told || isDone, `${at}: ${id} is not complete, and nobody is told`);
      const own = list.filter((row) => row.id === id);
      if (isMade) assert.deepEqual(own.map((row) => "compare" in row), isNew(".md") ? [isNew(".compare.json")] : [], `${at}: the row of ${id}`);
    }
  },
};

/** One more reindex gives what a clean rebuild gives. Everything else stays and is named. */
function checkRepair(dir, at) {
  const before = filesIn(dir);
  const { problems, messages } = rebuildIndex({ storeDir: dir });
  const now = filesIn(dir), clean = cleanRebuild(runFilesOf(before));
  for (const [name, text] of Object.entries(clean)) assert.equal(now[name], text, `${at}: ${name} after one more reindex`);
  assert.ok(problems.every((p) => p.file.startsWith("runs/.tmp-")), `${at}: ${JSON.stringify(problems)}`);
  const said = [...messages, ...problems.map((p) => p.file)].join("\n");
  for (const [name, text] of Object.entries(before)) if (!(name in clean)) assert.ok(now[name] === text && said.includes(name), `${at}: ${name} is gone or not named`);
}

// The numbers count the calls. A new step changes them, and then this test asks for a look at it.
const WRITES = (files) => ({ openSync: files, writeFileSync: files, fsyncSync: files, closeSync: files, renameSync: files });
const COMMANDS = {
  "record": { run: (dir) => save(dir, clothes(), 9), steps: { lstatSync: 9, mkdirSync: 1, readFileSync: 1, readdirSync: 4, realpathSync: 1, ...WRITES(7) } },
  "reindex": { run: (dir) => rebuildIndex({ storeDir: dir }), steps: { lstatSync: 17, mkdirSync: 1, readFileSync: 10, readdirSync: 3, realpathSync: 1, rmSync: 6, ...WRITES(9) } },
  "reindex of runs that can have no comparison": { without: true, run: (dir) => rebuildIndex({ storeDir: dir, makeComparison: () => { throw new ComparisonUnavailable("a product has no name"); } }),
    steps: { lstatSync: 17, mkdirSync: 1, readFileSync: 10, readdirSync: 3, realpathSync: 1, rmSync: 6, ...WRITES(7) } },
};
test("each function of the object is a step of the tests below", () => {
  for (const steps of [STEPS, COMMANDS.reindex.steps]) assert.deepEqual(Object.keys(steps).sort(), Object.keys(disk).sort());
  assert.deepEqual([...new Set(Object.values(STEPS))].sort(), ["cannot be read", "cannot be removed", "cannot be written", "no answer"]);
});

// The one import of node:fs and the object have a fixed form. In the rest of the text a name of node:fs stands only in disk.<name>( and
// the word "disk" stands only there. This holds for comments too, so that no comment can hide a call.
const IMPORT = /^import \{(?:\s*\w+Sync,)+\s*\} from "node:fs";$/m;
const OBJECT = /^export const disk = \{(?:\s*\w+Sync,)+\s*renameSync: \(from, to, rename = renameSync\) => rename\(from, to\),\s*\};$/m;
// SPEC 1.2 lets this file load ajv at the first validation, and only in this form.
const LOADER = [/^import \{ createRequire \} from "node:module";$/m, /^const require = createRequire\(import\.meta\.url\);$/m, /\brequire\("ajv(?:\/dist\/2020\.js|-formats)"\)/g];
const LOADS = 'import { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);\nconst Ajv = require("ajv/dist/2020.js"), addFormats = require("ajv-formats");\n';
const WAYS_AROUND = {
  "a second import of a module for files": { sign: /["'`](?:node:)?(?:fs(?:\/promises)?|module)["'`]|\b(?:createRequire|require|getBuiltinModule)\b/, cases: [
    'const files = require("fs");', "const files = require(name);", "const load = require;",
    'import { accessSync } from "node:fs";', "import * as files from 'fs';", 'import { readFile } from "node:fs/promises";', 'import files from "fs/promises";',
    'import { createRequire } from "node:module";\nconst files = createRequire(import.meta.url)("fs");', 'const files = process.getBuiltinModule("node:fs");',
    "const load = createRequire(import.meta.url);", "const files = process.getBuiltinModule(name);"] },
  "a dynamic import": { sign: /\bimport\b(?!\.meta\b)/, cases: ['const files = await import("node:fs");', "import(name).then(start);"] },
  "another name for a function of the object": { sign: /\bdisk\b(?!\.\w+Sync\()/, cases: [
    "const readText = disk.readFileSync;", "const { readFileSync: readText } = disk;", "const other = disk;", 'disk["readFileSync"](path);'] },
  "a call around the object": { sign: /(?<!\bdisk\.)\b\w+Sync\b/, cases: ["readFileSync(path);", "function move(rename = renameSync) {}", "accessSync(path);"] },
};
/** The ways in a text of store.mjs that go around its object. A static import loses its first word, so only the others keep it. */
function waysAround(text) {
  const rest = [IMPORT, OBJECT, ...LOADER].reduce((left, form) => left.replace(form, ""), text).replace(/^import ([\w{][^"]*"[^"]+";)$/gm, "$1");
  return Object.keys(WAYS_AROUND).filter((way) => WAYS_AROUND[way].sign.test(rest));
}
test("store.mjs reaches the disk only through its object", () => {
  const text = read(join(root, "tools/store.mjs"));
  assert.deepEqual(waysAround(text), []);
  assert.deepEqual(waysAround(LOADS), []);
  for (const start of [text, LOADS]) for (const [way, { cases }] of Object.entries(WAYS_AROUND)) for (const line of cases) assert.ok(waysAround(`${start}\n${line}\n`).includes(way), `${way}: ${line}`);
});

test("a rename that a test gives goes through the object too", () => {
  const dir = newStore("raw-own-rename"), given = [];
  const rename = (from, to) => { given.push(from); renameSync(from, to); };
  const { steps } = atStep(dir, -1, false, () => { save(dir, headphones, 1, { rename }); rebuildIndex({ storeDir: dir, rename }); });
  assert.equal(given.length, 9); // checks file, three outputs, run file, list, page; and the list and the page again
  assert.deepEqual(steps.filter(([name]) => name === "renameSync").map(([, path]) => path), given);
});
for (const [command, { run, steps, without }] of Object.entries(COMMANDS)) test(`after each stop and each fault of ${command} no row opens the report of another record`, () => {
  const first = newStore(`raw-step-${command.replaceAll(" ", "-")}`);
  for (const [i, rec] of [headphones, theirs()].entries()) {
    const { id } = save(first, rec, i), file = (end) => inRuns(first, id + end);
    const saved = json(file(".json"));
    writeFileSync(file(".md"), reportOf(first, saved, id) + OLDER);
    writeFileSync(file(".compare.json"), comparisonOf(id, saved).replace('",\n  "axes"', `${OLDER}",\n  "axes"`));
    writeFileSync(file(".features.compare.json"), read(file(".features.compare.json")).replace('",\n  "state"', `${OLDER}",\n  "state"`));
  }
  writeFileSync(inRuns(first, "20260101T000000Z-left.md"), "a save that failed left it");
  const before = filesIn(first);
  let n = 0;
  const start = () => {
    const dir = newStore(`${basename(first)}-${n++}`);
    putFiles(dir, before);
    return dir;
  };
  const calls = atStep(first, -1, false, () => run(first)).steps, all = calls.map(([name]) => name);
  assert.deepEqual(Object.fromEntries([...new Set(all)].map((name) => [name, all.filter((x) => x === name).length])), steps);
  for (const [i, name] of all.entries()) for (const stops of isChange(name) ? [true, false] : [false]) {
    const dir = start(), at = `${command}, ${stops ? "stop before" : "fault at"} step ${i} (${name})`;
    const done = atStep(dir, i, stops, () => run(dir));
    checkStore(dir, before, at);
    if (!stops) SAYS[command.split(" ")[0]](done, filesIn(dir), rows(dir), at, { before, without, step: calls[i] });
    checkRepair(dir, at);
  }
});

// --- Reindex and changes by hand -------------------------------------------------------------------------------
const makerIsNull = (path) => { const c = json(path); c.items[0].maker = null; writeFileSync(path, JSON.stringify(c)); };
const addOlder = (path) => writeFileSync(path, comparisonOf(basename(path, ".compare.json"), headphones).replace('",\n  "axes"', `${OLDER}",\n  "axes"`));
/**
 * Two runs, and a change of the second one. `has` says what the list then gives: the row "with" or "without" the comparison, or
 * no row. `says` gives the reasons. `fault` names a function that fails for one file.
 */
const BY_HAND = {
  "a changed record": { change: ({ file }) => changePick(file(".json")), has: "with" },
  "two rows of a changed record": { change: ({ file, list }) => { changePick(file(".json")); list(([a, b]) => [a, b, { ...b, pick: "Another pick" }]); }, has: "with" },
  "a row that fits no run": { change: ({ list }) => list((all) => [...all, { ...all[0], id: "gone", json: "runs/gone.json", md: "runs/gone.md" }]), has: "with" },
  "a run file with no row": { change: ({ list }) => list(([a]) => [a]), has: "with" },
  "a row with the paths of another run": { change: ({ list }) => list(([a, b]) => [a, { ...b, md: a.md, compare: a.compare }]), has: "with" },
  "one good row and one bad": { change: ({ list }) => list(([a]) => [a, { bad: true }]), has: "with" },
  "a list that nobody can read": { change: () => {}, fault: ["readFileSync", "index.json"], has: "with" },
  "no outputs": { change: ({ file }) => { rmSync(file(".md")); rmSync(file(".compare.json")); }, has: "with" },
  "a need that holds the path of another run": { has: "with", change: ({ file, other }) => {
    const rec = json(file(".json")); rec.framed_requirements.need = `runs/${other}.compare.json`; writeFileSync(file(".json"), JSON.stringify(rec)); } },
  "a run file that nobody can read": { change: () => {}, fault: ["readFileSync", ".json"], says: () => ["it cannot be read (EACCES)"] },
  "a run file that is cut": { change: ({ file }) => writeFileSync(file(".json"), "{ cut"), says: () => ["it is not valid JSON"] },
  "a comparison that is a link": { change: ({ file }) => { rmSync(file(".compare.json")); linkTo(base, file(".compare.json")); }, has: "without", inTheWay: [".compare.json", IS_LINK] },
  "a damaged comparison": { change: ({ file }) => writeFileSync(file(".compare.json"), "{ cut"), has: "without", inTheWay: [".compare.json", "it is not valid JSON"] },
  "a comparison with many levels": { change: ({ file }) => writeFileSync(file(".compare.json"), deep("")), has: "without", inTheWay: [".compare.json", "it does not hold a comparison"] },
  "a comparison with a maker that is null, and a changed record": { has: "without", inTheWay: [".compare.json", "it does not hold a comparison"],
    change: ({ file }) => { makerIsNull(file(".compare.json")); changePick(file(".json")); } },
  "a features file that is a link, and a changed record": { has: "with", inTheWay: [".features.compare.json", IS_LINK],
    change: ({ file }) => { rmSync(file(".features.compare.json")); linkTo(base, file(".features.compare.json")); changePick(file(".json")); } },
  "a run in the place of the features file": { change: ({ file }) => writeFileSync(file(".features.compare.json"), JSON.stringify(theirs())), has: "with", inTheWay: [".features.compare.json", "it holds a run"] },
  "a features file without its three fields": { change: ({ file }) => writeFileSync(file(".features.compare.json"), '{"format":1,"id":"a"}'), has: "with", inTheWay: [".features.compare.json", "it does not hold a features file"] },
  "an empty features file with the three fields": { change: ({ id, file }) => writeFileSync(file(".features.compare.json"), JSON.stringify({ format: 9, id, files: 0 })), has: "with" },
  "no features file": { change: ({ file }) => rmSync(file(".features.compare.json")), has: "with" },
  "a features file that nobody can read, and a changed record": { change: ({ file }) => changePick(file(".json")), fault: ["readFileSync", ".features.compare.json"],
    says: (id) => [`no file of this run was changed, because runs/${id}.features.compare.json cannot be read (EACCES)`] },
  "an old features file that nobody can remove": { change: ({ file }) => changePick(file(".json")), fault: ["rmSync", ".features.compare.json", "EIO"],
    says: (id) => [`runs/${id}.features.compare.json cannot be removed (EIO)`] },
  "a new features file that cannot be written": { change: ({ file }) => changePick(file(".json")), fault: ["renameSync", ".features.compare.json", "EIO"], has: "with",
    says: (id) => [`runs/${id}.features.compare.json was not written, because the folder cannot be written (EIO)`] },
  "a report that is a link": { change: ({ file }) => { rmSync(file(".md")); linkTo(base, file(".md")); }, inTheWay: [".md", IS_LINK] },
  "a report that is a folder": { change: ({ file }) => { rmSync(file(".md")); mkdirSync(file(".md")); }, inTheWay: [".md", "it is not a normal file"] },
  "a comparison that nobody can read": { change: () => {}, fault: ["readFileSync", ".compare.json"], has: "without",
    says: (id) => [`no file of this run was changed, because runs/${id}.compare.json cannot be read (EACCES)`] },
  "a comparison that nobody can read, and a changed record": { change: ({ file }) => changePick(file(".json")), fault: ["readFileSync", ".compare.json"],
    says: (id) => [`no file of this run was changed, because runs/${id}.compare.json cannot be read (EACCES)`] },
  "no answer about the report": { change: () => {}, fault: ["lstatSync", ".md"], says: (id) => [`no file of this run was changed, because runs/${id}.md cannot be read (EACCES)`] },
  "a report that nobody can read": { change: ({ file }) => changePick(file(".json")), fault: ["readFileSync", ".md"], has: "with", says: (id) => [`runs/${id}.md could not be read (EACCES), so it was written again`] },
  "an old comparison that nobody can remove, and a right report": { change: ({ file }) => addOlder(file(".compare.json")), fault: ["rmSync", ".compare.json", "EIO"], has: "without",
    says: (id) => [`runs/${id}.compare.json cannot be removed (EIO)`] },
  "an old comparison that nobody can remove, and a changed record": { change: ({ file }) => changePick(file(".json")), fault: ["rmSync", ".compare.json", "EIO"],
    says: (id) => [`runs/${id}.compare.json cannot be removed (EIO)`] },
  "a new report that cannot be written": { change: ({ file }) => changePick(file(".json")), fault: ["renameSync", ".md", "EIO"], says: (id) => [`runs/${id}.md was not written, because the folder cannot be written (EIO)`] },
  "a new comparison that cannot be written": { change: ({ file }) => changePick(file(".json")), fault: ["renameSync", ".compare.json", "EIO"], has: "without",
    says: (id) => [`runs/${id}.compare.json was not written, because the folder cannot be written (EIO)`] },
};
const OLD_LISTS = { "the old list": () => {}, "no list": (path) => rmSync(path), "a damaged list": (path) => writeFileSync(path, "[{") };

test("one reindex gives the right rows and the right exit code after a change by hand, whatever stands in the old list", () => {
  for (const [i, [label, { change, fault, has, inTheWay, says = () => [] }]] of Object.entries(BY_HAND).entries()) {
    const lists = [];
    for (const [j, [name, damage]] of Object.entries(OLD_LISTS).entries()) {
      const at = `${label}, ${name}`, dir = newStore(`raw-hand-${i}-${j}`), index = join(dir, "index.json");
      const other = save(dir, theirs(), 1).id, { id } = save(dir, headphones, 2), file = (end) => inRuns(dir, id + end);
      change({ dir, id, other, file, list: (fn) => writeFileSync(index, JSON.stringify(fn(rows(dir)))) });
      damage(index);
      const [fn, end, code = "EACCES"] = fault ?? ["lstatSync"], target = end === "index.json" ? index : file(end);
      const during = (action) => withFault(fn, (path, to) => Boolean(fault) && (fn === "renameSync" ? to : path) === target, code, action);

      const { count, problems, messages, changes } = during(() => rebuildIndex({ storeDir: dir })), list = rowsFit(dir, at);
      const what = { ".md": "report", ".compare.json": "comparison", ".features.compare.json": "features file" };
      const reasons = inTheWay ? [`its ${what[inTheWay[0]]} was not written: ${stays(`runs/${id}${inTheWay[0]}`, inTheWay[1])}`] : says(id);
      assert.deepEqual(problems, reasons.map((reason) => ({ file: `runs/${id}.json`, listed: Boolean(has), reason })), at);
      assert.deepEqual([messages, count, list.map((r) => [r.id, "compare" in r])], [[], has ? 2 : 1, [[other, true], ...(has ? [[id, has === "with"]] : [])]], at);
      if (has) assert.equal(list[1].pick, json(file(".json")).pick.product, at);
      const after = filesIn(dir);
      lists.push(after["index.json"]);
      const lines = reasons.map((reason) => `${has ? "Problem with" : "Skipped"} runs/${id}.json: ${reason}.`);
      // What is different from the save is said each time. What is different from the last outputs is said until they are gone.
      const again = fn === "rmSync" ? changes : changes.filter((line) => !line.startsWith(`${id}: changed since its files were last made: `));
      assert.deepEqual(during(() => reindexOf(dir)), { code: reasons.length ? 1 : 0, out: [...again, `reindexed ${count}`], err: lines }, at);
      assert.deepEqual(filesIn(dir), after, `${at}: a second reindex changed something`);

      if (inTheWay) rmSync(file(inTheWay[0]), { recursive: true }); // moved away
      if (label === "a run file that is cut") continue;
      assert.deepEqual(rebuildIndex({ storeDir: dir }).problems, [], at);
      assert.deepEqual(filesIn(dir), cleanRebuild(runFilesOf(filesIn(dir))), at);
    }
    assert.deepEqual(lists, Array(3).fill(lists[0]), `${label}: the old list has an influence`);
  }
});

test("a file whose run gives no answer is named, and the other runs go on", () => {
  const dir = newStore("raw-no-answer"), { id } = save(dir, headphones);
  writeFileSync(inRuns(dir, "gone.md"), "text");
  const during = (action) => withFault("lstatSync", (path) => path === inRuns(dir, "gone.json"), "ENAMETOOLONG", action);
  assert.deepEqual(during(() => reindexOf(dir)), { code: 1, out: ["reindexed 1"], err: ["Skipped runs/gone.md: the system does not say if a run belongs to it (ENAMETOOLONG)."] });
  assert.deepEqual([rows(dir).map((r) => r.id), read(inRuns(dir, "gone.md"))], [[id], "text"]);
  assert.deepEqual(reindexOf(dir), { code: 0, out: ["reindexed 1", "No run belongs to this file: runs/gone.md"], err: [] });
});

test("a report in the wrong place is looked at one time, and no link is followed", () => {
  const dir = newStore("raw-one-look");
  const { id } = save(dir, headphones), report = inRuns(dir, `${id}.md`);
  rmSync(report); linkTo(base, report);
  const { steps } = atStep(dir, -1, false, () => rebuildIndex({ storeDir: dir }));
  assert.deepEqual(steps.filter(([, path]) => path === report), [["lstatSync", report]]);
});

test("a file that differs in one byte is written again, also if both read as the same text", () => {
  const dir = newStore("bytes");
  const rec = copy(headphones);
  rec.framed_requirements.need = "Quiet \ufffd headphones"; // a byte that is no text also reads as this sign
  const { id } = save(dir, rec), sign = Buffer.from("\ufffd").toString("latin1");
  const files = [".md", ".compare.json"].map((end) => inRuns(dir, id + end)), before = files.map(hash);
  for (const path of files) {
    const text = readFileSync(path, "latin1");
    assert.ok(text.includes(sign), path);
    writeFileSync(path, text.replace(sign, "\u00ff"), "latin1");
  }
  assert.deepEqual(rebuildIndex({ storeDir: dir }).problems, []);
  assert.deepEqual(files.map(hash), before);
});

/** Does this system take a name in other letters for another file? */
const SEES_CASE = (mkdirSync(join(base, "raw-letters")), !existsSync(join(base, "RAW-LETTERS")));
/**
 * Runs `action` as on Windows and macOS, where a name in other letters is the same file, or as on Linux, where it is another one.
 * With `oneAccent` the two forms of an accent are the same too, as on macOS.
 */
function asSystem(seesCase, dir, action, oneAccent = false) {
  if (seesCase === SEES_CASE && !oneAccent) return action();
  const real = { ...disk }, plain = (name) => (oneAccent ? name.normalize("NFC") : name).toLowerCase();
  const find = (path) => {
    if (typeof path !== "string" || !path.startsWith(dir) || path === dir) return path;
    const name = basename(path), folder = find(dirname(path)), names = existsSync(folder) ? readdirSync(folder) : [];
    if (seesCase) return join(folder, names.includes(name) ? name : `no-${name}`);
    return join(folder, names.find((n) => plain(n) === plain(name)) ?? name);
  };
  for (const name of ["lstatSync", "readFileSync", "rmSync"]) disk[name] = (path, ...rest) => real[name](find(path), ...rest);
  disk.renameSync = (from, to, ...rest) => real.renameSync(from, seesCase ? to : find(to), ...rest);
  try { return action(); } finally { Object.assign(disk, real); }
}

test("a run file that was renamed to small letters and changed", () => {
  for (const blind of SEES_CASE ? [true, false] : [true]) { // where the system sees no difference, only that case can be shown
    const dir = newStore(`raw-small-${blind}`), as = (dir, action) => asSystem(!blind, dir, action);
    const { id } = save(dir, headphones, 1), small = id.toLowerCase(), [row] = rows(dir);
    renameSync(inRuns(dir, `${id}.json`), inRuns(dir, `${small}.json`));
    const pick = changePick(inRuns(dir, `${small}.json`)), before = [".md", ".compare.json"].map((end) => hash(inRuns(dir, id + end)));

    // A save changes neither the row nor a file of that run.
    const { messages, id: next } = as(dir, () => save(dir, theirs(), 2));
    assert.deepEqual([messages, rows(dir)[0], rows(dir).length], [[`${NOT_LISTED[1]} ${reindexCommand(dir)}`], row, 2]);
    assert.deepEqual([".md", ".compare.json"].map((end) => hash(inRuns(dir, id + end))), before);

    // Reindex gives one row. Its report is the new one, and the comparison of the other id is no part of it.
    const { problems, messages: left } = as(dir, () => rebuildIndex({ storeDir: dir }));
    assert.deepEqual(rows(dir).map((r) => [r.id, r.pick, "compare" in r]), [[small, pick, !blind], [next, theirs().pick.product, true]]);
    as(dir, () => rowsFit(dir));
    if (blind) {
      assert.deepEqual([left, problems.map((p) => p.reason)], [[], [
        ...["comparison", "features file"].map((what, i) => `its ${what} was not written: ${stays(`runs/${small}${[".compare.json", ".features.compare.json"][i]}`, `it holds the ${what} of another run`)}`),
        "it holds the checks of another run",
      ]]);
      for (const name of [`${id}.compare.json`, `${id}.features.compare.json`, `checks/${id}.json`]) rmSync(inRuns(dir, name));
      assert.deepEqual(as(dir, () => rebuildIndex({ storeDir: dir })).problems, []);
      assert.ok(as(dir, () => rowsFit(dir))[0].compare);
    } else assert.deepEqual([left, problems], [[NO_CHECKS(small), ...[".compare.json", ".features.compare.json", ".html", ".md"].map((end) => `No run belongs to this file: runs/${id}${end}`)], []]);
  }
});

test("an output with capital letters in its ending belongs to its run only where the system sees no difference", () => {
  for (const seesCase of [false, true]) {
    const dir = newStore(`raw-capitals-${seesCase}`), { id } = save(dir, headphones), reindex = () => asSystem(seesCase, dir, () => reindexOf(dir));
    const named = (...names) => ({ code: 0, out: ["reindexed 1", ...names.sort().map((name) => `No run belongs to this file: runs/${name}`)], err: [] });
    for (const [end, other] of [[".md", ".MD"], [".compare.json", ".Compare.json"]]) renameSync(inRuns(dir, id + end), inRuns(dir, id + other));
    writeFileSync(inRuns(dir, "gone.MD"), "text"); writeFileSync(inRuns(dir, "gone.Compare.json"), asComparison("gone"));
    assert.deepEqual(reindex(), named("gone.MD", "gone.Compare.json", ...(seesCase ? [`${id}.MD`, `${id}.Compare.json`] : [])));
    assert.ok(rows(dir)[0].compare);
    // If both names are in the folder, they are two files on each system.
    const both = (real, ...args) => (args[0] === join(dir, "runs") ? [...new Set([...real(...args), `${id}.md`, `${id}.MD`, `${id}.compare.json`])] : real(...args));
    assert.ok(withOther("readdirSync", both, reindex).out.includes(`No run belongs to this file: runs/${id}.MD`));
  }
});

test("only the exact ending .json makes a run, and the files beside another ending belong to no run", () => {
  const text = JSON.stringify(headphones);
  for (const seesCase of [false, true]) for (const [i, [name, id, comparison]] of [["a.JSON", "a", asComparison("a")], ["a.JSON", "a", "{ cut"], ["A.Json", "a", asComparison("a")], ["a.JSON", "A", asComparison("A")]].entries()) {
    const dir = newStore(`raw-ending-${seesCase}-${i}`), reindex = () => asSystem(seesCase, dir, () => reindexOf(dir));
    for (const [file, content] of [[name, text], [`${id}.md`, "text"], [`${id}.compare.json`, comparison]]) writeFileSync(inRuns(dir, file), content);
    const { "index.json": _, ...before } = filesIn(dir), noRun = `Skipped runs/${name}: its file name cannot be used as a run id (its ending is not .json in small letters).`;
    assert.deepEqual(reindex(), { code: 1, out: ["reindexed 0", ...[".compare.json", ".md"].map((end) => `No run belongs to this file: runs/${id}${end}`)], err: [noRun] }, `${name} beside ${id}.md`);
    assert.deepEqual(filesIn(dir), { ...before, "index.json": "[]\n" });
    // If the folder also holds the run itself, the two files are its outputs.
    writeFileSync(inRuns(dir, "b.json"), text); renameSync(inRuns(dir, "b.json"), inRuns(dir, `${id}.json`)); rmSync(inRuns(dir, `${id}.compare.json`));
    const both = (real, ...args) => (args[0] === join(dir, "runs") ? [...new Set([...real(...args), name])] : real(...args));
    assert.deepEqual(withOther("readdirSync", both, reindex), { code: 1, out: ["reindexed 1"], err: [noRun] }, name);
  }
});

test("a file whose name cannot be an id is no run of the files beside it, also where the system takes both names for one", () => {
  const text = JSON.stringify(headphones), said = (file) => `No run belongs to this file: runs/${file}`;
  const refused = (file) => `Skipped runs/${file.normalize("NFC")}: its file name cannot be used as a run id (it holds a character that Discern would change).`; // a line is cleaned
  const systems = { linux: [true, false], windows: [false, false], macos: [false, true] };
  for (const [system, [seesCase, oneAccent]] of Object.entries(systems)) for (const [i, [name, id]] of [["cafe\u0301.json", "caf\u00e9"], ["cafe\u0301.JSON", "caf\u00e9"], ["\u212bre.json", "\u00e5re"]].entries()) {
    const dir = newStore(`raw-accent-${system}-${i}`);
    for (const [file, content] of [[name, text], [`${id}.md`, "text"], [`${id}.compare.json`, asComparison(id)]]) writeFileSync(inRuns(dir, file), content);
    const result = asSystem(seesCase, dir, () => reindexOf(dir), oneAccent);
    assert.deepEqual(result, { code: 1, out: ["reindexed 0", said(`${id}.compare.json`), said(`${id}.md`)], err: [refused(name)] }, `${name} on ${system}`);
  }
  // Windows sees the two forms of an accent, but no difference of letters. So the run of the two files can stand beside such a file.
  const dir = newStore("raw-accent-run"), name = "cafe\u0301.json";
  for (const [file, content] of [["Caf\u00e9.json", text], ["caf\u00e9.md", "text"], ["caf\u00e9.compare.json", asComparison("Caf\u00e9")]]) writeFileSync(inRuns(dir, file), content);
  const both = (real, ...args) => (args[0] === join(dir, "runs") ? [...real(...args), name] : real(...args));
  assert.deepEqual(withOther("readdirSync", both, () => asSystem(false, dir, () => reindexOf(dir))), { code: 1, out: ["reindexed 1"], err: [refused(name)] });
});

test("a full disk at the last step of reindex keeps the old list and says that its rows can be old", () => {
  const dir = newStore("raw-last-step");
  const { id } = save(dir, headphones, 1), index = join(dir, "index.json");
  writeFileSync(index, JSON.stringify([rows(dir)[0], rows(dir)[0]]));
  const pick = changePick(inRuns(dir, `${id}.json`)), before = filesIn(dir);
  const full = (from, to) => { if (to === index) throw Object.assign(new Error(to), { code: "ENOSPC" }); renameSync(from, to); };
  // A save changes nothing of the older run, also with this fault.
  const saved = save(dir, theirs(), 2, { rename: full });
  assert.deepEqual(saved.messages, [notUpdated("ENOSPC", dir)]);
  for (const [name, text] of Object.entries(before)) assert.equal(filesIn(dir)[name], text, name);
  const { count, problems, messages } = rebuildIndex({ storeDir: dir, rename: full });
  assert.deepEqual([count, problems, messages], [0, [NOT_MADE("ENOSPC")], []]);
  assert.equal(filesIn(dir)["index.json"], before["index.json"]);
  assert.deepEqual(rebuildIndex({ storeDir: dir }).problems, []);
  assert.deepEqual(rowsFit(dir).map((r) => [r.id, r.pick]), [[id, pick], [saved.id, theirs().pick.product]]);
});

test("reindex writes the list one time, also for 300 runs without a report", () => {
  const dir = newStore("many-reports");
  let writes = 0;
  const reindex = () => { writes = 0; return rebuildIndex({ storeDir: dir, rename: (from, to) => { if (to.endsWith("index.json")) writes++; renameSync(from, to); } }); };
  for (let i = 0; i < 300; i++) writeFileSync(inRuns(dir, `20260101T000000Z-run-${i}.json`), JSON.stringify(headphones));
  assert.deepEqual([reindex().count, writes, rows(dir).length], [300, 1, 300]);
  for (let i = 0; i < 300; i++) rmSync(inRuns(dir, `20260101T000000Z-run-${i}.md`));
  const { count, problems } = withFault("readFileSync", (path) => path.endsWith(".compare.json"), "EIO", reindex);
  assert.deepEqual([count, problems.length, writes, rows(dir)], [0, 300, 1, []]);
  assert.deepEqual([reindex().count, writes, rows(dir).length], [300, 1, 300]);
});

test("the guide of the store says when to run reindex, what a change by hand must keep, and that an id holds no colon", () => {
  const guide = read(join(root, "docs/store.md"));
  for (const sentence of ["After you or another program change, add, rename or delete a file in the store, run reindex before you trust the list of runs. " +
    "If it stops or names a fault of the list, run it again.",
  "If you change a file in the store by hand, keep it plain JSON in UTF-8, with each key one time. Discern can lose a part that it cannot read.",
  "a name that holds a colon"]) assert.ok(guide.includes(sentence), sentence);
});

// --- Runs that have no comparison, or a small one -----------------------------------------------------------
const sameName = () => {
  const rec = copy(headphones);
  const [a, b] = [rec.candidates[0], copy(rec.candidates[0])];
  a.product = "Caf\u00e9 5"; b.product = "Cafe\u0301\t5"; b.maker = "Birch"; // equal after cleaning only
  rec.candidates = [a, b]; rec.shortlist = []; rec.runners_up = [];
  rec.pick = { product: a.product, maker: a.maker };
  return rec;
};
const noName = () => {
  const rec = copy(headphones);
  rec.candidates.push({ ...copy(rec.candidates[0]), product: "\n", maker: "Birch", durable_ids: { model_no: "B7" } }); // another product: no maker and no number joins them
  return rec;
};

test("a run whose names cannot be told apart is saved without a comparison", () => {
  const dir = newStore("no-comparison");
  const cases = [
    [sameName(), 'No comparison was made, because more than one product has the name "Caf\u00e9 5".'],
    [noName(), "No comparison was made, because a product has no name."],
  ];
  const ids = cases.map(([rec, message], i) => {
    const { id, messages } = save(dir, rec, i);
    assert.deepEqual(messages, [message]);
    assert.ok(existsSync(inRuns(dir, `${id}.md`)) && existsSync(inRuns(dir, `${id}.json`)));
    return id;
  });
  assert.ok(fitsOldViewer(dir).every((r) => !("compare" in r)));

  // An older comparison file would contradict the run, so reindex takes it away and gives the reason.
  writeFileSync(inRuns(dir, `${ids[0]}.compare.json`), asComparison(ids[0]));
  const { count, problems, messages } = rebuildIndex({ storeDir: dir });
  assert.deepEqual([count, problems], [2, []]);
  assert.deepEqual(messages, [
    `${ids[0]}: no comparison, because more than one product has the name "Caf\u00e9 5".`,
    `${ids[1]}: no comparison, because a product has no name.`,
  ]);
  assert.ok(fitsOldViewer(dir).every((r) => !("compare" in r)));

  // Something else in that place stays. No comparison was meant to be written there, so the line does not speak of one.
  writeFileSync(inRuns(dir, `${ids[0]}.compare.json`), JSON.stringify(theirs()));
  assert.deepEqual(rebuildIndex({ storeDir: dir }).problems, [{ file: `runs/${ids[0]}.json`, listed: true, reason: stays(`runs/${ids[0]}.compare.json`, "it holds a run") }]);
  rmSync(inRuns(dir, `${ids[0]}.compare.json`));
});

test("a fault in the comparison is a problem, and the comparison of an earlier state goes away", () => {
  const cases = {
    "an unexpected error stopped it (TypeError)": () => { throw new TypeError("secret text"); },
    "an unexpected error stopped it (RangeError)": () => { throw new RangeError("Maximum call stack size exceeded"); },
    "the result does not fit its schema: /items/0/scores/clean must be <= 1": (result) => { const c = buildComparison(result); c.items[0].scores.clean = 7; return c; },
    "the result does not fit its schema: / must have required property 'need'": () => ({}),
  };
  for (const [i, [why, makeComparison]] of Object.entries(cases).entries()) {
    const dir = newStore(`comparison-fault-${i}`);
    const { id } = save(dir, headphones, 1);
    const reason = `its comparison was not made, because ${why}`;
    const { count, problems, messages } = rebuildIndex({ storeDir: dir, makeComparison });
    assert.deepEqual([count, problems, messages], [1, [{ file: `runs/${id}.json`, listed: true, reason }], []]);
    assert.ok(!existsSync(inRuns(dir, `${id}.compare.json`)));
    assert.ok(!("compare" in fitsOldViewer(dir)[0]), why);
    // A save says it too, and the run is saved.
    assert.deepEqual(save(dir, theirs(), 2, { makeComparison }).messages, [`No comparison was made, because ${why}.`]);
  }
});

test("if the comparison and the list both fail, no old comparison is left and everything is said", () => {
  const dir = newStore("both-fail");
  const { id } = save(dir, headphones, 1);
  changePick(inRuns(dir, `${id}.json`));
  writeFileSync(inRuns(dir, "bad.json"), "{ cut"); writeFileSync(inRuns(dir, "gone.md"), "text");
  const list = read(join(dir, "index.json"));
  const { count, problems, messages } = rebuildIndex({
    storeDir: dir, makeComparison: () => { throw new TypeError("x"); },
    rename: (from, to) => { if (to.endsWith("index.json")) throw Object.assign(new Error(to), { code: "EIO" }); renameSync(from, to); },
  });
  assert.equal(count, 0);
  assert.deepEqual(problems, [
    { file: `runs/${id}.json`, listed: true, reason: "its comparison was not made, because an unexpected error stopped it (TypeError)" },
    { file: "runs/bad.json", listed: false, reason: "it is not valid JSON" },
    NOT_MADE("EIO"),
  ]);
  assert.deepEqual(messages, ["No run belongs to this file: runs/gone.md"]);
  assert.equal(read(join(dir, "index.json")), list, "the old list still names the comparison");
  assert.ok(!existsSync(inRuns(dir, `${id}.compare.json`)), "so the file must not be there");
});

test("hidden characters do not make two names different, and never reach the list or the comparison", () => {
  const dir = newStore("raw-hidden");
  const twins = sameName();
  twins.candidates[1].product = "Caf\u00e9\u202e 5\u0007";
  const only = copy(headphones);
  only.candidates[0].product = only.shortlist[0].product = "Quiet\u202e 5";
  only.pick.product = "Quiet \u001b5"; // the same name for a reader
  only.framed_requirements.need = "Quiet\u009b headphones";
  assert.match(save(dir, twins, 1).messages[0], /more than one product has the name/);
  const { id } = save(dir, only, 2);
  const row = fitsOldViewer(dir)[1];
  assert.deepEqual([row.need, row.pick], ["! Quiet headphones", "Quiet 5"]); // its price belongs to no product, so a rule is broken
  const comparison = json(inRuns(dir, `${id}.compare.json`));
  assert.equal(comparison.need, "! Quiet headphones");
  assert.equal(comparison.items[0].product, "Quiet 5");
  assert.equal(comparison.items[0].status, "pick");
});

test("no hidden character of a name reaches the output of a command", () => {
  const dir = newStore("raw-out\u202eput"), said = (path) => path.replaceAll("\u202e", "");
  const [cut, good] = ["cut\u202e.json", "good.json"].map((name) => join(dir, name));
  writeFileSync(cut, "{ cut"); writeFileSync(good, JSON.stringify(headphones));
  assert.deepEqual(command("record", cut, "--store", dir), { code: 1, out: [], err: [`Not saved: ${said(cut)} is not valid JSON.`] });
  const { code, out, err } = command("record", good, "--store", dir), [{ id }] = rows(dir);
  assert.deepEqual([code, out, err], [0, [`recorded ${id}`, `File: ${said(shown(inRuns(dir, `${id}.json`)))}`], []]);
  writeFileSync(inRuns(dir, "a\u202eb.json"), "{}"); writeFileSync(inRuns(dir, "gone\u202e.md"), "text");
  assert.deepEqual(reindexOf(dir), { code: 1, out: ["reindexed 1", "No run belongs to this file: runs/gone.md"],
    err: ["Skipped runs/ab.json: its file name cannot be used as a run id (it holds a character that Discern would change)."] });
});

test("the text cleaner gives the expected result for each text of the shared list", () => {
  const { bad, good } = json(join(root, "evals/hostile-text.json"));
  assert.ok(bad.length >= 30 && good.length >= 9);
  for (const c of [...bad, ...good]) {
    assert.equal(cleanText(c.text), c.clean, c.name);
    if (c.short) assert.equal(cleanText(c.short), c.short_clean, `${c.name}, short`);
  }
});

test("a pick without a score gives a comparison that plots nothing", () => {
  const dir = newStore("no-score");
  const light = copy(headphones);
  light.triage.depth = "light";
  light.shortlist = [];
  const unlisted = copy(headphones);
  unlisted.shortlist = unlisted.shortlist.filter((s) => s.product !== unlisted.pick.product);
  assert.ok(unlisted.shortlist.length > 0, "a rival with a score must be left");
  for (const [i, rec] of [light, unlisted].entries()) {
    const { id, messages } = save(dir, rec, i);
    assert.deepEqual(messages, []);
    const comparison = json(inRuns(dir, `${id}.compare.json`));
    assert.deepEqual(comparison.radar_default.series, []);
    assert.equal(comparison.items[0].status, "pick");
  }
  fitsOldViewer(dir);
});

test("clean is null if nobody recorded a look, and 1 if the look found nothing", () => {
  const dir = newStore("never-looked");
  const rec = copy(headphones);
  delete rec.shortlist[0].counterevidence;
  rec.shortlist[1].counterevidence = [];
  const { id } = save(dir, rec);
  const clean = Object.fromEntries(json(inRuns(dir, `${id}.compare.json`)).items.map((it) => [it.product, it.scores.clean]));
  assert.equal(clean[rec.shortlist[0].product], null);
  assert.equal(clean[rec.shortlist[1].product], 1);
  fitsOldViewer(dir);
});

test("a tie without a pick, and a removed product without a claim, are saved with a comparison", () => {
  const dir = newStore("tie");
  const rec = copy(headphones);
  delete rec.pick;
  rec.candidates.push({ product: "Birch Hush", maker: "Birch", durable_ids: { model_no: "BH1" }, evidence: [], recurrence_over_clusters: 0, filter_results: [{ kind: "recall", result: "breaks" }] });
  const { id, messages } = save(dir, rec);
  assert.deepEqual(messages, []);
  assert.equal(fitsOldViewer(dir)[0].pick, null);
  const comparison = json(inRuns(dir, `${id}.compare.json`));
  assert.deepEqual(comparison.radar_default.series, []);
  assert.equal(comparison.items.find((it) => it.product === "Birch Hush").scores.evidence, 0);
});

test("the 0.2.0 records give comparisons that fit", () => {
  const dir = newStore("older-runs");
  const from = join(root, "evals/compat/0.2.0");
  const files = readdirSync(from).filter((f) => !/\.(compare|schema)\.json$/.test(f));
  for (const [i, f] of files.entries()) cpSync(join(from, f), inRuns(dir, `202606231000${10 + i}Z-${f.replace(/^\d{8}T\d{6}Z-/, "")}`.replace("202606231000", "20260623T1000")));
  const { count, problems, messages } = rebuildIndex({ storeDir: dir });
  assert.deepEqual([count, problems, messages], [files.length, [], []]);
  assert.ok(fitsOldViewer(dir).every((r) => r.compare));
});

test("a number that a file cannot keep is refused before anything is written", () => {
  const dir = newStore("infinity");
  const typed = JSON.stringify({ ...headphones, offers: [{ ...headphones.offers[0], price: 12345.678 }] }).replace("12345.678", "1e999");
  writeFileSync(join(base, "infinity.json"), typed);
  const r = cli(["record", "infinity.json", "--store", dir]);
  assert.deepEqual([r.status, r.err.trim()], [1, "Not saved: the record holds a value that a file cannot keep: /offers/0/price"]);
  assert.deepEqual(readdirSync(join(dir, "runs")), []);
  assert.throws(() => save(dir, { ...headphones, confidence_overall: NaN }), /^Error: Not saved: the record /);
  // A file that somebody put there is named. A field with no value is as good as no field.
  writeFileSync(inRuns(dir, "typed.json"), typed);
  assert.deepEqual(rebuildIndex({ storeDir: dir }).problems, [{ file: "runs/typed.json", listed: false, reason: "it holds a value that a file cannot keep: /offers/0/price" }]);
  assert.ok(save(dir, { ...headphones, caveats: undefined }).id);
});

// --- A write that stops half way -----------------------------------------------------------------------------
test("a write that fails leaves the old file whole and no temporary file", () => {
  const dir = newStore("write-fails");
  const { id } = save(dir, headphones, 1);
  const files = [join(dir, "index.json"), ...[".json", ".md", ".compare.json"].map((end) => inRuns(dir, id + end))];
  const before = files.map(hash);
  const names = [];
  const failAt = (end) => (from, to) => {
    names.push([from, to]);
    if (to.endsWith(end)) throw Object.assign(new Error(`no way to ${to}`), { code: "EIO" });
    renameSync(from, to);
  };

  // Before the run file is there, nothing is saved, and the text holds the code but no path.
  for (const end of [".md", ".compare.json"]) {
    assert.throws(() => save(dir, golden("clothing-natural-materials"), 2, { rename: failAt(end) }), { message: "Not saved: the folder cannot be written (EIO)." });
  }
  const runFile = `${makeId(golden("clothing-natural-materials"), "2026-12-24T10:00:03.250Z")}.json`;
  assert.throws(() => save(dir, golden("clothing-natural-materials"), 3, { rename: failAt(runFile) }), { message: "Not saved: the folder cannot be written (EIO)." });
  assert.deepEqual(files.map(hash), before);
  assert.equal(rows(dir).length, 1);

  // Files that are right are not written again, so they can also be read-only. Only the list is.
  const { count, problems } = rebuildIndex({ storeDir: dir, rename: failAt(`${id}.md`) });
  assert.deepEqual([count, problems], [1, []]);
  assert.deepEqual(rebuildIndex({ storeDir: dir, rename: failAt("index.json") }).problems, [NOT_MADE("EIO")]);
  assert.deepEqual(files.map(hash), before);

  // After the run file is there, the run is saved. Only the list is old, and the text says what to do.
  const late = save(dir, golden("gift-recipient"), 4, { rename: failAt("index.json") });
  assert.deepEqual(late.messages, [notUpdated("EIO", dir)]);
  assert.ok(existsSync(inRuns(dir, `${late.id}.json`)));
  assert.equal(hash(files[0]), before[0]);

  assert.deepEqual(temporary(dir), []);
  assert.ok(names.length > 8);
  for (const [from] of names) {
    assert.equal(dirname(from), join(dir, "runs"));
    assert.match(from, /[\\/]\.tmp-[0-9a-f]{12}$/);
  }
  assert.equal(rebuildIndex({ storeDir: dir }).count, 2);
  fitsOldViewer(dir);
});

test("on Windows a file that somebody holds for a moment is tried again, and elsewhere a fault counts at once", () => {
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  const cases = [ // the system, the function, the fault, how often it comes, and if reindex then has a problem
    ["win32", "renameSync", "EPERM", 3, 0], ["win32", "renameSync", "EACCES", 4, 1], ["win32", "rmSync", "EBUSY", 3, 0], ["win32", "rmSync", "EIO", 1, 1], ["linux", "renameSync", "EBUSY", 1, 1],
  ];
  for (const [i, [system, name, code, times, problems]] of cases.entries()) {
    const dir = newStore(`raw-held-${i}`), { id } = save(dir, headphones), file = inRuns(dir, id + (name === "rmSync" ? ".compare.json" : ".md"));
    changePick(inRuns(dir, `${id}.json`));
    let left = times;
    const isHeld = (path, to) => (name === "rmSync" ? path : to) === file && left-- > 0;
    Object.defineProperty(process, "platform", { ...platform, value: system });
    try { assert.equal(withFault(name, isHeld, code, () => rebuildIndex({ storeDir: dir })).problems.length, problems, cases[i].join(" ")); }
    finally { Object.defineProperty(process, "platform", platform); }
    if (!problems) assert.ok(rowsFit(dir)[0].compare);
  }
});

// --- A command that a person copies ----------------------------------------------------------------------------
test("a path stands in a command only if no shell reads a sign of it", () => {
  const { good, bad } = json(join(root, "evals/path-cases.json"));
  assert.ok(good.length >= 8 && bad.length >= 20);
  for (const path of good) assert.deepEqual(commandLines("node x.mjs go", path), [`Run: node x.mjs go --store "${path}"`]);
  for (const path of bad) {
    assert.deepEqual(commandLines("node x.mjs go", path), ["Run: node x.mjs go --store <folder>", `The folder is: ${cleanText(path)}`], JSON.stringify(path));
  }
  assert.deepEqual(commandLines("node x.mjs go"), ["Run: node x.mjs go"], "the default store needs no folder");
});

test("a save whose list cannot be written prints a command that is safe to copy", () => {
  writeFileSync(join(base, "good.json"), JSON.stringify(headphones));
  const failing = (name) => {
    const dir = newStore(name);
    mkdirSync(join(dir, "index.json")); // a folder of this name: the file can never take its place
    const r = cli(["record", "good.json", "--store", dir]);
    assert.equal(r.status, 0, r.err);
    return { dir, lines: r.out.trim().split(/\r?\n/).slice(2) };
  };
  const risky = failing("raw-$(touch hi)");
  assert.equal(risky.lines.length, 2);
  assert.equal(risky.lines[0], "Saved. The list of runs was not updated (it is not a normal file). Run: node tools/store.mjs reindex --store <folder>");
  const reindex = cli(["reindex", "--store", risky.dir]);
  assert.equal(reindex.status, 1);
  assert.match(reindex.err, /^The list of runs was not made \(E[A-Z]+\)\. Rows can be older than their reports\. Run reindex again\.\r?\n$/);
  assert.equal(risky.lines[1], `The folder is: ${shown(risky.dir)}`);

  // The second accent character stays, because without it the command would name another folder.
  const accent = failing("raw-Cafe\u0301 (2)");
  assert.equal(accent.lines.length, 1);
  const command = accent.lines[0].slice(accent.lines[0].indexOf("Run: ") + "Run: ".length);
  assert.equal(command, `node tools/store.mjs reindex --store "${shown(accent.dir)}"`);
  rmSync(join(accent.dir, "index.json"), { recursive: true });
  const copied = spawnSync(command, { shell: true, cwd: root, encoding: "utf8" });
  assert.deepEqual(copied.stdout.trim().split(/\r?\n/), ["reindexed 1", MARKS(1)], copied.stderr);
});

// --- The stamp ---------------------------------------------------------------------------------------------
test("a saved run says when and by which version, whatever was typed", () => {
  const dir = newStore("stamp");
  const typed = [undefined, { at: "2020-01-01T00:00:00Z", discern_version: "9.9.9", rules: "00000000" }, "yesterday"];
  const ids = typed.map((recorded, i) => {
    const rec = copy(headphones);
    if (recorded !== undefined) rec.recorded = recorded;
    const before = copy(rec);
    const { id } = save(dir, rec, i);
    assert.deepEqual(rec, before, "the record of the caller changed");
    const { recorded: stamp, ...rest } = json(inRuns(dir, `${id}.json`));
    assert.deepEqual(stamp, { at: `2026-12-24T10:00:0${i}.250Z`, discern_version: VERSION, rules: RULES });
    assert.deepEqual(rest, headphones);
    return id;
  });
  const files = ids.map((id) => inRuns(dir, `${id}.json`));
  const before = files.map(hash);
  const times = rows(dir).map((r) => r.timestamp);
  assert.deepEqual(times, ids.map((_, i) => `2026-12-24T10:00:0${i}.250Z`));
  rebuildIndex({ storeDir: dir });
  assert.deepEqual(rows(dir).map((r) => r.timestamp), times, "reindex changed a time");
  assert.deepEqual(files.map(hash), before, "reindex wrote a run file");
});

test("an older run keeps the date of its name, and ten runs in one second keep their order", () => {
  const dir = newStore("times");
  const ids = Array.from({ length: 11 }, () => save(dir, headphones).id);
  for (const name of ["2026-06-23-older-run", "a-name-without-a-date", "20261399T000000Z-no-such-day"])
    writeFileSync(inRuns(dir, `${name}.json`), JSON.stringify(headphones));
  rebuildIndex({ storeDir: dir });
  const list = fitsOldViewer(dir);
  assert.deepEqual(list.map((r) => r.id), ["20261399T000000Z-no-such-day", "a-name-without-a-date", "2026-06-23-older-run", ...ids]);
  assert.deepEqual(list.slice(0, 3).map((r) => r.timestamp), ["unknown", "unknown", "2026-06-23T00:00:00Z"]);
  assert.match(ids[10], /-11$/);
});

test("the run id is readable for accents and different for two equal needs", () => {
  const need = (text) => { const rec = copy(headphones); rec.framed_requirements.need = text; return rec; };
  assert.equal(makeId(need("Überzug für Sofa"), "2026-12-24T10:00:00.000Z"), "20261224T100000Z-uberzug-fur-sofa");
  assert.equal(makeId(need("U\u0308berzug für große Sofas"), "2026-12-24T10:00:00.000Z"), "20261224T100000Z-uberzug-fur-grosse-sofas");
  const dir = newStore("ids");
  const ids = [1, 2].map(() => save(dir, need("静かなヘッドホン")).id);
  assert.deepEqual(ids, ["20261224T100000Z-run", "20261224T100000Z-run-2"]);
  fitsOldViewer(dir);
});

// --- Which store ---------------------------------------------------------------------------------------------
test("without a folder every entry uses the store of the Discern folder, from any working folder", () => {
  assert.equal(findStore(), join(root, "store"));
  assert.throws(() => findStore(""), /no name/);
  // A copy of the program, so that the test never writes into the store of this folder.
  const home = join(base, "raw-program");
  for (const part of ["tools", "schemas", "VERSION", "package.json"]) cpSync(join(root, part), join(home, part), { recursive: true });
  symlinkSync(join(root, "node_modules"), join(home, "node_modules"), "junction");
  mkdirSync(join(home, ".git")); // the usual case: the Discern folder is a clone
  const elsewhere = join(base, "raw-elsewhere");
  mkdirSync(elsewhere, { recursive: true });
  const tool = join(home, "tools/store.mjs");
  writeFileSync(join(elsewhere, "rec.json"), JSON.stringify(headphones));
  writeFileSync(join(elsewhere, "call.mjs"), `import { recordRun, rebuildIndex } from ${JSON.stringify(pathToFileURL(tool).href)};
import { readFileSync } from "node:fs";
recordRun(JSON.parse(readFileSync("rec.json", "utf8")));
console.log(rebuildIndex().count);`);

  const saved = cli(["record", "rec.json"], elsewhere, tool);
  assert.equal(saved.status, 0, saved.err);
  assert.match(saved.out, /^recorded \S+\r?\nFile: store\/runs\/\S+\.json\r?\n$/, "one more line than expected");
  assert.equal(rows(join(home, "store")).length, 1);
  for (const store of [[], ["--store", join(home, "store")]]) { // the second one names the default store
    const { status, out, err } = cli(["reindex", ...store], elsewhere, tool);
    assert.deepEqual([status, out.trim().split(/\r?\n/), err], [0, ["reindexed 1", MARKS(1)], ""]);
  }
  const called = spawnSync(process.execPath, ["call.mjs"], { cwd: elsewhere, encoding: "utf8" });
  assert.equal(called.stdout.trim(), "2", called.stderr);
  assert.equal(rows(join(home, "store")).length, 2);
  assert.deepEqual(readdirSync(elsewhere).sort(), ["call.mjs", "rec.json"], "something was written into the working folder");

  // The rule that git ignores the default store ends where that folder is a link into another repository.
  const linked = join(base, "raw-other-repository");
  mkdirSync(join(linked, ".git"), { recursive: true });
  renameSync(join(home, "store"), join(linked, "store"));
  linkTo(join(linked, "store"), join(home, "store"));
  assert.match(cli(["reindex"], elsewhere, tool).out, /^reindexed 2\r?\nThis store is inside a git repository\./);

  // With --store, a relative folder belongs to the working folder.
  const other = cli(["--store", "mine", "record", "rec.json"], elsewhere, tool);
  assert.equal(other.status, 0, other.err);
  assert.equal(rows(join(elsewhere, "mine")).length, 1);
  assert.match(cli(["reindex", "--store", "mine"], elsewhere, tool).out, /^reindexed 1$/m);
  assert.equal(rows(join(home, "store")).length, 2);
});

test("a wrong command gives the usage, and a wrong record is not saved", () => {
  for (const args of [[], ["record"], ["reindex", "--store"], ["reindex", "extra"]]) {
    const r = cli(args);
    assert.equal(r.status, 2, args.join(" "));
    assert.match(r.err, /^usage: /);
  }
  for (const args of [["record", "a.json", "b.json"], ["reindex", "--store", " "], ["reindex", "--store", "--other"]]) {
    const { code, out, err } = command(...args);
    assert.deepEqual([code, out, err.map((line) => line.slice(0, 7))], [2, [], ["usage: "]], args.join(" "));
  }
  const dir = newStore("refused");
  writeFileSync(join(base, "cut.json"), "{ not json");
  const cut = cli(["record", "cut.json", "--store", dir]);
  assert.deepEqual([cut.status, cut.err.trim()], [1, "Not saved: cut.json is not valid JSON."]);
  assert.deepEqual(command("record", join(dir, "no.json"), "--store", dir), { code: 1, out: [], err: [`Not saved: ${join(dir, "no.json")} cannot be read (ENOENT).`] });
  assert.throws(() => save(dir, { outcome: "RECOMMEND" }), /^Error: Not saved: the record does not fit the schema/);
  assert.deepEqual(readdirSync(join(dir, "runs")), []);
});

const IN_REPOSITORY = "This store is inside a git repository. Runs can hold private text. Check that git ignores this folder.";
test("a store below an entry named .git gives one line, and another store gives none", () => {
  const free = newStore("no-repository");
  assert.deepEqual(save(free, headphones, 1).messages, []);
  assert.deepEqual(rebuildIndex({ storeDir: free }).messages, []);

  const top = join(base, "repository");
  const inner = join(top, "a", "inner");
  mkdirSync(join(top, ".git"), { recursive: true });
  mkdirSync(inner, { recursive: true });
  writeFileSync(join(inner, ".git"), "gitdir: nowhere\n"); // a worktree has a file, not a folder
  // Two entries above one store still give one line. The store itself can hold the entry too.
  for (const dir of [join(top, "a", "store"), join(inner, "store"), inner]) {
    assert.deepEqual(save(dir, headphones, 1).messages, [IN_REPOSITORY], dir);
    assert.deepEqual(rebuildIndex({ storeDir: dir }).messages, [IN_REPOSITORY], dir);
  }
  const lines = cli(["reindex", "--store", join(inner, "store")]).out.trim().split(/\r?\n/);
  assert.deepEqual(lines, ["reindexed 1", IN_REPOSITORY, MARKS(1)]);
});

test("a store that is a link is looked at on both sides", () => {
  const repository = join(base, "raw-side-repository"), free = join(base, "raw-side-free");
  mkdirSync(join(repository, ".git"), { recursive: true }); mkdirSync(join(repository, "data")); mkdirSync(join(free, "data"), { recursive: true });
  linkTo(join(repository, "data"), join(free, "into"));
  linkTo(join(free, "data"), join(repository, "out"));
  linkTo(repository, join(free, "above"));
  for (const dir of [join(free, "into"), join(repository, "out"), join(free, "above", "data")]) {
    assert.deepEqual(rebuildIndex({ storeDir: dir }).messages, [IN_REPOSITORY], dir);
    assert.deepEqual(save(dir, headphones).messages, [IN_REPOSITORY], dir);
    rmSync(join(dir, "runs"), { recursive: true });
  }
  assert.deepEqual(rebuildIndex({ storeDir: join(free, "data") }).messages, []);
});

test("a look for .git that fails is named, unless there is no such entry", () => {
  const top = join(base, "no-look");
  const dir = join(top, "store");
  mkdirSync(dir, { recursive: true });
  const at = (folder) => (path) => path === join(folder, ".git");
  const look = (code, folder = dir) => withFault("lstatSync", at(folder), code, () => save(dir, headphones).messages);
  assert.deepEqual(look("EACCES"), ["Discern cannot see if this store is inside a git repository (EACCES). Runs can hold private text. Check that git ignores this folder."]);
  assert.deepEqual(look("ENOENT"), []);
  mkdirSync(join(top, ".git"));
  assert.deepEqual(look("EACCES"), [IN_REPOSITORY], "an entry in a folder above gives the sure answer");
});

test("the default store needs no line, because the repository ignores it", () => {
  const ignored = read(join(root, ".gitignore")).split(/\r?\n/);
  assert.ok(ignored.includes("**/store/runs/") && ignored.includes("**/store/index.json"));
});

test("no tool starts another program", () => {
  // test-check.mjs is no tool for a buyer: it runs the test files.
  const tools = readdirSync(join(root, "tools")).filter((f) => f.endsWith(".mjs") && f !== "test-check.mjs");
  for (const f of ["store.mjs", "compare.mjs", "coverage.mjs", "validate.mjs"]) assert.ok(tools.includes(f), f);
  assert.deepEqual(tools.filter((f) => read(join(root, "tools", f)).includes("child_process")), []);
});

// --- Other things in the folder ----------------------------------------------------------------------------------
test("only a file of the exact form is called a leftover, and never if it holds a run", () => {
  const dir = newStore("raw-points");
  const run = JSON.stringify(headphones);
  const put = (name, text) => writeFileSync(inRuns(dir, name), text);
  put(".older.json", run); put(".tmp-holiday.json", run); put("._a.json", "x"); put(".json", run);
  put(".tmp-0a1b2c3d4e5f", run.slice(0, 90)); put(".tmp-111111111111", run); put(".tmp-222222222222", asComparison("a"));
  put(".tmp-444444444444", deep(run)); put(".tmp-555555555555", deep(""));
  mkdirSync(inRuns(dir, ".tmp-333333333333"));
  const { problems, messages } = rebuildIndex({ storeDir: dir });
  const point = "its file name cannot be used as a run id (it begins with a point)";
  assert.deepEqual(problems, [
    { file: "runs/._a.json", listed: false, reason: point }, { file: "runs/.json", listed: false, reason: "its file name cannot be used as a run id (it is not the name of one file)" },
    { file: "runs/.older.json", listed: false, reason: point }, { file: "runs/.tmp-111111111111", listed: false, reason: point },
    { file: "runs/.tmp-444444444444", listed: false, reason: point }, { file: "runs/.tmp-holiday.json", listed: false, reason: point },
  ]);
  assert.deepEqual(messages, ["0a1b2c3d4e5f", "222222222222", "333333333333", "555555555555"].map((n) => `Left by a crash: runs/.tmp-${n}. Delete it when no Discern command runs.`));
});

test("reindex names each other entry that begins with .tmp- and does not tell anybody to delete it", () => {
  const dir = newStore("raw-foreign");
  const run = JSON.stringify(headphones);
  for (const name of [".tmp-old", ".tmp-aabbcc", ".tmp-0a1b2c3d4e5f0", ".tmp-0A1B2C3D4E5F", ".TMP-notes.md", ".tmp-"]) writeFileSync(inRuns(dir, name), run);
  writeFileSync(inRuns(dir, ".tmp-x.compare.json"), asComparison("a"));
  mkdirSync(inRuns(dir, ".tmp-draft")); writeFileSync(inRuns(dir, ".tmp-draft/record.json"), run);
  // What the program makes is a leftover, as a file and as a folder.
  const [file, folder] = [temporaryName(), temporaryName()];
  assert.notEqual(file, folder);
  writeFileSync(inRuns(dir, file), run.slice(0, 90)); mkdirSync(inRuns(dir, folder));
  const names = readdirSync(join(dir, "runs"));
  const { count, problems, messages } = rebuildIndex({ storeDir: dir });
  assert.deepEqual([count, problems], [0, []]);
  assert.deepEqual(messages, [
    ...[file, folder].sort().map((name) => `Left by a crash: runs/${name}. Delete it when no Discern command runs.`),
    ...names.filter((name) => name !== file && name !== folder).sort().map((name) => `Discern did not make this entry: runs/${name}`),
  ]);
  assert.deepEqual(readdirSync(join(dir, "runs")), names, "reindex deleted or added an entry");
});

test("an entry that begins with .tmp- and ends with .json is skipped only if it can hold a run", () => {
  const dir = newStore("raw-foreign-json");
  const run = JSON.stringify(headphones);
  const put = (name, text) => writeFileSync(inRuns(dir, name), text);
  const none = { ".tmp-0a1b2c3d4e51.compare.json": run.slice(0, 90), ".tmp-0a1b2c3d4e5f.json": "", ".tmp-holiday.json": run.slice(0, 90), ".tmp-notes.JSON": '{"notes":[]}' };
  for (const [name, text] of Object.entries(none)) put(name, text);
  for (const name of [".tmp-dir.compare.json", ".tmp-dir.json"]) { mkdirSync(inRuns(dir, name)); writeFileSync(inRuns(dir, join(name, "record.json")), run); }
  put(".tmp-run.compare.json", run); put(".tmp-run.json", run); put(".tmp-unread.json", "{}");
  const names = readdirSync(join(dir, "runs"));
  const { count, problems, messages } = withFault("readFileSync", (path) => path.endsWith(".tmp-unread.json"), "EACCES", () => rebuildIndex({ storeDir: dir }));
  assert.equal(count, 0);
  assert.deepEqual(messages, [...Object.keys(none), ".tmp-dir.compare.json", ".tmp-dir.json"].sort().map((name) => `Discern did not make this entry: runs/${name}`));
  const no = (why) => `its file name cannot be used as a run id (${why})`;
  assert.deepEqual(problems.map((p) => [p.file, p.reason]), [
    ["runs/.tmp-run.compare.json", no("it ends with .compare")], ["runs/.tmp-run.json", no("it begins with a point")], ["runs/.tmp-unread.json", no("it begins with a point")],
  ]);
  assert.deepEqual(readdirSync(join(dir, "runs")), names, "reindex deleted or added an entry");
});

test("a failed write removes only its own temporary file, and names one that it cannot remove", () => {
  const dir = newStore("raw-temporary");
  const isTemporary = (path) => /[\\/]\.tmp-[0-9a-f]{12}$/.test(path);
  const removed = [];
  const taken = () => withFault("rmSync", (path) => { removed.push(path); return false; }, "", () => save(dir, headphones));
  assert.throws(() => withFault("openSync", isTemporary, "EEXIST", taken), { message: "Not saved: the folder cannot be written (EEXIST)." });
  assert.deepEqual(removed, [], "the file of somebody else was removed");

  const full = (action) => withFault("rmSync", isTemporary, "EBADF", () => withFault("renameSync", (path) => isTemporary(path), "EIO", action));
  assert.throws(() => full(() => save(dir, headphones)), /^Error: Not saved: the folder cannot be written \(EIO\), and runs\/\.tmp-[0-9a-f]{12} could not be removed \(EBADF\)\.$/);
  assert.equal(temporary(dir).length, 1);
});

test("reindex leaves drafts and checks alone, and names what is left over", () => {
  const dir = newStore("leftovers");
  const { id } = save(dir, headphones);
  const put = (name, text = "{}") => { mkdirSync(dirname(inRuns(dir, name)), { recursive: true }); writeFileSync(inRuns(dir, name), text); };
  put("checks/x.json"); put("drafts/new/record.json"); put("drafts/edited/record.json"); put("drafts/old/record.json"); put("drafts/old/returns/a.json");
  put(".tmp-0a1b2c3d4e5f"); put("20260101T000000Z-gone.md"); put("20260101T000000Z-gone.features.compare.json"); put("notes.txt");
  const past = new Date(Date.now() - 31.5 * 24 * 60 * 60 * 1000);
  // A draft is as old as its newest file: "edited" has an old folder and a new record.
  for (const p of ["drafts/old/returns/a.json", "drafts/old/record.json", "drafts/old/returns", "drafts/old", "drafts/edited"]) utimesSync(inRuns(dir, p), past, past);
  const all = readdirSync(join(dir, "runs"), { recursive: true }).sort();
  const { count, problems, messages } = rebuildIndex({ storeDir: dir });
  assert.deepEqual([count, problems], [1, []]);
  assert.deepEqual(messages, [
    "Left by a crash: runs/.tmp-0a1b2c3d4e5f. Delete it when no Discern command runs.",
    "No run belongs to this file: runs/20260101T000000Z-gone.features.compare.json",
    "No run belongs to this file: runs/20260101T000000Z-gone.md",
    "No run belongs to this file: runs/checks/x.json",
    "Old draft: runs/drafts/old (31 days). Delete it if you do not need it.",
  ]);
  assert.deepEqual(readdirSync(join(dir, "runs"), { recursive: true }).sort(), all, "reindex deleted or added a file");
  assert.ok(statSync(inRuns(dir, "drafts/old/record.json")).isFile());
  assert.deepEqual(fitsOldViewer(dir).map((r) => r.id), [id]);
});

test("a draft whose age cannot be read is named, and one that went away is not", () => {
  const dir = newStore("raw-drafts");
  save(dir, headphones);
  const draft = inRuns(dir, join("drafts", "mine"));
  mkdirSync(draft, { recursive: true });
  const reindex = () => reindexOf(dir), clean = { code: 0, out: ["reindexed 1"], err: [] }, named = (...err) => ({ ...clean, code: 1, err });
  assert.deepEqual(reindex(), clean);
  const isDraft = (path) => path === draft;
  assert.deepEqual(withFault("lstatSync", isDraft, "EACCES", reindex), named("Draft of unknown age: runs/drafts/mine cannot be read (EACCES)."));
  assert.deepEqual(withFault("lstatSync", isDraft, "ENOENT", reindex), clean, "somebody deleted it in this moment");
  // Something inside the folder is missing, but the folder itself is still there.
  writeFileSync(join(draft, "record.json"), "{}");
  assert.deepEqual(withFault("lstatSync", (path) => path === join(draft, "record.json"), "ENOENT", reindex), named("Draft of unknown age: runs/drafts/mine cannot be read (ENOENT)."));
  assert.deepEqual(withFault("readdirSync", (path) => path === dirname(draft), "EACCES", reindex), named("The drafts were not checked: runs/drafts cannot be read (EACCES)."));
  rmSync(dirname(draft), { recursive: true }); writeFileSync(dirname(draft), "a file with the name of the folder");
  assert.deepEqual(reindex(), named("The drafts were not checked: runs/drafts cannot be read (ENOTDIR)."));
});

test("what is no draft is named, and no line holds the path of an error", () => {
  const dir = newStore("raw-no-drafts");
  save(dir, headphones);
  const drafts = inRuns(dir, "drafts");
  mkdirSync(drafts);
  writeFileSync(join(drafts, "note.txt"), "text");
  linkTo(base, join(drafts, "shared"));
  assert.deepEqual(rebuildIndex({ storeDir: dir }).messages, [
    "No draft: runs/drafts/note.txt is not a folder.",
    "No draft: runs/drafts/shared is a link. Discern follows no link inside the store folder.",
  ]);
  const closed = (action) => () => withFault("readdirSync", (path) => path === join(dir, "runs"), "EACCES", action);
  assert.throws(closed(() => rebuildIndex({ storeDir: dir })), { message: "The list of runs was not made: the folder cannot be read (EACCES)." });
});

test("the age of a draft counts to the second and follows no link", () => {
  const dir = newStore("raw-ages");
  save(dir, headphones);
  const outside = join(base, "raw-new-files");
  mkdirSync(outside);
  writeFileSync(join(outside, "new.txt"), "changed today");
  const month = 30 * 24 * 60 * 60 * 1000;
  const draft = (name, age) => {
    const folder = inRuns(dir, join("drafts", name));
    mkdirSync(folder, { recursive: true });
    linkTo(outside, join(folder, "link"));
    const then = new Date(Date.now() - age);
    lutimesSync(join(folder, "link"), then, then);
    utimesSync(folder, then, then);
  };
  draft("just-over", month + 60_000);
  draft("just-under", month - 60_000);
  assert.deepEqual(rebuildIndex({ storeDir: dir }).messages, ["Old draft: runs/drafts/just-over (30 days). Delete it if you do not need it."]);
});

test("the comparison names the reason for each name that it cannot join", () => {
  const change = (fn) => { const rec = copy(headphones); fn(rec); return () => buildComparison(resultOf(rec)); };
  assert.throws(change((r) => { r.pick.product = "Ghost"; }), { message: 'the pick "Ghost" does not fit one product of this run' });
  assert.throws(change((r) => { r.runners_up = [{ product: "Ghost", maker: "x" }]; }), { message: 'the runner-up "Ghost" does not fit one product of this run' });
  assert.throws(change((r) => { r.shortlist.push({ ...r.shortlist[0], product: "Ghost" }); }), { message: 'the shortlist entry "Ghost" does not fit one product of this run' });
  // Two entries of one product are one row.
  assert.equal(change((r) => { r.shortlist.push(r.shortlist[0]); })().items.length, headphones.candidates.length);
});
