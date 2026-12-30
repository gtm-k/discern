// Durable run store writer (Discern v2 — spec: prd/discern/specs/2026-06-23-durable-store-and-tui-viewer-design.md).
//
// The run file (runs/<id>.json) is the only source. A save writes the files and the row of its own run and changes no other
// run. reindex makes the outputs of each run and the list again from the run files and their checks files alone.
//
// The order of a save: the checks file, the outputs, the run file (from here on the run exists), the list, the visual page,
// the draft. The features file is the last output, because it holds the SHA-256 of the report and of the comparison.
import {
  closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { createRequire } from "node:module";
import { reportText } from "./render.mjs";
import { chartOf } from "./chart.mjs";
import { cleanText, commandLines, idProblem, nameKey, plural } from "./clean.mjs";
import { isRecord } from "./identity.mjs";
import { buildComparison, ComparisonUnavailable } from "./compare.mjs";
import { featuresFile, featuresViolations } from "./features.mjs";
import { changedOutputs, linesOf, RULES, rulesOf, RUNNING, signedNeed, versionOf } from "./lines.mjs";
import { evaluate as evaluateRecord, PARTS, resultNotTested } from "./rules.mjs";
import { pageHtml as visualPage } from "./page.mjs";

/** Every step on files goes through this object, so that a test can count it and stop it. The third value of a rename comes only from a test. */
export const disk = {
  closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync,
  renameSync: (from, to, rename = renameSync) => rename(from, to),
};

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const schema = (name) => JSON.parse(disk.readFileSync(join(root, "schemas", name), "utf8"));
const PART = "^[a-z]+\\.[a-z-]+$", RETURN_NAME = "^(harvester|teardown|sourcing)-[1-9][0-9]*$";
const listOf = (items) => ({ type: "array", items });
const allOf = (properties) => ({ type: "object", required: Object.keys(properties), properties });

/** The form of a checks file. "delivered" says what the buyer got at the save. */
function checksForm(fields) {
  const orNull = (type) => ({ type: [type, "null"] }), partIds = listOf({ type: "string", pattern: PART });
  return allOf({
    format: { const: 1 }, id: { type: "string" }, started: orNull("string"), checks: { ...orNull("integer"), minimum: 0 }, first_broken: partIds,
    changes: listOf({ ...allOf({ path: { ...listOf({ type: ["string", "integer", "object"] }), minItems: 1 } }), anyOf: [{ required: ["before"] }, { required: ["after"] }] }),
    earlier: listOf(allOf({ kind: { enum: ["session", "run"] }, id: orNull("string"), rules: { ...orNull("array"), items: { type: "string", pattern: "^[a-z]+$" } } })),
    returns: listOf(allOf({ name: { type: "string", pattern: RETURN_NAME }, sha256: orNull("string"), shape_ok: orNull("boolean"), readable: { type: "boolean" } })),
    delivered: allOf({
      discern_version: { type: "string" }, rules: { type: "string" }, state: fields.state, broken: partIds, sources: { ...orNull("integer"), minimum: 0 },
      confidence: fields.confidence, price: fields.price, policy: fields.policy,
    }),
  });
}

let forms;
/** The tests of the forms. They are compiled at the first test and not at the start, because some commands need none. */
function validators() {
  if (forms) return forms;
  const Ajv2020 = require("ajv/dist/2020.js"), addFormats = require("ajv-formats"); // only here: the other work needs no package
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  const [record, index, comparison] = ["recommendation-object", "store-index", "store-compare"].map((name) => ajv.compile(schema(`${name}.schema.json`)));
  forms = { record, index, comparison, checks: ajv.compile(checksForm(schema("store-features.schema.json").properties)) };
  return forms;
}
const faultText = (e) => `${e.instancePath || "/"} ${e.message}`;

const DAY_MS = 24 * 60 * 60 * 1000;
const OLD_DRAFT_DAYS = 30;

// --- Place ------------------------------------------------------------------------------------------

/** The one place that decides which store is meant, for the commands and for the exported writers. */
export function findStore(dir) {
  if (dir === undefined || dir === null) return join(root, "store"); // from any working folder
  if (typeof dir !== "string" || !dir.trim()) throw new Error("the store folder has no name");
  return resolve(dir);
}

/** A path for a person: relative to the Discern folder if it is inside, else the full path. */
export function shownPath(path) {
  const rel = relative(root, path);
  const shown = rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : path;
  return process.platform === "win32" ? shown.replaceAll("\\", "/") : shown; // elsewhere it can be part of a name
}

/** A sentence and the command that repairs the list. */
function withReindex(sentence, store) {
  const [command, ...rest] = commandLines("node tools/store.mjs reindex", store === findStore() ? undefined : shownPath(store));
  return [`${sentence} ${command}`, ...rest];
}

const NO_LINK = "Discern follows no link inside the store folder";
/** Something that Discern does not use, with a reason that a person can read. */
export class OddEntry extends Error {}

/** The folders in which Discern writes, from the outer one to the inner ones. */
export const FOLDERS = ["runs", "runs/drafts", "runs/checks"];
/**
 * Stops if one of these folders is a link (or a junction of Windows), because then each write would go to another place. The
 * store folder itself may be a link: a person chose it.
 */
export function refuseLinks(store, names = FOLDERS) {
  for (const name of names) {
    let entry;
    try { entry = disk.lstatSync(join(store, name), { throwIfNoEntry: false }); }
    catch (e) {
      if (e?.code === "ENOTDIR") continue; // a file stands above it. Windows gives no error here
      throw new OddEntry(`${name} cannot be read${codeOf(e)}`);
    }
    if (entry?.isSymbolicLink()) throw new OddEntry(`${name} is a link. ${NO_LINK}`);
  }
}

/**
 * One line if a git repository holds the store. This program starts no other program and reads no settings of a
 * repository, so it cannot say if git ignores the folder: a person checks that. The default store needs no line,
 * because .gitignore of this repository names it. A store can be a link, or stand below one, so the folders above the
 * typed path and above the real one count.
 */
export function repositoryLine(store) {
  const check = "Runs can hold private text. Check that git ignores this folder.";
  let unseen = null, real = store;
  try { real = disk.realpathSync(store); } catch (e) { unseen = codeOf(e); }
  for (const start of new Set([store, real])) {
    if (start === findStore()) continue;
    for (let folder = start; ; folder = dirname(folder)) {
      try { if (disk.lstatSync(join(folder, ".git"), { throwIfNoEntry: false })) return `This store is inside a git repository. ${check}`; }
      catch (e) { if (e?.code !== "ENOENT") unseen ??= codeOf(e); }
      if (folder === dirname(folder)) break;
    }
  }
  return unseen === null ? null : `Discern cannot see if this store is inside a git repository${unseen}. ${check}`;
}

// --- Id, time, row ------------------------------------------------------------------------------------

// Letters that are no accented form of another letter, so that taking the accents off does not reach them.
const PLAIN_LETTERS = { ß: "ss", æ: "ae", œ: "oe", ø: "o", ł: "l", đ: "d" };
const slug = (s) => String(s).toLowerCase().replace(/[ßæœøłđ]/g, (c) => PLAIN_LETTERS[c])
  .normalize("NFD").replace(/\p{M}+/gu, "")
  .replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 40).replace(/-+$/, "") || "run";
