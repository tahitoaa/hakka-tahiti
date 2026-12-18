"""The "Sources" page, rethought: every character of every source in one
table, and the correspondence rules from each source to Wenfa, inferred from
the data.

Sources: the lexicon (Wenfa); the Hakka indexes built by `manage.py
build_dict_index` -- Bao'an and McIver (dictionaries), Chappell & Lamarre,
Hakka Made Easy and Sung Him Tong (books), each reading with its pages;
Cantonese and Mandarin (Unicode Unihan: Jyutping, pinyin + English).

Rules. A syllable is split into initial, final and tone in its own system:
- Bao'an, McIver: longest initial among that system's spellings
  (romanization.json "initials"), the rest is the final; the tone is given;
- the books: the same, with the initials found in each book (BOOK_INITIALS),
  spelled as the book writes them (no folding: Basel tš is not ts);
- Mandarin: the standard pinyin initials; the tone from the diacritic.
Learning pairs: the lexicon characters with exactly one Wenfa reading and
exactly one reading in the source (no guessing which reading goes with
which). For each part, the rule is the table "source value -> Wenfa value"
with its counts. Predicting a Wenfa reading from a source reading takes the
most frequent Wenfa value for each part; its accuracy is measured on the
learning pairs themselves (how often the three parts are all right).

Shown as a three-stage automaton (transducer): q0 --initial--> q1 --final-->
q2 --tone--> q3, each stage a set of weighted transitions "source : Wenfa"."""
import json
import re
import unicodedata
from collections import Counter, defaultdict

from . import pronunciation_sources as ps
from . import romanization
from .models import Pronunciation

SUPERSCRIPT = str.maketrans("012345678", "⁰¹²³⁴⁵⁶⁷⁸")
MANDARIN_INITIALS = ["zh", "ch", "sh", "b", "p", "m", "f", "d", "t", "n", "l", "g", "k", "h",
                     "j", "q", "x", "r", "z", "c", "s", "y", "w"]
TONE_MARKS = {"̄": "1", "́": "2", "̌": "3", "̀": "4"}
# Initials as each book writes them (from its index), longest first when used.
BOOK_INITIALS = {
    "chappell": "tšh tšy tš tshy tsh tsy ts thṣ ths thy th tṣ ty t phy ph py p khw khy kh kw ky k ngy ng ny n "
                "my m ly l hy h sy s š f y w j v",
    "hme": "ch'y ch' ch k'w k'y kw' k' kw ky k ts'z ts'y ts' tsz tsy ts t'sz t's t'y t' ty t p'y p' py p "
           "sh sy sz s ny ng n my m ly l hy h y w f",
    "sht": "tsj' ts' tsj ts kj' kjy kj k' kw k t' t p' p hy h ly l j m w v f s ʔ ŋj ŋ n",
    # Rey's French romanization: tch = zh, ch = sh, ts' = c, gn = ng(i), y = i.
    "rey": "tch' tch ts' ts tj ch gn ng k' k p' p t' t m n l s h f v y",
}
# The Hakka sources, in column order. "file": data/<file> (build_dict_index);
# "scan": transcribed from a scan or a manuscript, so misreadings are possible.
SOURCES = [
    {"id": "baoan", "label": "Bao'an", "system": "baoan", "file": "hakka_dict_prons.json", "scan": True,
     "credit": "hakkadictionary.com"},
    {"id": "mciver", "label": "McIver", "system": "mciver", "file": "mciver_prons.json", "scan": True},
    {"id": "chappell", "label": "Chappell & Lamarre", "system": None, "file": "chappell_lamarre_prons.json", "scan": False},
    {"id": "hme", "label": "Hakka Made Easy", "system": None, "file": "hakka_made_easy_prons.json", "scan": True},
    {"id": "sht", "label": "Sung Him Tong", "system": None, "file": "sung_him_tong_prons.json", "scan": True},
    # 梅惠客家話詞表: the readings of its words, character by character (build_dict_index).
    {"id": "meihui", "label": "梅惠", "system": "meihui", "file": "meihui_prons.json", "scan": False,
     "credit": "梅惠客家話詞表"},
    # Wiktionary (CC BY-SA 4.0): the Meixian readings of its entries, character by character.
    {"id": "wiktionary", "label": "Wiktionary", "system": "meihui", "file": "wiktionary_prons.json", "scan": False,
     "credit": "Wiktionary"},
    # Filled as the pages of Rey's dictionary are read (rey.py, BookPage in the database).
    {"id": "rey", "label": "Rey 1926", "system": None, "db": True, "scan": True},
    {"id": "cantonese", "label": "Cantonais", "system": None},
    {"id": "mandarin", "label": "Mandarin", "system": None},
]
HAKKA = [s for s in SOURCES if s.get("file") or s.get("db")]


