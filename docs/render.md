# Rendering (the report that a person reads)

How a **Recommendation Object** (`schemas/recommendation-object.schema.json`) becomes a report. `tools/render.mjs` makes
it: `renderReport(rec, ctx)` gives a Markdown text and never throws. The user sees **only** this report. So each fact that
a buyer needs must stand in it, and what cannot be read or shown is counted or named.

All values (sources, confidence, prices, removals, labels) come from the result of `evaluate` in `tools/rules.mjs`. The
renderer works out none of them again.

## Opening

The opening text comes from `tools/lines.mjs`. **Line 1 is the first line of the report.** It starts with `Check:`,
`WARNING` or `NOT CHECKED`. A report with none of the three was not checked. For a saved run with no broken rule:

```
**Check: no broken rule.** Run <id>, saved by Discern <version>. The check does not prove that a claim is true.

**Pick: <product> by <maker>.** Recommended with caveats. Confidence: moderate (0.70). Price of the pick: 198 USD at <shop> (verify at checkout).
```

A broken rule gives line 1 another form. If only a rule about the record is broken, and none about the pick, it starts with
`WARNING (record only):`.

```
**WARNING: "<product>" costs 398 USD and your limit is 350 USD.** 1 more rule is broken. Run <id>, saved by Discern <version>.
```

A run that is not saved has `Not saved: <reason>.` in place of the sentence with the run id. Then come the broken rules as a
numbered list, and the facts as a list: recall, limits that nobody could confirm, removals, sources, research depth and so on.

**Without Node.** If Node.js does not run on the machine, follow `docs/checks.md` by hand and write the report in the order
below. Its first line is this one, and no other:

```
NOT CHECKED: Node.js did not run here, so no program tested this result. It was not saved.
```

## Parts below the opening (in order)

1. **Need** — the words of the buyer, the budget and the region.
2. **How they compare** — the chart of `tools/chart.mjs` in a code block, and below it one line for each bar: what it rests
   on. Without a chart one sentence says why. The last line says why a saved run has no comparison file, if it has none.
3. **The pick** — `Pick — <product> by <maker>`, or `Tied products`. The summary of the card, "Why it wins" (one line for each
   feature with a finding), the value, and then the full reasoning. If price and shops are withheld, this part is `Reasons` and
   says only where the reasons are.
4. **Removed products** — each one time, with the limit that it breaks or its recall, and the page. A removed product stands in
   no other part.
5. **The grid** — the products that are left, ranked by **fundamentals, then independent sources** (`tools/grid.mjs`). A product
   that nobody looked at in detail has `not scored`. Under each claim stand its confidence, its page, the date of the page and how the
   page was read. A lowered confidence also shows the value that the agent stated, and why it was lowered.
6. **Runners-up** — without those that were removed.
7. **Offers** — those of the pick, `Offers of other products`, and `Offers that fit no product`. An offer of a removed product
   does not print: one line counts them. If an offer fits no product, the view says which removed products it can mean
   (`can_mean`), by the same test as for a candidate: a recall goes on to another spelling of the maker or of the model number,
   and a broken limit does not. The grid and the runners-up leave an entry out by the same answer.
   If the pick itself fits no product, the line `The pick fits none of these products.` stands below `Offers of other products`.
8. **Caveats**
9. **Search universe** — queries, pages, failed pages, tiers that were missing, budgets, fetches. `none` is an empty list, and
   `not recorded` a field that nobody filled in. It is always there: never imply that "everything" was searched.

The last line gives the number of lines and the place of the file: `End of report. Run <id>, 84 lines. Saved in store/runs/<id>.md.` or
`End of report. 84 lines. Not saved.` The number counts every line, also the empty ones. So a reader sees if a part was left out.

## When price and shops are withheld

If the pick was removed, has no proof of its safety or fits no product, or if there is no recommendation, the report shows no
price and no shop of it. Its reasons, findings and claims do not print, because they can name both. Caveats always print, because
they can hold a warning: `[withheld]` stands there in place of each known amount and shop, also of a removed product whose name
the pick has. Two things stay: the page that proves a removal, and the list of pages that were read.

With INSUFFICIENT_EVIDENCE the report has no runners-up and no offers. One line counts the offers that were seen.

## Text of a record is only text

Names, claims and addresses come from web pages. Each one goes through `mdText` of `tools/clean.mjs`: it stays on one line, no
control code is left, and no Markdown display makes a heading, a link, an image or HTML of it. An address is a code span. The page
of a claim or an offer prints only if its address starts with `http://` or `https://`.
`evals/reports/` holds one report for each hostile text of `evals/hostile-text.json`, with this text in every free text field,
and one report of a tie in which each product has one of them in its name.
The test in `viewer/reporttest` reads them with a real Markdown parser.

## Offers and their confidence

`offerConfidenceViolation(offer)` tests each offer, in `npm test` and again for each report. An offer breaks a rule if its
`offer_confidence` is

- **missing or no number**, or outside of `[0, 1]`;
- on an offer whose **`provenance_tier` is unknown or missing**;
- on a **scraped (non-`api`) price without `verify_at_checkout`**, see below;
- **0.80 or more (high band) on a scraped (non-`api`) price**: a price that was seen one time on a page is not near-certain.

The report still shows such an offer, with `⚠ uncalibrated (<reason>)` in place of its confidence. But an offer that breaks an offer
rule never becomes the price of the pick. A price that is no number shows as `price unavailable`.

These rules are *caps* (`docs/definitions.md` §7): an offer that keeps them is not a good one for that reason alone.

## Verify at checkout

`provenance_tier = api` is the only **authoritative** tier. Every other tier (`search`, `fetch`, `browser`) is **scraped**: the
price was seen at one moment and can be old or wrong. So the offer must set `verify_at_checkout = true`, and the report shows
**⚠ verify at checkout** for it, also if the record forgot the field.

## Confidence bands

`confidenceBand(x)` gives a value from 0 to 1 its name (`docs/definitions.md` §6): `>= 0.80` high, `0.50–0.79` moderate,
`0.20–0.49` low, `< 0.20` negligible. A value that is missing or no number is `unknown`, and never high.
