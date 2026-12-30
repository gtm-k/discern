// The features file: its form, its good fixtures, and one bad file for each fault that a reader must find.
// The readers in the viewer and the visual page use the same files.
import { readFileSync, readdirSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";
import { fileText, cleanText } from "../clean.mjs";
import { featuresViolations, featureTitle } from "../features.mjs";

const root = new URL("../../", import.meta.url);
const load = (path) => JSON.parse(readFileSync(new URL(path, root), "utf8"));
const failures = [];
let checks = 0;
const equal = (name, got, want) => {
  checks++;
  const [a, b] = [JSON.stringify(got), JSON.stringify(want)];
  if (a !== b) failures.push(name + ": expected " + b + ", got " + a);
};
const copy = (value) => JSON.parse(JSON.stringify(value));

const schema = load("schemas/store-features.schema.json");
const corpus = load("evals/hostile-text.json");
const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);
const schemaFaults = (file) => (validate(file) ? [] : validate.errors.map((e) => e.instancePath + " " + e.message));

/** "a.b[0].c" as a list of steps. */
const steps = (path) => path.match(/[^.[\]]+/g).map((step) => (/^\d+$/.test(step) ? Number(step) : step));
const get = (file, path) => steps(path).reduce((value, step) => value[step], file);
/** A copy of the file with one change. The change gets the present value; undefined deletes the key. No path: the file. */
function changed(file, path, change) {
  const result = copy(file);
  if (path === "") return change(result);
  const way = steps(path);
  const last = way.pop();
  const parent = way.reduce((value, step) => value[step], result);
  const next = change(parent[last]);
  if (next === undefined) delete parent[last];
  else parent[last] = next;
  return result;
}

// --- The schema: nothing unknown, nothing missing ---------------------------------------------------------
const objects = [];
const freeText = [];
const KEYWORDS = new Set([
  "$schema", "title", "description", "type", "const", "enum", "pattern", "minimum", "maximum", "minItems",
  "required", "additionalProperties", "properties", "items",
]);
(function walk(part, path) {
  for (const word of Object.keys(part))
    equal("schema " + (path || "file") + ": featuresViolations knows the keyword " + word, KEYWORDS.has(word), true);
  const types = [part.type].flat();
  if (types.includes("object")) {
    objects.push(path || "file");
    equal("schema " + (path || "file") + " is closed", part.additionalProperties, false);
    equal("schema " + (path || "file") + " asks for all keys", part.required, Object.keys(part.properties));
    for (const [name, inner] of Object.entries(part.properties)) walk(inner, path ? path + "." + name : name);
  }
  if (types.includes("array")) walk(part.items, path + "[]");
  if (types.includes("string") && !["enum", "const", "pattern", "format"].some((word) => word in part)) freeText.push(path);
})(schema, "");
equal("schema: objects", objects.length, 13);
{
  // The form of "text" holds the words of a cell a second time, for a program that has only the schema.
  const { word, text } = schema.properties.table.properties.products.items.properties.cells.items.properties;
  equal("schema: the words in the form of a text", [...text.pattern.matchAll(/\(([a-z |]+)\)/g)].flatMap(([, words]) => words.split("|")), word.enum);
}
equal("schema: free text fields", freeText, [
  "need", "check.line", "check.broken[].text", "outcome.words", "pick", "heading", "labels[].product", "labels[].maker",
  "facts[]", "price", "table.known", "table.bar_key", "table.key", "table.more", "table.features[].name",
  "table.features[].enough", "table.products[].product", "table.products[].maker", "table.products[].cells[].feature",
  "table.products[].cells[].behind", "table.products[].limits", "table.products[].price", "table.against[].lines[]",
  "removed[].product", "removed[].text", "note",
]);

// --- The good fixtures --------------------------------------------------------------------------------------
const FIXTURES = [
  "eight-products", "five-products", "good-text", "light-run", "old-run", "old-run-warning", "pick-four", "recalled-pick",
  "removed-shown", "six-products", "smallest-table", "three-steps", "tie", "tie-one-unproven", "unproven-shown",
  "untested-recall", "untested-record",
];
const twoDigits = (i) => String(i + 1).padStart(2, "0");
const textNames = corpus.bad.map((_, i) => "text-" + twoDigits(i));
const files = {};
const names = readdirSync(new URL("evals/features/", root)).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
equal("evals/features holds these files", names.sort(), [...FIXTURES, ...textNames].sort());
for (const name of names) {
  files[name] = load("evals/features/" + name + ".json");
  equal(name + ": schema", schemaFaults(files[name]), []);
  equal(name + ": featuresViolations", featuresViolations(files[name]), []);
}

// The bars as text, written by hand: filled cells and strength, then the 21 signs.
const BARS = {
  "null none": "············│········",
  "0 solid": "░░░░░░░░░░░░│░░░░░░░░",
  "4 solid": "████░░░░░░░░│░░░░░░░░",
  "8 solid": "████████░░░░│░░░░░░░░",
  "12 solid": "████████████│░░░░░░░░",
  "16 solid": "████████████│████░░░░",
  "20 solid": "████████████│████████",
  "6 solid": "██████░░░░░░│░░░░░░░░",
  "6 weak": "▒▒▒▒▒▒░░░░░░│░░░░░░░░",
  "0 weak": "░░░░░░░░░░░░│░░░░░░░░",
  "4 weak": "▒▒▒▒░░░░░░░░│░░░░░░░░",
  "8 weak": "▒▒▒▒▒▒▒▒░░░░│░░░░░░░░",
  "12 weak": "▒▒▒▒▒▒▒▒▒▒▒▒│░░░░░░░░",
  "16 weak": "▒▒▒▒▒▒▒▒▒▒▒▒│▒▒▒▒░░░░",
  "20 weak": "▒▒▒▒▒▒▒▒▒▒▒▒│▒▒▒▒▒▒▒▒",
};
const cellsOf = (file) => file.table.products.flatMap((product) => product.cells);
for (const name of names)
  if (files[name].table)
    for (const cell of cellsOf(files[name]))
      equal(name + ": bar of " + cell.text, cell.glyphs, BARS[cell.bar + " " + cell.strength]);
for (const name of names)
  for (const feature of files[name].table?.features ?? [])
    equal(name + ": first letter of " + feature.name, feature.name, featureTitle(feature.name));

