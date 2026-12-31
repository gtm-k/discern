// Helper returns: the test of the form, the lines that say what a return holds, and the list that counts them.
//
// A helper reads pages, so each text of its return can come from a page. The agent copies the return into the record by
// hand, and nothing compares the two. So this prints first what must not get lost: each recall and each broken limit.
import { createHash } from "node:crypto";
import { cleanText, fileText, holdsWords, hostKeys, nameKey, plural, quoted } from "./clean.mjs";
import { isRecall } from "./limits.mjs";
import { validateSubagentResult } from "./orchestration.mjs";

const FILE_NAME = /^(harvester|teardown|sourcing)-[1-9][0-9]*$/;
const NEW_SESSION = { format: 1, id: null, started: null, checks: 0, first: null, first_broken: [], returns: [] };

// --- What a return holds ----------------------------------------------------------------------------------------------------

/** A text without spaces around it. An object or a list where a text belongs is no text. */
const textOf = (value, clean = fileText) => (value !== null && typeof value === "object" ? "" : clean(value).trim());

/** The first word, if it is an address. It is never cut, also not at the signs that draw a bar. */
const addressOf = (source) => textOf(source, cleanText).split(/\s/, 1).filter((word) => /^https?:\/\/./i.test(word));

/** Two makers can be one if one name holds the other ("Alder", "Alder, Inc."), or if one is missing. */
const makersFit = (one, other) =>
  !one || !other || [[one, other], [other, one]].some((pair) => holdsWords(...pair.map(nameKey)));

// Each claim, limit entry and finding has one of these fields. It is a part of the product around it.
const PART_FIELDS = ["claim", "kind", "result", "dimension"];

/**
 * The product that an object is about: { name, maker }, each empty if it cannot be read. A wrong form can hold a product
 * inside of another one, and its name can be missing. Its recall must not print under the name of the other one. So an
 * object with a name or a maker, and each object in a list that is no part, is a product of its own. A part belongs to the
 * product around it if it names no other one.
 */
function productOf(value, around, inList) {
  const [name, typed] = [textOf(value.product), textOf(value.maker)];
  // A maker without a letter or a digit ("-") is a missing one, as in the view.
  const maker = hostKeys(typed).length ? typed : "";
  if (!PART_FIELDS.some((field) => value[field] !== undefined)) return name || maker || inList ? { name, maker } : around;
  return (!name || nameKey(name) === nameKey(around.name)) && makersFit(maker, around.maker)
    ? { name: around.name || name, maker: around.maker || maker } : { name, maker };
}

/** "Birch Hush" by "Birch". Page: https://... */
function aboutText({ name, maker }, entry) {
  const [page] = [entry.source_url, entry.source].flatMap(addressOf);
  return quoted(name || "no name") + (maker && " by " + quoted(maker)) + ". " + (page ? "Page: " + page : "No page was named.");
}

/**
 * The lines about recalls and broken limits, and what else the return holds. It can have a wrong form, and a recall must
 * not get lost then. So this looks at each object of the return and does not ask for the list that it should stand in.
 */
function contentsOf(data) {
  const [recalls, limits, names] = [[], [], new Set()];
  let [claims, prices] = [0, 0];
  // What is still to read, the next one at the end. A function that calls itself would stop at a very deep return.
  const rest = [{ value: data, around: { name: "", maker: "" }, inList: false }];
  while (rest.length) {
    const { value, around, inList } = rest.pop();
    if (value === null || typeof value !== "object") continue;
    const isList = Array.isArray(value);
    const product = isList ? around : productOf(value, around, inList);
    if (textOf(value.product)) names.add(nameKey(value.product));
    if (value.claim !== undefined) claims++;
    if (value.price !== undefined) prices++;
    const [kind, result] = [value.kind, value.result].map((word) => nameKey(textOf(word)));
    // An entry against a product, in the shortlist, has no result. Two of its kinds remove the product. A recall with a result
    // that is no word of the list ("recalled") may not get lost either.
    if (result === "breaks" || (value.result === undefined && kind === "dealbreaker") || (kind === "recall" && !["ok", "unknown"].includes(result))) {
      const about = aboutText(product, value);
      const words = [value.rule, value.detail, value.kind].find((text) => nameKey(textOf(text))) ?? "not named";
      if (isRecall({ ...value, kind, result: "breaks" })) recalls.push("Recall: " + about);
      if (kind !== "recall") limits.push("Broken limit " + quoted(words) + ": " + about);
    }
    for (const inner of Object.values(value).reverse()) rest.push({ value: inner, around: product, inList: isList });
  }
  const found = [...recalls, ...limits];
  if (found.length) found.push("Do: copy each recall and each broken limit into the record. Discern does not find it if you leave one out.");
  const count = (number, one, more) => number + " " + plural(number, one, more);
  return [...found, "This return holds " + count(names.size, "product", "products") + ", " + count(claims, "claim", "claims") + " and " +
    count(prices, "price", "prices") + "."];
}

