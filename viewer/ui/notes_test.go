package ui

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	tea "github.com/charmbracelet/bubbletea"
	"github.com/muesli/termenv"

	"discern/viewer/store"
)

var bothWidths = []int{80, 40}

// holds says if a wrapped text stands on a screen, line by line, and is not cut.
func holds(screen, text string, w int) bool {
	var lines []string
	for _, l := range strings.Split(screen, "\n") {
		lines = append(lines, strings.TrimRight(l, " "))
	}
	if before, command, ok := strings.Cut(text, " node tools/store.mjs "); ok { // it begins a line if it has no room behind the text
		command, below, _ := strings.Cut("node tools/store.mjs "+command, "\n")
		text = strings.Join(Advice{before, command, below}.wrap(w), "\n")
	} else {
		text = wrapText(text, w)
	}
	var want []string
	for _, l := range strings.Split(text, "\n") {
		want = append(want, strings.TrimRight(l, " "))
	}
	return strings.Contains("\n"+strings.Join(lines, "\n")+"\n", "\n"+strings.Join(want, "\n")+"\n")
}

func fits(t *testing.T, text string, w int) {
	t.Helper()
	for _, l := range strings.Split(text, "\n") {
		if cells(l) > w {
			t.Errorf("%d columns: a line has %d cells: %q", w, cells(l), l)
		}
	}
}

func fullPath(t *testing.T, dir string) string {
	t.Helper()
	full, err := filepath.Abs(dir)
	if err != nil {
		t.Fatal(err)
	}
	return full
}

// The command that a person copies holds the path of the store only if no shell can run a part
// of it. Else the path has a line of its own, so that the line with the command holds no path.
func TestSharedPathCases(t *testing.T) {
	b, err := os.ReadFile(filepath.Join("..", "..", "evals", "path-cases.json"))
	if err != nil {
		t.Fatal(err)
	}
	var c struct{ Good, Bad []string }
	if err := json.Unmarshal(b, &c); err != nil {
		t.Fatal(err)
	}
	if len(c.Good) < 11 || len(c.Bad) < 25 {
		t.Fatalf("the file lost cases: %d good, %d bad", len(c.Good), len(c.Bad))
	}
	const command = "node tools/store.mjs reindex --store "
	check := func(dir string, good bool) {
		full := fullPath(t, dir)
		report := "This report was not made by the present Discern."
		want := []string{report + " To make it again, run: " + command + "\"" + full + "\"", "1 row cannot be shown, p names it. To make the list again, run: " + command + "\"" + full + "\""}
		if !good {
			two := "\nRun: " + command + "<folder>\nThe folder is: " + store.CleanText(full)
			want = []string{report + two, "1 row cannot be shown, p names it." + two}
		}
		for _, w := range bothWidths {
			m := New(dir, nil).WithProblems([]string{"it is empty."}).resize(w, 60)
			for i, text := range []string{m.reportContent(), m.View()} {
				if !holds(text, want[i], w) {
					t.Errorf("%q, %d columns: want %q in\n%s", dir, w, want[i], text)
				}
			}
			fits(t, m.reportContent(), w)
		}
	}
	for _, dir := range c.Good {
		if !harmlessPath(dir) {
			t.Errorf("%q is refused", dir)
		}
		check(dir, true)
	}
	for _, dir := range c.Bad {
		if harmlessPath(dir) {
			t.Errorf("%q may stand in a command", dir)
		}
		if !strings.HasSuffix(dir, "\\") { // Windows takes the last backslash of a full path away
			check(dir, false)
		}
	}
}

// A report that cannot be read is counted. It is tried again when the filter is opened the next
// time, and not at each key press.
func TestFilterCountsReportsThatCannotBeSearched(t *testing.T) {
	var runs []testRun
	for _, id := range []string{"a", "b", "c"} {
		runs = append(runs, testRun{id: id, need: "n-" + id, product: "p", noComparison: true, report: "a warm lamp"})
	}
	for _, w := range bothWidths {
		dir := writeStore(t, runs)
		path := func(id string) string { return filepath.Join(dir, "runs", id+".md") }
		for _, id := range []string{"a", "b"} {
			if err := os.Remove(path(id)); err != nil {
				t.Fatal(err)
			}
		}
		m := typeText(openStore(t, dir, w, 30), "/lam")
		if want := "Runs that match \"lam\": 1 of 3. 2 reports could not be searched."; !holds(m.View(), want, w) {
			t.Errorf("%d columns: want %q in\n%s", w, want, m.View())
		}
		if err := os.WriteFile(path("a"), []byte("a warm lamp"), 0o600); err != nil {
			t.Fatal(err)
		}
		m = typeText(m, "p")
		for _, screen := range []string{m.View(), enter(m).View()} {
			if want := "Runs that match \"lamp\": 1 of 3. 2 reports could not be searched."; !holds(screen, want, w) {
				t.Errorf("%d columns: want %q in\n%s", w, want, screen)
			}
		}
		m = typeText(enter(m), "/")
		for _, screen := range []string{m.View(), enter(m).View()} {
			if want := "Runs that match \"lamp\": 2 of 3. 1 report could not be searched."; !holds(screen, want, w) {
				t.Errorf("%d columns, after the filter is opened again: want %q in\n%s", w, want, screen)
			}
		}
	}
}

