// The computed view of a record: derive(rec, { version, switches }).
//
// Every rule and every output reads this one result. Nothing else works out one of these values from the record, and
// nobody writes into the view after it was made. Only the body of the report prints texts of the record that are no
// computed value (rationale, value text, caveats, search record).
//
// derive never throws on a record that fits the schema. On a record that does not fit, it works with the parts that
// are readable: an entry that is no object is left out, and a value of a wrong type counts as missing.
//
// THE SHAPE. One line for each field: name | type | note.
//   - Each field is there in each view, also if it is empty. tools/tests/identity.test.mjs compares this list with a view.
//   - "x[]" is a list. "a.b" is a field of an object. If an object can be null, its line says so.
//   - A text marked "typed" stands here as the agent wrote it. An output cleans it first. All other texts are clean.
//   - A "word" is one of a fixed list. Where the agent typed another text, the field is null. So no such text goes on from here.
//   - A product is named by its key ("p1"). An index is the place in the list of the record, from 0.
//
// --- the run ---
//   version | text | the version in use. "0.2.0" without a version, or with one that does not start with three numbers
//   old | true or false | the version is before 0.3.0, so a page that is not listed counts
//   switches.PAID_PAGES_COUNT | true or false | the switches in use. Read them only here
//   switches.WITHHOLD_WHEN_UNSAFE | true or false |
//   switches.LEVEL_STEPS | 6 or 3 |
//   need | typed text or null | the buyer's own words
//   beneficiary.type | word or null | self or recipient
//   beneficiary.name | typed text or null | only for the note about a recipient. No output prints it
//   outcome | word or null | RECOMMEND, RECOMMEND_WITH_CAVEATS or INSUFFICIENT_EVIDENCE
//   reason_code | word or null | NONE, INSUFFICIENT_ACCESS, NO_CONSENSUS, UNSAFE_BRAND_PROXY or THIN_EVIDENCE
//   safety_relevant | true, false or null | null: not stated
//   pick_basis | object or null | null if there is none, or if its kind is no word of the schema
//   pick_basis.kind | word | value, price, preference, availability or gift_returns
//   pick_basis.note | typed text or null |
//   features[] | list | the feature list as it was typed, also with equal names
//   features[].name | typed text |
//   features[].from | word or null | must_have, nice_to_have, profile or category
//   features[].enough_means | typed text or null |
//   search.queries[] | list of typed texts | for the note about a recipient
//   search.hit[] | list of typed texts | each one starts with an address
//   search.failed[] | list of typed texts |
//   notes[] | list | notes for the agent. evaluate adds its own and puts all of them into their order
//   notes[].id | text | from the sources: sources, maker-name. From the limits and names: removal, limit, similar-name, country
//   notes[].text | text |
//   notes[].do | text |
//   limits[] | list | the different limits of the run, one time each: must-haves, dealbreakers, profile limits
//   limits[].kind | word | must_have, dealbreaker or profile_filter
//   limits[].rule | typed text |
//   order[] | list of keys | the eligible products, best first
//   finalists[] | list of keys | the pick, or all tied products, or none
//   tie[] | list of keys | the products that share the first place. Empty if there is no tie
//   depth.typed | word or null | light, standard or deep
//   depth.table | word | what the signals say
//   depth.steps_less | number or null | 0, 1 or 2 steps less than the table. 0 also for more depth
//   depth.reason | typed text or null | null if it holds no letter and no digit
//   confidence.shown | number or null | the overall confidence
//   confidence.typed | number or null |
//   confidence.reason | text or null | null if the value was not lowered
//   country | text or null | two-letter code. null: not recorded
//   recall_line | text or null | the whole line, from "Recall:" on
//   removed[] | list | one entry for each removed product, in the order of the candidates. Products of the shortlist only come last
//   removed[].key | key or null | null: the entry fits no candidate, so the product is not in products[]
//   removed[].shown | text |
//   removed[].cited | text |
//   removed[].recall | true or false |
//   removed[].limit | object or null | null for a recall and for an entry that fits no limit
//   removed[].limit.kind | word | as in limits[]
//   removed[].limit.rule | typed text | the words of the broken limit
//   removed[].old_words | text or null | the words of the entry of counterevidence that counts. null for a recall and for an entry of filter_results
//   removed[].address | text or null | null if no page was named
//   removed[].site | text or null |
//   removed[].confirmed | true, false or null | null for a recall
//   removed[].text | text | for lists
//   removed[].line | text | for the facts near the top. Empty for a confirmed limit: only the list names it
//   similar_names[] | list of texts | one line for each removed product with a name like the pick
//   budget.max | number or null | null: no maximum
//   budget.currency | text or null | the code in use for the limit. null: it cannot be read
//   budget.text | text or null | "350 USD". null without a maximum
//   budget.line | text or null | "Your limit has no currency. It was read as USD."
//   price_limit[] | list | one entry for each finalist if there is a maximum
//   price_limit[].key | key |
//   price_limit[].result | text | over, not over or not tested
//   price_limit[].text | text or null | the sentences for the buyer, only if it was not tested
//   levels | object | the result of levelsOf(view), see levels.mjs. It changes no other value
//
// --- which product a name means ---
//   copies[] | list | products that stand more than one time in one list
//   copies[].key | key or null | null: the entries of the shortlist point to no candidate. Their names stand in references.shortlist[]
//   copies[].list | text | candidates or shortlist
//   copies[].places[] | list of texts | "candidates[0]", "candidates[2]"
//   references.pick | object or null | null: the record has no pick. Its fields are those of runners_up[]
//   references.runners_up[] | list |
//   references.runners_up[].place | text | "pick", "runners_up[0]"
//   references.runners_up[].index | number or null | null for the pick
//   references.runners_up[].state | text | resolved, not resolved or in conflict
//   references.runners_up[].key | key or null | null if the state is not "resolved"
//   references.runners_up[].shown | text | of the product, or made from the typed name and maker
//   references.runners_up[].full | text |
//   references.runners_up[].cited | text |
//   references.runners_up[].named | true or false | false: it has no product name of its own
//   references.runners_up[].has_id | true or false | true: it has a GTIN, UPC, EAN or model number that can name a product
//   references.runners_up[].removed | number or null | place in removed[] if it counts as removed, also by its name only
//   references.runners_up[].can_mean[] | list of numbers | places in removed[] of the products that it can mean, if it fits no candidate
//   references.shortlist[] | list |
//   references.shortlist[].place | text |
//   references.shortlist[].index | number |
//   references.shortlist[].state | text |
//   references.shortlist[].key | key or null |
//   references.shortlist[].shown | text | the entries with a removal of one product that is no candidate have the same text. An entry without a removal has its own typed name
//   references.shortlist[].full | text |
//   references.shortlist[].cited | text |
//   references.shortlist[].named | true or false |
//   references.shortlist[].has_id | true or false |
//   references.shortlist[].about[] | list of keys | the products that a removal in this entry is about. Empty: a product of its own
//   references.shortlist[].can_mean[] | list of numbers | as for runners_up[]. Two entries of one product have the same list
//   references.offers[] | list |
//   references.offers[].place | text |
//   references.offers[].index | number |
//   references.offers[].state | text |
//   references.offers[].key | key or null |
//   references.offers[].shown | text |
//   references.offers[].full | text |
//   references.offers[].cited | text |
//   references.offers[].named | true or false |
//   references.offers[].has_id | true or false |
//   references.offers[].can_mean[] | list of numbers | as for runners_up[]
//   references.offers[].url | typed text or null | null: the offer names no page
//   references.offers[].page | word | for an offer only "failed" matters
//   references.offers[].site | text or null |
//   references.offers[].text | text or null | the amount: "198 USD", "398 dollars", "398 (currency not stated)"
//
// --- each product ---
//   products[] | list | the candidates after the copies were joined, in the order of the first copy
//   products[].key | key | p1, p2, ...
//   products[].name | text | the first name of its copies that a person can see, before a maker or a number was added. Empty if there is none
//   products[].shown | text | different for each product
//   products[].maker | text | the first maker of its copies
//   products[].full | text | for a heading
//   products[].cited | text | the name in quotation marks, and the maker. Different for each product, also if the name is cut
//   products[].id_unresolved | true or false | typed for every copy. It limits only the confidence
//   products[].id_unresolved_reason | typed text or null |
//   products[].candidates[] | list of numbers | index of each copy
//   products[].shortlist[] | list of numbers | index of each shortlist entry that points to it. Empty: not in the shortlist
//   products[].feature_entries[] | list | the entries of its shortlist cards, in the order of the shortlist, also with equal names
//   products[].feature_entries[].feature | typed text |
//   products[].feature_entries[].level | 0 to 5 or null | the typed level
//   products[].feature_entries[].unknown_reason | word or null | not_found, blocked, conflict or not_checked
//   products[].feature_entries[].finding | typed text or null |
//   products[].filter_results[] | list | each entry as it was typed, with the state of its page
//   products[].filter_results[].candidate | number | index of the copy
//   products[].filter_results[].n | number | number of the entry in its candidate, from 1
//   products[].filter_results[].kind | word or null | recall, must_have, dealbreaker or profile_filter
//   products[].filter_results[].rule | typed text or null |
//   products[].filter_results[].result | word or null | ok, breaks or unknown
//   products[].filter_results[].detail | typed text or null |
//   products[].filter_results[].url | typed text or null | null: the entry names no page
//   products[].filter_results[].page | word | as in evidence[]
//   products[].filter_results[].access_tier | word or null | search, fetch, browser or api
//   products[].filter_results[].recall | true, false or null | it is read as a recall, whatever its kind is
//   products[].counterevidence | list or null | from its shortlist entries. null: nobody recorded a look
//   products[].counterevidence[].kind | word or null | recall, defect, dissent, reliability, dealbreaker or other
//   products[].counterevidence[].detail | typed text or null |
//   products[].counterevidence[].source | typed text or null |
//   products[].evidence[] | list | the claims of all copies
//   products[].evidence[].candidate | number | index of the copy
//   products[].evidence[].n | number | number of the claim in its candidate, from 1
//   products[].evidence[].claim | typed text or null |
//   products[].evidence[].page | word | failed, opened, search or unlisted. "search" also for a page that is in no list, if a run of 0.2.0 saw it only in a search
//   products[].evidence[].counts | true or false |
//   products[].evidence[].kind | word or null | maker, paid or independent, the same for each claim that cites the page. null if it does not count
//   products[].evidence[].group | number or null | the same number: one source. null if it does not count
//   products[].evidence[].url | typed text or null |
//   products[].evidence[].site | text or null | null if the address is not http or https
//   products[].evidence[].date | text or null | 2026, 2026-08 or 2026-08-02
//   products[].evidence[].source_class | word or null | a source class of the schema
//   products[].evidence[].access_tier | word or null | search, fetch, browser or api
//   products[].evidence[].independence_flag | true, false or null |
//   products[].evidence[].affiliate_or_sponsored_flag | true, false or null | also true on a page of the maker, and if another claim of the record calls the page paid
//   products[].evidence[].features[] | list of typed texts |
//   products[].evidence[].shop | true or false | its site belongs to a shop that sells a finalist
//   products[].evidence[].confidence.shown | number or null | null: not stated, so it counts as 0
//   products[].evidence[].confidence.typed | number or null | null: not stated
//   products[].evidence[].confidence.reason | text or null | null if the value was not lowered. A page that does not count always has one
//   products[].sources.shown | number | the count that people see. The order uses it
//   products[].sources.opened | number | never above shown
//   products[].sources.stated | number | the typed number of the first copy. 0 if there is none
//   products[].sources.paid | number | groups
//   products[].sources.maker | number | groups with a page, an owner or a class of its own maker
//   products[].sources.other_maker | number | groups with a page of the maker of another product, and with nothing of its own maker
//   products[].sources.sites[] | list | at most as many as shown
//   products[].sources.sites[].site | text |
//   products[].sources.sites[].shop | true or false |
//   products[].newest_page | text or null | a date as in evidence[]
//   products[].score | number or null | of the first shortlist entry
//   products[].eligible | true or false |
//   products[].removed | true or false |
//   products[].limits[] | list | one entry for each entry of the run's limits[], in that order
//   products[].limits[].kind | word |
//   products[].limits[].rule | typed text |
//   products[].limits[].result | text | breaks, met, not known or not recorded
//   products[].limits[].reason | text or null | why it is not known
//   products[].limits[].url | typed text or null |
//   products[].limits[].page | word or null |
//   products[].limits[].access_tier | word or null |
//   products[].price | object or null | null: no good price. An offer of another variant gives none
//   products[].price.amount | number |
//   products[].price.currency | text |
//   products[].price.text | text | "198 USD"
//   products[].price.shop | typed text |
//   products[].price.verify | true or false | "(verify at checkout)" stands behind the price
//
// --- not here ---
//   The version, the revision mark and the counts of helper returns of a saved run stand in its "recorded" block. The
//   caller reads them there and passes them on, because the record never decides them for a draft.
import { cleanText, quoted } from "./clean.mjs";
import { rankCandidates } from "./grid.mjs";
import {
  copiesOf, identify, isRecord, listOf, makersPagesOf, notCandidates, pagesOf, paidPagesOf, referenceView, removedProductOf, similarNames, siteOfPage,
  sourcesOf, textOrNull, wordOf, WORDS,
} from "./identity.mjs";
import { levelsOf } from "./levels.mjs";
import { answersOf, countryNotes, countryOf, isRecall, limitNotes, limitsOfRun, PAGE_WORDS, recallLine, removalsOf } from "./limits.mjs";
import { countsForShops, pricesOf, shopTest } from "./offers.mjs";
import { LEVEL_STEPS, PAID_PAGES_COUNT, WITHHOLD_WHEN_UNSAFE } from "./sites.mjs";

