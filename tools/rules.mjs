// The rules of a record, as data, and evaluate, which tests a record with them.
//
// A broken rule never refuses a record. It gives a warning, and it decides what the report shows of the pick. A part works
// out no value of its own: it looks at the view of derive.mjs.
//
// The word before the point in the id of a part is the name of its rule. A rule is broken if one of its parts is broken.
// The fields of a part:
//   since, until  a saved run is tested with the parts of the version that saved it. "until" is the first version without the part
//   about         pick or record. product: pick for a finalist, and record for each other product
//   tests         what the part looks at, one by one (see OBJECTS)
//   what          the words that end "Discern could not test ... ."
//   broken        broken(one, view) gives the sentence if the part is broken, and else nothing. It can also give an object
//                 { key, text, ... }, or a list. "key" is the product that breaks the part; without it, it is "one" itself.
//   do, do_not    what the agent does. "do" can be a function of the view. Only here stand the names of fields
//   example       the sentence for one record that breaks the part
//
// A sentence is for the buyer and for the agent. It never names a shop, an address, a detail, a note, or the words of an
// entry that fits no limit, because these come from pages. Each text of the record in it goes through "quoted".
import { fileText, hostKeys, nameKey, plural, quoted } from "./clean.mjs";
import { coverageViolations } from "./coverage.mjs";
import { derive as deriveView } from "./derive.mjs";
import { makersFit, pageKey } from "./identity.mjs";
import { placeOf } from "./levels.mjs";

// --- What the parts look at ------------------------------------------------------------------------------------------------

const productOf = (view, key) => view.products.find((product) => product.key === key);
const finalistsOf = (view) => view.finalists.map((key) => productOf(view, key));
/** The runners-up that are no finalist, one time each. One that fits no product is not here. */
const runnersUpOf = (view) =>
  [...new Set(view.references.runners_up.map((one) => one.key))]
    .filter((key) => key !== null && !view.finalists.includes(key)).map((key) => productOf(view, key));

const OBJECTS = {
  each: finalistsOf,
  "each, others": (view) => [...finalistsOf(view), ...runnersUpOf(view)],
  // The entry of the pick. Its key is null if it fits no product.
  single: (view) => (view.references.pick ? [view.references.pick] : []),
  // The entries of the other products: the runners-up, and then the shortlist.
  others: (view) => [...view.references.runners_up, ...view.references.shortlist].filter((one) => !view.finalists.includes(one.key)),
  run: () => [{ key: null }],
};

// --- Words for the sentences --------------------------------------------------------------------------------------------------

const AND = new Intl.ListFormat("en-GB"); // a, b and c
/** What a person sees of a name between quotation marks. */
const lookOf = (one) => nameKey(quoted(one.shown));
/**
 * The name of a product or of a reference. A long name is cut, so two names can look the same. Then it is the whole of
 * "cited", which has the maker and, if that is not enough, a number.
 */
function nameOf(one, view) {
  const [look, key] = [lookOf(one), nameKey(one.shown)];
  const hasDouble = [...view.products, ...view.removed].some((other) => lookOf(other) === look && nameKey(other.shown) !== key);
  return hasDouble ? quoted(one.cited, Infinity) : quoted(one.shown);
}
const limitsOf = (product, result) => product.limits.filter((limit) => limit.result === result).map((limit) => quoted(limit.rule));
const limitWords = (rules) => plural(rules.length, "the limit ", "the limits ") + AND.format(rules);

/** Why a product was removed. The entry itself is a text of a page, so only the words of the limit print. */
function removalText(one, view) {
  const { recall, limit, cited } = view.removed[one.removed];
  // The reference can fit no product, and then only the removed product has a name of its own.
  const name = nameOf({ ...one, cited }, view);
  if (recall) return name + " was removed for a recall.";
  return name + (limit ? " breaks your limit " + quoted(limit.rule) + "." : " breaks a limit.");
}

/** The claims and the limit entries of a product that cite a wrong page. No page is asked for in an entry about a recall. */
function wrongPages(product, view, isWrong, one, more) {
  const numbers = (list, word) => list.filter(isWrong).map((entry) => placeOf(product, word, entry));
  const places = [
    ...numbers(product.evidence, "claim"),
    ...numbers(product.filter_results.filter((entry) => entry.recall !== true && entry.url !== null), "limit entry"),
  ];
  return places.length > 0 && nameOf(product, view) + ", " + AND.format(places) + " " + plural(places.length, one, more);
}

