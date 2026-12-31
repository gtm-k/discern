// What changed after the first check: the comparison of two records, the sentence for each difference, and what a report shows
// of them when price and shops are withheld or the product is a gift.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { diffRecords } from "../changes.mjs";
import { chartOf } from "../chart.mjs";
import { main } from "../discern.mjs";
import { changeLines, RUNNING } from "../lines.mjs";
import { evaluate } from "../rules.mjs";
import { main as storeMain, recordFault } from "../store.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const CASES = new Map(json(join(root, "evals/check-cases.json")).cases.map((one) => [one.name, one.record]));
/** The record of a case, after a change. The first one breaks no rule. */
function recordOf(name = "third-product-recalled", change = () => {}) {
  const rec = structuredClone(CASES.get(name));
  change(rec);
  return rec;
}
const SCHEMA = json(join(root, "schemas/recommendation-object.schema.json"));
const resolved = (schema) => (schema.$ref ? SCHEMA.$defs[schema.$ref.split("/").at(-1)] : schema);

/**
 * A record with every field of the schema but "recorded". What "given" holds stays, and each list that it does not hold gets three
 * entries. All entries of a list are different.
 */
function fullRecord(given) {
  const make = (where, name, n, value) => {
    const schema = resolved(where), type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
    if (type === "object" && value !== null) return Object.fromEntries(Object.entries(schema.properties).filter(([key]) => key !== "recorded").map(([key, inner]) => [key, make(inner, key, n, value?.[key])]));
    if (type === "array") return (value ?? [1, 2, 3]).map((one, i) => make(schema.items, name, 10 * n + i + 1, value && one));
    if (value !== undefined) return value;
    if (schema.enum) return schema.enum[n % schema.enum.length];
    if (type === "boolean") return n % 2 === 0;
    if (type === "integer") return n % 5;
    if (type === "number") return (n % 7) / 10;
    return /url|link|source$|_ref$|sources_/.test(name) ? `https://${name.replaceAll("_", "-")}-${n}.example/page` : name === "country" ? "US" : `${name} ${n}`;
  };
  return make(SCHEMA, "record", 0, given);
}
/** Each path in a value, for fields and for entries. */
const pathsIn = (value, path = []) => (value !== null && typeof value === "object"
  ? Object.keys(value).flatMap((key) => { const at = [...path, Array.isArray(value) ? Number(key) : key]; return [at, ...pathsIn(value[key], at)]; }) : []);
const at = (value, path) => path.reduce((inner, step) => inner[step], value);
const other = (value) => (typeof value === "string" ? `${value} other` : typeof value === "number" ? value + 1 : !value);
const changed = (change, rec = fullRecord()) => { const last = structuredClone(rec); change(last); return diffRecords(rec, last); };
const swap = (list, i = 0, j = 1) => { [list[i], list[j]] = [list[j], list[i]]; };
const reversed = (list) => list.reverse();

// --- The comparison -------------------------------------------------------------------------------------------------------------------------

test("each field that changes, each field and entry that goes, and each new entry is a difference", () => {
  const rec = fullRecord(), paths = pathsIn(rec);
  assert.ok(paths.length > 600, String(paths.length));
  assert.deepEqual(diffRecords(rec, structuredClone(rec)), []);
  for (const path of paths) {
    const key = path.at(-1), name = path.join("/"), value = at(rec, path), holder = (last) => at(last, path.slice(0, -1));
    const isEntry = typeof key === "number";
    const cases = { deleted: (last) => (isEntry ? holder(last).splice(key, 1) : delete holder(last)[key]) };
    if (value === null || typeof value !== "object") cases.changed = (last) => { holder(last)[key] = other(value); };
    if (isEntry && key === 0) Object.assign(cases, { copied: (last) => holder(last).push(structuredClone(value)), "copied to the front": (last) => holder(last).unshift(structuredClone(value)) });
    for (const [what, change] of Object.entries(cases)) {
      const found = changed(change, rec);
      assert.ok(found.length > 0, `${name} ${what}`);
      if (isEntry && what !== "changed") assert.equal(found.length, 1, `${name} ${what}: ${JSON.stringify(found.map((one) => one.path))}`);
      for (const one of found) assert.ok(one.path.length > 0 && ("before" in one || "after" in one) && JSON.stringify(one.before) !== JSON.stringify(one.after), `${name} ${what}`);
    }
  }
  // An entry that moves to another product.
  const lists = [["candidates", "evidence"], ["candidates", "filter_results"], ["shortlist", "counterevidence"], ["shortlist", "fundamentals_card", "fundamentals"]];
  for (const [list, ...inner] of lists) {
    const found = changed((last) => { at(last, [list, 1, ...inner]).push(at(last, [list, 0, ...inner]).shift()); }, rec);
    assert.deepEqual(found.map((one) => ["before" in one, "after" in one]).sort(), [[false, true], [true, false]], inner.join("/"));
  }
  assert.deepEqual(diffRecords({ ...rec, recorded: { at: "1" } }, { ...rec, recorded: { at: "2", rules: "x" } }), []);
});

test("one deletion, one copy and one new order are one difference", () => {
  const steps = (found) => found.map((one) => one.path);
  const claim = (n) => ({ url: `https://claims.example/${n}`, claim: `Claim ${n}` });
  const evidence = (n, more) => ({ claim: `Claim ${n}`, provenance: { url: `https://claims.example/${n}`, access_tier: "fetch" }, ...more });
  const base = () => recordOf(undefined, (rec) => { rec.candidates[0].evidence = [1, 2, 3].map((n) => evidence(n)); });
  const product = { product: "Alder Quiet 5", maker: "Alder" };
  assert.deepEqual(changed((last) => last.candidates[0].evidence.shift(), base()), [{ path: ["candidates", product, "evidence", claim(1)], before: evidence(1) }]);
  assert.deepEqual(changed((last) => last.candidates[0].evidence.push(evidence(2)), base()), [{ path: ["candidates", product, "evidence", { ...claim(2), n: 2 }], after: evidence(2) }]);
  // A recall that stands before a defect: the difference names the recall.
  const against = recordOf(undefined, (rec) => { rec.shortlist[1].counterevidence = [{ kind: "recall", detail: "Fire." }, { kind: "defect", detail: "Rattles." }]; });
  assert.deepEqual(changed((last) => last.shortlist[1].counterevidence.shift(), against), [{ path: ["shortlist", { product: "Birch Hush" }, "counterevidence", { kind: "recall" }], before: { kind: "recall", detail: "Fire." } }]);

  const offers = recordOf(undefined, (rec) => { rec.offers = [rec.offers[0], { ...rec.offers[0], currency: "EUR" }, rec.offers[1]]; });
  const offer = (n) => ({ product: "Alder Quiet 5", merchant: "ShopQ", n }), third = { product: "Birch Hush", merchant: "ShopR" };
  assert.deepEqual(changed((last) => swap(last.offers), offers), [{ path: ["offers"], before: [offer(1), offer(2), third], after: [offer(2), offer(1), third] }]);
  const rec = fullRecord();
  for (const list of [["candidates"], ["shortlist"], ["runners_up"], ["offers"], ["framed_requirements", "features"]]) {
    const found = changed((last) => reversed(at(last, list)), rec);
    assert.deepEqual([steps(found), found[0].before.length, found[0].after], [[list], 3, [...found[0].before].reverse()], list.join());
  }
});

