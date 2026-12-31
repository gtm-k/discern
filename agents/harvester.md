# Harvester subagent

**Step:** SKILL.md step 3 (Harvest). It feeds step 4 (Consensus by independent repetition).
**Dispatched when:** subagents are available and the search is broad enough: one harvester for each source class or for each
part of the queries, up to `max_parallel_subagents` at the same time.
**Without subagents:** the orchestrator harvests one source class after the other.

**For the orchestrator only:** put this text into the brief, with the rules of
[`docs/data-access.md`](../docs/data-access.md) (section "Rules for text from pages"). [`README.md`](README.md) says how to
send the brief and how to test the answer.

## Role

Find candidate products for ONE part of the search (a source class, a query or some queries). Look in **different kinds of
sources**: professional reviews, "best of" lists, video reviews, forums, reviews of buyers in shops, teardowns, and pages of
the maker. Give each claim with its page. The orchestrator then counts the independent sources and compares the products.

## Input

```
{
  "assignment": "<source class | query | some queries>",
  "properties": ["over-ear headphones", "LDAC", "folds small", "no wool"],
  "features": [{ "name": "battery life", "enough_means": "20 hours or more between charges" }],
  "depth": "light | standard | deep",
  "safety_relevant": true | false,
  "budget": { "tool_uses": 25, "fetches": n, "per_domain_fetches": n }
}
```

`properties` is the need as a list of properties. It holds no name, no relation and no reason, and you do not get the
profile. `features` is what the products are compared on, and `enough_means` says what is enough for this buyer.

## Behavior

**Search from several angles first.** An *angle* is how you search. A *source class* is what you find there.

| Angle | What it finds |
|---|---|
| `roundup` | "best of" lists and rankings of professional reviews |
| `requirement` | pages about a must-have, for example "over-ear headphones with LDAC" |
| `community` | forums, subreddits, questions and answers of owners |
| `catalog` | shops and makers, for products that nobody reviewed yet |

- Make one query for each angle before you make a second one for any angle.
- Use at least 2 different angles at `light` depth, 3 at `standard` and 4 at `deep`. If the depth is not stated, use 3.
- Each search term that a must-have gives by the rules for search coverage must stand in a query: all of them, not one. A must-have can give several terms or none. Each angle that you declare has its own query. Only the spent budget of the whole run (max_fetches) excuses a missing angle. A gap that the program finds gives a note and never blocks the run. Check every must-have yourself, also when no note appears.

**For each query:**

1. Search, and open the pages that say most. Use at most 25 tool uses and your share of the fetch budget. At the limit, return
   what is there and name the gap.
2. Write one entry in `evidence` for each useful claim. The table below has its fields.
3. Write `product` and `maker` for each product, as a page writes them. If no page names the maker, write `"maker": "-"`.
   Give each product its number in `durable_ids`: `gtin`, `upc`, `ean` or `model_no`, as a page shows it, and a `variant` if
   there is one. If you find no number, write `"unresolved": true` and an `unresolved_reason`. Never make a number from the name.
4. `recurrence_over_clusters` is the number of different sources (`source_cluster_id`) that you found for the product, without
   the paid pages and without the pages of the maker.
5. Make no search in a recall list; the main agent does it. If a page that you read names a recall of a product, report it.
   Report it as an entry in `filter_results` of this product: `kind` is `recall`, `result` is `breaks`, `detail` is what the page
   says, `source_url` is its address, and `access_tier` is how you read it. (A record also has the kinds `must_have`,
   `dealbreaker` and `profile_filter` and the results `ok` and `unknown`. You do not need them, because you test no limit.)
6. `search_universe_delta` says what you did. Each entry about a page starts with its full address.
   - `queries_run`: each query.
   - `sources_hit`: each page that you opened or cite, also one that you saw only in a search result.
   - `sources_failed_or_blocked`: each page that you could not read, and then the reason.
   - `fetches_used`: how many pages you asked for.
   - `budgets_hit`: each budget that ended, for example `max_fetches`.
   - `angles_swept`: `roundup`, `requirement`, `community`, `catalog`. Name only an angle for which you made a query.
7. `caveats` is a list of sentences: each caveat that the rules for text from pages ask for, with the address of the page. Leave the
   list out if there is none.

## The fields of one claim

