from collections import defaultdict
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo


def build(programmes, segments, entries, today=None):
    today = today or datetime.now(ZoneInfo("Asia/Colombo")).date()
    now = today.isoformat()
    soon = (today + timedelta(days=7)).isoformat()
    alerts = []
    pmap = {p["id"]: p for p in programmes}

    def add(kind, message, record, view):
        alerts.append(dict(kind=kind, message=message, record=record, view=view))

    for p in programmes:
        key = p["id"]
        label = p["crop"] + " · " + p["district"]
        st = p["statuses"]
        if st.get("Field Programme") == "Completed" and p["questionnaires"] is None:
            add(
                "Missing count",
                label + " has completed fieldwork and no questionnaire count.",
                key,
                "programme",
            )
        if not p.get("officer"):
            add(
                "Unassigned",
                label + " has no named programme officer.",
                key,
                "programme",
            )
        if st.get("Checking") == "Completed" and st.get("Tabulation") not in (
            "Completed",
            "In Progress",
        ):
            add(
                "Awaiting tabulation",
                label + " has completed checking and no recorded tabulation start.",
                key,
                "programme",
            )
        if st.get("Tabulation") == "Completed" and st.get("Analysis") == "Unreported":
            add(
                "Awaiting analysis",
                label + " has completed tabulation. Analysis is unreported.",
                key,
                "programme",
            )
    upcoming = []
    late = []
    work = defaultdict(set)
    booked = defaultdict(set)
    for s in segments:
        p = pmap.get(s.get("programme"))
        if not p or s["kind"] != "planned" or not s.get("end"):
            continue
        state = p["statuses"].get(s["stage"])
        if state in ("Completed", "Cancelled", "Not Applicable"):
            continue
        if now <= s["end"] <= soon:
            upcoming.append(s["id"])
        if s["end"] < now and state not in ("Unreported", None):
            late.append(s["id"])
            add(
                "Overdue",
                s["stage"]
                + " for "
                + p["crop"]
                + " was due "
                + s["end"]
                + "; recorded status is "
                + state
                + ".",
                p["id"],
                "programme",
            )
    trips = []
    verified = set()
    targets = []
    matched = []
    for e in entries:
        f = e["fields"]
        if e["kind"] == "trip":
            dates = f.get("planned_dates") or []
            if any(now <= dt <= soon for dt in dates):
                trips.append(e["id"])
            if dates and max(dates) < now and not f.get("actual_dates"):
                add(
                    "Missing actual dates",
                    e["label"] + " has past planned dates and no actual dates.",
                    e["id"],
                    "trip",
                )
            for name in f.get("planned_officers", []):
                work[name].add(e["id"])
                for day in dates:
                    booked[("Officer", str(name).strip().casefold(), day)].add(e["id"])
            for vehicle in f.get("vehicles", []):
                for day in f.get("actual_dates") or []:
                    booked[("Vehicle", str(vehicle).strip(), day)].add(e["id"])
        if (
            e["kind"] == "attendance"
            and f.get("record_type") == "detail"
            and f.get("verification_note")
            and f.get("officer")
        ):
            verified.update(
                (f["officer"], day) for day in f.get("attendance_dates", [])
            )
        if (
            e["kind"] == "sample"
            and f.get("record_type") == "detail"
            and f.get("target")
            and f["target"] > 0
        ):
            targets.append(f["target"])
            if f.get("verified_completed") is not None:
                matched.append((f["target"], f["verified_completed"]))
    for (kind, name, day), ids in booked.items():
        if len(ids) > 1:
            for key in ids:
                add(
                    kind + " conflict",
                    f"{name} is recorded on {len(ids)} trips for {day}.",
                    key,
                    "trip",
                )
    return dict(
        alerts=alerts,
        upcoming=upcoming,
        overdue=late,
        trips=trips,
        verified_days=len(verified) if verified else None,
        workload=sorted([(k, len(v)) for k, v in work.items()], key=lambda x: -x[1]),
        target=sum(targets) if targets else None,
        achievement=(
            100 * sum(n for _, n in matched) / sum(t for t, _ in matched)
            if matched
            else None
        ),
        matched_allocations=len(matched),
    )
