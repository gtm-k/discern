// The contract: the record schema and what it accepts, the frozen 0.2.0 files, the version, the line
// ends, the packages, and search coverage on the golden records.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { coverageViolations, requirementTerms } from "../coverage.mjs";
import { holdsWords } from "../clean.mjs";
import { anchorResolves } from "../category-gate.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const text = (p) => readFileSync(join(root, p), "utf8");
const json = (p) => JSON.parse(text(p));
const copy = (o) => JSON.parse(JSON.stringify(o));

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const validateRecord = ajv.compile(json("schemas/recommendation-object.schema.json"));
const subagentSchema = json("schemas/subagent-output.schema.json");
ajv.addSchema(subagentSchema);
const validateTeardown = ajv.compile({ $ref: `${subagentSchema.$id}#/$defs/teardown_output` });
const problems = (v) => (v.errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message}`).join("; ");
const accepts = (rec, why) => assert.ok(validateRecord(rec), `${why}: ${problems(validateRecord)}`);
const refuses = (rec, where, why) => {
  assert.equal(validateRecord(rec), false, `${why}: the schema accepted it`);
  assert.match(problems(validateRecord), where, `${why}: refused for another reason`);
};

const COMPAT = "evals/compat/0.2.0";
const compatRuns = readdirSync(join(root, COMPAT))
  .filter((f) => f.endsWith(".json") && !f.endsWith(".compare.json") && !f.endsWith(".schema.json"));

const evidence = (over = {}) => ({
  claim: "The battery lasted 31 hours in the test.", source_cluster_id: "c1",
  provenance: { url: "https://lab-one.example/quiet-5", owner: "Lab One", access_tier: "fetch", source_class: "professional_review" },
  independence_flag: true, affiliate_or_sponsored_flag: false, claim_confidence: 0.7, ...over,
});
// One small record that is valid without any new field. Each test changes a copy.
const plain = () => ({
  beneficiary: { type: "self" },
  framed_requirements: { need: "Quiet headphones for the train" },
  triage: { stakes: "medium", depth: "standard" },
  candidates: [
    { product: "Alder Quiet 5", maker: "Alder", durable_ids: { model_no: "AQ5" }, evidence: [evidence()], recurrence_over_clusters: 1 },
    { product: "Birch Hush", maker: "Birch", durable_ids: { model_no: "BH1" }, evidence: [evidence()], recurrence_over_clusters: 1 },
  ],
  shortlist: [
    { product: "Alder Quiet 5", fundamentals_card: { summary: "Solid.", fundamentals_score: 0.8, fundamentals: [{ dimension: "battery life", finding: "31 hours" }] }, counterevidence: [] },
    { product: "Birch Hush", fundamentals_card: { summary: "Solid.", fundamentals_score: 0.8, fundamentals: [] }, counterevidence: [] },
  ],
  pick: { product: "Alder Quiet 5", maker: "Alder" },
  runners_up: [{ product: "Birch Hush", maker: "Birch" }],
  rationale: "It is the quietest one.",
  value_assessment: { summary: "Fair price." },
  offers: [{ merchant: "Shop A", price: 199, currency: "USD", provenance_tier: "fetch", timestamp: "2026-12-01T10:00:00Z", offer_confidence: 0.5, verify_at_checkout: true }],
  search_universe: { queries_run: ["quiet headphones"], sources_hit: ["https://lab-one.example/quiet-5"], fetches_used: 1 },
  outcome: "RECOMMEND", reason_code: "NONE", confidence_overall: 0.6,
});

// --- New optional fields ---------------------------------------------------------------------------
const newFields = {
  "recorded": (r) => { r.recorded = { at: "2026-12-24T10:00:00.000Z", discern_version: "0.3.0-dev", rules: "0a1b2c3d", returns: { seen: 3, unreadable: 1 } }; },
  "recorded without the two later parts": (r) => { r.recorded = { at: "2026-12-24T10:00:00.000Z", discern_version: "0.3.0" }; },
  "country": (r) => { r.framed_requirements.country = "US"; },
  "features": (r) => { r.framed_requirements.features = ["must_have", "nice_to_have", "profile", "category"].map((from, i) => ({ name: `feature ${i}`, from, enough_means: "20 hours or more" })); },
  "a feature name with 28 characters": (r) => { r.framed_requirements.features = [{ name: "x".repeat(28), from: "must_have" }]; },
  "profile_filters": (r) => { r.framed_requirements.profile_filters = ["no wool"]; },
  "level": (r) => { r.shortlist[0].fundamentals_card.fundamentals = [0, 1, 2, 3, 4, 5].map((level) => ({ dimension: `feature ${level}`, finding: "Seen.", level })); },
  "level null with each reason": (r) => { r.shortlist[0].fundamentals_card.fundamentals = ["not_found", "blocked", "conflict", "not_checked"].map((unknown_reason) => ({ dimension: "comfort", finding: "Not known.", level: null, unknown_reason })); },
  "features of a claim": (r) => { r.candidates[0].evidence = [evidence({ features: ["battery life", "comfort"] })]; },
  "filter_results": (r) => {
    r.candidates[0].filter_results = [
      { kind: "recall", result: "ok", source_url: "https://recalls.example/list", access_tier: "fetch" },
      { kind: "must_have", rule: "LDAC", result: "unknown", detail: "No page says it." },
      { kind: "dealbreaker", rule: "no leather", result: "ok", detail: "Fabric.", source_url: "https://alder.example/aq5", access_tier: "browser" },
      { kind: "profile_filter", rule: "no wool", result: "breaks", detail: "The pads are wool.", source_url: "https://alder.example/aq5", access_tier: "search" },
    ];
  },
  "maker and ids of a shortlist entry": (r) => { r.shortlist[0].maker = "Alder"; r.shortlist[0].durable_ids = { model_no: "AQ5" }; },
  "product, maker, ids and page of an offer": (r) => { Object.assign(r.offers[0], { product: "Alder Quiet 5", maker: "Alder", durable_ids: { model_no: "AQ5" }, url: "https://shop-a.example/aq5" }); },
  "pick_basis of each kind": null, // tested below, because it needs five records
  "depth_reason": (r) => { r.triage.depth_reason = "The buyer can return it for free."; },
  "source class independent_teardown": (r) => { r.candidates[0].evidence[0].provenance.source_class = "independent_teardown"; },
  "source class manufacturer_spec": (r) => { r.candidates[0].evidence[0].provenance.source_class = "manufacturer_spec"; },
  "the old source class": (r) => { r.candidates[0].evidence[0].provenance.source_class = "spec_teardown_manufacturer"; },
};
test("a record passes with each new field, and without any", () => {
  accepts(plain(), "no new field");
  for (const [name, change] of Object.entries(newFields)) {
    if (!change) continue;
    const rec = plain();
    change(rec);
    accepts(rec, name);
  }
  for (const kind of ["value", "price", "preference", "availability", "gift_returns"]) {
    accepts({ ...plain(), pick_basis: { kind, note: "It costs half as much." } }, `pick_basis ${kind}`);
  }
});

test("a tie without a pick passes, and so does a candidate with no evidence", () => {
  const tie = plain();
  delete tie.pick;
  accepts(tie, "tie");
  const removed = plain();
  removed.candidates[1].evidence = [];
  removed.candidates[1].filter_results = [{ kind: "recall", result: "breaks" }];
  accepts(removed, "candidate that was added only as removed");
});

test("wrong values fail, each for its own reason", () => {
  const cases = {
    "level 6": [(r) => { r.shortlist[0].fundamentals_card.fundamentals[0].level = 6; }, /fundamentals\/0\/level must be <= 5/],
    "level 2.5": [(r) => { r.shortlist[0].fundamentals_card.fundamentals[0].level = 2.5; }, /fundamentals\/0\/level must be integer/],
    "level -1": [(r) => { r.shortlist[0].fundamentals_card.fundamentals[0].level = -1; }, /level must be >= 0/],
    "three features in one claim": [(r) => { r.candidates[0].evidence[0].features = ["a", "b", "c"]; }, /features must NOT have more than 2 items/],
    "unknown field in the record": [(r) => { r.surprise = 1; }, /must NOT have additional properties/],
    "unknown field in a limit entry": [(r) => { r.candidates[0].filter_results = [{ kind: "recall", result: "ok", surprise: 1 }]; }, /filter_results\/0 must NOT have additional properties/],
    "unknown field in recorded": [(r) => { r.recorded = { at: "2026-12-24T10:00:00Z", discern_version: "0.3.0", surprise: 1 }; }, /recorded must NOT have additional properties/],
    "feature name with 29 characters": [(r) => { r.framed_requirements.features = [{ name: "x".repeat(29) }]; }, /name must NOT have more than 28 characters/],
    "country in words": [(r) => { r.framed_requirements.country = "United States"; }, /country must match pattern/],
    "country in lower case": [(r) => { r.framed_requirements.country = "us"; }, /country must match pattern/],
    "unknown result": [(r) => { r.candidates[0].filter_results = [{ kind: "recall", result: "maybe" }]; }, /result must be equal to one of the allowed values/],
    "unknown basis": [(r) => { r.pick_basis = { kind: "taste" }; }, /pick_basis\/kind must be equal to one of the allowed values/],
    "time that is no time": [(r) => { r.recorded = { at: "yesterday", discern_version: "0.3.0" }; }, /recorded\/at must match format/],
  };
  for (const [name, [change, where]] of Object.entries(cases)) {
    const rec = plain();
    change(rec);
    refuses(rec, where, name);
  }
});

test("a recommendation still needs its shortlist, rationale and value", () => {
  for (const field of ["shortlist", "rationale", "value_assessment"]) {
    const rec = plain();
    delete rec[field];
    refuses(rec, new RegExp(`required property '${field}'`), `no ${field}`);
  }
});

test("a teardown return can add claims and limits to a candidate", () => {
  const ret = {
    agent: "teardown",
    shortlist: [plain().shortlist[0]],
    candidate_additions: [{ product: "Alder Quiet 5", maker: "Alder", evidence: [evidence()], filter_results: [{ kind: "must_have", rule: "LDAC", result: "ok" }] }],
  };
  assert.ok(validateTeardown(ret), problems(validateTeardown));
  const noMaker = copy(ret);
  delete noMaker.candidate_additions[0].maker;
  assert.equal(validateTeardown(noMaker), false, "an addition without a maker cannot be tied to a candidate");
  const unknown = copy(ret);
  unknown.candidate_additions[0].surprise = 1;
  assert.equal(validateTeardown(unknown), false, "an unknown field passed");
});

test("five fields say that a person removes them before sharing", () => {
  const d = json("schemas/recommendation-object.schema.json").$defs;
  const framed = d.framed_requirements.properties;
  const fields = {
    "beneficiary.name": d.beneficiary.properties.name, profile_filters: framed.profile_filters,
    "features[].enough_means": framed.features.items.properties.enough_means,
    "filter_results[].rule": d.filter_result.properties.rule, "filter_results[].detail": d.filter_result.properties.detail,
  };
  for (const [name, field] of Object.entries(fields)) assert.match(field.description, /remove before you share this file/i, name);
});

// --- Files of 0.2.0 --------------------------------------------------------------------------------
test("the index and comparison schemas are the ones of 0.2.0", () => {
  for (const f of ["store-index.schema.json", "store-compare.schema.json"]) {
    assert.equal(text(`schemas/${f}`), text(`${COMPAT}/${f}`), `${f} changed: a 0.2 viewer reads these files`);
  }
});

test("each record of 0.2.0 passes the present schema", () => {
  assert.ok(compatRuns.length >= 6, `expected at least 6 records, found ${compatRuns.length}`);
  for (const f of compatRuns) accepts(json(`${COMPAT}/${f}`), f);
});

test("the invented older record has the shape that it stands for", () => {
  const rec = json(`${COMPAT}/ruled-out-in-free-text.json`);
  const inText = rec.candidates.filter((c) =>
    rec.caveats.some((t) => t.includes(`${c.product} is ruled out`)) ||
    rec.shortlist.some((s) => s.product === c.product && s.counterevidence.some((x) => x.kind === "other" && /^Ruled out/.test(x.detail))));
  assert.equal(inText.length, 5);
  assert.ok(!JSON.stringify(rec).includes('"dealbreaker"'), "no typed removal");
  assert.ok(rec.offers.length > 0 && rec.offers.every((o) => !("product" in o)));
  const hit = new Set(rec.search_universe.sources_hit);
  assert.ok(rec.candidates.some((c) => c.evidence.some((e) => !hit.has(e.provenance.url))));
  for (const url of JSON.stringify(rec).match(/https?:\/\/[^/"]+/g)) assert.match(url, /\.example$/);
});

/** What is wrong with the runs of a private folder: the number of the run and the place, never a name or a value. */
function checkPrivateRuns(dir) {
  const files = readdirSync(dir).filter((f) => f.endsWith(".json") && !f.endsWith(".compare.json") && f !== "index.json").sort();
  const wrong = files.map((f, i) => {
    let rec;
    // The message of JSON.parse holds a piece of the text.
    try { rec = JSON.parse(readFileSync(join(dir, f), "utf8")); } catch { return `run ${i + 1}: not valid JSON`; }
    return validateRecord(rec) ? null : `run ${i + 1}: ${problems(validateRecord)}`;
  });
  return { count: files.length, wrong: wrong.filter(Boolean) };
}

test("the check of private runs prints no piece of a run", () => {
  const dir = mkdtempSync(join(tmpdir(), "discern-private-"));
  try {
    const put = (name, body) => writeFileSync(join(dir, name), body);
    put("a.json", JSON.stringify(plain()));
    put("b.json", "a secret gift");
    put("c.json", JSON.stringify({ ...plain(), outcome: "a secret outcome" }));
    put("c.compare.json", "{}"); put("c.features.compare.json", "{}"); put("index.json", "[]"); put("a.md", "text");
    const { count, wrong } = checkPrivateRuns(dir);
    assert.equal(count, 3);
    assert.equal(wrong.length, 2);
    assert.equal(wrong[0], "run 2: not valid JSON");
    assert.match(wrong[1], /^run 3: \/outcome must be equal to one of the allowed values/);
    assert.doesNotMatch(wrong.join(), /secret/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("private runs pass the present schema", () => {
  const dir = process.env.DISCERN_PRIVATE_RUNS;
  if (!dir) return console.log("skipped: private runs (DISCERN_PRIVATE_RUNS is not set)");
  const { count, wrong } = checkPrivateRuns(dir);
  assert.ok(count > 0, "the folder holds no run");
  assert.deepEqual(wrong, []);
  console.log(`private runs: ${count} passed`);
});

// --- Golden records and search coverage --------------------------------------------------------------
const goldens = readdirSync(join(root, "evals/golden")).filter((f) => f.endsWith(".json"));
const oneQuery = ["clothing-natural-materials.json", "gift-recipient.json", "safety-supplement.json"];

test("the added queries name a property, and no person, relation or occasion", () => {
  const relation = /\b(?:mom|mum|mother|dad|father|parent|wife|husband|partner|son|daughter|child|kid|brother|sister|grand\w+|aunt|uncle|friend|boss|colleague|he|she|his|her)s?\b/i;
  for (const f of goldens) {
    const rec = json(`evals/golden/${f}`);
    const { name, relationship, occasion } = rec.beneficiary;
    const added = rec.search_universe.queries_run.slice(json(`${COMPAT}/${f}`).search_universe.queries_run.length);
    for (const query of added) {
      assert.doesNotMatch(query, relation, f);
      for (const word of [name, relationship, occasion].filter(Boolean)) assert.ok(!query.toLowerCase().includes(word.toLowerCase()), `${f}: ${query}`);
    }
  }
});

test("no golden gives a coverage message, and the 0.2.0 copies of three do", () => {
  for (const f of goldens) assert.deepEqual(coverageViolations(json(`evals/golden/${f}`)), [], f);
  for (const f of oneQuery) {
    assert.deepEqual(coverageViolations(json(`${COMPAT}/${f}`)),
      ["coverage: 3 angles are declared and only 1 different query ran; each declared angle needs its own query"], f);
  }
});

test("a term in another alphabet is found as a whole word", () => {
  const rec = (query) => ({
    triage: { depth: "light" }, framed_requirements: { must_haves: ["übergröße"] },
    search_universe: { angles_swept: ["roundup", "requirement"], queries_run: ["sofa cover", query] },
  });
  assert.deepEqual(requirementTerms({ must_haves: ["übergröße"] }), ["übergröße"]);
  assert.deepEqual(coverageViolations(rec("sofa überzug übergröße kaufen")), []);
  assert.deepEqual(coverageViolations(rec("sofa überzug U\u0308BERGRO\u0308ßE")), [], "accents in two characters, upper case");
  const missing = coverageViolations(rec("sofa überzug kaufen"));
  assert.equal(missing.length, 1);
  assert.match(missing[0], /'übergröße'/);
  assert.equal(coverageViolations(rec("sofa übergrößenüberzug")).length, 1, "part of a longer word is not the word");
});

/** The notes for one must-have, if this query and one other ran. Each angle has its query, so each note is about a term. */
const termNotes = (need, query) => coverageViolations({
  triage: { depth: "light" }, framed_requirements: { must_haves: [need] },
  search_universe: { angles_swept: ["roundup", "requirement"], queries_run: ["best of 2026", query] },
});

for (const [size, letter] of [["small", "a"], ["large", "A"]]) {
  const word = letter.repeat(10000);
  for (const [form, need] of [["bare", word], ["in brackets", `(${word})`]]) {
    test(`a must-have of 10,000 ${size} letters, ${form}, gives a list and no error`, () => {
      assert.deepEqual(termNotes(need, `buy ${need} here`), [], "a query holds the word");
      const missing = termNotes(need, "something else");
      assert.ok(Array.isArray(missing), "no query holds the word");
      if (form === "bare") assert.equal(missing.length, 1, "no query holds the word");
    });
  }
}

test("a query with the same text holds the terms on both sides of a trademark sign", () => {
  for (const text of ["OLED™TV", "AMD®Ryzen"]) {
    assert.notDeepEqual(termNotes(text, "something else"), [], `${text} has a term`);
    assert.deepEqual(termNotes(text, text), [], text);
  }
});

// Each case is the only one for its part of the rule. The other cases of holdsWords are in clean.test.mjs.
for (const [name, text, words, want] of [
  ["a Latin letter or digit before a Japanese word", "IPX7防水 イヤホン", "防水", true],
  ["a Hiragana letter behind a Latin word", "LDACに対応", "LDAC", true],
  ["a longer word before a word that only ends in Japanese", "MyiPhone対応", "iPhone対応", false],
  ["a longer word behind a word that only starts in Japanese", "防水Cases", "防水Case", false],
  ["a mark behind it that takes no space of its own", "जलेबी", "जल", false],
  ["a digit behind it that is no decimal digit", "Quiet 5²", "Quiet 5", false],
  ["a letter of four bytes behind it", "Alder\u{10400}", "Alder", false],
  ["a second place that begins inside the first one", "15-5-5", "5-5", true],
  ["spaces at both ends of the words", "Alder Group", " Alder ", true],
]) test(`whole words: ${name}`, () => assert.equal(holdsWords(text, words), want));

for (const [rule, file, token] of [
  ["COVERAGE_SWEEP", "tools/coverage.mjs", "coverageViolations"],
  ["SAFETY_OVERRIDE", "tools/rules.mjs", "SAFETY_TEST_CLASSES"],
]) test(`the rule catalog names ${token} for ${rule}, and the anchor resolves`, () => {
  assert.deepEqual(json("evals/rule-catalog.json")[rule].anchor, { file, token });
  assert.ok(anchorResolves(text(file), token, true));
});

// --- Version, packages, line ends, ignored files ------------------------------------------------------
test("VERSION, package.json and package-lock.json hold the same version", () => {
  const version = text("VERSION").trim();
  assert.match(version, /^\d+\.\d+\.\d+(-dev)?$/);
  const lock = json("package-lock.json");
  assert.equal(json("package.json").version, version, "package.json");
  assert.equal(lock.version, version, "package-lock.json");
  assert.equal(lock.packages[""].version, version, "package-lock.json, root package");
});

test("the two packages that the tools import are normal dependencies", () => {
  const pkg = json("package.json");
  assert.deepEqual(Object.keys(pkg.dependencies ?? {}).sort(), ["ajv", "ajv-formats"]);
  assert.equal(pkg.devDependencies, undefined);
  const [major, minor, patch] = json("package-lock.json").packages["node_modules/fast-uri"].version.split(".").map(Number);
  assert.ok(major > 3 || (major === 3 && (minor > 1 || patch >= 9)), "fast-uri 3.0.0 to 3.1.8 has known faults");
});

test("text files have LF line ends", () => {
  assert.match(text(".gitattributes"), /^\* text=auto eol=lf$/m);
  const walk = (dir) => readdirSync(join(root, dir), { withFileTypes: true })
    .flatMap((d) => (d.isDirectory() ? walk(`${dir}/${d.name}`) : [`${dir}/${d.name}`]));
  const files = ["store/example", "evals", "tools"].flatMap(walk);
  assert.ok(files.length > 40, `only ${files.length} files found`);
  assert.deepEqual(files.filter((f) => text(f).includes("\r")), []);
});

test("git ignores private and temporary files, and keeps the example", () => {
  const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (git("rev-parse", "--is-inside-work-tree").status !== 0) return console.log("skipped: ignored files (not a git checkout)");
  const ignored = [".codex-review/x", "store/runs/x.json", "store/index.json", "store/runs/.tmp-0a1b2c3d4e5f",
    "store/example/runs/.tmp-0a1b2c3d4e5f", "viewer/store/runs/x.json", "viewer/store/index.json"];
  const kept = ["store/example/runs/x.json", "store/example/index.json", "viewer/store/store.go"];
  const out = git("check-ignore", "--no-index", "--", ...ignored, ...kept).stdout.trim().split(/\r?\n/);
  assert.deepEqual(out, ignored);
});

// --- The loader of the test files --------------------------------------------------------------------
test("the test loader fails for a failing file and for an empty folder", () => {
  const run = (files) => {
    const dir = mkdtempSync(join(tmpdir(), "discern-loader-"));
    try {
      for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
      const r = spawnSync(process.execPath, [join(root, "tools/test-check.mjs"), dir], { encoding: "utf8" });
      return { status: r.status, out: r.stdout + r.stderr };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };
  const empty = run({ "notes.txt": "no test here" });
  assert.equal(empty.status, 1);
  assert.match(empty.out, /no \*\.test\.mjs file/);

  // The first file ends its own process: the files after it must still count.
  const mixed = run({
    "a-early.test.mjs": "process.exit(0);",
    "b-code.test.mjs": "process.exitCode = 1; console.log('quiet failure');",
    "c-throw.test.mjs": "throw new Error('loud failure');",
    "d-good.test.mjs": "console.log('skipped: one part');",
  });
  assert.equal(mixed.status, 1);
  assert.match(mixed.out, /2 of 4: b-code\.test\.mjs, c-throw\.test\.mjs/);
  assert.match(mixed.out, /quiet failure/);
  assert.match(mixed.out, /loud failure/);
  assert.match(mixed.out, /skipped: one part/);

  const good = run({ "a.test.mjs": "import test from 'node:test'; test('x', () => {});" });
  assert.equal(good.status, 0, good.out);
});
