// What is different between two records, the one of the first check and the one that is saved. No sentence stands here: lines.mjs
// makes one from each difference, also later from the checks file alone.
//
// A difference is { path, before, after }. "path" is a list. A step is the name of a field or, for an entry of a list, an object
// with the values by which it matches, as { product: "Birch Hush", maker: "Birch" }. For an entry that matches by its position
// the step is its number from 1. A text in a list has no step. If a side is missing, its key is left out, because null is a
// value of the record. If two entries of a list have equal values, each step also has "n", its number among them. For a new
// order "before" and "after" hold the steps of the list in both orders. There are four marks:
//   gift: true    the first or the last record is for another person, so no text of a limit prints
//   shop: true    a page in the difference stands on the site of a shop of this run
//   named: true   the words of a limit, a feature or a field in it name a shop of this run, its page or the amount of an offer
//   person: true  a text or an address in it holds the name of the person who gets the product
import { cleanText, nameKey } from "./clean.mjs";
import { isRecord, listOf, pageKey, siteOfPage, textOrNull } from "./identity.mjs";
import { isWording } from "./lines.mjs";
import { caveatFilter, shopTest } from "./offers.mjs";
import { recipientTest } from "./rules.mjs";

/** An address with its page as the key, so that two spellings of it match. */
const pageOf = (text) => pageKey(text) || nameKey(text);

/** The lists whose entries are objects: the values by which an entry matches, each with the function that makes its key. */
const MATCHED_BY = {
  candidates: { product: nameKey, maker: nameKey },
  "candidates.evidence": { url: pageOf, claim: nameKey },
  "candidates.filter_results": { kind: nameKey, rule: nameKey },
  shortlist: { product: nameKey },
  "shortlist.counterevidence": { kind: nameKey },
  "shortlist.fundamentals_card.fundamentals": { dimension: nameKey },
  runners_up: { product: nameKey, maker: nameKey },
  offers: { product: nameKey, merchant: nameKey },
  "framed_requirements.features": { name: nameKey },
};
const PAGE_LISTS = ["search_universe.sources_hit", "search_universe.sources_failed_or_blocked"];

/** The names of the fields in a path, joined by a point. */
const namesOf = (path) => path.filter((step) => typeof step === "string").join(".");
const own = (value, key) => (isRecord(value) && Object.hasOwn(value, key) ? value[key] : undefined);
/** One text for each value. The order of the fields does not count. */
const textOf = (value) => JSON.stringify(value, (_, inner) => (isRecord(inner) ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : 1))) : inner));

/** The values by which an entry matches. The address of a claim stands one level deeper. */
const matchOf = (entry, fields) => Object.fromEntries(Object.keys(fields)
  .map((field) => [field, own(entry, field) ?? (field === "url" ? own(own(entry, "provenance"), "url") : undefined)]).filter(([, value]) => value !== undefined));
const isRemoval = (entry) => own(entry, "kind") === "recall" || own(entry, "result") === "breaks";

// --- Lists --------------------------------------------------------------------------------------------------------------------------------

/**
 * Which entry of the first list is which one of the last. Among entries with an equal key the identical ones find each other
 * first, and the rest in their order. So a second copy is a difference, and a new order is not a change of both.
 * Gives { pairs: [[from, to]], numbers }: "from" is undefined for a new entry and "to" for a deleted one, and "numbers" holds n
 * for each entry of both lists that has one.
 */
function pairsOf(first, last, keyOf) {
  const groups = new Map();
  for (const [side, list] of [first, last].entries()) for (const [at, entry] of list.entries()) {
    const key = keyOf(entry);
    if (!groups.has(key)) groups.set(key, [[], []]);
    groups.get(key)[side].push(at);
  }
  const partner = new Map(), numbers = [new Map(), new Map()], sameKey = [];
  for (const [from, to] of groups.values()) {
    const waiting = new Map();
    for (const at of from) { const text = textOf(first[at]); if (!waiting.has(text)) waiting.set(text, []); waiting.get(text).push(at); }
    for (const at of to) { const same = waiting.get(textOf(last[at]))?.shift(); if (same !== undefined) partner.set(at, same); }
    const taken = new Set(to.map((at) => partner.get(at))), rest = from.filter((at) => !taken.has(at));
    for (const at of to) if (!partner.has(at) && rest.length) partner.set(at, rest.shift());
    if (Math.max(from.length, to.length) < 2) continue;
    let next = from.length;
    from.forEach((at, i) => numbers[0].set(at, i + 1));
    for (const at of to) numbers[1].set(at, partner.has(at) ? numbers[0].get(partner.get(at)) : ++next);
    sameKey.push(to.filter((at) => partner.has(at)).map((at) => [partner.get(at), at]));
  }
  const used = new Set(partner.values());
  return {
    pairs: [...last.keys()].map((at) => [partner.get(at), at]).concat([...first.keys()].filter((at) => !used.has(at)).map((at) => [at, undefined])), numbers, sameKey,
  };
}
const isMoved = (pairs) => pairs.some(([from], i) => i > 0 && from < pairs[i - 1][0]);