// --- What more than one part asks ------------------------------------------------------------------------------------------------

const RECOMMENDS = new Set(["RECOMMEND", "RECOMMEND_WITH_CAVEATS"]);
const FULL_DEPTHS = new Set(["standard", "deep"]);
const READ = new Set(["fetch", "browser", "api"]);
const isOpened = (claim) => claim.page === "opened";
const isIndependent = (claim) => claim.kind === "independent";

/** The kinds of pages that can test a safety product. A list of products or a comment in a shop is easy to buy. */
export const SAFETY_TEST_CLASSES = new Set(["professional_review", "independent_teardown", "video_review"]);
/**
 * The claims on independent pages of these classes that can prove a safety product. A page counts only if each claim about
 * the product that cites it has the flag true. A flag that is false, missing or another value excludes the page.
 */
export function safetyClaims(product, classes) {
  const isStated = (claim) => claim.independence_flag === true;
  const excluded = new Set(product.evidence.filter((claim) => !isStated(claim)).map((claim) => pageKey(claim.url)).filter(Boolean));
  return product.evidence.filter((claim) =>
    isIndependent(claim) && classes.has(claim.source_class) && isStated(claim) && !excluded.has(pageKey(claim.url)));
}
const testsOf = (product) => safetyClaims(product, SAFETY_TEST_CLASSES);

/** The first product in the order that is ahead of the pick or equal to it, or nothing. */
function rivalOnScore(view) {
  const pick = productOf(view, view.references.pick.key);
  if (!pick || pick.score === null) return null;
  const rival = view.order.map((key) => productOf(view, key)).find((one) => one !== pick &&
    (one.score > pick.score || (one.score === pick.score && one.sources.shown >= pick.sources.shown)));
  return rival ? { pick, rival, isHigher: rival.score > pick.score } : null;
}

/** The first product in the order that is better than the pick on the features, or nothing. Only a run with a pick has one. */
function rivalOnFeatures(view) {
  const [better] = view.levels.better;
  return better ? { pick: productOf(view, view.references.pick.key), rival: productOf(view, better.key), features: better.features } : null;
}

/** What the agent does if another product is ahead. "find" gives this product and the pick. */
const chooseOrSayWhy = (find) => (view) => {
  const { pick, rival } = find(view);
  return "choose " + nameOf(rival, view) + ", or say in pick_basis why " + nameOf(pick, view) + " is still the choice.";
};

/** Only a recommendation after full research needs a comparison of features. */
const needsFeatures = (view) => RECOMMENDS.has(view.outcome) && FULL_DEPTHS.has(view.depth.typed);

// --- The parts, the most important one first -----------------------------------------------------------------------------------------

const OR_NO_PICK = " If no product passes, set the outcome to INSUFFICIENT_EVIDENCE and take the pick out.";
const OR_UNKNOWN = " If you cannot open such a page, write unknown and lower the outcome.";

