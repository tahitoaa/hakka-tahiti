// Tests de RecordSteps (RecordSteps.js) : les étapes d'enregistrement du
// Parcours (page Suivi), réparties entre les parcours Saisie / Imports & IA.
//
// Run with: node --test tests/
const test = require("node:test");
const assert = require("node:assert/strict");
const { createContext, loadScripts } = require("./helpers/load");

function load() {
  const context = createContext({});
  loadScripts(context, [{ file: "RecordSteps.js", exports: ["RecordSteps"] }]);
  return context.RecordSteps;
}

const ITEMS = [
  { key: "word|wuk5ka1.wav", step: "a_enregistrer", kind: "word", addition: 1, origin: "Ajout", source: "", hanzi: "屋家", french: "maison" },
  { key: "word|ngai2.wav", step: "a_enregistrer", kind: "word", addition: 2, origin: "Ajout", source: "Texte collé", hanzi: "我", french: "je" },
  { key: "word|fan6.wav", step: "pret", kind: "word", addition: 3, origin: "IA", source: "", hanzi: "饭", french: "riz" },
  { key: "expression|我爱.wav", step: "a_enregistrer", kind: "expression", addition: null, origin: "Lexique", source: "", hanzi: "我 爱", french: "j'aime" },
];

test("fluxOf: imports = document importé ou IA ; le lexique va avec la Saisie", () => {
  const R = load();
  assert.deepEqual(ITEMS.map((it) => R.fluxOf(it)), ["saisie", "imports", "imports", "saisie"]);
});

test("counts per flux", () => {
  const R = load();
  assert.deepEqual(JSON.parse(JSON.stringify(R.counts(ITEMS, "saisie"))), { a_enregistrer: 2, prise: 0, pret: 0 });
  assert.deepEqual(JSON.parse(JSON.stringify(R.counts(ITEMS, "imports"))), { a_enregistrer: 1, prise: 0, pret: 1 });
});

test("filter: step, flux, kind and search", () => {
  const R = load();
  const keys = (list) => list.map((it) => it.key);
  assert.deepEqual(keys(R.filter(ITEMS, { step: "a_enregistrer", flux: "saisie" })), ["word|wuk5ka1.wav", "expression|我爱.wav"]);
  assert.deepEqual(keys(R.filter(ITEMS, { step: "a_enregistrer", flux: "saisie", kind: "word" })), ["word|wuk5ka1.wav"]);
  assert.deepEqual(keys(R.filter(ITEMS, { step: "a_enregistrer", flux: "saisie", query: "aime" })), ["expression|我爱.wav"]);
});

test("split: the key of an item's audio", () => {
  const R = load();
  assert.deepEqual(JSON.parse(JSON.stringify(R.split("expression|我爱.wav"))), { kind: "expression", filename: "我爱.wav" });
});

test("no flux: every origin together", () => {
  const R = load();
  assert.deepEqual(JSON.parse(JSON.stringify(R.counts(ITEMS, null))), { a_enregistrer: 3, prise: 0, pret: 1 });
  assert.equal(R.filter(ITEMS, { step: "a_enregistrer", flux: null }).length, 3);
});
