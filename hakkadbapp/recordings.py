"""The "Mots à enregistrer" page: what is still to record --
- words: lexicon words with no audio on the platform (latest platform
  snapshot, the same source as the "Analyse du lexique" page) and validated
  word additions not on the platform yet; each with an expression it
  appears in, when there is one, to record it in context;
- expressions: the same, for expressions;
- covered: the words with no audio that read exactly like a platform word
  that has one (same pinyin, tone included: chon1 / chon1): nothing to
  record, the zip for e-reo takes that audio (platform_package), flagged.
Each with the file name the platform export expects: digit-tone pinyin for
a word ("on1lok6.wav"), the hanzi for an expression ("我爱屋家.wav"),
with no sign at all (see audio_names).
What is ticked « enregistré » (RecordedItem) is then declared as a dated
take (RecordingSession): its items, in the order they were recorded, are
the numbered labels to cut the audio by in Audacity; « à traiter », then
« traitée »."""
import datetime
import json
import re
import uuid

from django.contrib.auth.views import redirect_to_login
from django.http import JsonResponse
from django.shortcuts import render
from django.utils import timezone
from django.views.decorators.http import require_POST

from .audio_names import audio_key, homophone_label, homophones_with_audio, platform_hanzi, wav_name
from . import transcripts
from .models import Expression, LexiconAddition, RecordedAudio, RecordedItem, RecordingSession, Word
from .permissions import is_editor


SYLLABLE_RE = re.compile(r"[a-zA-Züāáǎàēéěèīíǐìōóǒòūúǔù'’]+[0-8¹²³⁴⁵⁶⁷⁸]?")
HAN_RE = re.compile(r"[㐀-鿿豈-﫿𠀀-𯿿]")
TO_SUPERSCRIPT = str.maketrans("12345678", "¹²³⁴⁵⁶⁷⁸")


def furigana(hanzi, pinyin):
    """[(character, its syllable)] to show the reading above each
    character; one pair for the whole expression when the syllables and
    the characters don't line up one to one."""
    chars = HAN_RE.findall(hanzi or "")
    syllables = [s.translate(TO_SUPERSCRIPT) for s in SYLLABLE_RE.findall(pinyin or "")]
    if chars and len(chars) == len(syllables):
        return list(zip(chars, syllables))
    return [("".join(chars) or hanzi, (pinyin or "").translate(TO_SUPERSCRIPT))]


def _example_from_lexicon(hanzi, expressions):
    """The first lexicon expression with `hanzi` as one of its words."""
    for e in expressions:
        if hanzi in (e.text or "").split():
            return {"target": f"{e.rendering or ''}".strip() or e.text, "french": e.french}
    return None


