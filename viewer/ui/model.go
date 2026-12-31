// Package ui implements the terminal viewer for Discern run history.
//
// It is a bubbletea program with these states: a list of runs (a bubbles table), a filter prompt
// that narrows the list (a bubbles textinput), the comparison of one run, its report, and the rows of
// the index that cannot be shown (each in a bubbles viewport).
//
// Architecture boundary: the report markdown is PRE-RENDERED by the Node
// renderer (render.mjs) and read via store.Reports, which removes control codes.
// glamour is used here ONLY as a terminal display renderer — it applies ANSI
// styling to that already-rendered markdown string. No report content, headings,
// or fields are constructed in Go; this preserves the single-renderer boundary.
//
// Text safety: every text of a store is cleaned in package store when it is read,
// so nothing here has to clean it again.
package ui

import (
	"fmt"
	"slices"
	"strings"

	"github.com/charmbracelet/bubbles/table"
	"github.com/charmbracelet/bubbles/textinput"
	"github.com/charmbracelet/bubbles/viewport"
	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/lipgloss"
	"github.com/charmbracelet/x/ansi"

	"discern/viewer/store"
)

// state is the current screen the model is displaying.
type state int

const (
	listView state = iota
	detailView
	filterView
	compareView
	problemView
)

var helpStyle = lipgloss.NewStyle().Faint(true)

// Model is the bubbletea model for the viewer. It uses VALUE receivers
// throughout: Update returns the value `m` (not `&m`) so that callers can
// type-assert the result back to `Model`.
type Model struct {
	state state

	dir      string        // directory holding index.json + run reports
	entries  []store.Entry // full, unfiltered set
	filtered []store.Entry // current view (rows in the table mirror this)

	table    table.Model
	viewport viewport.Model
	filter   textinput.Model

	reports  *store.Reports                            // the texts of the reports, for the filter only
	unread   int                                       // reports that the filter could not search
	open     func(dir string, e store.Entry) store.Run // reads the files of the run that a person opens
	report   reportScreen                              // what detailView shows
	fits     func(store.Run) bool                      // decides between the two forms of a report
	style    string                                    // glamour style of the rich form
	problems []string                                  // rows of the index that are not in the list

	// Comparison view state. run is the last reading of the files of the open run. comparison is its
	// comparison file (nil if there is none); compareErr then holds a message for the place of the table.
	run        store.Run
	comparison *store.Comparison
	compareErr Advice
	page       int  // page of rivals in the chart
	sortCol    int  // 0 = status-grouped default; 1..4 = sort by that axis desc
	radarOn    bool // radar in place of the chart and the table
	rivalIdx   int  // index into eligibleRivals for the radar's second series

	parts  []int // the lines where the parts of the open screen begin
	beyond int   // columns of the longest line of the open screen that the window does not show
	aside  int   // how far to the right the person has moved the open screen
	place  place // where the person has scrolled to on the open screen
	left   place // the same for the comparison screen while its report is open

	ready  bool // viewport has received a real size at least once
	width  int
	height int
}

// New constructs a Model in listView holding every entry, with the table
// populated from those entries and empty detail/filter components.
func New(dir string, es []store.Entry) Model {
	t := table.New(
		table.WithFocused(true),
		table.WithHeight(15),
		table.WithKeyMap(listKeyMap),
	)

	ti := textinput.New()
	ti.Placeholder = "filter…"
	ti.Prompt = "/ "

	vp := viewport.New(80, 20)
	vp.KeyMap = pagerKeyMap

	m := Model{
		state:    listView,
		dir:      dir,
		entries:  es,
		filtered: es,
		table:    t,
		viewport: vp,
		filter:   ti,
		reports:  store.NewReports(dir),
		open:     store.OpenRun,
		fits:     unchangedReport,
	}
	m.fillTable()
	return m.WithStyle("dark")
}

// WithStyle sets the colors of all screens: "dark", "light", "notty" (no colors) or a value of DetectStyle. Another
// name changes nothing.
func (m Model) WithStyle(name string) Model {
	if !terminalStyles[name] {
		return m
	}
	m.style = name
	c := colorsOf(name)
	m.filter.PlaceholderStyle = c.hint
	m.table.SetStyles(table.Styles{
		Header: c.strong.Padding(0, 1),
		Cell:   lipgloss.NewStyle().Padding(0, 1),
		// The sign ">" shows the selected row also in a terminal without colors.
		Selected: c.accent.Inherit(c.strong).Transform(func(row string) string { return ">" + strings.TrimPrefix(row, " ") }),
	})
	return m
}

