"""Generate screen, XLSX and PDF reports from the same filtered rows."""

from collections import defaultdict
from datetime import datetime
from io import BytesIO
from zoneinfo import ZoneInfo
from xml.sax.saxutils import escape
from fastapi import Request
from fastapi.responses import Response
from sqlalchemy import select
from pydantic import BaseModel
import openpyxl
from . import database as db
from .service import snapshot

NAMES = {
    "season": "Seasonal programme progress",
    "district": "District progress",
    "crop": "Crop progress",
    "attendance": "Officer attendance",
    "days": "Verified person-days",
    "collection": "Questionnaire collection",
    "sample": "Sample achievement",
    "trips": "Planned and actual field trips",
    "delay": "Delayed activities",
    "analysis": "Pending analysis",
    "publication": "Publication status",
    "accommodation": "Accommodation facilities",
    "quality": "Data quality",
}


class Selection(BaseModel):
    kind: str
    filters: dict[str, str | bool] = {}
    stage: str = "Field Programme"
    query: str = ""


def workbook_result(result):
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Report"
    meta = [
        ["COC Connect", result["title"]],
        ["Season", result["season"]],
        ["Generated", result["generated"]],
        ["Last approved import", result["freshness"]],
        ["Filters", str(result["filters"])],
        ["Basis", result["basis"]],
    ]
    for row in [*meta, result["columns"], *result["rows"]]:
        ws.append(row)
        for cell in ws[ws.max_row]:
            if isinstance(cell.value, str):
                cell.data_type = "s"
    for cell in ws[7]:
        cell.font = openpyxl.styles.Font(bold=True, color="FFFFFF")
        cell.fill = openpyxl.styles.PatternFill("solid", fgColor="164C36")
        ws.column_dimensions[cell.column_letter].width = 25
    ws.freeze_panes = "A8"
    ws.auto_filter.ref = (
        f"A7:{openpyxl.utils.get_column_letter(len(result['columns']))}{ws.max_row}"
    )
    out = BytesIO()
    wb.save(out)
    return out.getvalue()


def pdf_result(result):
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.platypus import (
        SimpleDocTemplate,
        Paragraph,
        Spacer,
        LongTable,
        TableStyle,
    )

    out = BytesIO()
    doc = SimpleDocTemplate(
        out,
        pagesize=landscape(A4),
        leftMargin=28,
        rightMargin=28,
        topMargin=30,
        bottomMargin=30,
    )
    style = getSampleStyleSheet()

    def paragraph(v, s="BodyText"):
        return Paragraph(escape(str(v if v is not None else "Unreported")), style[s])

    story = [
        paragraph(result["title"], "Title"),
        paragraph(
            f"{result['season']} · Generated {result['generated']} · Last import {result['freshness'] or 'unreported'}"
        ),
        paragraph("Filters " + str(result["filters"])),
        paragraph(result["basis"]),
        Spacer(1, 10),
    ]
    table = LongTable(
        [[paragraph(x, "Heading5") for x in result["columns"]]]
        + [[paragraph(x) for x in row] for row in result["rows"]],
        colWidths=[doc.width / len(result["columns"])] * len(result["columns"]),
        repeatRows=1,
    )
    table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#dcebdd")),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LINEBELOW", (0, 0), (-1, -1), 0.3, colors.lightgrey),
            ]
        )
    )
    story.append(table)
    doc.build(story)
    return out.getvalue()


