"""hakkadictionary.com: a record laid out for the Dictionnaires page."""
from unittest.mock import patch

from django.test import SimpleTestCase, TestCase

from . import hakkadict
from .models import HakkadictTranslation

RECORD = {
    "pronunciation": "fan<sup>1</sup> (藩)",
    "maciver": "fan",
    "data": "[1] 更代。替換。<ul><li class=\"word-item\">〔更番〕替換。</li></ul>"
            "[2] 外國。<ul><li class=\"word-item\">〈番人〉=外族人。</li>"
            "<li class=\"word-item\">〈番背(poi<sup><sup>5</sup></sup>)〉=〈番片〉=異國地方。</li>"
            "<li class=\"word-item\">〈番鹼(kan<sup><sup>3</sup></sup>、或鹻、梘〔kan<sup><sup>3</sup></sup>〕)〉=肥皂。</li></ul>"
            "[3] 糧。<ul></ul>",
}


class DetailTest(SimpleTestCase):
    def test_reading_and_hint(self):
        self.assertEqual(hakkadict._pron(RECORD), ("fan1", "藩"))
        self.assertEqual(hakkadict._pron({"pronunciation": "hang<sup>3</sup> (桁上聲)<br>(有些地區用去聲)"}),
                         ("hang3", "桁上聲 · 有些地區用去聲"))

    def test_senses_and_words(self):
        d = hakkadict._detail(RECORD, "番", known={"番人"})
        self.assertEqual(d["reading"], "fan1")
        self.assertEqual([s["gloss"] for s in d["senses"]], ["更代。替換。", "外國。", "糧。"])
        lit = d["senses"][0]["items"][0]
        self.assertEqual((lit["words"][0]["label"], lit["words"][0]["spoken"], lit["text"]), ("更番", False, "替換。"))
        people, abroad, soap = d["senses"][1]["items"]
        self.assertTrue(people["words"][0]["known"])
        self.assertEqual([w["label"] for w in abroad["words"]], ["番背(poi5)", "番片"])
        self.assertEqual(abroad["text"], "異國地方。")
        self.assertFalse(abroad["words"][1]["known"])
        # Nested brackets stay inside the word.
        self.assertEqual(soap["words"][0]["label"], "番鹼(kan3、或鹻、梘〔kan3〕)")
        self.assertEqual(soap["text"], "肥皂。")
        # A sense without words does not repeat its heading.
        self.assertEqual(d["senses"][2]["items"], [])


class TranslationTest(TestCase):
    """🇫🇷 The French of the dictionary's Chinese: the AI, a batch at a time, kept."""

    def setUp(self):
        hakkadict._cache.clear()

    def answer(self, system, message, schema, max_tokens=0):
        import json
        items = [json.loads(line) for line in message.splitlines()[1:]]
        self.asked.append(items)
        return {"items": [{"id": x["id"], "fr": f"FR {x['zh']}", "mandarin": x["kind"] == "word"} for x in items]}

    def test_translated_once_then_shown(self):
        self.asked = []
        with patch.object(hakkadict, "fetch", return_value=[RECORD]), patch("hakkadbapp.assistant._call", self.answer):
            before = hakkadict.lookup("番")
            self.assertEqual(before["fr"], {"texts": {}, "words": {}})
            texts, words = hakkadict._wanted(before)
            self.assertIn("外國。", texts)
            self.assertIn("異國地方。", texts)
            self.assertIn("番背(poi5)", words)
            self.assertEqual(before["untranslated"], len(texts) + len(words))
            # Two batches of 3, then nothing left; nothing asked again.
            first = hakkadict.translate("番", batch=3)
            self.assertEqual(first["untranslated"], before["untranslated"] - 3)
            while hakkadict.translate("番", batch=3)["untranslated"]:
                pass
            asked = len(self.asked)
            after = hakkadict.lookup("番")
            hakkadict.translate("番", batch=3)
            self.assertEqual(len(self.asked), asked)
        self.assertEqual(after["untranslated"], 0)
        self.assertEqual(after["fr"]["texts"]["外國。"], "FR 外國。")
        self.assertEqual(after["fr"]["words"]["番人"], {"fr": "FR 番人", "mandarin": True})
        self.assertEqual(HakkadictTranslation.objects.get().char, "番")

    def test_endpoint_editors_only(self):
        from django.contrib.auth.models import Group, User

        from .permissions import READERS_GROUP
        reader = User.objects.create_user("lec", password="x")
        reader.groups.add(Group.objects.get_or_create(name=READERS_GROUP)[0])
        self.client.force_login(reader)
        r = self.client.post("/api/hakkadict/traduction", '{"q": "番"}', content_type="application/json")
        self.assertEqual(r.status_code, 403)
        self.client.logout()
        self.assertEqual(self.client.post("/api/hakkadict/traduction", '{"q": "番"}', content_type="application/json").status_code, 403)


