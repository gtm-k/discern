package ui

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"testing"

	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/lipgloss"
	"github.com/charmbracelet/x/ansi"
	"github.com/muesli/termenv"

	"discern/viewer/store"
)

var tab = tea.KeyMsg{Type: tea.KeyTab}

// The Node tools make each bar. The screen shows it with no change of a sign, with its value beside it, and all
// bars begin in one column. A text of a page can be a false bar, and it gives none.
func TestBarsAreTheOnesOfTheFile(t *testing.T) {
	eachFixture(t, "*.json", func(t *testing.T, name string) {
		f := fixture(t, name)
		table := typed(t, f).Table
		if table == nil {
			return
		}
		m := openFixture(t, f, 80, 40)
		for _, w := range []int{120, 80, 74, 40, 39, 30} {
			m = m.resize(w, 40)
			for page := range rivalPages(table) {
				screen := content(m)
				var want []string
				for i := range table.Features {
					for _, p := range shownOn(table, page) {
						want = append(want, p.Cells[i].Glyphs)
						if !strings.Contains(screen, p.Cells[i].Glyphs+"  "+p.Cells[i].Text) && !(w < 40 && strings.Contains(screen, p.Cells[i].Glyphs+"\n "+p.Cells[i].Text)) {
							t.Errorf("%s, %d columns, page %d: %q does not stand beside its bar", name, w, page, p.Cells[i].Text)
						}
					}
				}
				bars, at := barsOf(screen)
				if !slices.Equal(bars, want) {
					t.Errorf("%s, %d columns, page %d: got the bars\n%s\nwant\n%s", name, w, page, strings.Join(bars, "\n"), strings.Join(want, "\n"))
				}
				if slices.Min(at) != slices.Max(at) {
					t.Errorf("%s, %d columns: the bars begin at the columns %v", name, w, at)
				}
				m = press(m, tab)
			}
		}
	})
}

// The sentence about a tie has a line of its own below the count line.
func TestSentenceOfATie(t *testing.T) {
	m := openFixture(t, fixture(t, "tie"), 120, 40)
	for _, w := range []int{120, 80, 74} {
		m.width = w
		if want := "\nWe know 8 of 9 answers. 1 of them rests on a search result only.\nThese products are tied. Choose by the row that matters most to you.\n\n"; !strings.Contains(content(m), want) {
			t.Errorf("%d columns: want%sin\n%s", w, want, content(m))
		}
	}
}

// code is the color code of a hexadecimal color.
func code(hex string) string {
	var r, g, b int
	if _, err := fmt.Sscanf(hex, "#%02x%02x%02x", &r, &g, &b); err != nil {
		panic(err)
	}
	return fmt.Sprintf("38;2;%d;%d;%dm", r, g, b)
}

// The colors of a dark and of a light terminal, written here a second time.
var testColors = map[string]struct{ accent, other string }{
	"dark":  {code("#c9dcd1"), code("#5fa183")},
	"light": {code("#163a2e"), code("#3f7d64")},
}

// The bars of the pick and of tied products have the accent color, and all others the neutral one. The style is
// the one that was set at the start, also if the terminal would answer something else.
func TestColorsOfTheBars(t *testing.T) {
	setColors(t, termenv.TrueColor)
	background := lipgloss.HasDarkBackground()
	t.Cleanup(func() { lipgloss.SetHasDarkBackground(background) })
	accents := map[string]int{}
	for _, name := range []string{"pick-four", "tie", "tie-one-unproven", "recalled-pick", "unproven-shown", "eight-products"} {
		f := fixture(t, name)
		table := typed(t, f).Table
		for style, color := range testColors {
			lipgloss.SetHasDarkBackground(style == "light")
			for _, w := range []int{80, 40} {
				screen := content(openFixture(t, f, w, 40).WithStyle(style))
				var want []string
				for i := range table.Features {
					for _, p := range shownOn(table, 0) {
						filled := strings.Trim(p.Cells[i].Glyphs, "░·│")
						switch {
						case filled == "":
							want = append(want, "")
						case p.Label == "pick" || p.Label == "tied":
							want = append(want, color.accent)
						default:
							want = append(want, color.other)
						}
					}
				}
				var got []string
				for _, l := range linesOf(screen) {
					if !barSigns.MatchString(ansi.Strip(l)) {
						continue
					}
					found := ""
					for _, c := range []string{color.accent, color.other} {
						if strings.Contains(l, c+"█") || strings.Contains(l, c+"▒") {
							found += c
						}
					}
					got = append(got, found)
				}
				if !slices.Equal(got, want) {
					t.Errorf("%s, %s, %d columns: got the colors %q, want %q", name, style, w, got, want)
				}
				accents[name] += strings.Count(screen, color.accent)
				for other, wrong := range testColors {
					if other != style && (strings.Contains(screen, wrong.accent) || strings.Contains(screen, wrong.other)) {
						t.Errorf("%s: the style %s has a color of the style %s", name, style, other)
					}
				}
			}
		}
	}
	if accents["recalled-pick"] != 0 || accents["unproven-shown"] != 0 || accents["pick-four"] == 0 {
		t.Errorf("the accent color stands on the screens %v times", accents)
	}
}

