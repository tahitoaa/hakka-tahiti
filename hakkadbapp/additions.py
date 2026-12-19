"""The "Saisie" and "Validation" pages: editors type new words/expressions
(LexiconAddition) with the converter's hanzi suggestions on "Saisie" (where
the drafts stay), then move what was proposed through review ->
validated/rejected on "Validation". Kept out of views.py on purpose:
it's a self-contained feature with its own small JSON API."""
import json
import re

from django.contrib.auth.views import redirect_to_login
from django.db import transaction
from django.http import HttpResponseForbidden, JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse
from django.views.decorators.clickjacking import xframe_options_sameorigin
from django.views.decorators.gzip import gzip_page
from django.views.decorators.http import require_POST

from .ai import ai_enabled
from . import pinyin_rules
from . import punctuation
from .text_to_words import REVERSE_PUNCT_MAP, _PUNCT_ONLY_TOKEN_RE, normalize_punctuation
from .models import Expression, LexiconAddition, Visa, Word
from .permissions import AI_USERNAME, editor_required, is_editor, is_validator, status_change_refused

EDITABLE_FIELDS = ("hanzi", "pinyin", "french", "english", "themes", "observations", "source", "input_text", "word_type")
KINDS = {k for k, _ in LexiconAddition.KIND_CHOICES}
STATUSES = {s for s, _ in LexiconAddition.STATUS_CHOICES}


def _deny(request):
    if not request.user.is_authenticated:
        return redirect_to_login(request.get_full_path())
    return HttpResponseForbidden("Votre compte ne permet pas la saisie.")


def on_platform_ids(platform_ids=None):
    """Les identifiants d'ajouts que le lexique a déjà, c'est-à-dire reçus par
    la plateforme et ramenés par son dernier import : le lexique est
    reconstruit depuis cet import, et un ajout reçu sous un autre identifiant
    y est relié (platform_package.relink_additions). Ces ajouts sortent des
    listes « en cours » (Validés, À enregistrer, Caractères). Sans
    `platform_ids` : tous."""
    words, expressions = Word.objects.exclude(platform_id=None), Expression.objects.exclude(platform_id=None)
    if platform_ids is not None:
        ids = [p for p in platform_ids if p]
        words, expressions = words.filter(platform_id__in=ids), expressions.filter(platform_id__in=ids)
    return set(words.values_list("platform_id", flat=True)) | set(expressions.values_list("platform_id", flat=True))


def _additions_json(additions):
    """_addition_json pour une liste : « sur la plateforme » en deux requêtes."""
    additions = list(additions)
    on = on_platform_ids([a.platform_id for a in additions])
    sent = _exported([a.platform_id for a in additions])
    return [_addition_json(a, on, sent) for a in additions]


def _exported(platform_ids):
    """{platform_id: date du zip pour e-reo qui l'a emporté depuis le dernier import} (ExportedItem)."""
    from .models import ExportedItem
    from .platform_package import awaiting_import, last_import_at

    # Seulement les exports pas encore vus par un import (un export n'est pas un import).
    last = last_import_at()
    return {pid: at for pid, at in ExportedItem.objects.filter(item_id__in=[p for p in platform_ids if p])
            .values_list("item_id", "exported_at") if awaiting_import(at, last)}


def _licence_warning(a):
    from . import licence

    try:
        return licence.warning(a.hanzi, a.french)
    except Exception:   # a help, never a reason to fail
        return ""


def _addition_json(a, on_platform=None, exported=None):
    if on_platform is None:
        on_platform = on_platform_ids([a.platform_id])
    if exported is None:
        exported = _exported([a.platform_id])
    sent = exported.get(a.platform_id)
    return {
        "id": a.id,
        "kind": a.kind,
        "status": a.status,
        "hanzi": a.hanzi,
        "pinyin": a.pinyin,
        "french": a.french,
        "english": a.english,
        "themes": a.themes,
        "observations": a.observations,
        "source": a.source,
        "input_text": a.input_text,
        "word_type": a.word_type,
        "platform_id": a.platform_id,
        # Validé et reçu par la plateforme (dernier import) : déjà dans le lexique.
        "on_platform": a.status == LexiconAddition.STATUS_VALIDATED and a.platform_id in on_platform,
        # Parti dans un zip pour e-reo depuis sa dernière modification : en attente de l'import.
        "exported_at": sent.isoformat() if sent and sent >= a.updated_at else None,
        "created_by": a.created_by.username if a.created_by else "",
        "by_ai": bool(a.created_by and a.created_by.username == AI_USERNAME),
        "ai_pending": a.ai_pending,
        # ⚠ French too close to a licensed source's definition of this word (licence.py).
        "licence": _licence_warning(a),
        "updated_by": a.updated_by.username if a.updated_by else "",
        "created_at": a.created_at.isoformat(),
        "updated_at": a.updated_at.isoformat(),
    }