export function makeId(rec, nowIso) {
  const ts = nowIso.replace(/[-:]/g,"").replace(/\.\d+Z$/,"Z");
  const base = rec?.framed_requirements?.need || rec?.candidates?.[0]?.category_taxonomy || "run";
  return `${ts}-${slug(base)}`;
}

/** The names in a folder of the store. A folder that is not there yet has none. */
function namesIn(store, folder) {
  try { return disk.readdirSync(join(store, folder)); }
  catch (e) { if (e?.code === "ENOENT") return []; throw e; }
}

/**
 * An id that no file of a run, no row and no open request has. Large and small letters count as equal, because Windows and macOS
 * do not see them.
 */
function newId(store, first, ids) {
  const names = ["runs", "runs/checks"].flatMap((folder) => namesIn(store, folder)).map((name) => name.toLowerCase());
  const listed = new Set([...ids, ...openSessions(store).map((session) => session.id)].map((id) => id.toLowerCase()));
  for (let n = 1; ; n++) {
    const id = n === 1 ? first : `${first}-${n}`, small = id.toLowerCase();
    if (!listed.has(small) && !names.some((name) => name.startsWith(`${small}.`))) return id;
  }
}

/** The id for a new request. It needs no packages, so each id in the list counts, also if the list is damaged. */
export function newRunId(store, rec, nowIso) {
  refuseLinks(store);
  let rows = [];
  try { rows = parse(readNormal(join(store, "index.json"))); } catch { /* no list, or one that nobody can read */ }
  const ids = (Array.isArray(rows) ? rows : []).map((row) => row?.id).filter((id) => typeof id === "string");
  try { return newId(store, makeId(rec, nowIso), ids); }
  catch (e) { throw new OddEntry(`the folder cannot be read${codeOf(e)}`); }
}

/** When the run was saved: the stamp, else the time or the date in its file name, else "unknown". */
function timeOf(rec, id) {
  if (rec.recorded?.at) return rec.recorded.at;
  const full = id.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/);
  const day = id.match(/^(\d{4}-\d{2}-\d{2})(?!\d)/);
  const iso = full ? `${full[1]}-${full[2]}-${full[3]}T${full[4]}:${full[5]}:${full[6]}Z` : day ? `${day[1]}T00:00:00Z` : "";
  return Number.isNaN(Date.parse(iso)) ? "unknown" : iso;
}

const FILE_NAMES = ["id", "json", "md", "compare"];
/** A row with clean text. The id and the paths name files, so they stay as they are. */
const cleanRow = (row) => Object.fromEntries(Object.entries(row)
  .map(([key, value]) => [key, typeof value === "string" && !FILE_NAMES.includes(key) ? cleanText(value) : value]));

/** The row of a run. Need, pick and confidence are those of its features file, and the need starts with the sign of the state. */
const rowOf = (rec, id, { need, state, pick, confidence }, hasComparison) => cleanRow({
  id, timestamp: timeOf(rec, id),
  need: signedNeed(need, state),
  category_taxonomy: rec.candidates[0]?.category_taxonomy,
  beneficiary_type: rec.beneficiary.type === "recipient" ? "recipient" : "self",
  outcome: rec.outcome, reason_code: rec.reason_code,
  pick, confidence_overall: confidence,
  json: `runs/${id}.json`, md: `runs/${id}.md`,
  ...(hasComparison ? { compare: `runs/${id}.compare.json` } : {}),
});

/** Oldest first. In one second the plain id stands before -2, and -2 before -10. */
function byTime(a, b) {
  const [x, y] = [a, b].map((r) => Date.parse(r.timestamp) || 0);
  return x - y || a.id.localeCompare(b.id, "en", { numeric: true });
}

// --- Files --------------------------------------------------------------------------------------------

/** The error code of the system, else the class of the error. Never its message, because that holds a full path. */
const classOf = (e) => ` (${e?.constructor?.name || "unknown error"})`;
export const codeOf = (e) => (/^[A-Z][A-Z0-9_]*$/.test(e?.code ?? "") ? ` (${e.code})` : classOf(e)) + (e?.left ?? ""); // left: see writeWhole
/** Why something was not written, as a part of a sentence. */
export const cannotWrite = (e) => (e instanceof OddEntry ? e.message : `the folder cannot be written${codeOf(e)}`);
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** On Windows a virus scanner or an open viewer can hold a file for a moment. */
function withPatience(change) {
  for (let tries = 1; ; tries++) {
    try { return change(); }
    catch (e) {
      const held = process.platform === "win32" && ["EPERM", "EACCES", "EBUSY"].includes(e?.code);
      if (!held || tries === 4) throw e;
      pause(50 * tries);
    }
  }
}

/**
 * A new name for a temporary file, or for a folder that is on its way out. All such names come from here, so reindex
 * knows them. TEMPORARY fits these names and no other, and each entry with another name is of somebody else.
 */
export const temporaryName = () => `.tmp-${randomBytes(6).toString("hex")}`;
const TEMPORARY = /^\.tmp-[0-9a-f]{12}$/;

/**
 * Write a file so that a reader never sees half of it: write the text beside it, then rename in one step.
 * The temporary file is in runs/, which git ignores, so a crash leaves nothing that git would add.
 */
export function writeWhole(store, path, text, rename) {
  const name = temporaryName();
  const temporary = join(store, "runs", name);
  const file = disk.openSync(temporary, "wx"); // fails if the name is taken, so from here on the file is of this call
  try {
    try { disk.writeFileSync(file, text); disk.fsyncSync(file); } finally { disk.closeSync(file); }
    withPatience(() => disk.renameSync(temporary, path, rename));
  } catch (e) {
    try { disk.rmSync(temporary, { force: true }); }
    catch (left) { if (e instanceof Error) e.left = `, and runs/${name} could not be removed${codeOf(left)}`; }
    throw e;
  }
}
const asJson = (value) => JSON.stringify(value, null, 2) + "\n";

/** Why an entry is not read, or null. A link can lead out of the store, and reading a pipe would never end. */
const oddEntry = (entry) => (entry.isSymbolicLink() ? `it is a link, and ${NO_LINK}` : entry.isFile() ? null : "it is not a normal file");
export function readNormal(path) {
  const odd = oddEntry(disk.lstatSync(path));
  if (odd) throw new OddEntry(odd);
  return disk.readFileSync(path);
}
const parse = (bytes) => JSON.parse(bytes.toString("utf8"));

/** The place of the first value that a JSON text does not keep, or null. 1e999 is read as infinity and written as null. */
function changedPlace(value, again, place = "") {
  if (value === again) return null;
  const isObject = (v) => typeof v === "object" && v !== null;
  if (!isObject(value) || !isObject(again) || Array.isArray(value) !== Array.isArray(again)) return place || "/";
  for (const key of Object.keys(value)) {
    if (value[key] === undefined && !Array.isArray(value)) continue; // the schema too takes such a field for absent
    const found = changedPlace(value[key], again[key], `${place}/${key}`);
    if (found) return found;
  }
  return null;
}

