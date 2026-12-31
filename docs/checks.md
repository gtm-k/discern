# The checks of a record

Discern tests each record with the 25 parts below. `tools/rules.mjs` holds them for the computer. This file says the same
in words, so that an agent that cannot run Node can test its record by hand.

A broken part never stops a run. If a part about **the pick** is broken, the report begins with a warning. If only parts
about **the record** are broken, the report says that too, and nothing was found against the pick itself. Correct the
record at most two times. Then write the report and name each part that is still broken. If you tested the record by hand,
the report says that no program tested it.

**An answer that is not known is a good answer.** unknown is a permitted result for a limit and a recall. A level that is
not known is null, with an unknown_reason. Never write an answer that no page gives, only to pass a check.

## Words

- **Recommendation:** the outcome is `RECOMMEND` or `RECOMMEND_WITH_CAVEATS`.
- **One product:** two entries of `candidates` are one product if they have the same GTIN, UPC or EAN, or the same model
  number, maker and variant, or the same name and maker. Only a code such as `WH-1000XM5` is a model number here, and
  `Gen 2` is none. The claims, entries and offers of all its copies belong to it.
- **Product that is left:** a product of the shortlist that is not removed. At `light` depth with an empty shortlist, it is
  each candidate that is not removed.
- **Tie:** two or more products that are left share the first place: the highest `fundamentals_score` and, among these, the
  highest number of sources. Products without a score make no tie.
- **Finalist:** the pick. If the outcome is a recommendation with no pick and there is a tie, each tied product is a
  finalist, and each one is tested by itself. A pick that fits no product is no finalist.
- **Compared products:** the finalists, the runners-up and the other products of the shortlist, without the removed ones.
- **Limit:** each text in `must_haves`, `dealbreakers` and `profile_filters`. An entry of `filter_results` belongs to a
  limit if its kind is the same and its `rule` has the same words.
- **Answer for a limit:** `ok` counts only if its page was opened. An `ok` whose page was seen only in a search result,
  failed or is not listed gives the answer "not known", and so does `unknown`. If one limit has several entries, one `ok`
  that counts is enough.
- **Removed:** the product has an entry with `breaks` in `filter_results`, also if another entry says `ok`, or an entry of the
  kind `recall` or `dealbreaker` in `counterevidence`. A removed product cannot win and is no rival. A pick or a runner-up
  that fits no product counts as removed if it has the name of a removed product.
  - *An entry of `shortlist` with a removal that fits no candidate* is a removed product too. Each pick, runner-up, offer and
    other entry of `shortlist` with its name means this product, also if its GTIN is the one of a candidate. This holds if the
    makers can be one (next point) and no candidate has that name. An entry of `shortlist` that means it, or that is one
    product with it (see *One product*), gives it its name, GTIN and model number too, if their makers or GTINs are equal.
  - *It is another product* if both have a GTIN, or both have a model text (below) that counts without a name, and no GTIN and
    no model text of the two is equal: `BL 660` is not `BL 610`, but `MR500/B` is `MR-500`.
  - *An entry with a removal of its own* does not lose it: the removal stays with each candidate that has its GTIN, or that
    has its name or its model number and whose maker fits.
  - *A year or a generation* (`2025`, `Gen 2`, `2nd Gen`) in `model_no` never says alone which product is meant. Only a broken
    limit still counts for each product with this year whose maker fits, if its entry fits no product and holds no recall.