def to_record():
    """(words, expressions, covered, snapshot date or None)."""
    from .views import get_latest_platform_snapshot, split_target

    snapshot = get_latest_platform_snapshot()
    data = (snapshot.platform_data or {}) if snapshot else {}
    platform_words = data.get("words", {}) or {}
    platform_expressions = data.get("expressions", {}) or {}
    word_themes = dict(Word.objects.exclude(platform_id=None).values_list("platform_id", "category"))
    expr_themes = dict(Expression.objects.exclude(platform_id=None).values_list("platform_id", "category"))
    lexicon_expressions = list(Expression.objects.only("text", "rendering", "french"))
    # Les ajouts validés, y compris ceux que la plateforme a reçus : ils
    # gardent leur place (ordre de validation) avant comme après l'import.
    validated = {a.platform_id: a for a in LexiconAddition.objects.filter(status=LexiconAddition.STATUS_VALIDATED)}

    def order(a, theme, reading):
        """Clé de tri stable : d'abord les entrées du lexique sans audio (par
        thème), puis les ajouts dans l'ordre de leur validation -- un nouvel
        ajout validé vient à la fin, sans déplacer les autres."""
        if a is None:
            return (0, theme.lower(), reading, 0)
        when = a.validated_at or a.created_at
        return (1, when.isoformat() if when else "", "", a.id)

    def example(payload):
        for expr_id in payload.get("in_expression") or []:
            tr = (platform_expressions.get(expr_id) or {}).get("translations", {}) or {}
            if tr.get("target"):
                return {"target": tr["target"], "french": tr.get("primary", "")}
        return None

    words = []
    for platform_id, payload in platform_words.items():
        if payload.get("audio"):
            continue
        tr = payload.get("translations", {}) or {}
        pinyin, hanzi = split_target(tr.get("target", ""))
        a = validated.get(platform_id)
        theme = word_themes.get(platform_id) or (a.themes if a else "")
        words.append({"hanzi": hanzi, "pinyin": pinyin, "french": tr.get("primary", ""),
                      "theme": theme, "filename": wav_name(pinyin), "origin": "Ajout validé" if a else "Lexique",
                      "example": example(payload) or _example_from_lexicon(hanzi, lexicon_expressions),
                      "_order": order(a, theme, pinyin)})
    expressions = []
    for platform_id, payload in platform_expressions.items():
        if payload.get("audio"):
            continue
        tr = payload.get("translations", {}) or {}
        pinyin, hanzi = split_target(tr.get("target", ""))
        a = validated.get(platform_id)
        theme = expr_themes.get(platform_id) or (a.themes if a else "")
        expressions.append({"hanzi": hanzi, "pinyin": pinyin, "french": tr.get("primary", ""),
                            "furigana": furigana(hanzi, pinyin), "theme": theme,
                            "filename": wav_name(hanzi), "origin": "Ajout validé" if a else "Lexique",
                            "_order": order(a, theme, hanzi)})
    # Validated additions the platform doesn't have yet: one it received (last
    # import, the lexicon rebuilt from it) is in the lexicon, not to record.
    from .additions import on_platform_ids

    in_lexicon = on_platform_ids()
    for a in validated.values():
        if a.platform_id in platform_words or a.platform_id in platform_expressions or a.platform_id in in_lexicon:
            continue
        # (Sans les indices de sens du maillage : « 屋家:maison » → 屋家.)
        shown = platform_hanzi(a.hanzi)
        hanzi = "".join(shown.split())
        if a.kind == LexiconAddition.KIND_WORD:
            words.append({"hanzi": hanzi, "pinyin": "".join(a.pinyin.split()), "french": a.french, "theme": a.themes,
                          "filename": wav_name(a.pinyin), "origin": "Ajout validé",
                          "example": _example_from_lexicon(hanzi, lexicon_expressions), "_order": order(a, "", "")})
        else:
            expressions.append({"hanzi": shown, "pinyin": a.pinyin, "french": a.french, "theme": a.themes,
                                "furigana": furigana(shown, a.pinyin),
                                "filename": wav_name(hanzi), "origin": "Ajout validé", "_order": order(a, "", "")})
    # A word reading like a platform word that has an audio: covered by it.
    homophones = homophones_with_audio(platform_words)
    covered = []
    for r in words:
        found = homophones.get(audio_key(r["pinyin"]))
        if found:
            covered.append({**r, "homophone": homophone_label(found[1])})
    words = [r for r in words if not homophones.get(audio_key(r["pinyin"]))]
    # Priority 1: the lexicon's own entries with no audio, by theme; then the
    # validated additions, in the order they were validated (order()).
    for rows in (words, expressions, covered):
        rows.sort(key=lambda r: r["_order"])
        for r in rows:
            r.pop("_order", None)
    return words, expressions, covered, (snapshot.timestamp if snapshot else None)


def page(request):
    """L'ancienne page « Mots à enregistrer » : fondue dans le Parcours (étapes
    À enregistrer, Prise, Prêt et l'onglet 🎧 Prises). Les anciens liens y mènent."""
    from django.shortcuts import redirect

    if not request.user.is_authenticated:
        return redirect_to_login(request.get_full_path())
    tab = request.GET.get("onglet", "")
    return redirect(f"/parcours/?etape={'prises' if tab == 'prises' else 'a_enregistrer'}")


def _name(user):
    return (user.get_full_name() or user.username) if user else ""


def _version_json(a, user=None):
    return {"id": a.id, "by": _name(a.user), "mine": bool(user and a.user_id == user.id), "seconds": a.seconds,
            "at": a.updated_at.isoformat(), "chosen": a.chosen,
            "accepted": a.accepted_at is not None, "accepted_by": _name(a.accepted_by) if a.accepted_at else ""}


def _audio_fields(r, user=None):
    """L'audio d'un élément : « audio » (au moins une version), la durée de la
    version retenue, et toutes les versions (une par personne)."""
    kept = r.retained()
    versions = sorted(r.audios.all(), key=lambda a: (a.created_at, a.id))
    return {"audio": kept is not None, "seconds": kept.seconds if kept else None,
            "audio_at": kept.updated_at.isoformat() if kept else None,
            "versions": [dict(_version_json(a, user), retained=bool(kept and a.id == kept.id)) for a in versions],
            "to_check": r.to_check()}


