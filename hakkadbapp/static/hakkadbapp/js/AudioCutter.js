/* AudioCutter -- découper un long enregistrement en ligne, sans Audacity.
 *
 * Le fichier entier reste tel quel ; on n'en garde que des bornes (secondes) :
 * une par élément (mot d'une prise, tour de parole d'une transcription…).
 * Les fichiers des mots se fabriquent ensuite dans le navigateur (clip()).
 *
 *   const audio = AudioCutter.decodeWav(arrayBuffer)       // { rate, samples } ou null
 *               || await AudioCutter.decode(arrayBuffer);   // autre format : le navigateur
 *   const env = AudioCutter.envelope(audio.samples, audio.rate);
 *   const found = AudioCutter.detect(env, { sensitivity: 0.3 });   // [{ start, end }]
 *   const cuts = AudioCutter.align(found, items.length, marks);    // [{ start, end } | null]
 *   const view = new AudioCutter(element, { audio, items, cuts, onChange, onSelect });
 *   const wav = WavRecorder.encodeWav([AudioCutter.clip(audio, cut)], audio.rate);
 *
 * Statiques sans navigateur (testées) : decodeWav, envelope, detect, align, clip.
 * Clavier dans la vue : Espace écouter, ↑/↓ élément, ←/→ début ±20 ms,
 * Maj+←/→ fin ±20 ms, Suppr. retirer la découpe. Glisser dans le zoom : de
 * nouvelles bornes ; glisser une borne : l'ajuster. */
class AudioCutter {
    static HOP = 0.01;          // une valeur d'enveloppe toutes les 10 ms
    static STEP = 0.02;         // ←/→ : 20 ms
    static PAD = 0.15;          // marge autour d'un mot dans son fichier
    static FADE = 0.01;         // fondu à chaque bout (pas de clic)
    static OVERVIEW_H = 56;     // hauteurs des deux dessins (pixels CSS)
    static ZOOM_H = 220;

    /** Un .wav (PCM 8/16/24/32 bits, flottant 32 bits, extensible, toutes
     *  voies) -> { rate, samples: Float32Array mono }, ou null. */
    static decodeWav(buffer) {
        const view = new DataView(buffer);
        const text = (o) => String.fromCharCode(view.getUint8(o), view.getUint8(o + 1), view.getUint8(o + 2), view.getUint8(o + 3));
        if (buffer.byteLength < 12 || text(0) !== 'RIFF' || text(8) !== 'WAVE') return null;
        let offset = 12, fmt = null;
        while (offset + 8 <= buffer.byteLength) {
            const id = text(offset), size = view.getUint32(offset + 4, true);
            if (id === 'fmt ') {
                let format = view.getUint16(offset + 8, true);
                if (format === 0xFFFE && size >= 40) format = view.getUint16(offset + 32, true);   // sous-format
                fmt = { format, channels: view.getUint16(offset + 10, true), rate: view.getUint32(offset + 12, true),
                        bits: view.getUint16(offset + 22, true) };
            } else if (id === 'data' && fmt) {
                const { format, channels, rate, bits } = fmt;
                const bytes = bits / 8, frame = bytes * channels;
                if (!channels || !rate || ![1, 3].includes(format) || (format === 3 && bits !== 32) || ![8, 16, 24, 32].includes(bits)) return null;
                const start = offset + 8;
                const length = Math.floor(Math.min(size && size !== 0xFFFFFFFF ? size : Infinity, buffer.byteLength - start) / frame);
                const samples = new Float32Array(length);
                const read = format === 3 ? (o) => view.getFloat32(o, true)
                    : bits === 8 ? (o) => (view.getUint8(o) - 128) / 128
                    : bits === 16 ? (o) => view.getInt16(o, true) / 32768
                    : bits === 24 ? (o) => (((view.getUint8(o + 2) << 24) | (view.getUint8(o + 1) << 16) | (view.getUint8(o) << 8)) >> 8) / 8388608
                    : (o) => view.getInt32(o, true) / 2147483648;
                if (channels === 1 && bits === 16) {
                    for (let i = 0, o = start; i < length; i++, o += 2) samples[i] = view.getInt16(o, true) / 32768;
                } else {
                    for (let i = 0, o = start; i < length; i++, o += frame) {
                        let sum = 0;
                        for (let c = 0; c < channels; c++) sum += read(o + c * bytes);
                        samples[i] = sum / channels;
                    }
                }
                return { rate, samples };
            }
            offset += 8 + size + (size % 2);
        }
        return null;
    }

    /** Tout autre format (MP3, M4A…) : décodé par le navigateur, à `rate`
     *  Hz (le navigateur rééchantillonne : 16 kHz suffisent pour découper un
     *  long enregistrement, et une heure tient alors en 230 Mo, pas 1,3 Go). */
    static async decode(buffer, rate = 44100) {
        const Context = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
        const ctx = new Context(1, 1, rate);
        const b = await ctx.decodeAudioData(buffer.slice(0));
        const samples = new Float32Array(b.length);
        for (let c = 0; c < b.numberOfChannels; c++) {
            const ch = b.getChannelData(c);
            for (let i = 0; i < ch.length; i++) samples[i] += ch[i] / b.numberOfChannels;
        }
        return { rate: b.sampleRate, samples };
    }

