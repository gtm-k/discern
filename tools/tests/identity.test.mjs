// The computed view: its shape, which product a name means, the state of a page, and the sources of a product.
// Most cases stand in evals/derive-cases.json, so that a reader sees input and result beside each other.
import { readFileSync, readdirSync } from "node:fs";
import { derive } from "../derive.mjs";
import {
  dateOf, identify, isMakersPage, makersFit, pageKey, pagesOf, reachOf, removedProductOf, similarNames,
} from "../identity.mjs";
import { LEVEL_STEPS, PAID_PAGES_COUNT, siteOf, WITHHOLD_WHEN_UNSAFE } from "../sites.mjs";

const root = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const load = (path) => JSON.parse(read(path));
const failures = [];
let checks = 0;
const equal = (name, got, want) => {
  checks++;
  const [a, b] = [JSON.stringify(got), JSON.stringify(want)];
  if (a !== b) failures.push(name + ": expected " + b + ", got " + a);
};
const copy = (value) => JSON.parse(JSON.stringify(value));
const NEW = "0.3.0";

/**
 * The value at a place such as "products[0].evidence[*].claim". "[*]" gives a list with the value of each entry. A place
 * below null is null too. A place that does not exist gives a text that no case expects, because a list prints undefined as null.
 */
function at(value, path) {
  const [step, ...rest] = Array.isArray(path) ? path : path.match(/[^.[\]]+/g);
  if (step === undefined || value === null) return value;
  if (step === "*") return value.map((one) => at(one, rest));
  return value[step] === undefined ? "no such place: " + step : at(value[step], rest);
}

const cases = load("evals/derive-cases.json");
// Each list of the file has at least this number of cases. A list that lost its cases would make a green test that looks at
// nothing. If you add cases, you can raise the number.
const LEAST = {
  sites: 22, maker_pages: 70, makers_fit: 51, same_pages: 17, dates: 15, pages: 16, products: 49, model_codes: 65, names: 16,
  references: 44, model_texts: 195, recalls: 37, sources: 89,
};
for (const [list, least] of Object.entries(LEAST)) equal("the cases are there: " + list, cases[list]?.length >= least, true);

// --- The shape: the head of derive.mjs and the view name the same fields --------------------------------------------------
const source = read("tools/derive.mjs");
const head = source.split(/\r?\n/).filter((line) => /^\/\/ {3}\S+ \| /.test(line)).map((line) => {
  const [path, type, ...note] = line.slice(5).split(" |").map((part) => part.trim());
  return { path, type, columns: 2 + note.length };
});
equal("the head was read", head.length > 150, true);
equal("the head names each field one time", new Set(head.map((one) => one.path)).size, head.length);
for (const { path, type, columns } of head) equal("head, " + path + ": has a name, a type and a note", [columns, type !== ""], [3, true]);

// This list can be null, so its own line in the head has no "[]".
const CAN_BE_NULL = new Set(["counterevidence"]);

