package ui

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/lipgloss"
	"github.com/charmbracelet/x/ansi"
	"github.com/muesli/termenv"

	"discern/viewer/store"
)

// The list has one sign for a run, or none, and more columns in a wider window.
func TestRunList(t *testing.T) {
	quoted := fixture(t, "tie")
	quoted["need"], quoted["confidence"] = "\"! Loud\" speaker", 0.125
	want := []string{"  Quiet headphones for long train rides", "! Kettle for a small kitchen", "* Fan for a small room", "? Speaker for a balcony", "  \"! Loud\" speaker"}
	dir := newStore(t, t.TempDir())
	var index []map[string]any
	for _, f := range []map[string]any{fixture(t, "pick-four"), fixture(t, "recalled-pick"), fixture(t, "smallest-table"), fixture(t, "old-run"), quoted} {
		index = append(index, addRun(t, dir, f, comparisonOf(typed(t, f)), shortReport))
	}
	writeIndex(t, dir, index...)
	m := openStore(t, dir, 120, 24).WithStyle("notty")
	var got []string
	for _, r := range m.table.Rows() {
		got = append(got, r[1])
	}
	slices.Sort(got)
	slices.Sort(want)
	if !slices.Equal(got, want) {
		t.Errorf("got the needs %q, want %q", got, want)
	}
	for w, shows := range map[int]struct{ outcome, pick, confidence bool }{
		40: {}, 69: {}, 70: {outcome: true}, 89: {outcome: true}, 90: {outcome: true, pick: true}, 104: {outcome: true, pick: true}, 105: {true, true, true}, 120: {true, true, true},
	} {
		screen := m.resize(w, 24).View()
		fits(t, screen, w)
		for text, want := range map[string]bool{"2026-12-24": true, "Quiet head": true, "with caveats": shows.outcome, "Alder Quiet 5": shows.pick, "0.13": shows.confidence, "self": false,
			"! warning about the pick": true, "* warning about the record only": true, "? Discern does not know": true, "no sign: no broken rule": true} {
			if has(screen, text) != want {
				t.Errorf("%d columns: %q stands on the screen = %v, want %v:\n%s", w, text, !want, want, screen)
			}
		}
		if n := strings.Count(screen, "\n>"); n != 1 {
			t.Errorf("%d columns: %d rows have the sign of the selected row:\n%s", w, n, screen)
		}
	}
	if long := m.resize(40, 24).View(); !strings.Contains(long, "…") {
		t.Errorf("a need that is too long must end with …:\n%s", long)
	}
}

// A result without a pick says what is missing. The column of the outcome is as wide as the longest one, if the window
// has the room, and takes at most half of it from the other texts. Without such a run the need and the pick keep it.
func TestLongOutcomeInTheList(t *testing.T) {
	outcomes := []string{"Not enough evidence (THIN_EVIDENCE)", "The needed pages could not be read (INSUFFICIENT_ACCESS)",
		"The sources do not agree on a product (NO_CONSENSUS)", "No independent test of a safety product was found (UNSAFE_BRAND_PROXY)"}
	dir := newStore(t, t.TempDir())
	short := fixture(t, "pick-four")
	index := []map[string]any{addRun(t, dir, short, comparisonOf(typed(t, short)), shortReport)}
	writeIndex(t, dir, index...)
	if screen := openStore(t, dir, 80, 24).View(); !strings.Contains(screen, "Quiet headphones for long train rides") {
		t.Errorf("a list with short outcomes must show the whole need:\n%s", screen)
	}
	for i, words := range outcomes {
		f := fixture(t, "smallest-table")
		f["id"] = fmt.Sprintf("run-%d", i)
		f["policy"], f["withheld"], f["pick"], f["price"], f["heading"] = "insufficient", true, nil, nil, "No recommendation"
		f["outcome"].(map[string]any)["words"] = words
		for _, l := range append(slices.Clone(f["labels"].([]any)), f["table"].(map[string]any)["products"].([]any)...) {
			if l := l.(map[string]any); l["label"] == "pick" {
				l["label"] = ""
			}
		}
		index = append(index, addRun(t, dir, f, comparisonOf(typed(t, f)), shortReport))
	}
	writeIndex(t, dir, index...)
	for w, want := range map[int][]string{
		70:  {"Not enough evidence (THIN", "The needed pages could not", "The sources do not agree", "No independent test of a"},
		80:  {"Not enough evidence (THIN", "The needed pages could not be", "The sources do not agree on a", "No independent test of a safety"},
		120: {outcomes[0], "The needed pages could not be read (", "The sources do not agree on a product (", "No independent test of a safety product was"},
		200: outcomes,
	} {
		m := openStore(t, dir, w, 24)
		screen := m.View()
		fits(t, screen, w)
		for _, text := range append([]string{"Quiet headphones", "Fan for a small room", "Recommended with caveats"}, want...) {
			if !strings.Contains(screen, text) {
				t.Errorf("%d columns: want %q in\n%s", w, text, screen)
			}
		}
	}
	// The outcome of a run can become longer while the list is open.
	writeIndex(t, dir, index[0])
	m := openStore(t, dir, 200, 24)
	short["outcome"].(map[string]any)["words"] = outcomes[3]
	addRun(t, dir, short, comparisonOf(typed(t, short)), shortReport)
	if screen := esc(enter(m)).View(); !strings.Contains(screen, outcomes[3]) {
		t.Errorf("the new outcome is not whole:\n%s", screen)
	}
}