// WithProblems sets the messages about rows of the index that could not be used. The list
// shows them, so that a missing run is not a silent one.
func (m Model) WithProblems(rows []string) Model {
	m.problems = rows
	m.fitList()
	return m
}

// Init implements tea.Model. The viewer drives itself from key/size messages,
// so no startup command is needed.
func (m Model) Init() tea.Cmd {
	return nil
}

// Update implements tea.Model. It dispatches on the current state and returns
// the updated model BY VALUE.
func (m Model) Update(msg tea.Msg) (tea.Model, tea.Cmd) {
	if ws, ok := msg.(tea.WindowSizeMsg); ok {
		m = m.resize(ws.Width, ws.Height)
		return m, nil
	}

	switch m.state {
	case listView:
		return m.updateList(msg)
	case detailView:
		return m.updateDetail(msg)
	case filterView:
		return m.updateFilter(msg)
	case compareView:
		return m.updateCompare(msg)
	case problemView:
		return m.updateProblems(msg)
	}
	return m, nil
}

func (m Model) updateList(msg tea.Msg) (tea.Model, tea.Cmd) {
	if key, ok := msg.(tea.KeyMsg); ok {
		switch key.String() {
		case "ctrl+c", "q":
			return m, tea.Quit
		case "/":
			m.setState(filterView)
			m.reports.Retry()
			m.applyFilter()
			cmd := m.filter.Focus()
			return m, cmd
		case "p":
			if len(m.problems) > 0 {
				m.setState(problemView)
				m.show(m.problemSheet())
			}
			return m, nil
		case "enter", "c":
			// Enter opens the comparison GRID first (the scannable overview); the
			// prose report is reached from the grid via Enter.
			return m.openCompare()
		}
	}
	var cmd tea.Cmd
	m.table, cmd = m.table.Update(msg)
	return m, cmd
}

func (m Model) updateDetail(msg tea.Msg) (tea.Model, tea.Cmd) {
	if key, ok := msg.(tea.KeyMsg); ok {
		switch key.String() {
		case "ctrl+c":
			return m, tea.Quit
		case "esc", "q":
			// Back to the comparison screen of the same run, at the place where the person left it.
			m.setState(compareView)
			m.aside = 0
			m.place = m.left
			m.rewrap(compareSheet(m))
			return m, nil
		case "c":
			return m.openCompare()
		case "left", "right":
			at := min(m.aside, m.beyond) // the column on the screen
			to := min(at+sideStep, m.beyond)
			if key.String() == "left" {
				to = max(0, at-sideStep)
			}
			if to != at { // a key that moves nothing keeps the column for a smaller window
				m.aside = to
				m.viewport.SetXOffset(to)
			}
			return m, nil
		}
	}
	return m.scroll(msg)
}

// updateCompare handles the keys of the comparison screen. `r` opens and closes the radar, if the
// run has two series for it. `tab` shows the next rivals, `1` to `4` sort the table, `enter` opens
// the report of the same run, and `q` and `esc` go back to the list. The keys that scroll go to the
// viewport, so that the removed rows at the end of a large run can be reached.
func (m Model) updateCompare(msg tea.Msg) (tea.Model, tea.Cmd) {
	key, ok := msg.(tea.KeyMsg)
	if !ok {
		return m.scroll(msg) // for example the mouse wheel
	}
	switch key.String() {
	case "ctrl+c":
		return m, tea.Quit
	case "esc", "q":
		m.showList()
		return m, nil
	case "enter":
		// Open the full prose report for the run currently being compared. The
		// table cursor is unchanged while in compareView, so openDetail targets
		// the same run.
		if m.run.Entry.ID != "" {
			return m.openDetail()
		}
		return m, nil
	case "r":
		if hasRadar(m.comparison) {
			m.radarOn = !m.radarOn
			s := compareSheet(m)
			m.show(s)
			m.goTo(s.radarAt)
		}
		return m, nil
	case "tab":
		if m.canTab() {
			m.nextRivals()
		}
		return m, nil
	case "1", "2", "3", "4":
		if m.comparison != nil && !m.radarOn {
			m.sortCol = int(key.String()[0] - '0')
			s := compareSheet(m)
			m.replace(s)
			m.goTo(s.tableAt)
		}
		return m, nil
	}
	// Everything else scrolls the content (keeps bottom-sorted removed rows reachable).
	return m.scroll(msg)
}

