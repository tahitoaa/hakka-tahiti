"""Page « Plateforme » → « Préparer un zip pour e-reo » : au format JSON de
la plateforme (wordCorpus.json / expressionCorpus.json / themeCorpus.json),
au choix et ensemble :
- les ajouts validés pas encore sur la plateforme (origin « addition ») :
  JSON fabriqué ici, avec l'identifiant prévu de l'ajout ;
- les corrections « À faire » (ReviewComment, statut todo) : le JSON de
  l'élément tel que le dernier instantané le donne, la valeur proposée à la
  place de l'ancienne (même identifiant : e-reo met l'élément à jour) ;
- les audios, de deux dossiers locaux :
  - les nouveaux enregistrements : des .wav nommés d'après le pinyin ou les
    caractères (« on1lok6.wav », « 我爱屋家.wav », voir audio_names),
    rattachés à leur élément ;
  - les audios de la plateforme : nommés d'après le champ « audio » de
    l'élément (l'identifiant d'audio d'e-reo, « f47ec58a-….wav »).

**Toujours avec son audio** : une correction ou un ajout n'est exportable
(« exportable ») que s'il a un audio dans le zip -- un nouvel enregistrement
(« file »), ou, pour un élément de la plateforme, son audio actuel trouvé
dans le dossier de la plateforme (« platform_file »). Les autres restent
dans la liste, non cochables, pour dire ce qui manque.

**Homophones** : un mot sans audio ni enregistrement qui se lit comme un mot
de la plateforme qui a un audio (même pinyin, ton compris : chon1 / chon1)
reprend l'audio de ce mot (« homophone », trouvé dans le dossier de la
plateforme) : il n'est pas à enregistrer (page « À enregistrer », section
« Couverts par un homophone »). Chacun est signalé dans les avertissements
(et donc dans warnings.txt du zip).

**Les enregistrements en ligne** (page « À enregistrer », studio, découpe des
prises : RecordedItem et sa version retenue, sinon la plus récente) comptent
comme un dossier d'enregistrements déjà choisi : chacun porte le nom de
fichier attendu. Un .wav du dossier local du même nom passe devant. Un
élément ainsi exporté porte « stored » : {key: "word|on1lok6.wav", by,
seconds}, et le navigateur va chercher son fichier dans le stockage
(/api/a-enregistrer/audio/ecouter).

Seuls les noms des .wav voyagent : le navigateur garde les fichiers et
fabrique lui-même le zip (les requêtes vers Vercel sont limitées en taille).

POST /api/plateforme/paquet  {"additions": bool, "corrections": bool, "names": ["on1lok6.wav", ...],
                              "platform_names": ["f47ec58a-….wav", ...], "stored": bool (vrai par défaut)}
→ {"items": [{id, kind, origin, label, payload, file, platform_file, has_audio, exportable, changes,
               homophone: {id, label, audio} (s'il y a lieu)}],
   "themes": {id: payload}, "unmatched": [noms], "warnings": [...]}

Le champ « audio » d'un nouvel enregistrement est rempli par le navigateur
avec le nom du fichier : la plateforme crée son propre identifiant d'audio à
l'import. Un audio de la plateforme garde son champ « audio » (inchangé) et
son fichier part dans le zip sous son nom."""
import hashlib
import json
import re

from django.http import JsonResponse
from django.views.decorators.http import require_POST

from .audio_names import HAN_RE, audio_key, homophone_label, homophones_with_audio, platform_hanzi, safe_stem
from .models import ExportedItem, LexiconAddition, RecordedItem
from .permissions import owner_required

AUDIO_EXTENSIONS = (".wav", ".mp3", ".m4a", ".ogg", ".webm", ".aac", ".flac")
TO_SUPERSCRIPT = str.maketrans("12345678", "¹²³⁴⁵⁶⁷⁸")
SYLLABLE_RE = re.compile(r"[a-zA-Züāáǎàēéěèīíǐìōóǒòūúǔù'’]+[0-8¹²³⁴⁵⁶⁷⁸_]?")


def _key(name):
    """Clé de comparaison d'un nom de fichier (ou d'un pinyin, de
    caractères) : sans extension, sans signe, en minuscules."""
    name = str(name or "")
    if name.lower().endswith(".wav"):
        name = name[:-4]
    return safe_stem(name).lower()


