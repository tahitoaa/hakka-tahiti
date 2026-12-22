"""« Parcours » : un seul écran pour suivre un mot ou une expression de la
saisie à e-reo, le même sur ordi, iPad et Android (liste + fiche).

Chaque élément est à une étape, dans cet ordre partout :
  brouillon · a_valider · a_enregistrer · prise · pret · ereo · rejete
- brouillon / a_valider / rejete : le statut de l'ajout (LexiconAddition) ;
- a_enregistrer : à enregistrer (recordings.to_record : ajouts validés et
  entrées du lexique sans audio), rien de coché ;
- prise : coché « enregistré » (RecordedItem) sans son .wav : il est dans
  l'audio d'une séance, à découper ;
- pret : son .wav est là (enregistré ici ou découpé), ou un homophone de la
  plateforme a déjà l'audio : il partira dans le zip pour e-reo ;
- ereo : ajout validé que la plateforme a reçu (dernier import).
Les actions passent par les API existantes (ajouts, remarques, audio) : cette
page n'écrit rien elle-même."""
from django.contrib.auth.views import redirect_to_login
from django.http import JsonResponse
from django.shortcuts import redirect, render
from django.urls import reverse

from .audio_names import platform_hanzi, wav_name
from .models import LexiconAddition, RecordedItem, ReviewComment
from .permissions import AI_USERNAME, is_editor, is_validator

STEPS = [
    ("brouillon", "Brouillon"),
    ("a_valider", "À valider"),
    ("a_enregistrer", "À enregistrer"),
    ("prise", "Prise"),
    ("pret", "Prêt"),
    ("ereo", "e-reo"),
    ("rejete", "Rejeté"),
]
BY_STATUS = {LexiconAddition.STATUS_DRAFT: "brouillon", LexiconAddition.STATUS_REVIEW: "a_valider",
             LexiconAddition.STATUS_REJECTED: "rejete"}


def addition_key(a):
    """La clé « kind|fichier.wav » de l'audio d'un ajout, celle de to_record."""
    if a.kind == LexiconAddition.KIND_WORD:
        return f"word|{wav_name(a.pinyin)}"
    return f"expression|{wav_name(''.join(platform_hanzi(a.hanzi).split()))}"


def _user(u):
    return (u.get_full_name() or u.username) if u else ""


def _rec_json(r, user=None):
    if r is None:
        return None
    from .recordings import _audio_fields

    return {**_audio_fields(r, user), "by": _user(r.recorded_by), "at": r.recorded_at.isoformat(),
            "session": ({"id": r.session_id, "on": r.session.recorded_on.isoformat(), "status": r.session.status}
                        if r.session_id else None)}


def _rec_step(r):
    """Coché sans audio : dans une prise (à découper) ; une version audio là,
    ou prise marquée traitée : prêt."""
    if r is None:
        return "a_enregistrer"
    if r.to_check():
        return "prise"          # enregistré seul : à écouter et accepter (« 🎧 Prises »)
    return "pret" if r.audios.all() or (r.session_id and r.session.status == r.session.STATUS_PROCESSED) else "prise"


