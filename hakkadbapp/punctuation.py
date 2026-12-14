"""La ponctuation : jamais dans un mot, toujours à part dans une expression.

- Un mot (ajout « Mot », mot ajouté avec une expression) n'a aucune
  ponctuation : strip_word() la retire.
- Le maillage d'une expression (« 我 爱 屋家 ， 你 呢 ？ ») donne à chaque
  signe son propre élément : split_expression() détache ceux qui collent à
  un mot (« 屋家， », « “屋家 », « 好，你 »), dans les caractères comme dans
  le pinyin, pour que chaque mot du découpage soit un mot, sans signe.
- À l'affichage et dans l'export pour e-reo, la ligne en caractères suit la
  typographie chinoise (french_line / chinese_line) : signes pleine chasse
  （，。？！）, sans espace autour ; la ligne en pinyin suit la typographie
  française : , . … collés au mot qui précède puis une espace ; ; : ? ! précédés
  d'une espace ; ( [ collés au mot qui suit, ) ] au mot qui précède.
Mêmes règles dans le navigateur : Sentence.splitPunctTokens / frenchLine."""
import re

from .text_to_words import FORWARD_PUNCT_MAP, REVERSE_PUNCT_MAP, _PUNCT_ONLY_TOKEN_RE, split_words

# Tout signe de ponctuation, chinois ou latin (pas le trait d'union : « - »
# est l'emplacement d'un caractère inconnu ; pas l'apostrophe, qui peut
# appartenir à une syllabe).
PUNCT_CHARS = "，。、；：？！（）【】｛｝“”‘’—…《》〈〉「」『』,.;:?!()[]{}\""
_LEAD_RE = re.compile(r"^[（【｛“‘《〈「『(\[{\"]+")
_TAIL_RE = re.compile(r"[，。、；：？！…）】｝”’》〉」』,.;:?!)\]}\"]+$")
# Dans un mot : seulement les signes sans ambiguïté (pas « : », qui annonce
# un sens 把:prendre, ni « . »).
_INNER_RE = re.compile(r"([，。、；：？！…,;?!]+)")
_TEXT_BLOCK_RE = re.compile(r"^(«[^»]*»?)(.*)$")
_ANY_PUNCT_RE = re.compile("[" + re.escape(PUNCT_CHARS) + "]")


def is_punct(token):
    return bool(token) and bool(_PUNCT_ONLY_TOKEN_RE.match(token) or all(c in PUNCT_CHARS for c in token))


def split_token(token, question=True):
    """« “屋家， » -> ["“", "屋家", "，"] ; « 好，你 » -> ["好", "，", "你"] ;
    « 字(ka1) » (lecture épinglée) et « «ma'a» » restent entiers."""
    if not token or is_punct(token):
        return [token] if token else []
    block = _TEXT_BLOCK_RE.match(token)
    if block:
        return [block.group(1)] + ([block.group(2)] if block.group(2) else [])
    lead = _LEAD_RE.match(token)
    lead = lead.group(0) if lead else ""
    core = token[len(lead):]
    tail = _TAIL_RE.search(core)
    tail = tail.group(0) if tail else ""
    if not question and "?" in tail:
        # Pinyin sans caractères en face : « ? » y est une lecture inconnue (ka?),
        # il reste avec sa syllabe, et ce qui le précède aussi.
        tail = tail[tail.rindex("?") + 1:]
    core = token[len(lead):len(token) - len(tail)]
    # « 字(ka1) » : la parenthèse fermante est celle de la lecture épinglée.
    while tail.startswith(")") and core.count("(") > core.count(")"):
        core, tail = core + ")", tail[1:]
    if not core:
        return [token]
    inner = _INNER_RE if question else re.compile(r"([，。、；：！…,;!]+)")
    parts = [p for p in (inner.split(core) if ":" not in core else [core]) if p]
    return [p for p in [lead, *parts, tail] if p]


def to_chinese(token):
    return token.replace("...", "…").translate(FORWARD_PUNCT_MAP)


def to_latin(token):
    return token.replace("…", "...").translate(REVERSE_PUNCT_MAP)


_HAN_RE = re.compile(r"[\u3400-\u9fff\U00020000-\U0002ffff□-]")
_SYLLABLE_RE = re.compile(r"[a-zA-Zü]+[0-8_]?\?*|\?")
_INNER_LATIN_RE = re.compile(r"[,;!，；！、。]+")