def _known_themes():
    """Theme names already used in the lexicon, for the form's suggestions."""
    names = set()
    for model in (Word, Expression):
        for category in model.objects.exclude(category=None).values_list("category", flat=True).distinct():
            names.update(n.strip() for n in category.split(",") if n.strip())
    return sorted(names, key=str.lower)


# What an addition needs before it can be validated (« Validé »).
REQUIRED_FIELDS = (("hanzi", "caractères"), ("pinyin", "pinyin"), ("french", "français"), ("english", "anglais"))


def missing_fields(addition):
    """The labels of the required fields still empty (or a pinyin still
    unsure: « / » between readings, « ? » for an unknown one)."""
    out = [label for field, label in REQUIRED_FIELDS if not (getattr(addition, field) or "").strip()]
    # A «…» block is text: its « ? » is no unsure reading.
    if "pinyin" not in [f for f, _ in REQUIRED_FIELDS if not (getattr(addition, f) or "").strip()] \
            and re.search(r"[/?]", re.sub(r"«[^»]*»?", "", addition.pinyin)):
        out.append("pinyin sûr")
    return out


# An incomplete addition stays a draft: neither proposed nor validated.
COMPLETE_STATUSES = (LexiconAddition.STATUS_REVIEW, LexiconAddition.STATUS_VALIDATED)


def incomplete_refused(addition, status):
    if status in COMPLETE_STATUSES:
        missing = missing_fields(addition)
        if missing:
            what = "valider" if status == LexiconAddition.STATUS_VALIDATED else "proposer à la validation"
            return f"Incomplet, impossible de {what} « {addition.hanzi} » : il manque {', '.join(missing)}."
    return None


def clean_word_type(value):
    """Shown « (emprunt anglais) » after the hakka: no parenthesis of its own."""
    return " ".join(str(value or "").replace("(", " ").replace(")", " ").split())[:60]


def lock_translations(addition):
    """An onomatopoeia: its French and English say so, whatever was typed."""
    if addition.word_type.lower() == LexiconAddition.ONOMATOPOEIA:
        for field, value in LexiconAddition.ONOMATOPOEIA_TRANSLATIONS.items():
            setattr(addition, field, value)


# Le contenu d'un ajout : le hakka (caractères -- le maillage d'une expression,
# un mot par espace -- et lecture), le français, l'anglais. Le modifier rouvre
# l'examen : un ajout validé ou rejeté repasse « À valider », et les visas
# (favorables ou défavorables), donnés sur l'ancien contenu, sont retirés.
CONTENT_FIELDS = {"hanzi": "caractères", "pinyin": "lecture", "french": "français", "english": "anglais"}


def content_of(addition):
    return {f: " ".join((getattr(addition, f) or "").split()) for f in CONTENT_FIELDS}


def content_changes(before, addition):
    """Les champs du contenu modifiés depuis `before` (content_of) ; le
    maillage compte : « 屋家 » -> « 屋 家 » est une modification."""
    after = content_of(addition)
    return [f for f in CONTENT_FIELDS if before[f] != after[f]]


def reopen(addition, before):
    """Après une modification du contenu : l'ajout validé ou rejeté repasse
    « À valider » (sans l'enregistrer) ; renvoie (champs modifiés, ancien
    statut s'il a changé)."""
    changed = content_changes(before, addition)
    if changed and addition.status in (LexiconAddition.STATUS_VALIDATED, LexiconAddition.STATUS_REJECTED):
        old = addition.status
        addition.status = LexiconAddition.STATUS_REVIEW
        return changed, old
    return changed, None


def withdraw_visas(addition):
    """Les visas de l'ajout retirés ; renvoie leur nombre."""
    deleted, _ = Visa.objects.filter(target_type=Visa.TARGET_ADDITION, target_key=str(addition.id)).delete()
    return deleted


def reopen_warning(addition, changed, old_status, visas):
    """Le message d'avertissement, ou "" quand rien n'a été rouvert."""
    if not changed or not (old_status or visas):
        return ""
    labels = dict(LexiconAddition.STATUS_CHOICES)
    what = ", ".join(CONTENT_FIELDS[f] for f in changed)
    parts = []
    if old_status:
        parts.append(f"« {addition.hanzi} » n'est plus {labels[old_status].lower()} : il repasse « À valider »")
    if visas:
        parts.append(f"{visas} visa{'s' if visas > 1 else ''} retiré{'s' if visas > 1 else ''} (donné{'s' if visas > 1 else ''} sur l'ancien contenu)")
    return f"⚠ Modification ({what}) : " + " ; ".join(parts) + "."


