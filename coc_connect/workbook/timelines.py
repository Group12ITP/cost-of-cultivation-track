"""Read the programme workbook's dated fill bands without evaluating cell formulas.

The caller retains the original workbook. Records with missing dates or stage
require review before they can become approved schedule segments.
"""

from calendar import month_name, monthrange
from collections import defaultdict
from datetime import date, timedelta
from itertools import groupby
import re

from openpyxl.utils import column_index_from_string, get_column_letter

STAGES = (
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
)
STAGE_NAMES = {stage.casefold(): stage for stage in STAGES}
STAGE_NAMES["interim submition"] = "Interim Submission"
MONTHS = {name.casefold(): i for i, name in enumerate(month_name) if i}


def label(value):
    return " ".join(str(value or "").strip().casefold().split())


def fill(cell):
    """Compare RGB, indexed and theme+tint styles without workbook-wide IDs."""
    style = cell.fill
    if style.patternType != "solid":
        return None
    color = style.fgColor
    return color.type, color.value, round(color.tint, 6)


def sheet_legend(ws, header, width):
    result = defaultdict(set)
    for row in ws.iter_rows(
        min_row=max(1, header - 8), max_row=header - 1, max_col=width
    ):
        for cell in row:
            stage = STAGE_NAMES.get(label(cell.value))
            if stage and cell.column > 1:
                key = fill(ws.cell(cell.row, cell.column - 1))
                if key:
                    result[key].add(stage)
    return result


def day_number(value):
    if isinstance(value, (int, float)) and 1 <= value <= 31 and int(value) == value:
        return int(value)
    return None


def timeline_columns(ws, header, days, width, year):
    months = {}
    current_month = None
    first = True
    for col in range(1, width + 1):
        name = label(ws.cell(header, col).value)
        if name in MONTHS:
            month = MONTHS[name]
            if current_month == 12 and month == 1 and not first and year:
                year += 1
            current_month, first = month, False
        elif name:
            current_month = None
        if current_month:
            day = day_number(ws.cell(days, col).value)
            try:
                months[col] = date(year, current_month, day) if day and year else None
            except ValueError:
                months[col] = None
    # Duplicate or regressing day values inside a month indicate displaced
    # labels. Preserve the first date and quarantine the conflicting cell.
    last = None
    for col, value in months.items():
        if value and last and value <= last:
            months[col] = None
        elif value:
            last = value
    return months


def section_year(ws, header, days, width):
    titles = " ".join(
        label(ws.cell(r, 1).value) for r in range(max(1, header - 6), header)
    )
    year_match = re.search(r"\b(20\d{2})\s+yala\b|\byala\s+(20\d{2})\b", titles)
    if year_match:
        year = int(next(part for part in year_match.groups() if part))
        return year, f"{year} Yala", f"Section title specifies Yala {year}"
    span = re.search(r"(20\d{2})\s*/\s*(\d{2})\s+maha", titles)
    if span:
        years = [int(span[1]), int(span[1][:2] + span[2])]
        # Distinguish the two possible years using the first two complete
        # weekend pairs in the day header. Starting Date includes stale values.
        for year in years:
            dates = timeline_columns(ws, header, days, width, year)
            pairs = [
                (c, d)
                for c, d in dates.items()
                if d
                and d.weekday() == 5
                and dates.get(c + 1) == d + timedelta(days=1)
                and c - 1 in dates
                and c + 2 in dates
            ]
            if len(pairs) >= 2 and all(
                fill(ws.cell(days, c))
                and fill(ws.cell(days, c)) == fill(ws.cell(days, c + 1))
                and fill(ws.cell(days, c)) != fill(ws.cell(days, c - 1))
                and fill(ws.cell(days, c)) != fill(ws.cell(days, c + 2))
                for c, _ in pairs[:2]
            ):
                return (
                    year,
                    f"{span[1]}/{span[2]} Maha",
                    f"Maha title and two weekend header pairs identify {year}",
                )
        return (
            None,
            f"{span[1]}/{span[2]} Maha",
            "Confirm timeline year against Maha season",
        )
    return None, None, "No recognized seasonal year in section title"



