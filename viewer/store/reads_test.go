package store_test

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	tea "github.com/charmbracelet/bubbletea"

	"discern/viewer/store"
	"discern/viewer/ui"
)

// The viewer must stay fast with many runs. The list needs the index and three files of each run,
// because the first one holds the SHA-256 of the other two. The first key of the filter needs the
// reports, and each later key needs no file. A run that opens needs its three files again.
func TestFileReadsOfTheViewer(t *testing.T) {
	const n = 500
	dir := t.TempDir()
	var rows []map[string]any
	list, reports := map[string]int{"index.json": 1}, map[string]int{}
	for i := range n {
		id := fmt.Sprintf("run-%03d", i)
		store.WriteRun(t, dir, id, "smallest-table", nil)
		rows = append(rows, map[string]any{"id": id, "timestamp": "t", "need": "n", "beneficiary_type": "self", "outcome": "RECOMMEND",
			"json": "runs/" + id + ".json", "md": "runs/" + id + ".md", "compare": "runs/" + id + ".compare.json"})
		for _, ext := range []string{".md", ".compare.json", ".features.compare.json"} {
			list[id+ext] = 1
		}
		reports[id+".md"] = 1
	}
	b, err := json.Marshal(rows)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "index.json"), b, 0o600); err != nil {
		t.Fatal(err)
	}

	reads := store.RecordReads(t)
	// want compares the files that were read since the last call, each with its number.
	want := func(step string, files map[string]int) {
		t.Helper()
		got := map[string]int{}
		for _, name := range *reads {
			got[name]++
		}
		*reads = nil
		for name := range got {
			if got[name] != files[name] {
				t.Errorf("%s: %s is read %d times, want %d", step, name, got[name], files[name])
			}
		}
		if len(got) != len(files) {
			t.Errorf("%s: %d files are read, want %d", step, len(got), len(files))
		}
	}

	es, err := store.Load(dir)
	if err != nil || len(es) != n || !es[n-1].Checked {
		t.Fatalf("precondition: want %d checked runs, got %d, %v", n, len(es), err)
	}
	var m tea.Model = ui.New(dir, es)
	send := func(msg tea.Msg) { m, _ = m.Update(msg); m.View() }
	send(tea.WindowSizeMsg{Width: 100, Height: 30})
	want("to open the list", list)

	key := func(r rune) { send(tea.KeyMsg{Type: tea.KeyRunes, Runes: []rune{r}}) }
	key('/')
	want("the key /", nil)
	key('r')
	want("the first key in the filter", reports)
	for _, r := range "eport" {
		key(r)
		want("the later key "+string(r), nil)
	}
	const found = "Runs that match \"report\": 500 of 500."
	if screen := m.View(); !strings.Contains(screen, found) {
		t.Errorf("the filter did not search the reports:\n%s", screen)
	}

	enter, esc := tea.KeyMsg{Type: tea.KeyEnter}, tea.KeyMsg{Type: tea.KeyEsc}
	send(enter)
	want("back to the list", nil)
	run := map[string]int{"run-000.md": 1, "run-000.compare.json": 1, "run-000.features.compare.json": 1}
	send(enter)
	want("to open a run", run)
	send(enter)
	want("to open its report", run)
	send(esc)
	want("back to the comparison", nil)
	send(esc)
	want("back to the list from the run", nil)
	if screen := m.View(); !strings.Contains(screen, found) {
		t.Errorf("the filter did not stay:\n%s", screen)
	}
	key('/')
	key('s')
	want("a key after the run was open", nil)
}
