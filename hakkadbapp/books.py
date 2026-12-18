"""Old dictionaries read page by page (the shared reader « Livres anciens »):
Charles Rey, Dictionnaire chinois-français, dialecte hac-ka (1926), and
D. MacIver, A Chinese-English Dictionary, Hakka-Dialect (scan on Wikimedia
Commons, syllable-ordered edition).

A page is shown from its scan; « ✨ Lire et traduire » has the AI read it once
(both columns cut apart with Pillow, the syllables expected on the page given
as a hint) and the result is kept (BookPage), so a page is paid for once.
McIver's English is translated into French in the same call.

    GET  /api/livres/<book>/page/<image>   -> the page: scan url, neighbours, entries if read
    POST /api/livres/<book>/page/<image>   -> reads it (AI, editors) and keeps it
    GET  /api/livres/mciver?q=chhon        -> the pages of a syllable (estimated from the index)

McIver's syllable index (data/mciver_scan_index.json, read by hand on the
scan's thumbnails): the syllable printed at the top of some pages ("marks"), the headers of the pages already read (BookPage.header) added to
them. A syllable's pages are estimated between the two marks around it, in
proportion to its number of characters in our McIver index.
"""
import base64
import io
import json
import re
import time
import unicodedata
import urllib.request
from pathlib import Path

from django.http import JsonResponse

from .models import BookPage
from .permissions import editor_required, is_editor

DATA = Path(__file__).with_name("static") / "hakkadbapp" / "data"
MCIVER_INDEX = DATA / "mciver_scan_index.json"
MCIVER_IMAGES = ("https://upload.wikimedia.org/wikipedia/commons/thumb/e/ef/A_Chinese-English_Dictionary_Hakka-dialect.pdf/"
                 "page{image}-{width}px-A_Chinese-English_Dictionary_Hakka-dialect.pdf.jpg")
MCIVER_FILE = "https://commons.wikimedia.org/wiki/File:A_Chinese-English_Dictionary_Hakka-dialect.pdf?page={image}"
USER_AGENT = "HakkaTahitiLexicon/1.0 (dictionary research)"
HAN = re.compile(r"[\u3400-\u9fff\uf900-\ufaff\U00020000-\U0003134f]")
_cache = {}

BOOKS = {
    "rey": {"title": "Charles Rey, Dictionnaire chinois-français, dialecte hac-ka (1926)", "short": "Rey 1926",
            "language": "français"},
    "mciver": {"title": "D. MacIver, A Chinese-English Dictionary, Hakka-Dialect (scan Wikimedia Commons)",
               "short": "McIver", "language": "anglais",
               "credit": "Scan : Wikimedia Commons (numérisation Google Books, domaine public)."},
}


# ---- McIver: syllables and pages -------------------------------------------------------------------

def mciver_key(syllable):
    """The book's order: alphabetical on the unaspirated spelling, the aspirated
    syllable right after the unaspirated one (chon, chhon, chong...)."""
    s = unicodedata.normalize("NFD", str(syllable or "").lower())
    s = re.sub(r"[^a-zṳ]", "", "".join(c for c in s if not unicodedata.combining(c) or c == "̤"))
    m = re.match(r"^(chh|tsh|kh|ph|th)", s)
    return (s[:len(m.group(1)) - 1] + s[len(m.group(1)):], 1) if m else (s, 0)


def mciver_index():
    """{"meta": {...}, "marks": [[pdf page, syllable], ...]} (empty when not built)."""
    if not MCIVER_INDEX.exists():
        return {"meta": {}, "marks": []}
    stamp = MCIVER_INDEX.stat().st_mtime_ns
    if _cache.get("mciver", (None,))[0] != stamp:
        _cache["mciver"] = (stamp, json.loads(MCIVER_INDEX.read_text(encoding="utf-8")))
    return _cache["mciver"][1]


def mciver_weights():
    """{syllable: number of characters} from our McIver index (the radical edition: same characters)."""
    if "weights" not in _cache:
        from .pronunciation_sources import data_path
        counts = {}
        path = data_path("mciver_prons.json")
        if path.exists():
            for row in json.loads(path.read_text(encoding="utf-8"))["prons"]:
                counts[row[1]] = counts.get(row[1], 0) + 1
        _cache["weights"] = counts
    return _cache["weights"]