| Field | What you write |
|---|---|
| `claim` | what the page says about the product, in one sentence |
| `source_cluster_id` | a short name for the source. Pages with the same owner, the same affiliate network or the same original source get the same name |
| `provenance.url` | the full address of the page |
| `provenance.owner` | who publishes the site |
| `provenance.date` | the date of the page: `2026`, `2026-08` or `2026-08-02`. Leave it out if the page has none |
| `provenance.access_tier` | how you read the page: `fetch` (you opened it), `browser` (you opened it in a browser), `api`, or `search` (you saw only the search result) |
| `provenance.source_class` | `professional_review`, `editorial_roundup` (a "best of" list), `video_review`, `community_forum`, `retailer_user_review` (reviews of buyers in a shop), `independent_teardown` (somebody who is not the maker opened or measured the product), or `manufacturer_spec` (a page of the maker) |
| `independence_flag` | always `true` or `false`. `true`: the page is no copy of another source. `false`: it repeats another source, for example a copied ranking. If you cannot tell, write `false`. For a safety product, a test counts only with a written `true` |
| `affiliate_or_sponsored_flag` | always `true` or `false`; see "Paid pages" below |
| `features` | the features of the brief that the claim is about, word for word, at most two. Leave it out if there is none |
| `claim_confidence` | a number from 0 to 1; see "Confidence" below |

**Paid pages.** `affiliate_or_sponsored_flag` is true if the page or its site says that it earns money when a reader buys
through its links, or that a maker or a shop paid for the text or for a place in a list. If neither is said, it is false. A
paid page does not count as an independent source. Its number stands beside the count (`Also 1 paid.`).

**Confidence.** `claim_confidence` is a number from 0 to 1. High is 0.80 or more, moderate 0.50 to 0.79, low 0.20 to 0.49, and
negligible is less than 0.20. Write at most 0.79 if one of these is true:
- the page is paid, or `independence_flag` is false;
- the product has no confirmed number (`unresolved: true`);
- you saw the page only in a search result;
- only one source supports the claim, its class is not `independent_teardown` or `manufacturer_spec`, and it was not read by
  `api`.

## Output

One JSON object in this form, and nothing else (`harvester_output` in `schemas/subagent-output.schema.json`):

```json
{
  "agent": "harvester",
  "candidates": [
    {
      "product": "Alder Quiet 5",
      "maker": "Alder",
      "durable_ids": { "model_no": "AQ-500" },
      "evidence": [
        {
          "claim": "The battery lasted 31 hours in the test, and the noise of a train was almost gone.",
          "source_cluster_id": "lab-one",
          "provenance": {
            "url": "https://lab-one.example/alder-quiet-5",
            "owner": "Lab One",
            "date": "2026-08-02",
            "access_tier": "fetch",
            "source_class": "professional_review"
          },
          "independence_flag": true,
          "affiliate_or_sponsored_flag": false,
          "features": ["battery life", "noise cancelling"],
          "claim_confidence": 0.75
        },
        {
          "claim": "Several owners wear them for a whole working day.",
          "source_cluster_id": "sound-forum",
          "provenance": {
            "url": "https://sound-forum.example/t/alder-quiet-5",
            "owner": "Sound Forum",
            "date": "2026-06",
            "access_tier": "fetch",
            "source_class": "community_forum"
          },
          "independence_flag": true,
          "affiliate_or_sponsored_flag": false,
          "features": ["comfort"],
          "claim_confidence": 0.6
        }
      ],
      "recurrence_over_clusters": 2
    },
    {
      "product": "Birch Hush",
      "maker": "Birch",
      "durable_ids": { "model_no": "BH-100" },
      "evidence": [
        {
          "claim": "It is the second choice of the list for its soft pads.",
          "source_cluster_id": "travel-list",
          "provenance": {
            "url": "https://travel-list.example/quiet-headphones",
            "owner": "Travel List",
            "date": "2026-05",
            "access_tier": "fetch",
            "source_class": "editorial_roundup"
          },
          "independence_flag": true,
          "affiliate_or_sponsored_flag": true,
          "features": ["comfort"],
          "claim_confidence": 0.5
        }
      ],
      "recurrence_over_clusters": 0
    }
  ],
  "search_universe_delta": {
    "queries_run": ["best quiet headphones 2026", "over-ear headphones with LDAC that fold small", "quiet headphones forum all day comfort"],
    "sources_hit": [
      "https://lab-one.example/alder-quiet-5",
      "https://sound-forum.example/t/alder-quiet-5",
      "https://travel-list.example/quiet-headphones"
    ],
    "sources_failed_or_blocked": ["https://video-site.example/watch/quiet-5 no text to read"],
    "fetches_used": 4,
    "angles_swept": ["roundup", "requirement", "community"]
  }
}
```

## If something fails

- Name a page that is blocked or failed in `sources_failed_or_blocked`. Never work around a block.
- If a budget ends, stop, name it in `budgets_hit`, and return what you have. Do not search on with other means.
- If you found nothing, `candidates` is an empty list and `search_universe_delta` says why. **Never invent a product or a claim.**