def credited(source):
    """A source's name with its origin when quoted from a website: « Bao'an (hakkadictionary.com) »."""
    return source["label"] + (f" ({source['credit']})" if source.get("credit") else "")
_cache = {}


# ---- splitting syllables ----------------------------------------------------------------------

def _initials(system_id):
    """Every spelling of an initial in this system, longest first."""
    system = romanization.get_system(system_id)
    spellings = {romanization.fold_spelling(v) for v in system.get("initials", {}).values() if v}
    return sorted(spellings, key=len, reverse=True)


def split_book(syllable, tone, initials):
    """("tšhin", 2) -> ("tšh", "in", "2"), the book's spelling kept."""
    s = syllable.lower().replace("’", "'")
    for i in initials:
        if s.startswith(i) and len(s) > len(i):
            return i, s[len(i):], str(tone or "")
    return "", s, str(tone or "")


def split_source(syllable, tone, system_id, initials):
    """("k'a", "1") -> ("k'", "a", "1") in the source's own spelling."""
    folded = _cache.setdefault("folded", {})
    s = folded.get(syllable)
    if s is None:
        s = folded[syllable] = romanization.fold_spelling(syllable)
    for i in initials:
        if s.startswith(i) and len(s) > len(i):
            return i, s[len(i):], str(tone or "")
    return "", s, str(tone or "")


JYUTPING_INITIALS = ["gw", "kw", "ng", "b", "p", "m", "f", "d", "t", "n", "l", "g", "k", "h", "w", "z", "c", "s", "j"]


def split_cantonese(reading):
    """"gaa1" -> ("g", "aa", "1") in Jyutping; "m4", "ng5": no initial."""
    tone = reading[-1] if reading[-1:].isdigit() else ""
    base = reading[:-1] if tone else reading
    for i in JYUTPING_INITIALS:
        if base.startswith(i) and len(base) > len(i):
            return i, base[len(i):], tone
    return "", base, tone


def split_mandarin(reading):
    """"jiā" -> ("j", "ia", "1"); no tone mark -> tone "5" (neutral)."""
    decomposed = unicodedata.normalize("NFD", reading.lower())
    tone = next((TONE_MARKS[c] for c in decomposed if c in TONE_MARKS), "5")
    base = "".join(c for c in decomposed if not unicodedata.combining(c) or c == "̈")
    base = unicodedata.normalize("NFC", base).replace("ü", "ü")
    for i in MANDARIN_INITIALS:
        if base.startswith(i) and len(base) > len(i):
            return i, base[len(i):], tone
    return "", base, tone


# ---- the data ---------------------------------------------------------------------------------

_converted = {}


def convert_all(converter, chars):
    """{char: converted} for many characters in one OpenCC call (one per
    line, so no phrase is matched across characters), cached."""
    key = id(converter)
    done = _converted.setdefault(key, {})
    todo = [c for c in dict.fromkeys(chars) if c not in done]
    if todo:
        out = converter.convert("\n".join(todo)).split("\n")
        if len(out) != len(todo):
            out = [converter.convert(c) for c in todo]
        done.update(zip(todo, out))
    return done


def _norm(char):
    done = _converted.get(id(ps._t2s), {})
    return done[char] if char in done else convert_all(ps._t2s, [char])[char]


