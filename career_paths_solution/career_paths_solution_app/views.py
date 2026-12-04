import hashlib
from urllib.parse import urlsplit

from django.db import transaction
from django.db.models import Q
from rest_framework import generics, status
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import JobApplication, JobStatusEvent, Reminder
from .serializers import (
    JobApplicationSerializer,
    ReminderSerializer,
    WorkdayStatusUpdateSerializer,
)
from .authentication import AppSessionAuthentication, ExtensionTokenAuthentication


def get_job_hostname(job_url):
    try:
        return urlsplit(job_url or "").hostname or ""
    except ValueError:
        return ""


def build_stable_job_key(requisition_id, job_url):
    if requisition_id and requisition_id.strip():
        identifier = (
            f"requisition:{get_job_hostname(job_url)}:{requisition_id.strip()}"
        )
    elif job_url:
        identifier = f"url:{job_url}"
    else:
        return None

    return hashlib.sha256(identifier.encode("utf-8")).hexdigest()


def find_application_for_status_update(user, requisition_id, job_url):
    applications = JobApplication.objects.select_for_update().filter(user=user)

    if requisition_id and job_url:
        stable_job_key = build_stable_job_key(requisition_id, job_url)
        existing = applications.filter(stable_job_key=stable_job_key).first()
        if existing:
            return existing

    if requisition_id:
        candidates = list(
            applications.filter(
                Q(requisition_id__iexact=requisition_id)
                | Q(job_url__icontains=requisition_id)
            ).order_by("job_id")
        )
        if len(candidates) == 1:
            return candidates[0]

        exact_url_matches = [
            application
            for application in candidates
            if job_url and application.job_url == job_url
        ]
        if len(exact_url_matches) == 1:
            return exact_url_matches[0]

    if job_url:
        exact_url_matches = list(applications.filter(job_url=job_url)[:2])
        if len(exact_url_matches) == 1:
            return exact_url_matches[0]

    return None


def record_status_change(application, previous_status, source=None, notes=None):
    if application.status == previous_status:
        return

    JobStatusEvent.objects.create(
        job=application,
        previous_status=previous_status,
        new_status=application.status,
        source=source,
        notes=notes or None,
    )


class JobApplicationListCreateView(generics.ListCreateAPIView):
    serializer_class = JobApplicationSerializer
    authentication_classes = [ExtensionTokenAuthentication, AppSessionAuthentication]
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        return JobApplication.objects.select_related("user").filter(
            user=self.request.user
        )

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        application_data = serializer.validated_data
        user = request.user
        requisition_id = application_data.get("requisition_id") or ""
        job_url = application_data.get("job_url") or ""
        stable_job_key = build_stable_job_key(requisition_id, job_url)

        with transaction.atomic():
            applications = JobApplication.objects.filter(user=user)
            existing = (
                applications.filter(stable_job_key=stable_job_key).first()
                if stable_job_key else None
            )

            if not existing and requisition_id.strip():
                hostname = get_job_hostname(job_url)
                for candidate in applications.filter(
                    requisition_id=requisition_id.strip()
                ).order_by("job_id"):
                    if get_job_hostname(candidate.job_url) == hostname:
                        existing = candidate
                        break

            if not existing and job_url:
                existing = applications.filter(job_url=job_url).first()

            if existing:
                for field in (
                    "company",
                    "position",
                    "location",
                    "requisition_id",
                    "employment_type",
                    "work_mode",
                    "posted_date",
                    "job_url",
                    "job_description",
                ):
                    if application_data.get(field) not in (None, ""):
                        setattr(existing, field, application_data[field])
                existing.stable_job_key = stable_job_key or existing.stable_job_key
                existing.save()
                response_serializer = self.get_serializer(existing)
                return Response(response_serializer.data, status=status.HTTP_200_OK)

            application = serializer.save(
                user=request.user, stable_job_key=stable_job_key
            )

        response_serializer = self.get_serializer(application)
        return Response(
            response_serializer.data,
            status=status.HTTP_201_CREATED,
            headers=self.get_success_headers(response_serializer.data),
        )


