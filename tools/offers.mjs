// Offers: which currency an amount has, which offer is good enough for a price, the price limit of the buyer, the shops
// that sell a finalist, and the caveats of a report that withholds price and shops.
import { cleanText, fileText, foldCase, hostKeys, OTHER, quoted } from "./clean.mjs";
import { isRecord, listOf, pageKey, siteOfPage, typedText, withoutEndSigns } from "./identity.mjs";
import { countryOf } from "./limits.mjs";

const HIGH_BAND = 0.8; // docs/definitions.md §6: confidence >= 0.80 is the "high" band.
const KNOWN_TIERS = new Set(["search", "fetch", "browser", "api"]); // schema offer.provenance_tier enum.
const GOOD_CONFIDENCE = 0.5;

/** Authoritative = a merchant/aggregator "api" tier. Every other tier is scraped / non-authoritative. */
export function isScrapedTier(tier) {
  return tier !== "api";
}

/**
 * Returns a violation string when a single offer's confidence/provenance is miscalibrated, else null
 * (docs/definitions.md §7). The OFFER analog of decision.mjs::claimConfidenceViolation:
 *   - offer_confidence missing / non-numeric / out of [0,1];
 *   - a scraped (non-api) price not marked verify_at_checkout;
 *   - a scraped price claiming the high (>=0.80) band — a scraped point-in-time price can't be near-certain.
 * Authoritative (api) offers may omit verify_at_checkout and may sit in the high band.
 */
export function offerConfidenceViolation(offer) {
  const c = offer?.offer_confidence;
  if (typeof c !== "number" || Number.isNaN(c)) return "missing or non-numeric offer_confidence";
  if (c < 0 || c > 1) return `offer_confidence ${c} out of range [0,1]`;
  if (!KNOWN_TIERS.has(offer.provenance_tier)) // unknown provenance can't be trusted (fail-closed).
    return `unknown or missing provenance_tier "${offer.provenance_tier}"`;
  const scraped = isScrapedTier(offer.provenance_tier); // any non-api tier is scraped.
  if (scraped && offer.verify_at_checkout !== true)
    return `scraped (${offer.provenance_tier ?? "unknown"}) price must be marked verify_at_checkout`;
  if (scraped && c >= HIGH_BAND)
    return `scraped (${offer.provenance_tier ?? "unknown"}) price cannot reach the high confidence band, got ${c}`;
  return null;
}

// --- Amounts and currencies -----------------------------------------------------------------------------------------------------

const SIGNS = new Map(Object.entries({
  "€": "EUR", "£": "GBP", US$: "USD", C$: "CAD", CA$: "CAD", A$: "AUD", AU$: "AUD", NZ$: "NZD",
}));
const DOLLARS = new Map(Object.entries({ US: "USD", CA: "CAD", AU: "AUD", NZ: "NZD" }));
const ownText = (value) => fileText(typedText(value)).trim();

/**
 * The code of a typed currency, or null. "$" alone is the dollar of the region of the offer or, if the offer names no
 * region, of the buyer's country. Many countries have a dollar, so any other place makes it unreadable.
 */
export function currencyOf(typed, { region, country } = {}) {
  const text = ownText(typed).toUpperCase();
  if (SIGNS.has(text)) return SIGNS.get(text);
  if (text !== "$") return /^[A-Z]{3}$/.test(text) ? text : null;
  const place = ownText(region).toUpperCase();
  if (!place) return DOLLARS.get(country) ?? null;
  return DOLLARS.get(/^(?:AU|NZ)$/.test(place) ? place : countryOf({ region: place })) ?? null;
}

/** "198 USD", "1,099.50 EUR", "398 dollars" or "398 (currency not stated)". */
export function amountText(amount, code, typed) {
  const digits = Number.isInteger(amount) ? 0 : 2;
  const number = amount.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return number + " " + (code ?? (ownText(typed) || "(currency not stated)"));
}

const listed = (words) => (words.length < 2 ? words.join("") : words.slice(0, -1).join(", ") + " and " + words.at(-1));

