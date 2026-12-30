package ui

import (
	"fmt"
	"math/rand"
	"os"
	"path/filepath"
	"strings"
	"testing"

	tea "github.com/charmbracelet/bubbletea"
)

// kiwiStore writes a store with n runs. Each report holds the word kiwi, and each fourth one the word plum.
func kiwiStore(t *testing.T, n int) string {
	t.Helper()
	var runs []testRun
	for i := range n {
		text := "kiwi"
		if i%4 == 0 {
			text += " and plum"
		}
		runs = append(runs, testRun{id: fmt.Sprintf("run-%02d", i), need: fmt.Sprintf("need-%02d", i), product: "p", reason: "r", report: text, noComparison: true})
	}
	return writeStore(t, runs)
}

// seesSelected tests the text of the screen: the need of the selected run stands in it, and the window has a line
// for each line of it. If not, a terminal leaves the first lines out.
func seesSelected(t *testing.T, step string, m Model) {
	t.Helper()
	screen := m.View()
	if e, ok := m.selected(); ok != (len(m.filtered) > 0) || ok && !strings.Contains(screen, e.Need) {
		t.Errorf("%s: %q is selected and not on the screen:\n%s", step, e.Need, screen)
	}
	if lines := strings.Count(screen, "\n") + 1; lines > m.height {
		t.Errorf("%s: a window with %d lines has a screen with %d:\n%s", step, m.height, lines, screen)
	}
}

// staysSelected tests that the same run is selected as before, and that the person sees it.
func staysSelected(t *testing.T, step string, before, m Model) {
	t.Helper()
	was, _ := before.selected()
	if is, ok := m.selected(); !ok || is.ID != was.ID {
		t.Errorf("%s: %q was selected, and now %q is", step, was.ID, is.ID)
	}
	seesSelected(t, step, m)
}

var down = tea.KeyMsg{Type: tea.KeyDown}

const runs = 40

// A list with more runs than fit on the screen: the selected one is always one that the person sees. The rows are
// tested in several groups at the same time, each with a store of its own.
func TestSelectedRowIsOnTheScreen(t *testing.T) {
	const groups = 8
	for group := range groups {
		t.Run(fmt.Sprintf("group %d", group), func(t *testing.T) {
			t.Parallel()
			dir := kiwiStore(t, runs)
			for row := group; row < runs; row += groups {
				selectedRow(t, dir, row)
			}
		})
	}
	// The list stays where it was also if the selected run is not on its last line.
	inside := press(openStore(t, kiwiStore(t, runs), 80, 15), tea.KeyMsg{Type: tea.KeyEnd})
	for range 3 {
		inside = press(inside, tea.KeyMsg{Type: tea.KeyUp})
	}
	if back := esc(enter(inside)); back.View() != inside.View() {
		t.Errorf("the list has moved, from\n%s\nto\n%s", inside.View(), back.View())
	}
	// The list takes the lines that the window has.
	if screen := openStore(t, kiwiStore(t, runs), 80, runs+10).View(); strings.Count(screen, "need-") != runs {
		t.Errorf("a high window does not show each run:\n%s", screen)
	}
}

