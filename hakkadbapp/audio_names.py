"""Noms des fichiers audio : uniquement des lettres et chiffres courants
(sans accents) et des caractères chinois -- aucun signe (espace,
apostrophe, trait d'union, ponctuation chinoise ou autre), puisque c'est
un nom de fichier.

Un mot : son pinyin avec les tons en chiffres (« on1lok6.wav ») ;
une expression : ses caractères (« 我爱屋家.wav »)."""
import re
import unicodedata

HAN_RE = re.compile(r"[㐀-鿿豈-﫿𠀀-𯿿]")
# Le maillage d'une expression précise parfois le sens d'un mot (« 屋家:maison ») :
# une aide pour la Saisie, ni dans les caractères de la plateforme ni dans le nom du .wav.
SENSE_HINT_RE = re.compile(r"(?<=[㐀-鿿豈-﫿𠀀-𯿿]):[^\s«»]*")


def platform_hanzi(text):
    """Les caractères d'un ajout tels que la plateforme les reçoit : sans les
    indices de sens du maillage (« 屋家:maison 行:marcher » → « 屋家 行 »)."""
    return SENSE_HINT_RE.sub("", str(text or ""))


def safe_stem(text):
    """`text` réduit aux lettres et chiffres ASCII et aux caractères
    chinois : les accents sont ôtés (ü → u), les exposants deviennent des
    chiffres (¹ → 1), tout le reste disparaît."""
    out = []
    for ch in unicodedata.normalize("NFKD", str(text or "")):
        if (ch.isascii() and ch.isalnum()) or HAN_RE.match(ch):
            out.append(ch)
    return "".join(out)


def wav_name(text):
    """« <safe_stem>.wav », ou "" s'il ne reste rien."""
    stem = safe_stem(text)
    return f"{stem}.wav" if stem else ""


def audio_key(text):
    """Clé de comparaison de deux lectures : « chon¹ », « chon1 » et
    « chon1.wav » donnent « chon1 »."""
    text = str(text or "")
    if text.lower().endswith(".wav"):
        text = text[:-4]
    return safe_stem(text).lower()


def homophones_with_audio(platform_words):
    """{clé du pinyin: (identifiant, payload)} des mots de la plateforme qui
    ont un audio : un mot sans audio qui se lit pareil (même pinyin, ton
    compris) peut reprendre le sien -- rien à enregistrer. Plusieurs : le
    premier par identifiant."""
    from .views import split_target

    out = {}
    for item_id in sorted(platform_words or {}):
        payload = platform_words[item_id] or {}
        if not payload.get("audio"):
            continue
        pinyin, _ = split_target((payload.get("translations") or {}).get("target", ""))
        key = audio_key(pinyin)
        if key:
            out.setdefault(key, (item_id, payload))
    return out


def homophone_label(payload):
    """« chon¹ 村 — village » : le mot dont l'audio est repris."""
    tr = (payload or {}).get("translations") or {}
    return f"{tr.get('target', '')} — {tr.get('primary', '')}".strip(" —")