def verified_calendar_day(ws, header, days, dates):
    """Recover the first February day when the merged heading starts one cell late."""
    if (ws.title, header, days) != ("2026 Yala plan", 7, 8):
        return {}
    jan, last_jan, first_feb, label_feb, label_mar = (
        column_index_from_string(c) for c in ("DW", "FA", "FB", "FC", "GD")
    )
    next_day = dates.get(label_feb)
    if not next_day or (next_day.month, next_day.day) != (2, 2):
        return {}
    year = next_day.year
    headings = [label(ws.cell(header, c).value) for c in (jan, label_feb, label_mar)]
    if headings != ["january", "february", "march"]:
        return {}
    printed = [day_number(ws.cell(days, c).value) for c in range(last_jan, label_mar + 1)]
    if (dates.get(last_jan) != date(year, 1, 31) or dates.get(first_feb) is not None
            or dates.get(label_mar) != date(year, 3, 1)
            or printed != [31, *range(1, monthrange(year, 2)[1] + 1), 1]):
        return {}
    return {first_feb: date(year, 2, 1)}


def crop_identity(crop, irrigation=None):
    # These tokens are grammatical suffixes, independent of crop spelling.
    # A separately specified irrigation mode takes precedence and leaves both
    # source values intact for review.
    if irrigation or not isinstance(crop, str):
        return {"crop": crop, "irrigation": irrigation}
    match = re.fullmatch(r"(.+?)(?:\s*\(\s*(IRRI|IRR|IR|RF)\s*\)|\s+(IRRI|IRR|IR|RF))\s*", crop, re.I)
    if not match:
        return {"crop": crop.strip(), "irrigation": irrigation}
    token = match[2] or match[3]
    return dict(crop=match[1].strip(), irrigation="Rainfed" if token.upper()=="RF" else "Irrigated", source_crop=crop)