const field = (value, name) => (isRecord(value) ? value[name] : undefined);
const texts = (value) => listOf(value).filter((one) => typeof one === "string");

/** The version in use, and if it is one from before 0.3.0. */
function versionInUse(version) {
  const parts = typeof version === "string" ? version.match(/^(\d+)\.(\d+)\.(\d+)/) : null;
  if (!parts) return { version: "0.2.0", old: true };
  return { version, old: Number(parts[1]) === 0 && Number(parts[2]) < 3 };
}

const DEPTHS = ["light", "standard", "deep"];

/** The research depth: what was typed, and what the table in docs/triage.md says. A signal that is missing has its middle value. */
function depthOf(triage) {
  const { stakes, commoditization, reversibility, safety_relevant: safety } = triage;
  const isCommodity = commoditization === "commodity";
  const table = isCommodity && stakes === "low" && reversibility === "easy" && safety !== true ? "light"
    : !isCommodity && (stakes === "high" || reversibility === "hard") ? "deep" : "standard";
  const typed = DEPTHS.includes(triage.depth) ? triage.depth : null;
  const reason = textOrNull(triage.depth_reason);
  return {
    typed, table, steps_less: typed && Math.max(0, DEPTHS.indexOf(table) - DEPTHS.indexOf(typed)),
    reason: /[\p{L}\p{N}]/u.test(cleanText(reason)) ? reason : null,
  };
}

