/* =========================================================================
   AdditionList — the list of LexiconAdditions (see additions.py), shared by
   the "Saisie" page (the drafts, next to the form) and the "Validation"
   page (what was proposed: validate, reject, back to draft).
   Also holds the small helpers both pages use (JSON API, busy buttons).
   ========================================================================= */
class AdditionList {
    static API = '/api/ajouts/';
    static OPEN_STATUSES = ['draft', 'review'];

    // What each list action shows while the server answers.
    static BUSY_LABELS = {
        review: 'Proposition…', validated: 'Validation…', rejected: 'Rejet…', draft: 'Retour en brouillon…', delete: 'Suppression…',
    };

    static statusLabels() {
        return JSON.parse(document.getElementById('saisie-status-labels')?.textContent || '{}');
    }

    static getCsrfToken() {
        const match = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
        return match ? decodeURIComponent(match[1]) : '';
    }

    /** « Appliquer » of a remark on an addition: copies its proposed value,
     *  or (a plain comment) marks it taken into account. `attr`: data-remark
     *  (table) or data-vs-remark (slideshow). */
    static applyButton(c, attr) {
        return c.has_proposal
            ? `<button type="button" class="saisie-btn saisie-btn-validate" ${attr}="apply" data-cid="${c.id}"
                 title="Remplace le ${AdditionList.escapeHtml(c.field_label)} par la valeur proposée">✓ Appliquer</button>`
            : `<button type="button" class="saisie-btn saisie-btn-validate" ${attr}="apply" data-cid="${c.id}"
                 title="Vous avez corrigé l’ajout vous-même : la remarque est close">✓ Appliqué</button>`;
    }

    /** What « Appliquer » did, for the status line. */
    static appliedMessage(comment) {
        return comment && comment.field && comment.proposed_value
            ? `✓ ${comment.field_label[0].toUpperCase()}${comment.field_label.slice(1)} remplacé par la proposition.`
            : '✓ Remarque prise en compte.';
    }

    static escapeHtml(text) {
        return String(text ?? '').replace(/[&<>"']/g, (c) => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
        })[c]);
    }

    static superscriptTones(pinyin) {
        // "_": tone unknown (ngai_), a raised question mark.
        return String(pinyin || '').replace(/[1-8_]/g, (d) => (d === '_' ? 'ˀ' : '¹²³⁴⁵⁶⁷⁸'[d - 1]));
    }

    /** Escaped pinyin or audio file name, breakable between syllables only
     *  (after a tone, before the extension): chong⁴|dao³, chong4|dao3|.wav. */
    static syllableBreaks(html) {
        return html.replace(/([¹²³⁴⁵⁶⁷⁸ˀ0-9_])(?=\p{L})/gu, '$1<wbr>').replace(/(\.\w+)$/, '<wbr>$1');
    }

    /** A stored (Wenfa) pinyin as shown, in the "J'affiche en" system. */
    /** As imported on the platform (e-reo « target »): Wenfa with tone
     *  superscripts, words separated by spaces... */
    static platformPinyin(pinyin) {
        const latin = (t) => [...t].map((c) => AdditionList.PUNCT_TO_LATIN[c] || c).join('');
        return AdditionList.frenchLine(AdditionList.words(pinyin).map((t) => {
            const block = AdditionList.textBlock(t);
            if (block) return [block[0], block[1] && latin(block[1])].filter(Boolean).join(' ');
            return AdditionList.superscriptTones(AdditionList.PUNCT_TOKEN.test(t) ? latin(t) : t);
        }).join(' '));
    }

    /** A Latin line (the pinyin) in French typography, as punctuation.french_line:
     *  , . … glued to the word before then a space; a space before ; : ? !;
     *  ( [ glued to the word after, ) ] to the word before. */
    static frenchLine(line) {
        return String(line || '').split(/\s+/).join(' ')
            .replace(/\s+([,.…)\]}])/g, '$1')
            .replace(/\s*([;:?!]+)/g, ' $1')
            .replace(/([(\[{])\s+/g, '$1')
            .replace(/([,.…;:?!)\]}])(?=[^\s,.…;:?!)\]}])/g, '$1 ')
            .split(/\s+/).join(' ').trim();
    }

    /** ...and the characters run together, no spaces, no 把:sense hint,
     *  punctuation in its Chinese form (，。？). A «…» block (ma'a, written
     *  without characters) stands apart: 我爱食 ma'a tinito. */
    static platformHanzi(hanzi) {
        const chinese = (t) => t.replace(/\.\.\./g, '…').replace(/[,.;:?!()[\]{}]/g, (c) => AdditionList.PUNCT_TO_CHINESE[c]);
        let out = '';
        let lastText = false;
        AdditionList.words(hanzi).forEach((t) => {
            if (AdditionList.PUNCT_TOKEN.test(t)) { out += chinese(t); lastText = false; return; }
            const block = AdditionList.textBlock(t);
            if (out && (block || lastText)) out += ' ';
            out += block ? block[0] + chinese(block[1]) : t.split(':')[0];
            lastText = !!block;
        });
        return out;
    }

    /** ⚡ one button per character of an item: the three dictionaries at once
     *  (Dictionnaires › Recherche rapide, in a new tab), with the character's
     *  reading in the item when the syllables line up. */
    static quickLinks(a, label = '⚡ Dictionnaires') {
        const HAN = /\p{Script=Han}/u;
        const chars = [...String(a.hanzi || '').replace(/«[^»]*»?/gu, ' ').replace(/:\S*/gu, ' ')].filter((c) => HAN.test(c) && c !== '□');
        if (!chars.length) return '';
        const syllables = [...String(a.pinyin || '').matchAll(/«[^»]*»?|([a-zA-Zü]+)([0-9_]?)/gu)]
            .filter((m) => m[1]).map((m) => (m[1] + m[2]).toLowerCase().replace(/_$/, ''));
        const aligned = syllables.length === chars.length;
        const word = chars.join('');
        const wr = aligned ? syllables.join(' ') : '';
        const sup = (t) => AdditionList.superscriptTones(t);
        return `<span class="qk-links" role="group" aria-label="Recherche rapide dans les dictionnaires">${label ? `<span>${label}</span>` : ''}${chars.map((c, i) => {
            const r = aligned ? syllables[i] : '';
            const q = new URLSearchParams({ c, ...(r ? { r } : {}), ...(chars.length > 1 ? { w: word, wr } : {}) });
            return `<a class="qk-link" href="/dictionnaire-caracteres?${q}#rapide" target="_blank" rel="noopener"
                title="${AdditionList.escapeHtml(`Rechercher ${c}${r ? ` (${sup(r)})` : ''} dans les sources, Rey et hakkadictionary.com`)}"><span class="hanzi">${AdditionList.escapeHtml(c)}</span></a>`;
        }).join('')}</span>`;
    }

    /** Space-separated words, a «…» block being one (Sentence.splitWords). */
    static words(text) {
        return String(text || '').match(/«[^»]*»?\S*|\S+/gu) || [];
    }

    /** An expression cut into its words, like Sentence.renderFurigana (the
     *  reading of each word above its characters): [{hanzi, pinyin, punct,
     *  text}]; null for a single word, or when the two lines don't pair up. */
    static wordColumns(hanzi, pinyin) {
        const tail = /[\uFF0C\u3002\u3001\uFF1B\uFF1A\uFF1F\uFF01\u2026,.;:?!]+$/u;
        // « 好， » / « ho3, »: the mark is a column of its own.
        const cut = (tokens) => tokens.flatMap((t) => {
            if (AdditionList.PUNCT_TOKEN.test(t) || AdditionList.textBlock(t)) return [t];
            const m = t.match(tail);
            return m ? [t.slice(0, -m[0].length), m[0]] : [t];
        });
        const hs = cut(AdditionList.words(hanzi));
        const ps = cut(AdditionList.words(pinyin));
        if (hs.length < 2 || hs.length !== ps.length) return null;
        const chinese = (t) => t.replace(/\.\.\./g, '…').replace(/[,.;:?!()[\]{}]/g, (c) => AdditionList.PUNCT_TO_CHINESE[c]);
        return hs.map((h, i) => {
            if (AdditionList.PUNCT_TOKEN.test(h)) return { punct: true, hanzi: chinese(h), pinyin: '' };
            const block = AdditionList.textBlock(h);
            if (block) return { text: true, hanzi: block[0], pinyin: '' };
            return { hanzi: h.split(':')[0].replace(/\([^()]*\)/g, ''), pinyin: ps[i], ...(h.includes(':') ? { gloss: h.slice(h.indexOf(':') + 1) } : {}) };
        });
    }

    /** «ma'a», -> ["ma'a", ","]; null for any other word. */
    static textBlock(token) {
        const m = String(token || '').match(/^«([^»]*)»?(\S*)$/u);
        return m ? [m[1].trim(), m[2]] : null;
    }

    /** The four cells every table of entries shares (Validation, Suggestions
     *  IA, Import): Caractères | Pinyin | Français (+ anglais, observations) |
     *  Thème -- in the platform's format (Wenfa, superscript tones,
     *  characters run together), as the lexicon's own entries.
     *  `opts`: docHanzi (the document's form), rawPinyin (shown when there is
     *  no reading yet), warn, aiFrench / aiEnglish (badges). */
    /** The required fields still missing (same rule as additions.missing_fields). */
    /** Avant de valider : les lectures nouvelles de caractères du lexique
     *  qu'aucun validateur n'a acceptées (char_review.js) -- faute de frappe,
     *  ou lecture à ajouter ? Dites, une confirmation : true pour valider. */
    static confirmReadings(additions) {
        if (typeof CharReview === 'undefined' || !CharReview.ready()) return true;
        const sup = (r) => String(r || '').replace(/[1-8]$/, (d) => '¹²³⁴⁵⁶⁷⁸'[d - 1]);
        const lines = [];
        additions.forEach((a) => {
            const open = CharReview.readingWarnings(a).filter((w) => w.decision?.status !== 'accepted');
            if (!open.length) return;
            lines.push(`• ${AdditionList.platformHanzi(a.hanzi)} : ${open.map((w) => `${w.char} lu ${sup(w.reading)}`
                + ` (le lexique : ${w.known.map(sup).join(', ')})${w.decision?.status === 'refused' ? ' — lecture REFUSÉE' : ''}`).join(' ; ')}`);
        });
        if (!lines.length) return true;
        const more = lines.length > 8 ? `\n… et ${lines.length - 8} autre(s)` : '';
        return confirm(`⚠ Lecture nouvelle non tranchée d'un caractère du lexique :\n\n${lines.slice(0, 8).join('\n')}${more}\n\n`
            + 'Faute de frappe, ou lecture à ajouter au lexique ? Elle n’a pas été acceptée dans l’étape « Caractères ».\n'
            + 'Valider quand même (l’ajout partira à l’enregistrement) ?');
    }

    static missing(e) {
        const out = [['hanzi', 'caractères'], ['pinyin', 'pinyin'], ['french', 'français'], ['english', 'anglais']]
            .filter(([f]) => !String(e[f] || '').trim()).map(([, label]) => label);
        // A «…» block is text: its « ? » is no unsure reading.
        if (e.pinyin && /[/?]/.test(String(e.pinyin).replace(/«[^»]*»?/g, ''))) out.push('pinyin sûr');
        return out;
    }

    /** « ⚠ Incomplet » with what is missing, or ''. */
    static incompleteBadge(e) {
        const missing = AdditionList.missing(e);
        return missing.length ? `<span class="vt-incomplete" title="À compléter avant de proposer ou valider : ${AdditionList.escapeHtml(missing.join(', '))}">⚠ Incomplet</span>` : '';
    }

    static entryCells(e, opts = {}) {
        const esc = AdditionList.escapeHtml;
        const ai = ' <span class="vt-ai-badge">IA</span>';
        const hanzi = AdditionList.platformHanzi(e.hanzi);
        // New characters and new readings coloured, once CharReview has the lexicon (char_review.js).
        const hanziHtml = typeof CharReview !== 'undefined' && CharReview.ready() ? CharReview.markHanzi(e) : esc(hanzi);
        const pinyin = e.pinyin ? AdditionList.syllableBreaks(esc(AdditionList.platformPinyin(e.pinyin))) : `<i>${esc(opts.rawPinyin || '') || '—'}</i>`;
        if (opts.editable) {
            // Brouillons: each field is a cell to tap, edited in place (the stored value: words spaced, tone digits).
            const cell = (field, shown, cls = '') => `<span class="vt-edit ${cls}" data-edit="${field}" tabindex="0" role="button"
                title="Modifier">${shown || '<i>—</i>'}</span>`;
            const miss = (f) => (!String(e[f] || '').trim() || (f === 'pinyin' && /[/?]/.test(e.pinyin || '')) ? ' is-missing' : '');
            return `<td class="hanzi vt-hanzi">${cell('hanzi', hanziHtml, miss('hanzi'))}${AdditionList.typeTag(e)}</td>
            <td class="vt-pinyin">${cell('pinyin', pinyin, miss('pinyin'))}</td>
            <td class="vt-french">${cell('french', esc(e.french), miss('french'))}<span class="vt-sub italic" lang="en"> · ${cell('english', esc(e.english), miss('english'))}</span>
                ${e.observations ? `<div class="vt-sub vt-obs" title="${esc(e.observations)}">${esc(e.observations)}</div>` : ''}
                ${e.licence ? `<div class="vt-warn vt-licence">⚖ ${esc(e.licence)}</div>` : ''}</td>
            <td class="vt-meta vt-type">${cell('themes', esc(e.themes || ''))}</td>`;
        }
        return `<td class="hanzi vt-hanzi">${hanziHtml}${AdditionList.typeTag(e)}${opts.docHanzi && opts.docHanzi.replace(/\s+/g, '') !== hanzi
                ? `<small class="vt-sub" title="Forme du document">${esc(opts.docHanzi)}</small>` : ''}</td>
            <td class="vt-pinyin">${pinyin}${opts.warn ? `<div class="vt-warn">⚠ ${esc(opts.warn)}</div>` : ''}</td>
            <td class="vt-french">${esc(e.french) || '<span class="vt-missing-tag">français ?</span>'}${opts.aiFrench ? ai : ''}${e.english
                ? `<span class="vt-sub italic" lang="en"> · ${esc(e.english)}${opts.aiEnglish ? ai : ''}</span>` : (opts.import ? '' : ' <span class="vt-missing-tag">anglais ?</span>')}
                ${e.observations ? `<div class="vt-sub vt-obs" title="${esc(e.observations)}">${esc(e.observations)}</div>` : ''}
                ${e.licence ? `<div class="vt-warn vt-licence">⚖ ${esc(e.licence)}</div>` : ''}</td>
            <td class="vt-meta vt-type">${esc(e.themes || '')}</td>`;
    }

    /** « 📝 Mots (12) | 💬 Expressions (5) »: two tabs over a table of entries. */
    static kindTabs(current, counts, attr) {
        const tab = (kind, label) => `<button type="button" role="tab" ${attr}="${kind}" aria-selected="${current === kind}">${label}
            <span class="vt-kinds-n">${counts[kind] || 0}</span></button>`;
        return tab('word', '📝 Mots') + tab('expression', '💬 Expressions');
    }

    static PUNCT_TOKEN = /^[\uFF0C\u3002\u3001\uFF1B\uFF1A\uFF1F\uFF01\uFF08\uFF09\u3010\u3011\uFF5B\uFF5D\u2018\u2019\u201C\u201D\u2014\u2026,.;:?!()[\]{}'"]+$/;
    static PUNCT_TO_LATIN = { '，': ',', '、': ',', '。': '.', '；': ';', '：': ':', '？': '?', '！': '!', '（': '(', '）': ')',
        '【': '[', '】': ']', '｛': '{', '｝': '}', '‘': "'", '’': "'", '“': '"', '”': '"', '—': '-', '…': '...' };
    static PUNCT_TO_CHINESE = { ',': '，', '.': '。', ';': '；', ':': '：', '?': '？', '!': '！', '(': '（', ')': '）',
        '[': '【', ']': '】', '{': '｛', '}': '｝' };

    static displayPinyin(pinyin) {
        const R = typeof Romanization !== 'undefined' && Romanization.systems().length ? Romanization : null;
        return AdditionList.superscriptTones(R ? R.fromPinyin(pinyin) : pinyin);
    }

    static async request(url, payload) {
        const options = payload === undefined ? {} : {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-CSRFToken': AdditionList.getCsrfToken() },
            body: JSON.stringify(payload),
        };
        const response = await fetch(url, options);
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || `Erreur ${response.status}`);
        if (data.warning) {
            AdditionList.warn(data.warning);
            if (typeof Visas !== 'undefined') Visas.reload?.();
        }
        return data;
    }

    /** Un avertissement du serveur (ajout repassé « À valider », visas
     *  retirés…), en bandeau en bas de l'écran, fermé d'un clic. */
    static warn(text) {
        let box = document.getElementById('addition-warning');
        if (!box) {
            box = document.createElement('div');
            box.id = 'addition-warning';
            box.setAttribute('role', 'alert');
            box.style.cssText = 'position:fixed;left:50%;bottom:1rem;transform:translateX(-50%);z-index:1000;max-width:min(40rem,calc(100vw - 2rem));'
                + 'box-sizing:border-box;display:flex;gap:0.6rem;align-items:flex-start;padding:0.7rem 0.9rem;border:1px solid #D97706;'
                + 'border-radius:0.6rem;background:#FFFBEB;color:#7A4A00;font-size:0.9rem;line-height:1.4;box-shadow:0 6px 20px rgba(0,0,0,.15)';
            box.innerHTML = '<span data-text style="flex:1"></span><button type="button" aria-label="Fermer" '
                + 'style="border:0;background:none;font-size:1.1rem;line-height:1;cursor:pointer;color:inherit">✕</button>';
            box.querySelector('button').addEventListener('click', () => { box.hidden = true; });
            document.body.appendChild(box);
        }
        box.querySelector('[data-text]').textContent = text;
        box.hidden = false;
        clearTimeout(AdditionList._warnTimer);
        AdditionList._warnTimer = setTimeout(() => { box.hidden = true; }, 12000);
    }

    /** Runs `task` while `button` shows a spinner and `busyLabel`, the
     *  buttons of `group` disabled meanwhile (no double submit: a click
     *  on a busy button does nothing). */
    static async whileBusy(button, busyLabel, task, group = []) {
        if (button?.getAttribute('aria-busy') === 'true') return undefined;
        const label = button?.innerHTML;
        const others = group.filter((b) => b && b !== button && !b.disabled);
        if (button) {
            button.setAttribute('aria-busy', 'true');
            button.disabled = true;
            button.innerHTML = `<span class="saisie-spinner" aria-hidden="true"></span>${AdditionList.escapeHtml(busyLabel)}`;
        }
        others.forEach((b) => { b.disabled = true; });
        try {
            return await task();
        } finally {
            // The list re-renders after an action: the button may be gone.
            if (button?.isConnected) {
                button.removeAttribute('aria-busy');
                button.disabled = false;
                button.innerHTML = label;
            }
            others.forEach((b) => { if (b.isConnected) b.disabled = false; });
        }
    }

    /**
     * @param {object} options
     *   list, search, filters: elements (search and filters optional);
     *   filter: the status shown first ('open', 'all' or a status);
     *   empty: message when nothing matches;
     *   onEdit(addition): "Modifier" clicked;
     *   onLoad(), onRemove(id): after the additions loaded / one deleted.
     */
    constructor({ list, search = null, filters = null, filter = 'open', empty = 'Aucun ajout ici.', onEdit, onLoad, onRemove, scope = null }) {
        this.el = { list, search, filters };
        this.scope = scope;          // which additions this list is about (all by default)
        this.filter = filter;
        this.empty = empty;
        this.onEdit = onEdit || (() => {});
        this.onLoad = onLoad || (() => {});
        this.onRemove = onRemove || (() => {});
        this.additions = [];
        this.statusLabels = AdditionList.statusLabels();

        this.el.search?.addEventListener('input', () => this.render());
        this.el.filters?.addEventListener('click', (event) => {
            const btn = event.target.closest('[data-filter]');
            if (!btn) return;
            this.filter = btn.dataset.filter;
            this.el.filters.querySelectorAll('[data-filter]').forEach((b) =>
                b.setAttribute('aria-pressed', String(b === btn)));
            this.render();
        });
        this.el.list.addEventListener('click', (event) => {
            const btn = event.target.closest('[data-action]');
            if (btn) this.handleAction(btn.dataset.action, Number(btn.closest('[data-id]').dataset.id), btn.dataset.status, btn);
        });
        document.addEventListener('romanization-change', () => this.render());
    }

    async load() {
        try {
            this.additions = (await AdditionList.request(AdditionList.API)).additions;
        } catch (err) {
            this.el.list.innerHTML = `<li class="py-3 text-sm text-red-700">Échec du chargement : ${AdditionList.escapeHtml(err.message)}</li>`;
            return;
        }
        this.render();
        this.onLoad();
    }

    upsert(addition) {
        const i = this.additions.findIndex((a) => a.id === addition.id);
        if (i === -1) this.additions.unshift(addition);
        else this.additions[i] = addition;
        this.render();
    }

    /** Briefly highlights the rows of these additions. */
    flash(ids) {
        ids.forEach((id) => {
            const row = this.el.list.querySelector(`[data-id="${id}"]`);
            if (!row) return;
            row.classList.remove('saisie-flash');
            void row.offsetWidth; // restart the animation
            row.classList.add('saisie-flash');
        });
    }

    matchesFilter(a, filter = this.filter) {
        if (filter === 'all') return true;
        if (filter === 'open') return AdditionList.OPEN_STATUSES.includes(a.status);
        // « Validés » : en attente de la plateforme ; un ajout qu'elle a reçu
        // (dernier import) est dans le lexique, à l'étape « Sur e-reo ».
        // Chaque ajout à une seule étape : encore à enregistrer ou dans une
        // prise (RecordBoard, « recording »), il n'est compté que là.
        if (filter === 'validated') return a.status === 'validated' && !a.on_platform && !this.recording?.has(a.id);
        if (filter === 'on_platform') return a.status === 'validated' && !!a.on_platform && !this.recording?.has(a.id);
        return a.status === filter;
    }

    visible() {
        const needle = (this.el.search?.value || '').trim().toLowerCase();
        // « zen lao » finds zen1lao1 (SearchMatch.js, base.html).
        const matches = typeof SearchMatch !== 'undefined' ? SearchMatch.compile(needle) : null;
        return this.additions.filter((a) => {
            if (this.scope && !this.scope(a)) return false;
            if (!this.matchesFilter(a)) return false;
            if (!needle) return true;
            const fields = [a.hanzi, a.pinyin, a.french, a.english, a.themes, a.source || '', a.observations || ''];
            return matches ? matches(fields.join(' ')) : fields.some((f) => f.toLowerCase().includes(needle));
        });
    }

    render() {
        const review = this.additions.filter((a) => a.status === 'review').length;
        document.querySelectorAll('[data-review-count]').forEach((el) => { el.textContent = review; el.hidden = !review; });
        const drafts = this.additions.filter((a) => a.status === 'draft' && !a.ai_pending).length;
        document.querySelectorAll('[data-draft-count]').forEach((el) => { el.textContent = drafts; el.hidden = !drafts; });
        this.el.filters?.querySelectorAll('[data-filter]').forEach((b) => {
            b.dataset.label ||= b.textContent.trim();
            const count = this.additions.filter((a) => (!this.scope || this.scope(a)) && this.matchesFilter(a, b.dataset.filter)).length;
            const badge = b.querySelector('[data-count]');
            if (badge) badge.textContent = count;   // a step of the journey: the number in its badge
            else b.textContent = `${b.dataset.label} (${count})`;
        });

        const items = this.visible();
        this.el.list.innerHTML = items.length
            ? items.map((a) => this.renderItem(a)).join('')
            : `<li class="py-3 text-sm text-gray-500">${AdditionList.escapeHtml(this.empty)}</li>`;
    }

    /** One line for the clipboard: 船只 shon²zak⁵ — navires — ships — Thème. */
    static OCCURRENCES_API = '/api/ajouts/occurrences';
    static SEARCH_URL = '/search/';
    static _occurrences = new Map();     // hanzi -> Promise of the answer

    /** The expressions holding a word, fetched once per word. */
    static fetchOccurrences(hanzi) {
        const key = String(hanzi || '').replace(/\s+/g, '');
        if (!AdditionList._occurrences.has(key)) {
            AdditionList._occurrences.set(key, AdditionList.request(`${AdditionList.OCCURRENCES_API}?hanzi=${encodeURIComponent(key)}`)
                .catch((err) => { AdditionList._occurrences.delete(key); throw err; }));
        }
        return AdditionList._occurrences.get(key);
    }

    /** « 🔗 Dans 3 expressions » into `el` (the word `hanzi`): the lexicon's
     *  (link: the Expressions tab, filtered on the word) and the additions'
     *  (link: each one in the Saisie). Empty for no word; « aucune ». */
    static async showOccurrences(el, hanzi) {
        if (!el) return;
        const word = String(hanzi || '').replace(/\s+/g, '');
        el.dataset.occurrencesFor = word;
        if (!word || !/\p{Script=Han}/u.test(word)) { el.innerHTML = ''; return; }
        el.innerHTML = '<div class="occ"><span class="occ-head">🔗 Occurrences…</span></div>';
        let data;
        try {
            data = await AdditionList.fetchOccurrences(word);
        } catch (err) {
            if (el.dataset.occurrencesFor === word) el.innerHTML = '';
            return;
        }
        if (el.dataset.occurrencesFor !== word) return;      // another word meanwhile
        const esc = AdditionList.escapeHtml;
        const labels = AdditionList.statusLabels();
        const n = data.lexicon.count + data.additions.count;
        if (!n) {
            el.innerHTML = `<div class="occ is-none"><span class="occ-head">🔗 Dans aucune expression</span></div>`;
            return;
        }
        // The word marked in each expression (where it stands as a word).
        const mark = (text) => esc(text).replace(new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), (m) => `<mark>${m}</mark>`);
        const search = `${AdditionList.SEARCH_URL}?q=${encodeURIComponent(word)}#expressions`;
        const lexicon = data.lexicon.items.map((e) => `<li><a href="${esc(search)}" target="_blank" rel="noopener">
              <span class="hanzi">${mark(e.hanzi)}</span></a>${e.rendering ? ` <span class="occ-py">${esc(AdditionList.superscriptTones(e.rendering.split(' ').filter((w) => !/\p{Script=Han}/u.test(w)).join(' ')))}</span>` : ''}
              <span class="occ-fr">${esc(e.french)}</span></li>`).join('');
        const additions = data.additions.items.map((a) => `<li><a href="/saisie/?modifier=${a.id}" target="_blank" rel="noopener">
              <span class="hanzi">${mark(AdditionList.platformHanzi(a.hanzi))}</span></a>
              <span class="vt-status vt-status-${esc(a.status)}">${esc(labels[a.status] || a.status)}</span>
              <span class="occ-fr">${esc(a.french)}</span></li>`).join('');
        const more = (shown, count) => (count > shown ? `<li class="occ-more">… et ${count - shown} autre${count - shown > 1 ? 's' : ''}</li>` : '');
        el.innerHTML = `<details class="occ" ${n <= 3 ? 'open' : ''}>
            <summary class="occ-head">🔗 Dans ${n} expression${n > 1 ? 's' : ''}
              ${data.lexicon.count ? `<span class="occ-n">${data.lexicon.count} du lexique</span>` : ''}
              ${data.additions.count ? `<span class="occ-n is-add">${data.additions.count} ajout${data.additions.count > 1 ? 's' : ''}</span>` : ''}</summary>
            ${data.lexicon.count ? `<p class="occ-sub">Lexique — <a href="${esc(search)}" target="_blank" rel="noopener">voir dans Expressions →</a></p>
              <ul>${lexicon}${more(data.lexicon.items.length, data.lexicon.count)}</ul>` : ''}
            ${data.additions.count ? `<p class="occ-sub">Ajouts</p><ul>${additions}${more(data.additions.items.length, data.additions.count)}</ul>` : ''}
          </details>`;
    }

    /** « (emprunt anglais) » after the hakka, or ''. */
    static typeTag(e) {
        return e?.word_type ? ` <small class="vt-wtype" title="Type de mot">(${AdditionList.escapeHtml(e.word_type)})</small>` : '';
    }

    static clipboardText(a) {
        // The platform line first (pinyin then characters, as e-reo's « target »),
        // the word's type after it: « ok3 OK (emprunt anglais) » (text_to_words.split_word_type).
        const target = [AdditionList.platformPinyin(a.pinyin), AdditionList.platformHanzi(a.hanzi), a.word_type ? `(${a.word_type})` : '']
            .filter(Boolean).join(' ');
        return [target, a.french, a.english, a.themes]
            .map((x) => (x || '').trim()).filter(Boolean).join(' — ');
    }

    /** Copies `text`; the button says « ✓ » for a moment. */
    static async copy(text, button) {
        let ok = false;
        try {
            await navigator.clipboard.writeText(text);
            ok = true;
        } catch (e) {
            const area = document.createElement('textarea');
            area.value = text;
            area.setAttribute('readonly', '');
            area.style.position = 'fixed';
            area.style.opacity = '0';
            document.body.appendChild(area);
            area.select();
            try { ok = document.execCommand('copy'); } catch (e2) { ok = false; }
            area.remove();
        }
        if (button) {
            const label = button.dataset.label || button.innerHTML;
            button.dataset.label = label;
            button.innerHTML = ok ? '✓ Copié' : '✕';
            setTimeout(() => { button.innerHTML = button.dataset.label; }, 1200);
        }
        return ok;
    }

    /** Member of « Validateurs » (permissions.is_validator): may validate,
     *  reject, or take an addition out of those statuses. The server checks too. */
    /** ✎ from Suivi: the rows of the table (in its order) and the way
     *  back, for the Saisie's « Retour au tableau / ‹ Précédent / Suivant › ». */
    static REVIEW_KEY = 'hakka-review-nav';

    static rememberReview(ids, back, label) {
        try { sessionStorage.setItem(AdditionList.REVIEW_KEY, JSON.stringify({ ids, back, label })); } catch (e) { /* private mode */ }
    }

    /** « Demander à l'IA »: its answer and, when it made one, its new version
     *  of the entry with « Utiliser » (`attr` on that button). */
    static askedHtml(data, attr) {
        const esc = AdditionList.escapeHtml;
        const p = data.proposal;
        return `<p class="ai-ask-answer">🤖 ${esc(data.answer || '')}</p>${p ? `<div class="ai-ask-proposal">
              <div><span class="hanzi">${esc(AdditionList.platformHanzi(p.hanzi))}</span> <span>${esc(AdditionList.platformPinyin(p.pinyin))}</span></div>
              <div>${esc(p.french)}${p.english ? ` <i lang="en">· ${esc(p.english)}</i>` : ''}</div>
              ${p.notes?.length ? `<ul class="ai-ask-notes">${p.notes.map((n) => `<li>⚠ ${esc(n)}</li>`).join('')}</ul>` : ''}
              <button type="button" class="saisie-btn saisie-btn-validate" ${attr}>Utiliser</button></div>` : ''}`;
    }

    static canValidate() {
        return typeof document !== 'undefined' && document.body?.dataset?.canValidate === '1';
    }

    renderItem(a) {
        const esc = AdditionList.escapeHtml;
        const button = (action, label, status = '', variant = 'neutral', off = '') =>
            `<button type="button" data-action="${action}" data-status="${status}" `
            + `class="saisie-btn saisie-btn-${variant}"${off ? ` disabled title="${esc(off)}"` : ''}>${label}</button>`;
        // An incomplete addition stays a draft (additions.incomplete_refused).
        const missing = AdditionList.missing(a);
        const incomplete = missing.length ? `Incomplet : ${missing.join(', ')} — à compléter avant de proposer` : '';
        // The step forward first and coloured; the others plain.
        const actions = [];
        if (a.status === 'draft') actions.push(button('status', '↑ Proposer', 'review', 'review', incomplete));
        const decider = AdditionList.canValidate();
        if (a.status === 'review' && decider) {
            actions.push(button('status', '✓ Valider', 'validated', 'validate'));
            actions.push(button('status', '✕ Rejeter', 'rejected', 'reject'));
        }
        actions.push(button('edit', '✎ Modifier'));
        if (a.status !== 'draft' && (decider || !['validated', 'rejected'].includes(a.status))) {
            actions.push(button('status', '↺ Repasser en brouillon', 'draft'));
        }
        if (['draft', 'rejected'].includes(a.status)) actions.push(button('delete', 'Supprimer', '', 'delete'));

        const date = new Date(a.updated_at).toLocaleDateString('fr-FR');
        const who = a.updated_by && a.updated_by !== a.created_by ? `${a.created_by}, modifié par ${a.updated_by}` : a.created_by;
        return `<li data-id="${a.id}" class="py-3 flex flex-col gap-2">
            <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span class="hanzi text-lg text-gray-900">${esc(AdditionList.platformHanzi(a.hanzi))}${AdditionList.typeTag(a)}</span>
                <span class="text-sm font-semibold text-gray-700">${esc(AdditionList.platformPinyin(a.pinyin))}</span>
                <span class="text-sm text-gray-900">${esc(a.french)}</span>
                ${a.english ? `<span class="text-sm text-gray-500 italic" lang="en">${esc(a.english)}</span>` : ''}
            </div>
            <div class="flex flex-wrap items-center gap-2 text-xs text-gray-500">
                <span class="px-2 py-0.5 rounded-full bg-gray-100 text-gray-700">${a.kind === 'word' ? 'Mot' : 'Expression'}</span>
                <span class="vt-status vt-status-${esc(a.status)}">${esc(this.statusLabels[a.status] || a.status)}</span>
                ${a.themes ? `<span>${esc(a.themes)}</span>` : ''}
                <span>${esc(who)} · ${date}</span>
                ${a.observations ? `<span class="w-full text-gray-600">${esc(a.observations)}</span>` : ''}
            </div>
            <div class="saisie-actions flex flex-wrap gap-2">${actions.join('')}</div>
        </li>`;
    }

    async handleAction(action, id, status, button = null) {
        const addition = this.additions.find((a) => a.id === id);
        if (!addition) return;
        if (action === 'edit') return this.onEdit(addition);
        if (action === 'delete' && !confirm(`Supprimer « ${addition.hanzi} » (${addition.french}) ?`)) return;
        if (action === 'status' && status === 'validated' && !AdditionList.confirmReadings([addition])) return;
        const row = button?.closest('[data-id]');
        row?.classList.add('is-busy');
        const group = row ? [...row.querySelectorAll('button')] : [];
        await AdditionList.whileBusy(button, AdditionList.BUSY_LABELS[action === 'delete' ? 'delete' : status] || '…', async () => {
            try {
                if (action === 'status') {
                    this.upsert((await AdditionList.request(`${AdditionList.API}${id}`, { status })).addition);
                    this.flash([id]);
                } else if (action === 'delete') {
                    await AdditionList.request(`${AdditionList.API}${id}/supprimer`, {});
                    this.additions = this.additions.filter((a) => a.id !== id);
                    this.onRemove(id);
                    this.render();
                }
            } catch (err) {
                alert(`Échec : ${err.message}`);
            }
        }, group);
        if (row?.isConnected) row.classList.remove('is-busy');
    }
}