// The name of the pick and of each tied product is bold in the chart and in the table, and no other name is. The name of a
// removed product is struck through in one piece. The mark in a bar has a color of its own.
func TestBoldNamesAndTheMark(t *testing.T) {
	setColors(t, termenv.TrueColor)
	for _, name := range []string{"pick-four", "tie", "tie-one-unproven", "recalled-pick", "unproven-shown"} {
		f := fixture(t, name)
		is := typed(t, f)
		for style, mark := range map[string]string{"dark": code("#e79f6b"), "light": code("#8f4718"), "unknown": code("#b8652f")} {
			for _, w := range []int{120, 80, 40} {
				m := openFixture(t, f, w, 40).WithStyle(style)
				screen, table, _ := strings.Cut(content(m), "All products")
				for _, r := range is.Removed {
					for part, text := range map[string]string{"list of removed products": screen, "table": table, "radar": content(typeText(m, "r"))} {
						if !strings.Contains(text, "\x1b[9m"+r.Product+"\x1b[0m") {
							t.Errorf("%s, %s, %d columns: %q is not struck through in one piece in the %s:\n%q", name, style, w, r.Product, part, text)
						}
					}
				}
				_, chart, _ := strings.Cut(screen, "We know")
				chart, _, _ = strings.Cut(chart, " rests on independent pages")
				for _, p := range shownOn(is.Table, 0) {
					for part, text := range map[string]string{"chart": chart, "table": table} {
						all, want := strings.Count(text, p.Product), 0
						if p.Label == "pick" || p.Label == "tied" {
							want = all
						}
						if bold := strings.Count(text, "\x1b[1m"+p.Product); all == 0 || bold != want {
							t.Errorf("%s, %s, %d columns: %q stands %d times in the %s and is bold %d times, want %d", name, style, w, p.Product, all, part, bold, want)
						}
					}
				}
				if all := strings.Count(chart, "│"); all == 0 || strings.Count(chart, mark+"│") != all {
					t.Errorf("%s, %s, %d columns: %d of %d marks have the color of the mark", name, style, w, strings.Count(chart, mark+"│"), all)
				}
			}
		}
	}
}

// The line that says what is wrong has the color of a warning, in both styles.
func TestColorOfAWarning(t *testing.T) {
	setColors(t, termenv.TrueColor)
	for style, color := range map[string]string{"dark": code("#f0a29a"), "light": code("#8c1d18")} {
		m := openFixture(t, fixture(t, "recalled-pick"), 80, 40).WithStyle(style)
		overwrite(t, m.dir, m.run.Entry.ID+".html", "")
		if line := "\x1b[1;" + color + "WARNING: \"Hazel Boil 2\" was removed for a recall."; !strings.Contains(content(m), line) {
			t.Errorf("%s: the warning has another color in\n%q", style, linesOf(content(m))[:4])
		}
		overwrite(t, m.dir, m.run.Entry.ID+".features.compare.json", "{}")
		if m = enter(esc(m)); !strings.Contains(content(m), "\x1b[1;"+color+"not checked") {
			t.Errorf("%s: the words \"not checked\" have another color in\n%q", style, linesOf(content(m))[:4])
		}
	}
}

// contrast is the contrast of two colors by the formula of WCAG 2.
func contrast(a, b [3]float64) float64 {
	light := func(c [3]float64) float64 {
		for i, v := range c {
			if v /= 255; v <= 0.04045 {
				c[i] = v / 12.92
			} else {
				c[i] = math.Pow((v+0.055)/1.055, 2.4)
			}
		}
		return 0.2126*c[0] + 0.7152*c[1] + 0.0722*c[2] + 0.05
	}
	return max(light(a), light(b)) / min(light(a), light(b))
}

var styledText = regexp.MustCompile("\x1b\\[([0-9;:]*)m([^\x1b]*)")

