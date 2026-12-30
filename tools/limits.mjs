// The hard limits of a run, the products that a limit or a recall removes, and the line about recalls.
//
// Discern does not test if anybody searched for a recall. A recall that is recorded removes the product. An entry that
// says "ok" about a recall proves nothing and changes nothing.
import { cleanText, fileText, nameKey, quoted } from "./clean.mjs";
import {
  canMean, isMakersPage, listOf, makersFit, pageKey, reachOf, removalsIn, removedProductOf, siteOfPage, textOrNull, typedText, withoutEndSigns,
} from "./identity.mjs";
import { AGENCY_HOSTS, RECALL_SITES } from "./sites.mjs";

export { isRecall } from "./identity.mjs";

/** How the state of a page is called in every text. */
export const PAGE_WORDS = {
  failed: "the page failed", opened: "opened", search: "seen only in a search result", unlisted: "not in the list of pages",
};

// --- Country of the buyer ---------------------------------------------------------------------------------------------------

const REGION_NAMES = new Intl.DisplayNames("en", { type: "region", fallback: "none" });
// Codes that have a name and are no country.
const NO_COUNTRY = new Set(["ZZ", "XA", "XB", "QO", "EZ", "UN", "EU"]);
const EU_MEMBERS = new Set((
  "AT BE BG CY CZ DE DK EE ES FI FR GR HR HU IE IT LT LU LV MT NL PL PT RO SE SI SK"
).split(" "));

/** The present code of a country, "GB" for "UK" and "DE" for "DD", or null. */
function countryCode(text) {
  const typed = text.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(typed) || !REGION_NAMES.of(typed)) return null;
  const code = new Intl.Locale("und-" + typed).region;
  return NO_COUNTRY.has(code) ? null : code;
}

const COUNTRY_BY_NAME = new Map(Object.entries({
  us: "US", usa: "US", "u.s.": "US", uk: "GB",
  // Usual names that Intl.DisplayNames does not give.
  "united states of america": "US", "czech republic": "CZ", turkey: "TR", "hong kong": "HK", myanmar: "MM", "ivory coast": "CI",
}));
const LETTERS = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
for (const code of LETTERS.flatMap((first) => LETTERS.map((second) => first + second)))
  if (countryCode(code) === code) COUNTRY_BY_NAME.set(nameKey(REGION_NAMES.of(code)), code);
// It is also a state of the US.
COUNTRY_BY_NAME.delete("georgia");

/**
 * The country that a field "country" gives, or else the last part of a region, or null. No other text of two letters is
 * read in a region, because "CA" can be California and "DE" can be Delaware.
 */
export function countryOf({ country, region }) {
  const typed = typedText(country).trim();
  return typed ? countryCode(typed) : COUNTRY_BY_NAME.get(nameKey(typedText(region).split(",").at(-1)).replace(/^the /, "")) ?? null;
}

/** The line that every report has, also if the agent wrote that it found no recall. */
export function recallLine(country) {
  const site = RECALL_SITES[EU_MEMBERS.has(country) ? "EU" : country]?.text ??
    "the site of the product safety agency of " + (country === null ? "your country" : REGION_NAMES.of(country)) + ".";
  return "Recall: Discern does not check this. Look yourself before you buy: " + site;
}

/** A note for the agent if the record does not name the country in its own field. */
export function countryNotes(framed, country) {
  if (country !== null && typedText(framed.country).trim()) return [];
  return [{
    id: "country",
    text: country === null ? "No country could be read." : "Country read from the region: " + country + ".",
    do: "Write the two-letter code in framed_requirements.country.",
  }];
}

// --- Limits -------------------------------------------------------------------------------------------------------------------

const LISTS = [["must_have", "must_haves"], ["dealbreaker", "dealbreakers"], ["profile_filter", "profile_filters"]];
const KIND_WORDS = { must_have: "must-have", dealbreaker: "dealbreaker", profile_filter: "profile limit" };

/** The text by which an entry finds its limit. A limit without words is no limit, so its key finds nothing. */
const limitKey = (kind, rule) => kind + "\n" + nameKey(rule);

