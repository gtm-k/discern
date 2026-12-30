package store

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

type textCase struct {
	Name       string `json:"name"`
	Text       string `json:"text"`
	Clean      string `json:"clean"`
	Short      string `json:"short"`
	ShortClean string `json:"short_clean"`
}

type textCases struct {
	Bad  []textCase `json:"bad"`
	Good []textCase `json:"good"`
}

func loadTextCases(t *testing.T) textCases {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("..", "..", "evals", "hostile-text.json"))
	if err != nil {
		t.Fatal(err)
	}
	var c textCases
	if err := json.Unmarshal(b, &c); err != nil {
		t.Fatal(err)
	}
	if len(c.Bad) < 42 || len(c.Good) < 9 {
		t.Fatalf("the file lost cases: %d bad, %d good", len(c.Bad), len(c.Good))
	}
	return c
}

// The Node cleaner also joins a letter and its accent into one character. This side does not,
// so the one case that differs only in that keeps its raw text.
const twoCharacterAccent = "accent in two characters"

func TestCleanTextCases(t *testing.T) {
	c := loadTextCases(t)
	accents := 0
	for _, tc := range append(append([]textCase{}, c.Bad...), c.Good...) {
		t.Run(tc.Name, func(t *testing.T) {
			if tc.Name == "" || tc.Text == "" || tc.Clean == "" {
				t.Fatalf("a case needs a name, a text and a clean text: %+v", tc)
			}
			want := tc.Clean
			if tc.Name == twoCharacterAccent {
				accents++
				want = tc.Text
			}
			if got := CleanText(tc.Text); got != want {
				t.Errorf("got %q, want %q", got, want)
			}
			if got := CleanText(tc.Short); got != tc.ShortClean {
				t.Errorf("short form: got %q, want %q", got, tc.ShortClean)
			}
			if again := CleanText(want); again != want {
				t.Errorf("a clean text changed: %q to %q", want, again)
			}
		})
	}
	if accents != 1 {
		t.Errorf("want one case with an accent in two characters, got %d", accents)
	}
}

func TestCleanTextCodes(t *testing.T) {
	codes := []rune{0xfeff, 0xfffd}
	for r := rune(0); r <= 0x2100; r++ {
		codes = append(codes, r)
	}
	for r := rune(0xfdff); r <= 0xfe10; r++ {
		codes = append(codes, r)
	}
	for r := rune(0xe0000); r <= 0xe0200; r++ {
		codes = append(codes, r)
	}
	for _, r := range codes {
		got := CleanText("a" + string(r) + "b")
		want := "a" + string(r) + "b"
		switch {
		case strings.ContainsRune("\n\r\t\u2028\u2029", r):
			want = "a b"
		case r <= 0x1f, r >= 0x7f && r <= 0x9f, r == 0x61c, r >= 0x202a && r <= 0x202e, r >= 0x2066 && r <= 0x2069,
			r == 0x200b, r == 0x2060, r == 0xfeff, r >= 0xe0000 && r <= 0xe007f,
			r >= 0xfe00 && r <= 0xfe0d, r >= 0xe0100 && r <= 0xe01ef:
			want = "ab"
		}
		if got != want {
			t.Errorf("U+%04X: got %q, want %q", r, got, want)
		}
	}
	if got := CleanText("a\r\nb"); got != "a b" {
		t.Errorf("a line break of two characters: got %q", got)
	}
	if got := CleanText("a\x9b31mb"); got != "a\ufffd31mb" {
		t.Errorf("a single byte that is not valid text: got %q", got)
	}
}