// What each fixture is for.
{
  const { "pick-four": pick, "recalled-pick": recalled, tie, "tie-one-unproven": unproven, "old-run": old } = files;
  const { "light-run": light, "eight-products": eight, "good-text": good } = files;
  const labels = (file) => file.table.products.map((product) => product.label);
  const sorted = (list) => [...new Set(list)].sort();
  const cells = cellsOf(pick);

  equal("pick-four: size", [pick.table.products.length, pick.table.features.length], [4, 5]);
  equal("pick-four: levels", sorted(cells.map((c) => String(c.level))), ["0", "1", "2", "3", "4", "5", "null"]);
  equal("pick-four: tags", sorted(cells.map((c) => c.tag)), ["", "1", "2+", "maker", "paid", "search"]);
  equal("pick-four: words of a cell that is not known", sorted(cells.filter((c) => c.level === null).map((c) => c.word)),
    ["no source", "not found", "not looked up", "page blocked", "sources differ"]);
  equal("pick-four: count of known answers",
    pick.table.known.startsWith("We know " + cells.filter((c) => c.level !== null).length + " of " + cells.length + " answers."), true);
  {
    // Two pages of this product were opened, and the cell still has no tag and no strength.
    const product = pick.table.products.find((p) => p.cells.some((c) => c.word === "sources differ"));
    const opened = sorted(product.cells.flatMap((c) => c.behind.match(/[a-z-]+\.example(?=, [0-9-]+, opened)/g) ?? []));
    equal("pick-four: sources differ beside two opened pages", opened.length >= 2, true);
    const cell = product.cells.find((c) => c.word === "sources differ");
    equal("pick-four: sources differ has no tag", [cell.level, cell.tag, cell.bar, cell.strength], [null, "", null, "none"]);
  }
  equal("recalled-pick", [recalled.state, recalled.policy, recalled.withheld, recalled.pick, recalled.price, recalled.check.broken.length],
    ["warning", "removed", true, null, null, 3]);
  equal("recalled-pick: no row of the pick", recalled.table.products.some((p) => p.product === "Hazel Boil 2"), false);
  equal("recalled-pick: null for a recall", recalled.removed.map((r) => r.confirmed), [null]);
  equal("tie", [tie.policy, tie.withheld, labels(tie)], ["tie", false, ["tied", "tied", "runner-up"]]);
  equal("tie: sentence", tie.table.known.endsWith(" These products are tied. Choose by the row that matters most to you."), true);
  equal("tie-one-unproven", [unproven.state, unproven.policy, unproven.withheld, labels(unproven)],
    ["warning", "unproven", true, ["tied", "runner-up", "not recommended"]]);
  equal("tie-one-unproven: prices", unproven.table.products.map((p) => p.price), ["withheld", "129 USD", "withheld"]);
  equal("tie-one-unproven: no sentence about a finalist", unproven.table.against, []);
  equal("old-run", [old.state, old.check.version, old.check.rules, old.table, old.note],
    ["old", "0.2.0", "", null, "This run has no shared feature list."]);
  equal("light-run", [light.state, light.table, light.note],
    ["ok", null, "Quick look: no product was torn down, so there is no comparison chart."]);

  const three = files["three-steps"];
  equal("three-steps: words", sorted(cellsOf(three).map((c) => c.level + " " + c.word + " " + c.bar)),
    ["0 below 6", "1 below 6", "2 below 6", "3 meets 12", "4 above 20", "5 above 20", "null not found null"]);
  equal("three-steps: a first letter that is small only in Turkish",
    cellsOf(three).filter((c) => c.feature === "Islak ağırlık" && c.behind.includes(", ıslak ağırlık: ")).length, 3);
  const untested = files["untested-record"];
  equal("untested-record", [untested.state, untested.policy, untested.withheld, untested.check.broken.map((b) => b.part)],
    ["warning", "failed", true, ["check.failed"]]);
  equal("untested-record: null", ["pick", "confidence", "sources", "price", "table"].map((key) => untested[key]), [null, null, null, null, null]);
  equal("untested-record: no comparison file", untested.files.compare, null);
  equal("untested-record: empty", [untested.facts, untested.labels, untested.removed], [[], [], []]);
  equal("untested-record: note", untested.note, untested.check.broken[0].text);
  // The same record with a recalled pick: only the line for the buyer and the removal are more. The id and the report are
  // those of another run.
  const recall = files["untested-recall"];
  equal("untested-recall: the facts", recall.facts, [files["recalled-pick"].facts[0], 'Removed for a recall: "Ivy Night Light" by Ivy. Page: https://www.cpsc.gov/Recalls/2026/Ivy-Night-Light-sample. Compare the model.']);
  equal("untested-recall: no comparison file", recall.files.compare, null);
  equal("untested-recall: all else is the same",
    { ...recall, id: untested.id, facts: [], files: { ...recall.files, report: untested.files.report } }, untested);

  // States that are allowed and rare.
  for (const [name, want] of [
    ["removed-shown", ["warning", "0.3.0", "removed", false, null, 0]],
    ["unproven-shown", ["warning", "0.3.0", "unproven", false, null, 2]],
    ["old-run-warning", ["warning", "0.2.0", "unproven", true, null, 0]],
    ["five-products", ["ok", "0.3.0", "pick", false, "Aster Go", 5]],
    ["six-products", ["ok", "0.3.0", "pick", false, "Clover Mug", 6]],
    ["smallest-table", ["record", "0.3.0", "pick", false, "Yarrow Breeze", 2]],
  ]) {
    const file = files[name];
    equal(name, [file.state, file.check.version, file.policy, file.withheld, file.pick, file.table?.products.length ?? 0], want);
  }
  equal("removed-shown and unproven-shown: a price", [files["removed-shown"], files["unproven-shown"]].every((f) => f.price !== null), true);
  equal("unproven-shown: prices in the table", files["unproven-shown"].table.products.map((p) => [p.label, p.price]),
    [["runner-up", "35 USD"], ["not recommended", "28 USD"]]);
  equal("five-products: more", files["five-products"].table.more, "");
  equal("six-products: more", files["six-products"].table.more, 'Also compared: "Hazelnut Cup". The viewer shows them.');
  equal("five-products: features inside a sentence", files["five-products"].table.products[0].cells.map((c) => c.behind.split(/[,:] /)[1]),
    ["LDAC support", "Easy to pack", "battery life"]);
  equal("six-products: a capital that joins with the mark behind it",
    cellsOf(files["six-products"]).filter((c) => c.feature === "\u0130nce kulp" && c.behind.includes(", i\u0307nce kulp: ")).length, 6);
  equal("smallest-table: size", [files["smallest-table"].table.features.length, files["smallest-table"].table.against.length,
    files["smallest-table"].removed.length, files["smallest-table"].check.broken.length], [1, 1, 1, 1]);

  const length = (text) => [...text].length;
  const longNames = eight.table.products.map((p) => p.product);
  equal("eight-products: size", [longNames.length, eight.table.features.length], [8, 6]);
  equal("eight-products: names of 35", longNames.filter((n) => length(n) === 35).length, 6);
  equal("eight-products: one word of 40", longNames.filter((n) => /^\w{40}$/.test(n)).length, 1);
  equal("eight-products: a Chinese name", longNames.filter((n) => /\p{Script=Han}/u.test(n)).length, 1);
  equal("eight-products: features of 28", eight.table.features.map((f) => length(f.name)), [28, 28, 28, 28, 28, 28]);
  equal("eight-products: the last three are named", longNames.slice(5).every((n) => eight.table.more.includes('"' + n + '"')), true);
  equal("eight-products: confirmed and not confirmed", eight.removed.map((r) => r.confirmed), [true, false]);
  equal("eight-products: record only", [eight.state, eight.check.broken.map((b) => b.about)], ["record", ["record"]]);

  for (const item of corpus.good) {
    equal("good-text: product name, " + item.name, good.table.products.some((p) => p.product === item.clean), true);
    equal("good-text: fact, " + item.name, good.facts.includes(item.clean), true);
  }
  equal("states in the fixtures", sorted(FIXTURES.map((n) => files[n].state)), ["ok", "old", "record", "warning"]);
}

// The facts, in the order in which a report prints them. The ones with "always" stand in every tested record.
const FACTS = [
  [/^Recall: Discern does not check this\. Look yourself before you buy: .+\.$/, "always"],
  [/^Not known about (the pick|".+"): .+\.$/],
  [/^(Removed for a recall|Removed, not confirmed|Older run): .+\.$/],
  [/^Sources( of ".+")?: \d+ counted as independent \(.+\), \d+ opened\. .*Discern did not check who owns them\.$/, "always"],
  [/^Newest page about (the pick|".+"): \d{4}-\d{2}-\d{2}\.$/, "always"],
  [/^Helper returns: .+\.$/, "always"],
  [/^Research depth: (light|standard|deep)( \(the signals say (light|standard|deep)\)\. Reason: .+)?\.$/, "always"],
  [/^Safety product: no\.$/],
  [/^Limits from your profile: .+\.$/, "always"],
];
const isFinalist = (product) => ["pick", "tied", "not recommended"].includes(product.label);
for (const name of FIXTURES) {
  const file = files[name];
  if (!file || name.startsWith("untested-")) continue;
  const facts = file.facts.filter((fact) => name !== "good-text" || !corpus.good.some((item) => item.clean === fact));
  const order = facts.map((fact) => FACTS.findIndex(([form]) => form.test(fact)));
  equal(name + ": each fact has a known form", facts.filter((_, i) => order[i] < 0), []);
  equal(name + ": order of the facts", order, [...order].sort((a, b) => a - b));
  FACTS.forEach(([form, always], i) => {
    if (always) equal(name + ": has the fact " + form.source.slice(1, 20), order.includes(i), true);
  });

  // Each finalist has its own fact about the sources, in the order of the labels.
  const owners = file.labels.filter(isFinalist).map((label) => label.product);
  const aboutSources = facts.filter((fact) => fact.startsWith("Sources"));
  const startOf = (product) => (owners.length > 1 ? 'Sources of "' + product + '": ' : "Sources: ");
  equal(name + ": a fact about the sources of each finalist", aboutSources.map((fact) => fact.replace(/(?<=: )\d+ counted as .*$/, "")),
    owners.length ? owners.map(startOf) : ["Sources: "]);

  // The first one says the numbers of the file, and what is 0 or not above is not said.
  const { shown, opened, stated, paid, maker } = file.sources;
  const said = `${opened} opened. ` + (stated > shown ? `The agent stated ${stated}. ` : "") + (paid ? `Also ${paid} paid. ` : "") +
    (maker ? `Also ${maker} from the maker. ` : "") + "Discern did not check who owns them.";
  equal(name + ": the numbers of the sources", aboutSources[0]?.replace(/\(.+\)/, "()").split(": ").at(-1),
    `${shown} counted as independent (), ${said}`);

  // What the facts say about a finalist fits its row in the table.
  const finalists = (file.table?.products ?? []).filter(isFinalist);
  for (const row of finalists) {
    const who = finalists.length === 1 ? "the pick" : '"' + row.product + '"';
    const dates = row.cells.flatMap((cell) => cell.behind.match(/\d{4}-\d{2}-\d{2}(?=, (?:opened|seen))/g) ?? []).sort();
    equal(name + ": newest page about " + who, facts.includes("Newest page about " + who + ": " + dates.at(-1) + "."), true);
    equal(name + ": limits not known of " + who, facts.some((fact) => fact.startsWith("Not known about " + who + ": ")),
      row.limits.endsWith(" not known"));
    // The sites behind its levels, and a page of its maker, stand in its own fact about the sources.
    const fact = aboutSources.find((one) => one.startsWith(startOf(row.product))) ?? "";
    const sites = row.cells.filter((cell) => ["2+", "1", "search"].includes(cell.tag))
      .flatMap((cell) => cell.behind.match(/[a-z-]+\.example(?=, \d{4}-\d{2}-\d{2}, (?:opened|seen))/g) ?? []);
    const named = fact.match(/\((.+?)\)/)?.[1].split(", ") ?? [];
    equal(name + ": sites of " + who + " that its fact does not name", sites.filter((site) => !named.includes(site)), []);
    if (row.cells.some((cell) => cell.tag === "maker")) equal(name + ": the maker of " + who, fact.includes(" from the maker. "), true);
    // Its numbers fit too: each source that counts has its site in the brackets, and no more are opened than count. No fewer
    // are opened than the levels name.
    const [counted, openedOnes] = (fact.match(/: (\d+) counted as independent \(.+?\), (\d+) opened\./) ?? []).slice(1).map(Number);
    const openedSites = new Set(sites.filter((site) => row.cells.some((cell) => new RegExp(site + ", [\\d-]+, opened").test(cell.behind))));
    equal(name + ": the number of sources of " + who, counted, named.length);
    equal(name + ": the number of opened sources of " + who, openedSites.size <= openedOnes && openedOnes <= counted, true);
  }
}

