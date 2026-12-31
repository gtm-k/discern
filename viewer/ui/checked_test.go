package ui

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"

	tea "github.com/charmbracelet/bubbletea"

	"discern/viewer/store"
)

const notMadeByThis = "This report was not made by the present Discern."

// check writes the features file of a run: the values of a fixture, with the id of the run and the
// checksums of the report and the comparison file that are in the store now.
func check(t *testing.T, dir, id, fixture string) {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("..", "..", "evals", "features", fixture+".json"))
	if err != nil {
		t.Fatal(err)
	}
	var f map[string]any
	if err := json.Unmarshal(b, &f); err != nil {
		t.Fatal(err)
	}
	files := map[string]any{"report": nil, "compare": nil}
	for field, ext := range map[string]string{"report": ".md", "compare": ".compare.json"} {
		b, err := os.ReadFile(filepath.Join(dir, "runs", id+ext))
		if err == nil {
			files[field] = fmt.Sprintf("%x", sha256.Sum256(b))
		} else if field == "report" || !os.IsNotExist(err) {
			t.Fatal(err)
		}
	}
	f["id"], f["files"] = id, files
	if b, err = json.Marshal(f); err != nil {
		t.Fatal(err)
	}
	overwrite(t, dir, id+".features.compare.json", string(b))
}

func overwrite(t *testing.T, dir, name, text string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, "runs", name), []byte(text), 0o600); err != nil {
		t.Fatal(err)
	}
}

func esc(m Model) Model { return press(m, tea.KeyMsg{Type: tea.KeyEsc}) }

// row gives the cells of the first row in the list without its date.
func row(m Model) []string { return m.table.Rows()[0][1:] }

var oldRun = testRun{id: "a", need: "! Old need", product: "Old Pick", reason: "r", report: "# The report\n\nA first text\n"}

// The index can be older than the files of a run. The list shows what the files say.
func TestListShowsTheFilesAndNotTheIndex(t *testing.T) {
	for fixture, want := range map[string][]string{
		"tie":            {"  Reading lamp for a desk", "Recommended with caveats", "", "0.66"},
		"smallest-table": {"* Fan for a small room", "Recommended", "Yarrow Breeze", "0.71"},
		"old-run":        {"? Speaker for a balcony", "Recommended with caveats", "Willow Tone 7", "0.79"},
	} {
		dir := writeStore(t, []testRun{oldRun})
		check(t, dir, "a", fixture)
		m := openStore(t, dir, 160, 30)
		if got := row(m); !reflect.DeepEqual(got, want) {
			t.Errorf("%s: got %q, want %q", fixture, got, want)
		}
		if screen := m.View(); !strings.Contains(screen, want[0]) || strings.Contains(screen, "Old") {
			t.Errorf("%s: the list shows the row of the index:\n%s", fixture, screen)
		}
	}
	// No features file: the values of the index row are no result that somebody checked.
	m := openStore(t, writeStore(t, []testRun{oldRun}), 160, 30)
	if got, want := row(m), []string{"! Old need", "not checked", "", ""}; !reflect.DeepEqual(got, want) {
		t.Errorf("not checked: got %q, want %q", got, want)
	}
	if screen := m.View(); strings.Contains(screen, "Old Pick") || strings.Contains(screen, "0.80") || strings.Contains(screen, "RECOMMEND") {
		t.Errorf("not checked: the list shows a result of the index:\n%s", screen)
	}
}