    /** L'énergie (RMS) toutes les 10 ms : Float32Array. */
    static envelope(samples, rate, hop = AudioCutter.HOP) {
        const size = Math.max(1, Math.round(rate * hop));
        const out = new Float32Array(Math.ceil(samples.length / size));
        for (let f = 0; f < out.length; f++) {
            let sum = 0;
            const end = Math.min(samples.length, (f + 1) * size);
            for (let i = f * size; i < end; i++) sum += samples[i] * samples[i];
            out[f] = Math.sqrt(sum / Math.max(1, end - f * size));
        }
        return out;
    }

    /** Les passages parlés : [{ start, end }] en secondes. Le seuil se place
     *  entre le bruit de fond (10e centile, en dB) et la voix (99e) selon
     *  `sensitivity` (0 : tout ce qui dépasse le bruit, 1 : seulement les
     *  pics) ; deux passages séparés de moins de `minSilence` s n'en font
     *  qu'un, et ceux de moins de `minSound` s sont ignorés (un clic). */
    static detect(env, { sensitivity = 0.3, minSilence = 0.3, minSound = 0.12, hop = AudioCutter.HOP } = {}) {
        if (!env.length) return [];
        const db = Array.from(env, (v) => 20 * Math.log10(v + 1e-6));
        const sorted = [...db].sort((a, b) => a - b);
        const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
        const floor = at(0.1), top = at(0.99);
        if (top - floor < 6) return [];                     // aucun contraste : silence ou bruit
        const threshold = floor + (top - floor) * Math.max(0.02, Math.min(0.95, sensitivity));
        const runs = [];
        let from = -1;
        db.forEach((v, f) => {
            if (v >= threshold && from < 0) from = f;
            if (v < threshold && from >= 0) { runs.push([from, f]); from = -1; }
        });
        if (from >= 0) runs.push([from, db.length]);
        const merged = [];
        runs.forEach(([a, b]) => {
            const last = merged[merged.length - 1];
            if (last && (a - last[1]) * hop < minSilence) last[1] = b; else merged.push([a, b]);
        });
        return merged.filter(([a, b]) => (b - a) * hop >= minSound)
            .map(([a, b]) => ({ start: +(a * hop).toFixed(3), end: +(b * hop).toFixed(3) }));
    }

    /** Les passages trouvés -> une découpe par élément (n), ou null.
     *  Avec les instants des « ✓ Lu » (marks[i], secondes, après la lecture) :
     *  un élément prend les passages dont le milieu tombe après le « ✓ Lu »
     *  précédent et avant le sien. Sinon, dans l'ordre : s'il y a trop de
     *  passages, on recolle ceux que sépare le plus court silence (un mot en
     *  deux morceaux) ; s'il en manque, les derniers éléments restent vides. */
    static align(found, n, marks = null) {
        const segs = found.map((s) => ({ start: s.start, end: s.end }));
        const out = new Array(n).fill(null);
        if (marks && marks.some((m) => typeof m === 'number' && m > 0)) {
            let prev = 0;
            for (let i = 0; i < n; i++) {
                const m = marks[i];
                if (!(typeof m === 'number' && m > 0)) continue;
                const mine = segs.filter((s) => { const mid = (s.start + s.end) / 2; return mid > prev && mid <= m; });
                if (mine.length) out[i] = { start: mine[0].start, end: mine[mine.length - 1].end };
                prev = m;
            }
            return out;
        }
        while (segs.length > n && segs.length > 1) {
            let best = 1;
            for (let k = 2; k < segs.length; k++) if (segs[k].start - segs[k - 1].end < segs[best].start - segs[best - 1].end) best = k;
            segs[best - 1].end = segs[best].end;
            segs.splice(best, 1);
        }
        segs.slice(0, n).forEach((s, i) => { out[i] = s; });
        return out;
    }

    /** Les passages trop longs pour être transcrits d'un coup, coupés au
     *  plus calme de leur milieu jusqu'à `maxLength` s au plus. */
    static splitLong(found, env, { maxLength = 12, hop = AudioCutter.HOP } = {}) {
        const out = [];
        const cut = (s) => {
            if (s.end - s.start <= maxLength) { out.push(s); return; }
            const len = s.end - s.start, a = Math.floor((s.start + len * 0.25) / hop), b = Math.ceil((s.start + len * 0.75) / hop);
            let best = a;
            for (let f = a; f < b && f < env.length; f++) if (env[f] < env[best]) best = f;
            const t = +(best * hop).toFixed(3);
            cut({ start: s.start, end: t });
            cut({ start: t, end: s.end });
        };
        found.forEach((s) => cut({ start: s.start, end: s.end }));
        return out;
    }

    /** Reprendre la liste à la suite : à partir de l'élément `from`, chacun
     *  prend le passage suivant (après la fin du dernier élément découpé
     *  avant lui), sans ceux qui chevauchent un son ignoré. Ceux d'avant ne
     *  bougent pas ; s'il manque des passages, les derniers restent vides. */
    static reflow(found, cuts, from, ignored = []) {
        const out = cuts.map((c) => (c ? { ...c } : null));
        const before = out.slice(0, from).filter(Boolean).pop();
        const after = before ? before.end : 0;
        const pool = found.filter((f) => f.start >= after - 0.005
            && !ignored.some((g) => f.start < g.end && f.end > g.start));
        for (let i = from, k = 0; i < out.length; i++, k++) out[i] = pool[k] ? { start: pool[k].start, end: pool[k].end } : null;
        return out;
    }

