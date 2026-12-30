// The commands for one request: ready, return, check and finish. The draft of a request stands in runs/drafts/<name>/ of the
// store: record.json and returns/*.json are of the agent, and only these commands write session.json.
//
// This file prints and gives the exit codes. store.mjs does the work on files, rules.mjs tests, lines.mjs makes the sentences
// of the report, and returns.mjs reads a helper return.
//
// Codes: 0 all is right, or the run is saved. 1 a rule is broken (check). 2 a wrong call, or a file that cannot be used.
// 3 the packages are missing, the store cannot be used, or the run is not saved. 4 a fault of Discern.
import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { diffRecords } from "./changes.mjs";
import { cleanText, plural, quoted } from "./clean.mjs";
import { isRecord } from "./identity.mjs";
import { rulesOf, RUNNING } from "./lines.mjs";
import { renderReport } from "./render.mjs";
import { runReturn } from "./returns.mjs";
import { evaluate as evaluateRecord } from "./rules.mjs";
import {
  cannotWrite, codeOf, earlierWork, findStore, FOLDERS, hasRequest, isRequestName, isSaved, newRunId, NEW_SESSION, NotSaved, OddEntry, readRequest, readSession, recordFault,
  refuseLinks, removeRequest, repositoryLine, returnCounts, saveRun, shownPath, writeSession,
} from "./store.mjs";

const USAGE = `usage: node tools/discern.mjs ready | check <name> | finish <name> | return <name> <agent>-<number>
       each command takes --store <dir>`;
const BAD_NAME = "A name holds only ASCII letters, digits, hyphen and underscore, and it is no device name such as con.";
const CHECKS_PERMITTED = 3;

/** Runs an action that needs the packages. Gives { missing: true } if they are not there. */
function withPackages(action) {
  try { return { value: action() }; } catch (e) { if (e?.code === "MODULE_NOT_FOUND") return { missing: true }; throw e; }
}

/** Why something was not written. A fault of Discern is no answer of the system, so it goes on to the top level. */
function whyNot(e) {
  if (!(e instanceof OddEntry) && typeof e?.code !== "string") throw e;
  return cannotWrite(e);
}

// --- ready ----------------------------------------------------------------------------------------------------------------------------

/** Why the store cannot be used, or null. It asks the system and changes nothing. A folder that is not there yet is made by the first save. */
function storeFault(store) {
  try { refuseLinks(store); } catch (e) { return e.message; }
  for (const start of FOLDERS) for (let folder = join(store, start); ; folder = dirname(folder)) {
    try {
      if (!statSync(folder).isDirectory()) return `${shownPath(folder)} is not a folder`;
      accessSync(folder, constants.W_OK);
      break;
    } catch (e) {
      if (!["ENOENT", "ENOTDIR"].includes(e?.code) || folder === dirname(folder)) return cannotWrite(e);
    }
  }
  return null;
}

function ready({ store, say }) {
  const { missing } = withPackages(() => recordFault({})), fault = storeFault(store);
  say(`Node: ${process.version} can be used.`);
  say(missing ? 'Packages: missing. Run "npm install" in the Discern folder.' : "Packages: can be used.");
  say(`Store: ${shownPath(store)} ${fault ? `cannot be used: ${fault}.` : "can be used."}`);
  return missing || fault ? 3 : 0;
}

// --- The request ------------------------------------------------------------------------------------------------------------------------

/**
 * The draft of a request: { rec, session, untested }, or { fault } with the line that says why nobody can use it. "session" is
 * null if there is none yet. "untested" is true if the packages that test the form are missing.
 */
function openRequest(store, name, noRequest) {
  const unreadable = (e) => ({ fault: `The draft cannot be read${e.code ? codeOf(e) : `: ${e.message}`}.` });
  try { if (!hasRequest(store, name)) return { fault: noRequest }; } catch (e) { return unreadable(e); }
  let session, bytes, typed;
  try { session = readSession(store, name); } catch { return { fault: "The session file of this request cannot be read. Give the request a new name." }; }
  try { bytes = readRequest(store, name, "record.json"); } catch (e) { return unreadable(e); }
  try { typed = JSON.parse(bytes.toString("utf8")); } catch { return { fault: "The draft is not valid JSON." }; }
  if (!isRecord(typed)) return { fault: "The draft holds no record." };
  const { recorded: _, ...rec } = typed; // only a save writes this block
  const { value: fault, missing } = withPackages(() => recordFault(rec));
  return fault ? { fault: `The draft ${fault}.` } : { rec, session, untested: missing === true };
}

const partsOf = ({ broken }) => [...new Set(broken.map(({ part }) => part))];
/** The session with its first record. It is never replaced, so each later check and the report are compared with it. */
const started = (store, session, rec, result, now, checks) =>
  ({ ...session, id: newRunId(store, rec, now), started: now, checks, first: rec, first_broken: partsOf(result) });

// --- check ------------------------------------------------------------------------------------------------------------------------------

const small = (text) => text.replace(/^\p{Lu}(?!\p{Lu})/u, (letter) => letter.toLowerCase());

