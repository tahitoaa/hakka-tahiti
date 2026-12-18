"""📖 Lecteur « Livres anciens » (books.py): McIver's syllable order and pages, the shared page API."""
import io
from unittest import mock

from django.contrib.auth.models import User
from django.test import TestCase

from . import books
from .models import BookPage


class McIverIndexTest(TestCase):
    def setUp(self):
        index = {"meta": {"first": 1, "last": 100, "offset": 15}, "marks": [[10, "cha"], [40, "chhon"], [90, "yung"]]}
        weights = {"cha": 10, "chak": 10, "chon": 30, "chhon": 10, "chong": 20, "fu": 20, "yung": 5}
        self.patches = [mock.patch.object(books, "mciver_index", return_value=index),
                        mock.patch.object(books, "mciver_weights", return_value=weights)]
        for p in self.patches:
            p.start()
            self.addCleanup(p.stop)

    def test_order(self):
        # The aspirated syllable right after the unaspirated one.
        self.assertEqual(sorted(["chhon", "chong", "chon", "cha"], key=books.mciver_key), ["cha", "chon", "chhon", "chong"])

    def test_pages(self):
        self.assertEqual(books.mciver_pages("chhon"), {"syllable": "chhon", "first": 39, "last": 41, "exact": True})
        chon = books.mciver_pages("chon")
        self.assertFalse(chon["exact"])
        self.assertTrue(10 <= chon["first"] <= chon["last"] <= 40)
        # A page read gives its header: a new mark.
        BookPage.objects.create(book="mciver", image=60, header="fu")
        self.assertEqual(books.mciver_pages("fu")["exact"], True)


class BookPageApiTest(TestCase):
    def test_page_and_read(self):
        url = "/api/livres/mciver/page/62"
        self.assertEqual(self.client.get(url).status_code, 403)
        self.client.force_login(User.objects.create_user("ed"))
        d = self.client.get(url).json()
        self.assertEqual((d["image"], d["page"], d["prev"], d["next"], d["read"]), (62, 47, 61, 63, False))
        self.assertIn("page62-1280px", d["url"])
        BookPage.objects.create(book="mciver", image=62, page=47, header="chhon",
                                entries=[{"hanzi": "穿", "reading": "chhon", "english": "to pierce", "french": "percer", "kind": "caractère"}])
        d = self.client.post(url).json()   # already read: kept, no AI
        self.assertTrue(d["cached"])
        self.assertEqual(d["entries"][0]["french"], "percer")
        self.assertEqual(self.client.get("/api/livres/xx/page/1").status_code, 404)

    def test_columns(self):
        from PIL import Image
        buf = io.BytesIO()
        Image.new("L", (1000, 1500), 255).save(buf, format="PNG")
        parts = books.columns(buf.getvalue())
        self.assertEqual(len(parts), 2)
        self.assertEqual(Image.open(io.BytesIO(parts[0])).size, (530, 1500))   # half + 3 % overlap
        self.assertEqual(books.columns(b"not an image"), [b"not an image"])