// --- Confidence -------------------------------------------------------------------------------------------------------------

// A value above this one needs a good basis. It is the highest one that is still called moderate.
const MODERATE = 0.79;
// A teardown and the maker's own specification are enough by themselves for a high value.
const FIRST_HAND = new Set(["independent_teardown", "manufacturer_spec", "spec_teardown_manufacturer"]);
const share = (value) => (typeof value === "number" && value >= 0 && value <= 1 ? value : null);
const lowered = (typed, limit, reason) => (typed > limit ? { shown: limit, typed, reason } : { shown: typed, typed, reason: null });

/**
 * The confidence of one claim that people see. "claim" has the fields of evidence[], "sources" is the number of sources
 * of its product. The first reason that lowers the value is named. A page that does not count always is a reason.
 */
export function claimConfidence(value, claim, { unresolved = false, sources = 0 } = {}) {
  const typed = share(value);
  if (!claim.counts) return { shown: 0, typed, reason: PAGE_WORDS[claim.page] };
  if (typed === null) return { shown: null, typed, reason: null };
  const isEnough = sources >= 2 || FIRST_HAND.has(claim.source_class) || claim.access_tier === "api";
  const reason = claim.affiliate_or_sponsored_flag === true ? "the page is paid"
    : claim.independence_flag === false ? "the source is not independent"
      : unresolved ? "the product number is not confirmed"
        : claim.page === "search" ? "the page was seen only in a search result"
          : isEnough ? null
            : sources === 1 ? "only one source supports it" : "no source supports it";
  return lowered(typed, reason === null ? 1 : MODERATE, reason);
}