// A terminal that does not tell its background can be light or dark. There each text has the color of the terminal itself,
// and only signs have another color, which can be seen on both.
func TestColorsForAnUnknownBackground(t *testing.T) {
	if got := contrast([3]float64{255, 255, 255}, [3]float64{}); got < 20.99 || got > 21.01 {
		t.Fatalf("precondition: black and white have the contrast %v", got)
	}
	setColors(t, termenv.TrueColor)
	screens := map[string]string{}
	for _, name := range []string{"pick-four", "tie", "recalled-pick"} {
		m := openFixture(t, fixture(t, name), 80, 40).WithStyle("unknown")
		list := esc(m).WithProblems([]string{"Row 2 is empty."})
		for screen, text := range map[string]string{"comparison": content(m), "radar": content(typeText(m, "r")), "report": enter(m).View(), "list": list.View(), "filter": typeText(list, "/").View(), "rows left out": typeText(list, "p").View()} {
			screens[name+", "+screen] = text
		}
		overwrite(t, m.dir, m.run.Entry.ID+".features.compare.json", "{}")
		screens[name+", not checked"] = content(enter(esc(m)))
	}
	screens["a report"] = renderMarkdown("# One\n\nText *a* **b** ~~c~~ `code` [link](https://a.example) ![picture](https://b.example)\n\n## Two\n\n###### Six\n\n> quote\n\n- item\n\n1. one\n\n- [x] done\n\n---\n\n| a | b |\n|---|---|\n| c | d |\n\n```go\nfunc x() { return 1 }\n```\n\n    go x()\n", 80, "unknown")
	colored := map[string]bool{}
	for name, screen := range screens {
		for _, m := range styledText.FindAllStringSubmatch(screen, -1) {
			var c [3]float64
			switch n, _ := fmt.Sscanf(m[1], "38;2;%f;%f;%f", &c[0], &c[1], &c[2]); {
			case n == 3:
				if strings.Trim(m[2], "█▒░·│") != "" {
					t.Errorf("%s: the text %q has a fixed color", name, m[2])
				}
				for _, background := range [][3]float64{{255, 255, 255}, {12, 12, 12}} {
					if got := contrast(c, background); got < 3 {
						t.Errorf("%s: the color %v of %q has the contrast %.2f to %v", name, c, m[2], got, background)
					}
				}
				colored[m[1]] = true
			case regexp.MustCompile("(^|;)([349][0-9]|10[0-7])(;|$)").MatchString(m[1]):
				t.Errorf("%s: %q has the color code %q", name, m[2], m[1])
			}
		}
	}
	if len(colored) != 3 {
		t.Errorf("want one color for the other bars, one for the track and one for the mark, got %v", colored)
	}
	// What has a color in the other styles is bold here.
	for bold, name := range map[string]string{"WARNING: ": "recalled-pick, comparison", "Enough:": "recalled-pick, comparison", "Hard limits and price seen": "tie, comparison", "Removed products": "pick-four, comparison",
		"Facts": "tie, comparison", "All products": "tie, comparison", "date  ": "tie, list", ">2026": "tie, list", "ilter…": "tie, filter"} { // the cursor stands on the first letter
		if all := strings.Count(screens[name], bold); all == 0 || strings.Count(screens[name], "\x1b[1m"+bold) != all {
			t.Errorf("%s: %q is not bold in\n%q", name, bold, screens[name])
		}
	}
	if !strings.Contains(screens["tie, not checked"], "\x1b[1mnot checked\x1b[0m") {
		t.Errorf("the words \"not checked\" are not bold in\n%q", screens["tie, not checked"])
	}
	for _, heading := range []string{"One", "Two", "Six"} {
		if !regexp.MustCompile("\x1b\\[1m[# ]*" + heading).MatchString(screens["a report"]) {
			t.Errorf("the heading %q is not bold in\n%q", heading, screens["a report"])
		}
	}
	// The bars of the pick and of tied products have the color of the terminal, and the others do not.
	for _, name := range []string{"pick-four", "tie"} {
		table, own, plainBars := typed(t, fixture(t, name)).Table, 0, 0
		for _, p := range shownOn(table, 0) {
			for _, c := range p.Cells {
				if finalist(p.Label) && strings.ContainsAny(c.Glyphs, "█▒") {
					own++
				}
			}
		}
		for _, l := range linesOf(screens[name+", comparison"]) {
			if barSigns.MatchString(ansi.Strip(l)) && regexp.MustCompile("[ m][█▒]").MatchString(l) && !regexp.MustCompile("38;2;[0-9;]*m[█▒]").MatchString(l) {
				plainBars++
			}
		}
		if plainBars != own || own == 0 {
			t.Errorf("%s: %d bars have the color of the terminal, want %d", name, plainBars, own)
		}
	}
}