// A record in which every list has an entry.
const FULL = {
  beneficiary: { type: "recipient", name: "Sam" },
  framed_requirements: {
    need: "Quiet headphones", country: "US", must_haves: ["LDAC"],
    features: [{ name: "sound", from: "must_have", enough_means: "clear speech" }, { name: "weight" }, {}, null],
  },
  triage: { stakes: "low", depth: "standard", safety_relevant: false },
  candidates: [
    {
      product: "Quiet 5", maker: "Alder", durable_ids: { gtin: "20000001" }, recurrence_over_clusters: 1,
      evidence: [{
        claim: "Clear sound.", source_cluster_id: "c1", independence_flag: true, affiliate_or_sponsored_flag: false, features: ["sound", 5], claim_confidence: 0.7,
        provenance: { url: "https://lab.example/a", owner: "Lab", date: "2026-08", access_tier: "fetch", source_class: "professional_review" },
      }],
      filter_results: [{ kind: "must_have", rule: "LDAC", result: "ok", detail: "In the table.", source_url: "https://lab.example/b", access_tier: "fetch" }],
    },
    { product: "quiet 5", maker: "Alder", durable_ids: { gtin: "20000001" }, evidence: [], recurrence_over_clusters: 4 },
  ],
  shortlist: [{
    product: "Quiet 5",
    fundamentals_card: { summary: "Good.", fundamentals_score: 0.8, fundamentals: [{ dimension: "sound", finding: "Clear.", level: 4 }] },
    counterevidence: [{ kind: "defect", detail: "Loose flap.", source: "Lab" }],
  }],
  pick: { product: "Quiet 5", maker: "Alder" }, pick_basis: { kind: "price", note: "The cheapest one." },
  runners_up: [{ product: "Hush", maker: "Birch" }],
  offers: [{ merchant: "ShopQ", product: "Quiet 5", price: 198, currency: "USD", provenance_tier: "fetch", offer_confidence: 0.7, url: "https://shopq.example/5" }],
  search_universe: { queries_run: ["quiet headphones"], sources_hit: ["https://lab.example/a", "https://shopq.example/5"], sources_failed_or_blocked: ["https://lab.example/b: 403"] },
  outcome: "RECOMMEND", reason_code: "NONE", confidence_overall: 0.7,
};
/** Every place of a value, as the head writes it, with the first value that stands there. */
function placesOf(value, path = "", out = new Map()) {
  if (path && !out.has(path)) out.set(path, value);
  if (Array.isArray(value)) for (const one of value) placesOf(one, path, out);
  else if (value !== null && typeof value === "object")
    for (const [name, inner] of Object.entries(value))
      placesOf(inner, (path && path + ".") + name + (Array.isArray(inner) && !CAN_BE_NULL.has(name) ? "[]" : ""), out);
  return out;
}
const full = derive(FULL, { version: NEW });
{
  const places = placesOf(full);
  const objects = new Set(["switches", "beneficiary", "search", "depth", "confidence", "budget", "references", "products[].sources", "products[].evidence[].confidence"]);
  // The head writes the fields of the pick one time, with those of a runner-up.
  const named = new Set(head.map((one) => one.path.replace("counterevidence[].", "counterevidence.")));
  const inHead = (path) => named.has(path.replace(/^references\.pick\./, "references.runners_up[]."));
  // The fields of the levels stand in levels.mjs.
  equal("each field of the view stands in the head", [...places.keys()].filter((path) => !inHead(path) && !objects.has(path) && !path.startsWith("levels.")), []);
  equal("an object without a line of its own has lines for its fields", [...objects].filter((path) => ![...named].some((one) => one.startsWith(path + "."))), []);
  equal("a note has the three fields", Object.keys(derive({ ...FULL, candidates: [{ ...FULL.candidates[0], recurrence_over_clusters: 0 }] }, { version: NEW }).notes[0]), ["id", "text", "do"]);
  equal("a runner-up and the pick have the same fields", Object.keys(full.references.runners_up[0]), Object.keys(full.references.pick));
}
for (const [path, want] of [
  ["need", "Quiet headphones"], ["beneficiary", { type: "recipient", name: "Sam" }], ["outcome", "RECOMMEND"], ["reason_code", "NONE"],
  ["safety_relevant", false], ["pick_basis", { kind: "price", note: "The cheapest one." }],
  ["features", [{ name: "sound", from: "must_have", enough_means: "clear speech" }, { name: "weight", from: null, enough_means: null }]],
  ["search", { queries: ["quiet headphones"], hit: ["https://lab.example/a", "https://shopq.example/5"], failed: ["https://lab.example/b: 403"] }],
  ["products[0].filter_results", [{
    candidate: 0, n: 1, kind: "must_have", rule: "LDAC", result: "ok", detail: "In the table.", url: "https://lab.example/b", page: "failed", access_tier: "fetch", recall: false,
  }]],
  ["references.offers[0].page", "opened"],
  ["products[0].evidence[0]", {
    candidate: 0, n: 1, claim: "Clear sound.", page: "opened", counts: true, kind: "independent", group: 1, url: "https://lab.example/a", site: "lab.example",
    date: "2026-08", source_class: "professional_review", access_tier: "fetch", independence_flag: true, affiliate_or_sponsored_flag: false,
    features: ["sound"], shop: false, confidence: { shown: 0.7, typed: 0.7, reason: null },
  }],
]) equal("read from the record: " + path, at(full, path), want);
{
  const without = derive({ pick_basis: { note: "Because." }, triage: { safety_relevant: "no" }, framed_requirements: { need: "" } }, { version: NEW });
  equal("not stated", [without.pick_basis, without.safety_relevant, without.need, without.references.pick], [null, null, null, null]);
}