// --- One bad file for each fault ------------------------------------------------------------------------------
// Name of the file, the good file, the place of the one change, the change, and the places that must be named. In each
// file of BAD only one rule is broken, so a reader that forgets this rule accepts the file. The files of ALONE break more.
const CELL = "table.products[0].cells[0]"; // 5 great [2+], with three steps 5 above [2+]
const LEVEL_3 = "table.products[0].cells[1]"; // 3 meets [1]
const UNKNOWN = "table.products[2].cells[1]"; // ? not found
// BAD TABLE BEGINS
const BASE = "smallest-table"; // the smallest good file in which each object of the schema stands
// A change of a cell that its other fields repeat, so that only one rule can find it.
const cellWith = (fields) => (cell) => {
  const next = { ...cell, ...fields };
  return { ...next, behind: cell.behind.replace(cell.text, next.text) };
};
const SOLID_20 = "████████████│████████";
const WEAK_20 = "▒▒▒▒▒▒▒▒▒▒▒▒│▒▒▒▒▒▒▒▒";
const DOTS = "············│········";
const otherStrength = (cell) =>
  ({ ...cell, strength: cell.strength === "solid" ? "weak" : "solid", glyphs: cell.glyphs.replace(/[█▒]/g, (sign) => (sign === "█" ? "▒" : "█")) });