// A text that is cut ends with "…" also if it is made of flags or hearts. The table library counts such a sign as narrower
// than a terminal shows it.
func TestCutTextOfFlagsEndsWithASign(t *testing.T) {
	for name, sign := range map[string]string{"flags": "🇫🇷", "hearts": "❤\ufe0f", "families": "👨\u200d👩\u200d👧", "Chinese": "静", "letters": "a"} {
		text := strings.Repeat(sign, 90)
		es := []store.Entry{{ID: "a", Timestamp: "2026-12-24T10:15:00.000Z", Need: text, Outcome: text, Pick: &text, Checked: true}}
		for w, columns := range map[int]int{120: 3, 80: 2, 40: 1} {
			screen := New("/s", es).resize(w, 24).View()
			fits(t, screen, w)
			lines := linesOf(ansi.Strip(screen))
			at := slices.IndexFunc(lines, func(l string) bool { return strings.Contains(l, "2026-12-24") })
			if at < 0 || strings.Count(lines[at], "…") != columns {
				t.Errorf("%s, %d columns: want the sign … in %d cells of\n%s", name, w, columns, screen)
			}
		}
	}
}

// The line of the filter fits the window and shows the end of a long text, where the person types.
func TestLongFilterFitsTheWindow(t *testing.T) {
	dir := writeStore(t, []testRun{{id: "a", need: "n", product: "p", reason: "r", report: "one"}})
	line := func(m Model) string { return strings.TrimRight(linesOf(ansi.Strip(m.View()))[0], " ") }
	if got := line(typeText(openStore(t, dir, 40, 24), "/")); got != "/ filter…" {
		t.Errorf("the empty filter shows %q", got)
	}
	for _, text := range []string{"quiet headphones for long train rides and more words", strings.Repeat("abcdefghi ", 16) + "end", strings.Repeat("静音耳机", 20) + "end"} {
		for _, w := range []int{10, 40, 80, 130} {
			typed := typeText(openStore(t, dir, w, 24), "/"+text)
			left := typed
			for range 3 {
				left = press(left, tea.KeyMsg{Type: tea.KeyLeft})
			}
			for name, m := range map[string]Model{"typed": typed, "made wider": typed.resize(w+20, 24), "made smaller": openedAt(t, dir, w+50, text).resize(w, 24),
				"cursor in the text": left, "cursor in the text, made smaller": left.resize(max(10, w-30), 24), "made smaller and wider": typed.resize(10, 24).resize(w, 24)} {
				first := linesOf(m.View())[0]
				if cells(first) > m.width {
					t.Errorf("%s, %d columns: the filter has %d cells: %q", name, m.width, cells(first), first)
				}
				end := text[len(text)-4:]
				if got := line(m); !strings.HasSuffix(got, end) && !strings.HasPrefix(name, "cursor") || cells(text)+3 <= m.width && got != "/ "+text {
					t.Errorf("%s, %d columns: the end of %q is not visible in %q", name, m.width, text, got)
				}
			}
		}
	}
}

// openedAt types a filter in a window of this width.
func openedAt(t *testing.T, dir string, w int, text string) Model {
	t.Helper()
	return typeText(openStore(t, dir, w, 24), "/"+text)
}

// The style "notty" has no color on any screen. The hint in the empty filter has the color of the chosen style.
func TestStyleOfEachScreen(t *testing.T) {
	setColors(t, termenv.TrueColor)
	color := regexp.MustCompile("\x1b\\[([0-9;]*;)?([349][0-7]|10[0-7]|[34]8;[0-9;]*)m")
	list := func(style string) Model {
		return esc(openFixture(t, fixture(t, "recalled-pick"), 80, 24)).WithProblems([]string{"Row 2 is empty."}).WithStyle(style)
	}
	hints := map[string]string{"dark": code("#7c8a81"), "light": code("#7b7567")}
	for _, style := range []string{"notty", "dark", "light"} {
		m := list(style)
		for name, m := range map[string]Model{"list": m, "filter": typeText(m, "/"), "filter with words": typeText(m, "/kettle"), "comparison": enter(m),
			"report": enter(enter(m)), "rows left out": typeText(m, "p")} {
			if found := color.FindString(m.View()); style == "notty" && found != "" {
				t.Errorf("%s: the style notty has the color code %q", name, found)
			}
			if name == "filter" && style != "notty" && !strings.Contains(m.View(), hints[style]) {
				t.Errorf("%s: the hint has not the color of the style:\n%q", style, linesOf(m.View())[0])
			}
		}
		if style != "notty" && !color.MatchString(enter(m).View()) {
			t.Errorf("precondition: want a color code in the style %s", style)
		}
	}
}