def lexicon_readings():
    """{simplified char: [(initial, final, tone)]} from the lexicon."""
    out = defaultdict(list)
    for p in Pronunciation.objects.select_related("initial", "final", "tone"):
        if not p.hanzi:
            continue
        reading = (p.initial.initial if p.initial else "" or "", p.final.final if p.final else "",
                   str(p.tone.tone_number) if p.tone else "")
        reading = tuple(x or "" for x in reading)
        if reading not in out[_norm(p.hanzi)]:
            out[_norm(p.hanzi)].append(reading)
    return out


# Rey's tone marks -> his tone numbers (no mark 1 -- or a macron, as the AI sometimes reads it --, circumflex 2, grave 3, acute 4,
# breve 5 = yangru, inverted breve 6 = yinru).
REY_TONES = {"\u0304": "1", "\u0302": "2", "\u0300": "3", "\u0301": "4", "\u0306": "5", "\u0311": "6"}


def rey_syllable(reading):
    """« Yŏc » -> ("yoc", "5"): the syllable without its tone mark, and the tone."""
    word = unicodedata.normalize("NFD", (reading or "").strip().lower().split()[0] if (reading or "").strip() else "")
    # Pas d'accent = 1er ton (le macron, que l'IA ajoute parfois, aussi).
    tone = next((REY_TONES[c] for c in word if c in REY_TONES), "1" if word else "")
    base = unicodedata.normalize("NFC", "".join(c for c in word if c not in REY_TONES and c != "\u0307"))
    base = re.sub(r"[^a-zàâäéèêëïîôöùûüç'’*]", "", base).replace("’", "'")
    return base, tone


def _load_rey():
    """{simplified char: [(syllable, tone, pages, low)]} from the pages of Rey's
    dictionary read so far (BookPage): the head characters and every character
    of the words and expressions quoted, one syllable each (rey.align).
    low: seen once while the character has a reading seen more often."""
    from .models import BookPage
    from .rey import align

    seen = defaultdict(dict)         # trad char -> {(base, tone): [pages, count, from a head]}
    carry, last = None, None
    for row in BookPage.objects.filter(book="rey").only("page", "entries").order_by("page"):
        aligned, head = align(row.entries or [], carry if last is not None and row.page == last + 1 else None)
        carry, last = head, row.page
        for e, chars in zip(row.entries or [], aligned):
            for char, _token, base, tone in chars or []:
                r = seen[char].setdefault((base, tone), [[], 0, False])
                if row.page not in r[0]:
                    r[0].append(row.page)
                r[1] += 1
                r[2] = r[2] or e.get("kind") == "caractère"
    simplified = convert_all(ps._t2s, list(seen))    # (the whole cache: only these chars are read)
    out = defaultdict(list)
    for trad, readings in seen.items():
        top = max(n for _p, n, _h in readings.values())
        for (base, tone), (pages, n, from_head) in sorted(readings.items(), key=lambda kv: (not kv[1][2], -kv[1][1])):
            char = simplified.get(trad, trad)
            if any(r[:2] == (base, tone) for r in out[char]):
                continue
            out[char].append((base, tone, sorted(pages), n == 1 and not from_head and top > 1))
    return dict(out)


def _load_index(source):
    """{simplified char: [(syllable, tone, pages, low)]} from one Hakka index
    (data/<file>, rows [trad, syllable, tone, simp?], "pages", "low")."""
    if source.get("db"):
        return _load_rey()
    path = ps.data_path(source["file"])
    if not path.exists():
        return {}
    data = json.loads(path.read_text(encoding="utf-8"))
    pages = data.get("pages") or []
    low = set(data.get("low") or [])
    simplified = convert_all(ps._t2s, [row[0] for row in data["prons"]])
    out = defaultdict(list)
    for k, row in enumerate(data["prons"]):
        char = row[3] if len(row) > 3 and isinstance(row[3], str) else simplified[row[0]]
        reading = (row[1], str(row[2]) if row[2] is not None else "")
        row_pages = pages[k] if k < len(pages) else []
        known = next((r for r in out[char] if r[:2] == reading), None)
        if known:
            known[2].extend(p for p in row_pages if p not in known[2])
            continue
        out[char].append((*reading, list(row_pages), k in low))
    return dict(out)


