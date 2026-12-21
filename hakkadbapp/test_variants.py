"""Variantes / équivalents (variants.py) : groupes, sortes, doublons.

Run: python manage.py test hakkadbapp.test_variants --settings=hakkadbapp.settings_test
"""
import json

from django.contrib.auth.models import Group, User
from django.test import TestCase

from . import variants
from .addition_duplicates import report
from .models import Expression, LexiconAddition, VariantMember
from .permissions import READERS_GROUP


class VariantsTest(TestCase):
    def setUp(self):
        self.editor = User.objects.create_superuser("ed", password="ed")
        Expression.objects.create(text="食 饭", rendering="sit8 fan6 食饭", french="manger", platform_id="e-old")
        mk = lambda **kw: LexiconAddition.objects.create(status="validated", **kw)
        self.tone = mk(kind="expression", hanzi="食 饭", pinyin="sit8 fan5", french="manger")
        self.chars = mk(kind="expression", hanzi="食 飯", pinyin="sit8 fan6", french="prendre un repas")
        for a in (self.tone, self.chars):
            a.refresh_from_db()

    def test_groups_merge_and_unlink(self):
        variants.link("e-old", self.tone.platform_id)
        variants.link(self.chars.platform_id, "e-old")
        self.assertEqual(variants.groups()["e-old"], {self.tone.platform_id, self.chars.platform_id})
        found = {m["platform_id"]: m["variant"] for m in variants.variants_of(["e-old"])["e-old"]}
        self.assertEqual(found, {self.tone.platform_id: "pronunciation", self.chars.platform_id: "equivalent"})
        variants.unlink(self.tone.platform_id)
        variants.unlink(self.chars.platform_id)
        self.assertEqual(VariantMember.objects.count(), 0)      # un groupe d'un seul membre disparaît

    def test_variants_are_no_longer_duplicates(self):
        self.assertEqual(report()[self.tone.id]["relation"], "reading")
        variants.link("e-old", self.tone.platform_id)
        dup = report().get(self.tone.id)
        self.assertTrue(dup is None or all(m.get("platform_id") != "e-old" for m in dup["matches"]))

    def test_rename_keeps_the_group(self):
        variants.link("e-old", self.tone.platform_id)
        variants.rename(self.tone.platform_id, "e-new")
        self.assertEqual(variants.groups()["e-old"], {"e-new"})

    def test_api(self):
        self.client.force_login(self.editor)
        res = self.client.get("/api/variantes/recherche?q=sit8", HTTP_ACCEPT="application/json").json()
        self.assertIn("e-old", [i["platform_id"] for i in res["items"]])
        res = self.client.post("/api/variantes/lier", json.dumps({"a": "e-old", "b": self.tone.platform_id}),
                               content_type="application/json").json()
        self.assertEqual(res["variants"]["e-old"][0]["variant_label"], "variante de prononciation")
        res = self.client.post("/api/variantes/lier", json.dumps({"a": "e-old", "b": "inconnu"}), content_type="application/json")
        self.assertEqual(res.status_code, 404)
        self.client.post("/api/variantes/delier", json.dumps({"platform_id": "e-old"}), content_type="application/json")
        self.assertEqual(VariantMember.objects.count(), 0)

    def test_readers_cannot_link(self):
        reader = User.objects.create_user("lec", password="lec")
        reader.groups.add(Group.objects.get_or_create(name=READERS_GROUP)[0])
        self.client.force_login(reader)
        res = self.client.post("/api/variantes/lier", json.dumps({"a": "e-old", "b": self.tone.platform_id}),
                               content_type="application/json")
        self.assertEqual(res.status_code, 403)
