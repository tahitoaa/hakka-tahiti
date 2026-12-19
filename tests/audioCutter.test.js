// Tests for AudioCutter (AudioCutter.js): reading .wav files, finding the
// spoken passages, matching them to the items of a take, cutting a clip.
//
// Run with: node --test 'tests/**/*.test.js'
const test = require("node:test");
const assert = require("node:assert/strict");
const { createContext, loadScripts } = require("./helpers/load");

function load() {
  const context = createContext({ ArrayBuffer, DataView, Float32Array });
  loadScripts(context, [
    { file: "WavRecorder.js", exports: ["WavRecorder"] },
    { file: "AudioCutter.js", exports: ["AudioCutter"] },
  ]);
  return context;
}

/** A WAV file by hand: `frames` is a list of per-channel sample lists. */
function wav(frames, { rate = 8000, bits = 16, format = 1, extensible = false } = {}) {
  const channels = frames[0].length, bytes = bits / 8;
  const fmtSize = extensible ? 40 : 16;
  const data = frames.length * channels * bytes;
  const buf = new ArrayBuffer(12 + 8 + fmtSize + 8 + data);
  const v = new DataView(buf);
  const text = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  text(0, "RIFF"); v.setUint32(4, buf.byteLength - 8, true); text(8, "WAVE");
  text(12, "fmt "); v.setUint32(16, fmtSize, true);
  v.setUint16(20, extensible ? 0xfffe : format, true); v.setUint16(22, channels, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * channels * bytes, true);
  v.setUint16(32, channels * bytes, true); v.setUint16(34, bits, true);
  if (extensible) { v.setUint16(36, 22, true); v.setUint16(44, format, true); }
  let o = 20 + fmtSize;
  text(o, "data"); v.setUint32(o + 4, data, true); o += 8;
  for (const f of frames) for (const s of f) {
    if (format === 3) v.setFloat32(o, s, true);
    else if (bits === 16) v.setInt16(o, Math.round(s * 32767), true);
    else if (bits === 24) { const n = Math.round(s * 8388607); v.setUint8(o, n & 255); v.setUint8(o + 1, (n >> 8) & 255); v.setUint8(o + 2, (n >> 16) & 255); }
    else if (bits === 8) v.setUint8(o, Math.round(s * 127) + 128);
    o += bytes;
  }
  return buf;
}

const close = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

test("decodeWav: 16-bit mono, the WavRecorder output", () => {
  const { AudioCutter, WavRecorder } = load();
  const a = AudioCutter.decodeWav(WavRecorder.encodeWav([new Float32Array([0, 0.5, -0.5])], 48000));
  assert.equal(a.rate, 48000);
  assert.equal(a.samples.length, 3);
  close(a.samples[1], 0.5);
  close(a.samples[2], -0.5);
});

test("decodeWav: stereo 24-bit, 8-bit, float and extensible are mixed down to mono", () => {
  const { AudioCutter } = load();
  const st = AudioCutter.decodeWav(wav([[0.5, -0.5], [0.4, 0.2]], { bits: 24 }));
  assert.equal(st.samples.length, 2);
  close(st.samples[0], 0);
  close(st.samples[1], 0.3);
  close(AudioCutter.decodeWav(wav([[0.5]], { bits: 8 })).samples[0], 0.5, 0.01);
  close(AudioCutter.decodeWav(wav([[0.25]], { bits: 32, format: 3 })).samples[0], 0.25);
  close(AudioCutter.decodeWav(wav([[0.25]], { bits: 32, format: 3, extensible: true })).samples[0], 0.25);
  assert.equal(AudioCutter.decodeWav(new ArrayBuffer(20)), null);
});

/** Silence (faint noise) with tones at the given [start, end] seconds. */
function take(rate, seconds, words) {
  const s = new Float32Array(rate * seconds);
  let seed = 1;
  for (let i = 0; i < s.length; i++) { seed = (seed * 16807) % 2147483647; s[i] = ((seed / 2147483647) - 0.5) * 0.002; }
  for (const [a, b] of words) for (let i = a * rate; i < b * rate; i++) s[i] += 0.5 * Math.sin(i / 3);
  return s;
}

test("detect: the spoken passages, a short pause inside a word kept together, clicks ignored", () => {
  const { AudioCutter } = load();
  const rate = 8000;
  const s = take(rate, 8, [[1, 1.6], [1.75, 2.1], [3, 3.05], [4, 5], [6.5, 7.2]]);
  const found = AudioCutter.detect(AudioCutter.envelope(s, rate));
  assert.deepEqual([...found].map((x) => [x.start, x.end]).map((p) => [...p]), [[1, 2.1], [4, 5], [6.5, 7.2]]);
  assert.deepEqual([...AudioCutter.detect(AudioCutter.envelope(new Float32Array(8000), rate))], []);
});

