/* Dictionnaires › 🔎 Rechercher, with the two dictionaries consulted on demand:
   - 📕 Rey 1926 (rey.py): a syllable -> Rey's pages (scans), each page read
     by the AI on request, once (kept).
   - hakkadictionary.com (hakkadict.py): a character -> its readings,
     senses and the spoken words the dictionary quotes.
   - 🔎 Rechercher, the one box of the page: a character -> its readings in
     every source (the table's row), Rey (the pages of those readings'
     syllables, rey.char_lookup) and hakkadictionary.com; a word -> the same,
     character by character, and its sources online; a reading or an English
     sense -> the characters that have it, and Rey's pages for a syllable.
     Opened by the ⚡ buttons of an item's characters: ?c=屋&r=wuk5&w=屋家#rapide,
     or ?q=fan1#rapide. */
(function () {
    const $ = (id) => document.getElementById(id);
    const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    const csrf = () => (document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/) || [])[1] || '';
    async function request(url, method = 'GET') {
        const r = await fetch(url, { method, headers: method === 'POST' ? { 'X-CSRFToken': decodeURIComponent(csrf()) } : {} });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || `Erreur ${r.status}`);
        return data;
    }
    const busy = async (button, label, task) => {
        const text = button.innerHTML;
        button.disabled = true;
        button.innerHTML = label;
        try { await task(); } finally { button.disabled = false; button.innerHTML = text; }
    };

    // ---- 📕 Rey 1926 ----------------------------------------------------------------------
    const rey = { data: null, syllable: null };
    // Each character with its syllable (rey.align), or why it gives none.
    const charsLine = (chars) => (chars
        ? `<div class="lk-align">${chars.map(([c, r]) => `<span><a class="hanzi" href="/hanzi/${encodeURIComponent(c)}/">${esc(c)}</a> ${esc(r)}</span>`).join('')}</div>`
        : '<div class="lk-align lk-noalign" title="Pas autant de syllabes que de caractères (ou syllabe du caractère de tête différente) : aucune lecture de caractère retenue">⚠ non aligné</div>');
    function entriesTable(entries, chars = []) {
        if (!entries.length) return '<p class="text-sm text-gray-500">Aucun caractère relevé sur cette page.</p>';
        const KIND = { 'caractère': '字 caractère', mot: 'mot', expression: 'expression' };
        return `<div class="sx-wrap"><table class="sx-table lk-entries"><thead><tr><th>Caractères</th><th>Lecture (Rey)</th><th>Français</th><th>Type</th></tr></thead>
            <tbody>${entries.map((e, k) => `<tr class="${e.kind === 'caractère' ? 'lk-head' : ''}">
              <td class="sx-char"><a class="hanzi" href="/hanzi/${encodeURIComponent([...e.hanzi][0])}/">${esc(e.hanzi)}</a>
                ${e.kind === 'caractère' ? '' : charsLine(chars[k])}</td>
              <td>${esc((typeof Romanization !== 'undefined' ? Romanization.superscript(e.reading) : e.reading))}</td><td class="sx-en">${esc(e.french)}</td><td class="sx-legend">${esc(KIND[e.kind] || e.kind)}</td></tr>`).join('')}</tbody></table></div>`;
    }
    function renderRey() {
        const box = $('rey-result');
        const d = rey.data;
        if (!d) { box.innerHTML = ''; return; }
        if (!d.matches.length) {
            box.innerHTML = `<p class="text-sm text-gray-600">Aucune syllabe de Rey pour « ${esc(d.q)} » (essayé : ${esc(d.spellings.join(', '))}).</p>`;
            return;
        }
        const current = d.matches.find((m) => m.syllable === rey.syllable) || d.matches[0];
        rey.syllable = current.syllable;
        box.innerHTML = `<div class="lk-chips">${d.matches.map((m) => `<button type="button" class="sx-chip" data-rey-syl="${esc(m.syllable)}"
                aria-pressed="${m.syllable === current.syllable}">${esc(m.syllable)} <small>${m.pages.length} p.</small></button>`).join('')}</div>
            <div class="lk-pages">${current.pages.map((p) => `<div class="lk-page" data-rey-image="${p.image}">
                <div class="lk-page-head"><b>p. ${p.page}</b>
                  <a href="${esc(p.url)}" target="_blank" rel="noopener" class="sx-chip">🖼 Ouvrir la page</a>
                  <button type="button" class="sx-chip" data-rey-reader title="Lecteur : zoom, pages voisines, entrées à côté du scan">📖 Lecteur</button>
                  <button type="button" class="sx-chip" data-rey-show>👁 Voir ici</button>
                  ${p.read ? '<span class="lk-read">✓ caractères lus</span>'
                    : '<button type="button" class="sx-chip lk-ai" data-rey-read title="L’IA lit la page une fois ; le résultat est gardé">✨ Lire les caractères (IA)</button>'}</div>
                <div class="lk-page-body" data-rey-body></div></div>`).join('')}</div>`;
        // Pages already read: their entries, at once (no AI).
        current.pages.filter((p) => p.read).forEach((p) => loadEntries(p.image));
    }
    async function loadEntries(image) {
        const body = document.querySelector(`[data-rey-image="${image}"] [data-rey-body]`);
        try {
            const d = await request(`/api/rey/page/${image}`);
            if (body && d.read) body.innerHTML = entriesTable(d.entries, d.chars);
        } catch (err) { if (body) body.textContent = `Échec : ${err.message}`; }
    }
    /** A syllable typed in 🔎 Rechercher: its pages in Rey (any spelling, Rey's tried too). */
    async function searchRey(q) {
        if (!$('rey-result')) return;
        $('rey-status').textContent = 'Recherche…';
        try {
            rey.data = await request(`/api/rey?q=${encodeURIComponent(q)}`);
            rey.syllable = null;
            $('rey-status').textContent = rey.data.matches.length ? `Orthographes essayées : ${rey.data.spellings.join(', ')}.` : '';
        } catch (err) {
            rey.data = null;
            $('rey-status').textContent = `Échec : ${err.message}`;
        }
        renderRey();
    }
    $('rey-result')?.addEventListener('click', async (e) => {
        const syl = e.target.closest('[data-rey-syl]');
        if (syl) { rey.syllable = syl.dataset.reySyl; renderRey(); return; }
        const card = e.target.closest('[data-rey-image]');
        if (!card) return;
        const image = Number(card.dataset.reyImage);
        const page = rey.data.matches.flatMap((m) => m.pages).find((p) => p.image === image);
        if (e.target.closest('[data-rey-reader]') && window.BookReader) {
            BookReader.open('rey', image, { hint: `Syllabe ${rey.syllable}` });
            return;
        }
        if (e.target.closest('[data-rey-show]')) {
            const shown = card.querySelector('.lk-scan');
            if (shown) shown.remove();
            else card.insertAdjacentHTML('beforeend', `<img class="lk-scan" src="${esc(page.url)}" alt="Page ${page.page} du dictionnaire de Rey" loading="lazy">`);
            return;
        }
        const read = e.target.closest('[data-rey-read]');
        if (read) {
            await busy(read, 'L’IA lit la page…', async () => {
                try {
                    const d = await request(`/api/rey/page/${image}`, 'POST');
                    rey.data.matches.forEach((m) => m.pages.forEach((p) => { if (p.image === image) p.read = true; }));
                    read.outerHTML = '<span class="lk-read">✓ caractères lus</span>';
                    card.querySelector('[data-rey-body]').innerHTML = entriesTable(d.entries, d.chars);
                } catch (err) {
                    $('rey-status').textContent = `Échec : ${err.message}`;
                }
            });
        }
    });

    // ---- A reading or a sense -> the characters ------------------------------------------
    // The lexicon's reading first, then the other Hakka sources, then Mandarin, then the
    // English sense (the table's rows, sources_page.js).
    const SUP = '⁰¹²³⁴⁵⁶⁷⁸';
    const foldR = (t) => String(t || '').toLowerCase()
        .replace(/[⁰¹²³⁴⁵⁶⁷⁸]/g, (c) => String(SUP.indexOf(c)))
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/’/g, "'").trim();
    const HAN = /[\u3400-\u9fff\u{20000}-\u{2ffff}]/u;
    const rows = () => window.sxData?.rows || [];
    const srcShort = (id) => (window.sxData?.sources || []).find((s) => s.id === id)?.short || id;

    function candidates(typed) {
        const f = foldR(typed).replace(/\s+/g, '');
        if (!f) return [];
        const toned = /\d$/.test(f);
        const base = f.replace(/\d+$/, '');
        const hit = (reading) => {
            const r = foldR(reading);
            return toned ? r === f : r.replace(/\d+$/, '') === base;
        };
        const words = (t) => String(t || '').split(/[\s,/;]+/).filter(Boolean);
        const sense = /^[a-z][a-z' -]+$/i.test(typed.trim()) ? typed.trim().toLowerCase().replace(/^(to|a|an|the) /, '') : '';
        const out = [];
        for (const r of rows()) {
            const [simp, trad, wenfa, guess, mandarin] = r;
            let found = null;
            const w = words(wenfa).find(hit);
            if (w) found = { rank: 0, reading: w, src: 'Lexique' };
            else if (words(guess).find(hit)) found = { rank: 1, reading: words(guess).find(hit), src: 'déduit' };
            else {
                const srcs = Object.entries(r[7] || {}).filter(([, list]) => list.some(([rd]) => hit(rd)));
                if (srcs.length) {
                    found = { rank: 2 - Math.min(srcs.length, 9) / 10, reading: srcs[0][1].find(([rd]) => hit(rd))[0],
                              src: srcs.map(([id]) => srcShort(id)).join(', ') };
                } else if (!toned && words(mandarin).find(hit)) {
                    found = { rank: 3, reading: words(mandarin).find(hit), src: 'mandarin' };
                }
            }
            if (!found && sense && String(r[5] || '').toLowerCase().split(/[;,]\s*/).some((x) => x.replace(/^(to|a|an|the) /, '') === sense)) {
                found = { rank: 4, reading: words(r[2])[0] || words(guess)[0] || '', src: `« ${r[5]} »` };
            }
            if (found) out.push({ simp, trad: trad || simp, ...found });
        }
        return out.sort((a, b) => a.rank - b.rank).slice(0, 80);
    }

    // ---- ⚡ Recherche rapide ----------------------------------------------------------------
    const qk = { char: null, reading: '', word: '', seq: 0 };
    const sup = (t) => (typeof Romanization !== 'undefined' ? Romanization.superscript(t) : t);
    const canEdit = () => $('qk-result')?.dataset.canEdit === '1';
    const signedIn = () => $('qk-result')?.dataset.signedIn === '1';
    // hakkadictionary.com: quoted with its source, for signed-in members only.
    const HD_SITE = 'https://www.hakkadictionary.com/zh-tw/hakkadict/';
    const hdCredit = (page) => `<p class="hd-credit">Source : <b lang="zh">客家話大辭典（寶安腔）</b>, 陳志明 —
        <a class="underline" href="${esc(HD_SITE)}" target="_blank" rel="noopener">hakkadictionary.com</a>${page
            ? ` (<a class="underline" href="${esc(page)}" target="_blank" rel="noopener">page de ce caractère ↗</a>)` : ''}.
        Contenu cité à titre de référence ; tous droits à l’auteur et au site. Les traductions françaises sont de l’IA, non relues.</p>`;
    const rowOf = (ch) => rows().find((r) => r[0] === ch) || rows().find((r) => r[1] === ch);

    /** 📗 梅惠客家話詞表: the words of the list with this character -- simplified form (traditional
     *  beside it), reading, the Mandarin sense and its French (AI, kept), the source shown with them. */
    const MH_SHOWN = 10;
    const mhSup = (r) => esc(r).replace(/([a-z])([0-9])(?![0-9])/g, (_m, l, d) => l + '⁰¹²³⁴⁵⁶⁷⁸⁹'[d]);
    function mhWord(w) {
        const forms = w.forms.map((f, i) => `<span class="mh-form"><span class="hanzi mh-simp">${esc(f.simp)}</span>${f.trad
                ? `<span class="hanzi mh-trad" title="Traditionnel">${esc(f.trad)}</span>` : ''}
              <span class="mh-read">${mhSup(w.readings[i] || '')}${w.wenfa[i] && w.wenfa[i] !== w.readings[i]
                ? ` <span class="mh-wenfa" title="Lecture convertie en Wenfa (approchée)">Wenfa ≈ ${mhSup(w.wenfa[i])}</span>` : ''}</span></span>`).join('');
        const kinds = w.kinds.map((k) => `<span class="mh-kind" title="${esc(k.zh)}">${esc(k.fr || k.zh)}</span>`).join('');
        return `<article class="mh-word">
            <div class="mh-head">${forms}<span class="mh-kinds">${kinds}</span></div>
            <p class="mh-fr">${w.fr ? `<span lang="fr">${esc(w.fr)}</span> <span class="mh-ai" title="Traduit du mandarin par l’IA, non relu">IA</span>`
                : '<span class="qk-note">pas encore traduit en français</span>'}</p>
            <p class="mh-zh"><span class="mh-label">普通話</span>${w.mandarin.map((m) => `<span class="mh-sense" lang="zh">${esc(m)}</span>`).join('')}</p>
            ${w.lexicon.length ? `<p class="mh-lex"><span class="mh-label">Lexique</span>${esc(w.lexicon.join(' ; '))}</p>` : ''}
            ${w.licence ? `<p class="mh-licence">⚖ ${esc(w.licence)}</p>` : ''}
            ${w.note ? `<details class="mh-note"><summary>Note${w.note_fr ? '' : ' (chinois)'}</summary>
                ${w.note_fr ? `<p lang="fr">${esc(w.note_fr)}</p>` : ''}<p lang="zh" class="mh-note-zh">${esc(w.note)}</p></details>` : ''}
            <p class="mh-row">${esc(mh.name || '')}, ligne ${w.row}</p>
          </article>`;
    }
    let mh = {};
    function mhCard(d, ch) {
        mh = d;
        const ws = d.words || [];
        return `<h3>📗 梅惠客家話詞表 <small>Meizhou–Huizhou · ${ws.length} mot${ws.length > 1 ? 's' : ''} avec <span class="hanzi">${esc(ch)}</span></small></h3>
            <p class="mh-source"><b>© Source :</b> <span lang="zh">${esc(d.name)}</span> — <i>${esc(d.title)}</i>.
              Cité à titre de référence ; licence à vérifier. Hakka de Meizhou–Huizhou, un autre accent que celui de Tahiti.
              <b>Ne recopiez pas ces définitions dans le lexique : reformulez-les.</b></p>
            ${d.untranslated && canEdit() ? `<p class="hd-translate"><button type="button" class="sx-chip lk-ai" data-mh-translate="${esc(ch)}"
                title="Le sens mandarin et la note de chaque mot, traduits par l’IA une fois pour toutes">🇫🇷 Traduire en français (IA)</button>
                <span class="qk-note">${d.untranslated} mot${d.untranslated > 1 ? 's' : ''} encore en chinois seulement</span></p>` : ''}
            ${ws.length ? `<div class="mh-list">${ws.slice(0, MH_SHOWN).map(mhWord).join('')}</div>`
                : '<p class="qk-note">Aucun mot de la liste avec ce caractère.</p>'}
            ${ws.length > MH_SHOWN ? `<details class="hd-more"><summary>+ ${ws.length - MH_SHOWN} autres mots</summary>
                <div class="mh-list">${ws.slice(MH_SHOWN).map(mhWord).join('')}</div></details>` : ''}
            <p class="hd-credit">${esc(d.credit)}</p>`;
    }

    /** 📘 Wiktionary: the entries with this character that give a Hakka reading -- Meixian
     *  (≈ Wenfa beside it) and Sixian, the English glosses, a link to each page; CC BY-SA 4.0. */
    const WK_SHOWN = 8;
    function wkWord(w) {
        const meixian = w.meixian.map((r) => `<span class="mh-read">${mhSup(r.p)}${r.wenfa
            ? ` <span class="mh-wenfa" title="Lecture convertie en Wenfa (approchée)">Wenfa ≈ ${mhSup(r.wenfa)}</span>` : ''}</span>`).join(' ');
        const others = w.others.map((o) => `<span class="wk-other" title="${esc(o.system)}">${esc(o.dialect)} : ${esc(o.p)}</span>`).join('');
        return `<article class="mh-word">
            <div class="mh-head"><span class="mh-form"><a class="hanzi mh-simp" href="${esc(w.url)}" target="_blank" rel="noopener"
                title="Page Wiktionary de ce mot">${esc(w.simp || w.word)}</a>${w.trad ? `<span class="hanzi mh-trad" title="Traditionnel">${esc(w.trad)}</span>` : ''}
              ${meixian ? `<span class="wk-dialect">Meixian</span>${meixian}` : ''}</span>
              <span class="mh-kinds">${w.pos.map((p) => `<span class="mh-kind" title="${esc(p.en)}">${esc(p.fr)}</span>`).join('')}</span></div>
            ${others ? `<p class="wk-others">${others}</p>` : ''}
            ${w.glosses.length ? `<p class="mh-zh"><span class="mh-label">EN</span>${w.glosses.map((g) => `<span class="mh-sense" lang="en">${esc(g)}</span>`).join('')}</p>` : ''}
            <p class="mh-row"><a class="underline" href="${esc(w.url)}" target="_blank" rel="noopener">en.wiktionary.org ↗</a></p>
          </article>`;
    }
    function wkCard(d, ch) {
        const ws = d.words || [];
        return `<h3>📘 Wiktionary <small>prononciations hakka · ${ws.length} entrée${ws.length > 1 ? 's' : ''} avec <span class="hanzi">${esc(ch)}</span></small></h3>
            <p class="mh-source"><b>© Source :</b> Wiktionary (<a class="underline" href="https://en.wiktionary.org/" target="_blank" rel="noopener">en.wiktionary.org</a>),
              contributeurs du Wiktionnaire anglais, licence <a class="underline" href="${esc(d.licence_url)}" target="_blank" rel="noopener">${esc(d.licence)}</a>.
              Hakka de Meixian (Chine) et de Sixian (Taïwan), d’autres accents que celui de Tahiti.
              <b>Ne recopiez pas ces définitions dans le lexique : reformulez-les.</b></p>
            ${ws.length ? `<div class="mh-list">${ws.slice(0, WK_SHOWN).map(wkWord).join('')}</div>`
                : '<p class="qk-note">Aucune entrée Wiktionary avec une lecture hakka pour ce caractère.</p>'}
            ${ws.length > WK_SHOWN ? `<details class="hd-more"><summary>+ ${ws.length - WK_SHOWN} autres entrées</summary>
                <div class="mh-list">${ws.slice(WK_SHOWN).map(wkWord).join('')}</div></details>` : ''}
            <p class="hd-credit">${esc(d.credit)}</p>`;
    }

    function sourcesCard(ch, row) {
        if (!row) return `<p class="qk-note">« ${esc(ch)} » n’est dans aucune source.</p>`;
        const [, trad, wenfa, guess, mandarin, english, cantonese, hakka] = row;
        const info = (id) => (window.sxData?.sources || []).find((x) => x.id === id) || { short: id };
        const readings = (list) => list.map(([reading, pages, flag]) => `<span class="sx-r${flag === 'd' ? ' sx-r-doubt' : flag === 'l' ? ' sx-r-low' : ''}"
            ${flag === 'd' ? 'title="Ne concorde avec aucune autre source hakka : erreur de lecture possible"' : ''}>${flag === 'd' ? '⚠ ' : ''}${esc(sup(reading))}${pages ? `<small class="sx-p">p.${esc(pages)}</small>` : ''}</span>`).join('');
        const plain = (t) => String(t || '').split(' ').filter(Boolean).map((r) => `<span class="sx-r">${esc(sup(r))}</span>`).join('');
        const box = (label, html, sub = '', url = '') => `<div class="qk-src${html ? '' : ' is-empty'}"><span>${esc(label)}${sub ? ` <small>${esc(sub)}</small>` : ''}${url
                ? ` <a class="qk-credit" href="${esc(url)}" target="_blank" rel="noopener" title="Source de ces lectures">${esc(new URL(url).hostname.replace(/^www\./, ''))} ↗</a>` : ''}</span>
            <div>${html || '<span class="sx-none">—</span>'}</div></div>`;
        let lex = plain(wenfa);
        if (!lex && guess) {
            const [reading, source, confidence] = guess.split('|');
            lex = `<span class="sx-guess" title="Déduite des règles ${esc(source)} (confiance ${esc(confidence)} %)">≈ ${esc(sup(reading))}<small class="sx-p">${esc(source)} ${esc(confidence)} %</small></span>`;
        }
        return `<div class="qk-srcs">${box('Lexique', lex, 'Wenfa')}
            ${(window.sxData?.hakka || []).map((id) => box(info(id).short, readings(hakka[id] || []), info(id).sub, info(id).url)).join('')}
            ${box('Cantonais', plain(cantonese))}${box('Mandarin', plain(mandarin))}
            ${english ? box('Anglais', `<span class="sx-en" lang="en">${esc(english)}</span>`) : ''}</div>`;
    }

    /** The readings to try in Rey: the item's first, then the lexicon's, Rey's own
     *  (pages already read), then the other Hakka sources'. */
    function reyReadings(row) {
        const out = [qk.reading];
        if (row) {
            out.push(...String(row[2] || '').split(' '));
            const h = row[7] || {};
            ['rey', 'mciver', 'baoan', 'hme', 'sht', 'chappell', ...Object.keys(h)].forEach((id) => (h[id] || [])
                .forEach(([reading, , flag]) => { if (flag !== 'd') out.push(reading); }));
            if (row[3]) out.push(row[3].split('|')[0]);
        }
        const seen = new Set();
        return out.map((r) => foldR(r).replace(/\d+$/, '')).filter((r) => r && !seen.has(r) && seen.add(r)).slice(0, 12);
    }

    const reyEntries = (entries) => `<div class="sx-wrap"><table class="sx-table lk-entries"><thead><tr><th>Caractères</th><th>Lecture (Rey)</th><th>Français</th></tr></thead>
        <tbody>${entries.map((e) => `<tr class="${e.kind === 'caractère' ? 'lk-head' : ''}"><td class="sx-char"><span class="hanzi">${esc(e.hanzi)}</span></td>
          <td>${esc(e.reading)}</td><td class="sx-en">${esc(e.french)}</td></tr>`).join('')}</tbody></table></div>`;

    function reyCard(d) {
        if (!d.syllables.length) return `<p class="qk-note">Aucune syllabe de Rey pour ces lectures (${esc(d.readings.join(', ') || '—')}).
            Essayez l’onglet <a class="underline" href="#rey">📕 Rey 1926</a>.</p>`;
        return d.syllables.map((s, k) => {
            const found = s.pages.filter((p) => p.entries.length);
            const unread = s.pages.filter((p) => !p.read).length;
            return `<div class="qk-syl" data-qk-syl="${k}">
              <p><b>${esc(s.syllable)}</b> <span class="qk-note">(${esc(s.from)})</span> ·
                ${found.length ? `✓ trouvé p. ${found.map((p) => p.page).join(', ')}`
                  : `pas encore trouvé${unread ? ` · ${unread} page${unread > 1 ? 's' : ''} non lue${unread > 1 ? 's' : ''}` : ''}`}</p>
              <div class="qk-pages">${s.pages.map((p) => `<button type="button" class="sx-chip${p.entries.length ? ' is-found' : ''}" data-qk-scan="${p.image}"
                  title="${p.read ? (p.entries.length ? 'Page lue : le caractère y est' : 'Page lue : le caractère n’y est pas') : 'Page non lue'} — voir le scan">
                  p. ${p.page}${p.read ? (p.entries.length ? ' ✓' : '') : ''}</button>${!p.read && canEdit()
                  ? `<button type="button" class="sx-chip lk-ai" data-qk-read="${p.image}" title="L’IA lit la page une fois ; le résultat est gardé">✨ Lire p. ${p.page}</button>` : ''}`).join('')}</div>
              ${found.map((p) => `<p class="qk-note">p. ${p.page}</p>${reyEntries(p.entries)}`).join('')}
              <div data-qk-scans></div></div>`;
        }).join('');
    }

    /** « poi5 » -> « poi⁵ » inside the dictionary's Chinese text. */
    const hdTones = (t) => esc(t).replace(/([a-zü'])([1-8])/g, (_m, l, d) => l + '¹²³⁴⁵⁶⁷⁸'[d - 1]);

    /** A word the dictionary quotes: 〈spoken〉 (a button: searched here) or 〔literary〕. */
    let hdFr = { texts: {}, words: {} };   // the French of the card shown (hdCard)
    const hdWordFr = (w) => hdFr.words?.[w.label];
    const hdMandarin = 'Traduit d’après le mot mandarin écrit de même (homographe) : le sens hakka peut différer';

    function hdWord(w) {
        const label = hdTones(w.label);
        const fr = hdWordFr(w);
        const frTitle = fr ? `${fr.mandarin ? '≈ ' : ''}${fr.fr}${fr.mandarin ? ' (d’après le mandarin)' : ''} · ` : '';
        if (!w.spoken) return `<span class="hd-w is-lit" title="${esc(frTitle)}Mot littéraire (〔…〕) : non repris dans les suggestions">${label}</span>`;
        if (w.rare || !w.hanzi) return `<span class="hd-w is-spoken" title="${w.rare ? 'Un caractère rare, affiché en image par le site' : 'Mot sans caractère'}">${label}</span>`;
        return `<button type="button" class="hd-w is-spoken${w.known ? ' is-known' : ''}" data-qk-search="${esc(w.hanzi)}"
            title="${esc(frTitle)}${w.known ? 'Déjà dans le lexique' : 'Absent du lexique'} · chercher ce mot">${label}${w.known ? '<small>✓</small>' : ''}</button>`;
    }

    const HD_SHOWN = 12;  // words shown per sense; the rest folded
    /** The French of a quoted item: its definition's, else its words' own (the
     *  Hakka words the dictionary leaves untranslated: ≈ when read as Mandarin). */
    function hdItemFr(it) {
        const fr = it.text && hdFr.texts?.[it.text];
        if (fr) return `<span class="hd-fr" lang="fr">${esc(fr)}</span>`;
        if (it.text) return '';
        const ws = it.words.map((w) => [w, hdWordFr(w)]).filter(([, t]) => t);
        if (!ws.length) return '';
        const same = new Set(ws.map(([, t]) => t.fr)).size === 1;
        return `<span class="hd-fr" lang="fr">${(same ? ws.slice(0, 1) : ws).map(([w, t]) => `${!same && ws.length > 1 ? `<b lang="zh">${esc(w.label)}</b> ` : ''}${t.mandarin
            ? `<span class="hd-mand" title="${hdMandarin}">≈ ${esc(t.fr)}</span>` : esc(t.fr)}`).join(' · ')}</span>`;
    }
    const hdItems = (items) => (items.length ? `<ul class="hd-items">${items.map((it) => `<li class="${it.words.some((w) => w.spoken) ? 'is-spoken' : 'is-lit'}">
        <span class="hd-words">${it.words.map(hdWord).join('<span class="hd-eq">=</span>')}</span>
        ${it.text ? `<span class="hd-def" lang="zh">${hdTones(it.text)}</span>` : ''}${hdItemFr(it)}</li>`).join('')}</ul>` : '');

    function hdCard(d) {
        hdFr = d.fr || { texts: {}, words: {} };
        const words = d.words.filter((w) => w.hanzi.length > 1 || w.trad.length > 1);
        const senses = d.entries.reduce((n, e) => n + (e.detail?.senses || []).length, 0);
        const entry = (e, i) => {
            const t = e.detail;
            if (!t) return `<div class="hd-entry"><b>${esc(sup(e.reading))}</b> ${esc((e.senses || []).join(' ; ') || e.text)}</div>`;
            return `<article class="hd-rec">
                <header class="hd-rec-head"><span class="hd-num">${i + 1}</span><b class="hd-pron">${hdTones(t.reading)}</b>
                  ${t.hint ? `<span class="hd-hint" lang="zh" title="Homophone ou indication de lecture donnés par le dictionnaire">≈ ${esc(t.hint)}</span>` : ''}
                  ${t.maciver ? `<span class="hd-mac" title="Romanisation MacIver">MacIver : ${esc(t.maciver)}</span>` : ''}</header>
                <ol class="hd-senses">${t.senses.map((s) => `<li${t.senses.length > 1 ? ` value="${s.n}"` : ' class="is-single"'}>
                  ${s.gloss ? `<p class="hd-gloss" lang="zh">${hdTones(s.gloss)}</p>` : ''}
                  ${s.gloss && hdFr.texts?.[s.gloss] ? `<p class="hd-gloss-fr" lang="fr">${esc(hdFr.texts[s.gloss])}</p>` : ''}
                  ${hdItems(s.items.slice(0, HD_SHOWN))}
                  ${s.items.length > HD_SHOWN + 2 ? `<details class="hd-rest"><summary>+ ${s.items.length - HD_SHOWN} autres mots</summary>${hdItems(s.items.slice(HD_SHOWN))}</details>`
                    : hdItems(s.items.slice(HD_SHOWN))}</li>`).join('')}</ol>
              </article>`;
        };
        return `${d.entries.length ? `<p class="hd-summary">${d.entries.length} lecture${d.entries.length > 1 ? 's' : ''}
                · ${senses} sens · ${words.length} mot${words.length > 1 ? 's' : ''} parlé${words.length > 1 ? 's' : ''} cité${words.length > 1 ? 's' : ''}
                · <span class="hd-w is-spoken hd-legend">mot parlé</span> <span class="hd-w is-lit hd-legend">littéraire</span>
                · <span class="hd-w is-spoken is-known hd-legend">dans le lexique<small>✓</small></span>
                ${d.page ? ` · <a class="underline" href="${esc(d.page)}" target="_blank" rel="noopener">voir sur le site ↗</a>` : ''}</p>
              ${d.untranslated ? `<p class="hd-translate"><button type="button" class="sx-chip lk-ai" data-hd-translate
                  title="Le chinois des sens, des définitions et des mots cités, traduit par l’IA une fois pour toutes ; les mots hakka sans traduction le sont d’après le mandarin écrit de même (≈)">🇫🇷 Traduire en français (IA)</button>
                <span class="qk-note">${Object.keys(hdFr.texts || {}).length || Object.keys(hdFr.words || {}).length ? `${d.untranslated} textes encore en chinois seulement` : `${d.untranslated} textes et mots`}</span></p>`
              : Object.keys(hdFr.texts || {}).length ? '<p class="qk-note hd-translate">🇫🇷 Traduit par l’IA · <span class="hd-mand">≈</span> : d’après le mandarin écrit de même</p>' : ''}` : ''}
            <div class="hd-recs">${d.entries.map(entry).join('') || '<p class="qk-note">Aucune entrée.</p>'}</div>
            ${words.length ? `<details class="hd-more"><summary>Lectures déduites (Wenfa) des ${words.length} mots parlés
                · ${words.filter((w) => !w.known).length} absents du lexique</summary>
              <div class="sx-wrap"><table class="sx-table"><thead><tr><th>Mot</th><th>Pinyin (déduit)</th><th>Sens</th><th>Lexique</th></tr></thead>
              <tbody>${words.map((w) => `<tr><td class="sx-char"><span class="hanzi">${esc(w.hanzi)}</span>${w.trad !== w.hanzi ? `<small class="hanzi">${esc(w.trad)}</small>` : ''}</td>
                <td>${esc((typeof Romanization !== 'undefined' ? Romanization.display(w.pinyin) : w.pinyin)) || '<span class="sx-none">—</span>'}${w.note ? `<div class="hd-note">${esc(w.note)}</div>` : ''}</td>
                <td class="sx-en" lang="zh">${hdTones(w.definition)}</td><td>${w.known ? '✓' : 'nouveau'}</td></tr>`).join('')}</tbody></table></div></details>` : ''}`;
    }

    function renderWord() {
        const box = $('qk-word');
        const chars = [...qk.word].filter((c) => HAN.test(c));
        if (chars.length < 2) { box.hidden = true; return; }
        const readings = String(qk.wordReading || '').split(/\s+/).filter(Boolean);
        box.hidden = false;
        box.innerHTML = `<span>Mot <span class="hanzi">${esc(qk.word)}</span> :</span>${chars.map((c, i) => {
            const r = readings.length === chars.length ? readings[i] : '';
            return `<a href="?${new URLSearchParams({ c, r, w: qk.word, wr: qk.wordReading || '' })}#rapide" data-qk-char="${esc(c)}" data-qk-r="${esc(r)}"
                aria-current="${c === qk.char && i === qk.index}" data-qk-i="${i}"><span class="hanzi">${esc(c)}</span>${r ? `<small>${esc(sup(r))}</small>` : ''}</a>`;
        }).join('')}`;
    }

    async function quick(ch, reading = '', index = 0, setInput = true) {
        const box = $('qk-result');
        if (!box || !ch) return;
        const seq = ++qk.seq;
        Object.assign(qk, { char: ch, reading, index });
        if (setInput) $('qk-q').value = qk.word || ch;
        renderWord();
        if (!rows().length) {
            box.innerHTML = '<p class="qk-note">Chargement des sources…</p>';
            document.addEventListener('sx-data', () => { if (seq === qk.seq) quick(ch, reading, index, setInput); }, { once: true });
            return;
        }
        const row = rowOf(ch);
        const [simp, trad] = row ? [row[0], row[1] || row[0]] : [ch, ch];
        const lex = row?.[2] ? String(row[2]).split(' ').map(sup).join(', ') : '';
        box.innerHTML = `<div class="qk-head"><a class="hanzi qk-char" href="/hanzi/${encodeURIComponent(simp)}/" title="Fiche du caractère">${esc(simp)}</a>
              ${trad !== simp ? `<span class="hanzi qk-trad" title="Traditionnel">${esc(trad)}</span>` : ''}
              <span class="qk-lex">${lex ? `Lexique : <b>${esc(lex)}</b>` : '<span class="qk-note">absent du lexique</span>'}
                ${reading ? ` · lecture cherchée : <b>${esc(sup(reading))}</b>` : ''}</span>
              ${canEdit() ? `<button type="button" class="sx-chip" data-sources="${esc(qk.word || simp)}" title="Documents importés, puis recherche en ligne (IA) sur demande">🌐 Sources en ligne${qk.word ? ` : <span class="hanzi">${esc(qk.word)}</span>` : ''}</button>` : ''}</div>
            <div class="qk-grid mt-3">
              <section class="qk-card qk-wide"><h3>📖 Lectures dans les sources</h3>${sourcesCard(ch, row)}</section>
              ${signedIn() ? `<section class="qk-card qk-wide" id="qk-hd"><h3>🔎 hakkadictionary.com <small>客家話大辭典 · <span class="hanzi">${esc(trad)}</span></small></h3>
                ${canEdit() ? '<p class="qk-note">Recherche…</p>' : '<p class="qk-note">Recherche sur hakkadictionary.com réservée aux éditeurs.</p>'}
                ${hdCredit('')}</section>` : ''}
              ${signedIn() ? `<section class="qk-card qk-wide" id="qk-mh"><h3>📗 梅惠客家話詞表 <small>Meizhou–Huizhou · mots avec <span class="hanzi">${esc(simp)}</span></small></h3>
                <p class="qk-note">Recherche…</p></section>` : ''}
              <section class="qk-card qk-wide" id="qk-wk"><h3>📘 Wiktionary <small>prononciations hakka · <span class="hanzi">${esc(simp)}</span></small></h3>
                <p class="qk-note">Recherche…</p></section>
              ${canEdit() ? `<section class="qk-card qk-wide" id="qk-mc"><h3>📘 McIver <small>scan par syllabe · pages des lectures McIver</small></h3>
                <p class="qk-note">Recherche…</p></section>` : ''}
              <section class="qk-card qk-wide" id="qk-rey"><h3>📕 Rey 1926 <small>pages des syllabes de ses lectures</small></h3>
                ${canEdit() ? '<p class="qk-note">Recherche…</p>' : '<p class="qk-note">Connectez-vous pour chercher dans Rey.</p>'}</section>
            </div>`;
        request(`/api/wiktionary?q=${encodeURIComponent(simp)}`)
            .then((d) => { if (seq === qk.seq && $('qk-wk')) $('qk-wk').innerHTML = wkCard(d, simp); })
            .catch((err) => { if (seq === qk.seq && $('qk-wk')) $('qk-wk').querySelector('.qk-note').textContent = `Échec : ${err.message}`; });
        if (signedIn()) {
            request(`/api/meihui?q=${encodeURIComponent(simp)}`)
                .then((d) => { if (seq === qk.seq && $('qk-mh')) $('qk-mh').innerHTML = mhCard(d, simp); })
                .catch((err) => { if (seq === qk.seq && $('qk-mh')) $('qk-mh').querySelector('.qk-note').textContent = `Échec : ${err.message}`; });
        }
        if (!canEdit()) return;
        const put = (id, html) => {
            if (!$(id)) return;
            if (seq !== qk.seq) return;
            const card = $(id);
            card.querySelector('h3 + .qk-note')?.remove();
            card.querySelector('h3').insertAdjacentHTML('afterend', `<div data-qk-body>${html}</div>`);
        };
        request(`/api/rey/caractere?${new URLSearchParams({ c: [simp, trad].join(''), r: reyReadings(row).join(',') })}`)
            .then((d) => { qk.rey = d; put('qk-rey', reyCard(d)); })
            .catch((err) => put('qk-rey', `<p class="qk-note">Échec : ${esc(err.message)}</p>`));
        request(`/api/livres/mciver?q=${encodeURIComponent(simp)}`)
            .then((d) => put('qk-mc', mcCard(d)))
            .catch((err) => put('qk-mc', `<p class="qk-note">Échec : ${esc(err.message)}</p>`));
        request(`/api/hakkadict?q=${encodeURIComponent(trad)}`)
            .then((d) => {
                qk.hd = d;
                put('qk-hd', hdCard(d));
                const credit = seq === qk.seq && $('qk-hd')?.querySelector('.hd-credit');
                if (credit) credit.outerHTML = hdCredit(d.page);
            })
            .catch((err) => put('qk-hd', `<p class="qk-note">Échec : ${esc(err.message)}</p>`));
    }

    /** The characters of a reading or a sense, and Rey's pages for a syllable. */
    function byReading(text) {
        const box = $('qk-reading');
        box.hidden = false;
        $('qk-reading-what').textContent = `pour « ${text} »`;
        const show = () => {
            const list = candidates(text);
            $('qk-cands').innerHTML = list.length
                ? list.map((c) => `<button type="button" class="sx-chip qk-cand" role="listitem" data-qk-cand="${esc(c.simp)}" data-qk-r="${esc(c.rank < 3 ? c.reading : '')}"
                    title="${esc(c.src)}"><span class="hanzi">${esc(c.simp)}</span>${c.trad !== c.simp ? `<span class="hanzi">${esc(c.trad)}</span>` : ''}
                    <small>${esc(sup(c.reading))} · ${esc(c.src)}</small></button>`).join('')
                : '<span class="qk-note">Aucun caractère pour cette lecture ou ce sens.</span>';
        };
        if (rows().length) show();
        else { $('qk-cands').innerHTML = '<span class="qk-note">Chargement des sources…</span>'; document.addEventListener('sx-data', show, { once: true }); }
        // Rey: a syllable only (letters, a tone digit at most).
        if (/^[a-zàâäéèêëïîôöùûüç'’]+[0-9¹²³⁴⁵⁶⁷⁸]?$/i.test(text)) searchRey(text);
        else if ($('rey-result')) { $('rey-result').innerHTML = ''; $('rey-status').textContent = 'Rey : une syllabe seulement.'; }
    }

    /** 🔎 Rechercher: what was typed decides. */
    function search(text, push = true) {
        text = String(text || '').trim();
        if (!text) return;
        $('qk-q').value = text;
        const chars = [...text].filter((c) => HAN.test(c));
        if (push) history.replaceState(null, '', `?${new URLSearchParams(chars.length === 1 ? { c: chars[0] } : chars.length ? { c: chars[0], w: chars.join('') } : { q: text })}#rapide`);
        if (chars.length) {
            $('qk-reading').hidden = true;
            qk.word = chars.length > 1 ? chars.join('') : '';
            qk.wordReading = '';
            quick(chars[0], '', 0);
            return;
        }
        qk.word = '';
        $('qk-word').hidden = true;
        $('qk-result').innerHTML = '';
        byReading(text);
    }
    $('qk-form')?.addEventListener('submit', (e) => { e.preventDefault(); search($('qk-q').value); });
    $('qk-cands')?.addEventListener('click', (e) => {
        const b = e.target.closest('[data-qk-cand]');
        if (!b) return;
        $('qk-cands').querySelectorAll('[data-qk-cand]').forEach((x) => x.setAttribute('aria-current', String(x === b)));
        qk.word = '';
        quick(b.dataset.qkCand, b.dataset.qkR, 0, false);
        $('qk-result').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    $('qk-word')?.addEventListener('click', (e) => {
        const a = e.target.closest('[data-qk-char]');
        if (!a) return;
        e.preventDefault();
        history.replaceState(null, '', a.getAttribute('href'));
        quick(a.dataset.qkChar, a.dataset.qkR, Number(a.dataset.qkI));
    });
    // 🇫🇷 梅惠: the Mandarin senses into French, a batch per request, until done.
    $('qk-result')?.addEventListener('click', async (e) => {
        const button = e.target.closest('[data-mh-translate]');
        if (!button) return;
        const ch = button.dataset.mhTranslate;
        await busy(button, 'L’IA traduit…', async () => {
            try {
                let left = mh.untranslated;
                while (left > 0) {
                    const r = await fetch('/api/meihui/traduction', { method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'X-CSRFToken': decodeURIComponent(csrf()) },
                        body: JSON.stringify({ q: ch }) });
                    const data = await r.json().catch(() => ({}));
                    if (!r.ok) throw new Error(data.error || `Erreur ${r.status}`);
                    if (!$('qk-mh')) return;
                    $('qk-mh').innerHTML = mhCard(data, ch);
                    if (data.untranslated >= left) break;   // nothing more came back
                    left = data.untranslated;
                }
            } catch (err) {
                $('qk-mh')?.insertAdjacentHTML('beforeend', `<p class="qk-note">Échec : ${esc(err.message)}</p>`);
            }
        });
    });
    // 🇫🇷 The dictionary's Chinese into French: a batch per request, until done.
    $('qk-result')?.addEventListener('click', async (e) => {
        const button = e.target.closest('[data-hd-translate]');
        if (!button || !qk.hd) return;
        const d = qk.hd;
        await busy(button, 'L’IA traduit…', async () => {
            try {
                let left = d.untranslated;
                while (left > 0) {
                    const r = await fetch('/api/hakkadict/traduction', { method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'X-CSRFToken': decodeURIComponent(csrf()) },
                        body: JSON.stringify({ q: d.trad || d.char }) });
                    const data = await r.json().catch(() => ({}));
                    if (!r.ok) throw new Error(data.error || `Erreur ${r.status}`);
                    Object.assign(d, { fr: data.fr, untranslated: data.untranslated });
                    if (qk.hd !== d) return;
                    $('qk-hd').querySelector('[data-qk-body]').innerHTML = hdCard(d);
                    if (data.untranslated >= left) break;   // nothing more came back
                    left = data.untranslated;
                    button.innerHTML = `L’IA traduit… (${left} restants)`;
                }
            } catch (err) {
                button.insertAdjacentHTML('afterend', `<span class="qk-note">Échec : ${esc(err.message)}</span>`);
            }
        });
    });
    $('qk-result')?.addEventListener('click', (e) => {
        const w = e.target.closest('[data-qk-search]');
        if (!w) return;
        search(w.dataset.qkSearch);
        $('qk-q').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    /** The characters of the item looked for (simplified, traditional). */
    const qkForms = () => { const row = rowOf(qk.char); return [...new Set([qk.char, row?.[0], row?.[1]].filter(Boolean))]; };
    /** A page of Rey just read (here or in the 📖 reader): the quick card follows. */
    function reyPageRead(image, entries) {
        if (!qk.rey || !$('qk-rey')) return;
        const forms = new Set(qkForms());
        qk.rey.syllables.forEach((x) => x.pages.forEach((p) => {
            if (p.image === image) { p.read = true; p.entries = entries.filter((en) => [...en.hanzi].some((c) => forms.has(c))); }
        }));
        qk.rey.syllables.forEach((x) => { x.found = x.pages.reduce((n, p) => n + p.entries.length, 0); });
        const body = $('qk-rey').querySelector('[data-qk-body]');
        if (body) body.innerHTML = reyCard(qk.rey);
    }
    document.addEventListener('book-page-read', (e) => { if (e.detail.book === 'rey') reyPageRead(e.detail.image, e.detail.entries); });

    /** 📘 McIver (scan Wikimedia, edition by syllable): the pages of the character's McIver
     *  readings, found or estimated from the page headers; each opens the 📖 reader. */
    function mcCard(d) {
        if (!d.matches.length) return `<p class="qk-note">${d.marks ? 'Aucune lecture McIver connue pour ce caractère.' : 'Index des pages du scan McIver pas encore construit.'}</p>`;
        return `${d.matches.map((m) => {
            const pages = [];
            for (let p = m.first; p <= m.last && pages.length < 8; p++) pages.push(p);
            return `<div class="qk-syl"><p><b>${esc(m.syllable)}</b> · ${m.exact ? 'pages' : 'pages estimées'} ${m.first}${m.last !== m.first ? `–${m.last}` : ''}
                ${m.exact ? '' : '<span class="qk-note" title="Estimées entre deux en-têtes de page relevés, au prorata des caractères de chaque syllabe">(≈)</span>'}</p>
              <div class="qk-pages">${pages.map((p) => `<button type="button" class="sx-chip" data-mc-open="${p}" data-mc-syl="${esc(m.syllable)}"
                  title="Ouvrir cette page dans le lecteur">📖 ${p}</button>`).join('')}</div></div>`;
        }).join('')}<p class="hd-credit">${esc(d.credit)} Pages : pages du PDF.</p>`;
    }

    $('qk-result')?.addEventListener('click', async (e) => {
        const mc = e.target.closest('[data-mc-open]');
        if (mc && window.BookReader) {
            BookReader.open('mciver', Number(mc.dataset.mcOpen), { highlight: qkForms().join(''), hint: `Syllabe ${mc.dataset.mcSyl}` });
            return;
        }
        const scan = e.target.closest('[data-qk-scan]');
        const read = e.target.closest('[data-qk-read]');
        if (!scan && !read) return;
        const syl = e.target.closest('[data-qk-syl]');
        const s = qk.rey.syllables[Number(syl.dataset.qkSyl)];
        const image = Number((scan || read).dataset.qkScan || (scan || read).dataset.qkRead);
        const page = s.pages.find((p) => p.image === image);
        if (scan) {
            if (window.BookReader) { BookReader.open('rey', image, { highlight: qkForms().join(''), hint: `Syllabe ${s.syllable} (${s.from})` }); return; }
            const holder = syl.querySelector('[data-qk-scans]');
            const shown = holder.querySelector(`[data-image="${image}"]`);
            if (shown) shown.remove();
            else holder.insertAdjacentHTML('afterbegin', `<img class="lk-scan" data-image="${image}" src="${esc(page.url)}" alt="Page ${page.page} du dictionnaire de Rey" loading="lazy">`);
            return;
        }
        await busy(read, 'L’IA lit la page…', async () => {
            try {
                const d = await request(`/api/rey/page/${image}`, 'POST');
                reyPageRead(image, d.entries);
            } catch (err) {
                read.insertAdjacentHTML('afterend', `<span class="qk-note">Échec : ${esc(err.message)}</span>`);
            }
        });
    });
    // Opened with ?c=屋 (the ⚡ buttons): the tab at once.
    {
        const params = new URLSearchParams(location.search);
        const ch = [...(params.get('c') || '')].find((c) => HAN.test(c));
        if (!ch && params.get('q') && $('qk-result')) search(params.get('q'), false);
        if (ch && $('qk-result')) {
            if (location.hash !== '#rapide') history.replaceState(null, '', `${location.search}#rapide`);
            qk.word = params.get('w') || '';
            qk.wordReading = params.get('wr') || '';
            const i = Math.max(0, [...qk.word].filter((c) => HAN.test(c)).indexOf(ch));
            quick(ch, params.get('r') || '', i);
        }
    }
})();
