package store

import (
	"errors"
	"fmt"
	"reflect"
	"regexp"
	"slices"
	"strings"
)

// The features file of a run is runs/<id>.features.compare.json. The Node tools write every
// sentence of it, and the viewer only prints them. The file says what the check of the run found,
// so a wrong one could show a pass that nobody gave. It counts only if it is right in each part.

// Features is a features file that passed every test. It mirrors the file field for field. A
// pointer is a field that may be null; no other field may, and no field may be missing. The tags
// hold the rest of the form that schemas/store-features.schema.json asks for:
//   - one: the words that a field can hold, with a comma between them;
//   - form: the name of its pattern in forms;
//   - bars: the field may hold the signs of a bar.
type Features struct {
	Format     Whole         `json:"format"`
	ID         string        `json:"id"`
	Need       string        `json:"need"` // without a sign, see Entry.Sign
	State      string        `json:"state" one:"ok,record,warning,old"`
	Files      RunFiles      `json:"files"`
	Check      Check         `json:"check"`
	Outcome    Outcome       `json:"outcome"`
	Policy     string        `json:"policy" one:"failed,insufficient,removed,unmatched,unproven,pick,tie,none"`
	Withheld   bool          `json:"withheld"`
	Pick       *string       `json:"pick"`
	Confidence *float64      `json:"confidence"`
	Heading    string        `json:"heading"`
	Labels     []Label       `json:"labels"`
	Facts      []string      `json:"facts"`
	Sources    *SourceCounts `json:"sources"`
	Price      *string       `json:"price"`
	Table      *Table        `json:"table"`
	Removed    []Removed     `json:"removed"`
	Note       string        `json:"note"`
}

// RunFiles holds the SHA-256 of the two files that were written with the features file. Compare
// is nil if the run has no comparison.
type RunFiles struct {
	Report  string  `json:"report" form:"hash"`
	Compare *string `json:"compare" form:"hash"`
}

// Check is the result of the check that the run had when it was saved.
type Check struct {
	Version string       `json:"version" form:"version"`
	Rules   string       `json:"rules" form:"rules"`
	Line    string       `json:"line"`
	Broken  []BrokenPart `json:"broken"`
}

// BrokenPart is one rule that the run breaks, about the pick or only about the record.
type BrokenPart struct {
	Part  string `json:"part" form:"part"`
	About string `json:"about" one:"pick,record"`
	Text  string `json:"text"`
}

// Outcome is the outcome as the record has it, and the words that a person reads.
type Outcome struct {
	Code  string `json:"code" one:"RECOMMEND,RECOMMEND_WITH_CAVEATS,INSUFFICIENT_EVIDENCE"`
	Words string `json:"words"`
}

// Label is one product of the run. Label is empty for a product with no label.
type Label struct {
	Key     string `json:"key" form:"key"`
	Product string `json:"product"`
	Maker   string `json:"maker"`
	Label   string `json:"label" one:"pick,tied,runner-up,not recommended,"`
}

// SourceCounts are the numbers of the sources of the pick.
type SourceCounts struct {
	Shown  Whole `json:"shown"`
	Opened Whole `json:"opened"`
	Stated Whole `json:"stated"`
	Paid   Whole `json:"paid"`
	Maker  Whole `json:"maker"`
}

// Table is the comparison by features: one cell for each product and feature.
type Table struct {
	Known    string         `json:"known"`
	BarKey   string         `json:"bar_key" bars:"yes"`
	Key      string         `json:"key"`
	More     string         `json:"more"`
	Features []Feature      `json:"features"`
	Products []TableProduct `json:"products"`
	Against  []Against      `json:"against"`
}

// Feature is one group of bars.
type Feature struct {
	Name   string `json:"name"`
	Mark   string `json:"mark" one:"must,added,"`
	Enough string `json:"enough"`
}

// TableProduct is one product of the table. Its cells stand in the order of the features.
type TableProduct struct {
	Key     string `json:"key" form:"key"`
	Product string `json:"product"`
	Maker   string `json:"maker"`
	Label   string `json:"label" one:"pick,tied,runner-up,not recommended,"`
	Cells   []Cell `json:"cells"`
	Limits  string `json:"limits"`
	Price   string `json:"price"`
}

// Cell is the answer for one product and one feature. Level and Bar are nil if Discern does not
// know the answer. That is never the level 0.
type Cell struct {
	Feature  string `json:"feature"`
	Level    *Whole `json:"level"`
	Word     string `json:"word"`
	Tag      string `json:"tag" one:"2+,1,paid,maker,search,"`
	Text     string `json:"text"`
	Bar      *Whole `json:"bar"`
	Strength string `json:"strength"`
	Glyphs   string `json:"glyphs" bars:"yes"`
	Behind   string `json:"behind"`
}

