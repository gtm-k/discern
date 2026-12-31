package ui

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/lipgloss"
	"github.com/muesli/termenv"

	"discern/viewer/store"
)

type textCase struct {
	Name  string `json:"name"`
	Text  string `json:"text"`
	Clean string `json:"clean"`
}

func loadTextCases(t *testing.T) (bad, good []textCase) {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("..", "..", "evals", "hostile-text.json"))
	if err != nil {
		t.Fatal(err)
	}
	var c struct{ Bad, Good []textCase }
	if err := json.Unmarshal(b, &c); err != nil {
		t.Fatal(err)
	}
	if len(c.Bad) < 42 || len(c.Good) < 9 {
		t.Fatalf("the file lost cases: %d bad, %d good", len(c.Bad), len(c.Good))
	}
	return c.Bad, c.Good
}

func setColors(t *testing.T, p termenv.Profile) {
	before := lipgloss.ColorProfile()
	lipgloss.SetColorProfile(p)
	t.Cleanup(func() { lipgloss.SetColorProfile(before) })
}

// badCodes returns the control and direction codes and the hidden characters in a screen,
// without its line breaks.
// The list stands here a second time on purpose: this test must not trust the cleaner.
func badCodes(screen string) string {
	var found []string
	for _, r := range screen {
		if r != '\n' && (r < 0x20 || r >= 0x7f && r <= 0x9f || r == 0x61c || r >= 0x202a && r <= 0x202e || r >= 0x2066 && r <= 0x2069 || r == 0x2028 || r == 0x2029 || r == 0x200b || r == 0x2060 || r == 0xfeff || r >= 0xe0000 && r <= 0xe007f || r >= 0xfe00 && r <= 0xfe0d || r >= 0xe0100 && r <= 0xe01ef) {
			found = append(found, fmt.Sprintf("U+%04X", r))
		}
	}
	return strings.Join(found, " ")
}

var anyStyle = regexp.MustCompile("\x1b\\[[0-9;:]*m")

// screens gives each screen of a store with one run.
func screens(t *testing.T, dir string, w int, rich bool) map[string]string {
	t.Helper()
	list := openStore(t, dir, w, 80)
	list.fits = func(store.Run) bool { return rich }
	list = list.WithStyle("notty")
	if lipgloss.ColorProfile() != termenv.Ascii {
		list = list.WithStyle("dark")
	}
	comparison := enter(list)
	if comparison.comparison == nil {
		t.Fatalf("no comparison: %s", comparison.compareErr)
	}
	return map[string]string{
		"list":       list.View(),
		"filter":     typeText(list, "/e").View(),
		"filtered":   enter(typeText(list, "/e")).View(),
		"comparison": comparison.View(),
		"radar":      press(comparison, runeKey('r')).View(),
		"report":     enter(comparison).View(),
	}
}

func caseStore(t *testing.T, text string) string {
	t.Helper()
	return writeStore(t, []testRun{{id: "a", need: text, product: text, reason: text, report: "# Report\n\n" + text + "\n\nEnd\n"}})
}

// No text of a store may bring a code to the terminal, on each screen and in both forms of a
// report. Without colors the viewer makes no code of its own, so not one may be there. With
// colors the screen must be the same after the style codes are taken off.
func TestNoCodeFromAStoreReachesTheScreen(t *testing.T) {
	bad, good := loadTextCases(t)
	for _, tc := range append(bad, good...) {
		t.Run(tc.Name, func(t *testing.T) {
			dir := caseStore(t, tc.Text)
			for _, w := range []int{120, 40} {
				for _, rich := range []bool{false, true} {
					setColors(t, termenv.Ascii)
					plain := screens(t, dir, w, rich)
					setColors(t, termenv.TrueColor)
					colored := screens(t, dir, w, rich)
					for name, screen := range plain {
						if found := badCodes(screen); found != "" {
							t.Errorf("%s, %d columns, rich %v: %s in %q", name, w, rich, found, screen)
						}
						bare := anyStyle.ReplaceAllString(colored[name], "")
						if found := badCodes(bare); found != "" {
							t.Errorf("%s in color, %d columns, rich %v: %s in %q", name, w, rich, found, bare)
						}
						if bare != screen && !(rich && name == "report") { // the rich form without colors writes its marks as signs
							t.Errorf("%s, %d columns: the colors change the text:\n%s\nwant\n%s", name, w, bare, screen)
						}
					}
				}
			}
		})
	}
}

// A normal text in another script shows as it is.
func TestGoodTextIsWhole(t *testing.T) {
	setColors(t, termenv.Ascii)
	_, good := loadTextCases(t)
	for _, tc := range good {
		want := tc.Clean
		if tc.Name == "accent in two characters" {
			want = tc.Text // this side does not join a letter and its accent
		}
		for _, rich := range []bool{false, true} {
			for name, screen := range screens(t, caseStore(t, tc.Text), 300, rich) {
				if !strings.Contains(screen, want) {
					t.Errorf("%s, %s, rich %v: want %q in\n%s", tc.Name, name, rich, want, screen)
				}
			}
		}
	}
}