def _recorded_json(r, user=None):
    return {"kind": r.kind, "filename": r.filename, "at": r.recorded_at.isoformat(), "by": _name(r.recorded_by),
            "hanzi": r.hanzi, "pinyin": r.pinyin, "french": r.french, "session": r.session_id, **_audio_fields(r, user)}


def auto_status(x, items=None):
    """L'état d'une prise, automatique : « traitée » quand chacun de ses
    éléments a son fichier audio (les « enregistrés »), sinon « à traiter ».
    Enregistré quand il change (avec la date du passage à « traitée »)."""
    items = list(x.items.all()) if items is None else items
    done = bool(items) and all(r.audios.all() for r in items)
    status = RecordingSession.STATUS_PROCESSED if done else RecordingSession.STATUS_TO_PROCESS
    if status != x.status:
        x.status = status
        x.processed_at = timezone.now() if done else None
        x.processed_by = None
        RecordingSession.objects.filter(id=x.id).update(status=status, processed_at=x.processed_at, processed_by=None)
    return status


def _ranges(value, limit=2000):
    """[[début, fin], …] en secondes, triés, arrondis au millième ; None si invalide."""
    if not isinstance(value, list) or len(value) > limit:
        return None
    kept = []
    for r in value:
        start, end = (_number(r[0], float), _number(r[1], float)) if isinstance(r, (list, tuple)) and len(r) == 2 else (None, None)
        if start is None or end is None or end <= start:
            return None
        kept.append([round(start, 3), round(end, 3)])
    return sorted(kept)


def _session_json(x, user=None):
    items = sorted(x.items.all(), key=lambda r: (r.position, r.recorded_at, r.id))
    auto_status(x, items)
    return {"id": x.id, "recorded_on": x.recorded_on.isoformat(), "label": x.label, "notes": x.notes,
            "status": x.status, "by": _name(x.created_by), "created_at": x.created_at.isoformat(),
            "audio": {"name": x.audio_name, "size": x.audio_size, "seconds": x.audio_seconds} if x.audio_path else None,
            "ignored": x.cut_ignored or [], "muted": x.cut_muted or [],
            "processed_by": _name(x.processed_by), "processed_at": x.processed_at.isoformat() if x.processed_at else None,
            "items": [{"kind": r.kind, "filename": r.filename, "hanzi": r.hanzi, "pinyin": r.pinyin,
                       "french": r.french, "at": r.recorded_at.isoformat(),
                       "cut": [r.cut_start, r.cut_end] if r.cut_start is not None and r.cut_end is not None else None,
                       "mark": r.mark, **_audio_fields(r, user)} for r in items]}


def _place(session, keys):
    """Range les éléments de la prise dans l'ordre des clés « kind|filename »
    données ; ceux qui n'y sont pas suivent, dans leur ordre actuel."""
    items = sorted(session.items.all(), key=lambda r: (r.position, r.recorded_at, r.id))
    rank = {k: n for n, k in enumerate(keys)}
    items.sort(key=lambda r: rank.get(f"{r.kind}|{r.filename}", len(rank)))
    for n, r in enumerate(items):
        if r.position != n:
            r.position = n
            r.save(update_fields=["position"])


def _json_body(request):
    try:
        return json.loads(request.body or b"{}")
    except ValueError:
        return None


@require_POST
def api_recorded(request):
    """POST {kind: word|expression, filename, hanzi, pinyin, french, done: bool} :
    coché « enregistré » (à la fin de la liste), ou décoché. Tout membre
    connecté : c'est peut-être lui qui enregistre."""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "Connexion requise."}, status=403)
    try:
        data = json.loads(request.body or b"{}")
    except ValueError:
        return JsonResponse({"error": "Requête illisible."}, status=400)
    kind, filename = data.get("kind"), str(data.get("filename") or "").strip()[:255]
    if kind not in ("word", "expression") or not filename:
        return JsonResponse({"error": "Élément invalide."}, status=400)
    if not data.get("done"):
        # Déjà dans une prise déclarée : il fait partie de son audio.
        declared = RecordedItem.objects.filter(kind=kind, filename=filename, session__isnull=False).select_related("session").first()
        if declared:
            return JsonResponse({"error": f"Déjà dans la prise du {declared.session.recorded_on:%d/%m/%Y} : "
                                          "retirez-le de la prise (onglet « Prises ») ou supprimez sa déclaration."}, status=409)
        gone = RecordedItem.objects.filter(kind=kind, filename=filename).first()
        if gone:
            others = [a for a in gone.audios.all() if a.user_id != request.user.id]
            if others and not is_editor(request.user):
                return JsonResponse({"error": f"{len(others)} autre(s) version(s) audio : seul un éditeur peut le décocher."}, status=409)
            for a in gone.audios.all():
                _drop_audio(a.path)
            gone.delete()
        return JsonResponse({"ok": True, "recorded": None})
    item, _ = RecordedItem.objects.get_or_create(kind=kind, filename=filename, defaults={
        "hanzi": str(data.get("hanzi") or "")[:500], "pinyin": str(data.get("pinyin") or "")[:500],
        "french": str(data.get("french") or "")[:500], "recorded_by": request.user})
    return JsonResponse({"ok": True, "recorded": _recorded_json(item, request.user)})


