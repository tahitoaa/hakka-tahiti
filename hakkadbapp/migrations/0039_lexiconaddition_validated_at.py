from django.db import migrations, models
from django.db.models import F


def backfill(apps, schema_editor):
    """Les ajouts déjà validés : leur dernière modification tient lieu de
    date de validation (l'ordre de « À enregistrer » est figé à partir de là)."""
    LexiconAddition = apps.get_model("hakkadbapp", "LexiconAddition")
    LexiconAddition.objects.filter(status="validated").update(validated_at=F("updated_at"))


class Migration(migrations.Migration):

    dependencies = [
        ("hakkadbapp", "0038_grammar_learner_texts"),
    ]

    operations = [
        migrations.AddField(
            model_name="lexiconaddition",
            name="validated_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.RunPython(backfill, migrations.RunPython.noop),
    ]
