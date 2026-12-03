"""Apply verified calendar corrections from the approved COC 2026 workbook."""

import argparse
from collections import Counter, defaultdict
from hashlib import sha256
import json

from fastapi.encoders import jsonable_encoder
from sqlalchemy import select

from coc_connect import database as db
from .fidelity import SOURCE_HASH
from coc_connect.workbook.ingest import LocalExcelAdapter

HEADER_ISSUE = "Confirm conflicting timeline header or year"
DEFAULT_RESOLUTION = "Review the timeline in the original workbook."


def review_timeline(c, actor=None, *, dry_run=True):
    query = select(db.batches).where(
        db.batches.c.hash == SOURCE_HASH, db.batches.c.state == "approved"
    )
    if not dry_run:
        role = c.scalar(select(db.roles.c.name).select_from(db.users.join(db.roles)).where(db.users.c.id == actor))
        if role != "System Administrator":
            raise ValueError("An existing System Administrator is required.")
        query = query.with_for_update()
    batch = c.execute(query).mappings().one()
    if sha256(batch.snapshot).hexdigest() != SOURCE_HASH:
        raise ValueError("Approved source workbook does not match its recorded digest.")

    extracted = jsonable_encoder(LocalExcelAdapter().preview(batch.snapshot))
    timeline = extracted["segments"]
    verified = [row for row in timeline if row.get("date_evidence")]
    if len(verified) != 30:
        raise ValueError("The expected 30 source fragments could not be verified.")
    pending = [row for row in timeline if not all(row.get(k) for k in ("start", "end", "stage"))]
    counts = Counter(verified=len(verified), pending=len(pending), added=0,
                     resolved=0, evidence_updated=0, preview_updated=0)

    season = c.scalar(select(db.seasons.c.id).where(db.seasons.c.name == "2026 Yala"))
    if not season:
        raise ValueError("The approved Yala season is unavailable.")
    current = c.execute(select(db.segments).where(db.segments.c.season_id == season)).mappings().all()
    by_key = {row.external_key: row for row in current}
    active = set(c.scalars(select(db.programmes.c.id).where(
        db.programmes.c.season_id == season, db.programmes.c.archived == 0
    )))
    stages = dict(c.execute(select(db.stages.c.name, db.stages.c.id)).tuples().all())
    links = defaultdict(set)
    for row in current:
        fields = row.fields
        if (row.batch == batch.id and row.programme in active
                and fields.get("sheet") == "2026 Yala plan"):
            links[fields.get("row")].add(row.programme)

    for row in verified:
        source = f"{row['sheet']}:{row['source']}:{row['stage']}"
        already = by_key.get(source)
        if already:
            if already.batch != batch.id or not already.fields.get("baseline", {}).get("date_evidence"):
                raise ValueError("An existing range uses this source. Review " + source)
            continue
        programmes = links[row["row"]]
        if len(programmes) != 1:
            raise ValueError("The source row needs a unique active programme link. Review " + source)
        programme = next(iter(programmes))
        if any(record.programme == programme and record.fields.get("stage") == row["stage"]
               and record.fields.get("kind") == row["kind"]
               and record.fields["start"] <= row["start"] <= record.fields["end"] for record in current):
            raise ValueError("An existing range already covers the verified day. Review " + source)
        counts["added"] += 1
        if not dry_run:
            segment = db.uid()
            c.execute(db.segments.insert().values(
                id=segment, season_id=season, programme=programme,
                stage_id=stages[row["stage"]], batch=batch.id, external_key=source,
                fields={**row, "baseline": row},
            ))
            db.log(c, actor, "verify_workbook_date", "segment", segment,
                   after={"sheet": row["sheet"], "source": row["source"],
                          "start": row["start"], "end": row["end"], "stage": row["stage"]},
                   reason=row["date_evidence"])

    reviews = {
        (row["sheet"], row["source"], row["issue"]): {
            "resolution": row["review_basis"],
            "normalized": {"calendar_header": row["calendar_header"]} if row.get("calendar_header") else None,
        }
        for row in pending
    }
    confirmed = {(row["sheet"], row["source"], HEADER_ISSUE): row for row in verified}
    issues = select(db.issues).where(db.issues.c.batch == batch.id, db.issues.c.state == "Open")
    if not dry_run:
        issues = issues.with_for_update()
    for issue in c.execute(issues).mappings().all():
        key = (issue.sheet, issue.source, issue.message)
        if key in confirmed:
            row = confirmed[key]
            updates = {
                "state": "Reviewed",
                "normalized": {k: row[k] for k in ("start", "end", "stage")},
                "resolution": row["date_evidence"],
            }
            counts["resolved"] += 1
        elif key in reviews and issue.resolution == DEFAULT_RESOLUTION:
            updates = reviews[key]
            counts["evidence_updated"] += 1
        else:
            continue
        if not dry_run:
            c.execute(db.issues.update().where(db.issues.c.id == issue.id).values(**updates))

    preview = {**batch.preview, "segments": timeline, "issues": extracted["issues"]}
    if preview != batch.preview:
        counts["preview_updated"] = 1
        if not dry_run:
            c.execute(db.batches.update().where(db.batches.c.id == batch.id).values(preview=preview))
    if not dry_run and any(counts[k] for k in ("added", "resolved", "evidence_updated", "preview_updated")):
        db.log(c, actor, "reconcile_workbook_timeline", "import", batch.id, after=dict(counts),
               reason="Confirmed the shifted February heading and recorded evidence for unresolved timeline entries.")
    return dict(counts)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--as-user", help="Existing administrator for an applied review")
    args = parser.parse_args()
    if args.apply and not args.as_user:
        parser.error("--apply requires --as-user")
    engine = db.connect()
    with engine.begin() as c:
        actor = c.scalar(select(db.users.c.id).where(db.users.c.username == args.as_user)) if args.apply else None
        result = review_timeline(c, actor, dry_run=not args.apply)
    print(json.dumps(result))
