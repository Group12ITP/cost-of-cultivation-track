"""Versioned office workflow records and protected evidence."""

from sqlalchemy import Column, JSON, Text, UniqueConstraint
from . import database as db

cases = db.table(
    "sop_cases", db.fk("season_id", "seasons"), db.fk("programme_id", "programmes", True),
    db.fk("owner", "users"), db.word("track"), db.word("title"), db.word("crop", True),
    db.word("district", True), db.word("created"),
)
assignments = db.table(
    "sop_assignments", db.fk("case_id", "sop_cases"), db.word("step"),
    db.fk("responsible", "users", True), db.fk("reviewer", "users", True), db.word("due", True),
    UniqueConstraint("case_id", "step"),
)
revisions = db.table(
    "sop_revisions", db.fk("case_id", "sop_cases"), db.word("step"),
    db.number("version", 1), db.number("edit", 1), db.word("state"),
    db.fk("editor", "users"), db.word("updated"), Column("fields", JSON, nullable=False),
    UniqueConstraint("case_id", "step", "version"),
)
events = db.table(
    "sop_events", db.fk("case_id", "sop_cases"), db.fk("revision_id", "sop_revisions", True),
    db.fk("actor", "users"), db.word("step", True), db.word("action"), db.word("at"),
    Column("comment", Text), Column("details", JSON),
)
evidence = db.table(
    "sop_evidence", db.fk("revision_id", "sop_revisions"), db.fk("actor", "users"),
    db.word("filename"), db.word("mime"), db.word("uploaded"),
    Column("content", db.snapshot_blob, nullable=False),
)
SOP_TABLES = (cases, assignments, revisions, events, evidence)
