/* 📖 Lecteur « Livres anciens » (books.py): one page of Rey 1926 or McIver, its scan and,
   beside it, the entries the AI has read (once, kept). Zoom, previous / next page, a page
   number to type, ← → keys; « ✨ Lire et traduire » for a page not read yet (editors).
   The character looked for is marked in the entries.

       BookReader.open('mciver', 62, { highlight: '穿', title: 'chhon ≈ p. 62–63' })

   After a reading, a « book-page-read » event ({book, image, entries}) on document. */
(function () {
    const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    const csrf = () => decodeURIComponent((document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/) || [])[1] || '');
    const KIND = { 'caractère': '字', mot: 'mot', expression: 'expr.' };
    const ZOOMS = [60, 80, 100, 130, 160, 200, 250];
    const state = { book: null, image: null, data: null, highlight: '', zoom: 2, seq: 0, hint: '' };
    let root = null;

    function build() {
        root = document.createElement('div');
        root.className = 'br-overlay';
        root.hidden = true;
        root.setAttribute('role', 'dialog');
        root.setAttribute('aria-modal', 'true');
        root.setAttribute('aria-label', 'Lecteur de page');
        root.innerHTML = `<div class="br-panel">
            <header class="br-bar">
              <b class="br-title" data-br-title></b>
              <span class="br-nav">
                <button type="button" class="sx-chip" data-br-go="first" title="Première page">⏮</button>
                <button type="button" class="sx-chip" data-br-go="prev" title="Page précédente (←)">◀</button>
                <label class="br-num"><span data-br-numl>page</span> <input type="number" min="1" data-br-num aria-label="Numéro de page (image)"></label>
                <button type="button" class="sx-chip" data-br-go="next" title="Page suivante (→)">▶</button>
                <button type="button" class="sx-chip" data-br-go="last" title="Dernière page">⏭</button>
              </span>
              <span class="br-zoom">
                <button type="button" class="sx-chip" data-br-zoom="-1" title="Zoom arrière">−</button>
                <span data-br-zoomv>100 %</span>
                <button type="button" class="sx-chip" data-br-zoom="1" title="Zoom avant">+</button>
              </span>
              <button type="button" class="sx-chip br-close" data-br-close aria-label="Fermer le lecteur">✕</button>
            </header>
            <p class="br-hint" data-br-hint hidden></p>
            <div class="br-body">
              <div class="br-scan" data-br-scan></div>
              <aside class="br-side" data-br-side></aside>
            </div></div>`;
        document.body.appendChild(root);
        root.addEventListener('click', onClick);
        root.querySelector('[data-br-num]').addEventListener('change', (e) => {
            const n = Number(e.target.value);
            if (n > 0) go(n);
        });
        document.addEventListener('keydown', (e) => {
            if (root.hidden) return;
            if (e.key === 'Escape') close();
            else if (e.target.matches('input, textarea')) return;
            else if (e.key === 'ArrowLeft' && state.data?.prev) go(state.data.prev);
            else if (e.key === 'ArrowRight' && state.data?.next) go(state.data.next);
        });
    }

    async function request(url, method = 'GET') {
        const r = await fetch(url, { method, headers: method === 'POST' ? { 'X-CSRFToken': csrf() } : {} });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || `Erreur ${r.status}`);
        return data;
    }

    const marked = (hanzi) => {
        const set = new Set([...(state.highlight || '')]);
        return [...String(hanzi || '')].map((c) => (set.has(c) ? `<mark>${esc(c)}</mark>` : esc(c))).join('');
    };

    function side(d) {
        const canEdit = document.body.dataset.canEdit === '1' || !!document.querySelector('[data-can-edit="1"]');
        const head = `<p class="br-meta">${esc(d.short)} · page imprimée ${esc(d.page || '?')} · image ${esc(d.image)}
            ${d.header ? ` · en-tête <b>${esc(d.header)}</b>` : ''}
            · <a class="underline" href="${esc(d.source)}" target="_blank" rel="noopener">source ↗</a></p>
            ${d.expected?.length ? `<p class="br-meta">Syllabes attendues : ${d.expected.map(esc).join(', ')}</p>` : ''}
            ${d.credit ? `<p class="br-meta">${esc(d.credit)}</p>` : ''}`;
        if (!d.read) {
            return `${head}<p class="qk-note">Page pas encore lue.</p>
                ${canEdit ? `<button type="button" class="sx-chip lk-ai" data-br-read title="L’IA lit les deux colonnes de la page une fois${d.book === 'mciver' ? ' et traduit l’anglais en français' : ''} ; le résultat est gardé">✨ Lire et traduire (IA)</button>`
                    : '<p class="qk-note">Lecture IA réservée aux éditeurs.</p>'}`;
        }
        const english = d.book === 'mciver';
        const hit = state.highlight ? d.entries.filter((e) => [...e.hanzi].some((c) => state.highlight.includes(c))).length : 0;
        return `${head}<p class="br-meta">✓ ${d.entries.length} entrée${d.entries.length > 1 ? 's' : ''} lue${d.entries.length > 1 ? 's' : ''}
              ${state.highlight ? ` · <span class="hanzi">${esc(state.highlight)}</span> : ${hit ? `<b>${hit}</b>` : 'absent de cette page'}` : ''}
              · traductions françaises de l’IA${english ? ' (depuis l’anglais)' : ''}, non relues.</p>
            <div class="sx-wrap br-entries"><table class="sx-table lk-entries"><thead><tr><th>Caractères</th><th>Lecture</th><th>Français</th>${english ? '<th>Anglais</th>' : ''}<th></th></tr></thead>
            <tbody>${d.entries.map((e) => `<tr class="${e.kind === 'caractère' ? 'lk-head' : ''}${state.highlight && [...e.hanzi].some((c) => state.highlight.includes(c)) ? ' br-hit' : ''}">
              <td class="sx-char"><span class="hanzi">${marked(e.hanzi)}</span></td><td>${esc(e.reading)}</td>
              <td>${esc(e.french)}</td>${english ? `<td class="sx-en" lang="en">${esc(e.english)}</td>` : ''}
              <td class="sx-legend">${esc(KIND[e.kind] || e.kind)}</td></tr>`).join('')}</tbody></table></div>`;
    }

    function render() {
        const d = state.data;
        root.querySelector('[data-br-title]').textContent = d ? `${d.short} — p. ${d.page || d.image}` : 'Chargement…';
        root.querySelector('[data-br-numl]').textContent = state.book === 'mciver' ? 'page du PDF' : 'scan n°';
        root.querySelector('[data-br-num]').value = state.image;
        root.querySelector('[data-br-zoomv]').textContent = `${ZOOMS[state.zoom]} %`;
        const hint = root.querySelector('[data-br-hint]');
        hint.hidden = !state.hint;
        hint.textContent = state.hint;
        root.querySelectorAll('[data-br-go]').forEach((b) => {
            const to = d?.[b.dataset.brGo];
            b.disabled = !to || to === state.image;
        });
        if (!d) return;
        const scan = root.querySelector('[data-br-scan]');
        const shown = scan.querySelector('img');
        if (shown && shown.dataset.src === d.url) shown.style.width = `${ZOOMS[state.zoom]}%`;   // zoom only
        else {
            scan.innerHTML = `<img src="${esc(d.url)}" data-src="${esc(d.url)}" alt="Page ${esc(d.page)} — ${esc(d.title)}" style="width:${ZOOMS[state.zoom]}%">`;
            // Wikimedia makes a page's image on first request and may refuse it meanwhile (429): try again, then a link.
            const img = scan.querySelector('img');
            let tries = 0;
            img.addEventListener('error', () => {
                if (++tries <= 2) setTimeout(() => { img.src = `${d.url}${d.url.includes('?') ? '&' : '?'}r=${tries}`; }, 4000 * tries);
                else scan.innerHTML = `<p class="qk-note">Image indisponible pour le moment. <a class="underline" href="${esc(d.source)}" target="_blank" rel="noopener">Ouvrir la page source ↗</a></p>`;
            });
        }
        root.querySelector('[data-br-side]').innerHTML = side(d);
    }

    async function go(image) {
        const seq = ++state.seq;
        state.image = image;
        state.data = null;
        render();
        root.querySelector('[data-br-side]').innerHTML = '<p class="qk-note">Chargement…</p>';
        try {
            const d = await request(`/api/livres/${state.book}/page/${image}`);
            if (seq !== state.seq) return;
            state.data = d;
        } catch (err) {
            if (seq === state.seq) root.querySelector('[data-br-side]').innerHTML = `<p class="qk-note">Échec : ${esc(err.message)}</p>`;
            return;
        }
        render();
    }

    async function onClick(e) {
        if (e.target === root || e.target.closest('[data-br-close]')) { close(); return; }
        const nav = e.target.closest('[data-br-go]');
        if (nav && state.data?.[nav.dataset.brGo]) { go(state.data[nav.dataset.brGo]); return; }
        const zoom = e.target.closest('[data-br-zoom]');
        if (zoom) {
            state.zoom = Math.max(0, Math.min(ZOOMS.length - 1, state.zoom + Number(zoom.dataset.brZoom)));
            render();
            return;
        }
        const read = e.target.closest('[data-br-read]');
        if (read) {
            read.disabled = true;
            read.textContent = 'L’IA lit la page… (jusqu’à une minute)';
            try {
                const d = await request(`/api/livres/${state.book}/page/${state.image}`, 'POST');
                state.data = d;
                render();
                document.dispatchEvent(new CustomEvent('book-page-read', { detail: { book: d.book, image: d.image, entries: d.entries } }));
            } catch (err) {
                read.disabled = false;
                read.textContent = '✨ Lire et traduire (IA)';
                read.insertAdjacentHTML('afterend', `<p class="qk-note">Échec : ${esc(err.message)}</p>`);
            }
        }
    }

    function open(book, image, opts = {}) {
        if (!root) build();
        state.book = book;
        state.highlight = opts.highlight || '';
        state.hint = opts.hint || '';
        root.hidden = false;
        document.documentElement.classList.add('br-open');
        go(Number(image));
    }

    function close() {
        root.hidden = true;
        document.documentElement.classList.remove('br-open');
    }

    window.BookReader = { open, close };
})();