/**
 * What is wrong with a record, or null. The text that will be written counts, and not only the value in memory. It throws
 * MODULE_NOT_FOUND if the packages that test the form are missing.
 */
export function recordFault(rec) {
  const validate = validators().record;
  if (!validate(rec)) return `does not fit the schema: ${validate.errors.map(faultText).join("; ")}`;
  const place = changedPlace(rec, JSON.parse(JSON.stringify(rec)));
  return place && `holds a value that a file cannot keep: ${place}`;
}

/** True if a part of a run stands anywhere in a parsed text. It has a list of its own and no recursion: a file can have more levels than the stack holds. */
const RUN_KEYS = ["beneficiary", "framed_requirements", "candidates"];
function holdsRun(value) {
  const open = [value];
  while (open.length) {
    const part = open.pop();
    if (typeof part !== "object" || part === null) continue;
    if (RUN_KEYS.some((key) => Object.hasOwn(part, key))) return true;
    for (const inner of Object.values(part)) open.push(inner);
  }
  return false;
}

/**
 * The outputs of a run. A new kind of output is a new entry here, and all rules below then hold for it. The order of this list
 * is the order in which new ones are written. `end` is the end of the file name, in small letters.
 * `holds` tests the content with the form of this kind. Without `holds` the name alone is the proof.
 */
const REPORT = ".md", COMPARISON = ".compare.json", FEATURES = ".features.compare.json", PAGE = ".html";
const OUTPUTS = [
  { end: REPORT, what: "report" },
  { end: COMPARISON, what: "comparison", holds: (value) => validators().comparison(value) },
  { end: FEATURES, what: "features file", holds: (value) => ["format", "id", "files"].every((key) => Object.hasOwn(Object(value), key)) },
  { end: PAGE, what: "visual page" },
];
/** The order in which old files are removed, so that no old page stands beside a new report. The rename replaces an old report in one step. */
const REMOVED_FIRST = [PAGE, COMPARISON, FEATURES];
/** The viewer reads no larger features file. */
const LARGEST_FEATURES = 8_000_000;

/** The kind of output that a file name stands for. The longest end counts, because one end can be a part of another. */
const byLength = [...OUTPUTS].sort((a, b) => b.end.length - a.end.length);
const outputOf = (name) => byLength.find(({ end }) => name.toLowerCase().endsWith(end));

/**
 * What stands in the place of an output. This function alone decides what a save or reindex may replace. It looks at the target
 * itself and not at a list of names, because Windows and macOS do not see large and small letters. It gives one of:
 *   {}                nothing stands there
 *   { mine, bytes }   the output of this run, which may be replaced or removed (without `bytes` for a page)
 *   { mine, unread }  the same, but the system does not let it be read (only for an output whose name is the proof)
 *   { taken }         something else, with the reason. It stays.
 *   { noAnswer }      the system does not say what stands there, so no file of the run may change
 */
function look(path, id, { end, what, holds }) {
  let bytes, value;
  try {
    const entry = disk.lstatSync(path, { throwIfNoEntry: false });
    if (!entry) return {};
    const odd = oddEntry(entry);
    if (odd) return { taken: odd };
  } catch (e) { return { noAnswer: codeOf(e) }; }
  if (end === PAGE) return { mine: true }; // each reindex makes it again, so nobody reads the old one
  try { bytes = disk.readFileSync(path); } catch (e) { return holds ? { noAnswer: codeOf(e) } : { mine: true, unread: codeOf(e) }; }
  if (!holds) return { mine: true, bytes };
  try { value = parse(bytes); } catch { return { taken: "it is not valid JSON" }; }
  if (holdsRun(value)) return { taken: "it holds a run" };
  if (!holds(value)) return { taken: `it does not hold a ${what}` };
  return value.id === id ? { mine: true, bytes } : { taken: `it holds the ${what} of another run` };
}
const lookAtOutputs = (store, id) => OUTPUTS.map((output) => {
  const file = `runs/${id}${output.end}`;
  return { ...output, file, ...look(join(store, file), id, output) };
});
const staysText = ({ file, taken }) => `${file} stays as it is, because ${taken}`;
const MOVE = "Move it out of runs/, then run reindex again";

/** True if an entry holds no whole run. A temporary file can hold one after a stop just before the last step. */
function isRest(path) {
  let bytes;
  try { bytes = readNormal(path); } catch (e) { return e instanceof OddEntry; } // a folder is a request that was saved
  try { return !holdsRun(parse(bytes)); } catch { return true; }
}

/**
 * What stands in runs/. `files` are the names of all runs, and of each file that could hold one. `temporary` is what a
 * crash left, `foreign` are the other entries that begin with .tmp-, and `strays` are outputs without a run. `unsure` are
 * problems: outputs for which the system does not say if there is a run.
 */
function listRuns(store) {
  const runs = join(store, "runs");
  const names = disk.readdirSync(runs).sort();
  const there = new Set(names);
  // Only the system knows if a name in other letters is the same file.
  const isThere = (name) => there.has(name) || disk.lstatSync(join(runs, name), { throwIfNoEntry: false }) !== undefined;
  // Such a system also finds a.json where a.JSON stands, but only the exact ending makes a run.
  const noRuns = new Set(names.filter((name) => !name.endsWith(".json")).map((name) => name.toLowerCase()));
  // macOS also takes both forms of an accent for one name, and only the short form makes a run. Where both stand, the system sees a difference.
  const short = new Set(names.filter((name) => name === name.normalize("NFC")).map((name) => name.toLowerCase()));
  for (const name of names.map((name) => name.normalize("NFC").toLowerCase())) if (!short.has(name)) noRuns.add(name);
  const hasRunFile = (name) => there.has(name) || (!noRuns.has(name.toLowerCase()) && isThere(name));
  const files = [], strays = [], temporary = [], foreign = [], unsure = [];
  for (const name of names) {
    const output = outputOf(name), isOurs = TEMPORARY.test(name), isForeign = !isOurs && /^\.tmp-/i.test(name);
    if (output) {
      const id = name.slice(0, -output.end.length), right = id + output.end;
      try {
        const hasRun = !idProblem(id) && hasRunFile(`${id}.json`);
        if (hasRun && (name === right || (!there.has(right) && isThere(right)))) continue; // publishRun looks at it
      } catch (e) {
        unsure.push({ file: `runs/${name}`, listed: false, reason: `the system does not say if a run belongs to it${codeOf(e)}` });
        continue;
      }
    }
    const isJson = /\.json$/i.test(name), mustOpen = isOurs || output?.holds || (isForeign && isJson);
    if (mustOpen ? !isRest(join(runs, name)) : isJson) files.push(name);
    else if (isOurs) temporary.push(name);
    else if (isForeign) foreign.push(name);
    else if (output) strays.push(name);
  }
  return { files, strays, temporary, foreign, unsure };
}

