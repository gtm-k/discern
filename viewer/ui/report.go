package ui

// report.go makes the content of the report screen. A report has two forms:
//   - plain: every character of the file as text. A report of an older version, or one that was
//     changed later, can hold raw text of a web page, for example a false heading or a link.
//   - rich: Markdown with headings and bold text, only for a report that has not changed since
//     the features file of its run was written.

import (
	"crypto/sha256"
	"fmt"
	"math"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/charmbracelet/glamour"
	"github.com/charmbracelet/lipgloss"
	"github.com/charmbracelet/x/ansi"

	"discern/viewer/store"
)

// unchangedReport says if this reading of the report of a run has the SHA-256 that stands in the
// features file of the run. Then the report has not changed since that file was written. It does
// not say who wrote the two files, because each program that can write in the store can write both.
// r.Features is there only if the file passed every test, also the one of the comparison file.
func unchangedReport(r store.Run) bool {
	return r.Features != nil && r.Features.Files.Report == r.Report.SHA256
}

// reportScreen is what the report screen shows. It keeps the text and not the finished lines,
// so that the lines can be made again for another window size.
type reportScreen struct {
	message string // shown alone if there is no report
	text    string // the clean text of the report
	rich    bool
}

// reportContent makes the lines of the report screen for the present window.
func (m Model) reportContent() string {
	switch {
	case m.report.message != "":
		return wrapText(m.report.message, m.width)
	case m.report.rich:
		return renderMarkdown(m.report.text, m.width, m.style)
	}
	s := &sheet{width: m.columns()}
	if m.run.Entry.NotChecked == store.NewerFormat { // the command reindex would write the same file again
		s.advice(newerFormat)
	} else {
		s.advice(ReindexText("This report was not made by the present Discern. ", "To make it again", m.dir))
	}
	if cause := m.run.Entry.Cause; cause != "" {
		s.wrapped(cause)
	}
	s.wrapped("\n" + m.report.text)
	return s.String()
}

// Advice is a text of the viewer that can end with a command, which a person copies. The command has a field of its own. So a
// text of a page with the same words is broken like each other text.
type Advice struct {
	text    string // with a command it ends with "run:" or the like
	command string // empty if there is none
	below   string // a further line
}

// String gives the text for a place that breaks no lines.
func (a Advice) String() string { return strings.Join(a.wrap(math.MaxInt), "\n") }

// wrap breaks the text for a window. A command that has no room behind the text begins a line of its own. So it is whole if
// one line has the room.
func (a Advice) wrap(width int) []string {
	lines := strings.Split(wrapText(a.text, width), "\n")
	last := len(lines) - 1
	switch {
	case a.command == "":
	case cellWidth(lines[last]+" "+a.command) <= width:
		lines[last] += " " + a.command
	default:
		lines = append(lines, strings.Split(wrapText(a.command, width), "\n")...)
	}
	if a.below != "" {
		lines = append(lines, strings.Split(wrapText(a.below, width), "\n")...)
	}
	return lines
}

// newerFormat is the text for a file that only a newer viewer can read.
var newerFormat = Advice{text: strings.TrimSuffix(store.NewerFormat, " "+store.Rebuild), command: store.Rebuild}

// ReindexText puts the command that makes the outputs of the open store again behind a text.
// The command holds the full path, because the folder of the viewer is often not the folder of
// the tools.
//
// A person copies the command into a shell. Some signs, for example "$(", run something there
// also between quotation marks. So the path stands in the command only if each sign of it is
// harmless in every shell. Else the command and the path have a line each, so that a person who
// copies the whole line of the command copies no path.
func ReindexText(text, aim, dir string) Advice {
	a := runAdvice(dir)
	if a.below != "" {
		a.text = strings.TrimRight(text, " \n") + "\n" + a.text
	} else {
		a.text = text + aim + ", run:"
	}
	return a
}

// runAdvice gives the same command as a text of its own. It has a further line for a path that a shell could run.
func runAdvice(dir string) Advice {
	const command = "node tools/store.mjs reindex --store "
	if full, err := filepath.Abs(dir); err == nil {
		dir = full
	}
	if harmlessPath(dir) {
		return Advice{text: "Run:", command: command + "\"" + dir + "\""}
	}
	return Advice{text: "Run:", command: command + "<folder>", below: "The folder is: " + store.CleanText(dir)}
}