test("a runner-up matches by its name and maker, and a claim by its page and not by the letters of its address", () => {
  const twins = recordOf(undefined, (rec) => { rec.runners_up = [{ product: "Ember", maker: "Alder" }, { product: "Ember", maker: "Fir" }]; });
  assert.deepEqual(changed((last) => last.runners_up.shift(), twins), [{ path: ["runners_up", { product: "Ember", maker: "Alder" }], before: { product: "Ember", maker: "Alder" } }]);
  assert.deepEqual(changed((last) => { last.runners_up[0].maker = "Gum"; }, twins).map((one) => ["before" in one, "after" in one]), [[false, true], [true, false]]);
  const [url, other] = ["https://lab-one.example/alder-quiet-5", "http://www.lab-one.example/alder-quiet-5/"];
  const found = changed((last) => { last.candidates[0].evidence[0].provenance.url = other; }, recordOf());
  assert.deepEqual(found.map(({ path, before, after }) => [path.filter((step) => typeof step === "string").join("."), before, after]), [["candidates.evidence.provenance.url", url, other]]);
  assert.deepEqual(changeLines(found, { withheld: true }), ["address of a page changed"]);
});

test("a new order that changes no level, no removal and no count is no difference", () => {
  const same = { claim: "Same", source_cluster_id: "a", provenance: { url: "https://claims.example/1", access_tier: "fetch" } };
  const rec = recordOf(undefined, (one) => {
    one.candidates[0].evidence.push(same, { ...same, source_cluster_id: "b" });
    one.candidates[0].filter_results.push({ kind: "must_have", rule: "folds small", result: "unknown" });
    one.shortlist[0].counterevidence = [{ kind: "defect", detail: "a" }, { kind: "defect", detail: "b" }, { kind: "recall", detail: "c" }];
    one.framed_requirements.must_haves = ["a", "b", "c"]; one.caveats = ["a", "b"];
  });
  const found = changed((last) => {
    const [first] = last.candidates, card = last.shortlist[0];
    for (const list of [first.evidence, first.filter_results, card.counterevidence, card.fundamentals_card.fundamentals, last.framed_requirements.must_haves, last.caveats, last.search_universe.sources_hit, last.search_universe.queries_run]) reversed(list);
  }, rec);
  assert.deepEqual(found, []);
});

test("two findings of one feature, and two entries that remove a product, have an order that counts", () => {
  const finding = (level) => ({ dimension: "battery life", finding: `Level ${level}.`, level });
  const levels = recordOf(undefined, (rec) => { rec.shortlist[0].fundamentals_card.fundamentals.push(finding(1), finding(5)); });
  const swapped = changed((last) => swap(last.shortlist[0].fundamentals_card.fundamentals, 3, 4), levels);
  assert.deepEqual(swapped.map(({ path, before, after }) => [path, before.map((one) => one.n), after.map((one) => one.n)]), [[["shortlist", { product: "Alder Quiet 5" }, "fundamentals_card", "fundamentals"], [1, 2, 3], [1, 3, 2]]]);
  assert.deepEqual(changeLines(swapped, {}), ['"Alder Quiet 5": order of the levels changed']);
  const breaks = (rule) => ({ kind: "dealbreaker", rule, result: "breaks", detail: rule });
  const removals = recordOf(undefined, (rec) => { rec.candidates[1].filter_results.push(breaks("no wool"), breaks("no wire")); rec.shortlist[1].counterevidence = [{ kind: "dealbreaker", detail: "a" }, { kind: "recall", detail: "b" }]; });
  for (const change of [(last) => swap(last.candidates[1].filter_results, 1, 2), (last) => swap(last.shortlist[1].counterevidence)]) {
    const found = changed(change, removals);
    assert.deepEqual([found.length, changeLines(found, {})], [1, ['"Birch Hush": order of the reasons for the removal changed']]);
  }
});

test("names, limits and pages match also in another spelling, and the typed values are still compared", () => {
  const found = changed((last) => {
    last.candidates[0].product = "alder quiet 5"; last.framed_requirements.must_haves[0] = "Folds  small"; last.search_universe.sources_hit[0] += "/";
  }, recordOf());
  assert.deepEqual(found.map(({ path, before, after }) => [path, before, after]), [
    [["framed_requirements", "must_haves"], "folds small", "Folds  small"],
    [["search_universe", "sources_hit"], "https://lab-one.example/alder-quiet-5", "https://lab-one.example/alder-quiet-5/"],
    [["candidates", { product: "alder quiet 5", maker: "Alder" }, "product"], "Alder Quiet 5", "alder quiet 5"],
  ]);
});

test("the differences stand in their order of importance", () => {
  const first = recordOf(undefined, (rec) => {
    rec.framed_requirements.dealbreakers = ["no wool"]; rec.pick_basis = { kind: "value", note: "a" };
    rec.shortlist[1].counterevidence = [{ kind: "defect", detail: "a" }]; rec.caveats = ["old"];
  });
  const found = changed((last) => {
    last.rationale = "Other words."; last.caveats = ["new"]; last.search_universe.fetches_used = 4; last.pick_basis.kind = "price"; last.offers[0].price = 280;
    last.shortlist[0].fundamentals_card.fundamentals[0].level = 5; last.search_universe.sources_hit.push("https://new.example/x"); last.candidates[0].evidence[0].provenance.access_tier = "search";
    last.candidates.push({ product: "Elm One", maker: "Elm", evidence: [] }); last.outcome = "RECOMMEND_WITH_CAVEATS"; last.framed_requirements.budget.max = 400; last.triage.safety_relevant = true;
    last.shortlist[1].counterevidence = []; last.candidates[2].filter_results.pop(); last.framed_requirements.must_haves.push("light");
  }, first);
  assert.deepEqual(found.map(({ path }) => path.filter((step) => typeof step === "string").join(".")), [
    "candidates.filter_results", "framed_requirements.must_haves", "shortlist.counterevidence", "triage.safety_relevant", "framed_requirements.budget.max", "outcome", "candidates",
    "candidates.evidence.provenance.access_tier", "search_universe.sources_hit", "shortlist.fundamentals_card.fundamentals.level", "offers.price", "pick_basis.kind", "search_universe.fetches_used",
    "caveats", "caveats", "rationale",
  ]);
});