def _apply_payload(addition, payload):
    """Copies the known fields from a JSON payload onto `addition`; returns
    an error message, or None when everything is valid."""
    if "kind" in payload:
        if payload["kind"] not in KINDS:
            return "Type invalide."
        addition.kind = payload["kind"]
    if "status" in payload:
        if payload["status"] not in STATUSES:
            return "Statut invalide."
        addition.status = payload["status"]
        addition.ai_pending = False
    for field in EDITABLE_FIELDS:
        if field in payload:
            value = payload[field]
            if not isinstance(value, str):
                return f"'{field}' doit être une chaîne."
            if field == "hanzi":
                # Punctuation in the characters: the Chinese mark (，。？), whatever was typed.
                value = normalize_punctuation(" ".join(value.split()))
            elif field == "pinyin":
                # ...and the Latin one (, . ?) in the pinyin, as on the platform.
                value = " ".join(tok.replace("…", "...").translate(REVERSE_PUNCT_MAP) if _PUNCT_ONLY_TOKEN_RE.match(tok) else tok
                                 for tok in value.split())
                # Always in Wenfa's pinyin: si1 -> xi1, sit7 -> xit5, zhug5 -> zhuk5 (pinyin_rules).
                value, _fixes = pinyin_rules.normalize(value)
            elif field == "word_type":
                value = clean_word_type(value)
            else:
                value = value.strip()
            setattr(addition, field, value)
    if addition.kind == LexiconAddition.KIND_WORD:
        # A word never contains a space (an expression has one per word), nor any punctuation.
        addition.hanzi = punctuation.strip_word(addition.hanzi)
        addition.pinyin = punctuation.strip_word(addition.pinyin, pinyin=True)
        lock_translations(addition)
    else:
        addition.word_type = ""          # an expression is no word: no type
        # Each punctuation mark its own token of the maillage: no word of the expression holds one.
        addition.hanzi, addition.pinyin = punctuation.split_expression(addition.hanzi, addition.pinyin)
    if not addition.hanzi:
        return "Les caractères sont obligatoires."
    if "/" in addition.pinyin:
        # A character read several ways (zung1/zhung1): its reading must be chosen.
        return "Choisissez une seule lecture pour chaque caractère (pas de « / » dans le pinyin)."
    return None


MAX_NEW_WORDS = 30


def _save_with_new_words(request, addition, payload):
    """Saves `addition` and, for an expression, the unknown words typed
    along with it (payload["new_words"]: [{hanzi, pinyin, french}]), as
    word additions with the same status -- all or nothing. Each word may
    carry its own english and themes (else the expression's themes).
    A word already proposed (same hanzi and pinyin, not rejected) is
    reused rather than added twice. Returns (words, error message)."""
    new_words = payload.get("new_words") or []
    if not isinstance(new_words, list) or len(new_words) > MAX_NEW_WORDS:
        return None, "Liste de mots à ajouter invalide."
    if new_words and addition.kind != LexiconAddition.KIND_EXPRESSION:
        return None, "Seule une expression peut ajouter des mots."
    prepared = []
    for item in new_words:
        if not isinstance(item, dict) or not all(isinstance(item.get(k, ""), str)
                                                 for k in ("hanzi", "pinyin", "french", "english", "themes", "word_type")):
            return None, "Mot à ajouter mal formé."
        # A word holds no punctuation: « 屋家， » is the word 屋家; a mark alone is no word.
        hanzi = punctuation.strip_word(item.get("hanzi", ""))
        pinyin = punctuation.strip_word(item.get("pinyin", ""), pinyin=True)
        if not hanzi and punctuation.is_punct("".join(item.get("hanzi", "").split())):
            continue
        if not hanzi:
            return None, "Un mot à ajouter n'a pas de caractères."
        word = LexiconAddition(kind=LexiconAddition.KIND_WORD, hanzi=hanzi, pinyin=pinyin,
                               french=item.get("french", "").strip(), english=item.get("english", "").strip(),
                               word_type=clean_word_type(item.get("word_type", "")))
        lock_translations(word)
        prepared.append((hanzi, pinyin, word.french, word.english, item.get("themes", "").strip(), word.word_type))
        # Proposed (or validated) with the expression: complete like any addition.
        message = incomplete_refused(word, addition.status)
        if message and not (LexiconAddition.objects.filter(kind=LexiconAddition.KIND_WORD, hanzi=hanzi, pinyin=pinyin)
                            .exclude(status=LexiconAddition.STATUS_REJECTED).exists()):
            return None, message

    words = []
    with transaction.atomic():
        addition.save()
        for hanzi, pinyin, french, english, themes, word_type in prepared:
            existing = (LexiconAddition.objects.filter(kind=LexiconAddition.KIND_WORD, hanzi=hanzi, pinyin=pinyin)
                        .exclude(status=LexiconAddition.STATUS_REJECTED).first())
            if existing:
                words.append(existing)
                continue
            words.append(LexiconAddition.objects.create(
                kind=LexiconAddition.KIND_WORD, status=addition.status, hanzi=hanzi, pinyin=pinyin, french=french,
                english=english[:300], themes=(themes or addition.themes)[:200], word_type=word_type,
                observations=f"Ajouté avec l'expression « {addition.hanzi} ».",
                created_by=request.user, updated_by=request.user,
            ))
    return words, None


def _read_json(request):
    try:
        return json.loads(request.body.decode("utf-8")), None
    except (json.JSONDecodeError, UnicodeDecodeError):
        return None, JsonResponse({"error": "JSON invalide."}, status=400)


