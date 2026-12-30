package ui

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/charmbracelet/x/ansi"

	"discern/viewer/store"
)

// The files in evals/features were made with the rules of the Node tools. The tests here build a whole run
// around such a file: an index, a comparison file with the same products, a report and the checksums.

func fixtureNames(t *testing.T, pattern string) []string {
	t.Helper()
	files, err := filepath.Glob(filepath.Join("..", "..", "evals", "features", pattern))
	if err != nil || len(files) == 0 {
		t.Fatalf("no fixture %s: %v", pattern, err)
	}
	for i, f := range files {
		files[i] = strings.TrimSuffix(filepath.Base(f), ".json")
	}
	return files
}

// eachFixture runs a test for each fixture that the pattern names, several at the same time. The test may not
// change something that all tests share, such as the colors.
func eachFixture(t *testing.T, pattern string, test func(t *testing.T, name string)) {
	for _, name := range fixtureNames(t, pattern) {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			test(t, name)
		})
	}
}

// fixture reads a features file as free values, so that a test can change one of them.
func fixture(t *testing.T, name string) map[string]any {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("..", "..", "evals", "features", name+".json"))
	if err != nil {
		t.Fatal(err)
	}
	var f map[string]any
	if err := json.Unmarshal(b, &f); err != nil {
		t.Fatal(err)
	}
	return f
}

// typed gives the same values with the types of the reader.
func typed(t *testing.T, f map[string]any) store.Features {
	t.Helper()
	var out store.Features
	b, err := json.Marshal(f)
	if err == nil {
		err = json.Unmarshal(b, &out)
	}
	if err != nil {
		t.Fatal(err)
	}
	return out
}

const oneRule = "no remote control"

// comparisonOf makes a comparison file with the products of a features file, and with one rule. Each removed
// product names this rule, also after a recall.
func comparisonOf(f store.Features) *store.Comparison {
	number := func(v float64) *float64 { return &v }
	c := &store.Comparison{ID: f.ID, Need: f.Need, Axes: []string{"fundamentals", "consensus", "evidence", "clean"},
		DealbreakerRules: []string{oneRule}, RadarDefault: store.RadarDefault{Series: []string{}}, Items: []store.CompareItem{}}
	var pick, rival string
	add := func(product, maker, status string, reason *string) {
		n := len(c.Items)
		it := store.CompareItem{Product: product, Maker: maker, Status: status,
			Scores: store.Scores{ConsensusRaw: n % 4, Evidence: float64(90-9*(n%10)) / 100}}
		if reason == nil {
			it.Scores.Fundamentals, it.Scores.ConsensusNorm, it.Scores.Clean = number(float64(86-7*(n%10))/100), number(float64(n%4)/3), number(0.9)
			c.Counts.Eligible++
		} else {
			rule := oneRule
			it.DisqualifiedReason, it.DealbreakerRule = reason, &rule
			c.Counts.Removed++
		}
		c.Counts.Considered++
		c.Items = append(c.Items, it)
	}
	removed := map[string]bool{}
	for _, r := range f.Removed {
		removed[r.Product] = true
	}
	statuses := map[string]string{"pick": "pick", "runner-up": "runner_up"}
	for _, l := range f.Labels {
		if removed[l.Product] {
			continue
		}
		status := statuses[l.Label]
		switch {
		case status == "":
			status = "eligible"
		case status == "pick":
			pick = l.Product
		}
		if l.Label != "pick" && rival == "" {
			rival = l.Product
		}
		add(l.Product, l.Maker, status, nil)
	}
	for _, r := range f.Removed {
		add(r.Product, "", "disqualified", &r.Text)
	}
	if pick != "" && rival != "" {
		c.RadarDefault.Series = []string{pick, rival}
	}
	return c
}

func sum(text string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(text))) }

func toJSON(t *testing.T, v any) string {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

const shortReport = "# The report\n\nA first text\n"

// addRun writes the files of one run into a store that is there. A nil comparison writes none.
func addRun(t *testing.T, dir string, f map[string]any, c *store.Comparison, report string) map[string]any {
	t.Helper()
	is := typed(t, f)
	base := "runs/" + is.ID
	overwrite(t, dir, is.ID+".md", report)
	files := map[string]any{"report": sum(report), "compare": nil}
	row := map[string]any{"id": is.ID, "timestamp": "2026-12-24T10:15:00.000Z", "need": is.Need, "category_taxonomy": "test", "beneficiary_type": "self",
		"outcome": "RECOMMEND", "reason_code": "NONE", "pick": nil, "confidence_overall": 0.5, "json": base + ".json", "md": base + ".md"}
	if c != nil {
		text := toJSON(t, c)
		overwrite(t, dir, is.ID+".compare.json", text)
		files["compare"], row["compare"] = sum(text), base+".compare.json"
	}
	f["files"] = files
	overwrite(t, dir, is.ID+".features.compare.json", toJSON(t, f))
	return row
}

func newStore(t *testing.T, dir string) string {
	t.Helper()
	if err := os.MkdirAll(filepath.Join(dir, "runs"), 0o755); err != nil {
		t.Fatal(err)
	}
	return dir
}

func writeIndex(t *testing.T, dir string, rows ...map[string]any) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, "index.json"), []byte(toJSON(t, rows)), 0o600); err != nil {
		t.Fatal(err)
	}
}

// openFixture makes a store with one run of these values and opens its comparison screen.
func openFixture(t *testing.T, f map[string]any, w, h int) Model {
	t.Helper()
	dir := newStore(t, t.TempDir())
	writeIndex(t, dir, addRun(t, dir, f, comparisonOf(typed(t, f)), shortReport))
	return enter(openStore(t, dir, w, h).WithStyle("notty"))
}

// content is the whole comparison screen before it goes into the scroll area, which cuts lines.
func content(m Model) string { return renderCompare(m) }

func linesOf(text string) []string { return strings.Split(text, "\n") }

// squeezed is a text without its spaces and line breaks, so that a text that wraps can be found again.
func squeezed(text string) string { return strings.Join(strings.Fields(ansi.Strip(text)), "") }

func has(content, text string) bool { return strings.Contains(squeezed(content), squeezed(text)) }

var barSigns = regexp.MustCompile("[█▒░·]{12}│[█▒░·]{8}")

// barsOf gives the bars of a screen in their order, and the column where each one begins.
func barsOf(content string) (bars []string, at []int) {
	for _, l := range linesOf(ansi.Strip(content)) {
		if i := barSigns.FindStringIndex(l); i != nil {
			bars, at = append(bars, l[i[0]:i[1]]), append(at, cells(l[:i[0]]))
		}
	}
	return bars, at
}

// shownOn gives the products that one page of the chart shows: the first one and two rivals.
func shownOn(table *store.Table, page int) []store.TableProduct {
	first := 1 + 2*page
	return slices.Concat(table.Products[:1], table.Products[first:min(first+2, len(table.Products))])
}

var allWidths = []int{120, 100, 80, 75, 74, 60, 40}