// --- Its form -------------------------------------------------------------------------------------------------------------------

/** What is wrong with the form: a list of texts, or null if the packages that test it are missing. */
function faultsOf(agent, data) {
  if (data?.agent !== agent) return ['the field "agent" is not "' + agent + '"'];
  try {
    return validateSubagentResult(agent, data).map(fileText);
  } catch (error) {
    if (error?.code === "MODULE_NOT_FOUND") return null;
    throw error;
  }
}

function formLines(faults) {
  if (faults === null) return ['The form was not tested: run "npm install".'];
  if (!faults.length) return [];
  const more = faults.length > 3 ? ["and " + (faults.length - 3) + " more"] : [];
  return ["The form is wrong: " + [...faults.slice(0, 3), ...more].join("; ") + "."];
}

// --- The command ------------------------------------------------------------------------------------------------------------------

/** The error code of the system. Its message holds a full path, so nobody prints that. */
const codeOf = (error) => (/^[A-Z][A-Z0-9_]*$/.test(error?.code ?? "") ? " (" + error.code + ")" : "");

/**
 * Tests one return and counts it in the session. This function opens no file; the caller gives three functions:
 *   readSession()          the session of the request, null if it has none yet, or undefined if there is no draft with this
 *                          name. It throws if the session cannot be read or has another form
 *   writeSession(session)  writes it, and throws if it cannot
 *   readFile(name)         the bytes of returns/<name>.json. It throws if they cannot be read
 * "name" is the word of the command, for example teardown-1. Gives { code, lines }. code: 0 the form is right, 2 the return
 * cannot be used, 3 the packages that test the form are missing.
 */
export function runReturn({ name, readSession, writeSession, readFile }) {
  const [, agent] = FILE_NAME.exec(name) ?? [];
  if (!agent) return { code: 2, lines: ["No such return file name: use harvester, teardown or sourcing, a hyphen and a number."] };
  let session;
  try {
    session = readSession();
  } catch {
    return { code: 2, lines: ["The session file of this request cannot be read. Give the request a new name."] };
  }
  if (session === undefined) return { code: 2, lines: ["No draft with this name."] };
  session ??= NEW_SESSION;

  const { returns } = session;
  let fault = null;
  const keep = (list) => {
    try {
      writeSession({ ...session, returns: list });
      fault = null;
    } catch (error) {
      fault = error;
    }
  };
  const end = (code, lines) =>
    ({ code, lines: [...lines, ...(fault ? ["This return was not counted: the session file cannot be written" + codeOf(fault) + "."] : [])] });
  const own = (readable) => (one) => one.name === name && one.readable === readable;

  // The name goes into the session first. So a file that is gone, or a stop in the next step, is counted too.
  if (!returns.some(own(false))) keep([...returns, { name, sha256: null, shape_ok: false, readable: false }]);
  let bytes, data;
  try {
    bytes = readFile(name);
    data = JSON.parse(bytes);
  } catch (error) {
    return end(2, ["returns/" + name + ".json " + (bytes === undefined ? "cannot be read" + codeOf(error) : "is not valid JSON") + "."]);
  }
  const faults = faultsOf(agent, data);
  const read = { name, sha256: createHash("sha256").update(bytes).digest("hex"), shape_ok: faults && faults.length === 0, readable: true };
  // The new entry becomes the readable one. An entry that an earlier call left as not readable stays.
  keep(returns.some(own(true)) ? returns.map((one) => (own(true)(one) ? read : one)) : [...returns, read]);
  return end(faults === null ? 3 : faults.length ? 2 : 0, [...contentsOf(data), ...formLines(faults)]);
}