/* =========================================================================
   The "Validation" page: the additions as a table (made for an iPad in
   landscape), rows ticked then validated / rejected / sent back together
   (one request: /api/ajouts/lot). "Modifier" goes back to the Saisie form
   with that addition loaded.
   The AI assistant's remarks (assistant.py) show under each row: an editor
   applies a correction, dismisses a remark, or mutes the AI on an item.
   ========================================================================= */
class ValidationTable extends AdditionList {
    static COMMENTS_API = '/api/commentaires';
    static BULK = {
        validated: { busy: 'Validation…', done: (n) => `${n} ajout${n > 1 ? 's' : ''} validé${n > 1 ? 's' : ''}.` },
        rejected: { busy: 'Rejet…', done: (n) => `${n} ajout${n > 1 ? 's' : ''} rejeté${n > 1 ? 's' : ''}.` },
        review: { busy: 'Proposition…', done: (n) => `${n} ajout${n > 1 ? 's' : ''} proposé${n > 1 ? 's' : ''} à la validation.` },
        draft: { busy: 'Retour en brouillon…', done: (n) => `${n} ajout${n > 1 ? 's' : ''} renvoyé${n > 1 ? 's' : ''} en brouillon.` },
        delete: { busy: 'Suppression…', done: (n) => `${n} ajout${n > 1 ? 's' : ''} supprimé${n > 1 ? 's' : ''}.` },
        'toggle-kind': { busy: 'Bascule…', done: (n) => `${n} ajout${n > 1 ? 's' : ''} basculé${n > 1 ? 's' : ''} : ${n > 1 ? 'ils sont' : 'il est'} dans l’autre onglet (Mots / Expressions).` },
    };
    static MAX_AI_REVIEW = 12;
    static PAGE = 100;
    // Filters beyond the status, and what rows can be grouped by.
    static FACETS = [
        ['origin', 'Origine'], ['author', 'Auteur'], ['theme', 'Thème'], ['dup', 'Doublons'], ['visa', 'Visas'], ['audio', 'Audio'],
    ];
    static AUDIO_LABELS = { audio: '🔊 Audio', homophone: '🔊 Homophone', none: '⚠ Sans audio', ereo: '☁ Sur e-reo', unknown: '…' };

    /** L'audio d'un ajout validé, d'après « À enregistrer » (RecordBoard, /api/parcours) :
     *  {state: 'audio' | 'homophone' | 'none' | 'ereo' | 'unknown', it} ; null s'il n'est pas validé. */
    static audioOf(a) {
        if (a.status !== 'validated') return null;
        const rec = typeof window !== 'undefined' ? window.parcoursRec : null;
        if (!rec?.loadedOnce) return { state: 'unknown', it: null };
        const it = rec.items.find((x) => x.addition === a.id) || null;
        if (!it) return { state: a.on_platform ? 'ereo' : rec.editor ? 'none' : 'unknown', it: null };
        if (it.rec?.audio) return { state: 'audio', it };
        if (it.homophone) return { state: 'homophone', it };
        if (it.step === 'ereo') return { state: 'ereo', it };
        return { state: 'none', it };
    }

    /** Le badge audio d'un ajout validé : le fichier, sa durée, qui l'a enregistré, ▶ ; ou ⚠ pas d'audio. */
    static audioBadge(a, big = false) {
        const x = ValidationTable.audioOf(a);
        if (!x) return '';
        const esc = AdditionList.escapeHtml;
        const it = x.it;
        const file = it ? `<code>${AdditionList.syllableBreaks(esc(it.filename))}</code>` : '';
        const cls = `vt-audio vt-audio-${x.state}${big ? ' vt-audio-big' : ''}`;
        if (x.state === 'audio') {
            const kept = (it.rec.versions || []).find((v) => v.retained) || {};
            const secs = it.rec.seconds ? `${String(Math.round(it.rec.seconds * 10) / 10).replace('.', ',')} s` : '';
            const meta = [secs, kept.by ? esc(kept.by) : ''].filter(Boolean).map((t) => `<span>${t}</span>`).join(' ');
            return `<span class="${cls}" title="Le fichier audio est sur le serveur : il partira dans le zip pour e-reo"><span class="vt-audio-ico">🔊</span> ${file}${meta ? ` <span class="vt-audio-meta">${meta}</span>` : ''}
                <button type="button" class="vt-audio-play" data-audio-play="${esc(it.key)}" aria-label="Écouter ${esc(it.filename)}">▶</button></span>`;
        }
        if (x.state === 'homophone') {
            return `<span class="${cls}" title="Pas d'enregistrement propre : l'audio du mot de la plateforme qui se lit pareil part dans le zip"><span>🔊 Homophone : ${esc(it.homophone)}</span> ${file}</span>`;
        }
        if (x.state === 'ereo') return `<span class="${cls}">☁ Sur e-reo</span>`;
        if (x.state === 'none') return `<span class="${cls}" title="Aucun fichier audio pour cet ajout validé : à enregistrer avant le zip">⚠ Pas d’audio ${file}</span>`;
        return `<span class="${cls}" title="Audio en cours de lecture…">🔊 …</span>`;
    }
    static SORTS = [['ok', '👍 d’abord'], ['ko', '👎 d’abord']];

    /** Les visas d'un ajout (visas.js) : {ok, ko}, ou null tant qu'ils ne sont pas lus. */
    static visaCounts(a) {
        return typeof Visas !== 'undefined' ? Visas.counts('addition', a.id) : null;
    }

    static visaLabel(n) {
        if (!n) return '…';
        if (n.ok && n.ko) return '👍👎 Partagés';
        return n.ok ? '👍 Favorables' : n.ko ? '👎 Défavorables' : 'Sans visa';
    }

    /** Déjà vu et approuvé (« Masquer les 👍 ») : un 👍 au moins, aucun 👎. */
    /** « Masquer les 👍 » : commun au tableau, à « À enregistrer » et à tous les diaporamas. */
    setHideApproved(on) {
        this.hideApproved = !!on;
        if (this.hideApproved && this.facets.visa === '👍 Favorables') this.facets.visa = '';   // l'un exclut l'autre
        this.limit = ValidationTable.PAGE;
        this.render();
        if (typeof document !== 'undefined') document.dispatchEvent(new CustomEvent('hide-approved-change', { detail: { on: this.hideApproved } }));
    }

    static approved(n) {
        return !!n && n.ok > 0 && n.ko === 0;
    }

    /** Rangés par visas : 'ok' = les plus favorables d'abord, 'ko' = les plus
     *  défavorables. À écart égal, ceux qui ont le plus de ces visas (un avis
     *  partagé passe avant « sans visa »), puis l'ordre habituel. */
    static sortByVisas(additions, by, countsOf = ValidationTable.visaCounts) {
        const other = by === 'ok' ? 'ko' : 'ok';
        return additions.map((a) => ({ a, n: countsOf(a) || { ok: 0, ko: 0 } }))
            .sort((x, y) => (y.n[by] - y.n[other]) - (x.n[by] - x.n[other]) || y.n[by] - x.n[by])
            .map(({ a }) => a);
    }

    /** The values of `facet` for an addition (several for the themes). */
    static facetValues(a, facet) {
        if (facet === 'origin') return [a.by_ai ? '🤖 IA' : a.source ? a.source : 'Saisie'];
        if (facet === 'author') return [a.created_by || '—'];
        if (facet === 'kind') return [a.kind === 'word' ? 'Mot' : 'Expression'];
        // Possible duplicates (addition_duplicates.js).
        if (facet === 'dup') return [typeof Duplicates !== 'undefined' ? Duplicates.label(a.id) : '…'];
        if (facet === 'visa') return [ValidationTable.visaLabel(ValidationTable.visaCounts(a))];
        if (facet === 'audio') { const x = ValidationTable.audioOf(a); return [x ? ValidationTable.AUDIO_LABELS[x.state] : '— (non validé)']; }
        const themes = (a.themes || '').split(',').map((t) => t.trim()).filter(Boolean);
        return themes.length ? themes : ['Sans thème'];
    }

    /** options: AdditionList's, plus `all` (the header checkbox), `bar`
     *  (the bulk buttons, [data-bulk]), `count` and `status` elements,
     *  `facets` (the filter / group bar) and `more` (« Afficher plus »). */
    constructor(options) {
        super(options);
        Object.assign(this.el, { all: options.all, bar: options.bar, count: options.count, status: options.status,
            facets: options.facets, more: options.more });
        this.facets = {};            // facet -> chosen value ('' = all)
        this.kindTab = 'word';       // words and expressions: two tabs
        this.el.kinds = document.getElementById('vt-kinds');
        this.el.kinds?.addEventListener('click', (event) => {
            const b = event.target.closest('[data-kind-tab]');
            if (!b) return;
            this.kindTab = b.dataset.kindTab;
            this.limit = ValidationTable.PAGE;
            this.render();
        });
        // Opened from the import page: ?origine=<source> shows that import.
        const origin = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('origine') : null;
        if (origin) this.facets.origin = origin;
        this.groupBy = '';
        this.sortBy = '';            // '' = l'ordre habituel, 'ok' / 'ko' = par visas
        this.hideApproved = false;   // « Masquer les 👍 » : ne pas les revoir (tableau et diaporamas)
        this.limit = ValidationTable.PAGE;
        // Phones: the settings start folded; the summary says what is active.
        const settings = document.getElementById('vt-settings');
        if (settings && window.matchMedia?.('(max-width: 640px)').matches) settings.open = false;
        this.el.facets?.addEventListener('change', (event) => {
            const select = event.target.closest('select');
            if (!select) return;
            if (select.dataset.facet) this.facets[select.dataset.facet] = select.value;
            if (this.facets.visa === '👍 Favorables') this.hideApproved = false;
            if (select.dataset.groupBy !== undefined) this.groupBy = select.value;
            if (select.dataset.sortBy !== undefined) this.sortBy = select.value;
            this.limit = ValidationTable.PAGE;
            this.render();
        });
        this.el.facets?.addEventListener('click', (event) => {
            if (event.target.closest('[data-source-rename]')) { this.renameSource(); return; }
            if (event.target.closest('[data-hide-approved]')) { this.setHideApproved(!this.hideApproved); return; }
            if (!event.target.closest('[data-facets-reset]')) return;
            this.facets = {};
            this.groupBy = '';
            this.sortBy = '';
            this.setHideApproved(false);
        });
        this.el.more?.addEventListener('click', () => { this.limit += ValidationTable.PAGE; this.render(); });
        this.inlineEdit = !!options.inlineEdit;
        if (this.inlineEdit) {
            const open = (span) => this.editInPlace(span);
            this.el.list.addEventListener('click', (event) => {
                if (event.target.closest('input')) return;
                const s = event.target.closest('[data-edit]');
                if (s) open(s);
            });
            this.el.list.addEventListener('keydown', (event) => {
                if (event.target.closest('input')) return;   // typing in an open field
                const s = event.target.closest('span[data-edit]');
                if (s && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); open(s); }
            });
        }
        // « Copier la sélection » (table_copy.js): each addition as its platform line.
        const table = this.el.list.closest('table');
        if (table) {
            table.copyLine = (tr) => {
                const a = this.additions.find((x) => x.id === Number(tr.dataset.id));
                return a ? AdditionList.clipboardText(a) : null;
            };
        }
        this.el.list.addEventListener('click', (event) => {
            const up = event.target.closest('[data-propose]');
            if (up) { this.propose(Number(up.dataset.propose), up); return; }
            const btn = event.target.closest('[data-copy]');
            if (!btn) return;
            const a = this.additions.find((x) => x.id === Number(btn.dataset.copy));
            if (a) AdditionList.copy(AdditionList.clipboardText(a), btn);
        });
        this.el.list.addEventListener('change', (event) => {
            const box = event.target.closest('[data-group]');
            if (!box) return;
            const key = box.dataset.group;
            this.visible().filter((a) => ValidationTable.facetValues(a, this.groupBy).includes(key))
                .forEach((a) => (box.checked ? this.selected.add(a.id) : this.selected.delete(a.id)));
            this.render();
        });
        this.selected = new Set();
        this.asked = new Map();      // « Demander à l'IA »: addition id -> its answer
        this.el.list.addEventListener('submit', (event) => {
            const form = event.target.closest('[data-ask-form]');
            if (!form) return;
            event.preventDefault();
            this.askAbout(Number(form.dataset.askForm), form);
        });
        this.el.list.addEventListener('click', (event) => {
            const use = event.target.closest('[data-ask-use]');
            if (use) this.useAsked(Number(use.dataset.askUse), use);
        });
        this.comments = [];          // remarks on additions (open + recently resolved)
        this.muted = new Set();      // addition ids the AI must leave alone
        this.expanded = new Set();   // rows showing their remarks

