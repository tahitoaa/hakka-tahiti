// Tests de DuplicateAlert (DuplicateAlert.js) : le bandeau « ⚠ Doublon » de
// la Saisie, le plus tôt possible -- sans les tons dès les syllabes tapées,
// puis les mêmes caractères.
//
// Run with: node --test tests/
const test = require("node:test");
const assert = require("node:assert/strict");
const { createContext, loadScripts } = require("./helpers/load");

function load() {
  const context = createContext({});
  loadScripts(context, [{ file: "DuplicateAlert.js", exports: ["DuplicateAlert"] }]);
  return context.DuplicateAlert;
}

const LEXICON = [
  { source: "lexicon", kind: "word", hanzi: "屋家", pinyin: "wuk5ka1", french: "maison" },
  { source: "lexicon", kind: "word", hanzi: "乌鸦", pinyin: "wu1a1", french: "corbeau" },
  { source: "lexicon", kind: "expression", hanzi: "我 爱 屋家", pinyin: "ngai2 oi4 wuk5ka1", french: "J'aime la maison." },
];
// Lectures des caractères, et suggestions des syllabes tapées.
const CHARS = { 屋: ["wuk5"], 家: ["ka1"], 我: ["ngai2"], 生: ["sen1", "sang1"] };
const TYPED = { wuk: ["wuk5", "wu1"], wuk5: ["wuk5"], ka: ["ka1", "ka3"], ka1: ["ka1"], vuk: ["wuk5"] };
const lookups = {
  charReadings: (c) => CHARS[c] || [],
  typedReadings: (syl) => TYPED[syl.replace(/_$/, "")] || [],
};

function find(D, text, { kind = "word", complete = false, pinyin = "", items = LEXICON, ...rest } = {}) {
  return D.find({ kind, hanzi: text, pinyin, complete, positions: D.positions(text, lookups), ...rest }, D.prepare(items));
}

test("toneless / toned / hanziKey", () => {
  const D = load();
  const arr = (x) => JSON.parse(JSON.stringify(x));
  assert.deepEqual(arr(D.toneless("wuk⁵ ka¹")), ["wuk", "ka"]);
  assert.deepEqual(arr(D.toneless("wuk5ka1")), ["wuk", "ka"]);
  assert.deepEqual(arr(D.toneless("«ma'a» ngai_")), ["ngai"]);
  assert.equal(D.toned("wuk⁵ ka¹"), "wuk5ka1");
  assert.equal(D.hanziKey("若 爸爸:père 生(sen1) «ma'a»"), "若爸爸生");
});

test("positions: syllables typed, characters with their readings, a pinned reading", () => {
  const D = load();
  const p = JSON.parse(JSON.stringify(D.positions("屋ka", lookups).map((s) => [...s].sort())));
  assert.deepEqual(p, [["wuk"], ["ka"]]);
  const pinned = JSON.parse(JSON.stringify(D.positions("生(sang1)家", lookups).map((s) => [...s])));
  assert.deepEqual(pinned, [["sang"], ["ka"]]);
  // *commentaires* et :sens ne sont pas des syllabes.
  assert.equal(D.positions("wuk ka *note* 好:bon", lookups).length, 3);
});

test("possible as soon as the syllables are typed, without tones", () => {
  const D = load();
  const r = find(D, "wuk ka");
  assert.equal(r.level, "possible");
  assert.equal(r.hits[0].item.hanzi, "屋家");
  assert.equal(r.hits[0].why, "sound");
  // Tapé dans un autre système : les suggestions donnent la lecture Wenfa.
  assert.equal(find(D, "vuk ka").level, "possible");
  // Une seule syllabe : pas d'alerte (les homophones sont la règle).
  assert.equal(find(D, "wuk").level, "");
});

test("probable once the characters are those of an existing entry", () => {
  const D = load();
  const r = find(D, "屋家", { complete: true, pinyin: "wuk5ka1" });
  assert.equal(r.level, "probable");
  assert.equal(r.hits[0].why, "hanzi");
});

test("all characters chosen: only the same pronunciation, tones included, stays possible", () => {
  const D = load();
  const items = [{ source: "lexicon", kind: "word", hanzi: "物家", pinyin: "wuk5ka1", french: "x" }];
  assert.equal(find(D, "屋家", { complete: true, pinyin: "wuk5ka1", items }).level, "possible");
  assert.equal(find(D, "屋家", { complete: true, pinyin: "wuk3ka1", items }).level, "");
});

test("same kind only; rejected and edited additions left out", () => {
  const D = load();
  assert.equal(find(D, "ngai oi wuk ka", { kind: "word" }).level, "");
  const TYPED_EXPR = { ngai: ["ngai2"], oi: ["oi4"] };
  const r = D.find({ kind: "expression", hanzi: "ngai oi wuk ka", complete: false,
    positions: D.positions("ngai oi wuk ka", { typedReadings: (s) => TYPED_EXPR[s] || TYPED[s] || [] }) }, D.prepare(LEXICON));
  assert.equal(r.level, "possible");
  const additions = [
    { source: "addition", id: 1, kind: "word", hanzi: "屋家", pinyin: "wuk5ka1", status: "rejected" },
    { source: "addition", id: 2, kind: "word", hanzi: "屋家", pinyin: "wuk5ka1", status: "draft" },
  ];
  assert.equal(find(D, "屋家", { complete: true, pinyin: "wuk5ka1", items: additions }).hits.length, 1);
  assert.equal(find(D, "屋家", { complete: true, pinyin: "wuk5ka1", items: additions, excludeId: 2 }).level, "");
});