// A terminal of Windows gives no answer, and the library makes "dark" of that. So it is not asked there.
func TestDetectStyle(t *testing.T) {
	const xterm = "xterm-256color"
	for _, c := range []struct {
		system, term, named string
		dark                bool
		want                string
	}{
		{"windows", "", "", true, "unknown"}, {"windows", xterm, "", false, "unknown"},
		{"linux", xterm, "", true, "dark"}, {"linux", xterm, "", false, "light"}, {"darwin", xterm, "", true, "dark"}, {"darwin", xterm, "", false, "light"},
		// These do not pass the question on. The library then says "dark".
		{"linux", "screen", "", true, "unknown"}, {"darwin", "screen-256color", "", true, "unknown"}, {"linux", "tmux-256color", "", true, "unknown"}, {"linux", "dumb", "", true, "unknown"},
		{"linux", "tmux-256color", "0;15", false, "light"}, {"linux", "screen", "15;0", true, "dark"}, {"linux", "screen", "15;default;0", true, "dark"},
		// The library reads only a number behind the last sign ";".
		{"linux", "screen", "0;default", true, "unknown"}, {"linux", "tmux", "15", true, "unknown"},
	} {
		getenv := func(name string) string { return map[string]string{"TERM": c.term, "COLORFGBG": c.named}[name] }
		if got := detectStyle(c.system, getenv, func() bool { return c.dark }); got != c.want || New("/s", nil).WithStyle(got).style != c.want {
			t.Errorf("%s, %q, %q, dark %v: got %q, want %q", c.system, c.term, c.named, c.dark, got, c.want)
		}
	}
	// The variables and the system themselves: no question goes to a terminal of tmux, and on Windows to none.
	t.Setenv("COLORFGBG", "")
	for _, term := range []string{"tmux-256color", xterm} {
		t.Setenv("TERM", term)
		if got := DetectStyle(); (term != xterm || runtime.GOOS == "windows") && got != unknownBackground {
			t.Errorf("%s with TERM=%s: the style is %q", runtime.GOOS, term, got)
		}
	}
}

// faintCode begins a text in the faint style.
var faintCode = regexp.MustCompile("\x1b\\[(1;)?2[;m]")

// Without colors each screen says the same, and it has no code at all. No text of it is faint, because a rule, a
// reason or a warning must be easy to read.
func TestNoColorSaysTheSame(t *testing.T) {
	for _, name := range []string{"pick-four", "tie-one-unproven", "recalled-pick", "eight-products"} {
		f := fixture(t, name)
		setColors(t, termenv.TrueColor)
		m := openFixture(t, f, 80, 40)
		colored, none, faintText := content(m.WithStyle("dark")), content(m), helpStyle.Render("a")
		setColors(t, termenv.Ascii)
		noColor := content(m.WithStyle("dark"))
		if ansi.Strip(colored) != none || noColor != none || strings.Contains(none, "\x1b") {
			t.Errorf("%s: the screens differ:\n%s\n%s", name, none, noColor)
		}
		if colored == none || !faintCode.MatchString(faintText) {
			t.Errorf("%s: precondition: want colors", name)
		}
		if faintCode.MatchString(colored) {
			t.Errorf("%s: a text is faint in\n%q", name, colored)
		}
	}
}

func TestWidthCases(t *testing.T) {
	b, err := os.ReadFile(filepath.Join("..", "..", "evals", "width-cases.json"))
	if err != nil {
		t.Fatal(err)
	}
	var c struct {
		Cases []struct {
			Name, Text string
			Width      int
		}
	}
	if err := json.Unmarshal(b, &c); err != nil || len(c.Cases) < 27 {
		t.Fatalf("%d cases, %v", len(c.Cases), err)
	}
	for _, tc := range c.Cases {
		if got := cellWidth(tc.Text); got != tc.Width {
			t.Errorf("%s: got %d columns, want %d", tc.Name, got, tc.Width)
		}
	}
}