/**
 * The pairs whose new order counts, or none. Code can read the first entry of these five lists in another way than the others. Of
 * the findings only two about one feature have an order, and of the entries against a product only the ones that remove it.
 */
function newOrder(names, pairs, sameKey, first, last) {
  if (["candidates", "shortlist", "runners_up", "offers", "framed_requirements.features"].includes(names)) return isMoved(pairs) ? pairs : [];
  if (names === "shortlist.fundamentals_card.fundamentals") return sameKey.filter(isMoved).flat();
  const removes = { "candidates.filter_results": (one) => own(one, "result") === "breaks", "shortlist.counterevidence": (one) => ["recall", "dealbreaker"].includes(own(one, "kind")) }[names];
  const removing = removes ? pairs.filter(([from, to]) => removes(first[from]) && removes(last[to])) : [];
  return isMoved(removing) ? removing : [];
}

// --- Importance ---------------------------------------------------------------------------------------------------------------------------

/** The classes, the most important one first. A difference is in the first one that fits. Behind them come all others, and then the wording. */
const CLASSES = [
  (names) => /^framed_requirements\.(?:must_haves|dealbreakers|profile_filters)$|^candidates\.filter_results|^shortlist\.counterevidence/.test(names),
  (names) => /^triage(?:\.|$)(?!depth_reason$)/.test(names),
  (names) => /^framed_requirements\.(?:budget|country|region)/.test(names),
  (names) => /^(?:outcome$|reason_code$|pick(?:\.|$)|framed_requirements\.need$)/.test(names),
  (names) => ["candidates", "shortlist", "runners_up"].includes(names),
  (names) => /^candidates\.evidence(?:$|\.provenance\.(?:access_tier|source_class|owner)$|\.\w+_flag$)/.test(names),
  (names) => PAGE_LISTS.includes(names),
  (names) => /^framed_requirements\.features|^candidates\.evidence\.features$|^shortlist\.fundamentals_card\.fundamentals(?:\.|$)/.test(names),
  (names) => /^offers/.test(names),
  (names) => /^pick_basis|^triage\.depth_reason$/.test(names),
  (_, { before, after }) => typeof before === "number" && typeof after === "number" && after < before,
];
function classOf(change) {
  if (isWording(change.path)) return CLASSES.length + 1;
  const at = CLASSES.findIndex((fits) => fits(namesOf(change.path), change));
  return at < 0 ? CLASSES.length : at;
}

function inOrder(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return (a[i] ?? -1) - (b[i] ?? -1);
  return 0;
}

// --- The comparison -----------------------------------------------------------------------------------------------------------------------

/** The site of each address in a value. The words of a claim never print, so an address in them says nothing about the page of the claim. */
function sitesIn(value, found = []) {
  if (typeof value === "string") for (const word of value.split(/\s+/)) found.push(siteOfPage(word));
  else if (value !== null && typeof value === "object") for (const [key, inner] of Object.entries(value)) if (key !== "claim") sitesIn(inner, found);
  return found;
}
/** The texts of a difference that a sentence can show, but for the name of a product, which prints in each state. */
const wordsIn = (path, sides) => [...path.flatMap((step) => [own(step, "rule"), own(step, "dimension"), own(step, "name")]), ...sides].filter((one) => typeof one === "string");

/**
 * All differences of two records, the most important one first. Each field counts but "recorded", which only a save writes. Inside
 * one class the differences follow the last record. What was deleted comes after them, in the order of the first record.
 */
