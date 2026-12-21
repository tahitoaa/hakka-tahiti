/* PlatformPackage.js — page « Plateforme » → « Préparer un zip pour e-reo ».

   Deux étapes, chacune avec sa liste à cocher (chargée à l'ouverture,
   rechargée à chaque dossier choisi) :
   1. les ajouts validés : les enregistrements en ligne (☁, « À enregistrer »,
      pris dans le stockage au moment du zip) et/ou un dossier de .wav
      id-plateforme.wav, pinyin.wav ou caractères.wav, sous-dossiers du plus récent au plus
      vieux (un fichier du dossier passe devant l'enregistrement en ligne) ;
   2. les corrections « À faire » : les audios de la plateforme, nommés
      d'après le champ « audio » de l'élément, ou d'après son identifiant.
   Les noms seuls partent au serveur (/api/plateforme/paquet), qui renvoie
   les éléments au format JSON de la plateforme.
   **Une correction ou un ajout sans audio ne peut pas être coché**. Un
   élément qui a déjà un audio part avec celui-ci (dossier de la
   plateforme, par son identifiant), jamais avec un enregistrement nommé par
   son pinyin. Le zip est fait ici (les audios ne quittent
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
    const status = $('status'), go = $('zip');
    const lists = { added: $('list-added'), corrections: $('list-corrections'), other: $('list-other') };
    // files : nom → File (nouveaux enregistrements, la version la plus récente par nom) ;
    // platformIndex : identifiant en minuscules → [{ path, get() → File }] (audios de la plateforme, noms seuls) ;
    // platformFiles : nom → File (les seuls audios de la plateforme ouverts : ceux qu'il faut).
    let files = new Map(), shadowed = [], platformIndex = null, platformFiles = new Map(), platformPaths = new Map();
    let result = null, loading = null;
    // Cases changées à la main (identifiant → coché ?), gardées quand la liste se recharge.
    const picks = new Map();

    opener.addEventListener('click', () => {
        dialog.showModal();
        if (!result && !loading) refresh();
    });
    $('stored').addEventListener('change', () => refresh());
    $('close').addEventListener('click', () => dialog.close());

    const dirOf = (path) => String(path || '').split('/').slice(0, -1).join('/');
    const AUDIO_EXT = ['.wav', '.mp3', '.m4a', '.ogg', '.webm', '.aac', '.flac'];
    /** Le nom d'un audio sans son extension, en minuscules ; '' si ce n'est pas
     *  un audio. Les exports d'e-reo nomment leurs audios par leur seul
     *  identifiant, **sans extension** (« 3d818b85-c125-… ») : gardés aussi. */
    const audioStem = (name) => {
        const dot = name.lastIndexOf('.');
        if (dot <= 0) return name.toLowerCase();
        return AUDIO_EXT.includes(name.slice(dot).toLowerCase()) ? name.slice(0, dot).toLowerCase() : '';
    };

    /* ---- 1. Enregistrements : les sous-dossiers du plus récent au plus vieux ----
       Le dossier choisi et tous ses sous-dossiers. Un sous-dossier est daté
       par son .wav le plus récent (date de modification : aucun fichier
       n'est lu) ; pour un nom présent dans plusieurs sous-dossiers, celui du
       plus récent est pris. */
    const folderInput = $('folder-input');
    $('folder').addEventListener('click', () => folderInput.click());
    folderInput.addEventListener('change', () => {
        const byDir = new Map();
        for (const f of folderInput.files) {
            if (!/\.wav$/i.test(f.name) || /\.wav\.wav$/i.test(f.name)) continue;
            const dir = dirOf(f.webkitRelativePath || f.name);
            if (!byDir.has(dir)) byDir.set(dir, { dir, time: 0, files: [] });
            const d = byDir.get(dir);
            d.files.push(f);
            d.time = Math.max(d.time, f.lastModified || 0);
        }
        folderInput.value = '';
        const dirs = [...byDir.values()].sort((a, b) => b.time - a.time || b.dir.localeCompare(a.dir));
        const byKey = new Map();
        shadowed = [];
        for (const d of dirs) {
            for (const f of d.files) {
                const key = f.name.toLowerCase();
                if (byKey.has(key)) shadowed.push(`${f.name} : ${dirOf(byKey.get(key).webkitRelativePath) || '(racine)'} pris, plutôt que ${d.dir || '(racine)'}`);
                else byKey.set(key, f);
            }
        }
        // Le serveur reçoit les noms tels qu'ils sont écrits.
        files = new Map([...byKey.values()].map((f) => [f.name, f]));
        $('folder-status').textContent = files.size
            ? `${plural(files.size, 'fichier')} .wav, ${plural(dirs.length, 'dossier')} (le plus récent : ${dirs[0].dir || 'racine'})`
              + (shadowed.length ? ` ; ${plural(shadowed.length, 'nom')} en plusieurs versions, la plus récente prise` : '')
            : 'aucun .wav dans ce dossier';
        refresh();
    });

    /* ---- 2. Audios de la plateforme : seuls les fichiers utiles sont ouverts ----
       Avec showDirectoryPicker (Chrome, Edge sur ordinateur), le dossier et
       ses sous-dossiers ne sont que listés (les noms) ; seuls les audios des
       corrections sont ouverts. Sinon (téléphone, autre navigateur), repli
       sur la sélection de dossier classique : aucun fichier lu avant le zip.
       Un audio présent dans plusieurs sous-dossiers : le plus récent. */
    function addToIndex(index, name, path, get) {
        const key = audioStem(name);
        if (!key) return;
        if (!index.has(key)) index.set(key, []);
        index.get(key).push({ path, get });
    }
    async function listDir(dir, path, index) {
        for await (const [name, handle] of dir.entries()) {
            const here = path ? `${path}/${name}` : name;
            if (handle.kind === 'directory') await listDir(handle, here, index);
            else addToIndex(index, name, here, () => handle.getFile());
        }
    }
    const pfolderInput = $('pfolder-input');
    const platformReady = (label) => {
        $('pfolder-status').textContent = platformIndex.size
            ? `${label} : ${plural(platformIndex.size, 'audio')}, seuls les utiles seront ouverts` : `${label} : aucun audio`;
        refresh();
    };
    $('pfolder').addEventListener('click', async () => {
        if (!window.showDirectoryPicker) { pfolderInput.click(); return; }
        let dir;
        try {
            dir = await window.showDirectoryPicker({ id: 'ereo-audios', mode: 'read' });
        } catch (err) {
            if (err.name !== 'AbortError') $('pfolder-status').textContent = `Dossier inaccessible : ${err.message}`;
            return;
        }
        $('pfolder-status').textContent = `dossier « ${dir.name} » : liste des noms…`;
        const index = new Map();
        try { await listDir(dir, dir.name, index); } catch (err) {
            $('pfolder-status').textContent = `Lecture du dossier impossible : ${err.message}`;
            return;
        }
        platformIndex = index;
        platformReady(`« ${dir.name} »`);
    });
    pfolderInput.addEventListener('change', () => {
        const index = new Map();
        for (const f of pfolderInput.files) addToIndex(index, f.name, f.webkitRelativePath || f.name, async () => f);
        pfolderInput.value = '';
        platformIndex = index;
        platformReady('dossier');
    });

    /** L'audio de la plateforme d'identifiant `id` : { file, path }, ou null.
     *  Plusieurs sous-dossiers l'ont : le plus récent (seuls ceux-là ouverts). */
    async function platformAudio(id) {
        const found = platformIndex?.get(String(id || '').trim().toLowerCase());
        if (!found) return null;
        let best = null;
        for (const c of found) {
            const file = await c.get();
            if (!best || (file.lastModified || 0) > (best.file.lastModified || 0)) best = { file, path: c.path };
        }
        return best;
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

    /** Les ajouts et corrections, avec les audios des deux dossiers. */
    function refresh() {
        loading = (async () => {
            go.disabled = true;
            status.textContent = 'Recherche des éléments…';
            const body = { additions: true, corrections: true, names: [...files.keys()], stored: $('stored').checked };
            try {
                let r = await ask(body);
                // Puis les seuls audios de la plateforme qu'il faut : ceux des éléments retenus.
                platformFiles = new Map();
                platformPaths = new Map();
                if (platformIndex?.size) {
                    // (Et l'audio de l'homophone d'un mot qui le reprend.)
                    const ids = [...new Set([
                        ...r.items.filter((it) => it.origin === 'platform' && it.has_audio).map((it) => it.payload.audio),
                        // (Ou un audio nommé par l'identifiant de l'élément.)
                        ...r.items.filter((it) => it.origin === 'platform' && it.has_audio).map((it) => it.id),
                        ...r.items.filter((it) => it.homophone && !it.file).map((it) => it.homophone.audio)])];
                    status.textContent = `Recherche de ${plural(ids.length, 'audio')} de la plateforme…`;
                    for (const id of ids) {
                        const found = await platformAudio(id);
                        if (found) { platformFiles.set(found.file.name, found.file); platformPaths.set(found.file.name, found.path); }
                    }
                    if (platformFiles.size) r = await ask({ ...body, platform_names: [...platformFiles.keys()] });
                }
                if (shadowed.length) r.warnings.unshift(...shadowed.map((s) => `Plusieurs versions : ${s}`));
                $('stored-status').textContent = $('stored').checked
                    ? `${plural(r.stored || 0, 'enregistrement')} en ligne, ${r.stored_used || 0} pour ces éléments` : 'non utilisés';
                result = r;
                render();
            } catch (err) {
                status.textContent = `Échec : ${err.message}`;
                result = null;
            } finally {
                loading = null;
            }
        })();
    }

    /** Une ligne : la case « dans le zip » et l'audio qui part avec l'élément :
     *  pour un élément qui a déjà un audio, celui de la plateforme (par son
     *  identifiant) ; sinon le nouvel enregistrement. */
    function row(item, i, byDefault) {
        const kind = item.kind === 'word' ? 'Mot' : 'Expression';
        // Sans audio (ni nouvel enregistrement, ni audio actuel trouvé) : case désactivée.
        const blocked = !item.exportable;
        const checked = !blocked && (picks.has(item.id) ? picks.get(item.id) : byDefault);
        // Un mot qui reprend l'audio de son homophone (rien à enregistrer) : signalé.
        const homophone = item.homophone && !item.file && !item.has_audio;
        const audio = blocked
            ? ` <span class="plat-noaudio">🔇 ${item.has_audio ? `audio « ${esc(item.payload.audio)} » introuvable dans le dossier de la plateforme`
                : homophone ? `audio de l’homophone ${esc(item.homophone.label)} (« ${esc(item.homophone.audio)} ») introuvable dans le dossier de la plateforme`
                : 'aucun enregistrement à son nom'}</span>`
            : homophone
                ? ` <span class="plat-change" style="color:#5b21b6">♫ audio repris de l’homophone ${esc(item.homophone.label)}</span>
                    <small>🔊 ${esc(platformPaths.get(item.platform_file) || item.platform_file)}</small>`
                : item.stored && !item.has_audio
                    ? ` <small>☁ ${esc(item.file)} · en ligne${item.stored.by ? `, version de ${esc(item.stored.by)}` : ''}${
                        item.stored.seconds ? ` · ${item.stored.seconds.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} s` : ''}</small>`
                : ` <small>🔊 ${esc(item.has_audio ? (platformPaths.get(item.platform_file) || item.platform_file)
                    : (files.get(item.file)?.webkitRelativePath || item.file))}</small>`;
        const when = item.exported ? new Date(item.exported.at).toLocaleDateString('fr-FR') : '';
        const changes = (item.exported ? `<span class="plat-change" style="color:${item.exported.same ? '#5b21b6' : '#9a3412'}">📦 ${item.exported.same
                ? `déjà exporté le ${when}${item.exported.by ? ` par ${esc(item.exported.by)}` : ''} : en attente de l’import d’e-reo`
                : item.exported.lost ? `exporté le ${when}, mais absent de l’import d’e-reo qui a suivi : à renvoyer`
                : `exporté le ${when}, modifié depuis : à renvoyer`}</span>` : '')
            + item.changes.map((c) => `<span class="plat-change">✎ ${esc(c)}</span>`).join('')
            + (item.duplicate ? `<span class="plat-change" style="color:#991b1b">⚠ ${esc(item.duplicate)}</span>` : '')
            + dupMatches(item);
        return `<div class="plat-item${blocked ? ' is-blocked' : ''}"><label><input type="checkbox" data-i="${i}"${checked ? ' checked' : ''}${blocked ? ' disabled' : ''}>
            ${esc(item.label)}</label> <small>${kind}</small>${audio}${changes}</div>`;
    }

    /* Doublons possibles d'un ajout (addition_duplicates.report) : avec quoi, et pourquoi. */
    const DUP_LABELS = {
        exact: 'doublon exact', translation: 'même mot, autre traduction', reading: 'mêmes caractères, autre lecture',
        spelling: 'même mot, autre graphie', synonym: 'synonyme hakka', homophone: 'homophone', sense_en: 'sens proche (anglais)',
    };
    const DUP_WHERE = { word: 'mot du lexique', expression: 'expression du lexique', addition: 'autre ajout' };
    const STATUS = { draft: 'brouillon', review: 'à valider', validated: 'validé' };
    function dupMatches(item) {
        if (!item.dup) return '';
        const color = item.dup.level === 'exact' ? '#991b1b' : item.dup.level === 'strong' ? '#9a3412' : '#854d0e';
        return item.dup.matches.map((m) => `<span class="plat-change" style="color:${color}">≈ ${esc(DUP_LABELS[m.relation] || m.relation)} :
            ${esc(DUP_WHERE[m.type] || m.type)}${m.type === 'addition' && STATUS[m.status] ? ` (${STATUS[m.status]})` : ''}
            « ${esc(m.hanzi)} ${esc(m.pinyin)} » — ${esc(m.french)}
            ${typeof VariantPanel !== 'undefined' ? VariantPanel.button(item.id, m.platform_id, `${item.label} ↔ ${m.hanzi} ${m.pinyin}`) : ''}</span>`).join('')
            + (item.dup.count > item.dup.matches.length ? `<span class="plat-change">… et ${item.dup.count - item.dup.matches.length} autre(s)</span>` : '');
    }

    // ≈ Variante : la paire n'est plus un doublon, la liste est relue.
    document.addEventListener('variants-change', () => { if (result) refresh(); });

    /** Une étape : le compte, tout cocher / décocher, puis les lignes. */
    function step(rows, items, empty, need) {
        if (!rows.length) return `<p class="plat-hint">${empty}</p>`;
        const ok = items.filter((it) => it.exportable).length;
        const blocked = items.length - ok;
        return `<div class="plat-step-block"><p class="plat-step-tools">${plural(items.length, 'élément')}, ${ok} avec audio
            ${blocked ? `<span class="plat-noaudio">· 🔇 ${blocked} sans audio : ${need}</span>` : ''}
            ${ok ? ' · <button type="button" data-all="1">tout cocher</button> · <button type="button" data-all="0">tout décocher</button>' : ''}</p>
            <div class="plat-step-list">${rows.join('')}</div></div>`;
    }

    function render() {
        const added = [], addedItems = [], fixes = [], fixItems = [], audio = [], audioItems = [], sent = [], sentItems = [];
        const dupRows = { identified: [], probable: [] }, dupItems = { identified: [], probable: [] };
        result.items.forEach((item, i) => {
            // Déjà dans un zip, à l'identique : à part, non coché (à renvoyer seulement si l'import a échoué).
            if (item.exported?.same) { sent.push(row(item, i, false)); sentItems.push(item); }
            // Un ajout : sans ambiguïté (coché), ou doublon identifié / probable (non coché, à part).
            else if (item.origin === 'addition' && dupRows[item.dup_group]) {
                dupRows[item.dup_group].push(row(item, i, false)); dupItems[item.dup_group].push(item);
            }
            else if (item.origin === 'addition') { added.push(row(item, i, !item.duplicate)); addedItems.push(item); }
            else if (item.changes.length) { fixes.push(row(item, i, true)); fixItems.push(item); }
            else { audio.push(row(item, i, true)); audioItems.push(item); }
        });
        const need = files.size ? 'pas d’enregistrement à leur nom, ni en ligne ni dans ce dossier' : 'pas d’enregistrement en ligne à leur nom (ou choisissez un dossier)';
        const none = !added.length && !dupRows.identified.length && !dupRows.probable.length;
        lists.added.innerHTML = `<h5 class="plat-group plat-group-clear">✓ Nouveaux ajouts sans ambiguïté (${added.length})</h5>`
            + step(added, addedItems, none ? 'Aucun ajout validé en attente.' : 'Aucun : tous les ajouts en attente ressemblent à une entrée existante (ci-dessous).', need)
            + (dupRows.identified.length ? `<h5 class="plat-group plat-group-identified">⚠ Doublons identifiés (${dupRows.identified.length}) : non cochés</h5>
                <p class="plat-hint">Mêmes caractères et même pinyin qu’un élément déjà sur e-reo, ou qu’un autre ajout de cet envoi.
                Pour corriger un élément existant, faites plutôt une remarque sur cet élément (corrections « À faire ») : un nouvel ajout créerait un doublon.
                À cocher seulement pour un homonyme (même hakka, autre sens).</p>
                ${step(dupRows.identified, dupItems.identified, '', need)}` : '')
            + (dupRows.probable.length ? `<h5 class="plat-group plat-group-probable">≈ Doublons probables (${dupRows.probable.length}) : non cochés</h5>
                <p class="plat-hint">Proches d’une entrée existante : autre lecture ou autre ton des mêmes caractères, autre traduction,
                autre graphie, même sens… Souvent une petite correction d’une entrée qui existe déjà : à faire par une remarque sur
                cette entrée. À cocher si c’est bien un élément nouveau.</p>
                ${step(dupRows.probable, dupItems.probable, '', need)}` : '')
            + (audio.length ? `<details class="plat-section"><summary>Éléments de la plateforme sans audio : un enregistrement (en ligne ou dans le dossier), ou l’audio d’un homophone (${audio.length})</summary>
                ${step(audio, audioItems, '', '')}</details>` : '');
        lists.corrections.innerHTML = step(fixes, fixItems, 'Aucune correction « À faire ».',
            platformIndex ? 'audio introuvable dans ce dossier' : 'choisissez le dossier des audios de la plateforme');
        lists.other.innerHTML = [
            sent.length ? `<details class="plat-section"><summary>📦 Déjà exportés, en attente de l’import d’e-reo : non cochés (${sent.length})</summary>
                <p class="plat-hint">À recocher seulement si e-reo ne les a pas reçus.</p>${step(sent, sentItems, '', '')}</details>` : '',
            result.unmatched.length && files.size ? `<details class="plat-section"><summary>Enregistrements sans élément correspondant (${result.unmatched.length})</summary>
                <p class="plat-mono">${result.unmatched.map(esc).join('<br>')}</p></details>` : '',
            result.warnings.length ? `<details class="plat-section"><summary>Avertissements (${result.warnings.length})</summary>
                <ul>${result.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></details>` : '',
        ].join('');
        update();
    }

    // Une case changée à la main est retenue ; « tout cocher / décocher » d'une étape.
    dialog.addEventListener('change', (e) => {
        const i = e.target.dataset?.i;
        if (i !== undefined && result) { picks.set(result.items[Number(i)].id, e.target.checked); update(); }
    });
    dialog.addEventListener('click', (e) => {
        const b = e.target.closest('[data-all]');
        if (!b || !result) return;
        const box = b.closest('.plat-step-block');
        box.querySelectorAll(':scope > .plat-step-list input[data-i]:not(:disabled)').forEach((c) => {
            c.checked = b.dataset.all === '1';
            picks.set(result.items[Number(c.dataset.i)].id, c.checked);
        });
        update();
    });

    /** [{ item, audio: bool (le nouvel enregistrement), current: nom de l'audio
     *  actuel de la plateforme à joindre }] cochés -- toujours avec un audio.
     *  Un élément qui a déjà un audio part avec celui-ci, jamais avec un
     *  enregistrement nommé par son pinyin. */
    const chosen = () => (result ? [...dialog.querySelectorAll('input[data-i]:checked')] : []).map((c) => {
        const item = result.items[Number(c.dataset.i)];
        if (item.has_audio) return { item, audio: false, current: item.platform_file || '' };
        // Sans enregistrement : l'audio de son homophone, s'il y en a un.
        return { item, audio: !!item.file, current: item.file ? '' : (item.homophone && item.platform_file) || '' };
    }).filter((p) => p.audio || p.current);
    function update() {
        const picked = chosen();
        const n = (origin) => picked.filter((p) => (origin === 'addition') === (p.item.origin === 'addition')).length;
        status.textContent = `${plural(picked.length, 'élément')} retenu${picked.length > 1 ? 's' : ''} `
            + `(${n('addition')} ajout${n('addition') > 1 ? 's' : ''}, ${n('platform')} de la plateforme), chacun avec son audio.`;
        go.disabled = !picked.length;
    }

    go.addEventListener('click', async () => {
        const picked = chosen();
        if (!picked.length) return;
        go.disabled = true;
        status.textContent = 'Fabrication du zip…';
        const words = {}, expressions = {}, themes = {}, audio = new Set(), current = new Set();
        for (const { item, audio: withAudio, current: currentFile } of picked) {
            // Un nouvel audio : son champ « audio » est le nom de son fichier (e-reo crée son identifiant),
            // y compris l'audio d'un homophone repris.
            const payload = withAudio ? { ...item.payload, audio: item.file }
                : !item.has_audio && currentFile ? { ...item.payload, audio: currentFile } : item.payload;
            (item.kind === 'word' ? words : expressions)[item.id] = payload;
            (payload.themes || []).forEach((t) => { if (result.themes[t]) themes[t] = result.themes[t]; });
            if (withAudio) audio.add(item.file);
            if (currentFile) current.add(currentFile);
        }
        // Une expression ajoutée dont un mot ajouté reste hors du zip (pas d'audio) : son maillage pointerait dans le vide.
        // (Un mot déjà exporté dans un zip précédent n'y manque pas.)
        const added = new Set(result.items.filter((it) => it.origin === 'addition' && !it.exported?.same).map((it) => it.id));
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
            // Les enregistrements en ligne : leurs adresses signées, par lots, puis chaque fichier.
            const online = new Map(picked.filter((p) => p.audio && p.item.stored && !files.has(p.item.file)).map((p) => [p.item.file, p.item.stored.key]));
            const urls = {};
            const keys = [...new Set(online.values())];
            for (let k = 0; k < keys.length; k += 100) {
                status.textContent = `Adresses des enregistrements en ligne… ${Math.min(k + 100, keys.length)} / ${keys.length}`;
                const r = await fetch('/api/a-enregistrer/audio/ecouter', {
                    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrf() },
                    body: JSON.stringify({ items: keys.slice(k, k + 100) }),
                });
                const data = await r.json();
                if (!r.ok) throw new Error(data.error || r.status);
                Object.assign(urls, data.urls);
            }
            let n = 0;
            for (const name of [...audio].sort()) {
                if (files.has(name)) { entries.push({ name, bytes: new Uint8Array(await files.get(name).arrayBuffer()) }); continue; }
                const url = urls[online.get(name)];
                if (!url) throw new Error(`${name} : introuvable dans le stockage`);
                status.textContent = `Téléchargement des enregistrements en ligne… ${++n} / ${online.size}`;
                const res = await fetch(url);
                if (!res.ok) throw new Error(`${name} : ${res.status}`);
                entries.push({ name, bytes: new Uint8Array(await res.arrayBuffer()) });
            }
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
        // Notés exportés : le prochain zip les laisse de côté tant qu'ils ne changent pas.
        let noted = '';
        try {
            const r = await fetch('/api/plateforme/paquet/exporte', {
                method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrf() },
                body: JSON.stringify({ items: picked.map(({ item }) => ({ id: item.id, kind: item.kind, origin: item.origin, signature: item.signature })) }),
            });
            if (!r.ok) throw new Error(r.status);
            const now = new Date().toISOString();
            picked.forEach(({ item }) => { item.exported = { at: now, by: '', same: true, lost: false }; picks.delete(item.id); });
            render();
        } catch (err) {
            noted = ' — ⚠ non notés comme exportés (ils seront proposés au prochain zip)';
        }
        status.textContent = `Zip prêt : ${plural(Object.keys(words).length, 'mot')}, `
            + `${plural(Object.keys(expressions).length, 'expression')}, ${plural(audio.size + current.size, 'audio')}`
            + `${missing.length ? ` — ⚠ ${plural(missing.length, 'expression')} sans un de ses mots ajoutés (voir warnings.txt)` : ''}${noted}.`;
        go.disabled = false;
    });
})();
