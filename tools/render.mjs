// The report that a person reads (docs/render.md).
//
// reportText puts it together. On top stands the opening text of lines.mjs. Below it stands the body, in one fixed order:
// need and budget, the chart, the pick with its reasons, removed products, the grid, runners-up, offers, caveats, the search
// record and the end line.
//
// Every value comes from the result of evaluate. Only texts that nobody works out come from the record: reasons, value
// text, card summaries, the details of an offer, caveats and the search record. Two rules hold for each text of a record:
//   - It goes through mdText, or as a part of the chart through cellText. So it stays on one line, and no Markdown display
//     makes a heading, a link or an image of it.
//   - If the result withholds price and shops, no free text about a finalist prints but a caveat, and that one without the
//     amounts and shops.
// The user sees only this report. So an element that cannot be read is counted here, and an offer that breaks a rule of
// offerConfidenceViolation says so in place of its confidence. Such an offer never becomes the price of the pick.

import { chartOf } from "./chart.mjs";
import { cleanText, mdText, plural, quoted } from "./clean.mjs";
import { rankCandidates } from "./grid.mjs";
import { dateOf, isRecord, listOf } from "./identity.mjs";
import { PAGE_WORDS } from "./limits.mjs";
import { confidenceBand, fileInStore, linesOf, RUNNING, versionOf } from "./lines.mjs";
import { amountText, caveatFilter, currencyOf, isScrapedTier, offerConfidenceViolation } from "./offers.mjs";
import { evaluate, resultNotTested } from "./rules.mjs";

export { confidenceBand, isScrapedTier, offerConfidenceViolation };

/** A typed value as text. A value that is no text, number or boolean, and an empty one, gives the fallback. */
const safeStr = (value, fallback = "⚠ unavailable") => (["string", "number", "boolean"].includes(typeof value) ? String(value) : "") || fallback;
/** A text of the record for the report. */
const md = (value, fallback) => mdText(safeStr(value, fallback)) || mdText(safeStr(undefined, fallback));

/** All per-offer calibration violations across a Recommendation Object (empty array = all calibrated). */
export function offerViolations(rec) {
  const out = [];
  for (const o of rec?.offers ?? []) {
    if (!o || typeof o !== "object") { out.push("<offer>: not an object"); continue; } // guard before any deref
    const v = offerConfidenceViolation(o);
    if (v) out.push(`${o.merchant ?? "<offer>"}: ${v}`);
  }
  return out;
}

