"""Page « Plateforme » → « Mises à jour » (platform_diff) et « Analyse du
lexique » (ex-page /reports, maintenant une section de la page).

Run: python manage.py test hakkadbapp.test_platform_diff --settings=hakkadbapp.settings_test
"""
import copy
import gzip
import json

from django.contrib.auth.models import User
from django.test import TestCase

from .management.commands.platform_to_vercel import run_import
from .models import LexiconAddition, ReviewComment, Traces, Word
from .platform_diff import diff_corpora
from .test_platform_roundtrip import EXPRESSIONS, THEMES, WORDS, e, w


def corpus():
    return copy.deepcopy(WORDS), copy.deepcopy(EXPRESSIONS)


class DiffCorporaTest(TestCase):
    def test_identical_corpora(self):
        d = diff_corpora(*corpus(), *corpus())
        for kind in ("words", "expressions"):
            self.assertEqual({k: v for k, v in d[kind]["counts"].items() if k not in ("before", "after")},
                             {"added": 0, "removed": 0, "changed": 0, "recreated": 0, "duplicates": 0})
        self.assertEqual(d["broken_links_count"], 0)

    def test_added_removed_and_field_changes(self):
        words, expressions = corpus()
        words["w1"]["translations"]["primary"] = "foyer"
        words["w3"]["audio"] = "aud-3"
        words["w9"] = w("sui² 水", "eau")
        del words["w4"]
        expressions["e1"]["components"]["ngai² 我"] = "w9"
        d = diff_corpora(*corpus(), words, expressions)
        c = d["words"]["counts"]
        self.assertEqual((c["added"], c["removed"], c["changed"]), (1, 1, 2))
        self.assertEqual([r["id"] for r in d["words"]["added"]], ["w9"])
        self.assertEqual([r["id"] for r in d["words"]["removed"]], ["w4"])
        changed = {r["id"]: r["changes"] for r in d["words"]["changed"]}
        self.assertEqual(changed["w1"], [{"field": "translations.primary", "label": "Français", "old": "maison", "new": "foyer"}])
        self.assertEqual(changed["w3"][0]["new"], "ajouté")
        [mesh] = d["expressions"]["changed"][0]["changes"]
        self.assertEqual((mesh["added"], mesh["removed"]), (["ngai² 我 → w9"], ["ngai² 我 → w2"]))

    def test_same_content_under_a_new_id_is_flagged_as_recreated(self):
        words, expressions = corpus()
        words["w1-bis"] = words.pop("w1")
        d = diff_corpora(*corpus(), words, expressions)
        self.assertEqual(d["words"]["recreated"], [{"old_id": "w1", "new_id": "w1-bis", "target": "wuk⁵ka¹ 屋家"}])
        # e1 pointe encore vers w1 : lien cassé, nouveau.
        [link] = d["broken_links"]
        self.assertEqual((link["id"], link["missing"], link["new"]), ("e1", ["wuk⁵ka¹ 屋家 → w1"], True))

    def test_new_duplicate_flagged_but_not_homographs(self):
        words, expressions = corpus()
        words["w6"] = w("wuk⁵ka¹ 屋家", "maison (bis)")
        d = diff_corpora(*corpus(), words, expressions)
        self.assertEqual([sorted(x["ids"]) for x in d["words"]["duplicates"]], [["w1", "w6"]])
        # 着 zok⁶ / chok⁵ : autre lecture, pas un doublon.
        self.assertEqual(diff_corpora({}, {}, *corpus())["words"]["duplicates"], [])


class PreviewAndLastImportTest(TestCase):
    def setUp(self):
        self.client.force_login(User.objects.create_superuser("tahit", password="x"))

    def post(self, data):
        return self.client.post("/api/plateforme/importer", gzip.compress(json.dumps(data).encode()),
                                content_type="application/json", HTTP_CONTENT_ENCODING="gzip")

    def test_preview_imports_nothing_and_tells_the_impact(self):
        run_import(*corpus(), THEMES, "v1.zip")
        w4 = Word.objects.get(platform_id="w4")
        ReviewComment.objects.create(target_type="word", target_id=w4.id, text="à vérifier")
        a = LexiconAddition.objects.create(kind="word", status="validated", hanzi="水", pinyin="sui2")
        words, expressions = corpus()
        del words["w4"]
        words["ereo-9"] = w("sui² 水", "eau")
        traces = Traces.objects.count()
        r = self.post({"source": "v2.zip", "words": words, "expressions": expressions, "themes": THEMES, "preview": True})
        self.assertEqual(r.status_code, 200, r.content)
        res = r.json()
        self.assertTrue(res["preview"])
        self.assertEqual(res["diff"]["words"]["counts"]["removed"], 1)
        self.assertEqual(res["impact"]["orphaned_remarks"], 1)
        self.assertEqual(res["impact"]["additions_relinked"], [{"label": "水 sui2", "id": "ereo-9"}])
        # Rien d'importé, rien de relié.
        self.assertEqual(Traces.objects.count(), traces)
        self.assertTrue(Word.objects.filter(platform_id="w4").exists())
        a.refresh_from_db()
        self.assertNotEqual(a.platform_id, "ereo-9")

    def test_last_import_diff(self):
        self.assertIsNone(self.client.get("/api/plateforme/diff").json()["diff"])
        run_import(*corpus(), THEMES, "v1.zip")
        words, expressions = corpus()
        words["w2"]["translations"]["secondary"] = "I"
        run_import(words, expressions, THEMES, "v2.zip")
        res = self.client.get("/api/plateforme/diff").json()
        self.assertEqual([r["id"] for r in res["diff"]["words"]["changed"]], ["w2"])
        self.assertEqual(len(res["dates"]), 2)


class LexiconAnalysisMovedTest(TestCase):
    def test_reports_redirects_to_the_platform_section(self):
        r = self.client.get("/reports")
        self.assertEqual(r.status_code, 302)
        self.assertTrue(r["Location"].endswith("/plateforme/#analyse"))

    def test_analysis_section_owner_only(self):
        self.client.force_login(User.objects.create_user("membre", password="x"))
        self.assertEqual(self.client.get("/plateforme/analyse").status_code, 403)
        self.assertEqual(self.client.get("/api/plateforme/diff").status_code, 403)
        self.client.force_login(User.objects.create_superuser("tahit", password="x"))
        page = self.client.get("/plateforme/")
        self.assertContains(page, "Analyse du lexique")
        self.assertContains(page, "Mises à jour")
        r = self.client.get("/plateforme/analyse")  # base vide : pas d'import
        self.assertContains(r, "Répartition par thème")
        self.assertNotContains(r, "<html")
