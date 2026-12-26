// Une phrase dite avec les sons de ses mots (learn.js), sans blanc entre eux.
// Joués l'un après l'autre par un lecteur ordinaire, ils laissent entendre deux
// silences : le chargement du mot suivant, et ceux du début et de la fin de
// chaque enregistrement. Ici les sons sont chargés ensemble, leurs silences
// coupés, puis enchaînés à l'instant près.
class SoundChain {
  static WINDOW = 0.01;    // secondes : le volume se mesure par tranches de 10 ms
  static QUIET = 0.04;     // sous 4 % du volume le plus fort du mot : du silence
  static BEFORE = 0.02;    // gardé avant : une consonne douce (h, f, s) commence sous le seuil
  static AFTER = 0.04;     // gardé après : la fin de la voyelle
  static FADE = 0.005;     // pas de claquement à la coupe

  /** Où commence et finit la voix, en secondes : { start, end }. Les silences
   *  à l'intérieur du mot restent. Un son tout à fait muet est gardé entier. */
  static voice(samples, rate) {
    const size = Math.max(1, Math.round(rate * SoundChain.WINDOW));
    const levels = [];
    for (let i = 0; i < samples.length; i += size) {
      const end = Math.min(i + size, samples.length);
      let sum = 0;
      for (let j = i; j < end; j++) sum += samples[j] * samples[j];
      levels.push(Math.sqrt(sum / (end - i)));
    }
    const limit = levels.reduce((a, b) => Math.max(a, b), 0) * SoundChain.QUIET;
    const loud = (level) => level > limit;
    const first = levels.findIndex(loud);
    const duration = samples.length / rate;
    if (first < 0) return { start: 0, end: duration };
    const last = levels.length - 1 - levels.slice().reverse().findIndex(loud);
    return {
      start: Math.max(0, (first * size) / rate - SoundChain.BEFORE),
      end: Math.min(duration, ((last + 1) * size) / rate + SoundChain.AFTER),
    };
  }

  constructor() {
    this.loaded = new Map(); // adresse -> promesse de { buffer, start, end }
    this.playing = [];
    this.turn = 0;
  }

  static get supported() { return typeof (globalThis.AudioContext || globalThis.webkitAudioContext) === "function"; }

  context() {
    this.ctx ||= new (globalThis.AudioContext || globalThis.webkitAudioContext)();
    return this.ctx;
  }

  /** Charge les sons d'avance ; un échec se retente à la lecture. */
  load(urls) {
    return Promise.all(urls.map((url) => {
      if (!this.loaded.has(url)) {
        const sound = fetch(url).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.arrayBuffer(); })
          .then((data) => new Promise((resolve, reject) => { this.context().decodeAudioData(data, resolve, reject); }))
          .then((buffer) => ({ buffer, ...SoundChain.voice(buffer.getChannelData(0), buffer.sampleRate) }));
        this.loaded.set(url, sound);
        sound.catch(() => this.loaded.delete(url));
      }
      return this.loaded.get(url);
    }));
  }

  /** Joue les sons à la suite. Rend false si l'un d'eux n'a pas pu être chargé :
   *  rien n'est joué, à l'appelant de faire autrement. */
  async play(urls) {
    this.stop();
    const turn = this.turn;
    const ctx = this.context();
    let sounds;
    try {
      ctx.resume?.(); // dans le clic : sinon le navigateur garde le son bloqué
      sounds = await this.load(urls);
    } catch (e) {
      return turn !== this.turn; // arrêté entre-temps : plus rien à faire
    }
    if (turn !== this.turn) return true;
    let at = ctx.currentTime + 0.03;
    for (const { buffer, start, end } of sounds) {
      const source = ctx.createBufferSource();
      const volume = ctx.createGain();
      const length = end - start;
      source.buffer = buffer;
      source.connect(volume).connect(ctx.destination);
      volume.gain.setValueAtTime(0, at);
      volume.gain.linearRampToValueAtTime(1, at + SoundChain.FADE);
      volume.gain.setValueAtTime(1, at + length - SoundChain.FADE);
      volume.gain.linearRampToValueAtTime(0, at + length);
      source.start(at, start, length);
      this.playing.push(source);
      at += length;
    }
    return true;
  }

  stop() {
    this.turn++;
    for (const source of this.playing) { try { source.stop(); } catch (e) { /* déjà fini */ } }
    this.playing = [];
  }
}