// harmlessPath is a list of what may stand in a command, so that a sign that nobody thought of
// is refused. An accent may be a character of its own after its letter. A variation selector is a
// mark like an accent, but nobody sees it. So a path that CleanText would change is refused too;
// CleanText keeps the form of an accent. A backslash at the end would take away the meaning of
// the quotation mark after it.
func harmlessPath(path string) bool {
	if store.CleanText(path) != path {
		return false
	}
	afterLetter := false
	for _, r := range path {
		switch {
		case unicode.IsLetter(r):
			afterLetter = true
		case unicode.IsMark(r) && afterLetter:
		case strings.ContainsRune("0123456789 /\\:._-()~", r):
			afterLetter = false
		default:
			return false
		}
	}
	return !strings.HasSuffix(path, "\\")
}

// renderMarkdown applies glamour's ANSI styling to the pre-rendered report markdown (display-only — no
// report content is authored here, preserving render.mjs as the single renderer). The text wraps at the
// width of the window. A code block does not, because a chart with broken lines cannot be read: the keys
// ← and → reach its end. Falls back to the plain text if styling fails, or for a very long word.
//
// The style is given and not detected here: detecting it asks the terminal for its color while
// the program reads the same terminal, and that can stop the screen for seconds.
func renderMarkdown(raw string, width int, style string) string {
	if width <= 0 {
		width = 80 // no window size yet
	}
	text, name, code := takeCode(raw)
	look := glamour.WithStandardStyle(style)
	if style == unknownBackground {
		look = glamour.WithStyles(ownColors())
	}
	render := func(columns int) (string, error) {
		r, err := glamour.NewTermRenderer(look, glamour.WithColorProfile(lipgloss.ColorProfile()),
			glamour.WithWordWrap(columns))
		if err != nil {
			return "", err
		}
		return r.Render(text)
	}
	// The words are measured in the finished text, because Markdown joins them: "aa<b >aa" shows as "aaaa".
	// Without a width this step breaks no lines, and then a long word costs little.
	whole, err := render(0)
	if err != nil {
		return wrapText(raw, width)
	}
	if slices.ContainsFunc(strings.Fields(ansi.Strip(whole)), func(word string) bool { return utf8.RuneCountInString(word) > longestWord }) {
		return wrapText("This report is shown as plain text, because it has a very long word.\n\n"+raw, width)
	}
	out, err := render(min(max(width-2, 1), 120)) // small right margin
	if err != nil {
		return wrapText(raw, width)
	}
	var lines []string
	for _, l := range strings.Split(onlyStyleCodes(out), "\n") {
		if c, ok := codeLine(ansi.Strip(l), name, code); ok {
			lines = append(lines, strings.TrimRight("  "+c, " "))
			continue
		}
		// The Markdown step does not break a word that is wider than the window.
		lines = append(lines, strings.Split(ansi.Hardwrap(l, width, true), "\n")...)
	}
	return strings.Join(lines, "\n")
}

// longestWord is the number of characters without a space between them that the Markdown step breaks into lines. Its
// time grows with the square of this number: a word of 50,000 letters needs minutes.
const longestWord = 2000

var fence = regexp.MustCompile("^ {0,3}(`{3,}|~{3,})([^`]*)$")

// takeCode puts a short name in the place of each line inside a code block, because the Markdown step
// would break a long one. The name with the number of the line stands nowhere else in the text, because it is
// the start of the checksum of the text. It is short for each text: a long one would make the same step slow.
func takeCode(raw string) (text, name string, code []string) {
	name = fmt.Sprintf("%.4x", sha256.Sum256([]byte(raw)))
	lines, open := strings.Split(raw, "\n"), ""
	for i, l := range lines {
		m := fence.FindStringSubmatch(l)
		switch {
		case open == "" && m != nil:
			open = m[1]
		case open == "":
		case m != nil && strings.HasPrefix(m[1], open) && strings.TrimSpace(m[2]) == "":
			open = ""
		default:
			lines[i] = name + strconv.Itoa(len(code))
			code = append(code, l)
		}
	}
	return strings.Join(lines, "\n"), name, code
}

// codeLine gives the line of code that a line of the finished text stands for, if it is a name of takeCode.
func codeLine(line, name string, code []string) (string, bool) {
	at, ok := strings.CutPrefix(strings.TrimSpace(line), name)
	n, err := strconv.ParseUint(at, 10, 32) // it takes no sign, so no number below 0
	if !ok || err != nil || n >= uint64(len(code)) {
		return "", false
	}
	return code[n], true
}