func TestFilterDoesNotTryABadReportAtEachKey(t *testing.T) {
	const n = 50
	var runs []testRun
	for i := range n {
		runs = append(runs, testRun{id: fmt.Sprintf("r%d", i), need: "n", product: "p", noComparison: true, report: "one"})
	}
	dir := writeStore(t, runs)
	for _, r := range runs {
		if err := os.Remove(filepath.Join(dir, "runs", r.id+".md")); err != nil {
			t.Fatal(err)
		}
	}
	m := openStore(t, dir, 80, 30)
	reads, read := 0, m.reports.Read
	m.reports.Read = func(dir, id, md string) (store.Report, error) { reads++; return read(dir, id, md) }
	m = typeText(m, "/w")
	if reads != n {
		t.Fatalf("the first key: want %d tries, got %d", n, reads)
	}
	m = typeText(m, "arm lamp t")
	if reads != n || m.unread != n {
		t.Errorf("ten more keys opened %d files, and the note counts %d reports", reads-n, m.unread)
	}
	if m = typeText(enter(m), "/"); reads != 2*n || m.unread != n {
		t.Errorf("the filter was opened again: want %d more tries, got %d, and the note counts %d reports", n, reads-n, m.unread)
	}
}

// The count stands on a line of its own in normal style, while a person types and after it.
func TestFilterNoteIsALineInNormalStyle(t *testing.T) {
	setColors(t, termenv.TrueColor)
	dir := writeStore(t, []testRun{{id: "a", need: "warm lamp", product: "p", noComparison: true, report: "one"}})
	for typed, want := range map[string]string{
		"lamp":                    "Runs that match \"lamp\": 1 of 1.",
		"lampx":                   "No run matches \"lampx\".",
		"סקט\u200f":               "No run matches \"סקט\u200f\u200e\".",
		"👨\u200d👩\u200d👧":         "No run matches \"👨\u200d👩\u200d👧\".",
		"no such words in any of": "No run matches \"no such words in any of\".",
	} {
		for _, w := range bothWidths {
			m := typeText(openStore(t, dir, w, 30), "/"+typed)
			for name, screen := range map[string]string{"while typing": m.View(), "in the list": enter(m).View()} {
				if !holds(screen, want, w) {
					t.Errorf("%s, %d columns: want the line %q in\n%s", name, w, want, screen)
				}
			}
		}
	}
	if screen := openStore(t, dir, 80, 30).View(); strings.Contains(screen, "match") {
		t.Errorf("a list with no filter speaks of a match:\n%s", screen)
	}
}

// The texts below the list never push the list out of a low window.
func TestLowWindowKeepsTheList(t *testing.T) {
	dir := writeStore(t, []testRun{
		{id: "a", need: "quiet fan", product: "Alder", noComparison: true, report: "one"},
		{id: "b", need: "quiet lamp", product: "Birch", noComparison: true, report: "two"},
	})
	es, err := store.Load(dir)
	if err != nil {
		t.Fatal(err)
	}
	var bad []string
	for i := range 40 {
		bad = append(bad, fmt.Sprintf("Row %d of index.json (id \"a-long-id-of-a-run-that-nobody-can-read-%d\") is left out: the field \"need\" cannot hold a number.", i+3, i))
	}
	const short = "40 rows cannot be shown"
	for _, size := range [][2]int{{80, 12}, {40, 12}, {80, 9}, {80, 40}} {
		w, h := size[0], size[1]
		list := New(dir, es).resize(w, h).WithProblems(bad)
		typing := typeText(list, "/quiet")
		for name, m := range map[string]Model{"list": list, "typing": typing, "filtered": enter(typing)} {
			screen := m.View()
			if n := strings.Count(screen, "\n") + 1; n > h {
				t.Errorf("%s, %dx%d: the screen has %d lines:\n%s", name, w, h, n, screen)
			}
			for _, want := range []string{"need", "quiet fan", "quit"} {
				if !strings.Contains(screen, want) && !(want == "quit" && w == 40) {
					t.Errorf("%s, %dx%d: %q is not on the screen:\n%s", name, w, h, want, screen)
				}
			}
			if !strings.Contains(screen, short) || strings.Contains(screen, "Row 3") {
				t.Errorf("%s, %dx%d: want only the count of the rows:\n%s", name, w, h, screen)
			}
			if named := strings.Contains(screen, "p names them"); named != (name != "typing") {
				t.Errorf("%s, %dx%d: the key p opens the page only in the list, not while a person types:\n%s", name, w, h, screen)
			}
		}
	}
	screen := New(dir, es).WithProblems(bad).resize(80, 12).View()
	if want := short + ", p names them. To make the list again, run: node tools/store.mjs reindex --store \"" + dir + "\""; !holds(screen, want, 80) {
		t.Errorf("want %q in\n%s", want, screen)
	}
	one := New(dir, es).WithProblems(bad[:1]).resize(80, 12).View()
	if !strings.Contains(one, "1 row cannot be shown, p names it.") {
		t.Errorf("one row:\n%s", one)
	}
}