/** { id, rec }, { id, reason }, or only { reason } if the name makes the file no run. Only reads. */
function readRun(store, name) {
  const id = name.replace(/\.json$/i, "");
  const wrongName = idProblem(id) ?? (name.endsWith(".json") ? null : "its ending is not .json in small letters");
  if (wrongName) return { reason: `its file name cannot be used as a run id (${wrongName})` };
  let bytes, rec;
  try { bytes = readNormal(join(store, "runs", name)); }
  catch (e) { return { id, reason: e instanceof OddEntry ? e.message : `it cannot be read${codeOf(e)}` }; }
  try { rec = parse(bytes); }
  catch { return { id, reason: "it is not valid JSON" }; }
  const fault = recordFault(rec);
  if (fault) return { id, reason: `it ${fault}` };
  // One strange file name must not make the whole list invalid.
  if (!validators().index([rowOf(rec, id, { need: "", state: "ok", pick: null, confidence: null }, true)])) return { id, reason: "its file name cannot be used as a run id" };
  return { id, rec };
}

/** The checks file of a save without a session. Nobody counted the checks, so its report has no line about them. */
const NO_SESSION = { started: null, checks: null, first_broken: [], changes: [], earlier: [], returns: [] };

/** The checks file of a run: { checks }, { missing } or { fault } with the reason. It gives only text and never decides a mark. */
function readChecks(store, id) {
  let checks;
  try { checks = parse(readNormal(join(store, "runs", "checks", `${id}.json`))); }
  catch (e) {
    if (e?.code === "ENOENT") return { missing: true };
    return { fault: e instanceof OddEntry ? e.message : e instanceof SyntaxError ? "it is not valid JSON" : `it cannot be read${codeOf(e)}` };
  }
  if (!validators().checks(checks)) return { fault: "it does not hold the checks of a run" };
  return checks.id === id ? { checks } : { fault: "it holds the checks of another run" };
}

const STOPPED = "an unexpected error stopped it";
/**
 * The comparison of a run: { text }, or { reason } for the report and the features file. `missing` is there too if the names of
 * the record cannot be joined, and `fault` if something is wrong with Discern.
 */
function comparisonOf(result, id, isTaken, makeComparison) {
  let text;
  try {
    text = asJson({ ...makeComparison(result), id });
    const validate = validators().comparison;
    if (!validate(JSON.parse(text))) return { reason: STOPPED, fault: `the result does not fit its schema: ${faultText(validate.errors[0])}` };
  } catch (e) {
    return e instanceof ComparisonUnavailable ? { reason: e.message, missing: e.message } : { reason: STOPPED, fault: STOPPED + classOf(e) };
  }
  return isTaken ? { reason: "another file has its name", isBlocked: true } : { text };
}

const sha256 = (text) => createHash("sha256").update(text).digest("hex");
/** A features file that says two things. The message names the field, and never a value of the record. */
class FeaturesFault extends Error {}

/**
 * What is made from a run, for a save and for reindex: `texts` holds the text of each output by its ending, `file` is the features
 * file, `values` and `since` are from linesOf, and `missing` and `fault` from comparisonOf. The rules run one time, and every
 * output takes this one result. If an output cannot be made, all of them say that the record could not be tested, so that no
 * report contradicts its features file. Then `untested` says why.
 */
function outputsOf(rec, id, { store, checks, isTaken, makeComparison, evaluate }) {
  const version = versionOf(rec.recorded?.discern_version);
  const make = (result) => {
    const comparison = result.view === null ? {} : comparisonOf(result, id, isTaken, makeComparison);
    const ctx = {
      version, id, name: null, store, saved: true, reason: null, session: checks, delivered: checks?.delivered ?? null,
      returns: rec.recorded?.returns ?? null, no_comparison: comparison.reason ?? null, result,
    };
    const report = `${reportText(rec, ctx)}\n`;
    const files = { report: sha256(report), compare: comparison.text === undefined ? null : sha256(comparison.text) };
    const text = linesOf(rec, result, ctx);
    const file = featuresFile(result, text, chartOf(result), { id, rules: rec.recorded?.rules, files }), features = asJson(file);
    const [problem] = featuresViolations(JSON.parse(features));
    if (problem) throw new FeaturesFault(problem.split(":", 1)[0]);
    const isLarge = Buffer.byteLength(features) > LARGEST_FEATURES;
    return {
      texts: { [REPORT]: report, [COMPARISON]: comparison.text, [FEATURES]: isLarge ? undefined : features },
      file, values: text.values, since: text.since, isLarge, isBlocked: comparison.isBlocked, missing: comparison.missing, fault: comparison.fault,
    };
  };
  const result = evaluate(rec, { version });
  try { return make(result); }
  catch (e) {
    const why = e instanceof FeaturesFault ? ` (${e.message})` : classOf(e);
    return { ...make(resultNotTested(result.recalls)), untested: `${id}: its outputs say that Discern could not test this record${why}` };
  }
}

/** Looks at the places of the outputs and works out the new ones, or gives { failed }. It changes nothing. */
function planRun(store, rec, id, options) {
  const places = lookAtOutputs(store, id), isTaken = places.some((place) => place.end === COMPARISON && place.taken);
  try {
    const made = outputsOf(rec, id, { ...options, store, isTaken });
    const right = places.filter(({ end, bytes }) => made.texts[end] !== undefined && bytes?.equals(Buffer.from(made.texts[end]))).map(({ end }) => end);
    return { rec, id, places, made, right: new Set(right) };
  } catch (e) { return { rec, id, places, failed: `its outputs could not be made${classOf(e)}` }; }
}

/**
 * Publishes one run, for a save and for reindex, after planRun: remove what differs, write what is missing. A file that holds the
 * right bytes already stays as it is. If a step fails, the work on this run ends there, and the next reindex completes it.
 *
 * Returns { row, others, stopped }. `row` is there only if the report surely holds the intended bytes now, and it
 * names the comparison by the same rule. `others` names what stood in the way or could
 * not be read. `stopped` says why the work ended: `why` for a save, `line` with the file for reindex.
 */