// pages is the number of pages of rivals in the chart. A run with no chart has one.
func (m Model) pages() int {
	if m.run.Features == nil {
		return 1
	}
	return rivalPages(m.run.Features.Table)
}

// canTab reports whether there are more rivals than the open screen shows.
func (m Model) canTab() bool {
	if m.radarOn {
		return len(eligibleRivals(m.comparison)) > 1
	}
	return m.pages() > 1
}

// nextRivals shows the next page of rivals, and after the last page the first one again. In the radar it
// is the next rival. If the person does not see what has changed, the chart comes to the top of the window. In the
// radar the name of the rival comes into the window, because the drawing does not say which product is which.
func (m *Model) nextRivals() {
	before := m.viewport.View()
	if m.radarOn {
		m.rivalIdx = (m.rivalIdx + 1) % len(eligibleRivals(m.comparison))
	} else {
		m.page = (m.page + 1) % m.pages()
	}
	s := compareSheet(*m)
	m.replace(s)
	top, height := m.viewport.YOffset, m.viewport.Height
	switch {
	case m.radarOn && (s.rivalAt < top || s.rivalEnd > top+height):
		top = min(s.rivalAt, max(s.radarAt, s.rivalEnd-height))
	case !m.radarOn && (top >= s.chartEnd || top+height/2 < s.chartAt || m.viewport.View() == before):
		top = s.chartAt
	}
	m.goTo(top)
}

func (m Model) updateFilter(msg tea.Msg) (tea.Model, tea.Cmd) {
	if key, ok := msg.(tea.KeyMsg); ok {
		switch key.String() {
		case "ctrl+c":
			return m, tea.Quit
		case "enter", "esc":
			// Apply the current filter and return to the list.
			m.filter.Blur()
			m.setState(listView)
			return m, nil
		}
	}

	var cmd tea.Cmd
	before := m.filter.Value()
	m.filter, cmd = m.filter.Update(msg)
	if m.filter.Value() == before {
		return m, cmd // for example the cursor blinks: read no file for that
	}

	m.applyFilter()
	return m, cmd
}

// applyFilter searches with the present words and puts the runs that it finds into the list.
func (m *Model) applyFilter() {
	m.unread = 0
	m.filtered = store.Filter(m.entries, m.filter.Value(), func(e store.Entry, q string) bool {
		found, err := m.reports.Has(e, q)
		if err != nil {
			m.unread++
		}
		return found
	})
	before := len(m.table.Rows())
	m.fillTable()
	m.fitList()
	if len(m.filtered) != before {
		m.selectRow(m.table.Cursor())
	}
}

// selectRow puts the cursor of the list on row n, or on the first one for a number below 0, and moves the
// list so that the row is on the screen. The table itself does that only for a step of its cursor. It does not do
// that after a change of its rows or its height.
func (m *Model) selectRow(n int) {
	m.table.GotoTop()
	m.table.MoveDown(max(0, n))
}

// showList goes back from an open run to the list. The run was read again, so its texts can have
// changed, and the filter is applied again. The run stays selected if it is still in the list. If not,
// the first row is. The list keeps no file of the run: a store can have many large ones.
func (m *Model) showList() {
	open, _ := m.selected()
	m.setState(listView)
	m.run, m.comparison, m.report = store.Run{}, nil, reportScreen{}
	m.viewport.SetContent("")
	m.applyFilter()
	n := max(0, slices.IndexFunc(m.filtered, func(e store.Entry) bool { return e.ID == open.ID }))
	if n != m.table.Cursor() { // else the list stays where it was
		m.selectRow(n)
	}
}

// updateProblems scrolls the page with the rows of the index that cannot be shown.
func (m Model) updateProblems(msg tea.Msg) (tea.Model, tea.Cmd) {
	if key, ok := msg.(tea.KeyMsg); ok {
		switch key.String() {
		case "ctrl+c":
			return m, tea.Quit
		case "esc", "q", "p":
			m.setState(listView)
			return m, nil
		}
	}
	return m.scroll(msg)
}

