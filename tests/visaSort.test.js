// Tests for the visas filter and sort of the « Ajouts » table (ValidationTable).
//
// Run with: node --test 'tests/**/*.test.js'
const test = require("node:test");
const assert = require("node:assert/strict");
const { createContext, loadScripts, makeDocumentStub } = require("./helpers/load");

function load() {
  const context = createContext({ document: makeDocumentStub(), localStorage: { getItem: () => null, setItem: () => {} } });
  loadScripts(context, [{ file: "AdditionList.js", exports: ["AdditionList", "ValidationTable"] }]);
  return context.ValidationTable;
}

test("visaLabel: favorables, défavorables, partagés, sans visa", () => {
  const V = load();
  assert.equal(V.visaLabel({ ok: 2, ko: 0 }), "👍 Favorables");
  assert.equal(V.visaLabel({ ok: 0, ko: 1 }), "👎 Défavorables");
  assert.equal(V.visaLabel({ ok: 1, ko: 1 }), "👍👎 Partagés");
  assert.equal(V.visaLabel({ ok: 0, ko: 0 }), "Sans visa");
  assert.equal(V.visaLabel(null), "…");   // pas encore lus
});

test("sortByVisas: dans les deux sens, l'ordre habituel à égalité", () => {
  const V = load();
  const n = { 1: { ok: 0, ko: 0 }, 2: { ok: 0, ko: 2 }, 3: { ok: 1, ko: 0 }, 4: { ok: 1, ko: 1 }, 5: { ok: 3, ko: 0 }, 6: null };
  const items = [1, 2, 3, 4, 5, 6].map((id) => ({ id }));
  const ids = (by) => [...V.sortByVisas(items, by, (a) => n[a.id])].map((a) => a.id).join();
  assert.equal(ids("ok"), "5,3,4,1,6,2");
  assert.equal(ids("ko"), "2,4,1,6,3,5");
  assert.equal(items.map((a) => a.id).join(), "1,2,3,4,5,6");   // la liste de départ ne bouge pas
});
test("approved: un 👍 et aucun 👎 -- un avis partagé reste à revoir", () => {
  const V = load();
  assert.equal(V.approved({ ok: 1, ko: 0 }), true);
  assert.equal(V.approved({ ok: 2, ko: 1 }), false);
  assert.equal(V.approved({ ok: 0, ko: 0 }), false);
  assert.equal(V.approved(null), false);   // visas pas encore lus : rien n'est masqué
});