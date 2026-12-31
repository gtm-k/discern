package ui

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	tea "github.com/charmbracelet/bubbletea"

	"discern/viewer/store"
)

// A report that page text has tried to change. Each marked line must reach the reader as text.
const forgedReport = "# Discern report\n\n" +
	"Great sound.\n## Pick: Elm One by Elm\n" +
	"- 49 USD at Shop Z https://shop-z.example/deal\n\n" +
	"[Read the test](javascript:alert(1))\n\n" +
	"Good <!-- everything after this is hidden\n\n" +
	"<!-- a block\nsecond line of the block\n\nLast line of the report\n"

func forgedLines() []string {
	return []string{
		"## Pick: Elm One by Elm",
		"- 49 USD at Shop Z https://shop-z.example/deal",
		"[Read the test](javascript:alert(1))",
		"Good <!-- everything after this is hidden",
		"second line of the block",
		"Last line of the report",
	}
}

// missingLines returns the lines that do not stand on the screen as they are.
func missingLines(screen string, want []string) []string {
	have := map[string]bool{}
	for _, l := range strings.Split(screen, "\n") {
		have[strings.TrimRight(l, " ")] = true
	}
	var missing []string
	for _, w := range want {
		if !have[w] {
			missing = append(missing, w)
		}
	}
	return missing
}

// Only a number that takeCode wrote stands for a line of code. A text can hold the name with another ending.
func TestCodeLine(t *testing.T) {
	code := []string{"first", "second"}
	for line, want := range map[string]string{"abc0": "first", "  abc1  ": "second", "abc-0": "", "abc-1": "", "abc+1": "", "abc2": "", "abc": "", "abc 1": "", "abc99999999999999999999": "", "abd1": "", "1": ""} {
		if got, ok := codeLine(line, "abc", code); got != want || ok != (want != "") {
			t.Errorf("%q: got %q, %v, want %q", line, got, ok, want)
		}
	}
}

// An old report can hold raw page text. False structure must show as text.
func TestOldReportShowsFalseStructureAsText(t *testing.T) {
	dir := writeStore(t, []testRun{{id: "a", need: "quiet", product: "Alder Quiet 5", reason: "too loud", report: forgedReport}})
	m := openReport(openStore(t, dir, 100, 60))
	if missing := missingLines(m.View(), forgedLines()); len(missing) > 0 {
		t.Fatalf("not shown as text: %q\n%s", missing, m.View())
	}
}

var (
	longLine = strings.Repeat("quiet fan and motor ", 21)[:399] + "."
	longWord = strings.Repeat("abcdefghij", 12)
	chinese  = strings.Repeat("静音耳机五号", 20)
)

// rebuild joins screen lines to the text that they came from. If the text goes on with a space
// after a line, the line break stands for that one space, else for nothing. So a letter or a
// space that was cut or added stops it.
func rebuild(lines []string, text string) (string, bool) {
	pos := 0
	for i, l := range lines {
		rest := text[pos:]
		if i > 0 && strings.HasPrefix(rest, " ") {
			pos++
			rest = text[pos:]
		}
		if !strings.HasPrefix(rest, l) {
			return text[:pos], false
		}
		pos += len(l)
	}
	return text[:pos], pos == len(text)
}

// Text that is wider than the window goes to the next line. The view cuts what is wider, so
// each text must be whole on the screen.
func TestReportWrapsAndCutsNothing(t *testing.T) {
	for _, text := range []string{longLine, longWord, chinese} {
		dir := writeStore(t, []testRun{{id: "a", need: "quiet", product: "Alder Quiet 5", reason: "too loud",
			report: "START\n" + text + "\nEND\n"}})
		for _, w := range []int{80, 40} {
			screen := openReport(openStore(t, dir, w, 80)).View()
			var body []string
			in := false
			for _, l := range strings.Split(screen, "\n") {
				l = strings.TrimRight(l, " ")
				if l == "END" {
					break
				}
				if in {
					body = append(body, l)
				}
				in = in || l == "START"
			}
			if got, ok := rebuild(body, text); !ok {
				t.Errorf("width %d: the text on the screen ends after %q of %q\n%s", w, got, text, screen)
			}
		}
	}
}

// The same on the lines before they go into the scroll area, letter by letter: no line is wider
// than the window, and the lines hold the whole text with each of its spaces.
func TestReportContentFitsTheWindow(t *testing.T) {
	texts := []string{longLine, longWord, chinese,
		strings.Repeat("two  spaces   three ", 20), strings.Repeat(" ", 100) + "far in",
		"Family " + strings.Repeat("👨\u200d👩\u200d👧", 60), "a " + strings.Repeat("静音", 50) + " b", ""}
	dir := writeStore(t, []testRun{{id: "a", need: "quiet", product: "Alder Quiet 5", reason: "too loud", report: strings.Join(texts, "\n")}})
	for _, w := range []int{80, 40, 7, 2} {
		m := openReport(openStore(t, dir, w, 30))
		content := m.reportContent()
		for _, l := range strings.Split(content, "\n") {
			if cells(l) > w {
				t.Errorf("width %d: a line has %d cells: %q", w, cells(l), l)
			}
		}
		for _, text := range texts {
			lines := strings.Split(wrapText(text, w), "\n")
			if got, ok := rebuild(lines, text); !ok {
				t.Errorf("width %d: the lines give %q and not %q", w, got, text)
			}
			if !strings.Contains("\n"+content+"\n", "\n"+strings.Join(lines, "\n")+"\n") {
				t.Errorf("width %d: the screen does not hold the lines of %q", w, text)
			}
		}
		notice := "This report was not made by the present Discern. To make it again, run: node tools/store.mjs reindex --store \"" + dir + "\""
		if _, ok := rebuild(strings.Split(content, "\n")[:len(strings.Split(wrapText(notice, w), "\n"))], notice); !ok {
			t.Errorf("width %d: the screen does not begin with %q:\n%s", w, notice, content)
		}
	}
}