class MembersOnlyTest(TestCase):
    """hakkadictionary.com (and its Bao'an index): quoted with its source, to signed-in members only."""

    def setUp(self):
        from django.contrib.auth.models import User
        from . import source_rules
        self.user = User.objects.create_user("membre", password="x")
        # A tiny payload, so the test doesn't compute the whole table.
        payload = {"rows": [["番", "", "fan1", "fan¹|Bao'an|80", "fan1", "foreign", "faan1",
                             {"baoan": [["fan¹", "12", ""]], "mciver": [["fan¹", "3", ""]]}]],
                   "rules": {"baoan": {}, "mciver": {}}, "order": ["baoan", "mciver"],
                   "sources": [{"id": "baoan"}, {"id": "mciver"}], "hakka": ["baoan", "mciver"], "examples": {}}
        source_rules._cache["payload"] = (1e18, payload)
        source_rules._cache.pop("public", None)
        source_rules._cache.pop("doubtful", None)

    def tearDown(self):
        from . import source_rules
        for key in ("payload", "public", "doubtful"):
            source_rules._cache.pop(key, None)

    def test_private_index_needs_a_member(self):
        url = "/api/index-prive/hakka_dict_prons.json"
        self.assertEqual(self.client.get(url).status_code, 403)
        self.client.force_login(self.user)
        r = self.client.get(url)
        self.assertEqual(r.status_code, 200)
        self.assertIn(b'"prons"', b"".join(r.streaming_content))
        self.assertEqual(self.client.get("/api/index-prive/..%2Fsettings.py").status_code, 404)

    def test_not_in_static_any_more(self):
        from . import pronunciation_sources as ps
        self.assertFalse((ps.DATA_DIR / "hakka_dict_prons.json").exists())
        self.assertTrue(ps.data_path("hakka_dict_prons.json").exists())

    def test_sources_table_without_baoan_for_visitors(self):
        d = self.client.get("/api/sources-table").json()
        self.assertEqual(d["hakka"], ["mciver"])
        self.assertEqual(d["rows"][0][7], {"mciver": [["fan¹", "3", ""]]})
        self.assertEqual(d["rows"][0][3], "")
        self.assertNotIn("baoan", [s["id"] for s in d["sources"]])
        self.client.force_login(self.user)
        d = self.client.get("/api/sources-table").json()
        self.assertIn("baoan", d["hakka"])

    def test_reading_settings_and_page(self):
        r = self.client.get("/converter/")
        self.assertNotContains(r, 'data-source="baoan"')
        self.assertNotContains(r, "hakka_dict_prons.json")
        self.client.force_login(self.user)
        r = self.client.get("/converter/")
        self.assertContains(r, "/api/index-prive/hakka_dict_prons.json")
        self.assertContains(r, 'href="https://www.hakkadictionary.com/zh-tw/hakkadict/"')

    def test_dictionary_page(self):
        r = self.client.get("/dictionnaire-caracteres")
        self.assertNotContains(r, "客家話大辭典（寶安腔）, 陳志明 — version en ligne")
        self.client.force_login(self.user)
        r = self.client.get("/dictionnaire-caracteres")
        self.assertContains(r, "www.hakkadictionary.com</a>")

    def test_lookup_needs_an_editor(self):
        self.assertEqual(self.client.get("/api/hakkadict?q=番").status_code, 403)


