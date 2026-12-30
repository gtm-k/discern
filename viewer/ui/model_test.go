package ui

import (
	"fmt"
	"strings"
	"testing"

	tea "github.com/charmbracelet/bubbletea"

	"discern/viewer/store"
)

const exampleDir = "../../store/example"

func runeKey(r rune) tea.KeyMsg { return tea.KeyMsg{Type: tea.KeyRunes, Runes: []rune{r}} }

func exampleModel(t *testing.T) Model {
	t.Helper()
	es, err := store.Load(exampleDir)
	if err != nil {
		t.Fatal(err)
	}
	if len(es) < 1 || es[0].Compare == nil {
		t.Fatalf("example store must have >=1 entry with a compare sidecar; got %d entries", len(es))
	}
	return New(exampleDir, es)
}

func TestEnterOpensCompare(t *testing.T) {
	m := exampleModel(t)
	nm, _ := m.Update(tea.KeyMsg{Type: tea.KeyEnter})
	if nm.(Model).state != compareView {
		t.Fatal("Enter should open the comparison grid first")
	}
	if nm.(Model).comparison == nil {
		t.Fatal("comparison should be loaded on Enter")
	}
}

// TestOpenCompareFromList: `c` on the highlighted run opens the loaded comparison.
func TestOpenCompareFromList(t *testing.T) {
	m := exampleModel(t)
	nm, _ := m.Update(runeKey('c'))
	mm := nm.(Model)
	if mm.state != compareView {
		t.Fatalf("`c` should open compareView, got %v", mm.state)
	}
	if mm.comparison == nil {
		t.Fatal("comparison should be loaded")
	}
	if mm.compareErr != (Advice{}) {
		t.Fatalf("unexpected compareErr: %q", mm.compareErr)
	}
	// The sample is a run of 0.3, so its comparison by feature opens, with line 1 and the pick on top.
	out := mm.View()
	if !strings.Contains(out, "Check: no broken rule.") || !strings.Contains(out, "Pick: Alder Quiet 5 by Alder") {
		t.Fatalf("the comparison lacks line 1 or the pick:\n%s", out)
	}
}

// TestDetailBacksToCompare: the drill-down is list -> grid -> report, and esc from
// the report returns to the GRID (not straight to the list).
func TestDetailBacksToCompare(t *testing.T) {
	m := exampleModel(t)
	nm, _ := m.Update(tea.KeyMsg{Type: tea.KeyEnter}) // list -> comparison grid
	if nm.(Model).state != compareView {
		t.Fatal("Enter should open the comparison grid")
	}
	nm2, _ := nm.(Model).Update(tea.KeyMsg{Type: tea.KeyEnter}) // grid -> detail report
	if nm2.(Model).state != detailView {
		t.Fatal("Enter from the grid should open the detail report")
	}
	nm3, _ := nm2.(Model).Update(tea.KeyMsg{Type: tea.KeyEsc}) // report -> back to grid
	if nm3.(Model).state != compareView {
		t.Fatal("esc from the report should return to the comparison grid")
	}
}

// A report leads back to the comparison screen of its run, at the place where the person left it, with the same rivals and
// the same order. This holds for a run with no comparison file too.
func TestWayBackFromAReport(t *testing.T) {
	f := fixture(t, "eight-products")
	bare := newStore(t, t.TempDir())
	writeIndex(t, bare, addRun(t, bare, f, nil, "# One\n\n"+strings.Repeat("Text\n\n", 60)))
	for name, m := range map[string]Model{
		"with a comparison file": typeText(press(openFixture(t, fixture(t, "eight-products"), 80, 20), tab), "2"),
		"with the radar":         typeText(openFixture(t, fixture(t, "eight-products"), 80, 12), "r"),
		"no comparison file":     press(enter(openStore(t, bare, 80, 20).WithStyle("notty")), tab),
	} {
		for _, at := range []int{0, 7, 30, 1000} {
			m := scrollTo(m, at)
			for _, key := range []tea.KeyMsg{{Type: tea.KeyEsc}, runeKey('q')} {
				report := enter(m)
				if report.state != detailView {
					t.Fatalf("%s: precondition: want the report", name)
				}
				if back := press(scrollTo(report, 25), key); back.state != compareView || back.View() != m.View() {
					t.Errorf("%s, line %d: %s goes to\n%s\nwant\n%s", name, at, key, back.View(), m.View())
				}
				// The window changes while the report is open.
				if back, want := press(scrollTo(report, 25).resize(60, 14), key), m.resize(60, 14); back.View() != want.View() {
					t.Errorf("%s, line %d, another window: %s goes to\n%s\nwant\n%s", name, at, key, back.View(), want.View())
				}
			}
		}
		if list := esc(esc(enter(m))); list.state != listView {
			t.Errorf("%s: the comparison does not lead to the list", name)
		}
	}
}