export const PARTS = [
  {
    id: "removed.pick", since: "0.2.0", about: "pick", tests: "single", what: "if the pick was removed",
    broken: (pick, view) => pick.removed !== null && removalText(pick, view),
    do: "first look for a better page. If it does not say otherwise, choose another product." + OR_NO_PICK,
    do_not: "delete the entry that removes the product.",
    example: '"Alder Quiet 5" was removed for a recall.',
  },
  {
    id: "removed.runner-up", since: "0.3.0", about: "record", tests: "others", what: "if a runner-up was removed",
    // Only an entry of the runners-up has a number here.
    broken: (one, view) => Number.isInteger(one.removed) && removalText(one, view),
    do: "first look for a better page. If it does not say otherwise, take the product out of runners_up. Its entry stays in candidates.",
    do_not: "delete the entry that removes the product.",
    example: '"Birch Hush" was removed for a recall.',
  },
  {
    id: "safety.test", since: "0.2.0", about: "pick", tests: "each", what: "the independent test of a safety product",
    broken: (product, view) => view.safety_relevant === true && testsOf(product).length === 0 &&
      "The record names no independent test of " + nameOf(product, view) + ".",
    do: "look for an independent test of this product, or choose a product that has one." + OR_NO_PICK,
    do_not: "change the class, the owner or a flag of a page to fit.",
    example: 'The record names no independent test of "Alder Quiet 5".',
  },
  {
    id: "safety.opened", since: "0.3.0", about: "pick", tests: "each", what: "if the independent test of a safety product was opened",
    broken: (product, view) => view.safety_relevant === true && !testsOf(product).some(isOpened) &&
      "No page of an independent test of " + nameOf(product, view) + " was opened.",
    do: "open the page of the test, or choose a product with a test that you can open." + OR_NO_PICK,
    do_not: "write that a page was opened if it was not.",
    example: 'No page of an independent test of "Alder Quiet 5" was opened.',
  },
  {
    id: "safety.stated", since: "0.3.0", about: "pick", tests: "run", what: "if this is a safety product",
    // It counts for each finalist, because nobody knows which one needs a test.
    broken: (_, view) => view.safety_relevant === null &&
      (view.finalists.length ? view.finalists : [null]).map((key) => ({ key, text: "The record does not say if this is a safety product." })),
    do: "write true or false into triage.safety_relevant. docs/triage.md says what a safety product is.",
    do_not: "write false only to pass this check.",
    example: "The record does not say if this is a safety product.",
  },
  {
    id: "price.max", since: "0.3.0", about: "pick", tests: "each", what: "the price limit",
    broken: (product, view) => view.price_limit.some((one) => one.key === product.key && one.result === "over") && {
      text: nameOf(product, view) + " costs " + product.price.text + " and your limit is " + view.budget.text + ".",
      withheld: nameOf(product, view) + " is above your price limit.",
    },
    do: "choose a product within the limit. If the buyer agreed to a higher limit, record it. The report will show the change.",
    do_not: "delete the offer or the limit.",
    example: '"Alder Quiet 5" costs 398 USD and your limit is 350 USD.',
  },
  {
    id: "outcome.enough", since: "0.2.0", about: "pick", tests: "run", what: "if there is enough evidence for a recommendation",
    broken: (_, view) => {
      if (!RECOMMENDS.has(view.outcome)) return null;
      const { typed } = view.depth;
      if (view.references.shortlist.length === 0 && FULL_DEPTHS.has(typed)) return "The shortlist is empty at " + typed + " depth.";
      if (view.order.length === 0) return "No product is left that this run can recommend.";
      return !view.order.some((key) => productOf(view, key).evidence.some(isIndependent)) && "No product that is left has an independent page.";
    },
    do: "do more research, or set the outcome to INSUFFICIENT_EVIDENCE and take the pick out.",
    do_not: "add an entry for something that you did not read.",
    example: "No product that is left has an independent page.",
  },
  {
    id: "outcome.no-pick", since: "0.2.0", about: "pick", tests: "run", what: "if the recommendation names a product",
    broken: (_, view) => RECOMMENDS.has(view.outcome) && !view.references.pick && view.tie.length === 0 &&
      "The record recommends a product, but it names no pick, and no products are tied.",
    do: "write the best product into pick, or set the outcome to INSUFFICIENT_EVIDENCE.",
    example: "The record recommends a product, but it names no pick, and no products are tied.",
  },
  {
    id: "outcome.plain", since: "0.3.0", about: "pick", tests: "each", what: "if a recommendation without caveats is permitted",
    broken: (product, view) => {
      if (view.outcome !== "RECOMMEND") return null;
      const rules = limitsOf(product, "not known");
      const gaps = [];
      if (rules.length) gaps.push("Discern does not know if it meets " + limitWords(rules));
      if (view.price_limit.some((one) => one.key === product.key && one.result === "not tested"))
        gaps.push("its price was not tested against your limit");
      return gaps.length > 0 && nameOf(product, view) + " is recommended without caveats, but " + gaps.join(", and ") + ".";
    },
    do: "open a page that gives the answer: the specification of the maker for a limit, an offer in the currency of the limit for the price." + OR_UNKNOWN,
    do_not: "write ok for a limit if the page does not say it.",
    example: '"Alder Quiet 5" is recommended without caveats, but Discern does not know if it meets the limit "folds small".',
  },
  {
    id: "tested.limits", since: "0.3.0", about: "pick", tests: "each", what: "if each limit has an entry",
    broken: (product, view) => {
      const rules = limitsOf(product, "not recorded");
      return rules.length > 0 && nameOf(product, view) + " has no entry for " + limitWords(rules) + ".";
    },
    do: "open a page that gives the answer, and add an entry with the kind and the exact words of the limit to filter_results." + OR_UNKNOWN,
    do_not: "take the limit out.",
    example: '"Alder Quiet 5" has no entry for the limit "folds small".',
  },
  {
    id: "tested.teardown", since: "0.3.0", about: "pick", tests: "single", what: "if the pick is in the shortlist",
    broken: (pick, view) => pick.key !== null && FULL_DEPTHS.has(view.depth.typed) && productOf(view, pick.key).shortlist.length === 0 &&
      nameOf(pick, view) + " is not in the shortlist.",
    do: "examine the pick like the other products of the shortlist and add it there, or choose a product of the shortlist.",
    do_not: "add an entry to the shortlist without the research.",
    example: '"Alder Quiet 5" is not in the shortlist.',
  },
  {
    id: "evidence.opened", since: "0.3.0", about: "pick", tests: "each", what: "if an independent page about the pick was opened",
    broken: (product, view) => !product.evidence.some((claim) => isIndependent(claim) && isOpened(claim)) &&
      "No independent page about " + nameOf(product, view) + " was opened.",
    do: "open an independent page about this product, or choose a product that has one." + OR_NO_PICK,
    do_not: "write that a page was opened if it was not.",
    example: 'No independent page about "Alder Quiet 5" was opened.',
  },
  {
    id: "order.score", since: "0.3.0", about: "pick", tests: "single", what: "if another product has a better score",
    broken: (_, view) => {
      const found = rivalOnScore(view);
      if (!found) return null;
      const { pick, rival, isHigher } = found;
      const text = isHigher
        ? nameOf(rival, view) + " has a higher score than " + nameOf(pick, view) + " (" + rival.score + " against " + pick.score + ")."
        : nameOf(rival, view) + " has the same score as " + nameOf(pick, view) + " (" + pick.score + ") and at least as many sources (" +
          rival.sources.shown + " against " + pick.sources.shown + ").";
      return { text, rival: rival.key, cause: isHigher ? "higher score" : "same score", features: [] };
    },
    do: chooseOrSayWhy(rivalOnScore),
    do_not: "change a score to fit the pick.",
    example: '"Birch Hush" has a higher score than "Alder Quiet 5" (0.9 against 0.8).',
  },
  {
    id: "order.features", since: "0.3.0", about: "pick", tests: "single", what: "if another product is better on the features",
    broken: (_, view) => {
      const found = rivalOnFeatures(view);
      if (!found) return null;
      const { pick, rival, features } = found;
      // The names stand here without quotation marks, so none of them may hold one.
      const names = features.map((name) => quoted(name).slice(1, -1)).join(", ");
      return {
        text: nameOf(rival, view) + " is better than " + nameOf(pick, view) + " on " + names + " and worse on nothing that is known.",
        rival: rival.key, cause: "features", features,
      };
    },
    do: chooseOrSayWhy(rivalOnFeatures),
    do_not: "change a level to fit the pick.",
    example: '"Birch Hush" is better than "Alder Quiet 5" on battery life and worse on nothing that is known.',
  },
  {
    id: "names.pick", since: "0.3.0", about: "pick", tests: "single", what: "if the pick fits one product",
    broken: (pick, view) => pick.state !== "resolved" && "The pick " + nameOf(pick, view) + " does not fit one product of this run.",
    do: "correct product, maker and durable_ids of the pick, so that all of them name one entry of candidates.",
    do_not: "change a candidate to fit the pick.",
    example: 'The pick "Fir Two" does not fit one product of this run.',
  },
  {
    id: "names.twice", since: "0.3.0", about: "product", tests: "run", what: "if a product stands two times in the record",
    broken: (_, view) => {
      const found = new Map(); // by the product, so that it has one sentence for all that is wrong
      const add = (key, id, one, words) => found.set(id, { key, name: nameOf(one, view), words: [...(found.get(id)?.words ?? []), words] });
      for (const { key, list, places } of view.copies) {
        const one = key === null ? view.references.shortlist.find((other) => other.place === places[0]) : productOf(view, key);
        add(key, key ?? places[0], one, "stands " + places.length + " times in the " + (list === "candidates" ? "list of candidates" : "shortlist"));
      }
      const { pick, runners_up: runnersUp } = view.references;
      if (pick && pick.key !== null && runnersUp.some((one) => one.key === pick.key)) add(pick.key, pick.key, pick, "is the pick and also a runner-up");
      return [...found.values()].map(({ key, name, words }) => ({ key, text: name + " " + AND.format(words) + "." }));
    },
    do: "keep one entry for each product, with the claims and the limit entries of all its copies. Take the pick out of runners_up.",
    do_not: "delete a claim, a recall or a broken limit.",
    example: '"Alder Quiet 5" stands 2 times in the list of candidates.',
  },
  {
    id: "names.other", since: "0.3.0", about: "record", tests: "others", what: "if each runner-up and each entry of the shortlist fits one product",
    broken: (one, view) => one.state !== "resolved" &&
      (one.place.startsWith("runners_up") ? "The runner-up " : "The shortlist entry ") + nameOf(one, view) + " does not fit one product of this run.",
    do: "correct product, maker and durable_ids of this entry, so that all of them name one entry of candidates. If the product is missing there, add it.",
    do_not: "delete an entry that names a recall or a broken limit.",
    example: 'The runner-up "Fir Two" does not fit one product of this run.',
  },
  {
    id: "names.offer", since: "0.3.0", about: "record", tests: "run", what: "if each offer fits one product",
    broken: (_, view) => {
      const wrong = view.references.offers.filter((offer) => offer.state !== "resolved");
      // A number names a product too, also without a name. Only an offer that names something can be in conflict.
      const named = wrong.filter((offer) => offer.named || offer.has_id || offer.state === "in conflict").length;
      const count = (number, one, more) => number > 0 && number + plural(number, " offer " + one, " offers " + more);
      const parts = [
        count(wrong.length - named, "names no product", "name no product"),
        count(named, "names a product that does not fit one product of this run", "name a product that does not fit one product of this run"),
      ].filter(Boolean);
      return parts.length > 0 && parts.join(", and ") + ".";
    },
    do: "write product and maker of each offer as they stand in candidates.",
    do_not: "give an offer to a product that it is not for.",
    example: "1 offer names no product.",
  },
  {
    id: "citation.unlisted", since: "0.3.0", about: "product", tests: "each, others", what: "if each cited page is in the list of pages",
    broken: (product, view) => wrongPages(product, view, (entry) => entry.page === "unlisted",
      "cites a page that is not in the list of pages of this run.", "cite pages that are not in the list of pages of this run."),
    do: "correct the address, open the right page, or remove the claim.",
    do_not: "add an address that this run did not see.",
    example: '"Alder Quiet 5", claim 2 cites a page that is not in the list of pages of this run.',
  },
  {
    id: "citation.failed", since: "0.3.0", about: "product", tests: "each, others", what: "if a cited page failed",
    broken: (product, view) => wrongPages(product, view, (entry) => entry.page === "failed" && READ.has(entry.access_tier),
      "says that a page was opened, but the page failed.", "say that a page was opened, but the page failed."),
    do: "open another page that says the same, or remove the claim.",
    do_not: "take the page out of the list of failed pages, if it did fail.",
    example: '"Alder Quiet 5", claim 2 says that a page was opened, but the page failed.',
  },
  {
    id: "triage.safety", since: "0.3.0", about: "pick", tests: "run", what: "the research depth of a safety product",
    broken: (_, view) => view.safety_relevant === true && view.depth.typed === "light" && "The research depth is light, and this is a safety product.",
    do: "do the research that the signals ask for, and then correct triage.depth.",
    do_not: "change only the word for the depth.",
    example: "The research depth is light, and this is a safety product.",
  },
  {
    id: "triage.depth", since: "0.3.0", about: "record", tests: "run", what: "the research depth",
    broken: (_, { depth }) => (depth.steps_less > 1 || (depth.steps_less === 1 && depth.reason === null)) &&
      "The research depth is " + depth.typed + ", and the signals say " + depth.table + ".",
    do: "do the research that the signals ask for. For one step less, a reason in triage.depth_reason is enough.",
    do_not: "change a signal to fit the depth.",
    example: "The research depth is light, and the signals say standard.",
  },
  {
    id: "features.list", since: "0.3.0", about: "record", tests: "run", what: "the feature list",
    broken: (_, view) => {
      if (!needsFeatures(view)) return null;
      const { list, features } = view.levels;
      if (list.twice.length) return list.twice.map((name) => "The feature " + quoted(name) + " stands two times in the list.");
      // A name of signs that nobody sees is no feature.
      const named = features.filter(({ name }) => nameKey(name)).length;
      const count = named < 3 ? named : list.count;
      const number = count === 0 ? "no feature" : count + plural(count, " feature", " features");
      return (count < 3 || count > 6) && "The agent listed " + number + " to compare. The method asks for 3 to 6 different ones.";
    },
    do: "write 3 to 6 different features from the buyer's words.",
    do_not: "add a feature to fit the pick.",
    example: "The agent listed 2 features to compare. The method asks for 3 to 6 different ones.",
  },
  {
    id: "features.compared", since: "0.3.0", about: "record", tests: "run", what: "if two products were compared",
    broken: (_, view) => {
      const { compared } = view.levels;
      // A product that was removed was looked at too.
      if (!needsFeatures(view) || compared.length + view.removed.length > 1) return null;
      return compared.length ? "Only " + nameOf(productOf(view, compared[0]), view) + " was compared." : "No product was compared.";
    },
    do: "compare one more product, or lower the outcome.",
    example: 'Only "Alder Quiet 5" was compared.',
  },
  {
    id: "features.levels", since: "0.3.0", about: "record", tests: "each", what: "the levels of the pick",
    broken: (product, view) => needsFeatures(view) && view.levels.cells[product.key].every((cell) => cell.level === null) &&
      "No level is known for " + nameOf(product, view) + ".",
    do: "name the feature in a claim that supports a level. If no page says anything, set level to null, write an unknown_reason (not_found, blocked, conflict or not_checked) and lower the outcome.",
    do_not: "type a level that no claim supports.",
    example: 'No level is known for "Alder Quiet 5".',
  },
];