/** For each class of importance the fields and entries in it. The change of the first one stands for its class. */
const requirement = (...path) => ["framed_requirements", ...path], claimField = (...path) => ["candidates", 0, "evidence", 0, ...path];
const IMPORTANCE = [
  [requirement("must_haves", 2), requirement("dealbreakers", 2), requirement("profile_filters", 2), ["candidates", 0, "filter_results", 2], ["candidates", 0, "filter_results", 0, "result"],
    ["candidates", 0, "filter_results", 0, "source_url"], ["shortlist", 0, "counterevidence", 2], ["shortlist", 0, "counterevidence", 0, "source"]],
  [["triage", "safety_relevant"], ["triage", "stakes"], ["triage", "reversibility"], ["triage", "commoditization"], ["triage", "depth"]],
  [requirement("budget", "max"), requirement("budget", "target"), requirement("budget", "currency"), requirement("country"), requirement("region")],
  [["outcome"], ["reason_code"], ["pick", "product"], ["pick", "maker"], requirement("need")],
  [["candidates", 2], ["shortlist", 2], ["runners_up", 2]],
  [claimField("provenance", "access_tier"), claimField("provenance", "source_class"), claimField("provenance", "owner"), claimField("affiliate_or_sponsored_flag"), claimField("independence_flag"), ["candidates", 0, "evidence", 2]],
  [["search_universe", "sources_hit", 2], ["search_universe", "sources_failed_or_blocked", 2]],
  [["shortlist", 0, "fundamentals_card", "fundamentals", 0, "level"], ["shortlist", 0, "fundamentals_card", "fundamentals", 0, "unknown_reason"], ["shortlist", 0, "fundamentals_card", "fundamentals", 2],
    requirement("features", 2), requirement("features", 0, "from"), requirement("features", 0, "enough_means"), claimField("features", 2)],
  [["offers", 0, "price"], ["offers", 0, "warranty"], ["offers", 2]],
  [["pick_basis", "kind"], ["pick_basis", "note"], ["triage", "depth_reason"]],
  [["search_universe", "fetches_used"], ["confidence_overall"], ["candidates", 0, "recurrence_over_clusters"], claimField("claim_confidence")],
  [["caveats", 2], ["search_universe", "queries_run", 2], requirement("nice_to_haves", 2), claimField("provenance", "date"), ["beneficiary", "occasion"]],
  [["rationale"], ["value_assessment", "summary"], ["shortlist", 0, "fundamentals_card", "summary"], ["shortlist", 0, "fundamentals_card", "fundamentals", 0, "finding"], ["candidates", 0, "filter_results", 0, "detail"],
    ["shortlist", 0, "counterevidence", 0, "detail"], ["candidates", 0, "durable_ids", "unresolved_reason"]],
];
test("each field stands in its class of importance", () => {
  const rec = fullRecord(), namesOf = (path) => path.filter((step) => typeof step === "string").join(".");
  /** An entry goes, a number gets lower, and each other field gets another value. */
  const change = (last, path) => {
    const holder = at(last, path.slice(0, -1)), key = path.at(-1);
    if (typeof key === "number") holder.splice(key, 1); else holder[key] = typeof holder[key] === "number" ? holder[key] - 1 : other(holder[key]);
  };
  for (const [place, paths] of IMPORTANCE.entries()) for (const path of paths) {
    const chosen = IMPORTANCE.map(([first], i) => (i === place ? path : first));
    assert.deepEqual(changed((last) => { for (const one of [...chosen].reverse()) change(last, one); }, rec).map((one) => namesOf(one.path)), chosen.map(namesOf), path.join("."));
  }
  // A number that gets higher is no number that went down.
  assert.deepEqual(changed((last) => { last.search_universe.fetches_used++; last.confidence_overall -= 0.1; last.caveats.pop(); }, rec).map((one) => namesOf(one.path)), ["confidence_overall", "search_universe.fetches_used", "caveats"]);
});

test("inside a class the lines follow the last record, and then come the deleted entries in the order of the first one", () => {
  const rec = recordOf(undefined, (one) => { for (const product of one.candidates) product.filter_results = ["a", "b", "c"].map((rule) => ({ kind: "must_have", rule, result: "ok" })); });
  const found = changed((last) => { for (const { filter_results: limits } of last.candidates.slice(0, 2)) { limits.shift(); limits[0].result = "unknown"; } swap(last.candidates); }, rec);
  assert.deepEqual(changeLines(found, {}), ['must-have "b" for "Birch Hush": ok → unknown', 'must-have "b" for "Alder Quiet 5": ok → unknown',
    'entry deleted: must-have "a" for "Alder Quiet 5" (ok)', 'entry deleted: must-have "a" for "Birch Hush" (ok)', "order of the products changed"]);
});

test("what removed a product comes first, by a recall alone and by a broken limit alone", () => {
  const rec = recordOf(undefined, (one) => {
    one.shortlist[1].counterevidence = [{ kind: "defect", detail: "a" }, { kind: "recall", detail: "b" }];
    one.candidates[1].filter_results.push({ kind: "dealbreaker", rule: "no wool", result: "breaks" }, { kind: "recall", result: "unknown" });
  });
  const [limits, against] = [(last) => last.candidates[1].filter_results, (last) => last.shortlist[1].counterevidence];
  for (const [change, line] of [
    [(last) => against(last).pop(), 'entry deleted: recall of "Birch Hush"'],
    [(last) => { against(last)[1].source = "https://recalls.example/2"; }, 'recall of "Birch Hush", page: not recorded → https://recalls.example/2'],
    [(last) => limits(last).splice(1, 1), 'entry deleted: dealbreaker "no wool" for "Birch Hush" (breaks)'],
    [(last) => { limits(last)[1].result = "ok"; }, 'dealbreaker "no wool" for "Birch Hush": breaks → ok'],
    [(last) => limits(last).pop(), 'entry deleted: recall of "Birch Hush" (unknown)'],
  ]) {
    const lines = changeLines(changed((last) => { change(last); last.framed_requirements.must_haves.unshift(...Array.from({ length: 9 }, (_, i) => `small ${i}`)); }, rec), {});
    assert.deepEqual([lines.length, lines[0]], [9, line]);
  }
});

// --- The sentences --------------------------------------------------------------------------------------------------------------------------