def load_sources():
    """Everything the computation reads, loaded once: each Hakka index's
    {char: [(syllable, tone, pages, low)]}, each source's initials, Unihan."""
    maps = {s["id"]: _load_index(s) for s in HAKKA}
    maps["initials"] = {s["id"]: (_initials(s["system"]) if s["system"]
                                  else sorted(BOOK_INITIALS[s["id"]].split(), key=len, reverse=True)) for s in HAKKA}
    ps.unihan("一")  # loads data/hanzi_info.json into ps._cache
    maps["unihan"] = ps._cache.get("unihan", (None, {}))[1]
    _cache["maps"] = maps
    return maps


def unihan_entry(char):
    chars = _cache["maps"]["unihan"]
    entry = chars.get(char) or chars.get(convert_all(ps._s2t, [char])[char])
    if not entry:
        return {}
    return {"mandarin": entry[0].split(), "meaning": entry[1], "cantonese": (entry[2] if len(entry) > 2 else "").split()}


def source_readings(source, char):
    """[(initial, final, tone)] for `char` in a source, split in its spelling."""
    maps = _cache.get("maps") or load_sources()
    if source["id"] == "mandarin":
        return [split_mandarin(r) for r in unihan_entry(char).get("mandarin", [])]
    if source["id"] == "cantonese":
        return [split_cantonese(r) for r in unihan_entry(char).get("cantonese", [])]
    initials = maps["initials"][source["id"]]
    if source["system"]:
        return [split_source(syl, tone, source["system"], initials) for syl, tone, *_ in raw_readings(source, char)]
    return [split_book(syl, tone, initials) for syl, tone, *_ in raw_readings(source, char)]


def raw_readings(source, char):
    """[(syllable, tone, pages, low)] of `char` in a Hakka index, as written."""
    maps = _cache.get("maps") or load_sources()
    return maps[source["id"]].get(char, [])


def all_chars():
    """Every character of the Hakka indexes, simplified, once."""
    maps = _cache.get("maps") or load_sources()
    return set().union(*(maps[s["id"]] for s in HAKKA))


def wenfa_text(reading):
    i, f, t = reading
    return f"{i}{f}{t.translate(SUPERSCRIPT)}"


def source_text(source, reading):
    i, f, t = reading
    return f"{i}{f}{t.translate(SUPERSCRIPT)}"


# ---- rules -------------------------------------------------------------------------------------

def learn(lexicon):
    """For each source: {"parts": {part: {src: {wenfa: count}}}, "examples":
    {part: {"src>wenfa": [chars]}}, "pairs": n, "accuracy": {...}}."""
    rules = {}
    for source in SOURCES:
        tables = {p: defaultdict(Counter) for p in ("initial", "final", "tone")}
        examples = {p: defaultdict(list) for p in tables}
        pairs = []
        for char, wenfa in lexicon.items():
            src = source_readings(source, char)
            if len(wenfa) != 1 or len(src) != 1:
                continue
            pairs.append((char, src[0], wenfa[0]))
            for k, part in enumerate(("initial", "final", "tone")):
                tables[part][src[0][k]][wenfa[0][k]] += 1
                key = f"{src[0][k]}>{wenfa[0][k]}"
                if len(examples[part][key]) < 4:
                    examples[part][key].append(char)
        best = {part: {s: c.most_common(1)[0][0] for s, c in table.items()} for part, table in tables.items()}
        right = Counter()
        for _char, s, w in pairs:
            guess = [best[p].get(s[k]) for k, p in enumerate(("initial", "final", "tone"))]
            for k, p in enumerate(("initial", "final", "tone")):
                right[p] += guess[k] == w[k]
            right["all"] += guess == list(w)
        n = len(pairs) or 1
        rules[source["id"]] = {
            "label": source["label"], "pairs": len(pairs),
            "parts": {p: {s: dict(c) for s, c in t.items()} for p, t in tables.items()},
            "examples": {p: dict(e) for p, e in examples.items()},
            "accuracy": {k: round(100 * right[k] / n) for k in ("initial", "final", "tone", "all")},
            "best": best,
        }
    return rules