// A long report is searched only in its first part. The filter says so, but only if there is such a report.
func TestNoteOfAPartialSearch(t *testing.T) {
	for size, want := range map[int]bool{1_000_100: true, 100: false} {
		dir := writeStore(t, []testRun{{id: "a", need: "n", product: "p", reason: "r", report: strings.Repeat("a", size)}})
		screen := typeText(openStore(t, dir, 80, 30), "/zzz").View()
		if has(screen, "Partial search. Only the first 1,000,000 bytes of long reports were searched.") != want {
			t.Errorf("a report of %d bytes: want the note = %v:\n%s", size, want, screen)
		}
	}
}

// previewFolder refuses a folder that is a store or holds one. The invented runs would stand between real ones there.
func previewFolder(folder string) error {
	for _, name := range []string{"store", "index.json", "runs"} {
		if _, err := os.Lstat(filepath.Join(folder, name)); !errors.Is(err, fs.ErrNotExist) {
			return fmt.Errorf("%s has a store already, or it cannot be read. Give a new folder", folder)
		}
	}
	return nil
}

func TestPreviewFolder(t *testing.T) {
	for _, name := range []string{"store", "index.json", "runs"} {
		folder := t.TempDir()
		if err := previewFolder(folder); err != nil {
			t.Errorf("a new folder: %v", err)
		}
		if err := os.Mkdir(filepath.Join(folder, name), 0o755); err != nil {
			t.Fatal(err)
		}
		if previewFolder(folder) == nil {
			t.Errorf("a folder with %q counts as new", name)
		}
	}
	if err := previewFolder(filepath.Join(t.TempDir(), "not", "there")); err != nil {
		t.Errorf("a folder that is not there yet: %v", err)
	}
}

// DISCERN_PREVIEW=<new folder> go test -count=1 -run TestPreviewStore ./ui writes a store with invented products
// there, and the text of three screens beside it. Then: go run . --store <new folder>/store
// Without the variable the files go to a folder that the test removes.
func TestPreviewStore(t *testing.T) {
	folder := os.Getenv("DISCERN_PREVIEW")
	if folder == "" {
		folder = t.TempDir()
	}
	if err := previewFolder(folder); err != nil {
		t.Fatal(err)
	}
	dir := newStore(t, filepath.Join(folder, "store"))
	var index []map[string]any
	for _, name := range []string{"pick-four", "recalled-pick", "eight-products", "tie", "tie-one-unproven", "removed-shown", "unproven-shown", "smallest-table", "three-steps", "light-run", "old-run", "good-text"} {
		f := fixture(t, name)
		is := typed(t, f)
		report := "# " + is.Need + "\n\nThis sample was made from test data. The products are invented.\n\n**" + is.Heading + "**\n"
		if is.Table != nil {
			few := *is.Table
			few.Products = few.Products[:min(3, len(few.Products))] // a report has no pages of rivals
			chart := &sheet{width: 78, colors: colorsOf("notty")}
			chart.chart(&few, 0)
			report += "\n## How they compare\n\n```text\n" + strings.TrimSpace(chart.String()) + "\n```\n"
		}
		index = append(index, addRun(t, dir, f, comparisonOf(is), report))
	}
	writeIndex(t, dir, index...)
	for _, e := range openStore(t, dir, 80, 24).entries {
		if !e.Checked {
			t.Errorf("%s: %s %s", e.ID, e.NotChecked, e.Cause)
		}
	}
	put := func(name, text string) {
		if err := os.WriteFile(filepath.Join(folder, name), []byte(text+"\n"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	for _, w := range []struct {
		name  string
		width int
	}{{"80", 80}, {"60", 60}, {"40", 40}} {
		list := openStore(t, dir, w.width, 24).WithStyle("notty")
		put("list-"+w.name+".txt", list.View())
		put("comparison-"+w.name+".txt", content(enter(list)))
		put("report-"+w.name+".txt", enter(enter(list)).reportContent())
	}
	setColors(t, termenv.TrueColor)
	t.Cleanup(func() { lipgloss.SetColorProfile(termenv.Ascii) })
	for _, style := range []string{"dark", "light"} {
		put("comparison-100-"+style+".ansi", content(enter(openStore(t, dir, 100, 40).WithStyle(style))))
		put("comparison-50-"+style+".ansi", content(enter(openStore(t, dir, 50, 40).WithStyle(style))))
	}
}
