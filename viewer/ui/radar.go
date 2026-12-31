package ui

// radar.go is a small, self-contained braille-grid radar for EXACTLY 2 series
// across the 4 comparison axes. It has NO third-party dependency — it plots the
// already-computed axis values (0..1) from the sidecar onto a Unicode braille
// canvas. All geometry (scores -> cells) is pure and unit-tested; the model only
// hands it numbers, never computes them (the "Go plots, never computes" invariant).

import (
	"math"
	"strings"

	"discern/viewer/store"
)

// brailleDots maps a sub-cell dot position (dx in 0..1, dy in 0..3) to its bit in
// the Unicode braille byte. Each terminal character (base U+2800) packs a 2x4 dot
// grid, so a canvas of w*h characters addresses a 2w x 4h pixel field.
var brailleDots = [2][4]rune{
	{0x01, 0x02, 0x04, 0x40},
	{0x08, 0x10, 0x20, 0x80},
}

// brailleCanvas is a w x h grid of braille characters (a 2w x 4h pixel field).
type brailleCanvas struct {
	w, h  int    // character dimensions
	cells []rune // w*h dot-bit accumulators (0..0xFF), row-major
}

func newBrailleCanvas(w, h int) *brailleCanvas {
	if w < 1 {
		w = 1
	}
	if h < 1 {
		h = 1
	}
	return &brailleCanvas{w: w, h: h, cells: make([]rune, w*h)}
}

// Set turns on the dot at pixel (px, py). Out-of-range pixels are ignored so the
// caller never has to clip — a polygon vertex that rounds just off the edge is
// simply not drawn rather than panicking.
func (c *brailleCanvas) Set(px, py int) {
	if px < 0 || py < 0 || px >= c.w*2 || py >= c.h*4 {
		return
	}
	cx, cy := px/2, py/4
	dx, dy := px%2, py%4
	c.cells[cy*c.w+cx] |= brailleDots[dx][dy]
}

// line draws a straight line between two pixel points using integer Bresenham.
func (c *brailleCanvas) line(x0, y0, x1, y1 int) {
	dx := absInt(x1 - x0)
	dy := -absInt(y1 - y0)
	sx := 1
	if x0 > x1 {
		sx = -1
	}
	sy := 1
	if y0 > y1 {
		sy = -1
	}
	err := dx + dy
	for {
		c.Set(x0, y0)
		if x0 == x1 && y0 == y1 {
			break
		}
		e2 := 2 * err
		if e2 >= dy {
			err += dy
			x0 += sx
		}
		if e2 <= dx {
			err += dx
			y0 += sy
		}
	}
}

// String renders the canvas as h newline-joined rows of braille runes.
func (c *brailleCanvas) String() string {
	var b strings.Builder
	for row := 0; row < c.h; row++ {
		for col := 0; col < c.w; col++ {
			b.WriteRune(0x2800 + c.cells[row*c.w+col])
		}
		if row < c.h-1 {
			b.WriteByte('\n')
		}
	}
	return b.String()
}

// radarSeries is one polygon: a label and the four axis values (each 0..1, in the
// axis order fundamentals, consensus, evidence, clean). NaN is a value that is not recorded.
type radarSeries struct {
	Label string
	V     [4]float64
}

// radarAngles places the four axes at up, right, down, left. Math convention (x
// right, y up); screen y is flipped when a vertex is placed (see axisVertex).
//
//	[0] fundamentals -> up
//	[1] consensus    -> right
//	[2] evidence     -> down
//	[3] clean        -> left
var radarAngles = [4]float64{
	math.Pi / 2,  // up
	0,            // right
	-math.Pi / 2, // down
	math.Pi,      // left
}

// axisVertex returns the pixel coordinate of axis i at value v (0..1), given the
// canvas center (cx, cy) and the maximum radius. Pure and exact for integer
// inputs at v in {0,1}, which is what the geometry test pins.
func axisVertex(cx, cy, radius, v float64, i int) (int, int) {
	a := radarAngles[i]
	x := cx + radius*v*math.Cos(a)
	y := cy - radius*v*math.Sin(a) // screen y grows downward, so subtract
	return int(math.Round(x)), int(math.Round(y))
}

// drawPolygon plots the 4-vertex polygon for one series onto the canvas. A value that is not
// recorded has no vertex and no line to it: the center would say that it is zero.
func drawPolygon(c *brailleCanvas, cx, cy, radius float64, v [4]float64) {
	for i := 0; i < 4; i++ {
		j := (i + 1) % 4
		if math.IsNaN(v[i]) {
			continue
		}
		x0, y0 := axisVertex(cx, cy, radius, clamp01(v[i]), i)
		c.Set(x0, y0)
		if !math.IsNaN(v[j]) {
			x1, y1 := axisVertex(cx, cy, radius, clamp01(v[j]), j)
			c.line(x0, y0, x1, y1)
		}
	}
}