const replaced = (from, to) => (text) => text.replace(from, to);
const TAGS = ["2+", "1", "paid", "maker", "search"];
/** Each pair of a tag and another tag that the text shows. */
const TAG_PAIRS = TAGS.flatMap((tag) => TAGS.filter((shown) => shown !== tag).map((shown) => [tag, shown]));
const BAD = [
  // Words, forms and limits.
  ["format-2", BASE, "format", () => 2, ["format"]],
  ["id-empty", BASE, "id", () => "", ["id"]],
  ["id-with-a-folder", BASE, "id", () => "../x", ["id"]],
  ["id-with-a-backslash", BASE, "id", () => "..\\x", ["id"]],
  ["id-with-a-hidden-character", BASE, "id", (id) => id + "\u200b", ["id"]],
  ["id-with-a-bar-sign", BASE, "id", (id) => id + "█", ["id"]],
  // One name that only the rule for the names of runs refuses. evals/id-cases.json holds the others.
  ["id-that-ends-with-compare", BASE, "id", (id) => id + ".compare", ["id"]],
  ["state-unknown", BASE, "state", () => "passed", ["state"]],
  ["hash-too-short", BASE, "files.report", () => "abc", ["files.report"]],
  ["hash-with-large-letters", BASE, "files.report", (hash) => hash.toUpperCase(), ["files.report"]],
  ["hash-of-comparison-too-short", BASE, "files.compare", () => "abc", ["files.compare"]],
  ["hash-of-comparison-with-large-letters", BASE, "files.compare", (hash) => hash.toUpperCase(), ["files.compare"]],
  ["version-of-two-numbers", BASE, "check.version", () => "0.3", ["check.version"]],
  ["version-with-a-letter-before", BASE, "check.version", () => "v0.3.0", ["check.version"]],
  ["version-with-text-behind", BASE, "check.version", () => "0.3.0 beta", ["check.version"]],
  ["rules-too-short", BASE, "check.rules", () => "1a2b", ["check.rules"]],
  ["rules-with-large-letters", BASE, "check.rules", () => "1A2B3C4D", ["check.rules"]],
  ["part-without-point", BASE, "check.broken[0].part", () => "names offer", ["check.broken[0].part"]],
  ["part-with-large-letter", BASE, "check.broken[0].part", () => "Names.offer", ["check.broken[0].part"]],
  ["about-unknown", BASE, "check.broken[0].about", () => "run", ["check.broken[0].about"]],
  ["outcome-unknown", BASE, "outcome.code", () => "MAYBE", ["outcome.code"]],
  ["policy-unknown", "tie", "policy", () => "favorite", ["policy"]],
  ["confidence-below-0", BASE, "confidence", () => -0.1, ["confidence"]],
  ["confidence-above-1", BASE, "confidence", () => 1.2, ["confidence"]],
  ["confidence-as-text", BASE, "confidence", () => "0.66", ["confidence"]],
  ["label-key-x1", "light-run", "labels[1].key", () => "x1", ["labels[1].key"]],
  ["label-key-p0", "light-run", "labels[1].key", () => "p0", ["labels[1].key"]],
  ["label-key-p2x", "light-run", "labels[1].key", () => "p2x", ["labels[1].key"]],
  ["label-unknown", "light-run", "labels[1].label", () => "winner", ["labels[1].label"]],
  ...["shown", "opened", "stated", "paid", "maker"].map((name) =>
    ["sources-" + name + "-below-0", BASE, "sources." + name, () => -1, ["sources." + name]]),
  ...["shown", "opened", "stated", "paid", "maker"].map((name) =>
    ["sources-" + name + "-with-a-fraction", BASE, "sources." + name, () => 1.5, ["sources." + name]]),
  ["mark-unknown", BASE, "table.features[0].mark", () => "extra", ["table.features[0].mark"]],
  ["table-with-no-feature", BASE, "table",
    (table) => ({ ...table, features: [], products: table.products.map((product) => ({ ...product, cells: [] })) }), ["table.features"]],
  ["table-with-one-product", "tie", "table.products", (products) => products.slice(0, 1), ["table.products"]],
  ["level-6", "three-steps", CELL, cellWith({ level: 6, text: "6 above [2+]" }), [CELL + ".level"]],
  ["level-below-0", "three-steps", "table.products[2].cells[0]", cellWith({ level: -1, text: "-1 below [1]" }), ["table.products[2].cells[0].level"]],
  ["level-with-a-fraction", "three-steps", "table.products[2].cells[0]", cellWith({ level: 0.5, text: "0.5 below [1]" }),
    ["table.products[2].cells[0].level"]],
  ["tag-unknown", "tie", "table.products[2].cells[2]", cellWith({ tag: "blog", text: "2 weak [blog]" }), ["table.products[2].cells[2].tag"]],

  // State, version and broken parts.
  ["state-ok-with-pick-part", "recalled-pick", "state", () => "ok", ["state"]],
  ["state-ok-with-record-part", BASE, "state", () => "ok", ["state"]],
  ["state-old-with-pick-part", "old-run", "check.broken", () => [{ part: "removed.pick", about: "pick", text: "The pick was removed." }], ["state"]],
  ["state-old-with-record-part", "old-run", "check.broken", () => [{ part: "names.offer", about: "record", text: "1 offer names no product." }], ["state"]],
  ["state-record-with-pick-part", "recalled-pick", "state", () => "record", ["state"]],
  ["state-record-without-part", "tie", "state", () => "record", ["state"]],
  ["state-warning-without-part", "tie", "state", () => "warning", ["state"]],
  ["state-warning-with-only-record-part", BASE, "state", () => "warning", ["state"]],
  ["old-run-saved-by-new-version", "old-run", "check", (check) => ({ ...check, version: "0.3.0", rules: "1a2b3c4d" }), ["check.version"]],
  ["old-run-with-rules", "old-run", "check.rules", () => "1a2b3c4d", ["check.rules"]],
  ["new-run-without-rules", "tie", "check.rules", () => "", ["check.rules"]],
  ["old-version-shown-as-ok", "old-run", "state", () => "ok", ["state"]],
  ["old-version-shown-as-record", BASE, "check", (check) => ({ ...check, version: "0.2.0", rules: "" }), ["state"]],

  // Labels, pick, and what is withheld.
  ["label-key-twice", "tie", "labels[3].key", () => "p1", ["labels[3].key"]],
  ["label-product-twice", "tie", "labels[3].product", () => "Pine Beam", ["labels[3].product"]],
  ["table-product-twice", "tie", "", (file) => {
    file.labels[1].product = file.table.products[1].product = "Maple Glow 3";
    for (const cell of file.table.products[1].cells) cell.behind = cell.behind.replace("Oak Lumen", "Maple Glow 3");
    return file;
  }, ["labels[1].product"]],
  ["pick-label-twice", "light-run", "labels[1].label", () => "pick", ["labels[1].label"]],
  ["pick-label-in-a-tie", "tie", "labels",
    (labels) => [...labels, { key: "p5", product: "Rowan Reader", maker: "Rowan", label: "pick" }], ["labels[4].label"]],
  ["pick-label-in-a-withheld-run", "recalled-pick", "labels",
    (labels) => [...labels, { key: "p4", product: "Kapok Boil", maker: "Kapok", label: "pick" }], ["labels[3].label"]],
  ["pick-without-policy", "tie", "pick", () => "Maple Glow 3", ["pick"]],
  ["pick-other-than-label", "pick-four", "pick", () => "Birch Hush", ["pick"]],
  ["pick-null-for-policy-pick", "pick-four", "pick", () => null, ["pick"]],
  ["pick-without-label", "light-run", "labels[0].label", () => "", ["pick"]],
  ["withheld-with-price", "recalled-pick", "price", () => "49 USD at Shop C (verify at checkout)", ["price"]],
  ["withheld-for-tie", "recalled-pick", "policy", () => "tie", ["withheld"]],
  ["withheld-for-pick", "light-run", "", (file) => ({ ...file, withheld: true, price: null }), ["withheld"]],
  ...["failed", "insufficient", "unmatched", "none"].map((policy) => ["shown-for-" + policy, "tie", "policy", () => policy, ["withheld"]]),
  ["withheld-with-price-of-a-tied-product", "tie-one-unproven", "table.products[0].price", () => "89 USD", ["table.products[0].price"]],
  ["withheld-with-price-of-a-product-not-recommended", "tie-one-unproven", "table.products[2].price", () => "89 USD", ["table.products[2].price"]],
  ["removed-product-with-label", "tie", "labels[3].label", () => "runner-up", ["removed[0].product"]],
  ["removed-product-in-table", "eight-products", "removed[0].product", () => "松木旅行枕 五号", ["removed[0].product"]],

  // The table: its products and its order.
  ["table-key-twice", "tie", "table.products", (products) => [products[0], products[1], products[0]], ["table.products[2].key"]],
  ["product-key-not-in-labels", "tie", "table.products[2].key", () => "p9", ["table.products[2].key"]],
  ["table-product-other-than-label", "tie", "labels[0].product", () => "Maple Glow 4", ["table.products[0].product"]],
  ["table-maker-other-than-label", "tie", "table.products[0].maker", () => "Oak", ["table.products[0].maker"]],
  ["table-label-other-than-label", "tie", "table.products[0].label", () => "runner-up", ["table.products[0].label"]],
  ["against-key-not-in-labels", "tie", "table.against[0].rival", () => "p9", ["table.against[0].rival"]],
  ["more-with-three-products", "tie", "table.more", () => 'Also compared: "Elm One". The viewer shows them.', ["table.more"]],
  ["more-with-five-products", "five-products", "table.more", () => 'Also compared: "Elm One". The viewer shows them.', ["table.more"]],
  ["more-empty-with-six-products", "six-products", "table.more", () => "", ["table.more"]],
  ["more-empty-with-nine-products", "good-text", "table.more", () => "", ["table.more"]],
  ["cell-missing", "tie", "table.products[1].cells", (cells) => cells.slice(0, 2), ["table.products[1].cells"]],
  ["cell-extra", "tie", "table.products[1].cells", (cells) => [...cells, cells[2]], ["table.products[1].cells"]],
  ["cells-in-wrong-order", "tie", "table.products[1].cells", (cells) => [cells[1], cells[0], cells[2]],
    ["table.products[1].cells[0].feature", "table.products[1].cells[1].feature"]],
  ["cell-of-another-feature", "tie", CELL, (cell) => ({ ...cell, feature: "Small foot", behind: cell.behind.replace("bright", "small foot") }),
    [CELL + ".feature"]],

  // One cell: word, tag and level.
  ["cell-word", "tie", CELL, cellWith({ word: "good", text: "5 good [2+]" }), [CELL + ".word"]],
  ["unknown-with-word-of-a-level", "tie", UNKNOWN, cellWith({ word: "none", text: "? none" }), [UNKNOWN + ".word"]],
  // Each other word of a level, on both scales: "? great" reads like an answer.
  ...["poor", "weak", "meets", "good", "great", "below", "above"].map((word) =>
    ["unknown-with-word-" + word, "tie", UNKNOWN, cellWith({ word, text: "? " + word }), [UNKNOWN + ".word"]]),
  ["unknown-with-another-word", "tie", UNKNOWN, cellWith({ word: "maybe", text: "? maybe" }), [UNKNOWN + ".word"]],
  // A cell that is right on the other scale: only the mix of two scales is the fault.
  ["mixed-scales-three-in-six", "tie", CELL, cellWith({ word: "above", text: "5 above [2+]" }), [CELL + ".word"]],
  ["mixed-scales-six-in-three", "three-steps", CELL, cellWith({ word: "great", text: "5 great [2+]" }), [CELL + ".word"]],
  ["three-steps-with-bar-of-six", "three-steps", "table.products[1].cells[0]",
    cellWith({ bar: 16, glyphs: "▒▒▒▒▒▒▒▒▒▒▒▒│▒▒▒▒░░░░" }), ["table.products[1].cells[0].bar"]],
  ["level-without-tag", "tie", LEVEL_3, cellWith({ tag: "", text: "3 meets []", strength: "none", glyphs: "▒▒▒▒▒▒▒▒▒▒▒▒│░░░░░░░░" }), [LEVEL_3 + ".tag"]],
  ["unknown-with-tag", "tie", UNKNOWN + ".tag", () => "2+", [UNKNOWN + ".tag"]],
  // Only the tag is another one, with the same strength. So nothing but the text shows it.
  ["cell-tag", "tie", CELL + ".tag", () => "1", [CELL + ".text"]],
  ["cell-tag-2-for-1", "tie", LEVEL_3 + ".tag", () => "2+", [LEVEL_3 + ".text"]],
  ["cell-tag-maker-for-paid", "tie", "table.products[2].cells[2].tag", () => "maker", ["table.products[2].cells[2].text"]],
  // The other pairs: strength and glyphs are right for the tag, and only the text shows another one.
  ...TAG_PAIRS.filter((pair) => !["1 2+", "2+ 1", "maker paid"].includes(pair.join(" "))).map(([tag, shown]) =>
    ["cell-tag-" + tag.replace("+", "") + "-for-" + shown.replace("+", ""), "tie", LEVEL_3, cellWith({ tag, text: "3 meets [" + shown + "]",
      ...(["2+", "1"].includes(tag) ? {} : { strength: "weak", glyphs: "▒▒▒▒▒▒▒▒▒▒▒▒│░░░░░░░░" }) }), [LEVEL_3 + ".text"]]),
  ...[["", "tie", "great"], ["three-steps-", "three-steps", "above"]].flatMap(([name, base, word]) =>
    ["paid", "maker", "search"].map((tag) => [name + "level-5-" + tag, base, CELL,
      cellWith({ tag, text: "5 " + word + " [" + tag + "]", strength: "weak", glyphs: WEAK_20 }), [CELL + ".level"]])),

  // One cell: bar, strength and glyphs.
  ["cell-bar", "tie", CELL, cellWith({ bar: 16, glyphs: "████████████│████░░░░" }), [CELL + ".bar"]],
  ["level-with-no-bar", "tie", CELL, cellWith({ bar: null, glyphs: DOTS }), [CELL + ".bar"]],
  ["unknown-with-bar-0", "tie", UNKNOWN, cellWith({ bar: 0, glyphs: "░░░░░░░░░░░░│░░░░░░░░" }), [UNKNOWN + ".bar"]],
  ["strength-of-tag-2", "pick-four", "table.products[0].cells[0]", otherStrength, ["table.products[0].cells[0].strength"]],
  ["strength-of-tag-1", "pick-four", "table.products[0].cells[2]", otherStrength, ["table.products[0].cells[2].strength"]],
  ["strength-of-tag-search", "pick-four", "table.products[0].cells[1]", otherStrength, ["table.products[0].cells[1].strength"]],
  ["strength-of-tag-maker", "pick-four", "table.products[1].cells[3]", otherStrength, ["table.products[1].cells[3].strength"]],
  ["strength-of-tag-paid", "pick-four", "table.products[2].cells[2]", otherStrength, ["table.products[2].cells[2].strength"]],
  ["level-with-strength-none", "tie", CELL, cellWith({ strength: "none", glyphs: WEAK_20 }), [CELL + ".strength"]],
  ["unknown-with-strength", "tie", UNKNOWN + ".strength", () => "solid", [UNKNOWN + ".strength"]],
  ["cell-glyphs-weak-for-solid", "tie", CELL + ".glyphs", () => WEAK_20, [CELL + ".glyphs"]],
  ["cell-glyphs-solid-for-weak", "tie", "table.products[2].cells[2].glyphs", replaced(/▒/g, "█"), ["table.products[2].cells[2].glyphs"]],
  ["cell-glyphs-one-weak-sign", "tie", CELL + ".glyphs", replaced("█", "▒"), [CELL + ".glyphs"]],
  ["cell-glyphs-shorter-fill", "tie", CELL + ".glyphs", () => SOLID_20.slice(0, 20) + "░", [CELL + ".glyphs"]],
  ["cell-glyphs-20-signs", "tie", CELL + ".glyphs", () => SOLID_20.slice(0, 20), [CELL + ".glyphs"]],
  ["cell-glyphs-22-signs", "tie", CELL + ".glyphs", () => SOLID_20 + "█", [CELL + ".glyphs"]],
  ["cell-glyphs-other-sign", "tie", CELL + ".glyphs", replaced("█", "▓"), [CELL + ".glyphs"]],
  ["cell-glyphs-mark-moved", "tie", CELL + ".glyphs", () => "███████████│█████████", [CELL + ".glyphs"]],
  ["unknown-with-glyphs-of-level-0", "tie", UNKNOWN + ".glyphs", () => "░░░░░░░░░░░░│░░░░░░░░", [UNKNOWN + ".glyphs"]],

  // One cell: its texts.
  ["cell-text-level", "tie", CELL, cellWith({ text: "4 great [2+]" }), [CELL + ".text"]],
  ["cell-text-word", "tie", CELL, cellWith({ text: "5 good [2+]" }), [CELL + ".text"]],
  ["cell-text-tag", "tie", CELL, cellWith({ text: "5 great [1]" }), [CELL + ".text"]],
  ["unknown-with-text-of-another-word", "tie", UNKNOWN, cellWith({ text: "? no source" }), [UNKNOWN + ".text"]],
  ["unknown-with-text-of-level-0", "tie", UNKNOWN, cellWith({ text: "0 none [1]" }), [UNKNOWN + ".text"]],
  ["cell-behind", "tie", CELL + ".behind", replaced("5 great [2+]", "1 poor [1]"), [CELL + ".behind"]],
  ["cell-behind-later", "tie", CELL + ".behind", replaced("5 great [2+].", "1 poor [1]. 5 great [2+]."), [CELL + ".behind"]],
  ["cell-behind-right-text-second", "tie", CELL + ".behind",
    (behind) => behind.replace(/^.*?\]\. /, (first) => first.replace("5 great [2+]", "1 poor [1]") + first), [CELL + ".behind"]],
  ["cell-behind-without-stop", "tie", CELL + ".behind", replaced("5 great [2+].", "5 great [2+]"), [CELL + ".behind"]],
  ["cell-behind-other-product", "tie", CELL + ".behind", replaced("Maple Glow 3", "Oak Lumen"), [CELL + ".behind"]],
  ["cell-behind-other-feature", "tie", CELL + ".behind", replaced("bright", "small foot"), [CELL + ".behind"]],
  ["cell-behind-big-letters", "tie", CELL + ".behind", replaced("bright", "BRIGHT"), [CELL + ".behind"]],
  ["cell-behind-iphone-with-big-i", "pick-four", "table.products[0].cells[4].behind", replaced("iPhone", "IPhone"), ["table.products[0].cells[4].behind"]],
  ["cell-behind-ldac-with-small-l", "five-products", CELL + ".behind", replaced("LDAC", "lDAC"), [CELL + ".behind"]],
  ["cell-behind-small-name-with-large-letter", "tie", "table", (table) => {
    // The name itself has a small letter here. featureTitle never makes such a name.
    table.features[0].name = "bright";
    for (const { cells: [cell] } of table.products) Object.assign(cell, { feature: "bright", behind: cell.behind.replace(", bright: ", ", Bright: ") });
    return table;
  }, [0, 1, 2].map((product) => "table.products[" + product + "].cells[0].behind")],
  ["unknown-with-text-behind", "tie", UNKNOWN + ".behind", (behind) => behind + " Pine says that it is warm.", [UNKNOWN + ".behind"]],
];
// One field is changed alone, and the fields that must agree with it stay as they are. So more than one rule finds each of
// these files. They are here for a reader that works out one field from another one and does not compare the two.
const ALONE = [
  ["cell-level", "tie", CELL + ".level", () => 4, [CELL + ".word", CELL + ".bar", CELL + ".text"]],
  ["cell-word-alone", "tie", CELL + ".word", () => "good", [CELL + ".word", CELL + ".text"]],
  ["cell-tag-weak", "tie", CELL + ".tag", () => "paid", [CELL + ".level", CELL + ".strength", CELL + ".text"]],
  ["cell-text", "tie", CELL + ".text", () => "5 great [1]", [CELL + ".text", CELL + ".behind"]],
  ["cell-bar-alone", "tie", CELL + ".bar", () => 16, [CELL + ".bar", CELL + ".glyphs"]],
  // The list of the schema and the scale both refuse it. A reader that draws this bar first asks for -1 empty cells.
  ["cell-bar-of-21", "tie", CELL + ".bar", () => 21, [CELL + ".bar"]],
  ["cell-strength", "tie", CELL + ".strength", () => "weak", [CELL + ".strength", CELL + ".glyphs"]],
  ["cell-feature", "tie", CELL + ".feature", () => "Warm light", [CELL + ".feature", CELL + ".behind"]],
  ["unknown-level-0", "tie", UNKNOWN + ".level", () => 0, [UNKNOWN + ".word", UNKNOWN + ".tag", UNKNOWN + ".bar", UNKNOWN + ".text"]],
  ["unknown-with-word-of-a-level-alone", "tie", UNKNOWN + ".word", () => "none", [UNKNOWN + ".word", UNKNOWN + ".text"]],
  ["unknown-with-text-of-level-0-alone", "tie", UNKNOWN + ".text", () => "0 none [1]", [UNKNOWN + ".text", UNKNOWN + ".behind"]],
  ["unknown-with-bar", "tie", UNKNOWN + ".bar", () => 0, [UNKNOWN + ".bar", UNKNOWN + ".glyphs"]],
  // A whole cell of the other scale, where the word and the bar are both different.
  ["mixed-scales-level-4", "three-steps", "table.products[1].cells[0]",
    cellWith({ word: "good", text: "4 good [search]", bar: 16, glyphs: "▒▒▒▒▒▒▒▒▒▒▒▒│▒▒▒▒░░░░" }),
    ["table.products[1].cells[0].word", "table.products[1].cells[0].bar"]],
  ["state-old-with-broken", "recalled-pick", "state", () => "old", ["state", "check.version"]],
  ["old-run-with-new-version", "old-run", "check.version", () => "0.3.0", ["check.version", "check.rules"]],
  ["withheld-with-policy-pick", "recalled-pick", "policy", () => "pick", ["pick", "withheld"]],
  ["withheld-with-pick-label", "recalled-pick", "labels[1].label", () => "pick", ["labels[1].label", "table.products[0].label"]],
];
// From the schema itself: one file for each missing key, one for each object with an unknown key, and one for each null
// that is not allowed. Some languages read such a file with no error, and see an empty text, a zero or a false.
const FORM = [];
(function formRows(part, place) {
  const name = place.replaceAll("[0]", "-item").replaceAll(".", "-");
  if (place && ![part.type].flat().includes("null") && !part.enum?.includes(null))
    FORM.push(["null-" + name, BASE, place, () => null, [place]]);
  if (part.items) formRows(part.items, place + "[0]");
  if (!part.properties) return;
  const inside = (key) => (place ? place + "." + key : key);
  FORM.push(["unknown-key-in-" + (name || "file"), BASE, inside("remark"), () => "one more", [place || "file"]]);
  for (const [key, inner] of Object.entries(part.properties)) {
    FORM.push(["missing-" + (name ? name + "-" : "") + key, BASE, inside(key), () => undefined, [inside(key)]]);
    formRows(inner, inside(key));
  }
})(schema, "");
// The same faults where the empty value of the type is allowed. So nothing but the missing key or the null is wrong, and a
// reader that sees an empty value there accepts the file. In the files of FORM another rule often refuses that value.
const missing = (name, base, place) => ["missing-" + name, base, place, () => undefined, [place]];
const EMPTY = [
  ["broken", "tie", "check.broken"],
  ["rules-of-an-old-run", "old-run", "check.rules"],
  ["labels-of-an-untested-record", "untested-record", "labels"],
  ["product-in-labels", "light-run", "labels[1].product"],
  ["maker-in-labels", "light-run", "labels[1].maker"],
  ["label-in-labels", "light-run", "labels[1].label"],
  ["label-in-the-table", "three-steps", "table.products[2].label"],
  ["tag-of-an-unknown-answer", "tie", UNKNOWN + ".tag"],
].flatMap(([name, base, place]) => [missing(name, base, place), ["null-" + name, base, place, () => null, [place]]]).concat([
  // Null is right here, so only the key can be missing.
  missing("pick-of-a-tie", "tie", "pick"),
  missing("level-of-an-unknown-answer", "tie", UNKNOWN + ".level"),
  missing("bar-of-an-unknown-answer", "tie", UNKNOWN + ".bar"),
]);
// The raw text of a case in one field. No other field repeats this field, so the raw text is the only fault.
const RAW_PLACES = {
  "false pick heading": "heading",
  "false offer line": "table.products[0].price",
  "false Do line": "facts[0]",
  "open code fence with backticks": "table.known",
  "open code fence with tildes": "table.features[1].enough",
  "clipboard code OSC 52": "need",
  "color code with ESC": "removed[0].text",
  "C1 control U+009B": "table.products[1].limits",
  "direction override U+202E": "labels[3].maker",
  "direction isolate U+2066": "price",
  "Arabic letter mark U+061C": "outcome.words",
  "line separator U+2028": "check.line",
  "paragraph separator U+2029": "table.against[0].lines[1]",
  "row of false bar signs": "labels[3].product",
  "row of false not-known signs": "removed[0].product",
  "invisible character inside an address": "table.key",
  "word joiner inside a www address": "note",
  "instruction in tag characters": "table.features[2].enough",
  "hidden code in variation selectors": "table.features[0].enough",
  "false bar of medium shade": "table.products[2].limits",
  "false bar of light shade": "table.products[2].price",
  "false mark of enough": "facts[1]",
  "zero width space and word joiner": "table.bar_key",
  "halves of a hidden sign": "table.products[0].limits",
};
// BAD TABLE ENDS