def predict(rules, source_id, reading):
    """The most likely Wenfa reading for a source reading, and how sure:
    the share of the learning pairs that agree, part by part (product).
    The parts are learnt one by one, so the reading is then set in Wenfa's
    pinyin (Wen Fa's guide, pinyin_rules): the tone among those that fit
    the final (5 and 6 for -p, -t, -k, else 1 to 4), x/j/q before i and
    z/c/s elsewhere, y, wui... (« sin1 » -> « xin1 », « jung1 » -> « zung1 »)."""
    from .pinyin_rules import fix_parts

    r = rules[source_id]
    out, confidence = [], 1.0
    for k, part in enumerate(("initial", "final", "tone")):
        counts = r["parts"][part].get(reading[k])
        if not counts:
            return None, 0
        if part == "tone":
            final = out[1]
            stop = len(final) > 1 and final.endswith(("p", "t", "k"))
            fits = {t: n for t, n in counts.items() if (t in ("5", "6")) == stop}
            counts = fits or counts
        value, n = max(counts.items(), key=lambda kv: kv[1])
        out.append(value)
        confidence *= n / sum(r["parts"][part].get(reading[k]).values())
    return fix_parts(*out), round(100 * confidence)


# ---- the page's data -------------------------------------------------------------------------------

# What every source is, for the page (a click on a column header shows it).
SOURCE_INFO = [
    {"id": "lexique", "short": "Lexique", "sub": "Wenfa",
     "full": "Lexique hakka de l'association Wenfa (Tahiti)", "origin": "Base du site, saisie et validée par l'association.",
     "romanization": "Wenfa (tons 1 à 6)", "scan": False},
    {"id": "baoan", "short": "Bao'an", "sub": "陳志明",
     "full": "陳志明, 客家話大辭典（寶安腔）, index des caractères — hakkadictionary.com",
     "url": "https://www.hakkadictionary.com/zh-tw/hakkadict/",
     "credit": "Lectures citées à titre de référence ; tous droits à l'auteur et à hakkadictionary.com.",
     "origin": "Transcrit à partir du PDF scanné de l'index (43 pages) : reconnaissance de texte (OCR) et relecture visuelle. "
               "Des erreurs de lecture restent possibles.",
     "romanization": "Romanisation du dictionnaire, accent de Bao'an (tons 1, 2, 3, 5, 7, 8). Pages : pages du dictionnaire.", "scan": True},
    {"id": "mciver", "short": "McIver", "sub": "1926",
     "full": "D. MacIver, A Chinese-English Dictionary, Hakka-Dialect as spoken in Kwang-tung Province (1926), index hakka",
     "origin": "Transcrit visuellement depuis le scan de l'index ; numéros recoupés par reconnaissance de texte (OCR). "
               "Des erreurs de lecture restent possibles.",
     "romanization": "Romanisation de MacIver (aspiration notée h : kh, th…). Pages : pages du dictionnaire.", "scan": True},
    {"id": "chappell", "short": "Chappell & Lamarre", "sub": "Bâle 1909",
     "full": "H. Chappell et C. Lamarre (2021), A Grammar and Lexicon of Hakka: Historical Materials from the Basel Mission Library (1909)",
     "origin": "Extrait de la couche texte du PDF (lexique et exemples de grammaire), lectures alignées caractère par syllabe. "
               "Pages : pages du PDF. Lecture en gris : vue une seule fois, à vérifier.",
     "romanization": "Lepsius (Mission de Bâle, dialecte de Sin-on) ; tons du livre : 1 陰平, 2 陽平, 3 上, 4 去, 5 陽入, 6 陰入",
     "scan": False},
    {"id": "hme", "short": "Hakka Made Easy", "sub": "Dyer Ball",
     "full": "J. Dyer Ball, Hakka Made Easy (Hong Kong), leçons I à XXXI",
     "origin": "PDF scanné sans texte : transcription visuelle page par page. Pages : pages du PDF. "
               "Des erreurs de lecture restent possibles.",
     "romanization": "Romanisation du manuel (á, é… ; ' = aspiration) ; tons numérotés comme Bao'an (1, 2, 3, 5, 7, 8)", "scan": True},
    {"id": "sht", "short": "Sung Him Tong", "sub": "Sai Kung",
     "full": "Sung Him Tong, Phonologie du dialecte hakka de Sai Kung (Hong Kong) : lexique et répertoire de syllabes",
     "origin": "Manuscrit transcrit visuellement page par page. Pages : pages du PDF. Des erreurs de lecture restent possibles.",
     "romanization": "API du livre (' = aspiration, j = palatalisation, ŋ) ; tons 1 陰平, 2 陽平, 3 上, 4 去, 5 陰入, 6 陽入",
     "scan": True},
    {"id": "meihui", "short": "梅惠", "sub": "Meizhou–Huizhou",
     "full": "梅惠客家話詞表 (Meizhou–Huizhou Hakka Wordlist: A Chinese Dialect Vocabulary Dataset)",
     "origin": "Liste de 5 229 mots (fichier CSV) : mot, lecture, sens en mandarin, nature, notes et exemples. Les lectures d'un caractère "
               "viennent des mots où caractères et syllabes se correspondent un à un. Hakka de Meizhou et Huizhou : "
               "un autre accent que celui de Tahiti.",
     "romanization": "Pinyin hakka de Meixian (客家話拼音方案) : finales -b, -d, -g pour -p, -t, -k ; tons 1 à 6 numérotés comme le Wenfa. "
                     "Pages : numéro de ligne du fichier.",
     "credit": "Cité à titre de référence, avec sa source ; licence du jeu de données à vérifier. Réservé aux membres connectés.",
     "scan": False},
    {"id": "wiktionary", "short": "Wiktionary", "sub": "Meixian",
     "full": "Wiktionary (Wiktionnaire anglais, en.wiktionary.org), entrées chinoises avec une prononciation hakka",
     "origin": "Extraction Wiktextract (kaikki.org) : les entrées qui donnent une lecture hakka. Les lectures d'un caractère "
               "viennent des entrées (caractères et mots) où caractères et syllabes se correspondent un à un. Hakka de Meixian : "
               "un autre accent que celui de Tahiti.",
     "romanization": "Romanisation du Guangdong (pinyin hakka de Meixian, comme le 梅惠) : -b, -d, -g pour -p, -t, -k ; "
                     "tons 1 à 6. Pages : numéro de l'entrée.",
     "credit": "Contributeurs du Wiktionnaire anglais, licence CC BY-SA 4.0 : cité avec sa source et un lien vers chaque page.",
     "url": "https://en.wiktionary.org/", "scan": False},
    {"id": "rey", "short": "Rey", "sub": "1926",
     "full": "Charles Rey, Dictionnaire chinois-français, dialecte hac-ka (1926)",
     "origin": "Pages lues par l'IA à la demande (onglet 📕 Rey 1926), une fois, puis gardées : la colonne se remplit au fil des "
               "lectures. Caractères de tête et chaque caractère des mots et expressions cités (une syllabe par caractère ; "
               "un mot dont les syllabes ne s'alignent pas est ignoré). Pages : pages du dictionnaire.",
     "romanization": "Romanisation française : -c final = -k, tch = zh, ch = sh, ts' = c, gn = ng(i) ; tons 1 sans accent, 2 ˆ, 3 `, 4 ´, "
                     "5 ˘ (yangru), 6 ̑ (yinru)",
     "scan": True},
    {"id": "cantonese", "short": "Cantonais", "sub": "Unihan",
     "full": "Unicode Unihan Database, champ kCantonese", "origin": "Base de données du consortium Unicode.",
     "romanization": "Jyutping (tons 1 à 6)", "scan": False},
    {"id": "mandarin", "short": "Mandarin", "sub": "Unihan",
     "full": "Unicode Unihan Database, champs kMandarin et kHanyuPinyin", "origin": "Base de données du consortium Unicode.",
     "romanization": "Pinyin (accents)", "scan": False},
    {"id": "english", "short": "Anglais", "sub": "Unihan",
     "full": "Unicode Unihan Database, champ kDefinition", "origin": "Base de données du consortium Unicode.",
     "romanization": "", "scan": False},
]


