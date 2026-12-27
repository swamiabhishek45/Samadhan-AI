"""Authorize and record the initial human routing decision in one transaction."""

from sqlalchemy import update
from sqlalchemy.orm import Session

from app.core.errors import DomainError
from app.core.logging import request_correlation_id
from app.models import Category, Grievance, GrievanceDraft, GrievanceStatusEvent
from app.services.audit import AuditInput, append_audit
from app.services.authorization import authorize
from app.services.release_locks import actor_version, advance_domains, lock_domains, lock_rows


def require_triage(db: Session, actor_id: str) -> None:
    if not authorize(db, actor_id, "grievance.triage").allowed:
        raise DomainError("permission_denied", "Permission denied", 403)


def route_grievance(
    db: Session, actor_id: str, grievance_id: str, category_id: str, expected_version: int
) -> None:
    with db.begin():
        domains = lock_domains(db)
        require_triage(db, actor_id)
        try:
            actor_version(db, actor_id, shared=True)
        except ValueError:
            raise DomainError("permission_denied", "Permission denied", 403) from None
        require_triage(db, actor_id)
        rows = lock_rows(db, Grievance, Grievance.id == grievance_id)
        if not rows or rows[0].source_draft_id is None:
            raise DomainError("resource_unavailable", "Grievance unavailable", 404)
        row = rows[0]
        if (
            row.status != "awaiting_human_review"
            or row.department_id is not None
            or row.version != expected_version
        ):
            raise DomainError("routing_conflict", "The grievance changed. Refresh the queue.", 409)

        drafts = lock_rows(
            db, GrievanceDraft, GrievanceDraft.id == row.source_draft_id, shared=True
        )
        if not drafts or drafts[0].state != "confirmed" or drafts[0].owner_id != row.owner_id:
            raise DomainError("routing_conflict", "The grievance has no confirmed draft", 409)

        categories = lock_rows(db, Category, Category.id == category_id, shared=True)
        if not categories:
            raise DomainError("category_unavailable", "Category unavailable", 404)

        category = categories[0]
        # A later category choice may tighten an existing restriction.
        changed = db.execute(
            update(Grievance)
            .where(
                Grievance.id == row.id,
                Grievance.version == expected_version,
                Grievance.status == "awaiting_human_review",
                Grievance.department_id.is_(None),
            )
            .values(
                category_id=category.id,
                department_id=category.responsible_department_id,
                sensitive_snapshot=True
                if row.sensitive_snapshot is True
                else category.is_sensitive,
                identity_hiding_snapshot=(
                    True if row.identity_hiding_snapshot is True else category.is_identity_hiding
                ),
                status="routed",
                human_review_required=True,
                version=Grievance.version + 1,
            )
        )
        if changed.rowcount != 1:
            raise DomainError("routing_conflict", "The grievance changed. Refresh the queue.", 409)
        db.add(
            GrievanceStatusEvent(
                grievance_id=row.id,
                previous_status="awaiting_human_review",
                new_status="routed",
                actor_id=actor_id,
                actor_type="HUMAN",
                correlation_id=request_correlation_id.get(),
                reason_code="routed",
            )
        )
        advance_domains(db, domains)
        append_audit(
            db,
            AuditInput(
                actor_type="HUMAN",
                actor_id=actor_id,
                action="grievance.route",
                target_type="grievance",
                target_id=row.id,
                outcome="succeeded",
                reason_code="department_assigned",
            ),
        )
