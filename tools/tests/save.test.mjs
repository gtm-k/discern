// What a save writes for one run: the features file, the comparison, the signs in the list, the checks file, the order of the
// steps with a fault at each of them, and what reindex makes again. store.test.mjs tests what a save and reindex may replace.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { fileText, mdText } from "../clean.mjs";
import { chartOf } from "../chart.mjs";
import { buildComparison, ComparisonUnavailable } from "../compare.mjs";
import { featuresFile, featuresViolations } from "../features.mjs";
import { linesOf, RULES, RUNNING, versionOf } from "../lines.mjs";
import { reportText } from "../render.mjs";
import { evaluate, resultNotTested } from "../rules.mjs";
import { RECALL_SITES } from "../sites.mjs";
import { disk, main, rebuildIndex, recordRun } from "../store.mjs";

const root = new URL("../../", import.meta.url);
const load = (path) => JSON.parse(readFileSync(new URL(path, root), "utf8"));
const CASES = new Map(load("evals/check-cases.json").cases.map((one) => [one.name, one]));
const PLAIN = "third-product-recalled"; // breaks no rule: Alder Quiet 5 is the pick, Birch Hush the runner-up
/** The record of a case, after a change. */
function recordOf(name, change = () => {}) {
  const rec = structuredClone(CASES.get(name).record);
  change(rec);
  return rec;
}

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const validateFeatures = ajv.compile(load("schemas/store-features.schema.json"));
const validateCompare = ajv.compile(load("schemas/store-compare.schema.json"));
const validateOldIndex = ajv.compile(load("evals/compat/0.2.0/store-index.schema.json")), validateOldCompare = ajv.compile(load("evals/compat/0.2.0/store-compare.schema.json"));
const evaluated = (rec, version = "0.3.0") => evaluate(rec, { version });

// --- The features file ------------------------------------------------------------------------------------------------------------

const FILES = { report: "a".repeat(64), compare: "b".repeat(64) };
const fileOf = (rec, ctx, rules) => featuresFile(ctx.result, linesOf(rec, ctx.result, ctx), chartOf(ctx.result), { id: ctx.id, rules, files: FILES });
/** The features file and the report of a record, made from one result. */
function madeOf(rec, { version = "0.3.0", switches, result, ...more } = {}) {
  const ctx = { version, id: "run-1", saved: true, result: result ?? evaluate(rec, { version: versionOf(version), switches }), ...more };
  return { file: fileOf(rec, ctx, "1a2b3c4d"), report: reportText(rec, ctx) };
}
function assertValid(file, name) {
  assert.deepEqual(featuresViolations(file), [], name);
  assert.ok(validateFeatures(file), name + ": " + JSON.stringify(validateFeatures.errors));
}
/** The report holds mdText of exactly the texts of the features file. */
function assertSameText({ file, report }, name) {
  const parts = report.split("\n\n");
  assert.ok(parts[0].startsWith("**" + mdText(file.check.line) + "** "), name);
  assert.ok((parts[1] + " ").startsWith("**" + mdText(file.heading) + ".** "), name);
  const isTested = file.labels.length > 0;
  const lists = [isTested ? file.check.broken.map((one, i) => i + 1 + ". " + mdText(one.text)) : [], file.facts.map((one) => "- " + mdText(one))].filter((list) => list.length);
  lists.forEach((list, i) => assert.equal(parts[2 + i], list.join("\n"), name));
  if (file.price !== null && ["pick", "tie"].includes(file.policy)) assert.ok(parts[1].includes(mdText(file.price)), name);
}

test("the features file of each case is valid, and the report has the same opening text", () => {
  assert.ok(CASES.size > 90);
  for (const [name, { version, record }] of CASES) {
    const switches = [undefined, { WITHHOLD_WHEN_UNSAFE: false }, { LEVEL_STEPS: 3 }];
    for (const one of version === "0.3.0" ? switches : [undefined]) {
      const made = madeOf(record, { version, switches: one });
      assertValid(made.file, name);
      assertSameText(made, name);
    }
  }
  const failed = madeOf(CASES.get(PLAIN).record, { result: resultNotTested(["Recall: look at www.agency.example.", "Removed for a recall: x"]) });
  assertValid(failed.file, "not tested");
  assertSameText(failed, "not tested");
});