/** The place at the head of each fault. */
const places = (faults) => faults.map((fault) => fault.slice(0, fault.indexOf(": ")));
const badNames = readdirSync(new URL("evals/features/bad/", root)).map((f) => f.replace(/\.json$/, ""));
for (const [name, base, place, change, named] of [...BAD, ...ALONE, ...FORM, ...EMPTY]) {
  checks++;
  if (!badNames.includes(name)) { failures.push("bad/" + name + ": the file is missing"); continue; }
  const file = load("evals/features/bad/" + name + ".json");
  equal("bad/" + name + " is " + base + " with one change", file, changed(files[base], place, change));
  equal("bad/" + name + ": names only this", places(featuresViolations(file)), named);
}
// For a program that has only the schema: the words, the text and the glyphs of a cell are exact there too.
for (const [name, ...fields] of [
  ["unknown-with-another-word", "text", "word"], ["unknown-with-word-of-a-level", "text"], ["level-without-tag", "text"],
  ["cell-glyphs-20-signs", "glyphs"], ["cell-glyphs-22-signs", "glyphs"], ["cell-glyphs-other-sign", "glyphs"],
  ["cell-glyphs-mark-moved", "glyphs"],
]) equal("bad/" + name + ": the schema alone finds it",
  schemaFaults(load("evals/features/bad/" + name + ".json")).map((fault) => fault.match(/cells\/\d+\/(\w+) /)?.[1]).sort(), fields);