// The files of a run are made again while the list is open, and while its comparison is open.
func TestRunIsReadAgainWhenItOpens(t *testing.T) {
	again := func(t *testing.T, dir string) {
		b, err := os.ReadFile(filepath.Join(dir, "runs", "a.compare.json"))
		if err != nil {
			t.Fatal(err)
		}
		overwrite(t, dir, "a.compare.json", strings.ReplaceAll(string(b), "Birch Hush", "Birch Hush 2"))
		overwrite(t, dir, "a.md", "# The report\n\nA second text\n")
		check(t, dir, "a", "smallest-table")
	}
	want := []string{"* Fan for a small room", "Recommended", "Yarrow Breeze", "0.71"}
	for name, change := range map[string]func(t *testing.T, dir string, m Model) Model{
		"the list is open":       func(t *testing.T, dir string, m Model) Model { again(t, dir); return enter(m) },
		"the comparison is open": func(t *testing.T, dir string, m Model) Model { m = enter(m); again(t, dir); return m },
		"a filter is set": func(t *testing.T, dir string, m Model) Model {
			m = enter(typeText(m, "/lamp"))
			again(t, dir)
			return enter(m)
		},
	} {
		dir := writeStore(t, []testRun{oldRun, {id: "b", need: "another", product: "p", reason: "r", report: "b"}})
		check(t, dir, "a", "tie")
		list := openStore(t, dir, 160, 40).WithStyle("notty")
		m := enter(change(t, dir, list))
		screen := m.View()
		if !strings.Contains(screen, "A second text") || strings.Contains(screen, notMadeByThis) || !m.report.rich {
			t.Errorf("%s: want the new report in the rich form:\n%s", name, screen)
		}
		m = esc(m)
		if screen := content(m); !strings.Contains(screen, "Birch Hush 2") { // it stands below the chart
			t.Errorf("%s: want the new comparison:\n%s", name, screen)
		}
		m = esc(m)
		if name == "a filter is set" {
			// The run holds the word no more, so it is not in the list before the filter is empty.
			if screen := m.View(); len(m.filtered) != 0 || !strings.Contains(screen, "No run matches \"lamp\".") {
				t.Errorf("%s: want an empty list:\n%s", name, screen)
			}
			m = clearFilter(m)
		}
		if got := row(m); !reflect.DeepEqual(got, want) || m.filtered[0].NotChecked != "" || m.entries[0].Need != "Fan for a small room" {
			t.Errorf("%s: got the row %q, %q", name, got, m.filtered[0].NotChecked)
		}
		if other := m.entries[1]; other.ID != "b" || other.Need != "another" {
			t.Errorf("%s: another row has changed: %+v", name, other)
		}
		if got := list.entries[0].Need; got != "Reading lamp for a desk" {
			t.Errorf("%s: the model before the key has changed: %q", name, got)
		}
	}
}

// clearFilter deletes the words of the filter and goes back to the list.
func clearFilter(m Model) Model {
	m = typeText(m, "/")
	for m.filter.Value() != "" {
		m = press(m, tea.KeyMsg{Type: tea.KeyBackspace})
	}
	return enter(m)
}

