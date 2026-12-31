// The level of each product on each feature: what shows, which sources it rests on, and how long its bar is.
//
// The agent types the levels. Here the code counts what each one rests on: it can lower a level or say that Discern does
// not know, and it never raises one. An answer that is not known is never a 0, never better and never worse.
//
// levelsOf(view) reads only the view. Each text in its result is clean, but for the names in a note, which are quoted:
//   features[]   { name, from, enough_means }: the different features in the order of the list. "name" is as the agent wrote
//                it. "enough_means" is null if it is missing or empty
//   list         { count, twice[] }: the number of different names, and each name that stands more than one time
//   cells        for the key of each product, also of a removed one: one cell for each of features[], in the same order
//   compared[]   the keys of the compared products. chart.mjs moves the ones that are not recommended to the end
//   better[]     { key, features[] }: each better rival of the pick, and the names of the features on which it is higher
//   notes[]      { id, text, do }: notes for the agent
// A cell has level, word, tag, text, bar, strength and glyphs, as the features file has them, and what stands behind it:
//   stated_5     true if the agent stated a 5 and it shows as 4
//   finding      text or null
//   pages[]      { site, date, opened, shop }: the pages that give the tag, each one time. Empty if the level is not known
import { fileText, nameKey, quoted } from "./clean.mjs";
import { pageKey } from "./identity.mjs";

// Word and bar of the levels 0 to 5. A bar has 20 cells.
const SIX_STEPS = { words: ["none", "poor", "weak", "meets", "good", "great"], bars: [0, 4, 8, 12, 16, 20] };
const THREE_STEPS = { words: ["below", "below", "below", "meets", "above", "above"], bars: [6, 6, 6, 12, 20, 20] };

const WHY_NOT = new Map([["not_found", "not found"], ["blocked", "page blocked"], ["conflict", "sources differ"]]);

// A name with no key, such as "™", equals no other name. So it gets a key that nothing else has.
const keyOf = (name) => nameKey(name) || Symbol();

/** "claim 2", or "claim 2 of copy 2", because the numbers begin again in each copy of a product. */
export function placeOf(product, word, entry) {
  const copy = product.candidates.indexOf(entry.candidate) + 1;
  return word + " " + entry.n + (copy > 1 ? " of copy " + copy : "");
}

const cleanOrNull = (text) => {
  const clean = fileText(text);
  return clean.trim() ? clean : null;
};

/** The bar as text: 12 cells, the mark for enough, 8 cells. A weak bar has its own sign. */
function glyphsOf(bar, strength) {
  const cells = bar === null ? "·".repeat(20) : (strength === "solid" ? "█" : "▒").repeat(bar).padEnd(20, "░");
  return cells.slice(0, 12) + "│" + cells.slice(12);
}

const notKnown = (word) => ({
  level: null, word, tag: "", text: "? " + word, bar: null, strength: "none", glyphs: glyphsOf(null), stated_5: false, finding: null, pages: [],
});

/**
 * The tag for some claims about one feature, and the claims that give it. "group" was worked out over all claims of the
 * product, so two pages of one source are one source here too, also if only a claim about another feature joins them.
 */
function sourceOf(claims) {
  const opened = (kind) => claims.filter((claim) => claim.page === "opened" && claim.kind === kind);
  const independent = opened("independent");
  if (independent.length) return { tag: new Set(independent.map((claim) => claim.group)).size > 1 ? "2+" : "1", from: independent };
  for (const kind of ["paid", "maker"]) if (opened(kind).length) return { tag: kind, from: opened(kind) };
  return { tag: "search", from: claims };
}

/** The cell for one entry and the counting claims about its feature. If it is not known, nobody asks for a tag. */
function cellOf(entry, claims, scale, pageOf) {
  if (!entry || entry.level === null) return notKnown(WHY_NOT.get(entry?.unknown_reason) ?? "not looked up");
  if (!claims.length) return notKnown("no source");
  const { tag, from } = sourceOf(claims);
  const strength = tag === "2+" || tag === "1" ? "solid" : "weak";
  const lowered = entry.level === 5 && strength === "weak";
  const level = lowered ? 4 : entry.level;
  const [word, bar] = [scale.words[level], scale.bars[level]];
  return {
    level, word, tag, text: level + " " + word + " [" + tag + "]", bar, strength, glyphs: glyphsOf(bar, strength),
    stated_5: lowered, finding: cleanOrNull(entry.finding), pages: [...new Set(from.map((claim) => pageOf.get(claim)))],
  };
}

