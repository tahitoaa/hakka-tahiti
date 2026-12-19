"""Les visas (visas.py) : chaque éditeur donne le sien, y compris sur son
propre ajout.

Run: python manage.py test hakkadbapp.test_visas --settings=hakkadbapp.settings_test
"""
import json

from django.contrib.auth.models import Group, User
from django.test import TestCase

from .models import LexiconAddition, Visa
from .permissions import READERS_GROUP


class VisaTest(TestCase):
    def setUp(self):
        self.author = User.objects.create_user("autrice")
        self.addition = LexiconAddition.objects.create(kind="word", status="review", hanzi="猫", pinyin="miau1",
                                                       french="chat", created_by=self.author)

    def give(self, opinion):
        return self.client.post("/api/visas/donner", json.dumps(
            {"target_type": "addition", "target_key": str(self.addition.id), "opinion": opinion}),
            content_type="application/json")

    def test_author_gives_and_withdraws_a_visa(self):
        self.client.force_login(self.author)
        r = self.give("ok")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["visa"]["user"], "autrice")
        self.assertEqual(self.give("").status_code, 200)
        self.assertFalse(Visa.objects.exists())

    def test_one_visa_per_member(self):
        for user in (self.author, User.objects.create_user("autre")):
            self.client.force_login(user)
            self.give("ok")
            self.give("ko")
        self.assertEqual(sorted(Visa.objects.values_list("user__username", "opinion")), [("autre", "ko"), ("autrice", "ko")])

    def test_readers_give_none(self):
        reader = User.objects.create_user("lect")
        reader.groups.add(Group.objects.get_or_create(name=READERS_GROUP)[0])
        self.client.force_login(reader)
        self.assertEqual(self.give("ok").status_code, 403)

    def test_unknown_addition(self):
        self.client.force_login(self.author)
        self.addition.delete()
        self.assertEqual(self.client.post("/api/visas/donner", json.dumps(
            {"target_type": "addition", "target_key": "999999", "opinion": "ok"}), content_type="application/json").status_code, 404)

class ReopenOnEditTest(TestCase):
    """Le hakka, le maillage, le français ou l'anglais modifiés : l'ajout
    décidé repasse « À valider » et ses visas sont retirés, avec un avertissement."""

    def setUp(self):
        self.user = User.objects.create_user("ed")
        self.client.force_login(self.user)
        self.addition = LexiconAddition.objects.create(kind="expression", status="validated", hanzi="我 食 飯",
                                                       pinyin="ngai2 sit8 fan6", french="je mange", english="I eat")
        for name, opinion in (("a", "ok"), ("b", "ko")):
            Visa.objects.create(target_type="addition", target_key=str(self.addition.id),
                                user=User.objects.create_user(name), opinion=opinion)

    def update(self, **fields):
        return self.client.post(f"/api/ajouts/{self.addition.id}", json.dumps(fields), content_type="application/json")

    def test_french_edit_reopens_and_withdraws_visas(self):
        data = self.update(french="je mange du riz").json()
        self.addition.refresh_from_db()
        self.assertEqual(self.addition.status, "review")
        self.assertFalse(Visa.objects.exists())
        self.assertEqual(data["visas_withdrawn"], 2)
        self.assertIn("À valider", data["warning"])

    def test_mesh_edit_counts(self):
        self.update(hanzi="我 食飯")
        self.addition.refresh_from_db()
        self.assertEqual((self.addition.status, Visa.objects.count()), ("review", 0))

    def test_other_fields_change_nothing(self):
        data = self.update(themes="nourriture", observations="vu").json()
        self.addition.refresh_from_db()
        self.assertEqual((self.addition.status, Visa.objects.count(), data["warning"]), ("validated", 2, ""))

    def test_review_keeps_status_loses_visas(self):
        LexiconAddition.objects.filter(id=self.addition.id).update(status="review")
        data = self.update(english="I eat rice").json()
        self.addition.refresh_from_db()
        self.assertEqual((self.addition.status, Visa.objects.count()), ("review", 0))
        self.assertIn("visas retirés", data["warning"])


class WordSensesTest(TestCase):
    """Le diaporama : le français de chaque mot du maillage, et ses homonymes."""

    def test_senses_with_same_reading_first(self):
        from .additions import _SENSE_INDEX

        _SENSE_INDEX["index"] = {"行": [{"pinyin": "hang2", "french": "marcher", "english": "walk", "from": "lexique"},
                                       {"pinyin": "hong2", "french": "rangée", "english": "row", "from": "lexique"}]}
        _SENSE_INDEX["at"] = 9e18
        LexiconAddition.objects.create(kind="word", status="review", hanzi="行", pinyin="hong2", french="banque")
        LexiconAddition.objects.create(kind="word", status="rejected", hanzi="行", pinyin="hang2", french="non")
        self.client.force_login(User.objects.create_user("ed"))
        r = self.client.post("/api/ajouts/sens-des-mots", json.dumps({"words": [{"hanzi": "行", "pinyin": "hong2"}]}),
                             content_type="application/json")
        senses = r.json()["words"][0]["senses"]
        self.assertEqual([(s["french"], s["same"]) for s in senses], [("rangée", True), ("banque", True), ("marcher", False)])
        _SENSE_INDEX["index"] = None