@xframe_options_sameorigin   # dans le cadre « ✎ Saisir » du Parcours (même site seulement)
def saisie(request):
    if not is_editor(request.user):
        return _deny(request)
    from .views import get_all_data  # same lexicon data as the converter page

    context = get_all_data()
    context.update({
        "title": "Saisie",
        "page": "saisie",
        # ?cadre=1 : dans le Parcours (pastille « ✎ Saisir »), sans en-tête,
        # onglets, brouillons, suggestions IA ni import.
        "embed": request.GET.get("cadre") == "1",
        "word_types": LexiconAddition.WORD_TYPES,
        "known_themes": _known_themes(),
        "status_labels": dict(LexiconAddition.STATUS_CHOICES),
        "ai_enabled": ai_enabled(),
        "themes": _ai_themes(),
    })
    return render(request, "hakkadbapp/saisie.html", context)


def _ai_themes():
    from .assistant import _themes

    return _themes()


def validation(request):
    """What was proposed, to validate or reject (no lexicon data needed:
    editing goes back to the Saisie form)."""
    if not is_editor(request.user):
        return _deny(request)
    from .platform_corrections import open_count

    return render(request, "hakkadbapp/validation.html", {
        "title": "Ajouts",
        "page": "validation",
        "ereo_count": open_count(),
        # Drafts live on the Saisie page.
        "status_choices": [c for c in LexiconAddition.STATUS_CHOICES if c[0] != LexiconAddition.STATUS_DRAFT],
        "status_labels": dict(LexiconAddition.STATUS_CHOICES),
    })


@gzip_page
@editor_required
def lexicon_data(request):
    """The lexicon's readings and words (components/data.html), alone: the
    Suivi page loads them the first time a hakka is edited there, to read
    the Saisie text as the Saisie does (SaisieEntry). Editors only, reads
    included (editor_required lets any GET through)."""
    from django.db.models import Prefetch

    if not is_editor(request.user):
        return JsonResponse({"error": "Réservé aux éditeurs."}, status=403)

    from .models import Pronunciation, WordPronunciation

    word_prons = WordPronunciation.objects.select_related("pronunciation__initial", "pronunciation__final",
                                                          "pronunciation__tone")
    response = render(request, "hakkadbapp/components/data.html", {
        "pronunciations": Pronunciation.objects.select_related("initial", "final", "tone").all(),
        "words": Word.objects.prefetch_related(Prefetch("wordpronunciation_set", queryset=word_prons)),
    })
    response["Cache-Control"] = "private, max-age=300"
    return response


def drafts(request):
    """« Brouillons » is now the first step of the Suivi page."""
    from django.shortcuts import redirect
    from django.urls import reverse

    return redirect(reverse("validation") + "?etape=brouillons")


def ai_suggestions(request):
    """« Suggestions IA » is now a panel of the Saisie page."""
    if not is_editor(request.user):
        return _deny(request)
    return redirect(reverse("saisie") + "?import=ia")


def input_guide(request):
    """The input syntax, for members with little computer experience."""
    return render(request, "hakkadbapp/guide_saisie.html", {"title": "Guide de saisie", "page": "guide_saisie"})


def document_import(request):
    """« Importer » is now a panel of the Saisie page."""
    if not is_editor(request.user):
        return _deny(request)
    return redirect(reverse("saisie") + "?import=document")


@editor_required
def additions_api(request):
    """GET: every addition. POST: create one from a JSON payload."""
    if not is_editor(request.user):
        return JsonResponse({"error": "Connexion requise."}, status=403)

    if request.method == "POST":
        payload, error = _read_json(request)
        if error:
            return error
        addition = LexiconAddition(created_by=request.user, updated_by=request.user)
        message = _apply_payload(addition, payload)
        if message:
            return JsonResponse({"error": message}, status=400)
        message = status_change_refused(request.user, LexiconAddition.STATUS_DRAFT, addition.status)
        if message:
            return JsonResponse({"error": message}, status=403)
        message = incomplete_refused(addition, addition.status)
        if message:
            return JsonResponse({"error": message}, status=400)
        words, message = _save_with_new_words(request, addition, payload)
        if message:
            return JsonResponse({"error": message}, status=400)
        return JsonResponse({"ok": True, "addition": _addition_json(addition),
                             "words": _additions_json(words)}, status=201)

    additions = LexiconAddition.objects.select_related("created_by", "updated_by")
    return JsonResponse({"additions": _additions_json(additions)})