// Against holds the sentences about the first product and one rival.
type Against struct {
	Rival string   `json:"rival" form:"key"`
	Lines []string `json:"lines"`
}

// Removed is a product that a recall or a limit took out. Confirmed is nil for a recall, because
// Discern does not judge its page.
type Removed struct {
	Product   string `json:"product"`
	Text      string `json:"text"`
	Confirmed *bool  `json:"confirmed"`
}

var forms = map[string]*regexp.Regexp{
	"hash":    regexp.MustCompile("^[0-9a-f]{64}$"),
	"key":     regexp.MustCompile("^p[1-9][0-9]*$"),
	"part":    regexp.MustCompile("^[a-z]+\\.[a-z-]+$"),
	"rules":   regexp.MustCompile("^([0-9a-f]{8})?$"),
	"version": regexp.MustCompile("^[0-9]+\\.[0-9]+\\.[0-9]+(-[0-9A-Za-z.]+)?$"),
}

// errNewerFormat says that a later version wrote the file. Nothing else of it is tested then,
// because this version does not know its rules.
var errNewerFormat = fileFault("has a format that is higher than 1")

// parseFeatures reads the features file of run id. An error is a fileFault about the whole file, or
// it names the place in the file and the rule that is broken there. No error holds a text of the
// file.
func parseFeatures(b []byte, id string) (*Features, error) {
	if err := testUTF8(b); err != nil {
		return nil, err
	}
	if err := testJSON(b); err != nil {
		return nil, err
	}
	if err := testFormat(b); err != nil {
		return nil, err
	}
	// From here on the rules of this version hold.
	if err := testEscapes(b); err != nil {
		return nil, err
	}
	var f Features
	if err := readForm(b, &f); err != nil {
		text := strings.TrimPrefix(err.Error(), ".")
		if strings.HasPrefix(text, ":") {
			text = "file" + text
		}
		return nil, errors.New(text)
	}
	if err := f.validate(); err != nil {
		return nil, err
	}
	if f.ID != id {
		return nil, fileFault("belongs to another run")
	}
	cleanStrings(&f)
	return &f, nil
}

func testText(text string, tag reflect.StructTag) error {
	if words, ok := tag.Lookup("one"); ok {
		if !slices.Contains(strings.Split(words, ","), text) {
			return errors.New(": holds a word that Discern does not write")
		}
		return nil
	}
	if name, ok := tag.Lookup("form"); ok {
		if !forms[name].MatchString(text) {
			return errors.New(": has the wrong form")
		}
		return nil
	}
	if _, bars := tag.Lookup("bars"); bars && CleanText(text) == text || isFileText(text) {
		return nil
	}
	return errors.New(": holds a character that clean text never has, or a false bar sign")
}

// isFileText reports whether s has only characters that fileText leaves in a text. A file with
// another one was not written by Discern. The form of the accents is not tested, because it can
// differ between two versions of Unicode. But U+0387 looks like a middle dot and becomes one in
// that form, so it is refused.
func isFileText(s string) bool {
	return CleanText(s) == s && !strings.ContainsAny(s, "█▒░│\u0387") && !strings.Contains(s, "··")
}

// validate tests what the values of the file must say together (featuresViolations in
// tools/features.mjs is the Node side of the same rules). The form was tested before.
func (f *Features) validate() error {
	if err := f.validateState(); err != nil {
		return err
	}
	if err := f.validateAmounts(); err != nil {
		return err
	}
	labels, err := f.validateLabels()
	if err != nil {
		return err
	}
	if f.Table != nil {
		if err := f.Table.validate(labels, f.Withheld); err != nil {
			return fmt.Errorf("table.%w", err)
		}
	}
	return f.validateRemoved()
}

// validateState tests the head of the file: the state, the broken parts and the version.
func (f *Features) validateState() error {
	aboutPick := slices.ContainsFunc(f.Check.Broken, func(p BrokenPart) bool { return p.About == "pick" })
	// Version 0.2.0 had no check. So its runs have no mark of the rules and never show as passed.
	unchecked := f.Check.Version == "0.2.0"
	switch {
	case !validID(f.ID):
		return errors.New("id: is not allowed")
	case (f.State == "ok" || f.State == "old") && len(f.Check.Broken) > 0:
		return fmt.Errorf("state: %s has a broken part", f.State)
	case f.State == "record" && (len(f.Check.Broken) == 0 || aboutPick):
		return errors.New("state: record must have a broken part, and none about the pick")
	case f.State == "warning" && !aboutPick:
		return errors.New("state: warning must have a broken part about the pick")
	case f.State == "old" && !unchecked:
		return errors.New("check.version: an old run has 0.2.0")
	case unchecked != (f.Check.Rules == ""):
		return errors.New("check.rules: must be empty exactly for a run of 0.2.0")
	case unchecked && f.State != "old" && f.State != "warning":
		return errors.New("state: a run of 0.2.0 is old or warning")
	}
	return nil
}

