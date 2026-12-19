// Tests for the Suivi journey: each addition counted at one step only.
// A validated addition still to record or in a prise (« recording ») is
// neither in « Validés » nor in « Sur e-reo ».
//
// Run with: node --test 'tests/**/*.test.js'
const test = require("node:test");
const assert = require("node:assert/strict");
const { createContext, loadScripts, makeDocumentStub } = require("./helpers/load");

function load() {
  const context = createContext({ document: makeDocumentStub(), localStorage: { getItem: () => null, setItem: () => {} } });
  loadScripts(context, [{ file: "AdditionList.js", exports: ["AdditionList", "ValidationTable"] }]);
  return context.AdditionList;
}

test("one step per addition, from « Validés » on", () => {
  const AL = load();
  const table = Object.create(AL.prototype);
  const adds = [
    { id: 1, status: "review" },
    { id: 2, status: "validated", on_platform: false },   // audio prêt
    { id: 3, status: "validated", on_platform: false },   // à enregistrer
    { id: 4, status: "validated", on_platform: true },    // reçu, audio réglé
    { id: 5, status: "validated", on_platform: true },    // reçu, sans audio
  ];
  table.recording = new Set([3, 5]);
  const at = (f) => adds.filter((a) => table.matchesFilter(a, f)).map((a) => a.id).join();
  assert.equal(at("review"), "1");
  assert.equal(at("validated"), "2");
  assert.equal(at("on_platform"), "4");
  // Avant que l'enregistrement soit lu : comme avant.
  table.recording = undefined;
  assert.equal(at("validated"), "2,3");
});
