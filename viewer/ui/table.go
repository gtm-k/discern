package ui

// table.go makes the table of all products on the comparison screen. It plots only the numbers of the comparison
// file. A label comes from the features file, so that no two parts of the screen say different things about one
// product. Removed products always stay visible with their reason.

import (
	"fmt"
	"slices"
	"sort"
	"strings"

	"github.com/charmbracelet/lipgloss"

	"discern/viewer/store"
)

// Names of the four axes, in the order of the comparison file. The short ones stand in the narrow form.
var (
	axisTitles = [4]string{"Fundamentals", "Consensus", "Evidence", "Clean"}
	axisShort  = [4]string{"Fund", "Cons", "Evid", "Clean"}
)

const (
	scoreBar = 4 // cells of the small bar behind a score
	sorted   = "▼"

	unresolvedKey = "(?) the exact model is not confirmed"
)

// tableColumns are the widths of the columns in the wide form.
type tableColumns struct {
	label, name int
	scores      [4]int
}

// table adds the table of all products, or why there is none. If the wide form has no room, each product takes several lines.
func (s *sheet) table(m Model) {
	c := m.comparison
	if c == nil {
		if m.compareErr != (Advice{}) {
			s.part()
			s.advice(m.compareErr)
		}
		return
	}
	s.part()
	s.tableAt = len(s.lines)
	s.text(0, span{"All products", s.strong})
	s.text(0, plain(fmt.Sprintf("%d considered · %d not removed · %d removed", c.Counts.Considered, c.Counts.Eligible, c.Counts.Removed)))
	if len(c.DealbreakerRules) > 0 {
		s.text(0, plain("dealbreaker rules:"))
		s.items(c.DealbreakerRules...)
	}
	s.add("")

	var rows []tableRow
	var w tableColumns
	for i, title := range axisTitles {
		w.scores[i] = cellWidth(title) + 1 // one more for the sign of the sorted column
	}
	unresolved := false
	for _, it := range sortItems(c.Items, m.sortCol) {
		r := rowOf(it, m.run.Features)
		w.name, w.label = max(w.name, cellWidth(r.name()+r.marks)), max(w.label, cellWidth(r.label))
		for i, v := range r.scores {
			w.scores[i] = max(w.scores[i], cellWidth(v)+1)
		}
		unresolved = unresolved || it.DurableUnresolved
		rows = append(rows, r)
	}
	if w.label > 0 {
		w.label += 2
	}
	total := w.label + w.name
	for _, score := range w.scores {
		total += score + 1
	}
	wide := total <= s.width
	if wide {
		s.wideHead(w, m.sortCol)
	}
	for _, r := range rows {
		if wide {
			s.wideRow(r, w)
		} else {
			s.narrowRow(r, m.sortCol)
		}
		for _, n := range r.notes {
			s.text(6, plain("    ↳ "+n))
		}
	}
	if unresolved {
		s.text(4, plain(unresolvedKey))
	}
}

func (s *sheet) wideHead(w tableColumns, sortCol int) {
	head := padTo("", w.label+w.name)
	for i, title := range axisTitles {
		if sortCol == i+1 {
			head += " " + s.strong.Render(padTo(sorted+title, w.scores[i]))
		} else {
			head += " " + padTo(" "+title, w.scores[i])
		}
	}
	s.add(head)
}

func (s *sheet) wideRow(r tableRow, w tableColumns) {
	width := cellWidth(r.name())
	r.product, r.maker = besides(r.product), besides(r.maker) // the scores stand behind them
	line := padTo(r.label, w.label) + s.nameStyle(r).Render(r.name()) + padTo(r.marks, w.name-width)
	for i, v := range r.scores {
		line += " " + padTo(" "+v, w.scores[i])
	}
	s.add(line)
}

func (s *sheet) narrowRow(r tableRow, sortCol int) {
	s.text(2, span{r.name(), s.nameStyle(r)}, plain(r.behind()))
	// A number stays on the line of its name.
	below := &sheet{width: max(1, s.width-2)}
	var parts [][]span
	for i, v := range r.values {
		part := axisShort[i] + " " + v
		if sortCol == i+1 {
			part = sorted + part
		}
		if i < len(r.values)-1 {
			part += " ·"
		}
		parts = append(parts, []span{plain(part)})
	}
	below.joined(" ", parts...)
	for _, l := range below.lines {
		s.add("  " + l)
	}
}

