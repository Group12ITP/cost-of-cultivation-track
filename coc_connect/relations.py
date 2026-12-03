"""Relational detail projections for approved operational register rows.

Each imported officer mention retains a separate identifier until an official
confirms identity. Updating a register replaces its child facts atomically.
"""

import hashlib
from datetime import date
from sqlalchemy import (
    Column,
    Integer,
    String,
    Text,
    JSON,
    Date,
    UniqueConstraint,
    select,
)
from . import database as d

officers = d.table(
    "officers",
    d.word("display_name"),
    d.word("identity_key", unique=True),
    d.word("designation", True),
    d.word("unit", True),
)
officer_aliases = d.table(
    "officer_aliases",
    d.fk("officer", "officers"),
    d.word("source_label"),
    d.fk("approved_by", "users"),
    UniqueConstraint("officer", "source_label"),
)
vehicles = d.table("vehicles", d.word("registration", unique=True))
areas = d.table(
    "instructor_areas",
    d.word("name"),
    d.word("location"),
    UniqueConstraint("name", "location"),
)
trip_dates = d.table(
    "survey_dates",
    d.fk("trip", "field_register"),
    d.word("kind"),
    Column("survey_date", Date, nullable=False),
    UniqueConstraint("trip", "kind", "survey_date"),
)
trip_crops = d.table(
    "trip_crop_assignments", d.fk("trip", "field_register"), d.word("crop_description")
)
trip_locations = d.table(
    "trip_locations", d.fk("trip", "field_register"), d.word("location")
)
trip_officers = d.table(
    "trip_officer_assignments",
    d.fk("trip", "field_register"),
    d.fk("officer", "officers"),
    d.word("participation"),
    d.number("leader"),
)
trip_vehicles = d.table(
    "trip_vehicle_assignments",
    d.fk("trip", "field_register"),
    d.fk("vehicle", "vehicles"),
)
samples = d.table(
    "sample_allocations",
    d.fk("entry", "field_register"),
    d.fk("area", "instructor_areas", True),
    d.fk("trip", "field_register", True),
    d.word("crop", True),
    Column("target", Integer),
    Column("verified_completed", Integer),
)
submissions = d.table(
    "questionnaire_submissions",
    d.fk("entry", "field_register"),
    d.fk("trip", "field_register", True),
    d.word("crop", True),
    Column("count", Integer),
    d.word("source_cell", True),
)
attendance = d.table(
    "attendance_records",
    d.fk("entry", "field_register"),
    d.fk("trip", "field_register", True),
    d.fk("officer", "officers"),
    Column("attended", Date),
    Column("duration_counts", JSON),
    Column("reported_days", Integer),
    Column("evidence", Text),
)
facilities = d.table(
    "accommodation_facilities",
    d.fk("entry", "field_register"),
    d.word("location", True),
    Column("recorded_rooms", Integer),
    Column("verified_rooms", Integer),
    Column("address", Text),
    Column("telephone", Text),
)
bookings = d.table(
    "accommodation_assignments",
    d.fk("entry", "field_register"),
    d.fk("trip", "field_register"),
    d.word("status"),
    Column("arrival", Date),
    Column("departure", Date),
    Column("rooms", Integer),
)
assignment = d.table(
    "programme_assignments",
    d.fk("programme", "programmes"),
    d.fk("officer", "officers"),
    UniqueConstraint("programme", "officer"),
)
attachments = d.table(
    "attachments",
    d.fk("programme", "programmes"),
    d.fk("actor", "users"),
    d.word("name"),
    d.word("mime"),
    d.word("uploaded"),
    Column("content", d.snapshot_blob),
)
holidays = d.table(
    "holidays",
    d.fk("season", "seasons"),
    Column("day", Date),
    d.word("label"),
    UniqueConstraint("season", "day"),
)


def get_id(c, t, fields, extras=None):
    terms = [t.c[k] == v for k, v in fields.items()]
    key = c.scalar(select(t.c.id).where(*terms))
    if key:
        return key
    key = d.uid()
    c.execute(t.insert().values(id=key, **fields, **(extras or {})))
    return key


def date_value(v):
    return date.fromisoformat(v) if v else None


def officer(c, record, name, fields=None):
    # Stable only inside this source record. Cross-record identity needs approval.
    identity = hashlib.sha256((record + "|" + name).encode()).hexdigest()
    return get_id(
        c,
        officers,
        {"identity_key": identity},
        {
            "display_name": name,
            "designation": (fields or {}).get("designation"),
            "unit": (fields or {}).get("unit"),
        },
    )