    /** [start, end] privé des morceaux muets : [[a, b], …] dans l'ordre. */
    static pieces(start, end, muted = []) {
        let out = [[start, end]];
        [...muted].sort((x, y) => x.start - y.start).forEach((m) => {
            out = out.flatMap(([a, b]) => (m.end <= a || m.start >= b ? [[a, b]]
                : [[a, m.start], [m.end, b]].filter(([x, y]) => y - x > 0.001)));
        });
        return out;
    }

    /** Les morceaux muets, fusionnés quand ils se touchent : [{start, end}]. */
    static merge(ranges) {
        const out = [];
        [...ranges].sort((a, b) => a.start - b.start).forEach((r) => {
            const last = out[out.length - 1];
            if (last && r.start <= last.end + 0.001) last.end = Math.max(last.end, r.end);
            else out.push({ start: r.start, end: r.end });
        });
        return out;
    }

    /** Le morceau [start, end] avec sa marge et ses fondus : Float32Array ;
     *  les morceaux muets (`muted`) qui y tombent sont sautés, chaque
     *  raccord adouci d'un fondu (pas de clic). L'audio, lui, ne change pas. */
    static clip(audio, cut, { pad = AudioCutter.PAD, fade = AudioCutter.FADE, muted = [] } = {}) {
        const { rate, samples } = audio;
        const parts = AudioCutter.pieces(Math.max(0, cut.start - pad), Math.min(samples.length / rate, cut.end + pad), muted)
            .map(([a, b]) => samples.slice(Math.max(0, Math.floor(a * rate)), Math.min(samples.length, Math.ceil(b * rate))))
            .filter((p) => p.length);
        parts.forEach((part) => {
            const f = Math.min(Math.floor(fade * rate), Math.floor(part.length / 2));
            for (let i = 0; i < f; i++) { const g = i / f; part[i] *= g; part[part.length - 1 - i] *= g; }
        });
        const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
        let o = 0;
        parts.forEach((p) => { out.set(p, o); o += p.length; });
        return out;
    }

    static time(s) {
        if (s == null) return '–';
        const m = Math.floor(s / 60);
        return `${m}:${(s - m * 60).toFixed(2).padStart(5, '0')}`;
    }

    // -----------------------------------------------------------------------
    // La vue : la vue d'ensemble (tout l'audio, les découpes numérotées) et le
    // zoom autour de l'élément choisi, où l'on ajuste ses bornes.
    // -----------------------------------------------------------------------

    constructor(root, { audio, items, cuts, found = [], free = false, locked = [], makeItem = null, onChange = null, onSelect = null }) {
        // free : des segments libres (une transcription) -- glisser dans le
        // vide en crée un, Suppr le supprime, M le fusionne avec le suivant,
        // S le coupe au repère (clic) ; locked : des plages déjà prises
        // (segments existants), montrées mais pas modifiables.
        this.free = free;
        this.locked = locked;
        this.makeItem = makeItem;
        this.pin = null;
        this.root = root;
        this.audio = audio;
        this.items = items;
        this.cuts = cuts.map((c) => (c ? { ...c } : null));
        this.found = found;          // les passages trouvés, pour reprendre la suite
        this.ignored = [];           // les sons ratés, que plus personne ne prend
        this.muted = [];             // les morceaux muets, sautés dans les fichiers des mots
        this.selection = null;       // {start, end} : la sélection (mode « sélection »)
        this.selecting = false;      // glisser dans le zoom : sélectionner (sinon : les bornes du mot)
        this.history = [];           // ↶ : les morceaux muets d'avant chaque changement
        this.segHistory = [];        // ↶ (free) : les segments d'avant chaque changement
        this.onMute = null;
        this.onChange = onChange;
        this.onSelect = onSelect;
        this.duration = audio.samples.length / audio.rate;
        this.current = 0;
        this.playing = null;
        this.cursor = null;          // la tête de lecture, pendant l'écoute
        this.blocks = AudioCutter.minMax(audio.samples, 256);
        root.classList.add('ac');
        root.tabIndex = 0;
        root.innerHTML = `<canvas class="ac-overview" aria-label="Tout l'enregistrement"></canvas>
          <canvas class="ac-zoom" aria-label="L'élément choisi : glisser pour poser ses bornes"></canvas>
          <div class="ac-bar"><span data-ac-info></span>
            <span class="ac-zoomer">Zoom <button type="button" data-ac-zoom="-1" aria-label="Moins de zoom">−</button><button type="button" data-ac-zoom="1" aria-label="Plus de zoom">＋</button></span></div>`;
        this.overview = root.querySelector('.ac-overview');
        this.zoom = root.querySelector('.ac-zoom');
        this.span = 4;               // secondes affichées dans le zoom
        this.center = 0;
        this.bind();
        this.resize = () => this.draw();
        globalThis.addEventListener?.('resize', this.resize);
        this.select(0);
    }

    destroy() {
        this.stop();
        globalThis.removeEventListener?.('resize', this.resize);
        this.ctx?.close?.();
    }

