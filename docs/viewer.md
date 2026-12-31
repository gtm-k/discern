# The terminal viewer

`discern-view` shows the saved runs of a store: the list, the comparison of one run and its report. It only
reads. It changes no file, opens no web page and works out no result of its own.

## Start

```bash
cd viewer && go build -o discern-view . && cd ..
viewer/discern-view --store store
```

- `--store <folder>` is the folder of the store. Without it the viewer uses `./store`.
- `--style auto|dark|light|notty` sets the colors of all screens. `auto` asks the terminal one time, before
  the first screen. A terminal of Windows gives no answer. One whose `TERM` begins with `tmux`, `screen` or `dumb`
  gives none if the variable `COLORFGBG` does not name its background. There `auto` has colors that can be read on a dark and on a light background, and each
  text has the color of the terminal itself. `notty` has no colors. If the variable `NO_COLOR` is set, there are none either. Each screen says the same without colors.

## Keys

The line at the bottom of each screen names the keys that work there.

| Screen | Key | What it does | When |
|--------|-----|--------------|------|
| Run list | `↑` `↓` | move | |
| Run list | `pgup` `pgdn` | page | |
| Run list | `home` `end` | first or last | |
| Run list | `enter` `c` | compare | |
| Run list | `/` | filter | |
| Run list | `p` | rows left out | if a row cannot be shown |
| Run list | `q` `ctrl+c` | quit | |
| Filter | `type` | to filter | |
| Filter | `enter` `esc` | apply | |
| Filter | `ctrl+c` | quit | |
| Comparison | `↑` `↓` | scroll | |
| Comparison | `pgup` `pgdn` | page | |
| Comparison | `tab` | next rivals | if there are more rivals than the screen shows |
| Comparison | `1-4` | sort the table | if the run has a comparison file |
| Comparison | `r` | radar on or off | if the comparison file has a pick and a rival |
| Comparison | `enter` | report | if a run is open |
| Comparison | `esc` `q` | back to list | |
| Comparison | `ctrl+c` | quit | |
| Report | `↑` `↓` | scroll | |
| Report | `pgup` `pgdn` | page | |
| Report | `←` `→` | sideways | if a line is wider than the window |
| Report | `c` | comparison | |
| Report | `esc` `q` | back | |
| Report | `ctrl+c` | quit | |
| Rows left out | `↑` `↓` | scroll | |
| Rows left out | `pgup` `pgdn` | page | |
| Rows left out | `esc` `q` `p` | back to list | |
| Rows left out | `ctrl+c` | quit | |

## The run list

A sign before the need says what the check found. A run has one sign at most.

- `!` warning about the pick
- `*` warning about the record only
- `?` Discern does not know
- no sign: no broken rule

The date and the need always show. The outcome shows from 70 columns, the pick from 90 and the confidence
from 105. A text that is too long for its column ends with `…`. The filter looks at the need, the category, the
pick, the outcome and the first 1,000,000 bytes of each report.

## The comparison

The screen begins with the result of the check. Below it stand the result of the run, the chart, removed products,
the facts and the table of all products. Each bar has its value as text beside it.

- `█` rests on independent pages that were opened
- `▒` rests on weaker evidence
- `·` Discern does not know
- `│` from here on it is enough

If the files of a run are missing or do not fit together, the screen says "not checked" and gives the command that
makes them again. It then shows nothing of the check.

The key `r` goes to the radar. The line of the check and the result stand again above the drawing. Beside each name
stand the label and the marks that the product has in the table.

`enter` opens the report. `esc` goes back to the place in the comparison where you left it.

A visual page of a run is a file of its own. The screen gives its path, and you open it in a browser.

A window under 22 columns shows the values without bars, and one under 24 columns has no drawing of the radar.

**A limit.** A terminal with an East Asian setting can draw some signs of the bars two columns wide. Then the
bars are out of proportion. The number beside each bar stays right.
