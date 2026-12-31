// Discern Phase 3 decision engine (docs: skills/discern/SKILL.md steps 7-12; docs/definitions.md §3-§6).
//
// The functions that take a raw record read their answers from the computed view (derive.mjs), so the count of sources,
// the removals, the order and the confidence are worked out in one place only. They work as for a run of 0.2.0.
//
// Scoring constants below encode the DIRECTION of the value framework / gift branches for the offline eval
// harness (definitions.md §4-§5); production rationale is the skill agent's judgment, but the harness must
// prove the rules move the pick the right way.

import { claimConfidence, derive } from "./derive.mjs";
import { rankCandidates } from "./grid.mjs";
import { isRecord, listOf, typedText } from "./identity.mjs";
import { isRecall } from "./limits.mjs";
import { SAFETY_TEST_CLASSES, safetyClaims } from "./rules.mjs";

const RETURN_BONUS = 0.05;   // gift branch: returnability is weighted up (definitions.md §5.4).
const HANDMADE_BONUS = 0.1;  // value framework: handmade/local = value (definitions.md §4).
const MARKUP_PENALTY = 0.1;  // value framework: reject markup without substance (definitions.md §4).

// --- Per-claim confidence calibration (definitions.md §3 + §6) -------------------------------------

/**
 * Returns a violation string when a single claim's confidence is missing or miscalibrated, else null. The rule itself is
 * claimConfidence of the view: a claim breaks it exactly when the view would lower the value.
 * @param {object} claim - an evidence item (claim_confidence, independence_flag, affiliate_or_sponsored_flag, provenance).
 * @param {{unresolved?: boolean, recurrence?: number}} ctx - owning-candidate context (unresolved identity, cluster count).
 */
export function claimConfidenceViolation(claim, ctx = {}) {
  const c = claim?.claim_confidence;
  if (typeof c !== "number" || Number.isNaN(c)) return "missing or non-numeric claim_confidence";
  if (c < 0 || c > 1) return `claim_confidence ${c} out of range [0,1]`;
  const { source_class, access_tier } = claim.provenance ?? {};
  const page = access_tier === "search" ? "search" : "opened";
  return lowering(claimConfidence(c, { ...claim, source_class, access_tier, page, counts: true }, { unresolved: ctx.unresolved, sources: ctx.recurrence }));
}

const lowering = ({ shown, typed, reason }) => (typed > shown ? `claim_confidence ${typed} is above ${shown}: ${reason}` : null);

/** All per-claim calibration violations across a Recommendation Object (empty array = all calibrated). */
export function confidenceViolations(rec) {
  return derive(rec).products.flatMap((product) => product.evidence.flatMap(({ confidence }) => {
    const violation = confidence.typed === null ? "missing or non-numeric claim_confidence, or out of range [0,1]" : lowering(confidence);
    return violation ? [`${product.shown}: ${violation}`] : [];
  }));
}

// --- Grid / pick (invariant R1) -------------------------------------------------------------------

/**
 * The rows of the grid as [product, row, entries]: the product of the view, or null for an entry of the shortlist that fits
 * no product, and the places of the shortlist entries that the row stands for.
 */
export function gridOf(rec) {
  const view = derive(rec);
  const record = isRecord(rec) ? rec : {};
  const nameOf = (entry) => typedText(entry?.product);
  const rowOf = (product, name) => {
    const removal = view.removed.find((one) => one.key === product.key);
    return {
      product: name,
      maker: product.maker || undefined,
      fundamentals_score: product.score ?? 0,
      recurrence_over_clusters: product.sources.shown,
      recalled: removal?.recall === true,
      disqualified: removal?.recall === false,
      joinMissing: false,
    };
  };
  if (!view.references.shortlist.length)
    return { view, rows: view.products.map((product) => [product, rowOf(product, nameOf(record.candidates[product.candidates[0]])), []]) };
  const rows = view.references.shortlist.flatMap(({ key, index }) => {
    const entry = record.shortlist[index];
    const product = view.products.find((one) => one.key === key);
    if (product) return product.shortlist[0] === index ? [[product, rowOf(product, nameOf(entry)), product.shortlist]] : [];
    const against = listOf(entry.counterevidence).filter(isRecord);
    const recalled = against.some((one) => isRecall({ kind: one.kind, detail: one.detail, result: "breaks" }));
    return [[null, {
      product: nameOf(entry), maker: undefined, fundamentals_score: entry.fundamentals_card?.fundamentals_score ?? 0, recurrence_over_clusters: 0,
      recalled, disqualified: !recalled && against.some((one) => one.kind === "dealbreaker"), joinMissing: true,
    }, [index]]];
  });
  return { view, rows };
}