// --- Testing the parts --------------------------------------------------------------------------------------------------------------------

const ruleOf = (part) => part.id.split(".")[0];

/** Below 0 if version "a" comes before "b". Only the three numbers count, so 0.3.0-dev is 0.3.0. */
function compareVersions(a, b) {
  const [one, other] = [a, b].map((version) => version.match(/\d+/g).slice(0, 3).map(Number));
  return one.map((number, i) => number - other[i]).find((difference) => difference !== 0) ?? 0;
}
const applies = (part, version) =>
  compareVersions(part.since, version) <= 0 && (part.until === undefined || compareVersions(version, part.until) < 0);

/** Everything that breaks the part. "ran" is false if it could not be tested, also if it stopped at one product only. */
function testPart(part, view) {
  try {
    const found = OBJECTS[part.tests](view).flatMap((one) =>
      [part.broken(one, view) || []].flat().map((what) => ({ key: one.key, ...(typeof what === "string" ? { text: what } : what) })));
    return { part, ran: true, found, action: found.length > 0 && typeof part.do === "function" ? part.do(view) : part.do };
  } catch {
    return { part, ran: false, found: [], action: "" };
  }
}

const NOT_RUN = "correct a value of a wrong type, if there is one. If there is none, run finish.";
const notRun = (id, about, what) =>
  ({ part: id, about, products: [], text: "Discern could not test " + what + ".", do: NOT_RUN, do_not: null });

