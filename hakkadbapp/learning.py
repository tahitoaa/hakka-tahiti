"""« Apprendre » : l'espace des apprenants, page publique (/apprendre/).

Des leçons par thème et des jeux tirés du lexique (mots, expressions) : cette
page ne fait que le lire. La progression reste dans le navigateur de
l'apprenant (LessonPlan.js) : ni compte, ni table en base.

Ce que l'on donne à apprendre est complet : un mot a des caractères, une
lecture et un sens en français ; une phrase n'a que des mots reconnus, puisque
le jeu « Phrases » les remet dans l'ordre."""
from django.db.models import Prefetch
from django.http import JsonResponse
from django.shortcuts import render
from django.views.decorators.cache import cache_control
from django.views.decorators.gzip import gzip_page
from django.views.decorators.http import require_GET

from .illustrations import illustration_for
from .models import Expression, ExpressionWord, Word, WordPronunciation
from .punctuation import is_punct
from .romanization import romanize_all_html
from .sounds import urls_by_id

# Mots d'une phrase à remettre dans l'ordre : en dessous il n'y a rien à
# chercher, au-dessus ce n'est plus un jeu.
SENTENCE_WORDS = (3, 8)


def _themes(category):
    return [n.strip() for n in (category or "").split(",") if n.strip()]


def _syllables():
    """La lecture en HTML d'une prononciation, calculée une fois par syllabe."""
    seen = {}

    def html(pron):
        key = (pron.initial.initial, pron.final.final, pron.tone.tone_number if pron.tone else "")
        if key not in seen:
            seen[key] = romanize_all_html(key[0] or "", key[1] or "", key[2])
        return seen[key]
    return html


def _word_json(word, syllable_html, sounds):
    """Le mot pour la page, ou None s'il lui manque de quoi être appris."""
    prons = [wp.pronunciation for wp in word.wordpronunciation_set.all()]
    french = (word.french or "").strip()
    if not prons or not french:
        return None
    image = illustration_for(word)
    return {
        # L'identifiant de la plateforme : la clé Django change à chaque import.
        "id": word.platform_id or f"w{word.pk}",
        "simp": "".join(p.simp() for p in prons),
        "trad": "".join(p.trad() for p in prons),
        "pinyin": "".join(syllable_html(p) for p in prons),
        "french": french,
        "themes": _themes(word.category),
        "image": image["url"] if image else "",
        "sound": sounds.get(word.platform_id, ""),
    }


def _sentence_json(expr, words, sounds):
    """La phrase et ses mots dans l'ordre, ou None si l'un d'eux est inconnu."""
    links = {link.position: link.word_id for link in expr.expressionword_set.all()}
    parts = []
    for position, token in enumerate((expr.text or "").split()):
        word = words.get(links.get(position))
        if word:
            parts.append({k: word[k] for k in ("simp", "trad", "pinyin", "french", "sound")})
        elif not is_punct(token):
            return None
    french = (expr.french or "").strip()
    if not french or not SENTENCE_WORDS[0] <= len(parts) <= SENTENCE_WORDS[1]:
        return None
    return {"id": expr.platform_id or f"e{expr.pk}", "french": french, "themes": _themes(expr.category), "words": parts,
            "sound": sounds.get(expr.platform_id, "")}


def lexicon(sounds):
    """{clé: (mot, le mot pour la page)}, sans les mots incomplets."""
    html = _syllables()
    readings = WordPronunciation.objects.select_related(
        "pronunciation__initial", "pronunciation__final", "pronunciation__tone").order_by("position")
    found = {}
    for word in Word.objects.order_by("pk").prefetch_related(Prefetch("wordpronunciation_set", queryset=readings)):
        data = _word_json(word, html, sounds)
        if data:
            found[word.pk] = (word, data)
    return found


def lexicon_sentences(expressions, words, sounds):
    """Les phrases de `expressions` que l'on peut remettre dans l'ordre."""
    expressions = expressions.order_by("pk").prefetch_related(
        Prefetch("expressionword_set", queryset=ExpressionWord.objects.order_by("position")))
    return [s for s in (_sentence_json(e, words, sounds) for e in expressions) if s]


def catalog():
    """{words, sentences} : tout ce que la page peut donner à apprendre."""
    sounds = urls_by_id()
    words = {pk: data for pk, (_word, data) in lexicon(sounds).items()}
    sentences = lexicon_sentences(Expression.objects.all(), words, sounds)
    return {"words": list(words.values()), "sentences": sentences}


@require_GET
def page(request):
    return render(request, "hakkadbapp/learn.html", {"page": "learn", "title": "Apprendre"})


@require_GET
@gzip_page
@cache_control(max_age=3600, public=True)
def api_catalog(request):
    return JsonResponse(catalog())
