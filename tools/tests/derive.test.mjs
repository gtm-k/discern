// The computed view: limits, removals, order, price, confidence, depth, the shops of a finalist, and the texts about them.
// Most cases stand in evals/derive-cases.json, so that a reader sees input and result beside each other.
import { readFileSync, readdirSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import {
  choosePick, claimConfidenceViolation, confidenceViolations, decideOutcome, rankingModel, shortlistJoinViolations,
} from "../decision.mjs";
import { claimConfidence, derive } from "../derive.mjs";
import { rankCandidates } from "../grid.mjs";
import { levelsOf } from "../levels.mjs";
import { countryOf, isRecall, recallLine } from "../limits.mjs";
import { amountText, caveatFilter, offerConfidenceViolation } from "../offers.mjs";
import * as render from "../render.mjs";
import { AGENCY_HOSTS, RECALL_SITES } from "../sites.mjs";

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

/** The whole record of a case. The head of evals/derive-cases.json says which values stand there if a case names none. */
function whole({ framed, candidates, shortlist, offers, hit, failed = [], triage, confidence = 0.7, version, ...rest }) {
  const isPage = (url) => /^https?:/.test(url ?? "");
  const made = {
    framed_requirements: { need: "Quiet headphones", country: "US", ...framed },
    triage: { stakes: "medium", depth: "standard", safety_relevant: false, ...triage },
    candidates: candidates.map(({ product, maker = "Alder", ids, claims = [], entries = [], stated = claims.length }) => ({
      product, maker, durable_ids: ids, recurrence_over_clusters: stated,
      evidence: claims.map((claim, i) => ({
        claim: "Claim " + (i + 1), source_cluster_id: "own-" + i, independence_flag: claim.independent ?? true,
        affiliate_or_sponsored_flag: claim.paid ?? false, features: claim.about, claim_confidence: claim.confidence === undefined ? 0.7 : claim.confidence ?? undefined,
        provenance: { url: claim.url, owner: "Owner " + i, access_tier: claim.tier ?? "fetch", source_class: claim.class ?? "professional_review" },
      })),
      filter_results: entries.map(({ url, tier = "fetch", ...entry }) => ({ ...entry, source_url: url, access_tier: tier ?? undefined })),
    })),
    // "levels" holds one level for each feature of the list, in its order.
    shortlist: shortlist?.map(({ score, ids, counterevidence, levels = [], ...entry }) => ({
      ...entry, durable_ids: ids, counterevidence,
      fundamentals_card: { summary: "Good.", fundamentals_score: score, fundamentals: levels.map((level, i) => ({ dimension: framed.features[i].name, finding: "Seen.", level })) },
    })),
    offers: offers?.map((offer) => (offer === null ? null : wholeOffer(offer))),
    outcome: "RECOMMEND", reason_code: "NONE", confidence_overall: confidence ?? undefined, ...rest,
  };
  const pages = [
    ...made.candidates.flatMap((one) => [...one.evidence.map((claim) => claim.provenance.url), ...one.filter_results.map((entry) => entry.source_url)]),
    ...(made.offers ?? []).map((offer) => offer?.url),
  ].filter(isPage);
  made.search_universe = { queries_run: [], sources_hit: hit ?? pages, sources_failed_or_blocked: failed, fetches_used: pages.length };
  return copy(made);
}
const wholeOffer = ({ ids, tier = "fetch", confidence = 0.7, verify = true, ...offer }) => ({
  ...offer, durable_ids: ids, provenance_tier: tier, offer_confidence: confidence, verify_at_checkout: verify, timestamp: "2026-12-01",
});

const cases = load("evals/derive-cases.json");
// Each list has at least this number of cases, so that a list that lost its cases does not make a green test that looks at
// nothing. If you add cases, you can raise the number.
const LEAST = {
  identities: 13, limits: 25, countries: 50, recall_lines: 10, removed: 57, recall_reach: 35, orders: 16, prices: 51, variants: 17,
  currencies: 32, depths: 11, confidences: 37, shops: 13, caveats: 25,
};
for (const [list, least] of Object.entries(LEAST)) equal("the cases are there: " + list, cases[list]?.length >= least, true);
{
  const value = { a: [{ b: null }, { b: 1 }], c: null };
  equal("a place in a case", ["a[*].b", "c.d", "a.length", "a[0].b.c"].map((path) => at(value, path)), [[null, 1], null, 2, null]);
  equal("a place that does not exist is not null", ["a[*].x", "x.b", "a[2].b"].map((path) => at(value, path)),
    [["no such place: x", "no such place: x"], "no such place: x", "no such place: 2"]);
}
const ajv = new Ajv2020({ strict: false });
addFormats(ajv);
const fitsSchema = ajv.compile(load("schemas/recommendation-object.schema.json"));
const schemaErrors = (record) => (fitsSchema(record) ? [] : fitsSchema.errors.map((one) => one.instancePath + " " + one.message));
// A record with this outcome needs no shortlist, no reasons and no offers to fit the schema.
const OPEN = { outcome: "INSUFFICIENT_EVIDENCE", reason_code: "THIN_EVIDENCE", beneficiary: { type: "self" } };
for (const list of ["identities", "limits", "removed", "orders", "prices", "confidences", "shops"])
  for (const { name, record, expect } of cases[list] ?? []) {
    const view = derive(whole(record), { version: record.version ?? NEW });
    for (const [path, want] of Object.entries(expect)) equal(list + ", " + name + ": " + path, at(view, path), want);
  }

// --- How far a recall goes: each case with the recall in each place, and the candidates in both orders ---------------------------
{
  const PAGE = "https://www.cpsc.gov/Recalls/1";
  const FAR = { product: "Zephyr", maker: "Dune", ids: { ean: "20000099" } };
  const seen = new Set();
  for (const { name, recalled, others, reaches, state = "resolved", alone = "not resolved", one_product: isCopy = others.map(() => false) } of cases.recall_reach ?? []) {
    equal("reach, " + name + ": a case for each product", [reaches.length, isCopy.length], [others.length, others.length]);
    const { product, maker = "Alder", ids } = recalled;
    const entry = (kinds, more) => ({ product, maker, ids: { ...ids, ...more }, score: 0.7, counterevidence: kinds.map((kind) => ({ kind, detail: "Fire.", source: PAGE })) });
    const limit = (...kinds) => ({ ...recalled, entries: kinds.map((kind) => ({ kind, rule: kind === "recall" ? undefined : "LDAC", result: "breaks", url: PAGE })) });
    // The place, the state of the entry there, the candidates, the shortlist, and the kind of the removal.
    for (const [place, want, candidates, shortlist, kind] of [
      ["a recall in the limit entry", null, [limit("recall"), ...others], undefined, "recall"],
      ["a recall behind a broken limit in the limit entries", null, [limit("must_have", "recall"), ...others], undefined, "recall"],
      ["a recall in the shortlist", state, [recalled, ...others], [entry(["recall"])], "recall"],
      ["a recall behind a broken limit in the shortlist", state, [recalled, ...others], [entry(["dealbreaker", "recall"])], "recall"],
      ["a recall in the shortlist, and the product is no candidate", alone, others, [entry(["recall"])], "recall"],
      ["a recall in an entry in conflict", "in conflict", [recalled, ...others, FAR], [entry(["recall"], { ean: FAR.ids.ean })], "recall"],
      ["a broken limit in the limit entry", null, [limit("must_have"), ...others], undefined, "limit"],
      ...(state === "resolved" ? [["a broken limit in the shortlist", state, [recalled, ...others], [entry(["dealbreaker"])], "limit"]] : []),
    ])
      for (const inOrder of [candidates, [...candidates].reverse()]) {
        const title = "reach, " + name + ": " + place + (inOrder === candidates ? "" : ", the other order");
        const record = whole({ ...OPEN, framed: { must_haves: ["LDAC"] }, candidates: inOrder, shortlist });
        equal(title + ": the schema", schemaErrors(record), []);
        const view = derive(record, { version: NEW });
        const isRemoved = (one) => view.products.find((product) => product.candidates.includes(inOrder.indexOf(one))).removed;
        equal(title, others.map(isRemoved), kind === "recall" ? reaches : isCopy);
        // Nothing gets lost: the product with the removal is in the list, also if it is no candidate.
        equal(title + ": the product itself", candidates.filter((one) => !others.includes(one)).every(isRemoved) && view.removed.length > 0, true);
        equal(title + ": each has the page", view.removed.every((one) => one.address === PAGE && one.recall === (kind === "recall")), true);
        equal(title + ": the state", view.references.shortlist[0]?.state ?? null, want);
        seen.add(place + ", " + want);
      }
  }
  equal("each place and state stands in a case", ["resolved", "not resolved", "in conflict"].every((one) => [...seen].some((text) => text === "a recall in the shortlist, and the product is no candidate, " + one)), true);
}

// --- The shape: each field of the head of derive.mjs stands in a view, with the type that the head names ----------------------
const FULL = whole({
  framed: { must_haves: ["LDAC"], dealbreakers: ["no plug"], profile_filters: ["no wool"], budget: { max: 300, currency: "USD" } },
  candidates: [
    { product: "Quiet 5 Pro", claims: [{ url: "https://lab.example/a" }, { url: "https://shopq.example/b" }], entries: [{ kind: "must_have", rule: "LDAC", result: "ok", url: "https://lab.example/a" }] },
    { product: "Quiet 5", entries: [{ kind: "recall", result: "breaks", url: "https://www.cpsc.gov/Recalls/1" }] },
    { product: "Gum Three", maker: "Gum", entries: [{ kind: "profile_filter", rule: "no wool", result: "breaks" }, { kind: "must_have", rule: "wool", result: "ok" }] },
  ],
  shortlist: [{ product: "Quiet 5 Pro", score: 0.8, counterevidence: [{ kind: "dealbreaker", detail: "Loud.", source: "https://lab.example/a says so" }] }, { product: "Glow", maker: "Cedar", score: 0.7, counterevidence: [{ kind: "recall", detail: "Fire." }] }],
  pick: { product: "Quiet 5 Pro", maker: "Alder" }, runners_up: [{ product: "Quiet 5", maker: "Alder" }],
  offers: [{ merchant: "ShopQ", product: "Quiet 5 Pro", price: 398, currency: "USD", url: "https://shopq.example/b" }, { merchant: "ShopR", price: 10, currency: "$" }],
  confidence: 0.9,
});
// What the record above does not have: a gift, features with levels, a copy, a basis, a limit that nobody could test, a
// budget without a currency, and an entry that fits no candidate.
const MORE = {
  beneficiary: { type: "recipient", name: "Sam" }, triage: { depth: "light", depth_reason: "A small thing." }, reason_code: "NONE",
  framed_requirements: { need: "Quiet headphones", budget: { max: 300 }, must_haves: ["LDAC"], features: [{ name: "sound", from: "must_have", enough_means: "clear speech" }] },
  candidates: [
    {
      product: "Quiet 5", maker: "Alder", durable_ids: { unresolved: true, unresolved_reason: "No label." },
      filter_results: [{ kind: "must_have", rule: "LDAC", result: "unknown", detail: "No page says it." }],
    },
    { product: "Quiet 5", maker: "Alder", durable_ids: { unresolved: true, unresolved_reason: "No box." }, evidence: [{ claim: "Clear.", claim_confidence: 0.9, features: ["sound"], provenance: { url: "https://a.example/1", date: "2026-08" } }] },
  ],
  shortlist: [{
    product: "Quiet 5", counterevidence: [{ kind: "defect", detail: "Loose flap.", source: "Lab" }],
    fundamentals_card: { fundamentals: [{ dimension: "sound", level: 4, finding: "Clear." }, { dimension: "sound", unknown_reason: "blocked" }] },
  }, { product: "Glow", maker: "Cedar" }],
  offers: [{ merchant: "ShopQ", product: "Quiet 5", price: 198, currency: "USD", offer_confidence: 0.7, provenance_tier: "fetch", verify_at_checkout: true }],
  pick: { product: "Quiet 5" }, pick_basis: { kind: "price", note: "The cheapest one." }, search_universe: { queries_run: ["quiet headphones"], sources_hit: ["https://a.example/1"], sources_failed_or_blocked: ["https://b.example/1"] },
};
{
  const each = (fits) => (value) => Array.isArray(value) && value.every(fits);
  const isText = (value) => typeof value === "string";
  const isKey = (value) => /^p\d+$/.test(value);
  const TYPES = {
    word: (value) => isText(value) && /^[A-Za-z_]+$/.test(value), "list of typed texts": each(isText), "list of numbers": each(Number.isInteger),
    "6 or 3": (value) => value === 6 || value === 3, "0 to 5": (value) => Number.isInteger(value) && value >= 0 && value <= 5,
    text: isText, "typed text": isText, key: isKey,
    number: Number.isFinite, "true or false": (value) => typeof value === "boolean", null: (value) => value === null, object: (value) => typeof value === "object",
    "list of keys": each(isKey), "list of texts": each(isText), list: Array.isArray, true: (value) => value === true, false: (value) => value === false,
  };
  const views = [derive(FULL, { version: NEW }), derive({}, { version: NEW }), derive(MORE, { version: NEW }), derive({ ...MORE, offers: [] }, { version: NEW })];
  const lines = read("tools/derive.mjs").split(/\r?\n/).filter((line) => /^\/\/ {3}\S+ \| /.test(line)).map((line) => line.slice(5).split(" |").map((part) => part.trim()));
  equal("the head names its fields", lines.length > 150, true);
  for (const [path, type] of lines) {
    const kinds = type.replace("true, false or null", "true or false or null").split(/ or (?=null)/).map((one) => TYPES[one]);
    equal("head, " + path + ": the type is known", kinds.every(Boolean), true);
    // "a[].b" is the field b of each entry of a. A list that is the field itself has "[]" at its end.
    const values = views.flatMap((view) => {
      let found = [view];
      for (const step of path.split("."))
        found = found.flatMap((value) => (value === null ? [] : [value[step.replace("[]", "")]])).flatMap((value) => (step.endsWith("[]") && path !== step && !path.endsWith(step) ? value : [value]));
      return found;
    });
    equal("head, " + path + ": stands in a view", values.length > 0, true);
    equal("head, " + path + " is " + type, values.filter((value) => !kinds.some((fits) => fits?.(value))), []);
    equal("head, " + path + ": not only null", values.some((value) => value !== null), true);
  }
  for (const [i, view] of views.entries()) equal("view " + (i + 1) + ": the levels", view.levels, levelsOf(view));
  const before = JSON.stringify(FULL);
  derive(FULL, { version: NEW });
  equal("derive changes nothing in the record", JSON.stringify(FULL), before);
}

// --- Country of the buyer and the line about recalls ----------------------------------------------------------------------------
for (const { country, region, is, note } of cases.countries ?? []) {
  const name = "country " + JSON.stringify([country, region]);
  const view = derive({ framed_requirements: { need: "Lamp", country, region } }, { version: NEW });
  equal(name, [view.country, countryOf({ country, region })], [is, is]);
  equal(name + ": the note", view.notes, note === null ? [] : [{ id: "country", text: note, do: "Write the two-letter code in framed_requirements.country." }]);
}
for (const { country, line } of cases.recall_lines ?? [])
  for (const entries of [[], [{ kind: "recall", result: "ok", url: "https://www.cpsc.gov/Recalls" }], [{ kind: "recall", result: "unknown" }]]) {
    const view = derive(whole({ framed: { country }, candidates: [{ product: "Quiet 5", entries }], pick: { product: "Quiet 5", maker: "Alder" } }), { version: NEW });
    const name = "recall line, " + country + ", " + (entries[0]?.result ?? "no entry");
    equal(name, view.recall_line, line);
    equal(name + ": no other effect", [view.removed, view.products[0].removed, view.products[0].limits, view.finalists], [[], false, [], ["p1"]]);
  }
equal("the countries with a text of their own", Object.keys(RECALL_SITES), ["US", "CA", "GB", "EU", "AU"]);
const CODES = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].flatMap((first, _, letters) => letters.map((second) => first + second));
const PRESENT = [...new Set(CODES.map((country) => countryOf({ country })).filter(Boolean))].sort();
equal("the members of the EU", PRESENT.filter((country) => recallLine(country).endsWith(": " + RECALL_SITES.EU.text)).join(" "),
  "AT BE BG CY CZ DE DK EE ES FI FR GR HR HU IE IT LT LU LV MT NL PL PT RO SE SI SK");