- **A recall goes further than a broken limit.** It also removes each other product that has the same GTIN, UPC or EAN,
  whatever the two makers are. And if the makers can be one, it removes each product with the same name, the same model
  text, or a model number that stands in the name of the other one. Another color or size makes no difference. Go on from
  each product that you find to the next one.
  - *Makers can be one* if they are equal, if one name holds the other, if one is missing, or if both begin with the same
    word, as "Alder Electronics Inc." and "Alder Corporation" do. A single letter, "and", "Dr" and the articles "The", "De",
    "La", "Le", "Les", "Los", "El", "Il", "Der", "Die" and "Das" are not such a word; take the next one. When you go on,
    the maker must fit the product before it **and** a product that has the recall in its own entry. So a recall of "Ember"
    by Alder reaches "Ember" with no maker, but not "Ember" by Birch behind it.
  - *A model text* is what `model_no` says. Spaces and hyphens make no difference. Behind the sign `/` stands a color or a
    region, so `AH1000XM5/B` counts as `AH1000XM5` too, if the part before the sign is a model number as in the next point. A
    placeholder (`unknown`, `n/a`, `not found`), a year or a generation (`2025`, `Gen 2`, `2025/EU`) is no model text here,
    unless a model number stands behind the sign: `Series 9/A2978`. Letters alone (`TBA`), and each text with a Chinese,
    Japanese, Korean or Thai letter, count only if they stand as whole words in one of the two names. With a hyphen between
    two other letters (`QC-Ultra`) they always count.
  - *A model number in a name* counts if it has a letter before its first digit and at least three letters and digits, as
    `WH-1000XM5` has, or if it is a number with at least five digits, as `866724-0100` is. It can have two or three words if
    it begins with a letter: `HD 600`.
- **Pages:** a page is *listed* if its address is in `sources_hit`, and *failed* if it is in `sources_failed_or_blocked`. It
  was *opened* if it is listed, did not fail, and one entry of the record says that it was read by `fetch`, `browser` or
  `api`. A page that failed or is not listed counts for nothing. An address that does not begin with `http://` or
  `https://` is never listed.
- **Independent page:** a page that counts and is no paid page and no page of a maker. A page is *paid* if one claim that
  cites it has `affiliate_or_sponsored_flag: true`. It is a page *of a maker* if its class, its owner or its address says
  so, also if the maker is the one of another product of this record.
- **Number of sources:** the independent pages of a product. Pages with the same owner, the same `source_cluster_id` or the
  same site count one time; two videos or two forum pages of one site can be two sources. If `recurrence_over_clusters` is
  lower, the lower number counts.
- **Known level:** the entry in `fundamentals` has a level from 0 to 5, and at least one claim about this product on a page
  that counts names the feature in `features`. A level 0 is known. If a product has two entries for one feature, the first
  one counts.
- **Level 5:** at least one claim that names the feature must stand on an independent page that was opened. If none does,
  the 5 counts as 4 in each comparison.

The three parts `features.*` apply only to a recommendation at `standard` or `deep` depth.

## The parts, the most important one first

### `removed.pick`

- **About:** the pick
- **Broken if:** the pick is removed, for a limit or for a recall.
- **Do:** first look for a better page. If it does not say otherwise, choose another product. If no product passes, set the outcome to INSUFFICIENT_EVIDENCE and take the pick out.
- **Do not:** delete the entry that removes the product.

### `removed.runner-up`

- **About:** the record
- **Broken if:** a product in `runners_up` is removed.
- **Do:** first look for a better page. If it does not say otherwise, take the product out of runners_up. Its entry stays in candidates.
- **Do not:** delete the entry that removes the product.

### `safety.test`

- **About:** the pick
- **Broken if:** `triage.safety_relevant` is true, and no independent page about this product has the class `professional_review`, `independent_teardown` or `video_review`. For this part and the next one a page counts only if each claim about the product that cites it has the flag `independence_flag: true`. If the flag is false or missing in one of these claims, the page does not count.
- **Do:** look for an independent test of this product, or choose a product that has one. If no product passes, set the outcome to INSUFFICIENT_EVIDENCE and take the pick out.
- **Do not:** change the class, the owner or a flag of a page to fit.

### `safety.opened`

- **About:** the pick
- **Broken if:** `triage.safety_relevant` is true, and none of the pages that count for `safety.test` was opened. If there is no such page, both parts are broken.
- **Do:** open the page of the test, or choose a product with a test that you can open. If no product passes, set the outcome to INSUFFICIENT_EVIDENCE and take the pick out.
- **Do not:** write that a page was opened if it was not.