// tab goes through all rivals and begins again. The first product stands on each page.
func TestTabReachesEveryRival(t *testing.T) {
	for _, w := range []int{80, 40} {
		m := openFixture(t, fixture(t, "eight-products"), w, 24)
		first := content(m)
		var lines []string
		seen := map[string]int{}
		for range 4 {
			head, _, _ := strings.Cut(content(m), "All products") // the table below names each product
			_, head, _ = strings.Cut(head, "We know")
			for _, p := range typed(t, fixture(t, "eight-products")).Table.Products {
				if has(head, p.Product) || w == 80 && strings.Contains(head, p.Product[:12]) {
					seen[p.Key]++
				}
			}
			for _, l := range linesOf(head) {
				if strings.HasPrefix(l, "Rival") {
					lines = append(lines, l)
				}
			}
			m = press(m, tab)
		}
		if want := []string{"Rivals 1 to 2 of 7", "Rivals 3 to 4 of 7", "Rivals 5 to 6 of 7", "Rival 7 of 7"}; !slices.Equal(lines, want) {
			t.Errorf("%d columns: got %q, want %q", w, lines, want)
		}
		if len(seen) != 8 || seen["p1"] != 4 {
			t.Errorf("%d columns: got the products %v", w, seen)
		}
		if content(m) != first {
			t.Errorf("%d columns: tab behind the last page does not show the first one", w)
		}
	}
	for _, name := range []string{"tie", "smallest-table", "light-run"} {
		m := openFixture(t, fixture(t, name), 80, 24)
		if strings.Contains(content(m), "\nRival") || press(m, tab).View() != m.View() {
			t.Errorf("%s: with two rivals or fewer tab must change nothing:\n%s", name, content(m))
		}
	}
}

// A person sees what a key has done, also in a low window and from each place of the screen.
func TestKeysChangeWhatIsVisible(t *testing.T) {
	for _, w := range []int{80, 40} {
		m := openFixture(t, fixture(t, "eight-products"), w, 24)
		for at := range m.viewport.TotalLineCount() {
			m.viewport.SetYOffset(at)
			next := press(m, tab)
			if next.View() == m.View() {
				t.Errorf("%d columns, line %d: tab changes nothing that is visible", w, at)
			}
			if !strings.Contains(next.View(), "│") {
				t.Errorf("%d columns, line %d: tab shows no bar:\n%s", w, at, next.View())
			}
		}
		m.viewport.GotoTop()
		for i, title := range []string{"Fund", "Cons", "Evid", "Clean"} {
			next := press(m, runeKey(rune('1'+i)))
			if screen := next.View(); screen == m.View() || !strings.Contains(screen, "All products") || !strings.Contains(screen, "▼"+title) {
				t.Errorf("%d columns: the key %d does not show the sorted table:\n%s", w, i+1, screen)
			}
		}
	}
}

// Each run opens at the first page of rivals, in the order of its file and with no radar, whatever the person did in the
// run before.
func TestEachRunOpensFresh(t *testing.T) {
	dir := newStore(t, t.TempDir())
	var index []map[string]any
	for _, name := range []string{"eight-products", "six-products"} {
		f := fixture(t, name)
		index = append(index, addRun(t, dir, f, comparisonOf(typed(t, f)), shortReport))
	}
	writeIndex(t, dir, index...)
	list := openStore(t, dir, 80, 24)
	fresh := []string{content(enter(list)), content(enter(press(list, down)))}
	if fresh[0] == fresh[1] {
		t.Fatal("precondition: want two runs")
	}
	for _, keys := range []string{"2", "r"} {
		m := typeText(press(enter(list), tab), keys)
		if content(m) == fresh[0] {
			t.Fatal("precondition: the keys change nothing")
		}
		if got := content(enter(esc(m))); got != fresh[0] {
			t.Errorf("%s: the same run opens as\n%s", keys, got)
		}
		if got := content(enter(press(esc(m), down))); got != fresh[1] {
			t.Errorf("%s: the next run opens as\n%s", keys, got)
		}
	}
}

