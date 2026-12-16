// Tests for AdditionList.wordColumns: an expression of the slideshow cut
// into its words, the reading of each above its characters (as Sentence.js).
//
// Run with: node --test 'tests/**/*.test.js'
const test = require("node:test");
const assert = require("node:assert/strict");
const { createContext, loadScripts, makeDocumentStub } = require("./helpers/load");

function load() {
  const context = createContext({ document: makeDocumentStub(), localStorage: { getItem: () => null, setItem: () => {} } });
  loadScripts(context, [{ file: "AdditionList.js", exports: ["AdditionList"] }]);
  return context.AdditionList;
}
const plain = (cols) => cols && [...cols].map((c) => ({ ...c }));

test("wordColumns: un mot, sa lecture", () => {
  const A = load();
  assert.deepEqual(plain(A.wordColumns("我 爱 屋家", "ngai2 oi4 wuk5ka1")),
    [{ hanzi: "我", pinyin: "ngai2" }, { hanzi: "爱", pinyin: "oi4" }, { hanzi: "屋家", pinyin: "wuk5ka1" }]);
});

test("wordColumns: la ponctuation, une colonne à part ; un «texte» tel quel", () => {
  const A = load();
  assert.deepEqual(plain(A.wordColumns("好， «Tahiti» 屋家 。", "ho3, «Tahiti» wuk5ka1 .")), [
    { hanzi: "好", pinyin: "ho3" }, { punct: true, hanzi: "，", pinyin: "" },
    { text: true, hanzi: "Tahiti", pinyin: "" }, { hanzi: "屋家", pinyin: "wuk5ka1" }, { punct: true, hanzi: "。", pinyin: "" }]);
});

test("wordColumns: rien quand les lignes ne s'apparient pas, ou pour un seul mot", () => {
  const A = load();
  assert.equal(A.wordColumns("我爱 屋家", "ngai2 oi4 wuk5ka1"), null);
  assert.equal(A.wordColumns("畀 𠊎", ""), null);
  assert.equal(A.wordColumns("屋家", "wuk5ka1"), null);
});