def items_for(user):
    """[élément] : les ajouts (pour qui saisit) et tout ce qui est à enregistrer."""
    from .additions import missing_fields, on_platform_ids
    from .assistant import comment_json
    from .recordings import to_record

    recorded = {f"{r.kind}|{r.filename}": r
                for r in RecordedItem.objects.select_related("recorded_by", "session").prefetch_related("audios__user", "audios__accepted_by")}
    words, expressions, covered, _date = to_record()
    homophones = {f"word|{r['filename']}": r.get("homophone") for r in covered}
    rows = {}
    for kind, group in (("word", words), ("expression", expressions)):
        for row in group:
            rows[f"{kind}|{row['filename']}"] = (kind, row)

    additions = list(LexiconAddition.objects.select_related("created_by", "updated_by")) if is_editor(user) else []
    on_platform = on_platform_ids([a.platform_id for a in additions]) if additions else set()
    remarks = {}
    if additions:
        for c in (ReviewComment.objects.filter(target_type=ReviewComment.TARGET_ADDITION,
                                              status=ReviewComment.STATUS_OPEN).select_related("author")):
            remarks.setdefault(c.target_id, []).append(comment_json(c))

    # Les doublons possibles d'un ajout en cours (même hakka, pinyin ou sens : addition_duplicates).
    if additions:
        from .addition_duplicates import report

        dups = report()
    else:
        dups = {}
    items, used = [], set()
    for a in additions:
        key = addition_key(a)
        rec = None
        if a.status in BY_STATUS:
            step = BY_STATUS[a.status]
        elif key in rows:
            used.add(key)
            rec = recorded.get(key)
            step = _rec_step(rec)
        else:
            # Validé, plus rien à enregistrer : reçu par e-reo, ou couvert par
            # l'audio d'un homophone (prêt pour le zip).
            step = "ereo" if a.platform_id in on_platform else "pret"
            rec = recorded.get(key)
        example = rows[key][1].get("example") if key in rows else None
        items.append({
            "id": f"a{a.id}", "addition": a.id, "step": step, "kind": a.kind, "key": key,
            "hanzi": a.hanzi, "pinyin": a.pinyin, "french": a.french, "english": a.english,
            "theme": a.themes, "source": a.source, "observations": a.observations, "word_type": a.word_type,
            "origin": "IA" if a.created_by and a.created_by.username == AI_USERNAME else "Ajout",
            "by": _user(a.created_by), "at": a.created_at.isoformat(), "updated": a.updated_at.isoformat(),
            "validated_at": a.validated_at.isoformat() if a.validated_at else None,
            "example": example, "rec": _rec_json(rec, user), "remarks": remarks.get(a.id, []),
            "missing": missing_fields(a), "dup": dups.get(a.id), "homophone": homophones.get(key),
        })
    for key, (kind, row) in rows.items():
        if key in used:
            continue
        rec = recorded.get(key)
        items.append({
            "id": f"r{key}", "addition": None, "step": _rec_step(rec), "kind": kind, "key": key,
            "hanzi": row["hanzi"], "pinyin": row["pinyin"], "french": row["french"], "english": "",
            "theme": row.get("theme") or "", "source": "", "observations": "", "word_type": "",
            "origin": row.get("origin") or "Lexique", "by": "", "at": None, "updated": None, "validated_at": None,
            "example": row.get("example"), "rec": _rec_json(rec, user), "remarks": [], "missing": [], "homophone": None,
        })
    # Lus comme un mot de la plateforme qui a un audio : rien à enregistrer, l'audio
    # de l'homophone part dans le zip (platform_package).
    for row in covered:
        key = f"word|{row['filename']}"
        if key in used or key in rows or any(it["key"] == key for it in items):
            continue
        items.append({
            "id": f"c{key}", "addition": None, "step": "pret", "kind": "word", "key": key,
            "hanzi": row["hanzi"], "pinyin": row["pinyin"], "french": row["french"], "english": "",
            "theme": row.get("theme") or "", "source": "", "observations": "", "word_type": "",
            "origin": row.get("origin") or "Lexique", "by": "", "at": None, "updated": None, "validated_at": None,
            "example": row.get("example"), "rec": None, "remarks": [], "missing": [], "homophone": row.get("homophone"),
        })
    for it in items:
        it["filename"] = it["key"].split("|", 1)[1]
    return items


# ?etape= de cette page -> celle du Parcours des éditeurs (validation.html).
EDITOR_STEPS = {"a_enregistrer": "a-enregistrer", "prise": "a-enregistrer", "pret": "a-enregistrer", "prises": "prises"}


def page(request):
    """Membres connectés : les lecteurs y enregistrent. Les éditeurs ont le même
    écran (enregistrer, prises, noms pour Audacity) dans leur Parcours
    (/validation/) : on les y envoie, à la même étape."""
    if not request.user.is_authenticated:
        return redirect_to_login(request.get_full_path())
    if is_editor(request.user):
        step = EDITOR_STEPS.get(request.GET.get("etape"), "a-enregistrer")
        return redirect(f"{reverse('validation')}?etape={step}")
    return render(request, "hakkadbapp/parcours.html", {"title": "Enregistrer", "page": "parcours"})


def api_items(request):
    if not request.user.is_authenticated:
        return JsonResponse({"error": "Connexion requise."}, status=403)
    from .models import RecordingSession
    from .recordings import _recorded_json, _session_json

    return JsonResponse({
        "steps": [{"id": s, "label": label} for s, label in STEPS], "items": items_for(request.user),
        # La gestion des prises (RecordingSessions.js) : les cochés et les prises déclarées.
        "recorded": [_recorded_json(r, request.user) for r in RecordedItem.objects.select_related("recorded_by")
                     .prefetch_related("audios__user")],
        "sessions": [_session_json(x, request.user) for x in RecordingSession.objects.select_related("created_by", "processed_by")
                     .prefetch_related("items__audios__user").order_by("-recorded_on", "-id")],
        "me": _user(request.user), "editor": is_editor(request.user),
    })