equal("a text has one field", Object.values(RECALL_SITES).every((one) => Object.keys(one).join() === "text"), true);
equal("the agencies", AGENCY_HOSTS, ["cpsc.gov", "saferproducts.gov", "fda.gov", "nhtsa.gov", "recalls-rappels.canada.ca", "gov.uk", "ec.europa.eu", "productsafety.gov.au"]);
for (const [entry, yes] of [
  [{ kind: "recall", result: "ok" }, true], [{ kind: "must_have", rule: "LDAC", result: "breaks", detail: "Recalled." }, true],
  [{ kind: "dealbreaker", rule: "no RECALL", result: "breaks" }, true], [{ kind: "dealbreaker", rule: "no recall", result: "unknown" }, false],
  [{ kind: "must_have", rule: "LDAC", result: "breaks", detail: { text: "recall" } }, false], [{}, false],
]) equal("read as a recall: " + JSON.stringify(entry), isRecall(entry), yes);

// --- Amounts and currencies --------------------------------------------------------------------------------------------------------
for (const { typed, region, country, text } of cases.currencies ?? []) {
  const offer = wholeOffer({ merchant: "ShopQ", product: "Quiet 5", price: 5, currency: typed, region });
  const view = derive({ framed_requirements: { need: "Lamp", country }, offers: [offer] }, { version: NEW });
  equal("currency " + JSON.stringify([typed, region, country]), view.references.offers[0].text, text);
}
equal("amounts", [[198, "USD"], [1099.5, "EUR"], [1234567, "USD"], [0.994, "USD"], [398, null, "dollars"], [398, null, "\u200b "], [398, null, undefined]].map((one) => amountText(...one)),
  ["198 USD", "1,099.50 EUR", "1,234,567 USD", "0.99 USD", "398 dollars", "398 (currency not stated)", "398 (currency not stated)"]);
