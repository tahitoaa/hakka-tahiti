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