# Samadhan citizen and staff portal

The Next.js portal uses the existing FastAPI service for authentication, grievance intake, tracking and staff routing. The UI is in English and accepts complaints in English, Hindi and Marathi. Access tokens live in page memory, so a reload requires signing in again. Saved drafts and tracking references are stored in the backend.

## Start locally

Use an activated Python development environment from the repository root. These Bash commands start the API against the configured local database.

```bash
export SAMADHAN_AUTH_ENABLED=true
export SAMADHAN_JWT_SECRET="$(python -c 'import base64, secrets; print(base64.urlsafe_b64encode(secrets.token_bytes(32)).decode())')"
python -m alembic upgrade head
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Run the portal in a second terminal with Node.js 20.9 or newer.

```bash
npm ci --prefix apps/citizen-portal
npm run dev --prefix apps/citizen-portal
```

Open [the portal](http://localhost:3000) and register a citizen account. The Next.js rewrite sends API requests to `http://127.0.0.1:8000`. Set `SAMADHAN_API_ORIGIN` before building or running Next.js if the API uses another origin.

## Try staff routing

Load the category directory into your local demo database using the [dataset setup guide](../../docs/DATASET_SETUP.md). Register separate demo accounts for the reviewer and officer. Grant the reviewer the global `system_admin` role and the officer the `officer` role scoped to a department. To provision these accounts in a local demo database, run this from the repository root with that database configured. Replace the example emails and department external ID with your demo values.

```bash
python - reviewer@example.com officer@example.com DEMO_DEPARTMENT_EXTERNAL_ID <<'PY'
import sys

from sqlalchemy import select

from app.db.session import SessionLocal
from app.models import Department, Role, User
from app.services.release_writers import set_role_assignment

reviewer, officer, external_id = sys.argv[1:]
with SessionLocal() as db:
    department_id = db.scalar(select(Department.id).where(Department.external_id == external_id))
if department_id is None:
    raise SystemExit("Department not found. Check the directory and external ID.")
for email, role_code, scope in (
    (reviewer, "system_admin", None),
    (officer, "officer", department_id),
):
    with SessionLocal.begin() as db:
        actor_id = db.scalar(select(User.id).where(User.email == email))
        role_id = db.scalar(select(Role.id).where(Role.code == role_code))
        if actor_id is None or role_id is None:
            raise SystemExit(f"Account or role missing for {email}")
        set_role_assignment(db, actor_id, role_id, scope, granted=True)
PY
```

1. As the citizen, save a draft, answer any clarification questions, preview the complaint and submit it. Keep the tracking reference.
2. As the reviewer, open **Staff workspace → Unassigned cases**. Read the complaint and select a category. The category master determines the department.
3. As the officer, open **Staff workspace → Department queue**. The queue shows the reference, status, category and department. The queue omits complaint text, location and citizen identity.
4. As the citizen, open **Track complaints**. The original reference shows the routed status and its history.

The current workflow assigns the case to a department queue. Individual officer assignment and resolution actions are outside this iteration.