        this.el.list.addEventListener('change', (event) => {
            const box = event.target.closest('[data-select]');
            if (box) this.toggle(Number(box.dataset.select), box.checked);
        });
        // A tap anywhere on the row ticks it (not on its buttons).
        this.el.list.addEventListener('click', (event) => {
            const remark = event.target.closest('[data-remark]');
            if (remark) return this.onRemarkAction(remark);
            if (event.target.closest('button, a, input, label, textarea, .vt-detail, [data-edit]')) return;
            const row = event.target.closest('tr[data-id]');
            if (row) this.toggle(Number(row.dataset.id), !this.selected.has(Number(row.dataset.id)));
        });
        this.el.list.addEventListener('submit', (event) => {
            const form = event.target.closest('[data-comment-form]');
            if (!form) return;
            event.preventDefault();
            this.addHumanComment(Number(form.dataset.commentForm), form);
        });
        this.el.all.addEventListener('change', () => {
            const ids = this.visible().map((a) => a.id);
            if (this.el.all.checked) ids.forEach((id) => this.selected.add(id));
            else ids.forEach((id) => this.selected.delete(id));
            this.render();
        });
        this.el.bar.addEventListener('click', (event) => {
            const btn = event.target.closest('[data-bulk]');
            if (btn) this.bulk(btn.dataset.bulk, btn);
        });
    }

    async load() {
        await super.load();
        await this.loadComments();
    }

    async loadComments() {
        try {
            const data = await AdditionList.request(`${ValidationTable.COMMENTS_API}?scope=additions`);
            this.comments = data.comments;
            this.muted = new Set(data.muted.map((m) => m.target_id));
            this.aiEnabled = data.ai_enabled;
            document.querySelectorAll('[data-needs-ai]').forEach((el) => { el.hidden = !data.ai_enabled; });
        } catch (err) {
            this.setStatus(`Remarques de l'IA indisponibles : ${err.message}`, true);
        }
        this.render();
    }

    openRemarks(id) {
        return this.comments.filter((c) => c.target_id === id && ['open', 'todo'].includes(c.status));
    }

    toggle(id, on) {
        if (on) this.selected.add(id);
        else this.selected.delete(id);
        const row = this.el.list.querySelector(`tr[data-id="${id}"]`);
        row?.classList.toggle('is-selected', on);
        const box = row?.querySelector('[data-select]');
        if (box) box.checked = on;
        this.renderBar();
    }

    /** Brouillons: a field turned into an input; Enter (or leaving it) saves,
     *  Escape cancels. Characters and pinyin are edited as stored (a space
     *  between the words of an expression, tone digits). */
    editInPlace(span) {
        if (span.querySelector('input')) return;
        const id = Number(span.closest('tr[data-id]')?.dataset.id);
        const a = this.additions.find((x) => x.id === id);
        if (!a) return;
        const field = span.dataset.edit;
        // The characters and the reading are computed from the Saisie text: that is what is edited.
        if (field === 'hanzi' || field === 'pinyin') { this.editText(span, a); return; }
        const input = document.createElement('input');
        input.type = 'text';
        input.value = a[field] || '';
        input.className = `vt-edit-input${['hanzi', 'pinyin'].includes(field) ? ' is-hakka' : ''}`;
        input.setAttribute('aria-label', field);
        span.replaceChildren(input);
        input.focus();
        input.select();
        let done = false;
        const finish = async (save) => {
            if (done) return;
            done = true;
            const value = input.value.trim();
            if (!save || value === (a[field] || '')) { this.render(); return; }
            const payload = { [field]: value };
            // New characters or reading: the text typed in the Saisie no longer applies.
            if (field === 'hanzi' || field === 'pinyin') payload.input_text = '';
            try {
                const data = await AdditionList.request(`${AdditionList.API}${id}`, payload);
                this.upsert(data.addition);
                this.flash([id]);
                this.setStatus('');
            } catch (err) {
                this.setStatus(`Échec : ${err.message}`, true);
                this.render();
            }
        };
        input.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') { event.preventDefault(); finish(true); }
            if (event.key === 'Escape') { event.preventDefault(); finish(false); }
        });
        input.addEventListener('blur', () => finish(true));
    }

    /** The lexicon and the Saisie's reading of a text (SaisieEntry), loaded
     *  the first time a hakka is edited here: components/data.html
     *  (additions.lexicon_data) and the Saisie's scripts. */
    lexiconEntry() {
        if (this._entry) return this._entry;
        const root = document.getElementById('validation-page');
        const base = root?.dataset.js || '/static/hakkadbapp/js/';
        const load = (file) => new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = `${base}${file}`;
            s.onload = resolve;
            s.onerror = () => reject(new Error(`${file} introuvable`));
            document.head.append(s);
        });
        this._entry = (async () => {
            const r = await fetch(root?.dataset.lexiconUrl || '/api/lexique-donnees', { credentials: 'same-origin' });
            if (!r.ok) throw new Error(`lexique indisponible (${r.status})`);
            const box = document.createElement('div');
            box.hidden = true;
            box.innerHTML = await r.text();
            document.body.append(box);
            // In the Saisie's order: each needs the ones before it.
            for (const [name, file] of [['Word', 'Word.js'], ['Sentence', 'Sentence.js'], ['Dictionary', 'Dictionary.js'],
                ['Pronunciation', 'Pronunciation.js'], ['SyllableInputModel', 'CharacterInput.js'], ['SaisieEntry', 'Saisie.js']]) {
                // eslint-disable-next-line no-new-func
                if (!new Function(`return typeof ${name} !== 'undefined'`)()) await load(file);
            }
            // eslint-disable-next-line no-new-func
            const Entry = new Function('return SaisieEntry')();
            // eslint-disable-next-line no-new-func
            const Dict = new Function('return Dictionary')();
            return new Entry(new Dict({ containerId: '#pron-list', itemSelector: 'li' }));
        })();
        this._entry.catch(() => { this._entry = null; });
        return this._entry;
    }

    /** The hakka of a draft edited as in the Saisie: its text (characters
     *  with their pinned readings, «text», :sense), the characters and the
     *  reading recomputed as it is typed; Enter saves all three. */
    async editText(span, a) {
        const esc = AdditionList.escapeHtml;
        const cell = span.closest('td');
        const box = document.createElement('div');
        box.className = 'vt-text-edit';
        box.innerHTML = '<span class="vt-sub">Chargement du lexique…</span>';
        span.replaceWith(box);
        let entry;
        try {
            entry = await this.lexiconEntry();
        } catch (err) {
            this.setStatus(`Échec : ${err.message}`, true);
            this.render();
            return;
        }
        const text = a.input_text || SaisieEntry.textFromStored(a.hanzi, a.pinyin, a.kind, entry.dico);
        box.innerHTML = `<label class="vt-sub" for="vt-text-${a.id}">Texte de saisie</label>
            <input id="vt-text-${a.id}" type="text" class="vt-edit-input is-hakka" value="${esc(text)}" autocapitalize="off" spellcheck="false">
            <div class="vt-text-out" aria-live="polite"></div>
            <div class="vt-sub">Entrée enregistre, Échap annule · <a class="underline" href="${esc(this.saisieUrl || '')}?modifier=${a.id}">ouvrir dans la Saisie</a> (suggestions de caractères)</div>`;
        const input = box.querySelector('input');
        const out = box.querySelector('.vt-text-out');
        const show = () => {
            entry.setText(input.value, a.kind);
            const v = entry.values();
            const problem = entry.problem();
            out.innerHTML = `<span class="hanzi">${esc(AdditionList.platformHanzi(v.hanzi)) || '—'}</span>
                <span>${esc(AdditionList.platformPinyin(v.pinyin)) || '—'}</span>
                ${problem ? `<div class="vt-text-problem">⚠ ${esc(problem)}</div>` : ''}`;
            return { v, problem };
        };
        show();
        input.addEventListener('input', show);
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
        let done = false;
        const finish = async (save) => {
            if (done) return;
            const { v, problem } = show();
            const unchanged = input.value.trim() === text.trim();
            if (save && !unchanged && problem) {
                // Not saved while something is missing: the field stays open.
                input.focus();
                return;
            }
            done = true;
            if (!save || unchanged) { this.render(); return; }
            try {
                const data = await AdditionList.request(`${AdditionList.API}${a.id}`,
                    { input_text: input.value.trim(), hanzi: v.hanzi, pinyin: v.pinyin });
                this.upsert(data.addition);
                this.flash([a.id]);
                this.setStatus('');
            } catch (err) {
                this.setStatus(`Échec : ${err.message}`, true);
                this.render();
            }
        };
        input.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') { event.preventDefault(); finish(true); }
            if (event.key === 'Escape') { event.preventDefault(); finish(false); }
        });
        // Leaving the field: saved when complete, else left as it was.
        input.addEventListener('blur', () => setTimeout(() => {
            if (done || box.contains(document.activeElement)) return;
            const { problem } = show();
            finish(!problem);
        }, 150));
        cell?.classList.add('is-editing-text');
    }

    /** The status filter and the search (AdditionList), without the facets. */
    unfaceted() {
        return super.visible();
    }

    /** The status, the search and the facets -- both kinds. */
    faceted() {
        const chosen = Object.entries(this.facets || {}).filter(([, v]) => v);
        return this.unfaceted().filter((a) => chosen.every(([f, v]) => ValidationTable.facetValues(a, f).includes(v))
            && !(this.hideApproved && ValidationTable.approved(ValidationTable.visaCounts(a))));
    }

    visible() {
        const all = this.faceted();
        const shown = this.el.kinds ? all.filter((a) => a.kind === this.kindTab) : all;
        return this.sortBy ? ValidationTable.sortByVisas(shown, this.sortBy) : shown;
    }

    /** The source chosen in the « Origine » filter, when it is a real one. */
    renamableSource() {
        const chosen = this.facets?.origin;
        return chosen && this.additions.some((a) => a.source === chosen) ? chosen : '';
    }

    /** Renames the chosen source everywhere (every status, every author). */
    async renameSource() {
        const old = this.renamableSource();
        if (!old) return;
        const name = prompt(`Nouveau nom de la source « ${old} » :`, old);
        if (name === null || !name.trim() || name.trim() === old) return;
        try {
            const data = await AdditionList.request(`${AdditionList.API}source`, { old, new: name });
            const byId = new Map(data.additions.map((a) => [a.id, a]));
            this.additions = this.additions.map((a) => byId.get(a.id) || a);
            this.facets.origin = data.additions[0]?.source || '';
            this.render();
            const n = data.additions.length;
            this.setStatus(`✓ « ${old} » renommée « ${this.facets.origin} » (${n} ajout${n > 1 ? 's' : ''}).`);
        } catch (err) {
            this.setStatus(`Échec : ${err.message}`, true);
        }
    }

    /** Filter selects with counts (within the status and the search), and « Grouper par ». */
    renderFacets() {
        if (!this.el.facets) return;
        const esc = AdditionList.escapeHtml;
        const base = this.unfaceted();
        const selects = ValidationTable.FACETS.map(([facet, label]) => {
            const counts = new Map();
            base.forEach((a) => ValidationTable.facetValues(a, facet).forEach((v) => counts.set(v, (counts.get(v) || 0) + 1)));
            const current = this.facets[facet] || '';
            if (current && !counts.has(current)) counts.set(current, 0);
            const options = [...counts].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0], 'fr'))
                .map(([v, n]) => `<option value="${esc(v)}" ${v === current ? 'selected' : ''}>${esc(v)} (${n})</option>`).join('');
            return `<label class="${current ? 'is-on' : ''}"><span>${label}</span><select data-facet="${facet}">
                <option value="">Tous</option>${options}</select></label>`;
        }).join('');
        const group = `<label class="${this.groupBy ? 'is-on' : ''}"><span>Grouper</span><select data-group-by>
            <option value="">—</option>${ValidationTable.FACETS.map(([f, l]) => `<option value="${f}" ${f === this.groupBy ? 'selected' : ''}>${l}</option>`).join('')}
            </select></label>`;
        const sort = `<label class="${this.sortBy ? 'is-on' : ''}" title="Ranger selon les visas des membres"><span>Trier</span><select data-sort-by>
            <option value="">—</option>${ValidationTable.SORTS.map(([s, l]) => `<option value="${s}" ${s === this.sortBy ? 'selected' : ''}>${l}</option>`).join('')}
            </select></label>`;
        const approved = base.filter((a) => ValidationTable.approved(ValidationTable.visaCounts(a))).length;
        const hide = approved || this.hideApproved ? `<button type="button" class="vt-facets-hide" data-hide-approved aria-pressed="${this.hideApproved}"
            title="Ne pas revoir les ajouts qui ont un visa favorable et aucun défavorable (tableau et diaporamas)">${this.hideApproved ? '👍 masqués' : 'Masquer les 👍'} (${approved})</button>` : '';
        const active = Object.values(this.facets).some(Boolean) || this.groupBy || this.sortBy || this.hideApproved;
        const summary = document.getElementById('vt-settings-summary');
        if (summary) {
            const status = this.el.filters?.querySelector('[aria-pressed="true"]')?.dataset.label || '';
            summary.textContent = ` · ${[status, ...Object.values(this.facets).filter(Boolean), this.hideApproved ? '👍 masqués' : ''].filter(Boolean).join(' · ')}`;
        }
        this.el.facets.innerHTML = hide + selects + group + sort
            + (this.renamableSource() ? `<button type="button" class="vt-facets-rename" data-source-rename
                title="Renommer cette source sur tous les ajouts qui la portent">✎ Renommer « ${esc(this.renamableSource())} »</button>` : '')
            + (active ? '<button type="button" class="vt-facets-reset" data-facets-reset>✕ Effacer</button>' : '');
    }

    render() {
        // Only what is shown can stay ticked.
        const visible = this.visible();
        const shown = new Set(visible.map((a) => a.id));
        [...this.selected].forEach((id) => { if (!shown.has(id)) this.selected.delete(id); });
        super.render();   // status chips (counts)
        this.renderFacets();
        if (this.el.kinds) {
            const all = this.faceted();
            const counts = { word: all.filter((a) => a.kind === 'word').length, expression: all.filter((a) => a.kind === 'expression').length };
            this.el.kinds.innerHTML = AdditionList.kindTabs(this.kindTab, counts, 'data-kind-tab');
        }
        const esc = AdditionList.escapeHtml;
        if (!visible.length) {
            this.el.list.innerHTML = `<tr><td colspan="9" class="vt-empty">${esc(this.empty)}</td></tr>`;
        } else if (this.filter === 'validated' && !this.groupBy) {
            this.el.list.innerHTML = this.audioSummary(visible) + visible.slice(0, this.limit).map((a) => this.renderItem(a)).join('');
        } else if (!this.groupBy) {
            this.el.list.innerHTML = visible.slice(0, this.limit).map((a) => this.renderItem(a)).join('');
        } else {
            // One block per value (an addition with two themes shows in both).
            const groups = new Map();
            visible.forEach((a) => ValidationTable.facetValues(a, this.groupBy).forEach((v) => {
                if (!groups.has(v)) groups.set(v, []);
                groups.get(v).push(a);
            }));
            let budget = this.limit;
            this.el.list.innerHTML = [...groups].sort((x, y) => y[1].length - x[1].length || x[0].localeCompare(y[0], 'fr'))
                .map(([key, items]) => {
                    if (budget <= 0) return '';
                    const ticked = items.filter((a) => this.selected.has(a.id)).length;
                    const rows = items.slice(0, budget).map((a) => this.renderItem(a)).join('');
                    budget -= items.length;
                    return `<tr class="vt-group"><td class="vt-check"><input type="checkbox" data-group="${esc(key)}"
                        ${ticked && ticked === items.length ? 'checked' : ''} aria-label="Cocher le groupe ${esc(key)}"></td>
                        <td colspan="8"><b>${esc(key)}</b> <span class="vt-sub">${items.length} ajout${items.length > 1 ? 's' : ''}${ticked ? ` · ${ticked} coché${ticked > 1 ? 's' : ''}` : ''}</span></td></tr>${rows}`;
                }).join('');
            this.el.list.querySelectorAll('[data-group]').forEach((box) => {
                const items = groups.get(box.dataset.group) || [];
                const ticked = items.filter((a) => this.selected.has(a.id)).length;
                box.indeterminate = ticked > 0 && ticked < items.length;
            });
        }
        if (this.el.more) {
            const rest = visible.length - this.limit;
            this.el.more.hidden = rest <= 0;
            this.el.more.textContent = `Afficher plus (${Math.max(rest, 0)} restant${rest > 1 ? 's' : ''})`;
        }
        if (this.el.bar) this.renderBar();
    }

    renderBar() {
        const visible = this.visible();
        const n = this.selected.size;
        this.el.all.checked = n > 0 && n === visible.length;
        this.el.all.indeterminate = n > 0 && n < visible.length;
        this.el.all.disabled = !visible.length;
        this.el.count.textContent = n ? `${n} sélectionné${n > 1 ? 's' : ''}` : 'Cochez des lignes';
        const chosen = this.additions.filter((a) => this.selected.has(a.id));
        this.el.bar.querySelectorAll('[data-bulk]').forEach((b) => {
            if (b.getAttribute('aria-busy') === 'true') return;
            const action = b.dataset.bulk;
            // Each step of the journey shows its own actions.
            if (b.dataset.steps) {
                const shown = this.filter === 'all' || b.dataset.steps.split(' ').includes(this.filter);
                if (!shown) { b.hidden = true; return; }
                if (!b.hasAttribute('data-needs-ai') || this.aiEnabled) b.hidden = false;
            }
            // Nothing to do when every ticked row already has that status;
            // only drafts and rejected additions can be deleted.
            if (action === 'check-pinyin') {
                // Nothing ticked: the whole table (this step, tab and filters).
                b.disabled = !visible.length;
                b.textContent = n ? `🔤 Vérifier le pinyin (${n})` : `🔤 Vérifier tout le pinyin (${visible.length})`;
                return;
            }
            if (action === 'ai-review') {
                b.disabled = !n || n > ValidationTable.MAX_AI_REVIEW || chosen.every((a) => this.muted.has(a.id));
                b.title = n > ValidationTable.MAX_AI_REVIEW ? `Au plus ${ValidationTable.MAX_AI_REVIEW} lignes à la fois` : '';
                return;
            }
            const decider = AdditionList.canValidate();
            const decided = (s) => ['validated', 'rejected'].includes(s);
            if (decided(action)) b.hidden = !decider;
            // An incomplete addition can be neither proposed nor validated.
            const complete = ['validated', 'review'].includes(action);
            if (complete && chosen.some((a) => a.status !== action && AdditionList.missing(a).length)) {
                b.disabled = true;
                b.title = `Des lignes cochées sont incomplètes (⚠) : complétez-les avant de ${action === 'review' ? 'proposer' : 'valider'}.`;
                return;
            }
            if (complete) b.title = '';
            b.disabled = !n || (action === 'delete'
                ? chosen.some((a) => !['draft', 'rejected'].includes(a.status)) || (!decider && chosen.some((a) => decided(a.status)))
                // (an AI draft still to sort: « Garder » moves it to Brouillons)
                : chosen.every((a) => a.status === action && !(action === 'draft' && a.ai_pending)) || (!decider && (decided(action) || chosen.some((a) => decided(a.status)))));
        });
    }

    /** « Validés » : combien ont leur fichier audio (en tête de la liste). */
    audioSummary(list) {
        const n = { audio: 0, homophone: 0, none: 0, unknown: 0, ereo: 0 };
        list.forEach((a) => { const x = ValidationTable.audioOf(a); if (x) n[x.state] += 1; });
        if (n.unknown === list.length) return '<tr class="vt-audio-sum"><td colspan="9">🔊 Lecture des audios…</td></tr>';
        const parts = [`<b>${n.audio}</b> avec leur audio`];
        if (n.homophone) parts.push(`<b>${n.homophone}</b> couvert${n.homophone > 1 ? 's' : ''} par un homophone`);
        if (n.none) parts.push(`<b class="vt-audio-bad">⚠ ${n.none} sans audio</b>`);
        return `<tr class="vt-audio-sum ${n.none ? 'is-bad' : 'is-ok'}"><td colspan="9">🔊 ${list.length} validé${list.length > 1 ? 's' : ''} affiché${list.length > 1 ? 's' : ''} : ${parts.join(' · ')}${
            n.none ? '' : ' — tout est prêt pour le zip'}</td></tr>`;
    }

    renderItem(a) {
        const esc = AdditionList.escapeHtml;
        const on = this.selected.has(a.id);
        const date = new Date(a.updated_at).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
        const who = a.by_ai ? '<span class="vt-ai-badge">🤖 IA</span>'
            : esc(a.updated_by && a.updated_by !== a.created_by ? `${a.created_by} → ${a.updated_by}` : a.created_by);
        const remarks = this.openRemarks(a.id);
        const corrections = remarks.filter((c) => c.kind === 'correction').length;
        const muted = this.muted.has(a.id);
        const open = this.expanded.has(a.id);
        const iaLabel = remarks.length ? `💬 ${remarks.length}${corrections ? ` · ✎ ${corrections}` : ''}` : '💬';
        const row = `<tr data-id="${a.id}" class="${on ? 'is-selected' : ''}">
            <td class="vt-check"><input type="checkbox" data-select="${a.id}" ${on ? 'checked' : ''}
                aria-label="Sélectionner ${esc(a.hanzi)}"></td>
            ${this.withPhoneDuplicate(a, AdditionList.entryCells(a, { editable: this.inlineEdit && a.status === 'draft' }))}
            <td class="vt-meta vt-who">${who} <span class="vt-sub">${date}</span>${a.source ? `<div class="vt-src" title="Source : ${esc(a.source)}">📄 ${esc(a.source)}</div>` : ''}</td>
            <td class="vt-st"><span class="vt-status vt-status-${esc(a.status)}">${esc(this.statusLabels[a.status] || a.status)}</span>${
                a.exported_at && !a.on_platform ? `<span class="vt-exported" title="Parti dans un zip pour e-reo le ${esc(new Date(a.exported_at).toLocaleString('fr-FR'))} : il passera « Sur e-reo » quand un import de la plateforme le contiendra">📦 exporté, en attente d’import</span>` : ''}${AdditionList.incompleteBadge(a)}${
                a.status === 'validated' ? `<div>${ValidationTable.audioBadge(a)}</div>` : ''}${
                typeof Visas !== 'undefined' && Visas.ready() && a.status !== 'rejected' ? `<div>${Visas.html('addition', a.id, a.created_by)}</div>` : ''}${
                typeof Duplicates !== 'undefined' ? Duplicates.badge(a, this.dupOpen?.has(a.id)) : ''}${
                typeof VariantMention !== 'undefined' ? VariantMention.badge(a) : ''}</td>
            <td class="vt-ia"><button type="button" class="vt-ia-btn ${remarks.length ? 'has-remarks' : ''}" data-remark="expand"
                aria-expanded="${open}" aria-label="Remarques sur ${esc(a.hanzi)}">${iaLabel}${muted ? ' 🔕' : ''}</button></td>
            <td class="vt-actions">${this.proposeButton(a)}<button type="button" data-copy="${a.id}" class="saisie-btn saisie-btn-neutral"
                aria-label="Copier ${esc(a.hanzi)}" title="Copier dans le presse-papiers">📋</button><button type="button" data-action="edit" class="saisie-btn saisie-btn-neutral"
                aria-label="Modifier ${esc(a.hanzi)}" title="Modifier">✎</button></td>
        </tr>`;
        // The possible duplicates, under the row when its badge is open.
        const dups = this.dupOpen?.has(a.id) && typeof Duplicates !== 'undefined' && Duplicates.of(a.id)
            ? `<tr class="vt-dup-row"><td></td><td colspan="8">${Duplicates.list(a)}</td></tr>` : '';
        return (open ? row + this.renderDetail(a, remarks, muted) : row) + dups;
    }

    /** On a phone the status column is hidden, and with it the duplicate
     *  badge: a short one goes under the characters (first cell). */
    withPhoneDuplicate(a, cells) {
        const short = (typeof Duplicates !== 'undefined' ? Duplicates.badge(a, this.dupOpen?.has(a.id), true) : '')
            + (a.status === 'validated' ? ValidationTable.audioBadge(a) : '');
        return short ? cells.replace('</td>', `<div class="vt-phone-only">${short}</div></td>`) : cells;
    }

    /** The remarks under a row: corrections to apply, comments, mute, a comment of one's own. */
    renderDetail(a, remarks, muted) {
        const esc = AdditionList.escapeHtml;
        const list = remarks.map((c) => `<li class="vt-remark vt-remark-${c.kind}">
              <div class="vt-remark-head">${c.by_ai ? '🤖 IA' : esc(c.author)} ·
                ${c.kind === 'correction' ? `correction du ${esc(c.field_label)}` : c.has_proposal ? `commentaire · suggestion pour le ${esc(c.field_label)}` : 'commentaire'}</div>
              ${c.has_proposal ? `<div class="vt-diff"><del>${esc(c.current_value) || '<i>vide</i>'}</del>
                  <span aria-hidden="true">→</span> <ins>${esc(c.proposed_value)}</ins></div>` : ''}
              <div>${esc(c.text)}</div>
              <div class="vt-remark-actions">
                ${c.applicable ? AdditionList.applyButton(c, 'data-remark') : ''}
                <button type="button" class="saisie-btn saisie-btn-neutral" data-remark="dismiss" data-cid="${c.id}">Écarter</button>
              </div></li>`).join('');
        return `<tr class="vt-detail" data-detail="${a.id}"><td colspan="9">
            <div class="vt-detail-box">
              ${['french', 'english', 'themes'].some((f) => !String(a[f] || '').trim()) ? `<div class="vt-remark-actions"><button type="button" class="saisie-btn saisie-btn-ai" data-remark="complete"
                  title="Remplit les champs vides avec les propositions (l’IA relit d’abord si besoin)">✨ Compléter tout</button></div>` : ''}
              ${list ? `<ul class="vt-remarks">${list}</ul>` : '<p class="vt-sub">Aucune remarque en cours.</p>'}
              ${this.aiEnabled ? `<form class="vt-comment-form vt-ask-form" data-ask-form="${a.id}">
                <label class="sr-only" for="vt-ask-${a.id}">Demander à l'IA</label>
                <input id="vt-ask-${a.id}" type="text" maxlength="500" placeholder="Demander à l’IA… ex. complète la phrase pour la rendre illustrative">
                <button type="submit" class="saisie-btn saisie-btn-ai">💬 Demander</button>
              </form>
              <div class="ai-ask-result" data-ask-result="${a.id}">${this.asked?.has(a.id) ? AdditionList.askedHtml(this.asked.get(a.id), `data-ask-use="${a.id}"`) : ''}</div>` : ''}
              <form class="vt-comment-form" data-comment-form="${a.id}">
                <label class="sr-only" for="vt-comment-${a.id}">Votre commentaire</label>
                <input id="vt-comment-${a.id}" type="text" placeholder="Ajouter un commentaire…" maxlength="1000">
                <button type="submit" class="saisie-btn saisie-btn-neutral">Commenter</button>
              </form>
              <button type="button" class="src-open-btn" data-sources="${esc(a.hanzi.replace(/\s+/g, ''))}" data-reading="${esc(a.pinyin)}">🔎 Sources</button>
              ${AdditionList.quickLinks(a)}
              <button type="button" class="saisie-btn saisie-btn-neutral" data-remark="mute" data-muted="${muted}">
                ${muted ? '🔔 Réactiver l’IA sur cet ajout' : '🔕 Couper l’IA sur cet ajout'}</button>
            </div></td></tr>`;
    }

    async onRemarkAction(button) {
        const row = button.closest('[data-id], [data-detail]');
        const id = Number(row.dataset.id || row.dataset.detail);
        const action = button.dataset.remark;
        if (action === 'complete') return this.complete([id], button);
        if (action === 'expand') {
            if (this.expanded.has(id)) this.expanded.delete(id);
            else this.expanded.add(id);
            return this.render();
        }
        const labels = { apply: 'Application…', dismiss: '…', mute: '…' };
        await AdditionList.whileBusy(button, labels[action], async () => {
            try {
                if (action === 'mute') {
                    const muted = button.dataset.muted !== 'true';
                    await AdditionList.request('/api/ia/muet', { target_type: 'addition', target_id: id, muted });
                    if (muted) this.muted.add(id); else this.muted.delete(id);
                    this.setStatus(muted ? 'L’IA ne commentera plus cet ajout.' : 'L’IA peut de nouveau commenter cet ajout.');
                } else {
                    const data = await AdditionList.request(`${ValidationTable.COMMENTS_API}/${button.dataset.cid}`, { action });
                    this.comments = this.comments.map((c) => (c.id === data.comment.id ? data.comment : c));
                    if (data.addition) this.additions = this.additions.map((a) => (a.id === data.addition.id ? data.addition : a));
                    this.setStatus(action === 'apply' ? AdditionList.appliedMessage(data.comment) : 'Remarque écartée.');
                }
                this.render();
                this.flash([id]);
            } catch (err) {
                this.setStatus(`Échec : ${err.message}`, true);
            }
        });
    }

    async addHumanComment(id, form) {
        const input = form.querySelector('input');
        const text = input.value.trim();
        if (!text) return;
        await AdditionList.whileBusy(form.querySelector('button'), '…', async () => {
            try {
                const data = await AdditionList.request(ValidationTable.COMMENTS_API, { target_type: 'addition', target_id: id, text });
                this.comments.unshift(data.comment);
                this.render();
            } catch (err) {
                this.setStatus(`Échec : ${err.message}`, true);
            }
        });
    }

    setStatus(message, isError = false) {
        this.el.status.textContent = message;
        this.el.status.className = `text-sm ${isError ? 'text-red-700' : 'text-green-700'}`;
    }

    /** ↑ Proposer, sur la ligne d'un brouillon (et d'un rejeté pour un
     *  validateur : permissions.status_change_refused) ; grisé s'il est incomplet. */
    proposeButton(a) {
        if (!(a.status === 'draft' || (a.status === 'rejected' && AdditionList.canValidate()))) return '';
        const esc = AdditionList.escapeHtml;
        const missing = AdditionList.missing(a);
        const title = missing.length ? `Incomplet : ${missing.join(', ')} — à compléter avant de proposer` : 'Proposer à la validation';
        return `<button type="button" data-propose="${a.id}" class="saisie-btn saisie-btn-review vt-propose"${missing.length ? ' disabled' : ''}
                aria-label="Proposer ${esc(a.hanzi)} à la validation" title="${esc(title)}"><b aria-hidden="true">↑</b><small>Proposer</small></button>`;
    }

    async propose(id, button) {
        const a = this.additions.find((x) => x.id === id);
        if (!a) return;
        this.setStatus('');
        await AdditionList.whileBusy(button, '…', async () => {
            try {
                const data = await AdditionList.request(`${AdditionList.API}${id}`, { status: 'review' });
                this.additions = this.additions.map((x) => (x.id === id ? data.addition : x));
                this.render();
                this.flash([id]);
                this.setStatus(`✓ « ${a.hanzi} » proposé à la validation.`);
            } catch (err) {
                this.setStatus(`Échec : ${err.message}`, true);
            }
        });
        this.renderBar();
    }

    async bulk(action, button) {
        if (action === 'ai-review') return this.aiReview(button);
        if (action === 'complete') return this.complete([...this.selected], button);
        if (action === 'check-pinyin') {
            return this.checkPinyin(this.selected.size ? [...this.selected] : this.visible().map((a) => a.id), button);
        }
        const ids = [...this.selected];
        if (!ids.length) return;
        if (action === 'delete' && !confirm(`Supprimer ${ids.length} ajout${ids.length > 1 ? 's' : ''} ? C'est définitif.`)) return;
        if (action === 'validated' && !AdditionList.confirmReadings(this.additions.filter((a) => ids.includes(a.id)))) return;
        const labels = ValidationTable.BULK[action];
        const rows = ids.map((id) => this.el.list.querySelector(`tr[data-id="${id}"]`)).filter(Boolean);
        rows.forEach((r) => r.classList.add('is-busy'));
        this.setStatus('');
        await AdditionList.whileBusy(button, labels.busy, async () => {
            try {
                const payload = ['delete', 'toggle-kind'].includes(action) ? { ids, action } : { ids, status: action };
                const data = await AdditionList.request(`${AdditionList.API}lot`, payload);
                if (action === 'delete') {
                    const gone = new Set(data.deleted);
                    this.additions = this.additions.filter((a) => !gone.has(a.id));
                } else {
                    const byId = new Map(data.additions.map((a) => [a.id, a]));
                    this.additions = this.additions.map((a) => byId.get(a.id) || a);
                }
                this.selected.clear();
                this.render();
                if (action !== 'delete') this.flash(ids);
                this.setStatus(`✓ ${labels.done(ids.length)}`);
            } catch (err) {
                rows.forEach((r) => r.classList.remove('is-busy'));
                this.setStatus(`Échec : ${err.message}`, true);
            }
        }, [...this.el.bar.querySelectorAll('[data-bulk]')]);
        this.renderBar();
    }

    /** « Demander à l'IA » on one row: the answer shown under it. */
    async askAbout(id, form) {
        const a = this.additions.find((x) => x.id === id);
        const input = form.querySelector('input');
        const instruction = input.value.trim();
        if (!a || !instruction) { input.focus(); return; }
        await AdditionList.whileBusy(form.querySelector('button'), 'L’IA réfléchit…', async () => {
            try {
                const data = await AdditionList.request('/api/ia/demander', { instruction, entry: {
                    kind: a.kind, hanzi: a.hanzi, pinyin: a.pinyin, french: a.french, english: a.english, themes: a.themes } });
                this.asked.set(id, data);
                const box = this.el.list.querySelector(`[data-ask-result="${id}"]`);
                if (box) box.innerHTML = AdditionList.askedHtml(data, `data-ask-use="${id}"`);
            } catch (err) {
                this.setStatus(`Échec : ${err.message}`, true);
            }
        });
    }

    /** « Utiliser »: the row replaced by the AI's new version (its Saisie text reset). */
    async useAsked(id, button) {
        const p = this.asked.get(id)?.proposal;
        if (!p) return;
        await AdditionList.whileBusy(button, 'Enregistrement…', async () => {
            try {
                const data = await AdditionList.request(`${AdditionList.API}${id}`, {
                    kind: p.kind, hanzi: p.hanzi, pinyin: p.pinyin, input_text: '',
                    ...(p.french ? { french: p.french } : {}), ...(p.english ? { english: p.english } : {}) });
                this.asked.delete(id);
                this.upsert(data.addition);
                this.flash([id]);
                this.setStatus('✓ Proposition de l’IA reprise : vérifiez la ligne.');
            } catch (err) {
                this.setStatus(`Échec : ${err.message}`, true);
            }
        });
    }

    /** « Vérifier le pinyin »: the readings of `ids` (the ticked rows, else
     *  the whole table) checked against Wenfa's pinyin (additions.pinyin_report);
     *  nothing changes yet. The problematic ones go to the « Lectures à
     *  vérifier » panel, to settle one by one, as the AI's suggestions. */
    async checkPinyin(ids, button) {
        if (!ids.length) return;
        this.setStatus('');
        await AdditionList.whileBusy(button, '🔤 Vérification…', async () => {
            try {
                // By 500 (additions_bulk's MAX_BULK).
                const report = [];
                for (let k = 0; k < ids.length; k += 500) {
                    if (ids.length > 500) this.setStatus(`🔤 ${k} sur ${ids.length}…`);
                    const part = await AdditionList.request(`${AdditionList.API}lot`, { ids: ids.slice(k, k + 500), action: 'check-pinyin' });
                    report.push(...part.report);
                }
                this.pinyinItems = report.filter((r) => r.proposed || r.problems.length);
                this.renderPinyinPanel();
                const n = this.pinyinItems.length;
                const checked = `🔤 ${report.length} lecture${report.length > 1 ? 's' : ''} vérifiée${report.length > 1 ? 's' : ''}`;
                this.setStatus(n ? `${checked} : ${n} à voir dans l’encart ci-dessous.` : `${checked} : toutes conformes au pinyin Wenfa.`);
                if (n) document.getElementById('vt-pinyin-panel')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            } catch (err) {
                this.setStatus(`Échec : ${err.message}`, true);
            }
        }, [...this.el.bar.querySelectorAll('[data-bulk]')]);
        this.renderBar();
    }

    /** « Lectures à vérifier »: each problematic reading with the proposal
     *  (« Appliquer »), a field to correct it by hand, « Garder tel quel ». */
    renderPinyinPanel() {
        const panel = document.getElementById('vt-pinyin-panel');
        if (!panel) return;
        if (!panel.dataset.bound) {
            panel.dataset.bound = '1';
            panel.addEventListener('click', (event) => {
                const b = event.target.closest('[data-vp]');
                if (b) this.onPinyinAction(b);
            });
            panel.addEventListener('keydown', (event) => {
                if (event.key !== 'Enter' || !event.target.matches('[data-vp-input]')) return;
                event.preventDefault();
                event.target.closest('.vp-item')?.querySelector('[data-vp="save"]')?.click();
            });
        }
        const items = this.pinyinItems || [];
        panel.hidden = !items.length;
        if (!items.length) { panel.innerHTML = ''; return; }
        const esc = AdditionList.escapeHtml;
        const show = (p) => esc(AdditionList.superscriptTones(p));
        const safe = items.filter((r) => r.proposed && !r.proposed_problems.length).length;
        const head = `<div class="vp-head">
              <b>🔤 Lectures à vérifier</b> <span class="vp-n">${items.length}</span>
              ${safe ? `<button type="button" class="saisie-btn saisie-btn-validate" data-vp="apply-all"
                  title="Applique les corrections proposées qui ne laissent plus rien à revoir">✓ Appliquer les ${safe} correction${safe > 1 ? 's' : ''} sûre${safe > 1 ? 's' : ''}</button>` : ''}
              <button type="button" class="vp-close" data-vp="close" aria-label="Fermer l’encart">✕</button>
            </div>
            <p class="vp-sub">Pinyin Wenfa (guide de Wen Fa) : appliquez la proposition, corrigez à la main (Entrée enregistre),
              ou gardez la lecture telle quelle — elle ne sera plus signalée.</p>`;
        const item = (r) => `<li class="vp-item" data-vp-id="${r.id}">
              <div class="vp-reading"><span class="hanzi">${esc(r.hanzi)}</span>
                ${r.proposed ? `<del>${show(r.pinyin)}</del> <span aria-hidden="true">→</span> <ins>${show(r.proposed)}</ins>`
                    : `<span class="vp-now">${r.pinyin ? show(r.pinyin) : '<i>lecture vide</i>'}</span>`}</div>
              <ul class="vp-problems">${(r.proposed ? [...r.fixes, ...r.proposed_problems] : r.problems).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
              <div class="vp-actions">
                ${r.proposed ? '<button type="button" class="saisie-btn saisie-btn-validate" data-vp="apply">✓ Appliquer</button>' : ''}
                <input type="text" data-vp-input value="${esc(r.proposed || r.pinyin)}" autocapitalize="off" spellcheck="false"
                  aria-label="Lecture de ${esc(r.hanzi)}">
                <button type="button" class="saisie-btn saisie-btn-neutral" data-vp="save">✎ Corriger</button>
                <button type="button" class="saisie-btn saisie-btn-neutral" data-vp="keep" title="La lecture est juste : elle ne sera plus signalée">Garder tel quel</button>
              </div></li>`;
        panel.innerHTML = `${head}<ul class="vp-list">${items.map(item).join('')}</ul>`;
    }

    /** One item of the panel settled (or all the safe proposals at once). */
    async onPinyinAction(button) {
        const action = button.dataset.vp;
        if (action === 'close') { this.pinyinItems = []; this.renderPinyinPanel(); return; }
        const item = button.closest('.vp-item');
        const id = Number(item?.dataset.vpId);
        let payload;
        if (action === 'apply-all') {
            const ids = (this.pinyinItems || []).filter((r) => r.proposed && !r.proposed_problems.length).map((r) => r.id);
            payload = { ids, action: 'apply-pinyin' };
        } else if (action === 'apply') payload = { ids: [id], action: 'apply-pinyin' };
        else if (action === 'keep') payload = { ids: [id], action: 'set-pinyin', keep: true };
        else if (action === 'save') payload = { ids: [id], action: 'set-pinyin', pinyin: item.querySelector('[data-vp-input]').value };
        else return;
        const panel = document.getElementById('vt-pinyin-panel');
        await AdditionList.whileBusy(button, '…', async () => {
            try {
                const data = await AdditionList.request(`${AdditionList.API}lot`, payload);
                const byId = new Map(data.additions.map((a) => [a.id, a]));
                this.additions = this.additions.map((a) => byId.get(a.id) || a);
                const now = new Map(data.report.map((r) => [r.id, r]));
                // Settled: nothing left (or kept as it is); else it stays, with what is left.
                this.pinyinItems = (this.pinyinItems || [])
                    .map((r) => (now.has(r.id) ? now.get(r.id) : r))
                    .filter((r) => r.proposed || r.problems.length);
                this.render();
                this.flash(data.additions.map((a) => a.id));
                this.renderPinyinPanel();
                const left = data.report.filter((r) => r.problems.length);
                const done = data.additions.length > 1 ? `${data.additions.length} lectures corrigées` : 'Lecture corrigée';
                if (action === 'keep') this.setStatus('✓ Lecture gardée telle quelle : elle ne sera plus signalée.');
                else if (left.length) this.setStatus(`Enregistré, mais encore à revoir : ${left.map((r) => `${r.hanzi} (${r.problems.join(' ; ')})`).join(', ')}.`, true);
                else this.setStatus(`✓ ${done}.`);
            } catch (err) {
                this.setStatus(`Échec : ${err.message}`, true);
            }
        }, panel ? [...panel.querySelectorAll('button')] : []);
    }

    /** « Compléter tout »: the empty fields of these additions filled with the
     *  remarks' proposals (the AI reads first those that have none), by 10. */
    async complete(ids, button) {
        if (!ids.length) return;
        this.setStatus('');
        let filled = 0;
        let incomplete = 0;
        let aiFailed = false;
        await AdditionList.whileBusy(button, '✨ Complète…', async () => {
            try {
                for (let k = 0; k < ids.length; k += 10) {
                    if (ids.length > 10) this.setStatus(`✨ ${Math.min(k, ids.length)} sur ${ids.length}…`);
                    const data = await AdditionList.request('/api/ia/completer', { ids: ids.slice(k, k + 10) });
                    const byId = new Map(data.additions.map((a) => [a.id, a]));
                    this.additions = this.additions.map((a) => byId.get(a.id) || a);
                    const byCid = new Map(data.comments.map((c) => [c.id, c]));
                    this.comments = [...data.comments.filter((c) => !this.comments.some((x) => x.id === c.id)),
                        ...this.comments.map((c) => byCid.get(c.id) || c)];
                    filled += data.filled;
                    incomplete += data.incomplete;
                    aiFailed ||= data.ai_failed;
                }
                this.render();
                this.flash(ids);
                this.setStatus(`✨ ${filled} champ${filled > 1 ? 's' : ''} complété${filled > 1 ? 's' : ''}`
                    + (incomplete ? ` ; ${incomplete} ligne${incomplete > 1 ? 's' : ''} encore incomplète${incomplete > 1 ? 's' : ''} (voir 💬).` : ' ; tout est complet.')
                    + (aiFailed ? ' L’IA n’a pas répondu : seules les propositions déjà là ont été appliquées.' : ''));
            } catch (err) {
                this.setStatus(`Échec : ${err.message}`, true);
            }
        }, [...this.el.bar.querySelectorAll('[data-bulk]')]);
        this.renderBar();
    }

    /** The AI reads the ticked rows (muted ones left out) and leaves remarks. */
    async aiReview(button) {
        const ids = [...this.selected].filter((id) => !this.muted.has(id));
        if (!ids.length) return;
        this.setStatus('');
        await AdditionList.whileBusy(button, 'L’IA relit…', async () => {
            try {
                const data = await AdditionList.request('/api/ia/relire', { target_type: 'addition', ids });
                this.comments = [...data.comments, ...this.comments];
                data.comments.forEach((c) => this.expanded.add(c.target_id));
                this.render();
                const n = data.comments.length;
                this.setStatus(n ? `🤖 ${n} remarque${n > 1 ? 's' : ''} de l’IA (sous les lignes concernées).`
                    : '🤖 L’IA n’a rien à redire sur ces lignes.');
            } catch (err) {
                this.setStatus(`Échec : ${err.message}`, true);
            }
        }, [...this.el.bar.querySelectorAll('[data-bulk]')]);
        this.renderBar();
    }

    /** The AI suggests a few new words; they arrive "À valider". */
    async aiNewWords(mode, button) {
        this.setStatus('');
        const wanted = Math.max(1, Math.min(50, Number(document.getElementById('ai-count')?.value) || 5));
        const PER_REQUEST = 10;
        await AdditionList.whileBusy(button, 'L’IA cherche…', async () => {
            try {
                // Batches of at most 10 (each request must end within Vercel's 60 s).
                const added = [];
                while (added.length < wanted) {
                    const count = Math.min(PER_REQUEST, wanted - added.length);
                    if (wanted > PER_REQUEST) this.setStatus(`🤖 L’IA cherche : ${added.length} sur ${wanted}…`);
                    const data = await AdditionList.request('/api/ia/mots', { mode, count });
                    data.additions.forEach((a) => this.additions.unshift(a));
                    added.push(...data.additions);
                    this.render();
                    if (!data.additions.length) break;
                }
                this.flash(added.map((a) => a.id));
                const n = added.length;
                const what = mode === 'expressions' ? ['expression', 'expressions', 'proposée', 'proposées', 'nouvelle expression']
                    : ['mot', 'mots', 'proposé', 'proposés', 'nouveau mot'];
                this.setStatus(n ? `🤖 ${n} ${n > 1 ? what[1] : what[0]} ${n > 1 ? what[3] : what[2]} par l’IA, en tête de liste « À valider ».`
                    : `🤖 L’IA n’a pas trouvé de ${what[4]} à proposer.`);
            } catch (err) {
                this.setStatus(`Échec : ${err.message}`, true);
            }
        });
    }
}

