"""Repair derived timeline identities for the verified COC 2026 workbook.

Run the read-only preview first. --apply requires an existing administrator,
backs up nothing itself, and commits the repairs in a single transaction.
"""
import argparse
from collections import defaultdict
from hashlib import sha256
import json

from sqlalchemy import select, update
from fastapi.encoders import jsonable_encoder

from coc_connect import database as db
from coc_connect.workbook.ingest import LocalExcelAdapter, clean
from coc_connect.workbook.timelines import crop_identity

SOURCE_HASH = "ec4c21006c1326fa93e67dc30e6eea9e4178455d61420247bf8461bdc3b79757"
REASON = "Recover crop and irrigation identities printed together on the approved workbook timeline."


def key(season, crop, district, irrigation):
    return (season, *(clean(part).casefold() for part in (crop, district, irrigation)))


def repair_timeline_identity(c, actor=None, *, dry_run=True,include_registers=False):
    """Caller owns the transaction. Reads only when dry_run is true."""
    result = dict(matched_batch=False, eligible_links=0, derived_fields=0, new_issues=0,
                  unchanged=0, held_for_review=0, dry_run=dry_run)
    batch_query = select(db.batches.c.id, db.batches.c.snapshot, db.batches.c.preview).where(
        db.batches.c.hash == SOURCE_HASH, db.batches.c.state == "approved")
    if not dry_run:
        admin_role = c.scalar(select(db.roles.c.name).select_from(db.users.join(db.roles))
                              .where(db.users.c.id==actor))
        if admin_role != "System Administrator":
            raise ValueError("Applying this correction requires an existing System Administrator.")
        batch_query = batch_query.with_for_update()
    batch = c.execute(batch_query).first()
    if not batch:
        return result
    if sha256(batch.snapshot).hexdigest() != SOURCE_HASH:
        raise ValueError("Stored workbook bytes do not match the approved import digest.")
    result["matched_batch"] = True
    corrected = LocalExcelAdapter().preview(batch.snapshot)
    by_key = {f"{d['sheet']}:{d['source']}:{d['stage']}": d for d in corrected["segments"]
              if d.get("source_crop") and d["start"] and d["end"] and d["stage"]}
    # Require both the accepted source identity and the CURRENT identity. This
    # prevents a locally reclassified/archived programme from receiving new work.
    dimension_names = {k:dict(c.execute(select(t.c.id,t.c.name)).all()) for k,t in db.dimensions.items()}
    candidates = defaultdict(list)
    for p in c.execute(select(db.programmes).where(db.programmes.c.batch==batch.id,
                       db.programmes.c.archived==0)).mappings():
        raw = p.raw
        current = key(p.season_id, dimension_names["crops"].get(p.crops_id),
                      dimension_names["regions"].get(p.regions_id) or dimension_names["districts"].get(p.districts_id),
                      dimension_names["irrigation_modes"].get(p.irrigation_modes_id))
        if raw and current == key(p.season_id,raw["crop"],raw["district"],raw["irrigation"]):
            candidates[current].append(p.id)
    for seg in c.execute(select(db.segments).where(db.segments.c.batch==batch.id)).mappings():
        fixed = by_key.get(seg.external_key)
        if fixed is None:
            continue
        fields = seg.fields
        source_crop = fixed["source_crop"]
        desired = crop_identity(source_crop)
        old_crop = fields.get("crop")
        if (old_crop not in {source_crop, desired["crop"]} or
            fields.get("source_crop") not in {None, source_crop} or
            fields.get("irrigation") not in {None, "", desired["irrigation"]} or
            fields.get("district") != fixed["district"]):
            result["held_for_review"] += 1
            continue
        matches = candidates[key(seg.season_id, desired["crop"], fixed["district"], desired["irrigation"])]
        if seg.programme is not None and matches != [seg.programme]:
            result["held_for_review"] += 1
            continue
        new_link = matches[0] if len(matches)==1 else seg.programme
        fields_changed = any(fields.get(k) != v for k,v in desired.items())
        link_changed = seg.programme != new_link
        result["eligible_links"] += int(link_changed)
        result["derived_fields"] += int(fields_changed)
        if not fields_changed and not link_changed:
            result["unchanged"] += 1
            continue
        if not dry_run:
            updated = c.execute(update(db.segments).where(db.segments.c.id==seg.id,
                db.segments.c.version==seg.version).values(
                fields={**fields, **desired}, programme=new_link, version=seg.version+1))
            if updated.rowcount != 1:
                raise ValueError("A segment changed during repair. Retry the transaction.")
            before = {k: fields.get(k) for k in desired}
            db.log(c,actor,"repair_timeline_identity","segment",seg.id,
                   {**before,"programme":seg.programme,"version":seg.version},
                   {**desired,"programme":new_link,"version":seg.version+1},REASON)
    existing = set(c.execute(select(db.issues.c.sheet,db.issues.c.source,db.issues.c.message)
                             .where(db.issues.c.batch==batch.id)).tuples())
    for issue in corrected["issues"]:
        if "subtotal differs from detailed programme rows" not in issue["message"]:
            continue
        marker = (issue["sheet"],issue["source"],issue["message"])
        if marker in existing:
            continue
        result["new_issues"] += 1
        existing.add(marker)
        if not dry_run:
            identifier=db.uid()
            c.execute(db.issues.insert().values(**issue,id=identifier,batch=batch.id,state="Open"))
            db.log(c,actor,"identify_subtotal_discrepancy","issue",identifier,after=issue,
                   reason="Compare the approved workbook's category subtotal with its detail records.")
    if include_registers:
        result.update(repair_directory_records(c,batch,corrected["entries"],actor,dry_run))
        result["superseded_trip"] = retire_superseded_trip(c, batch.id, actor, dry_run)
        preview = jsonable_encoder(corrected)
        result["preview_updated"] = batch.preview != preview
        if result["preview_updated"] and not dry_run:
            c.execute(db.batches.update().where(db.batches.c.id == batch.id).values(preview=preview))
            def totals(summary):
                return {group: len(summary.get(group, [])) for group in ("programmes", "segments", "entries", "formulas")}
            db.log(c, actor, "refresh_workbook_mapping", "import", batch.id,
                   totals(batch.preview), totals(preview),
                   "Refresh the derived preview from the unchanged approved workbook.")
    return result


