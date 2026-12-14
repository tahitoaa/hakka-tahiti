/* =========================================================================
   DuplicateAlert — pendant la saisie, ce qui existe déjà et ressemble à
   l'entrée tapée : le bandeau « ⚠ Doublon » du formulaire (Saisie.js), le
   plus tôt possible, pour ne pas retaper un mot ou une expression.

   Deux niveaux :
   - « probable » : les mêmes caractères (formes simplifiées, HanziForms) ;
   - « possible » : la même suite de syllabes, SANS LES TONS, dès que les
     syllabes sont tapées, avant même le choix des caractères. Chaque
     syllabe tapée vaut toutes les lectures que proposent ses suggestions
     (donc aussi une syllabe tapée en McIver, en Bao'an…) ; un caractère
     déjà choisi vaut ses lectures connues. À partir de deux syllabes :
     une seule ramènerait tous les homophones (même règle que
     addition_duplicates.py). Une fois tous les caractères choisis, il ne
     reste du « possible » que la même prononciation, tons compris.

   Comparé à ce qui est du même type (mot / expression) : le lexique et les
   ajouts qui ne sont pas rejetés. Rien n'est bloqué : c'est un avertissement
   ; le Suivi garde la recherche complète des doublons (Duplicates).
   ========================================================================= */
const DuplicateAlert = {
    MIN_SYLLABLES: 2,
    MAX_SHOWN: 5,

    /** Le pinyin en syllabes sans ton : « wuk⁵ ka¹ », « wuk5ka1 » ->
     *  ['wuk', 'ka'] ; un bloc «…» (texte sans caractère) n'en a pas. */
    toneless(pinyin) {
        return String(pinyin || '').toLowerCase().replace(/«[^»]*»?/g, ' ')
            .replace(/[’']/g, '').split(/[^a-zü]+/).filter(Boolean);
    },

    /** Le pinyin avec ses tons, en une clé : « wuk⁵ ka¹ » -> wuk5ka1. */
    toned(pinyin) {
        return String(pinyin || '').toLowerCase().replace(/«[^»]*»?/g, ' ')
            .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/g, (c) => String('⁰¹²³⁴⁵⁶⁷⁸⁹'.indexOf(c)))
            .replace(/[^a-zü0-9_]/g, '');
    },

    /** Les caractères seuls, simplifiés : « 若 爸爸:père 在 » -> 若爸爸在. */
    hanziKey(text) {
        const han = String(text || '').replace(/«[^»]*»?/g, ' ').replace(/:\S*/g, ' ')
            .replace(/\([^()]*\)/g, ' ').match(/\p{Script=Han}/gu) || [];
        const chars = han.join('');
        return typeof HanziForms !== 'undefined' ? HanziForms.canon(chars) : chars;
    },

    /** Ce à quoi comparer, préparé une fois : [{source, kind, hanzi, pinyin,
     *  french, english, id?, status?}] -> les mêmes, avec leurs clés. */
    prepare(items) {
        return (items || []).filter((it) => it && (it.hanzi || it.pinyin)).map((it) => ({
            ...it, _h: this.hanziKey(it.hanzi), _s: this.toneless(it.pinyin), _t: this.toned(it.pinyin),
        }));
    },

    /** Les syllabes de l'entrée, chacune avec les lectures possibles sans
     *  ton (un Set), dans l'ordre du texte. Même lecture du texte que
     *  SyllableInputModel : «…», *commentaires* et :sens sautés.
     *  - charReadings(char) : les lectures connues d'un caractère ;
     *  - typedReadings(syl, i) : celles que proposent les suggestions de la
     *    i-ème syllabe tapée (pas encore convertie). */
    positions(text, { charReadings = () => [], typedReadings = () => [] } = {}) {
        const out = [];
        // Une lecture par caractère, éventuellement « sen1/sang1 » (ambiguë).
        const set = (readings) => new Set((readings || []).flatMap((r) => String(r || '').split('/')
            .map((x) => this.toneless(x)[0]).filter(Boolean)));
        const RE = /«[^»]*»?|\*[^*]*\*|:[^\s]+|(\p{Script=Han}+)(?:\(([^()]*)\))?|\(([^()]*)\)|((?:(?!\p{Script=Han})\p{L})(?:(?!\p{Script=Han})[\p{L}\p{M}'’])*[_0-8]?)/gu;
        let typed = 0;
        for (const m of String(text || '').matchAll(RE)) {
            if (m[1]) {
                // 屋家(wuk5ka1) : la lecture notée couvre les derniers caractères.
                const chars = [...m[1]];
                const pinned = m[2] != null ? this.toneless(m[2]) : [];
                const offset = chars.length - pinned.length;
                chars.forEach((c, k) => out.push(k >= offset && pinned[k - offset]
                    ? new Set([pinned[k - offset]]) : set(charReadings(c))));
            } else if (m[3] != null) {
                // -(man4) : un caractère inconnu, sa lecture seule.
                this.toneless(m[3]).forEach((s) => out.push(new Set([s])));
            } else if (m[4]) {
                const own = this.toneless(m[4]);
                out.push(new Set([...own.slice(0, 1), ...set(typedReadings(m[4], typed))]));
                typed += 1;
            }
        }
        return out;
    },

    /** Les doublons apparents de l'entrée :
     *  entry = {kind, hanzi, pinyin, complete, positions, excludeId, excludeLexicon}
     *  -> {level: 'probable' | 'possible' | '', hits: [{item, why}]}. */
    find(entry, prepared) {
        const kind = entry.kind || 'word';
        const key = entry.complete ? this.hanziKey(entry.hanzi) : '';
        const toned = entry.complete && !/[/?]/.test(entry.pinyin || '') ? this.toned(entry.pinyin) : '';
        const pos = entry.positions || [];
        const soundOk = pos.length >= this.MIN_SYLLABLES && pos.every((p) => p.size);
        const hits = [];
        for (const it of prepared || []) {
            if ((it.kind || 'word') !== kind) continue;
            if (it.source === 'addition' && (it.status === 'rejected' || (entry.excludeId && it.id === entry.excludeId))) continue;
            if (key && it._h === key) {
                if (it.source === 'lexicon' && entry.excludeLexicon && entry.excludeLexicon(it)) continue;
                hits.push({ item: it, why: 'hanzi' });
                continue;
            }
            if (!soundOk || it._s.length !== pos.length) continue;
            if (entry.complete) {
                if (toned && it._t === toned) hits.push({ item: it, why: 'sound' });
            } else if (it._s.every((s, i) => pos[i].has(s))) {
                hits.push({ item: it, why: 'sound' });
            }
        }
        const rank = (h) => (h.why === 'hanzi' ? 0 : 2) + (h.item.source === 'lexicon' ? 0 : 1);
        hits.sort((a, b) => rank(a) - rank(b));
        return { level: hits.some((h) => h.why === 'hanzi') ? 'probable' : hits.length ? 'possible' : '', hits };
    },
};

if (typeof module !== 'undefined') module.exports = { DuplicateAlert };