@require_POST
@editor_required
def addition_update(request, addition_id):
    addition = get_object_or_404(LexiconAddition, id=addition_id)
    payload, error = _read_json(request)
    if error:
        return error
    old_status = addition.status
    before = content_of(addition)
    message = _apply_payload(addition, payload)
    if message:
        return JsonResponse({"error": message}, status=400)
    message = status_change_refused(request.user, old_status, addition.status)
    if message:
        return JsonResponse({"error": message}, status=403)
    message = incomplete_refused(addition, addition.status) if addition.status != old_status else None
    if message:
        return JsonResponse({"error": message}, status=400)
    # Contenu modifié : de nouveau à examiner (après les droits : c'est la
    # modification qui rouvre, pas une décision de celui qui modifie).
    changed, reopened = reopen(addition, before)
    addition.updated_by = request.user
    with transaction.atomic():
        words, message = _save_with_new_words(request, addition, payload)
        if message:
            return JsonResponse({"error": message}, status=400)
        visas = withdraw_visas(addition) if changed else 0
    return JsonResponse({"ok": True, "addition": _addition_json(addition), "words": _additions_json(words),
                         "warning": reopen_warning(addition, changed, reopened, visas),
                         "visas_withdrawn": visas})


@require_POST
@editor_required
def addition_delete(request, addition_id):
    addition = get_object_or_404(LexiconAddition, id=addition_id)
    message = delete_refused(request.user, [addition])
    if message:
        return JsonResponse({"error": message}, status=403)
    addition.delete()
    Visa.objects.filter(target_type=Visa.TARGET_ADDITION, target_key=str(addition_id)).delete()
    return JsonResponse({"ok": True})


MAX_BULK = 500

OCCURRENCES_SHOWN = 8
_TOKEN_NOISE_RE = re.compile(r"\([^()]*\)|:\S*|[，。、；：？！…,.;:?!«»\"“”‘’'()（）\-]")


def _word_tokens(text):
    """The words of an expression's maillage, as their simplified form:
    « 若 爸爸(ba1ba1) 在 屋家:maison 么 ? » -> {若, 爸爸, 在, 屋家, 么}."""
    from .models import to_simp
    out = set()
    for token in str(text or "").split():
        core = _TOKEN_NOISE_RE.sub("", token)
        if core:
            out.add(to_simp(core))
    return out


def occurrences(hanzi):
    """The expressions holding the word `hanzi` (one of their words, in
    any form, 屋家 = 屋傢): the lexicon's and the additions' (not rejected).
    {"lexicon": {"count", "items": [{hanzi, rendering, french}]},
     "additions": {"count", "items": [{id, hanzi, pinyin, french, status}]}}"""
    from .models import to_simp
    word = to_simp("".join(str(hanzi or "").split()))
    if not word:
        return {"lexicon": {"count": 0, "items": []}, "additions": {"count": 0, "items": []}}
    # A first cut in the database (any character of the word), the words compared here.
    lexicon = [e for e in Expression.objects.filter(text__contains=word[0]).only("text", "rendering", "french")
               if word in _word_tokens(e.text)]
    adds = [a for a in LexiconAddition.objects.filter(kind=LexiconAddition.KIND_EXPRESSION)
            .exclude(status=LexiconAddition.STATUS_REJECTED).filter(hanzi__contains=word[0])
            .only("id", "hanzi", "pinyin", "french", "status")
            if word in _word_tokens(a.hanzi)]
    return {
        "lexicon": {"count": len(lexicon), "items": [
            {"hanzi": _shown_hanzi(e), "rendering": e.rendering or "", "french": e.french or ""}
            for e in lexicon[:OCCURRENCES_SHOWN]]},
        "additions": {"count": len(adds), "items": [
            {"id": a.id, "hanzi": a.hanzi, "pinyin": a.pinyin, "french": a.french, "status": a.status}
            for a in adds[:OCCURRENCES_SHOWN]]},
    }


def _shown_hanzi(expression):
    """The characters of an expression as the platform shows them: the hanzi
    half of its rendering, else its words without readings nor senses."""
    from .text_to_words import split_rendering
    hanzi = split_rendering(expression.rendering or "")[1]
    return hanzi or "".join(_TOKEN_NOISE_RE.sub("", t) for t in (expression.text or "").split())


@editor_required
def additions_occurrences(request):
    """GET ?hanzi=屋家: the expressions holding that word (occurrences())."""
    if not is_editor(request.user):
        return JsonResponse({"error": "Réservé aux éditeurs."}, status=403)
    hanzi = request.GET.get("hanzi", "")[:40]
    return JsonResponse({"hanzi": hanzi, **occurrences(hanzi)}, json_dumps_params={"ensure_ascii": False})

# ---- Le sens des mots d'une expression (diaporama) ------------------------------------------

_SENSE_INDEX = {"at": 0, "index": None}
SENSE_TTL = 300


_SUPERSCRIPTS = str.maketrans("⁰¹²³⁴⁵⁶⁷⁸⁹", "0123456789")


def _reading_key(pinyin):
    """« wuk⁵ ka¹ », « wuk5ka1 » -> « wuk5ka1 » : les lectures comparées sans espaces ni exposants."""
    return re.sub(r"[\s'’_-]", "", (pinyin or "").lower().translate(_SUPERSCRIPTS))