def mciver_marks():
    """[(pdf page, syllable, role)] by page: role "first" (top left of the page: its first
    syllable), "last" (top right: its last one); a page read by the AI gives its header ("first")."""
    marks = set()
    for mark in mciver_index()["marks"]:
        page, syllables = int(mark[0]), mark[1:]
        marks.add((page, syllables[0].lower(), "first"))
        marks.add((page, syllables[-1].lower(), "last"))
    for image, header in BookPage.objects.filter(book="mciver").exclude(header="").values_list("image", "header"):
        marks.add((image, header.lower(), "first"))
    return sorted(marks, key=lambda m: (m[0], m[2] != "first"))


def mciver_pages(syllable):
    """{"syllable", "first", "last", "exact"}: the pages where `syllable` should be.
    exact = a page header carries it; otherwise estimated between the headers around it."""
    marks = mciver_marks()
    meta = mciver_index()["meta"]
    if not marks:
        return None
    key = mciver_key(syllable)
    found = [(p, role) for p, s, role in marks if mciver_key(s) == key]
    before = [(p, s) for p, s, _r in marks if mciver_key(s) < key]
    after = [(p, s) for p, s, _r in marks if mciver_key(s) > key]
    if found:
        lo, lo_role = min(found)
        hi, hi_role = max(found, key=lambda f: (f[0], f[1] == "last"))
        # First syllable of a page: it may have started on the page before; last one: it may go on.
        first = lo - 1 if lo_role == "first" and not any(p == lo and r == "last" for p, r in found if p != lo) else lo
        if before and before[-1][0] == lo:   # an earlier syllable at the top of the same page
            first = lo
        last = hi + 1 if hi_role == "last" or hi_role == "first" and not any(p == hi + 1 for p, _s in after) else hi
        if after and after[0][0] == hi:      # a later syllable ends the same page
            last = hi
        top = meta.get("last", last)
        return {"syllable": syllable, "first": max(meta.get("first", 1), first), "last": min(top, last), "exact": True}
    lo_page, lo_syl = before[-1] if before else (meta.get("first", 1), "")
    hi_page, hi_syl = after[0] if after else (meta.get("last", lo_page), None)
    # Between the two marks: the syllables of our index in the book's order, weighted by characters.
    weights = mciver_weights()
    lo_key, hi_key = mciver_key(lo_syl), mciver_key(hi_syl) if hi_syl else None
    between = sorted((s for s in weights if lo_key <= mciver_key(s) and (hi_key is None or mciver_key(s) < hi_key)),
                     key=mciver_key)
    if syllable.lower() not in between:
        between = sorted(set(between) | {syllable.lower()}, key=mciver_key)
    total = sum(weights.get(s, 1) for s in between) or 1
    done = sum(weights.get(s, 1) for s in between if mciver_key(s) < key)
    span = hi_page - lo_page
    first = lo_page + int(span * done / total)
    last = lo_page + int(round(span * (done + weights.get(syllable.lower(), 1)) / total))
    return {"syllable": syllable, "first": max(lo_page, first), "last": min(hi_page, max(first, last)), "exact": False}


def mciver_syllables(q):
    """The syllables to look for: a character's readings in our McIver index, or
    the syllables typed (« chhon, chon »), tones left out."""
    from . import pronunciation_sources as ps

    chars = HAN.findall(q or "")
    if chars:
        source = next(s for s in ps.SOURCES if s["id"] == "mciver")
        return list(dict.fromkeys(syl for c in chars[:2] for syl, _t in ps.source_readings(source, c)))
    return list(dict.fromkeys(re.sub(r"[0-9]", "", x.strip().lower()) for x in (q or "").split(",") if x.strip()))[:8]


# ---- Pages ------------------------------------------------------------------------------------------

def _rey():
    from . import rey
    data, _ = rey.index()
    return data


def page_list(book):
    """[image, ...] in book order."""
    if book == "rey":
        return [p["image"] for p in _rey()["pages"]]
    meta = mciver_index()["meta"]
    return list(range(meta.get("first", 1), meta.get("last", 1) + 1))


def scan_url(book, image, width=1280):
    if book == "rey":
        return _rey()["meta"]["images"].format(image=image)
    return MCIVER_IMAGES.format(image=image, width=width)