def _audio_stem(name):
    """« F47EC58A-….wav » → « f47ec58a-… » : le nom d'un audio de la
    plateforme sans son extension, en minuscules."""
    name = str(name or "").strip()
    dot = name.rfind(".")
    if dot > 0 and name[dot:].lower() in AUDIO_EXTENSIONS:
        name = name[:dot]
    return name.lower()


def _theme_ids(names, theme_id_by_name):
    out = []
    for name in (names or "").split(","):
        theme_id = theme_id_by_name.get(name.strip().lower())
        if theme_id and theme_id not in out:
            out.append(theme_id)
    return out


def _expression_tokens(addition, syllables):
    """[(hanzi, pinyin)] par mot du maillage d'une expression ajoutée
    (« 若 爸爸 在 屋家 么 ») : les syllabes de son pinyin réparties sur les
    caractères, quand leur nombre correspond ; sinon None."""
    tokens = [t.split(":", 1)[0] for t in (addition.hanzi or "").split()]
    if sum(len(HAN_RE.findall(t)) for t in tokens) != len(syllables):
        return None
    out, i = [], 0
    for token in tokens:
        n = len(HAN_RE.findall(token))
        out.append((token, "".join(syllables[i:i + n]) if n else token))
        i += n
    return out


def _addition_payloads(additions, platform_words, theme_id_by_name, warnings):
    """{platform_id: (kind, payload, label)} pour des ajouts validés, au
    format de la plateforme."""
    from .punctuation import chinese_line, french_line
    from .text_to_words import REVERSE_PUNCT_MAP
    from .views import split_target

    words_by_hanzi = {}
    for platform_id, payload in platform_words.items():
        target = (payload.get("translations") or {}).get("target", "")
        hanzi = split_target(target)[1]
        if hanzi:
            words_by_hanzi.setdefault(hanzi, (platform_id, target))
    for a in additions:
        if a.kind == LexiconAddition.KIND_WORD:
            hanzi = "".join(a.hanzi.split())
            pinyin = "".join(s.translate(TO_SUPERSCRIPT) for s in SYLLABLE_RE.findall(a.pinyin or ""))
            words_by_hanzi.setdefault(hanzi, (a.platform_id, f"{pinyin} {hanzi}".strip()))

    out = {}
    in_expression = {}
    for a in additions:
        translations = {"primary": a.french or "", "secondary": a.english or ""}
        syllables = [s.translate(TO_SUPERSCRIPT) for s in SYLLABLE_RE.findall(a.pinyin or "")]
        if a.kind == LexiconAddition.KIND_WORD:
            hanzi = "".join(a.hanzi.split())
            translations["target"] = f"{''.join(syllables)} {hanzi}".strip()
            out[a.platform_id] = ("word", {
                "audio": "", "gloss_code": [], "image": "", "in_expression": [], "level": 0,
                "part_of_speech": "n", "themes": _theme_ids(a.themes, theme_id_by_name),
                "translations": translations, "variants": {},
            }, translations["target"])
            continue
        tokens = _expression_tokens(a, syllables)
        # Sans les indices de sens du maillage (« 屋家:maison ») : ni sur e-reo, ni dans le nom du .wav.
        hanzi_all = chinese_line("".join(platform_hanzi(a.hanzi).split()))
        if tokens is None:
            warnings.append(f"« {a.hanzi} » : le pinyin ne correspond pas aux caractères, pinyin repris tel quel.")
            pinyin = " ".join(syllables)
            tokens = []
        else:
            # Typographie française dans le pinyin (« wuk⁵ka¹, ngi² ho³ ? »), chinoise dans les caractères.
            pinyin = french_line(" ".join(p for _h, p in tokens).translate(REVERSE_PUNCT_MAP))
        components = {}
        for token, _p in tokens:
            if not HAN_RE.search(token):
                continue
            found = words_by_hanzi.get(token)
            if found:
                components[found[1]] = found[0]
                in_expression.setdefault(found[0], []).append(a.platform_id)
            else:
                warnings.append(f"« {a.hanzi} » : le mot « {token} » n'est ni sur la plateforme ni dans les ajouts validés.")
        translations["target"] = f"{pinyin} {hanzi_all}".strip()
        out[a.platform_id] = ("expression", {
            "audio": "", "components": dict(sorted(components.items())), "level": 0,
            "themes": _theme_ids(a.themes, theme_id_by_name), "translations": translations,
        }, translations["target"])
    for word_id, expr_ids in in_expression.items():
        if word_id in out and out[word_id][0] == "word":
            out[word_id][1]["in_expression"] = sorted(set(expr_ids))
    return out


