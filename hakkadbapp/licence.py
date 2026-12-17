"""Definitions too close to a work under licence.

The lexicon's French must be the association's own wording. A definition
that repeats the French translation of a licensed source (the 梅惠客家話詞表,
hakkadictionary.com) for the same word is a copy: it gets a warning, to be
reworded. A single word or two (« maison », « petit frère ») isn't a copy:
only definitions of at least MIN_WORDS words are compared.

    too_close("屋下", "la maison, le foyer familial")
      -> [{"source": "梅惠客家話詞表", "text": "...", "similarity": 92}]

The licensed definitions are loaded once per instance (CACHE_SECONDS), keyed
by their word in simplified characters.
"""
import re
import time
import unicodedata
from collections import defaultdict
from difflib import SequenceMatcher

from opencc import OpenCC

CACHE_SECONDS = 600
MIN_WORDS = 3          # shorter definitions are not compared
THRESHOLD = 0.8        # SequenceMatcher ratio from which it is "too close"
_t2s = OpenCC("t2s")
_cache = {}
HAN = re.compile(r"[\u3400-\u9fff\uf900-\ufaff\U00020000-\U0003134f]")


def normalize(text):
    """Lower case, no accents, no punctuation, single spaces."""
    text = unicodedata.normalize("NFD", (text or "").lower())
    text = "".join(c for c in text if not unicodedata.combining(c))
    return " ".join(re.sub(r"[^\w\s]|_|\d", " ", text).split())


def _key(hanzi):
    return _t2s.convert("".join(HAN.findall(hanzi or "")))


def _build():
    """{simplified word: [(source, french)]} from the stored translations."""
    from .models import HakkadictTranslation, SourceTranslation
    from . import meihui

    index = defaultdict(list)
    rows = {str(w["row"]): w for w in meihui.words()}
    for t in SourceTranslation.objects.filter(source="meihui").only("key", "french"):
        w = rows.get(t.key)
        if w and t.french:
            for form in w["simp"]:
                index[form].append((meihui.NAME, t.french))
    for t in HakkadictTranslation.objects.only("char", "texts", "words"):
        for word, value in (t.words or {}).items():
            if value.get("fr"):
                index[_key(word)].append(("hakkadictionary.com", value["fr"]))
        for french in (t.texts or {}).values():
            if french:
                index[_key(t.char)].append(("hakkadictionary.com", french))
    return dict(index)


def index():
    stamp, data = _cache.get("index", (0, None))
    if data is None or time.time() - stamp > CACHE_SECONDS:
        data = _build()
        _cache["index"] = (time.time(), data)
    return data


def forget():
    _cache.pop("index", None)


def similarity(a, b):
    """0..1: how close two definitions are (normalized), 1 = one is the other
    or holds it whole."""
    a, b = normalize(a), normalize(b)
    if not a or not b:
        return 0.0
    if len(a.split()) >= MIN_WORDS and a in b or len(b.split()) >= MIN_WORDS and b in a:
        return 1.0
    return SequenceMatcher(None, a, b).ratio()


def too_close(hanzi, french):
    """The licensed definitions of this word that `french` repeats: [{source, text, similarity %}]."""
    if len(normalize(french).split()) < MIN_WORDS:
        return []
    out = []
    for source, text in index().get(_key(hanzi), []):
        if len(normalize(text).split()) < MIN_WORDS:
            continue
        ratio = similarity(french, text)
        if ratio >= THRESHOLD:
            out.append({"source": source, "text": text[:200], "similarity": round(100 * ratio)})
    return out


def warning(hanzi, french):
    """One line for the pages, or ''."""
    found = too_close(hanzi, french)
    if not found:
        return ""
    best = max(found, key=lambda f: f["similarity"])
    return (f"Définition trop proche de {best['source']} (ouvrage sous licence, {best['similarity']} % de ressemblance) : "
            f"reformulez avec vos propres mots.")