def doubtful(rules, lexicon, char, readings):
    """For the sources transcribed from scans or manuscripts: the indexes of
    their readings that agree with no other Hakka source -- read in Wenfa
    through the learnt rules, neither the initial nor the final of any
    lexicon reading or of any other Hakka source's readings. A sign of a
    possible misreading (or of a real disagreement). Only flagged when
    there is something to compare with."""
    out = {}
    predicted = {s["id"]: [predict(rules, s["id"], r)[0] for r in readings[s["id"]]] for s in HAKKA}
    for source in HAKKA:
        sid = source["id"]
        if not source["scan"] or not readings[sid]:
            continue
        others = list(lexicon.get(char, [])) + [p for other, guesses in predicted.items() if other != sid
                                                 for p in guesses if p]
        if not others:
            continue
        bad = [k for k, p in enumerate(predicted[sid])
               if p and all(p[0] != o[0] and p[1] != o[1] for o in others)]
        if bad:
            out[sid] = bad
    return out


def chappell_examples():
    """{simplified char: "船隻 šon2 tšak6 « ships » ; ..."}: example words from
    Chappell & Lamarre's lexicon (data/chappell_prons.json, manage.py
    build_chappell_index), shown when hovering that column."""
    path = ps.DATA_DIR / "chappell_prons.json"
    if not path.exists():
        return {}
    examples = json.loads(path.read_text(encoding="utf-8")).get("examples", {})
    simplified = convert_all(ps._t2s, list(examples))
    out = {}
    for char, words in examples.items():
        text = " ; ".join(f"{w} {r} « {g} »" for w, r, g in words)
        key = simplified[char]
        out[key] = f"{out[key]} ; {text}" if key in out else text
    return out


