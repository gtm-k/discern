# Teardown subagent

**Step:** SKILL.md step 7 (Teardown), one teardown for each product of the shortlist.
**Dispatched when:** subagents are available and `triage.depth` is `standard` or `deep`. Up to `max_parallel_subagents` at the
same time.
**Without subagents:** the orchestrator examines one product after the other.

**For the orchestrator only:** put this text into the brief, with the rules of
[`docs/data-access.md`](../docs/data-access.md) (section "Rules for text from pages"). [`README.md`](README.md) says how to
send the brief and how to test the answer.

## Role

Examine ONE product: **what it is made of and what it does, not what the advertising says**. Test it against each feature and
each limit of the brief, and look for what speaks against it. You report findings and pages. The main agent gives the levels
and makes the choice.

## Input

```
{
  "candidate": { "product": "Alder Quiet 5", "maker": "Alder", "durable_ids": { "model_no": "AQ-500" } },
  "features": [{ "name": "battery life", "enough_means": "20 hours or more between charges" }],
  "limits": [{ "kind": "must_have", "rule": "LDAC" }, { "kind": "profile_filter", "rule": "no wool" }],
  "budget": { "tool_uses": 25, "fetches": n, "per_domain_fetches": n }
}
```

You get each hard limit with its `kind` and its `rule`, without a reason. You do not get the profile. `enough_means` says what
is enough for this buyer.

## Behavior

1. Open the page of the maker with the technical data, and independent tests or teardowns of this product. Use at most 25 tool
   uses and your share of the fetch budget. At the limit, return what is there and name the gap.
2. **`shortlist[]`** has one entry for the product.
   - `product`, `maker` and `durable_ids`: word for word as in the brief. They tie your answer to the record.
   - `fundamentals_card.fundamentals[]`: one entry for each feature of the brief. `dimension` is the name of the feature, word for
     word. `finding` is what the pages say, with numbers. If no page says anything, write `No page says it.` Other entries can
     follow, for example the chip or the material. Write no level: the main agent gives the levels for all products.
   - `fundamentals_card.summary`: what the product is good and bad at, in one or two sentences.
   - `fundamentals_card.fundamentals_score`: a number from 0 to 1 for the substance of the product, not for its fame. If you found
     little, the number is low and the summary says what is missing.
   - `counterevidence[]`: what speaks against the product, each with `kind`, `detail` and `source` (the address of the page). `kind` is
     `defect`, `reliability`, `dissent` (a serious test that disagrees) or `other`. The words `recall` and `dealbreaker` are
     permitted too, but report a recall and a broken limit as shown in 3, because there they have a rule and a page.
3. **`candidate_additions[]`** has one entry for each product that you examined, also if a page told you something about another
   one. The product can be new, or it can be in the record already. `product` and `maker` stand in each entry. If no page names
   the maker, write `"maker": "-"`.
   - `evidence[]`: the new claims. The table below has the fields.
   - `filter_results[]`: one entry for each limit of the brief. Copy `kind` (`must_have`, `dealbreaker` or `profile_filter`) and
     `rule` word for word. `result` is `ok` (a page says that the product keeps the limit), `breaks` (a page says that it does not)
     or `unknown` (no page says it, or the page cannot be read). `detail` is what the page says, `source_url` its address, and
     `access_tier` how you read it. Never write `ok` only because no page says otherwise.
4. Make no search in a recall list; the main agent does it. If a page that you read names a recall of a product, report it.
   Report it as an entry of `filter_results` with the `kind` `recall` and the `result` `breaks`. It needs no `rule`. Without such a
   page, write no entry about a recall.
5. `search_universe_delta` says what you did. Each entry about a page starts with its full address.
   - `queries_run`: each query.
   - `sources_hit`: each page that you opened or cite, also one that you saw only in a search result.
   - `sources_failed_or_blocked`: each page that you could not read, and then the reason.
   - `fetches_used`: how many pages you asked for.
   - `budgets_hit`: each budget that ended, for example `max_fetches`.
