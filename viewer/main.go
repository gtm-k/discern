// Command discern-view is the single-binary terminal viewer for Discern run history.
// It loads a store directory and launches an interactive bubbletea UI.
//
// Usage:
//
//	discern-view [--store <dir>] [--style auto|dark|light|notty]
//
// Flags:
//
//	--store   path to the store directory (default: ./store)
//	--style   colors of all screens (default: auto, which asks the terminal one time). A terminal of
//	          Windows gives no answer, and most in tmux or screen give none. There auto has colors that
//	          can be read on a dark and on a light background, and each text has the color of the
//	          terminal itself.
package main

import (
	"errors"
	"flag"
	"fmt"
	"os"

	tea "github.com/charmbracelet/bubbletea"

	"discern/viewer/store"
	"discern/viewer/ui"
)

func main() {
	dir := flag.String("store", "./store", "path to the store directory")
	style := flag.String("style", "auto", "colors of all screens: auto, dark, light or notty (no colors). auto asks the terminal for its background; on Windows, and in tmux or screen without COLORFGBG, it has colors for both kinds")
	flag.Parse()

	switch *style {
	case "auto":
		// Ask now: a running program and this question would read the same terminal.
		*style = ui.DetectStyle()
	case "dark", "light", "notty":
	default:
		fmt.Fprintf(os.Stderr, "discern-view: --style must be auto, dark, light or notty, not %q\n", *style)
		os.Exit(2)
	}

	model, text, code := start(*dir)
	if text != "" {
		out := os.Stdout
		if code != 0 {
			out = os.Stderr
		}
		fmt.Fprint(out, text)
		os.Exit(code)
	}

	p := tea.NewProgram(model.WithStyle(*style), tea.WithAltScreen())
	if _, err := p.Run(); err != nil {
		fmt.Fprintf(os.Stderr, "discern-view: UI error: %v\n", err)
		os.Exit(1)
	}
}

// start loads the store and makes the first screen. If there is nothing to show, it gives a
// text and the exit code instead. A list that is damaged, or that has no row to show, comes with
// the command that makes it again from the files of the runs.
func start(dir string) (model ui.Model, text string, code int) {
	entries, err := store.Load(dir)
	var left *store.RowsError
	var damaged *store.DamagedError
	switch {
	case errors.As(err, &damaged):
		return model, ui.ReindexText("discern-view: "+damaged.Error()+".\n", "To make the list again", dir).String() + "\n", 1
	case errors.As(err, &left) && len(entries) == 0:
		return model, "discern-view: " + ui.ProblemText(left.Rows, dir).String() + "\n", 1
	case left != nil:
		return ui.New(dir, entries).WithProblems(left.Rows), "", 0
	case err != nil:
		return model, fmt.Sprintf("discern-view: failed to load store %q: %v\n", dir, err), 1
	case len(entries) == 0:
		return model, fmt.Sprintf("No runs found in %s. Record one with:\n  node tools/store.mjs record <rec.json>\n", store.CleanText(dir)), 0
	}
	return ui.New(dir, entries), "", 0
}