/* The validation slideshow: the additions of the table (as filtered), one
   at a time, large, to validate, reject, send back to draft or correct
   (French, English, theme, observations) on the spot, with the AI's
   remarks. After a decision, the next item comes by itself. A double click
   never skips an item: a second click within 450 ms is ignored, as are the
   repeated clicks of one gesture and held-down keys. */
class ValidationShow {
    static SENSES_API = '/api/ajouts/sens-des-mots';
    // Toutes les étapes du parcours, dans l'ordre du Suivi : le diaporama passe de l'une à l'autre.
    static STEPS = [
        { id: 'draft', label: '📝 Brouillons', count: '[data-filter="draft"] [data-count]' },
        { id: 'review', label: '↑ À valider', count: '[data-filter="review"] [data-count]' },
        { id: 'a_enregistrer', label: '🎙 À enregistrer', count: '[data-rec-count="a_enregistrer"]', rec: true },
        { id: 'prises', label: '🎧 Prises', count: '[data-rec-count="prises"]', rec: true },
        { id: 'validated', label: '✓ Validés', count: '[data-filter="validated"] [data-count]' },
        { id: 'on_platform', label: '☁ Sur e-reo', count: '[data-filter="on_platform"] [data-count]' },
        { id: 'ereo', label: '🛠 Corrections e-reo', count: '[data-ereo-count]' },
        { id: 'rejected', label: '✕ Rejetés', count: '[data-filter="rejected"] [data-count]' },
        // À part : le diaporama par caractère (char_review.js), sur la vue « Caractères ».
        { id: 'caracteres', label: '字 Caractères', count: '[data-chars-count]', side: true },
    ];
    static senses = new Map();     // « 屋家|wuk5ka1 » -> [{pinyin, french, english, from, same}]

