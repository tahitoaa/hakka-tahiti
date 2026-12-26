"""« Relecture des phrases » (section Grammaire) : les phrases de « La phrase
qui pousse » (syntax_game.py), relues par les membres avant les apprenants.

Le même circuit que les ajouts (visas.py) :
1. chaque éditeur donne son visa, 👍 ou 👎 avec la raison ;
2. il peut corriger la phrase : elle repasse « À relire », et les visas donnés
   sur l'ancien contenu sont retirés ;
3. un validateur valide ou rejette. Seules les phrases validées sont dans le
   jeu des apprenants.

    GET  /grammaire/relecture/               la page (phrase_review.html, PhraseReview.js)
    GET  /api/grammaire/relecture            {stages, can_decide}
    POST /api/grammaire/relecture/corriger   {key, text, french}
    POST /api/grammaire/relecture/decision   {keys, status, approved_only}

`key` est syntax_game.phrase_key du contenu affiché : si quelqu'un l'a corrigé
entre-temps, elle n'existe plus et la demande est refusée. Une construction
« review » du parcours n'est montrée qu'au propriétaire, comme dans le jeu."""
from django.db import transaction
from django.http import HttpResponseForbidden, JsonResponse
from django.shortcuts import render
from django.utils import timezone
from django.views.decorators.gzip import gzip_page
from django.views.decorators.http import require_GET, require_POST

from . import syntax_game
from .learning import lexicon
from .models import PhraseReview, Visa
from .permissions import editor_required, is_editor, is_owner, is_validator
from .sounds import urls_by_id
from .visas import _read, _user

CHANGED = "Cette phrase a changé entre-temps : rechargez la page."
MAX_WORDS = 12


def _bad(message, status=400):
    return JsonResponse({"error": message}, status=status)


def _visible(data, user):
    """Le parcours, sans les constructions que `user` ne voit pas."""
    owner = is_owner(user)
    return {**data, "stages": [{**stage, "structures": [s for s in stage["structures"] if owner or not s.get("review")]}
                               for stage in data["stages"]]}


def visible_phrases(user):
    """{clé du contenu: (id de construction, phrase)} : ce que `user` peut relire."""
    return {p["key"]: (structure, p)
            for structure, phrases in syntax_game.current_phrases(_visible(syntax_game.seed(), user)).items() for p in phrases}


def _decision(review):
    decided = review and review.status != PhraseReview.STATUS_REVIEW
    return {"status": review.status if review else PhraseReview.STATUS_REVIEW,
            "decided_by": _user(review.decided_by) if decided else ""}


def listing(user):
    data = _visible(syntax_game.seed(), user)
    lexicon_words = lexicon(urls_by_id()).values()
    phrases = syntax_game.current_phrases(data)
    words = syntax_game._words(data["words"], lexicon_words)
    syntax_game.add_lexicon_words(words, data["words"], lexicon_words, [p["text"] for found in phrases.values() for p in found])

    def phrase_json(p):
        review = p["review"]
        # Un mot sans lecture reste affiché : la phrase est à relire, même si le jeu ne peut pas encore la montrer.
        return {"key": p["key"], "text": p["text"], "french": p["french"], **_decision(review),
                "words": [words.get(k) or {"simp": k, "trad": k, "pinyin": "", "french": "", "missing": True} for k in p["text"].split()],
                "seed": {"text": p["seed"][0], "french": p["seed"][1]} if (p["text"], p["french"]) != p["seed"] else None,
                "corrected_by": _user(review.corrected_by) if review else ""}

    return [{"title": stage["title"], "structures": [
        {"id": s["id"], "title": s["title"], "review": bool(s.get("review")), "phrases": [phrase_json(p) for p in phrases[s["id"]]]}
        for s in stage["structures"]]} for stage in data["stages"] if stage["structures"]]


def page(request):
    if not is_editor(request.user):
        if request.user.is_authenticated:
            return HttpResponseForbidden("Votre compte ne permet pas la relecture.")
        from django.contrib.auth.views import redirect_to_login

        return redirect_to_login(request.get_full_path())
    return render(request, "hakkadbapp/phrase_review.html", {"page": "phrase_review", "title": "Relecture des phrases"})


