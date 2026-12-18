"""Builds the compact pronunciation files used by the converter's dictionary
modes ("Dictionnaire Bao'an", "McIver" -- static/hakkadbapp/js/converter.js).

    python manage.py build_dict_index              # every source
    python manage.py build_dict_index mciver       # one source

Sources live in hakkadbapp/data/pronunciation/ (meihui: the CSV
meihui_wordlist.csv, as downloaded; wiktionary: wiktionary_hakka.jsonl, from
manage.py fetch_wiktionary) (git/vercel-ignored, so the
page can't load them in production). This writes only what the converter
needs -- readable (hanzi, syllable, tone) triples -- to static files that do
get deployed: hakkadbapp/static/hakkadbapp/data/<name>.json, rows of
[trad, syllable, tone, simp?], plus "pages" (the pages of each row, same
order: dictionary pages for Bao'an and McIver, PDF pages for the books) and
"low" (indexes of the rows the source marks confidence="low").

Bao'an and McIver feed the converter. The books (Chappell & Lamarre, Hakka
Made Easy, Sung Him Tong) feed only the Dictionnaires and the
correspondences, with their own tone numbers.

Tones are numbered like the Bao'an dictionary (traditional 8-tone order):
1 yinping, 2 yangping, 3 shangsheng, 5 qusheng, 7 yinru, 8 yangru -- so every
source shares one tone scale, and romanization.json's systems map Wenfa
tones onto it.

Rerun after every edit of a source file, then collectstatic (deploy.bat), then
`manage.py derive_source_mapping <source> --write` if the mapping should follow.
"""
import json
import re
import unicodedata
from pathlib import Path

from django.core.management.base import BaseCommand, CommandError
from opencc import OpenCC

APP_DIR = Path(__file__).resolve().parents[2]
SOURCE_DIR = APP_DIR / "data" / "pronunciation"
TARGET_DIR = APP_DIR / "static" / "hakkadbapp" / "data"


# -- Bao'an: 客家話大辭典（寶安腔）, 陳志明 ------------------------------------
def baoan_readings(entry):
    """One reading per entry, syllable and tone already separated."""
    if entry.get("syllable") and entry.get("tone") is not None:
        yield entry["syllable"], int(entry["tone"])


# -- McIver: A Chinese-English Dictionary, Hakka-Dialect (Hakka index) -------
# Tones are diacritics on the vowel. Checked against the Bao'an dictionary on
# shared characters (see the converter's history): no mark = yinping (1),
# circumflex = yangping (2), acute = shangsheng (3), grave = qusheng (5); on
# -p/-t/-k syllables no mark = yinru (7) and acute (or grave) = yangru (8) --
# the opposite of the usual "dot for the upper entering tone" description,
# which the scan transcription doesn't carry anyway.
_MCIVER_TONE_MARKS = {"̂": 2, "́": 3, "̀": 5}
_MCIVER_STRIP = re.compile("[̀́̂̌]")  # tone marks (and a stray caron); ṳ's mark stays


def mciver_readings(entry):
    """Every reading of an entry. The raw strings sometimes hold several
    readings or editorial notes ("thò c. thùi", "fù: kú", "=neu", "sap (sa"):
    split on separators, drop abbreviations ("c.", "s.") and anything that
    isn't a plain syllable afterwards."""
    for detail in entry.get("readingsDetail") or [{"reading": r} for r in entry.get("readings", [])]:
        for token in re.split(r"[\s:;,=()]+", detail.get("reading") or ""):
            if not token or token.endswith("."):
                continue
            decomposed = unicodedata.normalize("NFD", token.lower())
            marks = [m for m in decomposed if m in _MCIVER_TONE_MARKS]
            syllable = unicodedata.normalize("NFC", _MCIVER_STRIP.sub("", decomposed))
            if not re.fullmatch(r"[a-zṳ]+", syllable):
                continue
            if syllable[-1] in "ptk":
                tone = 8 if marks else 7
            else:
                tone = _MCIVER_TONE_MARKS[marks[0]] if marks else 1
            yield syllable, tone


# -- 梅惠客家話詞表 (Meizhou–Huizhou Hakka Wordlist), a CSV of words ---------
# Columns 普通話, 梅惠客家話, 拼音, 詞類, 詞根詞源, 通語詞, 備註; variants split
# by « / » in both the word and its reading. Pinyin hakka de Meixian, tones
# 1-6 numbered like Wenfa (5, 6 : entering): kept as written. A character's
# readings come from the words whose characters and syllables line up.
MEIHUI_HAN = re.compile(r"[\u3400-\u9fff\uf900-\ufaff\U00020000-\U0003134f]")
MEIHUI_SYLLABLE = re.compile(r"([a-z]+)([1-6])")


