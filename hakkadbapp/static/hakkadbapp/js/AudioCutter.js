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

    /** Tout autre format (MP3, M4A…) : décodé par le navigateur. */
    static async decode(buffer) {
        const Context = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
        const ctx = new Context(1, 1, 44100);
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

    /** Le morceau [start, end] avec sa marge et ses fondus : Float32Array. */
    static clip(audio, cut, { pad = AudioCutter.PAD, fade = AudioCutter.FADE } = {}) {
        const { rate, samples } = audio;
        const a = Math.max(0, Math.floor((cut.start - pad) * rate));
        const b = Math.min(samples.length, Math.ceil((cut.end + pad) * rate));
        const out = samples.slice(a, Math.max(a, b));
        const f = Math.min(Math.floor(fade * rate), Math.floor(out.length / 2));
        for (let i = 0; i < f; i++) { const g = i / f; out[i] *= g; out[out.length - 1 - i] *= g; }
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

    constructor(root, { audio, items, cuts, found = [], onChange = null, onSelect = null }) {
        this.root = root;
        this.audio = audio;
        this.items = items;
        this.cuts = cuts.map((c) => (c ? { ...c } : null));
        this.found = found;          // les passages trouvés, pour reprendre la suite
        this.ignored = [];           // les sons ratés, que plus personne ne prend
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
        this.cuts.forEach((c, i) => {
            if (!c) return;
            g.fillStyle = i === this.current ? active : region;
            g.fillRect(ox(c.start), 0, Math.max(2, ox(c.end) - ox(c.start)), h);
        });
        g.fillStyle = 'rgba(100,116,139,.22)';
        this.ignored.forEach((c) => g.fillRect(ox(c.start), 0, Math.max(2, ox(c.end) - ox(c.start)), h));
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
        this.cuts.forEach((c, i) => {
            if (!c || c.end < zs || c.start > ze) return;
            g.fillStyle = i === this.current ? active : region;
            g.fillRect(zx(c.start), 0, zx(c.end) - zx(c.start), h);
            g.fillStyle = text;
            g.fillText(`${i + 1}. ${this.items[i]?.label ?? ''}`, Math.max(2, zx(c.start) + 3), 12);
        });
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
            if (c && Math.abs(t - c.start) < grip && Math.abs(t - c.start) <= Math.abs(t - c.end)) drag = { edge: 'start' };
            else if (c && Math.abs(t - c.end) < grip) drag = { edge: 'end' };
            else {
                const other = this.cuts.findIndex((x, i) => x && i !== this.current && t >= x.start && t <= x.end);
                if (other >= 0 && !e.shiftKey) { this.select(other); return; }
                drag = { edge: 'new', from: t };
            }
            e.preventDefault();
        });
        this.zoom.addEventListener('pointermove', (e) => {
            const [zs, ze] = this.zoomRange();
            const t = Math.max(0, Math.min(this.duration, at(this.zoom, e, zs, ze)));
            const c = this.cuts[this.current];
            if (!drag) {
                const px = (ze - zs) / (this.zoom.clientWidth || 600);
                this.zoom.style.cursor = c && (Math.abs(t - c.start) < 8 * px || Math.abs(t - c.end) < 8 * px) ? 'ew-resize' : 'crosshair';
                return;
            }
            if (drag.edge === 'new') {
                if (Math.abs(t - drag.from) < 0.02) return;
                this.cuts[this.current] = { start: Math.min(drag.from, t), end: Math.max(drag.from, t) };
            } else if (drag.edge === 'start') c.start = Math.min(t, c.end - 0.02);
            else c.end = Math.max(t, c.start + 0.02);
            this.draw();
        });
        const up = () => {
            if (!drag) return;
            const moved = drag.edge !== 'new' || this.cuts[this.current];
            drag = null;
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
            if (e.shiftKey) c.end = Math.max(c.start + 0.02, Math.min(this.duration, c.end + d));
            else c.start = Math.max(0, Math.min(c.end - 0.02, c.start + d));
            this.round();
            this.changed();
        } else if ((e.key === 'Delete' || e.key === 'Backspace') && c) {
            e.preventDefault();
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
    play(from = null, to = null) {
        this.stop();
        const c = this.cuts[this.current];
        if (from == null) {
            if (c) { from = c.start; to = c.end; } else { [from] = this.zoomRange(); to = from + Math.min(this.span, 10); }
        }
        const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
        if (!Context) return;
        this.ctx = this.ctx || new Context();
        this.ctx.resume?.();
        const part = this.audio.samples.subarray(Math.floor(from * this.audio.rate), Math.ceil(to * this.audio.rate));
        if (!part.length) return;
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
            this.cursor = from + (this.ctx.currentTime - began);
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