    /** min/max par blocs de `size` échantillons : la forme d'onde vue de loin. */
    static minMax(samples, size) {
        const n = Math.ceil(samples.length / size), out = new Float32Array(n * 2);
        for (let b = 0; b < n; b++) {
            let lo = 0, hi = 0;
            const end = Math.min(samples.length, (b + 1) * size);
            for (let i = b * size; i < end; i++) { const v = samples[i]; if (v < lo) lo = v; else if (v > hi) hi = v; }
            out[2 * b] = lo; out[2 * b + 1] = hi;
        }
        return out;
    }

    setCuts(cuts) {
        this.cuts = cuts.map((c) => (c ? { ...c } : null));
        this.select(this.current);
    }

    // ---- segments libres (free) ----------------------------------------

    /** Retenir les segments (et leurs locuteurs) avant un changement : ↶. */
    snapshot() {
        if (!this.free) return;
        this.segHistory.push({ cuts: this.cuts.map((c) => (c ? { ...c } : null)),
            items: this.items.map((it) => ({ ...it })), current: this.current });
        if (this.segHistory.length > 200) this.segHistory.shift();
    }

    /** ↶ Revenir aux segments d'avant le dernier changement. */
    undoSegments() {
        const last = this.segHistory.pop();
        if (!last) return false;
        this.cuts = last.cuts;
        this.items.splice(0, this.items.length, ...last.items);
        this.current = Math.min(last.current, Math.max(0, this.items.length - 1));
        this.changedAll();
        return true;
    }

    /** Un nouveau segment, à sa place dans l'ordre du temps ; son index. */
    insert(cut) {
        let i = this.cuts.findIndex((c) => c && c.start > cut.start);
        if (i < 0) i = this.cuts.length;
        this.cuts.splice(i, 0, { start: cut.start, end: cut.end });
        this.items.splice(i, 0, this.makeItem ? this.makeItem(i) : { label: '' });
        this.current = i;
        return i;
    }

    /** Remet les segments dans l'ordre du temps (après une borne déplacée). */
    sortSegments() {
        const cur = this.cuts[this.current];
        const pairs = this.cuts.map((c, i) => ({ c, it: this.items[i] })).sort((a, b) => (a.c?.start ?? Infinity) - (b.c?.start ?? Infinity));
        this.cuts = pairs.map((p) => p.c);
        this.items.splice(0, this.items.length, ...pairs.map((p) => p.it));
        this.current = Math.max(0, this.cuts.indexOf(cur));
    }

    remove(i = this.current) {
        if (!this.items.length) return;
        this.snapshot();
        this.items.splice(i, 1);
        this.cuts.splice(i, 1);
        this.current = Math.max(0, Math.min(i, this.items.length - 1));
        this.changedAll();
    }

    /** Fusionner le segment choisi avec le suivant (il garde son locuteur). */
    mergeNext() {
        const i = this.current, a = this.cuts[i], b = this.cuts[i + 1];
        if (!a || !b) return false;
        this.snapshot();
        a.end = Math.max(a.end, b.end);
        this.items.splice(i + 1, 1);
        this.cuts.splice(i + 1, 1);
        this.changedAll();
        return true;
    }

    /** Couper le segment choisi au repère (clic dans le zoom), sinon au plus
     *  calme de son milieu ; la seconde moitié garde le locuteur. */
    split(env = null) {
        const i = this.current, c = this.cuts[i];
        if (!c || c.end - c.start < 0.2) return false;
        let t = this.pin != null && this.pin > c.start + 0.05 && this.pin < c.end - 0.05 ? this.pin : null;
        if (t == null && env) {
            const len = c.end - c.start, a = Math.floor((c.start + len * 0.25) / AudioCutter.HOP), b = Math.ceil((c.start + len * 0.75) / AudioCutter.HOP);
            let best = a;
            for (let f = a; f < b && f < env.length; f++) if (env[f] < env[best]) best = f;
            t = best * AudioCutter.HOP;
        }
        if (t == null) t = (c.start + c.end) / 2;
        t = +t.toFixed(3);
        this.snapshot();
        this.cuts.splice(i + 1, 0, { start: t, end: c.end });
        this.items.splice(i + 1, 0, { ...this.items[i] });
        c.end = t;
        this.pin = null;
        this.changedAll();
        return true;
    }

    /** Tout a pu bouger : onChange(null). */
    changedAll() {
        this.select(this.current);
        this.onChange?.(null, null);
    }

    /** Son raté : celui de l'élément choisi est ignoré, il prend le suivant
     *  et toute la suite se décale. */
    ignoreCurrent() {
        const c = this.cuts[this.current];
        if (!c) return false;
        this.ignored.push({ ...c });
        this.cuts = AudioCutter.reflow(this.found, this.cuts, this.current, this.ignored);
        this.changedAll();
        return true;
    }

    /** Reprendre la suite après l'élément choisi (ses bornes à lui restent). */
    reflowAfter() {
        this.cuts = AudioCutter.reflow(this.found, this.cuts, this.current + 1, this.ignored);
        this.changedAll();
    }