@require_GET
@gzip_page
def api_phrases(request):
    if not is_editor(request.user):
        return _bad("Réservé aux éditeurs.", 403)
    return JsonResponse({"stages": listing(request.user), "can_decide": is_validator(request.user)})


def _locked(phrase):
    """La ligne de la phrase, verrouillée, ou None si elle vient de changer."""
    review, _ = PhraseReview.objects.select_for_update().get_or_create(
        seed_key=phrase["seed_key"], defaults={"text": phrase["text"], "french": phrase["french"]})
    return review if (review.text, review.french) == (phrase["text"], phrase["french"]) else None


@require_POST
@editor_required
def api_correct(request):
    """Le nouveau contenu d'une phrase. Répond toute la liste : les mots et
    leurs lectures viennent du lexique."""
    p = _read(request)
    if p is None:
        return _bad("Demande invalide.")
    found = visible_phrases(request.user)
    key = str(p.get("key") or "")
    if key not in found:
        return _bad(CHANGED, 409)
    structure, phrase = found[key]
    text, french = (" ".join(str(p.get(field) or "").split()) for field in ("text", "french"))
    if not text or not french:
        return _bad("Il faut la phrase en hakka et sa traduction.")
    if len(text) > 200 or len(french) > 300 or len(text.split()) > MAX_WORDS:
        return _bad("Cette phrase est trop longue pour le jeu.")
    if (text, french) == (phrase["text"], phrase["french"]):
        return JsonResponse({"ok": True, "stages": listing(request.user)})
    if any(other["text"] == text and k != key for k, (_s, other) in found.items()):
        return _bad("Cette phrase est déjà dans le parcours.")
    entries = syntax_game.seed()["words"]
    unknown = [w for w in text.split() if w not in entries]
    if unknown:
        words = {}
        syntax_game.add_lexicon_words(words, entries, lexicon({}).values(), [text])
        unknown = [w for w in unknown if w not in words]
    if unknown:
        return _bad(f"Pas dans le lexique : {', '.join(unknown)}. Séparez les mots par une espace, "
                    "ou ajoutez d'abord le mot au lexique.")
    with transaction.atomic():
        review = _locked(phrase)
        if review is None:
            return _bad(CHANGED, 409)
        review.text, review.french, review.status = text, french, PhraseReview.STATUS_REVIEW
        review.corrected_by, review.decided_by, review.decided_at = request.user, None, None
        review.save()
        # Ceux de l'ancien contenu, et ceux d'un contenu identique plus ancien encore.
        Visa.objects.filter(target_type=Visa.TARGET_PHRASE,
                            target_key__in=[key, syntax_game.phrase_key(structure, text, french)]).delete()
    return JsonResponse({"ok": True, "stages": listing(request.user)})


@require_POST
@editor_required
def api_decide(request):
    """Un validateur valide, rejette ou remet à relire. `approved_only` (tout
    valider d'un coup) : seulement les phrases encore à relire qui ont un visa
    favorable et aucun défavorable."""
    if not is_validator(request.user):
        return _bad("Seuls les validateurs (groupe « Validateurs ») valident ou rejettent une phrase.", 403)
    p = _read(request)
    if p is None or not isinstance(p.get("keys"), list) or p.get("status") not in dict(PhraseReview.STATUS_CHOICES):
        return _bad("Demande invalide.")
    found = visible_phrases(request.user)
    keys = [k for k in dict.fromkeys(map(str, p["keys"])) if k in found]
    if p.get("approved_only"):
        opinions = {}
        for key, opinion in Visa.objects.filter(target_type=Visa.TARGET_PHRASE, target_key__in=keys).values_list("target_key", "opinion"):
            opinions.setdefault(key, set()).add(opinion)
        keys = [k for k in keys if opinions.get(k) == {Visa.OPINION_OK} and found[k][1]["status"] == PhraseReview.STATUS_REVIEW]
    decided = {}
    with transaction.atomic():
        for key in keys:
            review = _locked(found[key][1])
            if review is None:
                continue
            undecided = p["status"] == PhraseReview.STATUS_REVIEW
            review.status = p["status"]
            review.decided_by, review.decided_at = (None, None) if undecided else (request.user, timezone.now())
            review.save()
            decided[key] = _decision(review)
    if not decided:
        return _bad(CHANGED, 409)
    return JsonResponse({"ok": True, "decided": decided})
