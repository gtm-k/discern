package ui

import (
	"fmt"
	"math/rand/v2"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"

	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/x/ansi"
)

// docs/viewer.md names the keys of each screen, and the help lines name the same ones.
func TestKeyTableOfTheGuide(t *testing.T) {
	b, err := os.ReadFile(filepath.Join("..", "..", "docs", "viewer.md"))
	if err != nil {
		t.Fatal(err)
	}
	var got, want []string
	for _, l := range linesOf(string(b)) {
		c := strings.Split(l, "|")
		if len(c) != 6 || strings.HasPrefix(c[1], " Screen") || strings.HasPrefix(c[1], "-") {
			continue
		}
		got = append(got, strings.TrimSpace(c[1])+": "+strings.ReplaceAll(strings.TrimSpace(c[2]), "`", "")+" = "+strings.TrimSpace(c[3]))
	}
	for _, s := range []struct {
		name  string
		state state
	}{{"Run list", listView}, {"Filter", filterView}, {"Comparison", compareView}, {"Report", detailView}, {"Rows left out", problemView}} {
		for _, k := range screenKeys[s.state] {
			want = append(want, s.name+": "+strings.Join(k.keys, " ")+" = "+k.does)
		}
	}
	if !slices.Equal(got, want) {
		t.Errorf("the guide has\n%s\nand the code has\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
}

// keysOf gives the key presses for a name of the key table.
func keysOf(name string) map[string]tea.KeyMsg {
	special := map[string]tea.KeyType{"↑": tea.KeyUp, "↓": tea.KeyDown, "←": tea.KeyLeft, "→": tea.KeyRight, "pgup": tea.KeyPgUp, "pgdn": tea.KeyPgDown, "home": tea.KeyHome,
		"end": tea.KeyEnd, "enter": tea.KeyEnter, "esc": tea.KeyEsc, "tab": tea.KeyTab, "ctrl+c": tea.KeyCtrlC}
	keys := map[string]tea.KeyMsg{}
	first, last := ' ', '~'
	switch kind, ok := special[name]; {
	case ok:
		return map[string]tea.KeyMsg{name: {Type: kind}}
	case name == "1-4":
		first, last = '1', '4'
	case name != "type":
		first, last = []rune(name)[0], []rune(name)[0]
	}
	for r := first; r <= last; r++ {
		keys[string(r)] = runeKey(r)
	}
	return keys
}

// Each key that a screen names does something there, and no other key does: each printable key, and some that a component
// could know.
func TestEachKey(t *testing.T) {
	many := openFixture(t, fixture(t, "eight-products"), 80, 12)
	for i := range 60 {
		many.problems = append(many.problems, fmt.Sprintf("Row %d is empty.", i))
	}
	var runs []testRun
	for _, id := range strings.Split("abcdefghijklmnopqrstuvwxyz", "") {
		runs = append(runs, testRun{id: id, need: "need " + id, product: "p", noComparison: true, report: "one"})
	}
	list := press(openStore(t, writeStore(t, runs), 80, 14), tea.KeyMsg{Type: tea.KeyEnd})
	for range 12 {
		list = press(list, tea.KeyMsg{Type: tea.KeyUp})
	}
	report := enter(many)
	report.report.rich, report.report.text = true, "# One\n\n```\n"
	for i := range 60 {
		report.report.text += strings.Join(strings.Fields(fmt.Sprint(rand.New(rand.NewPCG(1, uint64(i))).Perm(40))), "-") + "\n" // no two places look the same
	}
	report = press(scrollTo(report.resize(60, 14), 20), tea.KeyMsg{Type: tea.KeyRight})
	others := map[string]tea.KeyMsg{"shift+tab": {Type: tea.KeyShiftTab}, "backspace": {Type: tea.KeyBackspace}, "delete": {Type: tea.KeyDelete}, "insert": {Type: tea.KeyInsert}, "f1": {Type: tea.KeyF1},
		"ctrl+u": {Type: tea.KeyCtrlU}, "ctrl+d": {Type: tea.KeyCtrlD}, "ctrl+f": {Type: tea.KeyCtrlF}, "ctrl+b": {Type: tea.KeyCtrlB}, "ctrl+n": {Type: tea.KeyCtrlN}, "ctrl+p": {Type: tea.KeyCtrlP}}
	for _, name := range []string{"↑", "↓", "←", "→", "pgup", "pgdn", "home", "end", "enter", "esc", "tab"} {
		others[name] = keysOf(name)[name]
	}
	for screen, m := range map[string]Model{
		"list": list, "list with a row left out": list.WithProblems([]string{"Row 2 is empty."}), "filter": typeText(list, "/need"), "comparison": scrollTo(many, 20), "radar": scrollTo(typeText(many, "r"), 8),
		"report": report, "rows left out": scrollTo(typeText(esc(many), "p"), 12),
	} {
		named, all := map[string]bool{}, keysOf("type")
		for _, k := range screenKeys[m.state] {
			for _, name := range k.keys {
				for key, press := range keysOf(name) {
					all[key], named[key] = press, named[key] || k.when == nil || k.when(m)
				}
			}
		}
		for name, key := range others {
			if m.state != filterView { // a field of text knows more keys, as each other one
				all[name] = key
			}
		}
		for name, key := range all {
			next, cmd := m.Update(key)
			n := next.(Model)
			quits := cmd != nil && reflect.ValueOf(cmd).Pointer() == reflect.ValueOf(tea.Quit).Pointer()
			if did := quits || n.View() != m.View() || n.state != m.state || n.sortCol != m.sortCol || n.filter.Value() != m.filter.Value(); did != named[name] {
				t.Errorf("%s: the key %q does something = %v, and the help line names it = %v", screen, name, did, named[name])
			}
		}
	}
}

// A code block of a report never wraps. In a low width the keys ← and → reach its end, and the help says so.
func TestCodeBlockOfAReport(t *testing.T) {
	const line = "  Cedar Calm Pro (runner-up)  ████████░░░░│░░░░░░░░  2 weak [1]"
	wide := line + strings.Repeat(" word", (76-cells(line))/5) + " END"
	f := fixture(t, "pick-four")
	dir := newStore(t, t.TempDir())
	raw := "# Report\n\nA first text\n\n```text\n" + wide + "\n\n" + line + "\n```\n\nThe end\n"
	writeIndex(t, dir, addRun(t, dir, f, comparisonOf(typed(t, f)), raw))
	m := enter(enter(openStore(t, dir, 80, 30).WithStyle("dark")))
	if !m.report.rich {
		t.Fatal("precondition: want the rich form")
	}
	screen := ansi.Strip(m.View())
	_, name, _ := takeCode(raw)
	if !strings.Contains(screen, wide) || !strings.Contains(screen, line) || !strings.Contains(screen, "The end") || strings.Contains(screen, name) {
		t.Errorf("80 columns: want each line whole:\n%s", screen)
	}
	if strings.Contains(screen, "sideways") || press(m, tea.KeyMsg{Type: tea.KeyRight}).View() != m.View() {
		t.Errorf("80 columns: nothing is wider than the window:\n%s", screen)
	}
	m = m.resize(60, 30)
	if screen := ansi.Strip(m.View()); strings.Contains(screen, "END") || !strings.Contains(screen, "←/→ sideways") {
		t.Errorf("60 columns: want the end outside and the keys in the help line:\n%s", screen)
	}
	right := m
	for range 5 {
		right = press(right, tea.KeyMsg{Type: tea.KeyRight})
	}
	if screen := ansi.Strip(right.View()); !strings.Contains(screen, "2 weak [1]") || !strings.Contains(screen, "END") {
		t.Errorf("60 columns: → does not reach the last column:\n%s", screen)
	}
	for range 9 {
		right = press(right, tea.KeyMsg{Type: tea.KeyLeft})
	}
	if right.View() != m.View() {
		t.Errorf("← does not go back:\n%s", ansi.Strip(right.View()))
	}
}

// The help line names a key exactly if the key does something on the open screen.
func TestHelpNamesTheKeysThatWork(t *testing.T) {
	many, two := openFixture(t, fixture(t, "eight-products"), 80, 24), openFixture(t, fixture(t, "smallest-table"), 80, 24)
	noPick := openFixture(t, fixture(t, "tie"), 80, 24)
	f := fixture(t, "pick-four")
	dir := newStore(t, t.TempDir())
	writeIndex(t, dir, addRun(t, dir, f, nil, shortReport))
	noComparison := enter(openStore(t, dir, 80, 24))
	noRun := enter(enter(typeText(esc(many), "/zzz")))
	if noRun.state != compareView || len(noRun.filtered) != 0 {
		t.Fatal("precondition: want the comparison screen with no run")
	}
	leftOut := esc(many).WithProblems([]string{"Row 2 is empty."})
	right, letter := tea.KeyMsg{Type: tea.KeyRight}, func(s string) tea.KeyMsg { return runeKey([]rune(s)[0]) }
	for _, c := range []struct {
		screen string
		m      Model
		help   string
		key    tea.KeyMsg
		works  bool
	}{
		{"seven rivals", many, "tab next rivals", tab, true},
		{"two rivals", noPick, "tab next rivals", tab, false},
		{"the radar with seven rivals", typeText(many, "r"), "tab next rivals", tab, true},
		{"the radar with one rival", typeText(two, "r"), "tab next rivals", tab, false},
		{"a comparison file", many, "1-4 sort the table", letter("1"), true},
		{"a comparison file", many, "1-4 sort the table", letter("4"), true},
		{"the radar", typeText(many, "r"), "1-4 sort the table", letter("2"), false},
		{"no comparison file", noComparison, "1-4 sort the table", letter("2"), false},
		{"a pick and a rival", two, "r radar on or off", letter("r"), true},
		{"no pick", noPick, "r radar on or off", letter("r"), false},
		{"no comparison file", noComparison, "r radar on or off", letter("r"), false},
		{"a run", noComparison, "enter report", tea.KeyMsg{Type: tea.KeyEnter}, true},
		{"no run", noRun, "enter report", tea.KeyMsg{Type: tea.KeyEnter}, false},
		{"a row left out", leftOut, "p rows left out", letter("p"), true},
		{"no row left out", esc(many), "p rows left out", letter("p"), false},
		{"a report that fits", enter(many), "←/→ sideways", right, false},
	} {
		if named := strings.Contains(strings.Join(c.m.helpLines(), " "), c.help); named != c.works {
			t.Errorf("%s: the help line names %q = %v, want %v", c.screen, c.help, named, c.works)
		}
		next := press(c.m, c.key)
		if did := next.View() != c.m.View() || next.sortCol != c.m.sortCol || next.page != c.m.page; did != c.works {
			t.Errorf("%s: the key %s does something = %v, want %v", c.screen, c.key, did, c.works)
		}
	}
}

// Each kind of code block keeps its lines, and every other text fits the window. A line of a report can look like the
// name that stands for a line of code while the report is made.
func TestEachKindOfCodeBlock(t *testing.T) {
	const w = 60
	long := strings.Repeat("wide ", 20) + "END"
	for name, c := range map[string]struct {
		block string
		code  []string
	}{
		"backticks":                       {"```\n" + long + "\n```", []string{long}},
		"tildes":                          {"~~~\n" + long + "\n~~~", []string{long}},
		"a fence with an indent":          {"   ```text\n" + long + "\n   ```", []string{long}},
		"a shorter fence inside":          {"````\n```\n" + long + "\n```\n````", []string{"```", long, "```"}},
		"a fence of the other kind":       {"```\n~~~\n" + long + "\n~~~\n```", []string{"~~~", long, "~~~"}},
		"a fence with a word":             {"```\n```text\n" + long + "\n```", []string{"```text", long}},
		"a longer fence closes the block": {"```\n" + long + "\n````", []string{long}},
	} {
		text := "# Report\n\ncodeline0\n\n" + strings.Repeat("word ", 30) + "\n\n" + strings.Repeat("abcdefghij", 12) + "\n\n" + c.block + "\n\nThe end\n"
		screen := ansi.Strip(renderMarkdown(text, w, "notty"))
		var lines []string
		for _, l := range linesOf(screen) {
			if l = strings.TrimRight(l, " "); l != "" {
				lines = append(lines, l)
			}
		}
		if !strings.Contains(strings.Join(lines, "\n")+"\n", "\n  "+strings.Join(c.code, "\n  ")+"\n  The end\n") {
			t.Errorf("%s: want the lines %q before the end in\n%s", name, c.code, screen)
		}
		if !strings.Contains(screen, "\n  codeline0") {
			t.Errorf("%s: the text codeline0 is gone:\n%s", name, screen)
		}
		if !has(screen, strings.Repeat("abcdefghij", 12)) {
			t.Errorf("%s: a long word is not whole:\n%s", name, screen)
		}
		for _, l := range lines {
			if cells(l) > w && l != "  "+long {
				t.Errorf("%s: a line that is no code is wider than the window: %q", name, l)
			}
		}
	}
}

// The name of a code line stands in the text one time for each line. So a report must not be able to make it long. And
// no text may become the name in the Markdown step: "code**line**0" shows as codeline0.
func TestNameOfACodeLine(t *testing.T) {
	const block = "\n\n```\nthe chart\n```\n"
	for _, text := range []string{"", "codeline0", "codeline" + strings.Repeat("x", 3000)} {
		for _, raw := range []string{text + block, "```\n" + text + "\n```"} {
			if _, name, _ := takeCode(raw); len(name) != 8 || strings.Contains(raw, name) {
				t.Errorf("%.20q, %d bytes: got a name of %d bytes, %.40q", raw, len(raw), len(name), name)
			}
		}
	}
	screen := ansi.Strip(renderMarkdown("code**line**0"+block, 60, "dark"))
	if strings.Count(screen, "the chart") != 1 || !strings.Contains(screen, "codeline0") {
		t.Errorf("want the text and one time the chart:\n%s", screen)
	}
}

// The place to the right belongs to the open screen. It goes only as far as the lines do.
func TestSidewaysPlace(t *testing.T) {
	f := fixture(t, "pick-four")
	dir := newStore(t, t.TempDir())
	writeIndex(t, dir, addRun(t, dir, f, comparisonOf(typed(t, f)), "# Report\n\n```text\n"+strings.Repeat("0123456789", 9)+"END\n```\n"))
	moved := func(w int) Model {
		m := enter(enter(openStore(t, dir, w, 30)))
		for range 12 {
			m = press(m, tea.KeyMsg{Type: tea.KeyRight})
		}
		return m
	}
	for _, w := range []int{60, 80, 94, 95, 120} {
		if got, want := moved(40).resize(w, 30).View(), moved(w).View(); got != want {
			t.Errorf("from 40 to %d columns: got\n%s\nwant the end of the lines:\n%s", w, ansi.Strip(got), ansi.Strip(want))
		}
	}
	// The person comes back to the same column after a wide window, and a key begins at the column that is on the screen.
	press := func(m Model, times int, key tea.KeyType) Model {
		for range times {
			m = press(m, tea.KeyMsg{Type: key})
		}
		return m
	}
	first := func(w int) Model { return enter(enter(openStore(t, dir, w, 30))) }
	for _, wide := range []int{61, 80, 94, 140} {
		if got, want := press(first(60), 2, tea.KeyRight).resize(wide, 30).resize(60, 30).View(), press(first(60), 2, tea.KeyRight).View(); got != want {
			t.Errorf("60, %d and 60 columns: got\n%s\nwant the same columns:\n%s", wide, ansi.Strip(got), ansi.Strip(want))
		}
	}
	// A key that cannot move the lines on the screen does not change the column for a smaller window.
	for _, c := range []struct {
		wide int
		key  tea.KeyType
	}{{140, tea.KeyLeft}, {140, tea.KeyRight}, {94, tea.KeyRight}, {80, tea.KeyRight}} {
		if got, want := press(press(first(60), 2, tea.KeyRight).resize(c.wide, 30), 1, c.key).resize(60, 30).View(), press(first(60), 2, tea.KeyRight).View(); got != want {
			t.Errorf("a key at %d columns moves the report: got\n%s\nwant\n%s", c.wide, ansi.Strip(got), ansi.Strip(want))
		}
	}
	if got, want := press(moved(40).resize(80, 30), 1, tea.KeyLeft).View(), press(moved(80), 1, tea.KeyLeft).View(); got != want {
		t.Errorf("← after a new width: got\n%s\nwant\n%s", ansi.Strip(got), ansi.Strip(want))
	}
	// The comparison has no line that is wider than a window of 20 columns. So a place to the right that stays shows only in the model.
	if back, open := esc(moved(40)), typeText(moved(40), "c"); moved(40).aside == 0 || back.aside != 0 || open.aside != 0 {
		t.Errorf("the comparison has the place of the report: %d after esc, %d after c", back.aside, open.aside)
	}
	const small = 20
	if got, want := typeText(moved(small), "c").View(), enter(openStore(t, dir, small, 30)).View(); got != want {
		t.Errorf("the comparison does not begin at its first column:\n%s\nwant\n%s", ansi.Strip(got), ansi.Strip(want))
	}
	if got, want := esc(moved(small)).View(), enter(openStore(t, dir, small, 30)).View(); got != want {
		t.Errorf("esc: the comparison does not begin at its first column:\n%s\nwant\n%s", ansi.Strip(got), ansi.Strip(want))
	}
	if got, want := enter(esc(moved(40))).View(), enter(enter(openStore(t, dir, 40, 30))).View(); got != want {
		t.Errorf("the report opens in the middle of its lines:\n%s", ansi.Strip(got))
	}
}