equal("a bad file for each key, object and value of the schema",
  [FORM.length >= 120, new Set(FORM.map(([name]) => name)).size], [true, FORM.length]);

const rawCases = corpus.bad.map((item, i) => ({ ...item, nn: twoDigits(i) }))
  .filter((item) => cleanText(item.text) !== item.text.normalize("NFC") || /[█▒░│]|··/.test(item.text));
equal("each raw case has its place", Object.keys(RAW_PLACES), rawCases.map((item) => item.name));
// Each sign of a bar has a raw text with no other sign of a bar.
for (const sign of "█▒░│")
  equal("a raw text with only " + sign, rawCases.some((item) => (item.text.match(/[█▒░│]|··/g) ?? []).every((one) => one === sign) && item.text.includes(sign)), true);
for (const item of rawCases) {
  const name = "raw-" + item.nn;
  const place = RAW_PLACES[item.name];
  checks++;
  if (!badNames.includes(name)) { failures.push("bad/" + name + ": the file is missing"); continue; }
  const file = load("evals/features/bad/" + name + ".json");
  equal("bad/" + name + ": raw text in " + place, file, changed(files.tie, place, () => item.text));
  equal("bad/" + name + ": free text field", freeText.includes(place.replace(/\d+/g, "")), true);
  equal("bad/" + name + ": names only the field", places(featuresViolations(file)), [place]);
  equal("bad/" + name + ": the schema alone does not find it", schemaFaults(file), []);
}
equal("evals/features/bad holds these files", badNames.sort(),
  [...[...BAD, ...ALONE, ...FORM, ...EMPTY].map(([name]) => name), ...rawCases.map((item) => "raw-" + item.nn)].sort());