def printed_page(book, image):
    if book == "rey":
        return next((p["page"] for p in _rey()["pages"] if p["image"] == image), 0)
    return image - mciver_index()["meta"].get("offset", 0)


def expected_syllables(book, image):
    """The syllables the index places on this page (a hint for the AI)."""
    if book == "rey":
        data = _rey()
        k = next((i for i, p in enumerate(data["pages"]) if p["image"] == image), None)
        return [s["syllable"] for s in data["syllables"] if k is not None and any(a <= k <= b for a, b in s["ranges"])]
    return list(dict.fromkeys(s for p, s, _r in mciver_marks() if image - 1 <= p <= image + 1))


def page_json(book, image, row=None):
    images = page_list(book)
    k = images.index(image) if image in images else None
    row = row if row is not None else BookPage.objects.filter(book=book, image=image).first()
    out = {"book": book, "title": BOOKS[book]["title"], "short": BOOKS[book]["short"], "credit": BOOKS[book].get("credit", ""),
           "image": image, "page": row.page if row and row.page else printed_page(book, image),
           "url": scan_url(book, image), "big": scan_url(book, image, 1920) if book == "mciver" else scan_url(book, image),
           "source": MCIVER_FILE.format(image=image) if book == "mciver" else scan_url(book, image),
           "prev": images[k - 1] if k else None, "next": images[k + 1] if k is not None and k + 1 < len(images) else None,
           "first": images[0] if images else None, "last": images[-1] if images else None,
           "read": bool(row), "header": row.header if row else "", "entries": row.entries if row else [],
           "expected": expected_syllables(book, image)}
    if book == "rey" and row:
        from . import rey
        out["chars"] = rey.page_chars(row)
    return out


# ---- Reading (AI) -----------------------------------------------------------------------------------

SYSTEM = {
    "rey": """You read one scanned page of Charles Rey's « Dictionnaire chinois-français, dialecte hac-ka » (1926),
given as its columns, left to right.
Entries: a head character (large, followed by its radical and stroke numbers, e.g. 藥 140,15), its reading in
Rey's French romanization with tone marks (Yŏc), and its French sense; then the words and phrases built with
it, where « | » stands for the head character, each with its reading and French sense.
List them in page order:
- hanzi: the characters, « | » replaced by the head character (no other change); skip a line whose characters
  you cannot read;
- reading: as printed (accents kept, lower case);
- french: the French sense as printed, shortened if very long;
- english: empty;
- kind: "caractère" for a head entry, "mot" for a word, "expression" for a phrase or sentence.
header: the syllable printed at the top of the page, if any (else empty).
Do not add anything that is not on the page.""",
    "mciver": """You read one scanned page of D. MacIver's « A Chinese-English Dictionary, Hakka-Dialect »
(syllable-ordered edition), given as its columns, left to right. The syllable of the section is printed at the top
of the page (e.g. CHHON.). Entries: a head character with its reading in MacIver's romanization (tone marks,
h for aspiration: chh, kh, ph, th) and its English sense; then the words and phrases built with it, each with
its reading and English sense.
List them in page order:
- hanzi: the characters as printed (the head character written out where the book abbreviates it); skip a line
  whose characters you cannot read;
- reading: as printed (marks kept, lower case);
- english: the English sense as printed, shortened if very long;
- french: a short, faithful French translation of the English sense;
- kind: "caractère" for a head entry, "mot" for a word, "expression" for a phrase or sentence.
header: the syllable printed at the top of the page, lower case without the final dot (e.g. "chhon").
Do not add anything that is not on the page.""",
}


def _schema():
    entry = {"type": "object", "additionalProperties": False, "required": ["hanzi", "reading", "english", "french", "kind"],
             "properties": {"hanzi": {"type": "string"}, "reading": {"type": "string"}, "english": {"type": "string"},
                            "french": {"type": "string"},
                            "kind": {"type": "string", "enum": ["caractère", "mot", "expression"]}}}
    return {"type": "object", "additionalProperties": False, "required": ["header", "entries"],
            "properties": {"header": {"type": "string"}, "entries": {"type": "array", "items": entry}}}