def generate(c, sid, b):
    if b.kind not in NAMES:
        raise ValueError("Unknown report.")
    s = snapshot(c, sid)
    f = b.filters
    programmes = [
        p
        for p in s["programmes"]
        if all(
            not f.get(k) or p.get(k) == f[k]
            for k in ("category", "crop", "district", "irrigation", "unit", "officer")
        )
        and (not f.get("status") or p["statuses"].get(b.stage) == f["status"])
        and (not f.get("missing") or p["questionnaires"] is None)
        and (not f.get("reported") or p["questionnaires"] is not None)
        and str(f.get("query", "")).lower()
        in " ".join(
            str(p.get(k) or "")
            for k in ("crop", "district", "category", "officer", "unit")
        ).lower()
    ]
    if f.get("from") or f.get("to"):
        dated={x["programme"] for x in s["segments"] if x["stage"]==b.stage and (not f.get("from") or x["end"]>=f["from"]) and (not f.get("to") or x["start"]<=f["to"])}
        programmes=[p for p in programmes if p["id"] in dated]
    q = b.query.casefold()
    k = b.kind
    season = c.scalar(select(db.seasons.c.name).where(db.seasons.c.id == sid))
    today = datetime.now(ZoneInfo("Asia/Colombo")).date().isoformat()
    result = dict(
        title=NAMES[k],
        season=season,
        generated=db.now(),
        freshness=s["freshness"],
        filters={**f, "report_search": b.query, "stage": b.stage},
    )
    rows = []
    basis = "Programme status rows. Blank counts remain unreported."
    if k in ("district", "crop"):
        cols = [
            k.title(),
            "Programmes",
            "Field completed",
            "Questionnaires",
            "Reporting rows",
        ]
        groups = defaultdict(list)
        for p in programmes:
            groups[p[k]].append(p)
        for name, ps in sorted(groups.items()):
            counts = [
                p["questionnaires"] for p in ps if p["questionnaires"] is not None
            ]
            rows.append(
                [
                    name,
                    len(ps),
                    sum(p["statuses"]["Field Programme"] == "Completed" for p in ps),
                    sum(counts) if counts else None,
                    len(counts),
                ]
            )
    elif k in ("season", "collection", "publication", "analysis"):
        stage = {"analysis": "Analysis", "publication": "Web Publishing"}.get(
            k, b.stage
        )
        cols = [
            "Crop",
            "District / region",
            "Responsible unit",
            stage,
            "Questionnaires",
            "Source",
        ]
        for p in programmes:
            if k == "analysis" and (
                p["statuses"].get("Tabulation") != "Completed"
                or p["statuses"].get("Analysis") == "Completed"
            ):
                continue
            rows.append(
                [
                    p["crop"],
                    p["district"],
                    p["unit"],
                    p["statuses"].get(stage),
                    p["questionnaires"],
                    p["source"],
                ]
            )
    elif k == "delay":
        cols = [
            "Crop",
            "Location",
            "Stage",
            "Planned finish",
            "Reported status",
            "Days past finish",
        ]
        by = {p["id"]: p for p in programmes}
        basis = "Linked planned segments past their finish date with an explicitly outstanding workflow status."
        for seg in s["segments"]:
            p = by.get(seg["programme"])
            state = p["statuses"].get(seg["stage"]) if p else None
            if (
                seg["kind"] == "planned"
                and seg["end"] < today
                and state
                not in (None, "Completed", "Unreported", "Cancelled", "Not Applicable")
            ):
                rows.append(
                    [
                        seg["crop"],
                        seg["district"],
                        seg["stage"],
                        seg["end"],
                        state,
                        (
                            datetime.fromisoformat(today)
                            - datetime.fromisoformat(seg["end"])
                        ).days,
                    ]
                )
    elif k == "quality":
        cols = ["Worksheet", "Cell / row", "Issue", "State", "Resolution"]
        basis = "Issues for the season's mapped worksheets. The search applies to all displayed columns."
        sheets = (
            {
                e["source"].rsplit(":", 1)[0].split(":", 1)[-1]
                for e in s["entries"]
                if e["source"]
            }
            | {x["sheet"] for x in s["segments"]}
            | {p["source"].rsplit(":", 1)[0] for p in s["programmes"] if p["source"]}
        )
        rows = [
            list(r)
            for r in c.execute(
                select(
                    db.issues.c.sheet,
                    db.issues.c.source,
                    db.issues.c.message,
                    db.issues.c.state,
                    db.issues.c.resolution,
                ).where(db.issues.c.sheet.in_(sheets))
            )
        ]
    else:
        configs = {
            "attendance": (
                "attendance",
                ["Officer", "Designation", "Record type", "Reported days", "Evidence"],
            ),
            "days": ("attendance", ["Officer", "Verified date", "Evidence"]),
            "sample": (
                "sample",
                [
                    "Area",
                    "Crop",
                    "Location",
                    "Target",
                    "Verified completed",
                    "Achievement %",
                ],
            ),
            "trips": (
                "trip",
                [
                    "Trip",
                    "Locations",
                    "Planned dates",
                    "Actual dates",
                    "Assigned officers",
                    "Actual officers",
                ],
            ),
            "accommodation": (
                "accommodation",
                [
                    "Facility",
                    "Location",
                    "Recorded rooms",
                    "Verified rooms",
                    "Address",
                    "Telephone",
                ],
            ),
        }
        kind, cols = configs[k]
        seen = set()
        basis = "Seasonal register and report search. Register facts have independent source identities."
        join = lambda v: ", ".join(map(str, v or []))
        for entry in s["entries"]:
            if entry["kind"] != kind:
                continue
            a = entry["fields"]
            label = entry["label"]
            if k == "trips":
                row = [
                    label,
                    *[
                        join(a.get(x))
                        for x in (
                            "locations",
                            "planned_dates",
                            "actual_dates",
                            "planned_officers",
                            "actual_officers",
                        )
                    ],
                ]
            elif k == "attendance":
                row = [
                    a.get("officer"),
                    a.get("designation"),
                    a.get("record_type"),
                    a.get("reported_person_days"),
                    a.get("verification_note"),
                ]
            elif k == "accommodation":
                row = [
                    label,
                    *[
                        a.get(x)
                        for x in (
                            "location",
                            "recorded_rooms",
                            "verified_availability",
                            "address",
                            "telephone",
                        )
                    ],
                ]
            elif k == "sample":
                if a.get("record_type") != "detail":
                    continue
                t, n = a.get("target"), a.get("verified_completed")
                row = [
                    a.get("instructor_area"),
                    a.get("crop"),
                    a.get("location"),
                    t,
                    n,
                    round(100 * n / t, 1) if t and t > 0 and n is not None else None,
                ]
            else:
                if (
                    a.get("record_type") == "detail"
                    and a.get("verification_note")
                    and a.get("officer")
                ):
                    for dt in a.get("attendance_dates", []):
                        key = (a["officer"], dt)
                        if key not in seen:
                            rows.append([*key, a["verification_note"]])
                            seen.add(key)
                continue
            rows.append(row)
        result["filters"] = {"report_search": b.query}
    result.update(
        rows=[r for r in rows if q in " ".join(str(v or "") for v in r).casefold()],
        columns=cols,
        basis=basis,
    )
    return result


def register(app, engine, auth):
    @app.post("/api/seasons/{sid}/reports/{format}")
    def report(sid: str, format: str, b: Selection, req: Request):
        if format not in ("screen", "xlsx", "pdf"):
            raise ValueError("Unknown report format.")
        with engine().connect() as c:
            auth(c, req, "export" if format != "screen" else None)
            result = generate(c, sid, b)
        if format == "screen":
            return result
        content = workbook_result(result) if format == "xlsx" else pdf_result(result)
        return Response(
            content,
            media_type=(
                "application/pdf"
                if format == "pdf"
                else "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            ),
            headers={
                "Content-Disposition": f"attachment; filename=COC-{b.kind}.{format}"
            },
        )