/** The entries of one part for the list of broken parts: at most one about the pick and one about the record. */
function entriesOf({ part, ran, found, action }, view, withheld) {
  if (!ran) return [notRun(part.id, part.about === "record" && ruleOf(part) !== "removed" ? "record" : "pick", part.what)];
  const aboutOf = (key) => (part.about !== "product" ? part.about : view.finalists.includes(key) ? "pick" : "record");
  // Finalists, then runners-up, then all others. A list of products keeps its order.
  const order = [...view.finalists, ...runnersUpOf(view).map((one) => one.key), ...view.products.map((one) => one.key)];
  const placeOf = (key) => (key === null ? order.length : order.indexOf(key));
  return ["pick", "record"].flatMap((about) => {
    const own = found.filter((one) => aboutOf(one.key) === about).sort((a, b) => placeOf(a.key) - placeOf(b.key));
    return own.length === 0 ? [] : [{
      part: part.id, about,
      products: [...new Set(own.map((one) => one.key))].filter((key) => key !== null),
      text: [...new Set(own.map((one) => (withheld && one.withheld) || one.text))].join(" "),
      do: action, do_not: part.do_not ?? null,
    }];
  });
}

// --- What the report shows -------------------------------------------------------------------------------------------------------------------

const WITHHELD = new Set(["failed", "insufficient", "removed", "unmatched", "unproven", "none"]);