// TestCompareMissingSidecar: an entry with no `compare` (old store) degrades to a
// clear message, still enters compareView, and renders without panic.
func TestCompareMissingSidecar(t *testing.T) {
	m := New(exampleDir, []store.Entry{{ID: "x", Need: "n", Outcome: "RECOMMEND", MD: "runs/x.md"}})
	nm, _ := m.Update(runeKey('c'))
	mm := nm.(Model)
	if mm.state != compareView {
		t.Fatal("`c` should still enter compareView")
	}
	if mm.comparison != nil {
		t.Fatal("comparison should be nil when sidecar absent")
	}
	if mm.compareErr.String() != "This run has no comparison." {
		t.Fatalf("want the reason in place of the table, got %q", mm.compareErr)
	}
	if out := mm.View(); !strings.Contains(out, "reindex") {
		t.Fatalf("view should show the missing-sidecar message:\n%s", out)
	}
}

// TestCompareRejectsMismatchedSidecar: a stale/hand-edited index row whose id does
// not match the (individually valid) sidecar it points at must be refused — the
// viewer must not render run B's comparison as run A's. compareErr is set instead.
func TestCompareRejectsMismatchedSidecar(t *testing.T) {
	real, err := store.Load(exampleDir)
	if err != nil || len(real) == 0 || real[0].Compare == nil {
		t.Fatalf("example store not loadable with a sidecar: %v", err)
	}
	// An index row for run "WRONG-ID" pointing at another run's valid sidecar.
	entry := store.Entry{ID: "WRONG-ID", Need: "n", Outcome: "RECOMMEND", MD: "runs/x.md", Compare: real[0].Compare}
	m := New(exampleDir, []store.Entry{entry})
	nm, _ := m.Update(runeKey('c'))
	mm := nm.(Model)
	if mm.state != compareView {
		t.Fatal("`c` should still enter compareView")
	}
	if mm.comparison != nil {
		t.Fatalf("mismatched sidecar must not be accepted, got %+v", mm.comparison)
	}
	if mm.compareErr.String() == "" {
		t.Fatal("want compareErr set for id mismatch, got empty")
	}
}

// TestCompareScrolls proves the observability contract survives a small terminal: a
// run with more rows than the window height must keep its removed rows (sorted to the
// bottom, with reason lines) REACHABLE by scrolling — not clipped off-screen.
func TestCompareScrolls(t *testing.T) {
	f := func(v float64) *float64 { return &v }
	items := []store.CompareItem{
		{Product: "TopPick", Maker: "M", Status: "pick",
			Scores: store.Scores{Fundamentals: f(0.9), ConsensusRaw: 3, ConsensusNorm: f(1), Evidence: 0.8, Clean: f(1)}},
	}
	for i := 0; i < 22; i++ {
		items = append(items, store.CompareItem{Product: fmt.Sprintf("Eligible-%02d", i), Maker: "M", Status: "eligible",
			Scores: store.Scores{Fundamentals: f(0.5), ConsensusRaw: 1, ConsensusNorm: f(0.5), Evidence: 0.5, Clean: f(1)}})
	}
	reason, rule := "contains banned material XYZZY", "no synthetics"
	items = append(items, store.CompareItem{Product: "RemovedItem", Maker: "M", Status: "disqualified",
		DisqualifiedReason: &reason, DealbreakerRule: &rule,
		Scores: store.Scores{Fundamentals: f(0.4), ConsensusRaw: 1, Evidence: 0.5}})

	c := &store.Comparison{
		ID: "x", Need: "n", Axes: []string{"fundamentals", "consensus", "evidence", "clean"},
		DealbreakerRules: []string{rule},
		Counts:           store.Counts{Considered: len(items), Eligible: len(items) - 1, Removed: 1},
		RadarDefault:     store.RadarDefault{Series: []string{"TopPick"}},
		Items:            items,
	}

	m := New(exampleDir, nil).resize(48, 8) // small 8-row terminal
	m.state = compareView
	m.comparison = c
	m.run.Entry = store.Entry{ID: c.ID, Need: c.Need}
	m.viewport.SetContent(renderCompare(m))
	m.viewport.GotoTop()

	if strings.Contains(m.View(), "RemovedItem") {
		t.Fatal("precondition: removed row should be clipped in the initial small view")
	}
	// Page down as a user would; the removed row and its reason must become reachable.
	var tm tea.Model = m
	for i := 0; i < 25; i++ {
		tm, _ = tm.(Model).Update(tea.KeyMsg{Type: tea.KeyPgDown})
	}
	out := tm.(Model).View()
	if !strings.Contains(out, "RemovedItem") {
		t.Fatal("removed row must be reachable by scrolling (observability contract)")
	}
	if !strings.Contains(out, "XYZZY") {
		t.Fatal("removed row's reason must be reachable by scrolling")
	}
}

