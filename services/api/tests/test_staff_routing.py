from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

from sqlalchemy import select
from sqlalchemy.orm import Session
from test_draft_api import citizen
from test_registration import confirm, make_preview

from app.models import AuditEvent, Category, Department, Role, User
from app.services.release_writers import set_role_assignment

STAFF = "/api/v1/staff"


def test_confirmed_complaint_routes_to_one_department(auth_context):
    client, engine = auth_context
    owner = citizen(client, "routing-owner")
    admin = citizen(client, "routing-admin")
    officer = citizen(client, "routing-officer")
    other = citizen(client, "routing-other")
    with Session(engine) as db, db.begin():
        water = Department(name="Water", external_id="water")
        roads = Department(name="Roads", external_id="roads")
        db.add_all([water, roads])
        db.flush()
        category = Category(
            name="Water supply",
            external_id="water-supply",
            responsible_department_id=water.id,
            is_sensitive=True,
            is_identity_hiding=True,
        )
        db.add(category)
        db.flush()
        category_id = category.id
        water_id, roads_id = water.id, roads.id

    for name, code, department_id in [
        ("routing-admin", "system_admin", None),
        ("routing-officer", "officer", water_id),
        ("routing-other", "officer", roads_id),
    ]:
        with Session(engine) as db, db.begin():
            actor = db.scalar(select(User.id).where(User.email == f"{name}@example.com"))
            role = db.scalar(select(Role.id).where(Role.code == code))
            set_role_assignment(db, actor, role, department_id, granted=True)

    draft, token = make_preview(client, owner, "Fictional complaint with private details")
    response = confirm(client, owner, draft, token)
    assert response.status_code == 200, response.json()
    grievance = response.json()
    detail = f"{STAFF}/triage/{grievance['id']}"
    route = f"{detail}/route"
    payload = {"category_id": category_id, "expected_version": grievance["version"]}
    assert client.get(f"{STAFF}/triage", headers=owner).status_code == 403
    assert client.get(detail, headers=officer).status_code == 403
    assert client.post(route, headers=officer, json=payload).status_code == 403
    assert client.get(f"{STAFF}/department-queue", headers=officer).json() == []

    triage = client.get(f"{STAFF}/triage", headers=admin)
    assert triage.headers["Cache-Control"] == "no-store"
    assert triage.json() == [
        {"id": grievance["id"], "reference": grievance["reference"], "version": 1, "language": "en"}
    ]
    assert client.get(detail, headers=admin).json()["complaint_text"] == grievance["complaint_text"]
    assert (
        client.post(route, headers=admin, json={**payload, "expected_version": 2}).status_code
        == 409
    )
    ready = Barrier(2)

    def submit_route():
        ready.wait(timeout=5)
        return client.post(route, headers=admin, json=payload).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        requests = [pool.submit(submit_route) for _ in range(2)]
        assert sorted(request.result(timeout=15) for request in requests) == [204, 409]
    assert client.post(route, headers=admin, json=payload).status_code == 409
    assert client.get(detail, headers=admin).status_code == 404
    assert client.get(f"{STAFF}/department-queue", headers=other).json() == []
    assert client.get(f"{STAFF}/department-queue", headers=officer).json() == [
        {
            "reference": grievance["reference"],
            "status": "routed",
            "department": "Water",
            "category": "Water supply",
        }
    ]
    path = f"/api/v1/grievances/{grievance['id']}"
    tracked = client.get(path, headers=owner).json()
    assert tracked["reference"] == grievance["reference"] and tracked["status"] == "routed"
    history = client.get(f"{path}/history", headers=owner).json()
    assert [(event["previous_status"], event["new_status"]) for event in history] == [
        (None, "awaiting_human_review"),
        ("awaiting_human_review", "routed"),
    ]
    with Session(engine) as db:
        audit = db.scalars(select(AuditEvent).where(AuditEvent.action == "grievance.route")).one()
        assert audit.target_id == grievance["id"] and audit.reason_code == "department_assigned"
