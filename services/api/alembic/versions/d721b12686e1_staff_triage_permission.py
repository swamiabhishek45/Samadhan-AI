"""Grant existing system administrators permission to triage unassigned cases."""

import sqlalchemy as sa

from alembic import op

revision = "d721b12686e1"
down_revision = "e91a62f347bc"
branch_labels = None
depends_on = None

PERMISSION_ID = "00000000-0000-4000-9000-000000000008"


def upgrade():
    conn = op.get_bind()
    conn.execute(
        sa.text(
            "INSERT INTO permissions (id, code, description) "
            "VALUES (:id, 'grievance.triage', 'Review and route unassigned grievances')"
        ),
        {"id": PERMISSION_ID},
    )
    conn.execute(
        sa.text(
            "INSERT INTO role_permissions (role_id, permission_id) "
            "SELECT id, :id FROM roles WHERE code = 'system_admin'"
        ),
        {"id": PERMISSION_ID},
    )


def downgrade():
    conn = op.get_bind()
    conn.execute(
        sa.text("DELETE FROM role_permissions WHERE permission_id = :id"), {"id": PERMISSION_ID}
    )
    conn.execute(sa.text("DELETE FROM permissions WHERE id = :id"), {"id": PERMISSION_ID})