// tableRow is one product of the table as text.
type tableRow struct {
	product, maker string
	label, marks   string // marks stand behind the name and are not struck through
	removed        bool
	values         [4]string // the numbers
	scores         [4]string // the numbers with their small bars
	notes          []string  // the rule and the reason of a removed product
}

func (r tableRow) name() string {
	if r.maker == "" {
		return r.product
	}
	return r.product + " · " + r.maker
}

// behind gives the marks and the label as they stand behind the name in a text.
func (r tableRow) behind() string {
	if r.label == "" {
		return r.marks
	}
	return r.marks + " (" + r.label + ")"
}

func (s *sheet) nameStyle(r tableRow) lipgloss.Style {
	switch {
	case r.removed:
		return s.struck
	case finalist(r.label):
		return s.strong
	}
	return lipgloss.NewStyle()
}

// rowOf makes the row of one product. f is nil if the run is not checked: then nobody tested what the
// comparison file calls the pick, and nothing says if a removal was a recall.
func rowOf(it store.CompareItem, f *store.Features) tableRow {
	r := tableRow{product: it.Product, maker: it.Maker, removed: it.Status == "disqualified"}
	if it.DurableUnresolved {
		r.marks = " (?)"
	}
	numbers := [4]*float64{it.Scores.Fundamentals, it.Scores.ConsensusNorm, &it.Scores.Evidence, it.Scores.Clean}
	for i, v := range numbers {
		r.values[i] = score(v)
		if i == 1 {
			r.values[i] = fmt.Sprint(it.Scores.ConsensusRaw)
		}
		r.scores[i] = r.values[i]
		if v != nil {
			r.scores[i] = padTo(r.values[i], 4) + " " + blockBar(*v, scoreBar)
		}
	}
	switch {
	case r.removed:
		r.label = "✗ removed"
		recall := f != nil && slices.ContainsFunc(f.Removed, func(p store.Removed) bool { return p.Product == it.Product && p.Confirmed == nil })
		if recall {
			r.marks += " [recall]"
		} else if f != nil && it.DealbreakerRule != nil && *it.DealbreakerRule != "" {
			r.notes = append(r.notes, "rule: "+*it.DealbreakerRule)
		}
		if it.DisqualifiedReason != nil && *it.DisqualifiedReason != "" {
			r.notes = append(r.notes, *it.DisqualifiedReason)
		}
	case f == nil && it.Status == "pick":
		r.label = "recorded pick, not checked"
	case f != nil:
		for _, l := range f.Labels {
			if l.Product == it.Product {
				r.label = l.Label
			}
		}
	}
	return r
}

// blockBar returns a width-cell block bar for v in 0..1.
func blockBar(v float64, width int) string {
	filled := min(width, int(clamp01(v)*float64(width)+0.5))
	return strings.Repeat("█", filled) + strings.Repeat("░", width-filled)
}

// sortItems returns items in display order: non-removed first (as in the file, or by
// the chosen axis descending when sortCol is 1..4), removed ALWAYS last.
func sortItems(items []store.CompareItem, sortCol int) []store.CompareItem {
	nonRemoved := make([]store.CompareItem, 0, len(items))
	removed := make([]store.CompareItem, 0)
	for _, it := range items {
		if it.Status == "disqualified" {
			removed = append(removed, it)
		} else {
			nonRemoved = append(nonRemoved, it)
		}
	}
	if sortCol >= 1 && sortCol <= 4 {
		sort.SliceStable(nonRemoved, func(i, j int) bool {
			return axisValue(nonRemoved[i], sortCol) > axisValue(nonRemoved[j], sortCol)
		})
	}
	return append(nonRemoved, removed...)
}

// axisValue is the sortable numeric for a column; nulls sort last (-1).
func axisValue(it store.CompareItem, col int) float64 {
	switch col {
	case 1:
		return valOr(it.Scores.Fundamentals, -1)
	case 2:
		return float64(it.Scores.ConsensusRaw)
	case 3:
		return it.Scores.Evidence
	case 4:
		return valOr(it.Scores.Clean, -1)
	}
	return 0
}

// score renders a score with two decimals; nil renders as "—" (never 0).
func score(p *float64) string {
	if p == nil {
		return "—"
	}
	return twoDecimals(*p)
}

func valOr(p *float64, def float64) float64 {
	if p == nil {
		return def
	}
	return *p
}