func TestCleanReportReferences(t *testing.T) {
	for in, want := range map[string]string{
		"Quiet &#27; 5":                  "Quiet \ufffd 5",
		"Quiet &#27;[8m5":                "Quiet \ufffd[8m5",
		"Quiet &#x1b;[30;40m5":           "Quiet \ufffd[30;40m5",
		"Quiet &#X001B[8m":               "Quiet \ufffd[8m",
		"&#155;31m":                      "\ufffd31m",
		"&#8238;5 rewop":                 "\ufffd5 rewop",
		"&#x2066;5":                      "\ufffd5",
		"https://&#xFEFF;shop-z.example": "https://\ufffdshop-z.example",
		"&amp;#27;[8m":                   "\ufffd[8m",
		"&amp;amp;#27;[8m":               "\ufffd[8m",
		"&#38;#27;[8m":                   "\ufffd[8m",
		"&#4294967323;[8m":               "\ufffd[8m", // 2^32 + 27: a reader with 32 bits makes 27 of it
		"&#2&#55;;[8m":                   "\ufffd&#55;;[8m",
		"&#&#50;7;[8m":                   "\ufffd#\ufffd#50;7;[8m",
		"a\r\nb\tc":                      "a\nb c",
		"&#169; &#x5d0; &#8207;":         "&#169; &#x5d0; &#8207;",
		"40 < 50 dB & dry, R&D #5":       "40 < 50 dB & dry, R&D #5",
		"&lt;script&gt; &amp;lt;":        "&lt;script&gt; &amp;lt;",
	} {
		if got := CleanReport(in); got != want {
			t.Errorf("%q: got %q, want %q", in, got, want)
		}
	}
}

const dirty = "x\u001b]52;c;QQ==\u0007\u202ey\nz"
const cleaned = "x]52;c;QQ==y z"

type walkInner struct {
	Name string
	Tags []string
}

type walkBase struct {
	Text    string
	Pointer *string
	Nil     *string
	List    []string
	Nested  [][]walkInner
	Map     map[string]walkInner
	Any     any
	Fixed   [2]string
	Number  float64
}

// walkMore is walkBase after somebody added a field.
type walkMore struct {
	walkBase
	Added string
}

func TestCleanStringsReachesEachField(t *testing.T) {
	p := dirty
	v := walkMore{Added: dirty, walkBase: walkBase{
		Text: dirty, Pointer: &p, List: []string{dirty, "ok"},
		Nested: [][]walkInner{{{Name: dirty, Tags: []string{dirty}}}},
		Map:    map[string]walkInner{dirty: {Name: dirty, Tags: []string{dirty}}},
		Any:    map[string]any{"k": []any{dirty, 1.5}},
		Fixed:  [2]string{dirty, dirty}, Number: 1.5,
	}}
	cleanStrings(&v)
	c := cleaned
	want := walkMore{Added: c, walkBase: walkBase{
		Text: c, Pointer: &c, List: []string{c, "ok"},
		Nested: [][]walkInner{{{Name: c, Tags: []string{c}}}},
		Map:    map[string]walkInner{c: {Name: c, Tags: []string{c}}},
		Any:    map[string]any{"k": []any{c, 1.5}},
		Fixed:  [2]string{c, c}, Number: 1.5,
	}}
	if !reflect.DeepEqual(v, want) {
		t.Fatalf("got %+v\nwant %+v", v, want)
	}
}

// Two keys that become equal: the key that was clean before keeps its value.
func TestCleanStringsEqualKeys(t *testing.T) {
	for range 20 {
		m := map[string]string{"a\u001b": "forged", "a": "real", "a\u0007": "forged"}
		cleanStrings(&m)
		if !reflect.DeepEqual(m, map[string]string{"a": "real"}) {
			t.Fatalf("got %q", m)
		}
	}
}

// fill puts a text into each string that a type can hold.
func fill(v reflect.Value, text string) {
	switch v.Kind() {
	case reflect.String:
		v.SetString(text)
	case reflect.Pointer:
		v.Set(reflect.New(v.Type().Elem()))
		fill(v.Elem(), text)
	case reflect.Struct:
		for i := range v.NumField() {
			fill(v.Field(i), text)
		}
	case reflect.Slice:
		v.Set(reflect.MakeSlice(v.Type(), 2, 2))
		fill(v.Index(0), text)
		fill(v.Index(1), text)
	case reflect.Int, reflect.Float64, reflect.Bool:
	default:
		panic("a kind that this test does not fill: " + v.Kind().String())
	}
}

// Each string of the types that are read from a store, also one that is added later.
func TestCleanStringsStoreTypes(t *testing.T) {
	for _, p := range []any{&Entry{}, &Comparison{}, &Features{}} {
		want := reflect.New(reflect.TypeOf(p).Elem())
		fill(reflect.ValueOf(p).Elem(), dirty)
		fill(want.Elem(), cleaned)
		cleanStrings(p)
		if !reflect.DeepEqual(p, want.Interface()) {
			t.Errorf("%T: got %+v", p, p)
		}
	}
}