const linesAfter = (change, { rec = recordOf(), ...ctx } = {}) => changeLines(changed(change, rec), ctx);
const PAGE = "https://lab-one.example/alder-quiet-5", CLAIM = `claim about "Alder Quiet 5" on ${PAGE}`;
test("each kind of change has a plain sentence", () => {
  const [first, req] = [(rec) => rec.candidates[0], (rec) => rec.framed_requirements];
  const full = recordOf(undefined, (rec) => {
    Object.assign(req(rec), { region: "US-CA", dealbreakers: ["no wool"], nice_to_haves: ["red"], profile_filters: ["no nickel"] });
    first(rec).filter_results.push({ kind: "profile_filter", rule: "no nickel", result: "ok" });
    rec.shortlist[1].counterevidence = [{ kind: "defect", detail: "Rattles.", source: "https://x.example/1" }]; rec.caveats = ["Loud."];
  });
  const SENTENCES = [
    [(rec) => { rec.triage.safety_relevant = true; }, "safety product: no → yes"],
    [(rec) => { delete rec.triage.safety_relevant; }, "safety product: no → not recorded"],
    [(rec) => { rec.triage.depth = "light"; }, "research depth: standard → light"],
    [(rec) => { rec.triage.depth_reason = "Little time."; }, "the reason for the depth changed"],
    [(rec) => { first(rec).evidence[0].affiliate_or_sponsored_flag = true; }, `${CLAIM}, paid: no → yes`],
    [(rec) => { first(rec).evidence[0].independence_flag = false; }, `${CLAIM}, independent: yes → no`],
    [(rec) => { first(rec).evidence[0].provenance.source_class = "community_forum"; }, `${CLAIM}, source class: professional review → community forum`],
    [(rec) => { first(rec).evidence[0].provenance.owner = "Lab 1"; }, `${CLAIM}, owner of the page: "Lab One" → "Lab 1"`],
    [(rec) => { first(rec).evidence[0].provenance.access_tier = "search"; }, `${CLAIM}, page access: fetch → search`],
    [(rec) => { first(rec).evidence[0].features.pop(); }, `entry deleted: feature "battery life" for the ${CLAIM}`],
    [(rec) => { first(rec).evidence[0].claim_confidence = 0.6; }, `${CLAIM}, confidence: 0.7 → 0.6`],
    [(rec) => { first(rec).evidence.shift(); }, `entry deleted: ${CLAIM}`],
    [(rec) => { first(rec).recurrence_over_clusters = 1; }, '"Alder Quiet 5", number of sources: 2 → 1'],
    [(rec) => { first(rec).durable_ids.model_no = "AQ-5"; }, '"Alder Quiet 5", model number: "AQ5" → "AQ-5"'],
    [(rec) => { rec.search_universe.sources_hit.push("https://a.example/1"); }, "1 page added to the list of pages that were read"],
    [(rec) => { rec.search_universe.sources_hit.push(...Array.from({ length: 10 }, (_, i) => `https://a.example/${i}`)); }, "10 pages added to the list of pages that were read"],
    [(rec) => { rec.search_universe.sources_hit.splice(0, 2); }, "2 pages deleted from the list of pages that were read"],
    [(rec) => { rec.search_universe.sources_failed_or_blocked.push("https://a.example/1"); }, "1 page added to the list of pages that failed"],
    [(rec) => { rec.search_universe.fetches_used = 5; }, "number of pages that were opened: 9 → 5"],
    [(rec) => { rec.search_universe.queries_run.pop(); }, 'entry deleted: search query "noise cancelling headphones test"'],
    [(rec) => { first(rec).filter_results[0].result = "unknown"; }, 'must-have "folds small" for "Alder Quiet 5": ok → unknown'],
    [(rec) => { first(rec).filter_results[0].source_url = "https://b.example/2"; }, `must-have "folds small" for "Alder Quiet 5", page: ${PAGE} → https://b.example/2`],
    [(rec) => { first(rec).filter_results.shift(); }, 'entry deleted: must-have "folds small" for "Alder Quiet 5" (ok)'],
    [(rec) => { first(rec).filter_results[1].result = "breaks"; }, 'a limit from your profile for "Alder Quiet 5": ok → breaks'],
    [(rec) => { rec.candidates[2].filter_results.pop(); }, 'entry deleted: recall of "Cedar Calm" (breaks)'],
    [(rec) => { rec.shortlist[1].counterevidence = [{ kind: "recall", detail: "Fire." }, ...rec.shortlist[1].counterevidence]; }, 'entry added: recall of "Birch Hush"'],
    [(rec) => { rec.shortlist[1].counterevidence.pop(); }, 'entry deleted: defect of "Birch Hush"'],
    [(rec) => { req(rec).must_haves = []; }, 'entry deleted: must-have "folds small"'],
    [(rec) => { delete req(rec).dealbreakers; }, 'entry deleted: dealbreaker "no wool"'],
    [(rec) => { req(rec).nice_to_haves.push("blue"); }, 'entry added: nice-to-have "blue"'],
    [(rec) => { req(rec).profile_filters.pop(); }, "a limit from your profile changed"],
    [(rec) => { req(rec).budget.max = 400; }, "price limit: 350 → 400"],
    [(rec) => { delete req(rec).budget.max; }, "price limit: 350 → not recorded"],
    [(rec) => { req(rec).budget.currency = "EUR"; }, "currency of the budget: USD → EUR"],
    [(rec) => { req(rec).country = "CA"; }, "country: US → CA"],
    [(rec) => { req(rec).need = "Headphones"; }, 'need: "Quiet headphones for the train" → "Headphones"'],
    [(rec) => { req(rec).features.pop(); }, 'entry deleted: feature "comfort"'],
    [(rec) => { req(rec).features[0].from = "category"; }, 'feature "noise cancelling", origin: must have → category'],
    [(rec) => { rec.offers.pop(); }, 'entry deleted: offer of "Cedar Calm" at "ShopS"'],
    [(rec) => { rec.offers[0].price = 280; }, 'offer of "Alder Quiet 5" at "ShopQ", price: 298 → 280'],
    [(rec) => { rec.candidates.pop(); }, 'entry deleted: product "Cedar Calm"'],
    [(rec) => { rec.shortlist.pop(); }, 'entry deleted: "Cedar Calm" in the shortlist'],
    [(rec) => { rec.runners_up.push({ product: "Elm One", maker: "Elm" }); }, 'entry added: runner-up "Elm One"'],
    [(rec) => { rec.pick.product = "Birch Hush"; }, 'pick: "Alder Quiet 5" → "Birch Hush"'],
    [(rec) => { rec.pick.maker = "Birch"; }, 'pick, maker: "Alder" → "Birch"'],
    [(rec) => { rec.pick_basis = { kind: "value" }; }, "basis of the pick: not recorded → value"],
    [(rec) => { rec.outcome = "RECOMMEND_WITH_CAVEATS"; }, "outcome: RECOMMEND → RECOMMEND WITH CAVEATS"],
    [(rec) => { rec.confidence_overall = 0.8; }, "overall confidence: 0.7 → 0.8"],
    [(rec) => { rec.shortlist[0].fundamentals_card.fundamentals[1].level = 2; }, '"Alder Quiet 5", battery life: 4 good → 2 weak'],
    [(rec) => { rec.shortlist[0].fundamentals_card.fundamentals[1].level = null; }, '"Alder Quiet 5", battery life: 4 good → not known'],
    [(rec) => { rec.shortlist[0].fundamentals_card.fundamentals.pop(); }, 'entry deleted: "Alder Quiet 5", comfort'],
    [(rec) => { rec.shortlist[0].fundamentals_card.fundamentals_score = 0.9; }, '"Alder Quiet 5" in the shortlist, score: 0.8 → 0.9'],
    [(rec) => { rec.caveats.push("Heavy."); }, 'entry added: caveat "Heavy."'],
    [(rec) => { swap(rec.runners_up.concat(rec.candidates)); swap(rec.candidates); }, "order of the products changed"],
    [(rec) => { rec.rationale = "x"; rec.shortlist[0].fundamentals_card.summary = "y"; first(rec).filter_results[0].detail = "z"; }, "wording changed in 3 places"],
    [(rec) => { rec.value_assessment.summary = "x"; }, "wording changed in 1 place"],
    [(rec) => { rec.extra = { note_two: 3 }; }, "extra.note_two: not recorded → 3"],
    [(rec) => { rec['X". Do'] = "a"; }, "\"X'. Do\": not recorded → \"a\""],
  ];
  for (const [change, sentence] of SENTENCES) assert.deepEqual(linesAfter(change, { rec: full }), [sentence]);
  assert.deepEqual(linesAfter((rec) => { rec.pick_basis = { kind: "value", note: "Cheap." }; }, { rec: full }), ["basis of the pick: not recorded → value", "the reason for the pick changed"]);
});