class MeihuiTest(TestCase):
    """梅惠客家話詞表: its words for members, read in Wenfa."""

    def test_wenfa(self):
        from . import meihui
        self.assertEqual(meihui.wenfa("vug5 ha1"), "wuk5 ha1")
        self.assertEqual(meihui.wenfa("bui1 zii3"), "bui1 zi3")
        self.assertEqual(meihui.wenfa("shid6 fan4"), "shit6 fan4")

    def test_lookup_members_only(self):
        from django.contrib.auth.models import User
        self.assertEqual(self.client.get("/api/meihui?q=屋下").status_code, 403)
        self.client.force_login(User.objects.create_user("m", password="x"))
        d = self.client.get("/api/meihui?q=屋下").json()
        self.assertEqual(d["words"][0]["forms"][0]["simp"], "屋下")
        self.assertIn("梅惠客家話詞表", d["credit"])
        d = self.client.get("/api/meihui?q=wuk5 ha1").json()
        self.assertEqual(d["words"][0]["forms"][0]["simp"], "屋下")

    def test_index_private(self):
        from . import pronunciation_sources as ps
        self.assertTrue((ps.PRIVATE_DIR / "meihui_prons.json").exists())
        self.assertIn("meihui", ps.RESTRICTED)


class LicenceTest(TestCase):
    """A definition that repeats a licensed source's is flagged; a short gloss isn't."""

    def setUp(self):
        from . import licence
        from .models import SourceTranslation
        from . import meihui
        row = next(w for w in meihui.words() if w["h"][0] == "屋下")["row"]
        SourceTranslation.objects.create(source="meihui", key=str(row), french="la maison familiale, le foyer d'origine")
        licence.forget()

    def tearDown(self):
        from . import licence
        licence.forget()

    def test_too_close(self):
        from . import licence
        self.assertTrue(licence.warning("屋下", "La maison familiale ; le foyer d'origine."))
        self.assertEqual(licence.warning("屋下", "maison"), "")
        self.assertEqual(licence.warning("屋下", "chez soi, là où l'on habite avec les siens"), "")
        self.assertEqual(licence.warning("番", "la maison familiale, le foyer d'origine"), "")

    def test_addition_json_carries_it(self):
        from .additions import _addition_json
        from .models import LexiconAddition
        a = LexiconAddition.objects.create(kind=LexiconAddition.KIND_WORD, hanzi="屋下", pinyin="wuk5 ha1",
                                           french="la maison familiale, le foyer d'origine")
        self.assertIn("trop proche", _addition_json(a)["licence"])

    def test_meihui_payload(self):
        from . import meihui
        d = meihui.payload("屋下")
        w = d["words"][0]
        self.assertEqual(w["forms"][0], {"simp": "屋下", "trad": ""})
        self.assertEqual(w["fr"], "la maison familiale, le foyer d'origine")
        self.assertEqual(w["mandarin"], ["家", "老家"])
        self.assertEqual(w["kinds"][0], {"zh": "名詞", "fr": "nom"})
        self.assertIn("梅惠客家話詞表", d["credit"])


