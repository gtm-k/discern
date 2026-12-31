// Multi-angle harvest coverage (Discern v2 — spec: prd/discern/specs/2026-06-23-multi-angle-harvest-coverage-design.md).
// The messages are notes about how the search was done. They never block a run.
import { holdsWords, JOINED, OTHER, plural } from "./clean.mjs";

export const ANGLES = ["roundup","requirement","community","catalog"];

// Capital letters that are no search term: a price, an amount, or a word that somebody stressed.
const CURRENCIES = new Set(Intl.supportedValuesOf("currency").map((code) => code.toLowerCase()));
const UNITS = new Set(("w kw wh kwh v kv a ma ah mah hz khz mhz ghz mb gb tb mp mm cm m km in ft yd mg g kg lb lbs oz ml l " +
  "db nm lm psi bar rpm btu cfm gsm h hr hrs min sec").split(" "));
const STRESSED_WORDS = new Set("a an and any at by for from if in is it made must no not of on only or the to with without".split(" "));

const givesNoTerm = (t) => {
  if (UNITS.has(t) || STRESSED_WORDS.has(t)) return true;
  if (CURRENCIES.has(t.match(/^(\p{L}+)[\p{N}.]+$/u)?.[1])) return true; // "usd300"
  const [, number, unit] = t.match(/^([\p{N}.]+)(\p{L}*)$/u) ?? []; // "300", "300usd", "65w". "6e" and "4k" are names, not amounts.
  if (number === undefined) return false;
  if (unit === "g" && /^[2-6]$/.test(number)) return false; // "5g" is a radio standard far more often than a weight
  return unit === "" || UNITS.has(unit) || CURRENCIES.has(unit);
};

// What stands joined before a currency sign and is a part of the price: the letters of a country or of a currency, also
// those that are no ISO code (US$, CDN$, NT$, GH₵, NIS₪, STG£), and a word for the price (MAX$300).
const BEFORE_A_SIGN = new Set(("ar arg au aus bb bd bda bds bm bn br bs bz ca can cdn ch ci cl cn cnd co col cr cu cub do ec eg eu " +
  "fj fk fl gb gh ghc gs gy hk il ir ja jm jp kr ky kz lr mex mx na ng nis nt ntd nz ph py rd rmb rs ru sb sd sg si sin sr stg " +
  "th tl tr tt tw ua uk us usa uy vn ws zw " +
  "about approx below budget euro limit max maximum msrp over price pvp rrp than total under upto uvp yen").split(" "));

// Directly behind a number a sign such as + belongs to the number: "16+ GB", "300+ USD".
const SIGN_OF_A_NUMBER = /^[+~±〜]/u;

// What can stand between a number and its own unit: spaces, or one dash or hyphen of any kind. Each other sign begins something
// new or makes a rate: "300, kg", "300 (kg)", "300/GB", "300 + G-Sync", "300 - GB".
const TO_ITS_UNIT = /^(?:[\p{Pd}\u00AD\u2212]|\s*)$/u;

