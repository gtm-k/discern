package ui

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/x/ansi"

	"discern/viewer/store"
)

// testRun is one run of a store that a test writes.
type testRun struct {
	id, need, product, reason, report string
	noComparison                      bool // the index still names it, but the file is not there
}

// writeStore writes a store with an index, a comparison and a report for each run.
func writeStore(t *testing.T, runs []testRun) string {
	t.Helper()
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "runs"), 0o755); err != nil {
		t.Fatal(err)
	}
	put := func(name string, v any) {
		b, err := json.Marshal(v)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, name), b, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	index := []map[string]any{}
	for _, r := range runs {
		base := "runs/" + r.id
		index = append(index, map[string]any{
			"id": r.id, "timestamp": "2026-12-01T10:00:00.000Z", "need": r.need,
			"category_taxonomy": "test", "beneficiary_type": "self", "outcome": "RECOMMEND",
			"reason_code": "NONE", "pick": r.product, "confidence_overall": 0.8,
			"json": base + ".json", "md": base + ".md", "compare": base + ".compare.json",
		})
		if err := os.WriteFile(filepath.Join(dir, base+".md"), []byte(r.report), 0o600); err != nil {
			t.Fatal(err)
		}
		if r.noComparison {
			continue
		}
		scores := map[string]any{"fundamentals": 0.5, "consensus_raw": 1, "consensus_norm": 1, "evidence": 0.5, "clean": 1}
		put(base+".compare.json", map[string]any{
			"id": r.id, "need": r.need,
			"axes":              []string{"fundamentals", "consensus", "evidence", "clean"},
			"dealbreaker_rules": []string{r.reason},
			"counts":            map[string]int{"considered": 3, "eligible": 2, "removed": 1},
			"radar_default":     map[string]any{"series": []string{r.product, "Birch Hush"}},
			"items": []map[string]any{
				{"product": r.product, "maker": r.need, "status": "pick", "disqualified_reason": nil,
					"dealbreaker_rule": nil, "durable_unresolved": false, "scores": scores},
				{"product": "Birch Hush", "maker": "Birch", "status": "runner_up", "disqualified_reason": nil,
					"dealbreaker_rule": nil, "durable_unresolved": false, "scores": scores},
				{"product": "Cedar Max", "maker": "Cedar", "status": "disqualified", "disqualified_reason": r.reason,
					"dealbreaker_rule": r.reason, "durable_unresolved": false,
					"scores": map[string]any{"fundamentals": nil, "consensus_raw": 0, "consensus_norm": nil, "evidence": 0.1, "clean": nil}},
			},
		})
	}
	put("index.json", index)
	return dir
}

// openStore loads a store and gives the model a window size.
func openStore(t *testing.T, dir string, w, h int) Model {
	t.Helper()
	es, err := store.Load(dir)
	if err != nil {
		t.Fatal(err)
	}
	return New(dir, es).resize(w, h)
}

// press sends one key and returns the model after it.
func press(m Model, k tea.KeyMsg) Model {
	nm, _ := m.Update(k)
	return nm.(Model)
}

func enter(m Model) Model { return press(m, tea.KeyMsg{Type: tea.KeyEnter}) }

// openReport goes from the list to the report of the selected run.
func openReport(m Model) Model { return enter(enter(m)) }

// typeText types each letter as one key.
func typeText(m Model, s string) Model {
	for _, r := range s {
		m = press(m, runeKey(r))
	}
	return m
}

func cells(s string) int { return ansi.StringWidth(s) }
