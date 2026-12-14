// Tests for Parcours (Parcours.js): the browser-free part (filter, counts,
// characters and their dictionary links, what each button does).
//
// Run with: node --test 'tests/**/*.test.js'
const test = require("node:test");
const assert = require("node:assert/strict");
const { createContext, loadScripts } = require("./helpers/load");

function load() {
  const context = createContext({ URLSearchParams });
  loadScripts(context, [{ file: "Parcours.js", exports: ["Parcours"] }]);
  return context.Parcours;
}

const items = [
  { id: "a1", addition: 1, step: "brouillon", hanzi: "猫", pinyin: "miau1", french: "chat", key: "word|miau1.wav" },
  { id: "a2", addition: 2, step: "a_valider", hanzi: "屋家", pinyin: "wuk5 ka1", french: "maison", key: "word|wuk5ka1.wav" },
  { id: "rword|sui3.wav", addition: null, step: "a_enregistrer", hanzi: "水", pinyin: "sui3", french: "eau", theme: "Nature", key: "word|sui3.wav" },
];

test("counts and filter by step and text", () => {
  const P = load();
  assert.deepEqual({ ...P.counts(items) }, { brouillon: 1, a_valider: 1, a_enregistrer: 1 });
  assert.deepEqual([...P.filter(items, "", "maison").map((i) => i.id)], ["a2"]);
  assert.deepEqual([...P.filter(items, "a_enregistrer", "").map((i) => i.id)], ["rword|sui3.wav"]);
  assert.deepEqual([...P.filter(items, "", "nature").map((i) => i.id)], ["rword|sui3.wav"]);
  assert.deepEqual(P.filter(items, "brouillon", "eau").length, 0);
});

test("characters with their syllables, and the quick-search link", () => {
  const P = load();
  const pairs = P.chars("屋家", "wuk5 ka1");
  assert.deepEqual([...pairs.map((p) => `${p.c}${p.r}`)], ["屋wuk5", "家ka1"]);
  const url = P.dictUrl(pairs, 1);
  assert.ok(url.endsWith("#rapide"));
  const q = new URLSearchParams(url.split("?")[1].split("#")[0]);
  assert.equal(q.get("c"), "家");
  assert.equal(q.get("r"), "ka1");
  assert.equal(q.get("w"), "屋家");
  assert.equal(q.get("wr"), "wuk5 ka1");
  // Not aligned: no reading.
  assert.deepEqual([...P.chars("我爱", "ngai2").map((p) => p.r)], ["", ""]);
});

test("buttons: validate, reject, record", () => {
  const P = load();
  const editor = { edit: true, validate: false };
  const validator = { edit: true, validate: true };
  assert.equal(P.validateTo(items[0], editor), "review");
  assert.equal(P.validateTo(items[1], editor), null);
  assert.equal(P.validateTo(items[1], validator), "validated");
  assert.equal(P.validateTo(items[2], validator), null); // lexicon entry
  assert.equal(P.rejectable(items[1], editor), false);
  assert.equal(P.rejectable(items[1], validator), true);
  assert.equal(P.recordable(items[2]), true);
  assert.equal(P.recordable(items[0]), false);
  assert.equal(P.stepAfter("validated"), "a_enregistrer");
  assert.equal(P.tones("wuk5 ka1"), "wuk⁵ ka¹");
});