def columns(raw, parts=2, overlap=0.03):
    """The scan cut into its columns (JPEG bytes each), a little overlap so no
    character is cut in half; the page itself when Pillow can't read it."""
    try:
        from PIL import Image
        img = Image.open(io.BytesIO(raw)).convert("L")
    except Exception:
        return [raw]
    w, h = img.size
    out = []
    for k in range(parts):
        left = max(0, int(w * (k / parts - overlap)))
        right = min(w, int(w * ((k + 1) / parts + overlap)))
        buf = io.BytesIO()
        img.crop((left, 0, right, h)).save(buf, format="JPEG", quality=88)
        out.append(buf.getvalue())
    return out


def fetch(book, image):
    url = scan_url(book, image, 1920)
    return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": USER_AGENT}), timeout=30).read()


def read_page(book, image, user):
    """The AI reads the page once; kept in BookPage. Returns (row, seconds, (tokens in, out))."""
    from .ai import MODEL, _client

    if image not in page_list(book):
        raise ValueError("Page inconnue.")
    parts = columns(fetch(book, image))
    expected = expected_syllables(book, image)
    content = [{"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": base64.b64encode(p).decode()}}
               for p in parts]
    content.append({"type": "text", "text": f"{BOOKS[book]['short']}, page {printed_page(book, image)} "
                                            f"({len(parts)} colonne{'s' if len(parts) > 1 else ''})."
                                            + (f" Syllabes attendues sur cette page : {', '.join(expected)}." if expected else "")})
    started = time.time()
    response = _client().beta.messages.create(
        model=MODEL, max_tokens=12000, betas=["server-side-fallback-2026-07-01"], fallbacks="default",
        output_config={"effort": "low", "format": {"type": "json_schema", "schema": _schema()}},
        system=SYSTEM[book], messages=[{"role": "user", "content": content}])
    text = "".join(getattr(b, "text", "") for b in response.content)
    answer = json.loads(text)
    entries = [{k: str(e.get(k, "")).strip() for k in ("hanzi", "reading", "english", "french", "kind")}
               for e in answer.get("entries", []) if HAN.search(e.get("hanzi", ""))]
    header = re.sub(r"[^a-zṳ̤']", "", str(answer.get("header", "")).lower())[:40]
    row, _ = BookPage.objects.update_or_create(book=book, image=image, defaults={
        "page": printed_page(book, image), "entries": entries, "header": header, "read_by": user})
    if book == "rey":   # its characters are a source of the Dictionnaires (column « Rey 1926 »)
        from . import source_rules
        source_rules._cache.pop("payload", None)
    return row, round(time.time() - started, 1), (response.usage.input_tokens, response.usage.output_tokens)


# ---- Views ------------------------------------------------------------------------------------------

@editor_required
def api_page(request, book, image):
    from .ai import ai_enabled

    if not is_editor(request.user):
        return JsonResponse({"error": "Connexion requise."}, status=403)
    if book not in BOOKS:
        return JsonResponse({"error": "Livre inconnu."}, status=404)
    if image not in page_list(book):
        return JsonResponse({"error": "Page inconnue."}, status=404)
    row = BookPage.objects.filter(book=book, image=image).first()
    if request.method == "GET" or row:
        return JsonResponse({**page_json(book, image, row), "cached": bool(row)}, json_dumps_params={"ensure_ascii": False})
    if not ai_enabled():
        return JsonResponse({"error": "L'IA n'est pas configurée sur ce serveur."}, status=503)
    try:
        row, seconds, usage = read_page(book, image, request.user)
    except ValueError as err:
        return JsonResponse({"error": str(err)}, status=400)
    except Exception as err:  # network, API
        return JsonResponse({"error": f"Lecture impossible ({err.__class__.__name__}) : réessayez plus tard."}, status=503)
    return JsonResponse({**page_json(book, image, row), "cached": False, "seconds": seconds,
                         "tokens": {"in": usage[0], "out": usage[1]}}, json_dumps_params={"ensure_ascii": False})


@editor_required
def api_mciver(request):
    if not is_editor(request.user):
        return JsonResponse({"error": "Connexion requise."}, status=403)
    out = []
    for syllable in mciver_syllables(request.GET.get("q", "")):
        found = mciver_pages(syllable)
        if found and all(m["syllable"] != syllable for m in out):
            out.append(found)
    return JsonResponse({"matches": out, "marks": len(mciver_marks()), "credit": BOOKS["mciver"]["credit"]})