class WorkdayStatusUpdateView(APIView):
    authentication_classes = [ExtensionTokenAuthentication, AppSessionAuthentication]
    permission_classes = [IsAuthenticated]

    def post(self, request):
        serializer = WorkdayStatusUpdateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        update_data = serializer.validated_data
        requisition_id = update_data.get("requisition_id", "").strip()
        job_url = update_data.get("job_url", "").strip()

        if not requisition_id and not job_url:
            return Response(
                {"detail": "A requisition ID or job URL is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        with transaction.atomic():
            application = find_application_for_status_update(
                request.user, requisition_id, job_url
            )
            if application is None:
                requisition_matches = (
                    JobApplication.objects.filter(
                        user=request.user,
                        requisition_id__iexact=requisition_id,
                    ).count()
                    if requisition_id
                    else 0
                )
                message = (
                    "Multiple saved jobs share this requisition ID; the exact posting URL did not match."
                    if requisition_matches > 1
                    else "No saved job matched this requisition ID or exact posting URL."
                )
                return Response(
                    {"detail": message},
                    status=status.HTTP_404_NOT_FOUND,
                )

            if update_data["preview"]:
                return Response(
                    {
                        "job_id": application.job_id,
                        "current_status": application.status,
                        "detected_status": update_data["status"],
                        "would_change": application.status != update_data["status"],
                    },
                    status=status.HTTP_200_OK,
                )

            previous_status = application.status
            application.status = update_data["status"]
            changed = application.status != previous_status
            if changed:
                application.save(update_fields=["status"])
                record_status_change(
                    application,
                    previous_status,
                    source="workday_portal",
                    notes=update_data.get("stage_text"),
                )

        return Response(
            {
                "job_id": application.job_id,
                "previous_status": previous_status,
                "status": application.status,
                "changed": changed,
            },
            status=status.HTTP_200_OK,
        )


class JobApplicationDetailView(generics.RetrieveUpdateDestroyAPIView):
    serializer_class = JobApplicationSerializer

    authentication_classes = [ExtensionTokenAuthentication, AppSessionAuthentication]
    permission_classes = [IsAuthenticated]
    lookup_field = "job_id"

    def get_queryset(self):
        return JobApplication.objects.filter(
            user=self.request.user
        )

    def perform_update(self, serializer):
        application = serializer.instance
        previous_status = application.status
        requisition_id = serializer.validated_data.get(
            "requisition_id", application.requisition_id
        )
        job_url = serializer.validated_data.get(
            "job_url", application.job_url
        )
        stable_job_key = build_stable_job_key(requisition_id, job_url)
        with transaction.atomic():
            serializer.save(stable_job_key=stable_job_key)
            record_status_change(
                application,
                previous_status,
                source="dashboard",
            )


class ReminderListCreateView(generics.ListCreateAPIView):
    serializer_class = ReminderSerializer
    authentication_classes = [AppSessionAuthentication]
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        # Only reminders that belong to the logged-in user's applications
        return Reminder.objects.filter(job__user=self.request.user)

    def perform_create(self, serializer):
        # Don't allow adding a reminder to someone else's application
        if serializer.validated_data["job"].user != self.request.user:
            raise PermissionDenied("This application does not belong to you.")
        serializer.save()


class ReminderDetailView(generics.RetrieveUpdateDestroyAPIView):
    serializer_class = ReminderSerializer
    authentication_classes = [AppSessionAuthentication]
    permission_classes = [IsAuthenticated]
    lookup_field = "reminder_id"

    def get_queryset(self):
        return Reminder.objects.filter(job__user=self.request.user)

    def perform_update(self, serializer):
        # The application can't be changed after a reminder is created,
        # so a reminder can never be moved onto someone else's application.
        serializer.validated_data.pop("job", None)
        serializer.save()