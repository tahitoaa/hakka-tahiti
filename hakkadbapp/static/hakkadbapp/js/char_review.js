/* =========================================================================
   CharReview — the characters of the additions on their way (Brouillons,
   À valider, Validés) checked against the lexicon (char_review.py):
   - in the Suivi tables, a character absent from the lexicon is coloured
     (cr-new-char), and so is a known character given a reading the lexicon
     doesn't have (cr-new-reading) -- AdditionList.entryCells();
   - « 🔤 Caractères », a step of the Suivi page: a table, one row per
     character (its readings in the additions, the lexicon's, how many
     additions, what is left to settle), sorted and searched (character,
     reading, sense, word, French), gone through with ↑ ↓; a row opens its
     card (Entrée or a tap): the readings the additions give it next to
     the lexicon's (with words that use them) and the dictionaries', each
     reading with its additions;
     a reading is replaced in all of them in one click, or an addition
     opened in the Saisie. Each member gives a reading a visa (👍 / 👎,
     visas.js); a validator accepts or refuses it, which settles it.
     « ▶ Diaporama »: one character at a time, its readings and their
     additions, validated, rejected, corrected or deleted on the spot;
     a new reading corrected (→ ka¹, another typed), given a visa,
     accepted or refused. The Suivi's « ▶ Diaporama » opens it too: the
     main way to validate.
   Characters and syllables are paired here, in the browser, so an edit
   shows at once: the Han characters of the hanzi (and □) in order, against
   the syllables of the pinyin («…» text blocks and :sense hints left out);
   when the counts differ the addition is « non alignée ».
   ========================================================================= */