func (m Model) problemSheet() *sheet {
	s := &sheet{width: m.columns()}
	s.advice(ProblemText(m.problems, m.dir))
	return s
}

// setState goes to a screen. The lines below the list depend on the screen, so the list gets its height here too, and no
// way to it can forget that.
func (m *Model) setState(s state) {
	m.state = s
	m.fitList()
}

// textSheet is a screen with finished lines.
func textSheet(text string) *sheet { return &sheet{lines: strings.Split(text, "\n")} }

// openDetail loads the selected entry's pre-rendered report into the viewport and switches to
// detailView. A missing or unreadable report is shown as a message in the viewport — it never
// panics and never blocks the transition.
func (m Model) openDetail() (tea.Model, tea.Cmd) {
	m.left = m.place
	m.setState(detailView)
	m.report = reportScreen{message: "No entry selected."}
	if entry, ok := m.selected(); ok {
		run := m.readRun(entry)
		// One reading gives the text and the checksum that decides about its form.
		m.report = reportScreen{text: run.Report.Text(), rich: m.fits(run)}
		if run.ReportErr != nil {
			m.report = reportScreen{message: fmt.Sprintf("Could not read report %q: %v", entry.MD, run.ReportErr)}
		}
	}
	m.show(textSheet(m.reportContent()))
	return m, nil
}

// show puts a screen into the scroll area and goes to its start.
func (m *Model) show(s *sheet) {
	m.aside = 0
	m.replace(s)
	m.goTo(0)
}

// goTo scrolls to a line because of a key of the person, who is at this place then.
func (m *Model) goTo(line int) {
	m.viewport.SetYOffset(line)
	m.place = place{m.viewport.YOffset, m.parts, m.viewport.TotalLineCount()}
}

// scroll gives a message to the scroll area.
func (m Model) scroll(msg tea.Msg) (tea.Model, tea.Cmd) {
	var cmd tea.Cmd
	before := m.viewport.YOffset
	if m.viewport, cmd = m.viewport.Update(msg); m.viewport.YOffset != before {
		m.goTo(m.viewport.YOffset)
	}
	return m, cmd
}

// replace puts other lines of the open screen into the scroll area, which gets the lines of the window that
// the help leaves free.
func (m *Model) replace(s *sheet) {
	text := s.String()
	m.parts, m.beyond = s.parts, max(0, lipgloss.Width(text)-m.columns())
	m.viewport.Width = m.columns()
	if m.ready {
		m.viewport.Height = max(1, m.height-len(m.helpLines()))
	}
	m.viewport.SetContent(text)
	m.viewport.SetYOffset(m.viewport.YOffset)
	m.viewport.SetXOffset(m.aside) // only as far to the right as the new lines go
}

// rewrap shows the open screen for another window. The reader stays at the same place of the same part. The place itself does not
// change: a terminal sends many sizes while a person drags the edge of a window, and each one would round it down again.
func (m *Model) rewrap(s *sheet) {
	m.replace(s)
	m.viewport.SetYOffset(m.place.in(m.parts, m.viewport.TotalLineCount()))
}

// place is a line of a screen, with the parts and the number of the lines that the screen had when the person went there.
type place struct {
	line  int
	parts []int
	end   int
}

// in gives the line of the same place on a screen with other lines.
func (p place) in(parts []int, end int) int {
	old := p.parts
	if len(parts) != len(old) {
		parts, old = nil, nil
	}
	i := 0
	for i < len(old) && old[i] <= p.line {
		i++
	}
	bounds := func(parts []int, end int) (start, lines int) {
		all := slices.Concat([]int{0}, parts, []int{end})
		return all[i], all[i+1] - all[i]
	}
	start, lines := bounds(old, p.end)
	newStart, newLines := bounds(parts, end)
	return newStart + (p.line-start)*newLines/max(1, lines)
}

