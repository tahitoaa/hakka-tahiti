/* « Relecture des phrases » (phrase_review.py) : les phrases de « La phrase
   qui pousse », par construction. Chacun donne son visa (visas.js), corrige ;
   un validateur valide ou rejette. */
class PhraseReview {
    static FILTERS = [
        ['mine', 'À relire par moi'],
        ['approved', '👍 À valider'],
        ['disputed', '👎 À corriger'],
        ['validated', 'Validées'],
        ['rejected', 'Rejetées'],
        ['all', 'Toutes'],
    ];
    static STATUS = { review: 'À relire', validated: 'Validée', rejected: 'Rejetée' };
    static EMPTY = {
        mine: 'Vous avez donné votre visa à toutes les phrases à relire.',
        approved: 'Aucune phrase à relire n’a que des visas favorables.',
        disputed: 'Aucun visa défavorable.',
        validated: 'Aucune phrase validée pour l’instant.',
        rejected: 'Aucune phrase rejetée.',
        all: 'Aucune phrase.',
    };

    /** Où en est une phrase : `counts` = {ok, ko} de ses visas, `mine` = le mien ('' sinon). */
    static matches(filter, phrase, counts, mine) {
        if (filter === 'all') return true;
        if (filter === 'validated' || filter === 'rejected') return phrase.status === filter;
        if (phrase.status !== 'review') return false;
        if (filter === 'mine') return !mine;
        return filter === 'disputed' ? counts.ko > 0 : counts.ok > 0 && !counts.ko;
    }

    constructor(root) {
        this.root = root;
        this.stages = [];
        this.canDecide = false;
        this.filter = 'mine';
        this.shown = new Set();   // fixé au choix du filtre : une phrase visée reste sous les yeux
        this.editing = null;      // {key, text, french, error}
        root.addEventListener('click', (e) => this.onClick(e));
        root.addEventListener('submit', (e) => { e.preventDefault(); this.correct(e.target); });
        root.addEventListener('input', (e) => { if (this.editing && e.target.name) this.editing[e.target.name] = e.target.value; });
        document.addEventListener('visas-change', () => this.render());
    }

    async load() {
        try {
            const [data] = await Promise.all([AdditionList.request(this.root.dataset.url), Visas.load()]);
            this.canDecide = data.can_decide;
            this.stages = data.stages;
            this.choose(this.filter);
        } catch (err) {
            this.root.innerHTML = `<p class="pr-empty">Les phrases n’ont pas pu être chargées : ${AdditionList.escapeHtml(err.message)}</p>`;
        }
    }

    phrases() { return this.stages.flatMap((s) => s.structures.flatMap((x) => x.phrases)); }

    is(filter, p) {
        return PhraseReview.matches(filter, p, Visas.counts('phrase', p.key) || { ok: 0, ko: 0 }, Visas.mine('phrase', p.key));
    }

    choose(filter) {
        this.filter = filter;
        this.editing = null;
        this.shown = new Set(this.phrases().filter((p) => this.is(filter, p)).map((p) => p.key));
        this.render();
    }

    render() {
        if (!this.stages.length || !Visas.ready()) return;
        const focus = this.root.contains(document.activeElement) ? document.activeElement : null;
        const field = focus?.name && focus.form ? { name: focus.name, at: focus.selectionStart } : null;
        const all = this.phrases();
        const validated = all.filter((p) => p.status === 'validated').length;
        const approved = all.filter((p) => this.is('approved', p));
        const chips = PhraseReview.FILTERS.map(([id, label]) => `<button type="button" data-filter="${id}" aria-pressed="${id === this.filter}">${label}
            <b>${all.filter((p) => this.is(id, p)).length}</b></button>`).join('');
        const sections = this.stages.map((stage) => {
            const parts = stage.structures.map((s) => this.structureHtml(s)).join('');
            return parts && `<h2 class="pr-stage">${AdditionList.escapeHtml(stage.title)}</h2>${parts}`;
        }).join('');
        this.root.innerHTML = `
            <div class="pr-progress"><progress max="${all.length}" value="${validated}" aria-label="Phrases validées"></progress>
                <span><b>${validated}</b> sur ${all.length} validées</span></div>
            <div class="pr-filters" role="group" aria-label="Phrases affichées">${chips}</div>
            ${this.canDecide && this.filter === 'approved' && approved.length ? `<button type="button" class="pr-btn is-main" data-approve-all>✓ ${
                approved.length > 1 ? `Valider les ${approved.length} phrases` : 'Valider la phrase'}</button>` : ''}
            ${sections || `<p class="pr-empty">${PhraseReview.EMPTY[this.filter]}</p>`}`;
        if (field) {
            const input = this.root.querySelector(`form [name="${field.name}"]`);
            input?.focus();
            input?.setSelectionRange(field.at, field.at);
        }
    }

    structureHtml(s) {
        const shown = s.phrases.filter((p) => this.shown.has(p.key));
        if (!shown.length) return '';
        const done = s.phrases.filter((p) => p.status === 'validated').length;
        return `<section class="pr-structure"><h3>${AdditionList.escapeHtml(s.title)} <small>${done}/${s.phrases.length} validées</small>${
            s.review ? ' <span class="pr-tag" title="Les cahiers ne tranchent pas encore cette construction">ordre des mots à confirmer</span>' : ''}</h3>
            <ul>${shown.map((p) => this.phraseHtml(p)).join('')}</ul></section>`;
    }