def _corrections(platform_words, platform_expressions, warnings):
    """{platform_id: (kind, payload corrigé, [changements])} des corrections
    « À faire » sur les éléments du lexique."""
    from .models import Expression, ReviewComment, Word
    from .platform_corrections import PLATFORM_FIELDS

    remarks = list(ReviewComment.objects.filter(
        target_type__in=[ReviewComment.TARGET_WORD, ReviewComment.TARGET_EXPRESSION],
        status=ReviewComment.STATUS_TODO).order_by("created_at"))
    ids = {"word": dict(Word.objects.filter(id__in=[r.target_id for r in remarks if r.target_type == "word"])
                        .values_list("id", "platform_id")),
           "expression": dict(Expression.objects.filter(id__in=[r.target_id for r in remarks if r.target_type == "expression"])
                              .values_list("id", "platform_id"))}
    out = {}
    for r in remarks:
        if not (r.field and r.proposed_value):
            warnings.append(f"« {r.target_label} » : remarque sans valeur proposée, à faire à la main ({r.text[:80]}).")
            continue
        if r.field not in PLATFORM_FIELDS:
            warnings.append(f"« {r.target_label} » : le champ « {r.field} » ne se corrige pas par le zip, à faire à la main.")
            continue
        pid = ids[r.target_type].get(r.target_id)
        corpus = platform_words if r.target_type == "word" else platform_expressions
        if not pid or pid not in corpus:
            warnings.append(f"« {r.target_label} » : absent du dernier instantané de la plateforme, correction laissée de côté.")
            continue
        kind, payload, changes = out.get(pid) or (r.target_type, json.loads(json.dumps(corpus[pid])), [])
        field, label = PLATFORM_FIELDS[r.field]
        translations = payload.setdefault("translations", {})
        changes.append(f"{label} : « {translations.get(field, '')} » → « {r.proposed_value} »")
        translations[field] = r.proposed_value
        out[pid] = (kind, payload, changes)
    return out


def _content_key(kind, hanzi, pinyin):
    """Mêmes caractères et même pinyin, sans signe ni espace (comme
    relink_additions)."""
    return kind, safe_stem(platform_hanzi(hanzi)), safe_stem(pinyin).lower()


def _flag_duplicates(pending, platform_words, platform_expressions, warnings):
    """Avertit des ajouts qui créeraient un doublon sur e-reo : même contenu
    qu'un élément déjà sur la plateforme (sous un autre identifiant), ou
    qu'un autre ajout du même envoi. Ils restent proposés, non cochés : un
    homonyme (même hakka, autre sens) est légitime, c'est à vérifier.
    Renvoie {platform_id de l'ajout: message}."""
    from .views import split_target

    on_platform = {}
    for kind, corpus in (("word", platform_words), ("expression", platform_expressions)):
        for item_id, payload in corpus.items():
            pinyin, hanzi = split_target((payload.get("translations") or {}).get("target", ""))
            on_platform.setdefault(_content_key(kind, hanzi, pinyin), []).append(
                f"{item_id} « {(payload.get('translations') or {}).get('primary', '')} »")
    from .variants import groups

    variant_of = groups()
    seen, flagged = {}, {}
    for a in pending:
        key = _content_key(a.kind, a.hanzi, a.pinyin)
        if not key[1]:
            continue
        mine = variant_of.get(a.platform_id, set())
        if key in on_platform and not all(i.split(" ", 1)[0] in mine for i in on_platform[key]):
            flagged[a.platform_id] = (f"« {a.hanzi} {a.pinyin} » ({a.french}) : déjà sur la plateforme "
                                      f"({', '.join(on_platform[key])}) -- doublon si c'est le même sens.")
        elif key in seen:
            flagged[a.platform_id] = f"« {a.hanzi} {a.pinyin} » : doublon avec un autre ajout de cet envoi ({seen[key].french})."
        if a.platform_id in flagged:
            warnings.append(flagged[a.platform_id])
        seen.setdefault(key, a)
    return flagged


def dup_group(flagged, dup):
    """La section d'un ajout dans le zip : « identified » (même contenu qu'un
    élément de la plateforme ou qu'un autre ajout : _flag_duplicates, ou un
    doublon exact d'addition_duplicates), « probable » (un autre doublon
    possible : même hakka autre lecture ou traduction, même pinyin, même
    sens…), sinon « clear » : sans ambiguïté."""
    if flagged or (dup and dup["level"] == "exact"):
        return "identified"
    return "probable" if dup else "clear"


