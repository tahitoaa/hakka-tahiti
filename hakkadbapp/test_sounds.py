"""Les sons des leçons (sounds.py) : envoi par le propriétaire, écoute publique.

Run: python manage.py test hakkadbapp.test_sounds --settings=hakkadbapp.settings_test
"""
import json
from unittest import mock

from django.contrib.auth.models import User
from django.core.cache import cache
from django.test import TestCase, override_settings
from django.urls import reverse

from . import transcripts
from .models import Expression, ExpressionWord, Final, Initial, Pronunciation, Tone, Word, WordPronunciation

NAME = "w-je.0a1b2c3d.mp3"


@override_settings(SUPABASE_URL="https://x.supabase.co", SUPABASE_SERVICE_KEY="k")
class SoundsTests(TestCase):
    def setUp(self):
        cache.clear()
        self.addCleanup(cache.clear)
        patch = mock.patch.object(transcripts, "_request", side_effect=self.storage)
        self.request = patch.start()
        self.addCleanup(patch.stop)
        self.files = [NAME, ".emptyFolderPlaceholder"]
        self.down = False

    def storage(self, method, path, body=None):
        if self.down:
            raise transcripts.StorageError("en panne")
        if path.startswith("/object/list/"):
            return [{"name": n} for n in self.files[body["offset"]:body["offset"] + 1]]  # une page = un fichier
        if path.startswith("/object/upload/sign/"):
            return {"url": path + "?token=t"}
        return {"signedURL": path + "?token=t"}

    def post(self, body):
        return self.client.post(reverse("platform_sounds"), json.dumps(body), content_type="application/json")

    def add_word(self):
        word = Word.objects.create(french="je", english="", mandarin="", platform_id="w-je")
        pron = Pronunciation.objects.create(hanzi="我", initial=Initial.objects.create(initial="ng"),
                                            final=Final.objects.create(final="ai"), tone=Tone.objects.create(tone_number=1))
        WordPronunciation.objects.create(word=word, pronunciation=pron, position=0)

    def test_listing_reads_every_page(self):
        self.assertEqual(transcripts.list_objects("e-reo"), self.files)

    def test_catalog_gives_the_sound(self):
        self.add_word()
        word = self.client.get(reverse("learn_catalog")).json()["words"][0]
        self.assertEqual(word["sound"], reverse("learn_sound", args=[NAME]))

    def test_each_word_of_a_sentence_has_its_sound(self):
        self.add_word()
        word = Word.objects.get()
        expr = Expression.objects.create(text="我 我 我", french="moi, moi, moi")
        for position in range(3):
            ExpressionWord.objects.create(expression=expr, word=word, position=position)
        sentence = self.client.get(reverse("learn_catalog")).json()["sentences"][0]
        self.assertEqual([w["sound"] for w in sentence["words"]], [reverse("learn_sound", args=[NAME])] * 3)

    def test_lessons_work_when_the_storage_is_down(self):
        self.add_word()
        self.down = True
        self.assertEqual(self.client.get(reverse("learn_catalog")).json()["words"][0]["sound"], "")
        self.assertEqual(self.client.get(reverse("learn_sound", args=[NAME])).status_code, 404)

    def test_listening_is_public_and_limited_to_ereo_sounds(self):
        response = self.client.get(reverse("learn_sound", args=[NAME]))
        self.assertEqual(response.status_code, 302)
        self.assertIn("/e-reo/" + NAME, response["Location"])
        self.request.reset_mock()
        for name in ("a.wav", "..%2Fa-enregistrer%2Fx.0a1b2c3d.mp3", "w-je.mp3"):
            self.assertEqual(self.client.get(f"/api/apprendre/son/{name}").status_code, 404)
        self.request.assert_not_called()

    def test_only_the_owner_sends(self):
        self.client.force_login(User.objects.create_user("ed"))
        self.assertEqual(self.post({"names": [NAME]}).status_code, 403)
        self.client.force_login(User.objects.create_superuser("tahit"))
        self.assertEqual(self.client.get(reverse("platform_sounds")).json(), {"stored": [NAME]})
        self.assertIn("/e-reo/" + NAME, self.post({"names": [NAME]}).json()["urls"][NAME])

    def test_only_sound_names_are_signed_or_removed(self):
        self.client.force_login(User.objects.create_superuser("tahit"))
        for body in ({"names": ["../a-enregistrer/x.wav"]}, {"remove": ["x"]}, {"names": []}, {"names": [NAME] * 21}, {}, []):
            self.assertEqual(self.post(body).status_code, 400, body)
        self.request.assert_not_called()
        self.assertEqual(self.post({"remove": [NAME]}).status_code, 200)
        self.assertEqual(self.request.call_args.args[2], {"prefixes": [f"e-reo/{NAME}"]})