def extract_timelines(workbook):
    result = []
    for ws in workbook:
        if not re.search(r"\b(plan|progress)$", ws.title.strip(), re.I):
            continue
        width, height = ws.max_column, ws.max_row
        headers = defaultdict(dict)
        for cell in ws._cells.values():
            if cell.column <= 12 and isinstance(cell.value, str):
                key = label(cell.value)
                if key in {"crop", "district", "irrigation mode"}:
                    headers[cell.row][key] = cell.column
        sections = sorted(
            r for r, fields in headers.items() if {"crop", "district"} <= fields.keys()
        )
        for section_index, header in enumerate(sections):
            fields = headers[header]
            days = max(
                range(header + 1, header + 4),
                key=lambda r: sum(
                    day_number(ws.cell(r, c).value) is not None
                    for c in range(1, width + 1)
                ),
            )
            year, season, basis = section_year(ws, header, days, width)
            base = dict(
                sheet=ws.title,
                season=season,
                year_basis=basis,
                kind="planned" if "plan" in ws.title.lower() else "actual",
            )
            if section_index:
                result.append(
                    dict(
                        base,
                        row=header,
                        crop=None,
                        district=None,
                        stage=None,
                        irrigation=None,
                        start=None,
                        end=None,
                        source=f"A{header}",
                        issue="Repeated or historical section; verify season and duplication before including",
                        review_basis="This header belongs to the separately labelled historical season. Confirm which block is authoritative before admitting any of its rows.",
                    )
                )
                continue
            legend = sheet_legend(ws, header, width)
            dates = timeline_columns(ws, header, days, width, year)
            verified_days = verified_calendar_day(ws, header, days, dates)
            background = {fill(ws.cell(days, c)) for c in dates}
            # Holiday/background bands also appear below the populated table.
            sample_row = next(
                (
                    r
                    for r in range(days + 3, min(height, days + 180))
                    if ws.cell(r, fields["crop"]).value is None
                    and ws.cell(r + 1, fields["crop"]).value is None
                ),
                None,
            )
            if sample_row:
                background.update(fill(ws.cell(sample_row, c)) for c in dates)
            for stages in legend.values():
                if len(stages) > 1:
                    result.append(
                        dict(
                            base,
                            row=header,
                            crop=None,
                            district=None,
                            stage=None,
                            irrigation=None,
                            start=None,
                            end=None,
                            source=f"A{max(1,header-6)}:{get_column_letter(width)}{header-1}",
                            issue="Conflicting legend labels: "
                            + ", ".join(sorted(stages)),
                            review_basis=(
                                "The same swatch is labelled for two stages in this worksheet. "
                                "Confirm its intended meaning against the source owner."
                            ),
                        )
                    )
            stop = (
                sections[section_index + 1]
                if section_index + 1 < len(sections)
                else height + 1
            )
            for r in range(days + 1, stop):
                crop = ws.cell(r, fields["crop"]).value
                district = ws.cell(r, fields["district"]).value
                if (
                    not isinstance(crop, str)
                    or not isinstance(district, str)
                    or not crop.strip()
                    or not district.strip()
                ):
                    continue
                irrigation = (
                    ws.cell(r, fields["irrigation mode"]).value
                    if "irrigation mode" in fields
                    else None
                )
                row_base = dict(
                    base,
                    row=r,
                    district=district.strip(),
                    **crop_identity(crop, irrigation),
                )
                spans = defaultdict(list)
                for key, group in groupby(
                    dates, lambda c: (fill(ws.cell(r, c)), dates[c] is not None)
                ):
                    color, dated = key
                    columns = list(group)
                    if color not in legend and (not color or color in background):
                        continue
                    stages = legend.get(color, set())
                    stage = next(iter(stages)) if len(stages) == 1 else None
                    issue = None
                    if not stages:
                        issue = f"Unmapped solid fill {color}; verify activity or background"
                    elif not stage:
                        issue = "Conflicting legend labels: " + ", ".join(
                            sorted(stages)
                        )
                    # Split whenever the printed calendar skips a day.
                    for _, grp in groupby(
                        enumerate(columns),
                        lambda item: (
                            dates[item[1]].toordinal() - item[0] if dated else 0
                        ),
                    ):
                        chunk = [col for _, col in grp]
                        lo, hi = chunk[0], chunk[-1]
                        src = f"{get_column_letter(lo)}{r}:{get_column_letter(hi)}{r}"
                        verified = verified_days.get(lo) if stage and lo == hi else None
                        start = dates[lo] if dated else verified
                        end = dates[hi] if dated else verified
                        span = dict(
                            row_base,
                            stage=stage,
                            source=src,
                            start=start.isoformat() if start and stage else None,
                            end=end.isoformat() if end and stage else None,
                            issue=issue or (
                                None if start else "Confirm conflicting timeline header or year"
                            ),
                        )
                        if verified:
                            span["date_evidence"] = (
                                "FA8 is January 31. FB8 starts February with day 1, immediately before "
                                "February's labelled day 2 in FC7:FC8. FB8:GC8 runs through all February days "
                                "and GD7:GD8 starts March on day 1."
                            )
                        elif not stage:
                            if dated:
                                span["calendar_header"] = {
                                    "start": start.isoformat(), "end": end.isoformat()
                                }
                            span["review_basis"] = (
                                "The worksheet legend does not identify one stage for this fill. "
                                "Confirm the stage or background with the workbook owner."
                            )
                        elif not start:
                            span["review_basis"] = "Confirm the printed day and month before scheduling."
                            if ws.title == "202526 Plan" and src.startswith("DR"):
                                span["review_basis"] = (
                                    "DR6:DS6 has no month heading. DR7:DS7 repeats days 18 and 19 after "
                                    "June 30 in DQ7. Confirm the intended month and dates."
                                )
                        spans[stage].append(span)
                for stage, segments in spans.items():
                    if len(segments) > 1:
                        for segment in segments:
                            if segment.get("date_evidence"):
                                continue
                            segment["issue"] = (
                                segment["issue"]
                                or "Separate fill segments; verify the intervening gap"
                            )
                    result.extend(segments)
    return result