// The search of the list uses the report that was read last, and it reads no file for that.
func TestSearchUsesTheReportThatWasRead(t *testing.T) {
	ids := func(m Model) string {
		var all []string
		for _, e := range m.filtered {
			all = append(all, e.ID)
		}
		return strings.Join(all, " ")
	}
	start := func(t *testing.T) (dir string, m Model, reads *int) {
		var runs []testRun
		for _, id := range []string{"a", "b", "c"} {
			runs = append(runs, testRun{id: id, need: "need " + id, product: "p", reason: "r", report: "# Report\n\nkiwi and melon\n"})
		}
		dir = writeStore(t, runs)
		m, reads = openStore(t, dir, 160, 40), new(int)
		m.reports.Read = func(dir, id, md string) (store.Report, error) { *reads++; return store.OpenReport(dir, id, md) }
		return dir, m, reads
	}
	change := func(t *testing.T, dir, id, text string) {
		overwrite(t, dir, id+".md", text)
		check(t, dir, id, "tie")
	}
	down := func(m Model) Model { return press(m, tea.KeyMsg{Type: tea.KeyDown}) }

	for name, open := range map[string]func(Model) Model{
		"the comparison": func(m Model) Model { return esc(enter(m)) },
		"the report":     func(m Model) Model { return esc(esc(enter(enter(m)))) },
	} {
		dir, m, reads := start(t)
		m = enter(typeText(m, "/kiwi"))
		if ids(m) != "a b c" || *reads != 3 {
			t.Fatalf("precondition: got %q after %d reports", ids(m), *reads)
		}
		change(t, dir, "b", "# Report\n\nmango and melon\n")
		m = open(down(m))
		if ids(m) != "a c" || len(m.table.Rows()) != 2 || !strings.Contains(m.View(), "Runs that match \"kiwi\": 2 of 3.") {
			t.Errorf("%s: the word that is gone still finds the run: %q\n%s", name, ids(m), m.View())
		}
		m = enter(typeText(clearFilter(m), "/mango"))
		if ids(m) != "b" {
			t.Errorf("%s: the new word finds %q", name, ids(m))
		}
		if m = enter(typeText(clearFilter(m), "/melon")); ids(m) != "a b c" {
			t.Errorf("%s: the word in all reports finds %q", name, ids(m))
		}
		// The list may be empty, and it comes back.
		m = enter(typeText(clearFilter(m), "/mango"))
		change(t, dir, "b", "# Report\n\nkiwi\n")
		m = open(m)
		if ids(m) != "" || !strings.Contains(m.View(), "No run matches \"mango\".") {
			t.Errorf("%s: want an empty list, got %q\n%s", name, ids(m), m.View())
		}
		if m = esc(enter(m)); m.state != listView {
			t.Errorf("%s: enter and esc in an empty list: state %v", name, m.state)
		}
		if m = clearFilter(m); ids(m) != "a b c" || m.table.Cursor() != 0 {
			t.Errorf("%s: the full list: got %q, row %d", name, ids(m), m.table.Cursor())
		}
		if *reads != 3 {
			t.Errorf("%s: the search has read %d reports, want 3", name, *reads)
		}
	}

	// The open run stays selected, and all other keys go on from there.
	dir, m, reads := start(t)
	m = down(down(enter(typeText(m, "/kiwi"))))
	change(t, dir, "c", "# Report\n\nkiwi again\n")
	m = esc(enter(m))
	if e, ok := m.selected(); !ok || e.ID != "c" || e.Need != "Reading lamp for a desk" || ids(m) != "a b c" {
		t.Errorf("want the run c selected, got %+v in %q", e.ID, ids(m))
	}
	// A report that is gone holds no word, and the list says that it was not searched.
	if err := os.Remove(filepath.Join(dir, "runs", "c.md")); err != nil {
		t.Fatal(err)
	}
	m = esc(enter(m))
	if ids(m) != "a b" || !strings.Contains(m.View(), "1 report could not be searched.") || *reads != 3 {
		t.Errorf("a report that is gone: got %q after %d reports\n%s", ids(m), *reads, m.View())
	}
	// Also the old words are gone when the filter tries it again.
	if m = enter(typeText(clearFilter(m), "/again")); ids(m) != "" || !strings.Contains(m.View(), "1 report could not be searched.") {
		t.Errorf("the words of a report that is gone: got %q\n%s", ids(m), m.View())
	}
	// It comes back when the run opens, with no further key in the filter.
	m.entries[2].Category = "kind c"
	m = enter(typeText(clearFilter(m), "/kind c"))
	if ids(m) != "c" || !strings.Contains(m.View(), "1 report could not be searched.") {
		t.Fatalf("precondition: got %q\n%s", ids(m), m.View())
	}
	change(t, dir, "c", "# Report\n\nplum\n")
	*reads = 0
	if m = esc(enter(m)); ids(m) != "c" || strings.Contains(m.View(), "could not be searched") {
		t.Errorf("a report that came back: got %q\n%s", ids(m), m.View())
	}
	if m = enter(typeText(clearFilter(m), "/plum")); ids(m) != "c" || *reads != 0 {
		t.Errorf("the words of a report that came back: got %q after %d reports", ids(m), *reads)
	}

	// The first search reads the newest report, also of a run that was open before.
	dir, m, _ = start(t)
	m = esc(enter(m))
	change(t, dir, "a", "# Report\n\nplum\n")
	if m = enter(typeText(m, "/plum")); ids(m) != "a" {
		t.Errorf("the first search after a run was open: got %q", ids(m))
	}
}

// A run that leaves the filter while it is open cannot stay selected. Then the first row is, and not
// the one that took its place, which nobody chose.
func TestFirstRowIsSelectedIfTheOpenRunLeaves(t *testing.T) {
	all := []string{"a", "b", "c", "d", "e"}
	for name, c := range map[string]struct {
		noComparison bool
		open         func(Model) Model
	}{
		"from the comparison":                         {false, func(m Model) Model { return esc(enter(m)) }},
		"from the report":                             {false, func(m Model) Model { return esc(esc(enter(enter(m)))) }},
		"from the report of a run with no comparison": {true, func(m Model) Model { return esc(esc(enter(enter(m)))) }},
	} {
		for at, id := range all {
			for text, want := range map[string]string{
				"plum":             strings.TrimSpace(strings.Replace(strings.Join(all, " ")+" ", id+" ", "", 1)),
				"KIWI and Mango":   strings.Join(all, " "), // the filter finds large letters too
				"a Kiwi\u200b too": strings.Join(all, " "),
			} {
				t.Run(fmt.Sprintf("%s, %s becomes %q", name, id, text), func(t *testing.T) {
					t.Parallel()
					var runs []testRun
					for _, id := range all {
						runs = append(runs, testRun{id: id, need: "n", product: "p", reason: "r", report: "kiwi", noComparison: c.noComparison})
					}
					dir := writeStore(t, runs)
					m := enter(typeText(openStore(t, dir, 160, 40), "/kiwi"))
					for range at {
						m = press(m, tea.KeyMsg{Type: tea.KeyDown})
					}
					overwrite(t, dir, id+".md", text)
					check(t, dir, id, "tie")
					m = c.open(m)
					var got []string
					for _, e := range m.filtered {
						got = append(got, e.ID)
					}
					selected := id
					if text == "plum" {
						selected = got[0]
					}
					if e, _ := m.selected(); m.state != listView || strings.Join(got, " ") != want || e.ID != selected {
						t.Errorf("%s, %s becomes %q: got the rows %q with %q selected, want %q with %q", name, id, text, got, e.ID, want, selected)
					}
				})
			}
		}
	}
}

