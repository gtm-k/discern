// In-run candidate comparison model (Discern v2.1 — the ONLY place comparison logic lives).
// (design: prd/discern/specs/2026-07-03-tui-candidate-comparison-design.md §4/§6a/§7.)
//
// buildComparison(result) is a PURE function: no I/O, no rendering. It takes the result of evaluate (rules.mjs) and reads
// only its view: one row for each product, with the values that the report shows. It works out the four quality axes,
// the status of each product, the counts, dealbreaker_rules and radar_default. The store writer persists the result as a
// sidecar (runs/<id>.compare.json) governed by schemas/store-compare.schema.json; the Go viewer only plots it (never
// recomputes a score or a cut).
//
// What is removed, and why, comes from the view (derive.mjs), as in the report and in the features file. So these outputs
// can never disagree on it.

import { fileText, quoted } from "./clean.mjs";
import { signedNeed } from "./lines.mjs";

/** A valid record element: a plain object, not null and not an array. Filters untrusted input. */
const isRecord = (o) => !!o && typeof o === "object" && !Array.isArray(o);

/** The record is fine, but no comparison can be made from it. The message is a reason for a person. */
export class ComparisonUnavailable extends Error {}

/**
 * Fail closed on a missing or repeated product name, and on a name that fits no product. The viewer finds a row by its
 * name and refuses a file in which two are equal, and a row for a name that fits no product cannot be made. The names of
 * the view count, before a maker or a number was added to them.
 */
function assertNamesFit({ products, references }) {
  const names = products.map((product) => product.name);
  const twice = names.find((name, i) => name && names.indexOf(name) !== i);
  if (twice !== undefined) throw new ComparisonUnavailable(`more than one product has the name ${quoted(twice)}`);
  if (names.includes("")) throw new ComparisonUnavailable("a product has no name");
  const lists = [["pick", [references.pick].filter(Boolean)], ["runner-up", references.runners_up], ["shortlist entry", references.shortlist]];
  for (const [what, list] of lists)
    for (const { state, shown } of list)
      if (state !== "resolved") throw new ComparisonUnavailable(`the ${what} ${quoted(shown)} does not fit one product of this run`);
}

/** The four fixed comparison axes (Phase 1 evidence-quality aggregates). Constant across every run. */
export const AXES = ["fundamentals", "consensus", "evidence", "clean"];

// Clean-axis penalty weights. The ORDERING is the contract (design §4): recall > defect === reliability
// > dissent > other; the magnitudes are tunable. `dealbreaker` never appears here — it disqualifies the
// item (§6a) instead of penalizing its Clean score.
export const CLEAN_PENALTY = { recall: 0.5, defect: 0.25, reliability: 0.25, dissent: 0.15, other: 0.1 };

/** Mean of the shown confidence of a product's claims. A claim without a value counts as 0, and no claim gives 0. */
const meanConfidence = ({ evidence }) => (evidence.length ? evidence.reduce((sum, one) => sum + (one.confidence.shown ?? 0), 0) / evidence.length : 0);

/**
 * Clean score = clamp(1 - Σ penalty(kind), 0, 1) over a shortlist item's counterevidence[].
 * `dealbreaker` contributes 0 (it disqualifies). An unknown/malformed kind falls to the smallest
 * (`other`) penalty. Empty counterevidence -> 1.0. Exported for the penalty-ordering unit test.
 */
export function cleanScore(counterevidence) {
  const ces = (Array.isArray(counterevidence) ? counterevidence : []).filter(isRecord);
  let penalty = 0;
  for (const ce of ces) {
    if (ce.kind === "dealbreaker") continue; // structural exclusion, not a Clean penalty
    penalty += CLEAN_PENALTY[ce.kind] ?? CLEAN_PENALTY.other;
  }
  return Math.max(0, Math.min(1, 1 - penalty));
}

/**
 * Map the reason of an old entry to the specific dealbreaker RULE it violated (design D3). Such an entry carries
 * no structured link, so compute it honestly and NEVER fabricate:
 *   - exactly one rule -> that rule;
 *   - otherwise the rule whose lowercased tokens best overlap the reason detail;
 *   - no rules, or no overlap when ambiguous -> null.
 */