// radarGrid draws both series onto a fresh w x h braille canvas and returns the
// grid string (no labels — the caller adds legend/labels). Exactly 2 series.
func radarGrid(s0, s1 radarSeries, w, h int) string {
	canvas := newBrailleCanvas(w, h)
	pw, ph := float64(canvas.w*2), float64(canvas.h*4)
	cx, cy := (pw-1)/2, (ph-1)/2
	radius := math.Min(cx, cy) - 1
	if radius < 1 {
		radius = 1
	}
	drawPolygon(canvas, cx, cy, radius, s0.V)
	drawPolygon(canvas, cx, cy, radius, s1.V)
	return canvas.String()
}

func clamp01(v float64) float64 {
	if math.IsNaN(v) || v < 0 {
		return 0
	}
	if v > 1 {
		return 1
	}
	return v
}

func absInt(n int) int {
	if n < 0 {
		return -n
	}
	return n
}

// hasRadar reports whether a comparison has a pick and a rival to draw.
func hasRadar(c *store.Comparison) bool {
	return c != nil && len(c.RadarDefault.Series) >= 2 && findItem(c, c.RadarDefault.Series[0]) != nil && len(eligibleRivals(c)) > 0
}

const drawingWidth = 24 // columns of the drawing

// radar adds the radar of the pick and one rival, the four values of both as text, and every removed
// product, because a drawing must not hide a removal. The key r goes to this part, and the head of the screen can then be out
// of the window. So the state and the heading stand above the drawing again. The labels and the marks are the ones of the table.
func (s *sheet) radar(m Model) {
	c, f := m.comparison, m.run.Features
	rivals := eligibleRivals(c)
	pick, rival := *findItem(c, c.RadarDefault.Series[0]), rivals[m.rivalIdx%len(rivals)]

	s.part()
	s.radarAt = len(s.lines)
	s.state(f)
	if f != nil {
		s.text(0, span{f.Heading, s.strong})
	}
	if s.width >= drawingWidth {
		s.add(strings.Split(radarGrid(seriesOf(pick), seriesOf(rival), drawingWidth, 12), "\n")...)
		s.text(2, plain("axes: ↑Fundamentals →Consensus ↓Evidence ←Clean"))
	} else { // a drawing that is cut would look like a product with less consensus
		s.text(0, plain("The window is too narrow for the drawing."))
	}
	product := func(sign string, it store.CompareItem) {
		r := rowOf(it, f)
		s.text(4, plain("  "+sign+" "), span{r.product, s.nameStyle(r)}, plain(r.behind()))
		s.text(4, plain("    "+radarValues(it)))
	}
	product("◆", pick)
	s.rivalAt = len(s.lines)
	product("◇", rival)
	s.rivalEnd = len(s.lines)

	s.part()
	first, unresolved := true, pick.DurableUnresolved || rival.DurableUnresolved
	for _, it := range c.Items {
		if it.Status != "disqualified" {
			continue
		}
		if first {
			s.text(0, plain("removed:"))
			first = false
		}
		reason := ""
		if it.DisqualifiedReason != nil {
			reason = " — " + *it.DisqualifiedReason
		}
		unresolved = unresolved || it.DurableUnresolved
		r := rowOf(it, f)
		s.text(4, plain("  ✗ "), span{besides(r.product), s.nameStyle(r)}, plain(r.marks+reason))
	}
	if unresolved {
		s.text(4, plain(unresolvedKey))
	}
}

// radarValues gives the four values of a product as text.
func radarValues(it store.CompareItem) string {
	var all []string
	for i, v := range seriesOf(it).V {
		value := rowOf(it, nil).values[i]
		if math.IsNaN(v) {
			value = "not recorded"
		}
		all = append(all, axisTitles[i]+" "+value)
	}
	return strings.Join(all, " · ")
}

// seriesOf maps an item's scores to the 4-axis radar vector.
func seriesOf(it store.CompareItem) radarSeries {
	none := math.NaN()
	return radarSeries{
		Label: it.Product,
		V: [4]float64{
			valOr(it.Scores.Fundamentals, none),
			valOr(it.Scores.ConsensusNorm, none),
			it.Scores.Evidence,
			valOr(it.Scores.Clean, none),
		},
	}
}

// eligibleRivals is the set the radar rival can cycle over: shortlisted, non-pick,
// non-disqualified items (those with a plottable fundamentals axis).
func eligibleRivals(c *store.Comparison) []store.CompareItem {
	out := make([]store.CompareItem, 0, len(c.Items))
	for _, it := range c.Items {
		if it.Status == "runner_up" || it.Status == "eligible" {
			out = append(out, it)
		}
	}
	return out
}

// findItem returns the item with the given product name, or nil.
func findItem(c *store.Comparison, product string) *store.CompareItem {
	for i := range c.Items {
		if c.Items[i].Product == product {
			return &c.Items[i]
		}
	}
	return nil
}
