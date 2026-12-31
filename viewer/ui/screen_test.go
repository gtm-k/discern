package ui

import (
	"encoding/json"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/x/ansi"
	"github.com/muesli/termenv"

	"discern/viewer/store"
)

// inOrder tests that the texts stand on a screen in this order.
func inOrder(t *testing.T, name, screen string, texts ...string) {
	t.Helper()
	rest := squeezed(screen)
	for _, text := range texts {
		at := strings.Index(rest, squeezed(text))
		if at < 0 {
			t.Errorf("%s: %q is missing or stands too early in\n%s", name, text, screen)
			return
		}
		rest = rest[at+len(squeezed(text)):]
	}
}

// Every part of the features file stands on the first comparison screen, in one order.
func TestOrderOfTheComparisonScreen(t *testing.T) {
	f := fixture(t, "pick-four")
	f["note"] = "There is no comparison file: two products have one name."
	f["state"] = "record"
	f["check"].(map[string]any)["line"] = "WARNING (record only): 1 offer names no product."
	f["check"].(map[string]any)["broken"] = []any{
		map[string]any{"part": "names.offer", "about": "record", "text": "1 offer names no product."},
		map[string]any{"part": "names.claim", "about": "record", "text": "1 claim names no page."}}
	is := typed(t, f)
	m := openFixture(t, f, 80, 40)
	against := is.Table.Against[0].Lines
	inOrder(t, "all parts", content(m),
		"* "+is.Need, is.Check.Line, "- 1 offer names no product.", "- 1 claim names no page.",
		is.Heading, "Recommended with caveats", "Confidence: 0.70", "Price of the pick: 198 USD at Shop B (verify at checkout).",
		against[0], against[1], against[2], against[3],
		is.Table.Known, "Rivals 1 to 2 of 3", "Noise cancelling (must). Enough: 20 dB or more", "████████████│████████",
		"Hard limits and price seen", "2 of 2 met", "█ rests on independent pages", "[2+] two or more", "? Discern does not know.",
		is.Note, "Removed products", "Elm One", is.Removed[0].Text, "Facts", is.Facts[0], is.Facts[7],
		"No visual page. Run: node tools/store.mjs reindex --store \""+m.dir+"\"", "All products")
	if first := linesOf(content(m))[0]; first != "* "+is.Need {
		t.Errorf("the first line is %q", first)
	}
	// These lines stand in the report.
	for _, absent := range []string{is.Table.Products[0].Cells[0].Behind, "The viewer shows them", "Cut engine noise"} {
		if has(content(m), absent) {
			t.Errorf("%q stands on the screen", absent)
		}
	}
	if more := typed(t, fixture(t, "eight-products")).Table.More; has(content(openFixture(t, fixture(t, "eight-products"), 80, 40)), more) {
		t.Errorf("%q stands on the screen", more)
	}
}

// In a normal window the warning and the result need no key.
func TestWarningIsOnTheFirstScreen(t *testing.T) {
	screen := openFixture(t, fixture(t, "recalled-pick"), 80, 24).View()
	inOrder(t, "a warning", screen, "! Kettle for a small kitchen", "WARNING:", "\"Hazel Boil 2\" was removed for a recall.",
		"\"Hazel Boil 2\" has no entry for the limit \"switches off by itself\".", "1 offer names no product.",
		"Not recommended: Hazel Boil 2 by Hazel", "Price and shops are withheld.")
	if n := strings.Count(screen, "\n") + 1; n != 24 {
		t.Errorf("the screen has %d lines", n)
	}
}

// What stands below the heading depends on the policy of the run.
func TestPartsBelowTheHeading(t *testing.T) {
	const outcome, confidence, withheld, open = "the outcome", "Confidence: 0.63", "Price and shops are withheld.", "Price of the pick: not established."
	set := func(name, policy string, withheld bool, price any) map[string]any {
		f := fixture(t, name)
		f["policy"], f["withheld"], f["price"], f["confidence"] = policy, withheld, price, 0.625
		f["outcome"].(map[string]any)["words"] = outcome
		if policy != "pick" {
			f["pick"] = nil
		}
		return f
	}
	empty := func(policy string) map[string]any {
		f := set("untested-record", policy, true, nil)
		if policy == "insufficient" {
			f["note"] = "There is no product to compare."
		}
		return f
	}
	tied := "Prices: \"Maple Glow 3\" 48 USD at Shop A; \"Oak Lumen\" 48 USD at Shop D (verify at checkout)."
	for name, c := range map[string]struct {
		f    map[string]any
		want []string
	}{
		"pick":                      {set("pick-four", "pick", false, "198 USD at Shop B"), []string{outcome, confidence, "Price of the pick: 198 USD at Shop B."}},
		"pick with no price":        {set("pick-four", "pick", false, nil), []string{outcome, confidence, open}},
		"tie":                       {set("tie", "tie", false, tied), []string{outcome, confidence, tied}},
		"insufficient":              {empty("insufficient"), []string{outcome, confidence}},
		"unmatched":                 {empty("unmatched"), []string{withheld}},
		"none":                      {empty("none"), []string{withheld}},
		"failed":                    {empty("failed"), []string{withheld}},
		"removed":                   {set("recalled-pick", "removed", true, nil), []string{withheld}},
		"removed, not withheld":     {set("removed-shown", "removed", false, "29 USD at Shop A"), []string{"Price of the pick: 29 USD at Shop A."}},
		"unproven":                  {set("tie-one-unproven", "unproven", true, nil), []string{withheld}},
		"unproven, with no price":   {set("unproven-shown", "unproven", false, nil), []string{open}},
		"unproven, several, a list": {set("unproven-shown", "unproven", false, tied), []string{tied}},
	} {
		heading := typed(t, c.f).Heading
		for _, w := range []int{80, 40} {
			screen := content(openFixture(t, c.f, w, 40))
			_, below, ok := strings.Cut(screen, strings.Join(linesOf(wrapText(heading, w)), "\n")+"\n")
			if !ok {
				t.Fatalf("%s: no heading in\n%s", name, screen)
			}
			below, _, _ = strings.Cut(below, "\n\n")
			if want := wrapText(strings.Join(c.want, "\n"), w); below != want {
				t.Errorf("%s, %d columns: got\n%s\nwant\n%s", name, w, below, want)
			}
			if strings.Count(squeezed(screen), "Prices:") > 1 {
				t.Errorf("%s: the prices stand two times:\n%s", name, screen)
			}
		}
	}
	f := fixture(t, "untested-record")
	if screen := content(openFixture(t, f, 80, 40)); strings.Contains(screen, "Confidence") {
		t.Errorf("a confidence that is not known shows:\n%s", screen)
	}
}

