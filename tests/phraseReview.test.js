// « Relecture des phrases » (PhraseReview.js) : ce que montre chaque filtre.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createContext, loadScripts, makeDocumentStub } = require("./helpers/load");

const { PhraseReview } = loadScripts(createContext({ document: makeDocumentStub() }), [
  { file: "PhraseReview.js", exports: ["PhraseReview"] },
]);
const filters = (status, ok, ko, mine) => PhraseReview.FILTERS.map(([id]) => id)
  .filter((id) => id !== "all" && PhraseReview.matches(id, { status }, { ok, ko }, mine)).join(" ");

test("une phrase à relire attend mon visa, puis une décision", () => {
  assert.equal(filters("review", 0, 0, ""), "mine");
  assert.equal(filters("review", 1, 0, ""), "mine approved");
  assert.equal(filters("review", 1, 0, "ok"), "approved");
});

test("un seul visa défavorable suffit : à corriger", () => {
  assert.equal(filters("review", 2, 1, "ok"), "disputed");
});

test("une phrase décidée n'est plus à relire", () => {
  assert.equal(filters("validated", 0, 0, ""), "validated");
  assert.equal(filters("rejected", 0, 1, ""), "rejected");
});