    phraseHtml(p) {
        const esc = AdditionList.escapeHtml;
        const trad = document.getElementById('toggle-hanzi')?.getAttribute('aria-pressed') === 'true';   // le choix de l'en-tête (base.html)
        // `pinyin` est du HTML fait par le serveur (romanize_all_html).
        const words = p.words.map((w) => `<span class="pr-word${w.missing ? ' is-missing' : ''}"${w.french ? ` title="${esc(w.french)}"` : ''}>
            <span class="pr-pinyin">${w.missing ? '?' : w.pinyin}</span><span class="pr-hanzi hanzi-block" lang="zh"><span class="simp${trad ? ' hidden' : ''}">${esc(w.simp)}</span><span class="trad${
                trad ? '' : ' hidden'}">${esc(w.trad)}</span></span></span>`).join('');
        const missing = p.words.filter((w) => w.missing).map((w) => w.simp);
        const decide = (status, label, cls = '') => `<button type="button" class="pr-btn ${cls}" data-decide="${status}">${label}</button>`;
        const decisions = !this.canDecide ? '' : p.status === 'review'
            ? decide('validated', '✓ Valider', 'is-ok') + decide('rejected', '✕ Rejeter', 'is-ko')
            : decide('review', '↩ Remettre à relire');
        const by = p.decided_by ? ` par ${esc(p.decided_by)}` : '';
        return `<li class="pr-phrase is-${p.status}" data-key="${p.key}">
            <div class="pr-line">${words}</div>
            <p class="pr-french">${esc(p.french)}</p>
            ${missing.length ? `<p class="pr-note">Absent du lexique : ${esc(missing.join(', '))}. La phrase n’entrera dans le jeu qu’une fois ce mot ajouté.</p>` : ''}
            ${p.seed ? `<p class="pr-note">Corrigée${p.corrected_by ? ` par ${esc(p.corrected_by)}` : ''}. Avant : ${esc(p.seed.text.replaceAll(' ', ''))}, « ${esc(p.seed.french)} »</p>` : ''}
            <div class="pr-actions"><span class="pr-status">${PhraseReview.STATUS[p.status]}${by}</span>${Visas.html('phrase', p.key)}
                <span class="pr-buttons"><button type="button" class="pr-btn" data-edit>✎ Corriger</button>${decisions}</span></div>
            ${this.editing?.key === p.key ? this.formHtml(p) : ''}</li>`;
    }

    formHtml(p) {
        const esc = AdditionList.escapeHtml;
        const { text, french, error } = this.editing;
        return `<form class="pr-form">
            <label>Hakka, une espace entre les mots<input name="text" lang="zh" required maxlength="200" autocomplete="off" value="${esc(text)}"></label>
            <label>Français<input name="french" required maxlength="300" autocomplete="off" value="${esc(french)}"></label>
            <p class="pr-note">${p.status === 'validated' ? 'La phrase quittera le jeu jusqu’à sa nouvelle validation. ' : ''}Les visas déjà donnés seront retirés.</p>
            ${error ? `<p class="pr-error" role="alert">${esc(error)}</p>` : ''}
            <button type="submit" class="pr-btn is-main">Enregistrer</button> <button type="button" class="pr-btn" data-cancel>Annuler</button></form>`;
    }

    onClick(e) {
        const button = e.target.closest('button');
        if (!button) return;
        const key = button.closest('[data-key]')?.dataset.key;
        if (button.dataset.filter) this.choose(button.dataset.filter);
        else if ('approveAll' in button.dataset) {
            this.decide(this.phrases().filter((p) => this.is('approved', p)).map((p) => p.key), 'validated', button, true);
        } else if (button.dataset.decide) this.decide([key], button.dataset.decide, button);
        else if ('edit' in button.dataset) {
            const p = this.phrases().find((x) => x.key === key);
            this.editing = this.editing?.key === key ? null : { key, text: p.text, french: p.french };
            this.render();
            this.root.querySelector('.pr-form input')?.focus();
        } else if ('cancel' in button.dataset) { this.editing = null; this.render(); }
    }

    async decide(keys, status, button, approvedOnly = false) {
        const disputed = status === 'validated' && !approvedOnly && Visas.counts('phrase', keys[0])?.ko;
        if (disputed && !confirm('Cette phrase a un visa défavorable. La valider quand même ?')) return;
        await AdditionList.whileBusy(button, '…', async () => {
            try {
                const { decided } = await AdditionList.request(this.root.dataset.decideUrl, { keys, status, approved_only: approvedOnly });
                this.phrases().forEach((p) => Object.assign(p, decided[p.key]));
            } catch (err) {
                alert(`Échec : ${err.message}`);
            }
        });
        this.render();
    }

    async correct(form) {
        const { key } = this.editing;
        const at = this.phrases().findIndex((p) => p.key === key);
        await AdditionList.whileBusy(form.querySelector('[type=submit]'), '…', async () => {
            try {
                const { stages } = await AdditionList.request(this.root.dataset.correctUrl, { key, text: form.text.value, french: form.french.value });
                this.stages = stages;
                this.editing = null;
                // La même phrase, sous sa nouvelle clé : elle reste affichée.
                if (this.phrases()[at]) this.shown.add(this.phrases()[at].key);
                await Visas.reload();
            } catch (err) {
                if (this.editing) this.editing.error = err.message;
            }
        });
        this.render();
    }
}
