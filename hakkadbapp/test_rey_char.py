"""⚡ Recherche rapide: Rey for one character (rey.char_lookup, /api/rey/caractere)."""
from django.contrib.auth.models import User
from django.test import TestCase

from .models import BookPage
from .rey import index, search


class ReyCharTest(TestCase):
    def setUp(self):
        self.yoc = search("yok")[0]
        self.assertEqual(self.yoc["syllable"], "yoc")
        self.first, self.second = self.yoc["pages"][0], self.yoc["pages"][-1]
        BookPage.objects.create(book="rey", image=self.first["image"], page=self.first["page"], entries=[
            {"hanzi": "藥", "reading": "yŏc", "french": "remède", "kind": "caractère"},
            {"hanzi": "藥材", "reading": "yŏc tsʻoi", "french": "drogues", "kind": "mot"},
            {"hanzi": "約", "reading": "yŏc", "french": "convenir", "kind": "caractère"}])

    def test_pages_with_the_character(self):
        url = "/api/rey/caractere"
        self.assertEqual(self.client.get(url, {"c": "药藥", "r": "yok5"}).status_code, 403)
        self.client.force_login(User.objects.create_user("ed"))
        self.assertEqual(self.client.get(url, {"c": "abc"}).status_code, 400)
        d = self.client.get(url, {"c": "药藥", "r": "yok5,yoc,ngin2"}).json()
        syl = d["syllables"][0]
        self.assertEqual((syl["syllable"], syl["from"]), ("yoc", "yok5"))
        # yok5 and yoc are the same syllable: tried once.
        self.assertEqual([s["syllable"] for s in d["syllables"]].count("yoc"), 1)
        pages = {p["image"]: p for p in syl["pages"]}
        self.assertEqual([e["hanzi"] for e in pages[self.first["image"]]["entries"]], ["藥", "藥材"])
        self.assertTrue(pages[self.first["image"]]["read"])
        if self.second["image"] != self.first["image"]:
            self.assertEqual(pages[self.second["image"]]["entries"], [])
            self.assertFalse(pages[self.second["image"]]["read"])
        self.assertEqual(syl["found"], 2)
        # A syllable Rey has no exact spelling for gives nothing (no prefix guesses).
        self.assertEqual(self.client.get(url, {"c": "药", "r": "zzz"}).json()["syllables"], [])
        self.assertTrue(index()[0]["pages"])
