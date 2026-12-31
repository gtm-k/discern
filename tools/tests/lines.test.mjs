// The opening text: line 1, the heading with what stands behind it, and each fact. The records are cases of
// evals/check-cases.json with a change, evaluated like in a save.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { changedOutputs, confidenceBand, linesOf, noComparison, signedNeed, versionOf } from "../lines.mjs";
import { renderReport, reportText } from "../render.mjs";
import { evaluate, resultNotTested } from "../rules.mjs";

const root = new URL("../../", import.meta.url);
const load = (path) => JSON.parse(readFileSync(new URL(path, root), "utf8"));
const CASES = new Map(load("evals/check-cases.json").cases.map((one) => [one.name, one]));
const PLAIN = "third-product-recalled"; // breaks no rule: Alder Quiet 5 is the pick, Birch Hush the runner-up
const SAVED = { version: "0.3.0", id: "run-1", saved: true };

/** The opening text of a case, after a change of its record. */
function textOf(name, change = () => {}, { ctx = {}, switches } = {}) {
  const rec = structuredClone(CASES.get(name).record);
  change(rec);
  const all = { ...SAVED, ...ctx };
  return linesOf(rec, evaluate(rec, { version: versionOf(all.version), switches }), all);
}
const lineOne = ({ check }) => "**" + check.line + "** " + check.rest;
const lineTwo = ({ heading, below }) => "**" + heading + ".** " + below;
const fact = ({ facts }, start) => facts.filter((one) => one.startsWith(start));

/** Adds a recall of the pick. */
const recall = (rec, changes) => rec.candidates[0].filter_results.push({ kind: "recall", result: "breaks", detail: "Fire risk.", ...changes });
const PAGE = "https://www.cpsc.gov/Recalls/sample";

test("line 1 has a form for each state of a run", () => {
  assert.equal(lineOne(textOf(PLAIN)), "**Check: no broken rule.** Run run-1, saved by Discern 0.3.0. The check does not prove that a claim is true.");
  assert.equal(lineOne(textOf("price-over-the-limit")),
    '**WARNING: "Alder Quiet 5" costs 398 USD and your limit is 350 USD.** Run run-1, saved by Discern 0.3.0.');
  // Two entries of one rule are one rule, and a rule is counted by its name.
  assert.equal(lineOne(textOf("safety-page-of-the-maker")), '**WARNING: The record names no independent test of "Alder Quiet 5".** Run run-1, saved by Discern 0.3.0.');
  assert.equal(lineOne(textOf("pick-recalled-and-over-the-limit")), '**WARNING: "Alder Quiet 5" was removed for a recall.** 1 more rule is broken. Run run-1, saved by Discern 0.3.0.');
  assert.equal(lineOne(textOf("runner-up-recalled")), '**WARNING (record only): "Birch Hush" was removed for a recall.** No rule about the pick is broken. Run run-1, saved by Discern 0.3.0.');
  assert.equal(lineOne(textOf("no-feature-list", (rec) => { rec.triage.depth = "light"; rec.triage.stakes = "high"; rec.offers.push({ ...rec.offers[0], product: undefined, maker: undefined }); })).split("** ")[1],
    "1 more rule is broken. No rule about the pick is broken. Run run-1, saved by Discern 0.3.0.");
  const old = { ctx: { version: "0.2.0" } };
  assert.equal(lineOne(textOf("old-run", undefined, old)),
    "**NOT CHECKED: Discern 0.2 saved this run before this check existed.** Source counts and the price line were worked out again.");
  assert.equal(lineOne(textOf("old-run-with-a-recalled-pick", undefined, old)).replace(/^.*\*\* /, ""), "Run run-1. Discern 0.2 saved this run. Newer rules were not applied.");
  assert.equal(lineOne(textOf("outcome-every-product-removed", undefined, old)).replace(/^.*\*\* /, ""),
    "1 more rule is broken. Run run-1. Discern 0.2 saved this run. Newer rules were not applied.");
  // Not saved: the reason stands in place of the sentence with the id.
  const draft = { ctx: { saved: false, reason: "this is a draft" } };
  assert.equal(lineOne(textOf(PLAIN, undefined, draft)), "**Check: no broken rule.** Not saved: this is a draft. The check does not prove that a claim is true.");
  assert.equal(lineOne(textOf("pick-recalled-and-over-the-limit", undefined, draft)), '**WARNING: "Alder Quiet 5" was removed for a recall.** 1 more rule is broken. Not saved: this is a draft.');
  assert.equal(lineOne(textOf("runner-up-recalled", undefined, draft)), '**WARNING (record only): "Birch Hush" was removed for a recall.** No rule about the pick is broken. Not saved: this is a draft.');
});

test("the other broken rules are counted by their names", () => {
  const { check, broken } = textOf("old-run-as-a-draft"); // ten parts of seven rules
  assert.deepEqual([check.rest, broken.length], ["6 more rules are broken. Run run-1, saved by Discern 0.3.0.", 10]);
});

test("a fault of the pick stands before a fault of a runner-up", () => {
  const removeRunnerUp = (rec) => { rec.candidates[1].filter_results.push({ kind: "recall", result: "breaks", detail: "x", source_url: PAGE }); };
  for (const [name, first] of [["price-over-the-limit", '"Alder Quiet 5" costs 398 USD'], ["safety-no-test", "The record names no independent test"]]) {
    const { check, broken } = textOf(name, removeRunnerUp);
    assert.ok(check.line.startsWith("WARNING: " + first), check.line);
    assert.ok(broken[0].startsWith(first) && broken.at(-1).startsWith('"Birch Hush" was removed'), broken.join("\n"));
  }
});

