# Changelog

## 0.3.0

- **Compare by feature.** Each result compares up to three products for each feature you care about, as bars with a number and a
  word. The report, a visual page (`store/runs/<id>.html`) and the terminal viewer show the same bars. "Not known" shows as a
  dotted bar and never counts as good or bad.
- **A check before you see a result.** `node tools/discern.mjs check` and `finish` test the result against written rules, for
  example your price limit, your hard limits and a recall that the research found. If a rule is still broken, the first line of
  the report says so.
- **A new first line in each report:** `Check:`, `WARNING` or `NOT CHECKED`.
- **Safer reading of web pages.** Page text cannot look like a part of the report, and the returns of helper agents are tested.
- **Saving.** A fault in one file does not lose a run, and `reindex` makes all outputs again from the run files.
- Runs of 0.2 stay readable. They show as "not checked".