    constructor(table) {
        this.table = table;
        this.dialog = document.getElementById('vs-dialog');
        this.card = document.getElementById('vs-card');
        this.ids = [];               // un id d'ajout, ou {type: 'rec'|'ereo', …}
        this.pos = 0;
        this.step = null;
        // Posé par la page (Suivi) : {currentStep(), goStep(step), rec (RecordBoard), ereo: {panel, count}}.
        this.ctx = null;
        this.lockedUntil = 0;
        this.editing = false;
        this.commenting = false;
        this.busy = false;
        // ▶ Diaporama : l'étape affichée ; sur « Caractères », un caractère à la fois.
        document.getElementById('vs-open').addEventListener('click', () => this.open());
        this.dialog.addEventListener('click', (e) => this.onClick(e));
        // On the whole page while it is open: each card replaces the focused
        // button, and keys stopped there never reached the dialog.
        document.addEventListener('keydown', (e) => this.onKey(e));
        let x0 = null;
        this.card.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
        this.card.addEventListener('touchend', (e) => {
            if (x0 === null || this.editing) return;
            const dx = e.changedTouches[0].clientX - x0;
            x0 = null;
            if (Math.abs(dx) > 60) this.move(dx < 0 ? 1 : -1);
        });
    }

    entry() {
        return this.ids[this.pos];
    }

    current() {
        const e = this.entry();
        const id = typeof e === 'object' && e ? e.addition : e;
        return id == null ? undefined : this.table.additions.find((a) => a.id === id);
    }

    static stepOf(id) {
        return ValidationShow.STEPS.find((s) => s.id === id) || null;
    }

    /** Les éléments d'une étape, dans l'ordre de sa liste. */
    async entriesFor(step) {
        const def = ValidationShow.stepOf(step);
        if (def?.rec) {
            const rec = this.ctx?.rec;
            if (!rec) return [];
            if (!rec.started) await rec.load();
            // Les mêmes filtres que la liste « À enregistrer » (facettes, « Masquer les 👍 »).
            // « 🎧 Prises » : d'abord les audios enregistrés seuls, à écouter et accepter.
            const first = (it) => (RecordBoard.state(it) === 'tocheck' ? 0 : 1);
            return rec.items.filter((it) => RecordBoard.journeyStep(it) === step && rec.passes(it))
                .map((it, i) => [it, i]).sort((x, y) => first(x[0]) - first(y[0]) || x[1] - y[1]).map(([it]) => it)
                .map((it) => ({ type: 'rec', key: it.key, addition: it.addition }));
        }
        if (step === 'ereo') {
            if (typeof EreoCorrections === 'undefined' || !this.ctx?.ereo?.panel) return [];
            await EreoCorrections.show(this.ctx.ereo.panel, this.ctx.ereo.count);
            return EreoCorrections.pending().map((el) => ({ type: 'ereo', id: el.dataset.id }));
        }
        // Les ajouts : ceux de la liste affichée (recherche, filtres) quand c'est son étape.
        if (step === this.table.filter) return this.table.visible().map((a) => a.id);
        const hidden = (a) => this.table.hideApproved && ValidationTable.approved(ValidationTable.visaCounts(a));
        return this.table.additions.filter((a) => (!this.table.scope || this.table.scope(a)) && this.table.matchesFilter(a, step) && !hidden(a)).map((a) => a.id);
    }

    /** Passer à une autre étape sans quitter le diaporama (la page suit). */
    async switchStep(step) {
        if (step === this.step && this.dialog.open) return;
        this.ctx?.goStep?.(step);
        await this.open(null, step);
    }

    /** Les boutons des étapes (`active` en surbrillance) ; « Caractères » à part, avec le Suivi seulement. */
    stepsHtml(active) {
        const esc = AdditionList.escapeHtml;
        // Sans le Suivi (Saisie) : les étapes d'ajouts seulement.
        return ValidationShow.STEPS.filter((s) => this.ctx ? (!s.side || typeof CharReview !== 'undefined')
            : (!s.rec && s.id !== 'ereo' && !s.side)).map((s) => {
            const n = document.querySelector(s.count)?.textContent.trim();
            return `<button type="button" class="vs-step${s.side ? ' vs-step-side' : ''}" data-vs-step="${s.id}" aria-pressed="${s.id === active}">${esc(s.label)}${
                n && n !== '…' ? ` <span class="vs-step-n">${esc(n)}</span>` : ''}</button>`;
        }).join('') + this.hideApprovedHtml();
    }

    /** « Masquer les 👍 » dans tous les diaporamas : le réglage de la table, partagé. */
    hideApprovedHtml() {
        const on = !!this.table?.hideApproved;
        return `<button type="button" class="vs-step vs-hide-approved" data-vs-hide-approved aria-pressed="${on}"
            title="Ne pas revoir les ajouts qui ont un visa favorable et aucun défavorable (tous les diaporamas, tableaux)">${on ? '👍 masqués' : 'Masquer les 👍'}</button>`;
    }

    /** Bascule « Masquer les 👍 » et rouvre l'étape affichée avec le nouveau tri. */
    async toggleApproved() {
        this.table.setHideApproved(!this.table.hideApproved);
        if (this.step === 'caracteres') { await this.openChars(); return; }
        const cur = this.entry();
        const id = typeof cur === 'object' && cur ? (cur.addition ?? null) : cur ?? null;
        await this.open(id, this.step);
    }

    renderSteps() {
        const nav = document.getElementById('vs-steps');
        if (nav) nav.innerHTML = this.stepsHtml(this.step);
    }

    /** Le diaporama par caractère (char_review.js) : la vue « Caractères » affichée, puis ses caractères un à un. */
    async openChars() {
        this.ctx?.goStep?.('caracteres');
        this.step = 'caracteres';
        if (this.dialog.open) this.dialog.close();
        try { await Promise.all([CharReview.load(), this.table.loaded]); } catch (err) { /* message below */ }
        CharReview.steps({ html: () => this.stepsHtml('caracteres'), go: (to) => this.switchStep(to), toggleApproved: () => this.toggleApproved() });
        if (!CharReview.ready() || !CharReview.slideshow(this.table)) this.table.setStatus('Aucun caractère à passer en revue avec ce filtre.', true);
    }

    /** Une diapo qui n'est pas un ajout : les boutons d'ajout s'effacent. */
    showAddButtons(show) {
        const box = this.dialog.querySelector('.vs-actions');
        if (box) box.hidden = !show;
        const keys = this.dialog.querySelector('.vs-keys');
        if (keys) keys.hidden = !show;
    }

    navButtons() {
        this.dialog.querySelector('[data-vs-nav="-1"]').disabled = this.pos <= 0;
        this.dialog.querySelector('[data-vs-nav="1"]').disabled = this.pos >= this.ids.length - 1;
    }

    head(text) {
        const esc = AdditionList.escapeHtml;
        const label = ValidationShow.stepOf(this.step)?.label || this.table.statusLabels[this.table.filter] || 'Ajouts';
        document.getElementById('vs-count').innerHTML = `<span class="cf-mode">${esc(text)}</span>${esc(label)}`
            + (this.ids.length ? ` · <b>${this.pos + 1} / ${this.ids.length}</b>` : '');
    }

    /** 🎙 / 🎧 : un élément à enregistrer ou dans une prise (RecordBoard). */
    recLine(it) {
        const esc = AdditionList.escapeHtml;
        const s = it.rec?.session;
        const state = RecordBoard.state(it);
        if (state === 'tocheck') {
            const kept = (it.rec.versions || []).find((v) => v.retained) || {};
            const secs = it.rec.seconds ? ` · ${String(Math.round(it.rec.seconds * 10) / 10).replace('.', ',')} s` : '';
            const editor = this.ctx?.rec?.editor;
            return `<span class="vs-check">🔊 Enregistré seul : à écouter avant de l’accepter · <code>${esc(it.filename)}</code>${secs}${kept.by ? ` · ${esc(kept.by)}` : ''}
                <button type="button" class="vt-audio-play" data-audio-play="${esc(it.key)}" aria-label="Écouter">▶</button>
                ${editor ? `<button type="button" class="rb-check-ok" data-vs-audio-accept="${esc(it.key)}">✓ Accepter</button>
                <button type="button" class="rb-check-redo" data-vs-audio-redo="${kept.id || ''}">↻ À refaire</button>` : ''}</span>`;
        }
        if (state === 'ready' && it.rec?.audio) return `✓ Audio accepté : prêt · <code>${esc(it.filename)}</code>`;
        if (RecordBoard.inPrise(it)) {
            return `🎧 Dans la prise du ${s?.on ? esc(new Date(s.on).toLocaleDateString('fr-FR')) : '?'} : à découper · <code>${esc(it.filename)}</code>`;
        }
        return `🎙 À enregistrer${it.rec ? ' (coché, pas encore dans une prise)' : ''} · <code>${esc(it.filename)}</code>`;
    }

    renderRec(e) {
        const esc = AdditionList.escapeHtml;
        const it = this.ctx?.rec?.items.find((x) => x.key === e.key);
        this.head('Enregistrement');
        this.showAddButtons(false);
        if (!it) { this.card.innerHTML = '<p class="vs-empty">Cet élément n’est plus à cette étape.</p>'; this.navButtons(); return; }
        const versions = it.rec?.versions?.length || 0;
        this.card.innerHTML = `
            <div class="vs-meta"><span class="vt-status">${esc(it.origin || 'Lexique')}</span>
              <span>${it.kind === 'word' ? 'Mot' : 'Expression'}${it.theme ? ` · ${esc(it.theme)}` : ''}</span></div>
            <div class="vs-rec-banner">${this.recLine(it)}${versions ? ` · ${versions} version${versions > 1 ? 's' : ''}` : ''}</div>
            <div class="hanzi vs-hanzi">${esc(it.hanzi)}</div>
            <div class="vs-pinyin">${esc(AdditionList.platformPinyin(it.pinyin))}</div>
            <div class="vs-french">${esc(it.french) || '<i>sans traduction</i>'}</div>
            ${it.example?.target ? `<div class="vs-obs">Exemple : <span class="hanzi">${esc(it.example.target)}</span>${it.example.french ? ` — ${esc(it.example.french)}` : ''}</div>` : ''}
            <p class="vs-quick"><button type="button" class="saisie-btn saisie-btn-neutral" data-vs-goto>${
                RecordBoard.inPrise(it) ? '🎧 Ouvrir les prises' : '🎙 Aller l’enregistrer'}</button></p>`;
        this.navButtons();
    }

    renderEreo(e) {
        const esc = AdditionList.escapeHtml;
        const el = typeof EreoCorrections !== 'undefined' ? EreoCorrections.item(e.id) : null;
        this.head('Correction');
        this.showAddButtons(false);
        if (!el) { this.card.innerHTML = '<p class="vs-empty">Cette remarque n’existe plus.</p>'; this.navButtons(); return; }
        const status = el.dataset.status;
        const said = { attente: '🕓 En attente', todo: '📌 À faire sur e-reo', fait: '✓ Faite sur e-reo', rejete: '✕ Rejetée' }[status] || status;
        const text = (sel) => el.querySelector(sel)?.textContent.trim() || '';
        const d = el.dataset;
        const word = d.kind === 'word';
        // Les champs de l'entrée, à copier un par un pour e-reo ; le champ corrigé porte la valeur proposée.
        const fields = [['french', 'Français'], ['hakka', 'Hakka'], ['english', 'Anglais'], ['themes', 'Thèmes']];
        this.ereoCopies = fields.map(([k]) => d[`copy${k[0].toUpperCase()}${k.slice(1)}`] || '');
        // Les actions de la liste qui valent pour cet état (sauf copier et couper l'IA).
        const acts = [...el.querySelectorAll('[data-pc]')].filter((b) => !['mute', 'copy'].includes(b.dataset.pc)
            && (b.dataset.on || '').split(' ').includes(status));
        this.card.innerHTML = `
            <div class="vs-meta"><span class="pc-kind vs-ereo-kind is-${word ? 'word' : 'expression'}">${word ? 'Mot' : 'Expression'}</span>
              <span class="pc-badge pc-type vs-ereo-type is-${esc(d.type)}">${esc(d.typeLabel)}</span>
              <span class="vt-status">${esc(said)}</span></div>
            <div class="hanzi vs-hanzi vs-ereo-target vs-ereo-${word ? 'word' : 'expression'}">${esc(text('.pc-target'))}</div>
            ${el.querySelector('.pc-diff') ? `<div class="vs-ereo-diff">${el.querySelector('.pc-diff').innerHTML}</div>` : ''}
            ${text('.pc-why') ? `<div class="vs-french vs-ereo-why">${esc(text('.pc-why'))}</div>` : ''}
            <div class="vs-obs">${esc([...el.querySelectorAll('.pc-head')].pop()?.textContent.replace(/\s+/g, ' ').trim() || '')}</div>
            <div class="vs-ereo-copy">${fields.map(([k, label], i) => {
                const value = this.ereoCopies[i];
                const changed = d.changed === k;
                return `<button type="button" class="vs-copy${changed ? ' is-changed' : ''}" data-vs-copy="${i}" ${value ? '' : 'disabled'}
                    title="${esc(value || 'vide sur e-reo')}"><span>📋 ${label}${changed ? ' ✎ corrigé' : ''}</span><small>${esc(value) || '—'}</small></button>`;
            }).join('')}</div>
            <div class="vs-ereo-actions">${acts.map((b) => `<button type="button" class="${esc(b.className)}" data-vs-pc="${esc(b.dataset.pc)}">${esc(b.textContent.trim())}</button>`).join('')}</div>`;
        this.navButtons();
    }