// validateAmounts tests the numbers, and what the policy says about the price.
func (f *Features) validateAmounts() error {
	switch {
	case f.Confidence != nil && (*f.Confidence < 0 || *f.Confidence > 1):
		return errors.New("confidence: is out of range")
	case f.Withheld && f.Price != nil:
		return errors.New("price: must be null if it is withheld")
	}
	switch f.Policy {
	case "pick", "tie":
		if f.Withheld {
			return fmt.Errorf("withheld: must be false for %s", f.Policy)
		}
	case "failed", "insufficient", "unmatched", "none":
		if !f.Withheld {
			return fmt.Errorf("withheld: must be true for %s", f.Policy)
		}
	}
	return nil
}

// validateRemoved tests that no removed product stands in another place of the file.
func (f *Features) validateRemoved() error {
	// The names that no removed product has. A map, because both lists can be long.
	present := map[string]string{}
	if f.Table != nil {
		for _, p := range f.Table.Products {
			present[p.Product] = "does not stand in the table"
		}
	}
	for _, l := range f.Labels {
		if l.Label != "" {
			present[l.Product] = "has no label"
		}
	}
	for i, r := range f.Removed {
		if rule, ok := present[r.Product]; ok {
			return fmt.Errorf("removed[%d].product: a removed product %s", i, rule)
		}
	}
	return nil
}

// validateLabels tests the labels and the pick, and returns the labels by their key.
func (f *Features) validateLabels() (map[string]Label, error) {
	byKey, names := map[string]Label{}, map[string]bool{}
	var pick *Label
	for i, l := range f.Labels {
		if _, twice := byKey[l.Key]; twice {
			return nil, fmt.Errorf("labels[%d].key: stands two times", i)
		}
		if names[l.Product] {
			return nil, fmt.Errorf("labels[%d].product: two entries have the same name", i)
		}
		byKey[l.Key], names[l.Product] = l, true
		if l.Label != "pick" {
			continue
		}
		// This also holds for each withheld run, because the policy "pick" is never withheld.
		if f.Policy != "pick" {
			return nil, fmt.Errorf("labels[%d].label: no product is the pick in this run", i)
		}
		if pick != nil {
			return nil, fmt.Errorf("labels[%d].label: a second product has the label pick", i)
		}
		pick = &f.Labels[i]
	}
	if f.Policy != "pick" && f.Pick != nil {
		return nil, errors.New("pick: must be null if policy is not pick")
	}
	if f.Policy == "pick" && (pick == nil || f.Pick == nil || *f.Pick != pick.Product) {
		return nil, errors.New("pick: is not the product with the label pick")
	}
	return byKey, nil
}

func (t *Table) validate(labels map[string]Label, withheld bool) error {
	if len(t.Features) < 1 {
		return errors.New("features: must have 1 entry or more")
	}
	if len(t.Products) < 2 {
		return errors.New("products: must have 2 entries or more")
	}
	// The viewer does not print this text. It is tested because the report prints it.
	if (t.More == "") != (len(t.Products) <= 5) {
		return errors.New("more: must be empty exactly if there are five products or fewer")
	}
	steps := sixSteps
	for _, p := range t.Products {
		if slices.ContainsFunc(p.Cells, func(c Cell) bool { return c.Word == "below" || c.Word == "above" }) {
			steps = threeSteps
		}
	}
	seen := map[string]bool{}
	for i, p := range t.Products {
		l, ok := labels[p.Key]
		switch {
		case !ok:
			return fmt.Errorf("products[%d].key: does not stand in labels", i)
		case seen[p.Key]:
			return fmt.Errorf("products[%d].key: stands two times in the table", i)
		case p.Product != l.Product:
			return fmt.Errorf("products[%d].product: is not the one of its key in labels", i)
		case p.Maker != l.Maker:
			return fmt.Errorf("products[%d].maker: is not the one of its key in labels", i)
		case p.Label != l.Label:
			return fmt.Errorf("products[%d].label: is not the one of its key in labels", i)
		case withheld && (p.Label == "tied" || p.Label == "not recommended") && p.Price != "withheld":
			return fmt.Errorf("products[%d].price: must be withheld for a product with the label %s", i, p.Label)
		case len(p.Cells) != len(t.Features):
			return fmt.Errorf("products[%d].cells: must have one cell for each feature", i)
		}
		seen[p.Key] = true
		for j, c := range p.Cells {
			if err := c.validate(steps, p.Product, t.Features[j].Name); err != nil {
				return fmt.Errorf("products[%d].cells[%d].%w", i, j, err)
			}
		}
	}
	for i, a := range t.Against {
		if _, ok := labels[a.Rival]; !ok {
			return fmt.Errorf("against[%d].rival: does not stand in labels", i)
		}
	}
	return nil
}