@require_POST
def api_sessions(request):
    """POST {recorded_on: AAAA-MM-JJ, label, notes, items: ["word|wuk5ka1.wav", …]} :
    déclare une prise avec ces éléments cochés et pas encore déclarés
    (tous ceux qui sont à déclarer si `items` manque), dans l'ordre de la
    prise. Tout membre connecté."""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "Connexion requise."}, status=403)
    data = _json_body(request)
    if data is None:
        return JsonResponse({"error": "Requête illisible."}, status=400)
    try:
        recorded_on = datetime.date.fromisoformat(str(data.get("recorded_on") or ""))
    except ValueError:
        return JsonResponse({"error": "Date de la prise invalide."}, status=400)
    pending = RecordedItem.objects.filter(session__isnull=True)
    keys = [str(k) for k in data.get("items") or [] if "|" in str(k)]
    if data.get("items") is not None:
        wanted = {tuple(k.split("|", 1)) for k in keys}
        pending = [r for r in pending if (r.kind, r.filename) in wanted]
    pending = list(pending)
    if not pending:
        return JsonResponse({"error": "Aucun élément à déclarer : cochez d’abord ce qui est enregistré."}, status=400)
    session = RecordingSession.objects.create(
        recorded_on=recorded_on, label=str(data.get("label") or "").strip()[:200],
        notes=str(data.get("notes") or "").strip()[:2000], created_by=request.user)
    RecordedItem.objects.filter(id__in=[r.id for r in pending]).update(session=session, cut_start=None, cut_end=None, mark=None)
    _place(session, keys)       # dans l'ordre donné (sinon celui où ils ont été cochés)
    # {marks: {"word|x.wav": secondes}} : les « ✓ Lu » du mode série.
    marks = data.get("marks") if isinstance(data.get("marks"), dict) else {}
    for r in pending:
        mark = _number(marks.get(f"{r.kind}|{r.filename}"), float)
        if mark is not None:
            RecordedItem.objects.filter(id=r.id).update(mark=mark)
    return JsonResponse({"ok": True, "session": _session_json(session, request.user)})


