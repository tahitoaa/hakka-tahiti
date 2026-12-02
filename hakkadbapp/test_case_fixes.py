"""Page « Plateforme » → « Majuscules signalées par l'IA » (case_fixes).

Run: python manage.py test hakkadbapp.test_case_fixes --settings=hakkadbapp.settings_test
"""
import json

from django.contrib.auth.models import User
from django.test import TestCase

from .models import LexiconAddition, ReviewComment, Traces


class CaseFixesTest(TestCase):
    def setUp(self):
        self.owner = User.objects.create_superuser("tahit", password="x")
        self.client.force_login(self.owner)

    def addition(self, french, **kw):
        a = LexiconAddition.objects.create(**{"kind": "word", "status": "review", "hanzi": "屋家", "pinyin": "wuk5 ka1",
                                              "french": french, **kw})
        a.refresh_from_db()
        return a

    def remark(self, a, proposed, field="french", **kw):
        return ReviewComment.objects.create(**{"target_type": "addition", "target_id": a.id, "kind": "correction",
                                               "field": field, "current_value": getattr(a, field), "proposed_value": proposed,
                                               "text": "minuscule", **kw})

    def items(self):
        return {i["id"]: i for i in self.client.get("/api/plateforme/majuscules").json()["items"]}

    def post(self, ids):
        return self.client.post("/api/plateforme/majuscules", json.dumps({"ids": ids}), content_type="application/json").json()

    def test_only_case_only_remarks_on_pending_additions(self):
        a = self.addition("Maison")
        ok = self.remark(a, "maison")
        self.remark(a, "maison familiale")                       # autre texte
        self.remark(self.addition("Chez soi"), "chez soi", status="dismissed")
        self.remark(self.addition("Porte", status="rejected"), "porte")
        sent = self.addition("Toit", status="validated")
        self.remark(sent, "toit")
        Traces.objects.create(platform_data={"words": {sent.platform_id: {}}, "expressions": {}})
        self.assertEqual(set(self.items()), {ok.id})

    def test_proper_noun_not_checked_by_default(self):
        a = self.addition("aller à Papeete")
        r = self.remark(a, "aller à papeete")
        b = self.addition("Maison")
        s = self.remark(b, "maison")
        items = self.items()
        self.assertFalse(items[r.id]["first_only"])
        self.assertTrue(items[s.id]["first_only"])

    def test_apply_changes_the_field_and_closes_the_remark(self):
        a = self.addition("Maison", english="House")
        r1, r2 = self.remark(a, "maison"), self.remark(a, "house", field="english")
        res = self.post([r1.id, r2.id])
        self.assertEqual((res["applied"], res["skipped"]), (2, []))
        a.refresh_from_db(); r1.refresh_from_db()
        self.assertEqual((a.french, a.english, a.updated_by), ("maison", "house", self.owner))
        self.assertEqual((r1.status, r1.resolved_by), ("applied", self.owner))
        self.assertEqual(self.items(), {})

    def test_field_changed_since_the_remark_is_left(self):
        a = self.addition("Maison")
        r = self.remark(a, "maison")
        LexiconAddition.objects.filter(id=a.id).update(french="Maison familiale")
        self.assertTrue(self.items()[r.id]["changed"])
        res = self.post([r.id])
        self.assertEqual(res["applied"], 0)
        a.refresh_from_db()
        self.assertEqual(a.french, "Maison familiale")

    def test_unchecked_or_unknown_ids_untouched(self):
        a, b = self.addition("Maison"), self.addition("Porte")
        r, s = self.remark(a, "maison"), self.remark(b, "porte")
        other = self.remark(a, "maison familiale")
        res = self.post([r.id, other.id])
        self.assertEqual(res["applied"], 1)
        self.assertEqual(len(res["skipped"]), 1)
        b.refresh_from_db(); other.refresh_from_db()
        self.assertEqual((b.french, other.status), ("Porte", "open"))
        self.assertIn(s.id, self.items())

    def test_owner_only(self):
        self.client.force_login(User.objects.create_user("membre", password="x"))
        self.assertEqual(self.client.get("/api/plateforme/majuscules").status_code, 403)