/**
 * The state of the run, if price, shops and reasons are withheld, and one label for each product of the view. "tested" is
 * the list of testPart. A part about safety that could not run says nothing about a product, so it gives no label.
 */
function displayPolicy(view, tested) {
  const { pick, runners_up: runnersUp } = view.references;
  const unproven = new Set(tested.filter(({ part }) => ruleOf(part) === "safety").flatMap(({ found }) => found.map((one) => one.key)));
  const stateOf = () => {
    if (tested.some(({ part, ran }) => !ran && ["removed", "safety"].includes(ruleOf(part)))) return "failed";
    if (view.outcome === "INSUFFICIENT_EVIDENCE") return "insufficient";
    if (pick && pick.removed !== null) return "removed";
    if (pick && pick.state !== "resolved") return "unmatched";
    if (view.finalists.some((key) => unproven.has(key))) return "unproven";
    return ["none", "pick"][view.finalists.length] ?? "tie";
  };
  const policy = stateOf();
  const labelOf = ({ key, removed }) => {
    if (removed) return "";
    if (view.finalists.includes(key)) {
      if (unproven.has(key)) return "not recommended";
      if (view.finalists.length > 1) return "tied";
      return policy === "pick" ? "pick" : "";
    }
    return runnersUp.some((one) => one.key === key) ? "runner-up" : "";
  };
  return {
    policy,
    withheld: WITHHELD.has(policy) && (view.switches.WITHHOLD_WHEN_UNSAFE || !["removed", "unproven"].includes(policy)),
    labels: view.products.map((product) => ({ key: product.key, label: labelOf(product) })),
  };
}

