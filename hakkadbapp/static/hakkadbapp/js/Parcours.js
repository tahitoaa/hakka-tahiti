/* Parcours -- un mot ou une expression de la saisie à e-reo, sur un seul écran,
 * le même sur ordi, iPad et Android : la liste (étapes en onglets) et la fiche
 * de l'élément choisi (à droite sur grand écran, plein écran sur téléphone),
 * avec toujours les 5 mêmes boutons, dans le même ordre :
 *   ✓ Valider · ✕ Rejeter · ✎ Corriger · ● Enregistrer · ▶ Écouter   ← →
 * Les données : GET /api/parcours (parcours.py) ; les actions passent par les
 * API des ajouts, des remarques et de l'audio.
 *
 * La partie sans navigateur (Parcours.* statiques) est testée dans
 * tests/Parcours.test.js. */
class Parcours {
    static STEP_ICONS = { brouillon: '✎', a_valider: '⏳', a_enregistrer: '🎙', prise: '●', pret: '✓', ereo: '🌐', rejete: '✕' };

    static escape(s) {
        return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    static tones(t) {
        return String(t || '').replace(/[0-8]/g, (d) => '⁰¹²³⁴⁵⁶⁷⁸'[d]);
    }

    /** {étape: nombre}. */
    static counts(items) {
        const out = {};
        for (const it of items) out[it.step] = (out[it.step] || 0) + 1;
        return out;
    }

    /** Les éléments d'une étape ('' : toutes) qui contiennent le texte cherché. */
    static filter(items, step, query) {
        const q = String(query || '').trim().toLowerCase();
        return items.filter((it) => (!step || it.step === step) && (!q || [it.hanzi, it.pinyin, it.french, it.english, it.theme, it.by, it.source]
            .some((v) => String(v || '').toLowerCase().includes(q))));
    }

    /** [{c, r}] : chaque caractère et sa syllabe (r vide si elles ne s'alignent pas). */
    static chars(hanzi, pinyin) {
        const chars = [...String(hanzi || '')].filter((c) => /\p{Script=Han}/u.test(c));
        const syl = [...String(pinyin || '').matchAll(/([a-zA-Zü]+)([0-8]?)/gu)].map((m) => (m[1] + m[2]).toLowerCase());
        return chars.map((c, i) => ({ c, r: syl.length === chars.length ? syl[i] : '' }));
    }

    /** Le lien « recherche rapide » d'un caractère (onglet Rechercher des Dictionnaires). */
    static dictUrl(pairs, i) {
        const { c, r } = pairs[i];
        const q = new URLSearchParams({ c, ...(r ? { r } : {}) });
        if (pairs.length > 1) {
            q.set('w', pairs.map((p) => p.c).join(''));
            if (pairs.every((p) => p.r)) q.set('wr', pairs.map((p) => p.r).join(' '));
        }
        return `/dictionnaire-caracteres?${q}#rapide`;
    }

    /** Ce que fait « ✓ Valider » sur cet élément, selon les droits : le statut
     *  visé, ou null (bouton grisé). Brouillon -> À valider -> Validé. */
    static validateTo(it, rights) {
        if (!it?.addition || !rights.edit) return null;
        if (it.step === 'brouillon') return 'review';
        if ((it.step === 'a_valider' || it.step === 'rejete') && rights.validate) return 'validated';
        return null;
    }

    static rejectable(it, rights) {
        return !!(it?.addition && rights.validate && (it.step === 'brouillon' || it.step === 'a_valider'));
    }

    static recordable(it) {
        return !!it && ['a_enregistrer', 'prise', 'pret'].includes(it.step) && !!it.key;
    }

    /** Étape d'un ajout après un changement de statut (avant de recharger). */
    static stepAfter(status) {
        return { draft: 'brouillon', review: 'a_valider', validated: 'a_enregistrer', rejected: 'rejete' }[status] || null;
    }

    static date(iso) {
        if (!iso) return '';
        const d = new Date(iso);
        return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' });
    }

    // ---- Navigateur ----

    constructor(root, { rights, steps }) {
        this.root = root;
        this.rights = rights;
        this.steps = steps;
        this.items = [];
        this.view = [];
        this.step = '';
        this.query = '';
        this.current = null;
        this.recorder = null;
        this.recording = false;
        this.busy = false;
        this.player = new Audio();
        this.$ = (sel) => root.querySelector(sel);
        const params = new URLSearchParams(location.search);
        this.step = params.get('etape') || '';
        this.query = params.get('q') || '';
        this.$('#pc-q').value = this.query;
        this.bind();
    }

    csrf() {
        return decodeURIComponent((document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/) || [])[1] || '');
    }