export function diffRecords(first, last) {
  const found = [];
  const isGift = [first, last].some((rec) => own(own(rec, "beneficiary"), "type") === "recipient");
  const shops = [first, last].map((rec) => shopTest(listOf(own(rec, "offers")).filter(isRecord)));
  const filters = [first, last].map((rec) => caveatFilter(rec, null)); // each one changes a text that names a shop or an amount
  const isPerson = [first, last].map((rec) => recipientTest({ type: own(own(rec, "beneficiary"), "type"), name: textOrNull(own(own(rec, "beneficiary"), "name")) }));

  /** "places" holds the position of each step, in the first record and in the last. "removed" is true inside of an entry that removed a product. */
  const add = (path, sides, places, removed) => {
    const change = { path, ...Object.fromEntries(Object.entries(sides).filter(([, value]) => value !== undefined)) };
    const isDeleted = sides.after === undefined, group = classOf(change);
    if (isGift) change.gift = true;
    if (sitesIn([path, sides.before, sides.after]).some((site) => shops.some((isShop) => isShop(site)))) change.shop = true;
    if (wordsIn(path, [sides.before, sides.after]).some((words) => filters.some((filter) => filter(words) !== cleanText(words)))) change.named = true;
    // The name of a product or its maker prints in each part of the report, so it is no secret here: "Rose Clock" for Rose.
    if (!["product", "maker"].includes(path.at(-1)) && [...wordsIn(path, [sides.before, sides.after]), ...path.flatMap((step) => own(step, "url") ?? [])]
      .some((text) => typeof text === "string" && isPerson.some((test) => test(text)))) change.person = true;
    found.push({ change, order: [group, group === 0 && removed ? 0 : 1, isDeleted ? 1 : 0, ...places[isDeleted ? 0 : 1]] });
  };

  const compare = (before, after, path, places, removed) => {
    if (textOf(before) === textOf(after)) return;
    // A field that is not there and holds something on the other side: each thing in it has its own difference.
    const isIn = (test) => (test(before) || before === undefined) && (test(after) || after === undefined);
    const isFull = [before, after].some((side) => side && typeof side === "object" && Object.keys(side).length > 0);
    const isBoth = before !== undefined && after !== undefined;
    if (isIn(Array.isArray) && (isBoth || isFull)) compareLists(before ?? [], after ?? [], path, places, removed);
    else if (isIn(isRecord) && (isBoth || isFull)) {
      const [old, now] = [before, after].map((side) => Object.keys(side ?? {}));
      for (const key of new Set([...now, ...old])) if (path.length || key !== "recorded")
        compare(own(before, key), own(after, key), [...path, key], [[...places[0], old.indexOf(key)], [...places[1], now.indexOf(key)]], removed);
    } else add(path, { before, after }, places, removed);
  };

  const compareLists = (before, after, path, places, removed) => {
    const names = namesOf(path), fields = own(MATCHED_BY, names), isText = !fields && [...before, ...after].every((one) => typeof one === "string");
    const byText = PAGE_LISTS.includes(names) ? pageOf : nameKey;
    const keyOf = isText ? byText : (entry) => textOf(isRecord(entry) ? Object.entries(matchOf(entry, fields)).map(([field, value]) => [field, typeof value === "string" ? fields[field](value) : value]) : [entry]);
    const { pairs, numbers, sameKey } = isText || fields ? pairsOf(before, after, keyOf)
      : { pairs: Array.from({ length: Math.max(before.length, after.length) }, (_, i) => [i < before.length ? i : undefined, i < after.length ? i : undefined]), numbers: [new Map(), new Map()], sameKey: [] };
    const stepOf = ([from, to]) => {
      if (!fields) return (to ?? from) + 1;
      const n = to === undefined ? numbers[0].get(from) : numbers[1].get(to);
      return { ...matchOf(to === undefined ? before[from] : after[to], fields), ...(n === undefined ? {} : { n }) };
    };
    const against = ["candidates.filter_results", "shortlist.counterevidence"].includes(names);
    for (const [from, to] of pairs) {
      const [old, now] = [before[from], after[to]], at = [[...places[0], from ?? -1], [...places[1], to ?? -1]];
      const isOld = removed || (against && isRemoval(old));
      if (isText) { if (old !== now) add(path, { before: old, after: now }, at, isOld); }
      else if (from === undefined || to === undefined) add([...path, stepOf([from, to])], { before: old, after: now }, at, isOld);
      else compare(old, now, [...path, stepOf([from, to])], at, isOld);
    }
    const both = pairs.filter(([from, to]) => from !== undefined && to !== undefined), moved = isText || !fields ? [] : newOrder(names, both, sameKey, before, after);
    if (moved.length) add(path, { before: [...moved].sort(([a], [b]) => a - b).map(stepOf), after: [...moved].sort(([, a], [, b]) => a - b).map(stepOf) }, places, false);
  };

  compare(first, last, [], [[], []], false);
  return found.sort((a, b) => inOrder(a.order, b.order)).map(({ change }) => change);
}
