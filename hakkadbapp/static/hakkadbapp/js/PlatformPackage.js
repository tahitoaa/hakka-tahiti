/* PlatformPackage.js — page « Plateforme » → « Préparer un zip pour e-reo ».

   Un formulaire : ajouts validés, corrections « À faire », et deux dossiers
   locaux d'audios (sous-dossiers compris) : les nouveaux enregistrements
   (pinyin.wav ou caractères.wav, comme dans « À enregistrer ») et les audios
   de la plateforme (nommés d'après le champ « audio » de l'élément). Les noms
   seuls partent au serveur (/api/plateforme/paquet), qui renvoie les
   éléments au format JSON de la plateforme. Puis une liste à cocher :
   **une correction ou un ajout sans audio ne peut pas être coché** ; un
   nouvel audio qui remplacerait celui de la plateforme ne l'est pas
   (« remplacer son audio ») : l'audio actuel part alors avec l'élément. Le zip est fait ici (les audios ne quittent
   pas l'ordinateur) : wordCorpus.json, expressionCorpus.json,
   themeCorpus.json et les .wav à la racine ; le champ « audio » d'un élément
   avec un nouvel audio est le nom de son fichier (e-reo crée son
   identifiant à l'import). */
(function () {
    'use strict';

    /* ---------- Zip sans compression (le .wav ne se compresse guère) ---------- */
    const CRC_TABLE = (() => {
        const t = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
            t[n] = c >>> 0;
        }
        return t;
    })();
    function crc32(bytes) {
        let c = 0xFFFFFFFF;
        for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
        return (c ^ 0xFFFFFFFF) >>> 0;
    }
    /** Blob d'un zip à partir de [{ name, bytes: Uint8Array }]. Noms en UTF-8 (bit 11). */
    function makeZip(entries) {
        const enc = new TextEncoder(), parts = [], central = [];
        const now = new Date();
        const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
        const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
        let offset = 0;
        for (const { name, bytes } of entries) {
            const nameBytes = enc.encode(name), crc = crc32(bytes), size = bytes.length;
            const local = new DataView(new ArrayBuffer(30));
            local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true);
            local.setUint16(8, 0, true); local.setUint16(10, time, true); local.setUint16(12, date, true);
            local.setUint32(14, crc, true); local.setUint32(18, size, true); local.setUint32(22, size, true);
            local.setUint16(26, nameBytes.length, true); local.setUint16(28, 0, true);
            parts.push(local.buffer, nameBytes, bytes);
            const cd = new DataView(new ArrayBuffer(46));
            cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true);
            cd.setUint16(8, 0x0800, true); cd.setUint16(10, 0, true); cd.setUint16(12, time, true);
            cd.setUint16(14, date, true); cd.setUint32(16, crc, true); cd.setUint32(20, size, true);
            cd.setUint32(24, size, true); cd.setUint16(28, nameBytes.length, true);
            cd.setUint32(42, offset, true);
            central.push(cd.buffer, nameBytes);
            offset += 30 + nameBytes.length + size;
        }
        const centralSize = central.reduce((n, p) => n + p.byteLength, 0);
        const end = new DataView(new ArrayBuffer(22));
        end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
        end.setUint32(12, centralSize, true); end.setUint32(16, offset, true);
        return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
    }

    /* ---------- Formulaire ---------- */
    const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    const csrf = () => (document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/) || [])[1] || '';
    const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
    const dialog = document.getElementById('plat-pack');
    const opener = document.getElementById('plat-pack-open');
    if (!dialog || !opener) return;
    const $ = (name) => dialog.querySelector(`[data-pack="${name}"]`);
    const form = $('form'), list = $('list'), status = $('status'), go = $('zip');
    // files : nom → File (nouveaux enregistrements, le plus récent par nom) ;
    // platformFiles : nom → File (audios de la plateforme, seulement ceux qu'il faut).
    let files = new Map(), shadowed = [], platformDir = null, platformList = null, platformFiles = new Map(), result = null;

    opener.addEventListener('click', () => dialog.showModal());
    $('close').addEventListener('click', () => dialog.close());

    /* ---- Nouveaux enregistrements : les sous-dossiers du plus récent au plus vieux ----
       Le dossier choisi et tous ses sous-dossiers. Un sous-dossier est daté
       par son .wav le plus récent (date de modification : aucun fichier
       n'est lu) ; pour un nom présent dans plusieurs sous-dossiers, celui du
       plus récent est pris. */
    const dirOf = (f) => (f.webkitRelativePath || f.name).split('/').slice(0, -1).join('/');
    const folderInput = $('folder-input');
    $('folder').addEventListener('click', () => folderInput.click());
    folderInput.addEventListener('change', () => {
        const byDir = new Map();
        for (const f of folderInput.files) {
            if (!/\.wav$/i.test(f.name) || /\.wav\.wav$/i.test(f.name)) continue;
            const dir = dirOf(f);
            if (!byDir.has(dir)) byDir.set(dir, { dir, time: 0, files: [] });
            const d = byDir.get(dir);
            d.files.push(f);
            d.time = Math.max(d.time, f.lastModified || 0);
        }
        folderInput.value = '';
        const dirs = [...byDir.values()].sort((a, b) => b.time - a.time || b.dir.localeCompare(a.dir));
        files = new Map();
        shadowed = [];
        for (const d of dirs) {
            for (const f of d.files) {
                const key = f.name.toLowerCase();
                if (files.has(key)) shadowed.push(`${f.name} : ${dirOf(files.get(key)) || '(racine)'} pris, plutôt que ${d.dir || '(racine)'}`);
                else files.set(key, f);
            }
        }
        // Le serveur reçoit les noms tels qu'ils sont écrits.
        files = new Map([...files.values()].map((f) => [f.name, f]));
        $('folder-status').textContent = files.size
            ? `${plural(files.size, 'fichier')} .wav, ${plural(dirs.length, 'sous-dossier')} (du plus récent : ${dirs[0].dir || 'racine'})`
              + (shadowed.length ? ` ; ${plural(shadowed.length, 'nom')} en plusieurs versions, la plus récente prise` : '')
            : 'aucun .wav dans ce dossier';
    });

    /* ---- Audios de la plateforme : seuls les fichiers utiles sont ouverts ----
       Avec showDirectoryPicker (Chrome, Edge sur ordinateur), le dossier
       n'est pas parcouru : chaque audio utile est demandé par son nom
       (champ « audio » + extension). Sinon (téléphone, autre navigateur),
       repli sur la sélection de dossier classique : la liste des noms, aucun
       fichier lu avant le zip. */
    const AUDIO_EXT = ['.wav', '.mp3', '.m4a', '.ogg', '.webm', '.aac', '.flac'];
    const pfolderInput = $('pfolder-input');
    $('pfolder').addEventListener('click', async () => {
        if (!window.showDirectoryPicker) { pfolderInput.click(); return; }
        try {
            platformDir = await window.showDirectoryPicker({ id: 'ereo-audios', mode: 'read' });
            platformList = null;
            $('pfolder-status').textContent = `dossier « ${platformDir.name} » : seuls les audios utiles seront ouverts`;
        } catch (err) {
            if (err.name !== 'AbortError') $('pfolder-status').textContent = `Dossier inaccessible : ${err.message}`;
        }
    });
    pfolderInput.addEventListener('change', () => {
        platformList = new Map();
        for (const f of pfolderInput.files) {
            const dot = f.name.lastIndexOf('.');
            if (dot > 0 && AUDIO_EXT.includes(f.name.slice(dot).toLowerCase())) platformList.set(f.name.slice(0, dot).toLowerCase(), f);
        }
        pfolderInput.value = '';
        platformDir = null;
        $('pfolder-status').textContent = platformList.size ? `${plural(platformList.size, 'audio')}` : 'aucun audio dans ce dossier';
    });

    /** L'audio de la plateforme d'identifiant `id` : File, ou null. */
    async function platformAudio(id) {
        const stem = String(id || '').trim();
        if (!stem) return null;
        if (platformList) return platformList.get(stem.toLowerCase()) || null;
        for (const ext of AUDIO_EXT) {
            for (const name of [stem + ext, stem + ext.toUpperCase()]) {
                try { return await (await platformDir.getFileHandle(name)).getFile(); } catch (_) { /* pas ce nom */ }
            }
        }
        return null;
    }

    async function ask(body) {
        const r = await fetch('/api/plateforme/paquet', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrf() },
            body: JSON.stringify(body),
        });
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || r.status);
        return data;
    }

    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const additions = form.elements.additions.checked, corrections = form.elements.corrections.checked;
        if (!additions && !corrections && !files.size) { status.textContent = 'Cochez au moins une case, ou choisissez un dossier.'; return; }
        list.innerHTML = '';
        go.disabled = true;
        status.textContent = 'Recherche des éléments…';
        const body = { additions, corrections, names: [...files.keys()] };
        try {
            result = await ask(body);
            // Puis les seuls audios de la plateforme qu'il faut : ceux des éléments retenus.
            platformFiles = new Map();
            if (platformDir || platformList) {
                const ids = [...new Set(result.items.filter((it) => it.origin === 'platform' && it.has_audio).map((it) => it.payload.audio))];
                status.textContent = `Recherche de ${plural(ids.length, 'audio')} de la plateforme…`;
                for (const id of ids) {
                    const f = await platformAudio(id);
                    if (f) platformFiles.set(f.name, f);
                }
                if (platformFiles.size) result = await ask({ ...body, platform_names: [...platformFiles.keys()] });
            }
        } catch (err) {
            status.textContent = `Échec : ${err.message}`;
            result = null;
            return;
        }
        if (shadowed.length) result.warnings.unshift(...shadowed.map((s) => `Plusieurs versions : ${s}`));
        render(additions);
    });

    /** Une ligne : la case « dans le zip » ; pour un audio qui remplacerait
     *  celui de la plateforme, une seconde case « remplacer l'audio ». */
    function row(item, i, checked) {
        const kind = item.kind === 'word' ? 'Mot' : 'Expression';
        // Sans audio (ni nouvel enregistrement, ni audio actuel trouvé) : case désactivée.
        const blocked = !item.exportable;
        // « Remplacer » n'a de sens que si l'audio actuel est là pour partir à sa place.
        const replace = item.file && item.platform_file
            ? ` <label class="plat-replace"><input type="checkbox" data-replace="${i}"> remplacer son audio</label>` : '';
        const audio = blocked
            ? ` <span class="plat-noaudio">🔇 ${item.has_audio ? `audio « ${esc(item.payload.audio)} » absent du dossier de la plateforme`
                : 'aucun enregistrement à son nom'}</span>`
            : ` <small>🔊 ${esc(item.platform_file && !item.file ? item.platform_file
                : (files.get(item.file)?.webkitRelativePath || item.file))}${item.file && item.platform_file ? ` (actuel : ${esc(item.platform_file)})` : ''}</small>`;
        const changes = item.changes.map((c) => `<span class="plat-change">✎ ${esc(c)}</span>`).join('')
            + (item.duplicate ? `<span class="plat-change" style="color:#991b1b">⚠ ${esc(item.duplicate)} Non coché : à vérifier.</span>` : '');
        return `<div class="plat-item${blocked ? ' is-blocked' : ''}"><label><input type="checkbox" data-i="${i}"${checked && !blocked ? ' checked' : ''}${blocked ? ' disabled' : ''}>
            ${esc(item.label)}</label> <small>${kind}</small>${audio}${replace}${changes}</div>`;
    }

    function render(additions) {
        const groups = { corrections: [], audio: [], replace: [], added: [] };
        result.items.forEach((item, i) => {
            if (item.origin === 'addition') groups.added.push(row(item, i, !item.duplicate));
            else if (item.changes.length) groups.corrections.push(row(item, i, true));
            else if (item.has_audio) groups.replace.push(row(item, i, false));
            else groups.audio.push(row(item, i, true));
        });
        const section = (title, rows) => rows.length
            ? `<section class="plat-section"><h4>${title} (${rows.length})</h4>${rows.join('')}</section>` : '';
        const blocked = result.items.filter((it) => !it.exportable).length;
        list.innerHTML = [
            blocked ? `<p class="plat-hint" style="color:#991b1b">🔇 ${plural(blocked, 'élément')} sans audio, non cochable${blocked > 1 ? 's' : ''} :
                ajoutez l'enregistrement, ou le dossier des audios de la plateforme.</p>` : '',
            section('Corrections', groups.corrections),
            section('Ajouts validés (nouveaux éléments)', groups.added),
            section('Audios, éléments sans audio sur la plateforme', groups.audio),
            section('Audios, éléments qui ont déjà un audio : cocher pour le remplacer', groups.replace),
            result.unmatched.length ? `<details class="plat-section"><summary>Fichiers sans élément correspondant (${result.unmatched.length})</summary>
                <p class="plat-mono">${result.unmatched.map(esc).join('<br>')}</p></details>` : '',
            result.warnings.length ? `<details class="plat-section"><summary>Avertissements (${result.warnings.length})</summary>
                <ul>${result.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></details>` : '',
        ].join('') || '<p class="plat-hint">Rien à mettre dans le zip.</p>';
        update();
    }

    // « Remplacer son audio » coché : l'élément va dans le zip.
    list.addEventListener('change', (e) => {
        const i = e.target.dataset.replace;
        if (i !== undefined && e.target.checked) list.querySelector(`input[data-i="${i}"]`).checked = true;
        if (result) update();
    });

    /** [{ item, audio: bool (le nouvel enregistrement), current: nom de l'audio
     *  actuel de la plateforme à joindre }] cochés -- toujours avec un audio. */
    const chosen = () => [...list.querySelectorAll('input[data-i]:checked')].map((c) => {
        const item = result.items[Number(c.dataset.i)];
        const replace = list.querySelector(`input[data-replace="${c.dataset.i}"]`);
        // Le nouvel enregistrement, sauf si l'audio actuel est là et qu'on ne le remplace pas.
        const fresh = !!item.file && (!item.platform_file || !!replace?.checked);
        return { item, audio: fresh, current: !fresh ? item.platform_file : '' };
    }).filter((p) => p.audio || p.current);
    function update() {
        const picked = chosen();
        status.textContent = `${plural(picked.length, 'élément')} retenu${picked.length > 1 ? 's' : ''}, `
            + `chacun avec son audio.`;
        go.disabled = !picked.length;
    }

    go.addEventListener('click', async () => {
        const picked = chosen();
        if (!picked.length) return;
        go.disabled = true;
        status.textContent = 'Fabrication du zip…';
        const words = {}, expressions = {}, themes = {}, audio = new Set(), current = new Set();
        for (const { item, audio: withAudio, current: currentFile } of picked) {
            const payload = withAudio ? { ...item.payload, audio: item.file } : item.payload;
            (item.kind === 'word' ? words : expressions)[item.id] = payload;
            (payload.themes || []).forEach((t) => { if (result.themes[t]) themes[t] = result.themes[t]; });
            if (withAudio) audio.add(item.file);
            if (currentFile) current.add(currentFile);
        }
        // Une expression ajoutée dont un mot ajouté reste hors du zip (pas d'audio) : son maillage pointerait dans le vide.
        const added = new Set(result.items.filter((it) => it.origin === 'addition').map((it) => it.id));
        const missing = [];
        Object.entries(expressions).forEach(([id, p]) => Object.entries(p.components || {}).forEach(([target, wid]) => {
            if (added.has(wid) && !words[wid]) missing.push(`${id} : le mot ajouté « ${target} » n'est pas dans ce zip (pas d'audio ?)`);
        }));
        const sorted = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
        const json = (o) => new TextEncoder().encode(JSON.stringify(sorted(o), null, 2));
        const entries = [
            { name: 'wordCorpus.json', bytes: json(words) },
            { name: 'expressionCorpus.json', bytes: json(expressions) },
            { name: 'themeCorpus.json', bytes: json(themes) },
        ];
        try {
            for (const name of [...audio].sort()) entries.push({ name, bytes: new Uint8Array(await files.get(name).arrayBuffer()) });
            // L'audio actuel d'un élément de la plateforme, sous son nom (son champ « audio » ne change pas).
            for (const name of [...current].sort()) {
                if (!audio.has(name)) entries.push({ name, bytes: new Uint8Array(await platformFiles.get(name).arrayBuffer()) });
            }
        } catch (err) {
            status.textContent = `Lecture d'un fichier impossible : ${err.message}`;
            go.disabled = false;
            return;
        }
        const warnings = [...missing, ...result.warnings];
        if (warnings.length) entries.push({ name: 'warnings.txt', bytes: new TextEncoder().encode(warnings.join('\n') + '\n') });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(makeZip(entries));
        a.download = `pour-ereo-${new Date().toISOString().slice(0, 10)}.zip`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        status.textContent = `Zip prêt : ${plural(Object.keys(words).length, 'mot')}, `
            + `${plural(Object.keys(expressions).length, 'expression')}, ${plural(audio.size + current.size, 'audio')}`
            + `${missing.length ? ` — ⚠ ${plural(missing.length, 'expression')} sans un de ses mots ajoutés (voir warnings.txt)` : ''}.`;
        go.disabled = false;
    });
})();
