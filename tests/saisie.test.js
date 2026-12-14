// Tests for the "Saisie" form model (SaisieEntry in Saisie.js): the same
// algorithm as the "Écrire" page -- a picked suggestion replaces its
// syllable in the text (SyllableInputModel), Sentence then gives the stored
// pinyin, the mixed line and the lexicon words matched.
//
// Run with: npm test   (see tests/README.md)
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createContext, loadScripts, makeEl, makeDocumentStub } = require("./helpers/load");

const CONFIG_PATH = path.join(__dirname, "..", "hakkadbapp", "romanization.json");

function load() {
  const document = makeDocumentStub();
  document.dispatchEvent = () => true;
  const context = createContext({
    document,
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    localStorage: { getItem: () => null, setItem: () => {} },
  });
  loadScripts(context, [
    "Romanization.js",
    { file: "Pronunciation.js", exports: ["Pronunciation"] },
    { file: "Word.js", exports: ["Word"] },
    { file: "Dictionary.js", exports: ["Dictionary"] },
    { file: "CharacterInput.js", exports: ["SyllableInputModel"] },
    { file: "Sentence.js", exports: ["Sentence"] },
    { file: "SaisieEntry.js", exports: ["SaisieEntry"] },
    { file: "WordBoxes.js", exports: ["WordBoxes"] },
  ]);
  context.Romanization.load(JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8")));
  context.Romanization.setInput("wenfa");

  const P = context.Pronunciation;
  const dico = Object.create(context.Dictionary.prototype);
  Object.assign(dico, {
    unknowns: new Set(),
    useLexicon: true,
    sources: [],
    lexiconPronunciations: [
      new P({ simp: "屋", trad: "屋", initial: "w", final: "uk", tone: "5" }),
      new P({ simp: "家", trad: "家", initial: "k", final: "a", tone: "1" }),
      new P({ simp: "参", trad: "參", initial: "c", final: "am", tone: "1" }),
      new P({ simp: "搀", trad: "攙", initial: "ch", final: "am", tone: "1" }),
      new P({ simp: "我", trad: "我", initial: "ng", final: "ai", tone: "1" }),
      new P({ simp: "爱", trad: "愛", initial: "", final: "oi", tone: "4" }),
      new P({ simp: "生", trad: "生", initial: "s", final: "en", tone: "1" }),
      new P({ simp: "生", trad: "生", initial: "s", final: "ang", tone: "1" }),
    ],
    lexiconWords: [
      { dataset: { simp: "屋家", trad: "屋家", pinyin: "wuk5ka1", initials: "w k ", finals: "uk a ", tones: "5 1 ", french: "maison" } },
    ],
  });
  dico.rebuild();
  return { context, dico, entry: new context.SaisieEntry(dico) };
}

/** Picks `char` among the suggestions of the first pending syllable. */
function pickChar(entry, char) {
  const s = entry.suggestions(0).find((x) => x.pron.simp === char);
  assert.ok(s, `no suggestion ${char} for ${entry.syllables[0]}`);
  entry.pick(s.index);
}

test("ngai_ then 我 picked: rendered ngai1 + 我, as on the Écrire page", () => {
  const { entry } = load();
  entry.setText("ngai_", "word");
  pickChar(entry, "我");
  assert.equal(entry.text, "我");
  assert.deepEqual({ ...entry.values() }, { kind: "word", hanzi: "我", pinyin: "ngai1" });
  const mixed = entry.mixed();
  assert.equal(mixed.hanzi, "我");
  assert.match(mixed.pinyin, /^ngai(1|¹)$/);
  assert.equal(entry.problem(), "");
});

test("a polyphone picked is pinned in the text (生(sen1)), like the converter does", () => {
  const { entry } = load();
  entry.setText("sen1", "word");
  pickChar(entry, "生");
  assert.equal(entry.text, "生(sen1)");
  assert.equal(entry.values().pinyin, "sen1");
  assert.equal(entry.values().hanzi, "生");
});

test("typed in another system: suggestions from 'Je tape en', stored in Wenfa", () => {
  const { context, entry } = load();
  context.Romanization.setInput("hakka_dict");
  entry.setText("ts'am1", "word");
  assert.deepEqual([...entry.suggestions(0).map((s) => s.pron.simp)].sort(), ["参", "搀"]);
  pickChar(entry, "搀");
  assert.equal(entry.values().pinyin, "cham1");
});

test("a character typed for a syllable: pinned with its reading, unless ambiguous", () => {
  const { context, entry } = load();
  entry.setText("sam1", "word");
  assert.equal(entry.type(0, "三"), true);
  assert.equal(entry.text, "三(sam1)");
  assert.equal(entry.values().pinyin, "sam1");

  context.Romanization.setInput("hakka_dict");
  entry.setText("ts'am1", "word");
  assert.equal(entry.type(0, "三"), false); // cam1 or cham1?
  assert.equal(entry.text, "ts'am1");
});

test("saving is blocked while syllables remain", () => {
  const { entry } = load();
  entry.setText("ngai_ oi4", "expression");
  pickChar(entry, "我");
  assert.match(entry.problem(), /Il reste à convertir : oi4/);
});

test("expression: each word checked against the lexicon by Sentence", () => {
  const { entry } = load();
  entry.setText("ngai_ oi4 wuk5ka1 wuk5ka2", "expression");
  ["我", "爱", "屋", "家", "屋"].forEach((c) => pickChar(entry, c));
  assert.equal(entry.type(0, "家"), true); // ka2: not a reading the lexicon has
  assert.equal(entry.text, "我 爱 屋家 屋家(ka2)");
  const additions = [{ kind: "word", status: "review", hanzi: "爱", pinyin: "oi4", french: "aimer" }];
  assert.deepEqual([...entry.check(additions).map((c) => `${c.hanzi} ${c.pinyin} ${c.status}`)], [
    "我 ngai1 unknown",
    "爱 oi4 proposed",
    "屋家 wuk5ka1 known",
    "屋家 wuk5ka2 reading",   // same characters, another reading than the lexicon's
  ]);
  assert.deepEqual({ ...entry.values() }, { kind: "expression", hanzi: "我 爱 屋家 屋家", pinyin: "ngai1 oi4 wuk5ka1 wuk5ka2" });
});

test("no punctuation in a word: each mark is its own token of the expression", () => {
  const { entry } = load();
  entry.setText("（我 爱 屋家），", "expression");
  assert.deepEqual([...entry.check().map((c) => `${c.hanzi} ${c.status}`)],
    ["（ punct", "我 unknown", "爱 unknown", "屋家 known", "）， punct"]);
  assert.deepEqual({ ...entry.values() }, { kind: "expression", hanzi: "（ 我 爱 屋家 ），", pinyin: "( ngai1 oi4 wuk5ka1 )," });
});

test("boxes: characters with their reading, pending syllables, grouped by word", () => {
  const { entry } = load();
  entry.setText("ngai_ 屋家", "expression");
  const groups = entry.units().map((g) => [...g.map((u) => (u.type === "syl" ? `[${u.syl}]` : `${u.char}:${u.reading}`))]);
  assert.deepEqual([...groups], [["[ngai_]"], ["屋:wuk5", "家:ka1"]]);
});

test("a «…» block is text kept as written, not syllables to convert", () => {
  const { entry } = load();
  entry.setText("ngai_ oi4 «ma'a tinito»", "expression");
  assert.deepEqual([...entry.syllables], ["ngai_", "oi4"]);
  pickChar(entry, "我");
  pickChar(entry, "爱");
  assert.equal(entry.problem(), "");
  assert.deepEqual([...entry.check().map((c) => `${c.hanzi} ${c.status}`)].slice(2), ["ma'a tinito text"]);
  assert.deepEqual({ ...entry.values() }, { kind: "expression", hanzi: "我 爱 «ma'a tinito»", pinyin: "ngai1 oi4 «ma'a tinito»" });
  assert.equal(entry.mixed().hanzi, "我爱 ma'a tinito");
  // One box for the text, after the characters.
  assert.deepEqual([...entry.units().map((g) => g.map((u) => u.type).join(","))], ["char", "char", "text"]);
  // Reopened: the block comes back as written.
  assert.equal(entry.constructor.textFromStored("我 爱 «ma'a tinito»", "ngai1 oi4 «ma'a tinito»", "expression"),
    "我(ngai1) 爱(oi4) «ma'a tinito»");
  // Not in a word.
  entry.setText("«ma'a»", "word");
  assert.match(entry.problem(), /expression/);
});

test("the « Texte » button wraps the selection, or puts the caret between « »", () => {
  const { context } = load();
  const wrap = context.SaisieEntry.wrapText;
  assert.deepEqual({ ...wrap("ngai1 ma'a tinito", 6, 17) }, { text: "ngai1 «ma'a tinito»", caret: 19 });
  assert.deepEqual({ ...wrap("ngai1", 5, 5) }, { text: "ngai1 «»", caret: 7 });
  assert.deepEqual({ ...wrap("", 0, 0) }, { text: "«»", caret: 1 });
});

test("cut and join between the boxes, no caret to place", () => {
  const { entry } = load();
  // A reading pinned for the whole word is spread, each part keeps its own.
  entry.setText("屋家(wuk5ka1)", "expression");
  assert.equal(entry.splitAt([1]), true);
  assert.equal(entry.text, "屋(wuk5) 家(ka1)");
  // Joined back from the end of 屋's box to the start of 家's.
  const [[a], [b]] = entry.units();
  assert.equal(entry.joinAt(a.end, b.pos), true);
  assert.equal(entry.text, "屋(wuk5)家(ka1)");
  // A pending syllable is cut like a character; a :sense stays at the end.
  entry.setText("我ngai_:moi", "expression");
  assert.equal(entry.splitAt([1]), true);
  assert.equal(entry.text, "我 ngai_:moi");
  // Never inside a word's first box.
  assert.equal(entry.splitAt([0]), false);
});

test("Mot -> Expression: cut where the lexicon's words start", () => {
  const { entry } = load();
  entry.setText("我爱屋家", "word");
  const cuts = entry.lexiconCuts();
  assert.deepEqual([...cuts], [1, 2]);
  entry.splitAt(cuts);
  assert.equal(entry.text, "我 爱 屋家");
  // Nothing to cut: already several words, or syllables still to convert.
  assert.deepEqual([...entry.lexiconCuts()], []);
  entry.setText("我ngai_", "word");
  assert.deepEqual([...entry.lexiconCuts()], []);
});

test("the lexicon's segmentation, proposed for the boxes (cut and join)", () => {
  const { entry } = load();
  const seg = (text) => { entry.setText(text, "expression"); return entry.segmentation(); };
  // Characters making no word stay together; the lexicon's word is cut out.
  assert.equal(seg("我爱屋家"), "我爱 屋家");
  // Two words that make one of the lexicon: joined.
  assert.equal(seg("我 屋 家"), "我 屋家");
  // Punctuation stays with its word.
  assert.equal(seg("屋 家，"), "屋家，");
  // Already cut so, a known word, or a line between: nothing to propose.
  assert.equal(seg("我 爱 屋家"), null);
  assert.equal(seg("屋家(wuk5ka1)"), null);
  assert.equal(seg("屋\n家"), null);
  // A :sense or a syllable left to convert is never touched.
  assert.equal(seg("屋:toit 家"), null);
  assert.equal(seg("屋 ka1"), null);
  // A word (not an expression): never.
  entry.setText("我爱屋家", "word");
  assert.equal(entry.segmentation(), null);
});

test("word boxes: each word coloured after the lexicon, its readings, cuts and the segmentation to apply", () => {
  const { context, entry } = load();
  const container = makeEl({ querySelectorAll: () => [] });
  const changes = [];
  const boxes = new context.WordBoxes(container, { onChange: (text, what) => changes.push([text, what]) });
  entry.setText("我 屋 家 生 ngai_", "expression");
  boxes.render(entry);
  const html = container.innerHTML;
  assert.match(html, /wb-word is-unknown/);           // 我: not a word of the lexicon
  assert.match(html, /data-segment/);                 // 屋 家 -> 屋家 proposed
  assert.match(html, /data-pin="\d+" data-reading="sen1"/); // 生: two readings to choose
  assert.match(html, /is-syl/);                       // ngai_ still to convert
  assert.match(html, /data-join-from/);
  // A tap on « Découper ainsi »: the text cut after the lexicon.
  const click = (attr) => ({ target: { closest: (sel) => (sel.includes(attr) ? { dataset: {} } : null) } });
  boxes.handleClick(click("data-segment"));
  assert.deepEqual(changes.pop(), ["我 屋家 生 ngai_", "segment"]);
  // The known word, its sense under it.
  entry.setText("屋家", "expression");
  boxes.render(entry);
  assert.match(container.innerHTML, /wb-word is-known/);
  assert.match(container.innerHTML, /maison/);
  // Read only: no button.
  const ro = new context.WordBoxes(makeEl({ querySelectorAll: () => [] }), { readOnly: true });
  entry.setText("我 屋 家 生", "expression");
  ro.render(entry);
  assert.doesNotMatch(ro.container.innerHTML, /data-(segment|pin|split|join-from)/);
});

test("keys as in a Chinese input method: Tab moves the highlighted suggestion, Entrée picks it, then the readings", () => {
  const { context, entry } = load();
  const field = makeEl();
  const picked = [];
  const bar = { active: true, highlight: 0, move(d) { this.highlight += d; }, dismiss() { this.active = false; } };
  const changes = [];
  const boxes = new context.WordBoxes(makeEl({ querySelectorAll: () => [] }), { onChange: (t, w) => changes.push(w) });
  context.WordBoxes.bindKeys(field, { bar, boxes, pick: (i) => picked.push(i) });
  const key = (k, extra = {}) => {
    const e = { key: k, target: field, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...extra };
    field._trigger("keydown", e);
    return e.defaultPrevented;
  };
  assert.equal(key("Tab"), true);
  assert.equal(key("Tab"), true);
  assert.equal(key("Tab", { shiftKey: true }), true);
  assert.equal(bar.highlight, 1);
  assert.equal(key("Enter"), true);
  assert.deepEqual(picked, [1]);
  assert.equal(key("Enter", { shiftKey: true }), false);   // a new line, never taken
  assert.equal(key("Escape"), true);
  assert.equal(bar.active, false);
  // No suggestion, no reading to choose: Tab and Entrée do as usual.
  assert.equal(key("Tab"), false);
  assert.equal(key("Enter"), false);
  // Ctrl+Entrée: the lexicon's segmentation.
  entry.setText("屋 家", "expression");
  boxes.render(entry);
  assert.equal(key("Enter", { ctrlKey: true }), true);
  assert.deepEqual(changes, ["segment"]);
});

test("word boxes: the words of the additions shown by status, an unknown word offered as a draft", () => {
  const { context, entry } = load();
  const container = makeEl({ querySelectorAll: () => [] });
  const boxes = new context.WordBoxes(container, { propose: true, additions: false });
  entry.setText("我 爱 生(sen1)", "expression");
  boxes.render(entry, { additions: [
    { id: 7, kind: "word", status: "draft", hanzi: "我", pinyin: "ngai1", french: "je" },
    { id: 8, kind: "word", status: "validated", hanzi: "爱", pinyin: "oi4", french: "aimer" },
    { id: 9, kind: "word", status: "rejected", hanzi: "生", pinyin: "sen1", french: "naître" },
  ] });
  const html = container.innerHTML;
  assert.match(html, /is-add-draft/);
  assert.match(html, /is-add-validated/);
  assert.match(html, /\?modifier=7/);              // opened in the Saisie
  assert.match(html, /wb-word is-unknown/);          // 生: the rejected addition doesn't count
  assert.match(html, /data-propose-go/);             // « ＋ Brouillon »
  assert.equal(boxes.words[2].pinyin, "sen1");
});

test("a new sense for a known word of an expression: written as its :sense, the word then to add with that French", () => {
  const { context, entry } = load();
  entry.setText("我 屋家，", "expression");
  const [, [wu]] = entry.units();
  assert.equal(entry.senseAt(wu.pos, "foyer familial"), true);
  assert.equal(entry.text, "我 屋家:foyer_familial，", "before the punctuation, spaces as _");
  const c = entry.check()[1];
  assert.equal(c.status, "sense");
  assert.equal(c.sense, "foyer familial");
  // Another sense replaces it.
  assert.equal(entry.senseAt(wu.pos, "maison"), true);
  assert.equal(entry.text, "我 屋家:maison，");
  // The ＋ only on a word the lexicon has (屋家), in an expression.
  const boxes = new context.WordBoxes(makeEl({ querySelectorAll: () => [] }), { additions: false });
  entry.setText("我 屋家", "expression");
  boxes.render(entry);
  assert.match(boxes.container.innerHTML, /data-sense-open="1"/);
  assert.doesNotMatch(boxes.container.innerHTML, /data-sense-open="0"/);
  entry.setText("屋家", "word");
  boxes.render(entry);
  assert.doesNotMatch(boxes.container.innerHTML, /data-sense-open/);
});

function loadAdditionList() {
  const context = createContext({ document: makeDocumentStub() });
  loadScripts(context, [{ file: "AdditionList.js", exports: ["AdditionList"] }]);
  return context;
}

test("platform rendering: no spaces, no :sense hint, Chinese punctuation in the characters, Latin in the pinyin", () => {
  const ctx = loadAdditionList();
  assert.equal(ctx.AdditionList.platformHanzi("活到老 , 读到老 ?"), "活到老，读到老？");
  assert.equal(ctx.AdditionList.platformHanzi("我 把:prendre 书"), "我把书");
  assert.equal(ctx.AdditionList.platformHanzi("我 爱 食 «ma'a tinito»"), "我爱食 ma'a tinito");
  assert.equal(ctx.AdditionList.platformPinyin("ngai1 oi4 shit6 «ma'a tinito»"), "ngai¹ oi⁴ shit⁶ ma'a tinito");
  assert.equal(ctx.AdditionList.platformPinyin("fat6 dao4 lao3 ， tuk6"), "fat⁶ dao⁴ lao³, tuk⁶");
  // French typography: a space before ? ! ; :, none before , .
  assert.equal(ctx.AdditionList.platformPinyin("ngi2 ho3 ？ （ wuk5ka1 ） 。"), "ngi² ho³ ? (wuk⁵ka¹).");
});

test("an ambiguous character gets its reading pinned where it stands", () => {
  const { entry } = load();
  entry.setText("ngai_ 生人", "expression");
  const pos = entry.text.indexOf("生");
  assert.equal(entry.pinAt(pos, "sang1"), true);
  assert.equal(entry.text, "ngai_ 生(sang1)人");
  assert.equal(entry.pinAt(0, "x1"), false, "not a character");
});

test("an addition reopened with the lexicon: a reading is written only where needed", () => {
  const { context } = load();
  const P = context.Pronunciation;
  const dico = { lexiconPronunciations: [
    new P({ simp: "屋", trad: "屋", initial: "w", final: "uk", tone: "5" }),
    new P({ simp: "家", trad: "家", initial: "k", final: "a", tone: "1" }),
    new P({ simp: "生", trad: "生", initial: "s", final: "en", tone: "1" }),
    new P({ simp: "生", trad: "生", initial: "s", final: "ang", tone: "1" }),
  ] };
  const SaisieEntry = context.SaisieEntry;
  assert.equal(SaisieEntry.textFromStored("屋家", "wuk5ka1", "word", dico), "屋家");
  assert.equal(SaisieEntry.textFromStored("屋家 生", "wuk5ka1 sang1", "expression", dico), "屋家 生(sang1)");
  assert.equal(SaisieEntry.textFromStored("人", "ngin2", "word", dico), "人(ngin2)");      // unknown to the lexicon
  assert.equal(SaisieEntry.textFromStored("屋", "wuk6", "word", dico), "屋(wuk6)");       // another reading than the lexicon's
});

test("an addition edited: read back with its stored readings pinned", () => {
  const { context, entry } = load();
  context.Romanization.setInput("hakka_dict");
  const SaisieEntry = context.SaisieEntry;
  assert.equal(SaisieEntry.textFromStored("屋家", "wuk5ka1", "word"), "屋家(wuk5ka1)");
  assert.equal(SaisieEntry.textFromStored("我 屋家", "ngai1 wuk5ka1", "expression"), "我(ngai1) 屋家(wuk5ka1)");
  entry.setText(SaisieEntry.textFromStored("屋家", "wuk5ka1", "word"), "word");
  assert.equal(entry.values().pinyin, "wuk5ka1");
  assert.equal(entry.check()[0].status, "known");
});

test("Style du lexique : minuscules et pas de point pour un mot, majuscule pour une expression", () => {
  const { context } = load();
  const E = context.SaisieEntry;
  const msgs = (t, k, o) => [...E.styleIssues(t, k, o).map((i) => i.message)];
  assert.deepEqual(msgs("maison, foyer (la famille)", "word"), []);
  assert.deepEqual(msgs("On apprend à tout âge", "expression"), []);
  assert.deepEqual(msgs("We learn at any age.", "expression"), []);
  assert.equal(E.styleFix("Maison.", "word"), "maison");
  assert.equal(E.styleFix("manger ; repas", "word"), "manger, repas");
  assert.equal(E.styleFix("on apprend à tout âge", "expression"), "On apprend à tout âge");
  assert.equal(E.styleFix("  maison  ", "word"), "maison");
  // Nom propre, sigle, « etc. », points de suspension, longue explication : rien.
  assert.deepEqual(msgs("Papeete", "word", { properNoun: true }), []);
  assert.deepEqual(msgs("ADN", "word"), []);
  assert.deepEqual(msgs("fruits, légumes, etc.", "word"), []);
  assert.deepEqual(msgs("à propos de ...", "word"), []);
  assert.deepEqual(msgs("particule modale. elle adoucit le ton.", "word"), []);
  assert.deepEqual(msgs("", "word"), []);
});

test("« Même sens »: translations read as the server reads them (addition_duplicates.senses)", () => {
  const { context } = load();
  const senses = (t, lang) => [...context.SaisieEntry.senses(t, lang)].sort();
  assert.deepEqual(senses("la maison, le foyer (familial)", "fr"), ["foyer", "maison"]);
  assert.deepEqual(senses("to eat; a meal", "en"), ["eat", "meal"]);
  assert.deepEqual(senses("rouge ou vert", "fr"), ["rouge", "vert"]);
  assert.deepEqual(senses("", "fr"), []);
});