var styleCode = regexp.MustCompile("^\x1b\\[[0-9;:]*m$")

// onlyStyleCodes removes each code from finished terminal text that is not a line break or a
// color or style code. The text of a report cannot add a style code: store.CleanReport leaves
// no control code in it and no reference that stands for one.
func onlyStyleCodes(s string) string {
	var b strings.Builder
	var state byte
	for len(s) > 0 {
		seq, _, n, next := ansi.DecodeSequence(s, state, nil)
		if n <= 0 {
			break
		}
		state, s = next, s[n:]
		if seq == "\n" || styleCode.MatchString(seq) || store.CleanText(seq) == seq {
			b.WriteString(seq)
		}
	}
	return b.String()
}

// countRows names a number of rows in words that fit it.
func countRows(rows []string, one, more string) string {
	if len(rows) == 1 {
		return one
	}
	return fmt.Sprintf(more, len(rows))
}

// ProblemText names every row of the index that is not in the list, each with the reason, and
// then the command that makes the list again.
func ProblemText(rows []string, dir string) Advice {
	text := countRows(rows, "1 row of index.json cannot be shown:", "%d rows of index.json cannot be shown:")
	return ReindexText(text+"\n\n"+strings.Join(rows, "\n")+"\n\n", "To make the list again", dir)
}

// leastTable is the smallest height of the list: its head and two runs.
const leastTable = 3

// signLegend says what the sign before a need means.
var signLegend = []string{"! warning about the pick", "* warning about the record only", "? Discern does not know", "no sign: no broken rule"}

// room is the number of lines between the smallest list and the help line.
func (m Model) room() int {
	if m.height <= 0 {
		return math.MaxInt // no window size yet
	}
	room := m.height - leastTable - len(m.helpLines())
	if m.state == filterView {
		room-- // the line of the filter stands above the list
	}
	return room
}

// listFoot are the lines below the list: what the signs mean, the notes and the help line. In a very low
// window the runs count more than the meaning of the signs, which docs/viewer.md has too.
func (m Model) listFoot() []string {
	s := &sheet{width: m.columns()}
	var parts [][]span
	for _, p := range signLegend {
		parts = append(parts, []span{plain(p)})
	}
	s.joined("   ", parts...)
	foot := m.noteLines()
	if len(foot)+len(s.lines) <= m.room() {
		foot = append(s.lines, foot...)
	}
	return append(foot, faint(m.helpLines())...)
}

// noteLines say how many rows of the index are missing, and what the filter found. The rows themselves
// stand on a page of their own, so that they never push the list out of a low window.
func (m Model) noteLines() []string {
	found := m.filterLines()
	if len(m.problems) == 0 {
		return found
	}
	count := countRows(m.problems, "1 row cannot be shown, p names it.", "%d rows cannot be shown, p names them.")
	if m.state == filterView { // here the key p is a letter of the filter
		count = countRows(m.problems, "1 row cannot be shown.", "%d rows cannot be shown.")
	}
	lines := ReindexText(count+" ", "To make the list again", m.dir).wrap(m.columns())
	if len(lines) > m.room()-len(found) {
		lines = strings.Split(wrapText(count, m.width), "\n") // the page behind p has the command too
	}
	return append(lines, found...)
}

// filterLines says how many runs the filter found, and how many reports it could not search. The
// words of the filter are not printed with %q, which would show a mark of Hebrew text as a code.
func (m Model) filterLines() []string {
	q := strings.TrimSpace(store.CleanText(m.filter.Value()))
	if q == "" {
		return nil
	}
	q = besides(q) // a number can stand behind it on the line
	text := fmt.Sprintf("Runs that match \"%s\": %d of %d.", q, len(m.filtered), len(m.entries))
	if len(m.filtered) == 0 {
		text = fmt.Sprintf("No run matches \"%s\".", q)
	}
	switch m.unread {
	case 0:
	case 1:
		text += " 1 report could not be searched."
	default:
		text += fmt.Sprintf(" %d reports could not be searched.", m.unread)
	}
	if m.reports.Partial() {
		text += " Partial search. Only the first 1,000,000 bytes of long reports were searched."
	}
	return strings.Split(wrapText(text, m.width), "\n")
}

// sideStep is the number of columns that ← and → move a report.
const sideStep = 10
