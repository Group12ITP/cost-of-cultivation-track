from collections import defaultdict
from datetime import date
from sqlalchemy import select, update
from .database import *
from .workbook.ingest import measure, clean
from .workbook.timelines import crop_identity
from . import relations
from .briefing import build

SEASON_NAMES = {"Yala": "2026 Yala", "Maha": "2025/26 Maha"}


def lookup(c, t, name):
    if not name:
        return None
    key = c.scalar(select(t.c.id).where(t.c.name == name))
    if not key:
        key = uid()
        c.execute(t.insert().values(id=key, name=name))
    return key


def season_name(name):
    return SEASON_NAMES.get(name, name)


def canonical(c, dim, value):
    return c.scalar(
        select(aliases.c.canonical).where(
            aliases.c.dimension == dim, aliases.c.original == clean(value).casefold()
        )
    ) or clean(value)


def programme_values(c, d):
    loc = "regions" if d.get("area_type") == "region" else "districts"
    labels = {
        "crops": d["crop"],
        "categories": d.get("category"),
        "irrigation_modes": d.get("irrigation"),
        "units": d.get("unit"),
        loc: d["district"],
    }
    result = {
        k + "_id": lookup(c, t, canonical(c, k, labels[k])) if labels.get(k) else None
        for k, t in dimensions.items()
    }
    return dict(
        **result,
        questionnaires=d.get("questionnaires"),
        officer=d.get("officer") or None,
    )


def create_programme(c, d, season_id, key=None, batch=None):
    pid = uid()
    c.execute(
        programmes.insert().values(
            id=pid,
            season_id=season_id,
            external_key=key,
            batch=batch,
            raw=d if batch else None,
            **programme_values(c, d),
        )
    )
    for s in c.scalars(select(stages.c.name)):
        c.execute(
            activities.insert().values(
                programme=pid,
                stage=lookup(c, stages, s),
                status=d.get("statuses", {}).get(s, "Unreported"),
            )
        )
    return pid


def approve(c, bid, actor):
    b = (
        c.execute(
            select(batches.c.preview, batches.c.state)
            .where(batches.c.id == bid)
            .with_for_update()
        )
        .mappings()
        .one_or_none()
    )
    if not b:
        raise ValueError("Unknown import batch.")
    if b.state == "approved":
        return
    if (
        c.execute(
            batches.update()
            .where(batches.c.id == bid, batches.c.state == "preview")
            .values(state="approved", approved=now(), approver=actor)
        ).rowcount
        != 1
    ):
        raise ValueError("Import approval changed. Refresh the preview.")
    data = b.preview
    warnings = list(data["issues"])
    by_identity = defaultdict(list)

    def reconcile(t, key, raw, d):
        old = (
            c.execute(select(t).where(t.c.external_key == key)).mappings().one_or_none()
        )
        if old and old[raw] != d:
            warnings.append(
                dict(
                    sheet=d["sheet"],
                    source=str(d["row"]),
                    original=d,
                    normalized=old[raw],
                    message="Source changed at an existing mapping.",
                    resolution="Verify the identity and apply reviewed changes in the register.",
                )
            )
        return old

    for d in data["programmes"]:
        sid = lookup(c, seasons, season_name(d["season"]))
        key = f"{d['sheet']}:{d['row']}"
        old = reconcile(programmes, key, "raw", d)
        pid = old.id if old else create_programme(c, d, sid, key, bid)
        if not old or old.raw == d:
            by_identity[
                (
                    sid,
                    d["crop"].casefold(),
                    d["district"].casefold(),
                    d["irrigation"].casefold(),
                )
            ].append(pid)
    for d in data["segments"]:
        if not d.get("stage") or not d.get("start") or not d.get("end"):
            continue
        sid = lookup(c, seasons, season_name(d["season"]))
        key = f"{d['sheet']}:{d['source']}:{d.get('stage')}"
        old = (
            c.execute(select(segments).where(segments.c.external_key == key))
            .mappings()
            .first()
        )
        if old:
            baseline = old.fields.get("baseline", {})
            if baseline.get("crop") and d.get("source_crop") and not baseline.get("source_crop"):
                baseline = {**baseline, **crop_identity(baseline["crop"],baseline.get("irrigation"))}
            if baseline != d:
                warnings.append(
                    dict(
                        sheet=d["sheet"],
                        source=d["source"],
                        original=d,
                        normalized=old.fields.get("baseline"),
                        message="Timeline source changed.",
                        resolution="Review the planned or actual dates.",
                    )
                )
            continue
        mode = clean(d.get("irrigation")).strip("()").casefold()
        mode = {
            "irr": "irrigated",
            "ir": "irrigated",
            "irri": "irrigated",
            "rf": "rainfed",
        }.get(mode, mode)
        matches = by_identity[
            (
                sid,
                clean(d.get("crop")).casefold(),
                clean(d.get("district")).casefold(),
                mode,
            )
        ]
        c.execute(
            segments.insert().values(
                batch=bid,
                external_key=key,
                season_id=sid,
                programme=matches[0] if len(matches) == 1 else None,
                stage_id=lookup(c, stages, d.get("stage")),
                fields=dict(d, baseline=d),
            )
        )
    for d in data["entries"]:
        key = f"{d['kind']}:{d['sheet']}:{d['row']}"
        if reconcile(entries, key, "raw", d):
            continue
        entry_id = uid()
        c.execute(
            entries.insert().values(
                id=entry_id,
                season_id=(
                    None
                    if d["season"] == "Shared"
                    else lookup(c, seasons, season_name(d["season"]))
                ),
                batch=bid,
                external_key=key,
                kind=d["kind"],
                label=d["label"][:240],
                raw=d,
                fields=d["fields"],
            )
        )
        relations.project(c, entry_id, d["kind"], d["fields"])
    if warnings:
        c.execute(issues.insert(), [dict(x, batch=bid, state="Open") for x in warnings])
    log(c, actor, "approve", "import", bid, after=data["metrics"])