function publishRun(store, { rec, id, places, made, right, failed }, rename) {
  if (failed) return { row: null, others: [], stopped: { why: failed, line: failed } };
  const { texts } = made, others = [];
  const isMeant = (end) => texts[end] !== undefined || (end === COMPARISON && made.isBlocked);
  const notWritten = (place) => `${isMeant(place.end) ? `its ${place.what} was not written: ` : ""}${staysText(place)}. ${MOVE}`;
  for (const place of places) if (place.taken && place.end !== REPORT) others.push(notWritten(place));
  if (made.isLarge) others.push(`its features file was not written, because it is larger than ${LARGEST_FEATURES.toLocaleString("en")} bytes`);

  const work = () => {
    for (const { file, noAnswer } of places) if (noAnswer) {
      const why = `${file} cannot be read${noAnswer}`;
      return { why, line: `no file of this run was changed, because ${why}` };
    }
    const open = places.filter(({ end }) => end !== PAGE && !right.has(end));
    const isChanged = open.some(({ end, mine, taken }) => mine || (!taken && texts[end] !== undefined));
    const old = places.filter(({ end, mine }) => mine && (end === PAGE ? isChanged : end !== REPORT && !right.has(end)));
    for (const { file } of old.sort((a, b) => REMOVED_FIRST.indexOf(a.end) - REMOVED_FIRST.indexOf(b.end))) {
      try { withPatience(() => disk.rmSync(join(store, file))); }
      catch (e) { const why = `${file} cannot be removed${codeOf(e)}`; return { why, line: why }; }
    }
    for (const place of open) {
      const { end, file, taken, unread } = place;
      if (taken && end === REPORT) return { why: staysText(place), line: notWritten(place) };
      if (taken || texts[end] === undefined) continue;
      try { writeWhole(store, join(store, file), texts[end], rename); }
      catch (e) { return { why: cannotWrite(e), line: `${file} was not written, because ${cannotWrite(e)}` }; }
      right.add(end);
      if (unread) others.push(`${file} could not be read${unread}, so it was written again`);
    }
    return null;
  };
  const stopped = work();
  return { row: right.has(REPORT) ? rowOf(rec, id, made.file, right.has(COMPARISON)) : null, others, stopped };
}

/** Makes the visual page of a run from its features file. Returns null, or the code of the fault. */
function writePage(store, { id, places, made }, pageHtml, rename) {
  if (places.find(({ end }) => end === PAGE).taken) return null; // publishRun named it
  try { writeWhole(store, join(store, "runs", id + PAGE), pageHtml(made.file), rename); return null; }
  catch (e) { return codeOf(e); }
}

// --- Requests that are open ------------------------------------------------------------------------------

/** The name of a request is the name of one folder on every system, and never a path. */
export const isRequestName = (name) => /^[A-Za-z0-9_-]+$/.test(name) && !idProblem(name);
const folderOf = (name) => `runs/drafts/${name}`;

/** True if there is a request with this name. It throws if a link leads to it or if it is no folder. */
export function hasRequest(store, name) {
  refuseLinks(store, ["runs", "runs/drafts", folderOf(name)]);
  const entry = disk.lstatSync(join(store, folderOf(name)), { throwIfNoEntry: false });
  if (entry && !entry.isDirectory()) throw new OddEntry(`${folderOf(name)} is not a folder`);
  return entry !== undefined;
}

/** The bytes of a file of a request. */
export function readRequest(store, name, ...path) {
  if (path.length > 1) refuseLinks(store, [`${folderOf(name)}/${path[0]}`]);
  return readNormal(join(store, folderOf(name), ...path));
}

/** The session of a request that has none yet. */
export const NEW_SESSION = { format: 1, id: null, started: null, checks: 0, first: null, first_broken: [], returns: [] };

/** Before the first check there is no id, no time and no first record. After it there are all three. */
function isSession(value) {
  if (!isRecord(value)) return false;
  const { format, id, started, checks, first, first_broken: broken, returns } = value;
  const isOneOf = (one, ...types) => types.includes(one === null ? "null" : typeof one);
  return format === 1 && Number.isSafeInteger(checks) && checks >= 0 &&
    (id === null ? started === null && first === null && checks === 0 && broken?.length === 0
      : typeof id === "string" && !idProblem(id) && typeof started === "string" && !Number.isNaN(Date.parse(started)) && isRecord(first)) &&
    Array.isArray(broken) && broken.every((part) => typeof part === "string" && new RegExp(PART).test(part)) &&
    Array.isArray(returns) && returns.every((one) => isRecord(one) && typeof one.name === "string" && new RegExp(RETURN_NAME).test(one.name) &&
      isOneOf(one.sha256, "string", "null") && isOneOf(one.shape_ok, "boolean", "null") && typeof one.readable === "boolean");
}

/** The session of a request, null if it has none yet, or undefined if there is no request with this name. It throws if nobody can use it. */
export function readSession(store, name) {
  if (!hasRequest(store, name)) return undefined;
  let bytes;
  try { bytes = readRequest(store, name, "session.json"); } catch (e) { if (e?.code === "ENOENT") return null; throw e; }
  const session = parse(bytes);
  if (!isSession(session)) throw new OddEntry("it does not hold the session of a request");
  return session;
}
export const writeSession = (store, name, session, rename) => writeWhole(store, join(store, folderOf(name), "session.json"), asJson(session), rename);

/** The sessions that have an id. One that nobody can read is left out: its request cannot be saved any more. */
const openSessions = (store) => namesIn(store, "runs/drafts").flatMap((name) => {
  try { const session = readSession(store, name); return session?.id ? [session] : []; } catch { return []; }
});

/** How many helper returns a session holds, and how many of them could not be read. */
export const returnCounts = (returns) => ({ seen: returns.length, unreadable: returns.filter((one) => !one.readable).length });

/** Deletes the folder of a request. It gets another name first, so a stop never leaves a half of it under its own name. */
export function removeRequest(store, name, rename) {
  let folder = join(store, folderOf(name));
  try {
    const rest = join(store, "runs", temporaryName());
    withPatience(() => disk.renameSync(folder, rest, rename));
    folder = rest;
    withPatience(() => disk.rmSync(rest, { recursive: true, force: true }));
  } catch (e) { e.folder = folder; throw e; }
}

/** The names of the rules that a saved run broke, or null if nobody knows them. */
function rulesOfRun(store, id) {
  try {
    const file = parse(readNormal(join(store, `runs/${id}${FEATURES}`)));
    return file.id !== id || file.state === "old" || featuresViolations(file).length ? null : rulesOf(file.check.broken.map(({ part }) => part));
  } catch { return null; }
}

/**
 * Other work of the last 24 hours with the same need: the newest open request that somebody checked, and the newest saved run.
 * Gives the list "earlier" of the checks file. A file that nobody can use has no need, so it does not count.
 */
export function earlierWork(store, { id: own, need, now }) {
  const keyOf = (text) => (typeof text === "string" ? nameKey(text) : ""), wish = keyOf(need), small = (id) => id.toLowerCase();
  const isRecent = (time) => { const age = Date.parse(now) - Date.parse(time); return age >= 0 && age <= DAY_MS; };
  const isSame = (rec) => wish !== "" && keyOf(rec.framed_requirements?.need) === wish;
  const newest = (list) => list.sort(byTime).slice(-1);
  const ids = namesIn(store, "runs").filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -".json".length)).filter((id) => !idProblem(id));
  const saved = new Set([own, ...ids].map(small));
  const sessions = openSessions(store).filter((one) => one.checks > 0 && !saved.has(small(one.id)) && isRecent(one.started) && isSame(one.first));

  let rows = [];
  try { rows = readList(store).rows ?? []; } catch (e) { if (e?.code !== "MODULE_NOT_FOUND") throw e; } // nobody can test the list
  const times = new Map(rows.map((row) => [row.id, row.timestamp]));
  const runs = ids.filter((id) => small(id) !== small(own)).flatMap((id) => {
    if (times.has(id) && !isRecent(times.get(id))) return []; // so an old run is not opened
    // Nobody tested the form of this file, so each step can fail.
    try {
      const rec = parse(readNormal(join(store, `runs/${id}.json`))), timestamp = times.get(id) ?? timeOf(rec, id);
      return isSame(rec) && isRecent(timestamp) ? [{ id, timestamp }] : [];
    } catch { return []; }
  });
  return [
    ...newest(sessions.map((one) => ({ ...one, timestamp: one.started }))).map((one) => ({ kind: "session", id: null, rules: rulesOf(one.first_broken) })),
    ...newest(runs).map(({ id }) => ({ kind: "run", id, rules: rulesOfRun(store, id) })),
  ];
}

