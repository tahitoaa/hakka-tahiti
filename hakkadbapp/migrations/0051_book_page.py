from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


def copy_rey(apps, schema_editor):
    """The pages of Rey already read (ReyPage) become BookPage rows (book "rey")."""
    ReyPage = apps.get_model("hakkadbapp", "ReyPage")
    BookPage = apps.get_model("hakkadbapp", "BookPage")
    for row in ReyPage.objects.all():
        BookPage.objects.update_or_create(book="rey", image=row.image, defaults={
            "page": row.page, "entries": row.entries, "read_by_id": row.read_by_id})


class Migration(migrations.Migration):

    dependencies = [
        ("hakkadbapp", "0050_source_translation"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="BookPage",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("book", models.CharField(choices=[("rey", "Rey 1926"), ("mciver", "McIver")], max_length=16)),
                ("image", models.IntegerField()),
                ("page", models.IntegerField(default=0)),
                ("header", models.CharField(blank=True, default="", max_length=40)),
                ("entries", models.JSONField(default=list)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("read_by", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL,
                                              related_name="+", to=settings.AUTH_USER_MODEL)),
            ],
            options={"ordering": ["book", "image"], "unique_together": {("book", "image")}},
        ),
        migrations.RunPython(copy_rey, migrations.RunPython.noop),
    ]
