package ui

import (
	"os"
	"runtime"
	"strconv"
	"strings"

	gansi "github.com/charmbracelet/glamour/ansi"
	"github.com/charmbracelet/glamour/styles"
	"github.com/charmbracelet/lipgloss"
)

// colors are the styles of the list and of the comparison screen. Color helps and carries nothing
// alone: a word or a sign stands beside each colored text.
type colors struct {
	strong lipgloss.Style // names, headings
	accent lipgloss.Style // the bars of the pick or of the tied products, and the selected row
	other  lipgloss.Style // the bars of all other products
	track  lipgloss.Style // the empty part of a bar, and the dots of an answer that is not known
	mark   lipgloss.Style // where a bar is enough
	enough lipgloss.Style // the word for it
	hint   lipgloss.Style // the text in the empty filter
	warn   lipgloss.Style // the line of a warning about the pick
	struck lipgloss.Style // the name of a removed product
}

// unknownBackground is the style for a terminal that does not tell its background. DetectStyle gives it, and --style
// does not know it.
const unknownBackground = "unknown"

// terminalStyles are the names that WithStyle knows.
var terminalStyles = map[string]bool{"dark": true, "light": true, "notty": true, unknownBackground: true}

// DetectStyle asks the terminal one time for its background. Call it before the program starts.
func DetectStyle() string {
	return detectStyle(runtime.GOOS, os.Getenv, lipgloss.HasDarkBackground)
}

// detectStyle does not ask where no answer comes: on Windows, and in screen, tmux and a dumb terminal, if the variable
// COLORFGBG does not name the background. The library says "dark" for each of these. It reads the background as the number
// behind the last ";" of the variable.
func detectStyle(system string, getenv func(string) string, dark func() bool) string {
	term, named := getenv("TERM"), getenv("COLORFGBG")
	silent := strings.HasPrefix(term, "screen") || strings.HasPrefix(term, "tmux") || strings.HasPrefix(term, "dumb")
	_, noNumber := strconv.Atoi(named[strings.LastIndex(named, ";")+1:])
	switch {
	case system == "windows" || silent && (noNumber != nil || !strings.Contains(named, ";")):
		return unknownBackground
	case dark():
		return "dark"
	}
	return "light"
}

// colorsOf gives the colors for one style of the terminal. The style is known at the start, so no
// color asks the terminal again: lipgloss.AdaptiveColor would do that while the program reads the keys.
func colorsOf(style string) colors {
	plain := lipgloss.NewStyle()
	bold := plain.Bold(true)
	// With its own strikethrough lipgloss gives each code point a style code of its own. Then a terminal shows the parts of
	// a family or a flag one by one, and the line is wider than the text that was measured.
	struck := plain.Transform(func(name string) string { return lipgloss.ColorProfile().String(name).CrossOut().String() })
	color := func(dark, light string) lipgloss.Style {
		if style == "light" {
			dark = light
		}
		return plain.Foreground(lipgloss.Color(dark))
	}
	switch style {
	case "notty":
		return colors{plain, plain, plain, plain, plain, plain, plain, plain, plain}
	case unknownBackground:
		// Each text has the color of the terminal itself. The colors of the signs have a contrast of 4 to 1 or more to white
		// and to #0c0c0c.
		return colors{
			strong: bold,
			accent: plain,
			other:  color("#2f8a63", ""),
			track:  color("#7a7a72", ""),
			mark:   color("#b8652f", ""),
			enough: bold,
			hint:   bold,
			warn:   bold,
			struck: struck,
		}
	}
	track, mark := color("#7c8a81", "#7b7567"), color("#e79f6b", "#8f4718")
	return colors{
		strong: bold,
		accent: color("#c9dcd1", "#163a2e"),
		other:  color("#5fa183", "#3f7d64"),
		track:  track,
		mark:   mark,
		enough: mark,
		hint:   track,
		warn:   color("#f0a29a", "#8c1d18").Bold(true),
		struck: struck,
	}
}

// ownColors is the dark style of a report with no color of its own for a text. A text that has one there is bold.
func ownColors() gansi.StyleConfig {
	c, bold := styles.DarkStyleConfig, true
	for _, text := range []*gansi.StylePrimitive{&c.Heading.StylePrimitive, &c.H1.StylePrimitive, &c.H6.StylePrimitive, &c.Link, &c.LinkText, &c.Image, &c.ImageText, &c.Code.StylePrimitive} {
		text.Color, text.BackgroundColor, text.Bold = nil, nil, &bold
	}
	c.Document.Color, c.HorizontalRule.Color, c.CodeBlock.Color, c.CodeBlock.Chroma = nil, nil, nil, nil
	return c
}