def pages_text(pages):
    """[83, 96, 183, 224, 225] -> "83, 96, 183…" (the first three)."""
    shown = ", ".join(str(p) for p in pages[:3])
    return shown + ("…" if len(pages) > 3 else "")


def table_payload():
    """{"rows": [[char, trad, wenfa, guess, mandarin, english, cantonese, hakka]],
    "rules": ..., "order": [...], "sources": SOURCE_INFO + counts,
    "hakka": [Hakka source ids, column order], "examples": {"chappell": {char: text}}}.
    `wenfa`: the lexicon's readings; `guess`: for a character the lexicon
    doesn't have, the Wenfa reading deduced from the best source available
    ("ga¹|Bao'an|72"); `hakka`: {source id: [[reading as written, pages,
    flag]]}, flag "d" for a doubtful reading (a scan reading that agrees
    with no other Hakka source), "l" for one the source itself marks
    low-confidence, "" otherwise."""
    load_sources()
    lexicon = lexicon_readings()
    rules = learn(lexicon)
    order = sorted(SOURCES, key=lambda s: -rules[s["id"]]["accuracy"]["all"])
    rows = []
    flagged = Counter()
    chars = sorted(all_chars() | set(lexicon))
    traditional = convert_all(ps._s2t, chars)
    for char in chars:
        info = unihan_entry(char)
        readings = {s["id"]: source_readings(s, char) for s in SOURCES}
        guess = ""
        if char not in lexicon:
            for s in order:
                if readings[s["id"]]:
                    reading, confidence = predict(rules, s["id"], readings[s["id"]][0])
                    if reading:
                        guess = f"{wenfa_text(reading)}|{s['label']}|{confidence}"
                        break
        trad = traditional[char]
        flags = doubtful(rules, lexicon, char, readings)
        hakka = {}
        for s in HAKKA:
            raw = raw_readings(s, char)
            if not raw:
                continue
            bad = flags.get(s["id"], [])
            flagged[s["id"]] += len(bad)
            hakka[s["id"]] = [[f"{syl}{tone.translate(SUPERSCRIPT)}", pages_text(pages),
                               "d" if k in bad else "l" if low else ""]
                              for k, (syl, tone, pages, low) in enumerate(raw)]
        rows.append([
            char, trad if trad != char else "",
            " ".join(wenfa_text(r) for r in lexicon.get(char, [])), guess,
            " ".join(info.get("mandarin", [])), info.get("meaning", ""),
            " ".join(source_text(None, r) for r in readings["cantonese"]),
            hakka,
        ])
    # The lexicon's characters first (by Wenfa reading), then the others.
    rows.sort(key=lambda r: (not r[2], r[2], r[0]))
    for r in rules.values():
        r.pop("best", None)
    counts = Counter({"lexique": sum(1 for r in rows if r[2]), "mandarin": sum(1 for r in rows if r[4]),
                      "english": sum(1 for r in rows if r[5]), "cantonese": sum(1 for r in rows if r[6])})
    for r in rows:
        counts.update(r[7].keys())
    sources = [{**s, "chars": counts.get(s["id"], 0), "doubtful": flagged.get(s["id"], 0)} for s in SOURCE_INFO]
    return {"rows": rows, "rules": rules, "order": [s["id"] for s in order], "sources": sources,
            "hakka": [s["id"] for s in HAKKA], "examples": {"chappell": chappell_examples()}}


