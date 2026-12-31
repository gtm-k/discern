package store

import (
	"html"
	"reflect"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"golang.org/x/text/unicode/norm"
)

// A store can come from another person, and text in it can come from a web page. A terminal
// obeys control codes, so no text of a store may reach the screen before it is cleaned here.

// unsafeRune reports whether r is a control code (C0, DEL, C1), a code that changes the
// direction of text, an invisible character that can hide inside an address (U+200B, U+2060
// and U+FEFF), or one that can hide a whole sentence: a tag character (U+E0000 to U+E007F) or a
// variation selector (U+FE00 to U+FE0D and U+E0100 to U+E01EF). U+200E, U+200F, the joiners,
// U+FE0E and U+FE0F are not in the list: normal Hebrew, Arabic and emoji text needs them.
func unsafeRune(r rune) bool {
	switch {
	case r <= 0x1f, r >= 0x7f && r <= 0x9f:
		return true
	case r == 0x061c, r >= 0x202a && r <= 0x202e, r >= 0x2066 && r <= 0x2069:
		return true
	case r == 0x200b, r == 0x2060, r == 0xfeff:
		return true
	case r >= 0xe0000 && r <= 0xe007f, r >= 0xfe00 && r <= 0xfe0d, r >= 0xe0100 && r <= 0xe01ef:
		return true
	}
	return false
}

// CleanText returns s with no control code, no direction code and no hidden character. A line
// break or a tab becomes one space, so that a text cannot start a line of its own. A byte that
// is not valid UTF-8 becomes U+FFFD, because some terminals read a single byte as a control code.
func CleanText(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for _, r := range strings.ReplaceAll(s, "\r\n", "\n") {
		switch {
		case r == '\n', r == '\r', r == '\t', r == 0x2028, r == 0x2029:
			b.WriteByte(' ')
		case !unsafeRune(r):
			b.WriteRune(r)
		}
	}
	return b.String()
}

// hasRefusedSign reports whether s holds a sign that the Node tools never leave in a name
// (fileText in tools/clean.mjs): one that CleanText changes, or one that could draw a false bar.
// Node also puts each accent into one character with its letter (NFC). This is not tested here:
// Node and Go know different versions of Unicode, so their answers would not always be the same.
func hasRefusedSign(s string) bool {
	return CleanText(s) != s || strings.ContainsAny(s, "█▒░│") || strings.Contains(s, "··")
}

// searchForm is the form in which the filter compares two texts: clean, in small letters, and
// with one way to write an accent. NFC stands on both sides of the small letters, because they
// can take a character apart again.
func searchForm(s string) string {
	return norm.NFC.String(strings.ToLower(norm.NFC.String(CleanText(s))))
}

// CleanReport cleans a report and keeps its lines. It also replaces each character reference
// that stands for a character that CleanText removes, because the Markdown step turns references
// into the characters that they name.
func CleanReport(s string) string {
	lines := strings.Split(strings.ReplaceAll(s, "\r\n", "\n"), "\n")
	for i, l := range lines {
		lines[i] = replaceReferences(CleanText(l))
	}
	return strings.Join(lines, "\n")
}

// reference finds a numeric character reference, also one whose own "&" is written as a
// reference one or more times ("&amp;amp;#27;").
var reference = regexp.MustCompile("&(?:(?:amp|AMP|#0*38|#[xX]0*26);?)*#(?:[xX]([0-9a-fA-F]+)|([0-9]+));?")

func replaceReferences(s string) string {
	if !strings.Contains(s, "&") {
		return s
	}
	s = reference.ReplaceAllStringFunc(s, func(ref string) string {
		m := reference.FindStringSubmatch(ref)
		digits, base := m[2], 10
		if m[1] != "" {
			digits, base = m[1], 16
		}
		n, err := strconv.ParseInt(digits, base, 32)
		if err == nil && !unsafeRune(rune(n)) {
			return ref
		}
		return "\ufffd"
	})
	// References can also be put together from parts ("&#2&#55;;"). Read the text as often as
	// a Markdown step could, and leave no reference in it if a code comes out.
	for read, i := s, 0; ; i++ {
		next := html.UnescapeString(read)
		if next == read {
			return s
		}
		if i == 8 || strings.ContainsFunc(next, unsafeRune) {
			return strings.ReplaceAll(s, "&", "\ufffd")
		}
		read = next
	}
}

// cleanStrings cleans every string that p points to. It walks through the value itself, so a
// field that is added to a type later is cleaned with no change here. Give no type a field of
// raw JSON or bytes: that text would pass.
func cleanStrings(p any) {
	cleanValue(reflect.ValueOf(p))
}

func cleanValue(v reflect.Value) {
	switch v.Kind() {
	case reflect.String:
		if v.CanSet() {
			v.SetString(CleanText(v.String()))
		}
	case reflect.Pointer:
		if !v.IsNil() {
			cleanValue(v.Elem())
		}
	case reflect.Struct:
		for i := range v.NumField() {
			cleanValue(v.Field(i))
		}
	case reflect.Slice, reflect.Array:
		for i := range v.Len() {
			cleanValue(v.Index(i))
		}
	case reflect.Interface:
		if !v.IsNil() && v.CanSet() {
			v.Set(cleanCopy(v.Elem()))
		}
	case reflect.Map:
		if !v.IsNil() && v.CanInterface() {
			cleanMap(v)
		}
	}
}

// cleanCopy returns a cleaned copy of a value that cannot be changed in its place.
func cleanCopy(v reflect.Value) reflect.Value {
	c := reflect.New(v.Type()).Elem()
	c.Set(v)
	cleanValue(c)
	return c
}

// cleanMap cleans the keys and the values. If two keys become equal, the one that was clean
// before stays, else the first one in the order of the raw keys.
func cleanMap(v reflect.Value) {
	type entry struct{ raw, key, value reflect.Value }
	entries := make([]entry, 0, v.Len())
	for _, k := range v.MapKeys() {
		entries = append(entries, entry{k, cleanCopy(k), cleanCopy(v.MapIndex(k))})
	}
	changed := func(e entry) bool { return e.raw.Kind() == reflect.String && e.raw.String() != e.key.String() }
	sort.Slice(entries, func(i, j int) bool {
		if a, b := changed(entries[i]), changed(entries[j]); a != b {
			return b
		}
		return entries[i].raw.String() < entries[j].raw.String()
	})
	v.Clear()
	for _, e := range entries {
		if !v.MapIndex(e.key).IsValid() {
			v.SetMapIndex(e.key, e.value)
		}
	}
}

// cleanedError is an error with another text. errors.Is and errors.As still find what it holds.
type cleanedError struct {
	error
	text string
}

func (e cleanedError) Error() string { return e.text }
func (e cleanedError) Unwrap() error { return e.error }

// cleanError returns err with a clean text. An error can repeat a file name or a value of
// the store.
func cleanError(err error) error {
	if err == nil {
		return nil
	}
	if text := CleanText(err.Error()); text != err.Error() {
		return cleanedError{err, text}
	}
	return err
}