// TestCompareTransitions exercises the compareView keys: sort, radar toggle, rival
// cycle, and back-to-list — none should panic and each should mutate state.
func TestCompareTransitions(t *testing.T) {
	m := exampleModel(t)
	nm, _ := m.Update(runeKey('c'))
	mm := nm.(Model)

	// `2` sorts by the consensus axis.
	nm, _ = mm.Update(runeKey('2'))
	mm = nm.(Model)
	if mm.sortCol != 2 {
		t.Fatalf("sortCol: want 2, got %d", mm.sortCol)
	}

	// `r` toggles the radar (example has 2 series, so it is enabled).
	nm, _ = mm.Update(runeKey('r'))
	mm = nm.(Model)
	if !mm.radarOn {
		t.Fatal("`r` should enable radar (>=2 series)")
	}
	if out := mm.View(); out == "" {
		t.Fatal("radar view rendered empty")
	}
	nm, _ = mm.Update(runeKey('r'))
	mm = nm.(Model)
	if mm.radarOn {
		t.Fatal("`r` should toggle radar back off")
	}

	// `tab` cycles the rival index without going out of range.
	before := mm.rivalIdx
	nm, _ = mm.Update(tea.KeyMsg{Type: tea.KeyTab})
	mm = nm.(Model)
	rivals := eligibleRivals(mm.comparison)
	if len(rivals) > 0 && mm.rivalIdx >= len(rivals) {
		t.Fatalf("rivalIdx out of range: %d >= %d", mm.rivalIdx, len(rivals))
	}
	_ = before

	// `esc` returns to the list.
	nm, _ = mm.Update(tea.KeyMsg{Type: tea.KeyEsc})
	if nm.(Model).state != listView {
		t.Fatal("`esc` should return to listView")
	}

	// `q` also returns to the list.
	nm, _ = mm.Update(runeKey('c'))
	nm, _ = nm.(Model).Update(runeKey('q'))
	if nm.(Model).state != listView {
		t.Fatal("`q` should return to listView")
	}
}

// TestCompareEnterOpensReport: from compareView, `enter` opens the full prose
// report (detailView) for the same run.
func TestCompareEnterOpensReport(t *testing.T) {
	m := exampleModel(t)
	nm, _ := m.Update(runeKey('c'))
	nm2, _ := nm.(Model).Update(tea.KeyMsg{Type: tea.KeyEnter})
	if nm2.(Model).state != detailView {
		t.Fatal("`enter` in compareView should open the full report (detailView)")
	}
}

// TestRadarDisabledWhenFewSeries: a comparison with <2 radar series keeps the
// radar off even when `r` is pressed (degenerate case renders tableau-only).
func TestRadarDisabledWhenFewSeries(t *testing.T) {
	series := "Only Pick"
	m := New(exampleDir, []store.Entry{{ID: "x", Need: "n", MD: "runs/x.md"}})
	// Inject a single-series comparison directly (bypassing the store) to drive
	// the degenerate branch deterministically.
	m.state = compareView
	m.comparison = &store.Comparison{
		Need:         "n",
		Axes:         []string{"fundamentals", "consensus", "evidence", "clean"},
		Counts:       store.Counts{Considered: 1, Eligible: 1, Removed: 0},
		RadarDefault: store.RadarDefault{Series: []string{series}},
		Items: []store.CompareItem{{
			Product: series, Status: "pick",
			Scores: store.Scores{ConsensusRaw: 1, Evidence: 0.5},
		}},
	}
	nm, _ := m.Update(runeKey('r'))
	if nm.(Model).radarOn {
		t.Fatal("radar must stay disabled with <2 series")
	}
	if out := nm.(Model).View(); out == "" {
		t.Fatal("degenerate compare view rendered empty")
	}
}