@require_POST
def api_session(request, session_id):
    """POST (l'état, lui, est automatique : auto_status)
    {label, notes}, {remove: "word|wuk5ka1.wav"} (un élément retiré de la
    prise : de nouveau à déclarer), {order: ["word|…", …]} (réordonnée),
    {add: {kind, filename, hanzi, pinyin, french}, at: n} (un élément inséré
    à la place n, 0 = en tête ; coché au passage s'il ne l'était pas) ou
    {action: "delete"} (la déclaration supprimée, ses éléments de nouveau à
    déclarer). Tout membre connecté."""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "Connexion requise."}, status=403)
    session = RecordingSession.objects.filter(id=session_id).first()
    if session is None:
        return JsonResponse({"error": "Prise introuvable."}, status=404)
    data = _json_body(request)
    if data is None:
        return JsonResponse({"error": "Requête illisible."}, status=400)
    if data.get("action") == "delete":
        session.items.update(session=None)
        _drop_audio(session.audio_path)
        session.delete()
        return JsonResponse({"ok": True, "session": None})
    if "remove" in data:
        kind, _, filename = str(data["remove"]).partition("|")
        session.items.filter(kind=kind, filename=filename).update(session=None, position=0, cut_start=None, cut_end=None, mark=None)
        _place(session, [])
    if "add" in data:
        add = data["add"] if isinstance(data["add"], dict) else {}
        kind, filename = add.get("kind"), str(add.get("filename") or "").strip()[:255]
        if kind not in ("word", "expression") or not filename:
            return JsonResponse({"error": "Élément invalide."}, status=400)
        item, _ = RecordedItem.objects.get_or_create(kind=kind, filename=filename, defaults={
            "hanzi": str(add.get("hanzi") or "")[:500], "pinyin": str(add.get("pinyin") or "")[:500],
            "french": str(add.get("french") or "")[:500], "recorded_by": request.user})
        if item.session_id and item.session_id != session.id:
            return JsonResponse({"error": f"{filename} est déjà dans la prise du {item.session.recorded_on:%d/%m/%Y}."}, status=409)
        keys = [f"{r.kind}|{r.filename}" for r in sorted(session.items.all(), key=lambda r: (r.position, r.recorded_at, r.id))
                if r.id != item.id]
        try:
            at = max(0, min(int(data.get("at", len(keys))), len(keys)))
        except (TypeError, ValueError):
            at = len(keys)
        keys.insert(at, f"{kind}|{filename}")
        item.session = session
        item.save(update_fields=["session"])
        _place(session, keys)
    if "order" in data:
        _place(session, [str(k) for k in data["order"] or []])
    if "audio" in data:
        # L'enregistrement de la séance : {path, name, size, seconds} une fois
        # envoyé (adresse de api_session_upload), ou null pour le retirer.
        audio = data["audio"] if isinstance(data["audio"], dict) else None
        path = str(audio.get("path") or "") if audio else ""
        if audio and not re.fullmatch(rf"{AUDIO_PREFIX}/prises/{session.id}/[0-9a-f]{{32}}\.wav", path):
            return JsonResponse({"error": "Chemin audio invalide."}, status=400)
        previous = session.audio_path
        session.audio_path = path
        session.audio_name = str(audio.get("name") or "")[:255] if audio else ""
        session.audio_size = _number(audio.get("size"), int) if audio else None
        session.audio_seconds = _number(audio.get("seconds"), float) if audio else None
        if previous and previous != path:
            _drop_audio(previous)
            session.items.update(cut_start=None, cut_end=None)     # la découpe valait pour l'ancien audio
            session.cut_ignored = []
            session.cut_muted = []
    if "ignored" in data:
        # {ignored: [[début, fin], …]} : les sons ratés, ignorés à la découpe.
        ranges = data["ignored"] if isinstance(data["ignored"], list) else None
        if ranges is None or len(ranges) > 2000:
            return JsonResponse({"error": "Sons ignorés invalides."}, status=400)
        kept = []
        for r in ranges:
            start, end = (_number(r[0], float), _number(r[1], float)) if isinstance(r, (list, tuple)) and len(r) == 2 else (None, None)
            if start is None or end is None or end <= start:
                return JsonResponse({"error": "Sons ignorés invalides."}, status=400)
            kept.append([round(start, 3), round(end, 3)])
        session.cut_ignored = sorted(kept)
    if "muted" in data:
        # {muted: [[début, fin], …]} : les morceaux muets, sautés dans les fichiers des mots.
        kept = _ranges(data["muted"])
        if kept is None:
            return JsonResponse({"error": "Morceaux muets invalides."}, status=400)
        session.cut_muted = kept
    if "cuts" in data:
        # {cuts: {"word|x.wav": [début, fin] | null}} : la découpe faite en
        # ligne, en secondes dans l'enregistrement de la séance.
        cuts = data["cuts"] if isinstance(data["cuts"], dict) else {}
        by_key = {f"{r.kind}|{r.filename}": r for r in session.items.all()}
        for key, cut in cuts.items():
            r = by_key.get(str(key))
            if r is None:
                return JsonResponse({"error": f"{key} n'est pas dans cette prise."}, status=400)
            start = end = None
            if cut is not None:
                if not isinstance(cut, (list, tuple)) or len(cut) != 2:
                    return JsonResponse({"error": f"Découpe invalide pour {key}."}, status=400)
                start, end = _number(cut[0], float), _number(cut[1], float)
                if start is None or end is None or end <= start:
                    return JsonResponse({"error": f"Découpe invalide pour {key}."}, status=400)
            r.cut_start, r.cut_end = start, end
            r.save(update_fields=["cut_start", "cut_end"])
    if "status" in data:
        # Plus de « Marquer traitée » : l'état suit les fichiers audio (auto_status).
        return JsonResponse({"error": "L'état d'une prise est automatique : traitée quand chaque élément a son fichier audio."},
                            status=400)
    for field, limit in (("label", 200), ("notes", 2000)):
        if field in data:
            setattr(session, field, str(data[field] or "").strip()[:limit])
    session.save()
    return JsonResponse({"ok": True, "session": _session_json(session, request.user)})


