"""La relecture des phrases du jeu (phrase_review.py) : visas, corrections,
décision d'un validateur, et ce que les apprenants reçoivent.

Run: python manage.py test hakkadbapp.test_phrase_review --settings=hakkadbapp.settings_test
"""
import json

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.test import TestCase
from django.urls import reverse

from .models import PhraseReview, Visa
from .permissions import READERS_GROUP, VALIDATORS_GROUP
from .test_syntax_game import fill_lexicon


class PhraseReviewTest(TestCase):
    def setUp(self):
        User = get_user_model()
        self.ana, self.ben = User.objects.create_user("ana", password="x"), User.objects.create_user("ben", password="x")
        self.ben.groups.add(Group.objects.get_or_create(name=VALIDATORS_GROUP)[0])
        self.client.force_login(self.ana)

    def post(self, name, **payload):
        return self.client.post(reverse(name), json.dumps(payload), content_type="application/json")

    def structures(self):
        data = self.client.get(reverse("phrase_review_list")).json()
        return {s["id"]: s for stage in data["stages"] for s in stage["structures"]}

    def visa(self, key, opinion="ok"):
        return self.post("visa_give", target_type="phrase", target_key=key, opinion=opinion)

    def decide(self, keys, status="validated", **more):
        return self.post("phrase_review_decide", keys=keys, status=status, **more)

    def learner_sentences(self):
        self.client.logout()
        data = self.client.get(reverse("learn_syntax")).json()
        return {"".join(x["words"]) for stage in data["stages"] for s in stage["structures"] for x in s["sentences"]}

    def test_only_validated_sentences_reach_the_learners(self):
        fill_lexicon()
        keys = [p["key"] for p in self.structures()["agir"]["phrases"]]
        self.assertEqual(self.learner_sentences(), set())
        self.client.force_login(self.ben)
        self.assertEqual(self.decide(keys[:5]).status_code, 200)
        self.assertEqual(self.decide(keys[5:6], "rejected").status_code, 200)
        self.assertEqual(self.learner_sentences(), {"我去", "你去", "佢去", "我来", "你来"})
        self.client.force_login(self.ben)
        self.decide(keys[:1], "review")
        self.assertEqual(self.learner_sentences(), {"你去", "佢去", "我来", "你来"})

    def test_deciding_is_for_validators(self):
        key = self.structures()["agir"]["phrases"][0]["key"]
        self.assertEqual(self.decide([key]).status_code, 403)
        self.assertFalse(PhraseReview.objects.exists())

    def test_validate_all_takes_only_the_approved(self):
        keys = [p["key"] for p in self.structures()["agir"]["phrases"]]
        self.visa(keys[0])
        self.visa(keys[1])
        self.client.force_login(self.ben)
        self.visa(keys[1], "ko")
        self.assertEqual(set(self.decide(keys, approved_only=True).json()["decided"]), {keys[0]})

    def test_a_correction_reopens_and_withdraws_the_visas(self):
        old = self.structures()["agir"]["phrases"][0]
        self.assertEqual(self.visa(old["key"]).status_code, 200)
        self.client.force_login(self.ben)
        self.decide([old["key"]])
        self.client.force_login(self.ana)
        r = self.post("phrase_review_correct", key=old["key"], text=" 我  饮 ", french="Je bois")
        self.assertEqual(r.status_code, 200, r.content)
        new = self.structures()["agir"]["phrases"][0]
        self.assertEqual((new["text"], new["french"], new["status"], new["corrected_by"]), ("我 饮", "Je bois", "review", "ana"))
        self.assertEqual(new["seed"]["text"], "我 去")
        self.assertFalse(Visa.objects.exists())
        # Ce qui a été lu avant la correction ne peut plus être visé, validé ni corrigé.
        self.assertEqual(self.visa(old["key"]).status_code, 409)
        self.assertEqual(self.post("phrase_review_correct", key=old["key"], text="我 看", french="x").status_code, 409)
        self.client.force_login(self.ben)
        self.assertEqual(self.decide([old["key"]]).status_code, 409)

    def test_a_correction_needs_known_words_and_a_new_sentence(self):
        key = self.structures()["agir"]["phrases"][0]["key"]
        r = self.post("phrase_review_correct", key=key, text="我 龘", french="x")
        self.assertEqual(r.status_code, 400)
        self.assertIn("龘", r.json()["error"])
        self.assertEqual(self.post("phrase_review_correct", key=key, text="你 去", french="x").status_code, 400)
        self.assertEqual(self.post("phrase_review_correct", key=key, text="", french="x").status_code, 400)

    def test_undecided_constructions_stay_with_the_owner(self):
        self.assertNotIn("pourquoi", self.structures())
        self.client.force_login(get_user_model().objects.create_superuser("tahit", password="x"))
        key = self.structures()["pourquoi"]["phrases"][0]["key"]
        self.client.force_login(self.ana)
        self.assertEqual(self.visa(key).status_code, 409)

    def test_readers_have_no_access(self):
        self.ana.groups.add(Group.objects.get_or_create(name=READERS_GROUP)[0])
        for name in ("phrase_review", "phrase_review_list"):
            self.assertEqual(self.client.get(reverse(name)).status_code, 403)
        self.assertEqual(self.decide([]).status_code, 403)
