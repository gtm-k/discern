# Definitions (normative)

Short, binding definitions for primitives that later phases depend on. If a phase's behavior contradicts
this file, this file wins (or the change is made here first).

## 1. Source-classes (Harvest channels)

Harvest deliberately spreads across distinct *classes* so one gamed channel can't dominate. These are the words for
`provenance.source_class`, which the schema **requires** on every evidence item:

1. **Professional reviews** (`professional_review`) — dedicated review outlets/publications.
2. **Editorial "best of" roundups** (`editorial_roundup`) — listicles/buyer's guides (treated with suspicion; see independence).
3. **Video reviews** (`video_review`) — YouTube and similar (hands-on, teardown-style preferred).
4. **Community/forums** (`community_forum`) — Reddit, specialist forums, Q&A.
5. **Retailer user-reviews** (`retailer_user_review`) — ratings/reviews on storefronts (volume + recency + dissent).
6. **Independent teardowns** (`independent_teardown`) — somebody who is not the maker opened or measured the product.
7. **Maker and spec pages** (`manufacturer_spec`) — datasheets and pages of the maker. They say what a product has, and they are
   no test of it.

Old records can hold the word `spec_teardown_manufacturer` for the last two classes. It stays readable and proves no
independence. Do not write it.

Each harvested item records which class it came from via `provenance.source_class`.

## 2. Independence detection → clustering

Two sources are **non-independent** (share one `source_cluster_id`, count once in
`recurrence_over_clusters`) if ANY of:

- **Same owner** — same publisher / parent company / author network (`provenance.owner`).
- **Same affiliate network** — endorsements monetized through the same affiliate program/aggregator.
- **Shared upstream citation** — both derive their ranking from the same upstream source (re-syndication,
  "according to <X>" copying).

`independence_flag = false` marks an item that repeats another source.

**Paid pages.** `affiliate_or_sponsored_flag` is true if the page or its site says that it earns money when a reader
buys through its links, or that a maker or a shop paid for the text or for a place in a list. If neither is said, it is
false. A paid page does not count as an independent source. Its number stands beside the count (`Also 1 paid.`).

**What counts.** `recurrence_over_clusters` is the number of groups that speak for the product. Count only groups with
an unpaid page that is not the maker's. Paid and maker pages show beside the number. If one claim says that a page is
paid, the page is paid for each claim. The page of the maker of another product in the same record counts as a maker
page too.

**What the program does.** It counts the groups again from the claims in the record. Two pages of one site are one
group. Two videos or two posts on a forum can be two groups, because one platform holds many authors, but only if their
`provenance.owner` and their `source_cluster_id` are different. A page that failed, or that is not in the list of pages,
does not count. The report shows the smaller number, yours or the counted one, and it says how many of these sources have an
opened page.

> Rationale: naive recurrence across "best of" content amplifies affiliate/SEO bias. Counting clusters,
> not pages, is what turns repetition back into a trust signal.

## 3. Durable product IDs

A candidate is identified durably (so it survives renames and matches across merchants) by, in order of
preference: `gtin` / `upc` / `ean` (global trade item numbers), else `model_no`, plus a `variant`
(size/configuration/color) when relevant. `docs/checks.md` ("Words") says when two entries are one product.

The schema **requires** `durable_ids` on every candidate. When no real ID can be found, set
`durable_ids.unresolved = true` with an `unresolved_reason`, so that the gap is visible. Never make a number from the
product name. A size or a color without a product number needs the same two fields beside `variant`. A generation belongs
into the product name.

A missing product number does not remove a product. It limits the confidence to 0.79 (§6). Solid independent sources can
still earn `moderate`. The reason: handmade, local and boutique products often have no number at all. The gap means that you
cannot be sure that two shops sell the same product. It does not mean that the evidence is weak.

## 4. Value framework semantics

Encoded per profile (`value_framework`), applied at the Value & preference filter step:

- **value ≠ price** — a higher price is not evidence of more value.
- **value ≠ markup** — a large margin with no underlying substance moves a product down (`markup_tolerance`).
- **handmade / locally-made** — Only if the profile has prefers_handmade_local: true does handmade or local work move a product up.
- **hard_filters** remove a product; **preferences** are weighted. A `hard_filter` with
  `applies_to_gifts=false` does NOT transfer when the beneficiary is a recipient.
- **A broken limit** — a product that breaks a must-have, a dealbreaker or a limit of the profile has an entry with
  `result: "breaks"` in `filter_results`. It is removed: it cannot win, and the report lists it under "Removed products"
  with the reason. A recall removes a product too. In each record the `counterevidence` kinds `recall` and
  `dealbreaker` remove a product too. In a new record write a recall and a broken limit into `filter_results`.

## 5. Gift-specific method branches (beneficiary ≠ self)

When `beneficiary.type = recipient`, these branches change relative to a self purchase:

1. **Profile source** — load the recipient profile; the self profile's `hard_filters` apply only if
   `applies_to_gifts=true`. The recipient's own hard_filters apply.
2. **Requirements inference** — the recipient usually can't be asked; infer from relationship/occasion and
   `occasion_history` (avoid repeat gifts).
3. **Budget** — use the recipient `category_budgets` (social-norm budget), not the buyer's value-per-dollar.
4. **Returnability weighting** — returns/exchange policy is weighted UP (the buyer can't confirm fit/taste).
5. **Presentation** — note giftability (packaging/presentation) where relevant.

These five toggles are the observable differences asserted by `evals/gift-vs-self.json` (Phase 3).

## 6. Confidence semantics

All `*_confidence` fields are numbers on **0..1**, with bands:

| Band | Range | Meaning |
|------|-------|---------|
| high | ≥ 0.80 | Multiple independent clusters and/or first-party fundamentals agree |
| moderate | 0.50–0.79 | Some independent support; minor gaps |
| low | 0.20–0.49 | Sparse, single-cluster, or aging evidence |
| negligible | < 0.20 | Anecdotal/unverifiable |

Provenance→confidence mapping (starting points, then adjusted):
- `api` authoritative data → high; `independent_teardown` or `manufacturer_spec` → high.
- multiple independent clusters agreeing → high; single independent cluster → moderate.
- `affiliate_or_sponsored_flag=true` → cap at moderate.
- stale (old `provenance.date`), scraped-without-verification, or `independence_flag=false` → reduce one band.
- blocked/failed source that would have mattered → it cannot raise confidence; record in `search_universe`.

Confidence is **never silently defaulted to high**. Unknown provenance → low.

### What the program does with a value (`tools/derive.mjs`)

The program can lower a value. It never raises one. A claim shows at most 0.79 if one of these is true:

- the page is paid (`affiliate_or_sponsored_flag = true`);
- the source is not independent (`independence_flag = false`);
- the product number is not confirmed (`durable_ids.unresolved = true`, §3);
- the page was seen only in a search result (`access_tier = search`);
- nothing supports the high band. It needs two sources that count for the product (§2), or a page of the class
  `independent_teardown` or `manufacturer_spec`, or access by `api`.

A claim whose page failed, or whose page is not in the list of pages, shows no value and counts as 0. A missing value shows
as `not stated` and counts as 0. `confidence_overall` is never shown above the best claim about the pick. In a tie the
weakest product counts. If a value was lowered, the report shows the new value, yours and the reason.

These are limits, not grades: a value below the limit stays as you wrote it.

## 7. Offer provenance & confidence (sourcing)

Every offer in `offers[]` carries `merchant`, `price`, `currency`, `provenance_tier`, `timestamp`,
`offer_confidence` (the same 0..1 scale and bands as §6), and `verify_at_checkout`. `returns` and
`warranty` are recorded when known (and weighted up for gifts — §5.4).

**Authoritative vs scraped.** `provenance_tier = api` (a merchant/aggregator API returning a structured
price) is the only **authoritative** tier. `search`, `fetch`, and `browser` are **scraped /
non-authoritative**: the price is a point-in-time observation that may be stale or wrong.

**Verify-at-checkout rule.** Any scraped (non-`api`) price **must** set `verify_at_checkout = true`, and
the rendered report **must** show a "verify at checkout" caveat for it (`docs/render.md`). An authoritative
`api` price may omit it.

### The offer rules (`tools/offers.mjs`)

- `offer_confidence` is a number from 0 to 1.
- `provenance_tier` is `search`, `fetch`, `browser` or `api`.
- A scraped (non-`api`) price has `verify_at_checkout = true`.
- A scraped (non-`api`) price has a confidence below 0.80, because it can be old or wrong.

An offer that breaks an offer rule never becomes the price of the pick. The same is true for an offer with a confidence below
0.50, for one that names no product of the record, for one whose page failed, and for the price of another size. Write
`currency` as an ISO code (`USD`, `EUR`), because a price in another currency than the budget cannot be compared with it.
Offer confidence is **never silently defaulted to high**.

## 8. Levels of features

At `standard` and `deep` depth each compared product gets one level for each feature of the list. The main agent gives all
levels, one feature at a time across all products, so that one scale is used. A level is a whole number. It is measured
against `enough_means` of the feature and not against the other products.

| Level | Word | Meaning |
|---|---|---|
| 0 | none | The product does not have it |
| 1 | poor | It has it, but it fails the need in normal use |
| 2 | weak | It works in part; a source names a problem that the buyer would meet |
| 3 | meets | It does what `enough_means` says |
| 4 | good | It is clearly better than enough, and the finding says how |
| 5 | great | It goes far past enough, with a test or a concrete reason |

- **Not known** is `level: null` with an `unknown_reason`: `not_found` (no page says it), `blocked` (the page could not be
  read), `conflict` (the sources differ) or `not_checked` (nobody looked). It is never 0, no win and no loss.
- **A level needs a claim** of this product that names the feature in `evidence[].features`. Without one it shows as not
  known.
- **A 5 needs an opened independent page** about the feature. Without one it shows as 4.
- **No sum, no weights.** Levels explain the pick. They never change the order: `fundamentals_score` does (§9). But if another
  product is lower on no known feature and higher on one, with three or more known for both, `pick_basis` must say why it was
  not chosen.

The same agent chose the pick and wrote the levels. If they agree, that is not evidence that the levels are right.

## 9. Brand as a proxy, order and outcomes

**Brand as a proxy.** For a new product with few reviews, earlier good and independent tests of the same maker may help. This is
never permitted for a safety product (`docs/triage.md` says what that is). There the pick itself needs an opened, unpaid page
of class `professional_review`, `independent_teardown` or `video_review` that is not the maker's and is no copy of another
source. A spec page, a "best of" list and the stars in a shop do not count, and neither does the test of another product.

**Order.** `fundamentals_score` comes first. The number of independent sources only separates products with the same score. If two
or more products share the first place on both numbers and nothing else separates them, it is a tie. Then there is no `pick`.
Products without a score (`light` depth) make no tie: choose one.

**Outcomes.**

| `outcome` | When |
|---|---|
| `RECOMMEND` | There is a clear pick. The answer for each limit is known, and the price limit was tested. |
| `RECOMMEND_WITH_CAVEATS` | There is a pick or a tie, and something is open. `caveats` says what. |
| `INSUFFICIENT_EVIDENCE` | There is no pick that the evidence supports. `reason_code` says why. |

| `reason_code` | When |
|---|---|
| `NO_CONSENSUS` | No independent source speaks for a product, or the sources do not agree on one. |
| `THIN_EVIDENCE` | There is too little evidence, or no product is left after the limits. |
| `UNSAFE_BRAND_PROXY` | It is a safety product, and no product has the test named above. |
| `INSUFFICIENT_ACCESS` | The pages could not be read, or the budgets ended too early. |