// --- Record -------------------------------------------------------------------------------------------

/** Adds a line for a person. A name in it can hold a control code. */
const note = (messages, line) => messages.push(cleanText(line));

/** The list in the store: { rows }, or { fault } if it cannot be used. A list that is not there has no rows. */
function readList(store) {
  let bytes, rows;
  try { bytes = readNormal(join(store, "index.json")); }
  catch (e) { return e?.code === "ENOENT" ? { rows: [] } : { fault: e instanceof OddEntry ? ` (${e.message})` : codeOf(e) }; }
  try { rows = parse(bytes); } catch { /* damaged */ }
  return validators().index(rows) ? { rows } : { fault: " (damaged)" };
}

/**
 * Puts the row of the saved run at the end of the list, or in the place of a row with its id. Each other row stays as it is, and a
 * list that cannot be used is not changed. Returns the lines for a person, and their kind: see saveRun. Runs without a row are only counted, by their names: a save opens no file of another run.
 */
function addRow(store, { rows, fault }, row, rename) {
  const step = (lines) => ({ kind: "step", lines }), failed = (code) => step(withReindex(`Saved. The list of runs was not updated${code}.`, store));
  if (fault) return failed(fault);
  const isOld = rows.some(({ id }) => id === row.id), list = isOld ? rows.map((one) => (one.id === row.id ? row : one)) : [...rows, row];
  try { writeWhole(store, join(store, "index.json"), asJson(list), rename); } catch (e) { return failed(codeOf(e)); }
  let names;
  try { names = disk.readdirSync(join(store, "runs")); }
  catch (e) { return step(withReindex(`Saved. The list of runs was not compared with runs/${codeOf(e)}.`, store)); }
  const listed = new Set(list.map(({ id }) => id));
  const ids = names.filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -".json".length));
  const n = ids.filter((id) => !idProblem(id) && !listed.has(id)).length;
  const sentence = `${n} earlier ${plural(n, "run is", "runs are")} not in the list of runs. reindex ${plural(n, "adds it or names its fault", "adds them or names their faults")}.`;
  return { kind: "store", lines: n === 0 ? [] : withReindex(sentence, store) };
}

/** A run that was not saved. `reason` is a part of a sentence, for the report that says so. */
export class NotSaved extends Error {
  constructor(reason, text = `Not saved: ${reason}.`) { super(text); this.reason = reason; }
}

/** True if a run is saved under this id. */
export const isSaved = (store, id) => disk.lstatSync(join(store, `runs/${id}.json`), { throwIfNoEntry: false }) !== undefined;

/** The record that is saved under this id, or null if the system says that there is no such file. */
function savedRecord(store, id) {
  const file = `runs/${id}.json`;
  let entry;
  try { entry = disk.lstatSync(join(store, file), { throwIfNoEntry: false }); }
  catch (e) { throw new NotSaved(`${file} cannot be read${codeOf(e)}`); }
  if (!entry) return null;
  const { rec, reason } = readRun(store, `${id}.json`);
  if (!rec) throw new NotSaved(staysText({ file, taken: reason }));
  return rec;
}
/** A record as a file keeps it, without the block that only the save writes. */
const plainRecord = (rec) => { const { recorded: _, ...rest } = JSON.parse(JSON.stringify(rec)); return rest; };

/**
 * Save one run. Returns { id, report, hasPage, said, faults }. `report` is the text of the saved report. `said` are the lines for
 * the person who saved it, each as { kind, text }: "store" is about the store, "step" names a step that failed, and "other" is
 * the rest. The faults are lines for the error output. Throws NotSaved if the run is NOT saved: the record does not fit the
 * schema, its files cannot be written, or its id has another record. After the run file is written, a fault gives a line and the
 * later steps still run.
 *
 *   session      what the checks file says about the time before the save: { started, checks, first_broken, changes, earlier, returns }.
 *                Without it nobody counted the checks
 *   result       the result of evaluate for this record, if the caller has it already, so that the rules run one time
 *   id           the id of a request that is saved again after a fault. Its files are replaced only if there is no run file. If the
 *                same record is there, only its missing row is added. Without `id` the run gets a new one
 *   recorded     a fixed block, copied as it is. Without it the block names this time, this version and these rules
 *   removeDraft  the last step: deletes the folder of the request. The error that it throws names the folder that is left in `folder`
 *   rename, makeComparison, evaluate, pageHtml   only for tests, so that they can stop a save at each step
 */
