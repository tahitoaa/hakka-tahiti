"""Keeps the Hakka part of the Chinese Wiktionary, as extracted by Wiktextract
(kaikki.org): every entry with a Hakka pronunciation, reduced to what the
Dictionnaires show -- the word, its parts of speech, its English glosses and
its Hakka readings (Meixian in Guangdong Romanization, Sixian in Pha̍k-fa-sṳ
and in the Hakka Romanization System).

    python manage.py fetch_wiktionary                  # downloads (streamed, nothing else is kept)
    python manage.py fetch_wiktionary --from dump.jsonl[.gz]
    python manage.py build_dict_index wiktionary       # then: the index and the words

Writes data/pronunciation/wiktionary_hakka.jsonl (git-ignored), one entry per
line: {"w": word, "pos": [...], "g": [glosses], "h": [{"d": dialect, "s":
system, "p": reading}]}. Entries of the same word (one per part of speech)
are merged.

Wiktionary: CC BY-SA 4.0 -- cited with its source and a link to each page;
its glosses are not copied into the lexicon.
"""
import gzip
import io
import json
import re
import urllib.request

from django.core.management.base import BaseCommand, CommandError

from .build_dict_index import SOURCE_DIR

URL = "https://kaikki.org/dictionary/Chinese/kaikki.org-dictionary-Chinese.jsonl"
TARGET = SOURCE_DIR / "wiktionary_hakka.jsonl"
MAX_GLOSSES = 6
# Glosses that only send to another page ("simplified form of 屋").
REDIRECT = re.compile(r"^(alternative|simplified|traditional|variant|obsolete|archaic|dialectal)\b.* (form|spelling) of\b",
                      re.IGNORECASE)


def _tags(sound):
    return [str(t).lower() for t in (sound.get("tags") or []) + (sound.get("raw_tags") or [])]


def hakka_sounds(entry):
    """[{"d", "s", "p"}]: the Hakka readings of an entry. d = dialect (meixian,
    sixian, hailu...), s = system (gd = Guangdong Romanization, pfs =
    Pha̍k-fa-sṳ, hrs = Hakka Romanization System); IPA left out."""
    out = []
    for sound in entry.get("sounds") or []:
        reading = (sound.get("zh_pron") or sound.get("zh-pron") or "").strip()
        tags = _tags(sound)
        if not reading or not any("hakka" in t for t in tags) or sound.get("ipa"):
            continue
        text = " ".join(tags)
        if "guangdong" in text or "meixian" in text:
            system, dialect = "gd", "meixian"
        elif "pha̍k-fa-sṳ" in text or "phak-fa-su" in text or "pfs" in tags:
            system = "pfs"
            dialect = next((d for d in ("sixian", "hailu", "dabu", "raoping", "zhao'an") if d in text), "sixian")
        elif "hakka-romanization-system" in text or "hrs" in tags:
            system = "hrs"
            dialect = next((d for d in ("sixian", "hailu", "dabu", "raoping", "zhao'an") if d in text), "sixian")
        else:
            continue
        item = {"d": dialect, "s": system, "p": reading}
        if item not in out:
            out.append(item)
    return out


def glosses(entry):
    out = []
    for sense in entry.get("senses") or []:
        for g in sense.get("glosses") or []:
            g = str(g).strip()
            if g and not REDIRECT.match(g) and g not in out:
                out.append(g)
    return out


def reduce(entries):
    """{word: compact entry} from Wiktextract entries, keeping those with a Hakka reading."""
    words = {}
    for entry in entries:
        word = entry.get("word")
        sounds = hakka_sounds(entry)
        if not word or not sounds:
            continue
        w = words.setdefault(word, {"w": word, "pos": [], "g": [], "h": []})
        if entry.get("pos") and entry["pos"] not in w["pos"]:
            w["pos"].append(entry["pos"])
        w["g"] += [g for g in glosses(entry) if g not in w["g"]]
        w["h"] += [s for s in sounds if s not in w["h"]]
    for w in words.values():
        w["g"] = w["g"][:MAX_GLOSSES]
    return words


def read_lines(stream):
    """The entries of a JSONL stream; lines without « Hakka » aren't parsed (most of them)."""
    for raw in stream:
        line = raw.decode("utf-8", "replace") if isinstance(raw, bytes) else raw
        if "Hakka" not in line:
            continue
        try:
            yield json.loads(line)
        except json.JSONDecodeError:
            continue


class Command(BaseCommand):
    help = "Keep the Hakka entries of the Chinese Wiktionary (Wiktextract, kaikki.org)."

    def add_arguments(self, parser):
        parser.add_argument("--from", dest="source", default="", help="A local Wiktextract JSONL file (.gz accepted).")
        parser.add_argument("--url", default=URL)

    def handle(self, *args, source, url, **options):
        if source:
            opener = gzip.open if source.endswith(".gz") else open
            with opener(source, "rb") as stream:
                words = reduce(read_lines(stream))
        else:
            self.stdout.write(f"Téléchargement (en flux) de {url}…")
            request = urllib.request.Request(url, headers={"User-Agent": "hakka-lexicon-builder/1.0"})
            try:
                with urllib.request.urlopen(request, timeout=120) as response:
                    stream = gzip.GzipFile(fileobj=response) if url.endswith(".gz") else io.BufferedReader(response)
                    words = reduce(read_lines(stream))
            except OSError as err:
                raise CommandError(f"Téléchargement impossible : {err}")
        TARGET.parent.mkdir(parents=True, exist_ok=True)
        with TARGET.open("w", encoding="utf-8") as f:
            for w in words.values():
                f.write(json.dumps(w, ensure_ascii=False) + "\n")
        meixian = sum(1 for w in words.values() if any(s["s"] == "gd" for s in w["h"]))
        self.stdout.write(self.style.SUCCESS(
            f"{len(words)} entrées avec une lecture hakka ({meixian} en Meixian) écrites dans {TARGET}."))