// readRun reads the files of a run now, because finish or reindex can have made them new since
// the list was read. Its row, its comparison and the text for the filter take the new values too, so
// that no two screens show two different readings.
func (m *Model) readRun(entry store.Entry) store.Run {
	run := m.open(m.dir, entry)
	take := func(es []store.Entry) []store.Entry {
		es = slices.Clone(es) // the caller of New still holds the old list
		for i := range es {
			if es[i].ID == entry.ID {
				es[i] = run.Entry
			}
		}
		return es
	}
	m.entries, m.filtered = take(m.entries), take(m.filtered)
	m.fillTable()
	m.reports.Update(entry, run.Report, run.ReportErr)

	m.run = run
	m.takeComparison(run.Comparison)
	if m.page >= m.pages() {
		m.page = 0
	}
	m.compareErr = Advice{}
	switch {
	case run.CompareUnread: // only a file that the row names is read here
		m.compareErr.text = fmt.Sprintf("Could not read comparison %q: %v", *entry.Compare, run.CompareErr)
	case run.CompareErr != nil && run.Features != nil:
		m.compareErr = ReindexText(fmt.Sprintf("The comparison of this run cannot be shown: %v\n", run.CompareErr), "To make it again", m.dir)
	case run.CompareErr != nil: // the command stands at the top of the screen already
		m.compareErr.text = fmt.Sprintf("The comparison of this run cannot be shown: %v", run.CompareErr)
	case run.Comparison == nil && run.Features != nil && run.Features.Table != nil: // the chart stands above
		m.compareErr.text = "This run has no table of all products."
	case run.Comparison == nil:
		m.compareErr.text = "This run has no comparison."
	}
	return run
}

// takeComparison puts the comparison of a new reading in the place of the old one. The radar stays
// on only if the new one has two series for it, and the chosen rival stays if it is still a rival.
func (m *Model) takeComparison(c *store.Comparison) {
	chosen := ""
	if m.comparison != nil {
		if rivals := eligibleRivals(m.comparison); m.rivalIdx < len(rivals) {
			chosen = rivals[m.rivalIdx].Product
		}
	}
	m.comparison, m.rivalIdx = c, 0
	m.radarOn = m.radarOn && hasRadar(c)
	if c == nil {
		return
	}
	m.rivalIdx = defaultRivalIdx(c)
	for i, r := range eligibleRivals(c) {
		if r.Product == chosen {
			m.rivalIdx = i
		}
	}
}

// selected returns the run that the cursor of the list stands on, if there is one.
func (m Model) selected() (store.Entry, bool) {
	cursor := m.table.Cursor()
	if cursor < 0 || cursor >= len(m.filtered) {
		return store.Entry{}, false
	}
	return m.filtered[cursor], true
}

// openCompare reads the files of the selected run and switches to compareView. It always opens: what is
// missing or cannot be read stands on the screen as a message. The page of rivals, the order and the radar
// begin again, with the rival of the radar that the comparison file names.
func (m Model) openCompare() (tea.Model, tea.Cmd) {
	m.setState(compareView)
	m.takeComparison(nil) // no radar and no rival of the run before
	m.run, m.compareErr, m.page, m.sortCol = store.Run{}, Advice{}, 0, 0

	if entry, ok := m.selected(); ok {
		m.readRun(entry)
	}
	m.show(compareSheet(m))
	return m, nil
}

// defaultRivalIdx returns the index (within eligibleRivals) of the sidecar's
// default radar rival — radar_default.series[1] — or 0 when absent.
func defaultRivalIdx(c *store.Comparison) int {
	if len(c.RadarDefault.Series) < 2 {
		return 0
	}
	rivals := eligibleRivals(c)
	for i, r := range rivals {
		if r.Product == c.RadarDefault.Series[1] {
			return i
		}
	}
	return 0
}

// View implements tea.Model. It renders the component matching the current state.
func (m Model) View() string {
	switch m.state {
	case filterView:
		return m.filter.View() + "\n" + m.listBody()
	case listView:
		return m.listBody()
	}
	return m.viewport.View() + "\n" + strings.Join(faint(m.helpLines()), "\n")
}

func faint(lines []string) []string {
	out := make([]string, len(lines))
	for i, l := range lines {
		out[i] = helpStyle.Render(l)
	}
	return out
}

// listBody is the table with the lines below it.
func (m Model) listBody() string {
	return strings.Join(append([]string{m.table.View()}, m.listFoot()...), "\n")
}