equal("the offer rule has its old name too", render.offerConfidenceViolation === offerConfidenceViolation, true);

// --- Variants: which offer is for another one ------------------------------------------------------------------------------------
// The schema permits no variant alone: beside it stands another id, or why there is none.
for (const { one, other, different } of cases.variants ?? [])
  for (const [mine, offered] of [[one, other], [other, one]])
    for (const ids of [{ model_no: "AQ5" }, { unresolved: true, unresolved_reason: "No number on the page." }]) {
      const record = whole({
        ...OPEN, candidates: [{ product: "Quiet 5", ids: { model_no: "AQ5", variant: mine } }],
        offers: [{ merchant: "ShopQ", product: "Quiet 5", price: 198, currency: "USD", ids: { ...ids, variant: offered } }],
      });
      const name = "variant " + JSON.stringify(mine) + ", offer " + JSON.stringify({ ...ids, variant: offered });
      equal(name + ": the schema", schemaErrors(record), []);
      equal(name, derive(record, { version: NEW }).products[0].price === null, different);
    }

// --- Research depth: the table of docs/triage.md and the code say the same --------------------------------------------------------
for (const { triage, depth } of cases.depths ?? []) equal("depth " + JSON.stringify(triage), derive({ triage }, { version: NEW }).depth, depth);
{
  const PHRASES = {
    "low stakes": (one) => one.stakes === "low", commodity: (one) => one.commoditization === "commodity",
    "easy to return": (one) => one.reversibility === "easy", "not a safety product": (one) => one.safety_relevant !== true,
    "not a commodity": (one) => one.commoditization !== "commodity",
    "and high stakes or hard to return": (one) => one.stakes === "high" || one.reversibility === "hard", "all others": () => true,
  };
  const section = read("docs/triage.md").split(/^## /m).find((one) => one.startsWith("Depth decision")) ?? "";
  const table = section.split(/\r?\n/).filter((line) => line.startsWith("|")).slice(2).map((line) => line.split("|").slice(1, 3).map((cell) => cell.trim()));
  equal("the table of the document", table, [
    ["low stakes, commodity, easy to return, not a safety product", "light"], ["not a commodity, and high stakes or hard to return", "deep"], ["all others", "standard"],
  ]);
  equal("the document says what more depth and less depth need", section.match(/^More depth[^]*?$/m)?.[0],
    "More depth than the table is always fine. One step less needs a reason in `depth_reason`. Two steps less is not permitted, not even with a reason.");
  const rows = table.map(([signals, depth]) => ({ fits: signals.split(", ").map((phrase) => PHRASES[phrase]), depth }));
  equal("each phrase of the table has a meaning", rows.every((row) => row.fits.every(Boolean)), true);
  let count = 0;
  for (const stakes of ["low", "medium", "high", undefined])
    for (const reversibility of ["easy", "moderate", "hard", undefined])
      for (const commoditization of ["commodity", "mixed", "differentiated", undefined])
        for (const safety_relevant of [true, false, undefined]) {
          count++;
          const triage = { stakes, reversibility, commoditization, safety_relevant };
          const want = rows.find((row) => row.fits.every((fits) => fits?.({ stakes: "medium", reversibility: "moderate", commoditization: "mixed", ...copy(triage) })))?.depth;
          equal("depth of " + JSON.stringify(triage), derive({ triage: copy(triage) }, { version: NEW }).depth.table, want);
        }
  equal("all combinations", count, 4 * 4 * 4 * 3);
}

// --- Levels: they stand in the view and change nothing else -----------------------------------------------------------------------
{
  /** Three features, and two products with these levels. The scores decide who is first. */
  const rated = (alder, birch, more) => whole({
    framed: { features: ["quiet", "light", "strong"].map((name) => ({ name })) },
    candidates: ["Quiet 5", "Hush"].map((product, i) => ({
      product, maker: ["Alder", "Birch"][i], claims: [["quiet", "light"], ["strong"]].map((about, n) => ({ url: "https://site-" + i + n + ".example/test", about })),
    })),
    shortlist: [{ product: "Quiet 5", score: 0.8, levels: alder }, { product: "Hush", score: 0.7, levels: birch }],
    pick: { product: "Quiet 5", maker: "Alder" }, runners_up: [{ product: "Hush", maker: "Birch" }], ...more,
  });
  const record = rated([3, 3, 0], [3, 5, 1]);
  const { levels } = derive(record, { version: NEW });
  equal("levels: the cells of each product", Object.values(levels.cells).map((cells) => cells.map((cell) => cell.text)),
    [["3 meets [1]", "3 meets [1]", "0 none [1]"], ["3 meets [1]", "5 great [1]", "1 poor [1]"]]);
  equal("levels: the compared products and the better one", [levels.compared, levels.better], [["p1", "p2"], [{ key: "p2", features: ["light", "strong"] }]]);
  const three = derive(record, { version: NEW, switches: { LEVEL_STEPS: 3 } }).levels;
  equal("levels: three steps", [three.cells.p2.map((cell) => cell.word), three.better], [["meets", "above", "below"], [{ key: "p2", features: ["light"] }]]);

  const first = derive(record, { version: NEW });
  for (const alder of [[0, 0, 0], [5, 5, 5], [null, null, null]])
    for (const birch of [[0, 0, 0], [5, 5, 5], [0, 5, null]]) {
      const changed = rated(alder, birch);
      const view = derive(changed, { version: NEW });
      equal("levels change no order: " + JSON.stringify([alder, birch]), [view.order, view.finalists, view.tie, choosePick(changed).pick, changed.pick],
        [first.order, first.finalists, first.tie, record.pick, record.pick]);
    }
}

// --- Text of the agent beside a withheld price ----------------------------------------------------------------------------------------
for (const { name, offers, maker = "Alder", entries = [], no_view = false, texts } of cases.caveats ?? []) {
  const record = whole({
    candidates: [{ product: "Quiet 5", maker, entries }, { product: "Hush", maker: "Birch" }],
    pick: { product: "Quiet 5", maker }, runners_up: [{ product: "Hush", maker: "Birch" }], offers,
  });
  const filter = caveatFilter(record, no_view ? null : derive(record, { version: NEW }));
  for (const { text, is } of texts) equal("caveat, " + name + ": " + JSON.stringify(text), filter(text), is ?? text);
}
{
  const record = whole({ candidates: [{ product: "Quiet 5" }, { product: "Hush" }], shortlist: [{ product: "Quiet 5", score: 0.8 }, { product: "Hush", score: 0.8 }],
    offers: [{ merchant: "ShopQ", product: "Quiet 5", price: 30, currency: "USD" }, { merchant: "ShopR", product: "Hush", price: 31, currency: "USD" }] });
  equal("caveat, both products of a tie", caveatFilter(record, derive(record, { version: NEW }))("30 USD at ShopQ, 31 USD at ShopR."), "[withheld] at [withheld], [withheld] at [withheld].");
  // A name of a record is no regular expression, and a long one must not stop the report.
  const long = "(*[".repeat(40000);
  const odd = whole({ candidates: [{ product: "Quiet 5" }], pick: { product: "Quiet 5", maker: "Alder" }, offers: [{ merchant: long, product: "Quiet 5", price: 30, currency: long }, { merchant: "Shop (Q)", product: "Quiet 5", price: 31, currency: "$" }] });
  const filter = caveatFilter(odd, derive(odd, { version: NEW }));
  equal("caveat, a long name of signs", filter("At " + long + " now, or 31 at Shop (Q)."), "At " + long + " now, or [withheld] at [withheld].");
  equal("caveat, no text", [filter(""), filter(null), filter({})], ["", "", ""]);
}

// --- The functions that work on a raw record ------------------------------------------------------------------------------------------
{
  const light = whole({ triage: { depth: "light" }, candidates: [{ product: "Quiet 5", claims: [{ url: "https://a.example/1" }] }] });
  equal("a light run without a shortlist and one source", decideOutcome(light), { family: "RECOMMEND", reason_code: "NONE", tie: false });
  equal("the same at standard depth", decideOutcome({ ...light, triage: { ...light.triage, depth: "standard" } }), { family: "INSUFFICIENT_EVIDENCE", reason_code: "THIN_EVIDENCE", tie: false });
  equal("a light run without a source", decideOutcome(whole({ triage: { depth: "light" }, candidates: [{ product: "Quiet 5" }] })).reason_code, "NO_CONSENSUS");
  equal("the pick of a light run", choosePick(light).pick, { product: "Quiet 5", maker: "Alder" });
  const equalOnes = whole({ triage: { depth: "light" }, candidates: [{ product: "Quiet 5", claims: [{ url: "https://a.example/1" }] }, { product: "Hush", claims: [{ url: "https://b.example/1" }] }] });
  const { pick, tie, tiedPicks } = choosePick(equalOnes);
  equal("two products without a score: no pick and no tie", [pick, tie, tiedPicks], [null, false, []]);

  const safety = (claim) => decideOutcome(whole({ triage: { safety_relevant: true }, candidates: [{ product: "Quiet 5", claims: [{ url: "https://a.example/1", ...claim }] }], shortlist: [{ product: "Quiet 5", score: 0.8 }] })).reason_code;
  equal("classes that prove a safety product", ["professional_review", "independent_teardown", "video_review", "editorial_roundup", "community_forum", "retailer_user_review", "manufacturer_spec", "spec_teardown_manufacturer"]
    .map((name) => safety({ class: name })), ["NONE", "NONE", "NONE", ...Array(5).fill("UNSAFE_BRAND_PROXY")]);
  equal("the page of a rival proves nothing", ["https://birch.example/vs", "https://birches.example/vs"].map((url) => decideOutcome(whole({ triage: { safety_relevant: true },
    candidates: [{ product: "Quiet 5", claims: [{ url }] }, { product: "Hush", maker: "Birch" }], shortlist: [{ product: "Quiet 5", score: 0.8 }] })).reason_code), ["UNSAFE_BRAND_PROXY", "NONE"]);
  equal("a paid page and a page that is not independent prove nothing", [safety({ paid: true }), safety({ independent: false })], ["UNSAFE_BRAND_PROXY", "UNSAFE_BRAND_PROXY"]);

  const tied = (name) => decideOutcome(whole({ triage: { safety_relevant: true },
    candidates: [{ product: "Quiet 5", claims: [{ url: "https://a.example/1" }] }, { product: "Hush", claims: [{ url: "https://b.example/1", class: name }] }],
    shortlist: [{ product: "Quiet 5", score: 0.8 }, { product: "Hush", score: 0.8 }] }));
  equal("each safety product of a tie needs its own proof", [tied("editorial_roundup"), tied("video_review")],
    [{ family: "INSUFFICIENT_EVIDENCE", reason_code: "UNSAFE_BRAND_PROXY", tie: true }, { family: "RECOMMEND", reason_code: "NONE", tie: true }]);

  const removed = whole({ framed: { must_haves: ["LDAC"] }, candidates: [
    { product: "Quiet 5", claims: [{ url: "https://a.example/1" }], entries: [{ kind: "must_have", rule: "LDAC", result: "breaks" }] }, { product: "Hush", claims: [{ url: "https://b.example/1" }] },
  ], shortlist: [{ product: "Quiet 5", score: 0.9 }, { product: "Glow", score: 0.8 }, { product: "Hush", score: 0.7 }] });
  equal("a limit entry removes the best product", choosePick(removed).pick.product, "Hush");
  equal("the rows of the grid", rankingModel(removed).map((row) => [row.product, row.fundamentals_score, row.recurrence_over_clusters, row.recalled, row.disqualified, row.joinMissing]),
    [["Quiet 5", 0.9, 1, false, true, false], ["Glow", 0.8, 0, false, false, true], ["Hush", 0.7, 1, false, false, false]]);
  equal("an entry that fits no product", shortlistJoinViolations(removed).length, 1);
  equal("the stated number of sources never raises the count", rankingModel(whole({ candidates: [{ product: "Quiet 5", stated: 9, claims: [{ url: "https://a.example/1" }] }] }))[0].recurrence_over_clusters, 1);

  // One function lowers a claim. The function for a claim by itself gives a sentence exactly when it lowers the value.
  for (const { name, claim, unresolved, recurrence, expect_violation } of load("evals/confidence-calibration.json").cases) {
    const lowered = claimConfidence(claim.claim_confidence, { counts: true, page: claim.provenance.access_tier === "search" ? "search" : "opened", source_class: claim.provenance.source_class, ...claim, ...claim.provenance }, { unresolved, sources: recurrence });
    equal("one claim, " + name, [lowered.typed === null || lowered.reason !== null, claimConfidenceViolation(claim, { unresolved, recurrence }) !== null], [expect_violation, expect_violation]);
  }
  equal("a claim that names its reason", claimConfidenceViolation({ claim_confidence: 0.9, affiliate_or_sponsored_flag: true }), "claim_confidence 0.9 is above 0.79: the page is paid");
  equal("the claims of a record", confidenceViolations(whole({ candidates: [{ product: "Quiet 5", claims: [{ url: "https://a.example/1", confidence: 0.9 }, { url: "https://b.example/1", confidence: null }] }] })).length, 1);
  equal("only a value that was lowered breaks the rule", confidenceViolations(whole({ failed: ["https://a.example/1"], candidates: [{ product: "Quiet 5", claims: [{ url: "https://a.example/1", confidence: 0 }, { url: "https://a.example/1", confidence: 0.5 }] }] })),
    ["Quiet 5: claim_confidence 0.5 is above 0: the page failed"]);
  equal("a tie of the grid is not changed", rankCandidates([{ n: 1 }, { n: 2 }]).map((one) => one.n), [1, 2]);
}

// --- Records that do not fit the schema -------------------------------------------------------------------------------------------------
const tried = (name, record) => {
  checks++;
  try {
    for (const view of [derive(record, { version: NEW }), null]) caveatFilter(record, view)("30 USD at ShopQ");
    // Each of these makes its own view, as for a run of 0.2.0. The first one calls the functions for the grid and the pick.
    for (const run of [decideOutcome, confidenceViolations, shortlistJoinViolations]) run(record);
  } catch (error) { failures.push(name + ": throws " + error.stack.split("\n").slice(0, 2).join(" ")); }
};
const ODD = [null, undefined, true, 5, NaN, Infinity, "text", "", "\ud83d(*[", [], [null], [[]], {}, { length: 1 }];
for (const odd of ODD) tried("the record is " + JSON.stringify(odd), odd);
/** Tries every record that comes from this one if one entry or field is gone, or has one of the odd values. */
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
changeEach(copy(FULL), "the full record", [null, 5, "text", [null], {}]);
changeEach(copy(MORE), "the record with levels", [null, 5, "text", [null], {}]);
for (const file of readdirSync(new URL("evals/golden/", root))) changeEach(load("evals/golden/" + file), file, []);

if (failures.length) throw new Error("derive: " + failures.length + " of " + checks + " checks failed\n  - " + failures.slice(0, Number(process.env.SHOWN ?? 40)).join("\n  - "));
console.log("OK — derive: " + checks + " checks passed.");
