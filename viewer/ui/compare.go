package ui

// compare.go makes the comparison screen of a run. The Node tools wrote every sentence about the result
// into the features file, and the screen prints them in a fixed order. It works out no level, no label and no
// removal. If the features file does not count, the screen says so and shows nothing of it.

import (
	"math"
	"strconv"
	"strings"

	"discern/viewer/store"
)

// compareSheet makes the comparison screen for the present window.
func compareSheet(m Model) *sheet {
	s := &sheet{width: m.columns(), colors: colorsOf(m.style)}
	e, f := m.run.Entry, m.run.Features
	if e.ID == "" {
		s.text(0, plain("No entry selected."))
		return s
	}
	s.part()
	s.text(0, span{signed(e), s.strong})
	if f == nil {
		s.notChecked(e, m.dir)
	} else {
		s.result(f)
	}
	if m.radarOn {
		s.radar(m)
		return s
	}
	if f != nil {
		s.features(f, m.page)
		s.page(m.run.Page, m.dir)
	}
	s.table(m)
	return s
}

func renderCompare(m Model) string { return compareSheet(m).String() }

// signed gives the need of a run with its sign. A run with no broken rule has no sign.
func signed(e store.Entry) string { return strings.TrimPrefix(e.Sign+" "+e.Need, " ") }

// notChecked adds why the run is not checked, and the command that makes its files again. That command does
// not help if a newer version wrote the files.
func (s *sheet) notChecked(e store.Entry, dir string) {
	s.state(nil)
	a := runAdvice(dir)
	a.text = e.NotChecked + "\n" + a.text
	if e.NotChecked == store.NewerFormat {
		a = newerFormat
	}
	s.advice(a)
	s.wrapped(e.Cause)
}

// state adds in one line what the check found. f is nil for a run that is not checked.
func (s *sheet) state(f *store.Features) {
	switch {
	case f == nil:
		s.text(0, span{"not checked", s.warn})
	case f.State == "warning":
		s.text(0, span{f.Check.Line, s.warn})
	default:
		s.text(0, span{f.Check.Line, s.strong})
	}
}

// result adds what the check found, and then what the run says about the pick.
func (s *sheet) result(f *store.Features) {
	s.state(f)
	s.items(brokenTexts(f)...)

	s.part()
	s.text(0, span{f.Heading, s.strong})
	switch f.Policy {
	case "pick", "tie", "insufficient":
		s.text(0, plain(f.Outcome.Words))
		if f.Confidence != nil {
			s.text(0, plain("Confidence: "+twoDecimals(*f.Confidence)))
		}
	}
	if f.Policy != "insufficient" {
		s.text(0, plain(priceLine(f)))
	}
}

func brokenTexts(f *store.Features) []string {
	var texts []string
	for _, b := range f.Check.Broken {
		texts = append(texts, b.Text)
	}
	return texts
}

func priceLine(f *store.Features) string {
	switch {
	case f.Price == nil && f.Withheld:
		return "Price and shops are withheld."
	case f.Price == nil:
		return "Price of the pick: not established."
	case strings.HasPrefix(*f.Price, "Prices: "):
		return *f.Price
	}
	return "Price of the pick: " + *f.Price + "."
}

// items adds a list with one sign for each entry.
func (s *sheet) items(texts ...string) {
	for _, t := range texts {
		s.text(4, plain("  - "+t))
	}
}

// features adds the sentences, the chart and what stands below it.
func (s *sheet) features(f *store.Features, page int) {
	if f.Table != nil {
		for _, a := range f.Table.Against {
			s.against(a)
		}
		s.chart(f.Table, page)
	}
	if f.Note != "" {
		s.part()
		s.text(0, plain(f.Note))
	}
	if len(f.Removed) > 0 {
		s.part()
		s.text(0, span{"Removed products", s.strong})
		for _, r := range f.Removed {
			s.text(4, plain("  ✗ "), span{r.Product, s.struck})
			s.text(4, plain("    "+r.Text))
		}
	}
	if len(f.Facts) > 0 {
		s.part()
		s.text(0, span{"Facts", s.strong})
		s.items(f.Facts...)
	}
}

// page adds where the visual page of the run is. The viewer never opens it.
func (s *sheet) page(path, dir string) {
	s.part()
	if path != "" {
		s.add(wrapPath("Visual page: "+path, s.width)...)
		return
	}
	a := runAdvice(dir)
	a.text = "No visual page. " + a.text
	s.advice(a)
}

// twoDecimals prints a number from 0 to 1. An exact half goes up, as in the report: 0.625 is 0.63. Go alone would
// round it to the even digit. Only an odd number of eighths is an exact half, so it moves up a little first.
func twoDecimals(v float64) string {
	if v*8 == math.Trunc(v*8) {
		v = math.Nextafter(v, 2)
	}
	return strconv.FormatFloat(v, 'f', 2, 64)
}