test("align: in order, merging the shortest gaps, or empty at the end", () => {
  const { AudioCutter } = load();
  const segs = [{ start: 1, end: 2 }, { start: 2.2, end: 2.5 }, { start: 4, end: 5 }];
  assert.deepEqual([...AudioCutter.align(segs, 3)].map((c) => [c.start, c.end]).map((p) => [...p]), [[1, 2], [2.2, 2.5], [4, 5]]);
  assert.deepEqual([...AudioCutter.align(segs, 2)].map((c) => [c.start, c.end]).map((p) => [...p]), [[1, 2.5], [4, 5]]);
  const more = AudioCutter.align(segs, 4);
  assert.equal(more[3], null);
  assert.deepEqual([more[2].start, more[2].end], [4, 5]);
});

test("align: with the « ✓ Lu » times, each item takes what was said before its mark", () => {
  const { AudioCutter } = load();
  const segs = [{ start: 1, end: 2 }, { start: 2.2, end: 2.5 }, { start: 4, end: 5 }, { start: 8, end: 9 }];
  // Item 2 was skipped (nothing between its mark and the previous one); item 4 has no mark.
  const cuts = AudioCutter.align(segs, 4, [3, 3.5, 5.4, null]);
  assert.deepEqual([cuts[0].start, cuts[0].end], [1, 2.5]);
  assert.equal(cuts[1], null);
  assert.deepEqual([cuts[2].start, cuts[2].end], [4, 5]);
  assert.equal(cuts[3], null);
});

test("clip: padding, bounded by the file, faded at both ends", () => {
  const { AudioCutter } = load();
  const audio = { rate: 100, samples: new Float32Array(300).fill(1) };
  const c = AudioCutter.clip(audio, { start: 1, end: 2 }, { pad: 0.1, fade: 0.05 });
  assert.equal(c.length, 120);
  assert.equal(c[0], 0);
  assert.equal(c[60], 1);
  assert.ok(c[c.length - 1] < 0.25);
  assert.equal(AudioCutter.clip(audio, { start: 0, end: 0.5 }, { pad: 0.2, fade: 0 }).length, 70);
});

test("fit: la taille du dessin reste la même à chaque dessin sur un écran dense (Android)", () => {
  // Comme dans un navigateur : canvas.height et l'attribut height sont la même valeur.
  const context = createContext({ devicePixelRatio: 3 });
  loadScripts(context, [{ file: "AudioCutter.js", exports: ["AudioCutter"] }]);
  const canvas = { clientWidth: 400, width: 300, height: 220, style: {}, dataset: {},
    getAttribute: (n) => String(canvas[n]), getContext: () => ({ setTransform() {} }) };
  const sizes = [];
  for (let i = 0; i < 5; i++) {
    const [, w, h] = context.AudioCutter.prototype.fit.call({}, canvas, 220);
    sizes.push([w, h, canvas.width, canvas.height].join());
  }
  assert.equal(new Set(sizes).size, 1, sizes.join(" | "));
  assert.equal(sizes[0].split(",")[1], "220");
});

test("reflow: from an item on, each takes the next passage, skipping ignored sounds", () => {
  const { AudioCutter } = load();
  const found = [1, 3, 5, 7, 9].map((t) => ({ start: t, end: t + 1 }));
  const cuts = [{ start: 1, end: 2 }, { start: 3, end: 4 }, { start: 5, end: 6 }, { start: 7, end: 8 }];
  const pairs = (cs) => [...cs].map((c) => (c ? [c.start, c.end] : null)).map((p) => (p ? [...p] : p));
  // Son raté : celui du 2e (3–4) est ignoré, il prend 5–6, et la suite se décale.
  assert.deepEqual(pairs(AudioCutter.reflow(found, cuts, 1, [{ start: 3, end: 4 }])), [[1, 2], [5, 6], [7, 8], [9, 10]]);
  // Reprendre après un élément ajusté à la main (le 1er finit à 3.5) : 3–4 chevauche, on repart de 5.
  const fixed = [{ start: 1, end: 3.5 }, ...cuts.slice(1)];
  assert.deepEqual(pairs(AudioCutter.reflow(found, fixed, 1)), [[1, 3.5], [5, 6], [7, 8], [9, 10]]);
  // Plus assez de sons : les derniers restent vides.
  assert.deepEqual(pairs(AudioCutter.reflow(found.slice(0, 3), cuts, 2, [{ start: 5, end: 6 }])), [[1, 2], [3, 4], null, null]);
});

test("splitLong: a passage too long to transcribe at once is cut at its quietest point", () => {
  const { AudioCutter } = load();
  const env = new Float32Array(3000).fill(0.5);
  env[1200] = 0.01;                      // a dip at 12 s
  const out = [...AudioCutter.splitLong([{ start: 2, end: 25 }, { start: 26, end: 28 }], env, { maxLength: 15 })];
  assert.deepEqual(out.map((s) => [s.start, s.end]).map((p) => [...p]), [[2, 12], [12, 25], [26, 28]]);
});

