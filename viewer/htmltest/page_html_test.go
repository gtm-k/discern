// Package htmltest reads the visual pages with an HTML parser, as a browser does.
//
// tools/page.mjs writes them, and evals/pages/ holds one page for each features file of evals/features/. The pages
// text-NN hold a hostile text in every field. text-plain is the same page with a harmless word in its place. So if a
// hostile text makes an element or an attribute, the two trees differ. No sentence of these pages fits the bars, so
// verdict-text and verdict-plain are two more such pages, with the names in the rows of the verdicts.
package htmltest

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"golang.org/x/net/html"
)

var evals = filepath.Join("..", "..", "evals")

type textCase struct {
	Name       string `json:"name"`
	Clean      string `json:"clean"`
	ShortClean string `json:"short_clean"`
}

func badCases(t *testing.T) []textCase {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(evals, "hostile-text.json"))
	if err != nil {
		t.Fatal(err)
	}
	var file struct{ Bad []textCase }
	if err := json.Unmarshal(b, &file); err != nil {
		t.Fatal(err)
	}
	if len(file.Bad) < 42 {
		t.Fatalf("the file lost cases: %d", len(file.Bad))
	}
	return file.Bad
}

func readPage(t *testing.T, name string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(evals, "pages", name+".html"))
	if err != nil {
		t.Fatalf("%v. To write the pages: node tools/tests/page.test.mjs --write", err)
	}
	return string(b)
}

// node is a part of a page: an element, a text, a comment or the doctype.
type node struct {
	kind  html.NodeType
	name  string // tag, text, comment
	attrs []string
	kids  []*node
}

var barWidth = regexp.MustCompile(`^width:(?:[1-9]?[0-9]|100)%$`)

// read turns the tree of the parser into nodes. A <code> or a <bdi> that stands inside a <bdi>, has no attribute and
// holds only text becomes its text, from the inside out: an address and a quoted part have one, a plain word has none.
// Every other element stays, also one that a hostile text made there.
func read(n *html.Node, inBdi bool) *node {
	out := &node{kind: n.Type, name: n.Data}
	if n.Namespace != "" {
		out.name = n.Namespace + ":" + n.Data
	}
	for _, a := range n.Attr {
		value := a.Val
		if a.Key == "style" && barWidth.MatchString(value) {
			value = "width"
		}
		out.attrs = append(out.attrs, fmt.Sprintf("%s=%q", a.Key, value))
	}
	isBdi := n.Type == html.ElementNode && n.Data == "bdi"
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		kid := read(c, inBdi || isBdi)
		if last := len(out.kids) - 1; kid.kind == html.TextNode && last >= 0 && out.kids[last].kind == html.TextNode {
			out.kids[last].name += kid.name
			continue
		}
		out.kids = append(out.kids, kid)
	}
	if inBdi && len(out.attrs) == 0 && (isBdi || (n.Type == html.ElementNode && n.Data == "code")) {
		if len(out.kids) == 0 {
			return &node{kind: html.TextNode}
		}
		if len(out.kids) == 1 && out.kids[0].kind == html.TextNode {
			return out.kids[0]
		}
	}
	return out
}

func parsePage(t *testing.T, page string) *node {
	t.Helper()
	root, err := html.Parse(strings.NewReader(page))
	if err != nil {
		t.Fatal(err)
	}
	return read(root, false)
}

// shape gives one line for each part of the page. A text is only the word "text", because its words differ.
func (n *node) shape(depth int, out []string) []string {
	line := strings.Repeat(" ", depth)
	if n.kind == html.TextNode {
		line += "text"
	} else {
		line += fmt.Sprintf("%d %s %s", n.kind, n.name, strings.Join(n.attrs, " "))
	}
	out = append(out, line)
	for _, k := range n.kids {
		out = k.shape(depth+1, out)
	}
	return out
}

// texts gives each text that a person can see, in order. The text of the style is not one of them.
func (n *node) texts(out []string) []string {
	if n.kind == html.TextNode && strings.TrimSpace(n.name) != "" {
		return append(out, n.name)
	}
	if n.name == "style" {
		return out
	}
	for _, k := range n.kids {
		out = k.texts(out)
	}
	return out
}

// firstDifference names the first line that differs, or gives "".
func firstDifference(got, want []string) string {
	for i := 0; i < len(got) || i < len(want); i++ {
		a, b := "(nothing)", "(nothing)"
		if i < len(got) {
			a = got[i]
		}
		if i < len(want) {
			b = want[i]
		}
		if a != b {
			return fmt.Sprintf("place %d: got %.200q, want %.200q", i, a, b)
		}
	}
	return ""
}

var dots = regexp.MustCompile("·{2,}")

// inFile is the cleaned text as the features file holds it: no sign that draws a bar.
func inFile(clean string) string {
	return dots.ReplaceAllString(strings.NewReplacer("█", " ", "▒", " ", "░", " ", "│", " ").Replace(clean), " ")
}

