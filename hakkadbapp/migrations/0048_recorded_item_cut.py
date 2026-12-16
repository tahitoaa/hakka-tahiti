from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("hakkadbapp", "0047_hakkadict_translation"),
    ]

    operations = [
        migrations.AddField(model_name="recordeditem", name="cut_start", field=models.FloatField(blank=True, null=True)),
        migrations.AddField(model_name="recordeditem", name="cut_end", field=models.FloatField(blank=True, null=True)),
        migrations.AddField(model_name="recordeditem", name="mark", field=models.FloatField(blank=True, null=True)),
    ]