export function saveRun(rec, { storeDir, now, id: ownId, recorded, session, result, makeComparison = buildComparison, evaluate = evaluateRecord, pageHtml = visualPage, removeDraft, rename } = {}) {
  const store = findStore(storeDir);
  const nowIso = now ?? new Date().toISOString();
  // Only this function may say when and by what a run was saved: a typed value is replaced.
  const { recorded: _typed, ...typed } = rec ?? {};
  const saved = { ...typed, recorded: recorded ?? { at: nowIso, discern_version: RUNNING, rules: RULES, ...(session ? { returns: returnCounts(session.returns) } : {}) } };
  const fault = recordFault(saved);
  if (fault) throw new NotSaved(`the record ${fault}`, `Not saved: the record ${fault}`);
  const wrongId = ownId === undefined ? null : idProblem(ownId);
  if (wrongId) throw new NotSaved(`the id cannot be used (${wrongId})`);
  try { refuseLinks(store); } catch (e) { throw new NotSaved(e.message); }
  const step = (why, action) => { try { return action(); } catch (e) { throw new NotSaved(why + codeOf(e)); } };
  const write = (file, text) => step("the folder cannot be written", () => writeWhole(store, join(store, "runs", file), text, rename));

  const said = [], say = (kind, lines) => said.push(...lines.map((text) => ({ kind, text })));
  step("the folder cannot be written", () => disk.mkdirSync(join(store, "runs", "checks"), { recursive: true }));
  const list = readList(store);
  const older = ownId === undefined ? null : savedRecord(store, ownId);
  if (older && !isDeepStrictEqual(plainRecord(older), plainRecord(saved)))
    throw new NotSaved("this run was already saved with other content", "This run was already saved with other content. Give the request a new name.");
  const id = ownId ?? step("the folder cannot be read", () => newId(store, makeId(saved, nowIso), (list.rows ?? []).map((one) => one.id)));
  const checks = older ? readChecks(store, id).checks : session ?? NO_SESSION;
  const plan = planRun(store, older ?? saved, id, { checks, makeComparison, evaluate: result && !older ? () => result : evaluate });
  const { made, places, right, failed } = plan;
  if (failed) throw new NotSaved(failed);
  const [oldReport, oldPage] = [REPORT, PAGE].map((end) => places.find((place) => place.end === end));

  let row;
  if (older) row = list.rows?.some((one) => one.id === id) ? null : rowOf(older, id, made.file, right.has(COMPARISON));
  else {
    const { check, state, sources, confidence, price, policy } = made.file;
    const delivered = { discern_version: check.version, rules: check.rules, state, broken: made.values.broken, sources: sources?.shown ?? null, confidence, price, policy };
    write(join("checks", `${id}.json`), asJson({ format: 1, id, ...checks, delivered }));
    const run = publishRun(store, plan, rename);
    if (run.stopped) throw new NotSaved(run.stopped.why);
    const why = made.missing ?? made.fault;
    if (why) say("other", [cleanText(`No comparison was made, because ${why}.`)]);
    say("other", run.others.map((text) => cleanText(`Saved, but ${text}.`)));
    write(`${id}.json`, asJson(saved)); // from here on the run exists
    row = run.row;
  }
  if (row) { const { kind, lines } = addRow(store, list, row, rename); say(kind, lines); }
  const makesPage = !older, pageFault = makesPage ? writePage(store, plan, pageHtml, rename) : null;
  if (pageFault !== null) say("step", withReindex(`Saved. The visual page could not be made${pageFault}.`, store));
  try { removeDraft?.(); }
  catch (e) { say("step", [cleanText(`Saved. The draft folder could not be deleted: ${shownPath(e?.folder ?? store)}${codeOf(e)}.`)]); }
  const line = repositoryLine(store);
  if (line) say("store", [cleanText(line)]);
  return {
    id, report: (older && oldReport.bytes?.toString("utf8")) || made.texts[REPORT], hasPage: older ? oldPage.mine === true : makesPage && !oldPage.taken && pageFault === null,
    said, faults: made.untested && !older ? [cleanText(`${made.untested}.`)] : [],
  };
}

/** Saves a run that has no session. Takes the options of saveRun. Returns { id, messages, faults }: the messages are all lines for the person who saved it. */
export function recordRun(rec, options) {
  const { id, said, faults } = saveRun(rec, options);
  return { id, messages: said.map(({ text }) => text), faults };
}

// --- Reindex ------------------------------------------------------------------------------------------

/** The time of the last change anywhere in a folder. The time of the folder alone misses an edited file. */
function lastChange(path) {
  const stat = disk.lstatSync(path); // a link counts as itself: what it leads to is no part of the folder
  if (!stat.isDirectory()) return stat.mtimeMs;
  return Math.max(stat.mtimeMs, ...disk.readdirSync(path).map((name) => lastChange(join(path, name))));
}

/** Names each checks file whose run is gone. Large and small letters count as equal here too. */
function checksLeft(store, runFiles, messages, problems) {
  let names;
  try { names = disk.readdirSync(join(store, "runs", "checks")); }
  catch (e) {
    if (e?.code !== "ENOENT") problems.push({ file: "runs/checks", reason: `The checks files were not compared with the runs: runs/checks cannot be read${codeOf(e)}` });
    return;
  }
  const plain = (name) => name.normalize("NFC").toLowerCase(), runs = new Set(runFiles.map(plain));
  for (const name of names.sort()) if (!runs.has(plain(name))) note(messages, `No run belongs to this file: runs/checks/${name}`);
}

/** Names what a crash, a deleted run or an unfinished request left, and what is of somebody else. Deletes nothing. A fault is a problem. */
function leftovers(store, { files, temporary, foreign, strays }, messages, problems) {
  for (const name of temporary) note(messages, `Left by a crash: runs/${name}. Delete it when no Discern command runs.`);
  for (const name of foreign) note(messages, `Discern did not make this entry: runs/${name}`);
  for (const name of strays) note(messages, `No run belongs to this file: runs/${name}`);
  checksLeft(store, files, messages, problems);
  let drafts;
  try { drafts = disk.readdirSync(join(store, "runs", "drafts"), { withFileTypes: true }); }
  catch (e) {
    if (e?.code !== "ENOENT") problems.push({ file: "runs/drafts", reason: `The drafts were not checked: runs/drafts cannot be read${codeOf(e)}` });
    return;
  }
  for (const d of drafts) {
    if (!d.isDirectory()) {
      note(messages, `No draft: runs/drafts/${d.name} is ${d.isSymbolicLink() ? `a link. ${NO_LINK}` : "not a folder"}.`);
      continue;
    }
    const folder = join(store, "runs", "drafts", d.name);
    let age;
    try { age = Date.now() - lastChange(folder); }
    catch (e) {
      const deleted = e?.code === "ENOENT" && e.path === folder; // by somebody, in this moment
      if (!deleted) problems.push({ file: `runs/drafts/${d.name}`, reason: `Draft of unknown age: runs/drafts/${d.name} cannot be read${codeOf(e)}` });
      continue;
    }
    if (age > OLD_DRAFT_DAYS * DAY_MS) note(messages, `Old draft: runs/drafts/${d.name} (${Math.floor(age / DAY_MS)} days). Delete it if you do not need it.`);
  }
}

/**
 * What is different for a person who saw the last outputs or the report of the save. No amount and no shop stands there. A run from
 * before 0.3 that has no features file yet is compared with its old comparison.
 */
function differencesOf({ rec, places, made }) {
  if (!made || places.some((place) => place.noAnswer)) return [];
  const [comparison, features] = [COMPARISON, FEATURES].map((end) => places.find((place) => place.end === end));
  const last = features.mine ? parse(features.bytes) : null, lines = [];
  if (last && !featuresViolations(last).length) lines.push(changedOutputs(last, made.values));
  if (made.since.length) lines.push(made.since.join(" "));
  const isFirst = rec.recorded === undefined && !features.mine && !features.taken;
  const pick = isFirst && comparison.mine ? parse(comparison.bytes).items.find(({ status }) => status === "pick") : undefined;
  const [before, now] = [pick?.scores.consensus_raw, made.values.sources];
  if (pick && now !== null && before !== now) lines.push(`first evaluated by 0.3. Sources of the pick: ${now} (0.2 showed ${before}).`);
  return lines.filter(Boolean);
}

/** The last line of reindex. The rule that is broken in the most runs is named, and of several the one that stands first in the rules. */
function marksLine(files) {
  const count = (state) => files.filter((file) => file.state === state).length;
  const broken = files.map((file) => rulesOf(file.check.broken.map(({ part }) => part)));
  const times = (rule) => broken.filter((rules) => rules.includes(rule)).length;
  const rules = [...new Set([...rulesOf(PARTS.map(({ id }) => id)), ...broken.flat()])], most = Math.max(...rules.map(times));
  return `Marks: ${files.length} ${plural(files.length, "run", "runs")} checked. ${count("warning")} with a broken rule about a pick, ${count("record")} record only, ${count("old")} old.` +
    (most ? ` Most frequent: ${rules.find((rule) => times(rule) === most)} (${most}).` : "");
}