/** The numbers of a variant, each in one written form: "1,000 ml" has 1000, and "1,5 l" has 1.5. */
const numbersOf = (variant) =>
  (variant.match(/\p{Nd}+(?:[.,]\p{Nd}+)*/gu) ?? []).map((one) => one.replace(/,(?=\p{Nd}{3}(?!\p{Nd}))/gu, "").replace(/,/g, "."));

/** Two variants are different if both have a number and neither one has all numbers of the other: "512 GB" and "128 GB". */
function isOtherVariant(one, other) {
  const [a, b] = [numbersOf(one), numbersOf(other)];
  return !a.every((number) => b.includes(number)) && !b.every((number) => a.includes(number));
}

/**
 * The amounts of a record. "offers" and "pick" are those of identify, "finalists" are products of identify. Gives the text
 * of each offer, the price of each product (a Map), the limit of the buyer, and the result for each finalist.
 */
export function pricesOf({ offers, pick, finalists, framed, country, pageState }) {
  // The variant that the price is for: that of the pick, or else that of the first copy, if it has a number.
  const variantOf = (product) =>
    [...(pick?.product === product ? [pick] : []), ...product.copies].map((one) => one.variant).find((one) => /\p{Nd}/u.test(one)) ?? "";
  const read = offers.map(({ product, entry, variant }) => ({
    product, entry, code: currencyOf(entry.currency, { region: entry.region, country }),
    isGood: product !== null && Number.isFinite(entry.price) && entry.price > 0 && pageState(entry.url) !== "failed" &&
      offerConfidenceViolation(entry) === null && entry.offer_confidence >= GOOD_CONFIDENCE &&
      !isOtherVariant(variantOf(product), variant),
  }));
  const goodOf = (product) => read.filter((one) => one.isGood && one.code !== null && one.product === product);
  const codesOf = (products) => [...new Set(products.flatMap(goodOf).map((one) => one.code))].sort();

  const typed = isRecord(framed.budget) ? framed.budget : {};
  const max = Number.isFinite(typed.max) ? typed.max : null;
  const isStated = ownText(typed.currency) !== "";
  const codes = codesOf(finalists);
  const isGuessed = max !== null && !isStated && codes.length === 1;
  const currency = isGuessed ? codes[0] : currencyOf(typed.currency, { country });

  const prices = new Map();
  for (const product of new Set(read.map((one) => one.product))) {
    const good = goodOf(product);
    const inUse = good.filter((one) => one.code === (currency ?? good[0].code));
    if (!inUse.length) continue;
    const { entry, code } = inUse.reduce((best, one) => (one.entry.price < best.entry.price ? one : best));
    prices.set(product, {
      amount: entry.price, currency: code, text: amountText(entry.price, code), shop: typedText(entry.merchant),
      verify: entry.verify_at_checkout === true || isScrapedTier(entry.provenance_tier),
    });
  }

  const budget = {
    max, currency, text: max === null ? null : amountText(max, currency, typed.currency),
    line: isGuessed ? "Your limit has no currency. It was read as " + currency + "." : null,
  };
  const price_limit = max === null ? [] : finalists.map((product) => {
    const price = prices.get(product);
    if (currency !== null && price) return { key: product.key, result: price.amount > max ? "over" : "not over", text: null };
    const name = finalists.length > 1 ? quoted(product.shown) : "the pick";
    const why = currency === null && (isStated || codes.length > 1) ? "The currency of your limit could not be read."
      : !goodOf(product).length ? "No good price of " + name + " was found."
        : "The prices of " + name + " are in " + listed(codesOf([product])) + ".";
    return { key: product.key, result: "not tested", text: "Your limit of " + budget.text + " was not tested. " + why };
  });
  const offerTexts = read.map(({ entry, code }) => (Number.isFinite(entry.price) ? amountText(entry.price, code, entry.currency) : null));
  return { offerTexts, prices, budget, price_limit };
}

// --- Shops of a finalist -----------------------------------------------------------------------------------------------------------

/**
 * A test for a site: does it belong to a shop of one of these offers? It does if the address of an offer stands on it, or
 * if the site or its name is the name of the shop.
 */
export function shopTest(offers) {
  const sites = new Set(offers.map((offer) => siteOfPage(offer.url)));
  const names = new Set(offers.flatMap((offer) => hostKeys(typedText(offer.merchant))));
  return (site) => site !== null &&
    (sites.has(site) || [site, site.split(".")[0]].some((name) => hostKeys(name).some((key) => names.has(key))));
}

