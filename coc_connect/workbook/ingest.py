"""Parse an immutable workbook preview. The importer never evaluates a formula."""

import os
import json
from pathlib import Path
from collections import Counter
from io import BytesIO
from zipfile import ZipFile
from hashlib import sha256
from typing import Protocol
import openpyxl
from ..database import STAGES


class DataSourceAdapter(Protocol):
    def preview(self, content: bytes) -> dict: ...


class GoogleSheetsAdapter:
    configured = False

    def preview(self, content):
        raise RuntimeError("Google Sheets credentials and mappings are unconfigured.")


class Microsoft365ExcelAdapter:
    configured = False

    def preview(self, content):
        raise RuntimeError("Microsoft 365 credentials and mappings are unconfigured.")


def clean(value):
    return " ".join(str(value).split()) if value is not None else ""


def status(value):
    return {
        "completed": "Completed",
        "done": "Completed",
        "no completed": "Not Completed",
        "not completed": "Not Completed",
        "ongoing": "In Progress",
        "": "Unreported",
    }.get(clean(value).lower(), "Unreported")


def measure(rows):
    return {
        "programmes": len(rows),
        "completed": sum(x["statuses"]["Field Programme"] == "Completed" for x in rows),
        "questionnaires": sum(x["questionnaires"] or 0 for x in rows),
        "reported": sum(x["questionnaires"] is not None for x in rows),
        "stages": {
            s: dict(Counter(x["statuses"].get(s, "Unreported") for x in rows))
            for s in STAGES
        },
    }


def issue(sheet, source, original, normalized, message, resolution):
    return dict(
        sheet=sheet,
        source=str(source),
        original=original,
        normalized=normalized,
        message=message,
        resolution=resolution,
    )


def safe_archive(content):
    with ZipFile(BytesIO(content)) as z:
        items = z.infolist()
        if len(items) > 1500 or sum(i.file_size for i in items) > 100_000_000:
            raise ValueError("Workbook exceeds the import size limit.")
        if any(i.filename.endswith(("vbaProject.bin", ".exe")) for i in items):
            raise ValueError("Only macro-free workbooks are supported.")