def retire_superseded_trip(c, batch, actor, dry_run):
    """Retire the historical partial row only when the full workbook block is present."""
    from coc_connect import relations

    first_key, legacy_key = "trip:Field Program:131", "trip:Field Program:132"
    rows = {
        row.external_key: row for row in c.execute(
            select(db.entries).where(
                db.entries.c.batch == batch, db.entries.c.external_key.in_((first_key, legacy_key))
            ).with_for_update()
        ).mappings()
    }
    old, complete = rows.get(legacy_key), rows.get(first_key)
    if not old or old.archived:
        return "absent or archived"
    if not complete:
        return "held for review"
    if (old.version != 1 or old.archived or complete.archived or not old.raw or not complete.raw
            or old.fields != old.raw.get("fields") or old.label != old.raw.get("label")
            or old.season_id != complete.season_id or old.kind != "trip" or complete.kind != "trip"
            or old.fields.get("trip_number") != 29 or complete.raw["fields"].get("trip_number") != 29
            or old.fields.get("source_rows") != [132, 133]
            or complete.raw["fields"].get("source_rows") != [131, 132, 133]
            or complete.raw["fields"].get("number_cell") != "A132"):
        return "held for review"
    references = (relations.samples, relations.submissions, relations.attendance, relations.bookings)
    if any(c.scalar(select(table.c.id).where(table.c.trip == old.id).limit(1)) for table in references):
        return "held for review"
    if dry_run:
        return "eligible"
    applied = c.execute(db.entries.update().where(
        db.entries.c.id == old.id, db.entries.c.version == old.version, db.entries.c.archived == 0
    ).values(archived=1, version=old.version + 1))
    if applied.rowcount != 1:
        raise ValueError("The superseded trip changed during reconciliation.")
    db.log(c, actor, "archive_superseded_trip", "trip", old.id,
           {"source": legacy_key}, {"replacement": complete.id, "source": first_key},
           "Field Program A132 supplies the trip number for the complete block beginning on row 131.")
    return "archived"


def repair_directory_records(c, batch, corrected, actor, dry_run):
    """Rebuild proven workbook-derived fields on untouched source entries."""
    from coc_connect import relations
    from collections import Counter
    previous = {r.external_key:r for r in c.execute(
        select(db.entries).where(db.entries.c.batch==batch.id)).mappings()}
    other = set(c.scalars(select(db.entries.c.external_key).where(db.entries.c.batch!=batch.id)))
    season_ids = {r.name:r.id for r in c.execute(select(db.seasons)).mappings()}
    names = {"Maha":"2025/26 Maha","Yala":"2026 Yala"}
    counts = Counter()
    existing_issues = set(c.execute(select(db.issues.c.sheet,db.issues.c.source,db.issues.c.message)
        .where(db.issues.c.batch==batch.id)).tuples())
    for item in corrected:
        item = jsonable_encoder(item)
        key = f"{item['kind']}:{item['sheet']}:{item['row']}"
        row = previous.get(key)
        if row and row.raw == item:
            continue
        if key in other or (row and (row.archived or not row.raw or
                row.fields != row.raw.get("fields") or row.label != row.raw.get("label","")[:240] or row.version!=1)):
            counts["directory_held"]+=1
            continue
        counts["directory_updated" if row else "directory_restored"]+=1
        if not dry_run:
            identifier = row.id if row else db.uid()
            values = dict(raw=item,fields=item["fields"],label=item["label"][:240])
            if row:
                result = c.execute(db.entries.update().where(db.entries.c.id==identifier,
                    db.entries.c.version==row.version).values(**values,version=row.version+1))
                if result.rowcount!=1:raise ValueError("A register record changed during the repair.")
            else:
                c.execute(db.entries.insert().values(id=identifier,batch=batch.id,external_key=key,
                    kind=item["kind"],season_id=season_ids.get(names.get(item["season"],item["season"])),**values))
            relations.project(c,identifier,item["kind"],item["fields"])
            db.log(c,actor,"repair_workbook_register",item["kind"],identifier,
                   row.raw if row else None,item,"Verify the register row against the immutable approved workbook.")
        for message in item.get("issues",[]):
            marker=(item["sheet"],str(item["row"]),message)
            if marker in existing_issues:continue
            existing_issues.add(marker)
            counts["directory_issues"]+=1
            if not dry_run:
                c.execute(db.issues.insert().values(batch=batch.id,sheet=marker[0],source=marker[1],message=message,
                    original=item["label"],normalized=None,resolution="Check the cited worksheet row.",state="Open"))
    return dict(counts)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply",action="store_true")
    parser.add_argument("--as-user",help="Administrator username for an applied repair")
    args=parser.parse_args()
    if args.apply and not args.as_user:
        parser.error("--apply requires --as-user")
    engine=db.connect()
    with engine.begin() as c:
        actor=c.scalar(select(db.users.c.id).where(db.users.c.username==args.as_user)) if args.as_user else None
        result=repair_timeline_identity(c,actor,dry_run=not args.apply,include_registers=True)
        print(json.dumps(result,indent=2))


if __name__=="__main__":
    main()