// writeComparison writes a comparison with a pick and these rivals. The radar has the pick and the
// last rival, or the pick alone.
func writeComparison(t *testing.T, dir, id string, radar bool, rivals ...string) {
	t.Helper()
	item := func(product, status string) map[string]any {
		return map[string]any{"product": product, "maker": "", "status": status, "disqualified_reason": nil, "dealbreaker_rule": nil, "durable_unresolved": false,
			"scores": map[string]any{"fundamentals": 0.5, "consensus_raw": 1, "consensus_norm": 1, "evidence": 0.5, "clean": 1}}
	}
	items, series := []any{item("The Pick", "pick")}, []string{"The Pick"}
	for _, rival := range rivals {
		items = append(items, item(rival, "eligible"))
	}
	if radar {
		series = append(series, rivals[len(rivals)-1])
	}
	b, err := json.Marshal(map[string]any{"id": id, "need": "n", "axes": []string{"fundamentals", "consensus", "evidence", "clean"}, "dealbreaker_rules": []string{},
		"counts": map[string]int{"considered": len(items), "eligible": len(items), "removed": 0}, "radar_default": map[string]any{"series": series}, "items": items})
	if err != nil {
		t.Fatal(err)
	}
	overwrite(t, dir, id+".compare.json", string(b))
}

// The radar is on while the comparison file becomes a new one. Then the person goes to the report,
// which reads the run again, and back.
func TestRadarFollowsTheNewComparison(t *testing.T) {
	dir := writeStore(t, []testRun{oldRun})
	again := func(m Model, radar bool, rivals ...string) Model {
		writeComparison(t, dir, "a", radar, rivals...)
		check(t, dir, "a", "tie")
		return esc(enter(m))
	}
	writeComparison(t, dir, "a", true, "Rival One", "Rival Two", "Rival Three")
	check(t, dir, "a", "tie")
	tab := tea.KeyMsg{Type: tea.KeyTab}
	m := press(typeText(enter(openStore(t, dir, 160, 60).WithStyle("notty")), "r"), tab)
	shows := func(step string, m Model, rival string) {
		t.Helper()
		if screen := m.View(); !m.radarOn || !strings.Contains(screen, "◇ "+rival+"\n") && !strings.Contains(screen, "◇ "+rival+" ") || m.rivalIdx >= len(eligibleRivals(m.comparison)) {
			t.Errorf("%s: want the radar with %s, got radar = %v, rival %d\n%s", step, rival, m.radarOn, m.rivalIdx, screen)
		}
	}
	shows("precondition: the one behind the last rival", m, "Rival One")
	m = again(m, true, "Rival Zero", "Rival One", "Rival Two")
	shows("the chosen rival has another place", m, "Rival One")
	m = again(m, true, "Rival Five", "Rival Four", "Rival Three")
	shows("the chosen rival is gone", m, "Rival Three")
	m = press(m, tab)
	shows("the next rival", m, "Rival Five")

	// A run that opens again begins with the table and the rival of the file.
	m = enter(esc(typeText(m, "2")))
	if screen := m.View(); m.radarOn || m.sortCol != 0 || !strings.Contains(screen, "r radar") {
		t.Errorf("opened again: got radar = %v, order %d\n%s", m.radarOn, m.sortCol, screen)
	}
	m = typeText(m, "r")
	shows("the radar of a run that opens again", m, "Rival Three")

	m = again(m, false, "Rival Eight")
	if screen := m.View(); m.radarOn || m.rivalIdx != 0 || strings.Contains(screen, "r radar") || !strings.Contains(content(m), "Rival Eight") || strings.Contains(screen, "Rival Three") {
		t.Errorf("no radar: got radar = %v, rival %d\n%s", m.radarOn, m.rivalIdx, screen)
	}
	m = again(m, true, "Rival Six")
	if screen := content(m); m.radarOn || !strings.Contains(screen, "Rival Six") {
		t.Errorf("the radar must not come back by itself:\n%s", screen)
	}

	// No comparison any more: the run says that the file is missing.
	m = typeText(m, "r")
	if err := os.Remove(filepath.Join(dir, "runs", "a.compare.json")); err != nil {
		t.Fatal(err)
	}
	m = enter(m)
	if m.radarOn || m.rivalIdx != 0 || m.comparison != nil {
		t.Errorf("no comparison: got radar = %v, rival %d, %+v", m.radarOn, m.rivalIdx, m.comparison)
	}
	for name, m := range map[string]Model{"the list": esc(esc(m)), "the way back": esc(m), "opened again": enter(esc(esc(m))), "the key c in the report": typeText(m, "c")} {
		if screen := m.View(); strings.Contains(screen, "Rival") || strings.Contains(screen, "◇") {
			t.Errorf("%s shows the old comparison:\n%s", name, screen)
		} else if name != "the list" && !strings.Contains(content(m), "Could not read comparison \"runs/a.compare.json\": ") {
			t.Errorf("%s does not say that the file is missing:\n%s", name, screen)
		}
	}
}