// --- Notes for the agent. A note is never a rule ----------------------------------------------------------------------------------------------

const NOTE_ORDER = ["coverage", "address", "sources", "removal", "maker-name", "limit", "return", "feature", "similar-name", "country", "recipient"];

const SEARCH_MORE = "Search for what is missing, if the budget permits it. Put no name of a person and no word about health into a query.";

/** The list that "make" gives. If it throws, nothing: one note that cannot be made stops no other one. */
function listOrNothing(make) {
  try { return make(); } catch { return []; }
}

/** The part of an address behind "%" as letters, sign by sign. A code that is no letter stays. A plus stands for a space. */
const decoded = (address) => address.replace(/\+/g, " ").replace(/%[0-7][0-9a-f]|%[c-f][0-9a-f](?:%[89ab][0-9a-f])+/gi, (codes) => {
  try { return decodeURIComponent(codes); } catch { return codes; }
});

/**
 * Does the text hold the whole name, word by word and in any web spelling, as makers are compared? A word stands before the
 * text, because makersFit also says yes if the name holds the text.
 */
const holdsName = (text, name) => hostKeys(name).length > 0 && makersFit("text " + text, name);

/** A function that says if a query or an address holds the name of the person who gets the product. */
export const recipientTest = ({ type, name }) => (text) => type === "recipient" && name !== null && [text, decoded(text)].some((one) => holdsName(one, name));