/** An address of the record as a code span, or an empty text for one that is not http or https. */
const addressText = (url) => mdText(url).match(/^`https?:.*/i)?.[0] ?? "";

const bullets = (lines) => lines.map((line) => "- " + line).join("\n");
const malformed = (list) => listOf(list).filter((one) => !isRecord(one)).length;

// --- Parts of every report ---------------------------------------------------------------------------------------------------

/** The opening text of lines.mjs in Markdown: each line is a paragraph or an item of a list. */
function openingParts({ check, heading, below, broken, facts }) {
  const list = (texts, sign) => (texts.length ? [texts.map((text, i) => sign(i) + mdText(text)).join("\n")] : []);
  return [
    `**${mdText(check.line)}** ${mdText(check.rest)}`, `**${mdText(heading)}.** ${mdText(below)}`.trimEnd(),
    ...list(broken, (i) => `${i + 1}. `), ...list(facts, () => "- "),
  ];
}

function needPart(rec, view) {
  const typed = isRecord(rec?.framed_requirements) ? rec.framed_requirements : {};
  const budget = isRecord(typed.budget) ? typed.budget : {};
  const code = view?.budget.currency ?? currencyOf(budget.currency);
  const [max, target] = [budget.max, budget.target].map((value) => (Number.isFinite(value) ? mdText(amountText(value, code, budget.currency)) : null));
  const amount = max === null ? target && "target " + target : "up to " + max + (target === null ? "" : " (target " + target + ")");
  const limits = [amount && "Budget: " + amount, typed.region && "Region: " + md(typed.region)].filter(Boolean).join(" · ");
  return ["## Need", md(typed.need, "not recorded"), limits].filter(Boolean).join("\n");
}

/** The chart, or why there is none, and at the end why there is no comparison file. */
function comparePart(result, noComparison) {
  const { note, block, below } = chartOf(result);
  const chart = note ? mdText(note) : ["", "```", ...block, "```", "", bullets(below.map(mdText))].join("\n");
  return "## How they compare\n" + chart + (noComparison && "\n\n" + mdText(noComparison));
}

/**
 * What makes a caveat ready if price and shops are withheld. A pick that only has the name of a removed product is no
 * finalist. But it counts as that product, so the amounts and shops of that one are withheld too.
 */
function withheldCaveat(rec, view) {
  const named = view?.removed[view.references.pick?.removed];
  return caveatFilter(rec, named ? { ...view, finalists: [...view.finalists, named.key] } : view);
}

function caveatsPart(rec, ready) {
  const caveats = listOf(rec?.caveats);
  return caveats.length ? "## Caveats\n" + bullets(caveats.map((one) => md(ready(safeStr(one))))) : "";
}

/** The search record. A field that nobody filled in is not the same as an empty list. */
function searchPart(rec) {
  const typed = isRecord(rec?.search_universe) ? rec.search_universe : {};
  const list = (value) => (Array.isArray(value) ? value.map((one) => md(one)).join(", ") || "none" : "not recorded");
  return [
    "## Search universe",
    "Queries run: " + list(typed.queries_run),
    "Sources hit: " + list(typed.sources_hit),
    "Failed/blocked: " + list(typed.sources_failed_or_blocked),
    "Tiers unavailable: " + list(typed.tiers_unavailable),
    "Budgets hit: " + list(typed.budgets_hit),
    "Fetches used: " + (Number.isFinite(typed.fetches_used) ? typed.fetches_used : "not recorded"),
    "Angles swept: " + list(typed.angles_swept),
  ].join("\n");
}

/** Where the reasons are that a report does not show. */
function placeOfReasons({ id, name, store, saved }) {
  const place = saved ? "the saved record: " + fileInStore(store, `runs/${id}.json`)
    : name ? "the draft: " + fileInStore(store, `runs/drafts/${name}/record.json`) : "the record";
  return mdText("The agent's reasons are in " + place + ".");
}

function endLine({ id, store, saved }, count) {
  return saved ? `End of report. Run ${id}, ${count} lines. Saved in ${fileInStore(store, `runs/${id}.md`)}.` : `End of report. ${count} lines. Not saved.`;
}

// --- Parts of a report whose record could be tested ------------------------------------------------------------------------------

/** The paragraphs of a long text. */
const paragraphsOf = (text) => (text === undefined || text === null ? [] : safeStr(text).replace(/\r\n?/g, "\n").split(/\n(?:[^\S\n]*\n)+/).map(mdText).filter(Boolean));

const cardOf = (rec, entries) => entries.map((i) => rec.shortlist[i].fundamentals_card).find(isRecord) ?? null;

/** What the card says for a product. An entry with no answer and one with no finding are no reason. */
function whyItWins(product, sign) {
  const entries = product.feature_entries.filter((one) => !(one.unknown_reason !== null && one.level === null) && mdText(one.finding));
  return entries.length ? [sign + " Why it wins", bullets(entries.map((one) => "**" + md(one.feature, "—") + "** — " + mdText(one.finding)))] : [];
}

/** The pick with its reasons, or where the reasons are. It is left out if nobody wrote one. */
function pickPart(rec, { view, policy, withheld }, { heading }, ctx) {
  const finalists = view.finalists.map((key) => view.products.find((product) => product.key === key));
  const cards = finalists.map((product) => cardOf(rec, product.shortlist));
  const reasons = paragraphsOf(rec.rationale);
  const { summary, value_per_dollar: perDollar } = isRecord(rec.value_assessment) ? rec.value_assessment : {};
  if (!reasons.length && !summary && !cards.some(Boolean)) return "";
  if (withheld) return "## Reasons\n\n" + placeOfReasons(ctx);
  const isOne = finalists.length === 1;
  return [
    "## " + (policy === "tie" ? "Tied products" : mdText(heading).replace(": ", " — ")),
    ...finalists.flatMap((product, i) => [
      isOne ? "" : "### " + mdText(product.full), md(cards[i]?.summary, ""), ...whyItWins(product, isOne ? "###" : "####"),
    ]),
    ...(summary ? ["### Value", md(summary) + (perDollar ? " (value-per-dollar: " + md(perDollar) + ")" : "")] : []),
    ...(reasons.length ? ["### Full reasoning", ...reasons] : []),
  ].filter(Boolean).join("\n\n");
}

const removedPart = ({ removed }) => (removed.length ? "## Removed products\n" + bullets(removed.map((one) => mdText(one.cited + ": " + one.text))) : "");

/** Does this reference fit no product of the run, and can it also not mean a removed one? */
const isLoose = (one) => one.key === null && !one.can_mean.length;

const FITS_NONE = "does not fit one product of this run";
const KIND = { paid: "paid", maker: "maker or spec page" };

function confidenceText({ counts, confidence: { shown, typed, reason } }) {
  if (!counts) return "no value: " + reason;
  if (shown === null) return "not stated";
  return confidenceBand(shown) + " (" + shown.toFixed(2) + (reason === null ? "" : "; the agent stated " + typed.toFixed(2) + ", " + reason) + ")";
}

/** A claim, how sure it is, its page, the date of the page, and how it was read. */
function claimLine(one, isHidden) {
  const page = [isHidden ? "" : addressText(one.url), one.date, PAGE_WORDS[one.page], isHidden ? "" : KIND[one.kind]].filter(Boolean);
  return (isHidden ? "The text is in the record." : md(one.claim, "⚠ no claim")) + " — " + mdText(confidenceText(one)) + ". Page: " + page.join(", ") + ".";
}

const againstLine = ({ kind, detail, source }) => "counterevidence (" + md(kind, "unspecified") + "): " + md(detail, "unspecified") + (source ? " — source: " + md(source) : "");

/**
 * The grid, best product first: each product of the shortlist and each finalist, or each candidate if there is no
 * shortlist. A removed product is not here. An entry of the shortlist that fits no product of the run has its own row.
 */
function gridPart(rec, { view, withheld }) {
  const { finalists, products, references } = view;
  const rowOf = (product) => {
    const isFinalist = finalists.includes(product.key), isHidden = withheld && isFinalist;
    const reason = cleanText(product.id_unresolved_reason).trim().replace(/\.$/, "");
    const count = product.candidates.reduce((sum, i) => sum + malformed(rec.candidates[i].evidence), 0);
    return {
      name: product.full, fundamentals_score: product.score, recurrence_over_clusters: product.sources.shown,
      lines: [
        ...(product.id_unresolved && !isHidden ? ["Product number not confirmed" + (reason && ": " + mdText(reason)) + "."] : []),
        isFinalist ? "" : md(cardOf(rec, product.shortlist)?.summary, ""),
        ...product.evidence.map((one) => claimLine(one, isHidden)),
        count ? "⚠ malformed evidence omitted (" + count + ")" : "",
        ...(isHidden ? [] : (product.counterevidence ?? []).map(againstLine)),
      ],
    };
  };
  // Such an entry can be about the product that the heading names, so its texts are withheld too.
  const looseRow = (one) => {
    const { fundamentals_card: card, counterevidence } = rec.shortlist[one.index];
    return {
      name: one.full, fundamentals_score: Number.isFinite(card?.fundamentals_score) ? card.fundamentals_score : null, recurrence_over_clusters: 0,
      lines: [FITS_NONE, ...(withheld ? [] : [md(card?.summary, ""), ...listOf(counterevidence).filter(isRecord).map(againstLine)])],
    };
  };
  const inUse = products.filter((product) => !product.removed && (!references.shortlist.length || product.shortlist.length || finalists.includes(product.key)));
  const byEntry = [...inUse].sort((a, b) => (a.shortlist[0] ?? Infinity) - (b.shortlist[0] ?? Infinity) || 0);
  const rows = rankCandidates([...byEntry.map(rowOf), ...references.shortlist.filter(isLoose).map(looseRow)]);
  const dropped = malformed(rec.candidates) + malformed(rec.shortlist);
  if (!rows.length && !dropped) return "";
  return [
    "## The grid (ranked by fundamentals, then independent sources)",
    ...rows.flatMap(({ name, fundamentals_score: score, recurrence_over_clusters: sources, lines }, i) => {
      const sign = i + 1 + ". ";
      return [
        sign + mdText(name) + " — " + (score === null ? "not scored" : "fundamentals " + score.toFixed(2)) + " · independent sources: " + sources,
        ...lines.filter(Boolean).map((line) => " ".repeat(sign.length) + "- " + line),
      ];
    }),
    ...(dropped ? ["", "⚠ " + dropped + " malformed candidate " + plural(dropped, "record", "records") + " omitted"] : []),
  ].join("\n");
}

function runnersUpPart(rec, { view }) {
  const count = malformed(rec.runners_up);
  const lines = [
    ...view.references.runners_up.filter((one) => one.removed === null && (one.key === null ? isLoose(one) : !view.finalists.includes(one.key)))
      .map((one) => mdText(one.full) + (one.key === null ? " — " + FITS_NONE : "")),
    ...(count ? ["⚠ malformed runner-up omitted (" + count + ")"] : []),
  ];
  return lines.length ? "## Runners-up\n" + bullets(lines) : "";
}

/** One offer. An offer that is not calibrated shows no band: it says why nobody can trust it. */
function offerLine(offer, { key, named, full, url, page, text }) {
  const violation = offerConfidenceViolation(offer), address = addressText(url);
  return [
    (key !== null || named ? mdText(full) + ": " : "") + md(offer.merchant, "unknown shop") + " — " + mdText(text ?? "price unavailable"),
    address && "page: " + address + (page === "failed" ? ", " + PAGE_WORDS.failed : ""),
    "provenance: " + md(offer.provenance_tier, "unknown"),
    violation ? "⚠ uncalibrated (" + mdText(violation) + ")" : "confidence: " + confidenceBand(offer.offer_confidence) + " (" + offer.offer_confidence.toFixed(2) + ")",
    dateOf(offer.timestamp) === null ? "" : "as of " + dateOf(offer.timestamp),
    ...["region", "returns", "warranty"].map((name) => (offer[name] ? name + ": " + md(offer[name]) : "")),
    // Also if the record does not say so.
    offer.verify_at_checkout === true || isScrapedTier(offer.provenance_tier) ? "⚠ verify at checkout" : "",
  ].filter(Boolean).join(" · ");
}

/** The offers in up to three lists. An offer that does not print is counted. */
function offersPart(rec, { view, policy, withheld }) {
  const count = listOf(rec.offers).length;
  if (policy === "insufficient")
    return count ? count + " " + plural(count, "offer was seen. It is", "offers were seen. They are") + " not shown, because there is no recommendation." : "";
  if (!count) return "## Offers\nNo offers sourced — see Search universe below.";
  const [own, others, unknown, removed] = [[], [], [], new Map()];
  for (const one of view.references.offers) {
    const meant = one.key === null ? one.can_mean.map((place) => view.removed[place]) : view.removed.filter((product) => product.key === one.key);
    const gone = meant.find((product) => !view.finalists.includes(product.key));
    if (gone) removed.set(gone, (removed.get(gone) ?? 0) + 1);
    else (one.key === null ? unknown : view.finalists.includes(one.key) ? own : others).push(one);
  }
  const list = (offers) => bullets(offers.map((one) => offerLine(rec.offers[one.index], one)));
  const hidden = [...removed].map(([product, n]) => n + " " + plural(n, "offer", "offers") + " of " + quoted(product.shown));
  const parts = [
    withheld ? "" : list(own),
    others.length ? "### Offers of other products\n" + (policy === "unmatched" ? "The pick fits none of these products.\n\n" : "") + list(others) : "",
    !unknown.length ? ""
      : withheld ? unknown.length + " " + plural(unknown.length, "offer fits no product. It is not shown, because it", "offers fit no product. They are not shown, because one of them") + " can be for the product above."
        : "### Offers that fit no product\n" + list(unknown),
    hidden.length ? mdText("Not shown, because the product was removed: " + hidden.join(", ") + ".") : "",
    malformed(rec.offers) ? "⚠ malformed offer omitted (" + malformed(rec.offers) + ")" : "",
  ].filter(Boolean);
  return parts.length ? "## Offers\n" + parts.join("\n\n") : "";
}

// --- The whole report --------------------------------------------------------------------------------------------------------------

/**
 * The report of a record, or an error if it cannot be made. "ctx" is { version, id, name, store, saved, reason, session,
 * delivered, returns, no_comparison, result }:
 *   version        the version that saved the run. For a draft and a new save the one of this Discern
 *   id, saved      the id of the run, and if it is saved. "reason" says why not
 *   name, store    the name of the request, and the folder of the store
 *   session        the checks file or the session, for the number of checks
 *   delivered      what the buyer got at the save, for a saved run
 *   returns        { seen, unreadable }: the helper returns
 *   no_comparison  why a saved run has no comparison file, or null
 *   result         the result of evaluate. Without it, the record is tested here
 * Without "ctx" the record is a draft that is not saved. A record that could not be tested has only the parts that show no
 * value of the view, no price and no shop.
 */
export function reportText(rec, ctx = {}) {
  const all = { saved: false, reason: "this is a draft", ...ctx, version: versionOf(ctx.version ?? RUNNING) };
  const result = ctx.result ?? evaluate(rec, { version: all.version });
  const { view, policy, withheld } = result;
  const text = linesOf(rec, result, all);
  const report = [
    ...openingParts(text),
    needPart(rec, view),
    view === null ? "Outcome: " + text.words + "." : "",
    comparePart(result, text.no_comparison),
    ...(view === null ? [] : [
      pickPart(rec, result, text, all), removedPart(view), gridPart(rec, result), policy === "insufficient" ? "" : runnersUpPart(rec, result), offersPart(rec, result),
    ]),
    caveatsPart(rec, withheld ? withheldCaveat(rec, view) : (caveat) => caveat),
    searchPart(rec),
    view === null ? placeOfReasons(all) : "",
  ].filter(Boolean).join("\n\n");
  return report + "\n\n" + mdText(endLine(all, report.split("\n").length + 2));
}

/** The report of a record. It never throws: if the report cannot be made, it is the one of a record that could not be tested. */
export function renderReport(rec, ctx) {
  try { return reportText(rec, ctx); } catch { /* the record has a form that nobody expected */ }
  const untested = { ...ctx, result: resultNotTested(ctx?.result?.recalls) };
  try { return reportText(rec, untested); } catch { return reportText({}, untested); }
}