def stored_recordings():
    """Les enregistrements en ligne : nom de fichier → {key, by, seconds}
    (la version retenue, sinon la plus récente)."""
    out = {}
    for r in RecordedItem.objects.filter(audios__isnull=False).distinct().prefetch_related("audios__user"):
        kept = r.retained()
        # Enregistré seul et pas encore écouté / accepté (« 🎧 Prises ») : il attend.
        if kept and r.filename not in out and not r.to_check():
            user = kept.user
            out[r.filename] = {"key": f"{r.kind}|{r.filename}", "seconds": kept.seconds,
                               "by": (user.get_full_name() or user.username) if user else ""}
    return out


def build(names=(), additions=False, corrections=False, platform_names=(), stored=False):
    from . import expression_mesh
    from .views import split_target

    platform_words, platform_expressions = expression_mesh.reference_corpora()
    theme_payloads = expression_mesh.reference_theme_payloads()
    theme_id_by_name = expression_mesh.reference_theme_map()

    files_by_key = {}
    for name in names:
        files_by_key.setdefault(_key(name), name)
    # Puis les enregistrements en ligne (un fichier local du même nom passe devant).
    online = stored_recordings() if stored else {}
    local_keys = set(files_by_key)
    for name in online:
        files_by_key.setdefault(_key(name), name)
    platform_files = {}
    for name in platform_names:
        platform_files.setdefault(_audio_stem(name), name)
    warnings = []
    items = {}
    matched = set()

    def item(item_id, kind, origin, payload, label):
        if item_id not in items:
            items[item_id] = {"id": item_id, "kind": kind, "origin": origin, "label": label, "payload": payload,
                              "file": "", "platform_file": "", "has_audio": bool(payload.get("audio")),
                              "changes": []}
        return items[item_id]

    if corrections:
        for pid, (kind, payload, changes) in _corrections(platform_words, platform_expressions, warnings).items():
            target = (payload.get("translations") or {}).get("target", "")
            item(pid, kind, "platform", payload, f"{target} — {payload['translations'].get('primary', '')}")["changes"] = changes

    if files_by_key:
        for kind, corpus in (("word", platform_words), ("expression", platform_expressions)):
            for item_id, payload in corpus.items():
                # Un élément qui a déjà un audio ne prend que celui-ci (dossier
                # de la plateforme, par son identifiant) : jamais un
                # enregistrement nommé par son pinyin.
                if payload.get("audio"):
                    continue
                target = (payload.get("translations") or {}).get("target", "")
                pinyin, hanzi = split_target(target)
                # Nommé par son identifiant plateforme, sinon par son pinyin / ses caractères.
                name = files_by_key.get(_key(item_id)) or files_by_key.get(_key(pinyin if kind == "word" else hanzi))
                if name:
                    matched.add(name)
                    item(item_id, kind, "platform", payload,
                         f"{target} — {(payload.get('translations') or {}).get('primary', '')}")["file"] = name

    if additions or files_by_key:
        pending = [a for a in LexiconAddition.objects.filter(status=LexiconAddition.STATUS_VALIDATED)
                   if a.platform_id not in platform_words and a.platform_id not in platform_expressions]
        by_id = {a.platform_id: a for a in pending}
        flagged = _flag_duplicates(pending, platform_words, platform_expressions, warnings)
        from .addition_duplicates import report

        dups = report() if pending else {}
        for item_id, (kind, payload, target) in _addition_payloads(pending, platform_words, theme_id_by_name, warnings).items():
            a = by_id[item_id]
            # Un mot d'après son pinyin, sinon ses caractères ; une expression
            # d'après ses caractères, sinon son pinyin.
            # (D'abord un fichier nommé par son identifiant plateforme.)
            keys = (item_id,) + ((a.pinyin, a.hanzi) if kind == "word" else (platform_hanzi(a.hanzi), a.pinyin))
            name = next((files_by_key[k] for k in map(_key, keys) if k and k in files_by_key), None)
            if name:
                matched.add(name)
            if name or additions:
                row = item(item_id, kind, "addition", payload, f"{target} — {a.french}")
                row["file"] = name or ""
                row["duplicate"] = flagged.get(item_id, "")
                row["dup"] = dups.get(a.id)
                row["dup_group"] = dup_group(row["duplicate"], row["dup"])

    # Un mot sans audio ni enregistrement qui se lit comme un mot de la
    # plateforme qui a un audio : il reprend celui-ci (rien à enregistrer).
    homophones = homophones_with_audio(platform_words) if (additions or files_by_key) else {}
    if homophones:
        for item_id, payload in platform_words.items():
            if payload.get("audio") or item_id in items:
                continue
            target = (payload.get("translations") or {}).get("target", "")
            if audio_key(split_target(target)[0]) in homophones:
                item(item_id, "word", "platform", payload, f"{target} — {(payload.get('translations') or {}).get('primary', '')}")
        for it in items.values():
            if it["kind"] != "word" or it["file"] or it["has_audio"]:
                continue
            pinyin, _ = split_target((it["payload"].get("translations") or {}).get("target", ""))
            found = homophones.get(audio_key(pinyin))
            if found and found[0] != it["id"]:
                it["homophone"] = {"id": found[0], "label": homophone_label(found[1]), "audio": found[1]["audio"]}

    # L'audio actuel d'un élément de la plateforme, d'après son champ « audio » ;
    # celui de son homophone pour un mot qui le reprend.
    used_platform = set()
    for it in items.values():
        if it["origin"] == "platform" and it["has_audio"]:
            # Par le nom de son audio, sinon par l'identifiant de l'élément.
            it["platform_file"] = (platform_files.get(_audio_stem(it["payload"].get("audio")))
                                   or platform_files.get(_audio_stem(it["id"]), ""))
        elif it.get("homophone"):
            it["platform_file"] = platform_files.get(_audio_stem(it["homophone"]["audio"]), "")
        if it["platform_file"]:
            used_platform.add(it["platform_file"])
        it["exportable"] = bool(it["file"] or it["platform_file"])
        if it.get("homophone"):
            warnings.append(f"{it['label']} : audio repris de l'homophone {it['homophone']['label']} "
                            f"(« {it['homophone']['audio']} »)"
                            + ("." if it["platform_file"] or not platform_names
                               else ", introuvable dans le dossier de la plateforme."))
        # (Seulement quand des audios ont été donnés : le résumé « À envoyer » n'en donne pas.)
        elif (names or platform_names or online) and not it["exportable"] and (it["changes"] or it["origin"] == "addition"):
            what = "correction" if it["changes"] else "ajout"
            where = ("son audio (« " + it["payload"].get("audio") + " ») n'est pas dans le dossier de la plateforme"
                     if it["has_audio"] else "aucun enregistrement à son nom")
            warnings.append(f"{it['label']} : {what} non exportable, {where}.")

    for it in items.values():
        if it["file"] and _key(it["file"]) not in local_keys and it["file"] in online:
            it["stored"] = online[it["file"]]

    # Plusieurs éléments pour un même fichier (homophones) : tous gardés, signalés.
    count = {}
    for it in items.values():
        if it["file"]:
            count[it["file"]] = count.get(it["file"], 0) + 1
    for name, n in sorted(count.items()):
        if n > 1:
            warnings.append(f"{name} : {n} éléments ont ce nom de fichier (homophones), ils recevront le même audio.")

    # Déjà dans un zip, à l'identique (même JSON, même audio) : laissé de côté.
    mark_exported(items.values())

    themes = {}
    for it in items.values():
        for theme_id in it["payload"].get("themes") or []:
            if theme_id in theme_payloads:
                themes[theme_id] = theme_payloads[theme_id]
    out = sorted(items.values(), key=lambda r: (r["origin"] != "platform", r["kind"] != "word", r["label"]))
    return {"items": out, "themes": themes,
            "unmatched": sorted(n for n in names if n not in matched),
            "platform_files_used": len(used_platform), "warnings": warnings,
            "stored": len(online), "stored_used": len({it["file"] for it in items.values() if it.get("stored")})}