def _sense_index():
    """{caractères simplifiés: [{pinyin, french, english}]} : les mots du
    lexique, relus toutes les 5 minutes au plus."""
    import time

    from .assistant import _norm, _word_rows

    if _SENSE_INDEX["index"] is None or time.time() - _SENSE_INDEX["at"] > SENSE_TTL:
        index = {}
        for w, hanzi, pinyin in _word_rows():
            index.setdefault(_norm(hanzi), []).append(
                {"pinyin": pinyin.translate(_SUPERSCRIPTS), "french": w.french or "", "english": w.english or "", "from": "lexique"})
        _SENSE_INDEX.update(at=time.time(), index=index)
    return _SENSE_INDEX["index"]


def word_senses(words):
    """Pour chaque mot {hanzi, pinyin} d'un maillage : tous les sens connus de
    ces caractères (le lexique, puis les mots ajoutés non rejetés), chacun
    marqué `same` quand sa lecture est celle du maillage -- les homonymes
    (mêmes caractères, autre lecture ou autre sens) restent à côté pour
    vérifier le découpage."""
    from .assistant import _norm

    index = _sense_index()
    keys = {_norm(w["hanzi"]) for w in words}
    added = {}
    for a in (LexiconAddition.objects.filter(kind=LexiconAddition.KIND_WORD)
              .exclude(status=LexiconAddition.STATUS_REJECTED).only("id", "hanzi", "pinyin", "french", "english", "status")):
        k = _norm("".join(a.hanzi.split()))
        if k in keys:
            added.setdefault(k, []).append({"pinyin": a.pinyin, "french": a.french, "english": a.english,
                                            "from": "ajout", "status": a.status, "id": a.id})
    out = []
    for w in words:
        k = _norm(w["hanzi"])
        reading = _reading_key(w["pinyin"])
        senses = [{**s, "same": bool(reading) and _reading_key(s["pinyin"]) == reading}
                  for s in index.get(k, []) + added.get(k, [])]
        senses.sort(key=lambda s: (not s["same"], s["from"] != "lexique"))
        out.append({"hanzi": w["hanzi"], "pinyin": w["pinyin"], "senses": senses})
    return out


MAX_SENSE_WORDS = 80


@require_POST
@editor_required
def additions_word_senses(request):
    """{words: [{hanzi, pinyin}]} -> {words: [{hanzi, pinyin, senses}]} (word_senses)."""
    payload, error = _read_json(request)
    if error:
        return error
    words = payload.get("words") if isinstance(payload, dict) else None
    if not isinstance(words, list) or len(words) > MAX_SENSE_WORDS or not all(
            isinstance(w, dict) and isinstance(w.get("hanzi"), str) and isinstance(w.get("pinyin", ""), str) for w in words):
        return JsonResponse({"error": "Liste de mots invalide."}, status=400)
    words = [{"hanzi": w["hanzi"].strip()[:20], "pinyin": w.get("pinyin", "").strip()[:60]} for w in words if w["hanzi"].strip()]
    return JsonResponse({"words": word_senses(words)}, json_dumps_params={"ensure_ascii": False})


# Decided additions: only a validator may delete them.
DECIDED_STATUSES = (LexiconAddition.STATUS_VALIDATED, LexiconAddition.STATUS_REJECTED)


def delete_refused(user, additions):
    """A message when `user` may not delete one of `additions` (a validated
    or rejected one, unless a validator), else None."""
    if is_validator(user):
        return None
    decided = [a for a in additions if a.status in DECIDED_STATUSES]
    if decided:
        return ("Seuls les validateurs peuvent supprimer un ajout validé ou rejeté"
                f" ({', '.join(a.hanzi for a in decided[:5])}{'…' if len(decided) > 5 else ''}).")
    return None


SYLLABLE_RE = re.compile(r"[^\s\d⁰¹²³⁴⁵⁶⁷⁸]+[\d⁰¹²³⁴⁵⁶⁷⁸]")
HAN_CHAR_RE = re.compile(r"[\u3400-\u9fff\U00020000-\U0002ffff]")


def toggle_kind(addition, known):
    """Word <-> expression, in place; returns an error message or None.
    An expression becomes one word (no spaces); a word becomes an expression
    split into the lexicon's words (`known`), its pinyin split the same way
    when it has one syllable per character. The text typed in the Saisie no
    longer applies."""
    from .importer import segment

    if addition.kind == LexiconAddition.KIND_EXPRESSION:
        joined = "".join(addition.hanzi.split())
        if not all(HAN_CHAR_RE.fullmatch(c) for c in joined):
            return f"« {addition.hanzi} » contient de la ponctuation ou d'autres signes : un mot ne peut pas en avoir."
        addition.kind = LexiconAddition.KIND_WORD
        addition.hanzi, addition.pinyin = joined, "".join(addition.pinyin.split())
    else:
        addition.kind = LexiconAddition.KIND_EXPRESSION
        hanzi = "".join(addition.hanzi.split())
        addition.hanzi = segment(hanzi, known)
        syllables = SYLLABLE_RE.findall(addition.pinyin)
        if len(syllables) == len(hanzi) and "".join(syllables) == "".join(addition.pinyin.split()):
            parts, at = [], 0
            for token in addition.hanzi.split():
                parts.append("".join(syllables[at:at + len(token)]))
                at += len(token)
            addition.pinyin = " ".join(parts)
    addition.input_text = ""
    return None