// selectedRow opens the run of one row, changes its files and its window, and tests which row is selected.
func selectedRow(t *testing.T, dir string, row int) {
	at := func(m Model, row int) Model {
		for range row {
			m = press(m, down)
		}
		return m
	}
	id := fmt.Sprintf("run-%02d", row)
	text := func(text string) { overwrite(t, dir, id+".md", text) }
	m := at(enter(typeText(openStore(t, dir, 80, 15), "/kiwi")), row)
	seesSelected(t, "precondition", m)

	same := esc(enter(m))
	staysSelected(t, id+" opens and nothing changes", m, same)
	if same.View() != m.View() {
		t.Errorf("%s: the list has moved, from\n%s\nto\n%s", id, m.View(), same.View())
	}

	text("mango") // the run leaves the filter, so the first row is selected
	left := esc(enter(m))
	if len(left.filtered) != runs-1 || left.table.Cursor() != 0 {
		t.Fatalf("%s: precondition: got row %d of %d", id, left.table.Cursor(), len(left.filtered))
	}
	seesSelected(t, id+" leaves the list", left)
	left = esc(enter(at(left, 20)))
	seesSelected(t, "a further run opens after "+id, left)

	if err := os.Remove(filepath.Join(dir, "runs", id+".md")); err != nil {
		t.Fatal(err)
	}
	m.entries[row].Category, m.filtered[row].Category = "kiwi", "kiwi" // it stays in the list, and a line about its report comes below the list
	gone := esc(enter(m))
	if !strings.Contains(gone.View(), "1 report could not be searched.") {
		t.Fatalf("%s: precondition: want a further line:\n%s", id, gone.View())
	}
	staysSelected(t, id+" has no report any more", m, gone)
	text("kiwi")

	// The list becomes shorter and longer while the person types, and the window changes its size.
	shorter := m
	for _, r := range "/ and plum" {
		shorter = press(shorter, runeKey(r))
		seesSelected(t, id+", the filter with "+string(r), shorter)
	}
	seesSelected(t, id+", back in the list", esc(shorter))
	seesSelected(t, id+", the whole list again", clearFilter(esc(shorter)))
	for _, height := range []int{7, 9, 12, 24, 60} {
		step := fmt.Sprintf("%s, a window with %d lines", id, height)
		staysSelected(t, step, m, m.resize(80, height))
		staysSelected(t, step+" and back", m, m.resize(80, height).resize(80, 15))
		staysSelected(t, step+" over the comparison", m, esc(enter(m).resize(80, height)))
		staysSelected(t, step+" over the report", m, esc(openReport(m).resize(80, height)))
	}
	note := m.WithProblems([]string{"Row 1.", "Row 2."})
	staysSelected(t, id+", with a note", m, note)
	staysSelected(t, id+", with a note that needs more lines", m, note.resize(40, 15))
	staysSelected(t, id+", without the note again", m, note.WithProblems(nil))
}

// The page with the rows that are left out has a shorter help line than the list. A list that a person comes back to has the
// height that the window has now.
func TestWayBackFromTheRowsLeftOut(t *testing.T) {
	dir := kiwiStore(t, 30)
	list := func(w, h int) Model {
		return press(openStore(t, dir, w, h).WithProblems([]string{"Row 2 is empty."}), tea.KeyMsg{Type: tea.KeyEnd})
	}
	for _, w := range []int{100, 80, 40} {
		for _, h := range [][2]int{{24, 12}, {12, 24}, {24, 23}, {12, 12}} {
			for _, key := range []tea.KeyMsg{{Type: tea.KeyEsc}, runeKey('q'), runeKey('p')} {
				for _, from := range []int{100, 40} {
					step := fmt.Sprintf("%s, from %d by %d to %d by %d", key, from, h[0], w, h[1])
					start := list(from, h[0])
					back := press(press(start, runeKey('p')).resize(w, h[1]), key)
					staysSelected(t, step, start, back)
					if want := list(from, h[0]).resize(w, h[1]); back.View() != want.View() {
						t.Errorf("%s: got\n%s\nwant\n%s", step, back.View(), want.View())
					}
				}
			}
		}
	}
}

// Many steps in a mixed order. The numbers are the same in each run of the test.
func TestSelectedRowStaysOnTheScreen(t *testing.T) {
	dir := kiwiStore(t, 40)
	keys := map[string]tea.KeyMsg{"up": {Type: tea.KeyUp}, "down": down, "page up": {Type: tea.KeyPgUp}, "page down": {Type: tea.KeyPgDown},
		"home": {Type: tea.KeyHome}, "end": {Type: tea.KeyEnd}, "half up": runeKey('u'), "half down": runeKey('d')}
	names := []string{"up", "down", "page up", "page down", "home", "end", "half up", "half down", "open", "plum", "all", "lower", "higher", "narrow", "lower while open", "note", "no note"}
	for round := range 40 {
		t.Run(fmt.Sprintf("round %d", round), func(t *testing.T) {
			t.Parallel()
			random := rand.New(rand.NewSource(int64(round)))
			m, steps := openStore(t, dir, 80, 15), ""
			for range 60 {
				name, before, moves := names[random.Intn(len(names))], m, false
				steps += name + ", "
				switch name {
				case "open":
					m = esc(enter(m))
				case "plum":
					m, moves = enter(typeText(clearFilter(m), "/plum")), true
				case "all":
					m, moves = clearFilter(m), true
				case "lower":
					m = m.resize(80, 9)
				case "higher":
					m = m.resize(80, 15)
				case "narrow":
					m = m.resize(40, 15)
				case "lower while open":
					m = esc(enter(m).resize(80, 9))
				case "note":
					m = m.WithProblems([]string{"Row 1.", "Row 2."})
				case "no note":
					m = m.WithProblems(nil)
				default:
					m, moves = press(m, keys[name]), true
				}
				if moves {
					before = m
				}
				if staysSelected(t, "after "+steps, before, m); t.Failed() {
					return
				}
			}
		})
	}
}
