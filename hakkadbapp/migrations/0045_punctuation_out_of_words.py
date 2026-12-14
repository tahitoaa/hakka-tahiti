"""La ponctuation n'est plus jamais dans un mot (punctuation.py) : les ajouts
déjà saisis sont remis à la règle -- un mot perd ses signes, une expression
donne à chacun son propre élément du maillage (« 屋家， » -> « 屋家 ， »)."""
from django.db import migrations


def forward(apps, schema_editor):
    from hakkadbapp.punctuation import split_expression, strip_word

    LexiconAddition = apps.get_model("hakkadbapp", "LexiconAddition")
    for a in LexiconAddition.objects.only("id", "kind", "hanzi", "pinyin").iterator():
        if a.kind == "word":
            hanzi, pinyin = strip_word(a.hanzi), strip_word(a.pinyin, pinyin=True)
        else:
            hanzi, pinyin = split_expression(a.hanzi, a.pinyin)
        if (hanzi, pinyin) != (a.hanzi, a.pinyin) and hanzi:
            LexiconAddition.objects.filter(id=a.id).update(hanzi=hanzi, pinyin=pinyin)


class Migration(migrations.Migration):
    dependencies = [("hakkadbapp", "0044_recordingsession_audio")]
    operations = [migrations.RunPython(forward, migrations.RunPython.noop)]