    /** Keys (computer): ← → (and ↑ ↓, Page↑ Page↓) previous / next, Début / Fin
     *  first / last, V valider, R rejeter, E corriger, C commenter, B brouillon;
     *  Échap closes (the dialog's own). Not while typing a correction or a comment. */
    onKey(e) {
        if (!this.dialog.open || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
        if (this.editing || this.commenting || e.target.closest?.('input, textarea, select')) return;
        const step = { ArrowRight: 1, ArrowDown: 1, PageDown: 1, ArrowLeft: -1, ArrowUp: -1, PageUp: -1 }[e.key];
        if (step) { e.preventDefault(); this.move(step); return; }
        if (e.key === 'Home' || e.key === 'End') {
            e.preventDefault();
            this.move(e.key === 'Home' ? -this.pos : this.ids.length - 1 - this.pos);
            return;
        }
        const target = { p: '[data-vs-status="review"]', v: '[data-vs-status="validated"]', r: '[data-vs-status="rejected"]', b: '[data-vs-status="draft"]',
            e: '[data-vs="edit"]', c: '[data-vs="comment"]' }[e.key.toLowerCase()];
        const button = target && this.dialog.querySelector(target);
        if (button && !button.hidden && !button.disabled && button.offsetParent !== null) {
            e.preventDefault();
            button.click();
        }
    }

    /** Le diaporama sur une étape (celle de la page par défaut), à partir d'un ajout. */
    async open(startId = null, step = null) {
        const to = step || this.ctx?.currentStep?.() || this.table.filter;
        if (to === 'caracteres') { await this.openChars(); return; }
        this.step = to;
        this.ids = await this.entriesFor(this.step);
        const at = startId === null ? -1 : this.ids.findIndex((e) => e === startId || (typeof e === 'object' && e?.addition === startId));
        this.pos = Math.max(0, at);
        this.editing = false;
        this.commenting = false;
        this.render();
        if (!this.dialog.open) this.dialog.showModal();
    }

    locked() {
        const now = Date.now();
        if (now < this.lockedUntil || this.busy) return true;
        this.lockedUntil = now + 450;
        return false;
    }

    move(step, { force = false } = {}) {
        if (!force && this.locked()) return;
        const next = Math.min(this.ids.length - 1, Math.max(0, this.pos + step));
        if (next === this.pos) return;
        this.pos = next;
        this.editing = false;
        this.commenting = false;
        this.card.classList.add('is-changing');
        setTimeout(() => { this.render(); this.card.classList.remove('is-changing'); }, 120);
    }

    render(message = '') {
        this.renderSteps();
        const e = this.entry();
        if (e === undefined) {
            this.head('Diaporama');
            this.showAddButtons(false);
            this.card.innerHTML = '<p class="vs-empty">Rien à cette étape : choisissez-en une autre ci-dessus.</p>';
            this.navButtons();
            return;
        }
        if (e?.type === 'ereo') { this.renderEreo(e); return; }
        if (e?.type === 'rec' && !e.addition) { this.renderRec(e); return; }
        const a = this.current();
        const esc = AdditionList.escapeHtml;
        this.showAddButtons(true);
        if (!a) { this.card.innerHTML = '<p class="vs-empty">Cet ajout n’existe plus.</p>'; this.navButtons(); return; }
        this.head(e?.type === 'rec' ? 'Enregistrement' : 'Par ajout');
        const date = new Date(a.updated_at).toLocaleDateString('fr-FR');
        const author = a.by_ai ? '🤖 IA' : esc(a.created_by || '?');
        const edited = a.updated_by && a.updated_by !== a.created_by ? `, modifié par ${esc(a.updated_by)}` : '';
        const remarks = this.table.openRemarks(a.id);
        // An expression: its words side by side, each reading above its characters.
        const cols = a.kind === 'word' ? null : AdditionList.wordColumns(a.hanzi, a.pinyin);
        const marked = typeof CharReview !== 'undefined' && CharReview.ready();
        // A mark stays with the word before it (never at the start of a line).
        const colGroups = (cols || []).reduce((gs, w) => {
            if (w.punct && gs.length) gs[gs.length - 1].push(w); else gs.push([w]);
            return gs;
        }, []);
        const field = (name, label, value) => `<label class="vs-field"><span>${label}</span>
            <input type="text" data-vs-field="${name}" value="${esc(value)}"></label>`;
        // Les champs proposés, dans l'ordre d'e-reo (hakka, français, anglais, thème) ;
        // ce qui manque est signalé à sa place.
        const missing = AdditionList.missing(a);
        const row = (cls, label, value, miss = false) => `<div class="vs-f vs-f-${cls}${miss ? ' is-missing' : ''}"><dt>${label}</dt>
            <dd>${value || `<span class="vs-f-empty">${miss ? '⚠ à compléter' : '—'}</span>`}</dd></div>`;
        const fields = `<dl class="vs-fields">
            ${row('fr', 'Français', esc(a.french), missing.includes('français'))}
            ${row('en', 'Anglais', a.english ? `<span lang="en">${esc(a.english)}</span>` : '', missing.includes('anglais'))}
            ${row('th', 'Thème', a.themes ? esc(a.themes) : '')}
          </dl>`;
        // Le reste, en petit : observations, avis, remarques, doublons, lectures, sens, liens.
        const dups = typeof Duplicates !== 'undefined' && Duplicates.of(a.id) ? Duplicates.list(a) : '';
        const notes = typeof CharReview !== 'undefined' && CharReview.ready() ? CharReview.notes(a) : '';
        // Ses variantes (relation d'équivalence : tout le groupe) et la mention proposée.
        const vm = typeof VariantMention !== 'undefined' ? VariantMention.details(a) : '';
        const remarksHtml = remarks.length ? `<ul class="vs-remarks">${remarks.map((c) => `<li class="vs-remark-${esc(c.kind || 'comment')}">
                <b>${c.by_ai ? '🤖 IA' : esc(c.author)}</b> ${c.has_proposal
                    ? `· ${esc(c.field_label)} : <del>${esc(c.current_value) || 'vide'}</del> → <ins>${esc(c.proposed_value)}</ins>` : ''}
                <div>${esc(c.text)}</div>
                <span class="vs-remark-actions">${c.applicable ? AdditionList.applyButton(c, 'data-vs-remark') : ''}
                  <button type="button" class="saisie-btn saisie-btn-neutral" data-vs-remark="dismiss" data-cid="${c.id}">Écarter</button></span></li>`).join('')}</ul>` : '';
        const summary = [remarks.length ? `💬 ${remarks.length} remarque${remarks.length > 1 ? 's' : ''}` : '',
            dups ? '⧉ doublons possibles' : '', vm ? VariantMention.summary(a) || '💡 mention' : '', notes ? '字 lectures' : '', a.observations ? 'observations' : ''].filter(Boolean).join(' · ');
        if (this.shownId !== a.id) { this.shownId = a.id; this.card.scrollTop = 0; }   // nouvelle diapo : on repart du haut
        this.card.innerHTML = `
            <div class="vs-meta"><span class="vt-status vt-status-${esc(a.status)}">${esc(this.table.statusLabels[a.status] || a.status)}</span>${AdditionList.incompleteBadge(a)}
              <span class="vs-author">par <b>${author}</b>${edited} · ${date}</span></div>
            <div class="vs-layout">
            <div class="vs-left">
            <div class="vs-hero"><span class="vs-kind ${a.kind === 'word' ? 'is-word' : 'is-expression'}">${a.kind === 'word' ? 'Mot' : 'Expression'}</span>
            ${cols ? `<div class="vs-cut" lang="zh">${colGroups.map((g) => `<span class="vs-wg">${g.map((w) => `<span class="vs-w${w.punct ? ' is-punct' : ''}${w.text ? ' is-text' : ''}">
                <span class="vs-w-py">${w.pinyin ? esc(AdditionList.platformPinyin(w.pinyin)) : '&nbsp;'}</span>
                <span class="${w.text ? 'vs-w-txt' : 'hanzi vs-w-hz'}">${!w.punct && !w.text && marked ? CharReview.markHanzi({ hanzi: w.hanzi, pinyin: w.pinyin }) : esc(w.hanzi)}</span>
                ${w.punct || w.text ? '' : `<span class="vs-w-fr" data-vs-sense="${cols.indexOf(w)}" lang="fr">${w.gloss ? esc(w.gloss) : '…'}</span>`}</span>`).join('')}</span>`).join('')}</div>`
            : `<div class="hanzi vs-hanzi">${marked ? CharReview.markHanzi(a) : esc(AdditionList.platformHanzi(a.hanzi))}</div>
               <div class="vs-pinyin">${esc(AdditionList.platformPinyin(a.pinyin))}${AdditionList.typeTag(a)}</div>`}
            </div>
            ${typeof Visas !== 'undefined' && Visas.ready() ? `<div class="vs-visas"><span class="vs-visas-lbl">Votre avis</span>${Visas.html('addition', a.id, a.created_by)}</div>` : ''}
            </div>
            <div class="vs-right">
            ${this.editing ? `<div class="vs-edit">
                <a class="saisie-btn saisie-btn-neutral vs-saisie-link" href="${esc(this.table.saisieUrl || '/saisie/')}?modifier=${a.id}">✎ Corriger les caractères ou le pinyin dans la Saisie</a>
                ${field('french', 'Français', a.french)}${field('english', 'Anglais', a.english)}
                ${field('themes', 'Thème', a.themes)}${field('observations', 'Observations', a.observations)}
                <div class="vs-edit-actions"><button type="button" class="saisie-btn saisie-btn-validate" data-vs="save">Enregistrer la correction</button>
                  <button type="button" class="saisie-btn saisie-btn-neutral" data-vs="cancel">Annuler</button></div></div>` : fields}
            ${this.commenting ? `<div class="vs-edit vs-comment">
                <label class="vs-field"><span>Commentaire</span><textarea data-vs-comment rows="3" placeholder="Votre remarque sur cet ajout…"></textarea></label>
                <div class="vs-edit-actions"><button type="button" class="saisie-btn saisie-btn-validate" data-vs="send-comment">Envoyer</button>
                  <button type="button" class="saisie-btn saisie-btn-neutral" data-vs="cancel">Annuler</button></div></div>` : ''}
            <details class="vs-details" open>
              <summary>Détails${summary ? ` <span class="vs-details-sum">· ${summary}</span>` : ''}</summary>
              <div class="vs-details-body">
                ${a.observations ? `<p class="vs-obs"><b>Observations :</b> ${esc(a.observations)}</p>` : ''}
                ${remarksHtml}
                ${vm}
                ${dups}
                ${notes}
                ${cols ? '<div class="vs-senses" data-vs-senses></div>' : ''}
                ${a.kind === 'word' ? '<div class="vs-occurrences" data-vs-occurrences></div>' : ''}
                <div class="vs-quick">${AdditionList.quickLinks(a)}</div>
              </div>
            </details>
            </div>
            </div>
            <p class="vs-message" role="status">${esc(message)}</p>`;
        // Un ajout validé à enregistrer, ou dans une prise : où il en est.
        const recIt = e?.type === 'rec' ? this.ctx?.rec?.items.find((x) => x.key === e.key) : null;
        const under = this.card.querySelector('.vs-hero') || this.card.querySelector('.vs-meta');
        if (recIt) under?.insertAdjacentHTML('afterend', `<div class="vs-rec-banner">${this.recLine(recIt)}</div>`);
        // Un ajout validé : son audio, bien visible (fichier, ▶), ou ⚠ pas d'audio.
        else if (a.status === 'validated') under?.insertAdjacentHTML('afterend', `<div class="vs-audio-banner">${ValidationTable.audioBadge(a, true)}</div>`);
        // Le sens de chaque mot du découpage, et ses homonymes (mêmes caractères).
        if (cols) this.showSenses(a, cols);
        // The expressions holding this word (fetched once per word).
        const occ = this.card.querySelector('[data-vs-occurrences]');
        if (occ) AdditionList.showOccurrences(occ, a.hanzi);
        this.navButtons();
        const decider = AdditionList.canValidate();
        const decided = (s) => ['validated', 'rejected'].includes(s);
        // Seuls les changements d'état permis s'affichent (permissions.status_change_refused) :
        // brouillon ⇄ à valider pour tous ; valider, rejeter ou revenir sur
        // une décision pour les validateurs. L'étape suivante passe en tête.
        const next = { draft: 'review', review: decider ? 'validated' : '' }[a.status] || '';
        this.dialog.querySelectorAll('[data-vs-status]').forEach((b) => {
            const to = b.dataset.vsStatus;
            const same = to === a.status && !(a.status === 'draft' && a.ai_pending);
            b.hidden = same || (!decider && (decided(to) || decided(a.status)));
            b.disabled = this.editing || this.commenting || (['validated', 'review'].includes(to) && missing.length > 0);
            b.classList.toggle('vs-primary', to === next);
            if (['validated', 'review'].includes(to)) b.title = missing.length ? `Incomplet : ${missing.join(', ')}` : '';
        });
        this.dialog.querySelector('[data-vs="edit"]').disabled = this.editing || this.commenting;
        const commentBtn = this.dialog.querySelector('[data-vs="comment"]');
        if (commentBtn) commentBtn.disabled = this.editing || this.commenting;
        if (this.editing) this.card.querySelector('[data-vs-field="french"]')?.focus();
        if (this.commenting) this.card.querySelector('[data-vs-comment]')?.focus();
    }

    /** Sous chaque mot du découpage, son français (le sens du lexique ou des
     *  ajouts qui a la même lecture) ; ⚠ quand ces caractères ont d'autres
     *  sens (homonymes) ou aucun : la liste dessous les montre tous, ✓ celui
     *  de la lecture choisie, pour vérifier le maillage. */
    async showSenses(a, cols) {
        const esc = AdditionList.escapeHtml;
        const words = cols.map((w, i) => ({ ...w, i })).filter((w) => !w.punct && !w.text);
        const cache = ValidationShow.senses;
        const key = (w) => `${w.hanzi}|${w.pinyin}`;
        const missing = [...new Set(words.filter((w) => !cache.has(key(w))).map(key))];
        try {
            if (missing.length) {
                const data = await AdditionList.request(ValidationShow.SENSES_API,
                    { words: missing.map((k) => ({ hanzi: k.split('|')[0], pinyin: k.split('|')[1] })) });
                data.words.forEach((w) => cache.set(key(w), w.senses));
            }
        } catch (err) {
            words.forEach((w) => { const el = this.card.querySelector(`[data-vs-sense="${w.i}"]`); if (el && !w.gloss) el.textContent = ''; });
            return;
        }
        if (this.current()?.id !== a.id) return;           // another card meanwhile
        const french = (s) => s.french || (s.english ? `(${s.english})` : '—');
        const ambiguous = [];
        words.forEach((w) => {
            const senses = cache.get(key(w)) || [];
            const same = senses.filter((s) => s.same);
            const meanings = new Set(senses.map((s) => (s.french || s.english).trim().toLowerCase()));
            const el = this.card.querySelector(`[data-vs-sense="${w.i}"]`);
            const col = el?.closest('.vs-w');
            const homonyms = meanings.size > 1;
            if (el) {
                const text = w.gloss || [...new Set(same.map(french))].join(' / ') || (senses.length ? '' : 'absent du lexique');
                el.innerHTML = `${esc(text)}${!same.length && senses.length ? '<b class="vs-w-warn">lecture absente du lexique</b>' : ''}`
                    + `${homonyms ? `<b class="vs-w-hom" title="Ces caractères ont ${meanings.size} sens : voir la liste">⚠ ${meanings.size} sens</b>` : ''}`;
                el.title = senses.map((s) => `${s.same ? '✓ ' : ''}${s.pinyin} : ${french(s)}${s.from === 'ajout' ? ' (ajout)' : ''}`).join('\n');
            }
            col?.classList.toggle('is-homonym', homonyms);
            col?.classList.toggle('is-unknown', !same.length);
            if (homonyms || (!same.length && senses.length)) ambiguous.push({ w, senses });
        });
        const box = this.card.querySelector('[data-vs-senses]');
        if (!box) return;
        const R = (p) => esc(AdditionList.platformPinyin(p));
        box.innerHTML = ambiguous.length ? `<details open><summary>⚠ Homonymes à vérifier dans le découpage (${ambiguous.length})</summary>
            <ul>${ambiguous.map(({ w, senses }) => `<li><span class="hanzi">${esc(w.hanzi)}</span> <b>${R(w.pinyin)}</b>
              <ul>${senses.map((s) => `<li class="${s.same ? 'is-same' : ''}">${s.same ? '✓' : '·'} ${R(s.pinyin)} : ${esc(french(s))}
                ${s.english && s.french ? `<i lang="en">${esc(s.english)}</i>` : ''}${s.from === 'ajout' ? ' <small>(ajout)</small>' : ''}</li>`).join('')}</ul></li>`).join('')}</ul>
            <p class="vt-sub">✓ = la lecture du découpage. Si le sens ne convient pas, corrigez la lecture ou le maillage dans la Saisie (✎ Corriger).</p></details>` : '';
    }

    async onClick(e) {
        const b = e.target.closest('button');
        if (b?.dataset.vs === 'close') { this.dialog.close(); return; }
        if (!b || e.detail > 1) return;                       // the 2nd click of a double click
        if (b.dataset.vsStep) { this.switchStep(b.dataset.vsStep); return; }
        if (b.hasAttribute('data-vs-hide-approved')) { this.toggleApproved(); return; }
        // 🎧 Prises : un audio enregistré seul, écouté puis accepté (ou à refaire).
        if (b.dataset.vsAudioAccept || b.dataset.vsAudioRedo !== undefined) {
            const rec = this.ctx?.rec;
            if (!rec || this.locked()) return;
            b.disabled = true;
            try {
                if (b.dataset.vsAudioAccept) await rec.accept([b.dataset.vsAudioAccept]);
                else if (b.dataset.vsAudioRedo) await rec.version(Number(b.dataset.vsAudioRedo), 'delete');
            } catch (err) { b.disabled = false; this.render(err.message); return; }
            this.render();
            if (this.pos < this.ids.length - 1) setTimeout(() => this.move(1, { force: true }), 600);
            return;
        }
        if (b.dataset.vsNav) { this.move(Number(b.dataset.vsNav)); return; }
        if (b.hasAttribute('data-vs-goto')) { this.ctx?.goStep?.(this.step); this.dialog.close(); return; }
        if (b.dataset.vsCopy !== undefined) { AdditionList.copy(this.ereoCopies?.[Number(b.dataset.vsCopy)] || '', b); return; }
        if (b.dataset.vsPc) {
            if (this.locked()) return;
            const entry = this.entry();
            b.disabled = true;
            await EreoCorrections.act(entry.id, b.dataset.vsPc);
            this.render();
            // Traitée (faite, rejetée) : la suivante.
            const el = EreoCorrections.item(entry.id);
            if (el && !['attente', 'todo'].includes(el.dataset.status) && this.pos < this.ids.length - 1) {
                setTimeout(() => this.move(1, { force: true }), 600);
            }
            return;
        }
        if (b.dataset.vs === 'edit') { this.editing = true; this.render(); return; }
        if (b.dataset.vs === 'cancel') { this.editing = false; this.commenting = false; this.render(); return; }
        if (b.dataset.vs === 'comment') { this.commenting = true; this.editing = false; this.render(); return; }
        if (this.locked()) return;
        const a = this.current();
        if (!a) return;
        if (b.dataset.vsStatus) return this.decide(a, b.dataset.vsStatus, b);
        if (b.dataset.vs === 'save') return this.save(a, b);
        if (b.dataset.vs === 'send-comment') return this.comment(a, b);
        if (b.dataset.vsRemark) return this.remark(a, b);
    }

    async run(button, label, task) {
        this.busy = true;
        try {
            await AdditionList.whileBusy(button, label, task);
        } catch (err) {
            this.render(`Échec : ${err.message}`);
        } finally {
            this.busy = false;
        }
    }

    /** Par la table (upsert) : les étapes d'enregistrement suivent -- un ajout
     *  validé ici passe « À enregistrer » sans recharger la page. */
    replace(addition) {
        this.table.upsert(addition);
    }

    async decide(a, status, button) {
        if (status === 'validated' && !AdditionList.confirmReadings([a])) return;
        const done = { validated: '✓ Validé', rejected: '✕ Rejeté', draft: '↺ Renvoyé en brouillon', review: '↑ Remis à valider' };
        await this.run(button, '…', async () => {
            const data = await AdditionList.request(`${AdditionList.API}${a.id}`, { status });
            this.replace(data.addition);
            this.render(done[status] || 'Enregistré');
        });
        // On to the next item, once the change has been seen.
        if (this.current()?.status === status && this.pos < this.ids.length - 1) {
            setTimeout(() => this.move(1, { force: true }), 600);
        }
    }

    async save(a, button) {
        const values = {};
        this.card.querySelectorAll('[data-vs-field]').forEach((input) => { values[input.dataset.vsField] = input.value; });
        await this.run(button, 'Enregistrement…', async () => {
            const data = await AdditionList.request(`${AdditionList.API}${a.id}`, values);
            this.editing = false;
        this.commenting = false;
            this.replace(data.addition);
            this.render('✓ Correction enregistrée');
        });
    }

    /** 💬 A person's comment on this addition (as the table's 💬). */
    async comment(a, button) {
        const text = this.card.querySelector('[data-vs-comment]')?.value.trim();
        if (!text) return;
        await this.run(button, 'Envoi…', async () => {
            const data = await AdditionList.request(ValidationTable.COMMENTS_API, { target_type: 'addition', target_id: a.id, text });
            this.table.comments.unshift(data.comment);
            this.commenting = false;
            this.table.render();
            this.render('✓ Commentaire ajouté');
        });
    }

    async remark(a, button) {
        await this.run(button, '…', async () => {
            const data = await AdditionList.request(`${ValidationTable.COMMENTS_API}/${button.dataset.cid}`, { action: button.dataset.vsRemark });
            this.table.comments = this.table.comments.map((c) => (c.id === data.comment.id ? data.comment : c));
            if (data.addition) this.replace(data.addition); else this.table.render();
            this.render(button.dataset.vsRemark === 'apply' ? AdditionList.appliedMessage(data.comment) : 'Remarque écartée');
        });
    }
}

/* Import of a text document (importer.py), on the Validation page: the
   server reads the file, the AI reads a free text chunk by chunk, every
   entry is checked, and the editor ticks what to propose "À valider". */
class DocumentImport {
    static STATES = {
        new: 'nouveau', known: 'déjà au lexique', proposed: 'déjà proposé',
        rejected: 'déjà rejeté', duplicate: 'en double dans le fichier',
    };

    /** `table`: the Validation table to add the proposed words to, or null
     *  on the import page (a link to Validation is shown instead). */
    constructor(table = null, validationUrl = '/validation/') {
        this.table = table;
        this.validationUrl = validationUrl;
        const $ = (id) => document.getElementById(id);
        this.form = $('import-form');
        this.file = $('import-file');
        this.status = $('import-status');
        this.result = $('import-result');
        this.reset();
        this.form.addEventListener('submit', (event) => { event.preventDefault(); this.analyse(); });
        // 📋 A pasted text, read by the AI.
        this.paste = $('import-paste');
        $('import-paste-go')?.addEventListener('click', (event) => this.analysePaste(event.currentTarget));
        this.paste?.addEventListener('input', () => {
            const han = (this.paste.value.match(/\p{Script=Han}/gu) || []).length;
            const count = $('import-paste-count');
            if (count) count.textContent = this.paste.value.trim() ? `${this.paste.value.length} signes, ${han} caractères chinois` : '';
        });
        this.result.addEventListener('change', (event) => {
            const box = event.target.closest('[data-pick]');
            if (box) { this.entries[Number(box.dataset.pick)].picked = box.checked; this.renderSummary(); }
            const name = event.target.closest('[data-source-name]');
            if (name) this.sourceName = name.value.trim();
        });
        this.result.addEventListener('click', (event) => {
            if (event.target.closest('[data-propose]')) this.propose(event.target.closest('[data-propose]'));
            if (event.target.closest('[data-languages]')) this.checkLanguages(event.target.closest('[data-languages]'));
            if (event.target.closest('[data-map-apply]')) this.applyMapping(event.target.closest('[data-map-apply]'));
            if (event.target.closest('[data-define]')) this.define(event.target.closest('[data-define]'));
            if (event.target.closest('[data-read-all]')) this.readAllWithAi(event.target.closest('[data-read-all]'));
            const kindTab = event.target.closest('[data-import-kind]');
            if (kindTab) { this.kindTab = kindTab.dataset.importKind; this.render(); }
        });
    }

    /** "Chappell_Lamarre_mots.tsv" -> "Chappell Lamarre" (as migration 0026). */
    static sourceName(filename) {
        return filename.replace(/\.[A-Za-z0-9]{2,4}$/, '').replace(/[_-]+(mots|words|texte|extraction|ocr)$/i, '')
            .replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
    }

    reset() {
        this.kindTab = null;
        this.sourceName = '';
        this.doc = null;
        this.entries = [];
        this.result.innerHTML = '';
    }

    setStatus(message, isError = false) {
        this.status.textContent = message;
        this.status.className = `text-sm ${isError ? 'text-red-700' : 'text-gray-700'}`;
    }