/** An offer of a finalist, or one that fits no product, because it can be for the finalist too. */
export const countsForShops = (product, finalists) => product === null || finalists.includes(product);

// --- Caveats of a report that withholds price and shops ------------------------------------------------------------------------------

const WITHHELD = "[withheld]";
const LENGTHS = "mms?|cms?|dm|m|kms?|inch|inches|ft|foot|feet|yards?|yds?|miles?|mi|(?:milli|centi|kilo)?met(?:er|re)s?";
// "in" and "a" are not here: "Sold for 30 in stores" names a price.
const UNITS = (
  LENGTHS + "|(?:(?:sq|cu)\\.? ?|(?:square|cubic) )(?:" + LENGTHS + "|in)|(?:" + LENGTHS + "|in)[²³]|" +
  "mgs?|mcg|µg|μg|g|kgs?|grams?|kilos?|kilograms?|ozs?|ounces?|lbs?|tons?|tonnes?|" +
  "mls?|cl|dl|l|(?:milli)?lit(?:er|re)s?|fl\\.? ?oz|gals?|gallons?|cups?|pints?|quarts?|" +
  "ms|s|secs?|seconds?|mins?|minutes?|h|hrs?|hours?|days?|nights?|weeks?|months?|yrs?|years?|" +
  "degrees?|celsius|fahrenheit|kelvins?|" +
  "w|kw|watts?|kilowatts?|kwh|wh|v|volts?|mah|ah|amps?|hp|" +
  "rpm|mph|kph|knots?|" +
  "psi|kpa|mpa|pa|bars?|mbar|hpa|" +
  "db|dba|decibels?|hz|khz|mhz|ghz|" +
  "[kmgt]b|[kmgt]bps|lumens?|lm|lux|nits?|fps|dpi|" +
  "percent|people|persons?|children|child|kids?|adults?|babies|infants?|users?|buyers?|owners?|customers?|" +
  "units?|pieces?|items?|parts?|products?|models?|packs?|pairs?|sets?|tablets?|capsules?|pills?|servings?|doses?|batter(?:y|ies)|" +
  "times|cycles?|washes|steps?|pages?|reports?|reviews?|complaints?|cases?|injur(?:y|ies)|deaths?|fires?|incidents?|countries|states"
);
const LETTER_BEFORE = new RegExp(OTHER + "$", "u");
const LETTER_BEHIND = new RegExp("^" + OTHER, "u");
const UNIT_BEHIND = new RegExp("^[ -]?(?:[%‰°℃℉]|(?:" + UNITS + ")(?!" + OTHER + "))", "iu");
const MONEY_BEFORE = new RegExp("(?:(?:(?<!" + OTHER + ")\\p{L}{1,3})?\\p{Sc}|(?<!" + OTHER + ")(?:dollars?|euros?|pounds?))$", "iu");
// A sign with a number behind it belongs to that number: "$199-$249".
const MONEY_BEHIND = new RegExp("^(?:(?:\\p{L}{1,3})?\\p{Sc}(?! ?\\p{N})|(?:dollars?|euros?|pounds?)(?!" + OTHER + "))", "iu");
// A code that no offer has is a plain word ("ALL", "KGS"). But "199USD" is a number beside a code, and not one word.
const CODES = "(?:" + Intl.supportedValuesOf("currency").join("|") + ")";
const CODE_BEFORE = new RegExp("(?<!" + OTHER + ")" + CODES + "$", "iu");
const CODE_BEHIND = new RegExp("^" + CODES + "(?!" + OTHER + ")", "iu");
// It begins only where no address goes on, so a very long word is read one time.
const HOST = /(?<![\p{L}\p{M}\p{N}.-])(?:https?:\/\/)?(?:[\p{L}\p{M}\p{N}-]+\.)+[\p{L}\p{M}\p{N}-]{2,}(?::\d+)?(?:[/?#][^ <>"]*)?/giu;

/** The usual form of a full-width sign: "１" is "1". It has the same length. */
const usualWidth = (sign) => (/[\uff01-\uff5e]/.test(sign) ? String.fromCharCode(sign.charCodeAt(0) - 0xfee0) : sign);

/** The text without signs that nobody sees and with single spaces, and the place of each sign in the clean text. */
function visibleOf(clean) {
  let text = "";
  const places = [];
  for (let i = 0; i < clean.length; ) {
    const sign = String.fromCodePoint(clean.codePointAt(i));
    const isSpace = /\s/.test(sign);
    if (!/\p{Default_Ignorable_Code_Point}/u.test(sign) && !(isSpace && text.endsWith(" "))) {
      text += isSpace ? " " : usualWidth(sign);
      for (let half = 0; half < sign.length; half++) places.push(i + half);
    }
    i += sign.length;
  }
  return { text, places };
}
const visible = (value) => visibleOf(cleanText(typedText(value))).text.trim();

/** A regular expression for each written form of these amounts, or null. It is made from digits only. */
function amountPattern(amounts) {
  const forms = new Set();
  for (const amount of amounts)
    for (const text of [String(amount), amount.toFixed(2)]) {
      const [, whole, part = ""] = text.match(/^(\d+)(?:\.(\d+))?$/) ?? [];
      if (whole === undefined) continue;
      // Groups of three digits, or as in India: the last three and then twos, "1,24,900".
      const [threes, twos] = [/\B(?=(?:\d{3})+$)/g, /\B(?=(?:\d\d)*\d{3}$)/g].map((place) => whole.replace(place, "[.,'’ ]?"));
      const groups = "(?:" + threes + "|" + twos + ")";
      const parts = [...new Set([part, part.replace(/0+$/, "")])].filter(Boolean).sort((a, b) => b.length - a.length);
      forms.add(groups + (parts.length ? "[.,](?:" + parts.join("|") + ")" : "(?:[.,]-)?"));
      // "30.00" is 30 too, and "30" stands for it.
      if (/^0*$/.test(part)) forms.add(groups + "(?:[.,](?:0+|-))?");
    }
  return forms.size ? new RegExp("(?<!\\d|\\d[.,'’])(?:" + [...forms].join("|") + ")(?!\\d|[.,'’]\\d)", "gu") : null;
}

/** Each place where a term stands as whole words. The text and the term are folded. */
function* placesOf(text, term) {
  const [startsWithLetter, endsWithLetter] = [LETTER_BEHIND.test(term), LETTER_BEFORE.test(term)];
  for (let start = text.indexOf(term); start !== -1; start = text.indexOf(term, start + 1)) {
    const end = start + term.length;
    if (startsWithLetter && LETTER_BEFORE.test(text.slice(Math.max(0, start - 2), start))) continue;
    if (endsWithLetter && LETTER_BEHIND.test(text.slice(end, end + 2))) continue;
    yield [start, end];
  }
}

/**
 * Gives a function that makes a caveat ready for a report in which price and shops of a finalist are withheld. Each
 * known amount and each known shop becomes "[withheld]", and the rest of the warning stays. With no view, each offer of
 * the record counts.
 */
export function caveatFilter(rec, view) {
  const record = isRecord(rec) ? rec : {};
  const all = listOf(record.offers);
  const offers = (view === null ? all : view.references.offers
    .filter((one) => countsForShops(one.key, view.finalists)).map((one) => all[one.index])).filter(isRecord);
  const finalists = view === null ? [] : view.products.filter((product) => view.finalists.includes(product.key));
  const makers = [...finalists.map((product) => product.maker), typedText(isRecord(record.pick) ? record.pick.maker : "")]
    .filter((maker) => hostKeys(maker).length);
  const makerKeys = new Set(makers.flatMap((maker) => hostKeys(maker)));
  const makerNames = makers.map((maker) => foldCase(visible(maker)));
  const isShop = shopTest(offers);
  const kept = new Set((view?.removed ?? []).filter((one) => one.address !== null).map((one) => pageKey(one.address)));
  const amounts = amountPattern(offers.map((offer) => offer.price).filter((price) => Number.isFinite(price) && price > 0));
  const shops = [...new Set(offers.map((offer) => foldCase(visible(offer.merchant))))].filter((name) => hostKeys(name).length)
    .map((name) => ({ name, isMaker: hostKeys(name).some((key) => makerKeys.has(key)) }));
  const codeOf = ({ currency, region }) => currencyOf(currency, { region, country: view?.country });
  const currencies = [...new Set(offers.flatMap((offer) => [offer.currency, codeOf(offer)]).map((one) => foldCase(visible(one))))]
    .filter((one) => /[\p{L}\p{Sc}]/u.test(one)).sort((a, b) => b.length - a.length);

  return (caveat) => {
    const clean = cleanText(typedText(caveat));
    if (!offers.length) return clean;
    const { text, places } = visibleOf(clean);
    const folded = foldCase(text);
    const spans = [];
    const stay = [];

    for (const { 0: found, index } of text.matchAll(HOST)) {
      const address = withoutEndSigns(found);
      const full = /^https?:/i.test(address) ? address : "https://" + address;
      if (kept.has(pageKey(full))) stay.push([index, index + address.length]);
      else if (isShop(siteOfPage(full))) spans.push([index, index + address.length]);
    }
    // The name of the maker says who made the product, but for a place where somebody sells it. That is an equal name, or
    // a place inside of the whole name: "Birch" in "Birch Basics". "Alder Outlet" is only a shop, also for the maker "Alder".
    const ofMaker = makerNames.flatMap((name) => [...placesOf(folded, name)]);
    for (const { name, isMaker } of shops)
      for (const [start, end] of placesOf(folded, name))
        if (!(isMaker || ofMaker.some(([from, to]) => from <= start && end <= to)) || /(?:^|[^\p{L}\p{N}])(?:at|from|on) $/u.test(folded.slice(Math.max(0, start - 6), start))) spans.push([start, end]);

    /** The place where a currency directly before "start" begins, or "start". The longest one counts: "US$" and not "$". */
    const moneyBefore = (start) => {
      const end = text[start - 1] === " " ? start - 1 : start;
      const typed = currencies.find((one) => folded.endsWith(one, end) &&
        !(LETTER_BEHIND.test(one) && LETTER_BEFORE.test(folded.slice(Math.max(0, end - one.length - 2), end - one.length))));
      const [found = ""] = text.slice(Math.max(0, end - 12), end).match(MONEY_BEFORE) ?? [];
      const size = Math.max(typed?.length ?? 0, found.length);
      return size ? end - size : start;
    };
    const moneyBehind = (end) => {
      const start = /[ -]/.test(text[end] ?? "") ? end + 1 : end;
      const typed = currencies.find((one) => folded.startsWith(one, start) &&
        !(LETTER_BEFORE.test(one) ? LETTER_BEHIND : /^ ?\p{N}/u).test(folded.slice(start + one.length, start + one.length + 2)));
      const [found = ""] = text.slice(start, start + 12).match(MONEY_BEHIND) ?? [];
      const size = Math.max(typed?.length ?? 0, found.length);
      return size ? start + size : end;
    };
    for (const { 0: number, index } of amounts ? text.matchAll(amounts) : []) {
      const end = index + number.length;
      const span = [moneyBefore(index), moneyBehind(end)];
      if (span[0] === index && span[1] === end) {
        // A number inside a word ("WH1000XM5") is no amount, and a number with a unit is another number.
        const [before, behind] = [text.slice(Math.max(0, index - 5), index), text.slice(end, end + 24)];
        if (LETTER_BEFORE.test(before) && !CODE_BEFORE.test(before)) continue;
        if (LETTER_BEHIND.test(behind) && !CODE_BEHIND.test(behind)) continue;
        if (UNIT_BEHIND.test(behind)) continue;
      }
      spans.push(span);
    }

    let out = "";
    let last = 0;
    let [start, end] = [0, 0];
    const close = () => {
      if (end === start) return;
      out += clean.slice(last, places[start]) + WITHHELD;
      last = places[end - 1] + 1;
    };
    for (const [from, to] of spans.filter(([from, to]) => !stay.some(([a, b]) => from < b && a < to)).sort((a, b) => a[0] - b[0])) {
      if (from < end) { end = Math.max(end, to); continue; }
      close();
      [start, end] = [from, to];
    }
    close();
    return out + clean.slice(last);
  };
}