// A terminal that orders a line by its direction would move a bar or a number to the other side of a name in Hebrew or
// Arabic. The sign U+200E directly behind the name stops that. It stands on each line of a name that has something behind
// it, and nowhere else.
func TestNamesFromRightToLeft(t *testing.T) {
	const mark, short, long = "\u200e", "שקט", "سماعات هادئة جدا للرحلات الطويلة بالقطار"
	f := fixture(t, "pick-four")
	text := strings.NewReplacer("Birch Hush", short, "Cedar Calm Pro", long, "\"Dogwood\"", "\"דוגווד\"").Replace(toJSON(t, f))
	if err := json.Unmarshal([]byte(text), &f); err != nil {
		t.Fatal(err)
	}
	f["table"].(map[string]any)["products"].([]any)[2].(map[string]any)["price"] = strings.Repeat("9 USD at a shop with a long name, ", 5) + "end"
	m := openFixture(t, f, 80, 40)
	pages := func(w int) string {
		m := m.resize(w, 40)
		return content(m) + "\n" + content(press(m, tab))
	}
	name := wrapSpans(nameWidth, 0, plain(long+" (runner-up)"))
	if len(name) != 2 || !strings.HasSuffix(name[1], " (runner-up)") {
		t.Fatalf("precondition: want a name of two lines, got %q", name)
	}
	first, second := "  "+name[0]+mark, "  "+strings.TrimSuffix(name[1], " (runner-up)")
	pad := func(line string, width int) string { return line + strings.Repeat(" ", width-cells(line)) }
	for _, w := range []int{120, 80, 75} {
		screen := pages(w)
		for _, want := range []string{
			"\n" + pad("  "+short+mark+" (runner-up)", barAt) + "█", // beside a bar
			"\n" + pad("  "+short+mark+" (runner-up)", barAt) + "2 of 2 met ",
			"\n" + pad(first, barAt) + "█", "\n" + second + " (runner-up)\n", // the second line has nothing behind it
			"\n" + pad(first, barAt) + "1 not known  9 USD", "\n" + pad(second+mark+" (runner-up)", barAt) + "   ",
		} {
			if !strings.Contains(screen, want) {
				t.Errorf("%d columns: want %q in\n%s", w, want, screen)
			}
		}
		_, table, _ := strings.Cut(screen, "All products")
		wide := strings.Contains(table, "Fundamentals")
		if want := map[string]int{short + mark + " · Birch": 2, long + mark + " · Cedar": 2, "Dogwood Still 2 · דוגווד" + mark: 2}; w == 120 {
			for text, n := range want {
				if !wide || strings.Count(screen, text) != n {
					t.Errorf("%d columns: want %q %d times in the table:\n%s", w, text, n, screen)
				}
			}
		} else if wide {
			t.Errorf("%d columns: precondition: want the narrow table", w)
		} else if strings.Contains(table, short+mark+" ·") {
			t.Errorf("%d columns: in the narrow table nothing stands behind a name:\n%s", w, table)
		}
		for _, l := range linesOf(screen) {
			if at := strings.Index(l, mark); at >= 0 && !regexp.MustCompile("[א-תء-ي]$").MatchString(l[:at]) {
				t.Errorf("%d columns: the sign does not stand directly behind the name in %q", w, l)
			}
		}
	}
	for _, w := range []int{74, 40} {
		if screen := pages(w); strings.Contains(screen, mark) {
			t.Errorf("%d columns: the name has a line of its own, and no sign:\n%s", w, screen)
		}
	}
	if screen := content(openFixture(t, fixture(t, "eight-products"), 120, 40)); strings.Contains(screen, mark) {
		t.Errorf("a name from left to right has the sign:\n%s", screen)
	}
}

// In the list a number or a word stands behind the need and the pick, and behind the words of the filter.
func TestNamesFromRightToLeftInTheList(t *testing.T) {
	const mark, name = "\u200e", "שקט"
	confidence, long := 0.7, strings.Repeat(name+" ", 40)
	for pick, want := range map[string]string{name: name + mark, long: "…" + mark, "Hush\u200f": "Hush\u200f" + mark} {
		es := []store.Entry{{ID: "a", Timestamp: "2026-12-24T10:15:00.000Z", Need: name, Outcome: "RECOMMEND", Pick: &pick, Confidence: &confidence, Checked: true}}
		screen := New("/s", es).resize(120, 24).View()
		fits(t, screen, 120)
		if !strings.Contains(screen, name+mark+" ") || !regexp.MustCompile(regexp.QuoteMeta(want)+" *0\\.70").MatchString(ansi.Strip(screen)) {
			t.Errorf("want %q before the confidence in\n%s", want, screen)
		}
	}
	dir := writeStore(t, []testRun{{id: "a", need: "n " + name, product: "p", reason: "r", report: "one"}})
	if screen := typeText(openStore(t, dir, 80, 24), "/"+name).View(); !strings.Contains(screen, "Runs that match \""+name+mark+"\": 1 of 1.") {
		t.Errorf("no sign behind the words of the filter:\n%s", screen)
	}
}