/**
 * The rows that the grid ranks: one for each product of the shortlist, or of all candidates before there is a shortlist,
 * with the flags "recalled", "disqualified" and "joinMissing" (the entry fits no candidate).
 */
export function rankingModel(rec) {
  return gridOf(rec).rows.map(([, row]) => row);
}

/** Shortlist items that point to no single candidate. Surfaced, so that nobody ranks one of them by accident. */
export function shortlistJoinViolations(rec) {
  return derive(rec).references.shortlist.filter((one) => one.state !== "resolved")
    .map((one) => `${one.shown}: ${one.state === "in conflict" ? "its name and its number or maker point to different candidates" : "no single matching candidate"}`);
}

/**
 * Choose the front-runner under invariant R1 among the products that were not removed. A genuine tie (equal on BOTH
 * fundamentals and recurrence) yields NO sole pick — `pick` is null and the tied finalists are returned in `tiedPicks` so the
 * caller must present the judgment call (SKILL.md step 9), never inherit an arbitrary array-order winner. Two equal first
 * products without a score are no tie, but they give no pick either.
 */
export function choosePick(rec) {
  const { pick, tiedPicks, ranked, tie } = choose(rec);
  return { pick, tiedPicks, ranked, tie };
}

function choose(rec) {
  const { view, rows } = gridOf(rec);
  const open = rows.filter(([product]) => product !== null && !product.removed);
  const found = new Map(open.map(([product, row]) => [row, product]));
  const ranked = rankCandidates(open.map(([, row]) => row));
  const products = ranked.map((row) => found.get(row));
  const same = (one, other) => one.score === other.score && one.sources.shown === other.sources.shown;
  const chosen = ({ product, maker }) => ({ product, maker });
  const tiedPicks = ranked.filter((row) => view.tie.includes(found.get(row).key)).map(chosen);
  const isOpen = products.length > 1 && same(products[0], products[1]);
  return { pick: ranked.length && !isOpen ? chosen(ranked[0]) : null, tiedPicks, ranked, tie: tiedPicks.length > 0, products, view };
}

// --- Outcome engine (definitions.md §1, §5; SKILL.md step 12) --------------------------------------

// Substantive independent source-classes that satisfy the safety "fundamentals" bar. Editorial roundups
// and retailer user-reviews are deliberately excluded — too gameable to clear a safety category alone. So is a
// specification of the maker, because it is not independent.
const SAFETY_FUNDAMENTALS_CLASSES = SAFETY_TEST_CLASSES;

const isEndorsed = (product) => product.evidence.some((claim) => claim.kind === "independent" && claim.independence_flag === true);

/**
 * Derive the outcome FAMILY and reason_code from a Recommendation Object's evidence state. The engine
 * owns the safety-critical boundary (RECOMMEND-family vs INSUFFICIENT_EVIDENCE) deterministically; the
 * RECOMMEND vs RECOMMEND_WITH_CAVEATS nuance stays a skill/human judgment on caveat materiality.
 * @returns {{family: "RECOMMEND"|"INSUFFICIENT_EVIDENCE", reason_code: string, tie: boolean}}
 */