# ---------------------------------------------------------------------------
# Enregistrer depuis la page (bêta) : le navigateur enregistre un .wav par
# élément et l'envoie directement au stockage Supabase (une adresse signée,
# comme l'audio des transcriptions partagées : Vercel limite une requête à
# 4,5 Mo), puis la page le déclare ici ; l'élément est coché au passage.
# ---------------------------------------------------------------------------

AUDIO_PREFIX = "a-enregistrer"


def _number(value, kind):
    try:
        return max(0, kind(value)) if value is not None else None
    except (TypeError, ValueError):
        return None


def _drop_audio(path):
    if path:
        try:
            transcripts.delete_objects([path])
        except transcripts.StorageError:
            pass  # un fichier orphelin dans le stockage, pas de quoi échouer


def _item_from(data, user):
    """L'élément (coché s'il ne l'était pas) désigné par {kind, filename,
    hanzi, pinyin, french}, ou None s'il est invalide."""
    kind, filename = data.get("kind"), str(data.get("filename") or "").strip()[:255]
    if kind not in ("word", "expression") or not filename:
        return None
    item, _ = RecordedItem.objects.get_or_create(kind=kind, filename=filename, defaults={
        "hanzi": str(data.get("hanzi") or "")[:500], "pinyin": str(data.get("pinyin") or "")[:500],
        "french": str(data.get("french") or "")[:500], "recorded_by": user})
    return item


@require_POST
def api_audio_upload(request):
    """POST {kind, filename} : une adresse où envoyer (PUT) le .wav."""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "Connexion requise."}, status=403)
    data = _json_body(request) or {}
    if data.get("kind") not in ("word", "expression") or not str(data.get("filename") or "").strip():
        return JsonResponse({"error": "Élément invalide."}, status=400)
    path = f"{AUDIO_PREFIX}/{data['kind']}/{uuid.uuid4().hex}.wav"
    try:
        return JsonResponse({"ok": True, "upload": {"url": transcripts.signed_upload_url(path), "path": path}})
    except transcripts.StorageError as exc:
        return JsonResponse({"error": str(exc)}, status=502)


@require_POST
def api_audio_saved(request):
    """POST {kind, filename, hanzi, pinyin, french, path, seconds} : le .wav
    est envoyé ; il devient la version de cette personne (une par élément :
    la précédente est remplacée), l'élément est coché. Les versions des
    autres restent : chacun peut déposer la sienne en même temps."""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "Connexion requise."}, status=403)
    data = _json_body(request) or {}
    path = str(data.get("path") or "")
    if not re.fullmatch(rf"{AUDIO_PREFIX}/(word|expression)/[0-9a-f]{{32}}\.wav", path) or path.split("/")[1] != data.get("kind"):
        return JsonResponse({"error": "Chemin audio invalide."}, status=400)
    item = _item_from(data, request.user)
    if item is None:
        return JsonResponse({"error": "Élément invalide."}, status=400)
    seconds = _number(data.get("seconds"), float)
    mine = RecordedAudio.objects.filter(item=item, user=request.user).first()
    if mine:
        previous = mine.path
        mine.path, mine.seconds = path, seconds
        mine.accepted_at, mine.accepted_by = None, None      # un nouveau fichier : à réécouter
        mine.save(update_fields=["path", "seconds", "accepted_at", "accepted_by", "updated_at"])
        if previous != path:
            _drop_audio(previous)
    else:
        RecordedAudio.objects.create(item=item, user=request.user, path=path, seconds=seconds)
    return JsonResponse({"ok": True, "recorded": _recorded_json(item, request.user)})


