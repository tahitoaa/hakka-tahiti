from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("hakkadbapp", "0048_recorded_item_cut"),
    ]

    operations = [
        migrations.AddField(model_name="recordingsession", name="cut_ignored", field=models.JSONField(blank=True, default=list)),
    ]