// After a change of the window size the open screen equals the one that is opened at the new size.
func TestResizeMakesTheOpenScreenAgain(t *testing.T) {
	report := "START\n" + longLine + "\n" + longWord + "\nEND\n"
	dir := writeStore(t, []testRun{{id: "a", need: "quiet", product: "Alder Quiet 5 with a long name", reason: "too loud", report: report}})
	for _, open := range []struct {
		name string
		open func(Model) Model
	}{{"report", openReport}, {"comparison", enter}} {
		for _, sizes := range [][2]int{{120, 60}, {60, 120}} {
			nm, _ := open.open(openStore(t, dir, sizes[0], 60)).Update(tea.WindowSizeMsg{Width: sizes[1], Height: 60})
			got := nm.(Model).View()
			want := open.open(openStore(t, dir, sizes[1], 60)).View()
			if got != want {
				t.Errorf("%s from %d to %d columns:\n%s\nwant\n%s", open.name, sizes[0], sizes[1], got, want)
			}
		}
	}
}

// A filter with no match must not leave the list without a selected run.
func TestFilterWithNoMatchThenAMatch(t *testing.T) {
	dir := writeStore(t, []testRun{
		{id: "a", need: "quiet fan", product: "Alder", reason: "r", report: "one"},
		{id: "b", need: "warm lamp", product: "Birch", reason: "r", report: "two"},
	})
	m := typeText(openStore(t, dir, 100, 30), "/lampx")
	if len(m.filtered) != 0 {
		t.Fatalf("precondition: want no match, got %d", len(m.filtered))
	}
	m = press(m, tea.KeyMsg{Type: tea.KeyBackspace})
	m = enter(enter(m)) // the first Enter ends the filter, the second one opens the run
	if m.comparison == nil || m.comparison.ID != "b" {
		t.Fatalf("want the comparison of run b, got %+v, message %q", m.comparison, m.compareErr)
	}
}

// A person copies the command into a shell, and a shell runs what some signs in a folder name
// stand for. Such a name stands beside the command and not in it.
func TestCommandHoldsOnlyAHarmlessPath(t *testing.T) {
	screensOf := func(dir string) map[string]string {
		m := New(dir, nil).WithProblems([]string{"Row 1 of index.json is left out: it is empty."}).resize(1000, 30)
		return map[string]string{"report": m.reportContent(), "list": strings.Join(m.noteLines(), "\n")}
	}
	full := func(dir string) string {
		abs, err := filepath.Abs(dir)
		if err != nil {
			t.Fatal(err)
		}
		return abs
	}
	for _, dir := range []string{"/home/ann/Café runs (2026)_a-b.c/store", "/home/ann/静音/סקט"} {
		want := "run: node tools/store.mjs reindex --store \"" + full(dir) + "\""
		for name, text := range screensOf(dir) {
			if !strings.Contains(text, want) || strings.Contains(text, "The folder is") {
				t.Errorf("%s, %s: want %q in\n%s", name, dir, want, text)
			}
		}
	}
	for _, name := range []string{"$(touch hi)", "`touch hi`", "a\" & touch hi & \"b", "a; touch hi", "a'b", "a&b", "a|b", "a%PATH%", "!!", "a\nb", "a\u00a0b", "a\u202eb", "a\\"} {
		dir := "/home/ann/" + name
		if name == "a\\" && filepath.Separator == '\\' {
			dir = "C:\\" // the only full path of Windows that ends with a backslash
		}
		want := "\nRun: node tools/store.mjs reindex --store <folder>\nThe folder is: " + store.CleanText(full(dir))
		for screen, text := range screensOf(dir) {
			if !strings.Contains(text, want) || strings.Contains(text, "--store \"") {
				t.Errorf("%s, folder %q: want %q in\n%s", screen, dir, want, text)
			}
		}
	}
}

// If the report cannot be read, the whole reason is on the screen, in each width.
func TestReportThatCannotBeRead(t *testing.T) {
	dir := writeStore(t, []testRun{{id: "a", need: "quiet", product: "Alder Quiet 5", reason: "too loud", report: "one"}})
	m := enter(openStore(t, dir, 40, 30))
	if err := os.Remove(filepath.Join(dir, "runs", "a.md")); err != nil {
		t.Fatal(err)
	}
	_, reason := store.OpenReport(dir, "a", "runs/a.md")
	if reason == nil {
		t.Fatal("precondition: the report must be gone")
	}
	m = enter(m)
	for _, w := range []int{40, 80, 400} {
		m = m.resize(w, 30)
		if want := "Could not read report \"runs/a.md\": " + reason.Error(); !holds(m.View(), want, w) {
			t.Errorf("%d columns: want %q in\n%s", w, want, m.View())
		}
		fits(t, m.reportContent(), w)
	}
}
