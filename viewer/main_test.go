package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"discern/viewer/store"
)

const goodRow = `{"id":"a","timestamp":"t","need":"quiet fan","beneficiary_type":"self","outcome":"RECOMMEND","json":"runs/a.json","md":"runs/a.md"}`

func storeWith(t *testing.T, folder, index string) string {
	t.Helper()
	dir := filepath.Join(t.TempDir(), folder)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "index.json"), []byte(index), 0o600); err != nil {
		t.Fatal(err)
	}
	return dir
}

// A list that cannot be used ends the program with the reason and the command that makes it again.
func TestStartNamesTheCommandForADamagedList(t *testing.T) {
	const command = "node tools/store.mjs reindex --store "
	for name, c := range map[string]struct{ index, says string }{
		"null":          {"null", "index.json is damaged: it holds null"},
		"cut off":       {"[" + goodRow + ",{", "index.json is damaged: "},
		"empty":         {"", "index.json is damaged: "},
		"one object":    {"{}", "index.json is damaged: it holds one value"},
		"too many bad":  {"[" + strings.Repeat("0,", 1001) + goodRow + "]", "index.json is damaged: more than 1,000 of its rows cannot be used.\n"},
		"every row bad": {`[{"id":"bad"},null,7,8,9]`, "Row 5 of index.json"},
	} {
		dir := storeWith(t, "my store", c.index)
		_, text, code := start(dir)
		if code != 1 || !strings.Contains(text, c.says) || !strings.Contains(text, "run: "+command+"\""+dir+"\"") {
			t.Errorf("%s: got code %d and\n%s", name, code, text)
		}
		dir = storeWith(t, "a;b $(touch hi)", c.index)
		_, text, code = start(dir)
		if code != 1 || !strings.Contains(text, c.says) || !strings.Contains(text, "\nRun: "+command+"<folder>\nThe folder is: "+dir+"\n") {
			t.Errorf("%s, in a folder that a shell can run: got code %d and\n%s", name, code, text)
		}
		if store.CleanText(strings.ReplaceAll(text, "\n", "")) != strings.ReplaceAll(text, "\n", "") {
			t.Errorf("%s: a code in the text: %q", name, text)
		}
	}
}

func TestStart(t *testing.T) {
	if _, text, code := start(filepath.Join(t.TempDir(), "typo")); code != 1 || !strings.Contains(text, "no such directory") || strings.Contains(text, "reindex") {
		t.Errorf("a folder that is not there: got code %d and %s", code, text)
	}
	if _, text, code := start(storeWith(t, "s", "[]")); code != 0 || !strings.Contains(text, "No runs found") {
		t.Errorf("an empty list: got code %d and %s", code, text)
	}
	if model, text, code := start(storeWith(t, "s", "["+goodRow+",null]")); code != 0 || text != "" || !strings.Contains(model.View(), "quiet fan") || !strings.Contains(strings.ReplaceAll(model.View(), "\n", " "), "1 row cannot be shown") {
		t.Errorf("one good row and one bad row: got code %d, %q and\n%s", code, text, model.View())
	}
}