def meihui_words(path):
    """The CSV's rows as words: [{"h": [forms], "p": [readings], "m": mandarin,
    "c": categories, "n": note, "t": common word?}], in file order."""
    import csv

    words = []
    with path.open(encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            forms = [x.strip() for x in (row.get("梅惠客家話") or "").split("/") if x.strip()]
            if not forms:
                continue
            words.append({
                "h": forms,
                "p": [x.strip() for x in (row.get("拼音") or "").split("/")],
                "m": (row.get("普通話") or "").strip(),
                "c": [x.strip() for x in (row.get("詞類") or "").split("/") if x.strip()],
                "n": (row.get("備註") or "").strip(),
                "t": (row.get("通語詞") or "").strip() == "是",
            })
    return words


def meihui_entries(words):
    """build()'s {"entries": ...}: one entry per character of an aligned word
    form, its "page" = the word's row (1-based)."""
    entries = {}
    for k, w in enumerate(words, 1):
        for form, reading in zip(w["h"], w["p"]):
            chars = MEIHUI_HAN.findall(form)
            syllables = reading.split()
            if not chars or len(chars) != len(syllables):
                continue
            for char, syllable in zip(chars, syllables):
                m = MEIHUI_SYLLABLE.fullmatch(syllable)
                if m:    # neutral tone (0) and tone values (31, 11...) left out
                    entries[str(len(entries))] = {"hanzi": char, "syllable": m.group(1), "tone": m.group(2),
                                                  "readable": True, "page": k, "order": len(entries)}
    return {"entries": entries, "meta": {
        "title": "梅惠客家話詞表 (Meizhou–Huizhou Hakka Wordlist)", "author": "",
        "romanization": "pinyin hakka de Meixian, tons 1 à 6 comme le Wenfa",
        "tones": {"1": "陰平", "2": "陽平", "3": "上聲", "4": "去聲", "5": "陰入", "6": "陽入"}}}


# -- Wiktionary (Wiktextract, kaikki.org: manage.py fetch_wiktionary) --------
# Meixian readings in Guangdong Romanization, the 梅惠 list's spelling (vug⁵):
# superscript tones made digits, read with the "meihui" system. A character's
# readings come from the entries whose characters and syllables line up.
_SUPER = str.maketrans("⁰¹²³⁴⁵⁶⁷⁸⁹", "0123456789")


def wiktionary_readings(text):
    """"vug⁵, vu² / vug⁵ ka¹" -> ["vug5", "vu2", "vug5 ka1"]."""
    return [r.strip() for r in re.split(r"[,/;]", text.translate(_SUPER).lower()) if r.strip()]


def wiktionary_words(path):
    """The entries of wiktionary_hakka.jsonl, in file order."""
    with path.open(encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def wiktionary_entries(words):
    entries = {}
    for k, w in enumerate(words, 1):
        chars = MEIHUI_HAN.findall(w["w"])
        for sound in w["h"]:
            if sound["s"] != "gd":
                continue
            for reading in wiktionary_readings(sound["p"]):
                syllables = reading.split()
                if not chars or len(chars) != len(syllables):
                    continue
                for char, syllable in zip(chars, syllables):
                    m = MEIHUI_SYLLABLE.fullmatch(syllable)
                    if m:
                        entries[str(len(entries))] = {"hanzi": char, "syllable": m.group(1), "tone": m.group(2),
                                                      "readable": True, "page": k, "order": len(entries)}
    return {"entries": entries, "meta": {
        "title": "Wiktionary (Wiktextract, kaikki.org) — prononciations hakka de Meixian", "author": "",
        "romanization": "romanisation du Guangdong (pinyin hakka de Meixian), comme le 梅惠客家話詞表",
        "tones": {"1": "陰平", "2": "陽平", "3": "上聲", "4": "去聲", "5": "陰入", "6": "陽入"}}}


def book_readings(entry):
    """The book indexes (Chappell & Lamarre, Hakka Made Easy, Sung Him Tong):
    syllable and tone as the book writes them."""
    if entry.get("syllable") and entry.get("tone") is not None:
        yield entry["syllable"], int(entry["tone"])


SOURCES = {
    "chappell": {
        "file": "chappellLamarreIndex.json",
        "target": "chappell_lamarre_prons.json",
        "readings": book_readings,
    },
    "hme": {
        "file": "hakkaMadeEasyIndex.json",
        "target": "hakka_made_easy_prons.json",
        "readings": book_readings,
    },
    "sht": {
        "file": "sungHimTongIndex.json",
        "target": "sung_him_tong_prons.json",
        "readings": book_readings,
    },
    "baoan": {
        "file": "hakkaDictIndex.json",
        "target": "hakka_dict_prons.json",
        # hakkadictionary.com: kept out of /static/, served to members only.
        "private": True,
        "readings": baoan_readings,
    },
    "mciver": {
        "file": "mciverIndex.json",
        "target": "mciver_prons.json",
        "readings": mciver_readings,
    },
    "meihui": {
        # Licence not checked yet: members only, like hakkadictionary.com.
        "file": "meihui_wordlist.csv",
        "target": "meihui_prons.json",
        "words": "meihui_words.json",
        "private": True,
        "readings": book_readings,
    },
    "wiktionary": {
        # CC BY-SA 4.0: public, cited with its source (see wiktionary.py).
        "file": "wiktionary_hakka.jsonl",
        "target": "wiktionary_prons.json",
        "words": "wiktionary_words.json",
        "readings": book_readings,
    },
}
# Sources read as a list of words (words file in private_data/, read by the server).
WORD_SOURCES = {"meihui": (meihui_words, meihui_entries), "wiktionary": (wiktionary_words, wiktionary_entries)}


class Command(BaseCommand):
    help = "Compact the dictionary indexes of data/pronunciation/ into the converter's static files."

    def add_arguments(self, parser):
        parser.add_argument("sources", nargs="*", help=f"Among {', '.join(SOURCES)} (default: all).")

    def handle(self, *args, sources, **options):
        unknown = set(sources) - set(SOURCES)
        if unknown:
            raise CommandError(f"Source(s) inconnue(s) : {', '.join(sorted(unknown))}")
        t2s = OpenCC("t2s")
        for name in sources or SOURCES:
            self.build(name, SOURCES[name], t2s)

    def build(self, name, spec, t2s):
        source = SOURCE_DIR / spec["file"]
        if not source.exists():
            raise CommandError(f"Fichier introuvable : {source}")
        if spec.get("words"):
            read, entries = WORD_SOURCES[name]
            words = read(source)
            data = entries(words)
            target = APP_DIR / "private_data" / spec["words"]
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(json.dumps({"meta": data["meta"], "words": words}, ensure_ascii=False,
                                         separators=(",", ":")), encoding="utf-8")
            self.stdout.write(f"[{name}] {len(words)} mots écrits dans {target} ({target.stat().st_size // 1024} Ko).")
        else:
            data = json.loads(source.read_text(encoding="utf-8"))

        seen = {}
        prons, pages, low = [], [], []
        skipped = 0
        for entry in sorted(data["entries"].values(), key=lambda e: e.get("order", 0)):
            hanzi = entry.get("hanzi")
            readings = list(spec["readings"](entry)) if hanzi and entry.get("readable") else []
            if not readings:
                skipped += 1
                continue
            simp = t2s.convert(hanzi)
            entry_pages = [p for p in (entry.get("pages") or [entry.get("page")]) if p is not None]
            for syllable, tone in readings:
                key = (hanzi, syllable, tone)
                if key in seen:
                    k = seen[key]
                    pages[k] += [p for p in entry_pages if p not in pages[k]]
                    continue
                seen[key] = len(prons)
                if entry.get("confidence") == "low":
                    low.append(len(prons))
                # [trad, syllable, tone] or [trad, syllable, tone, simp] when they differ.
                prons.append([hanzi, syllable, tone] + ([simp] if simp != hanzi else []))
                pages.append(list(entry_pages))

        meta = data.get("meta", {})
        payload = {
            "meta": {
                "source": name,
                "title": meta.get("title", ""),
                "author": meta.get("author", ""),
                "tones": meta.get("tones", {}),
                "romanization": meta.get("romanization", ""),
                "count": len(prons),
            },
            "prons": prons,
            "pages": pages,
            "low": low,
        }
        target = (APP_DIR / "private_data" if spec.get("private") else TARGET_DIR) / spec["target"]
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        size_kb = target.stat().st_size // 1024
        self.stdout.write(self.style.SUCCESS(
            f"[{name}] {len(prons)} prononciations écrites dans {target} ({size_kb} Ko) ; "
            f"{skipped} entrées illisibles ou sans lecture ignorées."
        ))