// A sign such as , ; / 、 · + or | between a code and a number parts them. A colon ("EUR: 300"), a quotation mark and the signs
// of a round price ("300,- EUR", "300.- CHF") do not.
const PARTS_THEM = /(?![.:'"]|,\p{Pd})[\p{Po}+|]/u;

/**
 * True for a currency code beside a number: "300 BHD", "USD 300", "USD 300/GB". Alone it can be a maker, such as AMD. Also
 * beside a number that belongs to something else: "IPX7 AMD", "AMD, 16 GB", "AMD 16 GB". Before a sign, as in "US$300",
 * only a code and the entries of BEFORE_A_SIGN are part of the price: in "LDAC$300" the word stays a term.
 */
function isPrice(text, words, i) {
  const word = words[i], code = word[0].toLowerCase();
  const isNumber = (w) => w !== undefined && /^[\p{N}.]+$/u.test(w[0]);
  const between = (a, b) => {
    const signs = text.slice(a.index + a[0].length, b?.index).normalize("NFKC"); // NFKC gives a wide sign its usual form
    return isNumber(a) ? signs.replace(SIGN_OF_A_NUMBER, "") : signs;
  };
  const [before, after, last] = [words[i - 1], words[i + 1], words[i + 2]];
  // Only up to the word behind the number. With the whole rest of the text for each word, a very long text takes a minute.
  if (/^\p{Sc}\s*\p{N}/u.test(between(word, last)) && (CURRENCIES.has(code) || BEFORE_A_SIGN.has(code))) return true;
  if (!CURRENCIES.has(code)) return false;
  const isClose = (a, b) => !PARTS_THEM.test(between(a, b));
  const unit = last?.[0].toLowerCase();
  // The number has a unit of its own in "16 GB" and "16+ GB", and not in "300/GB".
  const hasUnit = () => UNITS.has(unit) && !STRESSED_WORDS.has(unit) && TO_ITS_UNIT.test(between(after, last));
  return (isNumber(before) && isClose(before, word)) || (isNumber(after) && isClose(word, after) && !hasUnit());
}

// The place where letters or digits of the two kinds meet: LDAC|対応, 20|時間以上. A sign such as 〜 is no letter.
const JOINED_LETTER = `(?=[\\p{L}\\p{M}\\p{N}])[${JOINED}]`;
const MEETING = new RegExp(`(?<=${JOINED_LETTER})(?=${OTHER})|(?<=${OTHER})(?=${JOINED_LETTER})`, "gu");

// A number with a point or a comma inside, as in "3,5 GHz" or "2,000". In "LDAC,5G" and "IPX7,5G" the comma is a sign between
// two words.
const LONG_NUMBER = /(?<![\p{L}\p{M}\p{N}.,])\p{N}+(?:[.,]\p{N}+)+/gu;

// A number directly behind 第 names a generation or an edition: 第3世代, 第2.1版. The word 次第 ("depending on") only ends with
// the same sign.
const EDITION = /(?<!次)第\p{N}+(?:\.\p{N}+)*/gu;

/**
 * Search terms from must_haves ONLY (positive requirements you search FOR; a dealbreaker is a limit,
 * not a search). A must-have gives a term if it holds an acronym — capitals of any alphabet, with or
 * without digits, such as LDAC, IPX7 or HDMI2.1 — or if it is one word. Other phrases give none.
 * One letter is a word only if it is not Latin, for example 棉 (cotton). To find an acronym, a word is split where two
 * scripts meet, so LDAC対応 gives only "ldac". Without an acronym it stays whole: iPhone対応, Tシャツ. It gives none if it holds
 * a number at any place, because it is an amount then (20時間以上, max500g以下, iPhone15対応), or if a part of it is a unit or a
 * stressed word (kg単位). Only the number of an EDITION is no amount: 第3世代.
 */
export function requirementTerms(framed) {
  const out = new Set();
  for (const m of framed?.must_haves ?? []) {
    if (typeof m !== "string") continue;
    const whole = m.normalize("NFC").trim(), text = whole.replace(MEETING, " ").replace(LONG_NUMBER, (n) => n.replaceAll(",", "."));
    const words = [...text.matchAll(/[\p{L}\p{M}\p{N}]+(?:\.\p{N}+)*/gu)];
    const acronyms = words
      .filter(({ 0: t }, i) => t.length >= 2 && /^[\p{Lu}\p{N}.]+$/u.test(t) && /\p{Lu}/u.test(t) && !isPrice(text, words, i))
      .map(([t]) => t.toLowerCase()).filter((t) => !givesNoTerm(t));
    if (acronyms.length) { for (const a of acronyms) out.add(a); continue; } // the acronym stands for the phrase
    const word = whole.toLowerCase(), rest = word.replace(EDITION, "");
    if (!/^[\p{L}\p{M}\p{N}]+(?:[-.'’][\p{L}\p{M}\p{N}]+)*$/u.test(word) || !/\p{L}/u.test(word)) continue;
    if (word.length < 2 && /\p{Script=Latin}/u.test(word)) continue;
    // One letter is no unit here, for example in Vネック.
    const isUnit = (part) => part.length >= 2 && givesNoTerm(part);
    if (!/\p{N}/u.test(rest) && !rest.replace(MEETING, " ").split(" ").some(isUnit)) out.add(word);
  }
  return [...out];
}

const DEPTHS = ["light", "standard", "deep"];

export function minAnglesFor(triage) {
  const d = triage?.depth;
  return d === "light" ? 2 : d === "deep" ? 4 : 3; // standard / unknown -> 3
}

// Only the budget of the whole run excuses a missing angle. The limit of one site
// ("per_domain_fetches:…") leaves the rest of the web open.
const runBudgetSpent = (b) => typeof b === "string" && /^max_fetches\b/.test(b.trim());

export function coverageViolations(rec) {
  const v = [];
  const su = rec?.search_universe ?? {};
  const swept = Array.isArray(su.angles_swept) ? [...new Set(su.angles_swept.filter((a) => ANGLES.includes(a)))] : [];
  const queries = Array.isArray(su.queries_run) ? su.queries_run.filter((q) => typeof q === "string") : [];
  const different = new Set(queries.map((q) => q.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim()).filter(Boolean)).size;
  const budgetHit = Array.isArray(su.budgets_hit) && su.budgets_hit.some(runBudgetSpent);
  const need = minAnglesFor(rec?.triage);

  if (swept.length < need && !budgetHit)
    v.push(`coverage: swept ${swept.length} distinct ${plural(swept.length, "angle", "angles")}, need >= ${need} (depth ${DEPTHS.find((one) => one === rec?.triage?.depth) ?? "unknown"}) and budget was not exhausted`);

  // One query cannot stand for several angles.
  if (different < swept.length)
    v.push(`coverage: ${swept.length} ${plural(swept.length, "angle is", "angles are")} declared and only ${different} different ${plural(different, "query", "queries")} ran; each declared angle needs its own query`);

  // Every term is needed, whether the requirement angle is declared or not. The text says which case it is.
  const why = swept.includes("requirement")
    ? "not reflected in queries_run although angles_swept declares 'requirement' (declaration not backed by reality)"
    : "not reflected in queries_run and the requirement angle was not declared";
  for (const t of requirementTerms(rec?.framed_requirements))
    if (!queries.some((q) => holdsWords(q, t))) v.push(`coverage: hard requirement '${t}' ${why}`);

  return v;
}