function matchDealbreakerRule(reason, list) {
  if (list.length === 0) return null;
  if (list.length === 1) return list[0];
  if (typeof reason !== "string" || !reason.length) return null;
  const tokens = (s) => new Set(s.toLowerCase().match(/[a-z0-9]+/g) ?? []);
  const reasonTokens = tokens(reason);
  let best = null;
  let bestScore = 0;
  for (const rule of list) {
    let overlap = 0;
    for (const t of tokens(rule)) if (reasonTokens.has(t)) overlap++;
    if (overlap > bestScore) { bestScore = overlap; best = rule; }
  }
  return bestScore > 0 ? best : null; // ambiguous with no token overlap -> null, never a guess.
}

/**
 * The words of the limit that removed a product. A recall breaks none, and neither does an entry that fits no limit. Only a
 * dealbreaker of the older kind, in the counterevidence, finds its limit by the words of its detail.
 * The rule must belong to the entry that gave the reason, so the view holds its words and nobody looks for it a second time.
 */
function brokenRule({ limit, old_words }, rules) {
  if (limit) return fileText(limit.rule);
  return old_words === null ? null : matchDealbreakerRule(old_words, rules);
}

// Canonical emit order: pick -> runner_up -> eligible -> not_shortlisted -> disqualified (removed last).
const STATUS_ORDER = { pick: 0, runner_up: 1, eligible: 2, not_shortlisted: 3, disqualified: 4 };

/**
 * Build the comparison sidecar model from the result of evaluate. Pure. Throws ComparisonUnavailable if the names of the
 * record cannot be joined. The `id` field is left empty for the store writer to stamp. All text in the result is clean
 * (fileText).
 */
export function buildComparison({ view, state, policy }) {
  assertNamesFit(view);
  const dealbreaker_rules = view.limits.filter((limit) => limit.kind === "dealbreaker").map((limit) => fileText(limit.rule));
  const removals = new Map(view.removed.map((one) => [one.key, one]));
  const runners = view.references.runners_up.map((one) => one.key);

  /** Removed is tested first, and a finalist is the pick only if the report shows it as one. */
  const statusOf = ({ key, shortlist }) => {
    if (removals.has(key)) return "disqualified";
    if (view.finalists.includes(key)) return policy === "pick" ? "pick" : "eligible";
    if (runners.includes(key)) return "runner_up";
    return shortlist.length ? "eligible" : "not_shortlisted";
  };

  // Normalization scope (design §4): the max is taken over the products that were not removed, so a
  // removed one — even one with the highest recurrence — can never distort the radar's consensus scale.
  const inUse = view.products.filter(({ key }) => !removals.has(key));
  const maxRecurrence = Math.max(0, ...inUse.map((product) => product.sources.shown));

  const items = view.products.map((product) => {
    const removal = removals.get(product.key);
    const { shown } = product.sources;
    return {
      product: fileText(product.shown),
      maker: fileText(product.maker),
      status: statusOf(product),
      disqualified_reason: removal ? fileText(removal.text) : null,
      dealbreaker_rule: removal ? brokenRule(removal, dealbreaker_rules) : null,
      durable_unresolved: product.id_unresolved,
      scores: {
        fundamentals: product.score, // null when not shortlisted (honesty rule §4) — never 0
        consensus_raw: shown, // always present; the tableau shows the raw count
        consensus_norm: removal ? null : (maxRecurrence > 0 ? shown / maxRecurrence : 0),
        evidence: meanConfidence(product),
        // An empty list means "looked, found nothing". No list means that nobody recorded a look: not a 1.0.
        clean: !removal && product.counterevidence !== null ? cleanScore(product.counterevidence) : null,
      },
    };
  });
  items.sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]);

  // radar_default (design §5.6): [pick, rival], rival = highest-fundamentals non-pick item that was not removed (one
  // without a score is no rival). No pick or no rival -> <2 series and the Go viewer disables the radar. A pick without
  // a score (a light run, or a pick that is not shortlisted) gives NO series: the viewer refuses a file
  // that asks it to plot a missing score, and the rival alone would stand in the place of the pick.
  const series = [];
  const pickItem = items.find((it) => it.status === "pick");
  if (pickItem && pickItem.scores.fundamentals !== null) {
    series.push(pickItem.product);
    const rival = items
      .filter((it) => it.status !== "pick" && it.status !== "disqualified" && it.scores.fundamentals !== null)
      .sort((a, b) => b.scores.fundamentals - a.scores.fundamentals)[0];
    if (rival) series.push(rival.product);
  }

  return {
    id: "", // stamped by the store writer (recordRun / rebuildIndex)
    need: signedNeed(view.need, state),
    axes: [...AXES],
    dealbreaker_rules,
    counts: { considered: items.length, eligible: inUse.length, removed: items.length - inUse.length },
    radar_default: { series },
    items,
  };
}