const CharReview = (() => {
    const API = '/api/ajouts/caracteres';
    const STATUSES = ['draft', 'review', 'validated'];
    const PAGE = 100;
    const HAN = /^(?:\p{Script=Han}|□)$/u;
    const esc = (t) => AdditionList.escapeHtml(t);
    const sup = (r) => AdditionList.superscriptTones(r || '');

    let data = null;          // {lexicon: {char: [readings]}, chars: {char: {words, mandarin, meaning, sources}}}
    let withDictionaries = false;
    let loading = null;
    let table = null;
    let box = null;
    let onCount = () => {};
    const state = { filter: 'todo', search: '', statuses: new Set(STATUSES), limit: PAGE, unfolded: new Set(),
        sort: 'rank', open: new Set(), focus: '' };
    const SORTS = { rank: 'À trancher d’abord', count: 'Plus d’ajouts', reading: 'Par lecture', char: 'Par caractère' };
    // A reading given in many additions (个 go⁴: 26) shows its first ones, the rest on demand.
    const FOLD_AT = 7;
    const FOLD_SHOW = 5;
    const folded = (char, reading, list) => list.length >= FOLD_AT && !state.unfolded.has(`${char}|${reading}`);

    // ---- data ------------------------------------------------------------

    function load(dictionaries = false) {
        if (data && (withDictionaries || !dictionaries)) return Promise.resolve(data);
        if (loading && (!dictionaries || loading.dictionaries)) return loading;
        const p = fetch(`${API}${dictionaries ? '?dictionnaires=1' : ''}`, { credentials: 'same-origin' })
            .then((r) => { if (!r.ok) throw new Error(`Erreur ${r.status}`); return r.json(); })
            .then((d) => { data = d; withDictionaries = withDictionaries || dictionaries; loading = null; return d; })
            .catch((err) => { loading = null; throw err; });
        p.dictionaries = dictionaries;
        loading = p;
        return p;
    }

    /** [{char, reading, start, end}]: the addition's characters with their
     *  syllable (reading null, start -1 when the counts differ). */
    function pairs(hanzi, pinyin) {
        const chars = [...String(hanzi || '').replace(/«[^»]*»?/gu, ' ').replace(/:\S*/gu, ' ')].filter((c) => HAN.test(c));
        const syllables = [];
        for (const m of String(pinyin || '').matchAll(/«[^»]*»?|([a-zA-Zü]+)([0-9_]?)/gu)) {
            if (m[1]) syllables.push({ reading: (m[1] + m[2]).toLowerCase(), start: m.index, end: m.index + m[0].length });
        }
        const aligned = syllables.length === chars.length;
        return chars.map((char, k) => (aligned
            ? { char, ...syllables[k] }
            : { char, reading: null, start: -1, end: -1 }));
    }

    /** 'new-char' (absent from the lexicon), 'new-reading' (a reading the
     *  lexicon doesn't give it) or ''. A tone left open (ngai_) fits any. */
    function classify(char, reading) {
        if (!data || char === '□') return '';
        const known = data.lexicon[char];
        if (!known) return 'new-char';
        if (!reading) return '';
        if (reading.endsWith('_')) return known.some((r) => r.replace(/\d$/, '') === reading.slice(0, -1)) ? '' : 'new-reading';
        return known.includes(reading) ? '' : 'new-reading';
    }

    /** The characters of an addition as the tables show them (platform
     *  form), the new ones wrapped in a coloured span. */
    function markHanzi(e) {
        const shown = AdditionList.platformHanzi(e.hanzi);
        if (!data) return esc(shown);
        const ps = pairs(e.hanzi, e.pinyin);
        let k = 0;
        return [...shown].map((c) => {
            if (!HAN.test(c)) return esc(c);
            const p = ps[k++];
            const kind = p ? classify(p.char, p.reading) : '';
            if (!kind) return esc(c);
            const known = (data.lexicon[c] || []).map(sup).join(', ');
            const decision = p.reading ? decisionOf(p.char, p.reading) : null;
            const title = (kind === 'new-char' ? 'Caractère absent du lexique'
                : `Lecture nouvelle : ${sup(p.reading)} — lexique : ${known}`)
                + (decision ? ` — ${decision.status === 'accepted' ? 'acceptée' : 'refusée'} par ${decision.by}` : '');
            // A new reading of a known character is the likely typo: a ⚠ seen
            // without hovering, until a validator accepts it.
            const warn = kind === 'new-reading' && decision?.status !== 'accepted'
                ? '<sup class="cr-warn" aria-label="lecture nouvelle">⚠</sup>' : '';
            return `<span class="cr-${kind}" title="${esc(title)}">${esc(c)}</span>${warn}`;
        }).join('');
    }

    /** [{char, reading, known, decision}]: the characters of the lexicon
     *  given here a reading it doesn't know (a typo, or a reading to add). */
    function readingWarnings(e) {
        if (!data) return [];
        const seen = new Set();
        return pairs(e.hanzi, e.pinyin).filter((p) => {
            const key = `${p.char}|${p.reading}`;
            if (classify(p.char, p.reading) !== 'new-reading' || seen.has(key)) return false;
            seen.add(key);
            return true;
        }).map((p) => ({ char: p.char, reading: p.reading, known: data.lexicon[p.char] || [],
            decision: decisionOf(p.char, p.reading) }));
    }

    /** The ⚠ block for those readings, or '' (Suivi slideshow, Saisie). */
    function readingWarning(e, { live = false } = {}) {
        const list = readingWarnings(e).filter((w) => w.decision?.status !== 'accepted');
        if (!list.length) return '';
        const lines = list.map((w) => {
            const refused = w.decision?.status === 'refused' ? ` · <strong>✕ refusée par ${esc(w.decision.by)}</strong>` : '';
            return `<li><span class="hanzi cr-new-reading">${esc(w.char)}</span> lu <b>${esc(sup(w.reading))}</b> —
                le lexique le lit <b>${esc(w.known.map(sup).join(', '))}</b>${refused}</li>`;
        }).join('');
        const plural = list.length > 1;
        return `<div class="cr-reading-warning" role="alert">
            <div class="cr-rw-title">⚠ ${plural ? `${list.length} lectures nouvelles` : 'Lecture nouvelle'} d’un caractère du lexique</div>
            <ul>${lines}</ul>
            <div class="cr-rw-hint">${live ? 'Vérifiez la lecture : faute de frappe, ou lecture à ajouter au lexique ?'
                : 'Faute de frappe, ou lecture à ajouter au lexique ? À trancher dans l’étape « Caractères ».'}</div>
        </div>`;
    }

    /** The new characters and readings of an addition spelled out (the
     *  slideshow: no hover on a tablet), or ''. */
    function notes(e) {
        if (!data) return '';
        const seen = new Set();
        const items = pairs(e.hanzi, e.pinyin).map((p) => {
            const kind = classify(p.char, p.reading);
            const key = `${p.char}|${p.reading}`;
            if (!kind || seen.has(key)) return '';
            // An open new reading goes in the ⚠ block above the list.
            if (kind === 'new-reading' && decisionOf(p.char, p.reading)?.status !== 'accepted') return '';
            seen.add(key);
            const decision = p.reading ? decisionOf(p.char, p.reading) : null;
            const decided = decision ? ` · ${decision.status === 'accepted' ? '✓ acceptée' : '✕ refusée'} par ${esc(decision.by)}` : '';
            return kind === 'new-char'
                ? `<li><span class="hanzi cr-new-char">${esc(p.char)}</span>${p.reading ? ` ${esc(sup(p.reading))}` : ''} caractère nouveau${decided}</li>`
                : `<li><span class="hanzi cr-new-reading">${esc(p.char)}</span> ${esc(sup(p.reading))} lecture nouvelle
                    (lexique : ${esc((data.lexicon[p.char] || []).map(sup).join(', '))})${decided}</li>`;
        }).filter(Boolean);
        return readingWarning(e) + (items.length ? `<ul class="cr-notes">${items.join('')}</ul>` : '');
    }

    // ---- the « Caractères » step ------------------------------------------

    function inScope(a) {
        return STATUSES.includes(a.status) && !(a.ai_pending && a.status === 'draft');
    }

    /** A validator's decision on a reading (visas.js): {status, by} or null. */
    function decisionOf(char, reading) {
        return typeof Visas !== 'undefined' ? Visas.decision(char, reading) : null;
    }

    /** One entry per character: its readings in the additions (each with
     *  its additions), the additions that don't align, and what to look at. */
    function characters() {
        const byChar = new Map();
        table.additions.filter(inScope).forEach((a) => {
            pairs(a.hanzi, a.pinyin).forEach((p) => {
                if (p.char === '□') return;
                if (!byChar.has(p.char)) byChar.set(p.char, { char: p.char, readings: new Map(), unaligned: [] });
                const c = byChar.get(p.char);
                if (!p.reading) { if (!c.unaligned.includes(a)) c.unaligned.push(a); return; }
                if (!c.readings.has(p.reading)) c.readings.set(p.reading, []);
                const list = c.readings.get(p.reading);
                if (!list.includes(a)) list.push(a);
            });
        });
        return [...byChar.values()].map((c) => {
            c.newChar = !data.lexicon[c.char];
            c.newReadings = [...c.readings.keys()].filter((r) => classify(c.char, r) === 'new-reading');
            c.mixed = c.readings.size > 1;
            // Readings the lexicon doesn't confirm: each waits for a validator's
            // decision; a refused one still in the additions is to correct.
            const unconfirmed = [...c.readings.keys()].filter((r) => classify(c.char, r));
            c.undecided = unconfirmed.filter((r) => !decisionOf(c.char, r));
            c.refused = [...c.readings.keys()].filter((r) => decisionOf(c.char, r)?.status === 'refused');
            c.count = new Set([...c.readings.values(), c.unaligned].flat().map((a) => a.id)).size;
            // What to look at first: a refused reading still used, a known
            // character read otherwise, differing readings, a new character.
            c.rank = c.refused.length ? 0 : c.newReadings.some((r) => c.undecided.includes(r)) ? 1
                : c.mixed && c.undecided.length ? 2 : c.undecided.length ? 3 : 4;
            return c;
        });
    }

    function toReview(c) {
        return c.rank < 4;
    }

    function matches(c) {
        if (state.filter === 'todo' && !toReview(c)) return false;
        if (state.filter === 'refused' && !c.refused.length) return false;
        if (state.filter === 'new-reading' && !c.newReadings.length) return false;
        if (state.filter === 'mixed' && !c.mixed) return false;
        if (state.filter === 'new-char' && !c.newChar) return false;
        const shown = [...c.readings.values(), c.unaligned].flat().some((a) => state.statuses.has(a.status));
        if (!shown) return false;
        const q = state.search.trim();
        if (!q) return true;
        // Characters typed (屋家): those characters, in any of their forms (髮 = 发).
        const han = [...q].filter((x) => /\p{Script=Han}/u.test(x));
        const forms = typeof HanziForms !== 'undefined' ? HanziForms : null;
        if (han.length) return han.some((x) => x === c.char || (forms && forms.sameText(x, c.char)));
        // Else a reading (ka, ka1, ka¹), a sense, a word, the French of an addition.
        return typeof SearchMatch !== 'undefined' ? SearchMatch.match(haystack(c), q) : haystack(c).toLowerCase().includes(q.toLowerCase());
    }

    /** What a search reads for a character: its readings first. */
    function haystack(c) {
        const info = data.chars[c.char] || {};
        const words = Object.values(info.words || {}).flatMap((w) => w.words || []);
        const adds = [...c.readings.values(), c.unaligned].flat();
        return [...c.readings.keys(), ...(data.lexicon[c.char] || []), info.mandarin || '', info.meaning || '',
            ...words, ...adds.map((a) => `${a.french || ''} ${a.english || ''}`)].join(' ');
    }

    function sorter(x, y) {
        const first = (c) => [...c.readings.keys()].sort()[0] || '~';
        if (state.sort === 'count') return y.count - x.count || x.rank - y.rank || x.char.localeCompare(y.char);
        if (state.sort === 'reading') return first(x).localeCompare(first(y)) || x.char.localeCompare(y.char);
        if (state.sort === 'char') return x.char.localeCompare(y.char);
        return x.rank - y.rank || y.count - x.count || x.char.localeCompare(y.char);
    }

    /** The other readings worth offering in « → ka¹ »: the lexicon's, then the dictionaries'. */
    function alternatives(c, reading) {
        const fromDicts = (data.chars[c.char]?.sources || []).map((s) => s.wenfa).filter(Boolean);
        return [...new Set([...(data.lexicon[c.char] || []), ...c.readings.keys(), ...fromDicts])]
            .filter((r) => r !== reading).slice(0, 5);
    }

    function pinyinMarked(a, char, reading) {
        const ps = pairs(a.hanzi, a.pinyin).filter((p) => p.char === char && p.reading === reading);
        let out = '';
        let at = 0;
        ps.forEach((p) => {
            out += esc(AdditionList.superscriptTones(a.pinyin.slice(at, p.start)))
                + `<mark class="cr-syl">${esc(sup(a.pinyin.slice(p.start, p.end)))}</mark>`;
            at = p.end;
        });
        return out + esc(AdditionList.superscriptTones(a.pinyin.slice(at)));
    }

    function additionLine(a, c, reading) {
        const labels = AdditionList.statusLabels();
        return `<li class="cr-add">
            <span class="hanzi cr-add-hz">${markHanzi(a)}</span>
            <span class="cr-add-py">${reading ? pinyinMarked(a, c.char, reading) : esc(AdditionList.superscriptTones(a.pinyin)) || '<i>—</i>'}</span>
            <span class="cr-add-fr">${esc(a.french) || '<i>—</i>'}</span>
            <span class="vt-status vt-status-${esc(a.status)}">${esc(labels[a.status] || a.status)}</span>
            <button type="button" class="saisie-btn saisie-btn-neutral cr-edit" data-cr-edit="${a.id}" title="Ouvrir dans la Saisie">✎</button>
        </li>`;
    }

    function card(c) {
        const info = data.chars[c.char] || {};
        const words = info.words || {};
        const lexicon = (data.lexicon[c.char] || []).map((r) => {
            const w = words[r];
            const title = w ? `${w.count} mot${w.count > 1 ? 's' : ''} du lexique :\n${w.words.join('\n')}` : 'Aucun mot du lexique avec cette lecture';
            return `<span class="cr-chip" title="${esc(title)}">${esc(sup(r))}${w ? ` <small>${w.count} mot${w.count > 1 ? 's' : ''}</small>` : ''}</span>`;
        }).join('') || '<span class="cr-none">absent du lexique</span>';
        const examples = (data.lexicon[c.char] || []).flatMap((r) => (words[r]?.words || []).slice(0, 2).map((w) => `<li>${esc(w)}</li>`)).slice(0, 4).join('');

        let dicts = '';
        if (withDictionaries) {
            const grouped = new Map();
            (info.sources || []).forEach((s) => {
                const key = s.wenfa || `?${s.raw}`;
                if (!grouped.has(key)) grouped.set(key, []);
                grouped.get(key).push(s);
            });
            dicts = [...grouped].map(([wenfa, list]) => {
                const doubtful = list.every((s) => s.doubtful);
                const title = list.map((s) => `${s.source} : ${s.raw}${s.doubtful ? ' (⚠ douteuse)' : ''}`).join('\n');
                return `<span class="cr-chip cr-dict${doubtful ? ' is-doubt' : ''}" title="${esc(title)}">${doubtful ? '⚠ ' : ''}${esc(wenfa.startsWith('?') ? wenfa.slice(1) : sup(wenfa))}
                    <small>${esc(list.map((s) => s.source.split(' ')[0]).join(', '))}</small></span>`;
            }).join('') || '<span class="cr-none">aucun dictionnaire</span>';
        }

        const groups = [...c.readings].sort((x, y) => y[1].length - x[1].length).map(([reading, adds]) => {
            const kind = classify(c.char, reading);
            const shown = adds.filter((a) => state.statuses.has(a.status));
            if (!shown.length) return '';
            const replace = alternatives(c, reading).map((r) => `<button type="button" class="cr-replace" data-cr-replace="${esc(r)}"
                title="Remplacer ${esc(sup(reading))} par ${esc(sup(r))} pour ${esc(c.char)} dans ces ${shown.length} ajout${shown.length > 1 ? 's' : ''}">→ ${esc(sup(r))}</button>`).join('');
            // Visas and the validators' decision, for a reading the lexicon doesn't confirm.
            const decision = decisionOf(c.char, reading);
            const decided = decision ? `<span class="cr-decision is-${decision.status}" title="${esc(`le ${new Date(decision.at).toLocaleDateString('fr-FR')}`)}">${
                decision.status === 'accepted' ? '✓ Acceptée' : '✕ Refusée'} par ${esc(decision.by)}</span>` : '';
            const visa = kind && typeof Visas !== 'undefined' && Visas.ready() ? Visas.html('reading', `${c.char}|${reading}`) : '';
            const decide = kind && typeof Visas !== 'undefined' && Visas.canDecide()
                ? `<button type="button" class="cr-decide is-accept" data-cr-decide="accepted" aria-pressed="${decision?.status === 'accepted'}"
                     title="La lecture est juste (même si le lexique ne l’a pas encore)">✓ Accepter</button>
                   <button type="button" class="cr-decide is-refuse" data-cr-decide="refused" aria-pressed="${decision?.status === 'refused'}"
                     title="La lecture est fausse : à corriger dans ces ajouts">✕ Refuser</button>` : '';
            return `<section class="cr-group${kind ? ` is-${kind}` : ''}${decision ? ` is-${decision.status}` : ''}" data-cr-reading="${esc(reading)}">
                <div class="cr-group-head"><span class="cr-chip cr-reading${kind ? ` is-${kind}` : ''}">${esc(sup(reading))}</span>
                  <span class="cr-what">${kind === 'new-reading' ? 'lecture nouvelle' : kind === 'new-char' ? 'caractère nouveau' : 'lecture du lexique'}
                    · ${shown.length} ajout${shown.length > 1 ? 's' : ''}</span>
                  ${decided}${visa}${decide}
                  ${replace ? `<span class="cr-replaces">Corriger : ${replace}</span>` : ''}</div>
                <ul>${(folded(c.char, reading, shown) ? shown.slice(0, FOLD_SHOW) : shown).map((a) => additionLine(a, c, reading)).join('')}</ul>
                ${folded(c.char, reading, shown) ? `<button type="button" class="cr-unfold" data-cr-unfold>Voir les ${shown.length - FOLD_SHOW} autres ajouts</button>` : ''}</section>`;
        }).join('');
        const unaligned = c.unaligned.filter((a) => state.statuses.has(a.status));
        const loose = unaligned.length ? `<section class="cr-group is-loose"><div class="cr-group-head">
            <span class="cr-what" title="Autant de syllabes que de caractères ? (lecture vide, ton manquant…)">⚠ Lecture non alignée · ${unaligned.length}</span></div>
            <ul>${unaligned.map((a) => additionLine(a, c, null)).join('')}</ul></section>` : '';

        const badgeHtml = badges(c);
        return `<article class="cr-card${toReview(c) ? '' : ' is-seen'}" data-cr-char="${esc(c.char)}">
            <header class="cr-head">
              <span class="hanzi cr-big">${esc(c.char)}</span>
              <span class="cr-uh">${info.mandarin ? `<b>${esc(info.mandarin)}</b> ` : ''}${esc(info.meaning || '')}</span>
              <span class="cr-badges">${badgeHtml}</span>
            </header>
            <div class="cr-compare">
              <div><span class="cr-label">Lexique</span>${lexicon}${examples ? `<ul class="cr-examples">${examples}</ul>` : ''}</div>
              ${withDictionaries ? `<div><span class="cr-label">Dictionnaires</span>${dicts}</div>` : ''}
            </div>
            ${groups}${loose}
        </article>`;
    }

    /** What is left to settle on a character, in short. */
    function badges(c) {
        return [
            c.newChar ? '<span class="cr-badge is-new-char">caractère nouveau</span>' : '',
            c.newReadings.length ? `<span class="cr-badge is-new-reading">${c.newReadings.length} lecture${c.newReadings.length > 1 ? 's' : ''} nouvelle${c.newReadings.length > 1 ? 's' : ''}</span>` : '',
            c.mixed ? `<span class="cr-badge is-mixed">${c.readings.size} lectures différentes</span>` : '',
            c.refused.length ? `<span class="cr-badge is-refused">${c.refused.length} refusée${c.refused.length > 1 ? 's' : ''} à corriger</span>` : '',
            !toReview(c) && c.readings.size ? '<span class="cr-badge is-done">✓ tranché</span>' : '',
        ].join('');
    }

    /** One row of the table; its card under it when open. */
    function row(c) {
        const info = data.chars[c.char] || {};
        const open = state.open.has(c.char);
        const readings = [...c.readings].sort((x, y) => y[1].length - x[1].length).map(([reading, adds]) => {
            const kind = classify(c.char, reading);
            const decision = decisionOf(c.char, reading);
            const n = adds.filter((a) => state.statuses.has(a.status)).length;
            if (!n) return '';
            const what = kind === 'new-reading' ? 'lecture nouvelle' : kind === 'new-char' ? 'caractère nouveau' : 'lecture du lexique';
            const decided = decision ? ` — ${decision.status === 'accepted' ? 'acceptée' : 'refusée'} par ${decision.by}` : '';
            return `<span class="cr-chip cr-reading${kind ? ` is-${kind}` : ''}${decision ? ` is-${decision.status}` : ''}"
                title="${esc(`${what} · ${n} ajout${n > 1 ? 's' : ''}${decided}`)}">${esc(sup(reading))} <small>${n}</small>${
                decision ? (decision.status === 'accepted' ? ' ✓' : ' ✕') : ''}</span>`;
        }).join('');
        const loose = c.unaligned.filter((a) => state.statuses.has(a.status)).length;
        const lexicon = (data.lexicon[c.char] || []).map((r) => esc(sup(r))).join(', ') || '<span class="cr-none">absent</span>';
        const sense = [info.mandarin ? `<b>${esc(info.mandarin)}</b>` : '', esc((info.meaning || '').split(/[;,]/)[0])].filter(Boolean).join(' ');
        return `<tr class="cr-row${toReview(c) ? '' : ' is-seen'}${open ? ' is-open' : ''}" data-cr-row="${esc(c.char)}" tabindex="0"
                aria-expanded="${open}" title="${open ? 'Replier' : 'Détails'} (Entrée) · ↑ ↓ pour parcourir">
              <td class="cr-td-char"><span class="hanzi">${esc(c.char)}</span></td>
              <td class="cr-td-uh">${sense}</td>
              <td class="cr-td-readings">${readings}${loose ? `<span class="cr-chip is-loose" title="Lecture non alignée (autant de syllabes que de caractères ?)">⚠ ${loose}</span>` : ''}</td>
              <td class="cr-td-lex">${lexicon}</td>
              <td class="cr-td-n">${c.count}</td>
              <td class="cr-td-state">${badges(c)}</td>
              <td class="cr-td-open" aria-hidden="true">${open ? '▾' : '▸'}</td>
            </tr>${open ? `<tr class="cr-detail-row"><td colspan="7">${card(c)}</td></tr>` : ''}`;
    }

    function render() {
        if (!box || !data) return;
        const all = characters();
        onCount(all.filter(toReview).length);
        const counts = {
            todo: all.filter(toReview).length, refused: all.filter((c) => c.refused.length).length,
            'new-reading': all.filter((c) => c.newReadings.length).length,
            mixed: all.filter((c) => c.mixed).length, 'new-char': all.filter((c) => c.newChar).length, all: all.length,
        };
        const labels = { todo: 'À trancher', refused: 'Refusées', 'new-reading': 'Lectures nouvelles', mixed: 'Lectures différentes',
            'new-char': 'Caractères nouveaux', all: 'Tous' };
        const statusLabels = AdditionList.statusLabels();
        const shown = all.filter(matches).sort(sorter);
        box.querySelector('[data-cr-filters]').innerHTML = Object.entries(labels).map(([k, l]) =>
            `<button type="button" data-cr-filter="${k}" aria-pressed="${state.filter === k}">${l} <span class="vt-kinds-n">${counts[k]}</span></button>`).join('');
        box.querySelector('[data-cr-statuses]').innerHTML = STATUSES.map((s) =>
            `<label><input type="checkbox" data-cr-status="${s}" ${state.statuses.has(s) ? 'checked' : ''}> ${esc(statusLabels[s] || s)}</label>`).join('');
        const list = box.querySelector('[data-cr-list]');
        list.innerHTML = shown.length ? `<table class="cr-table">
              <thead><tr><th>Car.</th><th class="cr-td-uh">Sens</th><th>Lectures des ajouts</th><th class="cr-td-lex">Lexique</th>
                <th title="Ajouts">Aj.</th><th>À trancher</th><th></th></tr></thead>
              <tbody>${shown.slice(0, state.limit).map(row).join('')}</tbody></table>`
            : '<p class="vt-empty">Rien à relire ici.</p>';
        const n = box.querySelector('[data-cr-shown]');
        if (n) n.textContent = `${shown.length} caractère${shown.length > 1 ? 's' : ''}`;
        box.querySelector('[data-cr-fold]').hidden = !state.open.size;
        // The slideshow: the characters shown, one sheet each.
        const showN = box.querySelector('[data-cr-show-n]');
        if (showN) showN.textContent = `(${shown.length})`;
        const showB = box.querySelector('[data-cr-show]');
        if (showB) showB.disabled = !shown.length;
        // The row gone through from the keyboard keeps the focus.
        if (state.focus) list.querySelector(`[data-cr-row="${CSS.escape(state.focus)}"]`)?.focus({ preventScroll: true });
        const more = box.querySelector('[data-cr-more]');
        more.hidden = shown.length <= state.limit;
        more.textContent = `Afficher plus (${Math.max(shown.length - state.limit, 0)} restants)`;
    }

    function say(text, isError = false) {
        const s = box?.querySelector('[data-cr-status-line]');
        if (!s) return;
        s.textContent = text;
        s.classList.toggle('text-red-700', isError);
    }

    /** Every syllable `reading` of `char` in `adds` becomes `next`: {done, failed}. */
    async function replaceIn(adds, char, reading, next, button) {
        let result = { done: 0, failed: [] };
        await AdditionList.whileBusy(button, 'Correction…', async () => {
            for (const a of adds) {
                const spots = pairs(a.hanzi, a.pinyin).filter((p) => p.char === char && p.reading === reading).reverse();
                let pinyin = a.pinyin;
                spots.forEach((p) => { pinyin = pinyin.slice(0, p.start) + next + pinyin.slice(p.end); });
                try {
                    // The Saisie text held the old reading: rebuilt from the characters and the new reading.
                    const res = await AdditionList.request(`${AdditionList.API}${a.id}`, { pinyin, input_text: '' });
                    table.upsert(res.addition);
                    result.done += 1;
                } catch (err) {
                    result.failed.push(`${a.hanzi} (${err.message})`);
                }
            }
        });
        return result;
    }

    /** Every syllable `reading` of `char` in these additions becomes `next`;
     *  {done, failed} or null. */
    async function replaceReading(char, reading, next, button) {
        const c = characters().find((x) => x.char === char);
        const adds = (c?.readings.get(reading) || []).filter((a) => state.statuses.has(a.status));
        if (!adds.length) return null;
        const n = adds.length;
        if (!confirm(`Remplacer ${sup(reading)} par ${sup(next)} pour ${char} dans ${n} ajout${n > 1 ? 's' : ''} ?`)) return null;
        const res = await replaceIn(adds, char, reading, next, button);
        render();
        say(`✓ ${char} : ${sup(reading)} → ${sup(next)} dans ${res.done} ajout${res.done > 1 ? 's' : ''}.${res.failed.length ? ` Échec : ${res.failed.join(', ')}` : ''}`, res.failed.length > 0);
        return res;
    }

    // ---- the slideshow: one character at a time, the main way to validate ----
    // A character's sheet: the character, its sense, the lexicon's readings
    // (with words) and the dictionaries' on the side; then each reading the
    // additions give it -- a new one first -- with its additions, one line
    // each (characters, pinyin, French · English, status) and their controls:
    // ✓ valider, ✕ rejeter (validators) or ↑ proposer, ✎ corriger in the
    // Saisie, 🗑 supprimer after a confirmation. A new reading is corrected
    // in one gesture (→ ka¹, or another reading typed), given a visa,
    // accepted or refused; « Valider les N » validates a reading's complete
    // additions. An addition shows under each of its characters.
    //
    // Opened from the « Caractères » step (its characters, as filtered) or
    // from the Suivi's « ▶ Diaporama » (the additions of the step shown).

    const show = { dialog: null, keys: [], ids: new Set(), pos: 0, sel: -1, confirm: null, lockedUntil: 0, busy: false, message: '', error: false };

    /** A reading as typed (ka2, KA², ka_), or '' when it isn't one. */
    function typedReading(text) {
        const r = String(text || '').trim().toLowerCase()
            .replace(/[¹²³⁴⁵⁶⁷⁸]/gu, (d) => String('¹²³⁴⁵⁶⁷⁸'.indexOf(d) + 1));
        return /^[a-zü]+[0-9_]?$/u.test(r) ? r : '';
    }

    const decided = (s) => ['validated', 'rejected', 'on_platform'].includes(s);

    /** The current character's additions (those of the slideshow, as they
     *  are now): {readings: [[reading, [additions]]], unaligned, count}. */
    function sheet(char) {
        const readings = new Map();
        const unaligned = [];
        table.additions.filter((a) => show.ids.has(a.id)).forEach((a) => {
            pairs(a.hanzi, a.pinyin).forEach((p) => {
                if (p.char !== char) return;
                if (!p.reading) { if (!unaligned.includes(a)) unaligned.push(a); return; }
                if (!readings.has(p.reading)) readings.set(p.reading, []);
                if (!readings.get(p.reading).includes(a)) readings.get(p.reading).push(a);
            });
        });
        // A reading to settle first (refused, new), then the most used.
        const weight = (r) => (decisionOf(char, r)?.status === 'refused' ? 0 : classify(char, r) && !decisionOf(char, r) ? 1 : classify(char, r) ? 2 : 3);
        const sorted = [...readings].sort((x, y) => weight(x[0]) - weight(y[0]) || y[1].length - x[1].length);
        const count = new Set([...readings.values(), unaligned].flat().map((a) => a.id)).size;
        return { readings: sorted, unaligned, count };
    }

    /** A reading of `char` still to settle: new, and not accepted. */
    const unsettled = (char, reading) => !!classify(char, reading) && decisionOf(char, reading)?.status !== 'accepted';

    /** The additions of the slideshow and its characters, in order: those
     *  with a reading to settle first, then the most used. Each addition is
     *  gone through once, under its lead character (one with a reading to
     *  settle, else the one it shares with the most additions); a character
     *  with a reading to settle always has its sheet. */
    function prepare(additions) {
        show.ids = new Set(additions.map((a) => a.id));
        const used = new Map();
        const toSettle = new Set();
        additions.forEach((a) => new Set(pairs(a.hanzi, a.pinyin).map((p) => {
            if (p.char !== '□' && p.reading && unsettled(p.char, p.reading)) toSettle.add(p.char);
            return p.char;
        })).forEach((ch) => { if (ch !== '□') used.set(ch, (used.get(ch) || 0) + 1); }));
        const order = (x, y) => (toSettle.has(y) - toSettle.has(x)) || used.get(y) - used.get(x) || x.localeCompare(y);
        const keys = new Set(toSettle);
        additions.forEach((a) => {
            const chars = [...new Set(pairs(a.hanzi, a.pinyin).map((p) => p.char))].filter((ch) => ch !== '□').sort(order);
            if (chars.length) keys.add(chars[0]);
        });
        show.keys = [...keys].sort(order);
    }

    function showDialog() {
        if (show.dialog) return show.dialog;
        const d = document.createElement('dialog');
        d.className = 'vs-dialog cf-dialog';
        d.setAttribute('aria-labelledby', 'cf-title');
        d.innerHTML = `<div class="cf-top"><b id="cf-title"></b><span class="cf-prog" aria-hidden="true"><i></i></span>
              <span class="cf-sum" data-cf-sum></span><span class="cf-sp"></span>
              <button type="button" class="cf-x" data-cs="close" aria-label="Fermer le diaporama">✕</button></div>
            <nav class="vs-steps cf-steps" data-cf-steps aria-label="Étapes du parcours" hidden></nav>
            <div class="cf-body" data-cs-card></div>
            <div class="cf-nav"><button type="button" data-cs-nav="-1">← <span>Précédent</span></button>
              <p class="cf-keys" aria-hidden="true"><kbd>←</kbd><kbd>→</kbd> caractère · <kbd>↑</kbd><kbd>↓</kbd> ajout ·
                <kbd>V</kbd> valider · <kbd>R</kbd> rejeter · <kbd>E</kbd> corriger · <kbd>Suppr</kbd> supprimer ·
                <kbd>1</kbd>…<kbd>5</kbd> corriger la lecture · <kbd>L</kbd> autre lecture · <kbd>A</kbd> <kbd>X</kbd> accepter, refuser la lecture</p>
              <button type="button" data-cs-nav="1"><span>Suivant</span> →</button></div>`;
        document.body.appendChild(d);
        d.addEventListener('click', onShowClick);
        d.addEventListener('submit', (e) => {
            const form = e.target.closest('[data-cs-other]');
            if (!form) return;
            e.preventDefault();
            const next = typedReading(form.querySelector('input').value);
            if (!next) { slide('Lecture non reconnue : des lettres puis un chiffre de ton (ka2).', true); return; }
            fix(form.closest('[data-cf-reading]').dataset.cfReading, next, form.querySelector('button'));
        });
        // On the whole page while it is open: a redrawn sheet drops the focused
        // button, and keys stopped there never reached the dialog.
        document.addEventListener('keydown', (e) => { if (d.open) onShowKey(e); });
        // Échap first closes a confirmation, then the slideshow.
        d.addEventListener('cancel', (e) => { if (show.confirm !== null) { e.preventDefault(); show.confirm = null; slide(); } });
        d.addEventListener('close', () => { if (box) render(); });
        const card = d.querySelector('[data-cs-card]');
        let x0 = null;
        let y0 = null;
        card.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
        card.addEventListener('touchend', (e) => {
            if (x0 === null || e.target.closest('input')) { x0 = null; return; }
            const dx = e.changedTouches[0].clientX - x0;
            const dy = e.changedTouches[0].clientY - y0;
            x0 = null;
            if (Math.abs(dx) > 70 && Math.abs(dx) > 2 * Math.abs(dy)) move(dx < 0 ? 1 : -1);
        });
        document.addEventListener('visas-change', () => { if (d.open) slide(); });
        show.dialog = d;
        return d;
    }

    /** Opens the slideshow on `additions` (default: those of the « Caractères »
     *  step as filtered), from `startChar` if given. */
    function openShow(additions = null, startChar = '') {
        if (!data || !table) return false;
        if (!additions) {
            const chars = characters().filter(matches).sort(sorter);
            // « Masquer les 👍 » (le réglage de la table, commun à tous les diaporamas).
            const hidden = (a) => table.hideApproved && typeof ValidationTable !== 'undefined' && ValidationTable.approved(ValidationTable.visaCounts(a));
            additions = [...new Set(chars.flatMap((c) => [...c.readings.values(), c.unaligned].flat()))].filter((a) => state.statuses.has(a.status) && !hidden(a));
            prepare(additions);
            // The table's order, not the slideshow's own.
            show.keys = chars.map((c) => c.char).filter((ch) => show.keys.includes(ch));
        } else {
            prepare(additions);
        }
        if (!show.keys.length) { say('Aucun caractère à passer en revue avec ce filtre.', true); return false; }
        const from = startChar || state.focus;
        show.pos = Math.max(0, from ? show.keys.indexOf(from) : 0);
        show.sel = -1;
        show.confirm = null;
        show.message = '';
        const d = showDialog();
        slide();
        if (!d.open) d.showModal();
        return true;
    }

    function locked() {
        const now = Date.now();
        if (now < show.lockedUntil || show.busy) return true;
        show.lockedUntil = now + 450;
        return false;
    }

    function move(step, { force = false, message = '' } = {}) {
        if (!force && locked()) return;
        const next = Math.min(show.keys.length - 1, Math.max(0, show.pos + step));
        if (next === show.pos) { slide(message || (step > 0 ? 'C’était le dernier caractère.' : '')); return; }
        show.pos = next;
        show.sel = -1;
        show.confirm = null;
        const card = show.dialog.querySelector('[data-cs-card]');
        card.classList.add('is-changing');
        setTimeout(() => { slide(message); card.classList.remove('is-changing'); card.querySelector('.cf-main')?.scrollTo(0, 0); }, 120);
    }

    /** « 屋家 wuk5ga1 — maison » (char_review.py) -> caractères, pinyin, sens. */
    function example(text) {
        const m = /^(\S+)\s+(\S+)\s+—\s*(.*)$/.exec(String(text || ''));
        if (!m) return `<li><span class="hanzi">${esc(text)}</span></li>`;
        return `<li title="${esc(`${m[1]} ${sup(m[2])} — ${m[3]}`)}"><span class="hanzi cf-ex-h">${esc(AdditionList.platformHanzi(m[1]))}</span>
            <span class="cf-ex-p">${esc(sup(m[2]))}</span><span class="cf-ex-f">${esc(m[3])}</span></li>`;
    }

    function lexiconSide(char) {
        const info = data.chars[char] || {};
        const words = info.words || {};
        const lexicon = (data.lexicon[char] || []).map((r) => {
            const w = words[r];
            return `<li class="cf-lexr"><div class="cf-lexh"><b>${esc(sup(r))}</b>${w ? `<span class="cf-cnt">${w.count} mot${w.count > 1 ? 's' : ''}</span>` : ''}</div>
                ${w?.words?.length ? `<ul class="cf-ex">${w.words.slice(0, 2).map(example).join('')}</ul>` : ''}</li>`;
        }).join('');
        let dicts = '';
        if (withDictionaries) {
            const grouped = new Map();
            (info.sources || []).forEach((s) => {
                const k = s.wenfa || `?${s.raw}`;
                if (!grouped.has(k)) grouped.set(k, []);
                grouped.get(k).push(s);
            });
            dicts = [...grouped].map(([wenfa, list]) => {
                const title = list.map((s) => `${s.source} : ${s.raw}${s.doubtful ? ' (⚠ douteuse)' : ''}`).join('\n');
                return `<span class="cf-chip${list.every((s) => s.doubtful) ? ' is-doubt' : ''}" title="${esc(title)}"><b>${esc(wenfa.startsWith('?') ? wenfa.slice(1) : sup(wenfa))}</b> ${
                    esc(list.map((s) => s.source.split(' ')[0]).join(', '))}</span>`;
            }).join('') || '<small>aucun</small>';
        }
        const next = show.keys.slice(show.pos + 1, show.pos + 4);
        return `<aside class="cf-side">
            <div class="cf-id">
              <div class="hanzi cf-big">${esc(char)}</div>
              <a class="cf-quick" href="/dictionnaire-caracteres?${new URLSearchParams({ c: char })}#rapide" target="_blank" rel="noopener"
                 title="Lectures dans les sources, Rey et hakkadictionary.com, sur une page">⚡ Dictionnaires</a>
              ${info.mandarin || info.meaning ? `<div class="cf-uh">${info.mandarin ? `<b>${esc(info.mandarin)}</b>` : ''}${info.meaning ? `<span>${esc(info.meaning)}</span>` : ''}</div>` : ''}
            </div>
            <section class="cf-sec"><h3 class="cf-lbl">Lexique</h3>${lexicon ? `<ul class="cf-lex">${lexicon}</ul>` : '<span class="cr-none">absent du lexique</span>'}</section>
            ${withDictionaries ? `<section class="cf-sec cf-dicts"><h3 class="cf-lbl">Dictionnaires</h3><div class="cf-chips">${dicts}</div></section>` : ''}
            ${next.length ? `<div class="cf-next"><span class="cf-lbl">Ensuite</span><span class="cf-chips">${next.map((c) => `<span class="cf-chip hanzi">${esc(c)}</span>`).join('')}</span></div>` : ''}
          </aside>`;
    }

    /** One addition: characters, pinyin (the syllable marked), French ·
     *  English, status, controls -- or the confirmation of its deletion. */
    function line(a, char, reading, k) {
        const labels = AdditionList.statusLabels();
        const missing = AdditionList.missing(a);
        const validator = AdditionList.canValidate();
        const remarks = table.openRemarks ? table.openRemarks(a.id) : [];
        const sel = k === show.sel ? ' is-sel' : '';
        if (show.confirm === a.id) {
            return `<li class="cf-row is-confirm${sel}" data-cf-row="${k}" data-id="${a.id}">
                <span class="hanzi cf-h">${esc(AdditionList.platformHanzi(a.hanzi))}</span>
                <span class="cf-msg">Supprimer « ${esc(AdditionList.platformHanzi(a.hanzi))} »${a.french ? ` (${esc(a.french)})` : ''} ? C’est définitif.</span>
                <span class="cf-acts"><button type="button" class="cf-t is-red" data-cf="delete-yes">Supprimer</button>
                  <button type="button" class="cf-t" data-cf="delete-no">Annuler</button></span></li>`;
        }
        const own = (s) => a.status === s;
        const main = validator
            ? `<button type="button" class="cf-i is-ok" data-cf-status="validated" aria-pressed="${own('validated')}" ${own('validated') || own('on_platform') || missing.length ? 'disabled' : ''}
                 title="${missing.length ? esc(`Incomplet : ${missing.join(', ')}`) : 'Valider (V)'}">✓</button>
               <button type="button" class="cf-i is-ko" data-cf-status="rejected" aria-pressed="${own('rejected')}" ${own('rejected') || own('on_platform') ? 'disabled' : ''} title="Rejeter (R)">✕</button>`
            : `<button type="button" class="cf-i is-ok" data-cf-status="review" ${!own('draft') || missing.length ? 'disabled' : ''}
                 title="${missing.length ? esc(`Incomplet : ${missing.join(', ')}`) : 'Proposer à la validation (V)'}">↑</button>`;
        const back = own('review') || own('validated') || own('rejected')
            ? `<button type="button" class="cf-i" data-cf-status="draft" ${decided(a.status) && !validator ? 'disabled' : ''} title="Renvoyer en brouillon (B)">↺</button>` : '';
        const canDelete = validator || !decided(a.status);
        return `<li class="cf-row is-${esc(a.status)}${sel}" data-cf-row="${k}" data-id="${a.id}">
            <span class="hanzi cf-h">${markHanzi(a)}</span>
            <span class="cf-p">${reading ? pinyinMarked(a, char, reading) : esc(AdditionList.superscriptTones(a.pinyin)) || '<i>—</i>'}</span>
            <span class="cf-fr">${esc(a.french) || '<i class="cf-miss">français ?</i>'}${a.english ? ` <i class="cf-en" lang="en">· ${esc(a.english)}</i>` : ' <i class="cf-miss">· anglais ?</i>'}${
                a.kind !== 'word' ? ' <small class="cf-kind">expression</small>' : ''}</span>
            <span class="cf-st"><i class="cf-dot is-${esc(a.status)}"></i>${esc((labels[a.status] || a.status).toLowerCase())}</span>
            <span class="cf-acts">${main}${back}
              <button type="button" class="cf-i" data-cf="edit" title="Corriger dans la Saisie (E)">✎</button>
              <button type="button" class="cf-i" data-cf="delete" ${canDelete ? '' : 'disabled'}
                title="${canDelete ? 'Supprimer (Suppr)' : 'Seuls les validateurs suppriment un ajout validé ou rejeté'}">🗑</button></span>
            ${sub(a, remarks)}</li>`;
    }

    /** Sous la ligne : qui l'a saisi (et modifié), ses observations, sa
     *  source, les remarques ouvertes (personnes et IA). */
    function sub(a, remarks) {
        const parts = [];
        const who = a.by_ai ? '🤖 IA' : (a.created_by || '');
        if (who) {
            const changed = a.updated_by && a.updated_by !== a.created_by ? ` → <b>${esc(a.updated_by)}</b>` : '';
            parts.push(`<span class="cf-who" title="Saisi le ${esc(new Date(a.created_at).toLocaleDateString('fr-FR'))}">✍ <b>${esc(who)}</b>${changed}</span>`);
        }
        if ((a.observations || '').trim()) parts.push(`<span class="cf-obs" title="${esc(a.observations)}">📝 ${esc(a.observations)}</span>`);
        if ((a.source || '').trim()) parts.push(`<span title="Source : ${esc(a.source)}">📄 ${esc(a.source)}</span>`);
        remarks.forEach((r) => {
            const text = r.has_proposal ? `${r.field_label} → ${r.proposed_value}${r.text ? ` (${r.text})` : ''}` : r.text;
            parts.push(`<span class="cf-rmk${r.by_ai ? ' is-ai' : ''}" title="${esc(`${r.by_ai ? 'IA' : r.author || '?'} : ${text}`)}">${
                r.by_ai ? '🤖' : `💬 <b>${esc(r.author || '?')}</b> :`} ${esc(text)}</span>`);
        });
        parts.push(AdditionList.quickLinks(a, '⚡'));
        return `<div class="cf-sub">${parts.join('')}</div>`;
    }

    /** The current character, drawn again (after a change: fresh data). */
    function slide(message = show.message, isError = show.error) {
        const d = show.dialog;
        if (!d || !data) return;
        show.message = message;
        show.error = isError;
        // Les étapes du parcours en haut (posées par le Suivi : steps()) : on passe au diaporama d'une autre étape.
        const steps = d.querySelector('[data-cf-steps]');
        const html = show.steps?.html() || '';
        steps.innerHTML = html;
        steps.hidden = !html;
        const card = d.querySelector('[data-cs-card]');
        const char = show.keys[show.pos];
        const s = sheet(char);
        const toSettle = s.readings.filter(([r]) => classify(char, r) && decisionOf(char, r)?.status !== 'accepted').length;
        d.querySelector('#cf-title').innerHTML = `<span class="cf-mode">Par caractère</span>🔤 <span class="hanzi">${esc(char)}</span> <span class="cf-n">${show.pos + 1} / ${show.keys.length}</span>`;
        d.querySelector('.cf-prog i').style.width = `${Math.round(100 * (show.pos + 1) / show.keys.length)}%`;
        d.querySelector('[data-cf-sum]').textContent = `${s.count} ajout${s.count > 1 ? 's' : ''}${toSettle ? ` · ${toSettle} lecture${toSettle > 1 ? 's' : ''} à trancher` : ''}`;
        d.querySelector('[data-cs-nav="-1"]').disabled = show.pos === 0;
        d.querySelector('[data-cs-nav="1"]').disabled = show.pos === show.keys.length - 1;
        const validator = AdditionList.canValidate();
        const decider = typeof Visas !== 'undefined' && Visas.canDecide();
        let k = 0;
        const groups = s.readings.map(([reading, adds]) => {
            const kind = classify(char, reading);
            const decision = decisionOf(char, reading);
            const n = adds.length;
            const ready = adds.filter((a) => !decided(a.status) && !AdditionList.missing(a).length);
            const head = kind ? (() => {
                const fixes = alternatives({ char, readings: new Map(s.readings) }, reading).map((r, i) => `<button type="button" class="cf-t is-fix" data-cf-fix="${esc(r)}"
                    title="Remplacer ${esc(sup(reading))} par ${esc(sup(r))} pour ${esc(char)} dans ${n === 1 ? 'cet ajout' : `ces ${n} ajouts`}"><kbd>${i + 1}</kbd>→ ${esc(sup(r))}</button>`).join('');
                const verdict = decision ? `<span class="cr-decision is-${decision.status}">${decision.status === 'accepted' ? '✓ acceptée' : '✕ refusée'} par ${esc(decision.by)}</span>` : '';
                const visa = typeof Visas !== 'undefined' && Visas.ready() ? Visas.html('reading', `${char}|${reading}`) : '';
                return `<span class="cf-m"><b>${kind === 'new-char' ? 'caractère nouveau' : 'lecture nouvelle'}</b> · ${n} ajout${n > 1 ? 's' : ''}</span>${verdict}${visa}
                    <span class="cf-sp"></span><span class="cf-fixes">${fixes}
                    <form data-cs-other class="cf-other"><input type="text" placeholder="autre (ka2)" aria-label="Autre lecture"
                      autocomplete="off" autocapitalize="off" spellcheck="false"><button type="submit" class="cf-t">OK</button></form></span>
                    ${decider ? `<button type="button" class="cf-t is-ok" data-cs-decide="accepted" aria-pressed="${decision?.status === 'accepted'}"
                        title="La lecture est juste, même si le lexique ne l’a pas encore (A)">Accepter</button>
                      <button type="button" class="cf-t is-ko" data-cs-decide="refused" aria-pressed="${decision?.status === 'refused'}"
                        title="La lecture est fausse : à corriger dans ces ajouts (X)">Refuser</button>` : ''}`;
            })() : `<span class="cf-m">lexique · ${n} ajout${n > 1 ? 's' : ''}</span><span class="cf-sp"></span>`;
            const all = validator && ready.length > 1
                ? `<button type="button" class="cf-t is-ok" data-cf-all title="Valider les ajouts complets de cette lecture">✓ Valider les ${ready.length}</button>` : '';
            return `<section class="cf-grp${kind ? ` is-${kind}` : ''}${decision ? ` is-${decision.status}` : ''}" data-cf-reading="${esc(reading)}">
                <div class="cf-gh"><span class="cf-rd">${esc(sup(reading))}</span>${head}${all}</div>
                <ul>${adds.map((a) => line(a, char, reading, k++)).join('')}</ul></section>`;
        }).join('');
        const loose = s.unaligned.length ? `<section class="cf-grp is-loose" data-cf-reading="">
            <div class="cf-gh"><span class="cf-m" title="Autant de syllabes que de caractères ? (lecture vide, ton manquant…)">⚠ lecture non alignée · ${s.unaligned.length}</span></div>
            <ul>${s.unaligned.map((a) => line(a, char, null, k++)).join('')}</ul></section>` : '';
        card.innerHTML = `${lexiconSide(char)}<section class="cf-main" data-cr-char="${esc(char)}">
            ${groups || loose ? `${groups}${loose}` : `<p class="cf-empty">Plus aucun ajout pour ${esc(char)} ici.</p>`}
            <p class="vs-message${isError ? ' is-error' : ''}" role="status">${esc(message)}</p></section>`;
        if (show.sel >= k) show.sel = k - 1;
        card.querySelector('.cf-row.is-sel')?.scrollIntoView({ block: 'nearest' });
    }

    const rowOf = (el) => el.closest('[data-id]');
    const addition = (id) => table.additions.find((a) => a.id === Number(id));
    const readingOf = (el) => el.closest('[data-cf-reading]')?.dataset.cfReading ?? null;

    /** Every `reading` of the current character becomes `next` in its additions. */
    async function fix(reading, next, button) {
        const char = show.keys[show.pos];
        if (!reading || next === reading || show.busy) return;
        const adds = (sheet(char).readings.find(([r]) => r === reading) || [null, []])[1];
        if (!adds.length) return;
        show.busy = true;
        try {
            const res = await replaceIn(adds, char, reading, next, button);
            slide(`✓ ${char} : ${sup(reading)} → ${sup(next)} dans ${res.done} ajout${res.done > 1 ? 's' : ''}.${res.failed.length ? ` Échec : ${res.failed.join(', ')}` : ''}`, res.failed.length > 0);
        } finally {
            show.busy = false;
        }
    }

    async function decideShown(reading, status, button) {
        const char = show.keys[show.pos];
        if (show.busy || !reading || typeof Visas === 'undefined' || !Visas.canDecide()) return;
        show.busy = true;
        try {
            await Visas.decide(char, reading, status, button);
        } finally {
            show.busy = false;
        }
        const now = decisionOf(char, reading)?.status;
        slide(now === 'accepted' ? `✓ ${char} ${sup(reading)} acceptée.`
            : now === 'refused' ? `✕ ${char} ${sup(reading)} refusée : choisissez la bonne lecture (→).` : '');
    }

    async function setStatus(ids, status, button) {
        if (show.busy) return;
        if (status === 'validated' && !AdditionList.confirmReadings(ids.map(addition).filter(Boolean))) return;
        show.busy = true;
        const done = { validated: 'validé', rejected: 'rejeté', draft: 'renvoyé en brouillon', review: 'proposé' }[status];
        let failed = [];
        try {
            await AdditionList.whileBusy(button, '…', async () => {
                for (const id of ids) {
                    try {
                        table.upsert((await AdditionList.request(`${AdditionList.API}${id}`, { status })).addition);
                    } catch (err) {
                        failed.push(`${addition(id)?.hanzi || id} (${err.message})`);
                    }
                }
            });
        } finally {
            show.busy = false;
        }
        const n = ids.length - failed.length;
        slide(failed.length ? `Échec : ${failed.join(', ')}` : `✓ ${n > 1 ? `${n} ajouts ` : ''}${done}${n > 1 ? 's' : ''}.`, failed.length > 0);
    }

    async function remove(id, button) {
        if (show.busy) return;
        show.busy = true;
        try {
            await AdditionList.whileBusy(button, '…', async () => {
                const a = addition(id);
                await AdditionList.request(`${AdditionList.API}${id}/supprimer`, {});
                table.additions = table.additions.filter((x) => x.id !== id);
                table.onRemove?.(id);
                table.render();
                show.confirm = null;
                show.ids.delete(id);
                slide(`🗑 « ${a?.hanzi || ''} » supprimé.`);
            });
        } catch (err) {
            show.confirm = null;
            slide(`Échec : ${err.message}`, true);
        } finally {
            show.busy = false;
        }
    }

    function editShown(id) {
        const char = show.keys[show.pos];
        const s = sheet(char);
        const ids = [...new Set([...s.readings.map(([, adds]) => adds), s.unaligned].flat().map((a) => a.id))];
        AdditionList.rememberReview(ids.includes(id) ? ids : [id], `${location.pathname}${location.search}`, `Caractère ${char}`);
        location.href = `${table.saisieUrl || '/saisie/'}?modifier=${id}`;
    }

    function onShowClick(e) {
        const d = show.dialog;
        if (e.target.closest('[data-cs="close"]')) { d.close(); return; }
        if (e.target.closest('[data-vs-hide-approved]')) { show.steps?.toggleApproved?.(); return; }
        const step = e.target.closest('[data-vs-step]');
        if (step) {
            if (step.dataset.vsStep !== 'caracteres') { d.close(); show.steps?.go(step.dataset.vsStep); }
            return;
        }
        const nav = e.target.closest('[data-cs-nav]');
        if (nav) { move(Number(nav.dataset.csNav)); return; }
        const row = rowOf(e.target);
        const b = e.target.closest('button');
        if (row && !b) { show.sel = Number(row.dataset.cfRow); slide(); return; }
        if (!b || e.detail > 1) return;                      // the 2nd click of a double click
        const dec = b.closest('[data-cs-decide]');
        if (dec) { decideShown(readingOf(dec), dec.dataset.csDecide, dec); return; }
        if (b.dataset.cfFix) { fix(readingOf(b), b.dataset.cfFix, b); return; }
        if (b.hasAttribute('data-cf-all')) {
            const reading = readingOf(b);
            const adds = (sheet(show.keys[show.pos]).readings.find(([r]) => r === reading) || [null, []])[1];
            setStatus(adds.filter((a) => !decided(a.status) && !AdditionList.missing(a).length).map((a) => a.id), 'validated', b);
            return;
        }
        if (!row) return;
        const id = Number(row.dataset.id);
        show.sel = Number(row.dataset.cfRow);
        if (b.dataset.cfStatus) { setStatus([id], b.dataset.cfStatus, b); return; }
        if (b.dataset.cf === 'edit') { editShown(id); return; }
        if (b.dataset.cf === 'delete') { show.confirm = id; slide(); d.querySelector('[data-cf="delete-no"]')?.focus(); return; }
        if (b.dataset.cf === 'delete-no') { show.confirm = null; slide(); return; }
        if (b.dataset.cf === 'delete-yes') remove(id, b);
    }

    /** ← → (Page↑ Page↓) character, ↑ ↓ addition, Début / Fin; on the
     *  addition chosen: V valider (or proposer), R rejeter, B brouillon,
     *  E corriger, Suppr supprimer (Entrée confirms); on its reading:
     *  1…5 the readings offered, L another one, A accepter, X refuser. */
    function onShowKey(e) {
        if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.target.closest?.('input, textarea, select')) return;
        const d = show.dialog;
        const rows = [...d.querySelectorAll('[data-cf-row]')];
        if (show.confirm !== null && e.key === 'Enter') { e.preventDefault(); d.querySelector('[data-cf="delete-yes"]')?.click(); return; }
        const step = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1 }[e.key];
        if (step) { e.preventDefault(); move(step); return; }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (!rows.length) return;
            show.sel = Math.min(rows.length - 1, Math.max(0, show.sel + (e.key === 'ArrowDown' ? 1 : -1)));
            show.confirm = null;
            slide();
            return;
        }
        if (e.key === 'Home' || e.key === 'End') {
            e.preventDefault();
            move(e.key === 'Home' ? -show.pos : show.keys.length - 1 - show.pos);
            return;
        }
        // Without a chosen addition, the keys act on the first one.
        const row = rows[Math.max(0, show.sel)];
        if (!row) return;
        const group = row.closest('[data-cf-reading]');
        const key = e.key.toLowerCase();
        let target = null;
        if (key === 'delete' || key === 'backspace') target = row.querySelector('[data-cf="delete"]');
        else if (key === 'v') target = row.querySelector('[data-cf-status="validated"], [data-cf-status="review"]');
        else if (key === 'r') target = row.querySelector('[data-cf-status="rejected"]');
        else if (key === 'b') target = row.querySelector('[data-cf-status="draft"]');
        else if (key === 'e') target = row.querySelector('[data-cf="edit"]');
        else if (key === 'a') target = group?.querySelector('[data-cs-decide="accepted"]');
        else if (key === 'x') target = group?.querySelector('[data-cs-decide="refused"]');
        else if (/^[1-9]$/.test(key)) target = group?.querySelectorAll('[data-cf-fix]')[Number(key) - 1];
        else if (key === 'l') {
            const input = group?.querySelector('[data-cs-other] input');
            if (input) { e.preventDefault(); input.focus(); }
            return;
        }
        if (target && !target.disabled) {
            e.preventDefault();
            show.sel = Number(row.dataset.cfRow);
            target.click();
        }
    }

    function edit(id, char) {
        const c = characters().find((x) => x.char === char);
        const ids = c ? [...new Set([...c.readings.values(), c.unaligned].flat().filter((a) => state.statuses.has(a.status)).map((a) => a.id))] : [id];
        AdditionList.rememberReview(ids.includes(id) ? ids : [id],
            `${location.pathname}?etape=caracteres&car=${encodeURIComponent(char)}`, `Caractère ${char}`);
        location.href = `${table.saisieUrl || '/saisie/'}?modifier=${id}`;
    }

    function bind() {
        box.addEventListener('click', (e) => {
            const f = e.target.closest('[data-cr-filter]');
            if (f) { state.filter = f.dataset.crFilter; state.limit = PAGE; render(); return; }
            if (e.target.closest('[data-cr-more]')) { state.limit += PAGE; render(); return; }
            if (e.target.closest('[data-cr-fold]')) { state.open.clear(); render(); return; }
            if (e.target.closest('[data-cr-show]')) { openShow(); return; }
            const r = e.target.closest('[data-cr-row]');
            if (r) { toggleRow(r.dataset.crRow); return; }
            const cardEl = e.target.closest('[data-cr-char]');
            if (!cardEl) return;
            const char = cardEl.dataset.crChar;
            if (e.target.closest('[data-cr-unfold]')) {
                state.unfolded.add(`${char}|${e.target.closest('[data-cr-reading]').dataset.crReading}`);
                render();
                return;
            }
            const dec = e.target.closest('[data-cr-decide]');
            if (dec) { Visas.decide(char, dec.closest('[data-cr-reading]').dataset.crReading, dec.dataset.crDecide, dec); return; }
            const ed = e.target.closest('[data-cr-edit]');
            if (ed) { edit(Number(ed.dataset.crEdit), char); return; }
            const rep = e.target.closest('[data-cr-replace]');
            if (rep) replaceReading(char, rep.closest('[data-cr-reading]').dataset.crReading, rep.dataset.crReplace, rep);
        });
        box.addEventListener('change', (e) => {
            const s = e.target.closest('[data-cr-status]');
            if (!s) return;
            if (s.checked) state.statuses.add(s.dataset.crStatus); else state.statuses.delete(s.dataset.crStatus);
            render();
        });
        box.querySelector('[data-cr-search]').addEventListener('input', (e) => {
            state.search = e.target.value;
            state.limit = PAGE;
            state.focus = '';
            render();
        });
        // Entrée in the search: the first character found, open.
        box.querySelector('[data-cr-search]').addEventListener('keydown', (e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); box.querySelector('[data-cr-row]')?.focus(); return; }
            if (e.key !== 'Enter') return;
            e.preventDefault();
            const first = box.querySelector('[data-cr-row]');
            if (first && !state.open.has(first.dataset.crRow)) toggleRow(first.dataset.crRow);
        });
        box.querySelector('[data-cr-sort]').addEventListener('change', (e) => { state.sort = e.target.value; render(); });
        // The table from the keyboard: ↑ ↓ from row to row, Entrée or Espace opens it.
        box.addEventListener('keydown', (e) => {
            const r = e.target.closest?.('[data-cr-row]');
            if (!r) return;
            const rows = [...box.querySelectorAll('[data-cr-row]')];
            const i = rows.indexOf(r);
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                const next = rows[i + (e.key === 'ArrowDown' ? 1 : -1)];
                if (next) { state.focus = next.dataset.crRow; next.focus(); next.scrollIntoView({ block: 'nearest' }); }
                else if (e.key === 'ArrowUp') box.querySelector('[data-cr-search]').focus();
            } else if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                toggleRow(r.dataset.crRow);
            } else if (e.key === 'Escape' && state.open.has(r.dataset.crRow)) {
                toggleRow(r.dataset.crRow);
            }
        });
    }

    function toggleRow(char) {
        if (state.open.has(char)) state.open.delete(char); else state.open.add(char);
        state.focus = char;
        render();
    }

    return {
        load,
        pairs,
        classify,
        markHanzi,
        notes,
        readingWarnings,
        readingWarning,
        ready: () => !!data,
        /** The slideshow on the additions of `t` given (default: those of
         *  the « Caractères » step), from `startChar`; false when empty. */
        slideshow(t, additions = null, startChar = '') {
            table = t;
            return openShow(additions, startChar);
        },
        /** Les étapes du parcours en haut du diaporama : {html(), go(step)}. */
        steps(s) { show.steps = s; },
        /** The characters still to review among the additions of `t`. */
        count(t) {
            if (!data) return 0;
            table = t;
            return characters().filter(toReview).length;
        },
        /** Shows the step in `el` for the additions of `t` (ValidationTable);
         *  `count(n)`: the characters still to review. */
        async show(el, t, count) {
            table = t;
            onCount = count || onCount;
            if (box !== el) {
                box = el;
                const car = new URLSearchParams(location.search).get('car') || '';
                state.search = car;
                if (car) state.filter = 'all';
                // Opened for one character (a link, « Retour » from the Saisie): its row open.
                if (car && [...car].length === 1) state.open.add(car);
                box.innerHTML = `<div class="cr-tools">
                    <input type="search" data-cr-search placeholder="Caractère, lecture (ka1), sens, mot…" value="${esc(car)}"
                      aria-label="Chercher un caractère : caractère, lecture, sens, mot ou français"
                      class="min-h-9 w-full sm:w-72 px-3 py-1.5 border border-gray-300 rounded-md text-base bg-white">
                    <label class="cr-sort">Trier <select data-cr-sort class="min-h-9 px-2 border border-gray-300 rounded-md bg-white text-sm">
                      ${Object.entries(SORTS).map(([k, l]) => `<option value="${k}"${state.sort === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
                    <span class="vt-sub" data-cr-shown></span>

                    <button type="button" data-cr-fold class="saisie-btn saisie-btn-neutral" hidden>Tout replier</button>
                    <div class="vt-kinds" role="group" aria-label="Quels caractères" data-cr-filters></div>
                    <div class="cr-statuses" data-cr-statuses></div>
                  </div>
                  <p class="cr-legend"><span class="cr-new-char">字</span> caractère absent du lexique ·
                    <span class="cr-new-reading">字</span> lecture que le lexique ne donne pas à ce caractère
                    (aussi dans les tableaux du suivi) · « → » remplace la lecture dans tous les ajouts du groupe ·
                    👍 👎 votre visa sur une lecture, les validateurs l’acceptent ou la refusent ·
                    <span class="cr-keys">clavier : ↓ depuis la recherche, ↑ ↓ d’une ligne à l’autre, Entrée ouvre ou replie</span>.</p>
                  <div data-cr-status-line class="text-sm min-h-5" role="status"></div>
                  <div data-cr-list class="cr-list"><p class="vt-sub">Chargement des lectures…</p></div>
                  <button type="button" data-cr-more class="saisie-btn saisie-btn-neutral vt-more" hidden></button>`;
                bind();
            }
            if (data) render();
            try {
                await load(true);
                render();
            } catch (err) {
                box.querySelector('[data-cr-list]').innerHTML = `<p class="text-sm text-red-700">Échec du chargement : ${esc(err.message)}</p>`;
            }
        },
        render,
    };
})();