test("an address with www. is a code span in the report and plain in the features file", () => {
  const COUNTRY = { EU: "DE" };
  for (const [key, { text }] of Object.entries(RECALL_SITES)) {
    const { file, report } = madeOf(recordOf(PLAIN, (rec) => { rec.framed_requirements.country = COUNTRY[key] ?? key; }));
    const line = "Recall: Discern does not check this. Look yourself before you buy: ";
    assert.equal(file.facts[0], line + text);
    const inReport = report.split("\n").find((one) => one.startsWith("- Recall: "));
    assert.equal(inReport, "- " + line + text.replace(/www\.[^ ]*[^ .]/g, (address) => "`" + address + "`"), key);
    assert.equal(/`/.test(inReport), text.includes("www."), key);
  }
});

test("the features file holds the values of the view", () => {
  const { file } = madeOf(recordOf(PLAIN, (rec) => { rec.candidates[0].recurrence_over_clusters = 9; rec.framed_requirements.need = "! Quiet"; }), { no_comparison: "a product has no name" });
  const { table, facts, labels, ...rest } = file;
  assert.deepEqual(rest, {
    format: 1, id: "run-1", need: '"! Quiet"', state: "ok", files: FILES,
    check: { version: "0.3.0", rules: "1a2b3c4d", line: "Check: no broken rule.", broken: [] },
    outcome: { code: "RECOMMEND", words: "Recommended" }, policy: "pick", withheld: false, pick: "Alder Quiet 5", confidence: 0.7,
    heading: "Pick: Alder Quiet 5 by Alder", sources: { shown: 2, opened: 2, stated: 9, paid: 0, maker: 0 }, price: "298 USD at ShopQ (verify at checkout)",
    removed: [{ product: "Cedar Calm", text: "Removed for a recall. Page: https://recalls.example/notice-1", confirmed: null }],
    note: "There is no comparison file: a product has no name.",
  });
  assert.deepEqual(labels.map(({ key, product, label }) => [key, product, label]), [["p1", "Alder Quiet 5", "pick"], ["p2", "Birch Hush", "runner-up"], ["p3", "Cedar Calm", ""]]);
  assert.deepEqual(table.products.map(({ key }) => key), ["p1", "p2"]);
  // Without a chart its reason stands first. A run without a mark of the rules has eight zeros, and one of 0.2.0 has none.
  const light = madeOf(recordOf("light-pick-not-in-the-shortlist"), { no_comparison: "a product has no name" }).file;
  assert.deepEqual([light.table, light.note], [null, "Quick look: no product was torn down, so there is no comparison chart. There is no comparison file: a product has no name."]);
  const markOf = (version, rules) => fileOf(recordOf(PLAIN), { version, id: "run-1", saved: true, result: evaluate(recordOf(PLAIN), { version }) }, rules).check;
  assert.deepEqual([markOf("0.3.0").rules, markOf("0.2.0").rules, markOf("0.2.0").version], ["00000000", "", "0.2.0"]);
});

test("in a tie the features file has the sources of the first finalist", () => {
  const statedOf = (...numbers) => madeOf(recordOf("tie-of-two", (rec) => { numbers.forEach((n, i) => { rec.candidates[i].recurrence_over_clusters = n; }); })).file.sources;
  assert.deepEqual([statedOf(2, 9), statedOf(9, 2)].map(({ shown, stated }) => [shown, stated]), [[2, 2], [2, 9]]);
});

test("the features file of a record that could not be tested holds only its recalls", () => {
  const { file } = madeOf(recordOf("pick-recalled"), { result: resultNotTested(["Recall: x", "Removed: y"]), no_comparison: null });
  assert.deepEqual(file, {
    format: 1, id: "run-1", need: "Quiet headphones for the train", state: "warning", files: FILES,
    check: { version: "0.3.0", rules: "1a2b3c4d", line: "WARNING: Discern could not test this record.", broken: [{ part: "check.failed", about: "pick", text: "Discern could not test this record." }] },
    outcome: { code: "RECOMMEND", words: "Not tested" }, policy: "failed", withheld: true, pick: null, confidence: null, heading: "Not tested: Alder Quiet 5 by Alder",
    labels: [], facts: ["Recall: x", "Removed: y"], sources: null, price: null, table: null, removed: [], note: "Discern could not test this record.",
  });
});

test("a withheld state shows no label of a pick, no price and no finding of a finalist", () => {
  const FINDING = "Lasted 30 hours. 199 USD at ShopQ.";
  // Every offer has another amount and another shop, so only the finding holds these.
  const reveal = (rec) => {
    for (const one of rec.shortlist[0].fundamentals_card.fundamentals) one.finding = FINDING;
    rec.offers.forEach((one, i) => { Object.assign(one, { merchant: "Shop" + "XYZ"[i], price: 280 + i }); });
  };
  const withheld = ["pick-recalled", "safety-no-test", "not-enough-evidence-with-a-pick", "tie-with-one-unproven-product", "removed-pick-and-a-rival-with-better-features"];
  for (const name of withheld) {
    const { file } = madeOf(recordOf(name, reveal));
    assert.ok(file.withheld, name);
    assertValid(file, name);
    assert.ok(!/199|ShopQ/i.test(JSON.stringify(file)), name);
    assert.deepEqual([file.price, file.pick, file.labels.some((one) => one.label === "pick")], [null, null, false], name);
    assert.ok(!file.heading.startsWith("Pick:"));
    for (const one of file.table?.products ?? []) if (one.label === "tied" || one.label === "not recommended") assert.equal(one.price, "withheld", name);
  }
  // A better rival is named in the broken rule, and in no sentence that compares it.
  const { file } = madeOf(recordOf("removed-pick-and-a-rival-with-better-features"));
  assert.ok(file.check.broken.some((one) => one.part === "order.features" && one.text.startsWith('"Birch Hush" is better than')));
  assert.ok(!file.facts.some((one) => /is better|higher score/.test(one)) && !JSON.stringify(file.table?.against ?? []).includes("Alder"));
  // In state pick the finding shows. So the test above looks for something that is there.
  assert.ok(JSON.stringify(madeOf(recordOf(PLAIN, reveal)).file).includes("199 USD at ShopQ"));
});

test("with three steps the table has their three words", () => {
  const { file } = madeOf(recordOf(PLAIN, (rec) => { rec.shortlist[0].fundamentals_card.fundamentals[2].level = 1; }), { switches: { LEVEL_STEPS: 3 } });
  assertValid(file);
  assert.deepEqual([...new Set(file.table.products.flatMap((one) => one.cells.map((cell) => cell.word)))].sort(), ["above", "below", "meets"]);
});

test("names that a page made draw no bar and turn no direction in the features file", () => {
  for (const { text } of load("evals/hostile-text.json").bad) {
    const { file } = madeOf(recordOf(PLAIN, (rec) => {
      rec.candidates[0].product = rec.shortlist[0].product = rec.pick.product = rec.offers[0].product = text;
      rec.candidates[1].maker = rec.shortlist[1].maker = rec.runners_up[0].maker = rec.offers[1].maker = text;
      rec.framed_requirements.need = rec.offers[0].merchant = text;
    }));
    assertValid(file, text);
  }
});

// --- The comparison ---------------------------------------------------------------------------------------------------------------

const compared = (rec, version) => buildComparison(evaluated(rec, version));
const statuses = ({ items }) => Object.fromEntries(items.map((one) => [one.product, one.status]));
const NOTICE = "https://recalls.example/notice-2";

test("the comparison shows the values of the view and not the typed ones", () => {
  // Birch Hush: one real page and one paid claim that is typed 0.99. The agent stated nine sources.
  const rec = recordOf(PLAIN, (one) => {
    const birch = one.candidates[1];
    birch.recurrence_over_clusters = 9;
    birch.evidence = birch.evidence.slice(0, 1);
    const paid = structuredClone(birch.evidence[0]);
    Object.assign(paid, { source_cluster_id: "paid", affiliate_or_sponsored_flag: true, claim_confidence: 0.99 });
    Object.assign(paid.provenance, { url: "https://paid-blog.example/x", owner: "Paid Blog" });
    birch.evidence[0].claim_confidence = 0.6;
    birch.evidence.push(paid);
    one.search_universe.sources_hit.push(paid.provenance.url);
  });
  const { scores } = compared(rec).items.find((one) => one.product === "Birch Hush");
  const shown = evaluated(rec).view.products[1].evidence.map((one) => one.confidence.shown);
  assert.equal(scores.consensus_raw, 1);
  assert.equal(scores.evidence, (shown[0] + shown[1]) / 2);
  assert.ok(shown[1] < 0.99);
});

test("a removed product has the reason of the view, and no amount and no shop", () => {
  const rec = recordOf(PLAIN, (one) => {
    one.framed_requirements.dealbreakers = ["no wool"];
    one.candidates[0].filter_results.push({ kind: "recall", result: "breaks", detail: "Recalled; ShopQ still sells it for 199 USD", source_url: NOTICE });
    one.shortlist[0].counterevidence = [{ kind: "dealbreaker", detail: "Recalled; ShopQ still sells it for 199 USD", source: NOTICE }];
  });
  const file = compared(rec);
  const item = file.items.find((one) => one.product === "Alder Quiet 5");
  assert.deepEqual([item.status, item.disqualified_reason, item.dealbreaker_rule], ["disqualified", "Removed for a recall. Page: " + NOTICE, null]);
  assert.ok(!/199|ShopQ/.test(JSON.stringify(file)));
});

test("a removed product names the limit that it breaks, and only an old entry finds one by its words", () => {
  const itemOf = (change) => compared(recordOf(PLAIN, (rec) => { rec.framed_requirements.dealbreakers = ["no wool", "no wired plug"]; change(rec); })).items.find((one) => one.product === "Birch Hush");
  const breaks = (entry) => (rec) => rec.candidates[1].filter_results.push({ kind: "dealbreaker", result: "breaks", detail: "It has a wired plug.", ...entry });
  assert.deepEqual([itemOf(breaks({ rule: "No Wool" })).dealbreaker_rule, itemOf(breaks({ kind: "must_have", rule: "folds small" })).dealbreaker_rule], ["no wool", "folds small"]);
  assert.equal(itemOf(breaks({ rule: "no plug" })).dealbreaker_rule, null, "the entry fits no limit");
  const old = (detail) => itemOf((rec) => { rec.shortlist[1].counterevidence = [{ kind: "dealbreaker", detail }]; });
  assert.deepEqual([old("It has a wired plug.").dealbreaker_rule, old("It is ugly.").dealbreaker_rule], ["no wired plug", null]);
  assert.equal(old("It has a wired plug.").disqualified_reason, 'Breaks a hard limit: "It has a wired plug.". No page named. Not confirmed.');
});

test("the limit that a removed product names is that of the entry that counts, and it fits the reason", () => {
  const PAGE_OF_LAB = "https://lab-two.example/birch-hush", OTHER_PAGE = PAGE_OF_LAB + "-pro"; // only the first one was opened
  const plug = { kind: "dealbreaker", detail: "It has a wired plug." }, wool = { kind: "dealbreaker", detail: "The band is made of wool." };
  const breaks = (rule, source_url) => ({ kind: "dealbreaker", result: "breaks", rule, detail: "Seen.", source_url });
  const cases = [
    // The entries of the older kind alone: the first one that a page confirms counts, or else the first one.
    [[], [plug, { ...wool, source: PAGE_OF_LAB }], "no wool", "made of wool"],
    [[], [{ ...plug, source: OTHER_PAGE }, { ...wool, source: PAGE_OF_LAB + " (Lab Two)" }], "no wool", "made of wool"],
    [[], [{ ...plug, source: PAGE_OF_LAB }, { ...wool, source: PAGE_OF_LAB }], "no wired plug", "a wired plug"],
    [[], [{ ...plug, source: OTHER_PAGE }, wool], "no wired plug", "a wired plug"],
    // Signs behind the address do not belong to it.
    ...[".", ", table 2", ": the label", ");"].flatMap((signs) => [
      [[], [{ ...plug, source: OTHER_PAGE }, { ...wool, source: PAGE_OF_LAB + signs }], "no wool", "made of wool"],
      [[breaks("no plug", PAGE_OF_LAB + signs)], [], null, '"no plug"'],
    ]),
    // Beside a limit entry, that has no page or one that was not opened.
    [[breaks("no wool", OTHER_PAGE)], [{ ...wool, source: PAGE_OF_LAB }], "no wool", "made of wool"],
    [[breaks("no plug")], [{ ...wool, source: PAGE_OF_LAB }], "no wool", "made of wool"],
    [[breaks("no wired plug")], [wool], "no wired plug", 'the dealbreaker "no wired plug"'],
    // The entry that counts fits no limit, or it is a recall.
    [[breaks("no plug")], [wool], null, '"no plug"'],
    [[breaks("no plug", PAGE_OF_LAB)], [{ ...wool, source: PAGE_OF_LAB }], null, '"no plug"'],
    [[{ ...breaks("no plug", NOTICE), kind: "recall" }], [{ ...wool, source: PAGE_OF_LAB }], null, "for a recall"],
    [[], [{ ...wool, source: PAGE_OF_LAB }, { kind: "recall", detail: "Fire risk." }], null, "for a recall"],
  ];
  for (const [results, against, rule, reason] of cases) {
    const rec = recordOf(PLAIN, (one) => {
      one.framed_requirements.dealbreakers = ["no wool", "no wired plug"];
      one.candidates[1].filter_results.push(...results);
      one.shortlist[1].counterevidence = against;
    });
    const item = compared(rec).items.find((one) => one.product === "Birch Hush");
    assert.equal(item.dealbreaker_rule, rule, JSON.stringify([results, against]));
    assert.ok(item.disqualified_reason.includes(reason), item.disqualified_reason);
  }
});

test("only the state pick has a pick, and each other finalist that is not removed is eligible", () => {
  const of = (name, change) => statuses(compared(recordOf(name, change)));
  assert.deepEqual(of(PLAIN), { "Alder Quiet 5": "pick", "Birch Hush": "runner_up", "Cedar Calm": "disqualified" });
  assert.equal(of("pick-recalled")["Alder Quiet 5"], "disqualified");
  for (const name of ["safety-no-test", "not-enough-evidence-with-a-pick"]) {
    assert.equal(of(name)["Alder Quiet 5"], "eligible", name);
    assert.ok(!Object.values(of(name)).includes("pick"), name);
  }
  assert.deepEqual(Object.values(of("tie-of-two")).slice(0, 2), ["eligible", "eligible"]);
  // A light run needs no shortlist. The finalist is eligible, and the others are not in the shortlist.
  const noShortlist = of("safety-no-test", (rec) => { rec.shortlist = []; });
  assert.deepEqual([noShortlist["Alder Quiet 5"], noShortlist["Birch Hush"]], ["eligible", "runner_up"]);
});

test("a finalist without a pick is eligible, also if it is a runner-up too", () => {
  const withRunnerUps = (rec) => { rec.runners_up = rec.shortlist.map(({ product, maker }) => ({ product, maker })); };
  const of = (name) => statuses(compared(recordOf(name, withRunnerUps)));
  for (const name of ["safety-no-test", "not-enough-evidence-with-a-pick"]) assert.deepEqual([of(name)["Alder Quiet 5"], of(name)["Birch Hush"]], ["eligible", "runner_up"], name);
  assert.deepEqual([of("tie-of-two")["Alder Quiet 5"], of("tie-of-two")["Birch Hush"]], ["eligible", "eligible"]);
  assert.equal(of(PLAIN)["Alder Quiet 5"], "pick");
});

test("the radar compares the pick with the best product that was not removed", () => {
  const rivalOf = (change) => compared(recordOf(PLAIN, change)).radar_default.series;
  assert.deepEqual(rivalOf(), ["Alder Quiet 5", "Birch Hush"]);
  const cedarScore = (value) => (rec) => { rec.shortlist[2].fundamentals_card.fundamentals_score = value; };
  assert.deepEqual(rivalOf(cedarScore(0.99)), ["Alder Quiet 5", "Birch Hush"], "Cedar Calm has a recall");
  // Without the recall Cedar Calm is the better rival, although the runner-up stands before it in the file.
  const withoutRecall = (value) => (rec) => { cedarScore(value)(rec); rec.candidates[2].filter_results.pop(); };
  assert.deepEqual([rivalOf(withoutRecall(0.75)), rivalOf(withoutRecall(0.65))], [["Alder Quiet 5", "Cedar Calm"], ["Alder Quiet 5", "Birch Hush"]]);
  assert.deepEqual(rivalOf((rec) => { rec.shortlist.length = 1; }), ["Alder Quiet 5"], "nobody else has a score");
});

test("one row stands for each product of the view, also if the record names it two times", () => {
  const rec = recordOf(PLAIN, (one) => { one.shortlist.push(structuredClone(one.shortlist[0])); one.candidates.push(structuredClone(one.candidates[1])); });
  const { items, counts } = compared(rec);
  assert.deepEqual([items.map((one) => one.product), counts], [["Alder Quiet 5", "Birch Hush", "Cedar Calm"], { considered: 3, eligible: 2, removed: 1 }]);
});

test("the comparison starts its need with the sign of the run", () => {
  const needs = ["pick-recalled", "runner-up-recalled", PLAIN].map((name) => compared(recordOf(name)).need[0]);
  assert.deepEqual(needs, ["!", "*", "Q"]);
  assert.equal(compared(recordOf("old-run"), "0.2.0").need.slice(0, 2), "? ");
  assert.equal(compared(recordOf(PLAIN, (rec) => { rec.framed_requirements.need = "! Quiet"; })).need, '"! Quiet"');
});

test("names that cannot be joined give no comparison, with the first reason that fits", () => {
  const reasonOf = (name, change) => {
    try { compared(recordOf(name, change)); return null; } catch (e) { assert.ok(e instanceof ComparisonUnavailable, e.stack); return e.message; }
  };
  const TWO = 'more than one product has the name "Alder Quiet 5"';
  const sameName = (rec) => Object.assign(rec.candidates[2], { product: "Alder Quiet 5" });
  assert.equal(reasonOf(PLAIN, sameName), TWO);
  assert.equal(reasonOf(PLAIN, (rec) => { sameName(rec); rec.candidates[1].product = "\u200b"; }), TWO);
  assert.equal(reasonOf(PLAIN, (rec) => { rec.candidates[2].product = "\u200b"; }), "a product has no name");
  assert.equal(reasonOf("pick-fits-no-candidate"), 'the pick "Fir Two" does not fit one product of this run');
  assert.equal(reasonOf("runner-up-fits-no-candidate"), 'the runner-up "Fir Two" does not fit one product of this run');
  assert.equal(reasonOf("shortlist-entry-fits-no-candidate"), 'the shortlist entry "Fir Two" does not fit one product of this run');
  // All three at one time: the pick stands first, then the runner-up.
  const ghost = (list) => (rec) => { for (const key of list) (key === "pick" ? rec.pick : rec[key][0]).product = "Ghost " + key; };
  assert.match(reasonOf(PLAIN, ghost(["shortlist", "runners_up", "pick"])), /^the pick "Ghost pick" /);
  assert.match(reasonOf(PLAIN, ghost(["shortlist", "runners_up"])), /^the runner-up "Ghost runners_up" /);
});

test("the comparison of each case fits its frozen schema and holds no text that turns the direction", () => {
  let built = 0;
  for (const [name, { version, record }] of CASES) {
    let file;
    try { file = compared(record, version); } catch (e) { assert.ok(e instanceof ComparisonUnavailable, name + e.stack); continue; }
    built++;
    assert.ok(validateCompare({ ...file, id: "run-1" }), name + JSON.stringify(validateCompare.errors));
  }
  assert.ok(built > 80, String(built));
  // The text is the name of the pick, a maker, the need, a limit, and the reason of two removals. Behind a name it leaves one that people see.
  const BAD = /[█▒░│\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]|··/u;
  for (const { text } of load("evals/hostile-text.json").bad) {
    const name = "Alder " + text;
    const file = compared(recordOf(PLAIN, (rec) => {
      rec.candidates[0].product = rec.shortlist[0].product = rec.pick.product = name;
      rec.candidates[1].maker = rec.shortlist[1].maker = rec.runners_up[0].maker = text;
      rec.framed_requirements.need = text;
      rec.framed_requirements.dealbreakers = [text, "no wool"];
      rec.shortlist[1].counterevidence = [{ kind: "dealbreaker", detail: text }];
      rec.candidates[2].filter_results = [{ kind: "dealbreaker", rule: text, result: "breaks", detail: text }];
    }));
    assert.equal(file.items.length, 3);
    const texts = [];
    JSON.stringify(file, (_, value) => { if (typeof value === "string") texts.push(value); return value; });
    for (const one of texts) assert.ok(one === fileText(one) && !BAD.test(one), JSON.stringify([text, one]));
  }
  const nameless = recordOf(PLAIN, (rec) => { rec.candidates[0].product = rec.shortlist[0].product = rec.pick.product = "\u202e"; });
  assert.throws(() => compared(nameless), (e) => e instanceof ComparisonUnavailable && e.message === "a product has no name");
});

// --- The store --------------------------------------------------------------------------------------------------------------------

const base = realpathSync(mkdtempSync(join(tmpdir(), "discern-save-")));
after(() => rmSync(base, { recursive: true, force: true }));
let stores = 0;
const newStore = () => { const dir = join(base, "store-" + stores++); mkdirSync(join(dir, "runs"), { recursive: true }); return dir; };
const NOW = "2026-12-24T10:00:00.250Z", ID = "20261224T100000Z-train";
const inRuns = (dir, name) => join(dir, "runs", name);
const text = (path) => readFileSync(path, "utf8");
const json = (path) => JSON.parse(text(path));
const rowsOf = (dir) => json(join(dir, "index.json"));
const save = (dir, rec, options) => recordRun(rec, { storeDir: dir, now: NOW, id: ID, ...options });
const reindex = (dir, options) => rebuildIndex({ storeDir: dir, ...options });
const outputOf = (dir, end, id = ID) => inRuns(dir, id + end);
const REPORT = ".md", COMPARISON = ".compare.json", FEATURES = ".features.compare.json", PAGE = ".html";
import { pageHtml as visualPage } from "../page.mjs";
/** A page that a test gives. It shows line 1, so that an old one can be seen. */
const pageHtml = (file) => "<p>" + file.check.line + "</p>\n";
const WITH_PAGE = { pageHtml };
const fail = (code) => { throw Object.assign(new Error(code), { code }); };
const REINDEX = (dir) => "Run: node tools/store.mjs reindex --store \"" + dir.replaceAll("\\", "/") + "\"";

/** The files of a run belong together: the hashes, the values of the row, and the page if there is one. A 0.2 viewer can read them. */
function assertFits(dir, id = ID) {
  const file = json(outputOf(dir, FEATURES, id)), [row, ...more] = rowsOf(dir).filter((one) => one.id === id);
  assert.deepEqual(featuresViolations(file), []);
  assert.deepEqual(more, []);
  const hashOf = (end) => createHash("sha256").update(readFileSync(outputOf(dir, end, id))).digest("hex");
  assert.equal(file.files.report, hashOf(REPORT));
  assert.equal(file.files.compare, row.compare ? hashOf(COMPARISON) : null);
  assert.deepEqual([row.need, row.pick, row.confidence_overall], [{ ok: "", warning: "! ", record: "* ", old: "? " }[file.state] + file.need, file.pick, file.confidence]);
  if (row.compare) assert.equal(json(join(dir, row.compare)).need, row.need);
  assert.ok(validateFeatures(file) && validateOldIndex(rowsOf(dir)) && (!row.compare || validateOldCompare(json(join(dir, row.compare)))));
  if (existsSync(outputOf(dir, PAGE, id))) assert.ok([pageHtml(file), visualPage(file)].includes(text(outputOf(dir, PAGE, id))));
  return { file, row, report: text(outputOf(dir, REPORT, id)) };
}
/** Changes the run file, as a person can do it. */
function changeRun(dir, change, id = ID) {
  const rec = json(outputOf(dir, ".json", id));
  change(rec);
  writeFileSync(outputOf(dir, ".json", id), JSON.stringify(rec));
}
const overLimit = (rec) => { rec.framed_requirements.budget.max = 250; };

test("a save writes the checks file, the outputs, the run file, the list and the page in this order", () => {
  const dir = newStore(), written = [];
  const rename = (from, to) => { written.push(to.slice(dir.length + 1).replaceAll("\\", "/").replace(ID, "<id>")); renameSync(from, to); };
  let drafts = 0;
  const { id, messages, faults } = save(dir, recordOf(PLAIN), { rename, ...WITH_PAGE, removeDraft: () => { drafts++; assert.equal(written.length, 7); } });
  assert.deepEqual([id, messages, faults, drafts], [ID, [], [], 1]);
  assert.deepEqual(written, [
    "runs/checks/<id>.json", "runs/<id>.md", "runs/<id>.compare.json", "runs/<id>.features.compare.json", "runs/<id>.json", "index.json", "runs/<id>.html",
  ]);
  const { file, row, report } = assertFits(dir);
  assert.deepEqual([row.pick, row.need, file.check.rules, file.check.version], ["Alder Quiet 5", "Quiet headphones for the train", RULES, RUNNING]);
  assert.equal(report.split("\n")[0], "**Check: no broken rule.** Run " + ID + ", saved by Discern " + RUNNING + ". The check does not prove that a claim is true.");
  assert.deepEqual(json(outputOf(dir, ".json")).recorded, { at: NOW, discern_version: RUNNING, rules: RULES });
  assert.deepEqual(json(inRuns(dir, "checks/" + ID + ".json")), {
    format: 1, id: ID, started: null, checks: null, first_broken: [], changes: [], earlier: [], returns: [],
    delivered: { discern_version: RUNNING, rules: RULES, state: "ok", broken: [], sources: 2, confidence: 0.7, price: "298 USD at ShopQ (verify at checkout)", policy: "pick" },
  });
  // Reindex uses the same function, so it finds nothing to change but the page, which it always makes again.
  const files = () => [REPORT, COMPARISON, FEATURES, ".json"].map((end) => text(outputOf(dir, end)));
  const before = files(), again = reindex(dir, WITH_PAGE);
  assert.deepEqual([again.count, again.problems, again.messages, again.changes, files()], [1, [], [], [], before]);
  assert.ok(!report.includes("The agent ran"), "nobody counted a check");
});

// Each step with the files that it writes. The last one is a stub: a later part of the program gives it.
const STEPS = [["checks/" + ID + ".json"], [ID + REPORT, ID + COMPARISON, ID + FEATURES], [ID + ".json"], ["../index.json"], [ID + PAGE], ["the draft"]];
test("a fault before and after each step of a save has its text, and a second save or reindex completes it", () => {
  for (const [i, names] of STEPS.entries()) for (const name of names) for (const when of ["before", "after"]) {
    const at = "step " + (i + 1) + ", " + when + " " + name, ran = [];
    const stopAt = (target, action) => { if (target && when === "before") fail("EIO"); action(); if (target) fail("EIO"); };
    const options = (dir, faulty) => ({
      ...WITH_PAGE, rename: (from, to) => stopAt(faulty && to === inRuns(dir, name), () => { renameSync(from, to); ran.push(to); }),
      removeDraft: () => { ran.push("draft"); if (faulty && name === "the draft") throw Object.assign(new Error("x"), { code: "EBUSY", folder: "somewhere/lamp" }); },
    });
    const start = () => {
      const dir = newStore();
      let result, error;
      try { result = save(dir, recordOf(PLAIN), options(dir, true)); } catch (e) { error = e.message; }
      return { dir, result, error };
    };
    const { dir, result, error } = start();
    if (i < 3) assert.equal(error, "Not saved: the folder cannot be written (EIO).", at);
    else {
      const line = [
        "Saved. The list of runs was not updated (EIO). " + REINDEX(dir), "Saved. The visual page could not be made (EIO). " + REINDEX(dir),
        "Saved. The draft folder could not be deleted: " + join("somewhere/lamp").replaceAll("\\", "/") + " (EBUSY).",
      ][i - 3];
      assert.deepEqual([result.id, result.messages], [ID, [line]], at);
      assert.equal(ran.at(-1), "draft", at + ": the later steps still run");
      assert.equal(ran.includes(outputOf(dir, PAGE)), !(i === 4 && when === "before"), at);
    }

    // Reindex: no run before the run file is there, and then each file is named. Else one run.
    const other = start().dir, left = readdirSync(join(other, "runs"), { recursive: true }).map((one) => one.replaceAll("\\", "/")).filter((one) => one !== "checks");
    const isSaved = left.includes(ID + ".json"), { count, problems, messages } = reindex(other, WITH_PAGE);
    assert.deepEqual([count, problems, isSaved], [isSaved ? 1 : 0, [], i > 2 || (i === 2 && when === "after")], at);
    if (isSaved) assertFits(other);
    else assert.deepEqual(messages.sort(), left.map((one) => "No run belongs to this file: runs/" + one).sort(), at);

    // A second save with the same id gives one run and one row.
    const second = save(dir, recordOf(PLAIN), { ...options(dir, false), now: "2026-12-24T11:00:00.000Z" });
    assert.deepEqual([second.id, second.messages, rowsOf(dir).length], [ID, [], 1], at);
    assertFits(dir);
    assert.equal(ran.at(-1), "draft", at);
    assert.deepEqual(reindex(dir, WITH_PAGE).problems, [], at);
    assert.equal(rowsOf(dir).length, 1, at);
    assertFits(dir);
  }
});

test("a second save under the id of a saved run writes nothing but a missing row, and other content changes nothing", () => {
  const dir = newStore(), all = () => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => [one.name, text(join(one.parentPath, one.name))]);
  save(dir, recordOf(PLAIN), WITH_PAGE);
  const before = all();
  let drafts = 0, writes = 0;
  const options = { ...WITH_PAGE, removeDraft: () => { drafts++; }, rename: (from, to) => { writes++; renameSync(from, to); }, now: "2026-12-25T10:00:00.000Z" };
  assert.deepEqual(save(dir, recordOf(PLAIN), options), { id: ID, messages: [], faults: [] }); // another time in the block of the save
  assert.deepEqual([all(), writes, drafts], [before, 0, 1]);

  const others = [overLimit, (rec) => { rec.caveats = ["Another word."]; }];
  for (const change of others) assert.throws(() => save(dir, recordOf(PLAIN, change), options), { message: "This run was already saved with other content. Give the request a new name." });
  assert.deepEqual([all(), writes, drafts], [before, 0, 1]);

  writeFileSync(join(dir, "index.json"), "[]\n");
  assert.deepEqual(save(dir, recordOf(PLAIN), options).messages, []);
  assert.deepEqual([all(), writes, drafts], [before, 1, 2]);
  writeFileSync(join(dir, "index.json"), "[");
  assert.deepEqual(save(dir, recordOf(PLAIN), options).messages, ["Saved. The list of runs was not updated (damaged). " + REINDEX(dir)]);

  // No answer about the run file, or a file that is no run: nothing is written over it.
  const real = disk.lstatSync;
  disk.lstatSync = (path, ...rest) => (path === outputOf(dir, ".json") ? fail("EIO") : real(path, ...rest));
  try { assert.throws(() => save(dir, recordOf(PLAIN), options), { message: "Not saved: runs/" + ID + ".json cannot be read (EIO)." }); } finally { disk.lstatSync = real; }
  writeFileSync(outputOf(dir, ".json"), "{ cut");
  assert.throws(() => save(dir, recordOf(PLAIN), options), { message: "Not saved: runs/" + ID + ".json stays as it is, because it is not valid JSON." });
  assert.equal(text(outputOf(dir, ".json")), "{ cut");
  assert.throws(() => save(dir, recordOf(PLAIN), { id: "../x" }), /^Error: Not saved: the id cannot be used \(/);
});

test("a save with its own id replaces what a failed save left, but not a file of somebody else", () => {
  const dir = newStore(), run = JSON.stringify(recordOf(PLAIN));
  writeFileSync(outputOf(dir, FEATURES), run); writeFileSync(outputOf(dir, REPORT), "old"); writeFileSync(outputOf(dir, PAGE), "old");
  const place = "runs/" + ID + FEATURES;
  assert.deepEqual(save(dir, recordOf(PLAIN)).messages, ["Saved, but its features file was not written: " + place + " stays as it is, because it holds a run. Move it out of runs/, then run reindex again."]);
  assert.deepEqual([text(outputOf(dir, FEATURES)), text(outputOf(dir, PAGE)) === "old", rowsOf(dir).length], [run, false, 1]);
  assert.ok(text(outputOf(dir, REPORT)).startsWith("**Check: "));
  // A features file that nobody can read is another case: the run is not saved, and the file stays.
  const other = newStore(), real = disk.readFileSync;
  writeFileSync(outputOf(other, FEATURES), "x"); writeFileSync(outputOf(other, REPORT), "old");
  disk.readFileSync = (path, ...rest) => (path === outputOf(other, FEATURES) ? fail("EACCES") : real(path, ...rest));
  try { assert.throws(() => save(other, recordOf(PLAIN)), { message: "Not saved: " + place + " cannot be read (EACCES)." }); } finally { disk.readFileSync = real; }
  assert.deepEqual([text(outputOf(other, FEATURES)), text(outputOf(other, REPORT)), existsSync(outputOf(other, ".json"))], ["x", "old", false]);
  // Without the option another id is taken, also for a checks file with this name.
  const free = recordRun(recordOf(PLAIN), { storeDir: dir, now: NOW }).id;
  rmSync(join(dir, "index.json")); for (const name of readdirSync(join(dir, "runs"))) if (name.startsWith(free)) rmSync(inRuns(dir, name));
  assert.equal(recordRun(recordOf(PLAIN), { storeDir: dir, now: NOW }).id, free + "-2");
});

test("a save puts its row in the place of an older row with its id", () => {
  const dir = newStore();
  save(dir, recordOf(PLAIN));
  const other = recordRun(recordOf("tie-of-two"), { storeDir: dir, now: NOW }).id;
  rmSync(outputOf(dir, ".json")); // the run is gone, and its row is still there
  assert.deepEqual(save(dir, recordOf(PLAIN, overLimit)).messages, []);
  assert.deepEqual(rowsOf(dir).map((row) => row.id), [ID, other]);
  assert.equal(assertFits(dir).file.state, "warning");
});

test("a save and reindex make no page over an entry of somebody else", () => {
  const dir = newStore(), stays = "runs/" + ID + PAGE + " stays as it is, because it is not a normal file. Move it out of runs/, then run reindex again";
  mkdirSync(outputOf(dir, PAGE));
  let made = 0;
  const options = { pageHtml: (file) => { made++; return pageHtml(file); } };
  assert.deepEqual(save(dir, recordOf(PLAIN), options).messages, ["Saved, but " + stays + "."]);
  const { count, problems } = reindex(dir, options);
  assert.deepEqual([count, problems, made], [1, [{ file: "runs/" + ID + ".json", listed: true, reason: stays }], 0]);
  assert.deepEqual(readdirSync(outputOf(dir, PAGE)), []);
});

test("the checks file holds what the buyer got, and in a withheld state no price and no shop", () => {
  const policies = {};
  for (const name of [PLAIN, "tie-of-two", "price-over-the-limit", "pick-recalled", "safety-no-test", "pick-fits-no-candidate", "outcome-no-pick", "not-enough-evidence-with-a-pick", "both-cite-an-unlisted-page"]) {
    const dir = newStore(), rec = recordOf(name, (one) => { one.candidates[0].recurrence_over_clusters = 9; });
    save(dir, rec);
    const content = text(inRuns(dir, "checks/" + ID + ".json")), { delivered } = JSON.parse(content), { file } = assertFits(dir);
    const words = content.replace(RULES, ""); // the mark can hold the digits of a price by chance
    policies[name] = delivered.policy;
    assert.deepEqual(delivered, {
      discern_version: RUNNING, rules: RULES, state: file.state, broken: [...new Set(file.check.broken.map((one) => one.part))],
      sources: file.sources?.shown ?? null, confidence: file.confidence, price: file.price, policy: file.policy,
    }, name);
    const isShown = ["pick", "tie"].includes(delivered.policy);
    assert.equal(delivered.price !== null, isShown, name);
    if (!isShown) for (const { merchant, price } of rec.offers) assert.ok(!words.includes(merchant) && !words.includes(String(price)), name);
    // One part that is broken for the pick and for a runner-up stands there one time.
    if (name.startsWith("both")) assert.deepEqual([file.check.broken.length, delivered.broken], [2, ["citation.unlisted"]]);
  }
  assert.deepEqual(new Set(Object.values(policies)), new Set(["pick", "tie", "removed", "unproven", "unmatched", "none", "insufficient"]));
});

test("the counts of the helper returns go from the record into the outputs of a save and of reindex", () => {
  const dir = newStore(), LINE = "Helper returns: 2 read, 1 could not be read. Discern did not compare them with this report.";
  save(dir, recordOf(PLAIN), { recorded: { at: NOW, discern_version: "0.3.0", rules: "0a1b2c3d", returns: { seen: 3, unreadable: 1 } } });
  const assertLine = () => { const { file, report } = assertFits(dir); assert.ok(file.facts.includes(LINE) && report.includes("\n- " + LINE + "\n")); };
  assertLine();
  for (const end of [REPORT, FEATURES]) rmSync(outputOf(dir, end)); // so that reindex makes them, and does not only leave them
  assert.deepEqual(reindex(dir).problems, []);
  assertLine();
});

test("a fixed block of the save is copied as it is, and a typed one is not", () => {
  const recorded = { at: "2026-01-02T03:04:05Z", discern_version: "0.3.0", rules: "0a1b2c3d" }, dir = newStore();
  save(dir, recordOf(PLAIN, (rec) => { rec.recorded = { at: "2020-01-01T00:00:00Z" }; }), { recorded });
  const { delivered } = json(inRuns(dir, "checks/" + ID + ".json")), { file, row } = assertFits(dir);
  assert.deepEqual(json(outputOf(dir, ".json")).recorded, recorded);
  assert.deepEqual([delivered.discern_version, delivered.rules, file.check.version, file.check.rules, row.timestamp], ["0.3.0", "0a1b2c3d", "0.3.0", "0a1b2c3d", recorded.at]);
  // The program itself never sets one of these options.
  assert.ok(!/recordRun\([^)]*\b(?:recorded|rename|makeComparison|evaluate)\b/.test(text(fileURLToPath(new URL("tools/store.mjs", root))).split("// --- Commands")[1]));
  assert.ok(text(fileURLToPath(new URL("tools/store.mjs", root))).includes("= main(process.argv.slice(2));"), "and gives none to its commands");
});

// --- One evaluation, and a fault in an output -------------------------------------------------------------------------------------

/** The pick and three more products are recalled, so "recalls" has five texts. */
const fourRecalls = () => recordOf(PLAIN, (rec) => {
  const recall = (n) => ({ kind: "recall", result: "breaks", detail: "Fire risk. ShopQ sells it for 298 USD.", source_url: "https://recalls.example/notice-" + n });
  const more = structuredClone(rec.candidates[2]);
  rec.candidates.push(Object.assign(more, { product: "Dogwood Pro", maker: "Dogwood", durable_ids: { model_no: "D9" } }));
  [0, 1, 3].forEach((i) => { rec.candidates[i].filter_results.push(recall(i)); });
  rec.runners_up = [];
});
const NOT_TESTED = "Discern could not test this record.";
/** The outputs of a run that could not be tested, with these recalls. */
function assertNotTested(dir, recalls) {
  const { file, row, report } = assertFits(dir);
  assert.deepEqual([file.state, file.policy, file.withheld, file.facts, file.pick, file.price, file.table, file.note], ["warning", "failed", true, recalls, null, null, null, NOT_TESTED]);
  assert.deepEqual([row.need, row.pick, "compare" in row, existsSync(outputOf(dir, COMPARISON))], ["! Quiet headphones for the train", null, false, false]);
  const parts = report.split("\n\n");
  assert.equal(parts[0], "**WARNING: " + NOT_TESTED + "** Run " + ID + ", saved by Discern " + RUNNING + ".");
  assert.equal(parts[1], "**Not tested: Alder Quiet 5 by Alder.**");
  assert.equal(parts[2], recalls.length ? recalls.map((one) => "- " + mdText(one)).join("\n") : parts[2]);
  // The rationale and the offers name the price and the shop. No output of this run does, but for the list of pages that were read.
  assert.ok(!/298|ShopQ/i.test(report.replace(/^Sources hit: .*$/m, "") + JSON.stringify([file, row])), report);
}

test("a save tests a record one time, and all outputs take this one answer", () => {
  const dir = newStore();
  let calls = 0;
  const once = (rec, options) => (++calls === 1 ? resultNotTested([]) : evaluate(rec, options));
  save(dir, recordOf(PLAIN, (rec) => { rec.rationale = rec.value_assessment.summary = "Good."; }), { evaluate: once });
  assert.equal(calls, 1);
  assertNotTested(dir, []);
  // Reindex too: one time for each run.
  calls = 1;
  recordRun(recordOf("tie-of-two"), { storeDir: dir, now: NOW, evaluate: once });
  assert.equal(calls, 2);
  assert.deepEqual([reindex(dir, { evaluate: once }).count, calls], [2, 4]);
  assert.equal(assertFits(dir).file.state, "ok", "the next reindex tests it again");
});

test("a fault in the chart or in the features file gives the outputs of a record that could not be tested, with its recalls", () => {
  const damaged = {
    "(TypeError)": (result) => ({ ...result, view: { ...result.view, levels: null } }), // the chart reads the levels
    "(state)": (result) => ({ ...result, state: "ok" }), // a rule about the pick is broken
  };
  const recalls = evaluated(fourRecalls()).recalls;
  assert.equal(recalls.length, 5);
  for (const [why, damage] of Object.entries(damaged)) {
    const dir = newStore(), options = { evaluate: (rec, more) => (rec.runners_up.length ? evaluate(rec, more) : damage(evaluate(rec, more))) };
    const line = ID + ": its outputs say that Discern could not test this record " + why + ".";
    assert.deepEqual(save(dir, fourRecalls(), options), { id: ID, messages: [], faults: [line] });
    assertNotTested(dir, recalls);
    const before = text(outputOf(dir, REPORT)), good = recordRun(recordOf(PLAIN), { storeDir: dir, now: NOW }).id;
    const { count, problems } = reindex(dir, options);
    assert.deepEqual([count, problems.map((one) => [one.listed, one.reason + "."])], [2, [[undefined, line]]], "the other run is no problem");
    assertNotTested(dir, recalls);
    assert.equal(text(outputOf(dir, REPORT)), before);
    assertFits(dir, good);
    // Without the fault reindex gives the true outputs.
    assert.equal(reindex(dir).problems.length, 0);
    assert.equal(assertFits(dir).file.policy, "removed");
  }
});

test("if only the comparison fails, the other outputs keep their result and name the reason", () => {
  for (const makeComparison of [() => { throw new RangeError("secret"); }, () => ({ bogus: true })]) {
    const dir = newStore(), { messages, faults } = save(dir, recordOf(PLAIN), { makeComparison });
    assert.equal(faults.length, 0);
    assert.match(messages.join(), /^No comparison was made, because (an unexpected error stopped it \(RangeError\)|the result does not fit its schema: .+)\.$/);
    const { file, row, report } = assertFits(dir), SENTENCE = "There is no comparison file: an unexpected error stopped it.";
    assert.deepEqual([file.state, file.pick, file.note, file.files.compare, "compare" in row], ["ok", "Alder Quiet 5", SENTENCE, null, false]);
    assert.ok(file.table !== null && report.includes("\n\n" + SENTENCE + "\n\n"));
  }
});

// --- Marks ------------------------------------------------------------------------------------------------------------------------

test("the need in the list and in the comparison has the sign of the run, and only a pick stands in the row", () => {
  const STATES = {
    "third-product-recalled": ["", "Alder Quiet 5"], "runner-up-recalled": ["* ", "Alder Quiet 5"], "pick-recalled": ["! ", null], "safety-no-test": ["! ", null],
    "price-over-the-limit": ["! ", "Alder Quiet 5"], "tie-of-two": ["", null], "not-enough-evidence-with-a-pick": ["! ", null],
  };
  for (const [name, [sign, pick]] of Object.entries(STATES)) {
    const dir = newStore();
    save(dir, recordOf(name));
    const { row, file } = assertFits(dir);
    assert.deepEqual([row.need.replace(file.need, ""), row.pick], [sign, pick], name);
    const picks = json(outputOf(dir, COMPARISON)).items.filter((one) => one.status === "pick").map((one) => one.product);
    assert.deepEqual(picks, pick === null ? [] : [pick], name);
  }
  // A run of 0.2 that breaks no rule.
  const dir = newStore();
  writeFileSync(outputOf(dir, ".json"), JSON.stringify(recordOf("old-run", (rec) => { delete rec.recorded; rec.framed_requirements.need = "! Quiet"; })));
  assert.deepEqual(reindex(dir).problems, []);
  const { row, file } = assertFits(dir);
  assert.deepEqual([row.need, file.need, file.check.version, file.check.rules], ['? "! Quiet"', '"! Quiet"', "0.2.0", ""]);
});

test("the list, the comparison and the features file hold the shown values and not the typed ones", () => {
  const dir = newStore(), typed = (rec) => {
    const [alder] = rec.candidates;
    alder.recurrence_over_clusters = 9; // one real page and one paid claim
    alder.evidence[0].claim_confidence = 0.6;
    Object.assign(alder.evidence[1], { affiliate_or_sponsored_flag: true, claim_confidence: 0.99 });
    rec.confidence_overall = 0.95;
  };
  save(dir, recordOf(PLAIN, typed));
  const { row, file } = assertFits(dir), { scores } = json(outputOf(dir, COMPARISON)).items.find((one) => one.product === "Alder Quiet 5");
  const [real, paid] = evaluated(recordOf(PLAIN, typed)).view.products[0].evidence.map((one) => one.confidence.shown);
  assert.ok(real === 0.6 && paid < 0.99);
  assert.deepEqual([row.confidence_overall, scores.consensus_raw, scores.evidence], [Math.max(real, paid), 1, (real + paid) / 2]);
  assert.deepEqual([file.sources.shown, file.sources.stated, file.sources.paid], [1, 9, 1]);
});

test("two products with one name give no comparison, and every output says why", () => {
  const twice = (rec) => { Object.assign(rec.candidates[2], { product: "Alder Quiet 5" }); };
  const SENTENCE = 'There is no comparison file: more than one product has the name "Alder Quiet 5".';
  for (const change of [twice, (rec) => { twice(rec); rec.shortlist = []; rec.triage.depth = "light"; }]) {
    const dir = newStore(), older = JSON.stringify({ ...compared(recordOf(PLAIN)), id: ID });
    writeFileSync(outputOf(dir, COMPARISON), older);
    save(dir, recordOf(PLAIN, change));
    const { file, row, report } = assertFits(dir);
    assert.ok(file.note.endsWith(SENTENCE) && report.includes("\n\n" + mdText(SENTENCE) + "\n\n"), file.note);
    assert.deepEqual([file.files.compare, "compare" in row, existsSync(outputOf(dir, COMPARISON))], [null, false, false]);
    // A file of somebody else stays there, and the features file does not name it.
    writeFileSync(outputOf(dir, COMPARISON), "{ cut");
    assert.equal(reindex(dir).problems.length, 1);
    assert.equal(assertFits(dir).file.files.compare, null);
  }
  // The same for a run that could have a comparison: the reason is the other file.
  const dir = newStore();
  writeFileSync(outputOf(dir, COMPARISON), "{ cut");
  save(dir, recordOf(PLAIN));
  assert.equal(assertFits(dir).file.note, "There is no comparison file: another file has its name.");
});

test("a features file above the limit of the viewer is not written, and a line names it", () => {
  const dir = newStore();
  save(dir, recordOf(PLAIN));
  const LINE = "its features file was not written, because it is larger than 8,000,000 bytes";
  const removed = Array.from({ length: 100 }, (_, i) => ({ key: null, shown: "Product " + i, cited: "", recall: false, limit: null, address: null, site: null, confirmed: true, text: "long ".repeat(17_000), line: "" }));
  const large = (rec, options) => { const result = evaluate(rec, options); return { ...result, view: { ...result.view, removed } }; };
  const { count, problems } = reindex(dir, { evaluate: large });
  assert.deepEqual([count, problems], [1, [{ file: "runs/" + ID + ".json", listed: true, reason: LINE }]]);
  assert.deepEqual([existsSync(outputOf(dir, FEATURES)), rowsOf(dir)[0].compare], [false, "runs/" + ID + COMPARISON]);
});

// --- The checks file in reindex ---------------------------------------------------------------------------------------------------

const checksOf = (dir) => inRuns(dir, "checks/" + ID + ".json");
/** Runs a command, by itself reindex, and gives its exit code and lines. */
function command(dir, words = ["reindex"], options) {
  const out = [], err = [], { log, error } = console;
  Object.assign(console, { log: (line) => out.push(line), error: (line) => err.push(line) });
  try { return { code: main([...words, "--store", dir], options), out, err }; } finally { Object.assign(console, { log, error }); }
}

test("record and reindex say on the error output that the outputs of a run hold no result", () => {
  const dir = newStore(), path = join(base, "one-record.json");
  writeFileSync(path, JSON.stringify(recordOf(PLAIN)));
  const damaged = { evaluate: (rec, more) => { const result = evaluate(rec, more); return { ...result, view: { ...result.view, levels: null } }; } };
  const first = command(dir, ["record", path], damaged), [{ id }] = rowsOf(dir);
  const line = id + ": its outputs say that Discern could not test this record (TypeError).";
  assert.deepEqual([first.code, first.out[0], first.err], [0, "recorded " + id, [line]]);
  const again = command(dir, ["reindex"], damaged);
  assert.deepEqual([again.code, again.err], [1, [line]]);
  // Without the fault no line stands there.
  assert.deepEqual([command(dir).err, command(dir, ["record", path]).err], [[], []]);
});

test("reindex reads the lines about checks and changes from the checks file, and a bad one gives no such line", () => {
  const dir = newStore(), since = "- When this run was saved, 1 rule was broken (price).", ran = "- The agent ran 2 checks.";
  save(dir, recordOf(PLAIN));
  const good = json(checksOf(dir));
  good.checks = 2; good.delivered.broken = ["price.max"]; good.delivered.state = "warning";
  const report = () => text(outputOf(dir, REPORT)), withText = (content) => { writeFileSync(checksOf(dir), content); return command(dir); };
  const fine = withText(JSON.stringify(good));
  assert.deepEqual([fine.code, fine.err, fine.out[0]], [0, [], ID + ": When this run was saved, 1 rule was broken (price). The present rules find none."]);
  assert.ok(report().includes(since) && report().includes(ran));
  const NAMED = (why) => ["Problem with runs/checks/" + ID + ".json: " + why + "."], FORM = "it does not hold the checks of a run";
  const helper = { name: "teardown-1", sha256: null, shape_ok: false, readable: false }, other = { kind: "run", id: "a", rules: ["price"] };
  const forms = [
    { format: 2 }, { delivered: { ...good.delivered, broken: ["Buy it now"] } }, { changes: [1] }, { changes: [{ before: 1 }] }, { changes: [{ path: ["need"] }] }, { changes: [{ path: [], before: 1 }] }, { changes: [{ path: [null], before: 1 }] },
    { earlier: [1] }, { earlier: [{ ...other, kind: "draft" }] }, { earlier: [{ ...other, id: 1 }] }, { earlier: [{ ...other, rules: ["Buy it now"] }] }, { earlier: [{ kind: "run", id: "a" }] },
    { returns: [1] }, { returns: [{ ...helper, name: "reader-1" }] }, { returns: [{ ...helper, sha256: 1 }] }, { returns: [{ ...helper, shape_ok: "no" }] }, { returns: [{ ...helper, readable: null }] },
  ];
  // The same entries in their right form are fine.
  assert.equal(withText(JSON.stringify({ ...good, changes: [{ path: ["need"], before: 1 }], earlier: [other], returns: [helper] })).code, 0);
  const bad = [
    ["it is not valid JSON", JSON.stringify(good).slice(0, 200)], ["it holds the checks of another run", JSON.stringify({ ...good, id: "20260101T000000Z-other" })],
    [FORM, "null"], ...forms.map((change) => [FORM, JSON.stringify({ ...good, ...change })]),
  ];
  for (const [why, content] of bad) {
    const { code, err } = withText(content);
    assert.deepEqual([code, err], [1, NAMED(why)], content);
    assert.ok(!report().includes("When this run was saved") && !report().includes("The agent ran"), content);
    assert.equal(text(checksOf(dir)), content, "reindex never writes this file");
    assertFits(dir);
  }
  // A missing file is no fault. For a run of 0.2 nobody expects one.
  rmSync(checksOf(dir));
  const missing = command(dir);
  assert.deepEqual([missing.code, missing.err, missing.out.slice(0, 2)], [0, [], ["reindexed 1", ID + ": no checks file, so its report does not say what changed."]]);
  assert.ok(!report().includes("When this run was saved"));
  changeRun(dir, (rec) => { delete rec.recorded; });
  assert.ok(!command(dir).out.some((line) => line.includes("no checks file")));
});

// --- The visual page --------------------------------------------------------------------------------------------------------------

/** Runs an action. After "count" files are written, no step on files works from the start of the next one on, as if the process stopped there. */
function stopAfter(count, action) {
  const real = { ...disk };
  let writes = 0, isStopped = false;
  for (const name of Object.keys(disk)) disk[name] = (...args) => {
    isStopped ||= name === "openSync" && writes === count;
    if (isStopped) fail("EIO");
    if (name === "renameSync") writes++;
    return real[name](...args);
  };
  try { return action(); } catch { return null; } finally { Object.assign(disk, real); }
}

test("no old page stands beside a new report", () => {
  const start = () => { const dir = newStore(); save(dir, recordOf(PLAIN), WITH_PAGE); changeRun(dir, overLimit); return dir; };
  const page = (dir) => (existsSync(outputOf(dir, PAGE)) ? text(outputOf(dir, PAGE)) : null);
  const WARNING = '<p>WARNING: "Alder Quiet 5" costs 298 USD and your limit is 250 USD.</p>\n';
  const dir = start();
  assert.equal(page(dir), "<p>Check: no broken rule.</p>\n");
  assert.deepEqual(reindex(dir, WITH_PAGE).problems, []);
  assert.equal(page(dir), WARNING);
  // Nothing of the run changed, but the maker of the page did: the page is made again, not only a missing one.
  reindex(dir, { pageHtml: () => "new" });
  assert.equal(page(dir), "new");

  // The page cannot be written, or cannot be made: the old one is gone, and reindex names it.
  const rename = (from, to) => { if (to.endsWith(PAGE)) fail("EIO"); renameSync(from, to); };
  for (const [options, why] of [[{ ...WITH_PAGE, rename }, "(EIO)"], [{ pageHtml: () => { throw new TypeError("x"); } }, "(TypeError)"]]) {
    for (const other of [start(), dir]) {
      const { count, problems } = reindex(other, options);
      assert.deepEqual([count, problems], [1, [{ file: "runs/" + ID + ".json", listed: true, reason: "runs/" + ID + PAGE + " could not be made " + why }]]);
      assert.equal(page(other), null);
      reindex(other, WITH_PAGE);
      assertFits(other);
    }
  }

  // The page goes first, then the comparison, then the features file.
  const removed = [], one = start(), real = disk.rmSync;
  disk.rmSync = (path, ...rest) => { removed.push(path); return real(path, ...rest); };
  try { reindex(one, WITH_PAGE); } finally { disk.rmSync = real; }
  assert.deepEqual(removed, [PAGE, COMPARISON, FEATURES].map((end) => outputOf(one, end)));

  // A stop after each file that reindex writes: report, comparison, features file, list, page.
  for (let count = 0; count <= 5; count++) {
    const one = start();
    stopAfter(count, () => reindex(one, WITH_PAGE));
    const isNew = text(outputOf(one, REPORT)).startsWith("**WARNING");
    assert.equal(isNew, count > 0);
    assert.equal(page(one), count === 5 ? WARNING : null, "stop after " + count);
    if (isNew) assert.ok(!existsSync(outputOf(one, FEATURES)) || json(outputOf(one, FEATURES)).state === "warning", "stop after " + count);
  }
  // The report or the comparison cannot be written: no old features file is left, and the next reindex completes the run.
  for (const end of [REPORT, COMPARISON]) {
    const one = start(), blocked = (from, to) => { if (to === outputOf(one, end)) fail("EIO"); renameSync(from, to); };
    const { problems } = reindex(one, { ...WITH_PAGE, rename: blocked });
    assert.deepEqual(problems.map((problem) => problem.reason), ["runs/" + ID + end + " was not written, because the folder cannot be written (EIO)"]);
    assert.deepEqual([existsSync(outputOf(one, FEATURES)), page(one)], [false, null], end);
    assert.deepEqual(reindex(one, WITH_PAGE).problems, []);
    assertFits(one);
  }
  // A command gives no maker of pages: then the page is the one of the program, also in the place of an old or a changed one.
  const plain = start();
  for (const old of [null, "text"]) {
    if (old) writeFileSync(outputOf(plain, PAGE), old);
    reindex(plain);
    assert.equal(page(plain), visualPage(json(outputOf(plain, FEATURES))));
  }
});

// --- What reindex says ------------------------------------------------------------------------------------------------------------

const FIRST_KIND = ID + ": changed since its files were last made: ";
/** Saves a record, changes it step by step, and gives the lines about the last outputs. */
function linesOver(...changes) {
  const dir = newStore();
  save(dir, recordOf(PLAIN));
  return changes.flatMap((change) => {
    const options = typeof change === "function" ? {} : change;
    if (typeof change === "function") writeFileSync(outputOf(dir, ".json"), JSON.stringify({ ...recordOf(PLAIN, change), recorded: json(outputOf(dir, ".json")).recorded }));
    return reindex(dir, options).changes.filter((line) => line.startsWith(FIRST_KIND)).map((line) => line.slice(FIRST_KIND.length));
  });
}

test("reindex says for each run what is different from its last outputs", () => {
  const same = () => {};
  assert.deepEqual(linesOver(same), []);
  assert.deepEqual(linesOver(overLimit, same, same), ["state ok → warning; broken none → price.max.", "state warning → ok; broken price.max → none."]);
  const other = { evaluate: (rec, options) => { const result = evaluate(rec, options); return { ...result, broken: result.broken.map((one) => ({ ...one, part: "order.score" })) }; } };
  assert.deepEqual(linesOver(overLimit, other).slice(1), ["broken price.max → order.score."]);
  const confidence = (value) => (rec) => { rec.confidence_overall = value; };
  assert.deepEqual(linesOver(confidence(0.6), confidence(0.7), confidence(0.7)), ["confidence 0.70 → 0.60.", "confidence 0.60 → 0.70."]);
  const thirdSource = (rec) => {
    const claim = structuredClone(rec.candidates[0].evidence[0]);
    Object.assign(claim, { source_cluster_id: "third", claim: "It charges in one hour." }); Object.assign(claim.provenance, { url: "https://third-lab.example/x", owner: "Third Lab" });
    rec.candidates[0].recurrence_over_clusters = 3; // never more than the agent stated
    rec.candidates[0].evidence.push(claim); rec.search_universe.sources_hit.push(claim.provenance.url);
  };
  assert.deepEqual(linesOver(thirdSource), ["sources 2 → 3."]);
  // Several values at one time give one line, without an amount and without a shop.
  assert.deepEqual(linesOver((rec) => { thirdSource(rec); rec.offers[0].price = 398; }), ["state ok → warning; broken none → price.max; sources 2 → 3; the price changed."]);
});

test("reindex says nothing about a run that did not change, whatever its result is", () => {
  for (const name of [PLAIN, "tie-of-two", "price-over-the-limit", "runner-up-recalled", "pick-recalled", "safety-no-test", "pick-fits-no-candidate", "outcome-no-pick", "not-enough-evidence-with-a-pick", "both-cite-an-unlisted-page"]) {
    const dir = newStore();
    save(dir, recordOf(name));
    assert.deepEqual(reindex(dir).changes, [], name);
  }
});

test("the difference is printed before a file of the run changes", () => {
  const dir = newStore();
  save(dir, recordOf(PLAIN));
  changeRun(dir, overLimit);
  const before = text(outputOf(dir, REPORT)), seen = [];
  const { changes } = reindex(dir, { say: (line) => { seen.push(line); assert.equal(text(outputOf(dir, REPORT)), before); assert.ok(existsSync(outputOf(dir, FEATURES))); } });
  assert.deepEqual(seen, changes);
  assert.deepEqual(changes, [FIRST_KIND + "state ok → warning; broken none → price.max.", ID + ": When this run was saved, no rule was broken. The present rules find 1 (price)."]);
  assert.ok(text(outputOf(dir, REPORT)).includes("- " + changes[1].slice(ID.length + 2)), "the report holds the text about the save");
  // An old features file that is not valid gives no line of the first kind, and is made again.
  writeFileSync(outputOf(dir, FEATURES), JSON.stringify({ format: 1, id: ID, files: {}, state: "ok" }));
  assert.deepEqual(reindex(dir).changes, [changes[1]]);
  assertFits(dir);
});

test("a run of 0.2 that is made for the first time says what 0.2 showed", () => {
  const dir = newStore(), rec = recordOf("old-run", (one) => { delete one.recorded; });
  writeFileSync(outputOf(dir, ".json"), JSON.stringify(rec));
  const { view } = evaluated(rec, "0.2.0"), older = { ...compared(rec, "0.2.0"), id: ID };
  older.items.find((one) => one.status === "pick").scores.consensus_raw = 7;
  writeFileSync(outputOf(dir, COMPARISON), JSON.stringify(older));
  assert.deepEqual(reindex(dir).changes, [ID + ": first evaluated by 0.3. Sources of the pick: " + view.products[0].sources.shown + " (0.2 showed 7)."]);
  assert.deepEqual(reindex(dir).changes, [], "only one time");
  assert.equal(assertFits(dir).file.state, "old");
});

test("the last line of reindex counts the runs with a broken rule", () => {
  const marksOf = (...names) => {
    const dir = newStore();
    names.forEach((name, i) => writeFileSync(outputOf(dir, ".json", "run-" + i), JSON.stringify(recordOf(name, (rec) => { if (name === "old-run") delete rec.recorded; else rec.recorded = { at: NOW, discern_version: "0.3.0" }; }))));
    const { out } = command(dir);
    assert.equal(reindex(dir).marks, out.at(-1));
    return out.at(-1);
  };
  assert.equal(marksOf(PLAIN, "tie-of-two"), "Marks: 2 runs checked. 0 with a broken rule about a pick, 0 record only, 0 old.");
  assert.equal(marksOf("price-over-the-limit"), "Marks: 1 run checked. 1 with a broken rule about a pick, 0 record only, 0 old. Most frequent: price (1).");
  // Two rules are broken in one run each: the one that stands first in the rules is named.
  assert.equal(marksOf("runner-up-cites-an-unlisted-page", "price-over-the-limit", "old-run", PLAIN),
    "Marks: 4 runs checked. 1 with a broken rule about a pick, 1 record only, 1 old. Most frequent: price (1).");
  assert.match(marksOf("runner-up-cites-an-unlisted-page", "runner-up-cites-an-unlisted-page", "price-over-the-limit"), / Most frequent: citation \(2\)\.$/);
});

// --- The revision mark of the rules -----------------------------------------------------------------------------------------------

test("the mark of the rules changes with each file that they need, and with no other", async () => {
  const from = fileURLToPath(new URL(".", root));
  let copies = 0;
  const markOf = async (change = () => {}) => {
    const copy = join(base, "copy-" + copies++), path = (name) => join(copy, "tools", name);
    mkdirSync(copy);
    for (const part of ["VERSION", "tools"]) cpSync(join(from, part), join(copy, part), { recursive: true, filter: (name) => !/tools[\\/]tests/.test(name) });
    change(path, (name, a, b) => { const old = text(path(name)); assert.ok(old.includes(a), name); writeFileSync(path(name), old.replace(a, b)); });
    return (await import(pathToFileURL(path("lines.mjs")).href)).RULES;
  };
  assert.match(RULES, /^[0-9a-f]{8}$/);
  assert.equal(await markOf(), RULES);
  assert.notEqual(await markOf((_, edit) => edit("rules.mjs", "// ", "// x")), RULES);
  assert.ok(!/from "\.\/sites\.mjs"/.test(text(join(from, "tools/rules.mjs"))) || /from "\.\/sites\.mjs"/.test(text(join(from, "tools/limits.mjs"))));
  assert.notEqual(await markOf((_, edit) => edit("sites.mjs", "// ", "// x")), RULES, "a file that rules.mjs needs through another one");
  assert.notEqual(await markOf((_, edit) => edit("grid.mjs", "// ", "// x")), RULES);
  const withNew = (content) => markOf((path, edit) => { writeFileSync(path("new.mjs"), content); edit("limits.mjs", 'from "./sites.mjs";\n', 'from "./sites.mjs";\nimport {\n  one,\n} from "./new.mjs";\n'); });
  const [first, second] = [await withNew("export const one = 1;\n"), await withNew("export const one = 2;\n")];
  assert.ok(first !== RULES && first !== second, "a new import is followed");
  assert.equal(await markOf((_, edit) => edit("render.mjs", "// ", "// x")), RULES);
  assert.equal(await markOf((path) => { for (const name of ["rules.mjs", "sites.mjs"]) writeFileSync(path(name), text(path(name)).replaceAll("\n", "\r\n")); }), RULES, "the line ends do not count");
});

test("store.mjs and compare.mjs clean text only with clean.mjs", () => {
  for (const name of ["store.mjs", "compare.mjs"]) {
    const program = text(fileURLToPath(new URL("tools/" + name, root)));
    assert.match(program, /^import \{[^}]*\b(?:cleanText|fileText)\b[^}]*\} from "\.\/clean\.mjs";$/m, name);
    assert.ok(!/\\x[0-9a-f]{2}|\\u\{?[0-9a-f]{2}|\\p\{C|charCodeAt|codePointAt|stripVTControlCharacters/i.test(program), name);
  }
});