### `safety.stated`

- **About:** the pick
- **Broken if:** `triage.safety_relevant` is not true and not false. [triage.md](triage.md) says what a safety product is.
- **Do:** write true or false into triage.safety_relevant. docs/triage.md says what a safety product is.
- **Do not:** write false only to pass this check.

### `price.max`

- **About:** the pick
- **Broken if:** the price of the product is above `budget.max`. An equal price is within the limit. The price is the lowest offer for this product that counts. An offer counts if it is in the currency of the limit, its page did not fail and its `offer_confidence` is 0.50 or more. A price that was not read by `api` counts only if `verify_at_checkout` is true and `offer_confidence` is below 0.80. The price of another size does not count: 128 GB is not 512 GB. An offer with no address, or with a page that is not listed, can count. If the limit has no currency, it has the one of the offers, if all of them have the same.
- **Do:** choose a product within the limit. If the buyer agreed to a higher limit, record it. The report will show the change.
- **Do not:** delete the offer or the limit.

### `outcome.enough`

- **About:** the pick
- **Broken if:** the outcome is a recommendation, and one of these is true: at `standard` or `deep` depth the shortlist is empty; no product is left; no product that is left has an independent page.
- **Do:** do more research, or set the outcome to INSUFFICIENT_EVIDENCE and take the pick out.
- **Do not:** add an entry for something that you did not read.

### `outcome.no-pick`

- **About:** the pick
- **Broken if:** the outcome is a recommendation, `pick` is empty, and there is no tie.
- **Do:** write the best product into pick, or set the outcome to INSUFFICIENT_EVIDENCE.

### `outcome.plain`

- **About:** the pick
- **Broken if:** the outcome is `RECOMMEND` without caveats, and for this product a limit has the answer "not known", or the buyer has a price limit and no offer for this product counts for `price.max`.
- **Do:** open a page that gives the answer: the specification of the maker for a limit, an offer in the currency of the limit for the price. If you cannot open such a page, write unknown and lower the outcome.
- **Do not:** write ok for a limit if the page does not say it.

### `tested.limits`

- **About:** the pick
- **Broken if:** a limit has no entry for this product in `filter_results`. An entry with `unknown` is an entry. Nobody asks for an entry about a recall here.
- **Do:** open a page that gives the answer, and add an entry with the kind and the exact words of the limit to filter_results. If you cannot open such a page, write unknown and lower the outcome.
- **Do not:** take the limit out.

### `tested.teardown`

- **About:** the pick
- **Broken if:** the depth is `standard` or `deep`, and the pick is not in the shortlist.
- **Do:** examine the pick like the other products of the shortlist and add it there, or choose a product of the shortlist.
- **Do not:** add an entry to the shortlist without the research.

### `evidence.opened`

- **About:** the pick
- **Broken if:** no independent page about this product was opened.
- **Do:** open an independent page about this product, or choose a product that has one. If no product passes, set the outcome to INSUFFICIENT_EVIDENCE and take the pick out.
- **Do not:** write that a page was opened if it was not.

### `order.score`

- **About:** the pick
- **Broken if:** there is one pick with a `fundamentals_score`, and another product that is left has a higher one, or the same one and at least as many sources. `pick_basis` with a kind turns this part off. The report then says why the pick was chosen.
- **Do:** choose the other product, or say in pick_basis why the pick is still the choice.
- **Do not:** change a score to fit the pick.

### `order.features`

- **About:** the pick
- **Broken if:** there is one pick, and another product that is left is better on the features: both have a known level for at least three features of the list, the other product is lower on none of them, and it is higher on at least one. `pick_basis` with a kind turns this part off too.
- **Do:** choose the other product, or say in pick_basis why the pick is still the choice.
- **Do not:** change a level to fit the pick.

### `names.pick`