// The radar explains the mark of an unproven model, whichever product of the drawing or of the list below it has the mark.
func TestRadarExplainsItsMark(t *testing.T) {
	f := fixture(t, "pick-four")
	for i, status := range []string{"pick", "runner_up", "disqualified", ""} {
		comparison := comparisonOf(typed(t, f))
		for n := range comparison.Items {
			comparison.Items[n].DurableUnresolved = false
		}
		at := slices.IndexFunc(comparison.Items, func(it store.CompareItem) bool {
			return it.Status == status && (status != "runner_up" || it.Product == comparison.RadarDefault.Series[1])
		})
		if (at < 0) != (status == "") {
			t.Fatalf("precondition: no product with the status %q", status)
		}
		if at >= 0 {
			comparison.Items[at].DurableUnresolved = true
		}
		dir := newStore(t, t.TempDir())
		writeIndex(t, dir, addRun(t, dir, f, comparison, shortReport))
		screen := content(typeText(enter(openStore(t, dir, 80, 40)), "r"))
		if marks, lines := strings.Count(screen, " (?)"), strings.Count(screen, "(?) the exact model is not confirmed"); status == "" && marks+lines > 0 || status != "" && (marks == 0 || lines != 1) {
			t.Errorf("%d, %q: %d marks and %d explanations in\n%s", i, status, marks, lines, screen)
		}
	}
}

// A number behind a name from right to left, with only signs between the two, moves to the other side of the name in many
// terminals. No line of the list, the comparison and the radar has that, with such names for the products, their makers and
// the need.
func TestNoNumberJoinsANameFromRightToLeft(t *testing.T) {
	joined := regexp.MustCompile("[א-ת][^א-ת\\p{L}\u200e]*[0-9]")
	const name = "שקט"
	f := fixture(t, "pick-four")
	text := strings.NewReplacer("Alder Quiet 5", name, "Birch Hush", "חרש", "Elm One", "אלון", `"Alder"`, `"אלדר"`, `"Birch"`, `"לבנה"`, "Removed for a recall.", "2 recalls.").Replace(toJSON(t, f))
	if err := json.Unmarshal([]byte(text), &f); err != nil {
		t.Fatal(err)
	}
	f["need"] = name
	is := typed(t, f)
	dir := newStore(t, t.TempDir())
	other := fixture(t, "tie-one-unproven")
	// A product that only the comparison file removes has no tag between its name and its reason.
	comparison, reason, rule := comparisonOf(is), "3 of 5 stars", oneRule
	comparison.Items = append(comparison.Items, store.CompareItem{Product: "ברוש", Status: "disqualified", DisqualifiedReason: &reason, DealbreakerRule: &rule})
	comparison.Counts.Considered++
	comparison.Counts.Removed++
	writeIndex(t, dir, addRun(t, dir, f, comparison, shortReport), addRun(t, dir, other, comparisonOf(typed(t, other)), shortReport))
	if err := os.Remove(filepath.Join(dir, "runs", typed(t, other).ID+".md")); err != nil { // "1 report could not be searched."
		t.Fatal(err)
	}
	for _, w := range []int{140, 120, 80, 75, 74, 60, 40, 22} {
		list := openStore(t, dir, w, 40)
		run := enter(enter(typeText(list, "/"+name))) // the first one leaves the filter
		if !strings.Contains(content(run), "Removed products") || !strings.Contains(content(typeText(run, "r")), "removed:") {
			t.Fatalf("precondition: %d columns: this is not the comparison or its radar:\n%s", w, run.View())
		}
		if w == 140 && (!has(list.View(), "Recommended with caveats") || !has(typeText(list, "/"+name).View(), "1 of 2. 1 report could") || !has(typeText(list, "/"+name+"ט").View(), "1 report could")) {
			t.Fatalf("precondition: a number does not stand behind the words of the filter:\n%s", typeText(list, "/"+name+"ט").View())
		}
		for place, screen := range map[string]string{
			"the list": list.View(), "a filter that finds a run": typeText(list, "/"+name).View(), "a filter that finds none": typeText(list, "/"+name+"ט").View(),
			"the comparison": content(run), "the next rivals": content(press(run, tab)), "the radar": content(typeText(run, "r")),
		} {
			for _, l := range linesOf(ansi.Strip(screen)) {
				if joined.MatchString(l) {
					t.Errorf("%d columns, %s: a number joins the name in %q", w, place, l)
				}
			}
		}
	}
}