function namesRecipient(view) {
  if (view.beneficiary.type !== "recipient") return false;
  // Words can stand behind the address in the lists of pages, and in the source of an entry against a product.
  const firstWord = (entry) => entry.trim().split(/\s/, 1)[0];
  const pages = [...view.search.hit, ...view.search.failed].map(firstWord);
  // Such a source can also be a name or a title.
  const sources = view.products.flatMap((product) => product.counterevidence ?? []).map((entry) => firstWord(entry.source ?? ""))
    .filter((word) => /^https?:\/\//i.test(word));
  const cited = view.products.flatMap((product) => [...product.evidence, ...product.filter_results]);
  const addresses = [
    ...pages, ...sources, ...[...cited, ...view.references.offers].flatMap((entry) => entry.url ?? []), ...view.removed.flatMap((one) => one.address ?? []),
  ];
  return [...view.search.queries, ...addresses].some(recipientTest(view.beneficiary));
}

function notesOf(rec, view, parts, returns) {
  const others = () => {
    const known = [...finalistsOf(view), ...runnersUpOf(view)];
    return view.products.filter((product) => !known.includes(product));
  };
  const notes = [
    ...listOrNothing(() => coverageViolations(rec).map((text) => ({ id: "coverage", text: fileText(text), do: SEARCH_MORE }))),
    // A wrong page of a product that nobody recommends breaks no rule.
    ...listOrNothing(() => others().flatMap((product) => parts.filter((part) => ruleOf(part) === "citation").flatMap((part) => listOrNothing(() => {
      const text = part.broken(product, view);
      return text ? [{ id: "address", text, do: part.do }] : [];
    })))),
    ...listOrNothing(() => [...view.notes]),
    ...listOrNothing(() => [...view.levels.notes]),
    ...listOrNothing(() => [...new Set((returns ?? []).filter((one) => one?.shape_ok === false).map((one) => one.name))].map((name) => ({
      id: "return", text: "The helper return " + quoted(name) + " has a wrong form or could not be read.",
      do: "Copy each recall and each broken limit that return printed. Use nothing else from it. Do the step one more time, if you did not do that yet.",
    }))),
    ...listOrNothing(() => (namesRecipient(view)
      ? [{ id: "recipient", text: "The recipient's name stands in a query or an address.", do: "Search for a property, not for a person." }] : [])),
  ];
  return notes.sort((a, b) => NOTE_ORDER.indexOf(a.id) - NOTE_ORDER.indexOf(b.id));
}

// --- The result --------------------------------------------------------------------------------------------------------------------------------------

/**
 * The line about recalls, and each removal for a recall. They stay also if nothing else can be shown. A pick that fits no
 * product has the line too, because the buyer reads its name.
 */
const recallsOf = (view) =>
  [...(view.finalists.length || view.references.pick ? [view.recall_line] : []), ...view.removed.filter((one) => one.recall).map((one) => one.line)].filter(Boolean);

/** The result for a record that could not be tested, or whose outputs could not be made. */
export const resultNotTested = (recalls = []) => ({
  view: null, state: "warning", broken: [notRun("check.failed", "pick", "this record")], notes: [], policy: "failed", withheld: true,
  labels: [], basis: [], recalls,
});

/**
 * Tests a record. It never throws and never changes the record.
 *
 * version: the version that saved the run, and for a draft and a new save the running one. The record never decides it.
 * returns: the list of helper returns, [{ name, shape_ok }], or nothing.
 * switches, parts, derive, policy: for tests only.
 *
 * The result:
 *   view      the view of derive.mjs, or null if the record could not be tested
 *   state     warning: a broken part is about the pick. record: all are about the record. old: none is broken, and the run
 *             is older than most parts. ok: none is broken
 *   broken    [{ part, about, products, text, do, do_not }], the most important one first. about is pick or record,
 *             products holds keys, do_not can be null
 *   notes     [{ id, text, do }] for the agent
 *   policy    failed, insufficient, removed, unmatched, unproven, pick, tie or none
 *   withheld  true if the report shows no price, no shop and no reason of a finalist
 *   labels    [{ key, label }], one for each product. label: not recommended, pick, tied, runner-up or empty
 *   basis     [{ part, rival, cause, features, kind, note }], one for each part that the basis of the pick silences
 *   recalls   texts for the buyer
 */
export function evaluate(rec, { version, returns, switches, parts = PARTS, derive = deriveView, policy = displayPolicy } = {}) {
  let recalls = [];
  try {
    const view = derive(rec, { version, switches });
    recalls = listOrNothing(() => recallsOf(view));
    const inUse = parts.filter((part) => applies(part, view.version));
    const basis = [];
    const tested = inUse.map((part) => {
      const result = testPart(part, view);
      const silenced = view.pick_basis ? result.found.filter((one) => one.rival) : [];
      basis.push(...silenced.map(({ rival, cause, features }) => ({ part: part.id, rival, cause, features, ...view.pick_basis })));
      return { ...result, found: result.found.filter((one) => !silenced.includes(one)) };
    });
    const display = policy(view, tested);
    const entries = tested.flatMap((one) => entriesOf(one, view, display.withheld));
    const broken = ["pick", "record"].flatMap((about) => entries.filter((one) => one.about === about));
    return {
      view, state: broken[0] ? { pick: "warning", record: "record" }[broken[0].about] : view.old ? "old" : "ok",
      broken, notes: notesOf(rec, view, inUse, returns), policy: display.policy, withheld: display.withheld, labels: display.labels,
      basis, recalls,
    };
  } catch {
    return resultNotTested(recalls);
  }
}