- **About:** the pick
- **Broken if:** product, maker and `durable_ids` of the pick fit no entry of `candidates`, or they fit two different ones.
- **Do:** correct product, maker and durable_ids of the pick, so that all of them name one entry of candidates.
- **Do not:** change a candidate to fit the pick.

### `names.twice`

- **About:** the pick if a finalist is involved, else the record
- **Broken if:** one product stands two times in `candidates` or two times in `shortlist`, or the pick is also a runner-up.
- **Do:** keep one entry for each product, with the claims and the limit entries of all its copies. Take the pick out of runners_up.
- **Do not:** delete a claim, a recall or a broken limit.

### `names.other`

- **About:** the record
- **Broken if:** a runner-up or an entry of the shortlist fits no entry of `candidates`, or two different ones.
- **Do:** correct product, maker and durable_ids of this entry, so that all of them name one entry of candidates. If the product is missing there, add it.
- **Do not:** delete an entry that names a recall or a broken limit.

### `names.offer`

- **About:** the record
- **Broken if:** an offer has no `product` and no number of a product, or the product that it names fits no entry of `candidates`.
- **Do:** write product and maker of each offer as they stand in candidates.
- **Do not:** give an offer to a product that it is not for.

### `citation.unlisted`

- **About:** the pick for a finalist, the record for a runner-up
- **Broken if:** a claim or an entry of `filter_results` cites an address that is not in `sources_hit` and not in `sources_failed_or_blocked`. An entry about a recall and an entry without an address are not tested.
- **Do:** correct the address, open the right page, or remove the claim.
- **Do not:** add an address that this run did not see.

### `citation.failed`

- **About:** the pick for a finalist, the record for a runner-up
- **Broken if:** a claim or an entry of `filter_results` says that a page was opened, and the page is in `sources_failed_or_blocked`. An entry about a recall is not tested.
- **Do:** open another page that says the same, or remove the claim.
- **Do not:** take the page out of the list of failed pages, if it did fail.

### `triage.safety`

- **About:** the pick
- **Broken if:** `triage.safety_relevant` is true, and the depth is `light`.
- **Do:** do the research that the signals ask for, and then correct triage.depth.
- **Do not:** change only the word for the depth.

### `triage.depth`

- **About:** the record
- **Broken if:** the depth is one step less than the table in [triage.md](triage.md) says and `depth_reason` is empty, or it is two steps less. A reason does not help for two steps.
- **Do:** do the research that the signals ask for. For one step less, a reason in triage.depth_reason is enough.
- **Do not:** change a signal to fit the depth.

### `features.list`

- **About:** the record
- **Broken if:** the list has fewer than 3 or more than 6 different names, or two equal ones. Small and capital letters do not make a name different. A name of signs that nobody sees does not count.
- **Do:** write 3 to 6 different features from the buyer's words.
- **Do not:** add a feature to fit the pick.

### `features.compared`

- **About:** the record
- **Broken if:** the compared products and the removed products together are fewer than two. A product that stands only in `candidates` and was not removed does not count.
- **Do:** compare one more product, or lower the outcome.

### `features.levels`

- **About:** the record
- **Broken if:** the product has no known level for any feature of the list. This also looks at each product of a tie, and at a pick that is removed.
- **Do:** name the feature in a claim that supports a level. If no page says anything, set level to null, write an unknown_reason (not_found, blocked, conflict or not_checked) and lower the outcome.
- **Do not:** type a level that no claim supports.

## What the checks cannot find

- Discern does not check if anybody searched for a recall, and it does not compare helper returns with the record. An
  `ok` for a recall proves nothing. Tell the buyer to look at the site of the safety agency.
- A recall, a broken limit, a claim or a number that a helper reported and that the agent did not copy into the record, or
  copied wrongly, is not found.
- An agent can write to the drafts folder. An agent that deletes the session, or that starts again with a new name and
  other words for the need, leaves no trace.
- No tool can prove that the feature list did not change after the first teardown.
