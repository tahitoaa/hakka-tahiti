"""Les enregistrements d'expressions validées dont le maillage précise le sens
d'un mot (« 屋家:maison 行 ») portaient le nom « 屋家maison行.wav » : ils
prennent celui de leurs caractères (« 屋家行.wav »), le nom attendu
désormais (audio_names.platform_hanzi). Le fichier dans le stockage ne
change pas (RecordedAudio.path)."""
import re
import unicodedata

from django.db import migrations

HAN = "㐀-鿿豈-﫿𠀀-𯿿"
HAN_RE = re.compile(f"[{HAN}]")
HINT_RE = re.compile(f"(?<=[{HAN}]):[^\\s«»]*")


def wav_name(text):
    stem = "".join(ch for ch in unicodedata.normalize("NFKD", str(text or ""))
                   if (ch.isascii() and ch.isalnum()) or HAN_RE.match(ch))
    return f"{stem}.wav" if stem else ""


def rename(apps, schema_editor):
    LexiconAddition = apps.get_model("hakkadbapp", "LexiconAddition")
    RecordedItem = apps.get_model("hakkadbapp", "RecordedItem")
    for a in LexiconAddition.objects.filter(kind="expression", hanzi__contains=":"):
        old = wav_name("".join(a.hanzi.split()))
        new = wav_name("".join(HINT_RE.sub("", a.hanzi).split()))
        if not old or not new or old == new:
            continue
        if RecordedItem.objects.filter(kind="expression", filename=new).exists():
            continue    # déjà un enregistrement sous le bon nom : on n'écrase rien
        RecordedItem.objects.filter(kind="expression", filename=old).update(filename=new)


class Migration(migrations.Migration):
    dependencies = [("hakkadbapp", "0053_exported_item")]
    operations = [migrations.RunPython(rename, migrations.RunPython.noop)]
