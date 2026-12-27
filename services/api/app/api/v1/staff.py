"""Triage and department queues with distinct response projections."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.v1.auth import current_user
from app.core.errors import DomainError
from app.db.session import get_db
from app.models import Category, Department, Grievance, User, UserRole
from app.services.authorization import authorize
from app.services.staff_routing import require_triage, route_grievance

router = APIRouter(prefix="/staff", tags=["staff"])
Actor = Annotated[User, Depends(current_user)]
Database = Annotated[Session, Depends(get_db)]
Offset = Annotated[int, Query(ge=0)]


class TriageCase(BaseModel):
    id: str
    reference: str
    version: int
    language: str


class RoutingCategory(BaseModel):
    id: str
    name: str
    department: str


class DepartmentCase(BaseModel):
    reference: str
    status: str
    category: str | None
    department: str


class RouteInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    category_id: UUID
    expected_version: Annotated[int, Field(strict=True, ge=1)]


def unassigned_cases():
    return select(Grievance).where(
        Grievance.source_draft_id.is_not(None),
        Grievance.status == "awaiting_human_review",
        Grievance.department_id.is_(None),
    )


@router.get("/triage", response_model=list[TriageCase])
def triage(user: Actor, db: Database, offset: Offset = 0):
    require_triage(db, user.id)
    return db.scalars(
        unassigned_cases().order_by(Grievance.created_at, Grievance.id).offset(offset).limit(25)
    ).all()


@router.get("/triage/categories", response_model=list[RoutingCategory])
def categories(user: Actor, db: Database):
    require_triage(db, user.id)
    return (
        db.execute(
            select(Category.id, Category.name, Department.name.label("department"))
            .join(Department, Category.responsible_department_id == Department.id)
            .order_by(Category.name, Category.id)
        )
        .mappings()
        .all()
    )


@router.get("/triage/{grievance_id}", response_model=dict[str, str])
def triage_detail(grievance_id: UUID, user: Actor, db: Database):
    require_triage(db, user.id)
    grievance = db.scalar(unassigned_cases().where(Grievance.id == str(grievance_id)))
    if grievance is None:
        raise DomainError("resource_unavailable", "Grievance unavailable", 404)
    return {"complaint_text": grievance.complaint_text}


@router.post("/triage/{grievance_id}/route", status_code=204)
def route(grievance_id: UUID, payload: RouteInput, user: Actor, db: Database):
    with Session(bind=db.get_bind()) as transaction:
        route_grievance(
            transaction,
            user.id,
            str(grievance_id),
            str(payload.category_id),
            payload.expected_version,
        )
    return Response(status_code=204)


@router.get("/department-queue", response_model=list[DepartmentCase])
def department_queue(user: Actor, db: Database, offset: Offset = 0):
    department_ids = db.scalars(
        select(UserRole.department_id)
        .where(UserRole.user_id == user.id, UserRole.scope_type == "department")
        .distinct()
    ).all()
    allowed = [
        department_id
        for department_id in department_ids
        if authorize(db, user.id, "grievance.read_department", department_id=department_id).allowed
    ]
    if not allowed:
        raise DomainError("permission_denied", "Permission denied", 403)
    return (
        db.execute(
            select(
                Grievance.reference,
                Grievance.status,
                Category.name.label("category"),
                Department.name.label("department"),
            )
            .join(Department, Grievance.department_id == Department.id)
            .outerjoin(Category, Grievance.category_id == Category.id)
            .where(Grievance.department_id.in_(allowed), Grievance.source_draft_id.is_not(None))
            .order_by(Grievance.created_at.desc(), Grievance.id)
            .offset(offset)
            .limit(25)
        )
        .mappings()
        .all()
    )