    async post(url, body) {
        const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRFToken': this.csrf() }, body: JSON.stringify(body) });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `erreur ${res.status}`);
        return data;
    }

    toast(text, bad = false) {
        const t = this.$('#pc-toast');
        t.textContent = text;
        t.classList.toggle('is-bad', bad);
        t.hidden = false;
        clearTimeout(this.toastTimer);
        this.toastTimer = setTimeout(() => { t.hidden = true; }, bad ? 6000 : 2500);
    }

    async load() {
        this.$('#pc-list').innerHTML = '<p class="pc-empty">Chargement…</p>';
        try {
            const res = await fetch('/api/parcours', { headers: { Accept: 'application/json' } });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || res.status);
            this.items = data.items;
        } catch (err) {
            this.$('#pc-list').innerHTML = `<p class="pc-empty">Impossible de charger : ${Parcours.escape(err.message)}</p>`;
            return;
        }
        if (!this.step) {
            // Par défaut, la première étape où il y a du travail.
            const n = Parcours.counts(this.items);
            this.step = (this.rights.edit ? ['a_valider', 'brouillon', 'a_enregistrer', 'prise'] : ['a_enregistrer', 'prise'])
                .find((s) => n[s]) || 'a_enregistrer';
        }
        this.refresh();
        const id = new URLSearchParams(location.search).get('id');
        const found = id && this.items.find((it) => it.id === id);
        if (found) this.open(found, false);
        else if (window.matchMedia('(min-width: 900px)').matches && this.view.length) this.open(this.view[0], false);
    }

    /** Recalcule la liste (changement d'étape ou de recherche). */
    refresh() {
        this.view = Parcours.filter(this.items, this.step, this.query);
        this.renderTabs();
        this.renderList();
        const params = new URLSearchParams();
        if (this.step) params.set('etape', this.step);
        if (this.query) params.set('q', this.query);
        if (this.current) params.set('id', this.current.id);
        history.replaceState(null, '', `${location.pathname}${params.size ? `?${params}` : ''}`);
    }

    renderTabs() {
        const n = Parcours.counts(this.items);
        this.$('#pc-steps').innerHTML = this.steps.map((s) => `<button type="button" class="pc-step" data-step="${s.id}"
            aria-pressed="${s.id === this.step}"><span aria-hidden="true">${Parcours.STEP_ICONS[s.id]}</span> ${Parcours.escape(s.label)}
            <span class="pc-n">${n[s.id] || 0}</span></button>`).join('');
    }

    badges(it) {
        const text = !it.addition ? '' : it.missing?.length
            ? `<span class="pc-b pc-warn" title="Manque : ${Parcours.escape(it.missing.join(', '))}">T</span>` : '<span class="pc-b pc-ok" title="Texte complet">T</span>';
        const r = it.rec;
        const sound = r?.audio ? `<span class="pc-b pc-ok" title="Audio ${r.seconds ? `${r.seconds.toFixed(1)} s` : ''}">🔊</span>`
            : r ? `<span class="pc-b pc-mid" title="Dans une prise${r.session ? ` du ${Parcours.date(r.session.on)}` : ''}, à découper">●</span>`
                : (Parcours.recordable(it) ? '<span class="pc-b pc-off" title="Pas encore enregistré">🔇</span>' : '');
        const rem = it.remarks.length ? `<span class="pc-b pc-rem" title="${it.remarks.length} remarque(s) à traiter">💬${it.remarks.length}</span>` : '';
        return text + sound + rem;
    }

    renderList() {
        const list = this.$('#pc-list');
        if (!this.view.length) {
            list.innerHTML = `<p class="pc-empty">${this.query ? 'Rien ne correspond.' : 'Rien à cette étape.'}</p>`;
            return;
        }
        list.innerHTML = this.view.slice(0, 600).map((it, i) => this.rowHtml(it, i)).join('')
            + (this.view.length > 600 ? `<p class="pc-empty">… ${this.view.length - 600} de plus : affinez la recherche.</p>` : '');
    }

    rowHtml(it, i) {
        const e = Parcours.escape;
        const meta = [it.theme, it.origin, it.by && `${it.by} ${Parcours.date(it.at)}`].filter(Boolean).map(e).join(' · ');
        return `<button type="button" class="pc-row${this.current?.id === it.id ? ' is-current' : ''}" data-i="${i}" data-id="${e(it.id)}">
            <span class="pc-l1"><span class="pc-h"><span class="hanzi">${e(it.hanzi)}</span></span><span class="pc-p">${e(Parcours.tones(it.pinyin))}</span>
              <span class="pc-badges">${this.badges(it)}</span></span>
            <span class="pc-l2">${e(it.french) || '<i>—</i>'}${it.english ? ` <span class="pc-en">· ${e(it.english)}</span>` : ''}</span>
            ${meta ? `<span class="pc-l3">${meta}${this.step ? '' : ` · <b>${e(this.stepLabel(it.step))}</b>`}</span>` : ''}
          </button>`;
    }

    stepLabel(id) {
        return this.steps.find((s) => s.id === id)?.label || id;
    }

    updateRow(it) {
        const row = this.$(`.pc-row[data-id="${CSS.escape(it.id)}"]`);
        if (row) row.outerHTML = this.rowHtml(it, Number(row.dataset.i));
        this.renderTabs();
    }

    open(it, scroll = true) {
        if (this.recording) return;
        this.current = it;
        this.root.querySelectorAll('.pc-row.is-current').forEach((r) => r.classList.remove('is-current'));
        const row = this.$(`.pc-row[data-id="${CSS.escape(it.id)}"]`);
        row?.classList.add('is-current');
        if (scroll) row?.scrollIntoView({ block: 'nearest' });
        this.renderFiche();
        this.root.classList.add('has-fiche');
        const params = new URLSearchParams(location.search);
        params.set('id', it.id);
        history.replaceState(null, '', `${location.pathname}?${params}`);
    }

    close() {
        if (this.recording) return;
        this.root.classList.remove('has-fiche');
    }

    move(delta) {
        if (!this.current || this.recording) return;
        const i = this.view.findIndex((it) => it.id === this.current.id);
        const next = this.view[i + delta];
        if (next) this.open(next);
    }

    renderFiche() {
        const it = this.current;
        const e = Parcours.escape;
        const f = this.$('#pc-fiche-body');
        if (!it) {
            f.innerHTML = '<p class="pc-empty">Choisissez un élément.</p>';
            return;
        }
        const pairs = Parcours.chars(it.hanzi, it.pinyin);
        const chips = pairs.map((p, i) => `<a class="pc-chip" href="${e(Parcours.dictUrl(pairs, i))}" target="_blank" rel="noopener"
            title="Rechercher ${e(p.c)} dans les sources, Rey et hakkadictionary.com"><span class="hanzi">${e(p.c)}</span>${p.r ? `<small>${e(Parcours.tones(p.r))}</small>` : ''}</a>`).join('');
        // Les champs requis vides d'un ajout restent visibles (« manquant ») : ce qui empêche de valider.
        const field = (label, value, required = false) => (value ? `<div><dt>${label}</dt><dd>${e(value)}</dd></div>`
            : required && it.addition ? `<div><dt>${label}</dt><dd class="pc-missing">manquant</dd></div>` : '');
        const ex = it.example ? `${it.example.target}${it.example.french ? ` — ${it.example.french}` : ''}` : '';
        const remarks = it.remarks.map((c) => `<li class="pc-remark" data-cid="${c.id}">
            <span class="pc-rem-who">${c.by_ai ? '🤖' : '👤'} ${e(c.author)}</span>
            <span>${c.has_proposal ? `<b>${e(c.field_label)}</b> : ${e(c.current_value)} → <b>${e(c.proposed_value)}</b>. ` : ''}${e(c.text)}</span>
            ${this.rights.edit ? `<span class="pc-rem-act"><button type="button" data-remark="apply">Appliquer</button><button type="button" data-remark="dismiss">Écarter</button></span>` : ''}
          </li>`).join('');
        const r = it.rec;
        const hist = [
            it.at && `Saisi ${Parcours.date(it.at)}${it.by ? ` (${e(it.by)})` : ''}`,
            it.validated_at && `Validé ${Parcours.date(it.validated_at)}`,
            r && `Enregistré ${Parcours.date(r.at)}${r.by ? ` (${e(r.by)})` : ''}`,
            r?.session && `Prise du ${Parcours.date(r.session.on)}${r.session.status === 'processed' ? ' (traitée)' : ''}`,
            r?.audio && `Audio${r.seconds ? ` ${r.seconds.toFixed(1)} s` : ''}`,
            it.step === 'ereo' && 'Sur e-reo',
        ].filter(Boolean);
        f.innerHTML = `
          <div class="pc-f-head">
            <span class="pc-pill pc-s-${e(it.step)}">${Parcours.STEP_ICONS[it.step]} ${e(this.stepLabel(it.step))}</span>
            <span class="pc-kind">${it.kind === 'word' ? 'Mot' : 'Expression'}</span>
          </div>
          <div class="pc-f-hanzi"><span class="hanzi">${e(it.hanzi)}</span></div>
          <div class="pc-f-pinyin">${e(Parcours.tones(it.pinyin))}</div>
          ${chips ? `<div class="pc-chips" aria-label="Caractères : recherche dans les dictionnaires"><span class="pc-chips-l">⚡ Dictionnaires</span>${chips}</div>` : ''}
          <dl class="pc-fields">
            ${field('Français', it.french, true)}${field('Anglais', it.english, true)}${field('Thème', it.theme)}
            ${field('Origine', it.origin)}${field('Source', it.source)}${field('Observations', it.observations)}${field('Exemple', ex)}
          </dl>
          ${it.missing?.length ? `<p class="pc-missing">⚠ Manque : ${e(it.missing.join(', '))}</p>` : ''}
          ${remarks ? `<ul class="pc-remarks">${remarks}</ul>` : ''}
          ${hist.length ? `<p class="pc-hist">${hist.join(' · ')}</p>` : ''}
          <div class="pc-meter" hidden><span></span></div>`;
        this.renderActions();
    }

    renderActions() {
        const it = this.current;
        const to = Parcours.validateTo(it, this.rights);
        const set = (name, enabled, label, title) => {
            const b = this.$(`[data-act="${name}"]`);
            b.disabled = !enabled || this.busy;
            if (label) b.querySelector('.pc-act-label').textContent = label;
            if (title) b.title = title;
        };
        set('valider', !!to, to === 'review' ? 'Proposer' : 'Valider', to === 'review' ? 'Proposer à la validation' : 'Valider');
        set('rejeter', Parcours.rejectable(it, this.rights));
        set('corriger', !!(it?.addition && this.rights.edit));
        const rec = this.$('[data-act="enregistrer"]');
        set('enregistrer', Parcours.recordable(it) && (typeof WavRecorder !== 'undefined' && WavRecorder.supported()) || this.recording,
            this.recording ? 'Arrêter' : 'Enregistrer', this.recording ? 'Arrêter et garder (espace)' : 'Enregistrer au micro (espace)');
        if (this.recording) rec.disabled = false;
        rec.classList.toggle('is-rec', this.recording);
        rec.querySelector('.pc-act-icon').textContent = this.recording ? '■' : '●';
        set('ecouter', !!it?.rec?.audio && !this.recording);
        const i = it ? this.view.findIndex((x) => x.id === it.id) : -1;
        this.$('[data-act="prev"]').disabled = this.recording || i <= 0;
        this.$('[data-act="next"]').disabled = i < 0 || i >= this.view.length - 1;
        this.$('#pc-pos').textContent = i >= 0 ? `${i + 1}/${this.view.length}` : '';
    }

    async act(name) {
        const it = this.current;
        if (!it && !['prev', 'next'].includes(name)) return;
        try {
            if (name === 'prev' || name === 'next') {
                // Pendant l'enregistrement, → garde la prise et passe au suivant.
                if (this.recording) await this.toggleRecord();
                return this.move(name === 'next' ? 1 : -1);
            }
            if (name === 'corriger') {
                window.open(`/saisie/?modifier=${it.addition}`, '_blank');
                return;
            }
            if (name === 'ecouter') return await this.play(it);
            if (name === 'enregistrer') return await this.toggleRecord();
            const status = name === 'valider' ? Parcours.validateTo(it, this.rights) : 'rejected';
            if (!status) return;
            this.busy = true;
            this.renderActions();
            await this.post('/api/ajouts/lot', { ids: [it.addition], status });
            it.step = Parcours.stepAfter(status);
            this.toast(status === 'review' ? 'Proposé à la validation' : status === 'validated' ? 'Validé : à enregistrer' : 'Rejeté');
            this.updateRow(it);
            this.busy = false;
            this.renderFiche();
        } catch (err) {
            this.busy = false;
            this.renderActions();
            this.toast(err.message, true);
        }
    }

    async remark(cid, action) {
        const it = this.current;
        try {
            const { addition } = await this.post(`/api/commentaires/${cid}`, { action });
            it.remarks = it.remarks.filter((c) => c.id !== cid);
            if (addition) Object.assign(it, { french: addition.french, english: addition.english, pinyin: addition.pinyin,
                hanzi: addition.hanzi, theme: addition.themes, source: addition.source, observations: addition.observations });
            this.updateRow(it);
            this.renderFiche();
            this.toast(action === 'apply' ? 'Appliquée' : 'Écartée');
        } catch (err) {
            this.toast(err.message, true);
        }
    }

    async play(it) {
        const { urls } = await this.post('/api/a-enregistrer/audio/ecouter', { items: [it.key] });
        if (!urls[it.key]) throw new Error('pas d’audio');
        this.player.pause();
        this.player.src = urls[it.key];
        await this.player.play();
    }

    async toggleRecord() {
        const it = this.current;
        if (!this.recording) {
            if (!this.recorder) {
                const meter = () => this.$('.pc-meter span');
                this.recorder = new WavRecorder({ onLevel: (p) => { const m = meter(); if (m) m.style.width = `${Math.min(100, p * 140)}%`; } });
                await this.recorder.open();
            }
            this.player.pause();
            this.recorder.start();
            this.recording = true;
            this.root.classList.add('is-recording');
            this.$('.pc-meter').hidden = false;
            this.renderActions();
            return;
        }
        const { blob, seconds, peak } = this.recorder.stop();
        this.recording = false;
        this.root.classList.remove('is-recording');
        this.$('.pc-meter').hidden = true;
        if (seconds < 0.3) {
            this.renderActions();
            return this.toast('Trop court : rien gardé.', true);
        }
        this.busy = true;
        this.renderActions();
        this.toast('Envoi…');
        const [kind, filename] = [it.key.slice(0, it.key.indexOf('|')), it.key.slice(it.key.indexOf('|') + 1)];
        const item = { kind, filename, hanzi: it.hanzi, pinyin: it.pinyin, french: it.french };
        try {
            const { upload } = await this.post('/api/a-enregistrer/audio/envoi', item);
            const put = await fetch(upload.url, { method: 'PUT', headers: { 'Content-Type': 'audio/wav' }, body: blob });
            if (!put.ok) throw new Error(`envoi refusé (${put.status})`);
            const { recorded } = await this.post('/api/a-enregistrer/audio/enregistre', { ...item, path: upload.path, seconds });
            it.rec = { ...(it.rec || {}), audio: true, seconds: recorded.seconds, by: recorded.by, at: recorded.at, session: it.rec?.session || null };
            it.step = 'pret';
            this.toast(`Gardé (${seconds.toFixed(1)} s)${peak > 0.98 ? ' — saturé ?' : peak < 0.05 ? ' — très faible ?' : ''} · → suivant`);
            this.updateRow(it);
        } catch (err) {
            this.toast(err.message, true);
        } finally {
            this.busy = false;
            this.renderFiche();
        }
    }

    bind() {
        this.$('#pc-steps').addEventListener('click', (ev) => {
            const b = ev.target.closest('[data-step]');
            if (!b) return;
            this.step = b.dataset.step;
            this.refresh();
        });
        let t;
        this.$('#pc-q').addEventListener('input', (ev) => {
            clearTimeout(t);
            t = setTimeout(() => { this.query = ev.target.value; this.refresh(); }, 150);
        });
        this.$('#pc-all').addEventListener('click', () => {
            this.step = '';
            this.refresh();
        });
        this.$('#pc-list').addEventListener('click', (ev) => {
            const row = ev.target.closest('.pc-row');
            if (row) this.open(this.view[Number(row.dataset.i)], false);
        });
        this.$('#pc-actions').addEventListener('click', (ev) => {
            const b = ev.target.closest('[data-act]');
            if (b && !b.disabled) this.act(b.dataset.act);
        });
        this.$('#pc-back').addEventListener('click', () => this.close());
        this.$('#pc-fiche-body').addEventListener('click', (ev) => {
            const b = ev.target.closest('[data-remark]');
            if (b) this.remark(Number(b.closest('[data-cid]').dataset.cid), b.dataset.remark);
        });
        document.addEventListener('keydown', (ev) => {
            if (ev.target.closest('input, textarea, select, [contenteditable]') || ev.ctrlKey || ev.metaKey || ev.altKey) return;
            if (ev.key === 'ArrowDown' || ev.key === 'ArrowRight') { ev.preventDefault(); this.act('next'); }
            else if (ev.key === 'ArrowUp' || ev.key === 'ArrowLeft') { ev.preventDefault(); if (!this.recording) this.move(-1); }
            else if (ev.key === ' ' && this.current && Parcours.recordable(this.current) && !this.busy) { ev.preventDefault(); this.act('enregistrer'); }
            else if (ev.key === 'Escape') this.close();
        });
    }
}

if (typeof module !== 'undefined') module.exports = Parcours;