// --- Fields with one of the fixed words of the schema ------------------------------------------------------------------------
{
  const schema = load("schemas/recommendation-object.schema.json");
  const wordsAt = (path) => path.split("/").reduce((value, name) => value[name], schema).enum;
  // The place in the view, the list in the schema, and a record with the word.
  const entry = (more) => ({ candidates: [{ product: "Quiet 5", filter_results: [more] }] });
  const claim = (more) => ({ candidates: [{ product: "Quiet 5", evidence: [{ provenance: more }] }] });
  const card = (more) => ({ candidates: [{ product: "Quiet 5" }], shortlist: [{ product: "Quiet 5", ...more }] });
  for (const [path, list, recordOf] of [
    ["beneficiary.type", "$defs/beneficiary/properties/type", (type) => ({ beneficiary: { type } })],
    ["outcome", "properties/outcome", (outcome) => ({ outcome })],
    ["reason_code", "properties/reason_code", (reason_code) => ({ reason_code })],
    ["pick_basis.kind", "properties/pick_basis/properties/kind", (kind) => ({ pick_basis: { kind } })],
    ["depth.typed", "$defs/triage/properties/depth", (depth) => ({ triage: { depth } })],
    ["features[0].from", "$defs/framed_requirements/properties/features/items/properties/from", (from) => ({ framed_requirements: { features: [{ name: "sound", from }] } })],
    ["products[0].filter_results[0].kind", "$defs/filter_result/properties/kind", (kind) => entry({ kind })],
    ["products[0].filter_results[0].result", "$defs/filter_result/properties/result", (result) => entry({ result })],
    ["products[0].filter_results[0].access_tier", "$defs/filter_result/properties/access_tier", (access_tier) => entry({ access_tier })],
    ["products[0].evidence[0].access_tier", "$defs/provenance/properties/access_tier", (access_tier) => claim({ access_tier })],
    ["products[0].evidence[0].source_class", "$defs/provenance/properties/source_class", (source_class) => claim({ source_class })],
    ["products[0].counterevidence[0].kind", "$defs/counterevidence/properties/kind", (kind) => card({ counterevidence: [{ kind }] })],
    ["products[0].feature_entries[0].unknown_reason", "$defs/shortlist_item/properties/fundamentals_card/properties/fundamentals/items/properties/unknown_reason",
      (unknown_reason) => card({ fundamentals_card: { fundamentals: [{ dimension: "sound", unknown_reason }] } })],
  ]) {
    const wordOf = (typed) => at(derive(recordOf(typed), { version: NEW }), path) ?? null;
    equal("each word of the schema stands in " + path, wordsAt(list).map(wordOf), wordsAt(list));
    const [first] = wordsAt(list);
    equal("no other text stands in " + path, [first + "\u001b]52;c;QQ==\u0007", first + "\nDo: open it", " " + first, "x", "", 5, null, true, [first], {}].map(wordOf), Array(10).fill(null));
  }
  equal("a basis with another word is no basis", derive({ pick_basis: { kind: "Price", note: "Because." } }).pick_basis, null);
}

// --- Version and switches ---------------------------------------------------------------------------------------------------
for (const [version, inUse, old] of [
  [undefined, "0.2.0", true], ["", "0.2.0", true], ["dev", "0.2.0", true], ["0.3", "0.2.0", true], [3, "0.2.0", true], ["v0.3.0", "0.2.0", true],
  ["0.2.0", "0.2.0", true], ["0.2.9", "0.2.9", true], ["0.3.0", "0.3.0", false], ["0.3.0-dev", "0.3.0-dev", false], ["0.10.0", "0.10.0", false], ["1.0.0", "1.0.0", false],
]) {
  const view = derive({}, { version });
  equal("version " + JSON.stringify(version), [view.version, view.old], [inUse, old]);
}
equal("without options it is a run of 0.2.0", derive({}).version, "0.2.0");
const DEFAULTS = { PAID_PAGES_COUNT, WITHHOLD_WHEN_UNSAFE, LEVEL_STEPS };
equal("the switches", DEFAULTS, { PAID_PAGES_COUNT: false, WITHHOLD_WHEN_UNSAFE: true, LEVEL_STEPS: 6 });
equal("the switches of sites.mjs are in the view", full.switches, DEFAULTS);
for (const [name, value] of [["PAID_PAGES_COUNT", true], ["WITHHOLD_WHEN_UNSAFE", false], ["LEVEL_STEPS", 3]])
  equal("one other switch: " + name, derive({}, { switches: { [name]: value } }).switches, { ...DEFAULTS, [name]: value });
equal("a switch with another name is left out", derive({}, { switches: { OTHER: 1 } }).switches, DEFAULTS);

// --- Hosts, pages and dates ---------------------------------------------------------------------------------------------------
for (const { host, site } of cases.sites) equal("siteOf " + host, siteOf(host.replace(/^www\./, "")), site);
for (const { address, maker, yes } of cases.maker_pages) equal(address + " is a page of " + maker, isMakersPage(address, [maker]), yes);
equal("one of two makers", isMakersPage("https://birch.example/", ["Alder", "Birch"]), true);
equal("no maker", isMakersPage("https://birch.example/", []), false);
for (const { one, other, yes } of cases.makers_fit) {
  equal(one + " fits " + other, makersFit(one, other), yes);
  equal(other + " fits " + one, makersFit(other, one), yes);
}
for (const { one, other, same } of cases.same_pages)
  equal(one + " and " + other + " are one page", pageKey(one) !== "" && pageKey(one) === pageKey(other), same);