/** The overall confidence is never above the best claim about the pick. In a tie the weakest product counts. */
function overallConfidence(value, finalists, isPickOpen) {
  const typed = share(value);
  if (typed === null) return { shown: null, typed, reason: null };
  if (isPickOpen) return lowered(typed, 0, "the pick has no claim");
  if (!finalists.length) return lowered(typed, MODERATE, "there is no pick");
  const best = finalists.map(({ evidence }) => Math.max(0, ...evidence.map((claim) => claim.confidence.shown ?? 0)));
  const limit = Math.min(...best);
  const { shown, evidence } = finalists[best.indexOf(limit)];
  const name = finalists.length > 1 ? quoted(shown) : "the pick";
  return lowered(typed, limit, evidence.length ? "no claim about " + name + " shows more" : name + " has no claim");
}

// --- Order --------------------------------------------------------------------------------------------------------------------

/**
 * The eligible products, best first, and those that share the first place. A light run needs no shortlist: without one,
 * each product that was not removed is eligible.
 */
function orderOf(products, shortlist, isLight) {
  const places = shortlist.map((one) => one.product?.key);
  const inUse = shortlist.length || !isLight
    ? products.filter((one) => one.shortlist.length).sort((a, b) => places.indexOf(a.key) - places.indexOf(b.key))
    : products;
  const order = rankCandidates(inUse.filter((one) => !one.removed)
    .map((one) => ({ key: one.key, fundamentals_score: one.score, recurrence_over_clusters: one.sources.shown })));
  const [first] = order;
  const tie = order.filter((one) => one.fundamentals_score !== null && one.fundamentals_score === first.fundamentals_score &&
    one.recurrence_over_clusters === first.recurrence_over_clusters);
  return { order: order.map((one) => one.key), tie: tie.length > 1 ? tie.map((one) => one.key) : [] };
}

