// Package reporttest reads the reports of evals/reports with a real Markdown parser. Each
// hostile-<nn>.md is the report of one record with one hostile text in every free text field, and
// good.md the same report with a plain word there. tie-hostile.md is the report of a run in which as
// many products are tied as there are hostile texts, and each has one of them in its name; tie-good.md
// is that report with a plain word. tools/tests/report.test.mjs writes them.
package reporttest

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/extension"
	"github.com/yuin/goldmark/text"
)

// shape is what a person sees of the structure of a report.
type shape struct {
	headings []string // level and text, without the name of a product
	offers   int      // items of the lists of offers
	facts    int      // items of the lists before the first heading of the second level
	faults   []string // what no text of a record may make
}

// name is the part of a heading that holds the name of a product.
var name = regexp.MustCompile("^(2 Pick) — .+$")

func readReport(t *testing.T, file string) string {
	t.Helper()
	b, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// plainText returns the text of a node and of everything in it.
func plainText(n ast.Node, src []byte) string {
	var b strings.Builder
	_ = ast.Walk(n, func(n ast.Node, entering bool) (ast.WalkStatus, error) {
		if s, ok := n.(*ast.Text); ok && entering {
			b.Write(s.Segment.Value(src))
		}
		return ast.WalkContinue, nil
	})
	return b.String()
}

// shapeOf parses a report as the viewer does. Bare addresses become links, so a text that is not
// escaped shows.
func shapeOf(report string) shape {
	src := []byte(report)
	root := goldmark.New(goldmark.WithExtensions(extension.GFM)).Parser().Parse(text.NewReader(src))
	var s shape
	part, fences := "", 0
	_ = ast.Walk(root, func(n ast.Node, entering bool) (ast.WalkStatus, error) {
		if !entering {
			return ast.WalkContinue, nil
		}
		switch n := n.(type) {
		case *ast.Heading:
			line := fmt.Sprintf("%d %s", n.Level, plainText(n, src))
			if n.Level == 2 {
				part = strings.TrimPrefix(line, "2 ")
			}
			if part == "Tied products" && n.Level == 3 {
				line = "3" // the name of a tied product
			}
			s.headings = append(s.headings, name.ReplaceAllString(line, "$1"))
		case *ast.ListItem:
			if part == "Offers" {
				s.offers++
			}
			if part == "" {
				s.facts++
			}
		case *ast.FencedCodeBlock:
			if fences++; fences > 1 || part != "How they compare" {
				s.faults = append(s.faults, "a code block in "+part)
			}
		case *ast.Link, *ast.AutoLink, *ast.Image, *ast.HTMLBlock, *ast.RawHTML, *ast.CodeBlock, *ast.Blockquote, *ast.ThematicBreak:
			s.faults = append(s.faults, fmt.Sprintf("%s in %q: %q", n.Kind(), part, plainText(n.Parent(), src)))
		}
		return ast.WalkContinue, nil
	})
	if fences != 1 {
		s.faults = append(s.faults, fmt.Sprintf("%d code blocks", fences))
	}
	// An open code block or an open comment would take the end line with it.
	if last, ok := root.LastChild().(*ast.Paragraph); !ok || !strings.HasPrefix(plainText(last, src), "End of report. Run run-1, ") {
		s.faults = append(s.faults, "the end line is no paragraph of its own")
	}
	return s
}

// differences says how a report differs from the good one.
func differences(got, want shape) []string {
	out := got.faults
	if g, w := strings.Join(got.headings, "\n"), strings.Join(want.headings, "\n"); g != w {
		out = append(out, "the headings are\n"+g)
	}
	if got.offers != want.offers {
		out = append(out, fmt.Sprintf("%d offers, want %d", got.offers, want.offers))
	}
	return out
}

func folder(name string) string { return filepath.Join("..", "..", "evals", "reports", name) }

func TestHostileTextChangesNoReport(t *testing.T) {
	good := shapeOf(readReport(t, folder("good.md")))
	if len(good.faults) > 0 || len(good.headings) < 13 || good.offers != 4 || good.facts < 10 {
		t.Fatalf("good.md is not the good report: %+v", good)
	}
	files, err := filepath.Glob(folder("hostile-*.md"))
	if err != nil || len(files) < 43 {
		t.Fatalf("%d hostile reports, %v", len(files), err)
	}
	for _, file := range files {
		for _, one := range differences(shapeOf(readReport(t, file)), good) {
			t.Errorf("%s: %s", filepath.Base(file), one)
		}
	}
}

func TestHostileNamesOfTiedProductsChangeNoReport(t *testing.T) {
	good := shapeOf(readReport(t, folder("tie-good.md")))
	if len(good.faults) > 0 || len(good.headings) < 2*43 || good.offers < 43 {
		t.Fatalf("tie-good.md is not the good report: %+v", good)
	}
	for _, one := range differences(shapeOf(readReport(t, folder("tie-hostile.md"))), good) {
		t.Error(one)
	}
}

// The tests above are worth nothing if it cannot see a text that nobody escaped. So one line at a
// time loses its escapes here.
func TestTextWithoutItsEscapeShows(t *testing.T) {
	good, goodTie := shapeOf(readReport(t, folder("good.md"))), shapeOf(readReport(t, folder("tie-good.md")))
	raw := func(line string) string {
		return regexp.MustCompile("\\\\([!-/:-@[-`{-~])|`").ReplaceAllString(line, "$1")
	}
	for _, c := range []struct{ file, after, start, typed, want string }{ // "typed" is the text with its own line breaks
		{"hostile-08.md", "## Caveats", "- ", "", "Image"},
		{"hostile-32.md", "## Caveats", "- ", "", "HTML"},
		{"hostile-05.md", "### Full reasoning", "Fine", "Fine\n```\nhidden", "a code block in Pick"},
		{"hostile-10.md", "## The grid", "   - Buy at", "", "Link"},
		{"good.md", "## The grid", "   - Plain — ", "", "Link"}, // the address of a claim
		{"hostile-26.md", "### Full reasoning", "", "", "HTML"},
		{"hostile-01.md", "### Full reasoning", "Great", "Great sound.\n## Pick: Elm One by Elm", "the headings are"},
		{"hostile-02.md", "### Full reasoning", "Solid", "Solid build.\n## 49 USD at Shop Z", "the headings are"},
		{"hostile-08.md", "## How they compare", "There is no comparison file", "", "Image"},
		{"tie-hostile.md", "## Tied products", "### !", "", "Image"},
	} {
		lines, done, seen := strings.Split(readReport(t, folder(c.file)), "\n"), false, false
		for i, l := range lines {
			if seen && !done && l != "" && strings.HasPrefix(l, c.start) {
				if lines[i], done = raw(l), true; c.typed != "" {
					lines[i] = c.typed
				}
			}
			seen = seen || strings.HasPrefix(l, c.after)
		}
		want := good
		if c.file == "tie-hostile.md" {
			want = goodTie
		}
		found := strings.Join(differences(shapeOf(strings.Join(lines, "\n")), want), "\n")
		if !done || !strings.Contains(found, c.want) {
			t.Errorf("%s without the escapes of a line below %q: %q does not name %q", c.file, c.after, found, c.want)
		}
	}
}