// The list keeps the sign of a fault that this session has seen.
func TestRowKeepsTheSignOfAKnownFault(t *testing.T) {
	quiet := oldRun
	quiet.need = "Old need"
	dir := writeStore(t, []testRun{quiet})
	check(t, dir, "a", "recalled-pick")
	m := openStore(t, dir, 160, 40)
	if got := row(m)[0]; !strings.HasPrefix(got, "! ") {
		t.Fatalf("precondition: got %q", got)
	}
	overwrite(t, dir, "a.features.compare.json", "{}")
	m = esc(enter(m))
	if got, want := row(m), []string{"! Old need", "not checked", "", ""}; !reflect.DeepEqual(got, want) {
		t.Errorf("got %q, want %q", got, want)
	}
	if want := "runs/a.features.compare.json breaks a rule. format: is missing."; m.entries[0].Cause != want || m.filtered[0].Cause != want {
		t.Errorf("got the causes %q and %q", m.entries[0].Cause, m.filtered[0].Cause)
	}
}

// No other run takes a value of the run that opens.
func TestOnlyTheRunThatOpensChanges(t *testing.T) {
	dir := writeStore(t, []testRun{oldRun, {id: "b", need: "another", product: "p", reason: "r", report: "b"}, {id: "c", need: "third", product: "q", reason: "r", report: "c"}})
	check(t, dir, "a", "tie")
	m := openStore(t, dir, 160, 40)
	entries, lines := slices.Clone(m.entries), slices.Clone(m.table.Rows())
	check(t, dir, "b", "smallest-table") // after the list was read
	m = esc(enter(press(m, tea.KeyMsg{Type: tea.KeyDown})))
	if m.entries[1].Need != "Fan for a small room" || m.table.Rows()[1][1] != "* Fan for a small room" {
		t.Fatalf("precondition: the opened run must have its new values, got %+v", m.entries[1])
	}
	for _, i := range []int{0, 2} {
		if !reflect.DeepEqual(m.entries[i], entries[i]) || !reflect.DeepEqual(m.filtered[i], entries[i]) || !reflect.DeepEqual(m.table.Rows()[i], lines[i]) {
			t.Errorf("row %d has changed from %q to %q", i, lines[i], m.table.Rows()[i])
		}
	}
}

// A person can change index.json so that two rows have one id. The list has one row for the run, and it keeps the
// sign of a known fault from the other one until the files say more.
func TestTwoRowsWithOneID(t *testing.T) {
	first, last := oldRun, testRun{id: "b", need: "Lamp", product: "p", reason: "r", report: "b"}
	first.need = "First need"
	dir := writeStore(t, []testRun{first, oldRun, last})
	es, err := store.Load(dir)
	var left *store.RowsError
	if !errors.As(err, &left) || len(left.Rows) != 1 {
		t.Fatalf("precondition: want one message about a row, got %v", err)
	}
	m := New(dir, es).WithProblems(left.Rows).resize(160, 40)
	shows := func(step string, m Model, want ...string) {
		t.Helper()
		if len(m.table.Rows()) != 2 || !reflect.DeepEqual(row(m), want) {
			t.Errorf("%s: got %q, want two rows, first %q", step, m.table.Rows(), want)
		}
	}
	shows("the list", m, "! First need", "not checked", "", "")
	shows("opened", esc(enter(m)), "! First need", "not checked", "", "")
	check(t, dir, "a", "smallest-table") // after the list was read
	m = esc(enter(m))
	shows("made again", m, "* Fan for a small room", "Recommended", "Yarrow Breeze", "0.71")
	if err := os.Remove(filepath.Join(dir, "runs", "a.features.compare.json")); err != nil {
		t.Fatal(err)
	}
	shows("the file is gone", esc(enter(m)), "! First need", "not checked", "", "")
}

