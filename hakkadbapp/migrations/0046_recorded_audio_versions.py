"""Une version audio par personne et par élément (RecordedAudio) : l'audio
déjà enregistré depuis la page (RecordedItem.audio_*) devient la version de
qui l'avait coché, retenue pour le zip."""

import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


def move_audio(apps, schema_editor):
    RecordedItem = apps.get_model("hakkadbapp", "RecordedItem")
    RecordedAudio = apps.get_model("hakkadbapp", "RecordedAudio")
    for r in RecordedItem.objects.exclude(audio_path=""):
        a = RecordedAudio.objects.create(item=r, user=r.recorded_by, path=r.audio_path, seconds=r.audio_seconds, chosen=True)
        if r.audio_at:
            RecordedAudio.objects.filter(pk=a.pk).update(created_at=r.audio_at, updated_at=r.audio_at)


def back(apps, schema_editor):
    RecordedItem = apps.get_model("hakkadbapp", "RecordedItem")
    RecordedAudio = apps.get_model("hakkadbapp", "RecordedAudio")
    for a in RecordedAudio.objects.order_by("chosen", "updated_at"):
        RecordedItem.objects.filter(pk=a.item_id).update(audio_path=a.path, audio_seconds=a.seconds, audio_at=a.updated_at)


class Migration(migrations.Migration):

    dependencies = [
        ("hakkadbapp", "0045_punctuation_out_of_words"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="RecordedAudio",
            fields=[
                (
                    "id",
                    models.BigAutoField(
                        auto_created=True,
                        primary_key=True,
                        serialize=False,
                        verbose_name="ID",
                    ),
                ),
                ("path", models.CharField(max_length=255)),
                ("seconds", models.FloatField(blank=True, null=True)),
                ("chosen", models.BooleanField(default=False)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                (
                    "item",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="audios",
                        to="hakkadbapp.recordeditem",
                    ),
                ),
                (
                    "user",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="+",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
            ],
            options={
                "ordering": ["created_at", "id"],
                "constraints": [
                    models.UniqueConstraint(
                        fields=("item", "user"), name="one_audio_per_user"
                    )
                ],
            },
        ),
        migrations.RunPython(move_audio, back),
        migrations.RemoveField(
            model_name="recordeditem",
            name="audio_at",
        ),
        migrations.RemoveField(
            model_name="recordeditem",
            name="audio_path",
        ),
        migrations.RemoveField(
            model_name="recordeditem",
            name="audio_seconds",
        ),
    ]
