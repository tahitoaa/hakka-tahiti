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
    static FILTERS = ['kind', 'theme', 'origin', 'by', 'dup'];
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

    /** Les thèmes d'un élément (« Maison, Famille » -> deux). */
    static themes(it) {
        return String(it.theme || '').split(/[,;]/).map((t) => t.trim()).filter(Boolean);
    }

    /** Les éléments d'une étape ('' : toutes) qui contiennent le texte cherché
     *  et passent les filtres {kind, theme, origin, by, dup} ('' : tous ; dup :
     *  'oui' = doublon possible, 'non' = aucun). */
    static filter(items, step, query, filters = {}) {
        const q = String(query || '').trim().toLowerCase();
        const f = filters;
        return items.filter((it) => (!step || it.step === step)
            && (!f.kind || it.kind === f.kind)
            && (!f.theme || Parcours.themes(it).includes(f.theme))
            && (!f.origin || it.origin === f.origin)
            && (!f.by || it.by === f.by)
            && (!f.dup || (f.dup === 'oui' ? !!it.dup : !it.dup))
            && (!q || [it.hanzi, it.pinyin, it.french, it.english, it.theme, it.by, it.source, it.filename]
                .some((v) => String(v || '').toLowerCase().includes(q))));
    }

    /** Les valeurs d'un filtre parmi les éléments, triées : [[valeur, nombre]]. */
    static values(items, pick) {
        const n = new Map();
        items.forEach((it) => [].concat(pick(it)).filter(Boolean).forEach((v) => n.set(v, (n.get(v) || 0) + 1)));
        return [...n].sort((a, b) => a[0].localeCompare(b[0], 'fr'));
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

    /** embedded : dans le Parcours des éditeurs (validation.html) -- la page
     *  hôte choisit l'étape (show), garde l'adresse et prête sa recherche
     *  (search) ; onCounts({étape: n, prises: n}), onStep(étape) et
     *  onCorrect(id de l'ajout) la tiennent au courant. */
    constructor(root, { rights, steps, embedded = false, search = null, onCounts = null, onStep = null, onCorrect = null }) {
        this.root = root;
        this.rights = rights;
        this.steps = steps;
        this.embedded = embedded;
        this.onCounts = onCounts;
        this.onStep = onStep;
        this.onCorrect = onCorrect;
        this.started = false;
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
        const params = new URLSearchParams(embedded ? '' : location.search);
        this.step = params.get('etape') || '';
        this.query = params.get('q') || '';
        this.filters = Object.fromEntries(Parcours.FILTERS.map((k) => [k, params.get(k) || '']));
        this.sessions = [];
        this.recorded = new Map();
        this.listeners = [];
        this.deviceId = '';
        try { this.deviceId = localStorage.getItem('pc-mic') || ''; } catch (e) { /* stockage indisponible */ }
        this.search = search || this.$('#pc-q');
        if (embedded) {
            this.$('.pc-top').hidden = true;
            this.$('#pc-steps').hidden = true;
            this.query = this.search.value || '';
        } else this.search.value = this.query;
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

    /** L'étape choisie dans la page hôte (embedded) : chargée la première
     *  fois (la page hôte relit avec changed() quand un ajout change). */
    show(step) {
        this.step = step;
        if (!this.started) return this.load();
        this.refresh();
        return null;
    }

    async load() {
        this.started = true;
        this.$('#pc-list').innerHTML = '<p class="pc-empty">Chargement…</p>';
        try {
            const res = await fetch('/api/parcours', { headers: { Accept: 'application/json' } });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || res.status);
            this.items = data.items;
            this.sessions = data.sessions || [];
            this.recorded = new Map((data.recorded || []).map((r) => [`${r.kind}|${r.filename}`, r]));
        } catch (err) {
            this.$('#pc-list').innerHTML = `<p class="pc-empty">Impossible de charger : ${Parcours.escape(err.message)}</p>`;
            return;
        }
        if (!this.step && this.embedded) this.step = 'a_enregistrer';
        if (!this.step) {
            // Par défaut, la première étape où il y a du travail.
            const n = Parcours.counts(this.items);
            this.step = (this.rights.edit ? ['a_valider', 'brouillon', 'a_enregistrer', 'prise'] : ['a_enregistrer', 'prise'])
                .find((s) => n[s]) || 'a_enregistrer';
        }
        this.refresh();
        this.listeners.forEach((f) => f());
        const id = !this.embedded && new URLSearchParams(location.search).get('id');
        const found = id && this.items.find((it) => it.id === id);
        if (found) this.open(found, false);
        else if (window.matchMedia('(min-width: 900px)').matches && this.view.length) this.open(this.view[0], false);
    }

    /** Recalcule la liste (changement d'étape ou de recherche). */
    refresh() {
        const prises = this.step === 'prises';
        this.view = prises ? [] : Parcours.filter(this.items, this.step, this.query, this.filters);
        this.renderTabs();
        this.renderFilters();
        this.renderTools();
        this.$('.pc-main').hidden = prises;
        this.$('#pc-filters').hidden = prises;
        this.$('#pc-sessions').hidden = !prises;
        if (prises) this.mountSessions();
        else this.renderList();
        this.onStep?.(this.step);
        if (this.embedded) return;
        const params = new URLSearchParams();
        if (this.step) params.set('etape', this.step);
        if (this.query) params.set('q', this.query);
        Parcours.FILTERS.forEach((k) => { if (this.filters[k]) params.set(k, this.filters[k]); });
        if (this.current) params.set('id', this.current.id);
        history.replaceState(null, '', `${location.pathname}${params.size ? `?${params}` : ''}`);
    }

    renderTabs() {
        // Les nombres suivent les filtres (pas l'étape ni la recherche).
        const n = Parcours.counts(Parcours.filter(this.items, '', '', this.filters));
        const prises = this.sessions.filter((x) => x.status === 'to_process').length;
        this.$('#pc-steps').innerHTML = this.steps.map((s) => `<button type="button" class="pc-step" data-step="${s.id}"
            aria-pressed="${s.id === this.step}"><span aria-hidden="true">${Parcours.STEP_ICONS[s.id]}</span> ${Parcours.escape(s.label)}
            <span class="pc-n">${n[s.id] || 0}</span></button>`).join('')
            + `<button type="button" class="pc-step" data-step="prises" aria-pressed="${this.step === 'prises'}"
                title="Les prises déclarées : à découper dans Audacity, puis traitées"><span aria-hidden="true">🎧</span> Prises
                <span class="pc-n">${prises}</span></button>`;
        this.onCounts?.({ ...n, prises });
    }

    /** Type, thème, origine, auteur, doublons : les valeurs présentes. */
    renderFilters() {
        const e = Parcours.escape;
        const f = this.filters;
        const select = (name, label, options) => `<select data-filter="${name}" aria-label="${label}"${f[name] ? ' class="is-on"' : ''}>
            <option value="">${label}</option>${options.map(([v, text]) => `<option value="${e(v)}"${f[name] === v ? ' selected' : ''}>${e(text)}</option>`).join('')}</select>`;
        const count = (pick) => Parcours.values(this.items, pick).map(([v, n]) => [v, `${v} (${n})`]);
        const dups = this.items.filter((it) => it.dup).length;
        this.$('#pc-filters').innerHTML = [
            select('kind', 'Mots et expressions', [['word', 'Mots'], ['expression', 'Expressions']]),
            select('theme', 'Tous les thèmes', count((it) => Parcours.themes(it))),
            select('origin', 'Toutes les origines', count((it) => it.origin)),
            this.rights.edit ? select('by', 'Tous les auteurs', count((it) => it.by)) : '',
            this.rights.edit ? select('dup', 'Doublons : tous', [['oui', `Doublons possibles (${dups})`], ['non', 'Sans doublon']]) : '',
            Parcours.FILTERS.some((k) => f[k]) ? '<button type="button" data-filter-clear>✕ Filtres</button>' : '',
        ].join('');
    }

    /** Les outils de l'étape : noms pour Audacity, micro, déclarer la prise. */
    renderTools() {
        const tools = this.$('#pc-tools');
        const recording = ['a_enregistrer', 'prise'].includes(this.step);
        tools.hidden = !recording;
        if (!recording) return;
        const undeclared = [...this.recorded.values()].filter((r) => !r.session);
        tools.innerHTML = `
          <button type="button" data-tool="names" title="Les noms de fichiers de la liste (filtres compris), un par ligne, sans .wav : pour Audacity">⤓ Noms (Audacity)</button>
          ${typeof WavRecorder !== 'undefined' && WavRecorder.supported() ? `<label class="pc-mic">🎙 <select data-tool="mic" aria-label="Micro">
            <option value="">Micro par défaut</option>${(this.devices || []).map((d) => `<option value="${Parcours.escape(d.deviceId)}"${d.deviceId === this.deviceId ? ' selected' : ''}>${Parcours.escape(d.label || 'Micro')}</option>`).join('')}</select></label>` : ''}
          ${this.step === 'prise' ? `<button type="button" class="pc-tool-main" data-tool="declare" ${undeclared.length ? '' : 'disabled'}
              title="Les éléments cochés, pas encore dans une prise, forment un enregistrement daté à découper dans Audacity">🎧 Déclarer la prise (${undeclared.length})</button>
            <form class="pc-declare" data-declare hidden>
              <label>Date <input type="date" name="recorded_on" required value="${new Date().toISOString().slice(0, 10)}"></label>
              <label>Nom <input name="label" maxlength="200" placeholder="Prise 1, nom du fichier…"></label>
              <label>Remarque <input name="notes" maxlength="2000" placeholder="micro, lieu, qui parle…"></label>
              <button type="submit" class="pc-tool-main">Déclarer</button><button type="button" data-tool="cancel">Annuler</button>
            </form>` : ''}`;
    }

    /** « 🎧 Prises » : RecordingSessions.js, branché sur les données du parcours. */
    mountSessions() {
        if (this.sessionsView) return this.sessionsView.render();
        const self = this;
        const key = (it) => `${it.kind}|${it.filename}`;
        const follow = (id, session) => {
            const inside = new Set((session?.items || []).map(key));
            this.recorded.forEach((e, k) => {
                if (inside.has(k)) e.session = id;
                else if (e.session === id) e.session = null;
            });
        };
        const store = {
            sessions: () => self.sessions,
            entries: () => [...self.recorded.values()],
            candidates: () => self.items.filter((it) => Parcours.recordable(it)).map((it) => ({
                kind: it.kind, filename: it.filename, hanzi: it.hanzi, pinyin: it.pinyin, french: it.french })),
            onChange: (f) => self.listeners.push(f),
            async updateSession(id, payload) {
                const { session } = await self.post(`/api/a-enregistrer/prises/${id}`, payload);
                self.sessions = session ? self.sessions.map((x) => (x.id === id ? session : x)) : self.sessions.filter((x) => x.id !== id);
                follow(id, session);
                self.changed();
                return session;
            },
            async saveItemAudio(item, blob, seconds, onProgress = null) {
                const recorded = await self.saveAudio(item, blob, seconds, onProgress);
                self.sessions.forEach((x) => x.items.forEach((it) => {
                    if (key(it) === key(recorded)) Object.assign(it, { audio: true, seconds: recorded.seconds });
                }));
                self.changed();
                return recorded;
            },
            async attachSessionAudio(id, file, seconds, onProgress = null) {
                const { upload } = await self.post(`/api/a-enregistrer/prises/${id}/envoi`, {});
                await Parcours.put(upload.url, file, onProgress);
                return this.updateSession(id, { audio: { path: upload.path, name: file.name, size: file.size, seconds } });
            },
            audioUrls: async (keys) => (await self.post('/api/a-enregistrer/audio/ecouter', { items: keys })).urls,
            async play(k) {
                const url = (await this.audioUrls([k]))[k];
                if (!url) throw new Error('pas d’audio');
                self.player.pause();
                self.player.src = url;
                await self.player.play();
            },
            mark: () => self.changed(),
        };
        this.sessionsView = RecordingSessions.mount(this.$('#pc-sessions'), store);
    }

    /** Une prise ou un audio changé : les étapes suivent (rechargées en arrière-plan). */
    changed() {
        this.renderTabs();
        clearTimeout(this.reloadTimer);
        this.reloadTimer = setTimeout(() => this.reload(), 400);
    }

    async reload() {
        try {
            const data = await (await fetch('/api/parcours', { headers: { Accept: 'application/json' } })).json();
            const id = this.current?.id;
            this.items = data.items;
            this.sessions = data.sessions || [];
            this.recorded = new Map((data.recorded || []).map((r) => [`${r.kind}|${r.filename}`, r]));
            this.current = id ? this.items.find((it) => it.id === id) || null : null;
            if (this.step === 'prises') { this.renderTabs(); this.listeners.forEach((f) => f()); } else this.refresh();
        } catch (err) { /* la page reste telle quelle */ }
    }

    /** PUT d'un .wav vers l'adresse signée du stockage, avec la progression. */
    static put(url, blob, onProgress) {
        return new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open('PUT', url);
            xhr.setRequestHeader('Content-Type', 'audio/wav');
            if (onProgress) xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
            xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve()
                : reject(new Error(`envoi refusé (${xhr.status}) ${xhr.responseText.slice(0, 150)}`)));
            xhr.onerror = () => reject(new Error('envoi interrompu (connexion ?)'));
            xhr.send(blob);
        });
    }

    /** Le .wav d'un élément {kind, filename, hanzi, pinyin, french} : envoyé, puis gardé. */
    async saveAudio(item, blob, seconds, onProgress = null) {
        const { upload } = await this.post('/api/a-enregistrer/audio/envoi', item);
        await Parcours.put(upload.url, blob, onProgress);
        const { recorded } = await this.post('/api/a-enregistrer/audio/enregistre', { ...item, path: upload.path, seconds });
        this.recorded.set(`${recorded.kind}|${recorded.filename}`, recorded);
        return recorded;
    }

    /** ☐ Enregistré (hors micro, sur un enregistreur) : coché / décoché. */
    async toggleDone(it) {
        const on = !it.rec;
        if (!on && it.rec?.audio && !confirm(`Décocher « ${it.hanzi} » supprime aussi son enregistrement (${it.filename}). Continuer ?`)) return;
        const { recorded } = await this.post('/api/a-enregistrer/enregistre', {
            kind: it.kind, filename: it.filename, hanzi: it.hanzi, pinyin: it.pinyin, french: it.french, done: on });
        if (recorded) this.recorded.set(it.key, recorded); else this.recorded.delete(it.key);
        it.rec = recorded ? { audio: recorded.audio, seconds: recorded.seconds, by: recorded.by, at: recorded.at, session: null } : null;
        it.step = recorded ? 'prise' : 'a_enregistrer';
        this.updateRow(it);
        this.renderTools();
        this.renderFiche();
        this.toast(on ? 'Coché : dans « Prise », à déclarer' : 'Décoché : de nouveau à enregistrer');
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
        if (this.embedded) return;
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
        const dup = it.dup ? `<p class="pc-dup">⚠ Doublon possible : ${it.dup.matches.slice(0, 4).map((m) => `<span class="hanzi">${e(m.hanzi)}</span> ${e(Parcours.tones(m.pinyin))} — ${e(m.french)} <small>(${e((m.fields || []).join(', '))}${m.type === 'addition' ? ', ajout' : ', lexique'})</small>`).join(' · ')}</p>` : '';
        // Hors micro (un enregistreur) : cocher « enregistré », puis déclarer la prise.
        const done = Parcours.recordable(it) && !(it.rec?.session) ? `<button type="button" class="pc-done" data-done aria-pressed="${!!it.rec}"
            title="Enregistré hors de la page (enregistreur) : à déclarer dans une prise">${it.rec ? '☑ Enregistré' : '☐ Enregistré (enregistreur)'}</button>` : '';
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
            ${Parcours.recordable(it) || it.homophone ? field('Fichier', it.filename) : ''}${field('Audio de l’homophone', it.homophone)}
          </dl>
          ${dup}
          ${it.missing?.length ? `<p class="pc-missing">⚠ Manque : ${e(it.missing.join(', '))}</p>` : ''}
          ${remarks ? `<ul class="pc-remarks">${remarks}</ul>` : ''}
          ${hist.length || done ? `<p class="pc-hist">${hist.join(' · ')} ${done}</p>` : ''}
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
                if (this.onCorrect) return this.onCorrect(it.addition);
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
                await this.recorder.open(this.deviceId);
                // Les noms des micros n'apparaissent qu'après l'autorisation.
                WavRecorder.devices().then((d) => { this.devices = d; this.renderTools(); }).catch(() => {});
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
        const item = { kind: it.kind, filename: it.filename, hanzi: it.hanzi, pinyin: it.pinyin, french: it.french };
        try {
            const recorded = await this.saveAudio(item, blob, seconds);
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
        this.search.addEventListener('input', (ev) => {
            clearTimeout(t);
            t = setTimeout(() => { this.query = ev.target.value; this.refresh(); }, 150);
        });
        this.$('#pc-filters').addEventListener('change', (ev) => {
            const sel = ev.target.closest('[data-filter]');
            if (!sel) return;
            this.filters[sel.dataset.filter] = sel.value;
            this.refresh();
        });
        this.$('#pc-filters').addEventListener('click', (ev) => {
            if (!ev.target.closest('[data-filter-clear]')) return;
            Parcours.FILTERS.forEach((k) => { this.filters[k] = ''; });
            this.refresh();
        });
        const tools = this.$('#pc-tools');
        tools.addEventListener('change', (ev) => {
            if (ev.target.dataset.tool !== 'mic') return;
            this.deviceId = ev.target.value;
            try { localStorage.setItem('pc-mic', this.deviceId); } catch (e) { /* idem */ }
            this.recorder?.close();
            this.recorder = null;
        });
        tools.addEventListener('click', (ev) => {
            const b = ev.target.closest('[data-tool]');
            if (!b || b.tagName === 'SELECT') return;
            if (b.dataset.tool === 'names') {
                const names = this.view.map((it) => it.filename).filter(Boolean);
                RecordingSessions.download(RecordingSessions.names(names), `noms-${this.step}.txt`);
            } else if (b.dataset.tool === 'declare') {
                tools.querySelector('[data-declare]').hidden = false;
            } else if (b.dataset.tool === 'cancel') {
                tools.querySelector('[data-declare]').hidden = true;
            }
        });
        tools.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            const f = ev.target;
            // Dans l'ordre de la liste (celui de la prise), ceux qui sont cochés sans prise.
            const keys = this.view.filter((it) => this.recorded.get(it.key) && !this.recorded.get(it.key).session).map((it) => it.key);
            const rest = [...this.recorded.values()].filter((r) => !r.session).map((r) => `${r.kind}|${r.filename}`).filter((k) => !keys.includes(k));
            try {
                const { session } = await this.post('/api/a-enregistrer/prises', { recorded_on: f.elements.recorded_on.value,
                    label: f.elements.label.value, notes: f.elements.notes.value, items: [...keys, ...rest] });
                this.toast(`Prise du ${Parcours.date(session.recorded_on)} déclarée : ${session.items.length} élément(s)`);
                this.step = 'prises';
                await this.reload();
                this.refresh();
            } catch (err) { this.toast(err.message, true); }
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
            if (ev.target.closest('[data-done]')) {
                this.toggleDone(this.current).catch((err) => this.toast(err.message, true));
                return;
            }
            const b = ev.target.closest('[data-remark]');
            if (b) this.remark(Number(b.closest('[data-cid]').dataset.cid), b.dataset.remark);
        });
        document.addEventListener('keydown', (ev) => {
            if (this.root.closest('[hidden]')) return;   // caché : une autre étape de la page hôte
            if (ev.target.closest('input, textarea, select, [contenteditable]') || ev.ctrlKey || ev.metaKey || ev.altKey) return;
            if (ev.key === 'ArrowDown' || ev.key === 'ArrowRight') { ev.preventDefault(); this.act('next'); }
            else if (ev.key === 'ArrowUp' || ev.key === 'ArrowLeft') { ev.preventDefault(); if (!this.recording) this.move(-1); }
            else if (ev.key === ' ' && this.current && Parcours.recordable(this.current) && !this.busy) { ev.preventDefault(); this.act('enregistrer'); }
            else if (ev.key === 'Escape') this.close();
        });
    }
}

if (typeof module !== 'undefined') module.exports = Parcours;