export function decideOutcome(rec) {
  const { tie, products, view } = choose(rec);
  const insufficient = (reason_code) => ({ family: "INSUFFICIENT_EVIDENCE", reason_code, tie });

  // Safety: the RECOMMENDED product(s) — not some other one — must rest on independent fundamentals.
  if (view.safety_relevant === true) {
    const finalists = tie ? products.filter((product) => view.tie.includes(product.key)) : products.slice(0, 1);
    const isBacked = (product) => safetyClaims(product, SAFETY_FUNDAMENTALS_CLASSES).length > 0;
    if (!finalists.length || !finalists.every(isBacked)) return insufficient("UNSAFE_BRAND_PROXY");
  }
  // No product remains to recommend. Checked before the endorsements, so that "no product" reads as absence
  // (THIN_EVIDENCE), not as evidence disagreement (NO_CONSENSUS).
  if (!products.length) return insufficient("THIN_EVIDENCE");
  // No independent endorsement among the RECOMMENDABLE products -> no consensus to stand on.
  if (!products.some(isEndorsed)) return insufficient("NO_CONSENSUS");
  // No source at all, or no shortlist to compare. A light run needs no shortlist.
  const isCompared = view.references.shortlist.length > 0 || view.depth.typed === "light";
  if (!isCompared || !products.some((product) => product.sources.shown >= 1)) return insufficient("THIN_EVIDENCE");

  return { family: "RECOMMEND", reason_code: "NONE", tie };
}

// --- Value & preference filter + beneficiary switch (definitions.md §4, §5) ------------------------

/**
 * The hard filters that apply for a beneficiary (definitions.md §5.1):
 *   - self      -> the self profile's filters.
 *   - recipient -> the recipient profile's OWN filters, plus any self-profile filter explicitly marked
 *                  applies_to_gifts=true. Self-only filters (applies_to_gifts falsy) do NOT transfer.
 */
export function applicableHardFilters(selfProfile, recipientProfile, beneficiaryType) {
  if (beneficiaryType === "recipient") {
    const own = recipientProfile?.hard_filters ?? [];
    const transferred = (selfProfile?.hard_filters ?? []).filter((f) => f.applies_to_gifts === true);
    return [...own, ...transferred];
  }
  return selfProfile?.hard_filters ?? [];
}

/** Structured hard-filter match against a candidate's attributes (a disallow-list or an equals test). */
function disqualifies(candidate, filter) {
  const m = filter?.match;
  if (!m) return false;
  const value = candidate[m.attribute];
  if (Array.isArray(m.disallow)) return m.disallow.includes(value);
  if (Object.prototype.hasOwnProperty.call(m, "equals")) return value === m.equals;
  return false;
}

/**
 * Run the value/preference filter + R1 ranking for one beneficiary over a flat candidate set. Applies, in
 * order: the active beneficiary's hard filters (disqualifying), then the active profile's VALUE FRAMEWORK
 * (handmade/local up, unjustified markup down — definitions.md §4) and, in the gift branch, returnability
 * (definitions.md §5.4). The active profile is the recipient's for gifts, the self's otherwise — so the
 * recipient's taste, not the buyer's, shapes a gift.
 */
export function runBeneficiaryDecision(candidates, { selfProfile, recipientProfile }, beneficiaryType) {
  const filters = applicableHardFilters(selfProfile, recipientProfile, beneficiaryType);
  const isGift = beneficiaryType === "recipient";
  const active = isGift ? recipientProfile : selfProfile;
  const vf = active?.value_framework ?? {};

  const disqualified = [];
  const survivors = [];
  for (const c of candidates) {
    if (filters.some((f) => disqualifies(c, f))) disqualified.push(c.product);
    else survivors.push(c);
  }

  const scored = survivors
    .map((c) => {
      let score = c.fundamentals_score ?? 0;
      if (vf.prefers_handmade_local && c.handmade_local) score += HANDMADE_BONUS; // §4 handmade/local = value
      if (vf.markup_tolerance === "low" && c.high_markup) score -= MARKUP_PENALTY; // §4 reject markup w/o substance
      if (isGift && c.returnable) score += RETURN_BONUS;                           // §5.4 returnability weighted
      return { product: c.product, score };
    })
    .sort((a, b) => b.score - a.score);

  return {
    winner: scored[0]?.product ?? null,
    disqualified,
    returnabilityApplied: isGift && survivors.some((c) => c.returnable),
    valueFrameworkApplied: !!(vf.prefers_handmade_local || vf.markup_tolerance),
  };
}