@require_POST
def api_audio_version(request, version_id):
    """POST {action: "delete"} (sa propre version ; un éditeur : n'importe
    laquelle), {action: "choose"} (éditeurs : la version retenue pour le
    zip, à la place de la plus récente), {action: "accept"} (éditeurs :
    écoutée et acceptée, l'élément enregistré seul passe « prêt ») ou
    {action: "trim", path, seconds} (la sienne ; un éditeur : n'importe
    laquelle) : son fichier rogné, déjà envoyé, remplace le précédent ;
    auteur, date, choix et acceptation ne changent pas."""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "Connexion requise."}, status=403)
    version = RecordedAudio.objects.select_related("item").filter(id=version_id).first()
    if version is None:
        return JsonResponse({"error": "Version introuvable."}, status=404)
    data = _json_body(request) or {}
    action = data.get("action")
    editor = is_editor(request.user)
    item = version.item
    if action == "delete":
        if version.user_id != request.user.id and not editor:
            return JsonResponse({"error": "Seule la personne qui l’a enregistrée (ou un éditeur) peut la supprimer."}, status=403)
        _drop_audio(version.path)
        version.delete()
    elif action == "choose":
        if not editor:
            return JsonResponse({"error": "Réservé aux éditeurs."}, status=403)
        RecordedAudio.objects.filter(item=item).update(chosen=False)
        RecordedAudio.objects.filter(id=version.id).update(chosen=True)
    elif action == "accept":
        if not editor:
            return JsonResponse({"error": "Réservé aux éditeurs."}, status=403)
        RecordedAudio.objects.filter(id=version.id).update(accepted_at=timezone.now(), accepted_by=request.user)
    elif action == "trim":
        if version.user_id != request.user.id and not editor:
            return JsonResponse({"error": "Seule la personne qui l’a enregistrée (ou un éditeur) peut la rogner."}, status=403)
        path = str(data.get("path") or "")
        if not re.fullmatch(rf"{AUDIO_PREFIX}/{item.kind}/[0-9a-f]{{32}}\.wav", path):
            return JsonResponse({"error": "Chemin audio invalide."}, status=400)
        # update() : updated_at reste, la version retenue (la plus récente) aussi.
        RecordedAudio.objects.filter(id=version.id).update(path=path, seconds=_number(data.get("seconds"), float))
        if version.path != path:
            _drop_audio(version.path)
    else:
        return JsonResponse({"error": "Action inconnue."}, status=400)
    return JsonResponse({"ok": True, "recorded": _recorded_json(item, request.user)})


@require_POST
def api_audio_accept(request):
    """POST {items: ["word|wuk5ka1.wav", …]} (éditeurs) : la version retenue
    de chacun est écoutée et acceptée -- l'élément enregistré seul quitte
    « 🎧 Prises » pour « prêt » (Validés). {recorded: [...]}."""
    if not request.user.is_authenticated or not is_editor(request.user):
        return JsonResponse({"error": "Réservé aux éditeurs."}, status=403)
    keys = (_json_body(request) or {}).get("items") or []
    if not isinstance(keys, list):
        return JsonResponse({"error": "items : une liste."}, status=400)
    out = []
    for key in keys[:500]:
        kind, _, filename = str(key).partition("|")
        item = RecordedItem.objects.filter(kind=kind, filename=filename).prefetch_related("audios").first()
        kept = item.retained() if item else None
        if kept is None:
            continue
        if kept.accepted_at is None:
            RecordedAudio.objects.filter(id=kept.id).update(accepted_at=timezone.now(), accepted_by=request.user)
        out.append(_recorded_json(RecordedItem.objects.prefetch_related("audios__user", "audios__accepted_by").get(id=item.id), request.user))
    return JsonResponse({"ok": True, "recorded": out})


@require_POST
def api_session_upload(request, session_id):
    """POST : une adresse où envoyer (PUT) l'enregistrement de la séance
    (.wav, joint à la prise ; puis api_session {audio: {…}})."""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "Connexion requise."}, status=403)
    if not RecordingSession.objects.filter(id=session_id).exists():
        return JsonResponse({"error": "Prise introuvable."}, status=404)
    path = f"{AUDIO_PREFIX}/prises/{session_id}/{uuid.uuid4().hex}.wav"
    try:
        return JsonResponse({"ok": True, "upload": {"url": transcripts.signed_upload_url(path), "path": path}})
    except transcripts.StorageError as exc:
        return JsonResponse({"error": str(exc)}, status=502)


@require_POST
def api_audio_urls(request):
    """POST {items: ["word|wuk5ka1.wav", "v|12", "prise|3", …]} : {urls: {clé:
    adresse signée}} pour écouter ou télécharger (quelques heures) : la
    version retenue d'un élément, une version précise (v|id), ou
    l'enregistrement de la séance d'une prise. Tout membre connecté : les
    versions des uns s'écoutent chez les autres."""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "Connexion requise."}, status=403)
    data = _json_body(request) or {}
    wanted = {tuple(str(k).split("|", 1)) for k in (data.get("items") or [])[:500] if "|" in str(k)}
    urls = {}
    sessions = [int(f) for k, f in wanted if k == "prise" and f.isdigit()]
    versions = [int(f) for k, f in wanted if k == "v" and f.isdigit()]
    items = {(k, f) for k, f in wanted if k in ("word", "expression")}
    try:
        if items:
            for r in RecordedItem.objects.filter(audios__isnull=False, filename__in={f for _k, f in items}).distinct().prefetch_related("audios"):
                kept = r.retained()
                if (r.kind, r.filename) in items and kept:
                    urls[f"{r.kind}|{r.filename}"] = transcripts.signed_audio_url(kept.path)
        for a in RecordedAudio.objects.filter(id__in=versions):
            urls[f"v|{a.id}"] = transcripts.signed_audio_url(a.path)
        for x in RecordingSession.objects.filter(id__in=sessions).exclude(audio_path=""):
            urls[f"prise|{x.id}"] = transcripts.signed_audio_url(x.audio_path)
    except transcripts.StorageError as exc:
        return JsonResponse({"error": str(exc)}, status=502)
    return JsonResponse({"ok": True, "urls": urls})


