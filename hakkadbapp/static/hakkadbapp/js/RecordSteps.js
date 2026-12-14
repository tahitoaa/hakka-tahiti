/* =========================================================================
   RecordSteps — les étapes d'enregistrement du Parcours (page Suivi) :
   🎙 À enregistrer → ● Prise → ✓ Prêt, dans le même tableau que les ajouts.

   Les données : GET /api/parcours (parcours.py : ajouts validés et entrées
   du lexique sans audio, chacun à son étape). Sur chaque ligne :
   - ● Enregistrer : au micro, un .wav pour cet élément (WavRecorder), envoyé
     au stockage puis déclaré (api/a-enregistrer/audio/…) : il passe « Prêt »,
     et le ● de la ligne suivante prend la main (Espace enchaîne) ;
   - ▶ : écouter son .wav ;
   - ✓ Dans une prise : enregistré dans l'audio d'une séance (à découper sur
     la page « Prises ») ; ↺ le décoche.
   Tout ce qui est à enregistrer, quelle que soit son origine (getFlux :
   un filtre Saisie / Imports & IA facultatif, plus utilisé).
   ========================================================================= */
class RecordSteps {
    static STEPS = { a_enregistrer: 'À enregistrer', prise: 'Prise', pret: 'Prêt' };
    static PAGE = 100;

    /** 'imports' (document importé, ou IA) ou 'saisie' (membres, lexique). */
    static fluxOf(it) {
        return it.addition && (it.origin === 'IA' || it.source) ? 'imports' : 'saisie';
    }

    /** {étape: nombre} pour un parcours. */
    static counts(items, flux) {
        const out = { a_enregistrer: 0, prise: 0, pret: 0 };
        items.forEach((it) => { if (it.step in out && (!flux || RecordSteps.fluxOf(it) === flux)) out[it.step] += 1; });
        return out;
    }

    /** Les éléments d'une étape, d'un parcours et d'un type, qui contiennent le texte cherché. */
    static filter(items, { step, flux, kind = null, query = '' }) {
        const q = String(query || '').trim().toLowerCase();
        return items.filter((it) => it.step === step && (!flux || RecordSteps.fluxOf(it) === flux) && (!kind || it.kind === kind)
            && (!q || [it.hanzi, it.pinyin, it.french, it.english, it.theme, it.source, it.origin]
                .some((v) => String(v || '').toLowerCase().includes(q))));
    }

    /** {kind, filename} d'une clé « word|wuk5ka1.wav ». */
    static split(key) {
        const i = String(key).indexOf('|');
        return { kind: key.slice(0, i), filename: key.slice(i + 1) };
    }

    constructor({ panel, search = null, getFlux = () => null, onCounts = () => {} }) {
        this.panel = panel;
        this.search = search;
        this.getFlux = getFlux;
        this.onCounts = onCounts;
        this.items = [];
        this.step = 'a_enregistrer';
        this.kind = 'word';
        this.limit = RecordSteps.PAGE;
        this.recorder = null;
        this.recordingKey = null;
        this.busyKey = null;
        this.player = typeof Audio !== 'undefined' ? new Audio() : null;
        this.loaded = null;
        panel?.addEventListener('click', (event) => this.onClick(event));
        search?.addEventListener('input', () => { if (!panel.hidden) this.render(); });
        document.addEventListener('keydown', (event) => this.onKey(event));
    }