def snapshot(c, sid):
    labels = {
        k: dict(c.execute(select(t.c.id, t.c.name)).all())
        for k, t in dimensions.items()
    }
    stage_map = dict(c.execute(select(stages.c.id, stages.c.name)).all())
    allstates = defaultdict(dict)
    for p, s, status in c.execute(
        select(activities.c.programme, activities.c.stage, activities.c.status)
        .join(programmes, programmes.c.id == activities.c.programme)
        .where(programmes.c.season_id == sid)
    ):
        allstates[p][stage_map[s]] = status
    rows = []
    for d in c.execute(
        select(programmes).where(
            programmes.c.season_id == sid, programmes.c.archived == 0
        )
    ).mappings():
        raw = d.raw or {}
        rows.append(
            dict(
                id=d.id,
                version=d.version,
                crop=labels["crops"].get(d.crops_id),
                category=labels["categories"].get(d.categories_id),
                district=labels["districts"].get(d.districts_id)
                or labels["regions"].get(d.regions_id),
                area_type="region" if d.regions_id else "district",
                unit=labels["units"].get(d.units_id),
                irrigation=labels["irrigation_modes"].get(d.irrigation_modes_id),
                officer=d.officer,
                questionnaires=d.questionnaires,
                statuses=allstates[d.id],
                source=d.external_key,
                original=raw.get("raw"),
            )
        )
    seg = [
        dict(d.fields, id=d.id, version=d.version, programme=d.programme)
        for d in c.execute(
            select(segments).where(segments.c.season_id == sid)
        ).mappings()
    ]
    directory = [
        dict(
            id=d.id,
            version=d.version,
            label=d.label,
            kind=d.kind,
            fields=d.fields,
            issues=(d.raw or {}).get("issues", []),
            source=d.external_key,
        )
        for d in c.execute(
            select(entries).where(
                (entries.c.season_id == sid) | (entries.c.season_id == None),
                entries.c.archived == 0,
            )
        ).mappings()
    ]
    fresh = c.scalar(
        select(batches.c.approved)
        .where(batches.c.state == "approved")
        .order_by(batches.c.approved.desc())
        .limit(1)
    )
    calendar = [
        {"date": str(day), "label": name}
        for day, name in c.execute(
            select(relations.holidays.c.day, relations.holidays.c.label).where(
                relations.holidays.c.season == sid
            )
        )
    ]
    feed = [
        dict(r)
        for r in c.execute(
            select(
                audit.c.at,
                audit.c.action,
                audit.c.record,
                audit.c.entity,
                users.c.username,
            )
            .join(users)
            .where(audit.c.record.in_([x["id"] for x in rows + directory]))
            .order_by(audit.c.at.desc())
            .limit(12)
        ).mappings()
    ]
    links=[dict(r) for r in c.execute(select(dependencies.c.predecessor,dependencies.c.successor).join(segments,segments.c.id==dependencies.c.predecessor).where(segments.c.season_id==sid)).mappings()]
    return dict(
        dependency_links=links,
        briefing=build(rows, seg, directory),
        feed=feed,
        holidays=calendar,
        programmes=rows,
        segments=seg,
        entries=directory,
        metrics=measure(rows),
        stages=list(stage_map.values()),
        statuses=STATUSES,
        freshness=fresh,
    )


def reschedule(c, key, body, actor):
    return schedule_batch(c, [{**body,"id":key}], actor)[0]


def schedule_batch(c, changes, actor):
    """Validate the final schedule and write every edit in the caller's transaction."""
    indexed = {v["id"]: v for v in changes}
    if not indexed or len(indexed) != len(changes):
        raise ValueError("Select distinct planned ranges.")
    links = c.execute(select(dependencies.c.predecessor, dependencies.c.successor).where(
        (dependencies.c.predecessor.in_(indexed)) | (dependencies.c.successor.in_(indexed)))).all()
    ids = set(indexed).union(*(set(edge) for edge in links))
    stored = {r.id:r for r in c.execute(select(segments).where(segments.c.id.in_(ids)).order_by(segments.c.id).with_for_update()).mappings()}
    if len(stored) != len(ids): raise ValueError("A selected segment is unavailable.")
    proposed={k:dict(r.fields) for k,r in stored.items()}
    for key,change in indexed.items():
        old=stored[key]
        if old.fields["kind"]!="planned": raise ValueError("Only planned ranges can be rescheduled.")
        if old.version!=change["version"]: raise ValueError("A newer version exists. Refresh and review the latest dates.")
        start,end=date.fromisoformat(change["start"]),date.fromisoformat(change["end"])
        if end<start or (old.fields.get("milestone") and start!=end):raise ValueError("Check the proposed duration. Milestones occupy one day.")
        proposed[key].update(start=start.isoformat(),end=end.isoformat())
    for pred,succ in links:
        if proposed[pred]["end"]>=proposed[succ]["start"]: raise ValueError("A successor must start after its predecessor finishes.")
    result=[]
    for key,change in indexed.items():
        r=stored[key];v=r.version+1
        if c.execute(segments.update().where(segments.c.id==key,segments.c.version==r.version).values(fields=proposed[key],version=v)).rowcount!=1:
            raise ValueError("Schedule changed concurrently. Refresh and review the latest dates.")
        log(c,actor,"reschedule","segment",key,r.fields,proposed[key],change["reason"])
        result.append(dict(proposed[key],id=key,version=v))
    return result