test("line 2 has a heading and a text for each state", () => {
  assert.equal(lineTwo(textOf(PLAIN)), "**Pick: Alder Quiet 5 by Alder.** Recommended. Confidence: moderate (0.70). Price of the pick: 298 USD at ShopQ (verify at checkout).");
  assert.equal(lineTwo(textOf(PLAIN, (rec) => { rec.outcome = "RECOMMEND_WITH_CAVEATS"; rec.confidence_overall = 0.9; rec.offers = []; })),
    "**Pick: Alder Quiet 5 by Alder.** Recommended with caveats. Confidence: moderate (0.70; the agent stated 0.90, no claim about the pick shows more). Price of the pick: not established.");
  // An authoritative price needs no warning.
  assert.equal(textOf(PLAIN, (rec) => { Object.assign(rec.offers[0], { provenance_tier: "api", verify_at_checkout: false }); }).price, "298 USD at ShopQ");

  const tie = textOf("tie-of-two");
  assert.equal(tie.heading, "Tie: Alder Quiet 5 by Alder, Birch Hush by Birch");
  assert.equal(tie.price, 'Prices: "Alder Quiet 5" 298 USD at ShopQ; "Birch Hush" 199 USD at ShopR (verify at checkout).');
  assert.ok(tie.below.endsWith(" " + tie.price) && tie.below.startsWith("Recommended"));
  assert.equal(textOf("tie-of-two", (rec) => { rec.offers.shift(); }).price, 'Prices: "Alder Quiet 5" not established; "Birch Hush" 199 USD at ShopR (verify at checkout).');
  // One price that must be verified is enough for the warning, at the first or at the last product.
  const verified = (...indexes) => textOf("tie-of-two", (rec) => { for (const i of indexes) Object.assign(rec.offers[i], { provenance_tier: "api", verify_at_checkout: false }); }).price;
  assert.deepEqual([verified(0), verified(1), verified(0, 1)], [tie.price, tie.price, tie.price.replace(" (verify at checkout)", "")]);
  const none = textOf("tie-of-two", (rec) => { rec.offers = []; });
  assert.deepEqual([none.price, none.below.split(") ").at(-1).endsWith("Price of the pick: not established.")], [null, true]);

  const insufficient = (code) => lineTwo(textOf("not-enough-evidence-with-a-pick", (rec) => { rec.reason_code = code; rec.confidence_overall = 0.25; })).replace(/ Confidence.*/, "");
  assert.equal(insufficient("THIN_EVIDENCE"), "**No recommendation.** Not enough evidence (THIN_EVIDENCE).");
  assert.equal(insufficient("INSUFFICIENT_ACCESS"), "**No recommendation.** The needed pages could not be read (INSUFFICIENT_ACCESS).");
  assert.equal(insufficient("NO_CONSENSUS"), "**No recommendation.** The sources do not agree on a product (NO_CONSENSUS).");
  assert.equal(insufficient("UNSAFE_BRAND_PROXY"), "**No recommendation.** No independent test of a safety product was found (UNSAFE_BRAND_PROXY).");
  assert.match(textOf("not-enough-evidence-with-a-pick", (rec) => { rec.confidence_overall = 0.25; }).below, /\. Confidence: low \(0\.25\)\.$/);

  const NOTHING = " Price and shops are withheld.";
  assert.equal(lineTwo(textOf("pick-recalled")), "**Not recommended: Alder Quiet 5 by Alder.**" + NOTHING);
  assert.equal(lineTwo(textOf("safety-no-test")), "**Not recommended: Alder Quiet 5 by Alder.**" + NOTHING);
  assert.match(lineTwo(textOf("pick-fits-no-candidate")), /^\*\*Pick not matched: .+\.\*\* Price and shops are withheld\.$/);
  assert.equal(lineTwo(textOf("outcome-no-pick")), "**No single pick.**" + NOTHING);
  // In a tie the heading names only the product without a test.
  assert.equal(lineTwo(textOf("tie-with-one-unproven-product")).split(", ").length, 1);

  const shown = { switches: { WITHHOLD_WHEN_UNSAFE: false } };
  assert.equal(lineTwo(textOf("safety-no-test", undefined, shown)), "**Not recommended: Alder Quiet 5 by Alder.** Price of the pick: 298 USD at ShopQ (verify at checkout).");
  assert.match(lineTwo(textOf("tie-with-one-unproven-product", undefined, shown)), /\.\*\* Prices: "/);
});

test("the outcome has words for each state", () => {
  const words = (name) => textOf(name).words;
  assert.deepEqual(["pick-recalled", "safety-no-test", "pick-fits-no-candidate", "outcome-no-pick", "tie-of-two", PLAIN].map(words),
    ["Not recommended", "Not recommended", "Pick not matched", "No single pick", "Recommended", "Recommended"]);
});

test("a part about safety that could not run gives a heading with the names", () => {
  const rec = structuredClone(CASES.get(PLAIN).record);
  const parts = [{ id: "safety.test", since: "0.2.0", about: "pick", tests: "run", what: "x", broken() { throw new Error(); }, do: "x" }];
  const of = (record) => linesOf(record, evaluate(record, { version: "0.3.0", parts }), SAVED);
  assert.equal(lineTwo(of(rec)), "**Not tested: Alder Quiet 5 by Alder.** Price and shops are withheld.");
  delete rec.pick;
  assert.equal(of(rec).heading, "Not tested");
});

test("a record that could not be tested keeps only its recalls", () => {
  const rec = structuredClone(CASES.get(PLAIN).record);
  rec.framed_requirements.need = "! Quiet";
  const text = linesOf(rec, resultNotTested(["Recall: x", "Removed: y"]), SAVED);
  assert.deepEqual([text.heading, text.below, text.words, text.broken, text.facts, text.need, text.code, text.price],
    ["Not tested: Alder Quiet 5 by Alder", "", "Not tested", [], ["Recall: x", "Removed: y"], '"! Quiet"', "RECOMMEND", null]);
  assert.equal(lineOne(text), "**WARNING: Discern could not test this record.** Run run-1, saved by Discern 0.3.0.");
  assert.equal(linesOf({}, resultNotTested(), SAVED).heading, "Not tested");
});

test("the line about recalls stands first in each state with a finalist, and nothing says that there is no recall", () => {
  const states = ["pick-recalled", "safety-no-test", "tie-of-two", PLAIN, "not-enough-evidence-with-a-pick", "pick-fits-no-candidate", "pick-with-the-name-of-a-recalled-product"];
  for (const name of states) {
    const { facts } = textOf(name, (rec) => { rec.candidates[0].filter_results.push({ kind: "recall", result: "ok", detail: "There is no recall.", source_url: PAGE }); });
    assert.equal(facts[0], "Recall: Discern does not check this. Look yourself before you buy: www.cpsc.gov/Recalls (consumer products), www.fda.gov (food, medicine, medical devices), www.nhtsa.gov/recalls (cars, tires, child seats).", name);
    assert.ok(!/no recall/i.test(JSON.stringify(facts)), name);
    assert.equal(fact({ facts }, "Recall:").length, 1, name);
  }
  assert.deepEqual(fact(textOf("outcome-no-pick"), "Recall:"), []);
});

test("a pick that fits no product has no limits, no price limit and no sources", () => {
  for (const name of ["pick-fits-no-candidate", "outcome-no-pick"]) {
    const text = textOf(name, (rec) => { rec.framed_requirements.budget.currency = "zloty"; });
    for (const start of ["Not known", "Your limit", "Sources", "Newest"]) assert.deepEqual(fact(text, start), [], name);
    assert.equal(fact(text, "Research depth").length, 1);
  }
});

test("each limit of a finalist that is not known has a fact", () => {
  const more = (rec) => {
    rec.framed_requirements.dealbreakers = ["no plug"];
    rec.framed_requirements.profile_filters = ["no wool."];
    rec.candidates[0].filter_results[0].result = "unknown";
  };
  assert.deepEqual(fact(textOf(PLAIN, more), "Not known"), [
    'Not known about the pick: must-have "folds small".', 'Not known about the pick: dealbreaker "no plug".', 'Not known about the pick: profile limit "no wool.".',
  ]);
  assert.deepEqual(fact(textOf(PLAIN, more), "Limits"), ["Limits from your profile: no wool."]);
  assert.deepEqual(fact(textOf("tie-of-two", (rec) => { rec.candidates[1].filter_results = []; }), "Not known"), ['Not known about "Birch Hush": must-have "folds small".']);
  assert.deepEqual(fact(textOf(PLAIN), "Not known"), []);
  assert.deepEqual(fact(textOf(PLAIN), "Limits"), ["Limits from your profile: none recorded."]);
});

test("three removals have a line, and the others only their names", () => {
  const add = (rec, name, entry) => {
    const product = structuredClone(rec.candidates[1]);
    Object.assign(product, { product: name, maker: name.split(" ")[0], durable_ids: { model_no: name }, filter_results: [{ detail: "x", result: "breaks", ...entry }] });
    rec.candidates.push(product);
  };
  const { facts } = textOf(PLAIN, (rec) => {
    rec.candidates = rec.candidates.slice(0, 2);
    rec.framed_requirements.dealbreakers = ["no wool"];
    const limit = { kind: "dealbreaker", rule: "no wool" };
    add(rec, "Fir Two", limit);
    add(rec, "Gum Three", { ...limit, source_url: "https://shop.example/gum" });
    add(rec, "Elm One", { kind: "recall", source_url: PAGE });
    add(rec, "Hazel Four", { kind: "recall" });
    add(rec, "Iris Five", limit);
  });
  assert.deepEqual(facts.slice(1, 6), [
    'Not known about the pick: dealbreaker "no wool".',
    'Removed for a recall: "Elm One" by Elm. Page: ' + PAGE + ". Compare the model.",
    'Removed for a recall: "Hazel Four" by Hazel. No page was named.',
    'Removed, not confirmed: "Fir Two" by Fir. Limit "no wool". No page named.',
    'Also removed, not confirmed: "Gum Three", "Iris Five".',
  ]);
  const many = textOf(PLAIN, (rec) => { rec.candidates = rec.candidates.slice(0, 2); for (const name of ["Elm One", "Fir Two", "Gum Three", "Hazel Four", "Iris Five"]) add(rec, name, { kind: "recall" }); });
  assert.deepEqual(fact(many, "Also"), ['Also removed for a recall: "Hazel Four", "Iris Five".']);
});

test("a removed product with a similar name and an older run have their lines behind the removals", () => {
  const similar = textOf(PLAIN, (rec) => {
    const other = structuredClone(rec.candidates[1]);
    rec.candidates.push(Object.assign(other, { product: "Alder Quiet 5 Pro", maker: "Alder", durable_ids: { model_no: "AQ5P" }, filter_results: [{ kind: "recall", result: "breaks", detail: "x", source_url: PAGE }] }));
  });
  const at = similar.facts.findIndex((one) => one.startsWith("A product with a similar name was removed"));
  assert.ok(at > similar.facts.findIndex((one) => one.startsWith("Removed for a recall")) && at > 0, similar.facts.join("\n"));
  const OLDER = "Older run: products that it ruled out can show as eligible. Read the caveats.";
  assert.ok(textOf("old-run", undefined, { ctx: { version: "0.2.0" } }).facts.includes(OLDER));
  assert.ok(!textOf(PLAIN).facts.includes(OLDER));
});

test("a price limit that was not tested or has no currency is named one time", () => {
  assert.deepEqual(fact(textOf(PLAIN, (rec) => { delete rec.framed_requirements.budget.currency; }), "Your limit"), ["Your limit has no currency. It was read as USD."]);
  assert.deepEqual(fact(textOf(PLAIN, (rec) => { rec.offers = []; }), "Your limit"), ["Your limit of 350 USD was not tested. No good price of the pick was found."]);
  const unread = "Your limit of 350 zloty was not tested. The currency of your limit could not be read.";
  assert.deepEqual(fact(textOf("tie-of-two", (rec) => { rec.framed_requirements.budget.currency = "zloty"; }), "Your limit"), [unread]);
  assert.deepEqual(fact(textOf(PLAIN), "Your limit"), []);
});

test("the basis of the pick has a sentence for each cause and for each kind", () => {
  const RIVAL = '"Birch Hush"';
  const withBasis = (name, basis, more = () => {}, options) => fact(textOf(name, (rec) => { rec.pick_basis = basis; more(rec); }, options), RIVAL);
  const note = { kind: "value", note: "It costs half." };
  assert.deepEqual(withBasis("rival-with-a-higher-score", note), [RIVAL + " has a higher score. The pick was chosen for its value: It costs half."]);
  assert.deepEqual(withBasis("rival-with-the-same-score-and-as-many-sources", note), [RIVAL + " has the same score and at least as many sources. The pick was chosen for its value: It costs half."]);
  const [features] = withBasis("rival-better-on-one-feature", note);
  assert.match(features, /^"Birch Hush" is better on [^"]+ and worse on nothing that is known\. The pick was chosen for its value: It costs half\.$/);
  // Here the rival has the lower score. With both causes the score stands first.
  const both = withBasis("rival-better-on-one-feature", note, (rec) => { rec.shortlist[1].fundamentals_card.fundamentals_score = 0.9; });
  assert.deepEqual(both.map((one) => one.split(/ on | score/)[0]), [RIVAL + " has a higher", RIVAL + " is better"]);
  const CHOICES = {
    value: "for its value", price: "for its price", preference: "for the buyer's preference", availability: "because it is available", gift_returns: "because it can be returned",
  };
  for (const [kind, words] of Object.entries(CHOICES)) {
    assert.deepEqual(withBasis("rival-with-a-higher-score", { kind }), [RIVAL + " has a higher score. The pick was chosen " + words + "."]);
    assert.deepEqual(withBasis("rival-with-a-higher-score", { kind, note: "Yes" }), [RIVAL + " has a higher score. The pick was chosen " + words + ": Yes."]);
  }
  assert.deepEqual(fact(textOf(PLAIN, (rec) => { rec.pick_basis = note; }), RIVAL), [], "no other product is ahead");
});

test("the facts tell how many checks the agent ran, if there was a session", () => {
  const count = (checks) => fact(textOf(PLAIN, undefined, { ctx: { session: { checks } } }), "The agent ran");
  assert.deepEqual([2, 1, 0, 3, 5, null].map(count), [
    ["The agent ran 2 checks."], ["The agent ran 1 check."], ["The agent ran no check before this report."], ["The agent ran 3 checks."],
    ["The agent ran 5 checks. The method permits 3."], [],
  ]);
  assert.deepEqual(fact(textOf(PLAIN), "The agent ran"), []);
});

test("the first record of a request is the one of its first check, or of its first finish if no check ran", () => {
  const changes = [{ path: ["framed_requirements", "budget", "max"], before: 300, after: 350, gift: false, shop: false }];
  const of = (checks) => textOf(PLAIN, undefined, { ctx: { session: { checks, changes } } }).facts.filter((one) => one.startsWith("Changed after"));
  assert.deepEqual([of(1), of(0)], [["Changed after the first check: price limit: 300 → 350"], ["Changed after the first report: price limit: 300 → 350"]]);
});

test("a saved run says what is different from the save", () => {
  const same = { discern_version: "0.3.0", rules: "1a2b3c4d", state: "ok", broken: [], sources: 2, confidence: 0.7, price: "298 USD at ShopQ (verify at checkout)", policy: "pick" };
  const since = (name, changes, change, options = {}) => textOf(name, change, { ...options, ctx: { delivered: { ...same, ...changes }, ...options.ctx } }).facts
    .filter((one) => /^(When this run|Changed since)/.test(one));
  assert.deepEqual(since(PLAIN, {}), []);
  assert.deepEqual(since(PLAIN, { broken: ["price.max"] }), ["When this run was saved, 1 rule was broken (price). The present rules find none."]);
  assert.deepEqual(since(PLAIN, { broken: ["price.max", "citation.unlisted", "citation.failed"] }), ["When this run was saved, 2 rules were broken (price, citation). The present rules find none."]);
  assert.deepEqual(since("runner-up-cites-an-unlisted-page", {}), ["When this run was saved, no rule was broken. The present rules find 1 (citation)."]);
  assert.deepEqual(since("runner-up-cites-an-unlisted-page", { broken: ["citation.failed"] }), [], "the same rule");
  assert.deepEqual(since("runner-up-cites-an-unlisted-page", { broken: ["price.max"] }), ["When this run was saved, 1 rule was broken (price). The present rules find 1 (citation)."], "one rule in the place of another");
  assert.deepEqual(since(PLAIN, { sources: 3 }), ["Changed since the save: sources 3 → 2."]);
  assert.deepEqual(since(PLAIN, { confidence: 0.79 }), ["Changed since the save: confidence 0.79 → 0.70."]);
  assert.deepEqual(since(PLAIN, { confidence: 0.7004 }), []);
  assert.deepEqual(since(PLAIN, { price: "299 USD at ShopQ" }), ["Changed since the save: the price changed."]);
  assert.deepEqual(since(PLAIN, { price: null }), ["Changed since the save: the price changed."], "the save found no price");
  assert.deepEqual(since(PLAIN, { price: null, policy: "tie" }), ["Changed since the save: the price changed; result tie → pick."], "a tie withholds no price");
  assert.deepEqual(since(PLAIN, { price: null, policy: "unproven" }), ["Changed since the save: result unproven → pick."], "the save can have withheld it");
  assert.deepEqual(since(PLAIN, { policy: "removed", price: "298 USD at ShopQ (verify at checkout)" }), ["Changed since the save: result removed → pick."]);
  assert.deepEqual(since(PLAIN, { sources: null, confidence: null, policy: "failed", price: null }),
    ["Changed since the save: sources none → 2; confidence none → 0.70; result failed → pick."]);
  // Delivered as the pick, and now without a test: the price is withheld, but that it changed is not.
  const now = since("safety-no-test", {}, (rec) => { rec.offers[0].price = 333; });
  assert.match(now.at(-1), /the price changed; result pick → unproven\.$/);
  assert.ok(!/333|298|ShopQ/.test(now.join()));
  // A draft and a new save have nothing to compare.
  assert.deepEqual(since(PLAIN, { sources: 9 }, undefined, { ctx: { saved: false, reason: "this is a draft" } }), []);
});

test("the sources are counted by their kind", () => {
  const plain = "Sources: 2 counted as independent (lab-one.example, forum-one.example), 2 opened. Discern did not check who owns them.";
  assert.deepEqual(fact(textOf(PLAIN), "Sources"), [plain]);
  assert.deepEqual(fact(textOf(PLAIN, (rec) => { rec.candidates[0].recurrence_over_clusters = 5; }), "Sources"), [plain.replace("opened. ", "opened. The agent stated 5. ")]);
  const add = (rec, name, changes, more) => {
    const claim = structuredClone(rec.candidates[0].evidence[0]);
    Object.assign(claim, { source_cluster_id: name, ...more });
    Object.assign(claim.provenance, { url: "https://" + name + ".example/x", owner: name, ...changes });
    rec.candidates[0].evidence.push(claim);
    rec.search_universe.sources_hit.push(claim.provenance.url);
  };
  const paid = (rec) => add(rec, "paid-one", {}, { affiliate_or_sponsored_flag: true });
  const maker = (rec, name) => add(rec, name, { source_class: "manufacturer_spec" });
  assert.deepEqual(fact(textOf(PLAIN, (rec) => { paid(rec); maker(rec, "spec-one"); maker(rec, "spec-two"); }), "Sources"),
    [plain.replace("opened. ", "opened. Also 1 paid. Also 2 from the maker. ")]);
  assert.deepEqual(fact(textOf(PLAIN, (rec) => { paid(rec); add(rec, "birch"); }), "Sources"), [plain.replace("opened. ", "opened. Also 1 paid. Also 1 from another maker. ")]);
  assert.deepEqual(fact(textOf(PLAIN, (rec) => { rec.candidates[0].evidence = rec.candidates[0].evidence.slice(0, 1); }), "Sources"),
    ["Sources: 1 counted as independent (lab-one.example), 1 opened. The agent stated 2. Discern did not check who owns them."]);
  assert.deepEqual(fact(textOf(PLAIN, (rec) => { rec.candidates[0].recurrence_over_clusters = 0; }), "Sources"), ["Sources: 0 counted as independent, 0 opened. Discern did not check who owns them."]);
  assert.deepEqual(fact(textOf("tie-of-two"), "Sources").map((one) => one.split(" (")[0]), ['Sources of "Alder Quiet 5": 2 counted as independent', 'Sources of "Birch Hush": 2 counted as independent']);
});

test("the newest page, the helper returns, the depth and the safety product have their sentences", () => {
  assert.deepEqual(fact(textOf(PLAIN), "Newest"), ["Newest page about the pick: 2026-08."]);
  assert.deepEqual(fact(textOf("tie-of-two"), "Newest"), ['Newest page about "Alder Quiet 5": 2026-08.', 'Newest page about "Birch Hush": 2026-08.']);
  assert.deepEqual(fact(textOf(PLAIN, (rec) => { for (const one of rec.candidates[0].evidence) delete one.provenance.date; }), "Newest"), []);

  const returns = (seen, unreadable) => fact(textOf(PLAIN, undefined, { ctx: { returns: { seen, unreadable } } }), "Helper")[0];
  assert.equal(returns(3, 1), "Helper returns: 2 read, 1 could not be read. Discern did not compare them with this report.");
  assert.equal(returns(4, 0), "Helper returns: 4 read. Discern did not compare them with this report.");
  assert.equal(returns(1, 0), "Helper returns: 1 read. Discern did not compare it with this report.");
  assert.equal(returns(0, 0), "Helper returns: none recorded.");
  assert.deepEqual(fact(textOf(PLAIN), "Helper"), ["Helper returns: none recorded."]);

  const depth = (changes, name = PLAIN) => fact(textOf(name, (rec) => Object.assign(rec.triage, changes)), "Research depth")[0];
  assert.equal(depth({}), "Research depth: standard.");
  assert.equal(depth({ depth: "light", depth_reason: "It costs little." }), "Research depth: light (the signals say standard). Reason: It costs little.");
  assert.equal(depth({ depth: "deep" }), "Research depth: deep (the signals say standard).");
  assert.equal(depth({ depth: "light", depth_reason: "199 USD at ShopQ" }, "pick-recalled"), "Research depth: light (the signals say standard).");
  assert.deepEqual(["third-product-recalled", "safety-no-test", "safety-not-stated"].map((name) => fact(textOf(name), "Safety product")), [["Safety product: no."], [], []]);
});

test("a withheld state names no amount and no shop of a finalist", () => {
  const reveal = (rec) => {
    rec.pick_basis = { kind: "price", note: "Only 199 USD at ShopQ" };
    Object.assign(rec.triage, { depth: "light", depth_reason: "199 USD at ShopQ" });
    Object.assign(rec.offers[0], { price: 199 });
  };
  const secret = /199|ShopQ|shopq/;
  // A recalled pick over the limit, and a heater whose only proof is a review on the site of the shop that sells it.
  const overLimit = (rec) => { reveal(rec); rec.framed_requirements.budget.max = 150; };
  const inShop = (rec) => {
    reveal(rec);
    const [claim] = rec.candidates[0].evidence;
    Object.assign(claim.provenance, { url: "https://shopq.example/alder-quiet-5", owner: "Buyer", source_class: "retailer_review" });
    rec.candidates[0].evidence = [claim];
  };
  for (const [name, change] of [["pick-recalled", overLimit], ["safety-no-test", inShop], ["pick-recalled", inShop], ["rival-with-a-higher-score", (rec) => { reveal(rec); recall(rec, { source_url: PAGE }); }]]) {
    const text = textOf(name, change);
    assert.ok(text.price === null && !secret.test(JSON.stringify([text.check, text.heading, text.below, text.broken, text.facts])), name + "\n" + JSON.stringify(text, null, 1));
  }
  const shop = textOf("safety-no-test", inShop);
  assert.match(fact(shop, "Sources")[0], /^Sources: 1 counted as independent, 1 opened\./, "the count stays");
  // Only a withheld state leaves the site out. In state pick the shop of the pick is no secret.
  const inPick = textOf(PLAIN, inShop);
  assert.match(inPick.heading, /^Pick: /);
  assert.match(fact(inPick, "Sources")[0], /^Sources: 1 counted as independent \(shopq\.example\), 1 opened\./);
  // The address of a removal is its proof. It prints in full, also on the site of the shop.
  const proof = textOf(PLAIN, (rec) => recall(rec, { source_url: "https://shopq.example/recall" }));
  assert.equal(fact(proof, "Removed")[0], 'Removed for a recall: "Alder Quiet 5" by Alder. Page: https://shopq.example/recall. Compare the model.');
});

test("the need has the sign of the state, and one that begins like a sign stands in quotation marks", () => {
  assert.deepEqual(["warning", "record", "old", "ok"].map((state) => signedNeed("Lamp", state)), ["! Lamp", "* Lamp", "? Lamp", "Lamp"]);
  assert.deepEqual(["! Lamp", "* Lamp", "? Lamp", "!Lamp", "Lamp ! "].map((need) => signedNeed(need, "ok")), ['"! Lamp"', '"* Lamp"', '"? Lamp"', "!Lamp", "Lamp ! "]);
  assert.equal(signedNeed("! Lamp", "warning"), '! "! Lamp"');
  assert.equal(textOf(PLAIN, (rec) => { rec.framed_requirements.need = "? Lamp"; }).need, '"? Lamp"');
});

test("the line of reindex names only what differs from the last outputs", () => {
  const file = { state: "ok", check: { broken: [] }, sources: { shown: 2 }, confidence: 0.79, price: "198 USD at Shop B", policy: "pick" };
  const now = { state: "ok", broken: [], sources: 2, confidence: 0.79, price: "198 USD at Shop B", policy: "pick" };
  assert.equal(changedOutputs(file, now), null);
  assert.equal(changedOutputs({ ...file, price: null, policy: "removed" }, { ...now, policy: "removed" }), null, "the last file withheld the price");
  assert.equal(changedOutputs(file, { ...now, state: "warning", broken: ["price.max"], sources: 1, confidence: 0.62, price: "300 USD", policy: "unproven" }),
    "changed since its files were last made: state ok → warning; broken none → price.max; sources 2 → 1; confidence 0.79 → 0.62; the price changed; result pick → unproven.");
  assert.equal(changedOutputs({ ...file, state: "warning", check: { broken: [{ part: "price.max" }, { part: "citation.failed" }, { part: "citation.failed" }] } }, { ...now, state: "warning", broken: ["order.score"] }),
    "changed since its files were last made: broken price.max, citation.failed → order.score.");
  assert.equal(changedOutputs(file, { state: "warning", broken: ["check.failed"], sources: null, confidence: null, price: undefined, policy: "failed" }),
    "changed since its files were last made: state ok → warning; broken none → check.failed; sources 2 → none; confidence 0.79 → none; result pick → failed.");
});

test("no text of the record can end a quotation, draw a bar or turn the direction", () => {
  const { bad } = load("evals/hostile-text.json");
  for (const { text } of bad) {
    const all = textOf(PLAIN, (rec) => {
      rec.framed_requirements.need = rec.framed_requirements.must_haves[0] = text;
      rec.framed_requirements.profile_filters = [text];
      rec.candidates[0].product = rec.pick.product = text;
      Object.assign(rec.triage, { depth: "light", depth_reason: text });
      rec.offers[0].merchant = text;
    });
    const texts = [all.check.line, all.check.rest, all.heading, all.below, ...all.broken, ...all.facts, all.need, all.price ?? ""];
    for (const one of texts) assert.ok(!/[█▒░│\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]|··/u.test(one), JSON.stringify(one));
  }
});

test("the forms of the good fixtures are the forms of the facts", () => {
  // Each fact of a good fixture begins like one that this file can make.
  const starts = /^(Recall: |Not known about |Removed for a recall: |Removed, not confirmed: |Also removed|A product with a similar name|Older run: |Your limit |"|The agent ran |When this run |Changed (since|after) |Sources|Newest page about |Helper returns: |Research depth: |Safety product: no\.|Limits from your profile: |This request |An earlier )/;
  const files = readdirSync(new URL("evals/features/", root)).filter((name) => name.endsWith(".json"));
  assert.ok(files.length > 10);
  for (const name of files.filter((one) => !/^(good-)?text/.test(one))) for (const one of load("evals/features/" + name).facts) assert.match(one, starts, name);
});

test("small helpers: the version, the band and the sentence about a missing comparison", () => {
  assert.deepEqual([undefined, "x", "0.2.0", "0.2.9", "0.1.0", "0.3.0-dev", "1.0.0"].map(versionOf), ["0.2.0", "0.2.0", "0.2.0", "0.2.0", "0.2.0", "0.3.0-dev", "1.0.0"]);
  assert.deepEqual([0.8, 0.79, 0.5, 0.2, 0.1, NaN, Infinity, "1"].map(confidenceBand), ["high", "moderate", "moderate", "low", "negligible", "unknown", "unknown", "unknown"]);
  assert.deepEqual([noComparison("a product has no name"), noComparison(null)], ["There is no comparison file: a product has no name.", ""]);
});

// --- In the report --------------------------------------------------------------------------------------------------------------

test("the grid takes claims and entries from the product, also behind another spelling or a second entry", () => {
  const rec = structuredClone(CASES.get(PLAIN).record);
  const [entry] = rec.shortlist;
  entry.product = "alder quiet 5"; // the candidate has large letters
  rec.shortlist.push({ ...structuredClone(entry), counterevidence: [{ kind: "defect", detail: "It cannot be repaired.", source: "Lab One" }] });
  const gridOf = (report) => report.slice(report.indexOf("## The grid"), report.indexOf("## Runners-up"));
  const grid = gridOf(renderReport(rec)), row = grid.slice(grid.indexOf("Alder Quiet 5 by Alder"));
  assert.match(row, /^Alder Quiet 5 by Alder .*\n {3}- It blocks low noise and ran for 31 hours\. — .*\n {3}- Users wear it for a day\. — .*\n {3}- counterevidence \(defect\): It cannot be repaired\. — source: Lab One\n/);
  assert.equal(grid.split("Alder Quiet 5 by Alder").length, 2, "one row");
  // One dealbreaker in the second entry removes the product, and then the grid does not hold it.
  rec.shortlist.at(-1).counterevidence[0].kind = "dealbreaker";
  const removed = renderReport(rec);
  assert.ok(!gridOf(removed).includes("Alder Quiet 5"));
  assert.ok(removed.includes('\n## Removed products\n- "Alder Quiet 5" by Alder: Breaks a hard limit. '), removed);
});

const paragraphs = (report) => report.split("\n\n");
test("line 1 is the first line of a report, and without a context it is a draft", () => {
  const rec = CASES.get(PLAIN).record;
  assert.equal(renderReport(rec, SAVED).split("\n")[0], "**Check: no broken rule.** Run run-1, saved by Discern 0.3.0. The check does not prove that a claim is true.");
  assert.equal(renderReport(rec).split("\n")[0], "**Check: no broken rule.** Not saved: this is a draft. The check does not prove that a claim is true.");
  // Nobody can leave the rules out: a report without a result tests the record itself.
  assert.match(renderReport(CASES.get("pick-recalled").record, SAVED), /^\*\*WARNING: "Alder Quiet 5" was removed for a recall\.\*\* /);
  const report = renderReport(rec, { ...SAVED, no_comparison: "a product has no name" }), [, , facts, body] = paragraphs(report);
  assert.ok(facts.startsWith("- Recall: "));
  assert.ok(body.startsWith("## Need\n"));
  assert.ok(report.includes("\n\nThere is no comparison file: a product has no name.\n\n## Pick — "));
});

test("the report of a record that could not be tested has these parts and no other", () => {
  const rec = structuredClone(CASES.get("pick-recalled").record);
  rec.caveats = ["Fire risk. Still sold for 298 USD at ShopQ.", "Keep it dry."];
  rec.framed_requirements.need = "Quiet *headphones*";
  const recalls = ["Recall: Discern does not check this. Look yourself before you buy: www.cpsc.gov/Recalls (consumer products).", "Removed for a recall: \"X\" by X. Page: https://shopq.example/r. Compare the model."];
  const of = (texts, ctx = {}) => paragraphs(reportText(rec, { ...SAVED, ...ctx, result: resultNotTested(texts) }));
  const search = "## Search universe\nQueries run: quiet headphones that fold small, headphones forum, noise cancelling headphones test\nSources hit: ";
  const parts = of(recalls);
  assert.deepEqual(parts.map((one) => one.slice(0, 200)).map((one) => (one.startsWith("## Search") ? search : one)), [
    "**WARNING: Discern could not test this record.** Run run-1, saved by Discern 0.3.0.",
    "**Not tested: Alder Quiet 5 by Alder.**",
    "- Recall: Discern does not check this. Look yourself before you buy: `www.cpsc.gov/Recalls` (consumer products).\n- Removed for a recall: \"X\" by X. Page: `https://shopq.example/r`. Compare the model.",
    "## Need\nQuiet \\*headphones\\*\nBudget: up to 350 USD",
    "Outcome: Not tested.",
    "## How they compare\nDiscern could not test this record.",
    "## Caveats\n- Fire risk. Still sold for \\[withheld\\] at \\[withheld\\].\n- Keep it dry.",
    search,
    "The agent's reasons are in the saved record: store/runs/run-1.json.",
    "End of report. Run run-1, 32 lines. Saved in store/runs/run-1.md.",
  ].map((one) => one.slice(0, 200)));
  assert.equal(parts.join("\n\n").split("\n").length, 32);
  assert.ok(parts.find((one) => one.startsWith(search)), "the search record stays");
  assert.ok(of([])[2].startsWith("## Need"), "without a recall no fact stands there");
  assert.equal(of(recalls.slice(0, 1))[2].split("\n").length, 1);
  // A field of the search record that nobody recorded is no empty list.
  const searched = (universe) => paragraphs(reportText({ ...rec, search_universe: universe }, { ...SAVED, result: resultNotTested([]) })).find((one) => one.startsWith("## Search"));
  const record = (value, fetches) => ["## Search universe", ...["Queries run", "Sources hit", "Failed/blocked", "Tiers unavailable", "Budgets hit"].map((name) => name + ": " + value), "Fetches used: " + fetches, "Angles swept: " + value].join("\n");
  assert.equal(searched(undefined), record("not recorded", "not recorded"));
  assert.equal(searched({ queries_run: "x", sources_hit: null }), record("not recorded", "not recorded"));
  assert.equal(searched({ queries_run: [], sources_hit: [], sources_failed_or_blocked: [], tiers_unavailable: [], budgets_hit: [], angles_swept: [], fetches_used: 0 }), record("none", 0));
  // The places in the last two lines follow the store and the state of the run.
  const end = (ctx) => of([], ctx).slice(-2);
  assert.deepEqual(end({ store: "/somewhere/else" }), ["The agent's reasons are in the saved record: runs/run-1.json in the store.", "End of report. Run run-1, 29 lines. Saved in runs/run-1.md in the store."]);
  const draft = { saved: false, reason: "this is a draft" };
  assert.deepEqual(end({ ...draft, name: "lamp" }), ["The agent's reasons are in the draft: store/runs/drafts/lamp/record.json.", "End of report. 29 lines. Not saved."]);
  assert.equal(end(draft)[0], "The agent's reasons are in the record.");
  delete rec.caveats;
  assert.ok(!of([]).some((one) => one.startsWith("## Caveats")));
});

test("a report that cannot be made says that the record could not be tested", () => {
  const rec = { ...CASES.get(PLAIN).record, get rationale() { throw new TypeError("x"); } };
  assert.throws(() => reportText(rec, SAVED), TypeError);
  const report = renderReport(rec, { ...SAVED, result: { ...evaluate(CASES.get("pick-recalled").record, { version: "0.3.0" }) } });
  assert.match(report, /^\*\*WARNING: Discern could not test this record\.\*\* Run run-1/);
  assert.match(report, /\n- Recall: .*\n- Removed for a recall: "Alder Quiet 5"/);
  assert.match(renderReport(null), /^\*\*WARNING: Discern could not test this record\.\*\* Not saved: this is a draft\.\n\n\*\*Not tested\.\*\*/);
});

test("only one module holds the fixed words of the opening text", () => {
  const programs = readdirSync(new URL("tools/", root)).filter((name) => name.endsWith(".mjs") && !name.startsWith("test-"));
  const holds = (words) => programs.filter((name) => readFileSync(new URL("tools/" + name, root), "utf8").includes(words));
  const START = /\*\*(?:WARNING|NOT CHECKED|Check:)|"(?:WARNING|NOT CHECKED|Check:)/;
  assert.deepEqual(programs.filter((name) => START.test(readFileSync(new URL("tools/" + name, root), "utf8"))), ["lines.mjs"]);
  assert.deepEqual(holds("Price and shops are withheld").filter((name) => name !== "page.mjs"), ["lines.mjs"]);
});
