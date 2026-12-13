/* Dictionnaires: the two lookups in other dictionaries.
   - 📕 Rey 1926 (rey.py): a syllable -> Rey's pages (scans), each page read
     by the AI on request, once (kept).
   - 🔎 hakkadictionary.com (hakkadict.py): a character -> its readings,
     senses and the spoken words the dictionary quotes.
   - ⚡ Recherche rapide: one character, the three at once -- its readings in
     every source (the table's row), Rey (the pages of those readings'
     syllables, rey.char_lookup) and hakkadictionary.com. Opened by the ⚡
     buttons of an item's characters: ?c=屋&r=wuk5&w=屋家#rapide. */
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
    async function searchRey() {
        const q = $('rey-q').value.trim();
        if (!q) return;
        await busy($('rey-go'), 'Recherche…', async () => {
            try {
                rey.data = await request(`/api/rey?q=${encodeURIComponent(q)}`);
                rey.syllable = null;
                $('rey-status').textContent = rey.data.matches.length
                    ? `Orthographes essayées : ${rey.data.spellings.join(', ')}.` : '';
            } catch (err) {
                rey.data = null;
                $('rey-status').textContent = `Échec : ${err.message}`;
            }
            renderRey();
        });
    }
    $('rey-go')?.addEventListener('click', searchRey);
    $('rey-q')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); searchRey(); } });
    $('rey-result')?.addEventListener('click', async (e) => {
        const syl = e.target.closest('[data-rey-syl]');
        if (syl) { rey.syllable = syl.dataset.reySyl; renderRey(); return; }
        const card = e.target.closest('[data-rey-image]');
        if (!card) return;
        const image = Number(card.dataset.reyImage);
        const page = rey.data.matches.flatMap((m) => m.pages).find((p) => p.image === image);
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

    // ---- 🔎 hakkadictionary.com ------------------------------------------------------------
    // One character, typed as such or picked from its reading (pinyin, as in Saisie): the
    // lexicon's reading first, then the other Hakka sources, then Mandarin. Shown simplified
    // and traditional before the search (the site wants the traditional one).
    const SUP = '⁰¹²³⁴⁵⁶⁷⁸';
    const foldR = (t) => String(t || '').toLowerCase()
        .replace(/[⁰¹²³⁴⁵⁶⁷⁸]/g, (c) => String(SUP.indexOf(c)))
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/’/g, "'").trim();
    const HAN = /[\u3400-\u9fff\u{20000}-\u{2ffff}]/u;
    const hdx = { simp: null, trad: null, list: [] };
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
            if (found) out.push({ simp, trad: trad || simp, ...found });
        }
        return out.sort((a, b) => a.rank - b.rank).slice(0, 60);
    }

    function renderChosen() {
        const box = $('hdx-chosen');
        if (!hdx.simp) { box.hidden = true; return; }
        box.hidden = false;
        box.innerHTML = `<span>Simplifié <span class="hanzi">${esc(hdx.simp)}</span></span>
            <span>Traditionnel <span class="hanzi">${esc(hdx.trad)}</span></span>
            <span>→ recherche de <b class="hanzi">${esc(hdx.trad)}</b>${hdx.trad === hdx.simp ? ' (même forme)' : ''}</span>`;
    }
    function choose(simp, trad) {
        hdx.simp = simp;
        hdx.trad = trad || simp;
        $('hdx-pick').querySelectorAll('[data-hdx-simp]').forEach((b) =>
            b.setAttribute('aria-selected', String(b.dataset.hdxSimp === simp && b.dataset.hdxTrad === hdx.trad)));
        renderChosen();
    }
    /** A character typed: its two forms, from the table (else as typed). */
    function fromChar(ch) {
        const row = rows().find((r) => r[0] === ch) || rows().find((r) => r[1] === ch);
        return row ? [row[0], row[1] || row[0]] : [ch, ch];
    }
    function onType() {
        const input = $('hdx-q');
        const pick = $('hdx-pick');
        const chars = [...input.value].filter((c) => HAN.test(c));
        if (chars.length) {
            // A single character: the first one typed or pasted.
            if (input.value !== chars[0]) input.value = chars[0];
            pick.innerHTML = '';
            choose(...fromChar(chars[0]));
            return;
        }
        hdx.simp = hdx.trad = null;
        renderChosen();
        if (!input.value.trim()) { pick.innerHTML = ''; return; }
        if (!rows().length) { pick.innerHTML = '<span class="sx-legend">Chargement des lectures…</span>'; return; }
        hdx.list = candidates(input.value);
        pick.innerHTML = hdx.list.length
            ? hdx.list.map((c) => `<button type="button" class="sx-chip hdx-cand" role="option" aria-selected="false"
                data-hdx-simp="${esc(c.simp)}" data-hdx-trad="${esc(c.trad)}" title="${esc(c.src)}">
                <span class="hanzi">${esc(c.simp)}</span>${c.trad !== c.simp ? `<span class="hanzi">${esc(c.trad)}</span>` : ''}
                <small>${esc((typeof Romanization !== 'undefined' ? Romanization.superscript(c.reading) : c.reading))} · ${esc(c.src)}</small></button>`).join('')
            : '<span class="sx-legend">Aucun caractère pour cette lecture.</span>';
        if (hdx.list.length === 1) choose(hdx.list[0].simp, hdx.list[0].trad);
    }
    $('hdx-q')?.addEventListener('input', onType);
    document.addEventListener('sx-data', () => { if ($('hdx-q')?.value) onType(); });
    $('hdx-pick')?.addEventListener('click', (e) => {
        const b = e.target.closest('[data-hdx-simp]');
        if (b) choose(b.dataset.hdxSimp, b.dataset.hdxTrad);
    });

    async function searchHd() {
        if (!hdx.simp) {
            $('hdx-result').innerHTML = $('hdx-q').value.trim()
                ? '<p class="text-sm text-gray-600">Choisissez d’abord un caractère dans la liste.</p>' : '';
            return;
        }
        const q = hdx.trad;
        const box = $('hdx-result');
        await busy($('hdx-go'), 'Recherche…', async () => {
            try {
                const d = await request(`/api/hakkadict?q=${encodeURIComponent(q)}`);
                box.innerHTML = `${d.entries.map((e) => `<div class="hd-entry"><b>${esc((typeof Romanization !== 'undefined' ? Romanization.superscript(e.reading) : e.reading))}</b> ${esc((e.senses || []).join(' ; ') || e.text)}</div>`).join('')}
                    <p class="sx-legend">${d.words.length} mots parlés cités, ${d.words.filter((w) => !w.known).length} absents du lexique.
                      Pour en faire des suggestions : onglet <a class="underline" href="/suggestions-ia/">🤖 IA</a>.</p>
                    <div class="sx-wrap"><table class="sx-table"><thead><tr><th>Mot</th><th>Pinyin (déduit)</th><th>Sens (dictionnaire)</th><th>Lexique</th></tr></thead>
                    <tbody>${d.words.map((w) => `<tr><td class="sx-char"><span class="hanzi">${esc(w.hanzi)}</span>${w.trad !== w.hanzi ? `<small class="hanzi">${esc(w.trad)}</small>` : ''}</td>
                      <td>${esc((typeof Romanization !== 'undefined' ? Romanization.display(w.pinyin) : w.pinyin)) || '<span class="sx-none">—</span>'}${w.note ? `<div class="sx-legend">${esc(w.note)}</div>` : ''}</td>
                      <td class="sx-en" lang="zh">${esc(w.definition)}</td><td>${w.known ? '✓ connu' : 'nouveau'}</td></tr>`).join('')}</tbody></table></div>`;
            } catch (err) {
                box.textContent = `Échec : ${err.message}`;
            }
        });
    }
    $('hdx-go')?.addEventListener('click', searchHd);
    $('hdx-q')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); searchHd(); } });
    // ---- ⚡ Recherche rapide ----------------------------------------------------------------
    const qk = { char: null, reading: '', word: '', seq: 0 };
    const sup = (t) => (typeof Romanization !== 'undefined' ? Romanization.superscript(t) : t);
    const canEdit = () => $('qk-result')?.dataset.canEdit === '1';
    const rowOf = (ch) => rows().find((r) => r[0] === ch) || rows().find((r) => r[1] === ch);

    function sourcesCard(ch, row) {
        if (!row) return `<p class="qk-note">« ${esc(ch)} » n’est dans aucune source.</p>`;
        const [, trad, wenfa, guess, mandarin, english, cantonese, hakka] = row;
        const info = (id) => (window.sxData?.sources || []).find((x) => x.id === id) || { short: id };
        const readings = (list) => list.map(([reading, pages, flag]) => `<span class="sx-r${flag === 'd' ? ' sx-r-doubt' : flag === 'l' ? ' sx-r-low' : ''}"
            ${flag === 'd' ? 'title="Ne concorde avec aucune autre source hakka : erreur de lecture possible"' : ''}>${flag === 'd' ? '⚠ ' : ''}${esc(sup(reading))}${pages ? `<small class="sx-p">p.${esc(pages)}</small>` : ''}</span>`).join('');
        const plain = (t) => String(t || '').split(' ').filter(Boolean).map((r) => `<span class="sx-r">${esc(sup(r))}</span>`).join('');
        const box = (label, html, sub = '') => `<div class="qk-src${html ? '' : ' is-empty'}"><span>${esc(label)}${sub ? ` <small>${esc(sub)}</small>` : ''}</span>
            <div>${html || '<span class="sx-none">—</span>'}</div></div>`;
        let lex = plain(wenfa);
        if (!lex && guess) {
            const [reading, source, confidence] = guess.split('|');
            lex = `<span class="sx-guess" title="Déduite des règles ${esc(source)} (confiance ${esc(confidence)} %)">≈ ${esc(sup(reading))}<small class="sx-p">${esc(source)} ${esc(confidence)} %</small></span>`;
        }
        return `<div class="qk-srcs">${box('Lexique', lex, 'Wenfa')}
            ${(window.sxData?.hakka || []).map((id) => box(info(id).short, readings(hakka[id] || []), info(id).sub)).join('')}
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

    function hdCard(d) {
        const words = d.words.filter((w) => w.hanzi.length > 1 || w.trad.length > 1);
        return `${d.entries.map((e) => `<div class="hd-entry"><b>${esc(sup(e.reading))}</b> ${esc((e.senses || []).join(' ; ') || e.text)}</div>`).join('')
                || '<p class="qk-note">Aucune entrée.</p>'}
            ${words.length ? `<details class="mt-2"${words.length <= 12 ? ' open' : ''}><summary class="text-sm">${words.length} mots parlés cités
                (${words.filter((w) => !w.known).length} absents du lexique)</summary>
              <div class="sx-wrap"><table class="sx-table"><thead><tr><th>Mot</th><th>Pinyin (déduit)</th><th>Sens</th><th>Lexique</th></tr></thead>
              <tbody>${words.map((w) => `<tr><td class="sx-char"><span class="hanzi">${esc(w.hanzi)}</span>${w.trad !== w.hanzi ? `<small class="hanzi">${esc(w.trad)}</small>` : ''}</td>
                <td>${esc((typeof Romanization !== 'undefined' ? Romanization.display(w.pinyin) : w.pinyin)) || '<span class="sx-none">—</span>'}</td>
                <td class="sx-en" lang="zh">${esc(w.definition)}</td><td>${w.known ? '✓' : 'nouveau'}</td></tr>`).join('')}</tbody></table></div></details>` : ''}`;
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

    async function quick(ch, reading = '', index = 0) {
        const box = $('qk-result');
        if (!box || !ch) return;
        const seq = ++qk.seq;
        Object.assign(qk, { char: ch, reading, index });
        $('qk-q').value = ch;
        renderWord();
        if (!rows().length) {
            box.innerHTML = '<p class="qk-note">Chargement des sources…</p>';
            document.addEventListener('sx-data', () => { if (seq === qk.seq) quick(ch, reading, index); }, { once: true });
            return;
        }
        const row = rowOf(ch);
        const [simp, trad] = row ? [row[0], row[1] || row[0]] : [ch, ch];
        const lex = row?.[2] ? String(row[2]).split(' ').map(sup).join(', ') : '';
        box.innerHTML = `<div class="qk-head"><a class="hanzi qk-char" href="/hanzi/${encodeURIComponent(simp)}/" title="Fiche du caractère">${esc(simp)}</a>
              ${trad !== simp ? `<span class="hanzi qk-trad" title="Traditionnel">${esc(trad)}</span>` : ''}
              <span class="qk-lex">${lex ? `Lexique : <b>${esc(lex)}</b>` : '<span class="qk-note">absent du lexique</span>'}
                ${reading ? ` · dans l’item : <b>${esc(sup(reading))}</b>` : ''}</span></div>
            <div class="qk-grid mt-3">
              <section class="qk-card qk-wide"><h3>📖 Lectures dans les sources</h3>${sourcesCard(ch, row)}</section>
              <section class="qk-card" id="qk-rey"><h3>📕 Rey 1926 <small>pages des syllabes de ses lectures</small></h3>
                ${canEdit() ? '<p class="qk-note">Recherche…</p>' : '<p class="qk-note">Connectez-vous pour chercher dans Rey.</p>'}</section>
              <section class="qk-card" id="qk-hd"><h3>🔎 hakkadictionary.com <small>客家話大辭典 · <span class="hanzi">${esc(trad)}</span></small></h3>
                ${canEdit() ? '<p class="qk-note">Recherche…</p>' : '<p class="qk-note">Connectez-vous pour chercher sur hakkadictionary.com.</p>'}</section>
            </div>`;
        if (!canEdit()) return;
        const put = (id, html) => {
            if (seq !== qk.seq) return;
            const card = $(id);
            card.querySelector('h3 + .qk-note')?.remove();
            card.querySelector('h3').insertAdjacentHTML('afterend', `<div data-qk-body>${html}</div>`);
        };
        request(`/api/rey/caractere?${new URLSearchParams({ c: [simp, trad].join(''), r: reyReadings(row).join(',') })}`)
            .then((d) => { qk.rey = d; put('qk-rey', reyCard(d)); })
            .catch((err) => put('qk-rey', `<p class="qk-note">Échec : ${esc(err.message)}</p>`));
        request(`/api/hakkadict?q=${encodeURIComponent(trad)}`)
            .then((d) => put('qk-hd', hdCard(d)))
            .catch((err) => put('qk-hd', `<p class="qk-note">Échec : ${esc(err.message)}</p>`));
    }

    $('qk-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const ch = [...$('qk-q').value].find((c) => HAN.test(c));
        if (!ch) return;
        qk.word = ''; qk.wordReading = '';
        history.replaceState(null, '', `?${new URLSearchParams({ c: ch })}#rapide`);
        quick(ch);
    });
    $('qk-word')?.addEventListener('click', (e) => {
        const a = e.target.closest('[data-qk-char]');
        if (!a) return;
        e.preventDefault();
        history.replaceState(null, '', a.getAttribute('href'));
        quick(a.dataset.qkChar, a.dataset.qkR, Number(a.dataset.qkI));
    });
    $('qk-result')?.addEventListener('click', async (e) => {
        const scan = e.target.closest('[data-qk-scan]');
        const read = e.target.closest('[data-qk-read]');
        if (!scan && !read) return;
        const syl = e.target.closest('[data-qk-syl]');
        const s = qk.rey.syllables[Number(syl.dataset.qkSyl)];
        const image = Number((scan || read).dataset.qkScan || (scan || read).dataset.qkRead);
        const page = s.pages.find((p) => p.image === image);
        if (scan) {
            const holder = syl.querySelector('[data-qk-scans]');
            const shown = holder.querySelector(`[data-image="${image}"]`);
            if (shown) shown.remove();
            else holder.insertAdjacentHTML('afterbegin', `<img class="lk-scan" data-image="${image}" src="${esc(page.url)}" alt="Page ${page.page} du dictionnaire de Rey" loading="lazy">`);
            return;
        }
        await busy(read, 'L’IA lit la page…', async () => {
            try {
                const d = await request(`/api/rey/page/${image}`, 'POST');
                const row = rowOf(qk.char);
                const forms = new Set([qk.char, row?.[0], row?.[1]].filter(Boolean));
                qk.rey.syllables.forEach((x) => x.pages.forEach((p) => {
                    if (p.image === image) { p.read = true; p.entries = d.entries.filter((en) => [...en.hanzi].some((c) => forms.has(c))); }
                }));
                qk.rey.syllables.forEach((x) => { x.found = x.pages.reduce((n, p) => n + p.entries.length, 0); });
                $('qk-rey').querySelector('[data-qk-body]').innerHTML = reyCard(qk.rey);
            } catch (err) {
                read.insertAdjacentHTML('afterend', `<span class="qk-note">Échec : ${esc(err.message)}</span>`);
            }
        });
    });
    // Opened with ?c=屋 (the ⚡ buttons): the tab at once.
    {
        const params = new URLSearchParams(location.search);
        const ch = [...(params.get('c') || '')].find((c) => HAN.test(c));
        if (ch && $('qk-result')) {
            if (location.hash !== '#rapide') history.replaceState(null, '', `${location.search}#rapide`);
            qk.word = params.get('w') || '';
            qk.wordReading = params.get('wr') || '';
            const i = Math.max(0, [...qk.word].filter((c) => HAN.test(c)).indexOf(ch));
            quick(ch, params.get('r') || '', i);
        }
    }
})();
