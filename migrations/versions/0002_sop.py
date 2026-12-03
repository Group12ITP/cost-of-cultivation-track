"""Add season-scoped COC and Crop Cut workspaces."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.mysql import LONGBLOB

revision = "0002_sop"
down_revision = "0001_workspace"
branch_labels = None
depends_on = None


def create(name, *fields):
    inspector = sa.inspect(op.get_bind())
    if inspector.has_table(name):
        required = {"id", *(field.name for field in fields if isinstance(field, sa.Column))}
        if not required <= {field["name"] for field in inspector.get_columns(name)}:
            raise RuntimeError("An existing SOP table does not match its expected schema.")
        return
    op.create_table(
        name, sa.Column("id", sa.String(36), primary_key=True), *fields,
        mysql_engine="InnoDB", mysql_charset="utf8mb4", mysql_collate="utf8mb4_0900_bin",
    )


def ref(name, target, nullable=False):
    return sa.Column(name, sa.String(36), sa.ForeignKey(target+".id"), index=True, nullable=nullable)


def text(name, nullable=False):
    return sa.Column(name, sa.String(240), nullable=nullable)


def grant_default_reviewers(bind, undo=False):
    roles = sa.table("roles", sa.column("id", sa.String(36)), sa.column("name", sa.String(240)),
                     sa.column("permissions", sa.JSON()))
    usual = {"programme", "workflow", "schedule", "register", "export"}
    for row in bind.execute(sa.select(roles).where(
        roles.c.name.in_(("System Administrator", "Supervisor"))
    )):
        original = list(row.permissions)
        if undo:
            permissions = [value for value in original if value != "sop_approve"]
        elif (row.name == "System Administrator" or set(original) == usual) and "sop_approve" not in original:
            permissions = original + ["sop_approve"]
        else:
            continue
        if permissions != original:
            bind.execute(roles.update().where(roles.c.id == row.id).values(permissions=permissions))


def upgrade():
    grant_default_reviewers(op.get_bind())
    create(
        "sop_cases", ref("season_id","seasons"), ref("programme_id","programmes",True),
        ref("owner","users"), text("track"), text("title"), text("crop",True), text("district",True), text("created"),
    )
    create(
        "sop_assignments", ref("case_id","sop_cases"), text("step"),
        ref("responsible","users",True), ref("reviewer","users",True), text("due",True),
        sa.UniqueConstraint("case_id","step"),
    )
    create(
        "sop_revisions", ref("case_id","sop_cases"), text("step"),
        sa.Column("version",sa.Integer(),nullable=False), sa.Column("edit",sa.Integer(),nullable=False),
        text("state"), ref("editor","users"), text("updated"), sa.Column("fields",sa.JSON(),nullable=False),
        sa.UniqueConstraint("case_id","step","version"),
    )
    create(
        "sop_events", ref("case_id","sop_cases"), ref("revision_id","sop_revisions",True),
        ref("actor","users"), text("step",True), text("action"), text("at"),
        sa.Column("comment",sa.Text()), sa.Column("details",sa.JSON()),
    )
    create(
        "sop_evidence", ref("revision_id","sop_revisions"), ref("actor","users"),
        text("filename"), text("mime"), text("uploaded"),
        sa.Column("content",sa.LargeBinary().with_variant(LONGBLOB(),"mysql"),nullable=False),
    )


def downgrade():
    grant_default_reviewers(op.get_bind(), undo=True)
    for name in ("sop_evidence","sop_events","sop_revisions","sop_assignments","sop_cases"):
        op.drop_table(name)