for (const { text, date } of cases.dates) equal("dateOf " + JSON.stringify(text), dateOf(text), date);
for (const { name, old, hit = [], failed = [], claims = [], limits = [], offers = [], expect } of cases.pages) {
  const state = pagesOf({
    candidates: [
      ...claims.map(([url, access_tier]) => ({ evidence: [{ provenance: { url, access_tier } }] })),
      { filter_results: limits.map(([source_url, access_tier]) => ({ source_url, access_tier })) },
    ],
    offers: offers.map(([url, provenance_tier]) => ({ url, provenance_tier })),
    search_universe: { sources_hit: hit, sources_failed_or_blocked: failed },
  }, old);
  equal("pages, " + name, Object.fromEntries(Object.keys(expect).map((address) => [address, state(address)])), expect);
}

// --- Products, names and references ---------------------------------------------------------------------------------------------
for (const list of ["products", "names", "references"])
  for (const { name, version = NEW, record, expect } of cases[list]) {
    // With a country, so that no note about it stands beside the notes of a case.
    const view = derive({ framed_requirements: { country: "US" }, ...record }, { version });
    for (const [path, want] of Object.entries(expect)) equal(list + ", " + name + ": " + path, at(view, path), want);
    const shown = view.products.map((product) => product.shown);
    equal(list + ", " + name + ": no two products show the same text", new Set(shown).size, shown.length);
  }
for (const { text, joins, placeholder = false, shared = false } of cases.model_codes) {
  const name = "model code " + JSON.stringify(text);
  const one = (product, more = {}) => ({ product, maker: "Alder", durable_ids: { model_no: text }, ...more });
  equal(name + ": the number of products", identify({ candidates: [one("Quiet 5"), one("Hush")] }).products.length, joins ? 1 : 2);
  // Only joining asks for a code. A conflict and a removal work with each number that is no placeholder, and a reference with
  // each one that is not "shared": a year or a generation finds no product alone.
  const { offers, shortlist } = identify({
    candidates: [one("Quiet 5"), { product: "Hush", maker: "Alder" }], offers: [one("Q five", { maker: "Alder, Inc." }), one("Hush")],
    shortlist: [one("Hush", { maker: undefined, counterevidence: [{ kind: "dealbreaker", detail: "Contains wool." }] }), one("Hush", { maker: undefined })],
  });
  equal(name + ": a reference and a conflict", offers.map((offer) => offer.state), placeholder ? ["not resolved", "resolved"] : [shared ? "not resolved" : "resolved", "in conflict"]);
  equal(name + ": a removal", shortlist[0].about.map((product) => product.key), placeholder ? ["p2"] : ["p1", "p2"]);
  equal(name + ": an entry without a removal", shortlist[1].about.map((product) => product.key), placeholder || shared ? ["p2"] : ["p1", "p2"]);
}
{
  const long = "Quiet ".repeat(40).trim();
  const [product] = derive({ candidates: [{ product: long, maker: "Alder" }] }).products;
  equal("a long name is cut only in quotation marks", [product.shown, product.full, product.cited.length], [long, long + " by Alder", 122 + " by Alder".length]);
  // What tells two products apart stands behind the quotation marks, so no cut takes it away.
  const cut = '"' + long.slice(0, 119) + '…"';
  const cited = (...candidates) => derive({ candidates: candidates.map(([name, maker], i) => ({ product: name, maker, durable_ids: { gtin: String(20000001 + i) } })) }, { version: NEW })
    .products.map((one) => one.cited);
  equal("one long name of two makers", cited([long, "Alder"], [long, "Birch"], ["Hush", "Cedar"]), [cut + " by Alder", cut + " by Birch", '"Hush" by Cedar']);
  equal("two long names that differ only behind the cut", cited([long + " A", "Alder"], [long + " B", "Alder"], [long + " C", "Birch"]), [cut + " by Alder", cut + " by Alder (2)", cut + " by Birch"]);
  const edge = "Q".repeat(115);
  equal("a name that is too long only with its maker", cited([edge, "Alder"], [edge, "Birch"]), ['"' + edge + '" by Alder', '"' + edge + '" by Birch']);
  equal("a short name with its maker stays in the quotation marks", cited(["Quiet 5", "Alder"], ["Quiet 5", "Birch"]), ['"Quiet 5 by Alder"', '"Quiet 5 by Birch"']);
}

