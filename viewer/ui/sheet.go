package ui

import (
	"slices"
	"strings"
	"unicode"

	"github.com/charmbracelet/lipgloss"
	"github.com/charmbracelet/x/ansi"
	"golang.org/x/text/unicode/bidi"
)

// span is a piece of text in one style. The text must be clean, because a control code has no width.
type span struct {
	text  string
	style lipgloss.Style
}

func plain(text string) span { return span{text, lipgloss.NewStyle()} }

// sheet collects the finished lines of a screen. No line of it is wider than width: a text that is
// too long goes on in the next line, and nothing is cut.
type sheet struct {
	width int
	colors
	lines []string
	parts []int // the line where each part begins, so that a part can be found after a change of the width
	// The first line of each part that a key goes to, and the line behind the chart and behind the rival of the radar.
	chartAt, chartEnd, tableAt, radarAt, rivalAt, rivalEnd int
}

// part begins a new part of the screen, with one empty line above it.
func (s *sheet) part() {
	if len(s.lines) > 0 {
		s.lines = append(s.lines, "")
	}
	s.parts = append(s.parts, len(s.lines))
}

func (s *sheet) add(lines ...string) { s.lines = append(s.lines, lines...) }

// text adds one text. Its further lines begin hang columns from the left.
func (s *sheet) text(hang int, spans ...span) { s.add(wrapSpans(s.width, hang, spans...)...) }

// wrapped adds a text with line breaks of its own.
func (s *sheet) wrapped(text string) { s.add(strings.Split(wrapText(text, s.width), "\n")...) }

// advice adds a text with its command.
func (s *sheet) advice(a Advice) { s.add(a.wrap(s.width)...) }

// joined adds parts with a separator between them. A line breaks only between two parts, if a part is not wider
// than the window itself. Then that part goes on with an indent of 2.
func (s *sheet) joined(separator string, parts ...[]span) {
	var open []span
	for _, p := range parts {
		next := slices.Concat(open, []span{plain(separator)}, p)
		switch {
		case open == nil:
			open = p
		case spansWidth(next) <= s.width:
			open = next
		default:
			s.text(2, open...)
			open = p
		}
	}
	if open != nil {
		s.text(2, open...)
	}
}

// columns sets two texts side by side. The second one begins at the column at.
func (s *sheet) columns(at int, left, right []string) {
	for i := range max(len(left), len(right)) {
		line := ""
		if i < len(left) {
			line = left[i]
		}
		if i < len(right) {
			line = padTo(line, at) + right[i]
		}
		s.add(line)
	}
}

func (s *sheet) String() string { return strings.Join(s.lines, "\n") }

// cellWidth is the number of columns that a text takes in a terminal. Style codes take none.
func cellWidth(s string) int { return ansi.StringWidth(s) }

func spansWidth(spans []span) int {
	n := 0
	for _, p := range spans {
		n += cellWidth(p.text)
	}
	return n
}

// padTo fills a line with spaces up to a width. It counts the columns of a terminal and not the letters.
func padTo(line string, width int) string {
	return line + strings.Repeat(" ", max(0, width-cellWidth(line)))
}

// besides gives a name that a bar, a value, limits or a price follow on the same line. If the name has a letter of Hebrew,
// Arabic or another script that runs from right to left, or the sign U+200F, then U+200E stands behind it. This sign has no
// width. Without it many terminals move what follows to the other side of the name.
func besides(name string) string {
	for _, r := range name {
		if class, _ := bidi.LookupRune(r); (unicode.IsLetter(r) || r == '\u200f') && (class.Class() == bidi.R || class.Class() == bidi.AL) {
			return name + "\u200e"
		}
	}
	return name
}

// wrapSpans breaks a text of several styles like wrapText. The width of a style code does not count, so
// the text is broken first and gets its colors after that.
func wrapSpans(width, hang int, spans ...span) []string { return wrapName(width, hang, 0, spans...) }

// wrapName is wrapSpans for a text that begins with a name. Beside its first lines, as many as beside says, stands
// something else.
func wrapName(width, hang, beside int, spans ...span) []string {
	text := ""
	for _, p := range spans {
		text += p.text
	}
	var lines []string
	for i, at := range lineBreaks(text, width, hang) {
		line, pos := "", 0
		if i > 0 {
			at[0] = at[1] - len(strings.TrimLeft(text[at[0]:at[1]], " ")) // each further line begins at its indent
			line = strings.Repeat(" ", min(hang, width/2))
		}
		for n, p := range spans {
			from, to := max(at[0], pos), min(at[1], pos+len(p.text))
			if from < to {
				part := text[from:to]
				if n == 0 && i < beside {
					part = besides(part)
				}
				line += p.style.Render(part)
			}
			pos += len(p.text)
		}
		lines = append(lines, line)
	}
	return lines
}

// wrapText breaks each line of a text that is wider than width cells. It cuts nothing: a break
// takes the place of the one space where it stands. In a word that is wider than the window it
// takes the place of nothing.
// The text must be clean, because a control code has no width.
func wrapText(text string, width int) string {
	if width <= 0 {
		width = 80 // no window size yet
	}
	var out []string
	for _, line := range strings.Split(text, "\n") {
		for _, at := range lineBreaks(line, width, 0) {
			out = append(out, line[at[0]:at[1]])
		}
	}
	return strings.Join(out, "\n")
}

// wrapPath breaks a text that ends with a path. A break stands behind a separator of the path if the line has one, so that
// the name of a file is whole if a line has room for it.
func wrapPath(text string, width int) []string {
	var lines []string
	for {
		breaks := lineBreaks(text, width, 0)
		if len(breaks) == 1 {
			return append(lines, text)
		}
		end, next := breaks[0][1], breaks[1][0]
		if at := strings.LastIndexAny(text[:end], "/\\"); at > 0 {
			end, next = at+1, at+1
		}
		lines, text = append(lines, text[:end]), text[next:]
	}
}

// lineBreaks gives the start and the end of each screen line of one line of text. The further lines
// are hang columns shorter, but not more than half of the width. A break before that column in the first line would
// win no room.
func lineBreaks(line string, width, hang int) [][2]int {
	hang = min(hang, width/2)
	var out [][2]int
	start, space, used := 0, -1, 0 // start of the open line, its last space, its width
	for pos := 0; pos < len(line); {
		cluster, w := ansi.FirstGraphemeCluster(line[pos:], ansi.GraphemeWidth)
		if used+w > width && pos > start {
			end, next := pos, pos
			switch {
			case cluster == " ":
				next = pos + 1
			case space >= 0 && strings.TrimLeft(line[start:space], " ") != "" && (len(out) > 0 || cellWidth(line[:space]) >= hang):
				end, next = space, space+1
			}
			if len(out) == 0 {
				width -= hang
			}
			out = append(out, [2]int{start, end})
			start, pos, space, used = next, next, -1, 0
			continue
		}
		if cluster == " " {
			space = pos
		}
		used += w
		pos += len(cluster)
	}
	return append(out, [2]int{start, len(line)})
}