// Saved screens. A person looks at them after a change, and UPDATE_SCREENS=1 writes them again. They hold the
// lines before the scroll area, because it cuts what is too wide.
func TestSavedScreens(t *testing.T) {
	for name, title := range map[string]string{
		"tie": "a tie of three products", "smallest-table": "one rival", "eight-products": "eight products", "pick-four": "a removed product",
		"tie-one-unproven": "a tie with one unproven product", "recalled-pick": "a withheld pick", "good-text": "names in many scripts",
	} {
		f := fixture(t, name)
		m := openFixture(t, f, 80, 40)
		m.run.Page = "/home/ann/discern/store/runs/" + m.run.Entry.ID + ".html"
		got := title + "\n"
		for _, w := range allWidths {
			m.width = w
			for page := range rivalPages(typed(t, f).Table) {
				m.page = page
				got += fmt.Sprintf("\n===== %d columns, page %d\n%s\n", w, page+1, content(m))
				if w != 80 && w != 40 {
					break // the other pages differ only in the names
				}
			}
		}
		file := filepath.Join("testdata", name+".txt")
		if os.Getenv("UPDATE_SCREENS") != "" {
			if err := os.MkdirAll("testdata", 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(file, []byte(got), 0o644); err != nil {
				t.Fatal(err)
			}
		}
		want, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		if got != string(want) {
			for i, l := range linesOf(got) {
				if all := linesOf(string(want)); i >= len(all) || all[i] != l {
					t.Errorf("%s: line %d is\n%s\nand not as it was saved", file, i+1, l)
					break
				}
			}
		}
	}
}

// textsOf are the texts of a features file that the comparison screen must show whole.
func textsOf(f store.Features) []string {
	texts := []string{f.Need, f.Check.Line, f.Heading, f.Note}
	for _, b := range f.Check.Broken {
		texts = append(texts, b.Text)
	}
	for _, r := range f.Removed {
		texts = append(texts, r.Product, r.Text)
	}
	texts = append(texts, f.Facts...)
	if f.Table != nil {
		texts = append(texts, f.Table.Known)
		for _, x := range f.Table.Features {
			texts = append(texts, x.Name, x.Enough)
		}
	}
	return texts
}

// manySigns is a name of families, flags and Devanagari letters. A person sees each of them as one sign, and a terminal
// too, but it has several code points.
const manySigns = "👨\u200d👩\u200d👧 🇫🇷 यात्रा क्षेत्रीय सीट 👨\u200d👩\u200d👧 🇮🇳 स्त्री Seat 👨\u200d👩\u200d👧 हिन्दी 🇫🇷 One"

// No line is wider than the window, and no text is cut, in each style. The help line has the same rule.
func TestEachScreenFitsEachWidth(t *testing.T) {
	setColors(t, termenv.TrueColor) // this test ends after its last fixture
	eachFixture(t, "*.json", func(t *testing.T, name string) { screensFit(t, name, fixture(t, name), "notty") })
	for _, name := range []string{"pick-four", "eight-products"} {
		f := fixture(t, name)
		removed := typed(t, f).Removed[0].Product
		if err := json.Unmarshal([]byte(strings.ReplaceAll(toJSON(t, f), removed, manySigns)), &f); err != nil {
			t.Fatal(err)
		}
		for _, style := range []string{"notty", "dark", "light", "unknown"} {
			t.Run(name+" with many signs, "+style, func(t *testing.T) {
				t.Parallel()
				screensFit(t, name, maps.Clone(f), style)
			})
		}
	}
}

func screensFit(t *testing.T, name string, f map[string]any, style string) {
	is := typed(t, f)
	m := openFixture(t, f, 80, 24).WithStyle(style)
	c := comparisonOf(is)
	for _, w := range append([]int{33, 39, 50}, allWidths...) {
		m = m.resize(w, 24)
		for range m.pages() {
			screen := content(m)
			fits(t, screen, w)
			for _, text := range textsOf(is) {
				if !has(screen, text) {
					t.Errorf("%s, %d columns: %q is not whole in\n%s", name, w, text, screen)
				}
			}
			if is.Table != nil && w < 75 {
				for _, p := range shownOn(is.Table, m.page) {
					label := p.Label
					if label != "" {
						label = " (" + label + ")"
					}
					if !has(screen, p.Product+label+" "+p.Limits+"  "+p.Price) {
						t.Errorf("%s, %d columns: the limits and the price of %q do not stand below its name:\n%s", name, w, p.Product, screen)
					}
				}
			}
			_, table, _ := strings.Cut(screen, "All products")
			for _, it := range c.Items {
				if !has(table, it.Product) || it.DisqualifiedReason != nil && !has(table, *it.DisqualifiedReason) {
					t.Errorf("%s, %d columns: %q is not whole in the table:\n%s", name, w, it.Product, table)
				}
			}
			view := linesOf(m.View())
			if len(view) != 24 {
				t.Errorf("%s, %d columns: the window has %d lines", name, w, len(view))
			}
			fits(t, m.View(), w)
			m = press(m, tab)
		}
		// The scroll area cuts a line that is too wide, so the lines are measured before they go into it.
		radar, plainReport := typeText(m, "r"), enter(m)
		plainReport.report.rich = false
		fits(t, content(radar), w)
		fits(t, plainReport.reportContent(), w)
		if screen := content(radar); radar.radarOn {
			for _, it := range c.Items {
				if it.DisqualifiedReason != nil && (!has(screen, it.Product) || !has(screen, *it.DisqualifiedReason)) || it.Product == c.RadarDefault.Series[0] && !has(screen, radarValues(it)) {
					t.Errorf("%s, %d columns: %q is not whole in the radar:\n%s", name, w, it.Product, screen)
				}
			}
		}
		list := esc(m)
		for step, m := range map[string]Model{"list": list, "filter": typeText(list, "/"), "report": enter(m), "radar": radar} {
			fits(t, m.View(), w)
			help := squeezed(strings.Join(m.helpLines(), " "))
			if !strings.HasSuffix(squeezed(m.View()), help) || !strings.HasSuffix(help, "quit") {
				t.Errorf("%s, %d columns, %s: the help line is not whole:\n%s", name, w, step, m.View())
			}
		}
	}
}

// A withheld result shows no price and no label of a pick, in no part of the screen.
func TestWithheldResultNamesNoPick(t *testing.T) {
	for _, name := range []string{"recalled-pick", "tie-one-unproven", "old-run-warning", "untested-recall"} {
		f := fixture(t, name)
		c := withRecordedPick(t, comparisonOf(typed(t, f)))
		dir := newStore(t, t.TempDir())
		writeIndex(t, dir, addRun(t, dir, f, c, shortReport))
		for _, w := range []int{80, 40} {
			opened := enter(openStore(t, dir, w, 24).WithStyle("notty"))
			for form, m := range map[string]Model{"chart": opened, "sorted": typeText(opened, "1"), "radar": typeText(opened, "r")} {
				screen := ansi.Strip(content(m))
				if form == "radar" && !m.radarOn || m.run.Features == nil {
					t.Fatalf("%s, %s: precondition: %s", name, form, m.run.Entry.Cause)
				}
				if strings.Contains(screen, "(pick)") || regexp.MustCompile(`(?m)^\s*pick\s`).MatchString(screen) || strings.Contains(screen, "Pick:") {
					t.Errorf("%s, %s, %d columns: a label of a pick stands in\n%s", name, form, w, screen)
				}
				if !strings.Contains(screen, "Price and shops are withheld.") {
					t.Errorf("%s: nothing says that the price is withheld:\n%s", name, screen)
				}
			}
		}
		if top := strings.Join(linesOf(content(openFixture(t, f, 80, 24)))[:9], " "); !strings.Contains(top, "Not recommended") && !strings.Contains(top, "Not tested") {
			t.Errorf("%s: the result does not stand in the first lines:\n%s", name, top)
		}
	}
	for _, line := range linesOf(content(openFixture(t, fixture(t, "tie-one-unproven"), 80, 24))) {
		if strings.Contains(line, "USD") && !strings.Contains(line, "Teak Rider") {
			t.Errorf("a price of a finalist shows: %q", line)
		}
	}
}

// withRecordedPick gives the first product that was not removed the status of the pick, and the comparison a radar. The
// agent can record a pick that the check does not accept. A run with one product gets a second one.
func withRecordedPick(t *testing.T, c *store.Comparison) *store.Comparison {
	t.Helper()
	left := []int{}
	for i := range c.Items {
		if c.Items[i].Status == "disqualified" {
			continue
		}
		left = append(left, i)
		c.Items[i].Status = "eligible"
	}
	for len(left) < 2 {
		one := 0.5
		left = append(left, len(c.Items))
		c.Items = append(c.Items, store.CompareItem{Product: fmt.Sprintf("Further Product %d", len(left)), Status: "eligible", Scores: store.Scores{Fundamentals: &one, ConsensusNorm: &one, Clean: &one}})
		c.Counts.Considered++
		c.Counts.Eligible++
	}
	c.Items[left[0]].Status = "pick"
	c.RadarDefault.Series = []string{c.Items[left[0]].Product, c.Items[left[1]].Product}
	return c
}

// A product that the features file gives no label has none, also if the comparison file calls it the pick.
func TestRowThatTheCheckDoesNotLabel(t *testing.T) {
	f := fixture(t, "pick-four")
	c := comparisonOf(typed(t, f))
	extra := c.Items[0]
	extra.Product, extra.Maker = "Zelkova", "Nobody"
	c.Items = append(c.Items, extra) // this row has the status "pick", and a file has it one time at most
	c.Items[0].Status = "eligible"
	c.RadarDefault.Series[0] = extra.Product
	c.Counts.Considered++
	c.Counts.Eligible++
	dir := newStore(t, t.TempDir())
	writeIndex(t, dir, addRun(t, dir, f, c, shortReport))
	for _, w := range []int{120, 40} {
		m := enter(openStore(t, dir, w, 40).WithStyle("notty"))
		if m.run.Features == nil || m.comparison == nil {
			t.Fatalf("precondition: %s %s", m.run.Entry.Cause, m.compareErr)
		}
		_, table, _ := strings.Cut(content(m), "All products")
		at := slices.IndexFunc(linesOf(table), func(l string) bool { return strings.Contains(l, "Zelkova · Nobody") })
		if at < 0 {
			t.Fatalf("%d columns: no row in\n%s", w, table)
		}
		row := linesOf(table)[at]
		if before, behind, _ := strings.Cut(row, "Zelkova · Nobody"); strings.TrimSpace(before) != "" || strings.ContainsAny(behind, "(abc") {
			t.Errorf("%d columns: want no label in %q", w, row)
		}
	}
}

// Both parts of the screen give a product the same label. It comes from the features file and never from the
// comparison file.
func TestLabelsAreTheSameInBothParts(t *testing.T) {
	cases := map[string]map[string]any{}
	for _, name := range []string{"pick-four", "tie", "tie-one-unproven", "recalled-pick", "removed-shown", "unproven-shown", "old-run", "untested-record"} {
		cases[name] = fixture(t, name)
	}
	for _, policy := range []string{"insufficient", "unmatched", "none"} {
		f := fixture(t, "smallest-table")
		f["policy"], f["withheld"], f["pick"], f["price"], f["heading"] = policy, true, nil, nil, "No result"
		for _, l := range append(slices.Clone(f["labels"].([]any)), f["table"].(map[string]any)["products"].([]any)...) {
			if l := l.(map[string]any); l["label"] == "pick" {
				l["label"] = ""
			}
		}
		cases[policy] = f
	}
	for name, f := range cases {
		is := typed(t, f)
		c := comparisonOf(is)
		c.RadarDefault.Series = []string{}
		if name != "pick-four" && name != "old-run" { // the file calls the first product the pick, and the check does not
			for i := range c.Items {
				if c.Items[i].Status == "eligible" || c.Items[i].Status == "runner_up" {
					c.Items[i].Status = "pick"
					break
				}
			}
		}
		dir := newStore(t, t.TempDir())
		writeIndex(t, dir, addRun(t, dir, f, c, shortReport))
		for _, w := range []int{120, 40} {
			m := enter(openStore(t, dir, w, 40).WithStyle("notty"))
			if m.run.Features == nil {
				t.Fatalf("%s: precondition: %s", name, m.run.Entry.Cause)
			}
			chart, table, _ := strings.Cut(content(m), "All products")
			if name == "untested-record" && len(c.Items) == 0 {
				continue
			}
			for _, l := range is.Labels {
				if slices.ContainsFunc(is.Removed, func(r store.Removed) bool { return r.Product == l.Product }) {
					continue
				}
				got := ""
				for _, line := range linesOf(table) {
					if !strings.Contains(line, l.Product+" · ") {
						continue
					}
					got, _, _ = strings.Cut(line, l.Product)
					if _, behind, ok := strings.Cut(line, " ("); w == 40 && ok {
						got = strings.TrimSuffix(behind, ")")
					}
					got = strings.TrimSpace(got)
				}
				if got != l.Label {
					t.Errorf("%s, %d columns: %s has the label %q in the table, want %q:\n%s", name, w, l.Product, got, l.Label, table)
				}
				// In the wide form a long name goes on beside the bar, so only the saved screens show it.
				if w == 40 && is.Table != nil && l.Label != "" && len(is.Table.Products) < 4 && !has(chart, l.Product+" ("+l.Label+")") {
					t.Errorf("%s, %d columns: the chart does not give %s the label %q:\n%s", name, w, l.Product, l.Label, chart)
				}
			}
		}
	}
	// A run with no product at all.
	f := fixture(t, "untested-record")
	f["policy"], f["note"], f["heading"] = "insufficient", "There is no product to compare.", "No recommendation"
	if screen := content(openFixture(t, f, 80, 40)); !strings.Contains(screen, "There is no product to compare.") || !strings.Contains(screen, "0 considered · 0 not removed · 0 removed") {
		t.Errorf("no product:\n%s", screen)
	}
}

// A recall is no broken limit of the buyer. Its row has a tag and no rule, also if the comparison file names one.
func TestRemovedRows(t *testing.T) {
	f := fixture(t, "eight-products")
	f["removed"].([]any)[0].(map[string]any)["confirmed"] = nil
	f["removed"].([]any)[0].(map[string]any)["text"] = "Removed for a recall. Page: https://www.cpsc.gov/r"
	for _, w := range []int{120, 80, 40} {
		m := openFixture(t, f, w, 40)
		_, table, _ := strings.Cut(content(m), "All products")
		_, recalled, _ := strings.Cut(table, "Rattan Rest")
		recalled, broken, _ := strings.Cut(recalled, "Sorrel Wedge")
		if !strings.Contains(recalled, "[recall]") || strings.Contains(recalled, "rule:") || !has(recalled, "Removed for a recall. Page: https://www.cpsc.gov/r") {
			t.Errorf("%d columns: the recalled product shows as\n%s", w, recalled)
		}
		if strings.Contains(broken, "[recall]") || !strings.Contains(broken, "↳ rule: "+oneRule) || !has(broken, "Breaks the profile limit \"no wool\". No page named. Not confirmed.") {
			t.Errorf("%d columns: the product with a broken limit shows as\n%s", w, broken)
		}
		if n := strings.Count(table, "✗ removed"); n != 2 {
			t.Errorf("%d columns: the word \"removed\" stands %d times in\n%s", w, n, table)
		}
		// Without the check nobody knows which of the two it is.
		overwrite(t, m.dir, m.run.Entry.ID+".features.compare.json", "{}")
		screen := content(enter(esc(m)))
		_, table, _ = strings.Cut(screen, "All products")
		if strings.Contains(table, "[recall]") || strings.Contains(table, "rule:") || strings.Count(table, "✗ removed") != 2 || !has(table, "Removed for a recall. Page: https://www.cpsc.gov/r") {
			t.Errorf("%d columns, not checked:\n%s", w, table)
		}
		for _, text := range []string{content(m), screen, content(typeText(m, "r"))} {
			if strings.Contains(text, "[dealbreaker]") || strings.Contains(text, "(dealbreaker)") {
				t.Errorf("%d columns: a recall is called a dealbreaker:\n%s", w, text)
			}
		}
	}
}

// Some runs have no comparison file, and old runs have no list of features. The other parts still show.
func TestScreenOpensWithoutATable(t *testing.T) {
	const why = "There is no comparison file: two products have one name."
	f := fixture(t, "pick-four")
	f["note"] = why
	dir := newStore(t, t.TempDir())
	writeIndex(t, dir, addRun(t, dir, f, nil, shortReport))
	m := enter(openStore(t, dir, 80, 40).WithStyle("notty"))
	if bars, _ := barsOf(content(m)); len(bars) != 15 || !strings.Contains(content(m), why) || strings.Contains(content(m), "All products") {
		t.Errorf("a chart and no comparison file:\n%s", content(m))
	}
	// The chart is a comparison, so only the table is missing.
	if screen := content(m); !strings.HasSuffix(screen, "\n\nThis run has no table of all products.") || strings.Contains(screen, "This run has no comparison.") {
		t.Errorf("want the words about the table in\n%s", screen)
	}
	old := fixture(t, "old-run")
	m = openFixture(t, old, 80, 40)
	inOrder(t, "an old run", content(m), "? Speaker for a balcony", "NOT CHECKED: Discern 0.2 saved this run", "Pick: Willow Tone 7 by Willow", "This run has no shared feature list.", "Facts", "All products", "Willow Tone 7")
}

// The mark for a model that is not confirmed is never cut, and one line explains it.
func TestMarkOfAnUnconfirmedModel(t *testing.T) {
	const explained = "(?) the exact model is not confirmed"
	f := fixture(t, "eight-products")
	c := comparisonOf(typed(t, f))
	for i := range c.Items {
		c.Items[i].DurableUnresolved = i == 0 || c.Items[i].Product == "Rattan Rest"
	}
	dir := newStore(t, t.TempDir())
	writeIndex(t, dir, addRun(t, dir, f, c, shortReport))
	for _, w := range []int{120, 40} {
		screen := content(enter(openStore(t, dir, w, 40).WithStyle("notty")))
		if !has(screen, "Larch Soft Travel Pillow Series 900 · Larch (?)") || !has(screen, "Rattan Rest (?)") || strings.Count(screen, "(?)") != 3 {
			t.Errorf("%d columns: want the mark at two products and one explanation:\n%s", w, screen)
		}
		if last := linesOf(screen); last[len(last)-1] != explained {
			t.Errorf("%d columns: the last line is %q", w, last[len(last)-1])
		}
		if screen := content(openFixture(t, f, w, 40)); strings.Contains(screen, "(?)") {
			t.Errorf("%d columns: no product has the mark:\n%s", w, screen)
		}
	}
}

// The narrow form of the table marks the sorted value too, and no line of either form loses a number.
func TestBothFormsOfTheTable(t *testing.T) {
	f := fixture(t, "tie")
	for w, want := range map[int][]string{
		120: {"Fundamentals", "▼Consensus", "tied       Maple Glow 3 · Maple"},
		40:  {"Maple Glow 3 · Maple (tied)\n  Fund 0.86 · ▼Cons 0 · Evid 0.90 ·\n  Clean 0.90"},
		60:  {"Maple Glow 3 · Maple (tied)\n  Fund 0.86 · ▼Cons 0 · Evid 0.90 · Clean 0.90", "Quillwort Lamp (✗ removed)\n  Fund — · ▼Cons 3 · Evid 0.63 · Clean —"},
	} {
		screen := content(typeText(openFixture(t, f, w, 40), "2"))
		for _, text := range want {
			if !strings.Contains(screen, text) {
				t.Errorf("%d columns: want %q in\n%s", w, text, screen)
			}
		}
	}
}

// The keys 1 to 4 sort by one value each, from the highest to the lowest. A value that is not recorded is no zero: it
// stands behind each number. Removed products stand last in each order.
func TestOrderOfTheSortedTable(t *testing.T) {
	number := func(v float64) *float64 { return &v }
	f := fixture(t, "pick-four")
	c := comparisonOf(typed(t, f))
	c.RadarDefault.Series = []string{}
	for i := range c.Items {
		c.Items[i].Scores = map[string]store.Scores{
			"Alder Quiet 5":   {Fundamentals: number(0.5), ConsensusRaw: 2, ConsensusNorm: number(0.6), Evidence: 0.4, Clean: nil},
			"Birch Hush":      {Fundamentals: nil, ConsensusRaw: 3, ConsensusNorm: number(1), Evidence: 0.1, Clean: number(0.8)},
			"Cedar Calm Pro":  {Fundamentals: number(0.9), ConsensusRaw: 0, ConsensusNorm: number(0), Evidence: 0.3, Clean: number(0.2)},
			"Dogwood Still 2": {Fundamentals: number(0), ConsensusRaw: 1, ConsensusNorm: number(0.3), Evidence: 0.9, Clean: number(0)},
			"Elm One":         {Fundamentals: number(1), ConsensusRaw: 5, ConsensusNorm: nil, Evidence: 1, Clean: number(1)},
		}[c.Items[i].Product]
	}
	dir := newStore(t, t.TempDir())
	writeIndex(t, dir, addRun(t, dir, f, c, shortReport))
	for _, w := range []int{120, 40} {
		m := enter(openStore(t, dir, w, 40).WithStyle("notty"))
		for key, want := range map[string][]string{
			"":  {"Alder", "Birch", "Cedar", "Dogwood", "Elm"},
			"1": {"Cedar", "Alder", "Dogwood", "Birch", "Elm"},
			"2": {"Birch", "Alder", "Dogwood", "Cedar", "Elm"},
			"3": {"Dogwood", "Alder", "Cedar", "Birch", "Elm"},
			"4": {"Birch", "Cedar", "Dogwood", "Alder", "Elm"},
		} {
			_, table, _ := strings.Cut(content(typeText(m, key)), "All products")
			got := slices.Clone(want)
			slices.SortFunc(got, func(a, b string) int { return strings.Index(table, a) - strings.Index(table, b) })
			if !strings.Contains(table, "Elm") || !slices.Equal(got, want) {
				t.Errorf("%d columns, key %q: got the order %q, want %q:\n%s", w, key, got, want, table)
			}
		}
	}
}

// The table counts each product that was not removed, also one that nobody shortlisted. So it does not call them eligible.
func TestCountsOfTheTable(t *testing.T) {
	for _, w := range []int{80, 40} {
		screen := content(openFixture(t, fixture(t, "eight-products"), w, 40))
		if !has(screen, "All products 10 considered · 8 not removed · 2 removed") || strings.Contains(screen, "eligible") {
			t.Errorf("%d columns: want the counts in\n%s", w, screen)
		}
	}
}

// commandIn joins the lines of a screen from "node" on: a break stands for one space, or for nothing inside a word
// that is wider than the window.
func commandIn(t *testing.T, screen, want string) bool {
	t.Helper()
	lines := linesOf(screen)
	for i, l := range lines {
		at := strings.Index(l, "node tools")
		if at < 0 && strings.HasSuffix(l, "node") {
			at = len(l) - len("node")
		}
		if at < 0 {
			continue
		}
		joined := l[at:]
		for next := i + 1; len(joined) < len(want) && next < len(lines); next++ {
			if strings.HasPrefix(want, joined+" ") {
				joined += " "
			}
			joined += lines[next]
		}
		if joined == want {
			return !(cells(want) <= 80 && cells(lines[i]) < cells(want) && next80(lines))
		}
	}
	return false
}

// next80 says if a screen was made for 80 columns or more.
func next80(lines []string) bool {
	return slices.ContainsFunc(lines, func(l string) bool { return cells(l) > 60 })
}

// A run that is not checked says so first, with the command that helps. Nothing of a file that does not count shows.
func TestNotCheckedRun(t *testing.T) {
	for name, c := range map[string]struct {
		says, cause string
		change      func(dir, id string)
	}{
		"no features file": {store.NoResult, ".features.compare.json is missing.", func(dir, id string) {
			if err := os.Remove(filepath.Join(dir, "runs", id+".features.compare.json")); err != nil {
				t.Fatal(err)
			}
		}},
		"another comparison": {store.NoFit, ".compare.json has changed since the run was saved.", func(dir, id string) {
			b, err := os.ReadFile(filepath.Join(dir, "runs", id+".compare.json"))
			if err != nil {
				t.Fatal(err)
			}
			overwrite(t, dir, id+".compare.json", string(b)+"\n")
		}},
	} {
		for _, warned := range []bool{false, true} {
			f := fixture(t, "pick-four")
			is := typed(t, f)
			dir := newStore(t, filepath.Join(t.TempDir(), "my store"))
			row := addRun(t, dir, f, comparisonOf(is), shortReport)
			sign := "? "
			if warned {
				row["need"], sign = "! "+is.Need, "! "
			}
			writeIndex(t, dir, row)
			c.change(dir, is.ID)
			for _, w := range []int{80, 40} {
				m := enter(openStore(t, dir, w, 24).WithStyle("notty"))
				screen := content(m)
				inOrder(t, name, screen, sign+is.Need, "not checked", c.says, "Run: node tools", c.cause, "All products", "recorded pick, not checked")
				if top := strings.Join(linesOf(screen)[:3], "\n"); !strings.Contains(top, "not checked") {
					t.Errorf("%s, %d columns: the first lines are\n%s", name, w, top)
				}
				if want := "node tools/store.mjs reindex --store \"" + dir + "\""; !commandIn(t, screen, want) {
					t.Errorf("%s, %d columns: want the command %q in\n%s", name, w, want, screen)
				}
				for _, absent := range []string{"Check:", "Pick:", "Confidence", "USD", "Facts", "cpsc.gov/Recalls (", "isual page", "(pick)", "runner-up", "│"} {
					if strings.Contains(screen, absent) {
						t.Errorf("%s, %d columns: %q of the features file shows:\n%s", name, w, absent, screen)
					}
				}
				fits(t, screen, w)
				if report := enter(m).reportContent(); !has(report, "To make it again, run: node tools") || !has(report, c.cause) || !commandIn(t, report, "node tools/store.mjs reindex --store \""+dir+"\"") {
					t.Errorf("%s, %d columns: the report does not say what is wrong:\n%s", name, w, report)
				}
			}
		}
	}
	// A path that fits on one line stands on one line, in each text that gives the command.
	short := New("/s", nil).WithProblems([]string{"it is empty."}).resize(70, 24)
	short.run.Entry = store.Entry{ID: "a", NotChecked: store.NoFit, Cause: "runs/a.md is missing."}
	one := "node tools/store.mjs reindex --store \"" + fullPath(t, "/s") + "\""
	for name, text := range map[string]string{"comparison": content(short), "report": short.reportContent(), "list": short.View(), "rows": short.problemSheet().String()} {
		if !slices.ContainsFunc(linesOf(text), func(l string) bool { return strings.HasSuffix(l, one) }) {
			t.Errorf("%s: want %q on one line in\n%s", name, one, text)
		}
	}
}

const rebuildCommand = "cd viewer && go build -o discern-view ."

// A command that the viewer gives is whole in each window that has a line of its length. It stands behind its text if there
// is room, and else it begins a line.
func TestCommandsOfTheViewer(t *testing.T) {
	f := fixture(t, "pick-four")
	dir := newStore(t, t.TempDir())
	writeIndex(t, dir, addRun(t, dir, f, comparisonOf(typed(t, f)), shortReport))
	good := enter(openStore(t, dir, 80, 40))
	id := good.run.Entry.ID
	damaged := func() Model { // the features file fits, and the comparison breaks a rule
		overwrite(t, dir, id+".compare.json", "{}")
		check(t, dir, id, "pick-four")
		return enter(esc(good))
	}()
	if damaged.run.Features == nil || damaged.comparison != nil {
		t.Fatalf("precondition: %s", damaged.run.Entry.Cause)
	}
	overwrite(t, dir, id+".features.compare.json", "{}")
	unchecked := enter(esc(good))
	uncheckedReport := enter(unchecked)
	f["format"] = 2
	overwrite(t, dir, id+".features.compare.json", toJSON(t, f))
	newer := enter(esc(good))
	list := esc(good).WithProblems([]string{"Row 2 is empty."})
	reindex := "node tools/store.mjs reindex --store \"" + fullPath(t, dir) + "\""
	for name, c := range map[string]struct {
		m       Model
		text    func(Model) string
		command string
		times   int // each text of the screen that gives the command counts
	}{
		"no visual page":       {good, content, reindex, 1},
		"a damaged comparison": {damaged, content, reindex, 2}, // the page is not there either
		"not checked":          {unchecked, content, reindex, 1},
		"report, not checked":  {uncheckedReport, Model.reportContent, reindex, 1},
		"newer format":         {newer, content, rebuildCommand, 1},
		"report, newer format": {enter(newer), Model.reportContent, rebuildCommand, 1},
		"the list":             {list, func(m Model) string { return strings.Join(m.noteLines(), "\n") }, reindex, 1},
		"the rows left out":    {list, func(m Model) string { return m.problemSheet().String() }, reindex, 1},
	} {
		for w := 20; w <= cells(reindex)+60; w++ {
			m := c.m.WithStyle("notty")
			m.width, m.height = w, 60
			screen := c.text(m)
			fits(t, screen, w)
			start, right := linesOf(wrapText(c.command, w))[0], 0 // the whole command, if a line has room for it
			for _, l := range linesOf(screen) {
				if l == start || start == c.command && strings.HasSuffix(l, " "+start) {
					right++
				}
			}
			if all := strings.Count(squeezed(screen), squeezed(c.command)); all != c.times || right != all {
				t.Errorf("%s, %d columns: the command %q stands %d times, want %d, and %d times it is whole or begins a line:\n%s", name, w, c.command, all, c.times, right, screen)
				break
			}
		}
	}
}

// A text of a page can hold the same words. It is broken like each other text, so that it does not look like a command
// that the viewer gives.
func TestCommandInATextOfAPage(t *testing.T) {
	const page = "The maker says that a person who has this model must first look at the plate below it, and then node tools/store.mjs reindex --store \"x\" ends it."
	f := fixture(t, "pick-four")
	f["removed"].([]any)[0].(map[string]any)["text"] = page
	f["facts"].([]any)[0] = page
	dir := newStore(t, t.TempDir())
	writeIndex(t, dir, addRun(t, dir, f, comparisonOf(typed(t, f)), page+"\n"))
	m := enter(openStore(t, dir, 80, 40).WithStyle("notty"))
	report := enter(m)
	report.report.rich = false
	for name, screen := range map[string]string{"comparison": content(m), "radar": content(typeText(m, "r")), "report": report.reportContent()} {
		if !has(screen, page) {
			t.Fatalf("%s: precondition: want the text in\n%s", name, screen)
		}
		for _, l := range linesOf(screen) {
			if strings.HasPrefix(strings.TrimSpace(l), "node tools/store.mjs reindex --store \"x\"") {
				t.Errorf("%s: a text of a page has a command on a line of its own: %q", name, l)
			}
		}
	}
}

// Only a newer viewer can read a newer file, so both screens say that, and no command would help.
func TestNewerFormat(t *testing.T) {
	f := fixture(t, "pick-four")
	dir := newStore(t, t.TempDir())
	writeIndex(t, dir, addRun(t, dir, f, comparisonOf(typed(t, f)), shortReport))
	id := typed(t, f).ID
	f["format"] = 2
	overwrite(t, dir, id+".features.compare.json", toJSON(t, f))
	for _, w := range []int{80, 40} {
		m := enter(openStore(t, dir, w, 40).WithStyle("notty"))
		for name, screen := range map[string]string{"comparison": content(m), "report": enter(m).reportContent()} {
			if !has(screen, store.NewerFormat) || strings.Contains(screen, "reindex") || has(screen, notMadeByThis) || !has(screen, "has a format that is higher than 1.") {
				t.Errorf("%s, %d columns:\n%s", name, w, screen)
			}
			if !slices.Contains(linesOf(screen), rebuildCommand) {
				t.Errorf("%s, %d columns: the command is not whole on a line of its own:\n%s", name, w, screen)
			}
		}
	}
}

// darkCodes are the codes of the style "dark": the end of a style, bold, struck through, and the colors.
var darkCodes = []string{"0m", "1m", "9m", code("#c9dcd1"), code("#5fa183"), code("#7c8a81"), code("#e79f6b"), "1;" + code("#f0a29a")}

// A text of a web page leaves no code on the screen, only the colors of the viewer. A file with such a text in
// its raw form is refused, and nothing of it shows.
func TestTextOfAPageOnTheComparisonScreen(t *testing.T) {
	setColors(t, termenv.TrueColor)
	eachFixture(t, "text-*.json", func(t *testing.T, name string) {
		for _, w := range []int{80, 40} {
			m := openFixture(t, fixture(t, name), w, 40).WithStyle("dark")
			if m.run.Features == nil {
				t.Fatalf("%s: %s", name, m.run.Entry.Cause)
			}
			for range m.pages() {
				screen := content(m)
				for _, code := range darkCodes {
					screen = strings.ReplaceAll(screen, "\x1b["+code, "")
				}
				if found := badCodes(screen); found != "" {
					t.Errorf("%s, %d columns: %s in %q", name, w, found, screen)
				}
				m = press(m, tab)
			}
		}
	})
	eachFixture(t, filepath.Join("bad", "raw-*.json"), func(t *testing.T, name string) {
		dir := writeStore(t, []testRun{{id: "a", need: "n", product: "p", reason: "r", report: "one"}})
		check(t, dir, "a", filepath.Join("bad", name)) // the id and the checksums fit, so only the text is wrong
		m := enter(openStore(t, dir, 80, 40))
		if screen := ansi.Strip(content(m)); m.run.Features != nil || !strings.Contains(screen, "\nnot checked\n") || strings.Contains(screen, "Elm") || strings.Contains(screen, "Alder") || strings.Contains(screen, "Hi ") {
			t.Errorf("%s: want no text of the file in\n%s", name, screen)
		}
	})
}

// The screen names the visual page only if it is there. It is not part of a run that is not checked.
func TestVisualPage(t *testing.T) {
	m := openFixture(t, fixture(t, "tie"), 100, 40)
	id := m.run.Entry.ID
	if screen := content(m); !has(screen, "No visual page. Run: node tools/store.mjs reindex --store \""+m.dir+"\"") || strings.Contains(screen, "Visual page: ") {
		t.Errorf("no page:\n%s", screen)
	}
	overwrite(t, m.dir, id+".html", "<!doctype html>")
	again := enter(esc(m))
	if screen := content(again); !has(screen, "Visual page: "+filepath.Join(m.dir, "runs", id+".html")) || strings.Contains(screen, "No visual page") {
		t.Errorf("a page:\n%s", screen)
	}
	overwrite(t, m.dir, id+".md", "changed")
	if screen := content(enter(esc(again))); strings.Contains(screen, "isual page") {
		t.Errorf("a run that is not checked must name no page:\n%s", screen)
	}
}

// The reader stays at the same part of the screen when the window changes its size.
func TestResizeKeepsThePart(t *testing.T) {
	m, tested := openFixture(t, fixture(t, "eight-products"), 120, 20), 0
	for _, title := range []string{"Larch Soft Travel Pillow Series 900 (pick) against", "Packs into one jacket pocket", "Hard limits and price seen", "Removed products", "Facts", "All products"} {
		at := slices.IndexFunc(linesOf(content(m)), func(l string) bool { return strings.HasPrefix(strings.TrimSpace(l), title) })
		if at < 0 {
			t.Fatalf("%q does not stand in\n%s", title, content(m))
		}
		m := scrollTo(m, at)
		if m.viewport.YOffset != at {
			continue // too near to the end to stand at the top
		}
		tested++
		for _, w := range []int{80, 60, 40, 120} {
			small := m.resize(w, 20)
			if top := strings.TrimSpace(linesOf(small.View())[0]); top == "" || !strings.HasPrefix(squeezed(title), squeezed(top)) && !strings.HasPrefix(top, title) {
				t.Errorf("from 120 to %d columns: %q was at the top, and now %q is", w, title, top)
			}
			if want := enter(esc(small)).resize(w, 20); content(small) != content(want) {
				t.Errorf("%d columns: the screen is not the one of the new width", w)
			}
		}
	}
	if tested < 5 {
		t.Errorf("only %d titles came to the top", tested)
	}
}

// scrollTo goes down from the first line, as a person does.
func scrollTo(m Model, line int) Model {
	for m.viewport.YOffset < line && !m.viewport.AtBottom() {
		m = press(m, tea.KeyMsg{Type: tea.KeyDown})
	}
	for m.viewport.YOffset > line {
		m = press(m, tea.KeyMsg{Type: tea.KeyUp})
	}
	return m
}

// A terminal sends one new size for each step while a person drags the edge of the window. The line at the top is the same
// after the way there and back, and the place does not creep away.
func TestDragOfTheEdgeKeepsThePlace(t *testing.T) {
	drag := func(m Model, w, h int) Model {
		for m.width != w || m.height != h {
			m = m.resize(m.width+compare(w, m.width), m.height+compare(h, m.height))
		}
		return m
	}
	text := "# Report\n"
	for i := range 7 {
		text += fmt.Sprintf("\n## Part %d\n\nThe text of part %d. %s\n\n- First %d\n- Second %d\n", i, i, longLine[:200+20*i], i, i)
	}
	f := fixture(t, "eight-products")
	dir := newStore(t, t.TempDir())
	writeIndex(t, dir, addRun(t, dir, f, comparisonOf(typed(t, f)), text))
	comparison := enter(openStore(t, dir, 100, 24).WithStyle("notty"))
	plainReport := enter(comparison)
	plainReport.report.rich = false
	plainReport.show(textSheet(plainReport.reportContent()))
	for name, m := range map[string]Model{"report": enter(comparison), "plain report": plainReport, "comparison": comparison} {
		lines := m.viewport.TotalLineCount()
		if strings.Contains(name, "report") && (lines < 50 || lines > 90) {
			t.Fatalf("%s: precondition: want the length of a normal report, got %d lines", name, lines)
		}
		for _, at := range []int{lines / 6, lines / 3, lines / 2, lines - 30} {
			m := scrollTo(m, at)
			for _, size := range [][2]int{{80, 24}, {60, 24}, {90, 10}} {
				away := drag(m, size[0], size[1])
				if back := drag(away, 100, 24); back.View() != m.View() {
					t.Errorf("%s, over %d by %d: line %d was at the top, and now line %d is", name, size[0], size[1], m.viewport.YOffset, back.viewport.YOffset)
				}
				if jump := m.resize(size[0], size[1]); jump.View() != away.View() {
					t.Errorf("%s: a drag to %d by %d ends at line %d, and one jump at line %d", name, size[0], size[1], away.viewport.YOffset, jump.viewport.YOffset)
				}
			}
		}
	}
}

// compare gives the direction from b to a: 1, 0 or -1.
func compare(a, b int) int { return min(1, max(-1, a-b)) }

// A key that goes to a part of the comparison screen, or opens it again, sets the place of the reader too. So the next new
// size does not go back to the line where the reader was before the key.
func TestKeysSetThePlace(t *testing.T) {
	comparison := openFixture(t, fixture(t, "eight-products"), 80, 12).WithStyle("notty")
	radar := typeText(comparison, "r")
	next := func(m Model) Model { return press(m, tab) }
	type start struct {
		m    Model
		keys func(Model) Model
	}
	cases := map[string]start{"tab": {comparison, next}, "tab in the radar": {radar, next}, "esc and enter": {comparison, func(m Model) Model { return enter(esc(m)) }},
		"enter and c": {comparison, func(m Model) Model { return typeText(enter(m), "c") }}, "r in the radar": {radar, func(m Model) Model { return typeText(m, "r") }}}
	for _, key := range []string{"r", "1", "2", "3", "4"} {
		cases[key] = start{comparison, func(m Model) Model { return typeText(m, key) }}
	}
	for name, c := range cases {
		moved := false
		for _, at := range []int{0, 10, c.m.viewport.TotalLineCount() / 2, c.m.viewport.TotalLineCount()} {
			before := scrollTo(c.m, at)
			m := c.keys(before)
			moved = moved || m.viewport.YOffset != before.viewport.YOffset
			for _, w := range []int{80, 60} {
				if back := m.resize(w, 12).resize(80, 12); back.View() != m.View() {
					t.Errorf("%s from line %d, over %d columns: line %d was at the top, and now line %d is", name, before.viewport.YOffset, w, m.viewport.YOffset, back.viewport.YOffset)
				}
			}
		}
		if !moved {
			t.Errorf("%s: precondition: the key moves the screen from no line", name)
		}
	}
}

// The key r goes to the drawing, and the head of the screen can leave the window. So the window itself says what the check
// found, and each product has the label and the marks that it has in the table.
func TestRadarInANormalWindow(t *testing.T) {
	for name, c := range map[string]struct {
		fixture string
		change  func(dir string, is store.Features)
		want    []string
		absent  []string
	}{
		"not checked": {"pick-four", func(dir string, is store.Features) { overwrite(t, dir, is.ID+".features.compare.json", "{}") },
			[]string{"not checked", "⠀", "◆ Alder Quiet 5 (?) (recorded pick, not checked)", "Fundamentals 0.86", "◇ Birch Hush", "Fundamentals", "removed:", "✗ Elm One — Removed for a recall."}, []string{"Pick:", "[recall]", "(pick)", "runner-up"}},
		"withheld": {"tie-one-unproven", nil,
			[]string{"WARNING: No page of an independent test of \"Rowan Seat One\" was opened.", "Not recommended: Rowan Seat One by Rowan", "⠀", "◆ Rowan Seat One (?) (not recommended)", "Fundamentals", "◇ Spruce Ride (tied)", "Fundamentals"}, []string{"(pick)", "recorded pick"}},
		"a recall": {"pick-four", nil,
			[]string{"Check: no broken rule.", "Pick: Alder Quiet 5 by Alder", "⠀", "◆ Alder Quiet 5 (?) (pick)", "Fundamentals", "◇ Birch Hush (runner-up)", "Fundamentals", "removed:", "✗ Elm One [recall] — Removed for a recall."}, []string{"recorded pick", "not checked"}},
	} {
		f := fixture(t, c.fixture)
		is := typed(t, f)
		comparison := withRecordedPick(t, comparisonOf(is))
		comparison.Items[0].DurableUnresolved = true
		dir := newStore(t, t.TempDir())
		writeIndex(t, dir, addRun(t, dir, f, comparison, shortReport))
		if c.change != nil {
			c.change(dir, is)
		}
		m := typeText(enter(openStore(t, dir, 80, 24).WithStyle("notty")), "r")
		window := m.View()
		inOrder(t, name, window, c.want...)
		for _, text := range c.absent {
			if strings.Contains(window, text) {
				t.Errorf("%s: %q stands in\n%s", name, text, window)
			}
		}
		// The state and the result stand directly above the drawing.
		lines := linesOf(window)
		drawing := slices.IndexFunc(lines, func(l string) bool { return strings.HasPrefix(l, "⠀") })
		for i, text := range c.want[:slices.Index(c.want, "⠀")] {
			if at := drawing - slices.Index(c.want, "⠀") + i; at < 0 || strings.TrimSpace(lines[at]) != text {
				t.Errorf("%s: want %q directly above the drawing in\n%s", name, text, window)
			}
		}
		if narrow := content(m.resize(40, 24)); !has(narrow, "◆ "+comparison.Items[0].Product+" (?) (") || strings.Count(narrow, "(?) the exact model is") != 1 {
			t.Errorf("%s, 40 columns: the name has no label, or nothing explains its mark, in\n%s", name, narrow)
		}
	}
}

// The drawing does not say which product is which. So the name of the next rival is on the screen after tab, from each place
// and also in a low window.
func TestTabInTheRadarShowsTheName(t *testing.T) {
	for _, size := range [][2]int{{80, 24}, {80, 12}, {40, 24}, {40, 14}} {
		m := typeText(openFixture(t, fixture(t, "eight-products"), size[0], size[1]), "r")
		for at := range m.viewport.TotalLineCount() {
			m := scrollTo(m, at)
			for range 7 {
				m = press(m, tab)
				rival := eligibleRivals(m.comparison)[m.rivalIdx].Product
				if !has(m.View(), "◇ "+rival) {
					t.Fatalf("%v, line %d: %q is not on the screen:\n%s", size, at, rival, m.View())
				}
			}
		}
	}
	// In a normal window the drawing stays where it is.
	m := typeText(openFixture(t, fixture(t, "eight-products"), 80, 24), "r")
	if next := press(m, tab); next.viewport.YOffset != m.viewport.YOffset {
		t.Errorf("tab moves the drawing from line %d to line %d", m.viewport.YOffset, next.viewport.YOffset)
	}
}

// The path of the visual page breaks behind a separator, so that the name of the file is whole if a line has room for it.
func TestLongPathBreaksAtASeparator(t *testing.T) {
	m := openFixture(t, fixture(t, "tie"), 80, 40)
	const file = "20261224T180000Z-fan-for-a-small-room.html"
	for _, path := range []string{"/home/ann/discern/store/runs/" + file, "C:\\Users\\ann\\My Documents\\discern\\store of ann\\runs\\" + file, "/home/" + strings.Repeat("静音", 30) + "/" + file} {
		m.run.Page = path
		for w := 20; w < 140; w++ {
			m.width = w
			screen := content(m)
			fits(t, screen, w)
			if !has(screen, "Visual page: "+path) {
				t.Fatalf("%d columns: want the whole path %q in\n%s", w, path, screen)
			}
			if w >= len(file) && !strings.Contains(screen, file+"\n") {
				t.Errorf("%d columns: the name of the file is not whole in\n%s", w, screen)
			}
		}
	}
}

// The radar draws a value that is not recorded as nothing, and says so beside the other values.
func TestRadarNamesItsValues(t *testing.T) {
	f := fixture(t, "pick-four")
	c := comparisonOf(typed(t, f))
	c.Items[1].Scores.Clean = nil
	dir := newStore(t, t.TempDir())
	writeIndex(t, dir, addRun(t, dir, f, c, shortReport))
	for _, w := range []int{80, 40} {
		m := typeText(enter(openStore(t, dir, w, 60).WithStyle("notty")), "r")
		if !m.radarOn {
			t.Fatal("r does not open the radar")
		}
		inOrder(t, "radar", content(m), "Check: no broken rule.", "Pick: Alder Quiet 5 by Alder", "axes:",
			"◆ Alder Quiet 5", "Fundamentals 0.86 · Consensus 0 · Evidence 0.90 · Clean 0.90",
			"◇ Birch Hush", "Fundamentals 0.79 · Consensus 1 · Evidence 0.81 · Clean not recorded", "removed:", "Elm One")
		if strings.Contains(content(m), "All products") {
			t.Errorf("the radar and the table show together:\n%s", content(m))
		}
	}
	zero, none := seriesOf(c.Items[1]), seriesOf(c.Items[1])
	zero.V[3] = 0
	empty := radarSeries{V: [4]float64{none.V[3], none.V[3], none.V[3], none.V[3]}}
	if radarGrid(none, empty, 24, 12) == radarGrid(zero, empty, 24, 12) {
		t.Error("a value that is not recorded is drawn as zero")
	}
	if blank := newBrailleCanvas(24, 12).String(); radarGrid(empty, empty, 24, 12) != blank || radarGrid(none, empty, 24, 12) == blank {
		t.Error("the radar must draw exactly the values that are recorded")
	}
}

// The radar offers each product that was not removed as a rival, one after the other. It names each removed product
// with its reason, because a drawing must not hide a removal.
func TestRadarHidesNoRemoval(t *testing.T) {
	f := fixture(t, "eight-products")
	is := typed(t, f)
	m := typeText(openFixture(t, f, 80, 40), "r")
	var got []string
	for range 14 {
		screen := content(m)
		for _, l := range linesOf(screen) {
			if name, ok := strings.CutPrefix(l, "  ◇ "); ok {
				got = append(got, strings.Fields(name)[0])
			}
		}
		for _, r := range is.Removed {
			if !has(screen, "✗ "+r.Product+" — "+r.Text) {
				t.Fatalf("the radar does not say why %q was removed:\n%s", r.Product, screen)
			}
		}
		m = press(m, tab)
	}
	want := []string{"Mango", "Sandalwoodtravelpillowwithwashablecovers", "松木旅行枕", "Nettle", "Olive", "Poplar", "Quince"}
	if want = append(want, want...); !slices.Equal(got, want) {
		t.Errorf("got the rivals %q, want %q", got, want)
	}
	// A key that does nothing in the radar does nothing for the table behind it either.
	if m := typeText(m, "4r"); content(m) != content(enter(esc(m))) {
		t.Errorf("the key 4 has sorted the table while the radar was open:\n%s", content(m))
	}
}

// An exact half goes up, as in the report. Each other number goes to the nearer one.
func TestTwoDecimals(t *testing.T) {
	for v, want := range map[float64]string{0: "0.00", 0.125: "0.13", 0.375: "0.38", 0.625: "0.63", 0.875: "0.88", 0.25: "0.25", 1: "1.00",
		0.615: "0.61", 0.005: "0.01", 0.995: "0.99", 0.6249999999999999: "0.62", 0.12499999999999999: "0.12", 0.37499999999999994: "0.37", 0.7: "0.70"} {
		if got := twoDecimals(v); got != want {
			t.Errorf("%v: got %s, want %s", v, got, want)
		}
	}
	f := fixture(t, "pick-four")
	f["confidence"] = 0.625
	m := openFixture(t, f, 120, 40)
	if list := esc(m).View(); !strings.Contains(content(m), "Confidence: 0.63") || !strings.Contains(list, " 0.63 ") {
		t.Errorf("want 0.63 on both screens:\n%s\n%s", content(m), list)
	}
}