function cellsOf({ evidence, feature_entries: entries }, keys, scale) {
  const claims = new Map();
  // One object for each page, with its first date. A claim without an address has a page of its own.
  const pages = new Map();
  const pageOf = new Map();
  for (const claim of evidence.filter((one) => one.counts)) {
    const key = pageKey(claim.url) || claim;
    const page = pages.get(key) ?? { site: claim.site && fileText(claim.site), date: null, opened: claim.page === "opened", shop: claim.shop };
    page.date ??= claim.date;
    pages.set(key, page);
    pageOf.set(claim, page);
    for (const name of new Set(claim.features.map(keyOf))) {
      if (!claims.has(name)) claims.set(name, []);
      claims.get(name).push(claim);
    }
  }
  const first = new Map();
  for (const entry of entries) {
    const name = keyOf(entry.feature);
    if (!first.has(name)) first.set(name, entry);
  }
  return keys.map((name) => cellOf(first.get(name), claims.get(name) ?? [], scale, pageOf));
}

/**
 * The names of the features on which a rival is higher, or an empty list if it is not better: lower on one, or fewer than
 * three features that are known for both. The bars are compared, because with three steps two levels can be one step.
 */
function higherOn(rival, pick, features) {
  const both = features.flatMap(({ name }, i) => (rival[i].bar === null || pick[i].bar === null ? [] : [{ name, by: rival[i].bar - pick[i].bar }]));
  return both.length < 3 || both.some(({ by }) => by < 0) ? [] : both.filter(({ by }) => by > 0).map(({ name }) => name);
}

/** Notes about names that do not fit, first for the claims and then for the entries, in the order of the record. */
function notesOf({ products }, keys) {
  const notes = [];
  const note = (text, what) => notes.push({ id: "feature", text, do: what });
  const isKnown = (name) => keys.includes(keyOf(name));
  const USE_THE_LIST = "If a name of the list fits, use exactly that name.";
  const claims = products.flatMap((product) => product.evidence.map((claim) => ({ product, claim })));
  for (const { product, claim } of claims.sort((a, b) => a.claim.candidate - b.claim.candidate))
    for (const name of claim.features.filter((one) => !isKnown(one)))
      note(quoted(product.shown) + ", " + placeOf(product, "claim", claim) + " names the feature " + quoted(name) + ". It is not in the feature list.", USE_THE_LIST);
  for (const { shown, feature_entries: entries } of products.filter((one) => one.shortlist.length).sort((a, b) => a.shortlist[0] - b.shortlist[0])) {
    const count = new Map();
    for (const { feature, level, unknown_reason: reason } of entries) {
      const key = keyOf(feature);
      const nth = (count.get(key) ?? 0) + 1;
      count.set(key, nth);
      if (level !== null && !isKnown(feature))
        note(quoted(shown) + " has a level for " + quoted(feature) + ". It is not in the feature list.", USE_THE_LIST);
      if (level !== null && reason !== null)
        note(quoted(shown) + " has both a level and a reason for no level on " + quoted(feature) + ". The level counts.", "Keep level or unknown_reason, not both.");
      if (nth === 2) note(quoted(shown) + " has the feature " + quoted(feature) + " more than one time. The first entry counts.", "Keep one entry.");
    }
  }
  return notes;
}

/** The levels of a view: features, list, cells, compared products, better rivals and notes. The head of this file has the shape. */
export function levelsOf(view) {
  const scale = view.switches.LEVEL_STEPS === 3 ? THREE_STEPS : SIX_STEPS;
  const byKey = new Map();
  const twice = new Set();
  for (const { name, from, enough_means } of view.features) {
    const key = keyOf(name);
    if (byKey.has(key)) twice.add(byKey.get(key).name);
    else byKey.set(key, { name: fileText(name).trim(), from, enough_means: cleanOrNull(enough_means) });
  }
  const features = [...byKey.values()];
  const cells = Object.fromEntries(view.products.map((product) => [product.key, cellsOf(product, [...byKey.keys()], scale)]));

  const removed = new Set(view.products.filter((product) => product.removed).map((product) => product.key));
  // The runners-up have their own order. The others have the one of the scores, in which equal products follow the shortlist.
  const inOrder = new Set([...view.finalists, ...view.references.runners_up.map((one) => one.key), ...view.order]);
  const pick = view.references.pick?.key ?? null;
  const rivals = pick === null ? [] : view.order.filter((key) => key !== pick);
  return {
    features,
    list: { count: features.length, twice: [...twice] },
    cells,
    compared: [...inOrder].filter((key) => key !== null && !removed.has(key)),
    better: rivals.map((key) => ({ key, features: higherOn(cells[key], cells[pick], features) })).filter((one) => one.features.length),
    notes: notesOf(view, [...byKey.keys()]),
  };
}
