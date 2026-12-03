"""Relational storage for the MySQL workspace and isolated test databases."""

import os
from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy.dialects.mysql import LONGBLOB
from sqlalchemy.engine import URL, make_url
from sqlalchemy import (
    MetaData,
    Table,
    Column,
    String,
    Text,
    Integer,
    JSON,
    ForeignKey,
    LargeBinary,
    UniqueConstraint,
    CheckConstraint,
    create_engine,
    event,
    select,
)


from . import config  # Load the repository .env before constructing a connection.


def uid():
    return str(uuid4())


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


meta = MetaData()
MYSQL_TABLE = {
    "mysql_engine": "InnoDB",
    "mysql_charset": "utf8mb4",
    "mysql_collate": "utf8mb4_0900_bin",
}
snapshot_blob = LargeBinary().with_variant(LONGBLOB(), "mysql")


def table(name, *columns):
    return Table(
        name, meta, Column("id", String(36), primary_key=True, default=uid), *columns, **MYSQL_TABLE
    )


def word(name, nullable=False, **kw):
    return Column(name, String(240), nullable=nullable, **kw)


def fk(name, target, nullable=False):
    return Column(
        name, String(36), ForeignKey(target + ".id"), nullable=nullable, index=True
    )


def number(name, default=0):
    return Column(name, Integer, nullable=False, default=default)


roles = table(
    "roles", word("name", unique=True), Column("permissions", JSON, nullable=False)
)
users = table(
    "users", word("username", unique=True), word("password_hash"), fk("role", "roles")
)
sessions = table(
    "sessions", fk("user_id", "users"), word("digest", unique=True), word("expires")
)
seasons = table("seasons", word("name", unique=True))
batches = table(
    "import_batches",
    word("hash", unique=True),
    word("filename"),
    word("state"),
    word("created"),
    word("approved", True),
    fk("creator", "users"),
    fk("approver", "users", True),
    Column("snapshot", snapshot_blob, nullable=False),
    Column("preview", JSON, nullable=False),
)
stages = table("workflow_stages", word("name", unique=True))
dimensions = {
    k: table(k, word("name", unique=True))
    for k in (
        "categories",
        "crops",
        "districts",
        "regions",
        "irrigation_modes",
        "units",
    )
}
aliases = table(
    "approved_aliases",
    word("dimension"),
    word("original"),
    word("canonical"),
    UniqueConstraint("dimension", "original"),
)
programmes = table(
    "programmes",
    fk("season_id", "seasons"),
    *(fk(k + "_id", k, True) for k in dimensions),
    Column("questionnaires", Integer),
    CheckConstraint("questionnaires >= 0"),
    word("officer", True),
    word("external_key", True, unique=True),
    fk("batch", "import_batches", True),
    Column("raw", JSON),
    number("version", 1),
    number("archived")
)
activities = table(
    "activities",
    fk("programme", "programmes"),
    fk("stage", "workflow_stages"),
    word("status"),
    UniqueConstraint("programme", "stage"),
)
segments = table(
    "timeline_segments",
    fk("season_id", "seasons"),
    fk("programme", "programmes", True),
    fk("stage_id", "workflow_stages", True),
    word("external_key", True, unique=True),
    fk("batch", "import_batches", True),
    Column("fields", JSON),
    number("version", 1),
)
dependencies = table(
    "activity_dependencies",
    fk("predecessor", "timeline_segments"),
    fk("successor", "timeline_segments"),
    UniqueConstraint("predecessor", "successor"),
    CheckConstraint("predecessor <> successor"),
)
entries = table(
    "field_register",
    fk("season_id", "seasons", True),
    word("kind"),
    word("label"),
    word("external_key", True, unique=True),
    fk("batch", "import_batches", True),
    Column("fields", JSON),
    Column("raw", JSON),
    number("version", 1),
    number("archived"),
)
issues = table(
    "data_quality_issues",
    fk("batch", "import_batches"),
    word("sheet"),
    word("source"),
    Column("original", JSON),
    Column("normalized", JSON),
    Column("message", Text),
    Column("resolution", Text),
    word("state"),
)
audit = table(
    "audit_log",
    fk("actor", "users"),
    word("at"),
    word("action"),
    word("entity"),
    word("record"),
    Column("before", JSON),
    Column("after", JSON),
    Column("reason", Text),
)
STAGES = [
    "Field Programme",
    "Collecting",
    "Checking",
    "Interim Submission",
    "Pending Tabulation",
    "Tabulation",
    "Return After Tabulation",
    "Pending for Analysing",
    "Correction",
    "Analysis",
    "Final Sheet Checking",
    "Finalizing",
    "Report Writing",
    "Web Publishing",
]
STATUSES = [
    "Unreported",
    "Not Completed",
    "Not Started",
    "Scheduled",
    "In Progress",
    "Completed",
    "Awaiting Review",
    "Returned for Correction",
    "Blocked",
    "Cancelled",
    "Not Applicable",
]
PERMS = ["programme", "workflow", "schedule", "register", "import", "admin", "export", "sop_approve"]
ROLE_MAP = {
    "System Administrator": PERMS,
    "Programme Coordinator": ["programme", "workflow", "schedule", "register", "import", "export"],
    "Supervisor": ["programme", "workflow", "schedule", "register", "export", "sop_approve"],
    "Field Officer": ["register"],
    "Tabulation Officer": ["workflow"],
    "Analyst": ["workflow", "export"],
    "Management Viewer": ["export"],
}


def connect(url=None):
    if url is None:
        url = os.getenv("DATABASE_URL") or URL.create(
            "mysql+pymysql",
            username=os.getenv("MYSQL_USER", "coc"),
            password=os.getenv("MYSQL_PASSWORD"),
            host=os.getenv("MYSQL_HOST", "127.0.0.1"),
            port=int(os.getenv("MYSQL_PORT", "3306")),
            database=os.getenv("MYSQL_DATABASE", "coc"),
            query={"charset": "utf8mb4"},
        )
    target = make_url(url)
    if target.drivername == "mysql":
        target = target.set(drivername="mysql+pymysql")
    options = {"pool_pre_ping": True}
    if target.get_backend_name() == "sqlite":
        options["connect_args"] = {"check_same_thread": False}
    if target.drivername == "mysql+pymysql":
        options["pool_recycle"] = 1800
        options["connect_args"] = {"binary_prefix": True}
    engine = create_engine(target, **options)
    if engine.dialect.name == "sqlite":

        @event.listens_for(engine, "connect")
        def configure(db, _):
            db.execute("PRAGMA foreign_keys=ON")
            db.execute("PRAGMA busy_timeout=15000")

    return engine


def migrate(engine):
    meta.create_all(engine)
    with engine.begin() as c:
        for t, rows in [
            (roles, [dict(name=k, permissions=v) for k, v in ROLE_MAP.items()]),
            (seasons, [{"name": "2026 Yala"}, {"name": "2025/26 Maha"}]),
            (stages, [{"name": v} for v in STAGES]),
        ]:
            existing = set(c.scalars(select(t.c.name)))
            for row in rows:
                if row["name"] not in existing:
                    c.execute(t.insert().values(**row))


def log(c, user, action, entity, record, before=None, after=None, reason=None):
    c.execute(
        audit.insert().values(
            actor=user,
            at=now(),
            action=action,
            entity=entity,
            record=record,
            before=before,
            after=after,
            reason=reason,
        )
    )