// A report can hold a code as a reference, which the Markdown step turns into the code. It
// must show as text, and it must not hide what follows it.
func TestReferenceInAReportShowsAsText(t *testing.T) {
	for _, code := range []string{"&#27;[8m", "&#x1b;[8m", "&amp;#27;[8m", "&amp;amp;#27;[8m", "&#4294967323;[8m", "&#2&#55;;[8m"} {
		for _, rich := range []bool{false, true} {
			setColors(t, termenv.TrueColor)
			screen := screens(t, caseStore(t, "Quiet "+code+"5 stars"), 120, rich)["report"]
			if strings.Contains(screen, "\x1b[8m") {
				t.Errorf("%s, rich %v: the text is hidden: %q", code, rich, screen)
			}
			if text := anyStyle.ReplaceAllString(screen, ""); !strings.Contains(text, "[8m5 stars") || !strings.Contains(text, "\ufffd") {
				t.Errorf("%s, rich %v: the code does not show as text: %q", code, rich, text)
			}
		}
	}
}

func TestOnlyStyleCodesPass(t *testing.T) {
	in := "\x1b[1;38;5;3mbold\x1b[0m\n\x1b]8;;https://t.example\x07link\x1b]8;;\x07 \x1b]52;c;QQ==\x1b\\\x1b[2J\x1b[3;1Hx\x07\r\u009by\u202ez 👨\u200d👩 א\u200f"
	want := "\x1b[1;38;5;3mbold\x1b[0m\nlink xyz 👨\u200d👩 א\u200f"
	if got := onlyStyleCodes(in); got != want {
		t.Errorf("got  %q\nwant %q", got, want)
	}
}

// The colors of the rich form follow the style that was set at the start.
func TestReportStyle(t *testing.T) {
	setColors(t, termenv.TrueColor)
	dir := caseStore(t, "Quiet")
	open := func(style string) string {
		m := openStore(t, dir, 80, 30).WithStyle(style)
		m.fits = func(store.Run) bool { return true }
		return openReport(m).View()
	}
	dark, light := open("dark"), open("light")
	if dark == light {
		t.Error("the dark and the light style look the same")
	}
	if open("no such style") != dark {
		t.Error("an unknown style must change nothing")
	}
}

// The path rule on the screen: each path that is not the one of the run gives a message.
func TestRefusedReportGivesAMessage(t *testing.T) {
	dir := writeStore(t, []testRun{
		{id: "a", need: "n", product: "p", reason: "r", report: "report of a"},
		{id: "b", need: "n", product: "p", reason: "r", report: "report of b"},
	})
	for _, md := range []string{"runs/b.md", "../runs/a.md", filepath.Join(dir, "runs", "a.md"), "runs/a.json", "runs/\u001b[2Ja.md"} {
		m := New(dir, []store.Entry{{ID: "a", MD: md}}).resize(60, 30)
		screen := openReport(m).View()
		if !strings.Contains(screen, "Could not read report") || strings.Contains(screen, "report of") || badCodes(screen) != "" {
			t.Errorf("%q: got %q", md, screen)
		}
	}
}

// The filter also searches the reports, and each report is read one time.
func TestFilterSearchesReportsAndReadsThemOnce(t *testing.T) {
	var runs []testRun
	for i := range 500 {
		runs = append(runs, testRun{id: fmt.Sprintf("run-%03d", i), need: "n", product: "p", noComparison: true, report: fmt.Sprintf("tested in lab%03dx by nobody", i)})
	}
	dir := writeStore(t, runs)
	m := openStore(t, dir, 100, 30)
	reads, read := 0, m.reports.Read
	m.reports.Read = func(dir, id, md string) (store.Report, error) { reads++; return read(dir, id, md) }

	m = typeText(m, "/l")
	if reads != 500 || len(m.filtered) != 500 {
		t.Fatalf("after the first key: want 500 reads and 500 runs, got %d and %d", reads, len(m.filtered))
	}
	m = typeText(m, "ab123x by ")
	if reads != 500 {
		t.Errorf("ten more keys read %d files again", reads-500)
	}
	if len(m.filtered) != 1 || m.filtered[0].ID != "run-123" {
		t.Fatalf("want run-123, got %+v", m.filtered)
	}
	m = enter(m)
	if note := "Runs that match \"lab123x by\": 1 of 500."; !strings.Contains(m.View(), note) {
		t.Errorf("the list does not say %q:\n%s", note, m.View())
	}
	// The opening does not use the texts of the filter. The comparison screen and the report screen
	// each read the files of the run one time, and the decision about the form of the report gets
	// the checksum of the same bytes that are shown.
	var opened []store.Run
	open := m.open
	m.open = func(dir string, e store.Entry) store.Run {
		r := open(dir, e)
		opened = append(opened, r)
		return r
	}
	var decided []string
	m.fits = func(r store.Run) bool { decided = append(decided, r.Entry.ID+" "+r.Report.SHA256); return false }
	m = openReport(m)
	if reads != 500 || len(opened) != 2 || !strings.Contains(m.View(), "lab123x") {
		t.Fatalf("want one new reading for each of the two screens and none for the filter, got %d and %d, and\n%s", len(opened), reads-500, m.View())
	}
	b, err := os.ReadFile(filepath.Join(dir, "runs", "run-123.md"))
	if err != nil {
		t.Fatal(err)
	}
	if want := fmt.Sprintf("run-123 %x", sha256.Sum256(b)); len(decided) != 1 || decided[0] != want || string(opened[1].Report.Bytes) != string(b) {
		t.Errorf("want one decision about %s, got %v for the bytes %q", want, decided, opened[1].Report.Bytes)
	}
}

