package store

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"unicode/utf16"
	"unicode/utf8"
)

// encoding/json passes over many faults of a file in silence. The functions here find them in the
// bytes, one value after the other, so that a large file needs no large memory.

// spaces are the signs that may stand between the parts of a JSON file.
const spaces = " \t\r\n"

// testJSON tests that b is one whole value of JSON with nothing behind it. It has no limit for the
// depth, which encoding/json has. The error says where b is no JSON.
func testJSON(b []byte) error {
	const ( // what stands before the present place
		noValue = iota // nothing or a colon, so a value must come
		opening        // the bracket that opens an object or a list
		comma
		fieldName
		wholeValue
	)
	before := noValue
	var open []byte // the brackets that must still close
	for at, end := 0, 0; ; at = end {
		at = behindSpaces(b, at)
		inside := len(open) > 0
		if at == len(b) {
			if inside || before != wholeValue {
				return noJSON(at)
			}
			return nil
		}
		sign, right := b[at], true
		end = at + 1
		switch {
		case inside && sign == open[len(open)-1] && (before == opening || before == wholeValue):
			open, before = open[:len(open)-1], wholeValue
		case before == wholeValue:
			right, before = inside && sign == ',', comma
		case before == fieldName:
			right, before = sign == ':', noValue
		case before != noValue && open[len(open)-1] == '}':
			end = endOf(b, at)
			right, before = sign == '"' && json.Valid(b[at:end]), fieldName
		case sign == '{' || sign == '[':
			open, before = append(open, sign+2), opening // in ASCII a bracket and its closing one are two apart
		default:
			end = endOf(b, at)
			right, before = json.Valid(b[at:end]), wholeValue
		}
		if !right {
			return noJSON(at + faultIn(b[at:end]))
		}
	}
}

// noJSON says that a file is no JSON. at is the number of its bytes up to the fault.
func noJSON(at int) error {
	return fileFault(fmt.Sprintf("is no JSON file. The fault is near byte %d", at))
}

// faultIn returns the number of bytes in raw up to the first fault that encoding/json finds.
func faultIn(raw []byte) int {
	var fault *json.SyntaxError
	if errors.As(json.Unmarshal(raw, new(any)), &fault) && fault.Offset > 0 {
		return int(fault.Offset)
	}
	return 1 // raw is right in itself and stands at a wrong place
}

// testFormat finds the one field format of a file. The text of its value decides, and nothing else in the
// file can change the answer. b must be valid JSON.
func testFormat(b []byte) error {
	values := valuesOf(b, "format")
	switch {
	case len(values) == 0:
		return errors.New("format: is missing")
	case len(values) > 1:
		return errors.New("format: stands there two times")
	}
	switch text := string(values[0]); {
	case text == "1":
		return nil
	case text[0] != '0' && strings.Trim(text, "0123456789") == "":
		return errNewerFormat
	}
	return errors.New("format: holds a value that Discern does not write")
}

// valuesOf returns the raw values of the fields with this name that stand in the object b itself. b must
// be valid JSON.
func valuesOf(b []byte, name string) (values [][]byte) {
	r := formReader{b: b}
	if r.next() != '{' {
		return nil
	}
	r.at++ // the bracket
	for r.next() != '}' {
		field := textOf(r.raw())
		r.next()
		start := r.at
		r.at = endOfValue(b, start, len(b))
		if field == name {
			values = append(values, b[start:r.at])
		}
	}
	return values
}

func behindSpaces(b []byte, at int) int {
	for at < len(b) && strings.IndexByte(spaces, b[at]) >= 0 {
		at++
	}
	return at
}

// endOfValue returns the place behind the value that starts at b[at]. It tests no form: if no value
// starts there, it returns a place that leaves no valid value either. It stops behind the bracket that
// opens one level more than most.
func endOfValue(b []byte, at, most int) int {
	for open := 0; at < len(b); {
		switch sign := b[at]; {
		case sign == '{' || sign == '[':
			at, open = at+1, open+1
		case sign == '}' || sign == ']':
			at, open = at+1, open-1
		case strings.IndexByte(spaces+",:", sign) >= 0:
			at++
		default:
			at = endOf(b, at)
		}
		if open <= 0 || open > most {
			return at
		}
	}
	return at
}

// endOf returns the place behind the text, the number or the word that starts at b[start].
func endOf(b []byte, start int) int {
	if b[start] != '"' {
		if size := bytes.IndexAny(b[start:], spaces+",:]}"); size >= 0 {
			return start + size
		}
		return len(b)
	}
	for i := start + 1; i < len(b); i++ {
		switch b[i] {
		case '\\':
			i++
		case '"':
			return i + 1
		}
	}
	return len(b)
}

// textOf returns the text that raw stands for: a text of JSON with its quotation marks.
func textOf(raw []byte) string {
	if bytes.IndexByte(raw, '\\') < 0 {
		return string(raw[1 : len(raw)-1])
	}
	var text string
	_ = json.Unmarshal(raw, &text) // raw is valid
	return text
}

// encoding/json makes U+FFFD of a byte that is no UTF-8 and of an escape that stands for one half of
// a character. testUTF8 finds the first kind and testEscapes the second one. U+FFFD itself is a
// normal character.

func testUTF8(b []byte) error {
	if utf8.Valid(b) {
		return nil
	}
	for at := 0; ; {
		r, size := utf8.DecodeRune(b[at:])
		if r == utf8.RuneError && size == 1 {
			return brokenCharacter(at)
		}
		at += size
	}
}

func brokenCharacter(at int) error {
	return fileFault(fmt.Sprintf("holds a broken character at byte %d", at+1))
}