// A drawing that the window cuts looks like a product with less consensus. The four values stay.
func TestRadarInAVeryNarrowWindow(t *testing.T) {
	m := typeText(openFixture(t, fixture(t, "pick-four"), 80, 24), "r")
	for w := 20; w < 27; w++ {
		screen := content(m.resize(w, 24))
		fits(t, screen, w)
		if strings.Contains(screen, "⠀") != (w >= 24) || has(screen, "The window is too narrow for the drawing.") != (w < 24) || !has(screen, "Consensus 0 · Evidence 0.90") {
			t.Errorf("%d columns: the drawing or its values are wrong in\n%s", w, screen)
		}
	}
}

// A bar that the window cuts looks like a lower level. So a window that is too small for a bar shows the value alone.
func TestNoBarIsCut(t *testing.T) {
	bar := regexp.MustCompile("[█▒░·│]{2,}")
	for _, name := range []string{"pick-four", "eight-products", "tie-one-unproven"} {
		f := fixture(t, name)
		table := typed(t, f).Table
		m := openFixture(t, f, 80, 40)
		for w := 14; w < 26; w++ {
			m = m.resize(w, 40)
			chart, _, _ := strings.Cut(content(m), "All products")
			bars, _ := barsOf(chart)
			if want := 3 * len(table.Features); w >= 22 && len(bars) != want || w < 22 && bar.MatchString(chart) {
				t.Errorf("%s, %d columns: got %d whole bars in\n%s", name, w, len(bars), chart)
			}
			for i := range table.Features {
				for _, p := range shownOn(table, 0) {
					if !has(chart, p.Cells[i].Text) {
						t.Errorf("%s, %d columns: the value %q is not whole in\n%s", name, w, p.Cells[i].Text, chart)
					}
				}
			}
			for _, l := range linesOf(chart) {
				if cells(l) > w {
					t.Errorf("%s, %d columns: a line has %d cells: %q", name, w, cells(l), l)
				}
			}
		}
	}
}

// A price that is too long for its line goes on below its own start, and not below the limits.
func TestLongPriceGoesOnBelowItsStart(t *testing.T) {
	const price = "1,234.50 of the currency that nobody knows, before tax and before the delivery, as the shop wrote it on that day"
	f := fixture(t, "pick-four")
	f["table"].(map[string]any)["products"].([]any)[0].(map[string]any)["price"] = price
	for _, w := range []int{75, 80, 120} {
		lines := linesOf(content(openFixture(t, f, w, 40)))
		i := slices.IndexFunc(lines, func(l string) bool { return strings.Contains(l, "1,234.50") })
		at := strings.Index(lines[i], "1,234.50")
		got := lines[i][at:]
		for i++; strings.HasPrefix(lines[i], strings.Repeat(" ", at)) && lines[i][at] != ' '; i++ {
			got += " " + lines[i][at:]
		}
		if got != price {
			t.Errorf("%d columns: below the start of the price stands only %q:\n%s", w, got, strings.Join(lines[:i+1], "\n"))
		}
	}
}

// A further line of a text begins exactly at its indent, also if the text has several spaces where the line breaks. A
// break before the text itself would only leave its first line empty.
func TestFurtherLinesBeginAtTheIndent(t *testing.T) {
	word := strings.Repeat("abcdefghij", 7)
	for name, c := range map[string]struct {
		width, hang int
		text        string
		want        []string
	}{
		"spaces at the end of a line":   {27, 0, "Cedar Calm Pro Travel Model   2", []string{"Cedar Calm Pro Travel Model", "2"}},
		"spaces with an indent":         {30, 6, "    ↳ too loud in the   night train", []string{"    ↳ too loud in the   night", "      train"}},
		"a long word behind a verdict":  {75, 16, "  Maybe better: " + word, []string{"  Maybe better: " + word[:59], strings.Repeat(" ", 16) + word[59:]}},
		"a long word later in the line": {75, 16, "  Maybe better: small, " + word, []string{"  Maybe better: small,", strings.Repeat(" ", 16) + word[:59], strings.Repeat(" ", 16) + word[59:]}},
		"a long word in a list":         {40, 4, "  - " + word, []string{"  - " + word[:36], "    " + word[36:]}},
		"no indent":                     {40, 0, "a " + word, []string{"a", word[:40], word[40:]}},
		"an indent of half the window":  {20, 41, "limits that are long  9 USD", []string{"limits that are long", "          9 USD"}},
	} {
		if got := wrapSpans(c.width, c.hang, plain(c.text)); !slices.Equal(got, c.want) {
			t.Errorf("%s: got\n%s\nwant\n%s", name, strings.Join(got, "\n"), strings.Join(c.want, "\n"))
		}
	}
}
