import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("hakkadbapp", "0039_lexiconaddition_validated_at"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="RecordedItem",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("kind", models.CharField(choices=[("word", "Mot"), ("expression", "Expression")], max_length=12)),
                ("filename", models.CharField(max_length=255)),
                ("hanzi", models.TextField(blank=True, default="")),
                ("pinyin", models.TextField(blank=True, default="")),
                ("french", models.TextField(blank=True, default="")),
                ("recorded_at", models.DateTimeField(auto_now_add=True)),
                ("recorded_by", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL,
                                                  related_name="+", to=settings.AUTH_USER_MODEL)),
            ],
            options={"ordering": ["recorded_at", "id"]},
        ),
        migrations.AddConstraint(
            model_name="recordeditem",
            constraint=models.UniqueConstraint(fields=("kind", "filename"), name="recorded_item_unique"),
        ),
    ]