// A row that cannot be used is not left out in silence: the list gives the count, and the key p
// opens a page with every row and its reason.
func TestEveryBadRowCanBeRead(t *testing.T) {
	dir := writeStore(t, []testRun{{id: "a", need: "quiet fan", product: "Alder", reason: "r", report: "one"}})
	good, err := os.ReadFile(filepath.Join(dir, "index.json"))
	if err != nil {
		t.Fatal(err)
	}
	rows := strings.TrimSuffix(string(good), "]") + `,{"id":"b\u001b[2J","need":5},null,7,{"id":"bad"}]`
	if err := os.WriteFile(filepath.Join(dir, "index.json"), []byte(rows), 0o600); err != nil {
		t.Fatal(err)
	}
	es, err := store.Load(dir)
	left, ok := err.(*store.RowsError)
	if !ok || len(es) != 1 || len(left.Rows) != 4 {
		t.Fatalf("got %+v, %v", es, err)
	}
	for _, size := range [][2]int{{80, 12}, {40, 12}, {80, 40}, {40, 60}} {
		w, h := size[0], size[1]
		m := New(dir, es).WithProblems(left.Rows).resize(w, h)
		if screen := m.View(); !strings.Contains(strings.ReplaceAll(screen, "\n", " "), "4 rows cannot be shown, p names them.") || !strings.Contains(screen, "quiet fan") {
			t.Errorf("%dx%d: the list does not give the count:\n%s", w, h, screen)
		}
		page := press(m, runeKey('p'))
		seen := page.View()
		for range 30 {
			page = press(page, tea.KeyMsg{Type: tea.KeyDown})
			seen += "\n" + page.View()
			fits(t, page.View(), max(w, 45)) // the help line is not wrapped
			if n := strings.Count(page.View(), "\n") + 1; n > h {
				t.Fatalf("%dx%d: the page has %d lines", w, h, n)
			}
		}
		for i, row := range left.Rows {
			for _, l := range strings.Split(wrapText(row, w), "\n") {
				if !strings.Contains(seen, strings.TrimRight(l, " ")) {
					t.Errorf("%dx%d: row %d is not whole, %q is missing in\n%s", w, h, i, l, press(m, runeKey('p')).View())
				}
			}
		}
		if badCodes(seen) != "" {
			t.Errorf("a code on the screen: %q", badCodes(seen))
		}
		if again := page.resize(100, 30).View(); !holds(again, left.Rows[3], 100) {
			t.Errorf("after a change of the window size:\n%s", again)
		}
		for _, k := range []tea.KeyMsg{{Type: tea.KeyEsc}, runeKey('q')} {
			if back := press(page, k); back.View() != m.View() {
				t.Errorf("%v does not go back to the list:\n%s", k, back.View())
			}
		}
	}
	if m := press(New(dir, es).resize(80, 30), runeKey('p')); m.state != listView {
		t.Error("with no bad row the key p must do nothing")
	}
}

// The usual case is only one such row, for example a second row of the same run.
func TestOneBadRowCanBeRead(t *testing.T) {
	run := testRun{id: "a", need: "quiet fan", product: "Alder", reason: "r", report: "one"}
	dir := writeStore(t, []testRun{run, run})
	es, err := store.Load(dir)
	left, ok := err.(*store.RowsError)
	if !ok || len(es) != 1 || len(left.Rows) != 1 {
		t.Fatalf("got %+v, %v", es, err)
	}
	m := New(dir, es).WithProblems(left.Rows).resize(80, 30)
	if screen := m.View(); !strings.Contains(screen, "1 row cannot be shown, p names it.") {
		t.Errorf("the list does not give the count:\n%s", screen)
	}
	page := press(m, runeKey('p')).View()
	for _, want := range []string{"1 row of index.json cannot be shown:", `Row 2 of index.json (id "a") is left out: row 1 already shows this run.`} {
		if !strings.Contains(page, want) {
			t.Errorf("want %q in\n%s", want, page)
		}
	}
}

// A window that changes while a long report is open stays at about the same place.
func TestResizeKeepsThePlace(t *testing.T) {
	dir := writeStore(t, []testRun{{id: "a", need: "n", product: "p", reason: "r", report: strings.Repeat(longLine+"\n", 40)}})
	m := openReport(openStore(t, dir, 120, 20))
	for range 5 {
		m = press(m, tea.KeyMsg{Type: tea.KeyPgDown})
	}
	before := m.viewport.ScrollPercent()
	m = m.resize(60, 20)
	if after := m.viewport.ScrollPercent(); before == 0 || after < before-0.05 || after > before+0.05 {
		t.Errorf("the place moved from %.2f to %.2f", before, after)
	}
}
