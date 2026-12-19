"""« Analyseur » : l'arbre d'une phrase hakka, tiré de la grammaire du site.

Public. La grammaire, ce sont les analyses enregistrées dans « Grammaire »
(manuelles, ou de l'IA revues) : chaque groupe d'un arbre dit que ses
enfants peuvent former un groupe de son étiquette (GN -> DÉM + CL + N),
comme les règles induites de grammar_corpus. Le navigateur en tire les
règles et cherche l'arbre le plus probable de la phrase (tumu-kin :
induceGrammar, chartParse) ; plus il y a d'analyses, plus il en reconnaît.

Rien de privé ne sort : les analyses partent sans leurs mots (seulement
les étiquettes et les groupes), et un mot n'est donné qu'avec la phrase
qui le contient. Les règles montrées sont les règles « Rédigée » qui ont
un schéma ; les brouillons restent privés.

    GET /analyseur/                        la page (analyseur.html)
    GET /api/analyseur/grammaire           {tags, analyses, types, rules}
    GET /api/analyseur/mots?phrase=        {words: [{t, p, cats}]} : le découpage
                                           (grammar_analysis.segment) et, pour chaque mot,
                                           les catégories qu'il a dans les analyses
"""
import re
from collections import Counter, defaultdict

from django.http import JsonResponse
from django.shortcuts import render
from django.views.decorators.http import require_GET

from .grammar_analysis import PUNCTUATION, _word_index, segment
from .models import GrammarRule, GrammarTag, SentenceAnalysis, to_simp, to_trad

MAX_PHRASE = 120
# La ponctuation, au milieu d'un texte (PUNCTUATION est pour un texte entier).
PUNCTUATION_RUN = re.compile(PUNCTUATION.pattern.strip("^$"))


def _json(data, status=200):
    return JsonResponse(data, status=status, json_dumps_params={"ensure_ascii": False})


def _analyses():
    return [(tokens or [], groups or []) for tokens, groups in SentenceAnalysis.objects.values_list("tokens", "groups")]


def word_categories(analyses=None):
    """{mot: {catégorie (id): nombre}} d'après les analyses."""
    seen = defaultdict(Counter)
    for tokens, _groups in analyses if analyses is not None else _analyses():
        for t in tokens:
            if isinstance(t.get("c"), int) and t.get("t"):
                seen[t["t"]][t["c"]] += 1
    return seen


def grammar():
    """Ce qu'il faut au navigateur pour analyser : les étiquettes, les
    analyses sans leurs mots, le nombre de mots différents par catégorie
    (pour deviner un mot nouveau) et les règles rédigées."""
    analyses = _analyses()
    stripped = []
    for tokens, groups in analyses:
        if not tokens:
            continue
        stripped.append({
            "tokens": [{"t": "·", "c": t.get("c"), "f": t.get("f")} for t in tokens],
            "groups": [{"s": g.get("s"), "e": g.get("e"), "c": g.get("c"), "f": g.get("f")} for g in groups],
        })
    types = Counter()
    for _word, cats in word_categories(analyses).items():
        for c in cats:
            types[c] += 1
    tags = [{"id": t.id, "kind": t.kind, "code": t.code, "name": t.name, "parent": t.parent_id,
             "equivalent": t.equivalent}
            for t in GrammarTag.objects.filter(status=GrammarTag.STATUS_OK)]
    rules = [{"id": r.id, "title": r.title, "pattern": r.pattern}
             for r in GrammarRule.objects.filter(status=GrammarRule.STATUS_DONE).exclude(pattern="")]
    return {"tags": tags, "analyses": stripped, "types": dict(types), "rules": rules}


def words(phrase):
    """Les mots de la phrase, chacun avec les catégories qu'il a dans les analyses."""
    phrase = " ".join((phrase or "").split())[:MAX_PHRASE]
    if not phrase:
        return []
    if " " in phrase:
        # Les espaces tapés font les mots ; la ponctuation n'en est pas un.
        index, _longest = _word_index()
        tokens = [{"t": piece, "p": index.get(piece, "")}
                  for chunk in phrase.split() for piece in PUNCTUATION_RUN.split(chunk) if piece]
    else:
        tokens = [t for t in segment({"hanzi": phrase}) if not PUNCTUATION.match(t["t"])]
    seen = word_categories()
    out = []
    for t in tokens:
        cats = Counter()
        for form in {t["t"], to_trad(t["t"]), to_simp(t["t"])}:
            cats.update(seen.get(form, {}))
        out.append({"t": t["t"], "p": t.get("p", ""), "cats": {str(c): n for c, n in cats.items()}})
    return out


def examples(limit=4):
    """Quelques expressions du lexique (publiques) déjà analysées, à essayer."""
    found = []
    for text in (SentenceAnalysis.objects.filter(target_type="expression").exclude(text="")
                 .order_by("-updated_at").values_list("text", flat=True)[:40]):
        text = text.strip()
        if 2 <= len(text) <= 14 and text not in found:
            found.append(text)
        if len(found) >= limit:
            break
    return found


@require_GET
def page(request):
    from .views import get_all_data  # les lectures du lexique (publiques) : la méthode de saisie, comme « Écrire »

    context = get_all_data()
    context.update({
        "page": "analyseur", "title": "Analyseur", "examples": examples(),
        "phrase": (request.GET.get("phrase") or "")[:MAX_PHRASE],
    })
    return render(request, "hakkadbapp/analyseur.html", context)


@require_GET
def api_grammar(request):
    return _json(grammar())


@require_GET
def api_words(request):
    return _json({"words": words(request.GET.get("phrase", ""))})