    async post(url, body) {
        const isForm = body instanceof FormData;
        const response = await fetch(url, {
            method: 'POST', body: isForm ? body : JSON.stringify(body),
            headers: { 'X-CSRFToken': AdditionList.getCsrfToken(), ...(isForm ? {} : { 'Content-Type': 'application/json' }) },
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || `Erreur ${response.status}`);
        if (data.warning) AdditionList.warn(data.warning);
        return data;
    }

    /** « Importer : mots et expressions / mots / expressions » (page Importer). */
    static want() {
        return document.querySelector('input[name="import-want"]:checked')?.value || 'all';
    }

    add(candidates) {
        const seen = new Set(this.entries.map((e) => e.hanzi.replace(/\s+/g, '')));
        const want = DocumentImport.want();
        candidates.forEach((c) => {
            // What was not asked for is left out.
            if ((want === 'words' && c.kind === 'expression') || (want === 'expressions' && c.kind !== 'expression')) return;
            const key = c.hanzi.replace(/\s+/g, '');
            if (c.state === 'new' && seen.has(key)) c.state = 'duplicate';
            seen.add(key);
            this.entries.push({ ...c, picked: c.state === 'new' });
        });
    }

    /** Lights up the mode cards used (page Importer): table, lines, candidates, ai. */
    static showModes(...modes) {
        document.querySelectorAll('[data-import-mode]').forEach((el) => el.classList.toggle('is-on', modes.includes(el.dataset.importMode)));
    }

    async analyse() {
        const file = this.file.files[0];
        if (!file) return;
        this.reset();
        DocumentImport.showModes();
        const button = this.form.querySelector('button');
        await AdditionList.whileBusy(button, 'Lecture…', async () => {
            try {
                const body = new FormData();
                body.append('file', file);
                const data = await this.post('/api/import/analyse', body);
                this.doc = data;
                if (data.kind === 'table') {
                    DocumentImport.showModes('table');
                    this.add(data.candidates);
                    this.setStatus(`Tableau lu${data.used_ai ? ' (colonnes reconnues par l’IA)' : ' sans IA'} : ${data.candidates.length} entrée(s)`
                        + `${data.candidates[0]?.romanization ? ` · romanisation reconnue : ${data.candidates[0].romanization}` : ''}.`);
                    this.render();
                    await this.checkLanguages();
                    return;
                }
                if (data.kind === 'mapping') {
                    DocumentImport.showModes('table');
                    // No recognised header: the editor says which column is which.
                    this.setStatus('Colonnes non reconnues : indiquez ce que contient chaque colonne (sans IA).');
                    this.renderMapping(data);
                    return;
                }
                // A text, read without the AI: the lines a template reads, and candidate words.
                DocumentImport.showModes(...(Object.keys(data.templates || {}).length ? ['lines'] : []), ...(data.shortlist ? ['candidates'] : []));
                this.add(data.candidates);
                const read = Object.entries(data.templates || {}).map(([t, n]) => `${n} « ${t} »`).join(', ');
                this.setStatus(`Texte lu sans IA : ${read || 'aucune ligne de vocabulaire reconnue'}`
                    + `${data.shortlist ? ` · ${data.shortlist} mot${data.shortlist > 1 ? 's' : ''} candidat${data.shortlist > 1 ? 's' : ''} (sens à trouver)` : ''}.`);
                this.render();
                await this.checkLanguages();
            } catch (err) {
                this.setStatus(`Échec : ${err.message}`, true);
            }
        });
    }

    /** The columns of a table without recognised headers: one menu per
     *  column, prefilled by the server's guess -- or by what was chosen for
     *  this source before (kept in this browser). */
    renderMapping(data) {
        const esc = AdditionList.escapeHtml;
        const FIELDS = [['', '— ignorer —'], ['hanzi', 'Caractères'], ['pinyin', 'Lecture'], ['french', 'Français'],
            ['english', 'Anglais'], ['themes', 'Thème'], ['type', 'Type (mot / expression)'], ['page', 'Page'],
            ['source_sense', 'Sens (autre langue)'], ['remark', 'Remarque'], ['origin', 'Source (par ligne)']];
        const key = `import-columns:${DocumentImport.sourceName(data.filename || '')}:${data.width}`;
        let saved = null;
        try { saved = JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { saved = null; }
        const chosen = {};
        Object.entries((saved && saved.columns) || data.guess || {}).forEach(([f, c]) => { chosen[c] = f; });
        const header = saved ? !!saved.header : false;
        this.mapping = { key, data };
        this.result.innerHTML = `<div class="vt-import-map">
            <label class="text-sm"><input type="checkbox" data-map-header ${header ? 'checked' : ''}> La première ligne est une en-tête</label>
            <div class="vt-wrap"><table class="vt-table no-auto-csv"><thead><tr>${Array.from({ length: data.width }, (_, c) => `<th>
              <select data-map-col="${c}" aria-label="Colonne ${c + 1}">${FIELDS.map(([f, l]) => `<option value="${f}" ${chosen[c] === f ? 'selected' : ''}>${l}</option>`).join('')}</select></th>`).join('')}</tr></thead>
              <tbody>${data.preview.map((r) => `<tr>${Array.from({ length: data.width }, (_, c) => `<td>${esc(r[c] || '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
            <button type="button" class="saisie-btn saisie-btn-review" data-map-apply>Lire le tableau avec ces colonnes</button>
          </div>`;
    }

    async applyMapping(button) {
        const columns = {};
        this.result.querySelectorAll('[data-map-col]').forEach((sel) => { if (sel.value) columns[sel.value] = Number(sel.dataset.mapCol); });
        const header = !!this.result.querySelector('[data-map-header]')?.checked;
        if (!('hanzi' in columns)) { this.setStatus('Indiquez au moins la colonne des caractères.', true); return; }
        try { localStorage.setItem(this.mapping.key, JSON.stringify({ columns, header })); } catch (e) { /* private mode */ }
        await AdditionList.whileBusy(button, 'Lecture…', async () => {
            try {
                const data = await this.post(`/api/import/${this.doc.document}/colonnes`, { columns, header });
                this.entries = [];
                this.add(data.candidates);
                this.setStatus(`Tableau lu sans IA : ${data.candidates.length} entrée(s).`);
                this.render();
                await this.checkLanguages();
            } catch (err) {
                this.setStatus(`Échec : ${err.message}`, true);
            }
        });
    }

    /** Candidate words (no meaning yet) the AI may define -- a short list, not the text. */
    toDefine() {
        return this.entries.filter((e) => e.template === 'candidat' && !e.defined && !e.french && !e.english && e.state === 'new');
    }

    async define(button) {
        const todo = this.toDefine();
        if (!todo.length) return;
        await AdditionList.whileBusy(button, 'L’IA définit…', async () => {
            try {
                for (let start = 0; start < todo.length; start += 60) {
                    const batch = todo.slice(start, start + 60);
                    const data = await this.post('/api/import/definir', { entries: batch.map((e) => ({ hanzi: e.hanzi, context: e.context || '' })) });
                    batch.forEach((e, i) => {
                        const r = data.entries[i];
                        e.defined = true;
                        e.french = r.french;
                        e.english = r.english;
                        e.ai_fields = ['french', 'english'];
                        if (!r.keep) { e.picked = false; e.reading_note = [e.reading_note, 'pas un mot selon l’IA'].filter(Boolean).join(' ; '); }
                    });
                }
                const kept = todo.filter((e) => e.picked).length;
                this.setStatus(`L’IA a défini ${todo.length} candidat${todo.length > 1 ? 's' : ''} (${kept} retenu${kept > 1 ? 's' : ''}) : vérifiez avant de proposer.`);
            } catch (err) {
                this.setStatus(`Échec : ${err.message}`, true);
            }
            this.render();
        });
    }

    /** 📋 A pasted text: saved as a document, then read by the AI part by part. */
    async analysePaste(button) {
        const text = this.paste?.value || '';
        if (!text.trim()) { this.setStatus('Collez d’abord un texte.', true); return; }
        this.reset();
        const name = document.getElementById('import-paste-name')?.value.trim() || '';
        this.sourceName = name;
        try {
            this.doc = await this.post('/api/import/texte', { text, name });
        } catch (err) {
            this.setStatus(`Échec : ${err.message}`, true);
            return;
        }
        if (!this.doc.chunks) {
            this.setStatus('Rien de nouveau à lire : chaque ligne en caractères chinois n’a que des mots déjà dans le lexique.');
            return;
        }
        await this.readAllWithAi(button, { confirm: false, mode: 'paste' });
    }

    /** The old way, on demand only: the AI reads the whole text, by parts. */
    async readAllWithAi(button, { confirm = true, mode = 'ai' } = {}) {
        const data = this.doc;
        if (!data?.chunks) return;
        if (confirm && !window.confirm(`L’IA va lire tout le texte (${data.chunks} partie${data.chunks > 1 ? 's' : ''}) : c’est la lecture la plus coûteuse. Continuer ?`)) return;
        DocumentImport.showModes(mode);
        await AdditionList.whileBusy(button, 'L’IA lit…', async () => {
            try {
                for (let n = 0; n < data.chunks; n += 1) {
                    this.setStatus(`L’IA lit le texte : partie ${n + 1} sur ${data.chunks}…`);
                    const part = await this.post(`/api/import/${data.document}/extraire`, { chunk: n, want: DocumentImport.want() });
                    this.add(part.candidates);
                    this.render();
                }
                data.readAll = true;   // read once: no « Lire tout le texte » button any more
                this.setStatus(`Texte lu par l’IA (${data.chunks} partie${data.chunks > 1 ? 's' : ''}) : ${this.entries.length} entrée(s).`);
                this.render();
                await this.checkLanguages();
            } catch (err) {
                this.setStatus(`Échec : ${err.message}`, true);
            }
            this.render();
        });
    }

    renderSummary() {
        const summary = this.result.querySelector('[data-summary]');
        const button = this.result.querySelector('[data-propose]');
        if (!summary || !button) return;
        const counts = {};
        this.entries.forEach((e) => { counts[e.state] = (counts[e.state] || 0) + 1; });
        summary.innerHTML = Object.entries(counts).map(([state, n]) =>
            `<span class="vt-state vt-state-${state}">${n} ${DocumentImport.STATES[state] || state}</span>`).join(' ');
        const picked = this.entries.filter((e) => e.picked).length;
        button.textContent = `📝 Ajouter ${picked} mot${picked > 1 ? 's' : ''} aux brouillons`;
        button.disabled = !picked;
        const check = this.result.querySelector('[data-languages]');
        if (check) check.hidden = !this.toCheck().length;
    }

    /** Ticked entries whose French and English the AI has not checked yet. */
    toCheck() {
        return this.entries.filter((e) => e.picked && !e.checked && (e.french || e.english || e.source_sense));
    }

    /** French really in French, English really in English, the missing one
     *  translated: the AI, in batches (run after each analysis). */
    async checkLanguages(button = null) {
        const todo = this.toCheck();
        if (!todo.length) return;
        const BATCH = 60;
        const run = async () => {
            try {
                for (let start = 0; start < todo.length; start += BATCH) {
                    const batch = todo.slice(start, start + BATCH);
                    this.setStatus(`L’IA vérifie le français et l’anglais : ${start + 1}–${start + batch.length} sur ${todo.length}…`);
                    const data = await this.post('/api/import/langues', {
                        entries: batch.map((e) => ({ hanzi: e.hanzi, french: e.french || '', english: e.english || '',
                            source_sense: e.source_sense || '', remark: e.remark || '' })),
                    });
                    batch.forEach((e, i) => {
                        const r = data.entries[i];
                        e.french = r.french;
                        e.english = r.english;
                        e.ai_fields = [...new Set([...(e.ai_fields || []), ...r.changed])];
                        e.checked = true;
                    });
                    this.render();
                }
                const n = todo.filter((e) => e.ai_fields?.length).length;
                this.setStatus(`Français et anglais vérifiés : ${n} sens traduit${n > 1 ? 's' : ''} par l’IA (badge IA), à relire avant de proposer.`);
            } catch (err) {
                this.setStatus(`Vérification FR / EN impossible : ${err.message}. Vous pouvez réessayer.`, true);
            }
            this.render();
        };
        if (button) await AdditionList.whileBusy(button, 'Vérification…', run);
        else await run();
    }

    render() {
        const esc = AdditionList.escapeHtml;
        if (!this.entries.length) { this.result.innerHTML = ''; return; }
        // The tab with entries first (words, unless the document has none).
        if (!this.kindTab) this.kindTab = this.entries.some((e) => e.kind !== 'expression') ? 'word' : 'expression';
        this.result.innerHTML = `
            <label class="vt-import-source">Source <input type="text" data-source-name maxlength="200"
                value="${esc(this.sourceName || DocumentImport.sourceName(this.doc?.filename || ''))}"
                placeholder="Livre, auteur, page web…" title="Nom de la source, enregistré avec chaque mot : filtre « Origine » de la validation"></label>
            <div class="vt-import-summary"><span data-summary></span>
              <button type="button" class="saisie-btn saisie-btn-lg" data-languages hidden>✨ Vérifier FR / EN</button>
              ${this.toDefine().length ? `<button type="button" class="saisie-btn saisie-btn-lg saisie-btn-ai" data-define>✨ Définir les ${this.toDefine().length} candidats (IA)</button>` : ''}
              ${this.doc?.kind === 'text' && this.doc.chunks && this.doc.ai_enabled && !this.doc.readAll ? `<button type="button" class="saisie-btn saisie-btn-lg saisie-btn-neutral" data-read-all
                  title="La lecture la plus coûteuse : tout le texte passe par l’IA">Lire tout le texte avec l’IA (${this.doc.chunks} partie${this.doc.chunks > 1 ? 's' : ''})</button>` : ''}
              <button type="button" class="saisie-btn saisie-btn-lg saisie-btn-review" data-propose></button></div>
            <div class="vt-kinds" role="tablist" aria-label="Mots ou expressions">${AdditionList.kindTabs(this.kindTab, {
                word: this.entries.filter((e) => e.kind !== 'expression').length,
                expression: this.entries.filter((e) => e.kind === 'expression').length }, 'data-import-kind')}</div>
            <div class="vt-wrap"><table class="vt-table vt-import-table no-auto-csv">
              <thead><tr><th class="vt-check"><span class="sr-only">Proposer</span></th><th class="vt-hk">Caractères</th><th class="vt-hk">Pinyin</th>
                <th>Français</th><th class="vt-type">Thème</th><th class="vt-who">Origine</th><th class="vt-st">État</th></tr></thead>
              <tbody>${this.entries.map((e, i) => ((e.kind === 'expression') !== (this.kindTab === 'expression') ? '' : `<tr class="${e.state === 'new' ? '' : 'is-off'}">
                <td class="vt-check"><input type="checkbox" data-pick="${i}" ${e.picked ? 'checked' : ''} ${e.state === 'new' ? '' : 'disabled'}
                    aria-label="Proposer ${esc(e.hanzi)}"></td>
                ${AdditionList.entryCells({ hanzi: e.hanzi, pinyin: e.reading, french: e.french, english: e.english,
                    kind: e.kind, themes: e.themes }, { import: true, docHanzi: e.document_hanzi, rawPinyin: e.pinyin, warn: e.reading_note,
                    aiFrench: e.translated || e.ai_fields?.includes('french'), aiEnglish: e.ai_fields?.includes('english') })}
                <td class="vt-meta vt-who"${e.remark || e.source_sense ? ` title="${esc([e.source_sense, e.remark].filter(Boolean).join(' — '))}"` : ''}>${esc(e.location)}</td>
                <td class="vt-st"><span class="vt-state vt-state-${esc(e.state)}">${esc(DocumentImport.STATES[e.state] || e.state)}</span></td>
              </tr>`)).join('')}</tbody></table></div>`;
        this.renderSummary();
    }

    async propose(button) {
        const entries = this.entries.filter((e) => e.picked).map((e) => ({
            hanzi: e.hanzi, document_hanzi: e.document_hanzi || '', pinyin: e.pinyin || e.reading || '', french: e.french || '', english: e.english || '',
            themes: e.themes || '', location: e.location || '', translated: !!e.translated, ai_fields: e.ai_fields || [],
            source_sense: e.source_sense || '', remark: e.remark || '', type: e.type || '', origin: e.origin || '',
        }));
        if (!entries.length || !this.doc) return;
        await AdditionList.whileBusy(button, 'Envoi…', async () => {
            try {
                const source = this.result.querySelector('[data-source-name]')?.value.trim() || '';
                const data = await this.post(`/api/import/${this.doc.document}/proposer`, { entries, source });
                if (this.table) {
                    data.additions.forEach((a) => this.table.additions.unshift(a));
                    this.table.render();
                    this.table.flash(data.additions.map((a) => a.id));
                }
                const n = data.additions.length;
                const origin = data.additions[0]?.source || source;
                this.setStatus(`✓ ${n} mot${n > 1 ? 's' : ''} ajouté${n > 1 ? 's' : ''} aux brouillons${data.skipped ? ` (${data.skipped} ignoré${data.skipped > 1 ? 's' : ''} : déjà connus)` : ''}.`);
                if (!this.table && n) {
                    const url = `${this.validationUrl}?etape=brouillons&origine=${encodeURIComponent(origin)}`;
                    this.status.insertAdjacentHTML('beforeend', ` <a class="underline font-semibold" href="${AdditionList.escapeHtml(url)}">Voir dans Suivi › Brouillons →</a>`);
                }
                this.reset();
                this.form.reset();
            } catch (err) {
                this.setStatus(`Échec : ${err.message}`, true);
            }
        });
    }
}

/* « Brouillons »: every draft, whoever wrote it (the AI's are on its own
   page), edited in place, then proposed to Validation or deleted. */
document.addEventListener('DOMContentLoaded', () => {
    const root = document.getElementById('drafts-page');
    if (!root) return;
    const $ = (id) => document.getElementById(id);
    const table = new ValidationTable({
        list: $('validation-rows'), search: $('saisie-search'), filters: null,
        all: $('validation-all'), bar: $('validation-bar'), count: $('validation-count'), status: $('validation-status'),
        facets: $('vt-facets'), more: $('vt-more'), filter: 'all', inlineEdit: true,
        scope: (a) => a.status === 'draft' && !a.ai_pending,
        empty: 'Aucun brouillon.',
        onEdit: (a) => { window.location.href = `${root.dataset.saisieUrl}?modifier=${a.id}`; },
    });
    table.saisieUrl = root.dataset.saisieUrl;
    window.validationTable = table;
    table.load();
});

/* 🤖 The AI generator (Saisie › Importer): its suggestions arrive as the
   AI's drafts in `table`, to sort, correct, then keep or set aside. */
function mountAiGenerator(root, table) {
    const $ = (id) => document.getElementById(id);
    if (!root || !$('ai-mode')) return;
    // « Source d'inspiration »: one selector; each source shows its own inputs
    // (data-src) and says what costs AI.
    const mode = $('ai-mode');
    const SOURCES = {
        missing: ['Mots vus dans les expressions du lexique et les transcriptions, absents du lexique (repérés sans IA).',
            '🤖 IA : 1 appel par lot de 10 (choisit la lecture parmi celles du lexique, traduit).'],
        expressions: ['Expressions faites uniquement de mots du lexique, dans le thème choisi (ou au hasard).',
            '🤖 IA : 1 appel par lot de 10 (compose et traduit ; caractères et lectures viennent du lexique).'],
        char: ['Mots contenant ce caractère : d’abord ceux vus dans les données du site (corpus, pages de Rey), puis des composés courants proposés par l’IA. Chaque lecture est vérifiée avec le lexique.',
            '🤖 IA : 1 appel par lot de 10. Aperçu (données du site seules) gratuit.'],
        rey: ['Mots des pages du dictionnaire de Rey (1926) déjà lues, absents du lexique (repérés sans IA) ; le sens français de Rey sert de contexte.',
            '🤖 IA : 1 appel par lot de 10 (lecture Wenfa, traduction). Aperçu gratuit.'],
        hakkadict: ['Le 客家話大辭典 (hakkadictionary.com) pour ce caractère : ses lectures et sens, puis les mots parlés 〈…〉 qu’il cite (les mots littéraires 〔…〕 sont écartés). Le pinyin Wenfa est déduit du lexique. Cochez les mots utiles.',
            'Recherche gratuite ; 🤖 IA seulement pour traduire les mots cochés.'],
        text: ['Les mots d’un texte collé absents du lexique : le texte est découpé avec les mots du lexique (sans IA) ; les caractères restants forment les mots candidats.',
            '🤖 IA : 1 appel par lot de 10 (lecture, traduction). Aperçu gratuit.'],
    };
    const syncSource = () => {
        root.querySelectorAll('[data-src]').forEach((el) => {
            el.hidden = !el.dataset.src.split(' ').includes(mode.value);
        });
        $('ai-src-help').textContent = SOURCES[mode.value][0];
        $('ai-cost').textContent = SOURCES[mode.value][1];
        $('ai-preview-result').innerHTML = '';
        if (mode.value !== 'hakkadict') { hd.data = null; renderHd(); }
    };
    const sourceInput = () => ({ mode: mode.value, theme: $('ai-theme').value, char: $('hd-q').value.trim(), text: $('ai-text').value });
    const sourceReady = () => {
        if (['char', 'hakkadict'].includes(mode.value) && !$('hd-q').value.trim()) { $('hd-q').focus(); table.setStatus('Indiquez un caractère.', true); return false; }
        if (mode.value === 'text' && !$('ai-text').value.trim()) { $('ai-text').focus(); table.setStatus('Collez un texte.', true); return false; }
        return true;
    };
    mode.addEventListener('change', () => { syncSource(); table.setStatus(''); });
    $('ai-preview').addEventListener('click', async (event) => {
        if (!sourceReady()) return;
        await AdditionList.whileBusy(event.currentTarget, 'Recherche…', async () => {
            try {
                const data = await AdditionList.request('/api/ia/mots', { ...sourceInput(), preview: true });
                const n = data.candidates.length;
                $('ai-preview-result').innerHTML = n
                    ? `<p class="text-sm">👁 ${n}${n >= 50 ? '+' : ''} mot${n > 1 ? 's' : ''} absent${n > 1 ? 's' : ''} du lexique (sans IA) : <span class="hanzi">${
                        data.candidates.map((c) => `${esc(c.hanzi)}${c.seen > 1 ? `<small class="vt-sub">×${c.seen}</small>` : ''}`).join(' · ')}</span></p>`
                    : `<p class="text-sm">👁 Aucun mot absent du lexique dans cette source${mode.value === 'char' ? ' : « Générer » laissera l’IA proposer des composés courants' : ''}.</p>`;
                table.setStatus('');
            } catch (err) {
                table.setStatus(`Échec : ${err.message}`, true);
            }
        });
    });
    // 📖 hakkadictionary.com: a character's words, ticked, become the AI's drafts.
    const hd = { data: null };
    const esc = AdditionList.escapeHtml;
    const renderHd = () => {
        const box = $('hd-result');
        const d = hd.data;
        if (!d) { box.innerHTML = ''; return; }
        const fresh = d.words.filter((w) => !w.known);
        box.innerHTML = `<div class="hd-box">
            ${d.entries.map((e) => `<div class="hd-entry"><b>${esc((typeof Romanization !== 'undefined' ? Romanization.superscript(e.reading) : e.reading))}</b> ${esc((e.senses || []).join(' ; ') || e.text).slice(0, 300)}</div>`).join('')}
            <div class="hd-bar"><span class="text-sm">${d.words.length} mot${d.words.length > 1 ? 's' : ''} cité${d.words.length > 1 ? 's' : ''}, ${fresh.length} absent${fresh.length > 1 ? 's' : ''} du lexique</span>
              <button type="button" class="saisie-btn saisie-btn-ai" id="hd-create"></button></div>
            <div class="vt-wrap"><table class="vt-table no-auto-csv"><thead><tr><th class="vt-check"></th><th class="vt-hk">Caractères</th><th class="vt-hk">Pinyin</th>
              <th>Sens (dictionnaire)</th><th class="vt-st">État</th></tr></thead><tbody>
            ${d.words.map((w, i) => `<tr class="${w.known ? 'is-off' : ''}">
              <td class="vt-check"><input type="checkbox" data-hd="${i}" ${w.known ? 'disabled' : (w.picked ? 'checked' : '')} aria-label="Retenir ${esc(w.hanzi)}"></td>
              <td class="hanzi vt-hanzi">${esc(w.hanzi)}${w.trad !== w.hanzi ? `<small class="vt-sub">${esc(w.trad)}</small>` : ''}</td>
              <td class="vt-pinyin">${w.pinyin ? esc(AdditionList.platformPinyin(w.pinyin)) : '<i>—</i>'}${w.note ? `<div class="vt-warn">${esc(w.note)}</div>` : ''}</td>
              <td class="vt-french" lang="zh">${esc(w.definition)}</td>
              <td class="vt-st">${w.known ? 'dans le lexique' : 'nouveau'}</td></tr>`).join('')}
            </tbody></table></div>
            <p class="vt-sub hd-credit">Source : <span lang="zh">客家話大辭典（寶安腔）</span>, 陳志明 —
              <a class="underline" href="https://www.hakkadictionary.com/zh-tw/hakkadict/" target="_blank" rel="noopener">hakkadictionary.com</a>${d.page
                ? ` (<a class="underline" href="${esc(d.page)}" target="_blank" rel="noopener">page de ce caractère ↗</a>)` : ''}.
              Cité à titre de référence ; les suggestions créées gardent cette source.</p></div>`;
        const picked = d.words.filter((w) => w.picked).length;
        $('hd-create').textContent = `🤖 Créer ${picked} suggestion${picked > 1 ? 's' : ''} (traduites par l’IA)`;
        $('hd-create').disabled = !picked;
    };
    const searchHd = async () => {
        const q = $('hd-q').value.trim();
        if (!q) return;
        await AdditionList.whileBusy($('hd-go'), 'Recherche…', async () => {
            try {
                hd.data = await AdditionList.request(`/api/hakkadict?q=${encodeURIComponent(q)}`);
                // Ticked by default: new words with a reading.
                hd.data.words.forEach((w) => { w.picked = !w.known && !!w.pinyin; });
                table.setStatus('');
            } catch (err) {
                hd.data = null;
                table.setStatus(`Échec : ${err.message}`, true);
            }
            renderHd();
        });
    };
    syncSource();
    $('hd-go')?.addEventListener('click', searchHd);
    $('hd-q')?.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        (mode.value === 'hakkadict' ? $('hd-go') : $('ai-generate')).click();
    });
    $('hd-result')?.addEventListener('change', (e) => {
        const box = e.target.closest('[data-hd]');
        if (!box || !hd.data) return;
        hd.data.words[Number(box.dataset.hd)].picked = box.checked;
        renderHd();
    });
    $('hd-result')?.addEventListener('click', async (e) => {
        const button = e.target.closest('#hd-create');
        if (!button || !hd.data) return;
        const words = hd.data.words.filter((w) => w.picked);
        await AdditionList.whileBusy(button, 'L’IA traduit…', async () => {
            try {
                const data = await AdditionList.request('/api/hakkadict/brouillons', { char: hd.data.char, words });
                data.additions.forEach((a) => table.additions.unshift(a));
                table.render();
                table.flash(data.additions.map((a) => a.id));
                words.forEach((w) => { w.known = true; w.picked = false; });
                table.setStatus(`📖 ${data.additions.length} suggestion${data.additions.length > 1 ? 's' : ''} depuis hakkadictionary.com : vérifiez, puis proposez à la validation.`);
            } catch (err) {
                table.setStatus(`Échec : ${err.message}`, true);
            }
            renderHd();
        });
    });

    $('ai-generate').addEventListener('click', async (event) => {
        const button = event.currentTarget;
        if (!sourceReady()) return;
        const wanted = Math.max(1, Math.min(50, Number($('ai-count').value) || 5));
        const PER_REQUEST = 10;
        table.setStatus('');
        await AdditionList.whileBusy(button, 'L’IA cherche…', async () => {
            const added = [];
            try {
                while (added.length < wanted) {
                    const count = Math.min(PER_REQUEST, wanted - added.length);
                    table.setStatus(`🤖 L’IA cherche : ${added.length} sur ${wanted}…`);
                    const data = await AdditionList.request('/api/ia/mots', { ...sourceInput(), count, draft: true });
                    data.additions.forEach((a) => table.additions.unshift(a));
                    added.push(...data.additions);
                    table.render();
                    if (!data.additions.length) break;
                }
                table.flash(added.map((a) => a.id));
                table.setStatus(added.length ? `🤖 ${added.length} suggestion${added.length > 1 ? 's' : ''} : triez, corrigez, puis proposez à la validation.`
                    : '🤖 L’IA n’a rien trouvé de nouveau à proposer.');
            } catch (err) {
                table.setStatus(`Échec : ${err.message}${added.length ? ` (${added.length} déjà générée${added.length > 1 ? 's' : ''})` : ''}`, true);
            }
        });
    });
}

document.addEventListener('DOMContentLoaded', () => {
    const root = document.getElementById('validation-page');
    if (!root) return;
    const $ = (id) => document.getElementById(id);
    let openSaisie = null;              // « ✎ Saisir » (plus bas)
    const table = new ValidationTable({
        list: $('validation-rows'), search: $('saisie-search'), filters: $('saisie-filters'),
        all: $('validation-all'), bar: $('validation-bar'), count: $('validation-count'), status: $('validation-status'),
        facets: $('vt-facets'), more: $('vt-more'), inlineEdit: true,
        // The AI's drafts are sorted in Saisie › Brouillons (origin « 🤖 IA »).
        scope: (a) => !(a.ai_pending && a.status === 'draft'),
        // ?etape=brouillons (the old « Brouillons » page) opens that step.
        filter: ({ brouillons: 'draft', valides: 'validated', 'sur-ereo': 'on_platform', rejetes: 'rejected' })[new URLSearchParams(location.search).get('etape')] || 'review',
        empty: 'Rien à afficher à cette étape.',
        onEdit: (a) => {
            // Dans la page : le formulaire de la Saisie (pastille « ✎ Saisir »).
            if ($('saisie-frame')) { openSaisie(a.id); return; }
            // The Saisie then goes through this table: its rows, and back to this step.
            const steps = { draft: 'brouillons', validated: 'valides', on_platform: 'sur-ereo', rejected: 'rejetes', review: 'a-valider' };
            const labels = { draft: 'Brouillons', review: 'À valider', validated: 'Validés', on_platform: 'Sur e-reo', rejected: 'Rejetés' };
            const ids = table.visible().map((x) => x.id);
            AdditionList.rememberReview(ids.includes(a.id) ? ids : [a.id],
                `${location.pathname}${steps[table.filter] ? `?etape=${steps[table.filter]}` : ''}`, labels[table.filter] || 'Suivi');
            window.location.href = `${root.dataset.saisieUrl}?modifier=${a.id}`;
        },
    });
    table.saisieUrl = root.dataset.saisieUrl;
    window.validationTable = table;
    table.el.filters?.querySelectorAll('[data-filter]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.filter === table.filter)));
    table.loaded = table.load();
    if (document.getElementById('vs-dialog')) window.validationShow = new ValidationShow(table);
    if (document.getElementById('import-form')) window.documentImport = new DocumentImport(table);
    // « Validés » : un ajout identique à une entrée du lexique (mêmes caractères,
    // même pinyin, un sens commun) qui n'y a jamais été relié -- reçu par e-reo
    // avant que l'import sache les relier, ou déjà présent : il y est déjà. Un
    // validateur les passe « Sur e-reo » (addition_duplicates.lexicon_twins) :
    // ils sortent de « Validés » et du prochain export.
    const twinsBox = $('vt-twins');
    let twins = [];
    const showTwins = () => {
        if (!twinsBox) return;
        const waiting = new Set(table.additions.filter((a) => a.status === 'validated' && !a.on_platform).map((a) => a.id));
        const list = twins.filter((t) => waiting.has(t.id));
        twinsBox.hidden = table.filter !== 'validated' || !list.length;
        if (twinsBox.hidden) return;
        const esc = AdditionList.escapeHtml, n = list.length, s = n > 1 ? 's' : '';
        const where = { word: 'mot', expression: 'expression' };
        twinsBox.innerHTML = `<div class="vt-twins-head"><span>☁ <b>${n} ajout${s} validé${s}</b> identique${s} à une entrée du lexique
            (mêmes caractères, même pinyin, même sens) : ${n > 1 ? 'ils y sont' : 'il y est'} déjà.</span>
            ${AdditionList.canValidate()
        ? `<button type="button" class="saisie-btn saisie-btn-neutral" data-twins-link title="Les relier à leur entrée du lexique : ils passent à l’étape « Sur e-reo » et ne seront pas exportés une seconde fois">☁ Passer « Sur e-reo » (${n})</button>`
        : '<span>Un validateur peut les passer « Sur e-reo ».</span>'}</div>
            <details><summary>Voir la liste</summary><ul>${list.map((t) => `<li><span class="hanzi">${esc(AdditionList.platformHanzi(t.hanzi))}</span>
              ${esc(AdditionList.superscriptTones(t.pinyin))} — ${esc(t.french)} <small>= lexique (${where[t.lexicon.type] || t.lexicon.type}, id ${esc(t.lexicon.platform_id)}) : ${esc(t.lexicon.french)}</small></li>`).join('')}</ul></details>`;
    };
    if (twinsBox) {
        table.loaded.then(() => AdditionList.request('/api/ajouts/doublons-lexique', {}))
            .then((d) => { twins = d.twins || []; showTwins(); }).catch(() => {});   // lecteurs : pas de bandeau
        table.el.filters.addEventListener('click', () => setTimeout(showTwins));
        twinsBox.addEventListener('click', (e) => {
            const b = e.target.closest('[data-twins-link]');
            if (!b) return;
            const ids = twins.map((t) => t.id);
            AdditionList.whileBusy(b, 'Passage…', async () => {
                try {
                    const { linked } = await AdditionList.request('/api/ajouts/doublons-lexique', { link: ids });
                    twins = twins.filter((t) => !linked.includes(t.id));
                    await table.load();
                    showTwins();
                    table.setStatus(`☁ ${linked.length} ajout${linked.length > 1 ? 's' : ''} passé${linked.length > 1 ? 's' : ''} « Sur e-reo ».`);
                } catch (err) {
                    table.setStatus(`Échec : ${err.message}`, true);
                }
            });
        });
    }
    document.querySelectorAll('[data-new-words]').forEach((btn) =>
        btn.addEventListener('click', () => table.aiNewWords(btn.dataset.newWords, btn)));

    // Two steps beside the journey, each a panel of its own: « Corrections e-reo »,
    // the remarks on entries already in the lexicon (ereo_corrections.js), and
    // « Caractères », the readings of the additions' characters (char_review.js).
    const ereoStep = document.querySelector('[data-ereo-step]');
    const charsStep = document.querySelector('[data-chars-step]');
    const ereoCount = (n) => { const c = ereoStep?.querySelector('[data-ereo-count]'); if (c) c.textContent = n; };
    const charsCount = (n) => { const c = charsStep?.querySelector('[data-chars-count]'); if (c) c.textContent = n; };
    const saisieStep = document.querySelector('[data-saisie-step]');
    // 🎙 À enregistrer et 🎧 Prises : l'enregistrement (RecordBoard.js),
    // piloté par les étapes de cette page. Anciennes adresses : prise, pret.
    const REC = { 'a-enregistrer': 'a_enregistrer', a_enregistrer: 'a_enregistrer', prise: 'a_enregistrer', pret: 'a_enregistrer', prises: 'prises' };
    const recPanel = $('rec-panel');
    const recSteps = $('rb') && typeof RecordBoard !== 'undefined' ? new RecordBoard($('rb'), {
        embedded: true,
        search: $('saisie-search'),
        onCounts: (counts) => document.querySelectorAll('[data-rec-count]').forEach((el) => {
            el.textContent = counts[el.dataset.recCount] || 0;
        }),
        // Une prise déclarée mène à « 🎧 Prises » : les étapes et l'adresse suivent.
        onView: (v, go = false) => {
            if (go) { recSteps.view = v; recSteps.render(); return; }
            if (recPanel.hidden) return;
            document.querySelectorAll('[data-rec-step]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.recStep === v)));
            const url = new URL(location.href);
            url.searchParams.set('etape', v === 'prises' ? 'prises' : 'a-enregistrer');
            try { history.replaceState(null, '', url); } catch (e) { /* ignore */ }
        },
    }) : null;
    window.parcoursRec = recSteps;
    // ✎ d'un ajout dans « À enregistrer » / « Prises » (RecordBoard.editHtml) : le formulaire, comme ailleurs.
    document.addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-edit-addition]');
        if (!b) return;
        const a = table.additions.find((x) => x.id === Number(b.dataset.editAddition));
        if (!a) return;
        ev.preventDefault();
        ev.stopPropagation();
        // Au retour de la Saisie : l'étape d'enregistrement d'où l'on vient.
        table.editFrom = recSteps && !$('rec-panel')?.hidden ? recSteps.view : null;
        table.onEdit(a);
    }, true);
    // ▶ d'un badge audio (tableau « Validés », diaporama) : l'audio retenu, lu par « À enregistrer ».
    document.addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-audio-play]');
        if (!b || !recSteps) return;
        ev.preventDefault();
        ev.stopPropagation();
        recSteps.play(b.dataset.audioPlay).catch((err) => table.setStatus(`Écoute impossible : ${err.message}`, true));
    }, true);
    const showPanel = (which) => {      // 'saisie', 'ereo', 'caracteres' or null (the additions)
        $('additions-panel').hidden = !!which;
        if ($('saisie-panel')) $('saisie-panel').hidden = which !== 'saisie';
        saisieStep?.setAttribute('aria-pressed', String(which === 'saisie'));
        if ($('rec-panel')) $('rec-panel').hidden = which !== 'rec';
        document.querySelectorAll('[data-rec-step]').forEach((b) =>
            b.setAttribute('aria-pressed', String(which === 'rec' && b.dataset.recStep === recSteps?.view)));
        if ($('ereo-panel')) $('ereo-panel').hidden = which !== 'ereo';
        if ($('chars-panel')) $('chars-panel').hidden = which !== 'caracteres';
        ereoStep?.setAttribute('aria-pressed', String(which === 'ereo'));
        charsStep?.setAttribute('aria-pressed', String(which === 'caracteres'));
        if (which) table.el.filters.querySelectorAll('[data-filter]').forEach((b) => b.setAttribute('aria-pressed', 'false'));
        if (which === 'ereo') EreoCorrections.show($('ereo-panel'), ereoCount);
        if (which === 'caracteres') {
            CharReview.show($('chars-panel'), table, charsCount);
            const url = new URL(location.href);
            url.searchParams.set('etape', 'caracteres');
            try { history.replaceState(null, '', url); } catch (e) { /* ignore */ }
        }
        if (!which) {
            const url = new URL(location.href);
            if (['ereo', 'caracteres'].includes(url.searchParams.get('etape'))) {
                ['etape', 'statut', 'car'].forEach((k) => url.searchParams.delete(k));
                try { history.replaceState(null, '', url); } catch (e) { /* ignore */ }
            }
        }
    };
    table.el.filters.addEventListener('click', (e) => { if (e.target.closest('[data-filter]')) showPanel(null); });
    if (ereoStep && typeof EreoCorrections !== 'undefined') ereoStep.addEventListener('click', () => showPanel('ereo'));
    if (charsStep && typeof CharReview !== 'undefined') {
        charsStep.addEventListener('click', () => showPanel('caracteres'));
        // The tables' colours (new characters, new readings) and the step's count.
        Promise.all([CharReview.load(), table.loaded]).then(() => {
            const render = table.render.bind(table);
            table.render = () => { render(); charsCount(CharReview.count(table)); };
            table.render();
        }).catch(() => {});
    }
    const step = new URLSearchParams(location.search).get('etape');
    if (step === 'ereo' || step === 'caracteres') showPanel(step);
    // ▶ Diaporama : il suit l'étape affichée, et passe d'une étape à l'autre (la page suit).
    if (window.validationShow) {
        window.validationShow.ctx = {
            rec: recSteps,
            ereo: { panel: $('ereo-panel'), count: ereoCount },
            currentStep() {
                if (recSteps && !$('rec-panel')?.hidden) return recSteps.view === 'prises' ? 'prises' : 'a_enregistrer';
                if ($('ereo-panel') && !$('ereo-panel').hidden) return 'ereo';
                if ($('chars-panel') && !$('chars-panel').hidden) return 'caracteres';
                return table.filter;
            },
            goStep(to) {
                if (to === 'ereo') { if (ereoStep) showPanel('ereo'); return; }
                if (to === 'caracteres') { if (charsStep && $('chars-panel')?.hidden) showPanel('caracteres'); return; }
                if (to === 'a_enregistrer' || to === 'prises') { this.goRec?.(to); return; }
                table.el.filters.querySelector(`[data-filter="${to}"]`)?.click();
            },
        };
    }