WIKTEXTRACT_SAMPLE = [
    {"word": "屋", "lang": "Chinese", "pos": "character",
     "senses": [{"glosses": ["house; dwelling"]}, {"glosses": ["room"]}],
     "sounds": [{"zh_pron": "wū", "tags": ["Mandarin", "Pinyin"]},
                {"zh_pron": "vuk", "tags": ["Hakka", "Pha̍k-fa-sṳ", "Sixian"]},
                {"zh_pron": "vug⁵", "tags": ["Guangdong-Romanization", "Hakka", "Meixian"]},
                {"ipa": "/vuk̚²/", "tags": ["Hakka", "Sixian"]}]},
    {"word": "屋家", "lang": "Chinese", "pos": "noun",
     "senses": [{"glosses": ["home; family house"]}],
     "sounds": [{"zh-pron": "vug⁵ ga¹", "tags": ["Hakka", "Guangdong Romanization", "Meixian"]}]},
    {"word": "屋家", "lang": "Chinese", "pos": "verb", "senses": [{"glosses": ["to stay at home"]}],
     "sounds": [{"zh-pron": "vug⁵ ga¹", "tags": ["Hakka", "Guangdong Romanization", "Meixian"]}]},
    {"word": "电脑", "lang": "Chinese", "pos": "noun",
     "senses": [{"glosses": ["simplified form of 電腦"]}],
     "sounds": [{"zh_pron": "diàn", "tags": ["Mandarin"]}]},
]


class WiktionaryTest(TestCase):
    """Wiktionary: its Hakka entries kept (fetch_wiktionary), indexed (build_dict_index) and looked up."""

    def setUp(self):
        import json
        import tempfile
        from pathlib import Path
        from .management.commands import build_dict_index as b
        from .management.commands import fetch_wiktionary as f
        from . import wiktionary

        self.words = list(f.reduce(WIKTEXTRACT_SAMPLE).values())
        self.tmp = tempfile.TemporaryDirectory()
        path = Path(self.tmp.name) / "wiktionary_words.json"
        path.write_text(json.dumps({"words": self.words}, ensure_ascii=False), encoding="utf-8")
        self.old, wiktionary.FILE = wiktionary.FILE, path
        wiktionary._cache.clear()
        self.entries = b.wiktionary_entries(self.words)["entries"]

    def tearDown(self):
        from . import wiktionary
        wiktionary.FILE = self.old
        wiktionary._cache.clear()
        self.tmp.cleanup()

    def test_reduce(self):
        self.assertEqual([w["w"] for w in self.words], ["屋", "屋家"])   # no Hakka reading: left out
        wu = self.words[0]
        self.assertEqual(wu["h"], [{"d": "sixian", "s": "pfs", "p": "vuk"}, {"d": "meixian", "s": "gd", "p": "vug⁵"}])
        self.assertEqual(wu["g"], ["house; dwelling", "room"])
        self.assertEqual(self.words[1]["pos"], ["noun", "verb"])          # one word, its parts of speech merged

    def test_index(self):
        readings = sorted((e["hanzi"], e["syllable"], e["tone"]) for e in self.entries.values())
        self.assertEqual(readings, [("家", "ga", "1"), ("屋", "vug", "5"), ("屋", "vug", "5")])

    def test_lookup_public(self):
        d = self.client.get("/api/wiktionary?q=屋").json()
        self.assertEqual(d["words"][0]["simp"], "屋")
        self.assertEqual(d["words"][0]["meixian"], [{"p": "vug5", "wenfa": "wuk5"}])
        self.assertEqual(d["words"][0]["others"][0]["dialect"], "Sixian")
        self.assertTrue(d["words"][0]["url"].startswith("https://en.wiktionary.org/wiki/"))
        self.assertIn("CC BY-SA", d["credit"])
        self.assertEqual(self.client.get("/api/wiktionary?q=wuk5 ga1").json()["words"][0]["simp"], "屋家")
        self.assertEqual(self.client.get("/api/wiktionary?q=family").json()["words"][0]["simp"], "屋家")

    def test_rechercher_section(self):
        from .search_sources import search
        from django.contrib.auth.models import AnonymousUser
        sections = {s["id"]: s for s in search("屋家", AnonymousUser())["sections"]}
        self.assertEqual(sections["wiktionary"]["items"][0]["link"], "https://en.wiktionary.org/wiki/%E5%B1%8B%E5%AE%B6")