/**
 * Make the outputs of all runs and the list again from the run files. Never writes a run file or a checks file, and never reads the
 * old list. A bad file does not stop the others, and an error does not hide what was found before it.
 *
 * Returns { count, problems: [{ file, listed, reason }], messages, changes, marks }. count is the number of runs in the new list. A
 * problem without `listed` is no file of a run, and its reason is the whole line. `changes` holds the lines about what
 * is different from the last outputs and from the save. `say` gets each of them before a file of its run changes. `marks` counts
 * the runs with a broken rule. The other options are those of recordRun.
 */
export function rebuildIndex({ storeDir, makeComparison = buildComparison, evaluate = evaluateRecord, pageHtml = visualPage, rename, say } = {}) {
  const store = findStore(storeDir);
  const problems = [], messages = [], changes = [], rows = [], results = [], pages = [];
  const failed = "The list of runs was not made";
  try { refuseLinks(store); } catch (e) { throw new Error(`${failed}: ${e.message}.`); }
  try { disk.mkdirSync(join(store, "runs"), { recursive: true }); } // an empty store gives a valid empty list
  catch (e) { throw new Error(`${failed}: ${cannotWrite(e)}.`); }
  let found;
  try { found = listRuns(store); }
  catch (e) { throw new Error(`${failed}: the folder cannot be read${codeOf(e)}.`); }
  problems.push(...found.unsure);

  for (const name of found.files) {
    const file = `runs/${name}`, { id, rec, reason } = readRun(store, name);
    if (!rec) {
      for (const text of [reason, ...besideBadRun(store, id)]) problems.push({ file, listed: false, reason: text });
      continue;
    }
    const { checks, missing, fault } = readChecks(store, id);
    if (missing && versionOf(rec.recorded?.discern_version) !== "0.2.0") note(messages, `${id}: no checks file, so its report does not say what changed.`);
    const plan = planRun(store, rec, id, { checks, makeComparison, evaluate }), { made } = plan;
    for (const line of differencesOf(plan)) { note(changes, `${id}: ${line}`); say?.(changes.at(-1)); }
    const run = publishRun(store, plan, rename), listed = run.row !== null;
    if (made) results.push(made.file);
    if (made?.missing) note(messages, `${id}: no comparison, because ${made.missing}.`);
    if (made?.untested) problems.push({ file, reason: made.untested });
    if (listed) rows.push(run.row);
    const reasons = [made?.fault && `its comparison was not made, because ${made.fault}`, ...run.others, run.stopped?.line].filter(Boolean);
    for (const text of reasons) problems.push({ file, listed, reason: text });
    if (fault) problems.push({ file: `runs/checks/${id}.json`, listed: true, reason: fault });
    if (!run.stopped) pages.push({ file, listed, plan: { id, places: plan.places, made: { file: made.file } } });
  }
  let count = rows.length;
  try { writeWhole(store, join(store, "index.json"), asJson(rows.sort(byTime)), rename); }
  catch (e) {
    count = 0;
    problems.push({ file: "index.json", reason: `${failed}${codeOf(e)}. Rows can be older than their reports. Run reindex again` });
  }
  for (const { file, listed, plan } of pages) {
    const why = writePage(store, plan, pageHtml, rename), page = `runs/${plan.id}${PAGE}`;
    if (why === null) continue;
    let left = ""; // an old page must not contradict the report
    try { disk.rmSync(join(store, page), { force: true }); } catch (e) { left = `, and the old one cannot be removed${codeOf(e)}`; }
    problems.push({ file, listed, reason: `${page} could not be made${why}${left}` });
  }
  leftovers(store, found, messages, problems);
  const line = repositoryLine(store);
  if (line) note(messages, line);
  return { count, problems, messages, changes, marks: marksLine(results) };
}

/** A bad run file gets no outputs, so nothing else names what stands in their places. It can be a run. A file without an id has no such places. */
const besideBadRun = (store, id) => (id === undefined ? [] : lookAtOutputs(store, id)
  .flatMap((place) => (place.taken ? [`${staysText(place)}. ${MOVE}`] : place.noAnswer ? [`${place.file} cannot be read${place.noAnswer}`] : [])));

// --- Commands -----------------------------------------------------------------------------------------

const USAGE = "usage: node tools/store.mjs record <rec.json> [--store <dir>] | reindex [--store <dir>]";

/**
 * Runs one command and gives its exit code. It is exported so that a test can see the code and the lines beside a fault that it
 * puts in: `options` go on to recordRun or rebuildIndex, and only a test gives them.
 */
export function main(argv, options) {
  const say = (line) => console.log(cleanText(line)); // a name in a record can hold a control code
  const complain = (line) => console.error(cleanText(line));
  const words = [...argv];
  let storeDir;
  const at = words.indexOf("--store");
  if (at >= 0) {
    storeDir = words[at + 1];
    if (!storeDir?.trim() || storeDir.startsWith("--")) { complain(USAGE); return 2; }
    words.splice(at, 2);
  }
  const [cmd, arg] = words;
  if (!(cmd === "record" && words.length === 2) && !(cmd === "reindex" && words.length === 1)) { complain(USAGE); return 2; }

  if (cmd === "record") {
    let rec;
    try { rec = JSON.parse(disk.readFileSync(arg, "utf8")); }
    catch (e) { complain(`Not saved: ${arg} ${e instanceof SyntaxError ? "is not valid JSON" : `cannot be read${codeOf(e)}`}.`); return 1; }
    const { id, messages, faults } = recordRun(rec, { ...options, storeDir });
    say(`recorded ${id}`);
    say(`File: ${shownPath(join(findStore(storeDir), "runs", id + ".json"))}`);
    messages.forEach((line) => console.log(line)); // clean already, and a path in a command keeps its exact letters
    faults.forEach(complain);
    return 0;
  }
  const { count: n, problems, messages, marks } = rebuildIndex({ ...options, storeDir, say });
  say(`reindexed ${n}`);
  messages.forEach((line) => console.log(line));
  say(marks);
  for (const { file, listed, reason } of problems) complain(listed === undefined ? `${reason}.` : `${listed ? "Problem with" : "Skipped"} ${file}: ${reason}.`);
  return problems.length ? 1 : 0;
}

// Node gives the real path of this file, so the typed path is resolved too (a link, or /tmp on macOS).
let typedPath = null;
try { typedPath = disk.realpathSync(process.argv[1]); } catch { /* this file was imported */ }
if (typedPath === fileURLToPath(import.meta.url)) {
  try { process.exitCode = main(process.argv.slice(2)); }
  catch (e) {
    // The message of the system holds a full path. The messages of this program have no code.
    console.error(e?.code ? `Stopped by an error${codeOf(e)}.` : cleanText(e.message));
    process.exitCode = 1;
  }
}
