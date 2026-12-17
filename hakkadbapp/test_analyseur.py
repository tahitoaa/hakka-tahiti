"""Tests de l'analyseur public (analyseur.py)."""
from django.conf import settings
from django.test import TestCase
from django.urls import reverse

from . import grammar_analysis as ga
from . import search_sources
from .models import GrammarRule, GrammarTag, SentenceAnalysis

SQLITE = settings.DATABASES["default"]["ENGINE"].endswith("sqlite3")


class AnalyseurTests(TestCase):
    databases = {"default"} if SQLITE else set()

    def setUp(self):
        search_sources._cache.clear()
        ga.ensure_seed()
        t = {code: GrammarTag.objects.get(code=code).id for code in ("PRO", "NÉG", "V", "N", "GN", "GV", "P", "sujet", "préd", "obj")}
        self.t = t
        # 佢唔來 (un segment de transcription : privé), 𠊎食飯 (une expression).
        SentenceAnalysis.objects.create(
            target_type="segment", target_key="x@0", text="佢唔來",
            tokens=[{"t": "佢", "p": "", "c": t["PRO"], "f": None, "g": ""}, {"t": "唔", "p": "", "c": t["NÉG"], "f": None, "g": ""},
                    {"t": "來", "p": "", "c": t["V"], "f": None, "g": ""}],
            groups=[{"s": 0, "e": 3, "c": t["P"], "f": None}, {"s": 0, "e": 1, "c": t["GN"], "f": t["sujet"]},
                    {"s": 1, "e": 3, "c": t["GV"], "f": t["préd"]}])
        SentenceAnalysis.objects.create(
            target_type="expression", target_key="e1", text="𠊎食飯",
            tokens=[{"t": "𠊎", "p": "", "c": t["PRO"], "f": None, "g": ""}, {"t": "食", "p": "", "c": t["V"], "f": None, "g": ""},
                    {"t": "飯", "p": "", "c": t["N"], "f": None, "g": ""}],
            groups=[{"s": 0, "e": 3, "c": t["P"], "f": None}, {"s": 0, "e": 1, "c": t["GN"], "f": t["sujet"]},
                    {"s": 1, "e": 3, "c": t["GV"], "f": t["préd"]}, {"s": 2, "e": 3, "c": t["GN"], "f": t["obj"]}])
        GrammarRule.objects.create(title="La négation", pattern="GN:sujet + NÉG + V", status=GrammarRule.STATUS_DONE)
        GrammarRule.objects.create(title="Brouillon", pattern="V + N")

    def test_page_public(self):
        response = self.client.get(reverse("analyseur"), {"phrase": "佢唔食"})
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "an-result")
        self.assertContains(response, "𠊎食飯")   # an analysed expression, as an example
        self.assertNotContains(response, "佢唔來")  # not a transcription segment

    def test_grammar_has_no_words(self):
        data = self.client.get(reverse("analyseur_grammaire")).json()
        self.assertEqual(len(data["analyses"]), 2)
        self.assertEqual({tok["t"] for a in data["analyses"] for tok in a["tokens"]}, {"·"})
        self.assertNotIn("佢", str(data))
        self.assertEqual(data["types"][str(self.t["PRO"])], 2)
        self.assertEqual([r["title"] for r in data["rules"]], ["La négation"])   # drafts stay private
        self.assertIn("GN", {tag["code"] for tag in data["tags"]})

    def test_words(self):
        words = self.client.get(reverse("analyseur_mots"), {"phrase": "佢 唔 食，"}).json()["words"]
        self.assertEqual([w["t"] for w in words], ["佢", "唔", "食"])
        self.assertEqual(words[0]["cats"], {str(self.t["PRO"]): 1})
        self.assertEqual(self.client.get(reverse("analyseur_mots"), {"phrase": " "}).json()["words"], [])