/** The different limits of the run, by their key: must-haves, dealbreakers, limits of the profile. */
export function limitsOfRun(framed) {
  const limits = new Map();
  for (const [kind, list] of LISTS)
    for (const rule of listOf(framed[list]).map(typedText))
      if (nameKey(rule) && !limits.has(limitKey(kind, rule))) limits.set(limitKey(kind, rule), { kind, rule });
  return limits;
}

/** The answer to each limit of the run for one product. "entries" are its limit entries in the view. */
export function answersOf(entries, limits) {
  const keyed = entries.map((entry) => [limitKey(entry.kind, entry.rule), entry]);
  return [...limits].map(([key, { kind, rule }]) => {
    const own = keyed.filter(([other]) => other === key).map(([, entry]) => entry);
    const first = (word, page) => own.find((entry) => entry.result === word && (!page || entry.page === page));
    const breaks = first("breaks");
    const met = first("ok", "opened");
    const ok = first("ok");
    const entry = breaks ?? met ?? ok ?? first("unknown");
    const result = breaks ? "breaks" : met ? "met" : entry ? "not known" : "not recorded";
    const reason = result !== "not known" ? null : ok ? PAGE_WORDS[ok.page] : fileText(entry.detail).trim() || null;
    return { kind, rule, result, reason, url: entry?.url ?? null, page: entry?.page ?? null, access_tier: entry?.access_tier ?? null };
  });
}

/** Notes for the agent: an entry that is about no limit of the run. Nobody reads its answer. */
export function limitNotes(product, limits) {
  return product.filter_results
    .filter((entry) => !entry.recall && !limits.has(limitKey(entry.kind, entry.rule)))
    .map(({ rule, detail, kind }) => ({
      id: "limit",
      text: quoted(product.shown) + ", entry " + quoted([rule, detail].find((text) => nameKey(text)) ?? kind) + ": This entry fits no limit.",
      do: "Use the exact words of the limit.",
    }));
}

// --- Removed products ---------------------------------------------------------------------------------------------------------

const BETTER_PAGE =
  "look for a better page: a safety agency for a recall, the maker's specification for a limit. Change the entry only if " +
  "that page says otherwise. If no such page can be read, leave the entry.";

/**
 * The address that a removal names, or null, and if its page was opened. Words can stand behind it, and signs that do not
 * belong to it. An address with a user name before the host looks like the page of another site, so it names no page.
 */
function pageOf(typed, tier, pageState) {
  const word = fileText(typed).trim().split(/\s/, 1)[0];
  const address = withoutEndSigns(word);
  // fileText gives a space for a sign that draws a bar. The typed address goes on there: "https://a.example█@b.example".
  const text = cleanText(typed);
  const whole = withoutEndSigns(fileText(text.slice(text.indexOf(word)).split(/\s/, 1)[0]).trim());
  const hasUserName = () => new URL(whole).username + new URL(whole).password !== "";
  const isNamed = /^https?:\/\//i.test(address) && siteOfPage(address) !== null && siteOfPage(whole) === siteOfPage(address) && !hasUserName();
  // The list of pages can hold the address with the signs or without them. This is only for the removal: the state of the
  // page stays the same for each other entry.
  const states = [pageState(word, tier), pageState(address, tier)];
  return { address: isNamed ? address : null, opened: states.includes("opened") && !states.includes("failed") };
}

function isAgency(address) {
  const host = "." + new URL(address).hostname.replace(/\.$/, "");
  return AGENCY_HOSTS.some((agency) => host.endsWith("." + agency));
}

/**
 * Every product that is removed, one time each: the candidates in their order, then products that stand only in the
 * shortlist.
 *
 * "names" is the result of identify, "products" are the products of the view in the same order, with their claims and
 * limit entries. Gives { products, removed, notes, placesOf }: the products in the form of identify, and at the same places
 * the entries of the view. "placesOf" gives the places of the products that a reference can mean if it fits no candidate.
 */