def _strip_marks(core, marks, from_end):
    """Retire du pinyin les signes que les caractères portent (« ho3? » pour
    « 好？ »), seulement s'ils y sont : « ka? » (lecture inconnue) devant
    « 家， » reste « ka? »."""
    marks = to_latin(marks)
    for m in (reversed(marks) if from_end else marks):
        edge = core[-1:] if from_end else core[:1]
        if edge and to_latin(edge) == m:
            core = core[:-1] if from_end else core[1:]
    return core


def _split_pair(h, p):
    """Un mot du maillage et son pinyin, les signes détachés des deux côtés."""
    parts = split_token(h)
    if len(parts) <= 1:
        return [to_chinese(h) if is_punct(h) else h], [to_latin(p) if is_punct(p) else p]
    words = [x for x in parts if not is_punct(x)]
    core = p
    if is_punct(parts[0]):
        core = _strip_marks(core, parts[0], from_end=False)
    if is_punct(parts[-1]):
        core = _strip_marks(core, parts[-1], from_end=True)
    if len(words) == 1:
        readings = [core]
    else:
        pieces = [x for x in _INNER_LATIN_RE.split(core) if x]
        syllables = _SYLLABLE_RE.findall(core)
        sizes = [len(_HAN_RE.findall(w)) for w in words]
        if len(pieces) == len(words):
            readings = pieces
        elif sum(sizes) == len(syllables) and all(sizes):
            readings, i = [], 0
            for n in sizes:
                readings.append("".join(syllables[i:i + n]))
                i += n
        else:
            readings = [core] + ["?"] * (len(words) - 1)
    it = iter(readings)
    return ([to_chinese(x) if is_punct(x) else x for x in parts],
            [to_latin(x) if is_punct(x) else (next(it) or "?") for x in parts])


def split_expression(hanzi, pinyin):
    """(caractères, pinyin) d'une expression, chaque signe à part : chinois
    dans les caractères, latin dans le pinyin. Mot à mot quand les deux ont
    autant de mots (le cas de la Saisie) : le « ? » d'une lecture inconnue
    (ka?) n'est jamais pris pour un point d'interrogation."""
    H, P = split_words(hanzi), split_words(pinyin)
    out_h, out_p = [], []
    if len(H) == len(P):
        for h, p in zip(H, P):
            hs, ps = _split_pair(h, p)
            out_h += hs
            out_p += ps
    else:
        out_h = [to_chinese(t) if is_punct(t) else t for tok in H for t in split_token(tok)]
        out_p = [to_latin(t) if is_punct(t) else t for tok in P for t in split_token(tok, question=False)]
    return " ".join(out_h), " ".join(out_p)


def strip_word(text, pinyin=False):
    """Un mot sans aucune ponctuation ni espace : « 屋家， » -> « 屋家 ». Dans
    le pinyin (pinyin=True), « ? » (lecture inconnue : ka?) et l'apostrophe restent."""
    keep = "?'’" if pinyin else ""
    out = "".join(c for c in str(text or "") if c not in PUNCT_CHARS or c in keep)
    if not pinyin:
        out = out.replace("'", "").replace("’", "")
    return "".join(out.split())


def french_line(line):
    """Une ligne latine (le pinyin) en typographie française."""
    s = " ".join(str(line or "").split())
    s = re.sub(r"\s+([,.…)\]}])", r"\1", s)                    # collés au mot qui précède
    s = re.sub(r"\s*([;:?!]+)", r" \1", s)                       # une espace avant ; : ? !
    s = re.sub(r"([(\[{])\s+", r"\1", s)                         # collés au mot qui suit
    s = re.sub(r"([,.…;:?!)\]}])(?=[^\s,.…;:?!)\]}])", r"\1 ", s)  # une espace après
    return " ".join(s.split())


def chinese_line(line):
    """Une ligne en caractères en typographie chinoise : pas d'espace autour
    des signes pleine chasse."""
    s = str(line or "")
    s = re.sub(r"\s*([，。、；：？！…）】｝”’》〉」』])\s*", r"\1", s)
    s = re.sub(r"\s*([（【｛“‘《〈「『])\s*", r"\1", s)
    return s.strip()
