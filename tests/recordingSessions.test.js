// Tests for RecordingSessions (RecordingSessions.js): how many takes, and how
// many items they hold.
//
// Run with: node --test 'tests/**/*.test.js'
const test = require("node:test");
const assert = require("node:assert/strict");
const { createContext, loadScripts } = require("./helpers/load");

test("totals: prises et éléments, par état (automatique : traitée quand chaque élément a son audio)", () => {
  const context = createContext({});
  loadScripts(context, [{ file: "RecordingSessions.js", exports: ["RecordingSessions"] }]);
  const R = context.RecordingSessions;
  const sessions = [
    { items: [{ audio: true }, {}, { audio: true }] },
    { items: [] },
    { status: "to_process", items: [{ audio: true }] },
  ];
  const text = (status) => R.totalsText(R.totals(sessions, status));
  assert.equal(text("to_process"), "2 prises · 3 éléments");
  assert.equal(text("processed"), "1 prise · 1 élément");
  assert.equal(text(""), "3 prises · 4 éléments");
  assert.equal(R.totalsText(R.totals([], "")), "0 prise · 0 élément");
  assert.equal(R.status({ items: [] }), "to_process", "une prise vide n'est pas traitée");
});