// If a comparison cannot be shown, the whole reason is on the screen, and Enter gives the report.
func TestComparisonThatCannotBeShown(t *testing.T) {
	long := strings.Repeat("Alder Quiet with a long name ", 9) + "end"
	run := testRun{id: "a", need: "n", product: long, reason: "r", report: "the text of the report"}
	for _, w := range bothWidths {
		dir := writeStore(t, []testRun{run})
		file := filepath.Join(dir, "runs", "a.compare.json")
		b, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		b = []byte(strings.ReplaceAll(string(b), "Birch Hush", long)) // two products with one name
		if err := os.WriteFile(file, b, 0o600); err != nil {
			t.Fatal(err)
		}
		_, reason := store.LoadComparison(dir, "a", "runs/a.compare.json")
		if reason == nil {
			t.Fatal("precondition: the comparison must be refused")
		}
		command := "Run: node tools/store.mjs reindex --store \""
		bare := run
		bare.noComparison = true
		gone := writeStore(t, []testRun{bare})
		_, notThere := os.Lstat(filepath.Join(gone, "runs", "a.compare.json"))
		if notThere == nil {
			t.Fatal("precondition: the comparison must be missing")
		}

		damaged := openStore(t, dir, w, 30)
		missing := openStore(t, gone, w, 30)
		for name, c := range map[string]struct {
			m    Model
			want []string
		}{
			"damaged": {damaged, []string{command + dir + "\"", "The comparison of this run cannot be shown: " + reason.Error()}},
			"missing": {missing, []string{command + gone + "\"", "Could not read comparison \"runs/a.compare.json\": " + notThere.Error()}},
		} {
			opened := enter(c.m)
			screen := opened.View()
			for _, want := range c.want {
				if !holds(screen, want, w) {
					t.Errorf("%s, %d columns: want %q in\n%s", name, w, want, screen)
				}
			}
			fits(t, screen, w)
			if foot := strings.Join(opened.helpLines(), "\n"); !strings.HasSuffix(screen, foot) || !strings.Contains(foot, "enter report") {
				t.Errorf("%s: the help line does not name Enter: %q", name, foot)
			}
			if report := enter(opened).View(); !strings.Contains(report, "the text of the report") {
				t.Errorf("%s: Enter does not open the report:\n%s", name, report)
			}
			// A window that is made smaller while the text is open: the end can still be reached.
			small := opened.resize(40, 8)
			for range 10 {
				small = press(small, tea.KeyMsg{Type: tea.KeyPgDown})
			}
			fits(t, small.View(), 40)
			if last := strings.Split(wrapText(c.want[len(c.want)-1], 40), "\n"); !strings.Contains(small.View(), last[len(last)-1]) {
				t.Errorf("%s: the end cannot be reached in a small window:\n%s", name, small.View())
			}
		}
	}
}

// The report screen reads the file when it opens. The text that the filter read earlier is not shown.
func TestReportScreenReadsTheFileWhenItOpens(t *testing.T) {
	dir := writeStore(t, []testRun{{id: "a", need: "n", product: "p", noComparison: true, report: "the old text"}})
	m := enter(typeText(openStore(t, dir, 80, 30), "/old"))
	if err := os.WriteFile(filepath.Join(dir, "runs", "a.md"), []byte("the new text"), 0o600); err != nil {
		t.Fatal(err)
	}
	if screen := openReport(m).View(); !strings.Contains(screen, "the new text") || strings.Contains(screen, "the old text") {
		t.Errorf("want the text that is in the file now:\n%s", screen)
	}
}