/** A limit entry of a candidate, with the state of its page. */
function filterResult(entry, candidate, i, pageState) {
  const typed = {
    kind: wordOf(entry.kind, WORDS.limit), rule: textOrNull(entry.rule), result: wordOf(entry.result, WORDS.result), detail: textOrNull(entry.detail),
  };
  return {
    candidate, n: i + 1, ...typed, url: textOrNull(entry.source_url), page: pageState(entry.source_url),
    access_tier: wordOf(entry.access_tier, WORDS.access_tier), recall: isRecall(typed),
  };
}

const featureEntry = (entry) => ({
  feature: textOrNull(entry.dimension) ?? "",
  level: Number.isInteger(entry.level) && entry.level >= 0 && entry.level <= 5 ? entry.level : null,
  unknown_reason: wordOf(entry.unknown_reason, WORDS.unknown_reason),
  finding: textOrNull(entry.finding),
});

const counterevidence = (entry) => ({
  kind: wordOf(entry.kind, WORDS.counterevidence), detail: textOrNull(entry.detail), source: textOrNull(entry.source),
});

/** One product of the view. "found" holds its claims and its sources. What needs the other products is filled in later. */
function productView(product, found, shortlist, pageState, limits) {
  const ids = product.copies.map(({ entry }) => entry.durable_ids);
  const entries = shortlist.filter((one) => one.product === product);
  const looks = entries.map((one) => one.entry.counterevidence).filter(Array.isArray);
  const unresolved = ids.every((one) => field(one, "unresolved") === true);
  const filterResults = product.copies.flatMap(({ entry, index }) =>
    listOf(entry.filter_results).flatMap((one, i) => (isRecord(one) ? [filterResult(one, index, i, pageState)] : [])));
  const typedValue = ({ candidate, n }) => product.copies.find((copy) => copy.index === candidate).entry.evidence[n - 1].claim_confidence;
  return {
    key: product.key, name: product.name, shown: product.shown, maker: product.maker, full: product.full, cited: product.cited,
    id_unresolved: unresolved,
    id_unresolved_reason: unresolved ? textOrNull(ids.map((one) => one.unresolved_reason).find(textOrNull)) : null,
    candidates: product.copies.map((copy) => copy.index),
    shortlist: entries.map((one) => one.index),
    feature_entries: entries.flatMap((one) => listOf(field(one.entry.fundamentals_card, "fundamentals")).filter(isRecord).map(featureEntry)),
    filter_results: filterResults,
    counterevidence: looks.length ? looks.flat().filter(isRecord).map(counterevidence) : null,
    evidence: found.evidence.map((claim) => ({ ...claim, shop: false, confidence: claimConfidence(typedValue(claim), claim, { unresolved, sources: found.sources.shown }) })),
    sources: { ...found.sources, sites: found.sources.sites.map((one) => ({ ...one, shop: false })) },
    newest_page: found.newest_page,
    score: entries.length ? share(field(entries[0].entry.fundamentals_card, "fundamentals_score")) : null,
    eligible: false, removed: false, limits: answersOf(filterResults, limits), price: null,
  };
}