def on_ereo():
    """(éléments, prises) dont l'audio est déjà sur e-reo, d'après le dernier
    import : un élément enregistré ici dont le mot (pinyin) ou l'expression
    (caractères) a un audio sur la plateforme, et qui n'est plus à enregistrer
    (aucune entrée sans audio du même nom). Leurs versions audio dans le
    stockage ne servent plus. Une prise, quand tous ses éléments y sont."""
    from .views import get_latest_platform_snapshot, split_target

    snapshot = get_latest_platform_snapshot()
    data = (snapshot.platform_data or {}) if snapshot else {}
    with_audio = set()
    for kind, corpus in (("word", data.get("words")), ("expression", data.get("expressions"))):
        for payload in (corpus or {}).values():
            if (payload or {}).get("audio"):
                pinyin, hanzi = split_target(((payload.get("translations") or {}).get("target")) or "")
                with_audio.add((kind, audio_key(pinyin if kind == "word" else "".join(platform_hanzi(hanzi).split()))))
    if not with_audio:
        return [], []
    words, expressions, _covered, _date = to_record()
    still = {("word", audio_key(r["filename"])) for r in words} | {("expression", audio_key(r["filename"])) for r in expressions}
    items, done = [], set()
    for r in RecordedItem.objects.select_related("session").prefetch_related("audios"):
        key = (r.kind, audio_key(r.filename))
        if key in with_audio and key not in still:
            done.add(r.id)
            if r.audios.all():
                items.append(r)
    sessions = [s for s in RecordingSession.objects.exclude(audio_path="").prefetch_related("items")
                if s.items.all() and all(i.id in done for i in s.items.all())]
    return items, sessions


def api_on_ereo(request):
    """GET : ce qui serait supprimé (on_ereo) ; POST {confirm: true} : supprime
    du stockage ces audios (versions des éléments, enregistrements des prises).
    Les éléments et les prises restent, sans leur audio. Propriétaire."""
    from .permissions import is_owner

    if not is_owner(request.user):
        return JsonResponse({"error": "Réservé au propriétaire."}, status=403)
    items, sessions = on_ereo()
    if request.method == "POST":
        try:
            confirmed = bool(json.loads(request.body or b"{}").get("confirm"))
        except ValueError:
            confirmed = False
        if not confirmed:
            return JsonResponse({"error": "Confirmation manquante."}, status=400)
        audios = [a for r in items for a in r.audios.all()]
        paths = [a.path for a in audios] + [s.audio_path for s in sessions]
        try:
            for i in range(0, len(paths), 100):
                transcripts.delete_objects(paths[i:i + 100])
        except transcripts.StorageError as exc:
            return JsonResponse({"error": str(exc)}, status=502)
        RecordedAudio.objects.filter(id__in=[a.id for a in audios]).delete()
        RecordingSession.objects.filter(id__in=[s.id for s in sessions]).update(audio_path="")
        return JsonResponse({"ok": True, "deleted_audios": len(audios), "deleted_sessions": len(sessions)})
    return JsonResponse({
        "items": [{"id": r.id, "kind": r.kind, "filename": r.filename, "hanzi": r.hanzi, "pinyin": r.pinyin,
                   "french": r.french, "versions": len(r.audios.all()),
                   "seconds": round(sum(a.seconds or 0 for a in r.audios.all()), 1)} for r in items],
        "sessions": [{"id": s.id, "recorded_on": s.recorded_on.isoformat() if hasattr(s.recorded_on, "isoformat") else str(s.recorded_on),
                      "label": s.label, "items": len(s.items.all())} for s in sessions],
    }, json_dumps_params={"ensure_ascii": False})