    /** 🔇 La sélection devient muette (sautée dans les fichiers des mots). */
    mute() {
        const sel = this.selection;
        if (!sel || sel.end - sel.start < 0.005) return false;
        this.history.push(this.muted.map((m) => ({ ...m })));
        this.muted = AudioCutter.merge([...this.muted, { ...sel }]);
        this.mutedChanged();
        return true;
    }

    /** 🔈 Ce qui est muet dans la sélection redevient audible. */
    unmute() {
        const sel = this.selection;
        if (!sel || !this.muted.some((m) => m.start < sel.end && m.end > sel.start)) return false;
        this.history.push(this.muted.map((m) => ({ ...m })));
        this.muted = this.muted.flatMap((m) => AudioCutter.pieces(m.start, m.end, [sel]).map(([start, end]) => ({ start, end })));
        this.mutedChanged();
        return true;
    }

    /** ↶ Revenir au dernier état des morceaux muets. */
    undo() {
        if (!this.history.length) return false;
        this.muted = this.history.pop();
        this.mutedChanged();
        return true;
    }

    mutedChanged() {
        this.draw();
        this.onMute?.(this.muted);
    }

    /** L'élément i change de place avec j (la liste réordonnée) : les sons,
     *  eux, restent dans l'ordre de l'audio -- les mots s'y réalignent. */
    moveItem(i, j) {
        if (j < 0 || j >= this.items.length || i === j) return;
        [this.items[i], this.items[j]] = [this.items[j], this.items[i]];
        this.current = j;
        this.changedAll();
    }

    /** Un mot lu mais absent de la liste, inséré en i : il prend le son qui
     *  suit le mot d'avant, et les suivants reprennent la suite. */
    insertAt(i, item) {
        this.items.splice(i, 0, item);
        this.cuts.splice(i, 0, null);
        this.cuts = AudioCutter.reflow(this.found, this.cuts, i, this.ignored);
        this.current = i;
        this.changedAll();
    }

    /** L'élément i sort de la liste. Son son raté (ignore) : il est ignoré et
     *  les autres ne bougent pas ; pas lu : les suivants reprennent la suite. */
    removeAt(i, { ignore }) {
        const c = this.cuts[i];
        if (ignore && c) this.ignored.push({ ...c });
        this.items.splice(i, 1);
        this.cuts.splice(i, 1);
        if (!ignore) this.cuts = AudioCutter.reflow(this.found, this.cuts, i, this.ignored);
        this.current = Math.min(i, this.items.length - 1);
        this.changedAll();
    }

    select(i) {
        this.current = Math.max(0, Math.min(this.items.length - 1, i));
        const c = this.cuts[this.current];
        if (c) {
            this.span = Math.max(this.span < 1 ? 1 : this.span, Math.min(30, (c.end - c.start) + 2.5));
            this.center = (c.start + c.end) / 2;
        } else {
            // Pas encore de bornes : après celles du précédent qui en a.
            const before = this.cuts.slice(0, this.current).filter(Boolean).pop();
            this.center = before ? before.end + this.span / 2 - 0.3 : this.span / 2;
        }
        this.draw();
        this.onSelect?.(this.current);
    }

    changed() {
        this.draw();
        this.onChange?.(this.current, this.cuts[this.current]);
    }

    zoomRange() {
        const span = Math.min(this.span, this.duration);
        const start = Math.max(0, Math.min(this.duration - span, this.center - span / 2));
        return [start, start + span];
    }

    /** Le canvas à la taille de l'écran, `h` pixels CSS de haut. La hauteur
     *  est donnée, jamais relue : canvas.height et l'attribut « height » sont
     *  la même valeur, la relire la multipliait par la densité de l'écran à
     *  chaque dessin (×3 sur un téléphone, jusqu'à faire planter la page). */
    fit(canvas, h) {
        const w = Math.max(200, canvas.clientWidth || 600), ratio = Math.min(2, globalThis.devicePixelRatio || 1);
        const pw = Math.round(w * ratio), ph = Math.round(h * ratio);
        if (canvas.width !== pw) canvas.width = pw;
        if (canvas.height !== ph) canvas.height = ph;
        canvas.style.height = `${h}px`;
        const g = canvas.getContext('2d');
        g.setTransform(ratio, 0, 0, ratio, 0, 0);
        return [g, w, h];
    }

    wave(g, w, h, from, to, color) {
        const { samples, rate } = this.audio;
        const per = ((to - from) * rate) / w;          // échantillons par pixel
        g.fillStyle = color;
        for (let x = 0; x < w; x++) {
            const a = Math.floor((from * rate) + x * per), b = Math.max(a + 1, Math.floor((from * rate) + (x + 1) * per));
            let lo = 0, hi = 0;
            if (per > 512) {
                for (let k = Math.floor(a / 256), e = Math.min(this.blocks.length / 2, Math.ceil(b / 256)); k < e; k++) {
                    if (this.blocks[2 * k] < lo) lo = this.blocks[2 * k];
                    if (this.blocks[2 * k + 1] > hi) hi = this.blocks[2 * k + 1];
                }
            } else {
                for (let i = Math.max(0, a), e = Math.min(samples.length, b); i < e; i++) { const v = samples[i]; if (v < lo) lo = v; else if (v > hi) hi = v; }
            }
            const y0 = h / 2 - hi * (h / 2) * 0.95, y1 = h / 2 - lo * (h / 2) * 0.95;
            g.fillRect(x, y0, 1, Math.max(1, y1 - y0));
        }
    }

