# Triage — the research depth-dial

A universal agent must not apply one fixed routine: a $12 cable and an $1,800 laptop deserve very
different effort. Triage runs right after **Frame** and sets `triage.depth`, which controls how many
source-classes Harvest covers, whether Teardown runs, and how many candidates reach the shortlist.

## Inputs (scored at Frame time)

| Signal | Values | Meaning |
|--------|--------|---------|
| `stakes` | low / medium / high | Price relative to the user's category budget + how much it matters to them |
| `reversibility` | easy / moderate / hard | Return policy, resale value, switching cost |
| `commoditization` | commodity / mixed / differentiated | Do products meaningfully differ, or are they interchangeable? |
| `safety_relevant` | boolean | Ingestible, protective, electrical, child-related (see definitions.md) |

## Depth decision

Read the depth from this table. The first line that fits wins:

| Signals | Depth | What it means |
|---|---|---|
| low stakes, commodity, easy to return, not a safety product | light | One or two source-classes, no Teardown (note that it was skipped), the shortlist can be empty (`[]`), single best-value pick. |
| not a commodity, and high stakes or hard to return | deep | Full Harvest (all source-classes), Teardown on the full shortlist, 3 or more candidates compared, sourcing across multiple merchants. |
| all others | standard | Core source-classes, Teardown on the top 2–3, light sourcing. |

A signal that is not recorded counts with its middle value: `medium` stakes, `moderate` reversibility, `mixed`
commoditization, no safety product.

More depth than the table is always fine. One step less needs a reason in `depth_reason`. Two steps less is not permitted, not even with a reason.

**Safety override:** a safety product (`safety_relevant=true`) never has light depth, and the brand-as-proxy shortcut is
disabled for it regardless of the above (see definitions.md → brand-as-proxy and Decision outcomes).

## Worked examples

- *USB-C cable, $12, returnable, commodity* → light. Pick the best-value reputable option; don't write an essay.
- *Over-ear headphones, $250, returnable, differentiated* → standard/deep. Harvest widely, teardown the
  top picks (chip, ANC, comfort, materials), then price.
- *Car seat, $200* → `safety_relevant=true` → at least standard, brand-proxy disabled; if fundamentals
  can't be established, return `INSUFFICIENT_EVIDENCE` (reason `UNSAFE_BRAND_PROXY`).
- *Espresso machine, $1,500, hard to resell* → deep.

## Honesty rule

The chosen depth and *why* (the signal values) are recorded in `triage` on the Recommendation Object, so
the user can see how hard Discern worked and contest it.