// fitList gives the table the lines that the texts below it leave free. Another screen has other lines there, so the table
// waits until the list is open again.
func (m *Model) fitList() {
	if !m.ready || m.state != listView && m.state != filterView {
		return // no window size yet, or no list
	}
	free := m.height - len(m.listFoot())
	if m.state == filterView {
		free-- // the line of the filter stands above the table
	}
	before := m.table.Height()
	m.table.SetHeight(max(free, leastTable))
	if m.table.Height() != before {
		m.selectRow(m.table.Cursor())
	}
}

// resize sizes the table and viewport to the terminal and makes the open screen again,
// because its lines were made for the old width. Defensive against tiny terminals.
func (m Model) resize(w, h int) Model {
	m.width = w
	m.height = h
	m.ready = true

	m.table.SetWidth(w)
	m.fitList()
	m.fillTable()
	at := m.filter.Position()
	m.filter.Width = max(1, w-cellWidth(m.filter.Prompt)-1) // one column for the cursor behind the text
	m.filter.CursorEnd()                                    // the field takes a new width only when its cursor moves
	m.filter.SetCursor(at)

	switch m.state {
	case detailView:
		m.rewrap(textSheet(m.reportContent()))
	case compareView:
		m.rewrap(compareSheet(m))
	case problemView:
		m.rewrap(m.problemSheet())
	}
	return m
}

// columns is the width of the window, also before its size is known.
func (m Model) columns() int {
	if m.width <= 0 {
		return 80
	}
	return m.width
}

// columns returns the columns of the list for a width of the window. The date and the need always stand there. A
// column with the width 0 is left out. The outcome gets the width of the longest one in the list, but not more than
// half of the room that the need, the outcome and the pick have together.
func columns(total int, es []store.Entry) []table.Column {
	if total <= 0 {
		total = 80
	}
	const gap = 2 // one space at each side of a cell
	date, outcome, pick, confidence := 10, 0, 0, 0
	free := total - date - 2*gap
	if total >= 105 {
		confidence = 10
		free -= confidence + gap
	}
	if total >= 90 {
		free -= gap
	}
	if total >= 70 {
		free -= gap
		for _, e := range es {
			outcome = max(outcome, cellWidth(firstPart(e.Outcome)))
		}
		outcome = max(24, min(outcome, free/2))
		free -= outcome
	}
	if total >= 90 {
		pick = free * 2 / 5
	}
	return []table.Column{
		{Title: "date", Width: date},
		{Title: "  need", Width: max(1, free-pick)},
		{Title: "outcome", Width: outcome},
		{Title: "pick", Width: pick},
		{Title: "confidence", Width: confidence},
	}
}

// fillTable puts the runs into the table, for the present window. It cuts each cell that is too long. The table would do that
// too, but it counts some signs as narrower than a terminal shows them, for example a flag, and then the sign "…" is lost.
func (m *Model) fillTable() {
	columns, all := columns(m.width, m.entries), rows(m.filtered)
	for _, row := range all {
		for i, cell := range row {
			row[i] = besides(ansi.Truncate(cell, columns[i].Width, "…"))
		}
	}
	m.table.SetColumns(columns)
	m.table.SetRows(all)
}

// rows converts entries into table rows: date · sign and need · outcome · pick · confidence.
func rows(es []store.Entry) []table.Row {
	out := make([]table.Row, 0, len(es))
	for _, e := range es {
		pick, confidence, sign := "", "", " "
		if e.Pick != nil {
			pick = *e.Pick
		}
		if e.Confidence != nil {
			confidence = twoDecimals(*e.Confidence)
		}
		if e.Sign != "" {
			sign = e.Sign
		}
		date, _, _ := strings.Cut(e.Timestamp, "T")
		out = append(out, table.Row{firstPart(date), sign + " " + firstPart(e.Need), firstPart(e.Outcome), firstPart(pick), confidence})
	}
	return out
}

// firstPart shortens a very long text. A cell of the list shows less of it, and the table looks at the whole
// text of a cell each time that it draws the row.
func firstPart(text string) string {
	const most = 1000
	if len(text) <= most {
		return text
	}
	n := 0
	for at := range text {
		if n == most {
			return text[:at] + "…"
		}
		n++
	}
	return text
}
