"""Ponctuation : jamais dans un mot, à part dans une expression (punctuation.py).

Run: python manage.py test hakkadbapp.test_punctuation --settings=hakkadbapp.settings_test
"""
from django.test import SimpleTestCase, TestCase

from .models import LexiconAddition
from .punctuation import chinese_line, french_line, split_expression, split_token, strip_word


class SplitTest(SimpleTestCase):
    def test_token(self):
        self.assertEqual(split_token("“屋家，"), ["“", "屋家", "，"])
        self.assertEqual(split_token("好，你"), ["好", "，", "你"])
        self.assertEqual(split_token("字(ka1)，"), ["字(ka1)", "，"])
        self.assertEqual(split_token("«ma'a»,"), ["«ma'a»", ","])
        self.assertEqual(split_token("把:prendre"), ["把:prendre"])
        self.assertEqual(split_token("，"), ["，"])
        self.assertEqual(split_token("ka?", question=False), ["ka?"])

    def test_expression(self):
        self.assertEqual(split_expression("我 爱 屋家，", "ngai1 oi4 wuk5ka1,"),
                         ("我 爱 屋家 ，", "ngai1 oi4 wuk5ka1 ,"))
        # Les signes latins tapés dans les caractères deviennent chinois ; le pinyin suit les caractères.
        self.assertEqual(split_expression("你 好? “屋家”", "ngi2 ho3 wuk5ka1"),
                         ("你 好 ？ “ 屋家 ”", "ngi2 ho3 ? \" wuk5ka1 \""))
        # « ? » d'une lecture inconnue : pas un point d'interrogation.
        self.assertEqual(split_expression("屋 X家？", "wuk5 ka??"), ("屋 X家 ？", "wuk5 ka? ?"))
        self.assertEqual(split_expression("屋 家，", "wuk5 ka?"), ("屋 家 ，", "wuk5 ka? ,"))
        # Un signe au milieu d'un mot : deux mots.
        self.assertEqual(split_expression("好，你", "ho3,ngi2"), ("好 ， 你", "ho3 , ngi2"))
        self.assertEqual(split_expression("好，你", "ho3ngi2"), ("好 ， 你", "ho3 , ngi2"))
        # Déjà découpé : inchangé.
        self.assertEqual(split_expression("我 爱 屋家 ，", "ngai1 oi4 wuk5ka1 ,"), ("我 爱 屋家 ，", "ngai1 oi4 wuk5ka1 ,"))

    def test_word(self):
        self.assertEqual(strip_word("屋家，"), "屋家")
        self.assertEqual(strip_word("“屋 家”?"), "屋家")
        self.assertEqual(strip_word("wuk5ka1,", pinyin=True), "wuk5ka1")
        self.assertEqual(strip_word("wuk5ka?", pinyin=True), "wuk5ka?")

    def test_typography(self):
        self.assertEqual(french_line("ngai¹ oi⁴ wuk⁵ka¹ , ngi² ho³ ?"), "ngai¹ oi⁴ wuk⁵ka¹, ngi² ho³ ?")
        self.assertEqual(french_line("a ( b ) : c ... d !"), "a (b) : c... d !")
        self.assertEqual(french_line("a,b"), "a, b")
        self.assertEqual(chinese_line("我 爱 屋家 ， 你 呢 ？"), "我 爱 屋家，你 呢？")


class SavedTest(TestCase):
    def test_every_path(self):
        w = LexiconAddition.objects.create(kind="word", hanzi="屋家，", pinyin="wuk5ka1,")
        self.assertEqual((w.hanzi, w.pinyin), ("屋家", "wuk5ka1"))
        e = LexiconAddition.objects.create(kind="expression", hanzi="我 爱 屋家。", pinyin="ngai1 oi4 wuk5ka1.")
        self.assertEqual((e.hanzi, e.pinyin), ("我 爱 屋家 。", "ngai1 oi4 wuk5ka1 ."))