// scale gives the word and the length of the bar for each level from 0 to 5. A file uses one of
// the two scales in all cells.
type scale struct {
	words [6]string
	bars  [6]int
}

var (
	sixSteps   = scale{[6]string{"none", "poor", "weak", "meets", "good", "great"}, [6]int{0, 4, 8, 12, 16, 20}}
	threeSteps = scale{[6]string{"below", "below", "below", "meets", "above", "above"}, [6]int{6, 6, 6, 12, 20, 20}}

	unknownWords = []string{"not found", "page blocked", "sources differ", "not looked up", "no source"}
	strengths    = map[string]string{"2+": "solid", "1": "solid", "paid": "weak", "maker": "weak", "search": "weak"}
)

// validate works out each field of the cell again from its level, tag and word, so that a bar can
// never show more than the evidence gives.
func (c Cell) validate(steps scale, product, feature string) error {
	text, bar, strength := "? "+c.Word, -1, "none"
	switch {
	case c.Feature != feature:
		return errors.New("feature: is not the feature at this place")
	case c.Level == nil:
		if !slices.Contains(unknownWords, c.Word) {
			return errors.New("word: does not fit an answer that is not known")
		}
		if c.Tag != "" {
			return errors.New("tag: does not fit an answer that is not known")
		}
	case *c.Level > 5:
		return errors.New("level: is out of range")
	default:
		level := int(*c.Level)
		text, bar, strength = fmt.Sprintf("%d %s [%s]", level, c.Word, c.Tag), steps.bars[level], strengths[c.Tag]
		if c.Word != steps.words[level] {
			return errors.New("word: does not fit the level")
		}
		if c.Tag == "" {
			return errors.New("tag: does not fit a level")
		}
		// Level 5 needs an independent page that was opened. Without one it shows as 4.
		if level == 5 && strength == "weak" {
			return errors.New("level: 5 does not fit the tag")
		}
	}
	switch {
	case (c.Bar == nil) != (bar < 0) || c.Bar != nil && *c.Bar != Whole(bar):
		return errors.New("bar: does not fit the level")
	case c.Strength != strength:
		return errors.New("strength: does not fit the tag")
	case c.Text != text:
		return errors.New("text: is not level, word and tag")
	case c.Glyphs != glyphsOf(bar, strength):
		return errors.New("glyphs: is not the bar that bar and strength give")
	}
	return c.validateBehind(product)
}

// validateBehind tests that the sentence has the product and the answer. It does not test the name of the
// feature between them, which can have a small first letter there. The Node tools do that. Go knows other
// letters and other marks than Node, so it would not give the same answer for each name.
func (c Cell) validateBehind(product string) error {
	rest, ok := strings.CutPrefix(c.Behind, product+", ")
	answer := ": " + c.Text + "."
	switch {
	case !ok:
		return errors.New("behind: must begin with the product")
	case c.Level == nil && !strings.HasSuffix(rest, answer):
		return errors.New("behind: must end with an answer that is not known")
	case !strings.Contains(rest, answer):
		return errors.New("behind: must have the answer behind the feature")
	}
	return nil
}

// glyphsOf gives the bar as text: 12 cells, the mark for enough, 8 cells. A weak bar has a sign of
// its own. A bar below 0 stands for an answer that is not known.
func glyphsOf(bar int, strength string) string {
	if bar < 0 {
		return strings.Repeat("·", 12) + "│" + strings.Repeat("·", 8)
	}
	sign := "▒"
	if strength == "solid" {
		sign = "█"
	}
	const oneSign = len("█") // each sign of a bar has the same number of bytes
	cells := strings.Repeat(sign, bar) + strings.Repeat("░", 20-bar)
	return cells[:12*oneSign] + "│" + cells[12*oneSign:]
}
