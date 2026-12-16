"""hakkadictionary.com: a record laid out for the Dictionnaires page."""
from django.test import SimpleTestCase

from . import hakkadict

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
