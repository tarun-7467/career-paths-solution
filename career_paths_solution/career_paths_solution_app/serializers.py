from rest_framework import serializers
from .models import JobApplication, Reminder


class JobApplicationSerializer(serializers.ModelSerializer):
    class Meta:
        model = JobApplication
        fields = [
            "job_id",
            "user",
            "company",
            "position",
            "status",
            "date_applied",
            "notes",
            "location",
            "requisition_id",
            "employment_type",
            "work_mode",
            "posted_date",
            "job_url",
            "job_description",
            "stable_job_key",
            "created_at",
        ]
        read_only_fields = ["job_id", "user", "stable_job_key", "created_at"]


class WorkdayStatusUpdateSerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=JobApplication.STATUS_CHOICES)
    requisition_id = serializers.CharField(required=False, allow_blank=True)
    job_url = serializers.CharField(required=False, allow_blank=True)
    stage_text = serializers.CharField(required=False, allow_blank=True)
    preview = serializers.BooleanField(required=False, default=False)


class ReminderSerializer(serializers.ModelSerializer):
    class Meta:
        model = Reminder
        fields = "__all__"