// testEscapes needs a file that is valid JSON.
func testEscapes(b []byte) error {
	for i := 0; i < len(b); i++ {
		if b[i] != '\\' {
			continue
		}
		if half := escaped(b[i:]); utf16.IsSurrogate(half) {
			if utf16.DecodeRune(half, escaped(b[i+6:])) == utf8.RuneError {
				return brokenCharacter(i)
			}
			i += 6
		}
		i++ // the sign behind this one is a part of the escape, also if it is a second backslash
	}
	return nil
}

// escaped returns the number in an escape like \u00e9 at the start of b, and -1 if there is none.
func escaped(b []byte) rune {
	if len(b) < 6 || b[0] != '\\' || b[1] != 'u' {
		return -1
	}
	n, _ := strconv.ParseUint(string(b[2:6]), 16, 16) // valid JSON has four digits here
	return rune(n)
}

// Whole is a whole number of 0 or more. Node writes one of any size, a large one as 1e+21.
type Whole float64

// String gives the number as Node prints it. So print it with %v, and not with %d.
func (w Whole) String() string { return numberText(float64(w)) }

// numberText writes a number like JSON.stringify in Node, but for -0. It is empty for a number that JSON
// does not have.
func numberText(n float64) string {
	b, _ := json.Marshal(n)
	return string(b)
}

// readNumber reads a number of JSON. Each number has one text that Node writes for it. A number with another
// text was not written by Discern, and two programs could read two values from it.
func readNumber(text string) (float64, error) {
	n, _ := strconv.ParseFloat(text, 64) // infinite if it is too large
	if numberText(n) != text || text == "-0" {
		return 0, errors.New(": holds a number in a form that Discern does not write")
	}
	return n, nil
}

// formReader reads the values of a file into the fields of a type, and it tests them on the way. It finds
// what encoding/json passes over in silence: a field that is missing, that stands there two times
// or that has a name in other letters, a null in a field that cannot hold it, and a number that Node writes
// in another way. An error names the place in the file. It holds no text of the file, only names of the
// type.
type formReader struct {
	b      []byte
	at     int
	fields map[reflect.Type][]reflect.StructField
}

// readForm reads b into the value that into points to. b must be valid JSON. The value counts only if
// there is no error.
func readForm(b []byte, into any) error {
	r := formReader{b: b, fields: map[reflect.Type][]reflect.StructField{}}
	return r.value(reflect.ValueOf(into).Elem(), "")
}

// next goes to the next value, or to the end of an object or a list, and returns its first byte.
func (r *formReader) next() byte {
	for strings.IndexByte(spaces+",:", r.b[r.at]) >= 0 {
		r.at++
	}
	return r.b[r.at]
}

// raw goes behind the text, the number or the word at this place and returns its bytes.
func (r *formReader) raw() []byte {
	start := r.at
	r.at = endOf(r.b, start)
	return r.b[start:r.at]
}

// value reads the next value into v and tests a text by the tags of its field.
func (r *formReader) value(v reflect.Value, tag reflect.StructTag) error {
	first := r.next()
	if v.Kind() == reflect.Pointer {
		if first == 'n' {
			r.raw()
			return nil
		}
		v.Set(reflect.New(v.Type().Elem()))
		v = v.Elem()
	}
	kind := v.Kind()
	switch {
	case first == 'n':
		return errors.New(": must not be null")
	case first == '{' && kind == reflect.Struct:
		return r.object(v)
	case first == '[' && kind == reflect.Slice:
		return r.list(v, tag)
	case first == '"' && kind == reflect.String:
		v.SetString(textOf(r.raw()))
		return testText(v.String(), tag)
	case (first == 't' || first == 'f') && kind == reflect.Bool:
		r.raw()
		v.SetBool(first == 't')
		return nil
	case strings.IndexByte("-0123456789", first) >= 0 && kind == reflect.Float64:
		n, err := readNumber(string(r.raw()))
		if err == nil && v.Type() == reflect.TypeFor[Whole]() && (n < 0 || n != math.Trunc(n)) {
			err = errors.New(": is no whole number of 0 or more")
		}
		v.SetFloat(n)
		return err
	}
	return errors.New(": has a value of the wrong kind")
}

func (r *formReader) list(v reflect.Value, tag reflect.StructTag) error {
	r.at++                                   // the bracket
	v.Set(reflect.MakeSlice(v.Type(), 0, 0)) // an empty list is not a missing one
	for i := 0; r.next() != ']'; i++ {
		v.Grow(1)
		v.SetLen(i + 1)
		if err := r.value(v.Index(i), tag); err != nil {
			return fmt.Errorf("[%d]%w", i, err)
		}
	}
	r.at++
	return nil
}

func (r *formReader) object(v reflect.Value) error {
	fields := r.fields[v.Type()]
	if fields == nil {
		fields = reflect.VisibleFields(v.Type())
		r.fields[v.Type()] = fields
	}
	seen := make([]bool, len(fields))
	r.at++ // the bracket
	for r.next() != '}' {
		name := textOf(r.raw())
		i := slices.IndexFunc(fields, func(f reflect.StructField) bool { return f.Tag.Get("json") == name })
		if i < 0 {
			return errors.New(": has a field that Discern does not write")
		}
		if seen[i] {
			return fmt.Errorf(".%s: stands there two times", name)
		}
		seen[i] = true
		if err := r.value(v.Field(i), fields[i].Tag); err != nil {
			return fmt.Errorf(".%s%w", name, err)
		}
	}
	r.at++
	for i, f := range fields {
		if !seen[i] {
			return fmt.Errorf(".%s: is missing", f.Tag.Get("json"))
		}
	}
	return nil
}