// The text of the field format decides what a person reads about a file. The comparison and the report each
// read the file again, so both must come to one answer, also if the file has a further fault.
func TestBothScreensNameOneFormat(t *testing.T) {
	good := func(dir string) string {
		b, err := os.ReadFile(filepath.Join(dir, "runs", "a.features.compare.json"))
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
	dir := writeStore(t, []testRun{oldRun})
	check(t, dir, "a", "tie")
	file := good(dir)
	if !strings.Contains(file, `"format":1,`) {
		t.Fatalf("precondition: got %.99s", file)
	}
	m := openStore(t, dir, 160, 40)
	var seen []store.Run
	read := m.open
	m.open = func(dir string, e store.Entry) store.Run {
		run := read(dir, e)
		seen = append(seen, run)
		return run
	}
	for value, want := range map[string]string{
		"1": "", "2": store.NewerFormat, "17": store.NewerFormat, "9007199254740993": store.NewerFormat,
		"0": store.NoFit, "-0": store.NoFit, "2.0": store.NoFit, "2e0": store.NoFit, "1e400": store.NoFit, "2.5": store.NoFit, `"2"`: store.NoFit, "null": store.NoFit,
	} {
		for _, fault := range []string{"", `"n":1e400,`, `"id":7,`, `"need":"\ud800",`} {
			want := want
			if want == "" && fault != "" {
				want = store.NoFit
			}
			overwrite(t, dir, "a.features.compare.json", strings.Replace(file, `"format":1,`, `"format":`+value+","+fault, 1))
			seen = nil
			enter(enter(m))
			if len(seen) != 2 {
				t.Fatalf("precondition: the run was read %d times", len(seen))
			}
			for i, screen := range []string{"comparison", "report"} {
				if e := seen[i].Entry; e.NotChecked != want || e.Cause != seen[0].Entry.Cause {
					t.Errorf("format %s with %q, %s: got %q, %q, want %q", value, fault, screen, e.NotChecked, e.Cause, want)
				}
			}
		}
	}
}

// The largest index can have a need of many millions of letters. The table does not keep a second copy of it
// with the sign.
func TestListKeepsALongNeedOnce(t *testing.T) {
	long := strings.Repeat("é", 4_000_000)
	es := []store.Entry{{ID: "a", Need: long, Sign: "!"}, {ID: "b", Need: strings.Repeat("é", 1000)}}
	got := rows(es)
	if cell := got[0][1]; len(cell) > 3000 || !strings.HasPrefix(cell, "! ééé") || !strings.HasSuffix(cell, "é…") {
		t.Errorf("got a cell with %d bytes", len(cell))
	}
	if got[1][1] != "  "+es[1].Need { // the place of the sign stays empty
		t.Error("a text of 1,000 letters has changed")
	}
}

// The comparison of the first reading goes away if the second reading, for the report, has none.
func TestOldComparisonGoesAway(t *testing.T) {
	file := func(dir string) string { return filepath.Join(dir, "runs", "a.compare.json") }
	for name, c := range map[string]struct {
		change func(dir string)
		why    string
	}{
		"the file is damaged": {func(dir string) { overwrite(t, dir, "a.compare.json", "{}") }, "The comparison of this run cannot be shown:"},
		"the file is gone": {func(dir string) {
			if err := os.Remove(file(dir)); err != nil {
				t.Fatal(err)
			}
		}, "Could not read comparison \"runs/a.compare.json\": "},
		"the file is too large": {func(dir string) {
			if err := os.Truncate(file(dir), 8_000_001); err != nil {
				t.Fatal(err)
			}
		}, "Could not read comparison \"runs/a.compare.json\": it is larger than 8,000,000 bytes"},
		"the run has none now": {func(dir string) {
			old, err := os.ReadFile(file(dir))
			if err != nil {
				t.Fatal(err)
			}
			if err := os.Remove(file(dir)); err != nil {
				t.Fatal(err)
			}
			check(t, dir, "a", "untested-record") // with no comparison file the field is null
			overwrite(t, dir, "a.compare.json", string(old))
		}, "This run has no comparison."},
	} {
		dir := writeStore(t, []testRun{oldRun})
		check(t, dir, "a", "tie")
		m := enter(openStore(t, dir, 160, 40))
		if m.comparison == nil {
			t.Fatalf("%s: precondition: %s", name, m.compareErr)
		}
		c.change(dir)
		m = enter(m)
		if m.comparison != nil || !strings.Contains(m.compareErr.String(), c.why) {
			t.Errorf("%s: want no comparison and %q, got %+v and %q", name, c.why, m.comparison, m.compareErr)
		}
		if m = esc(m); m.state != compareView || !strings.Contains(content(m), c.why) || strings.Contains(content(m), "Birch Hush") {
			t.Errorf("%s: esc must go to the comparison screen, with %q:\n%s", name, c.why, content(m))
		}
		if m = esc(m); m.state != listView {
			t.Errorf("%s: esc must go to the list then:\n%s", name, m.View())
		}
	}
}

// If the files stop to fit, the open list learns that too.
func TestRowLosesItsResultWhenTheRunOpens(t *testing.T) {
	dir := writeStore(t, []testRun{oldRun})
	check(t, dir, "a", "tie")
	m := openStore(t, dir, 160, 40)
	overwrite(t, dir, "a.compare.json", "{}")
	m = esc(enter(m))
	if got, want := row(m), []string{"! Old need", "not checked", "", ""}; !reflect.DeepEqual(got, want) {
		t.Errorf("got %q, want %q", got, want)
	}
}

// The rich form is only for a report that stands in the features file by its checksum, and only if
// the whole run fits.
func TestReportFormFollowsTheChecksum(t *testing.T) {
	for name, c := range map[string]struct {
		change func(dir string)
		rich   bool
	}{
		"nothing changed":        {func(string) {}, true},
		"one letter changed":     {func(dir string) { overwrite(t, dir, "a.md", strings.Replace(oldRun.report, "first", "First", 1)) }, false},
		"the comparison changed": {func(dir string) { overwrite(t, dir, "a.compare.json", "{}") }, false},
		"no features file": {func(dir string) {
			if err := os.Remove(filepath.Join(dir, "runs", "a.features.compare.json")); err != nil {
				t.Fatal(err)
			}
		}, false},
	} {
		dir := writeStore(t, []testRun{oldRun})
		check(t, dir, "a", "tie")
		c.change(dir)
		m := openReport(openStore(t, dir, 160, 40).WithStyle("notty"))
		screen := m.View()
		if m.report.rich != c.rich || strings.Contains(screen, notMadeByThis) == c.rich || !strings.Contains(strings.ToLower(screen), "a first text") {
			t.Errorf("%s: want rich = %v, got\n%s", name, c.rich, screen)
		}
	}
	// The decision looks at the checksum of the text that shows, also if the row says "checked".
	f := &store.Features{Files: store.RunFiles{Report: "aa"}}
	for sum, want := range map[string]bool{"aa": true, "ab": false, "": false} {
		if got := unchangedReport(store.Run{Entry: store.Entry{Checked: true}, Features: f, Report: store.Report{SHA256: sum}}); got != want {
			t.Errorf("checksum %q: got %v", sum, got)
		}
	}
	if unchangedReport(store.Run{}) {
		t.Error("a run that is not checked has no checksum for its report")
	}
}

// The Markdown step needs minutes for a word of many thousand letters. A report with a very long word shows as plain
// text, with each letter of it, and the first line says why. A code block never goes through the Markdown step.
func TestVeryLongWordShowsAsPlainText(t *testing.T) {
	const why = "This report is shown as plain text, because it has a very long word."
	letters := func(letter string, n int) string { return strings.Repeat(letter, n) }
	for name, c := range map[string]struct {
		text  string
		plain bool
	}{
		"2,000 letters":             {letters("a", 2000), false},
		"2,001 letters":             {letters("a", 2001), true},
		"2,000 Chinese letters":     {letters("静", 2000), false},
		"2,001 Chinese letters":     {"One " + letters("静", 2001) + " two", true},
		"an address":                {"https://shop.example/" + letters("a1/", 700), true},
		"two words":                 {letters("a", 2000) + " " + letters("b", 2000), false},
		"two lines":                 {letters("a", 2000) + "\n" + letters("b", 2000), false},
		"2,001 letters in the code": {"```\n" + letters("a", 2001) + "\n```", false},
		"codelinexx... in the code": {"```\ncodeline" + letters("x", 2001) + "\n```", false},
		"tags that show nothing":    {letters("aaaa<b >", 501), true},
		"notes that show nothing":   {letters("aaaa<!-- a b -->", 501), true},
		"signs for bold text":       {letters("**a**b", 1001), true},
		"tags between short words":  {letters("aaaa<b > ", 501), false},
		"a chart before the word":   {"```text\nAlder Quiet 5  ████████│████  5 great\nBirch Hush     ████░░░░│░░░░  2 weak\n```\n\n" + letters("a", 2001), true},
	} {
		report := "# The report\n\n" + c.text + "\n\n**The end**\n"
		dir := writeStore(t, []testRun{{id: "a", need: "n", product: "p", reason: "r", report: report}})
		check(t, dir, "a", "tie")
		for _, w := range bothWidths {
			m := openReport(openStore(t, dir, w, 40).WithStyle("notty"))
			if !m.report.rich {
				t.Fatalf("%s: precondition: the report must fit its run", name)
			}
			got := m.reportContent()
			if plain := got == wrapText(why+"\n\n"+report, w); plain != c.plain || strings.Contains(squeezed(got), squeezed(why)) != c.plain {
				t.Errorf("%s, %d columns: plain = %v, want %v:\n%.300s", name, w, plain, c.plain, got)
			}
		}
	}
}

// With no features file that counts, a comparison opens only if the row names it. A file that only its
// name connects with the run is not shown.
func TestComparisonOfARunThatIsNotCheckedNeedsTheRow(t *testing.T) {
	dir := writeStore(t, []testRun{oldRun})
	m := openStore(t, dir, 160, 40)
	if named := enter(m); named.comparison == nil || named.entries[0].Checked {
		t.Fatalf("precondition: want the comparison of a run that is not checked, got %q", named.compareErr)
	}
	m.entries[0].Compare = nil
	m = enter(m)
	const none = "This run has no comparison."
	if screen := m.View(); m.comparison != nil || !strings.Contains(screen, none) || strings.Contains(screen, "Old Pick") {
		t.Errorf("want %q, got\n%s", none, screen)
	}
}

// The features file says if a run has a comparison, not the row and not the folder.
func TestComparisonComesFromTheFeaturesFile(t *testing.T) {
	dir := writeStore(t, []testRun{oldRun})
	check(t, dir, "a", "untested-record")
	if m := enter(openStore(t, dir, 160, 40)); m.comparison == nil {
		t.Errorf("a checksum that fits: got %q", m.compareErr)
	}
	m := openStore(t, dir, 160, 40)
	m.entries[0].Compare = nil // a row that does not name the file
	if m = enter(m); m.comparison == nil {
		t.Errorf("a row with no field compare: got %q", m.compareErr)
	}

	bare := oldRun
	bare.noComparison = true
	dir = writeStore(t, []testRun{bare})
	check(t, dir, "a", "untested-record") // with no comparison file the field is null
	overwrite(t, dir, "a.compare.json", "{}")
	m = enter(openStore(t, dir, 160, 40))
	if m.comparison != nil || !strings.Contains(m.compareErr.String(), "This run has no comparison.") || !m.entries[0].Checked {
		t.Errorf("null: got %+v, %q", m.comparison, m.compareErr)
	}
	// The features file is right in itself, so its null counts also if the report does not fit.
	dir = writeStore(t, []testRun{oldRun})
	old, err := os.ReadFile(filepath.Join(dir, "runs", "a.compare.json"))
	if err == nil {
		err = os.Remove(filepath.Join(dir, "runs", "a.compare.json"))
	}
	if err != nil {
		t.Fatal(err)
	}
	check(t, dir, "a", "untested-record")
	overwrite(t, dir, "a.compare.json", string(old))
	overwrite(t, dir, "a.md", "# The report\n\nA First text\n")
	m = enter(openStore(t, dir, 160, 40))
	if screen := m.View(); m.entries[0].NotChecked != store.NoFit || m.comparison != nil || strings.Contains(screen, "Old Pick") || !strings.Contains(screen, "This run has no comparison.") {
		t.Errorf("null, and another report: got %q and\n%s", m.entries[0].NotChecked, screen)
	}
}