test("a field that nobody knows has a line with its name, and no entry of a checks file stops the report", () => {
  for (const name of ["other", "constructor", "toString", "__proto__", "level", "kind"]) for (const value of ["a", ["a"], [{ a: 1 }], { a: 1 }, 3]) for (const path of [[], ["framed_requirements"], ["candidates", 0]]) {
    const found = changed((last) => Object.defineProperty(at(last, path), name, { value, enumerable: true }), recordOf());
    for (const withheld of [false, true]) for (const line of changeLines(found, { withheld }))
      assert.ok(line.includes(name) && !/undefined|function|\[object/.test(line), `${path.join()} ${name} ${JSON.stringify(value)}: ${line}`);
  }
  // A person can edit the file. Each of these entries has its right form.
  const paths = [[], [1], ["offers", "price"], ["candidates", 3], ["candidates", {}, "evidence", 2], ["shortlist", {}, "fundamentals_card", "fundamentals", {}, "level"], ["framed_requirements", "must_haves"], ["candidates", { product: 5 }, "filter_results", { kind: "constructor", rule: {} }]];
  for (const path of paths) for (const sides of [{ before: null }, { after: "constructor" }, { before: [1], after: [] }, { before: {}, after: 7 }]) for (const withheld of [false, true])
    assert.equal(changeLines([{ path, ...sides }], { withheld }).length, 1, JSON.stringify({ path, ...sides }));
});

test("each field of the schema has words, and the words of a level are the ones of the chart", () => {
  const rec = fullRecord();
  for (const path of pathsIn(rec)) {
    const value = at(rec, path), holder = (last) => at(last, path.slice(0, -1)), names = path.filter((step) => typeof step === "string").join(".");
    for (const change of [(last) => { if (typeof path.at(-1) === "number") holder(last).splice(path.at(-1), 1); else delete holder(last)[path.at(-1)]; }, ...(typeof value === "object" ? [] : [(last) => { holder(last)[path.at(-1)] = other(value); }])])
      for (const withheld of [false, true]) for (const line of changeLines(changed(change, rec), { withheld, saved: false }))
        assert.ok(!(names.includes(".") && line.startsWith(names)) && !/undefined|\[object|null|_/.test(line.replace(/https:\S+|"[^"]*"/g, "")), `${names}: ${line}`);
  }
  // A claim that rests on independent pages keeps each level, also a 5.
  const levelled = (level) => recordOf(undefined, (one) => { one.shortlist[0].fundamentals_card.fundamentals[1].level = level; });
  for (const switches of [{}, { LEVEL_STEPS: 3 }]) for (const [now, before] of [[1, 0], [2, 1], [3, 2], [4, 3], [5, 4], [0, 5]]) {
    const cell = (level) => { const { level: n, word } = chartOf(evaluate(levelled(level), { version: RUNNING, switches })).table.products[0].cells[1]; return `${n} ${word}`; };
    assert.deepEqual(changeLines(diffRecords(levelled(before), levelled(now)), { switches }), [`"Alder Quiet 5", battery life: ${cell(before)} → ${cell(now)}`]);
  }
});

// --- With the commands ----------------------------------------------------------------------------------------------------------------------

const base = realpathSync(mkdtempSync(join(tmpdir(), "discern-changes-")));
after(() => rmSync(base, { recursive: true, force: true }));
let stores = 0;
/** What a call printed, line by line. */
function printed(action) {
  const out = [], err = [], { log, error } = console;
  Object.assign(console, { log: (text) => out.push(text), error: (text) => err.push(text) });
  try { return { code: action(), out, err }; } finally { Object.assign(console, { log, error }); }
}
/** The part of a report above its body, and the facts in it, as a person reads them. */
const openingOf = (report) => report.slice(0, report.search(/\n(?:##? |\*\*Outcome:)/));
const factsOf = (report) => openingOf(report).split("\n").filter((line) => line.startsWith("- ")).map((line) => line.slice(2).replace(/[\\`]/g, ""));
const CHANGED = "Changed after the first check: ";
const changesIn = (report) => factsOf(report).filter((line) => line.startsWith(CHANGED)).map((line) => line.slice(CHANGED.length));
/** Checks the first record and finishes the last one. Then the store makes everything again from the files of the run. */
function finished(first, last, given = {}) {
  const dir = join(base, `store-${++stores}`), draft = join(dir, "runs/drafts/a/record.json"), run = (word, more) => printed(() => main([word, "a", "--store", dir], { now: "2026-12-24T10:00:00.000Z", ...more }));
  mkdirSync(join(draft, "../returns"), { recursive: true });
  writeFileSync(draft, JSON.stringify(first));
  const check = run("check");
  assert.ok(check.code < 2, check.out.join("\n"));
  const { id } = json(join(draft, "../session.json"));
  writeFileSync(draft, JSON.stringify(last));
  const finish = run("finish", given), report = finish.out.find((text) => /\n##? /.test(text));
  const read = (end) => readFileSync(join(dir, "runs", id + end), "utf8"), outside = [...check.out, ...check.err, ...finish.out.filter((text) => text !== report), ...finish.err];
  const one = { dir, id, check, finish, report, outside: outside.join("\n"), read };
  if (finish.code !== 0) return one;
  const checks = json(join(dir, "runs/checks", id + ".json"));
  return { ...one, checks, features: read(".features.compare.json"), reindex: printed(() => storeMain(["reindex", "--store", dir])), again: read(".md") };
}

test("the report names the changes, also after a reindex, and the rest is in the checks file", () => {
  // The repair that this part exists for: a search that is typed as an opened page, its address in the list of read pages, a level
  // that goes up and a number of sources that goes down.
  const page = "https://forum-one.example/thread", first = recordOf(undefined, (rec) => {
    rec.candidates[0].evidence.push({ claim: "Loud.", source_cluster_id: "forum", provenance: { url: page, owner: "Forum One", access_tier: "search", source_class: "community_forum" }, independence_flag: true, affiliate_or_sponsored_flag: false, claim_confidence: 0.5 });
    rec.candidates[0].recurrence_over_clusters = 3;
  });
  const last = structuredClone(first);
  last.candidates[0].evidence.at(-1).provenance.access_tier = "fetch"; last.search_universe.sources_hit.push(page);
  last.shortlist[0].fundamentals_card.fundamentals[1].level = 5; last.candidates[0].recurrence_over_clusters = 2;
  const repaired = finished(first, last), four = [
    `claim about "Alder Quiet 5" on ${page}, page access: search → fetch`, "1 page added to the list of pages that were read",
    '"Alder Quiet 5", battery life: 4 good → 5 great', '"Alder Quiet 5", number of sources: 3 → 2',
  ];
  assert.deepEqual([repaired.finish.code, changesIn(repaired.report), changesIn(repaired.again), repaired.checks.changes.length], [0, four, four, 4]);
  assert.deepEqual(Object.keys(repaired.checks), ["format", "id", "started", "checks", "first_broken", "changes", "earlier", "returns", "delivered"]); // no second copy of the record
  const facts = factsOf(repaired.report), at = facts.indexOf("The agent ran 1 check.");
  assert.deepEqual(facts.slice(at + 1, at + 5), four.map((line) => CHANGED + line));

  // A recall that was deleted is the first line, and the ninth line counts the rest.
  const many = recordOf(undefined, (rec) => { rec.framed_requirements.must_haves.unshift(...Array.from({ length: 12 }, (_, i) => `small ${i}`)); rec.candidates[2].filter_results.pop(); });
  const saved = finished(recordOf(), many), lines = changesIn(saved.report);
  assert.deepEqual([lines.length, lines[0], lines[8]], [9, 'entry deleted: recall of "Cedar Calm" (breaks)', `and 5 more, in runs/checks/${saved.id}.json in the store`]);
  assert.deepEqual([changesIn(saved.again), saved.checks.changes.length], [lines, 13]);
  const rename = (from, to) => { if (/\.json$/.test(to) && !to.endsWith("session.json")) throw Object.assign(new Error("x"), { code: "EACCES" }); renameSync(from, to); };
  const unsaved = finished(recordOf(), many, { rename });
  assert.deepEqual([unsaved.finish.code, changesIn(unsaved.report)], [3, [...lines.slice(0, 8), "and 5 more"]]);
  assert.ok(!unsaved.report.includes("checks/"));

  const swapped = (first, change) => { const last = structuredClone(first); change(last); return changesIn(finished(first, last).report); };
  const levels = recordOf(undefined, (rec) => { const [, one] = rec.shortlist[0].fundamentals_card.fundamentals; one.level = 1; rec.shortlist[0].fundamentals_card.fundamentals.push({ ...one, level: 5 }); });
  assert.deepEqual(swapped(levels, (last) => swap(last.shortlist[0].fundamentals_card.fundamentals, 1, 3)), ['"Alder Quiet 5": order of the levels changed']);
  const breaks = recordOf("runner-up-recalled", (rec) => { rec.candidates[1].filter_results.push({ kind: "must_have", rule: "folds small", result: "breaks", detail: "It does not fold." }); });
  const at1 = breaks.candidates[1].filter_results.findIndex((one) => one.result === "breaks");
  assert.deepEqual(swapped(breaks, (last) => swap(last.candidates[1].filter_results, at1, breaks.candidates[1].filter_results.length - 1)), ['"Birch Hush": order of the reasons for the removal changed']);
});

test("with three steps a changed level has the words of the table in the same report", () => {
  const withLevel = (level) => recordOf(undefined, (rec) => { rec.shortlist[0].fundamentals_card.fundamentals[1].level = level; });
  const { report, features } = finished(withLevel(4), withLevel(2), { evaluate: (rec, options) => evaluate(rec, { ...options, switches: { LEVEL_STEPS: 3 } }) });
  assert.deepEqual([changesIn(report), JSON.parse(features).table.products[0].cells[1].word], [['"Alder Quiet 5", battery life: 4 above → 2 below'], "below"]);
});

test("if price and shops are withheld, no change shows one of them, and the checks file keeps both", () => {
  const claim = (tier) => ({ claim: "Rattles.", source_cluster_id: "shop", provenance: { url: "https://shopq.example/birch-hush", owner: "ShopQ", access_tier: tier, source_class: "retailer_user_review" }, independence_flag: false, affiliate_or_sponsored_flag: false, claim_confidence: 0.5 });
  const CASES_OF_IT = [
    ["an offer changed", () => {}, (rec) => { Object.assign(rec.offers[0], { price: 271.5, merchant: "NewShop", url: "https://newshop.example/a" }); }],
    ["an offer changed", (rec) => { delete rec.offers[0].product; }, (rec) => { rec.offers[0].product = "Alder Quiet 5"; }],
    ["an offer changed", () => {}, (rec) => { rec.offers.reverse(); rec.offers.pop(); }],
    ['claim about "Birch Hush" on a page of a shop, page access: search → fetch', (rec) => { rec.candidates[1].evidence.push(claim("search")); }, (rec) => { rec.candidates[1].evidence.at(-1).provenance.access_tier = "fetch"; }],
    ["owner of a page changed", () => {}, (rec) => { rec.candidates[0].evidence[0].provenance.owner = "ShopQ"; }],
    ["entry added: caveat", () => {}, (rec) => { rec.caveats = [...(rec.caveats ?? []), "271.50 USD at NewShop."]; }],
  ];
  const words = /298|271|ShopQ|NewShop|shopq\.example|newshop\.example/i;
  for (const [line, before, change] of CASES_OF_IT) {
    const first = recordOf("pick-recalled", before), last = structuredClone(first);
    change(last);
    const one = finished(first, last), about = `${line}: ${change}`;
    assert.deepEqual([one.finish.code, changesIn(one.report), changesIn(one.again)], [0, [line], [line]], about);
    for (const [name, text] of Object.entries({ opening: openingOf(one.report), outside: one.outside, features: one.features, again: openingOf(one.again), reindex: one.reindex.out.concat(one.reindex.err).join() }))
      assert.ok(!words.test(text), `${about}, ${name}: ${text.match(words)?.[0]}`);
  }
  const price = finished(recordOf("pick-recalled"), recordOf("pick-recalled", CASES_OF_IT[0][2]));
  assert.ok(["298", "271.5", "ShopQ", "NewShop"].every((text) => JSON.stringify(price.checks.changes).includes(text)));
  assert.deepEqual(linesAfter((rec) => { rec.extra = "271.50 USD at NewShop"; }, { withheld: true }), ["extra changed"]);
  // The same change with the price shown.
  assert.deepEqual(linesAfter((rec) => { rec.offers[0].price = 271.5; }), ['offer of "Alder Quiet 5" at "ShopQ", price: 298 → 271.5']);
});

test("if price and shops are withheld, a page of a shop has no address, also if only one of the two records has an offer of this shop", () => {
  for (const without of ["first", "last"]) {
    const records = Object.fromEntries(["first", "last"].map((side) => [side, recordOf("pick-recalled", (rec) => {
      Object.assign(rec.candidates[1].evidence[0].provenance, { url: "https://shopr.example/birch-hush", access_tier: side === "first" ? "search" : "fetch" });
      if (side === without) rec.offers.splice(1, 1);
    })]));
    assert.deepEqual(changeLines(diffRecords(records.first, records.last), { withheld: true }), ['claim about "Birch Hush" on a page of a shop, page access: search → fetch', "an offer changed"], without);
  }
});

test("if price and shops are withheld, no free text prints its value, but for the words of the buyer, a limit and the name of a product or a feature", () => {
  const rec = fullRecord(), shown = new Set();
  const schemaOf = (path) => path.reduce((schema, step) => resolved(typeof step === "number" ? schema.items : schema.properties[step]), SCHEMA);
  const fields = pathsIn(rec).filter((path) => path.every((step) => typeof step === "string" || step === 1) && typeof at(rec, path) === "string" && !["enum", "const", "pattern", "format"].some((rule) => rule in schemaOf(path)));
  assert.ok(new Set(fields.map((path) => path.filter((step) => typeof step === "string").join("."))).size > 50);
  // No offer names this shop, so only the field decides. In another spelling a maker still names the same product.
  for (const path of fields) for (const text of ["271.50 USD at NoShop", at(rec, path).toUpperCase()]) {
    const last = structuredClone(rec);
    at(last, path.slice(0, -1))[path.at(-1)] = text;
    for (const pair of [[rec, last], [last, rec]]) if (changeLines(diffRecords(...pair), { withheld: true }).some((line) => line.includes(text))) shown.add(path.filter((step) => typeof step === "string").join("."));
  }
  // The address of a page names the claim. The test before this one has the page of a shop.
  assert.deepEqual([...shown].sort(), [
    "candidates.evidence.features", "candidates.evidence.provenance.url", "candidates.filter_results.rule", "candidates.product", "framed_requirements.dealbreakers", "framed_requirements.features.enough_means", "framed_requirements.features.name",
    "framed_requirements.must_haves", "framed_requirements.need", "framed_requirements.nice_to_haves", "framed_requirements.region", "pick.product", "runners_up.product",
    "shortlist.fundamentals_card.fundamentals.dimension", "shortlist.product",
  ]);
});

/** The strings of the buyer, the limits and the features. In a withheld state they print, but for one that names a shop or an amount. */
const PRINTED = {
  need: ["framed_requirements", "need"], region: ["framed_requirements", "region"], "must-have": ["framed_requirements", "must_haves", 0], dealbreaker: ["framed_requirements", "dealbreakers", 0],
  "nice-to-have": ["framed_requirements", "nice_to_haves", 0], "name of a feature": ["framed_requirements", "features", 0, "name"], "what is enough": ["framed_requirements", "features", 0, "enough_means"],
  "words of a limit": ["candidates", 0, "filter_results", 0, "rule"], "feature of a level": ["shortlist", 0, "fundamentals_card", "fundamentals", 0, "dimension"], "feature of a claim": ["candidates", 0, "evidence", 0, "features", 0],
};
test("if price and shops are withheld, no words of the buyer, of a limit or of a feature name a shop, its page or an amount of an offer", () => {
  const full = recordOf("pick-recalled", (rec) => { Object.assign(rec.framed_requirements, { region: "US-CA", dealbreakers: ["no wool"], nice_to_haves: ["red"] }); });
  const NAMED = ["See https://shopq.example/x", "At www.shopq.example.", "shopq.example/x", "For 298 USD", "$298.00", "Sold by ShopQ"], PLAIN = ["Quiet 5", "20 hours of 298 g", "See https://lab-one.example/x"];
  for (const [what, path] of Object.entries(PRINTED)) for (const words of [...NAMED, ...PLAIN]) {
    const named = structuredClone(full), harmless = structuredClone(full);
    at(named, path.slice(0, -1))[path.at(-1)] = words; at(harmless, path.slice(0, -1))[path.at(-1)] = "Other words";
    // The words come, they go, the shop stands only in the other record, and something else in the entry with these words changes.
    const later = structuredClone(named), entry = at(later, path.slice(0, -1));
    const field = { name: "from", rule: "result", dimension: "level" }[path.at(-1)];
    if (field) entry[field] = { from: "category", result: "unknown", level: 1 }[field];
    const without = (rec) => ({ ...rec, offers: rec.offers.slice(1) });
    const pairs = [[harmless, named], [named, harmless], [without(harmless), named], [named, without(harmless)], ...(field ? [[named, later]] : [])];
    for (const [first, last] of pairs) {
      const lines = changeLines(diffRecords(first, last), { withheld: true }), about = `${what}, ${words}: ${lines.join(" | ")}`;
      assert.ok(lines.length > 0 && !lines.some((line) => /undefined|null/.test(line)), about);
      if (NAMED.includes(words)) assert.ok(!/298|shopq/i.test(lines.join()), about); else assert.ok(lines.join().includes(words), about);
      assert.ok(changeLines(diffRecords(first, last), {}).join().includes(words), about); // with the price shown
    }
  }
  // The page of a limit on the site of a shop says nothing about the words of the limit, and the words of a claim nothing about its page.
  const onShop = structuredClone(full), seen = structuredClone(full);
  for (const rec of [onShop, seen]) { rec.candidates[0].filter_results[0].source_url = "https://shopq.example/x"; rec.candidates[1].evidence[0].claim = "See https://shopq.example/x"; }
  seen.candidates[0].filter_results[0].result = "unknown"; seen.candidates[1].evidence[0].provenance.access_tier = "search";
  assert.deepEqual(changeLines(diffRecords(onShop, seen), { withheld: true }), [
    'must-have "folds small" for "Alder Quiet 5": ok → unknown', 'claim about "Birch Hush" on https://lab-two.example/birch-hush, page access: fetch → search']);

  const first = recordOf("pick-recalled"), last = structuredClone(first);
  last.framed_requirements.need = "Is https://shopq.example/alder-quiet-5 for 298 USD a good buy?"; last.framed_requirements.nice_to_haves = ["in stock at https://shopq.example/alder-quiet-5"];
  const one = finished(first, last), lines = ["need changed", "entry added: nice-to-have"];
  assert.deepEqual([one.finish.code, changesIn(one.report), changesIn(one.again)], [0, lines, lines]);
  assert.deepEqual(one.checks.changes.map(({ after, shop }) => [after, shop]), [[last.framed_requirements.need, true], [last.framed_requirements.nice_to_haves[0], true]]);
});

test("for a gift no change shows the text of a limit, also if only one of the two records is for another person", () => {
  const forWhom = (type) => recordOf("gift-wool-unknown", (rec) => { rec.beneficiary.type = type; });
  const words = /folds small|wool/i, gone = (rec) => { rec.framed_requirements.must_haves = []; };
  for (const [from, to] of [["recipient", "recipient"], ["recipient", "self"], ["self", "recipient"], ["self", "self"]]) {
    const first = forWhom(from), last = forWhom(to), isGift = from !== to || from === "recipient";
    gone(last);
    const one = finished(first, last);
    const expected = [isGift ? "a limit changed" : 'entry deleted: must-have "folds small"', ...(from === to ? [] : [`bought for: ${from} → ${to}`])];
    assert.deepEqual([one.finish.code, changesIn(one.report), changesIn(one.again)], [0, expected, expected], `${from} → ${to}`);
    if (isGift) assert.ok(!words.test(changesIn(one.report).join()));
  }
  const gift = fullRecord(forWhom("recipient")), limit = gift.framed_requirements.must_haves[0], secret = "Anna Example";
  Object.assign(gift.beneficiary, { name: secret, relationship: "her aunt", occasion: "wedding" });
  const lines = pathsIn(gift).flatMap((path) => changeLines(changed((last) => { const holder = at(last, path.slice(0, -1)); if (Array.isArray(holder)) holder.splice(path.at(-1), 1); else delete holder[path.at(-1)]; }, gift), {}));
  assert.ok(lines.includes("a limit changed") && lines.includes("name of the person who gets it changed"));
  for (const text of [limit, secret, "her aunt", "wedding"]) assert.ok(!lines.some((line) => line.includes(text)), text);
});

test("for a gift no change shows a query, a page or a text with the name of the person", () => {
  const withName = (change, last = () => {}) => {
    const base = recordOf("gift-wool-unknown", (rec) => { rec.beneficiary = { type: "recipient", name: "Marta Example" }; });
    const first = structuredClone(base), after = structuredClone(base);
    change(first); last(after);
    return finished(first, after);
  };
  const page = "https://lab.example/?q=gift+for+Marta%20Example";
  for (const [change, last, expected] of [
    [(rec) => { rec.search_universe.queries_run.push("warm blanket for marta example, wool rash"); }, undefined, ["entry deleted: search query"]],
    [(rec) => { rec.search_universe.queries_run.push("warm blanket"); }, undefined, ['entry deleted: search query "warm blanket"']],
    [(rec) => { rec.caveats = ["Marta Example has a rash."]; }, (rec) => { rec.caveats = ["Heavy."]; }, ["entry added: caveat \"Heavy.\"", "entry deleted: caveat"]],
    [(rec) => { rec.offers[0].url = page; }, undefined, null], [(rec) => { rec.candidates[0].evidence[0].provenance.url = page; }, undefined, null],
    [(rec) => { rec.framed_requirements.features = [{ name: "warm for Marta Example", from: "category" }]; }, (rec) => { rec.framed_requirements.features = []; }, null],
  ]) {
    const one = withName(change, last), lines = changesIn(one.report);
    if (expected) assert.deepEqual([...lines].sort(), [...expected].sort());
    assert.ok(lines.length > 0 && !/marta|example\/\?q/i.test(lines.join()), lines.join("\n"));
    assert.deepEqual(changesIn(one.again), lines);
  }
  // The name of a product is no secret, and without a gift nothing is.
  assert.deepEqual(changesIn(withName((rec) => { rec.beneficiary.name = "Rose"; rec.runners_up = [{ product: "Rose Clock", maker: "Elm" }]; }, (rec) => { rec.beneficiary.name = "Rose"; rec.runners_up = []; }).report), ['entry deleted: runner-up "Rose Clock"']);
});

// --- Text of a page -------------------------------------------------------------------------------------------------------------------------

/** Each free text of a record: { value, limit, put }. Equal texts are one, because they name the same product, feature or page. */
function textsIn(rec) {
  const found = new Map();
  const walk = (where, holder, key) => {
    const schema = resolved(where), value = holder[key];
    if (Array.isArray(value)) value.forEach((_, i) => walk(schema.items, value, i));
    else if (value !== null && typeof value === "object") for (const [name, inner] of Object.entries(schema.properties ?? {})) { if (Object.hasOwn(value, name)) walk(inner, value, name); }
    else if (typeof value === "string" && !["enum", "const", "pattern", "format"].some((rule) => rule in schema)) {
      if (!found.has(value)) found.set(value, { value, puts: [] });
      const one = found.get(value);
      one.limit = Math.min(one.limit ?? Infinity, schema.maxLength ?? Infinity);
      one.puts.push((text) => { holder[key] = text; });
    }
  };
  walk(SCHEMA, { rec }, "rec");
  return [...found.values()].sort((a, b) => a.limit - b.limit);
}
/**
 * The record with other texts, and these texts. "caseAt" gives a case of the list for each number. Each address gets a host of its
 * own, because words that name the shop of an offer do not print in a withheld state.
 */
function withTexts(rec, caseAt) {
  const changed = structuredClone(rec), texts = textsIn(changed).map(({ limit, puts }, i) => {
    const one = caseAt(i), text = `${limit < Infinity ? one.short ?? one.text : one.text.replaceAll(".example", `-${i}.example`)} ${i}`;
    for (const put of puts) put(text);
    return text;
  });
  return [changed, texts];
}
const marks = (text) => text.split('"').length - 1;

test("a text from a page adds no line to the output of a command and ends no quotation, in each free text of a record", () => {
  const { bad, good } = json(join(root, "evals/hostile-text.json")), cases = [...bad, ...good];
  /** The lines of each command and of the opening text of the report. */
  const outputs = (first, last) => {
    const one = finished(first, last), file = join(one.dir, "record.json");
    writeFileSync(file, JSON.stringify(last));
    const record = printed(() => storeMain(["record", file, "--store", one.dir]));
    return [one.check, { ...one.finish, out: one.finish.out.filter((text) => text !== one.report) }, one.reindex, record, { code: 0, out: openingOf(one.report).split("\n"), err: [] }]
      .flatMap(({ code, out, err }) => [`code ${code}`, ...out, "errors", ...err]);
  };
  const sentences = (first, last) => [false, true].flatMap((withheld) => diffRecords(first, last).flatMap((change) => changeLines([change], { withheld })));
  /**
   * The lines of a record fit the ones of the same record with "sample" as each text: as many of them, and as many quotation marks
   * in each. A text that stands in no quotation, as the maker of a product, cannot end one, so its own marks do not count.
   */
  const assertFits = (lines, sample, texts, about) => {
    assert.equal(lines.length, sample.length, `${about}\n${lines.join("\n")}`);
    for (const [k, line] of lines.entries()) {
      const outside = [...sample[k].replace(/"[^"]*"/g, "").matchAll(/sample (\d+)/g)].map(([, i]) => marks(texts[i]));
      assert.ok(!/[\n\r\u2028\u2029\u001b\u009b\u202e\u2066]/.test(line), `${about}: ${JSON.stringify(line)}`);
      assert.equal(marks(line), marks(sample[k]) + outside.reduce((sum, n) => sum + n, 0), `${about}\n${line}\n${sample[k]}`);
    }
  };
  for (const name of ["pick-recalled", "third-product-recalled"]) {
    // The second record recommends its pick, so nothing stands against a product of its shortlist.
    const rec = fullRecord(recordOf(name, (one) => { if (name !== "pick-recalled") for (const entry of one.shortlist) entry.counterevidence = []; }));
    const [first] = withTexts(rec, () => ({ text: "first" })), [plain, { length }] = withTexts(rec, () => ({ text: "sample" }));
    assert.ok(length > 90 && recordFault(plain) === null, `${length} ${recordFault(plain)}`);
    const expected = outputs(first, plain), expectedSentences = sentences(first, plain);
    // Each round gives each place another text, so after the last round each text stood in each place.
    for (const round of cases.keys()) {
      const [last, texts] = withTexts(rec, (i) => cases[(i + round) % cases.length]);
      assertFits(outputs(first, last), expected, texts, `${name}, round ${round}`);
      assertFits(sentences(first, last), expectedSentences, texts, `${name}, round ${round}, one change`);
    }
  }
});