    // 🎙 Les étapes d'enregistrement : ?etape=a-enregistrer|prise|pret|prises.
    if (recSteps) {
        const openRec = (recStep) => {
            recSteps.view = recStep;
            showPanel('rec');
            recSteps.show(recStep);
        };
        window.parcoursOpenRec = openRec;     // retour de la Saisie vers « À enregistrer » / « Prises »
        document.querySelectorAll('[data-rec-step]').forEach((b) => b.addEventListener('click', () => openRec(b.dataset.recStep)));
        table.el.filters.addEventListener('click', (e) => {
            if (!e.target.closest('[data-filter]')) return;
            const url = new URL(location.href);
            if (REC[url.searchParams.get('etape')]) { url.searchParams.delete('etape'); try { history.replaceState(null, '', url); } catch (err) { /* ignore */ } }
        });
        // Un statut changé (tableau, Saisie) : les étapes seront relues.
        const upsertRec = table.upsert.bind(table);
        const relire = () => { if (recSteps.started) recSteps.changed(); };
        table.upsert = (addition) => { upsertRec(addition); relire(); };
        const bulkRec = table.bulk.bind(table);
        table.bulk = async (...args) => { await bulkRec(...args); relire(); };
        // Les ajouts validés encore à enregistrer ou dans une prise : comptés
        // à ces étapes, plus dans « Validés » ni « Sur e-reo ».
        recSteps.listeners.push(() => {
            table.recording = new Set(recSteps.items
                .filter((it) => it.addition && RecordBoard.journeyStep(it))
                .map((it) => it.addition));
            table.render();
        });
        if (REC[step]) openRec(REC[step]);
        else table.loaded?.then(() => recSteps.load()).catch(() => {});
        if (window.validationShow) window.validationShow.ctx.goRec = openRec;
    }

    // « ✎ Saisir » : la page Saisie dans un cadre (?cadre=1), chargée à la
    // première ouverture puis gardée ; ✎ d'une ligne y ouvre l'ajout. Elle
    // dit ce qu'elle a fait (Saisie.notify) : on revient au tableau, à
    // l'étape où l'ajout est arrivé.
    const frame = $('saisie-frame');
    let pendingId = null;
    openSaisie = (id = null) => {
        document.querySelectorAll('dialog[open]').forEach((d) => d.close());
        if (!frame) { window.location.href = `${root.dataset.saisieUrl}${id ? `?modifier=${id}` : ''}`; return; }
        showPanel('saisie');
        const page = frame.getAttribute('src') ? frame.contentWindow?.saisiePage : null;
        if (!frame.getAttribute('src')) {
            frame.src = `${root.dataset.saisieUrl}?cadre=1${id ? `&modifier=${id}` : ''}`;
        } else if (!page) {
            pendingId = id;                     // encore en chargement
        } else if (id) {
            if (page.editingId !== id && page.confirmLeave()) page.openId(id);
        } else if (page.editingId && page.confirmLeave()) {
            page.resetForm();
        }
        frame.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    frame?.addEventListener('load', () => {
        if (pendingId) frame.contentWindow?.saisiePage?.openId(pendingId);
        pendingId = null;
    });
    saisieStep?.addEventListener('click', () => openSaisie());
    const backToTable = (addition = null) => {
        // Ouvert depuis « À enregistrer » / « Prises » : on y revient tant que l'ajout reste validé.
        const from = table.editFrom;
        table.editFrom = null;
        if (from && window.parcoursOpenRec && (!addition || addition.status === 'validated')) {
            window.parcoursOpenRec(from);
            if (addition) table.flash?.([addition.id]);
            return;
        }
        if (addition) {
            table.filter = addition.status === 'validated' ? (addition.on_platform ? 'on_platform' : 'validated') : addition.status;
            table.kindTab = addition.kind;
        }
        showPanel(null);
        table.el.filters?.querySelectorAll('[data-filter]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.filter === table.filter)));
        table.render();
        if (addition) {
            table.flash([addition.id]);
            table.el.list.querySelector(`[data-id="${addition.id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
    };
    window.addEventListener('message', (event) => {
        const d = event.data;
        if (event.origin !== location.origin || !d || d.from !== 'saisie') return;
        if (d.type === 'height' && frame) frame.style.height = `${Math.max(400, Number(d.height) || 0) + 8}px`;
        if (d.type === 'closed') backToTable();
        if (d.type === 'deleted') {
            table.additions = table.additions.filter((x) => x.id !== d.id);
            backToTable();
        }
        if (d.type === 'saved' && d.addition) {
            (d.words || []).forEach((w) => table.upsert(w));
            table.upsert(d.addition);
            backToTable(d.addition);
            const what = { draft: 'dans les brouillons', review: 'à valider', validated: 'validé' }[d.addition.status] || '';
            table.setStatus(`✓ « ${d.addition.hanzi} » enregistré${what ? ` (${what})` : ''}.`);
        }
    });
    if (step === 'saisir') openSaisie(Number(new URLSearchParams(location.search).get('modifier')) || null);
    // Chargée en arrière-plan une fois le tableau là : « ✎ » s'ouvre aussitôt.
    else table.loaded?.then(() => setTimeout(() => {
        if (frame && !frame.getAttribute('src')) frame.src = `${root.dataset.saisieUrl}?cadre=1`;
    }, 1500));

    // Possible duplicates (addition_duplicates.js): a badge per row, its list
    // under the row, the slideshow, the « Doublons » filter; fetched again
    // after an edit.
    if (typeof Duplicates !== 'undefined') {
        table.dupOpen = new Set();
        const rerender = () => {
            table.render();
            if (window.validationShow?.dialog?.open) window.validationShow.render();
        };
        Promise.all([Duplicates.load(), table.loaded]).then(rerender).catch(() => {});
        const upsert = table.upsert.bind(table);
        table.upsert = (addition) => { upsert(addition); Duplicates.refresh(rerender); };
        // ≈ Variante (VariantPanel.js) : la paire sort des doublons.
        document.addEventListener('variants-change', () => Duplicates.load().then(rerender).catch(() => {}));
        document.addEventListener('click', (e) => {
            const toggle = e.target.closest('[data-dup-toggle]');
            if (toggle) {
                const id = Number(toggle.dataset.dupToggle);
                if (table.dupOpen.has(id)) table.dupOpen.delete(id); else table.dupOpen.add(id);
                table.render();
                return;
            }
            // 🗑 in the list: the addition in too many (confirmed), then the duplicates again.
            const del = e.target.closest('[data-dup-delete]');
            if (del) {
                const id = Number(del.dataset.dupDelete);
                table.handleAction('delete', id, null, del).then(() => {
                    if (!table.additions.some((x) => x.id === id)) {
                        table.dupOpen.delete(id);
                        Duplicates.refresh(rerender);
                    }
                });
                return;
            }
            // ⇄: another addition folded into this one, or this one into the lexicon (corrections e-reo).
            const merge = e.target.closest('[data-dup-merge]');
            if (merge) {
                const id = Number(merge.dataset.dupMerge);
                const type = merge.dataset.type;
                const otherId = Number(merge.dataset.id);
                const a = table.additions.find((x) => x.id === id);
                const other = type === 'addition' && table.additions.find((x) => x.id === otherId);
                const label = (x) => `« ${x.hanzi} ${x.pinyin || ''} — ${x.french || '…'} »`;
                const question = type === 'addition'
                    ? `Fusionner ${other ? label(other) : 'l’autre ajout'} dans ${label(a)} ?\n\n${label(a)} garde ses caractères, son pinyin et son statut ; les sens, thèmes, sources et observations de l’autre y sont ajoutés, puis l’autre ajout est supprimé.`
                    : `Fusionner ${label(a)} dans le lexique ?\n\nCe que cet ajout apporte (sens manquants, autre pinyin ou graphie, thèmes, observations) devient des « Corrections e-reo » sur l’entrée du lexique, puis l’ajout est supprimé.`;
                if (!a || !confirm(question)) return;
                AdditionList.whileBusy(merge, '…', async () => {
                    try {
                        const data = await AdditionList.request(`${AdditionList.API}${id}/fusionner`, { type, id: otherId });
                        table.additions = table.additions.filter((x) => x.id !== data.removed);
                        table.dupOpen.delete(data.removed);
                        table.onRemove(data.removed);
                        if (data.addition) table.upsert(data.addition);
                        else { table.render(); Duplicates.refresh(rerender); }
                        table.setStatus(`⇄ ${data.message}`);
                    } catch (err) {
                        alert(`Échec : ${err.message}`);
                    }
                });
                return;
            }
            const edit = e.target.closest('[data-dup-edit]');
            const other = edit && table.additions.find((x) => x.id === Number(edit.dataset.dupEdit));
            if (other) table.onEdit(other);
        });
    }
    // Les variantes de chaque ajout (variant_mention.js) : affichées, et la
    // mention « Variantes : … » proposée dans les observations de tout le groupe.
    if (typeof VariantMention !== 'undefined' && typeof VariantPanel !== 'undefined') {
        const redraw = () => {
            table.render();
            if (window.validationShow?.dialog?.open) window.validationShow.render();
        };
        VariantMention.setFinder((pid) => table.additions.find((x) => x.platform_id === pid));
        const reload = () => VariantMention.load(table.additions).then(redraw).catch(() => {});
        table.loaded.then(reload);
        document.addEventListener('variants-change', reload);
        document.addEventListener('click', async (e) => {
            const b = e.target.closest('[data-variant-mention]');
            if (!b) return;
            e.preventDefault();
            e.stopPropagation();
            const a = table.additions.find((x) => x.id === Number(b.dataset.id));
            if (!a) return;
            if (b.dataset.variantMention === 'dismiss') { VariantMention.dismiss(a); redraw(); return; }
            const p = VariantMention.proposal(a, true);
            if (!p) return;
            const todo = VariantMention.targets(a);
            const who = todo.map((x) => x.hanzi).join(', ');
            if (b.dataset.confirm && !confirm(p.action === 'remove' ? `Retirer « ${p.old} » des observations de ${a.hanzi} ?`
                : `Mettre la mention « Variantes : … » dans les observations de ${who} ?\n\n${a.hanzi} : ${p.line}`)) return;
            b.disabled = true;
            try {
                for (const x of todo) {
                    const q = VariantMention.proposal(x, true);
                    if (!q) continue;
                    table.upsert((await AdditionList.request(`${AdditionList.API}${x.id}`, { observations: q.next })).addition);
                }
                redraw();
            } catch (err) {
                alert(`Échec : ${err.message}`);
                b.disabled = false;
                redraw();
            }
        });
    }

    // Visas (visas.js): in the table, the slideshow and the « Caractères » cards.
    if (typeof Visas !== 'undefined') {
        const refresh = () => {
            table.render();
            if (window.validationShow?.dialog?.open) window.validationShow.render();
            if (typeof CharReview !== 'undefined' && !$('chars-panel')?.hidden) CharReview.render();
        };
        document.addEventListener('visas-change', refresh);
        Promise.all([Visas.load(), table.loaded]).then(refresh).catch(() => {});
    }
});