@require_POST
@editor_required
def additions_rename_source(request):
    """POST {old, new}: the source renamed on every addition that has it
    (and in the import notes that name it). A name already used merges."""
    payload, error = _read_json(request)
    if error:
        return error
    old = payload.get("old") if isinstance(payload, dict) else None
    new = payload.get("new") if isinstance(payload, dict) else None
    if not isinstance(old, str) or not isinstance(new, str) or not old.strip():
        return JsonResponse({"error": "Demande invalide."}, status=400)
    new = " ".join(new.split())[:200]
    if not new:
        return JsonResponse({"error": "Le nouveau nom est vide."}, status=400)
    additions = list(LexiconAddition.objects.filter(source=old).select_related("created_by", "updated_by"))
    if not additions:
        return JsonResponse({"error": "Cette source n'existe plus : rechargez la page."}, status=404)
    with transaction.atomic():
        for a in additions:
            a.source = new
            a.observations = a.observations.replace(f"source : {old}.", f"source : {new}.")
            a.updated_by = request.user
            a.save(update_fields=["source", "observations", "updated_by", "updated_at"])
    return JsonResponse({"ok": True, "additions": _additions_json(additions)})


# « Garder tel quel » in the « Lectures à vérifier » panel: the reading isn't reported again.
KEPT_READING = "Lecture gardée telle quelle après vérification : {}."


def pinyin_report(addition):
    """What « Vérifier le pinyin » says of one addition, without changing
    it: {id, hanzi, pinyin, proposed (Wenfa's pinyin where the rule leaves no
    doubt, '' if nothing to change), fixes, problems (of the reading as it
    is), proposed_problems (left after the proposal), kept}. A reading an
    editor chose to keep as it is counts as checked."""
    pinyin = addition.pinyin or ""
    fixed, fixes = pinyin_rules.normalize(pinyin)
    kept = bool(pinyin.strip()) and KEPT_READING.format(pinyin) in (addition.observations or "")
    return {"id": addition.id, "hanzi": addition.hanzi, "pinyin": pinyin, "kept": kept,
            "proposed": fixed if fixes and not kept else "", "fixes": [] if kept else fixes,
            "problems": [] if kept else (pinyin_rules.violations(pinyin) if pinyin.strip() else ["lecture vide"]),
            "proposed_problems": pinyin_rules.violations(fixed) if fixes and not kept else []}


def set_pinyin(addition, user, pinyin=None, keep=False):
    """An item of the « Lectures à vérifier » panel settled: `keep` the
    reading as it is (noted, never reported again), or the reading
    `pinyin` (set in Wenfa's pinyin, the change noted in the observations)."""
    old = addition.pinyin or ""
    if keep:
        note = KEPT_READING.format(old)
    else:
        new, _fixes = pinyin_rules.normalize(" ".join(str(pinyin or "").split()))
        if addition.kind == LexiconAddition.KIND_WORD:
            new = "".join(new.split())
        if new == old:
            return addition
        addition.pinyin = new
        note = f"Lecture corrigée après vérification : {old or '(vide)'} → {new}."
    addition.observations = f"{(addition.observations or '').strip()} {note}".strip()
    addition.updated_by = user
    if keep:
        addition.save(update_fields=["observations", "updated_by", "updated_at"])
        return addition
    # Une lecture corrigée : l'ajout repasse « À valider », ses visas retirés.
    if addition.status in (LexiconAddition.STATUS_VALIDATED, LexiconAddition.STATUS_REJECTED):
        addition.status = LexiconAddition.STATUS_REVIEW
    addition.save(update_fields=["pinyin", "observations", "status", "validated_at", "updated_by", "updated_at"])
    addition.visas_withdrawn = withdraw_visas(addition)
    return addition


def _bulk_warning(additions, statuses):
    """L'avertissement d'une modification en lot : les ajouts repassés
    « À valider » et les visas retirés, ou ""."""
    reopened = [a for a in additions if statuses[a.id] != a.status]
    visas = sum(getattr(a, "visas_withdrawn", 0) for a in additions)
    parts = []
    if reopened:
        names = ", ".join(a.hanzi for a in reopened[:5]) + ("…" if len(reopened) > 5 else "")
        parts.append(f"{len(reopened)} ajout(s) repassé(s) « À valider » ({names})")
    if visas:
        parts.append(f"{visas} visa(s) retiré(s)")
    return "⚠ Contenu modifié : " + " ; ".join(parts) + "." if parts else ""