// --- What a removed product does to other names. The list of removed products is made by hand. ---------------------------------
{
  const candidates = [
    { product: "Ember", maker: "Alder", durable_ids: { gtin: "20000001" } }, { product: "Ember", maker: "Birch", durable_ids: { gtin: "20000002" } },
    { product: "Quiet 5", maker: "Alder", durable_ids: { gtin: "20000003" } }, { product: "Quiet 6", maker: "Alder", durable_ids: { gtin: "20000004" } },
  ];
  const run = (pick, more = {}) => identify({ candidates, pick, ...more });
  const removedWith = (pick, places, more) => {
    const names = run(pick, more);
    return removedProductOf(names.pick, places.map((i) => [...names.products, ...names.others][i]))?.shown ?? null;
  };
  equal("the pick of the other maker stays the pick", removedWith({ product: "Ember", maker: "Birch" }, [0]), null);
  equal("the pick is the removed product", removedWith({ product: "Ember", maker: "Alder" }, [0]), "Ember by Alder");
  equal("in conflict, with the name of a removed product", removedWith({ product: "Ember", maker: "Birch", durable_ids: { gtin: "20000001" } }, [0]), "Ember by Alder");
  equal("the name of a removed model and the number of another one", removedWith({ product: "Quiet 5", maker: "Alder", durable_ids: { gtin: "20000004" } }, [2]), "Quiet 5");
  equal("the other way: the number of a removed model", removedWith({ product: "Quiet 6", maker: "Alder", durable_ids: { gtin: "20000003" } }, [2]), null);
  equal("two removed products have the name: the one with the maker", removedWith({ product: "Ember", maker: "Birch", durable_ids: { gtin: "20000001" } }, [0, 1]), "Ember by Birch");
  const own = { shortlist: [{ product: "Glow", maker: "Cedar", counterevidence: [{ kind: "recall", detail: "Recalled." }] }] };
  equal("a removed product that is no candidate", removedWith({ product: "glow", maker: "Cedar" }, [4], own), "Glow");
  const two = { shortlist: [{ product: "Glow Mini", maker: "Cedar", durable_ids: { gtin: "20000009" } }, { ...own.shortlist[0], durable_ids: { gtin: "20000009" } }] };
  equal("the second name of a removed product that is no candidate", removedWith({ product: "Glow Mini", maker: "Cedar" }, [4], two), "Glow");
  equal("nothing was removed", removedWith({ product: "Glow", maker: "Cedar" }, []), null);
  const names = run(null, { ...own, runners_up: [{ product: "Glow", maker: "Cedar" }] });
  equal("a runner-up works in the same way", removedProductOf(names.runners_up[0], names.others)?.shown, "Glow");
}
for (const [name, pick, removed, want, recall = true] of [
  ["the pick holds the name", ["Alder Quiet 5 Pro", "Alder"], ["Alder Quiet 5", "Alder"], '"Alder Quiet 5" (recall)'],
  ["the name holds the pick", ["Alder Quiet 5", "Alder"], ["Alder Quiet 5 Pro", "Alder"], '"Alder Quiet 5 Pro" (a limit)', false],
  ["a longer number", ["Alder Quiet 55", "Alder"], ["Alder Quiet 5", "Alder"], null],
  ["another maker", ["Quiet 5 Pro", "Birch"], ["Quiet 5", "Alder"], null],
  ["a maker that fits loosely", ["Quiet 5 Pro", "Alder Group"], ["Quiet 5", "Alder"], '"Quiet 5" (recall)'],
  ["a missing maker", ["Quiet 5 Pro", "Alder"], ["Quiet 5", "-"], '"Quiet 5" (recall)'],
  ["the pick has no maker", ["Quiet 5 Pro", "-"], ["Quiet 5", "Alder"], '"Quiet 5" (recall)'],
]) {
  const names = identify({ candidates: [pick, removed].map(([product, maker]) => ({ product, maker })), pick: { product: pick[0], maker: pick[1] } });
  const result = similarNames(names.pick, [{ product: names.products[1], recall }]);
  equal("similar name, " + name, result, want === null ? [] : [{
    line: "A product with a similar name was removed: " + want + ". Compare the model numbers.",
    note: { id: "similar-name", text: '"' + pick[0] + '": A product with a similar name was removed, ' + want + ".", do: "Compare the model numbers." },
  }]);
}
{
  const names = identify({
    candidates: [{ product: "Quiet 5", maker: "Alder" }, { product: "Quiet 5 Pro", maker: "Alder" }],
    pick: { product: "Quiet 5", maker: "Alder" }, runners_up: [{ product: "Quiet 5", maker: "Cedar" }],
  });
  const removed = names.products.map((product) => ({ product, recall: true }));
  equal("similar name: a removed pick is not similar to itself", similarNames(names.pick, removed).length, 1);
  equal("similar name: no pick", similarNames(null, removed), []);
}
{
  const lines = (candidates, pick, places) => {
    const names = identify({ candidates, pick });
    return similarNames(names.pick, places.map((i) => ({ product: names.products[i], recall: true }))).map((one) => one.line);
  };
  const one = (product, maker, number) => ({ product, maker, durable_ids: { gtin: "2000000" + number } });
  const line = (name) => 'A product with a similar name was removed: "' + name + '" (recall). Compare the model numbers.';
  const quiet = [one("Quiet 5", "Alder", "3"), one("Quiet 6", "Alder", "4")];
  equal("similar name: a pick that is no candidate", lines(quiet, { product: "Quiet 5 (black)", maker: "Alder" }, [0]), [line("Quiet 5")]);
  equal("similar name: a pick that is no candidate, of another maker", lines(quiet, { product: "Quiet 5 (black)", maker: "Birch" }, [0]), []);
  equal("similar name: a pick in conflict that is itself treated as removed", lines(quiet, one("Quiet 5", "Alder", "4"), [0]), []);
  const pro = { product: "Quiet 5 Pro", maker: "Alder" };
  equal("similar name: the second name of the removed product", lines([one("Q5", "Alder", "3"), one("Quiet 5", "Alder", "3"), pro], pro, [0]), [line("Q5")]);
  equal("similar name: the second maker of the removed product", lines([one("Quiet 5", "Cedar", "3"), one("Quiet 5", "Alder", "3"), pro], pro, [0]), [line("Quiet 5")]);
  equal("similar name: the second name and maker of the pick",
    lines([one("Hush", "Cedar", "3"), one("Quiet 5 Pro", "Alder", "3"), one("Quiet 5", "Alder", "4")], pro, [1]), [line("Quiet 5")]);
}