function check({ store, name, say, now, evaluate, rename }) {
  const { fault, rec, session: found, untested } = openRequest(store, name, "No draft with this name.");
  if (fault) { say(fault); return 2; }
  const old = found ?? NEW_SESSION, result = evaluate(rec, { version: RUNNING, returns: old.returns });
  const checks = old.checks + 1, broken = rulesOf(partsOf(result)).length;
  let notCounted = null;
  try { writeSession(store, name, old.id === null ? started(store, old, rec, result, now, checks) : { ...old, checks }, rename); }
  catch (e) { notCounted = whyNot(e); }

  say(`Check ${checks}. ${broken || "No"} ${plural(broken || 1, "rule is", "rules are")} broken.`);
  if (checks > 1) {
    const need = quoted(old.first.framed_requirements?.need);
    say(`First check: ${new Date(old.started).toISOString().slice(0, 16).replace("T", " ")} UTC, need ${need}. For a new request, use a new name.`);
  }
  for (const [i, { part, text, do: todo, do_not: never }] of result.broken.entries()) {
    say(`${i + 1}. ${rulesOf([part])[0]}: ${text}`);
    say(`   Do: ${small(todo)}`);
    if (never) say(`   Do not: ${small(never)}`);
  }
  if (result.notes.length) say("Notes:");
  for (const { text, do: todo } of result.notes) { say(`- ${text}`); say(`  Do: ${small(todo)}`); }
  const { seen, unreadable } = returnCounts(old.returns);
  say(`Helper returns seen: ${seen}. Not readable: ${unreadable}.`);
  if (untested) say('The data format was not tested: run "npm install".');
  if (notCounted) say(`This check was not counted: ${notCounted}.`);
  if (checks >= CHECKS_PERMITTED) say("Do not correct again. Run finish.");
  return broken ? 1 : 0;
}

// --- return -----------------------------------------------------------------------------------------------------------------------------

function countReturn({ store, name, file, say, rename }) {
  const { code, lines } = runReturn({
    name: file,
    readSession: () => readSession(store, name),
    writeSession: (session) => writeSession(store, name, session, rename),
    readFile: (one) => readRequest(store, name, "returns", `${one}.json`),
  });
  lines.forEach(say);
  return code;
}

// --- finish -----------------------------------------------------------------------------------------------------------------------------

const NO_PACKAGES = 'the data format was not tested. Run "npm install" in the Discern folder, then run the same command again';

function finish({ store, name, say, complain, print, now, evaluate, rename, makeComparison, pageHtml }) {
  const { fault, rec, session: found, untested } = openRequest(store, name, "No draft with this name. If it was saved, its run file is in runs/ of the store.");
  if (fault) { say(fault); return 2; }
  let session = found ?? NEW_SESSION;
  const result = evaluate(rec, { version: RUNNING, returns: session.returns }); // the one evaluation, for the save and for the report
  const { checks, returns } = session;
  let kept = { started: session.started, checks, first_broken: session.first_broken, changes: session.first === null ? [] : diffRecords(session.first, rec), earlier: [], returns }, saved;
  try {
    if (session.id === null) session = started(store, session, rec, result, now, 0);
    kept = { ...kept, started: session.started, first_broken: session.first_broken, earlier: earlierWork(store, { id: session.id, need: rec.framed_requirements?.need, now }) };
    // A session that cannot be written can have missed a check, so its number of checks must not be saved.
    if (!isSaved(store, session.id)) writeSession(store, name, session, rename);
    if (untested) throw new NotSaved(NO_PACKAGES);
    saved = saveRun(rec, { storeDir: store, now, id: session.id, session: kept, result, evaluate, makeComparison, pageHtml, rename, removeDraft: () => removeRequest(store, name, rename) });
  } catch (e) {
    const { reason, message } = e instanceof NotSaved ? e : new NotSaved(whyNot(e));
    print(renderReport(rec, { version: RUNNING, id: session.id, name, store, saved: false, reason, session: kept, delivered: null, returns: returnCounts(returns), no_comparison: null, result }));
    const line = repositoryLine(store);
    if (line) say(line);
    say(message.startsWith("Not saved: ") ? `${message} The draft is still there.` : message);
    return 3;
  }
  const { id, report, hasPage, said, faults } = saved, file = (end) => shownPath(join(store, "runs", id + end));
  say(`Saved report: ${file(".md")}`);
  if (hasPage) say(`Visual page: ${file(".html")}`);
  print(report.replace(/\n$/, ""));
  // The lines are clean already, and a path in a command keeps its exact letters.
  for (const kind of ["store", "step"]) said.filter((one) => one.kind === kind).forEach((one) => print(one.text));
  for (const line of [...said.filter((one) => one.kind === "other").map((one) => one.text), ...faults]) complain(line);
  return 0;
}

// --- The call ---------------------------------------------------------------------------------------------------------------------------

/** For each command its function and the number of words behind it. */
const COMMANDS = { ready: [ready, 0], check: [check, 1], finish: [finish, 1], return: [countReturn, 2] };

/**
 * Runs one command and gives its exit code. "given" is for tests only: the time of the call (now), and other functions in place of
 * evaluate, makeComparison, pageHtml and rename.
 */
export function main(argv, given = {}) {
  const print = (text) => console.log(text), say = (line) => print(cleanText(line)), complain = (line) => console.error(cleanText(line));
  try {
    const words = [...argv], at = words.indexOf("--store");
    const [, dir] = at < 0 ? [] : words.splice(at, 2);
    const [command, name, file] = words, [run, count] = Object.hasOwn(COMMANDS, command ?? "") ? COMMANDS[command] : [];
    const isWrong = !run || words.length !== count + 1 || words.some((word) => word.startsWith("--")) || (at >= 0 && (!dir?.trim() || dir.startsWith("--")));
    if (isWrong) { console.error(USAGE); return 2; }
    if (count && !isRequestName(name)) { say(BAD_NAME); return 2; }
    return run({ now: new Date().toISOString(), evaluate: evaluateRecord, ...given, store: findStore(dir), name, file, say, complain, print });
  } catch (e) {
    complain(`Stopped by an error${codeOf(e)}.`); // never its message, because that can hold a full path
    return 4;
  }
}

// Node gives the real path of this file, so the typed path is resolved too (a link, or /tmp on macOS).
let typedPath = null;
try { typedPath = realpathSync(process.argv[1]); } catch { /* this file was imported */ }
if (typedPath === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