    csrf() {
        return decodeURIComponent((document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/) || [])[1] || '');
    }

    async post(url, body) {
        const res = await fetch(url, { method: 'POST', credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', 'X-CSRFToken': this.csrf() }, body: JSON.stringify(body) });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `erreur ${res.status}`);
        return data;
    }

    load() {
        this.loaded ||= fetch('/api/parcours', { credentials: 'same-origin', headers: { Accept: 'application/json' } })
            .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`erreur ${r.status}`))))
            .then((data) => { this.items = data.items || []; this.updateCounts(); return this.items; });
        this.loaded.catch(() => { this.loaded = null; });
        return this.loaded;
    }

    /** Un ajout a changé de statut (tableau, Saisie) : les étapes seront relues. */
    invalidate() {
        this.loaded = null;
        if (this.panel && !this.panel.hidden) this.show(this.step);
        else this.load().catch(() => {});
    }

    updateCounts() {
        this.onCounts(RecordSteps.counts(this.items, this.getFlux()));
    }

    async show(step = this.step) {
        if (step !== this.step) this.limit = RecordSteps.PAGE;
        this.step = step;
        if (!this.items.length) this.panel.innerHTML = '<p class="vt-empty">Chargement…</p>';
        try {
            await this.load();
        } catch (err) {
            this.panel.innerHTML = `<p class="vt-empty">Échec du chargement : ${AdditionList.escapeHtml(err.message)}</p>`;
            return;
        }
        this.render();
    }

    view(kind = this.kind) {
        return RecordSteps.filter(this.items, { step: this.step, flux: this.getFlux(), kind, query: this.search?.value || '' });
    }

    render() {
        this.updateCounts();
        const esc = AdditionList.escapeHtml;
        const all = RecordSteps.filter(this.items, { step: this.step, flux: this.getFlux(), query: this.search?.value || '' });
        const counts = { word: all.filter((it) => it.kind === 'word').length, expression: all.filter((it) => it.kind === 'expression').length };
        if (!counts[this.kind] && counts.word + counts.expression) this.kind = counts.word ? 'word' : 'expression';
        const rows = this.view();
        const help = {
            a_enregistrer: '● enregistre au micro (Espace : arrêter, garder et passer au suivant) ; ✓ si c’est dans l’audio d’une séance.',
            prise: 'Dans l’audio d’une séance : à découper sur la page « Prises » — ou ● pour l’enregistrer ici.',
            pret: 'Le .wav est là : il partira dans le zip pour e-reo (page « Plateforme »).',
        }[this.step];
        this.panel.innerHTML = `
            <div class="rs-head"><span class="rs-help">${esc(help)}</span>
              <a class="rs-link" href="/parcours/?etape=${esc(this.step)}" title="Déclarer et gérer les prises, noms pour Audacity, choix du micro">🎧 Prises et Audacity →</a></div>
            <div class="vt-kinds" role="tablist" aria-label="Mots ou expressions">${AdditionList.kindTabs(this.kind, counts, 'data-rs-kind')}</div>
            <div class="vt-wrap"><table class="vt-table rs-table no-auto-csv">
              <thead><tr><th class="vt-hk">Caractères</th><th class="vt-hk">Pinyin</th><th>Français</th>
                <th class="vt-type">Thème</th><th class="vt-who">Origine</th><th class="rs-audio">Audio</th></tr></thead>
              <tbody>${rows.length ? rows.slice(0, this.limit).map((it) => this.row(it)).join('')
                  : '<tr><td colspan="6" class="vt-empty">Rien à cette étape.</td></tr>'}</tbody>
            </table></div>
            ${rows.length > this.limit ? `<button type="button" class="saisie-btn saisie-btn-neutral vt-more" data-rs-more>Afficher plus (${rows.length - this.limit} restant${rows.length - this.limit > 1 ? 's' : ''})</button>` : ''}
            <div class="rs-status" role="status" aria-live="polite">${esc(this.message || '')}</div>`;
    }

    row(it) {
        const esc = AdditionList.escapeHtml;
        const key = esc(it.key);
        const rec = this.recordingKey === it.key;
        const busy = this.busyKey === it.key;
        const audio = !!it.rec?.audio;
        const take = it.rec?.session ? ` · prise du ${new Date(it.rec.session.on).toLocaleDateString('fr-FR')}` : '';
        const origin = it.addition ? (it.origin === 'IA' ? '🤖 IA' : it.source || it.by || 'Ajout') : 'Lexique';
        return `<tr data-rs-key="${key}" class="${rec ? 'is-selected rs-recording' : ''}">
            <td class="vt-hanzi hanzi">${esc(AdditionList.platformHanzi(it.hanzi))}</td>
            <td class="vt-pinyin">${esc(AdditionList.displayPinyin(it.pinyin || ''))}</td>
            <td class="vt-french">${esc(it.french || '')}${it.example ? `<div class="vt-sub">${esc(it.example.target || '')}${it.example.french ? ` — ${esc(it.example.french)}` : ''}</div>` : ''}</td>
            <td class="vt-type">${esc(it.theme || '')}</td>
            <td class="vt-meta vt-who">${esc(origin)}${take ? `<span class="vt-sub">${esc(take)}</span>` : ''}</td>
            <td class="rs-audio">
              <button type="button" class="rs-btn rs-rec ${rec ? 'is-on' : ''}" data-rs="record" ${busy ? 'disabled' : ''}
                title="${rec ? 'Arrêter, garder (Espace)' : audio ? 'Réenregistrer au micro' : 'Enregistrer au micro'}">${rec ? '■' : '●'}</button>
              ${rec ? '<span class="rs-meter"><span></span></span>' : ''}
              ${audio ? `<button type="button" class="rs-btn" data-rs="play" title="Écouter${it.rec.seconds ? ` (${Number(it.rec.seconds).toFixed(1)} s)` : ''}">▶</button>` : ''}
              ${this.step === 'a_enregistrer' ? '<button type="button" class="rs-btn" data-rs="tick" title="Enregistré dans l’audio d’une séance (à découper sur la page « Prises »)">✓</button>' : ''}
              ${this.step === 'prise' && !it.rec?.session ? '<button type="button" class="rs-btn" data-rs="untick" title="Pas encore enregistré : retour à « À enregistrer »">↺</button>' : ''}
            </td></tr>`;
    }

    say(message) {
        this.message = message;
        const box = this.panel?.querySelector('.rs-status');
        if (box) box.textContent = message;
    }

    async onClick(event) {
        const kind = event.target.closest('[data-rs-kind]');
        if (kind) { this.kind = kind.dataset.rsKind; this.limit = RecordSteps.PAGE; this.render(); return; }
        if (event.target.closest('[data-rs-more]')) { this.limit += RecordSteps.PAGE; this.render(); return; }
        const b = event.target.closest('[data-rs]');
        const tr = b?.closest('[data-rs-key]');
        const it = tr && this.items.find((x) => x.key === tr.dataset.rsKey);
        if (!it) return;
        try {
            if (b.dataset.rs === 'record') await this.toggleRecord(it);
            else if (b.dataset.rs === 'play') await this.play(it);
            else if (b.dataset.rs === 'tick' || b.dataset.rs === 'untick') await this.tick(it, b.dataset.rs === 'tick');
        } catch (err) {
            this.say(`Échec : ${err.message}`);
        }
    }

    /** Espace pendant l'enregistrement : arrêter, garder, et enregistrer le suivant. */
    onKey(event) {
        if (!this.recordingKey || event.code !== 'Space' || event.repeat) return;
        if (event.target.closest?.('input, textarea, select')) return;
        event.preventDefault();
        const it = this.items.find((x) => x.key === this.recordingKey);
        if (it) this.toggleRecord(it, { next: true }).catch((err) => this.say(`Échec : ${err.message}`));
    }

    async play(it) {
        const { urls } = await this.post('/api/a-enregistrer/audio/ecouter', { items: [it.key] });
        if (!urls[it.key]) throw new Error('pas d’audio');
        this.player.pause();
        this.player.src = urls[it.key];
        await this.player.play();
    }

    async tick(it, done) {
        const { kind, filename } = RecordSteps.split(it.key);
        const { recorded } = await this.post('/api/a-enregistrer/enregistre', { kind, filename, hanzi: it.hanzi, pinyin: it.pinyin, french: it.french, done });
        it.rec = recorded ? { ...(it.rec || {}), audio: false, session: null } : null;
        it.step = done ? 'prise' : 'a_enregistrer';
        this.say(done ? `✓ « ${it.hanzi} » : dans une prise.` : `↺ « ${it.hanzi} » : à enregistrer.`);
        this.render();
    }

    async toggleRecord(it, { next = false } = {}) {
        if (this.recordingKey && this.recordingKey !== it.key) {
            // Un autre élément est en cours : on le garde d'abord.
            const other = this.items.find((x) => x.key === this.recordingKey);
            if (other) await this.toggleRecord(other);
        }
        if (this.recordingKey !== it.key) {
            if (!this.recorder) {
                this.recorder = new WavRecorder({ onLevel: (p) => {
                    const m = this.panel.querySelector('.rs-recording .rs-meter span');
                    if (m) m.style.width = `${Math.min(100, p * 140)}%`;
                } });
                await this.recorder.open();
            }
            this.player?.pause();
            this.recorder.start();
            this.recordingKey = it.key;
            this.say(`● « ${it.hanzi} »… (Espace : garder et passer au suivant)`);
            this.render();
            return;
        }
        const rows = this.view();
        const after = rows[rows.findIndex((x) => x.key === it.key) + 1] || null;
        const { blob, seconds, peak } = this.recorder.stop();
        this.recordingKey = null;
        if (seconds < 0.3) { this.say('Trop court : rien gardé.'); this.render(); return; }
        this.busyKey = it.key;
        this.render();
        this.say('Envoi…');
        const { kind, filename } = RecordSteps.split(it.key);
        const item = { kind, filename, hanzi: it.hanzi, pinyin: it.pinyin, french: it.french };
        try {
            const { upload } = await this.post('/api/a-enregistrer/audio/envoi', item);
            const put = await fetch(upload.url, { method: 'PUT', headers: { 'Content-Type': 'audio/wav' }, body: blob });
            if (!put.ok) throw new Error(`envoi refusé (${put.status})`);
            const { recorded } = await this.post('/api/a-enregistrer/audio/enregistre', { ...item, path: upload.path, seconds });
            it.rec = { ...(it.rec || {}), audio: true, seconds: recorded?.seconds ?? seconds };
            it.step = 'pret';
            this.say(`✓ « ${it.hanzi} » gardé (${seconds.toFixed(1)} s)${peak > 0.98 ? ' — saturé ?' : peak < 0.05 ? ' — très faible ?' : ''}.`);
        } finally {
            this.busyKey = null;
            this.render();
        }
        if (next && after) await this.toggleRecord(after);
        else if (after) this.panel.querySelector(`[data-rs-key="${CSS.escape(after.key)}"] [data-rs="record"]`)?.focus();
    }
}

if (typeof module !== 'undefined') module.exports = { RecordSteps };