def cached_payload():
    """table_payload(), rebuilt at most every 10 minutes per server instance."""
    import time

    stamp, payload = _cache.get("payload", (0, None))
    if not payload or time.time() - stamp > 600:
        payload = table_payload()
        _cache["payload"] = (time.time(), payload)
        _cache.pop("doubtful", None)
    return payload


def payload_for(user):
    """cached_payload() without the sources `user` may not see (ps.RESTRICTED:
    hakkadictionary.com's Bao'an readings and the 梅惠 wordlist are for signed-in
    members only)."""
    payload = cached_payload()
    hidden = {sid for sid in ps.RESTRICTED if not ps.allowed(sid, user)}
    if not hidden:
        return payload
    kept = _cache.get("public")
    if kept and kept[0] is payload:
        return kept[1]
    labels = {s["label"] for s in SOURCES if s["id"] in hidden}
    rows = []
    for r in payload["rows"]:
        guess = r[3] if not r[3] or r[3].split("|")[1] not in labels else ""
        rows.append([*r[:3], guess, *r[4:7], {sid: v for sid, v in r[7].items() if sid not in hidden}])
    public = {**payload, "rows": rows,
              "rules": {sid: v for sid, v in payload["rules"].items() if sid not in hidden},
              "order": [sid for sid in payload["order"] if sid not in hidden],
              "sources": [s for s in payload["sources"] if s["id"] not in hidden],
              "hakka": [sid for sid in payload["hakka"] if sid not in hidden],
              "signin": "Les lectures Bao'an (hakkadictionary.com) et 梅惠 (梅惠客家話詞表) sont réservées aux membres connectés."}
    _cache["public"] = (payload, public)
    return public


_SUPERSCRIPT_DIGITS = "⁰¹²³⁴⁵⁶⁷⁸"


def doubtful_readings(user=None):
    """{source id: ["字|syllable|tone"]}: the doubtful readings (flag "d" of
    table_payload) of the dictionaries the input pages use (Bao'an, McIver),
    keyed as their static index writes them (simplified char, syllable,
    tone), so the suggestions can mark them ⚠ and show them last."""
    payload = cached_payload()
    if "doubtful" in _cache:
        out = _cache["doubtful"]
        return out if user is None else {sid: v for sid, v in out.items() if ps.allowed(sid, user)}
    wanted = {s["id"] for s in HAKKA if s.get("system")}
    out = {sid: [] for sid in wanted}
    for row in payload["rows"]:
        for sid, readings in row[7].items():
            if sid not in wanted:
                continue
            for text, _pages, flag in readings:
                if flag != "d":
                    continue
                m = re.fullmatch(f"(.*?)([{_SUPERSCRIPT_DIGITS}]*)", text)
                tone = "".join(str(_SUPERSCRIPT_DIGITS.index(c)) for c in m.group(2))
                out[sid].append(f"{row[0]}|{m.group(1)}|{tone}")
    _cache["doubtful"] = out
    return out if user is None else {sid: v for sid, v in out.items() if ps.allowed(sid, user)}
