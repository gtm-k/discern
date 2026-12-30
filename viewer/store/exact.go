package store

import (
	"bytes"
	"encoding/json"
	"fmt"
	"reflect"
	"strings"
	"unicode"
)

// decodeExact reads one JSON value of the store into the value that into points to. Use it for
// each file of the store. Only the features file has a stricter reader, readForm. encoding/json
// alone is not enough: it reads "ID" also as "id", and of two fields with one name the last one
// wins. So a file could be tested as one run and shown as another one. decodeExact refuses, at each
// depth, a field that stands two times (also in other letters) and a known field in other letters.
// If later is false it refuses each field too that this version does not know.
func decodeExact(b []byte, into any, later bool) error {
	d := json.NewDecoder(bytes.NewReader(b))
	if !later {
		d.DisallowUnknownFields()
	}
	// This comes first, because it also has a limit for the depth, so the walk below needs none.
	if err := d.Decode(into); err != nil {
		return err
	}
	known := map[string]string{}
	fieldNames(reflect.TypeOf(into), known)
	return exactFields(json.NewDecoder(bytes.NewReader(b)), known)
}

// exactFields walks through the next value of d. known holds the names of the fields by their
// sameName.
func exactFields(d *json.Decoder, known map[string]string) error {
	t, err := d.Token()
	if err != nil {
		return err
	}
	open, ok := t.(json.Delim)
	if !ok {
		return nil
	}
	seen := map[string]string{}
	for d.More() {
		if open == '{' {
			t, err := d.Token()
			if err != nil {
				return err
			}
			name, _ := t.(string)
			same := sameName(name)
			if first, ok := seen[same]; ok && first == name {
				return fmt.Errorf("the field %q stands in it two times", name)
			} else if ok {
				return fmt.Errorf("the field %q stands in it a second time, as %q", first, name)
			}
			if right, ok := known[same]; ok && right != name {
				return fmt.Errorf("the field %q is written as %q", right, name)
			}
			seen[same] = name
		}
		if err := exactFields(d, known); err != nil {
			return err
		}
	}
	_, err = d.Token() // the end of the object or the list
	return err
}

// fieldNames collects the names of all fields that t can hold, at each depth.
func fieldNames(t reflect.Type, known map[string]string) {
	switch t.Kind() {
	case reflect.Pointer, reflect.Slice, reflect.Array, reflect.Map:
		fieldNames(t.Elem(), known)
	case reflect.Struct:
		for i := range t.NumField() {
			f := t.Field(i)
			name, _, _ := strings.Cut(f.Tag.Get("json"), ",")
			if name == "-" {
				continue // no file holds this field, and none of the fields inside of it
			}
			if name != "" {
				known[sameName(name)] = name
			}
			fieldNames(f.Type, known)
		}
	}
}

// sameName gives one text for all names that encoding/json takes for the same one. It does what
// foldName does there, so it also finds the long s in "j\u017fon".
func sameName(name string) string {
	return strings.Map(func(r rune) rune {
		for {
			next := unicode.SimpleFold(r)
			if next <= r {
				return next
			}
			r = next
		}
	}, name)
}