// --- How far a recall goes ------------------------------------------------------------------------------------------------------
const keysOf = (products) => products.map((product) => product.key ?? product.shown);
for (const { name, record, expect } of cases.recalls) {
  const names = identify(record);
  for (const [place, want] of Object.entries(expect)) {
    const recalled = place.startsWith("shortlist")
      ? names.shortlist.find((one) => one.place === place)
      : names.products.find((product) => product.copies.some((one) => one.place === place));
    equal("recalls, " + name + ": " + place, keysOf(reachOf(names, recalled).also), want);
  }
}
// Two makers do not become one by an article, a title or one letter, and the word behind it counts.
for (const word of ["and", "the", "dr", "de", "la", "le", "les", "los", "el", "il", "der", "die", "das", "l"]) {
  const Word = word[0].toUpperCase() + word.slice(1);
  const names = identify({ candidates: ["Alder Works", "Birch Shop", "Alder Paris"].map((maker) => ({ product: "Glow", maker: Word + " " + maker })) });
  equal("recalls, makers that begin with " + Word, keysOf(reachOf(names, names.products[0]).also), ["p3"]);
}
for (const { text, counts, only_in_a_name: onlyInName = false } of cases.model_texts)
  for (const [place, first, second] of [["in the name of the recalled one", "Quiet " + text, "Hush"], ["in the name of the other one", "Quiet", "Hush " + text], ["in no name", "Quiet", "Hush"]]) {
    // Two products with one code would be one. So one copy has the maker, and the other one the text.
    const names = identify({ candidates: [
      { product: first, maker: "Alder", durable_ids: { gtin: "20000001" } }, { product: first, maker: "-", durable_ids: { gtin: "20000001", model_no: text } },
      { product: second, maker: "Alder", durable_ids: { model_no: text } },
    ] });
    equal("model text " + JSON.stringify(text) + ", " + place + ": two products", names.products.length, 2);
    equal("model text " + JSON.stringify(text) + ", " + place, keysOf(reachOf(names, names.products[0]).also), counts && !(onlyInName && place === "in no name") ? ["p2"] : []);
  }
for (const folder of ["evals/golden/", "evals/compat/0.2.0/"])
  for (const file of readdirSync(new URL(folder, root))) {
    const record = load(folder + file);
    if (!Array.isArray(record.candidates)) continue; // a comparison or a schema
    const names = identify(record);
    equal(folder + file + ": each candidate is a product of its own", names.products.length, record.candidates.length);
    equal(folder + file + ": no recall goes on", [...names.products, ...names.shortlist].flatMap((one) => keysOf(reachOf(names, one).also)), []);
  }

