// The opening text of a run: line 1, the heading, the broken rules and the facts. No other module makes one of these
// sentences, and only here is one of them chosen, ordered, cut or left out.
//
// linesOf takes the result of evaluate. The report prints mdText of its texts, and the features file holds the same texts.
// Sentences that need the parts of the record are made before: in the view (recall, removals, price limit, confidence) and
// in the rules. All values come from the view. Only a record that could not be tested has none, and then the need, the
// outcome and the typed name of the pick come from the record.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { fileText, plural, quoted } from "./clean.mjs";

/** The version of this Discern. */
export const RUNNING = readFileSync(new URL("../VERSION", import.meta.url), "utf8").trim();

/**
 * The revision mark of the rules: the start of a SHA-256 over rules.mjs and every file that it needs, directly or through
 * another one. The files are found by their import lines, so there is no list that somebody must keep. Two builds with
 * the same version text then differ if their rules do.
 */
function rulesMark() {
  const texts = new Map();
  const open = [new URL("rules.mjs", import.meta.url).href];
  while (open.length) {
    const file = open.pop();
    if (texts.has(file)) continue;
    texts.set(file, readFileSync(new URL(file), "utf8").replaceAll("\r\n", "\n"));
    for (const [, path] of texts.get(file).matchAll(/^(?:import\s*|(?:import|export)\b[^"';=(]*\bfrom\s*)["'](\.[^"']+)["']/gm)) open.push(new URL(path, file).href);
  }
  const hash = createHash("sha256");
  for (const file of [...texts.keys()].sort()) hash.update(texts.get(file));
  return hash.digest("hex").slice(0, 8);
}
export const RULES = rulesMark();

/** The version that saved a run. All versions before 0.3.0 count as 0.2.0, which had no check. */
export const versionOf = (version) => (/^\d+\.\d+\.\d+/.test(version ?? "") && !/^0\.[0-2]\./.test(version) ? version : "0.2.0");

const HIGH_BAND = 0.8; // docs/definitions.md section 6: from here on a confidence is "high"

/** The name for a confidence from 0 to 1. A value that is no number is "unknown", and never "high". */
export function confidenceBand(value) {
  if (!Number.isFinite(value)) return "unknown";
  if (value >= HIGH_BAND) return "high";
  if (value >= 0.5) return "moderate";
  return value >= 0.2 ? "low" : "negligible";
}

const withoutStop = (text) => fileText(text).trim().replace(/\.$/, "");
const namesOf = (products) => products.map((product) => quoted(product.shown)).join(", ");

// --- Need and its sign -----------------------------------------------------------------------------------------------------------

const SIGN = { warning: "! ", record: "* ", old: "? ", ok: "" };

/** The need of the buyer. If it begins like a sign, it stands in quotation marks. */
const plainNeed = (need) => { const text = fileText(need); return /^[!*?] /.test(text) ? '"' + text + '"' : text; };
/** The need with the sign for the state of the run, for the list of runs and the comparison. */
export const signedNeed = (need, state) => SIGN[state] + plainNeed(need);

// --- Line 1 ----------------------------------------------------------------------------------------------------------------------

const ruleOf = (part) => part.split(".")[0];
/** The names of the rules of these parts, one time each. */
export const rulesOf = (parts) => [...new Set(parts.map(ruleOf))];

/** Line 1 as { line, rest }. The report prints "line" in bold type. */
function firstLine({ state, broken }, { version, id, saved, reason }) {
  const isOld = version === "0.2.0";
  const place = (text) => (saved ? text : "Not saved: " + reason + ".");
  const run = place("Run " + id + ", saved by Discern " + version + ".");
  if (state === "ok") return { line: "Check: no broken rule.", rest: run + " The check does not prove that a claim is true." };
  if (state === "old")
    return { line: "NOT CHECKED: Discern 0.2 saved this run before this check existed.", rest: "Source counts and the price line were worked out again." };
  const more = rulesOf(broken.map((one) => one.part)).length - 1;
  const rest = [
    more > 0 ? more + " more " + plural(more, "rule is", "rules are") + " broken." : "",
    state === "record" ? "No rule about the pick is broken." : "",
    isOld ? place("Run " + id + ".") + " Discern 0.2 saved this run. Newer rules were not applied." : run,
  ];
  return { line: (state === "record" ? "WARNING (record only): " : "WARNING: ") + fileText(broken[0].text), rest: rest.filter(Boolean).join(" ") };
}

// --- Heading, outcome and price -------------------------------------------------------------------------------------------------

const REASONS = {
  THIN_EVIDENCE: "Not enough evidence",
  INSUFFICIENT_ACCESS: "The needed pages could not be read",
  NO_CONSENSUS: "The sources do not agree on a product",
  UNSAFE_BRAND_PROXY: "No independent test of a safety product was found",
};
const recommended = ({ outcome }) => (outcome === "RECOMMEND_WITH_CAVEATS" ? "Recommended with caveats" : "Recommended");
/** For each state of the run: the start of the heading, and the outcome in words. */
const STATES = {
  failed: ["Not tested", () => "Not tested"],
  insufficient: ["No recommendation", ({ reason_code: code }) => (REASONS[code] ? REASONS[code] + " (" + code + ")" : REASONS.THIN_EVIDENCE)],
  removed: ["Not recommended", () => "Not recommended"],
  unmatched: ["Pick not matched", () => "Pick not matched"],
  unproven: ["Not recommended", () => "Not recommended"],
  pick: ["Pick", recommended],
  tie: ["Tie", recommended],
  none: ["No single pick", () => "No single pick"],
};

const typedName = (rec) => {
  const [name, maker] = [rec?.pick?.product, rec?.pick?.maker].map((text) => (typeof text === "string" ? fileText(text).trim() : ""));
  return name && name + (maker && " by " + maker);
};

/** The products that the heading names. */
function headingNames(rec, { view, policy, labels }, finalists) {
  if (view === null) return typedName(rec);
  if (policy === "insufficient" || policy === "none") return "";
  const unproven = new Set(labels.filter((one) => one.label === "not recommended").map((one) => one.key));
  const named = policy === "unproven" ? finalists.filter((product) => unproven.has(product.key))
    : finalists.length || !view.references.pick ? finalists : [view.references.pick];
  return named.map((one) => fileText(one.full)).join(", ");
}

/** "198 USD at Shop B" */
const amountAt = ({ text, shop }) => { const name = fileText(shop).trim(); return fileText(text) + (name && " at " + name); };

/** The price of the finalists, also if the report withholds it, or null if none has a good price. */
function priceOf(finalists) {
  const prices = finalists.map((product) => product.price);
  if (!prices.some(Boolean)) return null;
  const end = prices.some((price) => price?.verify) ? " (verify at checkout)" : "";
  if (finalists.length === 1) return amountAt(prices[0]) + end;
  return "Prices: " + finalists.map((product, i) => quoted(product.shown) + " " + (prices[i] ? amountAt(prices[i]) : "not established")).join("; ") + end + ".";
}

function priceLine(price, withheld) {
  if (price === null) return withheld ? "Price and shops are withheld." : "Price of the pick: not established.";
  return price.startsWith("Prices: ") ? price : "Price of the pick: " + price + ".";
}

function confidenceLine({ shown, typed, reason }) {
  if (shown === null) return "Confidence: not stated.";
  const why = reason === null ? "" : "; the agent stated " + (typed === null ? "none" : typed.toFixed(2)) + ", " + fileText(reason);
  return "Confidence: " + confidenceBand(shown) + " (" + shown.toFixed(2) + why + ").";
}

// --- Changes after the first check --------------------------------------------------------------------------------------------------

const ROOT = fileURLToPath(new URL("..", import.meta.url));
/** A file of the store as a report names it. A store outside the Discern folder is not named: a shared report would show the name of a user. */
export function fileInStore(store, file) {
  const folder = relative(ROOT, store ?? join(ROOT, "store"));
  return folder.startsWith("..") || isAbsolute(folder) ? file + " in the store" : join(folder, file).replaceAll("\\", "/");
}

/** The words of the levels 0 to 5, by the number of steps. The table has the same ones. */
const LEVEL_WORDS = { 6: ["none", "poor", "weak", "meets", "good", "great"], 3: ["below", "below", "below", "meets", "above", "above"] };
const NONE = "not recorded";
const LIMITS = { must_haves: "must-have", dealbreakers: "dealbreaker", profile_filters: "profile limit" };
const PAGES = { sources_hit: "the list of pages that were read", sources_failed_or_blocked: "the list of pages that failed" };
const ORDERS = { candidates: "products", shortlist: "shortlist", runners_up: "runners-up", offers: "offers", "framed_requirements.features": "features" };
const PARTS_OF = { "candidates.evidence": "claims", "candidates.filter_results": "answers for the limits", "shortlist.counterevidence": "entries against it", "shortlist.fundamentals_card.fundamentals": "levels" };

/** The words of a table for a name. A record can hold any name, also one that each object of JavaScript has. */
const wordsIn = (table, name) => (Object.hasOwn(table, name ?? "") ? table[name] : undefined);

/** The lists of texts, with the word for one entry. "?" at the end: free text of the agent, which can name a price or a shop. */
const TEXTS = {
  "framed_requirements.nice_to_haves": "nice-to-have", "search_universe.queries_run": "search query?", "search_universe.tiers_unavailable": "way of reading that was not available?",
  "search_universe.budgets_hit": "budget that was spent?", "search_universe.angles_swept": "search angle", caveats: "caveat?", "authorization_envelope.allowed_merchants": "permitted shop?",
};
/** The fields that no other rule names, with their words. The mark "?" is as in TEXTS. "~" is a value that is private, so it never prints. */
const IDS = { model_no: "model number?", gtin: "GTIN?", upc: "UPC?", ean: "EAN?", variant: "variant?", unresolved: "product number not confirmed" };
const PRODUCT = { product: "name", maker: "maker?", durable_ids: IDS };
const FIELDS = {
  beneficiary: { type: "bought for", name: "name of the person who gets it~", relationship: "relation to the person who gets it~", occasion: "occasion~" },
  framed_requirements: { need: "need", budget: { max: "price limit", target: "target price", currency: "currency of the budget" }, region: "region", country: "country",
    features: { name: "name", from: "origin", enough_means: "what is enough" } },
  triage: { stakes: "stakes", reversibility: "how easy it is to return", commoditization: "how equal the products are", depth: "research depth", safety_relevant: "safety product" },
  candidates: { ...PRODUCT, category_taxonomy: "category?", release_date: "release date?", recurrence_over_clusters: "number of sources",
    evidence: { claim: "text~", source_cluster_id: "group of sources?", independence_flag: "independent", affiliate_or_sponsored_flag: "paid", claim_confidence: "confidence",
      provenance: { url: "address?", owner: "owner of the page?", date: "date of the page?", access_tier: "page access", source_class: "source class", extraction_method: "reading method of the page?" } },
    filter_results: { kind: "kind", rule: "words~", result: "result", source_url: "page?", access_tier: "page access" } },
  shortlist: { ...PRODUCT, fundamentals_card: { fundamentals_score: "score", fundamentals: { dimension: "name", level: "level", unknown_reason: "why no level is known" } },
    counterevidence: { kind: "kind", source: "page?" } },
  runners_up: PRODUCT,
  pick: PRODUCT,
  pick_basis: { kind: "basis of the pick" },
  offers: { ...PRODUCT, merchant: "shop?", url: "page?", price: "price", currency: "currency", region: "region?", provenance_tier: "page access", timestamp: "date?", returns: "returns?", warranty: "warranty?",
    offer_confidence: "confidence", verify_at_checkout: "verify at checkout", sku_variant: "variant?", condition: "condition?", shipping: "shipping?", taxes: "taxes?", delivery_date: "delivery date?",
    stock_status: "stock?", seller_type: "seller?", checkout_url: "checkout page?", affiliate_link: "affiliate link?", price_history_ref: "price history?" },
  search_universe: { fetches_used: "number of pages that were opened" },
  outcome: "outcome", reason_code: "reason code", confidence_overall: "overall confidence",
  authorization_envelope: { spend_cap: "spending limit", currency: "currency of the spending limit", confirmation_policy: "rule for the confirmation?" },
};
/** The fields whose value is a word of a fixed list. It prints without quotation marks. */
const CODES = ["type", "from", "stakes", "reversibility", "commoditization", "depth", "access_tier", "source_class", "kind", "result", "unknown_reason", "provenance_tier", "outcome", "reason_code", "currency", "country"];

const isAddress = (text) => typeof text === "string" && /^https?:\/\/\S+$/i.test(fileText(text));
const word = (code) => code.replaceAll("_", " ");

/** One value in words, or null if it is a list or an object. */
function valueText(value, field, levelWords) {
  if (value === undefined || value === null) return value === null && field === "level" ? "not known" : NONE;
  if (field === "level" && Number.isInteger(value) && levelWords[value]) return value + " " + levelWords[value];
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (typeof value === "number") return String(value);
  if (typeof value !== "string") return null;
  if (CODES.includes(field) && /^\w+$/.test(value)) return word(value);
  return isAddress(value) ? fileText(value) : quoted(value);
}

/** The words for the place of a difference: the product, claim, limit or offer that it is about. */
function placeText(names, steps, { gift, shop, named, person }, withheld) {
  const isHidden = (withheld && named) || person;
  const name = (step) => (typeof step?.product === "string" ? quoted(step.product) : "a product with no name");
  const [list, inner] = [names.split(".")[0], names.split(".")[1]], [outer, entry] = steps, product = name(outer);
  const page = (address) => (withheld && shop ? "a page of a shop" : person ? "a page" : isAddress(address) ? fileText(address) : "a page with no address");
  if (list === "framed_requirements") return isHidden ? "a feature" : "feature " + quoted(outer?.name ?? "");
  if (list === "runners_up") return "runner-up " + product;
  if (list === "offers") return "offer of " + product + (typeof outer?.merchant === "string" ? " at " + quoted(outer.merchant) : "");
  if (entry === undefined) return list === "shortlist" ? product + " in the shortlist" : product;
  if (inner === "evidence") return "claim about " + product + " on " + page(entry.url);
  if (inner === "counterevidence") return (["recall", "defect", "dealbreaker"].includes(entry.kind) ? entry.kind + " of " : "entry against ") + product;
  if (inner === "filter_results") {
    if (entry.kind === "recall") return "recall of " + product;
    const words = gift ? "a limit" : entry.kind === "profile_filter" ? "a limit from your profile" : (wordsIn(KINDS, entry.kind) ?? "limit") + (isHidden ? "" : " " + quoted(entry.rule ?? ""));
    return words + " for " + product;
  }
  return product + ", " + (isHidden ? "a feature" : quoted(entry.dimension ?? "").slice(1, -1));
}

/** The words for a field, or undefined if nobody knows it. */
const labelOf = (fields) => fields.reduce((known, field) => (typeof known === "object" && Object.hasOwn(known, field) ? known[field] : undefined), FIELDS);

/** The sentence for one difference. It reads only the entry of the checks file. */
function changeText(change, withheld, levelWords) {
  const { path, before, after } = change, fields = path.filter((step) => typeof step === "string"), steps = path.filter((step) => typeof step !== "string");
  const names = fields.join("."), field = fields.at(-1), isEntry = typeof path.at(-1) !== "string";
  const sides = [before, after], [isAdded, isDeleted] = sides.map((side) => side === undefined);
  const verb = isAdded ? "entry added: " : isDeleted ? "entry deleted: " : null;
  const place = () => placeText(names, steps, change, withheld);

  const limitWord = fields.length === 2 ? wordsIn(LIMITS, field) : undefined, orderWord = wordsIn(ORDERS, names), partsWord = wordsIn(PARTS_OF, names);
  if (limitWord) {
    if (change.gift) return "a limit changed";
    if (field === "profile_filters") return "a limit from your profile changed";
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    if (orderWord) return "order of the " + orderWord + " changed";
    if (steps.length === 1) return quoted(steps[0]?.product ?? "") + ": order of the " + (field === "fundamentals" ? "levels" : "reasons for the removal") + " changed";
  }
  const listWord = limitWord ?? wordsIn(TEXTS, names) ?? (names === "candidates.evidence.features" ? "feature" : undefined);
  if (listWord && !isEntry && sides.some((side) => typeof side === "string") && sides.every((side) => side === undefined || typeof side === "string")) {
    const what = listWord.replace("?", ""), isHidden = change.person || (withheld && (change.named || listWord.endsWith("?"))), where = steps.length ? " for the " + place() : "";
    if (verb) return verb + what + (isHidden ? "" : " " + quoted(before ?? after)) + where;
    return what + where + (isHidden ? " changed" : ": " + quoted(before) + " → " + quoted(after));
  }
  if (isEntry && labelOf(fields) && verb) {
    const result = names === "candidates.filter_results" ? valueText((before ?? after)?.result, "result") : null;
    return verb + (names === "candidates" ? "product " : "") + place() + (result && result !== NONE ? " (" + result + ")" : "");
  }
  const wholeList = listWord ? listWord.replace("?", "") + " list" : orderWord ? "list of the " + orderWord : partsWord ? place() + ", list of the " + partsWord : wordsIn(PAGES, field);
  if (wholeList && !isEntry) return wholeList + " changed";
  const label = isEntry ? undefined : labelOf(fields);
  if (names === "pick_basis.note") return "the reason for the pick changed";
  if (names === "triage.depth_reason") return "the reason for the depth changed";
  const isKnown = typeof label === "string", words = isKnown ? label.replace(/[?~]$/, "") : null;
  const isHidden = change.person || (isKnown ? label.endsWith("~") || (withheld && (label.endsWith("?") || (change.named && field !== "product") || sides.some((side) => typeof side === "string" && CODES.includes(field) && !/^\w+$/.test(side)))) : withheld);
  let what;
  if (!isKnown) what = fields.every((one) => /^\w+$/.test(one)) ? names : quoted(names);
  else if (names.startsWith("pick.")) what = field === "product" ? "pick" : "pick, " + words;
  else if (names.startsWith("candidates.evidence.provenance.") && isHidden) return words.replace(/ of the page$/, "") + " of a page changed";
  else what = steps.length === 0 ? words : field === "level" ? place() : names === "candidates.filter_results.result" ? place() : place() + ", " + words;
  const [from, to] = sides.map((side) => valueText(side, field, levelWords));
  return isHidden || from === null || to === null || from === to ? what + " changed" : what + ": " + from + " → " + to;
}

/** True for a field that only says in other words why something is so. */
export const isWording = (path) => typeof path.at(-1) === "string" &&
  /^rationale$|^value_assessment(?:\.|$)|\.(?:summary|finding|unresolved_reason|detail)$/.test(path.filter((step) => typeof step === "string").join("."));
/** The differences that share one line, by the name of this line, or null for a line of its own. */
function sharedLine({ path, before, after }, withheld) {
  const names = path.filter((step) => typeof step === "string").join("."), list = wordsIn(PAGES, names.replace("search_universe.", ""));
  if (withheld && path[0] === "offers") return () => "an offer changed";
  if (isWording(path)) return (count) => "wording changed in " + count + " " + plural(count, "place", "places");
  if (!list || [before, after].some((side) => side !== undefined && typeof side !== "string")) return null;
  const [verb, link] = before === undefined ? ["added", "to"] : after === undefined ? ["deleted", "from"] : ["changed", "in"];
  return (count) => count + " " + plural(count, "page", "pages") + " " + verb + " " + link + " " + list;
}

const CHANGES_SHOWN = 8;
/**
 * The lines about what changed after the first check. The differences come in their order from changes.mjs, or later from the checks
 * file. The first eight lines print, and the ninth one counts the rest. "switches" are those of the view.
 */
export function changeLines(changes, { withheld, saved, id, store, switches }) {
  const lines = [], shared = new Map(), levelWords = LEVEL_WORDS[switches?.LEVEL_STEPS === 3 ? 3 : 6];
  for (const change of changes) {
    const line = sharedLine(change, withheld), key = line?.(2);
    if (!line) lines.push(() => changeText(change, withheld, levelWords));
    else if (shared.has(key)) shared.get(key).count++;
    else { const one = { count: 1 }; shared.set(key, one); lines.push(() => line(one.count)); }
  }
  const more = lines.length - CHANGES_SHOWN;
  return [
    ...lines.slice(0, CHANGES_SHOWN).map((line) => line()),
    ...(more > 0 ? ["and " + more + " more" + (saved ? ", in " + fileInStore(store, "runs/checks/" + id + ".json") : "")] : []),
  ];
}

// --- Facts ------------------------------------------------------------------------------------------------------------------------

const KINDS = { must_have: "must-have", dealbreaker: "dealbreaker", profile_filter: "profile limit" };
const REMOVALS_SHOWN = 3;

/** The removals that a buyer must see at once: each recall, and each one that no page confirms. */
function removalLines(removed) {
  const urgent = removed.filter((one) => one.line);
  const recalls = urgent.filter((one) => one.recall);
  const others = urgent.filter((one) => !one.recall);
  const rest = [...recalls, ...others].slice(REMOVALS_SHOWN);
  const also = (start, list) => (list.length ? [start + namesOf(list) + "."] : []);
  return [
    ...[...recalls, ...others].slice(0, REMOVALS_SHOWN).map((one) => one.line),
    ...also("Also removed for a recall: ", rest.filter((one) => one.recall)),
    ...also("Also removed, not confirmed: ", rest.filter((one) => !one.recall)),
  ];
}

const CAUSES = ["higher score", "same score", "features"];
const BASES = {
  value: "for its value", price: "for its price", preference: "for the buyer's preference",
  availability: "because it is available", gift_returns: "because it can be returned",
};

/** Why the pick was chosen although another product is ahead of it. */
function basisLines(basis, products) {
  return [...basis].sort((a, b) => CAUSES.indexOf(a.cause) - CAUSES.indexOf(b.cause)).map(({ rival, cause, features, kind, note }) => {
    const ahead = {
      "higher score": () => "has a higher score.",
      "same score": () => "has the same score and at least as many sources.",
      // The names stand here without quotation marks, so none of them may hold one.
      features: () => "is better on " + features.map((name) => quoted(name).slice(1, -1)).join(", ") + " and worse on nothing that is known.",
    }[cause]();
    const why = withoutStop(note);
    return quoted(products.find((product) => product.key === rival).shown) + " " + ahead + " The pick was chosen " + BASES[kind] + (why && ": " + why) + ".";
  });
}

const CHECKS_PERMITTED = 3;
function checksLine(count) {
  if (count === 0) return "The agent ran no check before this report.";
  return "The agent ran " + count + " " + plural(count, "check", "checks") + "." + (count > CHECKS_PERMITTED ? " The method permits " + CHECKS_PERMITTED + "." : "");
}

/** Another request of the last 24 hours with the same need. "rules" is null if nobody knows which rules it broke. */
function earlierLine({ kind, id, rules }) {
  const work = kind === "run" ? "An earlier run of this request is saved as " + fileText(id) + "." : "An earlier check of this request was not finished.";
  if (rules === null) return work;
  return work + " It had " + (rules.length ? rules.length + " broken " + plural(rules.length, "rule", "rules") + " (" + rules.join(", ") + ")." : "no broken rule.");
}

/** What the session says. A run that was saved without one has no such line. If no check ran, the first record is the one of a `finish` that saved no run. */
const sessionLines = (session, ctx) => (typeof session?.checks !== "number" ? []
  : [checksLine(session.checks), ...changeLines(session.changes ?? [], ctx).map((line) => "Changed after the first " + (session.checks ? "check" : "report") + ": " + line), ...(session.earlier ?? []).map(earlierLine)]);

/** The values that two results of one run can differ in, as "sources 2 → 1". No amount and no shop stands here. */
function changedValues(before, now) {
  const [from, to] = [before, now].map(({ sources, confidence, policy }) => ({ sources: sources ?? "none", confidence: confidence?.toFixed(2) ?? "none", policy }));
  const change = (name, key) => (from[key] === to[key] ? [] : [name + " " + from[key] + " → " + to[key]]);
  // A price that was withheld says nothing about the price of that time. "undefined" is one that nobody knows now.
  const isKnown = now.price !== undefined && (before.price !== null || ["pick", "tie"].includes(before.policy));
  return [
    ...change("sources", "sources"), ...change("confidence", "confidence"),
    ...(isKnown && before.price !== now.price ? ["the price changed"] : []), ...change("result", "policy"),
  ];
}

/** What is different from the result that the buyer got at the save. */
function sinceTheSave(delivered, now) {
  const [before, present] = [rulesOf(delivered.broken), rulesOf(now.broken)];
  const isSame = before.length === present.length && before.every((rule) => present.includes(rule));
  const names = (rules) => " (" + rules.join(", ") + ")";
  const lines = isSame ? [] : ["When this run was saved, " +
    (before.length ? before.length + " " + plural(before.length, "rule was", "rules were") + " broken" + names(before) : "no rule was broken") +
    ". The present rules find " + (present.length ? present.length + names(present) : "none") + "."];
  const values = changedValues(delivered, now);
  return values.length ? [...lines, "Changed since the save: " + values.join("; ") + "."] : lines;
}

function sourceLine({ shown, sources }, withheld, isOne) {
  const sites = sources.sites.filter((one) => !(withheld && one.shop)).map((one) => fileText(one.site));
  return [
    (isOne ? "Sources" : "Sources of " + quoted(shown)) + ": " + sources.shown + " counted as independent" +
      (sites.length ? " (" + sites.join(", ") + ")" : "") + ", " + sources.opened + " opened.",
    sources.stated > sources.shown ? "The agent stated " + sources.stated + "." : "",
    sources.paid ? "Also " + sources.paid + " paid." : "",
    sources.maker ? "Also " + sources.maker + " from the maker." : "",
    sources.other_maker ? "Also " + sources.other_maker + " from another maker." : "",
    "Discern did not check who owns them.",
  ].filter(Boolean).join(" ");
}

function returnsLine(returns) {
  const { seen, unreadable } = returns ?? { seen: 0, unreadable: 0 };
  if (!seen) return "Helper returns: none recorded.";
  return "Helper returns: " + (seen - unreadable) + " read" + (unreadable ? ", " + unreadable + " could not be read" : "") +
    ". Discern did not compare " + plural(seen, "it", "them") + " with this report.";
}

function depthLine({ typed, table, reason }, withheld) {
  if (typed === table) return "Research depth: " + typed + ".";
  return "Research depth: " + (typed ?? "not recorded") + " (the signals say " + table + ")." +
    (reason !== null && !withheld ? " Reason: " + withoutStop(reason) + "." : "");
}

function factsOf({ view, withheld, basis }, finalists, { session, returns, ...place }, differences) {
  const isOne = finalists.length === 1;
  const calledIn = (product) => (isOne ? "the pick" : quoted(product.shown));
  const profile = view.limits.filter((limit) => limit.kind === "profile_filter").map((limit) => withoutStop(limit.rule));
  return [
    // A pick that fits no product is no finalist. The buyer reads its name, so the line about recalls stands for it too.
    finalists.length || view.references.pick ? view.recall_line : null,
    ...finalists.flatMap((product) => product.limits.filter(({ result }) => result === "not known" || result === "not recorded")
      .map(({ kind, rule }) => "Not known about " + calledIn(product) + ": " + KINDS[kind] + " " + quoted(rule) + ".")),
    ...removalLines(view.removed),
    ...view.similar_names,
    view.old ? "Older run: products that it ruled out can show as eligible. Read the caveats." : null,
    ...(finalists.length ? [...new Set(view.price_limit.map((one) => one.text)), view.budget.line] : []),
    ...(withheld ? [] : basisLines(basis, view.products)),
    ...sessionLines(session, { ...place, withheld, switches: view.switches }),
    ...differences,
    ...finalists.map((product) => sourceLine(product, withheld, isOne)),
    ...finalists.flatMap((product) => (product.newest_page === null ? [] : "Newest page about " + calledIn(product) + ": " + product.newest_page + ".")),
    returnsLine(returns),
    depthLine(view.depth, withheld),
    view.safety_relevant === false ? "Safety product: no." : null,
    "Limits from your profile: " + (profile.join(", ") || "none recorded") + ".",
  ].filter(Boolean);
}

// --- The whole text ---------------------------------------------------------------------------------------------------------------

/**
 * The opening text of a run. "rec" is read only if the record could not be tested. "ctx" has the fields of renderReport:
 * version, id, store, saved, reason, session, delivered, returns and no_comparison.
 *
 *   version     the version that saved the run
 *   check       { line, rest }: line 1
 *   heading     the start of line 2, without its full stop
 *   below       the sentences behind the heading, or an empty text if the record could not be tested
 *   words       the outcome in words
 *   broken      the text of each broken part
 *   facts       the facts in their order
 *   need, code  the need of the buyer without a sign, and the outcome as it was typed
 *   price       the price of the finalists, or null if there is none or if it is withheld
 *   values      what a later result is compared with: state, broken (ids), sources, confidence, price (also if it is
 *               withheld, and undefined if nobody knows it) and policy
 *   since       what is different from the save. It is part of the facts
 *   no_comparison  why the run has no comparison file, or an empty text
 */
export function linesOf(rec, result, ctx) {
  const { view, state, broken, policy, withheld, recalls } = result;
  const version = versionOf(ctx.version);
  const finalists = view === null ? [] : view.finalists.map((key) => view.products.find((product) => product.key === key));
  const [start, words] = STATES[policy];
  const names = headingNames(rec, result, finalists);
  const values = {
    state, broken: [...new Set(broken.map((one) => one.part))], sources: finalists[0]?.sources.shown ?? null, confidence: view?.confidence.shown ?? null,
    price: view === null ? undefined : priceOf(finalists), policy,
  };
  const price = withheld ? null : values.price;
  const since = ctx.saved && ctx.delivered ? sinceTheSave(ctx.delivered, values) : [];
  const outcome = words(view ?? {});
  const below = view === null ? [] : [
    ...(["pick", "tie", "insufficient"].includes(policy) ? [outcome + ".", confidenceLine(view.confidence)] : []),
    ...(policy === "insufficient" ? [] : [priceLine(price, withheld)]),
  ];
  return {
    version, check: firstLine(result, { ...ctx, version }), heading: start + (names && ": " + names), below: below.join(" "), words: outcome,
    broken: view === null ? [] : broken.map((one) => fileText(one.text)),
    facts: (view === null ? recalls : factsOf(result, finalists, ctx, since)).map(fileText),
    need: plainNeed(view === null ? rec?.framed_requirements?.need : view.need), code: view === null ? rec?.outcome : view.outcome,
    price, values, since, no_comparison: view === null ? "" : noComparison(ctx.no_comparison),
  };
}

/** The sentence for a run without a comparison file, or an empty text. */
export const noComparison = (reason) => (reason ? "There is no comparison file: " + fileText(reason) + "." : "");

/** The line of reindex for a run whose last features file says something else, or null. "file" is that file. */
export function changedOutputs(file, now) {
  const before = { state: file.state, broken: [...new Set(file.check.broken.map((one) => one.part))], sources: file.sources?.shown ?? null, confidence: file.confidence, price: file.price, policy: file.policy };
  const list = (parts) => parts.join(", ") || "none";
  const changes = [
    ...(before.state === now.state ? [] : ["state " + before.state + " → " + now.state]),
    ...(list(before.broken) === list(now.broken) ? [] : ["broken " + list(before.broken) + " → " + list(now.broken)]),
    ...changedValues(before, now),
  ];
  return changes.length ? "changed since its files were last made: " + changes.join("; ") + "." : null;
}