test("moveItem / insertAt : la liste éditée dans l'outil, les sons restent dans l'ordre de l'audio", () => {
  const context = createContext({});
  loadScripts(context, [{ file: "AudioCutter.js", exports: ["AudioCutter"] }]);
  const A = context.AudioCutter;
  const found = [{ start: 0, end: 1 }, { start: 2, end: 3 }, { start: 4, end: 5 }];
  const fake = {
    items: [{ label: "a" }, { label: "b" }], cuts: [{ start: 0, end: 1 }, { start: 2, end: 3 }],
    found, ignored: [], current: 0, changedAll() {},
  };
  A.prototype.moveItem.call(fake, 0, 1);
  assert.deepEqual(fake.items.map((i) => i.label), ["b", "a"]);
  assert.deepEqual(fake.cuts.map((c) => c.start), [0, 2], "les sons ne bougent pas");
  assert.equal(fake.current, 1);
  A.prototype.insertAt.call(fake, 1, { label: "x" });
  assert.deepEqual(fake.items.map((i) => i.label), ["b", "x", "a"]);
  assert.deepEqual(fake.cuts.map((c) => c && c.start), [0, 2, 4], "le mot inséré prend le son suivant, la suite se décale");
});

test("pieces / clip : les morceaux muets sont sautés, l'audio ne change pas", () => {
  const context = createContext({ Float32Array });
  loadScripts(context, [{ file: "AudioCutter.js", exports: ["AudioCutter"] }]);
  const A = context.AudioCutter;
  assert.deepEqual(JSON.parse(JSON.stringify(A.pieces(0, 10, [{ start: 2, end: 3 }, { start: 8, end: 12 }]))), [[0, 2], [3, 8]]);
  assert.deepEqual(JSON.parse(JSON.stringify(A.merge([{ start: 3, end: 4 }, { start: 1, end: 2 }, { start: 1.5, end: 3 }]))), [{ start: 1, end: 4 }]);
  const samples = new Float32Array(100).fill(1);
  const audio = { rate: 10, samples };
  const out = A.clip(audio, { start: 2, end: 8 }, { pad: 0, fade: 0, muted: [{ start: 4, end: 6 }] });
  assert.equal(out.length, 40, "6 s moins 2 s muettes, à 10 Hz");
  assert.equal(samples.every((v) => v === 1), true, "l'audio affiché n'est pas touché");
  const fake = { muted: [], selection: { start: 1, end: 2 }, history: [], mutedChanged() {} };
  assert.equal(A.prototype.mute.call(fake), true);
  assert.deepEqual(JSON.parse(JSON.stringify(fake.muted)), [{ start: 1, end: 2 }]);
  fake.selection = { start: 1.5, end: 3 };
  A.prototype.unmute.call(fake);
  assert.deepEqual(JSON.parse(JSON.stringify(fake.muted)), [{ start: 1, end: 1.5 }]);
  A.prototype.undo.call(fake);
  assert.deepEqual(JSON.parse(JSON.stringify(fake.muted)), [{ start: 1, end: 2 }], "↶ revient en arrière");
  A.prototype.undo.call(fake);
  assert.deepEqual(JSON.parse(JSON.stringify(fake.muted)), []);
});

test("segments libres (transcription) : supprimer, fusionner, couper… et ↶ annuler", () => {
  const context = createContext({});
  loadScripts(context, [{ file: "AudioCutter.js", exports: ["AudioCutter"] }]);
  const A = context.AudioCutter;
  const fake = {
    free: true, segHistory: [], pin: null, current: 0,
    items: [{ speaker: 0 }, { speaker: 1 }, { speaker: 0 }],
    cuts: [{ start: 0, end: 1 }, { start: 2, end: 3 }, { start: 4, end: 5 }],
    changedAll() {}, select() {},
  };
  const P = A.prototype;
  const call = (name, ...args) => P[name].call(fake, ...args);
  fake.snapshot = () => P.snapshot.call(fake);
  call("remove", 1);
  assert.deepEqual(fake.cuts.map((c) => c.start), [0, 4]);
  fake.current = 0;
  call("mergeNext");
  assert.deepEqual(JSON.parse(JSON.stringify(fake.cuts)), [{ start: 0, end: 5 }]);
  assert.equal(fake.segHistory.length, 2);
  call("undoSegments");
  assert.deepEqual(fake.cuts.map((c) => c.start), [0, 4], "↶ : la fusion défaite");
  call("undoSegments");
  assert.deepEqual(fake.cuts.map((c) => c.start), [0, 2, 4], "↶ : le segment supprimé revient");
  assert.deepEqual(fake.items.map((i) => i.speaker), [0, 1, 0], "avec son locuteur");
  assert.equal(call("undoSegments"), false);
  // Hors transcription (prises) : rien n'est retenu.
  fake.free = false;
  call("remove", 0);
  assert.equal(fake.segHistory.length, 0);
});