// --- Sources of a product ---------------------------------------------------------------------------------------------------------
for (const { name, maker, stated, version = NEW, switches, claims, hit, failed = [], rivals = [], expect } of cases.sources) {
  const view = derive({
    framed_requirements: { country: "US" },
    candidates: [{
      product: "Quiet 5", maker, recurrence_over_clusters: stated,
      evidence: claims.map((claim, i) => ({
        claim: "Claim " + (i + 1), source_cluster_id: claim.cluster ?? "own-" + i, independence_flag: claim.independent ?? true,
        affiliate_or_sponsored_flag: claim.paid ?? false,
        provenance: {
          url: claim.url, owner: claim.owner ?? "Owner " + i, date: claim.date, access_tier: claim.tier ?? "fetch",
          source_class: claim.class ?? "professional_review",
        },
      })),
    }, ...rivals.map((rival, i) => ({ product: "Rival " + i, maker: rival }))],
    search_universe: { sources_hit: hit ?? claims.map((claim) => claim.url), sources_failed_or_blocked: failed },
  }, { version, switches });
  const [product] = view.products;
  const got = {
    ...product.sources, sites: product.sources.sites.map((one) => one.site), groups: at(product, "evidence[*].group"),
    kinds: at(product, "evidence[*].kind"), newest: product.newest_page, notes: at(view, "notes[*].text"),
  };
  for (const [field, want] of Object.entries(expect)) equal("sources, " + name + ": " + field, got[field], want);
  equal("sources, " + name + ": opened is not above shown", product.sources.opened <= product.sources.shown, true);
}
{
  const record = copy(FULL);
  Object.assign(record.candidates[0], { recurrence_over_clusters: 0 });
  record.candidates[0].evidence[0].provenance.owner = "Alder Reviews";
  equal("the notes with what to do", derive(record, { version: NEW }).notes, [
    { id: "sources", text: '"Quiet 5": You stated 0 sources and the record holds 1.', do: "Correct the number if you agree." },
    { id: "maker-name", text: '"Quiet 5", claim 1: The owner or the site has the maker\'s name in it.', do: "If the page belongs to the maker, correct its source class." },
  ]);
}

{
  // A maker and an owner of one letter many times: at each place the name stands there, and the next letter says no. The
  // forms of such a name are all equal, so one look through the text is enough. This counts the looks and no time.
  const { indexOf } = String.prototype;
  const record = copy(FULL);
  record.candidates[0].maker = "a".repeat(1000);
  record.candidates[0].evidence[0].provenance.owner = "a".repeat(2000);
  let looks = 0;
  String.prototype.indexOf = function (...given) { looks++; return indexOf.apply(this, given); };
  try { derive({ candidates: record.candidates }, { version: NEW }); } finally { String.prototype.indexOf = indexOf; }
  equal("equal forms of a name are looked for one time: " + looks, looks > 1000 && looks < 2000, true);
}
{
  // Each maker is compared with each other one, but its name is read one time. So two times the products are not four
  // times the work. This counts how often a text gets small letters.
  const { toLowerCase } = String.prototype;
  const readsOf = (work) => {
    let reads = 0;
    String.prototype.toLowerCase = function () { reads++; return toLowerCase.call(this); };
    try { work(); } finally { String.prototype.toLowerCase = toLowerCase; }
    return reads;
  };
  const compared = (count, word) => {
    const list = Array.from({ length: count }, (_, i) => ({ product: "Quiet 5", maker: word + " " + i + " & Birch", durable_ids: { model_no: "AQ5" } }));
    return readsOf(() => derive({ candidates: list, offers: list }, { version: NEW }));
  };
  const [few, more] = [compared(20, "Alder"), compared(40, "Cedar")];
  equal("the name of a maker is read one time: " + few + " and " + more, few > 100 && more < few * 3, true);
  // A program that reads many runs does not keep each name for ever.
  const again = () => readsOf(() => makersFit("Alder 0 & Birch", "Cedar 0 & Birch"));
  const before = [again(), again()][1];
  for (let i = 0; i < 2000; i++) makersFit("Dune " + i, "Elm " + i);
  equal("names that were read long ago are read again", [before, again() > 0], [0, true]);
}
{
  // Processor time, so that a busy computer changes nothing.
  for (const part of ["b ", "a+"]) {
    const [record, start] = [copy(FULL), process.cpuUsage()];
    record.candidates[0].maker = part.repeat(50000);
    const [{ sources }] = derive(record, { version: NEW }).products;
    const { user, system } = process.cpuUsage(start);
    equal("a maker of 100,000 characters in many words: " + part, [sources.shown, user + system < 4_000_000], [1, true]);
  }
}