// large gives the text with the large first letter that the name of a feature gets.
func large(s string) string {
	if s == "" {
		return s
	}
	return strings.ToUpper(s[:1]) + s[1:]
}

// differs compares a hostile page with the harmless one. It names the first part of the tree that differs, or the first
// text that is not the one of the features file, or gives "".
func differs(page, plain *node, name string, c textCase) string {
	if d := firstDifference(page.shape(0, nil), plain.shape(0, nil)); d != "" {
		return "another tree than text-plain, " + d
	}
	clean, short := inFile(c.Clean), inFile(c.ShortClean)
	got, want := page.texts(nil), plain.texts(nil)
	if strings.TrimSpace(clean) == "" {
		// Only signs of a bar, so only spaces are left of it. Then the numbers behind the text are compared.
		for _, list := range [][]string{got, want} {
			for i, text := range list {
				list[i] = strings.Join(strings.Fields(strings.ReplaceAll(text, "Plain", "")), " ")
			}
		}
	} else if n := strings.Count(strings.Join(got, "\n"), clean); n < 50 {
		return fmt.Sprintf("the text stands %d times on the page", n)
	}
	for i, text := range got {
		if strings.HasSuffix(text, "-"+name) { // the id of the run
			got[i] = strings.TrimSuffix(text, name) + "text-01"
			continue
		}
		for _, hostile := range []string{clean, large(clean), short, large(short)} {
			if strings.TrimSpace(hostile) != "" {
				got[i] = strings.ReplaceAll(got[i], hostile, "Plain")
			}
		}
	}
	if d := firstDifference(got, want); d != "" {
		return "a text is not the one of the features file, " + d
	}
	return ""
}

// Every hostile text gives the tree of the harmless page and stands there letter for letter.
func TestHostileTextMakesNoElement(t *testing.T) {
	plain := parsePage(t, readPage(t, "text-plain"))
	if parts, texts := len(plain.shape(0, nil)), len(plain.texts(nil)); parts < 300 || texts < 100 {
		t.Fatalf("the harmless page is too small to compare with: %d parts, %d texts", parts, texts)
	}
	for i, c := range badCases(t) {
		name := fmt.Sprintf("text-%02d", i+1)
		t.Run(name+" "+c.Name, func(t *testing.T) {
			if d := differs(parsePage(t, readPage(t, name)), plain, name, c); d != "" {
				t.Error(d)
			}
		})
	}
}

// The comparison must be able to fail: one text that was not escaped gives another tree or another text.
func TestATextThatIsNotEscapedIsFound(t *testing.T) {
	plain, cases := parsePage(t, readPage(t, "text-plain")), badCases(t)
	for _, c := range []struct {
		number       int
		escaped, raw string
	}{
		{4, "&lt;!--", "<!--"},
		{26, "&lt;script&gt;", "<script>"},
		{27, "&lt;/title&gt;", "</title>"},
		{28, "&lt;img src=x&gt;", "<img src=x>"},
		{31, "&lt;/a&gt;", "</a>"},
		{33, "&amp;lt;", "&lt;"},
	} {
		name := fmt.Sprintf("text-%02d", c.number)
		page := readPage(t, name)
		for _, place := range []string{"<title>", `<span class="who">`, `<p class="known">`, "<summary>"} {
			start := strings.Index(page, place)
			at := strings.Index(page[max(start, 0):], c.escaped)
			if start < 0 || at < 0 {
				t.Fatalf("%s: no %s behind %s", name, c.escaped, place)
			}
			at += start
			changed := page[:at] + c.raw + page[at+len(c.escaped):]
			found := differs(parsePage(t, changed), plain, name, cases[c.number-1]) != ""
			// A title holds only text up to its end. So a tag inside it is no tag, but its end and an entity count.
			if want := place != "<title>" || c.raw == "</title>" || c.raw == "&lt;"; found != want {
				t.Errorf("%s, %s behind %s: found %v, want %v", name, c.raw, place, found, want)
			}
		}
	}
}

// The hostile texts that stand on the page verdict-text as the names of two products and of two features, and the words
// that stand in their places on verdict-plain. tools/tests/page.test.mjs has the same lists.
var (
	inVerdicts = []int{27, 29, 31, 33}
	plainNames = []string{"Plain one", "Plain two", "Plain three", "Plain four"}
)

// verdictsDiffer compares the page with hostile names in its verdicts with the harmless one, as differs does.
func verdictsDiffer(page, plain *node, names []string) string {
	if d := firstDifference(page.shape(0, nil), plain.shape(0, nil)); d != "" {
		return "another tree than verdict-plain, " + d
	}
	got := page.texts(nil)
	for i := range got {
		for j, name := range names {
			got[i] = strings.ReplaceAll(got[i], name, plainNames[j])
		}
	}
	if d := firstDifference(got, plain.texts(nil)); d != "" {
		return "a text is not the one of the features file, " + d
	}
	return ""
}

