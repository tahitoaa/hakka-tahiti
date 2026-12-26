// Les mots d'une phrase, dits sans blanc entre eux (SoundChain.js).
const test = require("node:test");
const assert = require("node:assert");
const { createContext, loadScripts } = require("./helpers/load.js");

const { SoundChain } = loadScripts(createContext(), [{ file: "SoundChain.js", exports: ["SoundChain"] }]);
const RATE = 8000;
/** [[secondes, volume], …] -> échantillons. */
const sound = (...parts) => Float32Array.from(parts.flatMap(([seconds, volume]) =>
  Array.from({ length: Math.round(seconds * RATE) }, (_, i) => volume * Math.sin(i))));
const near = (a, b) => assert.ok(Math.abs(a - b) <= 0.011, `${a} au lieu de ${b}`);

test("les silences du début et de la fin sont coupés, un souffle gardé", () => {
  const { start, end } = SoundChain.voice(sound([0.4, 0.002], [0.3, 0.5], [0.6, 0.002]), RATE);
  near(start, 0.4 - SoundChain.BEFORE);
  near(end, 0.7 + SoundChain.AFTER);
});

test("une pause à l'intérieur du mot reste", () => {
  const { start, end } = SoundChain.voice(sound([0.2, 0], [0.2, 0.5], [0.3, 0], [0.2, 0.4], [0.2, 0]), RATE);
  near(end - start, 0.7 + SoundChain.BEFORE + SoundChain.AFTER);
});

test("un enregistrement faible se coupe pareil, un son muet reste entier", () => {
  near(SoundChain.voice(sound([0.3, 0.0002], [0.3, 0.02]), RATE).start, 0.3 - SoundChain.BEFORE);
  const { start, end } = SoundChain.voice(sound([0.5, 0]), RATE);
  assert.deepStrictEqual([start, end], [0, 0.5]);
});