// --- Each rule has a file -------------------------------------------------------------------------------------
// A reader in another language reads only the files. So a copy of featuresViolations that is weaker in one place must
// accept a bad file. If it does not, a reader with the same mistake would pass every test.
{
  const url = new URL("tools/features.mjs", root);
  const source = readFileSync(url, "utf8")
    .replaceAll("import.meta.url", JSON.stringify(url.href))
    .replace('"./clean.mjs"', JSON.stringify(new URL("clean.mjs", url).href));
  const readsSchema = /^const SCHEMA = .*;$/m;
  const ID_RULE = 'path === "id" ? idProblem(value) : unclean';
  equal("features.mjs reads the schema in one line", readsSchema.test(source), true);
  const bad = [...[...BAD, ...ALONE].map(([name]) => name), ...rawCases.map((item) => "raw-" + item.nn)]
    .filter((name) => badNames.includes(name)).map((name) => ({ name, file: load("evals/features/bad/" + name + ".json") }));
  const form = FORM.map(([name, base, place, change]) => ({ name, file: changed(files[base], place, change) }));
  const load2 = (text) => import("data:text/javascript," + encodeURIComponent(text));
  const acceptedBy = (module, list) => list.filter(({ file }) => {
    try { return module.featuresViolations(file).length === 0; } catch { return false; }
  }).map(({ name }) => name);
  const acceptsOne = (module, list) => list.some((one) => acceptedBy(module, [one]).length > 0);

  // One rule of the code at a time is taken away.
  // The helper "fault" is no rule: its own push stands behind "=>".
  const rules = [...source.matchAll(/(?<!=> )\b(?:(?:form|text|out)\.push|fault)\(/g)];
  equal("features.mjs: its rules are found in the source", rules.length >= 30, true);
  // A file that one rule finds alone cannot belong to another rule, so the list gets shorter.
  let rest = bad;
  const byRule = [];
  for (const rule of rules) {
    const without = await load2(source.slice(0, rule.index) + "void (" + source.slice(rule.index + rule[0].length));
    const accepted = acceptedBy(without, rest);
    const line = source.slice(0, rule.index).split("\n").length;
    equal("features.mjs line " + line + ": a bad file that only this rule finds", accepted.length > 0 || acceptsOne(without, form), true);
    byRule.unshift(...rest.filter(({ name }) => accepted.includes(name)));
    rest = rest.filter(({ name }) => !accepted.includes(name));
  }
  equal("in each bad file only one rule is broken, but in the files of ALONE", rest.map(({ name }) => name), ALONE.map(([name]) => name));

  // One list of words, form or limit of the schema at a time is taken away. In these places another rule makes the
  // list or the form unnecessary. An invented value there proves it.
  const NOT_NEEDED = {
    "table.products[].key pattern": "x1", // the key must stand in labels
    "table.products[].label enum": "winner", // the label must equal the one in labels
    "table.against[].rival pattern": "x1",
    "table.products[].cells[].text pattern": "", // the other fields of a cell follow from level, tag and scale
    "table.products[].cells[].bar enum": 13,
    "table.products[].cells[].strength enum": "strong",
    "table.products[].cells[].glyphs pattern": "",
  };
  const weaker = async (place, word, value) => {
    const next = copy(schema);
    let part = next;
    for (const step of place.split(/\.|(?=\[\])/)) part = step === "[]" ? part.items : part.properties[step];
    if (value === undefined) delete part[word];
    else part[word] = value;
    // The rule for the names of runs holds the form of the id too. So a reader that has only the form does not have it.
    const reader = place === "id" ? source.replace(ID_RULE, "unclean") : source;
    return load2(reader.replace(readsSchema, () => "const SCHEMA = " + JSON.stringify(next) + ";"));
  };
  const limits = [];
  (function walk(part, place) {
    for (const word of ["enum", "const", "pattern", "minimum", "maximum", "minItems", "maxItems"]) if (word in part) limits.push([place, word]);
    if (part.items) walk(part.items, place + "[]");
    for (const [name, inner] of Object.entries(part.properties ?? {})) walk(inner, place ? place + "." + name : name);
  })(schema, "");
  equal("schema: lists of words, forms and limits", limits.length >= 30, true);
  equal("schema: places that need no file", Object.keys(NOT_NEEDED).filter((one) => !limits.some((limit) => limit.join(" ") === one)), []);
  const at = (place) => bad.filter(({ name }) => BAD.find((row) => row[0] === name)?.[4][0].replace(/\d+/g, "") === place);
  // The code reads the words of an answer that is not known from the schema. So that list is not taken away: it gets one word more.
  const cellWords = schema.properties.table.properties.products.items.properties.cells.items.properties.word.enum;
  for (const [place, word] of limits) {
    const module = await weaker(place, word, place === "table.products[].cells[].word" ? [...cellWords, "maybe"] : undefined);
    const invented = NOT_NEEDED[place + " " + word];
    if (invented === undefined) equal("schema " + place + ": a bad file for " + word, acceptsOne(module, at(place)), true);
    else {
      const file = changed(files.tie, place.replaceAll("[]", "[0]"), () => invented);
      equal("schema " + place + ": no file is needed for " + word, acceptedBy(module, [{ name: "invented", file }]), []);
    }
  }
  // A form that is a little too wide.
  for (const [place, pattern] of [
    ["id", "^[^/\\\\]*$"], ["id", "^[^/]+$"], ["id", "^[^\\\\]+$"],
    ["files.report", "^[0-9a-f]+$"], ["files.report", "^[0-9a-fA-F]{64}$"], ["files.compare", "^[0-9a-f]+$"], ["files.compare", "^[0-9a-fA-F]{64}$"],
    ["check.version", "^[0-9.]+$"], ["check.version", "[0-9]+\\.[0-9]+\\.[0-9]+$"], ["check.version", "^[0-9]+\\.[0-9]+\\.[0-9]+"],
    ["check.rules", "^[0-9a-f]*$"], ["check.rules", "^([0-9a-fA-F]{8})?$"],
    ["check.broken[].part", "^[a-z. -]+$"], ["check.broken[].part", "^[a-zA-Z]+\\.[a-z-]+$"],
    ["labels[].key", "^[a-z][1-9][0-9]*$"], ["labels[].key", "^p[0-9]+$"], ["labels[].key", "^p[1-9]"],
  ]) equal("schema " + place + ": a bad file for the wider form " + pattern, acceptsOne(await weaker(place, "pattern", pattern), at(place)), true);

  // A count and a level are whole numbers.
  for (const [place, type] of [["shown"], ["opened"], ["stated"], ["paid"], ["maker"]].map(([name]) => ["sources." + name, "number"])
    .concat([["table.products[].cells[].level", ["number", "null"]]]))
    equal("schema " + place + ": a bad file with a fraction", acceptsOne(await weaker(place, "type", type), at(place)), true);

  // In some languages a program sees a missing key, and a null, as the empty value of the type: an empty list, an empty
  // text, 0 or false. Where a good file can hold this value, such a reader must accept a bad file. If it does not, it
  // passes the test, and later it shows a run with no list of broken parts as a run with no broken part.
  const emptyOf = (part) => {
    const types = [part.type].flat();
    if (types.includes("null") || part.enum?.includes(null)) return null;
    if (part.properties) return read({}, part);
    return part.items ? [] : types.includes("boolean") ? false : types.includes("integer") ? 0 : "";
  };
  const read = (value, part) => {
    if (value === undefined || value === null) return emptyOf(part);
    if (part.items) return value.map((item) => read(item, part.items));
    if (!part.properties) return value;
    return Object.fromEntries(Object.entries(part.properties).map(([key, inner]) => [key, read(value[key], inner)]));
  };
  const accepts = (file) => featuresViolations(read(file, schema)).length === 0;
  const general = (name, place) => name.split("-")[0] + " " + place.replace(/\d+/g, "");
  const covered = new Set();
  for (const [name, , place] of [...FORM, ...EMPTY]) {
    if (!/^(missing|null)-/.test(name) || !badNames.includes(name)) continue;
    const accepted = accepts(load("evals/features/bad/" + name + ".json"));
    if (accepted) covered.add(general(name, place));
    if (EMPTY.some((row) => row[0] === name)) equal("bad/" + name + ": only the empty value is wrong", accepted, true);
  }
  const placesOf = (value, part, place) => [
    ...(place ? [[place, part]] : []),
    ...(value === null ? [] : part.items ? value.flatMap((item, i) => placesOf(item, part.items, place + "[" + i + "]"))
      : Object.entries(part.properties ?? {}).flatMap(([key, inner]) => placesOf(value[key], inner, place ? place + "." + key : key))),
  ];
  const open = new Map();
  for (const name of FIXTURES)
    for (const [place, part] of placesOf(files[name], schema, "")) {
      const kinds = [...(place.endsWith("]") ? [] : ["missing"]), ...(emptyOf(part) === null ? [] : ["null"])]
        .map((kind) => general(kind, place)).filter((kind) => !covered.has(kind) && !open.has(kind));
      if (kinds.length && accepts(changed(files[name], place, () => null))) for (const kind of kinds) open.set(kind, name + " " + place);
    }
  equal("a bad file for each empty value that a good file can hold", [...open], []);

  // One half of a rule at a time.
  const HALVES = [
    ['(file.state === "ok" || file.state === "old") && broken.length', 'file.state === "old" && broken.length', 'file.state === "ok" && broken.length',
      '((file.state === "ok" && aboutPick) || (file.state === "old" && broken.length))', '((file.state === "ok" && broken.length) || (file.state === "old" && aboutPick))',
      '((file.state === "ok" && !aboutPick && broken.length) || (file.state === "old" && broken.length))',
      '((file.state === "ok" && broken.length) || (file.state === "old" && !aboutPick && broken.length))'],
    ['(!broken.length || aboutPick)', '!broken.length', 'aboutPick'],
    ['file.state === "warning" && !aboutPick', 'file.state === "warning" && !broken.length', 'file.state === "warning" && broken.length && !aboutPick'],
    ['(version === "0.2.0") !== (rules === "")', 'version === "0.2.0" && rules !== ""', 'version !== "0.2.0" && rules === ""'],
    ['!["old", "warning"].includes(file.state)', 'file.state === "ok"', 'file.state === "record"'],
    ['label.label === "pick" && file.policy !== "pick"', 'label.label === "pick" && file.withheld', 'label.label === "pick" && !file.withheld && file.policy !== "pick"'],
    ['label.label === "pick" && label.product === file.pick', 'label.label === "pick"', 'label.product === file.pick'],
    ['const SHOWN = ["pick", "tie"]', 'const SHOWN = ["pick"]', 'const SHOWN = ["tie"]'],
    ['const ALWAYS_WITHHELD = ["failed", "insufficient", "unmatched", "none"]', 'const ALWAYS_WITHHELD = ["insufficient", "unmatched", "none"]',
      'const ALWAYS_WITHHELD = ["failed", "unmatched", "none"]', 'const ALWAYS_WITHHELD = ["failed", "insufficient", "none"]',
      'const ALWAYS_WITHHELD = ["failed", "insufficient", "unmatched"]'],
    ['["tied", "not recommended"].includes(product.label)', 'product.label === "tied"', 'product.label === "not recommended"'],
    ['["product", "maker", "label"]', '["maker", "label"]', '["product", "label"]', '["product", "maker"]'],
    ['product.cells.length !== table.features.length', 'product.cells.length < table.features.length', 'product.cells.length > table.features.length'],
    ['(table.more === "") !== (table.products.length <= 5)', 'table.more !== "" && table.products.length <= 5', 'table.more === "" && table.products.length > 5',
      '(table.more === "") !== (table.products.length <= 5) && table.products.length !== 5', '(table.more === "") !== (table.products.length <= 5) && table.products.length !== 6'],
    ['known ? cell.word !== scale.word(cell.level) : !UNKNOWN_WORDS.includes(cell.word)', 'known && cell.word !== scale.word(cell.level)',
      '!known && !UNKNOWN_WORDS.includes(cell.word)', 'known ? ![SIX_STEPS, THREE_STEPS].some((one) => one.word(cell.level) === cell.word) : !UNKNOWN_WORDS.includes(cell.word)'],
    ['(cell.tag !== "") !== known', 'cell.tag !== "" && !known', 'cell.tag === "" && known'],
    ['cell.level === 5 && strengthOf(cell.tag) === "weak"', ...["paid", "maker", "search"].map((tag) => 'cell.level === 5 && strengthOf(cell.tag) === "weak" && cell.tag !== "' + tag + '"'),
      'scale === SIX_STEPS && cell.level === 5 && strengthOf(cell.tag) === "weak"', 'scale === THREE_STEPS && cell.level === 5 && strengthOf(cell.tag) === "weak"'],
    ['cell.bar !== (known ? scale.bar(cell.level) : null)', 'known && cell.bar !== scale.bar(cell.level)', '!known && cell.bar !== null',
      'known && cell.bar === null ? false : cell.bar !== (known ? scale.bar(cell.level) : null)',
      'known ? ![SIX_STEPS, THREE_STEPS].some((one) => one.bar(cell.level) === cell.bar) : cell.bar !== null'],
    ['cell.strength !== (known ? strengthOf(cell.tag) : "none")', 'known && cell.strength !== strengthOf(cell.tag)', '!known && cell.strength !== "none"',
      'cell.strength === "none" ? false : cell.strength !== (known ? strengthOf(cell.tag) : "none")',
      ...TAGS.map((tag) => 'cell.tag !== "' + tag + '" && cell.strength !== (known ? strengthOf(cell.tag) : "none")')],
    ['cell.text !== text', ...TAGS.map((tag) => 'cell.text !== text && cell.tag !== "' + tag + '"'),
      ...TAG_PAIRS.map(([tag, shown]) => 'cell.text !== text && !(cell.tag === "' + tag + '" && cell.text.endsWith("[' + shown + ']"))'),
      'known && cell.text !== text', '!known && cell.text !== text', 'cell.text.slice(1) !== text.slice(1)',
      'cell.text.split(" [")[0] !== text.split(" [")[0]', 'cell.text.replace(/ .* /, " ") !== text.replace(/ .* /, " ")'],
    ['cell.glyphs !== glyphsOf(cell.bar, cell.strength)', 'known && cell.glyphs !== glyphsOf(cell.bar, cell.strength)', '!known && cell.glyphs !== glyphsOf(cell.bar, cell.strength)',
      'cell.glyphs.length !== 21', 'cell.glyphs.slice(0, 20) !== glyphsOf(cell.bar, cell.strength).slice(0, 20)',
      'cell.glyphs.replace(/▒/g, "█") !== glyphsOf(cell.bar, cell.strength).replace(/▒/g, "█")'],
    ['featureTitle(line.slice(0, at)) === featureTitle(feature)', 'line.slice(0, at).toLowerCase() === feature.toLowerCase()',
      'line.slice(1, at) === feature.slice(1)', 'true'],
    ['if (!behind.startsWith(product + ", ")) return null;', 'product = behind.split(", ")[0];'],
    ['const end = ": " + text + ".";', 'const end = ": " + text + (text.startsWith("?") ? "." : "");'],
    ['if (EXACT.test(path)) return;', 'if (EXACT.test(path) || path === "id") return;', 'if (EXACT.test(path) || path === "table.bar_key") return;'],
    [ID_RULE, 'unclean', 'path === "id" ? null : unclean'],
  ];
  for (const [rule, ...halves] of HALVES) {
    equal("features.mjs has this rule one time: " + rule, source.split(rule).length, 2);
    for (const half of halves)
      equal("a bad file for the half rule: " + half, acceptsOne(await load2(source.replace(rule, () => half)), byRule), true);
  }

  // The other direction: a rule that is too strict must refuse a good file.
  const good = FIXTURES.filter((name) => files[name]).map((name) => ({ name, file: files[name] }));
  for (const [rule, ...stricter] of [
    ['!["old", "warning"].includes(file.state)', 'file.state !== "old"', 'file.state !== "warning"'],
    ['const ALWAYS_WITHHELD = ["failed", ', 'const ALWAYS_WITHHELD = ["removed", "failed", ', 'const ALWAYS_WITHHELD = ["unproven", "failed", '],
    ['const SHOWN = ["pick", "tie"]', 'const SHOWN = ["pick", "tie", "removed"]', 'const SHOWN = ["pick", "tie", "unproven"]'],
    ['["tied", "not recommended"].includes(product.label)', '["tied", "not recommended", "runner-up"].includes(product.label)'],
    ['if (withheld && ', 'if ('],
    ['table.products.length <= 5', 'table.products.length <= 4', 'table.products.length <= 6'],
    ['featureTitle(line.slice(0, at)) === featureTitle(feature)', 'line.slice(0, at) === feature',
      'line.slice(0, at) === feature[0].toLowerCase() + feature.slice(1)',
      '[feature, feature[0].toLowerCase() + feature.slice(1)].includes(line.slice(0, at))',
      'at === feature.length && featureTitle(line.slice(0, at)) === featureTitle(feature)'],
    ['const end = ": " + text + ".";', 'const end = ": " + text + ". ";'],
  ]) for (const one of stricter)
    equal("a good file that refuses the stricter rule: " + one, acceptedBy(await load2(source.replace(rule, () => one)), good).length < good.length, true);
}

// --- The hostile text after cleaning, in every free text field ------------------------------------------------
const valuesAt = (value, path) => {
  const [head, ...rest] = path.split(".");
  const inner = head.replace(/(\[\])+$/, "");
  const found = head.endsWith("[]") ? value[inner] : [value[inner]];
  return rest.length ? found.flatMap((one) => valuesAt(one, rest.join("."))) : found;
};
corpus.bad.forEach((item, i) => {
  const name = "text-" + twoDigits(i);
  const file = files[name];
  if (!file) return;
  const numbered = (raw) => new RegExp("^" + fileText(raw).replace(/[\\^$.*+?()[\]{}|]/g, "\\$&") + " [1-9]$", "u");
  for (const product of file.table.products)
    for (const cell of product.cells.filter((one) => one.level === null))
      equal(name + ": nothing stands after " + cell.text, featureTitle(cell.behind.slice(product.product.length + 2)), cell.feature + ": " + cell.text + ".");
  for (const path of freeText) {
    // The line of an answer that is not known ends after its text, so the case stands only in the names there.
    const values = path.endsWith(".behind")
      ? cellsOf(file).filter((cell) => cell.level !== null).map((cell) => cell.behind) : valuesAt(file, path);
    equal(name + ": " + path + " is there", values.length > 0 && values.every((v) => typeof v === "string"), true);
    // The name of a feature has a limit of 28 characters in the record.
    const isFeature = path === "table.features[].name" || path.endsWith("cells[].feature");
    const wanted = numbered(isFeature ? featureTitle(fileText(item.short ?? item.text)) : item.text);
    for (const value of values) {
      // "behind" begins with product, feature and text; the case stands after them.
      const own = path.endsWith(".behind") ? value.slice(-fileText(item.text).length - 2) : value;
      equal(name + ": " + path + " holds the case", wanted.test(own), true);
      if (isFeature) equal(name + ": " + path + " fits the limit", [...value].length <= 28, true);
    }
  }
});

// --- Faults that need no file ------------------------------------------------------------------------------------
for (const junk of [null, undefined, 5, "text", [], {}, { check: null }, { ...files.tie, table: [] }, { ...files.tie, labels: [null] }])
  equal("junk gives a fault: " + JSON.stringify(junk)?.slice(0, 30), featuresViolations(junk).length > 0, true);

for (const [name, base, place, change, named] of [
  ["a level that is not whole", "tie", CELL + ".level", () => 2.5, CELL + ".level"],
  ["a null level is not the text null", "tie", CELL + ".level", () => "5", CELL + ".level"],
  ["a letter that is not NFC", "tie", "need", () => "Cafe\u0301", "need"],
  ["a tie that is withheld", "tie", "withheld", () => true, "withheld"],
  ["no single pick, and nothing shows", "recalled-pick", "policy", () => "none", ""],
]) {
  const faults = places(featuresViolations(changed(files[base], place, change)));
  // An empty place: this change alone gives a file that is allowed.
  equal(name, named === "" ? faults : faults.includes(named), named === "" ? [] : true);
}
// The id has the same rule as in the store and in the viewer.
{
  const cases = load("evals/id-cases.json");
  for (const id of cases.good) equal("id " + JSON.stringify(id), featuresViolations({ ...files.tie, id }), []);
  for (const id of [...cases.bad, ...cases.bad_in_node]) equal("id " + JSON.stringify(id) + " is refused", places(featuresViolations({ ...files.tie, id })), ["id"]);
}
// A value of the wrong type gives a fault at its place, also if it is too deep to be written as text.
{
  const deep = JSON.parse("[".repeat(8000) + "]".repeat(8000));
  for (const [name, , place] of FORM.filter(([name]) => name.startsWith("null-"))) {
    let faults;
    try { faults = places(featuresViolations(changed(files[BASE], place, () => null)).slice(0, 1)); } catch (error) { faults = String(error); }
    const file = copy(files[BASE]);
    const way = steps(place);
    const last = way.pop();
    way.reduce((value, step) => value[step], file)[last] = deep;
    let deepFaults;
    try { deepFaults = featuresViolations(file); } catch (error) { deepFaults = ["throws " + error.message]; }
    equal(name + ": 8000 lists in one another", deepFaults.length > 0 && deepFaults.every((fault) => fault.startsWith(place)), true);
    equal(name + ": the message is short", deepFaults.every((fault) => fault.length < 600), true);
    equal(name + ": names the place", faults, [place]);
  }
  let whole;
  try { whole = featuresViolations(deep); } catch (error) { whole = String(error); }
  equal("a file that is only lists", whole, ["file: must be object"]);
}

// The one function that writes the name of a feature where it stands by itself.
for (const [name, want] of [
  ["noise cancelling", "Noise cancelling"], ["wi-fi range", "Wi-fi range"], ["écran mat", "Écran mat"], ["звук", "Звук"],
  ["iPhone controls", "iPhone controls"], ["pH of the water", "pH of the water"], ["LDAC", "LDAC"], ["Quiet", "Quiet"],
  ["i\u0307nce kulp", "\u0130nce kulp"], ["ince kulp", "Ince kulp"], ["5 hours", "5 hours"], ["静音", "静音"], ["ßa", "ßa"], ["", ""],
]) {
  equal("featureTitle: " + name, featureTitle(name), want);
  equal("featureTitle: two times, " + name, featureTitle(want), want);
}

// A message shows a value from the file: clean, short, and never with one half of a character.
for (const [name, value, want] of [
  ["an emoji of three parts at the end", "a".repeat(38) + "\u{1f469}\u200d\u{1f680}b", "a".repeat(38)],
  ["a letter with its vowel sign", "a".repeat(39) + "\u0915\u0940", "a".repeat(39)],
  ["a text that fits", "\u{1f469}\u200d\u{1f680}", "\u{1f469}\u200d\u{1f680}"],
  ["a control code", "a\u001b[8mb", "a[8mb"],
]) {
  const [fault] = featuresViolations({ ...files.tie, state: value });
  equal("a value in a message: " + name, fault.startsWith("state: " + JSON.stringify(want) + " is not one of "), true);
}

if (failures.length)
  throw new Error("features-form: " + failures.length + " of " + checks + " checks failed\n  - " + failures.slice(0, 60).join("\n  - "));
console.log("OK — features-form: " + checks + " checks passed.");