def validate(c, kind, f, season, old=None):
    valid_types = {"detail", "summary", "subtotal", "review"}
    if f.get("record_type", "detail") not in valid_types:
        raise ValueError("Unknown record type.")
    if old and f.get("record_type", "detail") != old.get("record_type", "detail"):
        raise ValueError("Preserve the source record type.")
    for key in (
        "target",
        "verified_completed",
        "recorded_rooms",
        "verified_availability",
        "questionnaire_target",
    ):
        value = f.get(key)
        if value is not None and (type(value) is not int or value < 0):
            raise ValueError("Enter a non-negative integer for " + key + ".")
    for key in (
        "planned_dates",
        "actual_dates",
        "attendance_dates",
        "planned_officers",
        "actual_officers",
        "vehicles",
        "locations",
        "crops",
        "planned_leaders",
        "actual_leaders",
    ):
        value = f.get(key, [])
        if not isinstance(value, list) or not all(
            isinstance(v, str) and 0 < len(v) <= 240 for v in value
        ):
            raise ValueError("Invalid list for " + key + ".")
        if key.endswith("_dates"):
            for v in value:
                date_value(v)
    if f.get("attendance_dates") and (
        not f.get("verification_note")
        or not f.get("officer")
        or f.get("record_type") != "detail"
    ):
        raise ValueError(
            "Verified attendance requires an officer, a detail record and an evidence reference."
        )
    if f.get("verified_availability") is not None and not date_value(
        f.get("availability_date")
    ):
        raise ValueError("Enter the room availability verification date.")
    linked = [f.get("trip_id")]
    for b in f.get("bookings", []):
        if (
            not isinstance(b, dict)
            or b.get("status") not in ("Requested", "Confirmed", "Cancelled")
            or type(b.get("rooms")) is not int
            or b["rooms"] <= 0
        ):
            raise ValueError("Booking requires a valid status and room count.")
        if (
            not b.get("start")
            or not b.get("end")
            or date_value(b["end"]) < date_value(b["start"])
        ):
            raise ValueError("Booking dates are invalid.")
        if not b.get("trip_id"):
            raise ValueError("Select a field trip for the booking.")
        linked.append(b["trip_id"])
    for k in filter(None, linked):
        if not c.scalar(
            select(d.entries.c.id).where(
                d.entries.c.id == k,
                d.entries.c.kind == "trip",
                d.entries.c.archived == 0,
                d.entries.c.season_id == season,
            )
        ):
            raise ValueError("Choose an active trip from this season.")
    for x in f.get("entries", []):
        if not isinstance(x, dict) or (
            x.get("count") is not None
            and (type(x["count"]) is not int or x["count"] < 0)
        ):
            raise ValueError("Questionnaire count must be a non-negative integer.")


def project(c, key, kind, f):
    def replace(t, column, rows):
        c.execute(t.delete().where(t.c[column] == key))
        if rows:
            c.execute(t.insert(), [{**r, column: key} for r in rows])

    if kind == "trip":
        replace(
            trip_dates,
            "trip",
            [
                {"kind": k, "survey_date": date_value(v)}
                for k in ("planned", "actual")
                for v in set(f.get(k + "_dates", []))
            ],
        )
        replace(
            trip_officers,
            "trip",
            [
                {
                    "officer": officer(c, key, v),
                    "participation": k,
                    "leader": int(v in f.get(k + "_leaders", [])),
                }
                for k in ("planned", "actual")
                for v in f.get(k + "_officers", [])
            ],
        )
        replace(
            trip_locations, "trip", [{"location": v} for v in f.get("locations", [])]
        )
        replace(
            trip_crops, "trip", [{"crop_description": v} for v in f.get("crops", [])]
        )
        replace(
            trip_vehicles,
            "trip",
            [
                {"vehicle": get_id(c, vehicles, {"registration": v})}
                for v in f.get("vehicles", [])
            ],
        )
    elif kind == "sample":
        area = (
            get_id(
                c,
                areas,
                dict(name=f["instructor_area"], location=f.get("location") or ""),
            )
            if f.get("instructor_area")
            else None
        )
        replace(
            samples,
            "entry",
            [
                dict(
                    area=area,
                    crop=f.get("crop"),
                    trip=f.get("trip_id"),
                    target=f.get("target"),
                    verified_completed=f.get("verified_completed"),
                )
            ],
        )
    elif kind == "questionnaire":
        replace(
            submissions,
            "entry",
            [
                dict(
                    trip=f.get("trip_id"),
                    crop=x.get("crop"),
                    count=x.get("count"),
                    source_cell=x.get("cell"),
                )
                for x in f.get("entries", [])
                if f.get("record_type") == "detail"
            ],
        )
    elif kind == "attendance" and f.get("officer"):
        person = officer(c, key, f["officer"], f)
        replace(
            attendance,
            "entry",
            [
                dict(
                    trip=f.get("trip_id"),
                    officer=person,
                    attended=date_value(day),
                    duration_counts=f.get("trip_counts"),
                    reported_days=f.get("reported_person_days"),
                    evidence=f.get("verification_note"),
                )
                for day in (f.get("attendance_dates") or [None])
            ],
        )
    elif kind == "accommodation":
        replace(
            facilities,
            "entry",
            [
                dict(
                    location=f.get("location"),
                    recorded_rooms=f.get("recorded_rooms"),
                    verified_rooms=f.get("verified_availability"),
                    address=f.get("address"),
                    telephone=str(f.get("telephone") or ""),
                )
            ],
        )
        replace(
            bookings,
            "entry",
            [
                dict(
                    trip=b["trip_id"],
                    status=b["status"],
                    arrival=date_value(b["start"]),
                    departure=date_value(b["end"]),
                    rooms=b["rooms"],
                )
                for b in f.get("bookings", [])
            ],
        )


connections = d.table(
    "data_source_connections",
    d.word("name", unique=True),
    d.word("adapter"),
    d.word("enabled"),
    d.Column("configuration", d.JSON),
)
jobs = d.table(
    "synchronization_jobs",
    d.fk("connection", "data_source_connections"),
    d.word("started"),
    d.word("finished", True),
    d.word("state"),
    d.number("attempt"),
    d.fk("batch", "import_batches", True),
    d.Column("error", d.Text),
)