def signature(it):
    """Ce qui partirait pour cet élément : son JSON (et ses corrections). Un
    ajout modifié, une nouvelle correction : autre signature. L'audio n'y est
    pas (il dépend des dossiers choisis) : un élément ne part jamais sans."""
    data = [it["payload"], sorted(it.get("changes") or [])]
    return hashlib.sha1(json.dumps(data, sort_keys=True, ensure_ascii=False, default=str).encode()).hexdigest()


def last_import_at():
    """La date du dernier import de la plateforme (Traces avec son instantané), ou None."""
    from .models import Traces

    return (Traces.objects.exclude(platform_data=None).order_by("-timestamp")
            .values_list("timestamp", flat=True).first())


def awaiting_import(exported_at, last=None):
    """Un export n'est pas un import : il reste « en attente » jusqu'au prochain
    import de la plateforme, seul à dire ce qu'e-reo a reçu. Après cet import,
    un élément toujours proposé ne l'a pas été : l'export ne compte plus."""
    return bool(exported_at) and (last is None or exported_at > last)


def mark_exported(items):
    """Chaque élément reçoit « signature » et, s'il a été exporté depuis le
    dernier import : « exported » {at, by, same} -- same : rien n'a changé
    depuis (laissé de côté). Exporté avant le dernier import et encore là :
    « exported » {at, by, same: False, lost: True} -- e-reo ne l'a pas reçu."""
    items = list(items)
    last = last_import_at()
    done = {e.item_id: e for e in ExportedItem.objects.filter(item_id__in=[it["id"] for it in items])
            .select_related("exported_by")}
    for it in items:
        it["signature"] = signature(it)
        e = done.get(it["id"])
        if not e:
            it["exported"] = None
            continue
        pending = awaiting_import(e.exported_at, last)
        it["exported"] = {"at": e.exported_at.isoformat(), "same": pending and e.signature == it["signature"],
                          "lost": not pending,
                          "by": (e.exported_by.get_full_name() or e.exported_by.username) if e.exported_by else ""}