export function removalsOf({ names, products, limits, pageState }) {
  const reasons = new Map([...names.products, ...names.others].map((product) => [product, []]));
  const holders = [];
  const add = (holder, about, found) => {
    for (const product of about) reasons.get(product).push(...found);
    if (found.some((one) => one.recall)) holders.push([holder, found.filter((one) => one.recall)]);
  };
  names.products.forEach((product, i) => add(product, [product], products[i].filter_results
    .filter((entry) => entry.result === "breaks")
    .map((entry) => ({ ...entry, limit: limits.get(limitKey(entry.kind, entry.rule)) ?? null, ...pageOf(entry.url, entry.access_tier, pageState) }))));
  for (const one of names.shortlist) {
    const found = removalsIn(one.entry)
      .map(({ recall, detail, source }) => ({ recall, rule: null, detail: textOrNull(detail), old: true, limit: null, ...pageOf(source, null, pageState) }));
    if (found.length) add(one, one.about.length ? one.about : [one.other], found);
  }
  // A recall can reach other products too. There it stands behind the entries of their own.
  const reaches = holders.map(([holder, recalls]) => {
    const reach = reachOf(names, holder);
    for (const product of reach.also) reasons.get(product).push(...recalls);
    return reach;
  });

  const makers = [...new Set(names.products.flatMap((product) => product.makers))];
  const claims = products.flatMap((product) => product.evidence);
  /**
   * Confirmed is a limit by an opened page of the product's own maker, or by one that belongs to no maker and nobody paid
   * for. Two makers that fit loosely are one maker here.
   */
  const isConfirmed = ({ address, opened }, product) => {
    if (address === null || !opened) return false;
    const ofPage = [...new Set([...makers, ...product.makers])].filter((maker) => isMakersPage(address, [maker]));
    if (ofPage.length)
      return product.makers.some((maker) => ofPage.some((one) => makersFit(maker, one))) && ofPage.every((one) => ofPage.every((other) => makersFit(one, other)));
    return claims.every((claim) => pageKey(withoutEndSigns(typedText(claim.url))) !== pageKey(address) || claim.kind === "independent");
  };

  const removed = [];
  const notes = [];
  const gone = [...reasons].filter(([, found]) => found.length);
  for (const [product, found] of gone) {
    const confirmed = (one) => (one.recall ? null : isConfirmed(one, product));
    const counts = found.find((one) => one.recall && one.address !== null) ?? found.find((one) => one.recall) ??
      found.find(confirmed) ?? found[0];
    const { recall, address } = counts;
    const limit = recall ? null : counts.limit;
    const isSure = confirmed(counts);
    // The words of an entry without a limit are free text. About the pick they could name a price or a shop that is withheld.
    const isPick = names.pick !== null && removedProductOf(names.pick, [product]) !== null;
    const words = isPick ? undefined : [counts.rule, counts.detail].find((text) => nameKey(text));
    const why = limit ? "Breaks the " + KIND_WORDS[limit.kind] + " " + quoted(limit.rule) + "."
      : words === undefined ? "Breaks a hard limit." : "Breaks a hard limit: " + quoted(words) + ".";
    const site = address === null ? null : siteOfPage(address);
    const start = recall ? "Removed for a recall: " + product.cited + "." : "Removed, not confirmed: " + product.cited + "." + (limit ? " Limit " + quoted(limit.rule) + "." : "");
    removed.push({
      key: product.key, shown: product.shown, cited: product.cited, recall,
      limit: limit && { kind: limit.kind, rule: limit.rule }, old_words: counts.old && !recall ? counts.detail ?? "" : null, address, site, confirmed: isSure,
      text: recall
        ? "Removed for a recall." + (address === null ? " No page was named." : " Page: " + address)
        : why + (address === null ? " No page named." : " Page: " + address) + (isSure ? "" : " Not confirmed."),
      line: recall
        ? start + (address === null ? " No page was named." : " Page: " + address + ". Compare the model.")
        : isSure ? "" : start + (address === null ? " No page named." : " Site: " + site + "."),
    });
    if (isSure || (recall && address !== null && isAgency(address))) continue;
    notes.push({
      id: "removal",
      text: quoted(product.shown) + (!recall
        ? " was removed for a limit. No opened page of its maker and no opened independent page confirms it."
        : " was removed for a recall. " + (address === null ? "No page was named." : "Its page is not on the site of a safety agency.")),
      do: BETTER_PAGE,
    });
  }
  const all = gone.map(([product]) => product);
  const placesOf = (mention) => canMean(mention, all, reaches).map((product) => all.indexOf(product));
  return { products: all, removed, notes, placesOf };
}