/**
 * The view of a record. "switches" is for tests: a switch that is not named has the value of sites.mjs.
 */
export function derive(rec, { version, switches } = {}) {
  const record = isRecord(rec) ? rec : {};
  const inUse = versionInUse(version);
  const { framed_requirements: framed, triage, beneficiary, search_universe: universe, pick_basis: basis } = record;
  const switchesInUse = {
    PAID_PAGES_COUNT: switches?.PAID_PAGES_COUNT ?? PAID_PAGES_COUNT,
    WITHHOLD_WHEN_UNSAFE: switches?.WITHHOLD_WHEN_UNSAFE ?? WITHHOLD_WHEN_UNSAFE,
    LEVEL_STEPS: switches?.LEVEL_STEPS ?? LEVEL_STEPS,
  };

  const names = identify(record);
  const pageState = pagesOf(record, inUse.old);
  const paidPages = paidPagesOf(record);
  const makersPages = makersPagesOf(names.products);
  const found = names.products.map((product) =>
    sourcesOf(product, { pageState, paidPages, makersPages, old: inUse.old, paidPagesCount: switchesInUse.PAID_PAGES_COUNT }));
  const requirements = isRecord(framed) ? framed : {};
  const limits = limitsOfRun(requirements);
  const country = countryOf(requirements);
  const products = names.products.map((product, i) => productView(product, found[i], names.shortlist, pageState, limits));
  const safety = field(triage, "safety_relevant");
  const depth = depthOf(isRecord(triage) ? triage : {});

  const removals = removalsOf({ names, products, limits, pageState });
  const canMean = (reference) => (reference.product ? [] : removals.placesOf(reference));
  // Two entries of the shortlist can be one product with two spellings. Only one of them has to name the removal.
  const ofEntries = new Map(notCandidates(names.shortlist).flatMap((copies) => {
    const places = [...new Set(copies.flatMap(canMean))].sort((a, b) => a - b);
    return copies.map((copy) => [copy, places]);
  }));
  const chosen = (reference) => {
    const place = removals.products.indexOf(removedProductOf(reference, removals.products));
    return { ...referenceView(reference), removed: place === -1 ? null : place, can_mean: canMean(reference) };
  };
  const similar = similarNames(names.pick, removals.products.map((product, i) => ({ product, recall: removals.removed[i].recall })));
  for (const product of products) product.removed = removals.removed.some((one) => one.key === product.key);

  const { order, tie } = orderOf(products, names.shortlist, depth.typed === "light");
  // A pick is the finalist whatever the outcome says, also if it was removed. A tie counts only if the agent recommends it.
  const isRecommended = record.outcome === "RECOMMEND" || record.outcome === "RECOMMEND_WITH_CAVEATS";
  const finalists = names.pick ? (names.pick.product ? [names.pick.product.key] : []) : isRecommended ? tie : [];
  const finalistsOf = (list) => finalists.map((key) => list.find((product) => product.key === key));
  const amounts = pricesOf({
    offers: names.offers, pick: names.pick, finalists: finalistsOf(names.products), framed: requirements, country, pageState,
  });
  const isShop = shopTest(names.offers.filter((one) => countsForShops(one.product && one.product.key, finalists)).map((one) => one.entry));
  products.forEach((product, i) => {
    product.eligible = order.includes(product.key);
    product.price = amounts.prices.get(names.products[i]) ?? null;
    for (const one of [...product.evidence, ...product.sources.sites]) one.shop = isShop(one.site);
  });

  const view = {
    version: inUse.version,
    old: inUse.old,
    switches: switchesInUse,
    need: textOrNull(field(framed, "need")),
    beneficiary: { type: wordOf(field(beneficiary, "type"), WORDS.beneficiary), name: textOrNull(field(beneficiary, "name")) },
    outcome: wordOf(record.outcome, WORDS.outcome),
    reason_code: wordOf(record.reason_code, WORDS.reason_code),
    safety_relevant: typeof safety === "boolean" ? safety : null,
    pick_basis: wordOf(field(basis, "kind"), WORDS.pick_basis) && { kind: basis.kind, note: textOrNull(basis.note) },
    features: listOf(field(framed, "features")).filter((one) => isRecord(one) && textOrNull(one.name)).map((one) => ({
      name: textOrNull(one.name), from: wordOf(one.from, WORDS.from), enough_means: textOrNull(one.enough_means),
    })),
    search: {
      queries: texts(field(universe, "queries_run")),
      hit: texts(field(universe, "sources_hit")),
      failed: texts(field(universe, "sources_failed_or_blocked")),
    },
    notes: [
      ...found.flatMap((one) => one.notes), ...removals.notes, ...products.flatMap((product) => limitNotes(product, limits)),
      ...similar.map((one) => one.note), ...countryNotes(requirements, country),
    ],
    limits: [...limits.values()], order, finalists, tie, depth,
    confidence: overallConfidence(record.confidence_overall, finalistsOf(products), names.pick !== null && !names.pick.product),
    country, recall_line: recallLine(country),
    removed: removals.removed, similar_names: similar.map((one) => one.line),
    budget: amounts.budget, price_limit: amounts.price_limit,
    levels: null,
    copies: copiesOf(names),
    references: {
      pick: names.pick && chosen(names.pick),
      runners_up: names.runners_up.map(chosen),
      shortlist: names.shortlist.map((one) => ({ ...referenceView(one), about: one.about.map((product) => product.key), can_mean: ofEntries.get(one) ?? [] })),
      offers: names.offers.map((one, i) => ({
        ...referenceView(one), can_mean: canMean(one), url: textOrNull(one.entry.url), page: pageState(one.entry.url), site: siteOfPage(one.entry.url),
        text: amounts.offerTexts[i],
      })),
    },
    products,
  };
  return { ...view, levels: levelsOf(view) };
}