@require_POST
@owner_required
def exported(request):
    """Le zip est fait : ses éléments sont notés exportés (le prochain zip les
    laisse de côté tant qu'ils n'ont pas changé).
    POST {"items": [{id, kind, origin, signature}]} → {"exported": n}"""
    try:
        data = json.loads(request.body or b"{}")
    except ValueError:
        return JsonResponse({"error": "Requête illisible."}, status=400)
    n = 0
    for it in (data.get("items") or [])[:20000]:
        item_id, sig = str(it.get("id") or "")[:64], str(it.get("signature") or "")[:40]
        if not item_id or not sig:
            continue
        ExportedItem.objects.update_or_create(item_id=item_id, defaults={
            "kind": str(it.get("kind") or "")[:12], "origin": str(it.get("origin") or "")[:12],
            "signature": sig, "exported_by": request.user})
        n += 1
    return JsonResponse({"exported": n})


def relink_additions(words, expressions):
    """Après un import de la plateforme : un ajout validé que la plateforme
    a reçu sous un autre identifiant (le sien) reprend cet identifiant --
    il n'est plus « pas encore sur la plateforme », ni proposé en double.
    Reconnu aux mêmes caractères et au même pinyin (sans signe ni espace,
    voir audio_names), quand un seul élément de la plateforme correspond.
    Renvoie le nombre d'ajouts reliés."""
    from .views import split_target

    def key(kind, hanzi, pinyin):
        return kind, safe_stem(platform_hanzi(hanzi)), safe_stem(pinyin).lower()

    found = {}
    for kind, corpus in (("word", words), ("expression", expressions)):
        for item_id, payload in corpus.items():
            pinyin, hanzi = split_target((payload.get("translations") or {}).get("target", ""))
            found.setdefault(key(kind, hanzi, pinyin), []).append(item_id)
    taken = set(LexiconAddition.objects.values_list("platform_id", flat=True))
    linked = 0
    for a in LexiconAddition.objects.filter(status=LexiconAddition.STATUS_VALIDATED):
        if a.platform_id in words or a.platform_id in expressions:
            continue
        ids = found.get(key(a.kind, a.hanzi, a.pinyin), [])
        if len(ids) == 1 and ids[0] not in taken:
            taken.add(ids[0])
            from .variants import rename

            rename(a.platform_id, ids[0])
            a.platform_id = ids[0]
            a.save(update_fields=["platform_id"])
            linked += 1
    return linked


@require_POST
@owner_required
def package(request):
    try:
        data = json.loads(request.body or b"{}")
    except ValueError:
        return JsonResponse({"error": "Requête illisible."}, status=400)
    names = [str(n) for n in data.get("names") or [] if str(n).lower().endswith(".wav")][:5000]
    # Les exports d'e-reo nomment leurs audios par leur identifiant, sans extension.
    platform_names = [str(n) for n in data.get("platform_names") or []
                      if str(n).lower().endswith(AUDIO_EXTENSIONS) or "." not in str(n)][:20000]
    return JsonResponse(build(names, additions=bool(data.get("additions")), corrections=bool(data.get("corrections")),
                              platform_names=platform_names, stored=data.get("stored", True) is not False))
