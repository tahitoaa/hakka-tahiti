/* PlatformUpload.js — page Plateforme → « Importer un export de la
   plateforme » (propriétaire). Le zip téléchargé sur la plateforme est
   ouvert ici (PlatformExport.js) : seuls wordCorpus.json, expressionCorpus.json et
   themeCorpus.json en sont lus (n'importe où dans le zip ; les audios sont
   ignorés et ne sont pas lus), puis envoyés compressés à
   /api/plateforme/importer, qui fait ce que fait `platform_to_vercel --yes`.
   Avant l'import : un aperçu (« preview », rien n'est importé) de ce qu'il
   changerait, affiché par PlatformDiff.render (PlatformDiff.js). */
(function () {
    'use strict';
    const csrf = () => (document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/) || [])[1] || '';
    const box = document.getElementById('plat-up');
    if (!box) return;
    const input = box.querySelector('input[type=file]');
    const status = box.querySelector('[data-up="status"]');
    const confirmBtn = box.querySelector('[data-up="go"]');
    const forceBox = box.querySelector('[data-up="force"]');
    const preview = box.querySelector('[data-up="preview"]');
    // Le champ fichier est caché : un bouton comme « Préparer un zip… » l'ouvre.
    box.querySelector('[data-up="pick"]')?.addEventListener('click', () => input.click());
    let corpora = null, source = '';
    const n = (o) => Object.keys(o || {}).length;

    /** POST des corpus lus (compressés) à /api/plateforme/importer, avec `extra`. */
    async function send(extra) {
        const json = JSON.stringify({ source, words: corpora.words, expressions: corpora.expressions, themes: corpora.themes, ...extra });
        const body = await new Response(new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
        const r = await fetch('/api/plateforme/importer', {
            method: 'POST', body,
            headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'X-CSRFToken': csrf() },
        });
        const res = await r.json().catch(() => ({ error: `réponse ${r.status}` }));
        if (res.shrink) forceBox.hidden = false;
        if (!r.ok) throw new Error(res.error || r.status);
        return res;
    }

    input.addEventListener('change', async () => {
        const file = input.files[0];
        corpora = null;
        confirmBtn.hidden = true;
        forceBox.hidden = true;
        preview.hidden = true;
        if (!file) return;
        status.textContent = 'Lecture du zip…';
        try {
            corpora = await PlatformExport.corpora(file);
        } catch (err) {
            status.textContent = `Impossible : ${err.message}`;
            return;
        }
        source = file.name + (corpora.folder ? ` (${corpora.folder})` : '');
        const head = `${file.name} : ${n(corpora.words)} mots, ${n(corpora.expressions)} expressions, ${n(corpora.themes)} thèmes. `;
        status.textContent = head + 'Comparaison avec le dernier import…';
        let note = 'Ci-dessous, ce que l\'import changerait. ';
        try {
            const res = await send({ preview: true });
            preview.innerHTML = window.PlatformDiff ? window.PlatformDiff.render(res.diff, res.impact) : '';
            preview.hidden = false;
        } catch (err) {
            note = `Aperçu impossible (${err.message}). `;
        }
        status.textContent = head + note + 'L\'import vide puis reconstruit le lexique du site.';
        confirmBtn.hidden = false;
    });

    confirmBtn.addEventListener('click', async () => {
        if (!corpora) return;
        confirmBtn.disabled = true;
        status.textContent = 'Import en cours (jusqu\'à une minute)…';
        try {
            const res = await send({ force: forceBox.querySelector('input').checked });
            status.textContent = `Import terminé : ${res.words} mots (${res.pronunciations} prononciations), ${res.expressions} expressions. `
                + `Remarques rattachées : ${res.moved}, sans mot correspondant : ${res.orphaned}. Ajouts reliés : ${res.linked}.`
                + (res.corrections ? ` Corrections e-reo : ${res.corrections.done} faites sur e-reo (marquées « fait »), `
                    + `${res.corrections.changed} changées autrement sur e-reo (remises « en attente », à revoir).` : '')
                + (res.word_logs.length ? ` ${res.word_logs.length} ligne(s) de mots ignorée(s).` : '')
                + (res.unknown_tokens.length ? ` ${res.unknown_tokens.length} mot(s) inconnu(s) dans les expressions.` : '')
                + ' Rechargez la page pour voir les chiffres à jour.';
            const details = [...res.word_logs, ...res.unknown_tokens];
            box.querySelector('[data-up="log"]').textContent = details.join('\n');
            box.querySelector('[data-up="logbox"]').hidden = !details.length;
            confirmBtn.hidden = true;
            corpora = null;
        } catch (err) {
            status.textContent = `Échec : ${err.message}`;
        } finally {
            confirmBtn.disabled = false;
        }
    });
})();
