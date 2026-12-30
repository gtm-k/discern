package ui

import (
	"fmt"
	"regexp"
	"strings"

	"github.com/charmbracelet/lipgloss"

	"discern/viewer/store"
)

// The chart has one group for each feature, and in it one bar for each product. All bars of a screen
// begin in the same column, so that the eye compares their lengths. The Node tools make each bar as
// text, and the viewer only gives it colors.

const (
	wideChart = 75 // from this width on the bar stands beside the name
	barAt     = 30 // the column of the bars in the wide form
	nameWidth = 27 // a name with its label wraps here
	perPage   = 2  // rivals beside the first product
	fullValue = 40 // under this width the value stands below its bar
)

// tiedWords end the count line of a tie. They have a line of their own, as in the report.
const tiedWords = "These products are tied. Choose by the row that matters most to you."

// rivalPages is the number of pages that tab goes through.
func rivalPages(t *store.Table) int {
	if t == nil {
		return 1
	}
	return max(1, (len(t.Products)-1+perPage-1)/perPage)
}

// chart adds the comparison by features for one page of rivals: the count line, the groups, the hard limits
// with the prices, and the key. The first product stands on each page.
func (s *sheet) chart(t *store.Table, page int) {
	rivals := t.Products[1:]
	from := min(page, rivalPages(t)-1) * perPage
	to := min(from+perPage, len(rivals))
	shown := append([]store.TableProduct{t.Products[0]}, rivals[from:to]...)

	s.part()
	s.chartAt = len(s.lines)
	known, tied := strings.CutSuffix(t.Known, " "+tiedWords)
	s.text(0, plain(known))
	if tied {
		s.text(0, plain(tiedWords))
	}
	if len(rivals) > perPage {
		line := fmt.Sprintf("Rivals %d to %d of %d", from+1, to, len(rivals))
		if to == from+1 {
			line = fmt.Sprintf("Rival %d of %d", to, len(rivals))
		}
		s.text(0, plain(line))
	}
	for i, f := range t.Features {
		if i == 0 {
			s.part()
		} else {
			s.parts = append(s.parts, len(s.lines))
		}
		s.feature(f)
		for _, p := range shown {
			s.bar(p, p.Cells[i])
		}
	}
	s.part()
	s.text(0, span{"Hard limits and price seen", s.strong})
	s.limits(shown)
	s.chartEnd = len(s.lines)

	s.part()
	s.key(strings.Split(t.BarKey, "  "), "  ")
	s.key(tagKeys(t.Key), " ")
}

func (s *sheet) wide() bool { return s.width >= wideChart }

func (s *sheet) feature(f store.Feature) {
	name := span{f.Name, s.strong}
	if f.Mark != "" {
		name.text += " (" + f.Mark + ")"
	}
	enough := []span{{"Enough:", s.enough}, plain(" " + f.Enough)}
	if s.wide() {
		s.text(2, append([]span{name, plain(". ")}, enough...)...)
		return
	}
	s.text(2, name)
	s.text(2, enough...)
}

// nameOf gives the name of a product with its label. The name of the pick and of a tied product is bold.
func (s *sheet) nameOf(product, label string) []span {
	name := plain(product)
	if finalist(label) {
		name.style = s.strong
	}
	if label == "" {
		return []span{name}
	}
	return []span{name, plain(" (" + label + ")")}
}

// finalist says if a label is the one of the pick or of a tied product.
func finalist(label string) bool { return label == "pick" || label == "tied" }

// wideName is the name of a product in the first column of the wide form. So many of its lines have something beside them.
func (s *sheet) wideName(p store.TableProduct, beside int) []string {
	lines := wrapName(nameWidth, 0, beside, s.nameOf(p.Product, p.Label)...)
	for i := range lines {
		lines[i] = "  " + lines[i]
	}
	return lines
}

func (s *sheet) bar(p store.TableProduct, c store.Cell) {
	color := s.other
	if finalist(p.Label) {
		color = s.accent
	}
	bar := s.paint(c.Glyphs, color)
	if s.wide() {
		s.columns(barAt, s.wideName(p, 1), []string{bar + "  " + c.Text})
		return
	}
	s.text(1, append([]span{plain(" ")}, s.nameOf(p.Product, p.Label)...)...)
	if s.width >= fullValue {
		s.add(" " + bar + "  " + c.Text)
		return
	}
	if cellWidth(" "+c.Glyphs) <= s.width { // a bar that is cut would look like a lower level
		s.add(" " + bar)
	}
	s.text(1, plain(" "+c.Text))
}

// paint colors the runs of equal signs in a bar. It changes no sign.
func (s *sheet) paint(glyphs string, filled lipgloss.Style) string {
	var out strings.Builder
	for rest := glyphs; rest != ""; {
		sign := string([]rune(rest)[0])
		run := rest[:len(rest)-len(strings.TrimLeft(rest, sign))]
		rest = rest[len(run):]
		switch sign {
		case "█", "▒":
			run = filled.Render(run)
		case "│":
			run = s.mark.Render(run)
		default:
			run = s.track.Render(run)
		}
		out.WriteString(run)
	}
	return out.String()
}

// limits adds what is known of the hard limits and the price of the products that the groups show.
func (s *sheet) limits(shown []store.TableProduct) {
	longest := 0
	for _, p := range shown {
		longest = max(longest, cellWidth(p.Limits))
	}
	for _, p := range shown {
		if s.wide() {
			right := wrapSpans(s.width-barAt, longest+2, plain(padTo(p.Limits, longest)+"  "+p.Price))
			s.columns(barAt, s.wideName(p, len(right)), right)
			continue
		}
		s.text(1, append([]span{plain(" ")}, s.nameOf(p.Product, p.Label)...)...)
		s.text(1, plain(" "+p.Limits+"  "+p.Price))
	}
}

var tagKey = regexp.MustCompile(`\. (\[|\?)`)

// tagKeys takes the key of the source tags apart. A part begins with "[" or "?".
func tagKeys(key string) []string {
	return strings.Split(tagKey.ReplaceAllString(key, ".\n$1"), "\n")
}

// key adds the parts of a key. The sign of a bar in it has the color that it has in the chart.
func (s *sheet) key(parts []string, separator string) {
	var all [][]span
	for _, p := range parts {
		spans := []span{plain(p)}
		for sign, style := range map[string]lipgloss.Style{"█": s.other, "▒": s.other, "·": s.track, "│": s.mark} {
			if rest, ok := strings.CutPrefix(p, sign); ok {
				spans = []span{{sign, style}, plain(rest)}
			}
		}
		all = append(all, spans)
	}
	s.joined(separator, all...)
}

// verdicts are the words that begin a line of sentences. The text behind them begins in the same column.
var verdicts = []string{"  Better:      ", "  Maybe better: ", "  Worse:       ", "  Maybe worse: ", "  Cannot say:  "}

// against adds the sentences about the first product and one rival.
func (s *sheet) against(a store.Against) {
	s.part()
	for i, line := range a.Lines {
		hang, style := 2, lipgloss.NewStyle()
		for _, v := range verdicts {
			if strings.HasPrefix(line, v) {
				hang = len(v)
			}
		}
		if i == 0 {
			style = s.strong
		}
		s.text(hang, span{line, style})
	}
}