@require_POST
@editor_required
def additions_bulk(request):
    """The rows ticked on the Validation page, all or nothing:
    {"ids": [...], "status": "validated"} changes their status,
    {"ids": [...], "action": "delete"} deletes them,
    {"ids": [...], "action": "toggle-kind"} turns words into expressions and back,
    {"ids": [...], "action": "check-pinyin"} sets their readings in Wenfa's
    pinyin where the rule leaves no doubt and reports the rest."""
    payload, error = _read_json(request)
    if error:
        return error
    ids = payload.get("ids") if isinstance(payload, dict) else None
    if (not isinstance(ids, list) or not ids or len(ids) > MAX_BULK
            or not all(isinstance(i, int) and not isinstance(i, bool) for i in ids)):
        return JsonResponse({"error": "Sélection invalide."}, status=400)
    additions = list(LexiconAddition.objects.filter(id__in=ids).select_related("created_by", "updated_by"))
    if len(additions) != len(set(ids)):
        return JsonResponse({"error": "Certains ajouts n'existent plus : rechargez la page."}, status=404)

    if payload.get("action") == "delete":
        message = delete_refused(request.user, additions)
        if message:
            return JsonResponse({"error": message}, status=403)
        with transaction.atomic():
            LexiconAddition.objects.filter(id__in=ids).delete()
            Visa.objects.filter(target_type=Visa.TARGET_ADDITION, target_key__in=[str(i) for i in ids]).delete()
        return JsonResponse({"ok": True, "deleted": sorted(set(ids))})

    if payload.get("action") == "check-pinyin":
        # A report only: nothing changes until an editor settles each item.
        report = [r for r in map(pinyin_report, additions)]
        return JsonResponse({"ok": True, "report": report})

    if payload.get("action") in ("set-pinyin", "apply-pinyin"):
        # « Lectures à vérifier »: one reading corrected or kept as it is
        # ({ids: [id], pinyin} / {ids: [id], keep: true}), or the proposals
        # of these additions applied ({ids}). A decided addition only by a validator.
        decided = (LexiconAddition.STATUS_VALIDATED, LexiconAddition.STATUS_REJECTED)
        if not is_validator(request.user) and any(a.status in decided for a in additions):
            return JsonResponse({"error": "Seuls les validateurs peuvent modifier un ajout validé ou rejeté."}, status=403)
        if payload["action"] == "set-pinyin":
            if len(additions) != 1 or not (payload.get("keep") is True or isinstance(payload.get("pinyin"), str)):
                return JsonResponse({"error": "Demande invalide."}, status=400)
        statuses = {a.id: a.status for a in additions}
        with transaction.atomic():
            for a in additions:
                if payload["action"] == "apply-pinyin":
                    proposed = pinyin_report(a)["proposed"]
                    if proposed:
                        set_pinyin(a, request.user, proposed)
                else:
                    set_pinyin(a, request.user, payload.get("pinyin"), keep=payload.get("keep") is True)
        return JsonResponse({"ok": True, "additions": _additions_json(additions),
                             "report": [pinyin_report(a) for a in additions],
                             "warning": _bulk_warning(additions, statuses)})

    if payload.get("action") == "toggle-kind":
        from .assistant import known_words

        decided = (LexiconAddition.STATUS_VALIDATED, LexiconAddition.STATUS_REJECTED)
        if not is_validator(request.user) and any(a.status in decided for a in additions):
            return JsonResponse({"error": "Seuls les validateurs peuvent modifier un ajout validé ou rejeté."}, status=403)
        known = known_words(include_additions=False)
        statuses = {a.id: a.status for a in additions}
        with transaction.atomic():
            for addition in additions:
                before = content_of(addition)
                message = toggle_kind(addition, known)
                if message:
                    transaction.set_rollback(True)
                    return JsonResponse({"error": message}, status=400)
                # Le maillage change (屋家 <-> 屋 家) : de nouveau à examiner.
                changed, _old = reopen(addition, before)
                addition.updated_by = request.user
                addition.save(update_fields=["kind", "hanzi", "pinyin", "input_text", "status", "validated_at",
                                             "updated_by", "updated_at"])
                addition.visas_withdrawn = withdraw_visas(addition) if changed else 0
        return JsonResponse({"ok": True, "additions": _additions_json(additions),
                             "warning": _bulk_warning(additions, statuses)})

    status = payload.get("status")
    if status not in STATUSES:
        return JsonResponse({"error": "Statut invalide."}, status=400)
    refused = next((m for m in (status_change_refused(request.user, a.status, status) for a in additions) if m), None)
    if refused:
        return JsonResponse({"error": refused}, status=403)
    incomplete = [a for a in additions if a.status != status and incomplete_refused(a, status)]
    if incomplete:
        names = ", ".join(f"{a.hanzi} ({', '.join(missing_fields(a))})" for a in incomplete[:5])
        what = "valider" if status == LexiconAddition.STATUS_VALIDATED else "proposer à la validation"
        return JsonResponse({"error": f"Incomplet, impossible de {what} : {names}{'…' if len(incomplete) > 5 else ''}."}, status=400)
    with transaction.atomic():
        for addition in additions:
            addition.status = status
            addition.ai_pending = False      # sorted by a person (« Suggestions IA » → Brouillons)
            addition.updated_by = request.user
            addition.save(update_fields=["status", "ai_pending", "updated_by", "updated_at"])
    return JsonResponse({"ok": True, "additions": _additions_json(additions)})