    draw() {
        if (!this.overview.isConnected) return;
        const css = getComputedStyle(this.root);
        const color = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
        const wave = color('--ac-wave', '#64748b'), region = color('--ac-region', 'rgba(37,99,235,.16)'),
              active = color('--ac-active', 'rgba(234,88,12,.28)'), edge = color('--ac-edge', '#ea580c'), text = color('--ac-text', '#1e293b');
        // Vue d'ensemble.
        let [g, w, h] = this.fit(this.overview, AudioCutter.OVERVIEW_H);
        g.clearRect(0, 0, w, h);
        const ox = (t) => (t / this.duration) * w;
        g.fillStyle = 'rgba(100,116,139,.18)';
        this.locked.forEach((c) => g.fillRect(ox(c.start), 0, Math.max(1, ox(c.end) - ox(c.start)), h));
        this.cuts.forEach((c, i) => {
            if (!c) return;
            const tint = this.items[i]?.color;
            g.fillStyle = tint ? `${tint}${i === this.current ? '88' : '40'}` : (i === this.current ? active : region);
            g.fillRect(ox(c.start), 0, Math.max(2, ox(c.end) - ox(c.start)), h);
        });
        g.fillStyle = 'rgba(100,116,139,.22)';
        this.ignored.forEach((c) => g.fillRect(ox(c.start), 0, Math.max(2, ox(c.end) - ox(c.start)), h));
        g.fillStyle = 'rgba(185,28,28,.35)';
        this.muted.forEach((c) => g.fillRect(ox(c.start), 0, Math.max(2, ox(c.end) - ox(c.start)), h));
        if (this.selection) { g.fillStyle = 'rgba(234,179,8,.45)'; g.fillRect(ox(this.selection.start), 0, Math.max(2, ox(this.selection.end) - ox(this.selection.start)), h); }
        this.wave(g, w, h, 0, this.duration, wave);
        const [zs, ze] = this.zoomRange();
        g.strokeStyle = edge; g.lineWidth = 1;
        g.strokeRect(ox(zs) + 0.5, 0.5, Math.max(2, ox(ze) - ox(zs)) - 1, h - 1);
        if (this.cursor != null) { g.fillStyle = text; g.fillRect(ox(this.cursor), 0, 1, h); }
        // Zoom.
        [g, w, h] = this.fit(this.zoom, AudioCutter.ZOOM_H);
        g.clearRect(0, 0, w, h);
        const zx = (t) => ((t - zs) / (ze - zs)) * w;
        g.font = '11px system-ui, sans-serif';
        this.locked.forEach((c) => {
            if (c.end < zs || c.start > ze) return;
            g.fillStyle = 'rgba(100,116,139,.18)';
            g.fillRect(zx(c.start), 0, zx(c.end) - zx(c.start), h);
            g.fillStyle = text;
            g.fillText(`🔒 ${c.label ?? ''}`, Math.max(2, zx(c.start) + 3), h - 18);
        });
        this.cuts.forEach((c, i) => {
            if (!c || c.end < zs || c.start > ze) return;
            const tint = this.items[i]?.color;
            g.fillStyle = tint ? `${tint}${i === this.current ? '66' : '2e'}` : (i === this.current ? active : region);
            g.fillRect(zx(c.start), 0, zx(c.end) - zx(c.start), h);
            if (tint && i === this.current) { g.fillStyle = tint; g.fillRect(zx(c.start), 0, zx(c.end) - zx(c.start), 3); }
            g.fillStyle = text;
            g.fillText(`${i + 1}. ${this.items[i]?.label ?? ''}`, Math.max(2, zx(c.start) + 3), 12);
        });
        if (this.pin != null && this.pin >= zs && this.pin <= ze) {
            g.fillStyle = edge;
            g.fillRect(zx(this.pin), 0, 1, h);
            g.fillText('▼', zx(this.pin) - 4, 22);
        }
        this.ignored.forEach((c) => {
            if (c.end < zs || c.start > ze) return;
            const a = zx(c.start), b = zx(c.end);
            g.save();
            g.beginPath(); g.rect(a, 0, b - a, h); g.clip();
            g.fillStyle = 'rgba(100,116,139,.12)'; g.fillRect(a, 0, b - a, h);
            g.strokeStyle = 'rgba(100,116,139,.45)'; g.lineWidth = 1;
            for (let x = a - h; x < b; x += 8) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + h, 0); g.stroke(); }
            g.restore();
            g.fillStyle = text;
            g.fillText('ignoré', Math.max(2, a + 3), 26);
        });
        this.muted.forEach((m) => {
            if (m.end < zs || m.start > ze) return;
            const a = zx(m.start), b = zx(m.end);
            g.save();
            g.beginPath(); g.rect(a, 0, b - a, h); g.clip();
            g.fillStyle = 'rgba(185,28,28,.10)'; g.fillRect(a, 0, b - a, h);
            g.strokeStyle = 'rgba(185,28,28,.5)'; g.lineWidth = 1;
            for (let x = a - h; x < b; x += 6) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x + h, h); g.stroke(); }
            g.restore();
            g.fillStyle = '#B91C1C';
            g.fillText('🔇 muet', Math.max(2, a + 3), 40);
        });
        if (this.selection && this.selection.end >= zs && this.selection.start <= ze) {
            const a = zx(this.selection.start), b = zx(this.selection.end);
            g.fillStyle = 'rgba(234,179,8,.28)'; g.fillRect(a, 0, b - a, h);
            g.strokeStyle = '#CA8A04'; g.lineWidth = 1; g.strokeRect(a + 0.5, 0.5, Math.max(1, b - a - 1), h - 1);
        }
        this.wave(g, w, h, zs, ze, wave);
        const c = this.cuts[this.current];
        if (c) {
            g.fillStyle = edge;
            for (const t of [c.start, c.end]) { const x = zx(t); g.fillRect(x - 1, 0, 2, h); g.fillRect(x - 5, h - 14, 10, 14); }
        }
        // Graduation (secondes).
        g.fillStyle = text;
        const tick = ze - zs > 20 ? 5 : ze - zs > 6 ? 1 : 0.5;
        for (let t = Math.ceil(zs / tick) * tick; t <= ze; t += tick) {
            g.fillRect(zx(t), h - 4, 1, 4);
            g.fillText(AudioCutter.time(t).replace(/\.\d+$/, (m) => (tick < 1 ? m.slice(0, 2) : '')), zx(t) + 2, h - 5);
        }
        if (this.cursor != null && this.cursor >= zs && this.cursor <= ze) g.fillRect(zx(this.cursor), 0, 1, h);
        const info = this.root.querySelector('[data-ac-info]');
        if (info) {
            info.textContent = `${this.current + 1} / ${this.items.length} · ${this.items[this.current]?.label ?? ''} · ${
                c ? `${AudioCutter.time(c.start)} → ${AudioCutter.time(c.end)} (${(c.end - c.start).toFixed(2)} s)` : 'pas de bornes : glissez dans le zoom'}`;
        }
    }

    bind() {
        const at = (canvas, e, from, to) => {
            const r = canvas.getBoundingClientRect();
            return from + ((e.clientX - r.left) / r.width) * (to - from);
        };
        // Vue d'ensemble : cliquer choisit l'élément sous le pointeur, ou y
        // déplace le zoom.
        this.overview.addEventListener('pointerdown', (e) => {
            const t = at(this.overview, e, 0, this.duration);
            const i = this.cuts.findIndex((c) => c && t >= c.start && t <= c.end);
            if (i >= 0) this.select(i); else { this.center = t; this.draw(); }
        });
        // Zoom : glisser une borne, ou glisser ailleurs pour en poser de nouvelles.
        let drag = null;
        this.zoom.addEventListener('pointerdown', (e) => {
            const [zs, ze] = this.zoomRange();
            const t = at(this.zoom, e, zs, ze), px = (ze - zs) / (this.zoom.clientWidth || 600);
            const grip = (e.pointerType === 'touch' ? 22 : 8) * px;      // au doigt : plus large
            const c = this.cuts[this.current];
            this.zoom.setPointerCapture?.(e.pointerId);
            if (this.selecting || e.altKey) {
                // Sélectionner : glisser ; un clic dans un morceau muet le sélectionne.
                drag = { edge: 'select', from: t };
                e.preventDefault();
                return;
            }
            if (c && Math.abs(t - c.start) < grip && Math.abs(t - c.start) <= Math.abs(t - c.end)) drag = { edge: 'start' };
            else if (c && Math.abs(t - c.end) < grip) drag = { edge: 'end' };
            else {
                const other = this.cuts.findIndex((x, i) => x && i !== this.current && t >= x.start && t <= x.end);
                if (other >= 0 && !e.shiftKey) { this.select(other); return; }
                const inside = c && t >= c.start && t <= c.end;
                drag = { edge: 'new', from: t, create: this.free && !inside, inside };
            }
            e.preventDefault();
        });
        this.zoom.addEventListener('pointermove', (e) => {
            const [zs, ze] = this.zoomRange();
            const t = Math.max(0, Math.min(this.duration, at(this.zoom, e, zs, ze)));
            const c = this.cuts[this.current];
            if (!drag) {
                const px = (ze - zs) / (this.zoom.clientWidth || 600);
                this.zoom.style.cursor = this.selecting ? 'text' : c && (Math.abs(t - c.start) < 8 * px || Math.abs(t - c.end) < 8 * px) ? 'ew-resize' : 'crosshair';
                return;
            }
            if (drag.edge === 'select') {
                if (Math.abs(t - drag.from) < 0.01) return;
                drag.moved = true;
                this.selection = { start: +Math.min(drag.from, t).toFixed(3), end: +Math.max(drag.from, t).toFixed(3) };
                this.draw();
                this.onSelection?.(this.selection);
                return;
            }
            if (drag.edge === 'new') {
                if (Math.abs(t - drag.from) < 0.02 || (this.free && drag.inside)) return;
                if (drag.create) { this.snapshot(); this.insert({ start: drag.from, end: t }); drag.create = false; drag.made = true; }
                this.cuts[this.current] = { start: Math.min(drag.from, t), end: Math.max(drag.from, t) };
            } else {
                // Une borne : les segments retenus une fois, au premier mouvement (↶).
                if (!drag.snapped) { drag.snapped = true; this.snapshot(); }
                if (drag.edge === 'start') c.start = Math.min(t, c.end - 0.02);
                else c.end = Math.max(t, c.start + 0.02);
            }
            this.draw();
        });
        const up = (e) => {
            if (!drag) return;
            const d = drag;
            drag = null;
            if (d.edge === 'select') {
                if (!d.moved) {
                    const m = this.muted.find((r) => d.from >= r.start && d.from <= r.end);
                    this.selection = m ? { ...m } : null;
                    this.draw();
                    this.onSelection?.(this.selection);
                }
                return;
            }
            if (this.free) {
                // Un simple clic : le repère (où couper, d'où écouter).
                if (d.edge === 'new' && !d.made) {
                    const [zs, ze] = this.zoomRange();
                    this.pin = e?.clientX != null ? +Math.max(0, Math.min(this.duration, at(this.zoom, e, zs, ze))).toFixed(3) : null;
                    this.draw();
                    return;
                }
                this.round();
                this.sortSegments();
                if (d.made) { this.changedAll(); return; }
                this.changed();
                return;
            }
            const moved = d.edge !== 'new' || this.cuts[this.current];
            if (moved) { this.round(); this.changed(); }
        };
        this.zoom.addEventListener('pointerup', up);
        this.zoom.addEventListener('pointercancel', up);
        this.zoom.addEventListener('wheel', (e) => {
            if (!e.deltaX && !e.shiftKey) return;
            e.preventDefault();
            this.center += ((e.deltaX || e.deltaY) / 400) * this.span;
            this.draw();
        }, { passive: false });
        this.root.addEventListener('click', (e) => {
            const z = e.target.closest('[data-ac-zoom]');
            if (!z) return;
            this.span = Math.max(0.5, Math.min(this.duration, this.span * (z.dataset.acZoom === '1' ? 0.5 : 2)));
            this.draw();
        });
        this.root.addEventListener('keydown', (e) => this.key(e));
    }

    /** Le clavier (aussi relayé par la fenêtre qui contient la vue). */
    key(e) {
        if (e.target.closest?.('input, textarea, select')) return;
        const c = this.cuts[this.current];
        const step = AudioCutter.STEP;
        if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (this.playing) this.stop(); else this.play(); }
        else if (e.key === 'ArrowDown') { e.preventDefault(); this.select(this.current + 1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); this.select(this.current - 1); }
        else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && c) {
            e.preventDefault();
            const d = e.key === 'ArrowLeft' ? -step : step;
            this.snapshot();
            if (e.shiftKey) c.end = Math.max(c.start + 0.02, Math.min(this.duration, c.end + d));
            else c.start = Math.max(0, Math.min(c.end - 0.02, c.start + d));
            this.round();
            this.changed();
        } else if ((e.key === 'Delete' || e.key === 'Backspace') && c) {
            e.preventDefault();
            if (this.free) { this.remove(); return; }
            this.cuts[this.current] = null;
            this.changed();
        }
    }

    round() {
        const c = this.cuts[this.current];
        if (c) { c.start = +c.start.toFixed(3); c.end = +c.end.toFixed(3); }
    }

    /** Écouter l'élément choisi (ou [from, to]) : seul ce morceau est copié
     *  pour la carte son, pas tout l'enregistrement. */
    play(from = null, to = null, { raw = false } = {}) {
        this.stop();
        const c = this.cuts[this.current];
        if (from == null) {
            if (c) { from = c.start; to = c.end; } else { [from] = this.zoomRange(); to = from + Math.min(this.span, 10); }
        }
        const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
        if (!Context) return;
        this.ctx = this.ctx || new Context();
        this.ctx.resume?.();
        // Le mot tel qu'il sera dans son fichier : sans ses morceaux muets (raw : la sélection telle quelle).
        const spans = raw ? [[from, to]] : AudioCutter.pieces(from, to, this.muted);
        const rate = this.audio.rate;
        const chunks = spans.map(([a, b]) => this.audio.samples.subarray(Math.floor(a * rate), Math.ceil(b * rate)));
        const part = new Float32Array(chunks.reduce((n, p) => n + p.length, 0));
        let o = 0;
        chunks.forEach((p) => { part.set(p, o); o += p.length; });
        if (!part.length) return;
        // La tête de lecture saute les morceaux muets.
        const at = (elapsed) => {
            for (const [a, b] of spans) { if (elapsed <= b - a) return a + elapsed; elapsed -= b - a; }
            return to;
        };
        const buffer = this.ctx.createBuffer(1, part.length, this.audio.rate);
        buffer.copyToChannel ? buffer.copyToChannel(part, 0) : buffer.getChannelData(0).set(part);
        const source = this.ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(this.ctx.destination);
        const began = this.ctx.currentTime;
        source.onended = () => { if (this.playing === source) { this.playing = null; this.cursor = null; this.draw(); } };
        source.start();
        this.playing = source;
        const tick = () => {
            if (this.playing !== source) return;
            this.cursor = at(this.ctx.currentTime - began);
            this.draw();
            requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    }

    stop() {
        const p = this.playing;
        this.playing = null;
        this.cursor = null;
        try { p?.stop(); } catch { /* déjà fini */ }
    }
}

if (typeof module !== 'undefined') module.exports = AudioCutter;
