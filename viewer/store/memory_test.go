package store_test

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	tea "github.com/charmbracelet/bubbletea"

	"discern/viewer/store"
	"discern/viewer/ui"
)

// largeStore writes a store with 20 runs in which each file has this size. What the list and the
// filter need of a file is the same for each size: the rest is filled up behind it.
func largeStore(t *testing.T, size int) string {
	t.Helper()
	dir := t.TempDir()
	report := []byte("# Report about a kiwi\n" + strings.Repeat("Tested at home. ", 1_000_000/16+1))[:1_000_000]
	report = append(report, bytes.Repeat([]byte("x"), size-len(report))...)
	comparison := bytes.Repeat([]byte(" "), size) // the list needs only its checksum
	// Each run has the same two files, so they are written one time.
	same := t.TempDir()
	for ext, b := range map[string][]byte{".md": report, ".compare.json": comparison} {
		if err := os.WriteFile(filepath.Join(same, ext), b, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	sums := map[string]any{"report": fmt.Sprintf("%x", sha256.Sum256(report)), "compare": fmt.Sprintf("%x", sha256.Sum256(comparison))}
	var rows []map[string]any
	for i := range 20 {
		id := fmt.Sprintf("run-%02d", i)
		path := func(ext string) string { return filepath.Join(dir, "runs", id+ext) }
		store.WriteRun(t, dir, id, "pick-four", func(f map[string]any) {
			f["files"] = sums
			b, err := json.Marshal(f)
			if err != nil {
				t.Fatal(err)
			}
			f["facts"] = append(f["facts"].([]any), strings.Repeat("a", size-len(b)-3)) // a comma and two quotation marks
		})
		if st, err := os.Stat(path(".features.compare.json")); err != nil || st.Size() != int64(size) {
			t.Fatalf("precondition: the features file has %d bytes, want %d", st.Size(), size)
		}
		for _, ext := range []string{".md", ".compare.json"} {
			err := os.Remove(path(ext))
			if err == nil {
				err = os.Link(filepath.Join(same, ext), path(ext))
			}
			if err != nil {
				t.Fatal(err)
			}
		}
		rows = append(rows, map[string]any{"id": id, "timestamp": "t", "need": "n", "beneficiary_type": "self", "outcome": "RECOMMEND",
			"json": "runs/" + id + ".json", "md": "runs/" + id + ".md"})
	}
	b, err := json.Marshal(rows)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "index.json"), b, 0o600); err != nil {
		t.Fatal(err)
	}
	return dir
}

// The list stays open for the whole session. So it keeps of each run only what a row and the filter
// need, and the size of the files does not matter.
func TestLargeFilesDoNotAddUpInMemory(t *testing.T) {
	inUse := func() uint64 {
		runtime.GC()
		runtime.GC() // the first one can leave what a finalizer or a pool still held
		var m runtime.MemStats
		runtime.ReadMemStats(&m)
		return m.HeapAlloc
	}
	use := func(size int) (opened, filtered, back uint64) {
		dir := largeStore(t, size)
		before := inUse()
		es, err := store.Load(dir)
		if err != nil || len(es) != 20 || es[19].NotChecked != "" {
			t.Fatalf("precondition: want 20 checked runs, got %d, %v", len(es), err)
		}
		var m tea.Model = ui.New(dir, es)
		send := func(msg tea.Msg) { m, _ = m.Update(msg) }
		send(tea.WindowSizeMsg{Width: 100, Height: 30})
		opened = inUse() - before
		for _, r := range "/kiwi" {
			send(tea.KeyMsg{Type: tea.KeyRunes, Runes: []rune{r}})
		}
		filtered = inUse() - before
		if screen := m.View(); !strings.Contains(screen, "Runs that match \"kiwi\": 20 of 20.") {
			t.Fatalf("precondition: the filter must find each run:\n%s", screen)
		}
		// Three runs open, and the person goes back to the list each time.
		send(tea.KeyMsg{Type: tea.KeyEnter})
		for range 3 {
			for _, key := range []tea.KeyType{tea.KeyEnter, tea.KeyEsc, tea.KeyDown} {
				send(tea.KeyMsg{Type: key})
			}
		}
		back = inUse() - before
		runtime.KeepAlive(m)
		return opened, filtered, back
	}
	opened, filtered, back := use(1_000_000)
	openedLarge, filteredLarge, backLarge := use(7_999_999)
	for step, bytes := range map[string][2]uint64{"after opening": {opened, openedLarge}, "after filtering": {filtered, filteredLarge}, "after three runs were open": {back, backLarge}} {
		t.Logf("%s: %d bytes with small files, %d with large ones", step, bytes[0], bytes[1])
		if bytes[1] > bytes[0]+8_000_000 {
			t.Errorf("%s: the large files need %d bytes more, want 8,000,000 or less", step, bytes[1]-bytes[0])
		}
	}
}
