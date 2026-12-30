// The report: its parts and their order, what a withheld state hides, the grid, the offers, and hostile text in every free
// text field. The opening text has its own tests in lines.test.mjs. evals/reports/ holds the reports that the Go test in
// viewer/reporttest reads with a real Markdown parser. To write them again: WRITE_REPORTS=1 node --test tools/tests/report.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chartOf } from "../chart.mjs";
import { cellText, cleanText, fileText, mdText, quoted } from "../clean.mjs";
import { featuresFile } from "../features.mjs";
import { linesOf } from "../lines.mjs";
import { renderReport, reportText } from "../render.mjs";
import { evaluate, resultNotTested } from "../rules.mjs";

const root = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const load = (path) => JSON.parse(read(path));
const CASES = new Map(load("evals/check-cases.json").cases.map((one) => [one.name, one]));
const PLAIN = "third-product-recalled"; // Alder Quiet 5 is the pick, Birch Hush the runner-up, Cedar Calm was recalled
const SAVED = { version: "0.3.0", id: "run-1", saved: true };

function recordOf(name, change = () => {}) {
  const rec = structuredClone(CASES.get(name).record);
  change(rec);
  return rec;
}
/** The report of a record with its result. */
function made(rec, { switches, parts, result, ...ctx } = {}) {
  const all = { ...SAVED, ...ctx };
  all.result = result ?? evaluate(rec, { version: all.version, switches, parts });
  return { rec, ctx: all, result: all.result, report: reportText(rec, all) };
}
const reportOf = (name, change, ctx) => made(recordOf(name, change), ctx).report;
/** The part of a report under a heading of the second level, without the heading, or null. */
function partOf(report, title) {
  const part = ("\n" + report).split("\n## ").slice(1).find((one) => one.split("\n")[0].startsWith(title));
  return part === undefined ? null : part.slice(part.indexOf("\n") + 1).trim();
}
const headings = (report) => report.split("\n").filter((line) => /^#{1,6} /.test(line));
const lineWith = (report, text) => report.split("\n").filter((line) => line.includes(text));
const offer = (rec, i, changes) => Object.assign(rec.offers[i], changes);
const recall = (rec, i, changes) => rec.candidates[i].filter_results.push({ kind: "recall", result: "breaks", detail: "Fire risk.", ...changes });
/** An entry of the shortlist for a product that is no candidate. With "kind" it removes the product. */
const looseEntry = (product, maker, { kind, ...ids } = {}) => ({
  product, maker, durable_ids: ids, fundamentals_card: { summary: "Loud marker.", fundamentals_score: 0.9, fundamentals: [] },
  counterevidence: kind ? [{ kind, detail: "Fire.", source: "https://recalls.example/notice-2" }] : [],
});
/** A rule about safety that stops. So Discern knows the products, but not if the pick is safe. */
const STOPPED = { parts: [{ id: "safety.test", since: "0.2.0", about: "pick", tests: "run", what: "the safety of the pick", broken() { throw new Error("stopped"); }, do: "x" }] };
/** Adds a candidate like the second one, with another name. */
const addCandidate = (rec, product, maker) => rec.candidates.push({ ...structuredClone(rec.candidates[1]), product, maker, durable_ids: {} });

const RECORDS = [
  ...[...CASES].map(([name, one]) => [name, one.record, one.version]),
  ...readdirSync(new URL("evals/golden/", root)).map((name) => [name, load("evals/golden/" + name), "0.3.0"]),
  ...readdirSync(new URL("evals/compat/0.2.0/", root)).filter((name) => !/\.(?:compare|schema)\.json$/.test(name)).map((name) => ["0.2.0/" + name, load("evals/compat/0.2.0/" + name), "0.2.0"]),
];

// --- Order and opening ------------------------------------------------------------------------------------------------------------

const ORDER = [/^Need$/, /^How they compare$/, /^(?:Pick — .+|Tied products|Reasons|Not recommended — .+)$/, /^Removed products$/, /^The grid /, /^Runners-up$/, /^Offers$/, /^Caveats$/, /^Search universe$/];

test("each report has the opening text, then its parts in one order, then the end line", () => {
  assert.ok(RECORDS.length > 110);
  for (const [name, rec, version] of RECORDS) {
    const { report, result, ctx } = made(rec, { version }), text = linesOf(rec, result, ctx), [first, second] = report.split("\n\n");
    assert.equal(first, "**" + mdText(text.check.line) + "** " + mdText(text.check.rest), name);
    assert.equal(report.split("\n")[0], first, name);
    if (rec.pick && !["insufficient", "none"].includes(result.policy)) assert.ok((first + second).includes(mdText(rec.pick.product)), name);
    const places = headings(report).filter((line) => line.startsWith("## ")).map((line) => ORDER.findIndex((one) => one.test(line.slice(3))));
    assert.ok(!places.includes(-1), name + ": " + headings(report));
    assert.deepEqual(places, [...new Set(places)].sort((a, b) => a - b), name);
    for (const always of [0, 1, 8]) assert.ok(places.includes(always), name + ": " + ORDER[always]);
    // Every line counts, from line 1 to the end line.
    const lines = report.split("\n");
    assert.equal(lines.at(-1), "End of report. Run run-1, " + lines.length + " lines. Saved in store/runs/run-1.md.", name);
    assert.equal(lines.at(-2), "", name);
  }
});

test("the chart of the report is the one of the features file, and the reason for no comparison file stands last", () => {
  const states = new Set(), more = [
    ["no evidence", recordOf(PLAIN, (rec) => { Object.assign(rec, { outcome: "INSUFFICIENT_EVIDENCE", reason_code: "THIN_EVIDENCE" }); }), "0.3.0"],
    ["two products beside a recalled pick", recordOf(PLAIN, (rec) => { recall(rec, 0); rec.candidates[2].filter_results.pop(); }), "0.3.0"],
    ["a rule that stopped", recordOf(PLAIN), "0.3.0", STOPPED],
  ];
  for (const switches of [undefined, { WITHHOLD_WHEN_UNSAFE: false }, { LEVEL_STEPS: 3 }]) for (const [name, rec, version, rules] of [...RECORDS, ...more]) {
    const { report, result, ctx } = made(rec, { version, switches, ...rules, no_comparison: "a product has no name" });
    const { block, below, note, table } = chartOf(result), part = partOf(report, "How they compare"), SENTENCE = "\n\nThere is no comparison file: a product has no name.";
    const file = featuresFile(result, linesOf(rec, result, ctx), chartOf(result), { id: "run-1", rules: "1a2b3c4d", files: { report: "", compare: null } });
    assert.deepEqual(file.table, table, name);
    const chart = note ? mdText(note) : "```\n" + block.join("\n") + "\n```\n\n" + below.map((line) => "- " + mdText(line)).join("\n");
    assert.equal(part, chart + SENTENCE, name);
    if (!table) continue;
    states.add(result.policy);
    // The bars and words of the table are the ones that a person reads in the report.
    for (const product of table.products.slice(0, 5)) for (const cell of product.cells) assert.ok(part.includes(cell.glyphs + "  " + cellText(cell.text)) && part.includes(mdText(cell.behind)), name);
  }
  assert.deepEqual([...states].sort(), ["failed", "insufficient", "none", "pick", "removed", "tie", "unmatched", "unproven"]);
});

test("with three steps the chart of the report says three words", () => {
  const { report, result } = made(recordOf(PLAIN, (rec) => { rec.shortlist[1].fundamentals_card.fundamentals[0].level = 1; }), { switches: { LEVEL_STEPS: 3 } });
  assert.deepEqual([...new Set(chartOf(result).table.products.flatMap(({ cells }) => cells.map((cell) => cell.word)))].sort(), ["above", "below", "meets"]);
  for (const text of ["4 above [1]", "3 meets [1]", "1 below [1]"]) assert.ok(partOf(report, "How they compare").includes(text), text);
  assert.ok(!/good|poor/.test(partOf(report, "How they compare")));
});

test("a finding cannot leave the list below the chart", () => {
  const withFinding = (finding) => reportOf(PLAIN, (rec) => { rec.shortlist[1].fundamentals_card.fundamentals[0].finding = finding; }).split("\n");
  const plain = withFinding("Plain.");
  assert.equal(plain.filter((line) => line.startsWith("```")).length, 2);
  for (const finding of ["Fine ``` hidden", "Good <!-- hidden"]) {
    const lines = withFinding(finding);
    assert.equal(lines.length, plain.length);
    const changed = lines.filter((line, i) => line !== plain[i]);
    assert.deepEqual([changed.length, changed[0].startsWith("- Birch Hush, noise cancelling: "), changed[0].includes(mdText(quoted(finding)))], [1, true, true], changed.join("\n"));
  }
});

test("each line of the opening text stands alone after the Markdown step", () => {
  for (const [name, rec, version] of RECORDS) {
    const { report, result, ctx } = made(rec, { version }), text = linesOf(rec, result, ctx);
    // A Markdown program joins the lines of one paragraph. An item of a list begins a new one.
    const joined = report.split("\n## ")[0].trimEnd().split("\n\n").flatMap((part) => part.split(/\n(?=- |\d+\. )/)).map((part) => part.replaceAll("\n", " "));
    assert.equal(joined.length, 2 + text.broken.length + text.facts.length, name);
    for (const one of [...text.broken, ...text.facts]) assert.equal(joined.filter((part) => part.replace(/^(?:- |\d+\. )/, "") === mdText(one)).length > 0, true, name + ": " + one);
  }
});

test("a draft that breaks the price limit opens with the warning, saved or not", () => {
  const rec = recordOf("price-over-the-limit"), WARNING = '**WARNING: "Alder Quiet 5" costs 398 USD and your limit is 350 USD.** ';
  const saved = renderReport(rec, SAVED);
  assert.ok(saved.startsWith(WARNING + "Run run-1, saved by Discern 0.3.0.\n") && saved.endsWith("Saved in store/runs/run-1.md."));
  for (const reason of ['the data format was not tested. Run "npm install" in the Discern folder, then run the same command again', "the disk is full"]) {
    const report = renderReport(rec, { version: "0.3.0", id: "run-1", name: "lamp", saved: false, reason });
    assert.ok(report.startsWith(WARNING + "Not saved: " + reason + ".\n"), report.slice(0, 300));
    assert.match(report, /\n\nEnd of report\. \d+ lines\. Not saved\.$/);
    assert.ok(!/run-1|store\/runs\/|NOT CHECKED/.test(report));
  }
});

test("the report needs no installed package", () => {
  const dir = mkdtempSync(join(tmpdir(), "discern-report-"));
  try {
    mkdirSync(join(dir, "tools"));
    for (const name of readdirSync(new URL("tools/", root)).filter((one) => one.endsWith(".mjs"))) cpSync(new URL("tools/" + name, root), join(dir, "tools", name));
    cpSync(new URL("VERSION", root), join(dir, "VERSION"));
    writeFileSync(join(dir, "rec.json"), JSON.stringify(recordOf("price-over-the-limit")));
    writeFileSync(join(dir, "run.mjs"), 'import { readFileSync } from "node:fs";\nimport { renderReport } from "./tools/render.mjs";\nprocess.stdout.write(renderReport(JSON.parse(readFileSync("rec.json", "utf8"))));\n');
    const { stdout, stderr } = spawnSync(process.execPath, ["run.mjs"], { cwd: dir, encoding: "utf8" });
    assert.ok(stdout.startsWith("**WARNING: ") && stdout.includes("\n## Offers\n") && stdout.endsWith(" lines. Not saved."), stderr);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("the lines about checks and about changes since the save are in the report", () => {
  const delivered = { broken: ["price.max"], sources: 1, confidence: 0.7, price: null, policy: "pick" };
  const report = reportOf(PLAIN, undefined, { session: { checks: 2 }, delivered });
  for (const line of ["- The agent ran 2 checks.", "- When this run was saved, 1 rule was broken (price). The present rules find none.", "- Changed since the save: sources 1 → 2; the price changed."])
    assert.equal(lineWith(report, line).length, 1, line);
});

// --- Through the command finish -----------------------------------------------------------------------------------------------------

/** A new store. "draft" writes the record of a request, and "run" gives the exit code of a command and each text that it printed. */
async function newStore(t) {
  const { main } = await import("../discern.mjs"), dir = mkdtempSync(join(tmpdir(), "discern-finish-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const draft = (name, rec, store = dir) => { mkdirSync(join(store, "runs/drafts", name), { recursive: true }); writeFileSync(join(store, "runs/drafts", name, "record.json"), JSON.stringify(rec)); };
  const run = (command, name, minute, given) => {
    const out = [], { log } = console;
    console.log = (text) => out.push(text);
    try { return { code: main([command, name, "--store", dir], { now: "2026-12-24T10:0" + minute + ":00.000Z", ...given }), out }; } finally { console.log = log; }
  };
  return { dir, draft, run };
}

test("finish on a draft above the price limit opens with the warning, also if the save fails and without the packages", async (t) => {
  const { dir, draft, run } = await newStore(t), rec = recordOf("price-over-the-limit"), WARNING = '**WARNING: "Alder Quiet 5" costs 398 USD and your limit is 350 USD.** ';
  draft("lamp", rec);
  const failed = run("finish", "lamp", 1, { rename: (from, to) => { if (to.endsWith(".md")) throw Object.assign(new Error("x"), { code: "EIO" }); renameSync(from, to); } });
  const { code, out: [place, , saved] } = run("finish", "lamp", 2), [, id] = place.match(/^Saved report: .*runs\/(.+)\.md$/);
  assert.deepEqual([failed.code, code], [3, 0]);
  assert.ok(saved.startsWith(WARNING + "Run " + id + ", saved by Discern ") && saved.endsWith(" lines. Saved in runs/" + id + ".md in the store."), saved);
  assert.equal(readFileSync(join(dir, "runs", id + ".md"), "utf8"), saved + "\n");

  // A copy of the program without node_modules.
  const copy = join(dir, "copy");
  for (const name of ["tools", "schemas", "VERSION", "package.json"]) cpSync(new URL(name, root), join(copy, name), { recursive: true });
  draft("lamp", rec, join(copy, "store"));
  const { status, stdout, stderr } = spawnSync(process.execPath, ["tools/discern.mjs", "finish", "lamp"], { cwd: copy, encoding: "utf8" });
  assert.deepEqual([status, stderr], [3, ""]);
  for (const [report, reason] of [
    [failed.out[0], "the folder cannot be written (EIO)"],
    [stdout.split("\nNot saved: ")[0], 'the data format was not tested. Run "npm install" in the Discern folder, then run the same command again'],
  ]) {
    assert.ok(report.startsWith(WARNING + "Not saved: " + reason + ".\n\n**Pick: "), report);
    assert.match(report, /\n\nEnd of report\. \d+ lines\. Not saved\.$/);
    assert.ok(!/\d{8}T\d{6}Z|runs\/|NOT CHECKED/.test(report), report);
  }
});

test("the printed report and its file name the checks, the changes and the earlier work, also after reindex", async (t) => {
  const { dir, draft, run } = await newStore(t), { rebuildIndex } = await import("../store.mjs"), over = recordOf("price-over-the-limit");
  draft("first", over);
  const [, earlier] = run("finish", "first", 1).out[0].match(/runs\/(.+)\.md$/);
  draft("open", over);
  run("check", "open", 2);
  draft("mine", over);
  run("check", "mine", 3);
  over.framed_requirements.budget.max = 400;
  draft("mine", over);
  run("check", "mine", 4);
  const { code, out: [place, , report] } = run("finish", "mine", 5), path = join(dir, "runs", place.match(/runs\/(.+)$/)[1]);
  const lines = [
    "- The agent ran 2 checks.", "- Changed after the first check: price limit: 350 → 400", "- An earlier check of this request was not finished. It had 1 broken rule (price).",
    "- An earlier run of this request is saved as " + earlier + ". It had 1 broken rule (price).",
  ].map((line) => "- " + mdText(line.slice(2)));
  assert.equal(code, 0);
  for (const again of [false, true]) {
    if (again) rebuildIndex({ storeDir: dir });
    const file = readFileSync(path, "utf8");
    for (const text of [report, file]) assert.ok(text.split("\n## ")[0].includes("\n" + lines.join("\n") + "\n"), text.split("\n## ")[0]);
    assert.equal(file, report + "\n");
  }
});

test("if no check ran, the changes are the ones after the first report, which was not saved", async (t) => {
  const { draft, run } = await newStore(t), rec = recordOf("price-over-the-limit");
  draft("lamp", rec);
  const first = run("finish", "lamp", 1, { rename: (from, to) => { if (to.endsWith(".md")) throw Object.assign(new Error("x"), { code: "EIO" }); renameSync(from, to); } });
  rec.framed_requirements.budget.max = 400;
  draft("lamp", rec);
  const second = run("finish", "lamp", 2), factsAbout = (report) => report.split("\n## ")[0].split("\n").filter((line) => /^- (?:The agent ran|Changed after)/.test(line));
  const NO_CHECK = "- The agent ran no check before this report" + "\\.";
  assert.deepEqual([first.code, second.code], [3, 0]);
  assert.deepEqual(factsAbout(first.out[0]).map((line) => line.replace(/\\?\.$/, "\\.")), [NO_CHECK]);
  assert.deepEqual(factsAbout(second.out[2]).slice(1), ["- " + mdText("Changed after the first report: price limit: 350 → 400")]);
});

test("a hostile text stays a text in what check and finish print and in the saved report", async (t) => {
  const { dir, draft, run } = await newStore(t);
  for (const [i, { name, text, short = text }] of TEXTS.bad.entries()) {
    const request = "a-" + i;
    draft(request, fullRecord("Plain"));
    run("check", request, 1);
    draft(request, fullRecord(text, short)); // so the changes hold the text too
    const check = run("check", request, 2), finish = run("finish", request, 3), [place, page, report] = finish.out;
    assert.equal(finish.code, 0, name + ": " + finish.out.at(-1));
    assert.ok(report.includes("\n- " + mdText("Changed after the first check: ").trim()), name);
    assert.deepEqual([...faultsOf(report, text), ...faultsOf(report, short)], [], name);
    assert.equal(readFileSync(join(dir, "runs", place.match(/runs\/(.+)$/)[1]), "utf8"), report + "\n", name);
    // The lines of check go to the agent and are no Markdown. No text may make a line of its own there or hide a sign.
    for (const line of [...check.out, place, page, ...finish.out.slice(3)]) assert.doesNotMatch(line, /[\u0000-\u001f\u007f-\u009f\u061c\u200b\u2028-\u202e\u2060\u2066-\u2069\ufeff]|\p{Surrogate}/u, name);
  }
});

// --- Price of the pick --------------------------------------------------------------------------------------------------------------

test("the price near the top is one of the pick, and only a good one", () => {
  const shape = (confidence, named) => (rec) => {
    rec.offers = [rec.offers[1], rec.offers[0]]; // the cheaper one is for the runner-up
    offer(rec, 1, { offer_confidence: confidence });
    if (!named) for (const one of rec.offers) { delete one.product; delete one.maker; }
  };
  const lineTwo = (...args) => reportOf(PLAIN, shape(...args)).split("\n\n")[1];
  for (const args of [[0.45, true], [0.6, false], [0.45, false]]) {
    assert.ok(lineTwo(...args).endsWith("Price of the pick: not established."), lineTwo(...args));
    assert.ok(!/199|ShopR|298|ShopQ/.test(lineTwo(...args)));
  }
  assert.ok(lineTwo(0.6, true).endsWith("Price of the pick: 298 USD at ShopQ (verify at checkout)."));
  assert.ok(!reportOf(PLAIN).includes("Best price"));
});

// --- What a withheld state hides --------------------------------------------------------------------------------------------------

const SHOP = "Quarrel Goods", ADDRESS = "https://quarrel-goods.example/item", TYPED = "Sold for 731.5 USD at Quarrel Goods, see " + ADDRESS;
const SECRET = /731|quarrel/i, PICK_LABEL = /Pick:|Pick —|\(pick\)/;
/** Types amount and shop of the first product into every text about it. */
function typeSecrets(rec) {
  const [{ evidence, filter_results: results, durable_ids: ids }] = rec.candidates;
  offer(rec, 0, { merchant: SHOP, url: ADDRESS, price: 731.5, returns: TYPED, warranty: TYPED });
  rec.framed_requirements.budget.max = 900;
  Object.assign(rec, { rationale: "It is quiet. " + TYPED, pick_basis: { kind: "price", note: TYPED } });
  Object.assign(rec.value_assessment, { summary: TYPED, value_per_dollar: TYPED });
  rec.triage.depth_reason = TYPED;
  for (const one of evidence) one.claim = TYPED;
  for (const one of results) one.detail = TYPED;
  Object.assign(ids, { unresolved: true, unresolved_reason: TYPED });
  const [{ fundamentals_card: card }] = rec.shortlist;
  card.summary = TYPED;
  for (const one of card.fundamentals) one.finding = TYPED;
  rec.shortlist[0].counterevidence = [{ kind: "defect", detail: TYPED, source: ADDRESS }];
}
/** The lines of a report but for the two exceptions: the address of a removal and the search record. */
const withoutExceptions = (report) => report.split("\n").filter((line) => !/Removed for a recall: |^- "[^"]*" by [^:]*: Removed|^(?:Sources hit|Failed\/blocked): /.test(line)).join("\n");

const WITHHELD = {
  removed: ["pick-recalled"], unproven: ["safety-no-test"], insufficient: ["not-enough-evidence-with-a-pick"],
  unmatched: ["pick-fits-no-candidate"], none: ["outcome-no-pick"], failed: [PLAIN, STOPPED],
};
test("no withheld state shows the price, the shop or the label of the pick, whatever text holds them", () => {
  for (const [policy, [name, rules]] of Object.entries(WITHHELD)) {
    const { report, result, rec } = made(recordOf(name, (one) => {
      typeSecrets(one);
      // Without a pick no product is a finalist, so its own texts are those of any product. A pick that fits no product has
      // the texts in an entry of the shortlist and in an offer that fit no product.
      if (policy === "none") { one.offers.shift(); one.candidates[0] = recordOf(name).candidates[0]; one.shortlist[0] = recordOf(name).shortlist[0]; }
      if (policy === "unmatched") {
        const { product, maker } = one.pick;
        offer(one, 0, { product, maker, durable_ids: undefined });
        Object.assign(one.shortlist[0], { product, maker });
        one.candidates[0] = recordOf(name).candidates[0];
      }
      one.search_universe.sources_hit.push(ADDRESS);
    }), rules);
    assert.deepEqual([result.policy, result.withheld], [policy, true], name);
    const text = withoutExceptions(report);
    assert.ok(!SECRET.test(text), policy + ": " + text.split("\n").filter((line) => SECRET.test(line)).join("\n"));
    assert.ok(!PICK_LABEL.test(text), policy);
    assert.ok(lineWith(report, "Sources hit: ")[0].includes(ADDRESS), "the search record stays");
    // The reasons do not print. The report says where they are.
    assert.equal(partOf(report, "Reasons"), "The agent's reasons are in the saved record: store/runs/run-1.json.", policy);
    assert.ok(!report.includes("It is quiet.") && !/Why it wins|### Value|Full reasoning/.test(report));
    assert.ok(rec.rationale.includes("731.5"));
  }
  const { report } = made(recordOf(PLAIN, typeSecrets), { result: resultNotTested([]) });
  assert.ok(!SECRET.test(withoutExceptions(report)) && !PICK_LABEL.test(report));
});

test("one tied product without a proof of its safety hides price, shop and reasons of all tied products", () => {
  for (const [policy, name, rules] of [["unproven", "tie-with-one-unproven-product"], ["failed", "tie-of-two", STOPPED]]) {
    const { report, result } = made(recordOf(name, (rec) => { typeSecrets(rec); rec.search_universe.sources_hit.push(ADDRESS); }), rules);
    assert.deepEqual([result.policy, result.view.finalists], [policy, ["p1", "p2"]]);
    assert.ok(!SECRET.test(withoutExceptions(report)) && !/ShopR|\b199\b/.test(withoutExceptions(report)) && !PICK_LABEL.test(report), report);
    assert.equal(partOf(report, "The grid").split("The text is in the record.").length, 1 + result.view.products.slice(0, 2).flatMap((one) => one.evidence).length);
  }
});

test("the address of a removal prints also if its site is a shop that sells the pick", () => {
  const { report, result } = made(recordOf(PLAIN, (rec) => { typeSecrets(rec); recall(rec, 0, { source_url: "https://quarrel-goods.example/recall" }); }));
  assert.equal(result.policy, "removed");
  assert.equal(partOf(report, "Removed products").split("\n")[0], '- "Alder Quiet 5" by Alder: Removed for a recall. Page: `https://quarrel-goods.example/recall`');
  assert.ok(!SECRET.test(withoutExceptions(report)));
});

test("the grid shows of a finalist only what a withheld state permits", () => {
  // The proof for the heater is a review on the site of the shop that sells it.
  const { report, result } = made(recordOf("safety-no-test", (rec) => {
    typeSecrets(rec);
    const [claim, second] = rec.candidates[0].evidence;
    Object.assign(claim.provenance, { url: ADDRESS, owner: "Buyer", source_class: "retailer_user_review" });
    Object.assign(second, { affiliate_or_sponsored_flag: true, claim_confidence: 0.99 });
    rec.search_universe.sources_hit.push(ADDRESS);
  }));
  assert.equal(result.policy, "unproven");
  const [own, rival] = partOf(report, "The grid").split(/\n(?=\d+\. )/);
  assert.equal(own, [
    "1. Alder Quiet 5 by Alder — fundamentals 0.80 · independent sources: " + result.view.products[0].sources.shown,
    "   - The text is in the record. — moderate (0.70). Page: 2026-08, opened.",
    "   - The text is in the record. — moderate (0.79; the agent stated 0.99, the page is paid). Page: 2026-08, opened.",
  ].join("\n"));
  assert.ok(rival.includes("   - A solid pair.\n   - It blocks low noise and ran for 31 hours. — moderate (0.70). Page: `https://lab-two.example/birch-hush`, 2026-08, opened."), rival);
});

test("a caveat keeps its warning in a withheld state, and as it was typed in the others", () => {
  const caveats = ["Fire risk. Still available for 298 USD at ShopQ.", "Fire risk. Still available for 2\u200b98 USD at Shop\u200bQ.", "Keep 30 cm from curtains.", "Price: 30."];
  const change = (rec) => { rec.caveats = caveats; offer(rec, 0, { price: 298 }); rec.offers.push({ ...rec.offers[0], price: 30 }); };
  const shown = ["- Fire risk. Still available for \\[withheld\\] at \\[withheld\\].", "- Fire risk. Still available for \\[withheld\\] at \\[withheld\\].", "- Keep 30 cm from curtains.", "- Price: \\[withheld\\]."].join("\n");
  for (const state of ["removed", "unproven", "insufficient", "failed"]) {
    const [name, rules] = WITHHELD[state];
    assert.equal(partOf(reportOf(name, change, rules), "Caveats"), shown, state);
  }
  assert.equal(partOf(reportOf(PLAIN, change, { result: resultNotTested([]) }), "Caveats"), shown);
  assert.equal(partOf(reportOf(PLAIN, change), "Caveats"), caveats.map((one) => "- " + mdText(one)).join("\n"));
  // One that nobody can see is still named, in each state.
  for (const name of [PLAIN, "pick-recalled"]) assert.equal(partOf(reportOf(name, (rec) => { rec.caveats = ["", "\u200b", "  ", "ok"]; }), "Caveats"), "- ⚠ unavailable\n- ⚠ unavailable\n- ⚠ unavailable\n- ok");
});

test("a caveat hides amount and shop of the removed product whose name the pick has", () => {
  const caveats = ["Fire risk. Still available for 298 USD at ShopQ, or for 199 USD at ShopR."];
  const change = (rec) => { rec.caveats = caveats; };
  const { report, result } = made(recordOf("pick-with-the-name-of-a-recalled-product", change));
  assert.deepEqual([result.policy, result.view.finalists], ["removed", []]);
  assert.equal(partOf(report, "Caveats"), "- Fire risk. Still available for \\[withheld\\] at \\[withheld\\], or for 199 USD at ShopR.");
  // A pick that only fits no product has no price of its own, so each product keeps what stands under its name.
  assert.equal(partOf(reportOf("pick-fits-no-candidate", change), "Caveats"), "- " + mdText(caveats[0]));
  assert.equal(partOf(reportOf(PLAIN, (rec) => { rec.pick.maker = "Fir"; change(rec); }), "Caveats"), "- " + mdText(caveats[0]));
});

test("the pick section has a heading for each state", () => {
  const of = (name, change, ctx) => headings(reportOf(name, change, ctx)).slice(2, 7);
  assert.deepEqual(of(PLAIN).slice(0, 4), ["## Pick — Alder Quiet 5 by Alder", "### Why it wins", "### Value", "### Full reasoning"]);
  assert.deepEqual(of("tie-of-two"), ["## Tied products", "### Alder Quiet 5 by Alder", "#### Why it wins", "### Birch Hush by Birch", "#### Why it wins"]);
  for (const [name, rules] of Object.values(WITHHELD)) assert.equal(of(name, undefined, rules)[0], "## Reasons", name);
  const drafts = [[{ name: "lamp" }, "the draft: store/runs/drafts/lamp/record.json"], [{ name: null }, "the record"], [{ name: "lamp", store: "/elsewhere" }, "the draft: runs/drafts/lamp/record.json in the store"]];
  for (const [ctx, place] of drafts) assert.equal(partOf(reportOf("pick-recalled", undefined, { saved: false, reason: "this is a draft", ...ctx }), "Reasons"), "The agent's reasons are in " + place + ".");
  // Without rationale, value text and card there is nothing to name.
  const { report } = made(load("evals/golden/safety-supplement.json"));
  assert.ok(partOf(report, "Reasons") === null && !report.includes("The agent's reasons"));
  assert.equal(partOf(reportOf("light-without-features", (rec) => { rec.shortlist = []; delete rec.rationale; delete rec.value_assessment; }), "Pick"), null);
  // One of the three is enough: the buyer must read that there are reasons.
  const withOnly = (kept) => partOf(reportOf("not-enough-evidence-with-a-pick", (rec) => {
    if (kept !== "rationale") delete rec.rationale;
    if (kept !== "value text") delete rec.value_assessment;
    if (kept !== "card") rec.shortlist.shift();
  }), "Reasons");
  for (const kept of ["rationale", "value text", "card"]) assert.equal(withOnly(kept), "The agent's reasons are in the saved record: store/runs/run-1.json.", kept);
  assert.equal(withOnly("nothing"), null);
  // With the switch off, price and reasons stand below the warning.
  const switches = { WITHHOLD_WHEN_UNSAFE: false };
  for (const name of ["pick-recalled", "safety-no-test"]) {
    const shown = reportOf(name, typeSecrets, { switches });
    assert.match(shown, /^\*\*WARNING: /);
    assert.ok(shown.split("\n\n")[1].endsWith("Price of the pick: 731.50 USD at Quarrel Goods (verify at checkout)."));
    assert.deepEqual(headings(shown).slice(2, 6), ["## Not recommended — Alder Quiet 5 by Alder", "### Why it wins", "### Value", "### Full reasoning"], name);
    assert.ok(partOf(shown, "Offers").includes("Quarrel Goods — 731.50 USD"));
  }
  assert.equal(of("tie-with-one-unproven-product", undefined, { switches })[0], "## Not recommended — Birch Hush by Birch");
});

test("a store outside the Discern folder is not named, also on another drive", () => {
  const drive = fileURLToPath(root)[0].toUpperCase() === "D" ? "E" : "D";
  for (const store of ["/elsewhere/someone/store", ...(process.platform === "win32" ? [drive + ":\\Users\\someone\\store"] : [])]) {
    const report = reportOf("pick-recalled", undefined, { store });
    assert.ok(report.endsWith(" lines. Saved in runs/run-1.md in the store.") && !report.includes("someone"), report.split("\n").at(-1));
    assert.equal(partOf(report, "Reasons"), "The agent's reasons are in the saved record: runs/run-1.json in the store.");
  }
});

test("reasons keep their paragraphs, and an entry with no answer is no reason", () => {
  const report = reportOf(PLAIN, (rec) => {
    rec.rationale = "First.\r\nStill\nfirst.\n\n# Second\r\n\r\nThird.\n \t\n- Fourth.\n\n\n";
    rec.value_assessment.value_per_dollar = "good";
    rec.shortlist[0].fundamentals_card.fundamentals = [
      { dimension: "battery life", finding: "31 hours.", level: 4 }, { dimension: "comfort", finding: "Nobody looked.", level: null, unknown_reason: "not_checked" },
      { dimension: "noise cancelling", finding: "Reviews differ.", level: 3, unknown_reason: "conflict" }, { dimension: "weight", finding: " \u200b", level: 3 }, { dimension: "cable", finding: "It is short." },
    ];
  });
  assert.equal(partOf(report, "Pick"), [
    "A solid pair.", "### Why it wins", "- **battery life** — 31 hours.\n- **noise cancelling** — Reviews differ.\n- **cable** — It is short.",
    "### Value", "A fair price. (value-per-dollar: good)", "### Full reasoning", "First. Still first.", "\\# Second", "Third.", "\\- Fourth.",
  ].join("\n\n"));
  assert.ok(!reportOf(PLAIN, (rec) => { rec.shortlist[0].fundamentals_card.fundamentals = [{ dimension: "comfort", finding: "", level: 4 }]; }).includes("Why it wins"));
});

// --- Removed products, grid and runners-up -----------------------------------------------------------------------------------------

test("a removed product stands in its own list and in no other part", () => {
  const report = reportOf(PLAIN);
  assert.equal(partOf(report, "Removed products"), '- "Cedar Calm" by Cedar: Removed for a recall. Page: `https://recalls.example/notice-1`');
  for (const title of ["How they compare", "Pick", "The grid", "Runners-up"]) assert.ok(!partOf(report, title).includes("Cedar"), title);
  assert.ok(!/ShopS|249/.test(withoutExceptions(report)));
  assert.equal(partOf(report, "Offers").split("\n").at(-1), 'Not shown, because the product was removed: 1 offer of "Cedar Calm".');
  // It stands there without a recommendation too.
  const none = reportOf(PLAIN, (rec) => { Object.assign(rec, { outcome: "INSUFFICIENT_EVIDENCE", reason_code: "THIN_EVIDENCE" }); });
  assert.ok(none.includes("**No recommendation.**"));
  assert.equal(partOf(none, "Removed products"), partOf(report, "Removed products"));
  // A removed runner-up is no runner-up.
  const runnerUp = reportOf("runner-up-recalled", (rec) => { rec.offers.push({ ...rec.offers[1], price: 205 }); });
  assert.equal(partOf(runnerUp, "Runners-up"), null);
  assert.ok(partOf(runnerUp, "Removed products").includes('"Birch Hush" by Birch: ') && !/ShopR|199|205/.test(withoutExceptions(runnerUp)));
  assert.ok(partOf(runnerUp, "Offers").endsWith('Not shown, because the product was removed: 2 offers of "Birch Hush".'), partOf(runnerUp, "Offers"));
});

test("a removed product that is no candidate stands only in the list of removed products", () => {
  const entry = (product, kind, detail) => ({ product, fundamentals_card: { summary: "Loud marker.", fundamentals_score: 0.9, fundamentals: [] }, counterevidence: kind ? [{ kind, detail, source: "Lab" }] : [] });
  const { report, result } = made(recordOf(PLAIN, (rec) => {
    // "glow pro" is another entry of the product that the entry before it removes.
    rec.shortlist.push(entry("Glow Pro", "recall", "Fire."), entry("glow pro"), entry("Fir Two", "dealbreaker", "It hums."), entry("Elm One"));
    rec.runners_up.push({ product: "Glow Pro", maker: "Glow" }, { product: "Elm One", maker: "Elm" });
    rec.offers.push({ ...rec.offers[0], product: "Glow Pro", maker: "Glow", merchant: "ShopG", durable_ids: undefined });
  }));
  assert.equal(result.view.removed.filter((one) => one.key === null).length, 2);
  const removed = partOf(report, "Removed products"), grid = partOf(report, "The grid");
  assert.ok(/^- "Glow Pro".*recall/m.test(removed) && /^- "Fir Two".*/m.test(removed), removed);
  assert.ok(!/glow|fir two/i.test(grid + partOf(report, "Runners-up")), grid);
  assert.ok(!report.includes("ShopG") && partOf(report, "Offers").includes('1 offer of "Glow Pro"'), partOf(report, "Offers"));
  // The same name of another maker is another product, and nobody removed that one.
  const other = partOf(reportOf(PLAIN, (rec) => { rec.shortlist.push({ ...entry("Glow Pro", "recall", "Fire."), maker: "Glow" }, { ...entry("Glow Pro"), maker: "Elm" }); }), "The grid");
  assert.ok(other.includes("Glow Pro by Elm — fundamentals 0.90") && !other.includes("Glow Pro by Glow"), other);
  // An entry that fits no product and that nobody removed says so.
  assert.ok(grid.includes("Elm One — fundamentals 0.90 · independent sources: 0\n   - does not fit one product of this run\n   - Loud marker."), grid);
  assert.equal(partOf(report, "Runners-up"), "- Birch Hush by Birch\n- Elm One by Elm — does not fit one product of this run");
});

test("an offer that can mean a removed product prints in no list, and another one does", () => {
  const NUMBER = "4006381333931", PICKS = "036000291452";
  // Cedar Calm is a recalled candidate. Glow Pro was recalled too, and only the shortlist names it.
  const offersWith = (one, change = () => {}) => partOf(reportOf(PLAIN, (rec) => {
    rec.candidates[0].durable_ids.gtin = PICKS;
    rec.shortlist.push(looseEntry("Glow Pro", "Glow", { kind: "recall", gtin: NUMBER, model_no: "GP5X" }));
    rec.offers = [rec.offers[0], { ...rec.offers[0], product: undefined, maker: undefined, merchant: "ShopG", price: 59, ...one }];
    change(rec);
  }), "Offers");
  const elm = (rec) => addCandidate(rec, "Glow Pro", "Elm"), fir = (rec) => rec.shortlist.push(looseEntry("Glow Pro", "Fir", { kind: "recall" }));
  for (const [name, one, change] of [
    ["Glow Pro", { product: "Glow Pro", maker: "Glow" }], ["Glow Pro", { product: "Glow Pro" }], ["Glow Pro", { product: "glow  pro™", maker: "Glow Inc." }],
    // Another product of the run with this name does not hide that this one was removed.
    ["Glow Pro by Glow", { product: "Glow Pro", maker: "Glow" }, elm], ["Glow Pro by Glow", { product: "Glow Pro", maker: "Glow" }, fir], ["Glow Pro by Fir", { product: "Glow Pro", maker: "Fir" }, fir],
    // A number names the product as well as a name does, whatever the maker is.
    ["Glow Pro", { durable_ids: { gtin: NUMBER } }], ["Glow Pro", { product: "Glow Pro Headset", maker: "Glow", durable_ids: { upc: "0" + NUMBER } }],
    ["Cedar Calm", { product: "Birch Hush", maker: "Birch", durable_ids: { gtin: "96385074" } }, (rec) => { rec.candidates[2].durable_ids.gtin = "96385074"; }],
    ["Glow Pro", { maker: "Glow", durable_ids: { model_no: "GP5X" } }],
    // It names the recalled candidate, with the number of the pick. And a name without a maker can mean the recalled one of two candidates.
    ["Cedar Calm", { product: "Cedar Calm", maker: "Cedar", durable_ids: { gtin: PICKS } }], ["Cedar Calm by Cedar", { product: "Cedar Calm" }, (rec) => addCandidate(rec, "Cedar Calm", "Elm")],
    // The recall names a model number and no maker, so it counts for both candidates with this number. The offer has the name of that entry.
    ["Cedar Calm", { product: "Marlin 5" }, (rec) => {
      addCandidate(rec, "Elm One", "Elm");
      for (const one of [rec.candidates[2], rec.candidates.at(-1)]) one.durable_ids.model_no = "CC3";
      rec.shortlist.push(looseEntry("Marlin 5", undefined, { kind: "recall", model_no: "CC3" }));
    }],
  ]) {
    const part = offersWith(one, change);
    assert.ok(!/ShopG|\b59\b/.test(part), JSON.stringify(one) + "\n" + part);
    assert.equal(part.split("\n").at(-1), 'Not shown, because the product was removed: 1 offer of "' + name + '".');
  }
  const year = (rec) => { rec.shortlist.at(-1).durable_ids.model_no = "2025"; };
  for (const [label, one, change] of [
    ["", {}], ["Glow Pro by Elm: ", { product: "Glow Pro", maker: "Elm" }], ["Cedar Calm by Elm: ", { product: "Cedar Calm", maker: "Elm" }], ["Glow Max by Glow: ", { product: "Glow Max", maker: "Glow" }],
    ["Glow Max by Glow: ", { product: "Glow Max", maker: "Glow", durable_ids: { model_no: "2025" } }, year], // two products of one year
  ]) {
    const part = offersWith(one, change);
    assert.ok(part.includes("\n### Offers that fit no product\n- " + label + "ShopG — 59 USD") && !part.includes("Not shown"), JSON.stringify(one) + "\n" + part);
  }
  // The pick itself was removed: the offer can be for the product above, so it is counted like each other one that fits no product.
  const own = offersWith({ product: "Alder Quiet 5", maker: "Alder", durable_ids: { gtin: "96385074" } }, (rec) => { recall(rec, 0); addCandidate(rec, "Elm One", "Elm"); rec.candidates.at(-1).durable_ids.gtin = "96385074"; });
  assert.equal(own, "1 offer fits no product. It is not shown, because it can be for the product above.");
});

test("the grid has no row for an entry that can mean a removed product, and one for a product of another maker", () => {
  const rowsWith = (...entries) => partOf(reportOf(PLAIN, (rec) => { rec.candidates[0].durable_ids.gtin = "036000291452"; rec.shortlist.push(...entries); }), "The grid").split("\n").filter((line) => /^\d/.test(line)).map((line) => line.replace(/^\d+\. | — .*/g, ""));
  const REST = ["Alder Quiet 5 by Alder", "Birch Hush by Birch"], glow = (maker, ids) => looseEntry("Glow Pro", maker, { kind: "recall", ...ids });
  for (const entries of [
    [glow("Glow"), looseEntry("Glow Pro")], [glow("Glow"), looseEntry("Glow Pro", "Glow Inc.")], [glow(), looseEntry("Glow Pro", "Glow")], [looseEntry("Glow Pro", "Glow Inc."), glow("Glow")],
    [glow("Glow", { gtin: "4006381333931" }), looseEntry("Glow Headset", "Glow", { gtin: "4006381333931" })],
    // The entry has the name and the maker of the recalled candidate, and the number of the pick.
    [looseEntry("Cedar Calm", "Cedar", { gtin: "036000291452" })],
    // The third entry is the product of the second one, and that one has the name of the recalled product.
    [glow("Glow"), looseEntry("Glow Pro", "Glow Inc.", { gtin: "4006381333931" }), looseEntry("Glow Max", "Glow Inc.", { gtin: "4006381333931" })],
    // Without a name that a person can read.
    [looseEntry("™", "Glow", { kind: "recall" })],
  ]) assert.deepEqual(rowsWith(...entries), REST, JSON.stringify(entries.map((one) => [one.product, one.maker])));
  assert.deepEqual(rowsWith(glow("Glow"), looseEntry("Glow Pro"), looseEntry("Glow Pro", "Elm")), ["Glow Pro by Elm", ...REST]);
  assert.deepEqual(rowsWith(glow("Glow", { model_no: "2025" }), looseEntry("Glow Max", "Glow", { model_no: "2025" })), ["Glow Max by Glow", ...REST]);
});

test("one listing has the same answer as a candidate, an offer, an entry of the shortlist and a runner-up", () => {
  const LOUD = { fundamentals_card: { summary: "Loud marker.", fundamentals_score: 0.9, fundamentals: [] }, counterevidence: [] };
  // Cedar Calm is the recalled candidate, and Glow Pro was removed by an entry of the shortlist that fits no candidate.
  const placesOf = (listing, kind, maker) => {
    const run = (change) => made(recordOf(PLAIN, (rec) => {
      Object.assign(rec.candidates[2], { maker });
      Object.assign(rec.candidates[2].durable_ids, { model_no: "CC3" });
      rec.candidates[2].filter_results = rec.candidates[2].filter_results.map((one) => (one.result === "breaks" ? { ...one, kind } : one));
      rec.shortlist.push(looseEntry("Glow Pro", "Glow Corporation", { kind, model_no: "GP-500" }));
      change(rec);
    }));
    const one = { product: "Zephyr", ...listing };
    const candidate = run((rec) => { rec.candidates.push({ ...structuredClone(rec.candidates[1]), ...one }); }).result.view.products.at(-1).removed;
    const offers = partOf(run((rec) => { rec.offers.push({ ...rec.offers[0], ...one, merchant: "ShopG", price: 59 }); }).report, "Offers");
    const grid = partOf(run((rec) => { rec.shortlist.push({ ...LOUD, ...one }); }).report, "The grid");
    const runners = partOf(run((rec) => { rec.runners_up.push(one); }).report, "Runners-up");
    return [candidate, !/ShopG|\b59\b/.test(offers) && offers.includes("Not shown"), !grid.includes("Loud marker."), !runners.includes(one.product)];
  };
  const ids = (model_no) => ({ durable_ids: { model_no } });
  for (const [listing, maker = "Cedar", isGone = true] of [
    [{ product: "Cedar Calm", maker: "Cedar Electronics Inc." }, "Cedar Corporation"], [{ product: "Cedar Calm CC3", maker: "Cedar" }],
    [{ maker: "Cedar", ...ids("CC-3") }], [{ maker: "Cedar", ...ids("CC3/B") }], [{ maker: "Cedar Electronics Inc.", ...ids("CC 3") }, "Cedar Corporation"],
    [{ product: "Glow Pro", maker: "Glow Electronics Inc." }], [{ product: "Glow GP500", maker: "Glow" }], [{ maker: "Glow", ...ids("GP500/B") }],
    [{ product: "Cedar Calm", maker: "Elm" }, "Cedar", false], [{ maker: "Elm", ...ids("CC-3") }, "Cedar", false], [{ maker: "Cedar", ...ids("CC4") }, "Cedar", false],
    [{ maker: "Glow", ...ids("GP-600") }, "Cedar", false],
  ]) {
    // A runner-up that fits no product and has the name of a removed one is always left out, whoever the maker is.
    const hasName = ["Cedar Calm", "Glow Pro"].includes(listing.product);
    assert.deepEqual(placesOf(listing, "recall", maker), [isGone, isGone, isGone, isGone || hasName], "recall: " + JSON.stringify([listing, maker]));
    // A broken limit stays with its product: another spelling of the maker or of the model number is another product.
    assert.deepEqual(placesOf(listing, "dealbreaker", maker), [false, false, false, hasName], "limit: " + JSON.stringify([listing, maker]));
  }
});

test("the grid shows each product with its claims, best first", () => {
  const { report } = made(recordOf(PLAIN, (rec) => {
    rec.shortlist[1].counterevidence = [{ kind: "defect", detail: "Loose hinge.", source: "https://lab-two.example/hinge" }, { kind: "other", detail: "Heavy." }];
    rec.shortlist[1].fundamentals_card.fundamentals_score = 0.9;
    rec.pick_basis = { kind: "price" };
  }));
  assert.equal(partOf(report, "The grid"), [
    "1. Birch Hush by Birch — fundamentals 0.90 · independent sources: 2", "   - A solid pair.",
    "   - It blocks low noise and ran for 31 hours. — moderate (0.70). Page: `https://lab-two.example/birch-hush`, 2026-08, opened.",
    "   - Users wear it for a day. — moderate (0.70). Page: `https://forum-two.example/birch-hush`, 2026-08, opened.",
    "   - counterevidence (defect): Loose hinge. — source: `https://lab-two.example/hinge`", "   - counterevidence (other): Heavy.",
    "2. Alder Quiet 5 by Alder — fundamentals 0.80 · independent sources: 2",
    "   - It blocks low noise and ran for 31 hours. — moderate (0.70). Page: `https://lab-one.example/alder-quiet-5`, 2026-08, opened.",
    "   - Users wear it for a day. — moderate (0.70). Page: `https://forum-one.example/alder-quiet-5`, 2026-08, opened.",
  ].join("\n"));
  // Nobody looked at the product in detail, so it has no score. A pick that is not in the shortlist is in the grid too.
  const light = partOf(reportOf("light-pick-not-in-the-shortlist"), "The grid");
  assert.match(light, /^\d\. Alder Quiet 5 by Alder — not scored · independent sources: \d$/m);
  // From the tenth row on the list below a row begins one column further right.
  const many = partOf(reportOf(PLAIN, (rec) => {
    for (let i = 1; i <= 10; i++) rec.shortlist.push({ product: "Loose " + i, fundamentals_card: { summary: "Row " + i, fundamentals_score: 0.1, fundamentals: [] } });
  }), "The grid");
  assert.match(many, /\n10\. Loose \d+ .*\n {4}- does not/);
});

test("a value of the wrong type is counted, named or left out, and each text of it stays a text", () => {
  const HOSTILE = "![x](https://track.example/p)";
  const rec = (count = 0) => recordOf(PLAIN, (one) => {
    const loose = looseEntry("Elm One", "Elm");
    Object.assign(loose.fundamentals_card, { summary: {}, fundamentals_score: "0.9" });
    loose.counterevidence = [{ kind: HOSTILE, detail: "Loud.", source: 7 }, { detail: "Heavy." }];
    one.shortlist[0].fundamentals_card.summary = [{}];
    one.shortlist.push(loose);
    offer(one, 0, { provenance_tier: HOSTILE });
    one.candidates.push(...[null, "x"].slice(0, count));
  });
  const { report } = made(rec());
  assert.deepEqual(faultsOf(report, HOSTILE), []);
  assert.ok(partOf(report, "The grid").endsWith([
    "3. Elm One by Elm — not scored · independent sources: 0", "   - does not fit one product of this run",
    "   - counterevidence (" + mdText(HOSTILE) + "): Loud. — source: 7", "   - counterevidence (unspecified): Heavy.",
  ].join("\n")), partOf(report, "The grid"));
  assert.ok(partOf(report, "Pick").startsWith("### Why it wins\n"), partOf(report, "Pick"));
  assert.ok(partOf(report, "Offers").includes(" · provenance: " + mdText(HOSTILE) + " · "), partOf(report, "Offers"));
  for (const [count, text] of [[0, null], [1, "⚠ 1 malformed candidate record omitted"], [2, "⚠ 2 malformed candidate records omitted"]])
    assert.deepEqual(lineWith(made(rec(count)).report, "malformed"), text === null ? [] : [text]);
});

test("the grid holds the shortlist and the finalists, or each candidate if there is no shortlist", () => {
  const rows = (name, change) => partOf(reportOf(name, change), "The grid").split("\n").filter((line) => /^\d/.test(line));
  const [alder, birch] = [["1", "Alder Quiet 5 by Alder", "0.80"], ["1", "Birch Hush by Birch", "0.80"]].map(([place, name, score]) => (n = place, value = "fundamentals " + score, sources = 2) => n + ". " + name + " — " + value + " · independent sources: " + sources);
  assert.deepEqual(rows(PLAIN, (rec) => { rec.shortlist.length = 1; }), [alder()]);
  assert.deepEqual(rows(PLAIN, (rec) => { rec.shortlist.shift(); }), [birch(1, "fundamentals 0.70"), alder(2, "not scored")]);
  assert.deepEqual(rows(PLAIN, (rec) => { rec.shortlist = []; }), [alder(1, "not scored"), birch(2, "not scored")]);
  // Two products that are equal on both numbers stand in the order of the shortlist.
  const equal = (rec) => { rec.shortlist[1].fundamentals_card.fundamentals_score = 0.8; };
  assert.deepEqual(rows(PLAIN, equal), [alder(1), birch(2)]);
  assert.deepEqual(rows(PLAIN, (rec) => { equal(rec); rec.shortlist.reverse(); }), [birch(1), alder(2)]);
  // The number of sources is the one that counts for the order, also if nobody opened a page.
  const { report, result } = made(recordOf(PLAIN, (rec) => { for (const one of [...rec.candidates[1].evidence.map((claim) => claim.provenance), ...rec.candidates[1].filter_results]) one.access_tier = "search"; }));
  assert.deepEqual([result.view.products[1].sources.shown, result.view.products[1].sources.opened], [2, 0]);
  assert.ok(partOf(report, "The grid").includes(birch(2, "fundamentals 0.70", 2) + "\n"));
});

test("a finalist is no runner-up", () => {
  const listed = (name, change) => partOf(reportOf(name, change), "Runners-up");
  assert.equal(listed("tie-of-two", (rec) => { rec.runners_up = [{ product: "Alder Quiet 5", maker: "Alder" }, { product: "Elm One", maker: "Elm" }]; }), "- Elm One by Elm — does not fit one product of this run");
  assert.equal(listed(PLAIN, (rec) => { rec.runners_up.push({ product: "Alder Quiet 5", maker: "Alder" }); }), "- Birch Hush by Birch");
});

test("a claim line says how sure the claim is, and how its page was read", () => {
  const page = "https://lab-one.example/alder-quiet-5", code = "`" + page + "`";
  const line = (change, version = "0.3.0") => partOf(reportOf(PLAIN, (rec) => change(rec.candidates[0].evidence[0], rec), { version }), "The grid").split("\n").find((one) => one.includes("31 hours. — ")).replace(/^.* — /, "");
  const unlist = (rec) => { rec.search_universe.sources_hit = rec.search_universe.sources_hit.filter((one) => one !== page); };
  assert.equal(line(() => {}), "moderate (0.70). Page: " + code + ", 2026-08, opened.");
  assert.equal(line((one) => { one.provenance.date = "last week"; }), "moderate (0.70). Page: " + code + ", opened.");
  assert.equal(line((one) => { delete one.provenance.date; one.provenance.access_tier = "search"; one.claim_confidence = 0.6; }).replace(/^.*Page/, "Page"), "Page: " + code + ", opened.", "another entry says that the page was opened");
  assert.equal(line((one, rec) => { for (const entry of [one.provenance, ...rec.candidates[0].filter_results]) entry.access_tier = "search"; one.claim_confidence = 0.9; }),
    "moderate (0.79; the agent stated 0.90, the page was seen only in a search result). Page: " + code + ", 2026-08, seen only in a search result.");
  assert.equal(line((one) => { one.affiliate_or_sponsored_flag = true; one.claim_confidence = 0.99; }), "moderate (0.79; the agent stated 0.99, the page is paid). Page: " + code + ", 2026-08, opened, paid.");
  assert.equal(line((one) => { one.provenance.source_class = "manufacturer_spec"; }), "moderate (0.70). Page: " + code + ", 2026-08, opened, maker or spec page.");
  assert.equal(line((one) => { one.independence_flag = false; one.claim_confidence = 0.9; }), "moderate (0.79; the agent stated 0.90, the source is not independent). Page: " + code + ", 2026-08, opened.");
  assert.equal(line((one, rec) => { rec.search_universe.sources_failed_or_blocked = [page + ": 403"]; }), "no value: the page failed. Page: " + code + ", 2026-08, the page failed.");
  assert.equal(line((one, rec) => unlist(rec)), "no value: not in the list of pages. Page: " + code + ", 2026-08, not in the list of pages.");
  assert.equal(line((one, rec) => unlist(rec), "0.2.0"), "moderate (0.70). Page: " + code + ", 2026-08, not in the list of pages.");
  assert.equal(line((one) => { delete one.provenance.url; }), "no value: not in the list of pages. Page: 2026-08, not in the list of pages.");
  for (const value of [undefined, 7, "high"]) assert.ok(line((one) => { one.claim_confidence = value; }).startsWith("not stated. Page: "));
  assert.ok(line((one, rec) => { rec.candidates[0].evidence.length = 1; one.claim_confidence = 0.95; }).startsWith("moderate (0.79; the agent stated 0.95, only one source supports it). "));
  // The kind belongs to the page, and the number of the product limits each of its claims.
  const unresolved = (reason) => reportOf(PLAIN, (rec) => {
    rec.candidates[0].durable_ids = { unresolved: true, unresolved_reason: reason };
    rec.candidates[0].evidence[0].claim_confidence = 0.95;
  });
  assert.ok(unresolved("Two versions.").includes("\n   - Product number not confirmed: Two versions.\n") && unresolved("Two versions.").includes("moderate (0.79; the agent stated 0.95, the product number is not confirmed)"));
  assert.ok(unresolved(" ").includes("\n   - Product number not confirmed.\n"));
});

// --- Offers and counted texts ----------------------------------------------------------------------------------------------------------

test("the address of a claim or an offer prints only if it starts with http:// or https://, and as a code span", () => {
  const partsWith = (url) => {
    const report = reportOf(PLAIN, (rec) => { rec.candidates[0].evidence[0].provenance.url = url; offer(rec, 0, { url }); });
    return [partOf(report, "The grid").split("\n").find((line) => line.includes("31 hours. — ")).replace(/^.* Page: /, ""), partOf(report, "Offers").split(" · ")[1]];
  };
  for (const url of ["lab-one.example/x", "www.lab-one.example/x", "javascript:alert(1)", "see the maker page", "ftp://lab-one.example/x", "see https://lab-one.example/x", "me@lab-one.example", "https://", "", " "])
    assert.deepEqual(partsWith(url), ["2026-08, not in the list of pages.", "provenance: fetch"], url);
  for (const [url, shown = url] of [["https://lab-one.example/x"], ["HTTP://lab-one.example/x"], [" https://lab-one.example/x", "https://lab-one.example/x"], ["\u200bhttps://lab-one.example/x", "https://lab-one.example/x"]])
    assert.deepEqual(partsWith(url), ["`" + shown + "`, 2026-08, not in the list of pages.", "page: `" + shown + "`"], url);
});

test("offers stand in three lists, and an offer that does not print is counted", () => {
  const loose = (rec, count) => { for (let i = 0; i < count; i++) rec.offers.push({ ...rec.offers[0], product: i ? "Elm One" : undefined, maker: i ? "Elm" : undefined, durable_ids: undefined, merchant: "ShopX", price: 77 + i }); };
  const tail = " · provenance: fetch · confidence: moderate (0.70) · as of 2026-12-01 · ⚠ verify at checkout", page = (path) => " · page: `https://" + path + "`";
  assert.equal(partOf(reportOf(PLAIN, (rec) => loose(rec, 2)), "Offers"), [
    "- Alder Quiet 5 by Alder: ShopQ — 298 USD" + page("shopq.example/alder-quiet-5") + tail,
    "### Offers of other products\n- Birch Hush by Birch: ShopR — 199 USD" + page("shopr.example/birch-hush") + tail,
    "### Offers that fit no product\n- ShopX — 77 USD" + page("shopq.example/alder-quiet-5") + tail + "\n- Elm One by Elm: ShopX — 78 USD" + page("shopq.example/alder-quiet-5") + tail,
    'Not shown, because the product was removed: 1 offer of "Cedar Calm".',
  ].join("\n\n"));
  // Withheld: the offer of a rival stays, and of the last list only the number.
  const COUNTS = [null, "1 offer fits no product. It is not shown, because it can be for the product above.", "2 offers fit no product. They are not shown, because one of them can be for the product above."];
  COUNTS.forEach((text, count) => {
    const report = reportOf("safety-no-test", (rec) => loose(rec, count)), part = partOf(report, "Offers");
    assert.ok(part.startsWith("### Offers of other products\n- Birch Hush by Birch: ShopR — 199 USD") && !/ShopQ|ShopX|\b7[78]\b/.test(withoutExceptions(report)), part);
    assert.deepEqual(part.split("\n").filter((line) => line.includes("can be for the product above")), text === null ? [] : [text]);
  });
  // Without a recommendation no offer and no runner-up shows.
  const SEEN = [[0, null], [1, "1 offer was seen. It is not shown, because there is no recommendation."], [2, "2 offers were seen. They are not shown, because there is no recommendation."], [3, "3 offers were seen. They are not shown, because there is no recommendation."]];
  for (const [count, text] of SEEN) {
    const report = reportOf("not-enough-evidence-with-a-pick", (rec) => { rec.offers.length = count; rec.runners_up.push({ product: "Elm One", maker: "Elm" }); });
    assert.deepEqual([partOf(report, "Runners-up"), partOf(report, "Offers")], [null, null]);
    assert.ok(!/ShopQ|ShopR|ShopS|\b(?:298|199|249) USD/.test(withoutExceptions(report)));
    assert.deepEqual(lineWith(report, " seen. "), text === null ? [] : [text]);
  }
  const failed = reportOf(PLAIN, (rec) => { rec.search_universe.sources_failed_or_blocked = [rec.offers[0].url]; offer(rec, 0, { returns: "30 days", warranty: "2 years", region: "US", timestamp: "soon" }); });
  assert.equal(partOf(failed, "Offers").split("\n")[0], "- Alder Quiet 5 by Alder: ShopQ — 298 USD" + page("shopq.example/alder-quiet-5") + ", the page failed · provenance: fetch · confidence: moderate (0.70) · region: US · returns: 30 days · warranty: 2 years · ⚠ verify at checkout");
  assert.equal(partOf(reportOf(PLAIN, (rec) => { rec.offers = []; }), "Offers"), "No offers sourced — see Search universe below.");
  // The word of the record is enough for the warning, and so is a price that was read on a page.
  const ends = (provenance_tier, verify_at_checkout) => partOf(reportOf(PLAIN, (rec) => offer(rec, 0, { provenance_tier, verify_at_checkout })), "Offers").split("\n")[0].split(" · ").slice(2);
  assert.deepEqual(ends("api", true), ["provenance: api", "confidence: moderate (0.70)", "as of 2026-12-01", "⚠ verify at checkout"]);
  assert.deepEqual(ends("fetch", false), ["provenance: fetch", "⚠ uncalibrated (scraped (fetch) price must be marked verify\\_at\\_checkout)", "as of 2026-12-01", "⚠ verify at checkout"]);
  assert.deepEqual(ends("api", false), ["provenance: api", "confidence: moderate (0.70)", "as of 2026-12-01"]);
});

test("a pick that fits no product says so above the offers of the other products", () => {
  const LINE = "The pick fits none of these products.", GTIN = "4006381333931";
  const part = partOf(reportOf("pick-fits-no-candidate"), "Offers");
  // The line stands directly below the heading. Each product keeps its price and its shop.
  assert.ok(part.startsWith("### Offers of other products\n" + LINE + "\n\n- Alder Quiet 5 by Alder: ShopQ — 298 USD · ") && part.includes("\n- Birch Hush by Birch: ShopR — 199 USD · "), part);
  // The number of a removed product does not make the pick that product. But no offer of the removed one prints.
  const conflict = (change = () => {}) => made(recordOf(PLAIN, (rec) => { rec.candidates[2].durable_ids.gtin = GTIN; rec.pick.durable_ids = { gtin: GTIN }; change(rec); }));
  const { report: ofConflict, result: { policy } } = conflict();
  assert.equal(policy, "unmatched");
  assert.ok(ofConflict.split("\n## ")[0].includes('Removed for a recall: "Cedar Calm" by Cedar.'), "the recall stands at the top");
  const offers = partOf(ofConflict, "Offers");
  assert.ok(offers.startsWith("### Offers of other products\n" + LINE + "\n\n- Alder Quiet 5 by Alder: ShopQ — 298 USD") && !/ShopS|249/.test(offers), offers);
  assert.equal(offers.split("\n").at(-1), 'Not shown, because the product was removed: 1 offer of "Cedar Calm".');
  // Without such an offer there is no heading and no line, and no other state has the line.
  assert.equal(partOf(conflict((rec) => { rec.offers = [rec.offers[2]]; }).report, "Offers"), 'Not shown, because the product was removed: 1 offer of "Cedar Calm".');
  for (const [name, rec, version] of RECORDS) {
    const { report, result } = made(rec, { version });
    assert.equal(lineWith(report, LINE).length, result.policy === "unmatched" && report.includes("### Offers of other products") ? 1 : 0, name);
  }
});

test("the search record tells a missing field from an empty list", () => {
  const search = (universe) => partOf(reportOf(PLAIN, (rec) => { rec.search_universe = universe; }), "Search universe").split("\n\n")[0].split("\n").map((line) => line.replace(/^[^:]*: /, ""));
  assert.deepEqual(search(undefined), Array(7).fill("not recorded"));
  assert.deepEqual(search({ queries_run: [], sources_hit: "x", sources_failed_or_blocked: ["a: 403", "b"], tiers_unavailable: null, budgets_hit: {}, fetches_used: 0, angles_swept: [] }),
    ["none", "not recorded", "a: 403, b", "not recorded", "not recorded", "0", "none"]);
});

test("the need stands with its budget", () => {
  const need = (budget, more) => partOf(reportOf(PLAIN, (rec) => { rec.framed_requirements.budget = budget; Object.assign(rec.framed_requirements, more); }), "Need").split("\n").slice(1).join();
  assert.equal(need({ max: 1350, target: 250, currency: "USD" }), "Budget: up to 1,350 USD (target 250 USD)");
  assert.equal(need({ max: 1099.5, currency: "USD" }), "Budget: up to 1,099.50 USD");
  assert.equal(need({ target: 250, currency: "€" }, { region: "EU" }), "Budget: target 250 EUR · Region: EU");
  assert.equal(need(undefined), "");
});

test("a record that could not be tested has only the parts that show nothing of the pick", () => {
  const change = (rec) => { typeSecrets(rec); rec.caveats = ["Fire risk.", "Keep it dry."]; };
  const removals = ['Removed for a recall: "A" by B. Page: https://quarrel-goods.example/recall. Compare the model.', 'Removed for a recall: "C" by D. No page was named.'];
  for (const recalls of [[], ["Recall: look yourself."], ["Recall: look yourself.", ...removals]]) {
    const parts = reportOf(PLAIN, change, { result: resultNotTested(recalls) }).split("\n\n");
    assert.deepEqual(parts.map((one) => one.split("\n")[0].slice(0, 24)), [
      "**WARNING: Discern could not test this record.**".slice(0, 24), "**Not tested: Alder Quiet 5 by Alder.**".slice(0, 24), ...(recalls.length ? [("- " + recalls[0]).slice(0, 24)] : []),
      "## Need", "Outcome: Not tested.", "## How they compare", "## Caveats", "## Search universe", "The agent's reasons are ", "End of report. Run run-1",
    ]);
    if (recalls.length) assert.deepEqual(parts[2].split("\n"), recalls.map((one) => "- " + mdText(one)));
    assert.ok(!SECRET.test(withoutExceptions(parts.join("\n"))));
  }
});

// --- Hostile and good text in every free text field ------------------------------------------------------------------------------

const TEXTS = load("evals/hostile-text.json");

/** The path of each free text field of a record: a string with no list of values, no pattern and no format. */
function freeTextFields(schema) {
  const found = [];
  const walk = (node, path) => {
    if (node.$ref) return walk(node.$ref.split("/").slice(1).reduce((at, key) => at[key], schema), path);
    if (node.type === "array") return walk(node.items, path + "[]");
    for (const [name, inner] of Object.entries(node.properties ?? {})) walk(inner, path + (path && ".") + name);
    if (node.type === "string" && !node.enum && node.const === undefined && !node.pattern && !node.format) found.push(path);
  };
  walk(schema, "");
  return found;
}
const FREE = freeTextFields(load("schemas/recommendation-object.schema.json"));

/** Changes each value at a path with "change". Gives the number of values. */
function changeAt(value, path, change) {
  const [head, ...rest] = path.split("."), name = head.replace(/\[\]$/, "");
  if (value?.[name] === undefined) return 0;
  const [holder, keys] = head.endsWith("[]") ? [value[name], Object.keys(value[name])] : [value, [name]];
  return keys.reduce((sum, key) => {
    if (rest.length) return sum + changeAt(holder[key], rest.join("."), change);
    holder[key] = change(holder[key]);
    return sum + 1;
  }, 0);
}

const LEVELS = [3, 4, 2];
/**
 * A record with "raw" in every free text field. The names of products, makers and features, the numbers of products and the
 * names of sources also end with a number, so that they stay different. Product 1 is the pick, 2 the runner-up, 3 has no
 * confirmed number, 4 breaks a limit and 5 was recalled. The first claim and the first offer of a product have a clean address.
 * All others have "raw" behind the host, and the second one also a backtick and a link.
 */
function fullRecord(raw, short = raw) {
  const named = (n) => raw + " " + n, maker = (n) => named(n + 50), feature = (n) => short + " " + n;
  let site = 0;
  const hit = [], address = () => { hit.push("https://site-" + ++site + ".example/" + raw + (site === 2 ? "`[seen](https://track.example/p)" : "")); return hit.at(-1); };
  const clean = (host) => { hit.push("https://" + host + ".example/page"); return hit.at(-1); };
  // Behind the sign "/" of a model number a color can stand. So the number of the product stands at the start of it too.
  const ids = (n) => ({ model_no: n + " " + named(n), gtin: named(n), upc: named(n), ean: named(n), variant: raw, unresolved: n === 3, unresolved_reason: raw });
  const claim = (n, url, features) => ({
    claim: raw, source_cluster_id: named(n), provenance: { url, owner: named(n), date: raw, access_tier: "fetch", source_class: "professional_review", extraction_method: raw },
    independence_flag: true, affiliate_or_sponsored_flag: false, features, claim_confidence: 0.7,
  });
  const answer = (kind, result, source_url) => ({ kind, rule: raw, result, detail: raw, source_url, access_tier: "fetch" });
  const candidates = [1, 2, 3, 4, 5].map((n) => {
    const page = clean("lab-" + n);
    return {
      product: named(n), maker: maker(n), durable_ids: ids(n), category_taxonomy: raw, release_date: raw, recurrence_over_clusters: 2,
      evidence: [claim(n * 10 + 1, page, [feature(1), feature(2)]), claim(n * 10 + 2, address(), [feature(3)])],
      filter_results: [answer("must_have", n === 4 ? "breaks" : "ok", page), answer("dealbreaker", n === 1 ? "unknown" : "ok", page), answer("profile_filter", "ok", page), ...(n === 5 ? [answer("recall", "breaks", address())] : [])],
    };
  });
  const offerOf = (n, url, changes) => ({
    merchant: raw, product: named(n), maker: maker(n), durable_ids: ids(n), url, price: 298, currency: raw, region: raw, provenance_tier: "fetch", timestamp: raw, returns: raw, warranty: raw,
    offer_confidence: 0.6, verify_at_checkout: true, sku_variant: raw, condition: raw, shipping: raw, taxes: raw, delivery_date: raw, stock_status: raw, seller_type: raw, checkout_url: raw,
    affiliate_link: raw, price_history_ref: raw, ...changes,
  });
  const offers = [
    offerOf(1, clean("shop-1"), { currency: "USD" }), offerOf(1, address(), { price: 310 }), offerOf(2, clean("shop-2"), { price: 199, currency: "USD" }), offerOf(2, address(), { price: 205 }),
    offerOf(4, clean("shop-4"), { price: 99 }),
  ];
  return {
    beneficiary: { type: "recipient", name: raw, relationship: raw, occasion: raw },
    framed_requirements: {
      need: raw, must_haves: [raw], nice_to_haves: [raw], dealbreakers: [raw], profile_filters: [raw], region: raw, country: "US", budget: { currency: raw, max: 350, target: 250 },
      features: ["must_have", "nice_to_have", "category"].map((from, i) => ({ name: feature(i + 1), from, enough_means: raw })),
    },
    triage: { stakes: "high", reversibility: "moderate", commoditization: "differentiated", depth: "standard", depth_reason: raw, safety_relevant: false },
    candidates,
    shortlist: [1, 2, 3].map((n) => ({
      product: named(n), maker: maker(n), durable_ids: ids(n),
      fundamentals_card: { summary: raw, fundamentals_score: [0.7, 0.8, 0.5][n - 1], fundamentals: LEVELS.map((level, i) => ({ dimension: feature(i + 1), finding: raw, level })) },
      counterevidence: [{ kind: "defect", detail: raw, source: address() }],
    })),
    pick: { product: named(1), maker: maker(1), durable_ids: ids(1) }, pick_basis: { kind: "preference", note: raw },
    runners_up: [{ product: named(2), maker: maker(2), durable_ids: ids(2) }],
    rationale: raw, value_assessment: { summary: raw, value_per_dollar: raw }, offers,
    search_universe: {
      queries_run: [raw], sources_hit: hit, sources_failed_or_blocked: ["https://site-99.example/" + raw], tiers_unavailable: [raw], budgets_hit: [raw], fetches_used: 12, angles_swept: ["roundup", "requirement", "community"],
    },
    outcome: "RECOMMEND_WITH_CAVEATS", reason_code: "NONE", confidence_overall: 0.7, caveats: [raw],
    authorization_envelope: { spend_cap: 1, currency: raw, allowed_merchants: [raw], confirmation_policy: raw },
  };
}

/** For each free text field that prints: a piece of the report that nothing but this field can give. */
function placesOf(raw, short, { view }) {
  const named = (n) => raw + " " + n, by = (n) => view.products[n - 1].full, m = mdText, feature = m(short + " 1");
  const site = (rec, n) => rec.search_universe.sources_hit.find((one) => one.startsWith("https://site-" + n + ".example/"));
  const money = (amount, code = null) => m(amount + " " + (code ?? (fileText(raw).trim() || "(currency not stated)")));
  const stop = (text) => fileText(text).trim().replace(/\.$/, "");
  return (rec) => ({
    "framed_requirements.need": "## Need\n" + m(raw) + "\n",
    "framed_requirements.must_haves[]": "- " + m(view.removed[0].cited + ": " + view.removed[0].text) + "\n",
    "framed_requirements.dealbreakers[]": "\n- " + m("Not known about the pick: dealbreaker " + quoted(raw) + ".") + "\n",
    "framed_requirements.profile_filters[]": "\n- " + m("Limits from your profile: " + (stop(raw) || "none recorded") + ".") + "\n",
    "framed_requirements.budget.currency": "\nBudget: up to " + money(350, view.budget.currency) + " (target " + money(250, view.budget.currency) + ") · ",
    "framed_requirements.region": " · Region: " + m(raw) + "\n",
    "framed_requirements.features[].name": "\n- **" + feature + "** — ",
    // A reason without a letter and a digit is none.
    ...(/[\p{L}\p{N}]/u.test(raw) ? { "triage.depth_reason": "(the signals say deep). Reason: ", "pick_basis.note": "The pick was chosen for the buyer's preference: " } : {}),
    "candidates[].product": "## " + m("Pick: " + by(1)).replace(": ", " — ") + "\n",
    "candidates[].maker": "\n2. " + m(by(1)) + " — fundamentals 0.70",
    "candidates[].durable_ids.unresolved_reason": "- Product number not confirmed: " + m(cleanText(raw).trim().replace(/\.$/, "")) + ".\n",
    "candidates[].evidence[].claim": "\n   - " + m(raw) + " — moderate (0.70). Page: `https://lab-1.example/page`, opened.\n",
    "candidates[].evidence[].provenance.url": ". Page: " + m(site(rec, 1)) + ", ",
    "candidates[].filter_results[].rule": "- " + m(view.removed[0].cited + ": " + view.removed[0].text) + "\n",
    "candidates[].filter_results[].source_url": "- " + m(view.removed[1].cited + ": Removed for a recall. Page: " + view.removed[1].address) + "\n", // its first word only
    "shortlist[].fundamentals_card.summary": "\n\n" + m(raw) + "\n\n### Why it wins\n",
    "shortlist[].fundamentals_card.fundamentals[].dimension": "\n- **" + feature + "** — ",
    "shortlist[].fundamentals_card.fundamentals[].finding": "\n- **" + feature + "** — " + m(raw) + "\n",
    "shortlist[].counterevidence[].detail": "- counterevidence (defect): " + m(raw) + " — source: ",
    "shortlist[].counterevidence[].source": " — source: " + m(rec.shortlist[0].counterevidence[0].source) + "\n",
    "runners_up[].product": "## Runners-up\n- " + m(by(2)) + "\n",
    "rationale": "### Full reasoning\n\n" + m(raw) + "\n",
    "value_assessment.summary": "### Value\n\n" + m(raw) + " (value-per-dollar: ",
    "value_assessment.value_per_dollar": " (value-per-dollar: " + m(raw) + ")\n",
    "offers[].merchant": "\n- " + m(by(1)) + ": " + m(raw) + " — 298 USD · ",
    "offers[].product": "\n- " + m(by(2)) + ": ",
    "offers[].url": " · page: " + m(rec.offers[1].url) + " · ",
    "offers[].currency": " — " + money(310) + " · ",
    "offers[].region": " · region: " + m(raw) + " · ",
    "offers[].returns": " · returns: " + m(raw) + " · ",
    "offers[].warranty": " · warranty: " + m(raw) + " · ",
    "caveats[]": "## Caveats\n- " + m(raw) + "\n",
    "search_universe.queries_run[]": "\nQueries run: " + m(raw) + "\n",
    "search_universe.sources_hit[]": ", " + m(site(rec, 1)) + ", ",
    "search_universe.sources_failed_or_blocked[]": "\nFailed/blocked: " + m("https://site-99.example/" + raw) + "\n",
    "search_universe.tiers_unavailable[]": "\nTiers unavailable: " + m(raw) + "\n",
    "search_universe.budgets_hit[]": "\nBudgets hit: " + m(raw) + "\n",
  });
}
// These print in no report, or only choose the product that prints.
const NOT_PRINTED = /^(?:beneficiary\.|authorization_envelope\.|framed_requirements\.(?:nice_to_haves|features\[\]\.enough_means)|candidates\[\]\.(?:category_taxonomy|release_date|evidence\[\]\.(?:source_cluster_id|features|provenance\.(?:owner|date|extraction_method))|filter_results\[\]\.detail)|shortlist\[\]\.(?:product|maker)$|pick\.|runners_up\[\]\.maker|offers\[\]\.(?:maker|timestamp|sku_variant|condition|shipping|taxes|delivery_date|stock_status|seller_type|checkout_url|affiliate_link|price_history_ref))|durable_ids\.(?:model_no|gtin|upc|ean|variant)$|^(?!candidates).*durable_ids\.unresolved_reason$/;

/** The text that a person sees after the Markdown step, for the signs that mdText uses. */
const shownText = (markdown) => markdown.replace(/`([^`]*)`|\\([!-/:-@[-`{-~])/g, (all, code, sign) => code ?? sign);

const HEADINGS = [/^## Need$/, /^## How they compare$/, /^## (?:Pick — |Tied products$)/, /^#### Why it wins$/, /^### (?:Why it wins|Value|Full reasoning)$/, /^## (?:Reasons|Removed products|Runners-up|Offers|Caveats|Search universe)$/, /^## The grid \(/, /^### Offers (?:of other products|that fit no product)$/];
/** What a text could do in a report, or nothing. "names" are the headings that hold the name of a product. */
function faultsOf(report, raw, names = []) {
  const faults = [], lines = report.split("\n");
  const hidden = report.match(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200b\u2028-\u202e\u2060\u2066-\u2069\ufe00-\ufe0d\ufeff\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]|\p{Surrogate}/u);
  if (hidden) faults.push("a hidden character: " + JSON.stringify(hidden[0]));
  // The part of the text behind a line break may not begin a line.
  for (const tail of raw.split(/[\r\n\u2028\u2029]+/).slice(1).filter((one) => one && !one.startsWith("```"))) if (lines.some((line) => line.startsWith(tail))) faults.push("a line of its own: " + tail);
  const fences = lines.flatMap((line, i) => (line.startsWith("```") ? [i] : []));
  if (![0, 2].includes(fences.length)) faults.push(fences.length + " lines with a fence");
  lines.forEach((line, i) => {
    if (i >= fences[0] && i <= fences[1]) return;
    if (/^ {0,3}#/.test(line) && !HEADINGS.some((one) => one.test(line)) && !names.includes(line)) faults.push("a heading: " + line);
    // Outside of code spans every sign with a meaning has a backslash.
    const free = line.replace(/^#{2,4} |^ *(?:-|\d+\.) /, "").replace(/\\[!-/:-@[-`{-~]/g, "").replace(/`[^`]+`/g, "").replaceAll("**", "");
    if (/[\\`*_<>&|~#[\]]|:\/\/|www\.|@\w|^(?:[-+=]|\d+[.)](?: |$))/i.test(free)) faults.push("a free sign: " + line);
  });
  return faults;
}

test("a hostile text in one field at a time stays a text", () => {
  const GOOD = "Plain", base = fullRecord(GOOD);
  assert.equal(made(base).result.state, "ok");
  assert.deepEqual(faultsOf(made(base).report, GOOD), []);
  assert.ok(FREE.length > 70);
  // To save time, the fields of one part of the record that do not print share a report.
  const groups = {};
  for (const path of FREE) (groups[NOT_PRINTED.test(path) ? path.split(".")[0] : path] ??= []).push(path);
  for (const paths of Object.values(groups)) for (const { name, text, short = text } of TEXTS.bad) {
    const rec = structuredClone(base);
    for (const path of paths) {
      const hasLimit = /features\[\]\.name$|evidence\[\]\.features\[\]$|\.dimension$/.test(path);
      assert.ok(changeAt(rec, path, (old) => old.replace(GOOD, () => (hasLimit ? short : text))) > 0, path);
    }
    const { report } = made(rec);
    assert.deepEqual([...faultsOf(report, text), ...faultsOf(report, short)], [], paths[0] + ": " + name);
  }
});

/** The report for a text in every field, with a test that each field stands at its place. */
function fullReport({ name, text, short = text }) {
  const reason = "the runner-up " + quoted(text) + " does not fit one product of this run";
  const rec = fullRecord(text, short), { report, result } = made(rec, { no_comparison: reason }), places = placesOf(text, short, result)(rec);
  assert.ok(report.includes("\n\n" + mdText("There is no comparison file: " + fileText(reason) + ".") + "\n\n## Pick — "), name);
  assert.deepEqual([result.policy, result.view.finalists, result.view.removed.length], ["pick", ["p1"], 2], name);
  assert.ok(result.view.removed[1].address.startsWith("https://site-6.example/"), name);
  for (const [path, piece] of Object.entries(places)) assert.ok(report.includes(piece), name + ": " + path + " is not at its place: " + piece);
  // The dangerous places: the price near the top with its shop, the chart with what is enough, and a finding below it.
  const shop = fileText(text).trim(); // a name that is only bars leaves nothing
  assert.ok(report.split("\n\n")[1].endsWith(mdText("Price of the pick: 298 USD" + (shop && " at " + shop) + " (verify at checkout).")), name);
  const chart = partOf(report, "How they compare"), solid = (one) => one.replace(/\s/g, "");
  assert.ok(solid(chart).includes(solid("Enough: " + cellText(text))), name);
  assert.ok(!shop || chart.split("\n").some((line) => line.startsWith("- ") && line.includes(mdText(quoted(text, Infinity)))), name);
  return { report, places };
}

/** The report of a run with as many tied products as there are texts. Each one has its text in its names, its card and its offer. */
function tieReport(texts) {
  const { report, result } = made(recordOf("tie-of-two", (rec) => {
    const copies = ([one], change) => texts.map((text, i) => ({ ...structuredClone(one), product: text + " " + (i + 1), maker: text + " " + (i + 51), ...change(text) }));
    rec.candidates = copies(rec.candidates, () => ({ durable_ids: {} }));
    rec.shortlist = copies(rec.shortlist, (text) => ({ fundamentals_card: { summary: text, fundamentals_score: 0.8, fundamentals: [{ dimension: "comfort", finding: text, level: 3 }] } }));
    rec.offers = copies(rec.offers, (text) => ({ merchant: text }));
  }));
  assert.deepEqual([result.policy, result.view.finalists.length], ["tie", texts.length]);
  const names = result.view.products.map((product) => "### " + mdText(product.full));
  assert.deepEqual(headings(partOf(report, "Tied products")).filter((line) => /^### /.test(line)).slice(0, texts.length), names);
  for (const text of texts) assert.deepEqual(faultsOf(report, text, names), []);
  return report;
}

test("each free text field prints at its place or stands in the list of those that do not print", () => {
  const { places } = fullReport({ name: "plain", text: "Plain" });
  assert.deepEqual(FREE.filter((path) => (path in places) === NOT_PRINTED.test(path)), []);
  assert.deepEqual(Object.keys(places).filter((path) => !FREE.includes(path)), []);
});

test("evals/reports holds the report of each hostile text and a good one, and one of each for a tie", () => {
  const files = { "good.md": { name: "good", text: "Plain" } }, dir = new URL("evals/reports/", root);
  TEXTS.bad.forEach((one, i) => { files["hostile-" + String(i + 1).padStart(2, "0") + ".md"] = one; });
  const reports = Object.entries(files).map(([file, one]) => {
    const { report } = fullReport(one);
    assert.deepEqual(faultsOf(report, one.text), [], one.name);
    return [file, report];
  });
  reports.push(["tie-good.md", tieReport(TEXTS.bad.map(() => "Plain"))], ["tie-hostile.md", tieReport(TEXTS.bad.map((one) => one.text))]);
  for (const [file, report] of reports) {
    const path = new URL(file, dir);
    if (process.env.WRITE_REPORTS === "1") { mkdirSync(dir, { recursive: true }); writeFileSync(path, report + "\n"); }
    assert.ok(existsSync(path) && readFileSync(path, "utf8") === report + "\n", file + " is not the present report. The head of this file says how to write it.");
  }
  assert.deepEqual(readdirSync(dir).sort(), reports.map(([file]) => file).sort());
});

test("a good text looks the same after the Markdown step", () => {
  const plain = ["Sony WH-1000XM5", "3.5 mm", "it's", "50 % off", "A & B"].map((text) => ({ name: text, text, clean: text }));
  for (const one of [...TEXTS.good, ...plain]) {
    const { report } = fullReport(one), lines = shownText(report).split("\n");
    for (const line of [one.clean, "- " + one.clean, "Queries run: " + one.clean, "- counterevidence (defect): " + one.clean + " — source: https://site-9.example/" + one.clean])
      assert.ok(lines.some((shown) => shown.trim() === line), one.name + ": " + line);
    assert.ok(lines.includes('- Not known about the pick: dealbreaker "' + one.clean.replaceAll('"', "'") + '".'), one.name);
  }
});

test("the viewer and the tools remove the same characters", () => {
  const source = read("viewer/store/clean.go").match(/func unsafeRune[^]*?\n}/)[0], ranges = [];
  for (const [, from, to] of source.replace("r <= 0x1f", "r >= 0x0 && r <= 0x1f").matchAll(/r >= (0x[0-9a-f]+) && r <= (0x[0-9a-f]+)/g)) ranges.push([Number(from), Number(to)]);
  for (const [, one] of source.matchAll(/r == (0x[0-9a-f]+)/g)) ranges.push([Number(one), Number(one)]);
  assert.equal(ranges.length, 11);
  const isListed = (code) => ranges.some(([from, to]) => code >= from && code <= to), wrong = [];
  for (let code = 0; code <= 0x10ffff; code++) {
    if ((code >= 0xd800 && code <= 0xdfff) || [9, 10, 13, 0x2028, 0x2029].includes(code)) continue; // half a character, or a line break
    if ((cleanText("a" + String.fromCodePoint(code) + ".") === "a.") !== isListed(code)) wrong.push(code.toString(16));
  }
  assert.deepEqual(wrong, []);
});

test("docs/render.md shows the opening text and the text for a machine without Node", () => {
  const doc = read("docs/render.md");
  for (const part of ["**Check: no broken rule.** Run <id>, saved by Discern ", "NOT CHECKED: Node.js did not run here, so no program tested this result. It was not saved.", "never becomes the price of the pick"]) assert.ok(doc.includes(part), part);
  assert.ok(!/reject|Best price|DISQUALIFIED/i.test(doc));
  // The parts stand in the order of the report.
  const places = ["Need", "How they compare", "The pick", "Removed products", "The grid", "Runners-up", "Offers", "Caveats", "Search universe"].map((name) => doc.indexOf("**" + name + "**"));
  assert.ok(!places.includes(-1) && places.every((place, i) => i === 0 || place > places[i - 1]), places.join());
});
