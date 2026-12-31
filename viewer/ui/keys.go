package ui

import (
	"strings"

	"github.com/charmbracelet/bubbles/key"
	"github.com/charmbracelet/bubbles/table"
	"github.com/charmbracelet/bubbles/viewport"
)

// keyHelp is one entry of the help line. A test compares the keys with the table in docs/viewer.md, and with
// the keys that really do something on each screen.
type keyHelp struct {
	keys []string
	does string
	when func(Model) bool // nil if the key always works on this screen
}

// Entries that more than one screen has.
var (
	scrollKeys = []keyHelp{{keys: []string{"↑", "↓"}, does: "scroll"}, {keys: []string{"pgup", "pgdn"}, does: "page"}}
	quitKey    = keyHelp{keys: []string{"ctrl+c"}, does: "quit"}
)

var screenKeys = map[state][]keyHelp{
	listView: {
		{keys: []string{"↑", "↓"}, does: "move"},
		{keys: []string{"pgup", "pgdn"}, does: "page"},
		{keys: []string{"home", "end"}, does: "first or last"},
		{keys: []string{"enter", "c"}, does: "compare"},
		{keys: []string{"/"}, does: "filter"},
		{keys: []string{"p"}, does: "rows left out", when: func(m Model) bool { return len(m.problems) > 0 }},
		{keys: []string{"q", "ctrl+c"}, does: "quit"},
	},
	filterView: {
		{keys: []string{"type"}, does: "to filter"},
		{keys: []string{"enter", "esc"}, does: "apply"},
		quitKey,
	},
	compareView: append(scrollKeys[:2:2],
		keyHelp{keys: []string{"tab"}, does: "next rivals", when: func(m Model) bool { return m.canTab() }},
		keyHelp{keys: []string{"1-4"}, does: "sort the table", when: func(m Model) bool { return m.comparison != nil && !m.radarOn }},
		keyHelp{keys: []string{"r"}, does: "radar on or off", when: func(m Model) bool { return hasRadar(m.comparison) }},
		keyHelp{keys: []string{"enter"}, does: "report", when: func(m Model) bool { return m.run.Entry.ID != "" }},
		keyHelp{keys: []string{"esc", "q"}, does: "back to list"},
		quitKey,
	),
	detailView: append(scrollKeys[:2:2],
		keyHelp{keys: []string{"←", "→"}, does: "sideways", when: func(m Model) bool { return m.beyond > 0 }},
		keyHelp{keys: []string{"c"}, does: "comparison"},
		keyHelp{keys: []string{"esc", "q"}, does: "back"},
		quitKey,
	),
	problemView: append(scrollKeys[:2:2],
		keyHelp{keys: []string{"esc", "q", "p"}, does: "back to list"},
		quitKey,
	),
}

// helpLines name each key that works on the open screen. A line breaks only between two entries.
func (m Model) helpLines() []string {
	s := &sheet{width: m.columns()}
	var parts [][]span
	for i, k := range screenKeys[m.state] {
		if k.when != nil && !k.when(m) {
			continue
		}
		text := strings.Join(k.keys, "/") + " " + k.does
		if i < len(screenKeys[m.state])-1 {
			text += " ·"
		}
		parts = append(parts, []span{plain(text)})
	}
	s.joined(" ", parts...)
	return s.lines
}

// The components know more keys than the help line has room for. They get only the ones that it names, so
// that no key does something that no text says.
var (
	bind        = func(name string) key.Binding { return key.NewBinding(key.WithKeys(name)) }
	listKeyMap  = table.KeyMap{LineUp: bind("up"), LineDown: bind("down"), PageUp: bind("pgup"), PageDown: bind("pgdown"), GotoTop: bind("home"), GotoBottom: bind("end")}
	pagerKeyMap = viewport.KeyMap{Up: bind("up"), Down: bind("down"), PageUp: bind("pgup"), PageDown: bind("pgdown")}
)