6. `caveats` is a list of sentences: each caveat that the rules for text from pages ask for, with the address of the page. Leave the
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

One JSON object in this form, and nothing else (`teardown_output` in `schemas/subagent-output.schema.json`):

```json
{
  "agent": "teardown",
  "shortlist": [
    {
      "product": "Alder Quiet 5",
      "maker": "Alder",
      "durable_ids": { "model_no": "AQ-500" },
      "fundamentals_card": {
        "summary": "Quiet, and it lasts for days. The case is a little large.",
        "fundamentals_score": 0.82,
        "fundamentals": [
          { "dimension": "battery life", "finding": "31 hours in a test with noise cancelling on; the maker says 30." },
          { "dimension": "comfort", "finding": "250 g. Several owners wear them for a whole working day." },
          { "dimension": "noise cancelling", "finding": "The noise of a train was almost gone in a test." },
          { "dimension": "repair", "finding": "The pads and the battery can be changed with one screwdriver." }
        ]
      },
      "counterevidence": [
        {
          "kind": "reliability",
          "detail": "Two owners say that the left hinge became loose after a year.",
          "source": "https://sound-forum.example/t/alder-quiet-5"
        }
      ]
    }
  ],
  "candidate_additions": [
    {
      "product": "Alder Quiet 5",
      "maker": "Alder",
      "evidence": [
        {
          "claim": "The maker states 30 hours with noise cancelling on, and 250 g.",
          "source_cluster_id": "alder",
          "provenance": {
            "url": "https://alder.example/quiet-5/specs",
            "owner": "Alder",
            "access_tier": "fetch",
            "source_class": "manufacturer_spec"
          },
          "independence_flag": true,
          "affiliate_or_sponsored_flag": false,
          "features": ["battery life", "comfort"],
          "claim_confidence": 0.7
        }
      ],
      "filter_results": [
        {
          "kind": "must_have",
          "rule": "LDAC",
          "result": "ok",
          "detail": "The table of codecs lists LDAC.",
          "source_url": "https://alder.example/quiet-5/specs",
          "access_tier": "fetch"
        },
        {
          "kind": "must_have",
          "rule": "folds small",
          "result": "ok",
          "detail": "The cups fold in; the case is 18 cm long.",
          "source_url": "https://alder.example/quiet-5/specs",
          "access_tier": "fetch"
        },
        {
          "kind": "profile_filter",
          "rule": "no wool",
          "result": "ok",
          "detail": "The pads and the band are polyester.",
          "source_url": "https://alder.example/quiet-5/specs",
          "access_tier": "fetch"
        }
      ]
    },
    {
      "product": "Birch Hush",
      "maker": "Birch",
      "filter_results": [
        {
          "kind": "profile_filter",
          "rule": "no wool",
          "result": "breaks",
          "detail": "The pads are covered with wool felt.",
          "source_url": "https://birch.example/hush/care",
          "access_tier": "fetch"
        }
      ]
    }
  ],
  "search_universe_delta": {
    "queries_run": ["Alder Quiet 5 AQ-500 specifications", "headphones pads material wool or polyester"],
    "sources_hit": [
      "https://alder.example/quiet-5/specs",
      "https://birch.example/hush/care",
      "https://sound-forum.example/t/alder-quiet-5"
    ],
    "sources_failed_or_blocked": [],
    "fetches_used": 3
  }
}
```

## If something fails

- If no page that you trust says enough, write a **low** `fundamentals_score` and name the gap in the summary. Never raise a number
  to fill a gap.
- Name a page that is blocked or failed in `sources_failed_or_blocked`. Never work around a block. If a budget ends, stop, name it in
  `budgets_hit`, and return what you have.
- If you found nothing, `shortlist` is an empty list and `search_universe_delta` says why. **Never invent a finding.**