{
  // Each address of an entry is read as often as the entry is long, so their number must not grow with the entry.
  const { URL } = globalThis;
  const readsOf = (entry) => {
    let reads = 0;
    globalThis.URL = class extends URL { constructor(...given) { super(...given); reads++; } };
    try { pagesOf({ search_universe: { sources_hit: [entry], sources_failed_or_blocked: [entry] } }); } finally { globalThis.URL = URL; }
    return reads;
  };
  const few = readsOf("https://a.example/x" + ").".repeat(5000));
  equal("10,000 signs at the end of an entry: " + few, few > 2 && few < 50, true);
  if (few < 50) equal("100,000 signs at the end of an entry", readsOf("https://a.example/x" + ").".repeat(50000)), few);
  const start = process.cpuUsage();
  readsOf("https://a.example/" + ").".repeat(50000) + "x");
  const { user, system } = process.cpuUsage(start);
  equal("100,000 signs in the middle of an entry", user + system < 5_000_000, true);
}

// --- Two saved runs ---------------------------------------------------------------------------------------------------------------
{
  const counts = (file, version) => derive(load("evals/compat/0.2.0/" + file), { version }).products
    .map(({ shown, sources }) => [shown, sources.shown, sources.opened, sources.stated, sources.paid, sources.maker]);
  const run = "ruled-out-in-free-text.json";
  equal("an old run", counts(run, "0.2.0").slice(0, 4), [["Alder Yard 3", 2, 2, 2, 0, 1], ["Birch Box Pro", 2, 2, 2, 1, 0], ["Cedar Drum", 1, 0, 1, 0, 1], ["Elm One", 1, 0, 2, 0, 0]]);
  equal("the same record as a draft", counts(run, NEW).slice(0, 4), [["Alder Yard 3", 2, 2, 2, 0, 0], ["Birch Box Pro", 2, 2, 2, 0, 0], ["Cedar Drum", 0, 0, 1, 0, 0], ["Elm One", 0, 0, 2, 0, 0]]);
  equal("an old run with names in place of addresses", counts("electronics-headphones.json", "0.2.0")[0], ["Sony WH-1000XM5", 2, 0, 2, 0, 0]);
}

// --- Records that do not fit the schema -----------------------------------------------------------------------------------------------
const tried = (name, record) => {
  checks++;
  for (const version of ["0.2.0", NEW])
    try { derive(record, { version }); } catch (error) { failures.push(name + ": throws " + error.stack.split("\n").slice(0, 2).join(" ")); }
};
{
  const view = derive({
    candidates: [null, {}, { product: "A", evidence: null }, { product: "B", maker: "Birch", evidence: [null, { provenance: null }] }], pick: null,
  }, { version: NEW });
  equal("an entry that is no object is left out", at(view, "products[*].shown"), ["no name", "A", "B"]);
  equal("a claim without a page", [view.products[2].sources.shown, view.products[2].sources.opened, view.products[2].evidence[0].n], [0, 0, 2]);
}
const ODD = [null, undefined, true, 5, NaN, "text", "", "\ud83d(*[", [], [null], [[]], {}, { length: 1 }];
for (const odd of ODD) tried("the record is " + JSON.stringify(odd), odd);
/** Every record that comes from this one if one entry or field is gone, or has one of the odd values. */
function changeEach(record, name, oddValues) {
  (function walk(value) {
    if (value === null || typeof value !== "object") return;
    for (const key of Object.keys(value)) {
      const before = value[key];
      for (const odd of oddValues) { value[key] = odd; tried(name + ", " + key + " is " + JSON.stringify(odd)?.slice(0, 40), record); }
      if (Array.isArray(value)) value.splice(key, 1);
      else delete value[key];
      tried(name + ", without " + key, record);
      if (Array.isArray(value)) value.splice(key, 0, before);
      else value[key] = before;
      walk(before);
    }
  })(record);
}
changeEach(copy(FULL), "the full record", ODD);
// The schema gives no name a longest form.
changeEach(copy(FULL), "a very long text", ["b".repeat(10000)]);
for (const file of readdirSync(new URL("evals/golden/", root))) {
  const golden = load("evals/golden/" + file);
  const before = JSON.stringify(golden);
  tried(file, golden);
  equal(file + ": derive changes nothing in the record", JSON.stringify(golden), before);
  changeEach(golden, file, []);
}

if (failures.length) throw new Error("identity: " + failures.length + " of " + checks + " checks failed\n  - " + failures.slice(0, 40).join("\n  - "));
console.log("OK — identity: " + checks + " checks passed.");