// The name of a product and of a feature makes no element in a verdict. The test takes away the protection of each such
// name one time, and then it must find the difference.
func TestHostileNamesInTheVerdicts(t *testing.T) {
	cases := badCases(t)
	var names []string
	for _, number := range inVerdicts {
		names = append(names, cases[number-1].Clean)
	}
	page, plain := readPage(t, "verdict-text"), parsePage(t, readPage(t, "verdict-plain"))
	if d := verdictsDiffer(parsePage(t, page), plain, names); d != "" {
		t.Error(d)
	}
	head, rows := strings.LastIndex(page, "<h2><bdi>"), strings.Index(page, `<dl class="tally">`)
	reason := rows + strings.Index(page[max(rows, 0):], "<small>")
	if head < 0 || rows < head || reason < rows {
		t.Fatalf("the page shows no verdicts: %d, %d, %d", head, rows, reason)
	}
	for _, c := range []struct {
		place, from int
		escaped     string
	}{
		{1, head, "&lt;/title&gt;"}, {2, head, "&lt;img src=x onerror=alert(1)&gt;"}, {3, rows, "&lt;a href="}, {4, rows, "&amp;lt;"}, {2, reason, "&lt;img src=x onerror=alert(1)&gt;"},
	} {
		at := strings.Index(page[c.from:], c.escaped)
		if at < 0 {
			t.Fatalf("no %s behind %d", c.escaped, c.from)
		}
		at += c.from
		changed := page[:at] + html.UnescapeString(c.escaped) + page[at+len(c.escaped):]
		if verdictsDiffer(parsePage(t, changed), plain, names) == "" {
			t.Errorf("%s of name %d was not found at %d", c.escaped, c.place, at)
		}
	}
}

const policy = "default-src 'none'; style-src 'unsafe-inline'; font-src data:"

var tags = "html head meta title style body div header main section footer h1 h2 h3 p ul li dl dt dd table thead tbody tr th td " +
	"details summary span b strong small i bdi code svg:svg svg:path svg:circle"
var attributes = "lang charset http-equiv content name class style role scope aria-hidden aria-label width height viewBox fill stroke stroke-width " +
	"stroke-linejoin stroke-dasharray d cx cy r"

// Every page has only the elements and attributes that the program writes. So there is no script, no link, no form, no
// frame, no event and no address that a browser would load.
func TestEveryPageIsClosedToTheOutside(t *testing.T) {
	paths, err := filepath.Glob(filepath.Join(evals, "pages", "*.html"))
	if err != nil || len(paths) < 62 {
		t.Fatalf("evals/pages holds %d pages, %v", len(paths), err)
	}
	knownTags, knownAttributes := map[string]bool{}, map[string]bool{}
	for _, s := range strings.Fields(tags) {
		knownTags[s] = true
	}
	for _, s := range strings.Fields(attributes) {
		knownAttributes[s] = true
	}
	for _, path := range paths {
		name := strings.TrimSuffix(filepath.Base(path), ".html")
		t.Run(name, func(t *testing.T) {
			page := readPage(t, name)
			if !strings.HasPrefix(page, "<!doctype html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n") {
				t.Errorf("begins with %.80q", page)
			}
			root, err := html.Parse(strings.NewReader(page))
			if err != nil {
				t.Fatal(err)
			}
			var order []string
			for n := range root.Descendants() {
				switch n.Type {
				case html.CommentNode:
					t.Errorf("a comment: %.80q", n.Data)
				case html.ElementNode:
					tag := n.Data
					if n.Namespace != "" {
						tag = n.Namespace + ":" + tag
					}
					if !knownTags[tag] {
						t.Errorf("the element %s", tag)
					}
					if n.Parent.Data == "head" {
						order = append(order, tag)
					}
					for _, a := range n.Attr {
						if !knownAttributes[a.Key] {
							t.Errorf("the attribute %s=%.80q", a.Key, a.Val)
						}
						if strings.Contains(a.Val, "://") || strings.Contains(a.Val, "url(") {
							t.Errorf("an address in %s=%.80q", a.Key, a.Val)
						}
						if a.Key == "style" && !barWidth.MatchString(a.Val) {
							t.Errorf("the style %q", a.Val)
						}
						if a.Key == "http-equiv" && (len(order) != 2 || n.Attr[1].Val != policy) {
							t.Errorf("the policy is %q at place %d", n.Attr[1].Val, len(order))
						}
					}
				}
			}
			if got := strings.Join(order, " "); got != "meta meta meta meta title style" {
				t.Errorf("the head holds %s", got)
			}
		})
	}
}