class LocalExcelAdapter:
    def preview(self, content):
        from .directories import extract_directories
        from .timelines import extract_timelines

        safe_archive(content)
        book = openpyxl.load_workbook(
            BytesIO(content), data_only=True, keep_links=False
        )
        from openpyxl.utils import get_column_letter
        from xml.etree import ElementTree as ET

        # Preserve formula text and cached values without loading a second styled workbook.
        formulas = []
        with ZipFile(BytesIO(content)) as z:
            import posixpath

            main = ET.fromstring(z.read("xl/workbook.xml"))
            rels = {
                x.get("Id"): x.get("Target")
                for x in ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
            }
            for sh in main.findall(".//{*}sheet"):
                title = sh.get("name")
                target = rels[
                    next(v for k, v in sh.attrib.items() if k.endswith("}id"))
                ]
                path = (
                    target.lstrip("/")
                    if target.startswith("/")
                    else posixpath.normpath(posixpath.join("xl", target))
                )
                with z.open(path) as stream:
                    for _, cell in ET.iterparse(stream, events=("end",)):
                        if cell.tag.endswith("}c"):
                            f = cell.find("{*}f")
                            if f is not None:
                                cached = book[title][cell.get("r")].value
                                formulas.append(
                                    dict(
                                        sheet=title,
                                        source=cell.get("r"),
                                        formula=f.text,
                                        cached=(
                                            str(cached) if cached is not None else None
                                        ),
                                    )
                                )
                            cell.clear()
        rows = []
        warnings = []
        config_path = os.getenv("COC_STATUS_MAPPINGS")
        mappings = (
            json.loads(Path(config_path).read_text(encoding="utf-8"))
            if config_path
            else [
                {"sheet": "Status", "season": "Maha"},
                {"sheet": "2026Yala Status", "season": "Yala"},
            ]
        )
        if not isinstance(mappings, list) or not mappings:
            raise ValueError("Provide at least one status worksheet mapping.")
        for mapping in mappings:
            title, season = mapping["sheet"], mapping["season"]
            columns = mapping.get("columns", list(range(1, 13)))
            if (
                len(columns) != 12
                or len(set(columns)) != 12
                or any(type(i) is not int or not 1 <= i <= 256 for i in columns)
            ):
                raise ValueError(
                    "Specify twelve distinct source column numbers for the status mapping."
                )
            header = mapping.get("header_row", 4)
            first = mapping.get("first_data_row", header + 2)
            if title not in book:
                raise ValueError(f"Required status worksheet missing: {title}")
            sheet = book[title]
            if [
                clean(sheet.cell(header, columns[i]).value).lower() for i in (2, 3, 4)
            ] != mapping.get(
                "expected_headers", ["crop", "irrigation mode", "district"]
            ):
                raise ValueError(
                    f"Review column mappings for {title} before importing."
                )
            detail = []
            totals = []
            category_totals = []
            for cells in sheet.iter_rows(min_row=first, max_col=max(columns)):
                v = [cells[i - 1].value for i in columns]
                n = cells[0].row
                if clean(v[1]).lower() == "total":
                    totals.append((n, v[2]))
                    continue
                if v[0] is None and v[1] and type(v[2]) in (int, float) and not any(v[3:]):
                    category_totals.append((n, clean(v[1]), v[2]))
                    continue
                if not any(v):
                    continue
                if not (v[2] and v[4]):
                    if v[0] or v[4]:
                        warnings.append(
                            issue(
                                title,
                                n,
                                v,
                                None,
                                "Incomplete programme identity",
                                "Review source row.",
                            )
                        )
                    continue
                count = v[7]
                if count is not None and (
                    not isinstance(count, (int, float))
                    or count < 0
                    or int(count) != count
                ):
                    warnings.append(
                        issue(
                            title,
                            f"{get_column_letter(columns[7])}{n}",
                            str(count),
                            None,
                            "Invalid questionnaire count",
                            "Verify a non-negative integer.",
                        )
                    )
                    count = None
                mode = clean(v[3]).strip("()").upper()
                states = {
                    stage: status(v[i])
                    for stage, i in zip(
                        [
                            "Field Programme",
                            "Collecting",
                            "Checking",
                            "Tabulation",
                            "Analysis",
                        ],
                        [6, 8, 9, 10, 11],
                    )
                }
                for i, s in zip([6, 8, 9, 10, 11], states.values()):
                    if s == "Unreported" and clean(v[i]):
                        warnings.append(
                            issue(
                                title,
                                f"{get_column_letter(columns[i])}{n}",
                                v[i],
                                None,
                                "Unrecognized status",
                                "Review the source term.",
                            )
                        )
                district = clean(v[4])
                detail.append(
                    dict(
                        sheet=title,
                        row=n,
                        season=season,
                        crop=clean(v[2]),
                        category=clean(v[1]),
                        district=district,
                        area_type=(
                            "region"
                            if district.lower().startswith("mahaweli")
                            else "district"
                        ),
                        unit=clean(v[5]),
                        irrigation={
                            "IR": "Irrigated",
                            "IRR": "Irrigated",
                            "IRRI": "Irrigated",
                            "RF": "Rainfed",
                        }.get(mode, mode),
                        questionnaires=None if count is None else int(count),
                        statuses=states,
                        raw=[str(x) if x is not None else None for x in v],
                    )
                )
            category_counts = Counter(clean(d["category"]).casefold() for d in detail)
            for n, category, total in category_totals:
                # Compare exact category labels without merging unapproved aliases.
                count = category_counts.get(category.casefold())
                if count is not None and total != count:
                    warnings.append(issue(
                        title, f"{get_column_letter(columns[2])}{n}", total, count,
                        f"Manual {category} subtotal differs from detailed programme rows.",
                        "Confirm the category subtotal against the detail rows.",
                    ))
            for n, total in totals:
                if total != len(detail):
                    warnings.append(
                        issue(
                            title,
                            f"{get_column_letter(columns[2])}{n}",
                            total,
                            len(detail),
                            "Manual total differs from detailed programme rows.",
                            "Retain both figures and verify the manual summary.",
                        )
                    )
            rows.extend(detail)
        visibility = {
            sh.title: {
                "hidden_rows": [r for r, x in sh.row_dimensions.items() if x.hidden],
                "hidden_columns": [
                    k for k, x in sh.column_dimensions.items() if x.hidden
                ],
                "sheet_state": sh.sheet_state,
            }
            for sh in book
        }
        segments = extract_timelines(book)
        formula_book = openpyxl.load_workbook(
            BytesIO(content), read_only=True, data_only=False, keep_links=False
        )
        try:
            directories = extract_directories(formula_book, book)
        finally:
            formula_book.close()
        for s in segments:
            if s.get("issue"):
                warnings.append(
                    issue(
                        s["sheet"],
                        s.get("source", s["row"]),
                        s.get("stage"),
                        {"calendar_header": s["calendar_header"]} if s.get("calendar_header") else None,
                        s["issue"],
                        s.get("review_basis", "Review the timeline in the original workbook."),
                    )
                )
        for d in directories:
            warning = d.get("issue") or d.get("issues") or d["fields"].get("issues")
            if warning:
                warnings.append(
                    issue(
                        d["sheet"],
                        d["row"],
                        d["label"],
                        None,
                        str(warning),
                        "Verify against the source register.",
                    )
                )
        for f in formulas:
            if f["cached"] is None or f["cached"] in (
                "#REF!",
                "#VALUE!",
                "#NAME?",
                "#N/A",
                "#DIV/0!",
            ):
                warnings.append(
                    issue(
                        f["sheet"],
                        f["source"],
                        f["formula"],
                        None,
                        "Formula has no usable cached result.",
                        "Verify the source value.",
                    )
                )
        return dict(
            visibility=visibility,
            programmes=rows,
            segments=segments,
            entries=directories,
            issues=warnings,
            formulas=formulas,
            sheets=book.sheetnames,
            metrics={
                s: measure([r for r in rows if r["season"] == s])
                for s in dict.fromkeys(m["season"] for m in mappings)
            },
        )
