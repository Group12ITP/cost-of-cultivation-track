"""Layout-aware extraction for the two seasonal operational registers."""

from collections import Counter, defaultdict
from datetime import date, datetime
import re

from openpyxl.utils import get_column_letter


def clean(value):
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, float) and value.is_integer():
        return int(value)
    if isinstance(value, str):
        return value.strip() or None
    return value


def integer(value):
    return type(value) in (int, float) and value >= 0 and int(value) == value


def record(sheet, season, kind, row, label, fields, issues=(), record_type="detail"):
    return dict(
        sheet=sheet.title,
        season=season,
        kind=kind,
        row=row,
        label=str(label),
        fields={**fields, "record_type": record_type},
        issues=list(issues),
        record_type=record_type,
    )


def rows(sheet, width, start):
    for n, cells in enumerate(
        sheet.iter_rows(min_row=start, max_col=width, values_only=True), start
    ):
        yield n, [clean(v) for v in cells]


def numeric_cells(sheet, cached, row, col, value):
    """Preserve formulas verbatim and only use numeric, stored Excel results."""
    source = f"{get_column_letter(col)}{row}"
    result = {"cell": source}
    if isinstance(value, str) and value.startswith("="):
        result["formula"] = value
        value = cached.get((row, col)) if cached is not None else None
        result["cached_value"] = clean(value)
    result["count"] = int(value) if integer(value) else None
    if value is not None and result["count"] is None:
        result["unparsed_value"] = clean(value)
    return result


def trips(sheet, season, header):
    groups = []
    current = None
    buffered = list(rows(sheet, 9, header + 1))
    for idx, (n, values) in enumerate(buffered):
        number, place, crops, planned, assigned, duration, attended, actual, vehicle = (
            values
        )
        # Maha has trip numbers vertically displaced below the location row.
        following = buffered[idx + 1][1] if idx + 1 < len(buffered) else []
        displaced = (
            (place or crops)
            and not number
            and following
            and integer(following[0])
            and (not following[1] or (not place and not following[2]))
        )
        if (integer(number) and place and not (
            current and current["fields"]["trip_number"] == number
            and current["fields"].get("number_cell") == f"A{n}"
        )) or displaced:
            if displaced:
                number = following[0]
            fields = {
                "trip_number": number,
                "number_cell": f"A{n+1 if displaced else n}",
                "reported_duration": duration,
                "locations": [],
                "crops": [],
                "planned_officers": [],
                "actual_officers": [],
                "planned_dates": [],
                "actual_dates": [],
                "vehicles": [],
                "source_rows": [],
                "planned_leaders": [],
                "actual_leaders": [],
                "source_trip_labels": [],
            }
            current = record(
                sheet, season, "trip", n, f"Trip {number} · {place or following[1]}", fields
            )
            groups.append(current)
        if not current or not any(v is not None for v in values):
            continue
        fields = current["fields"]
        if duration is not None and fields["reported_duration"] is None:
            fields["reported_duration"] = duration
        fields["source_rows"].append(n)
        for key, value in (
            ("locations", place),
            ("crops", crops),
            ("planned_officers", assigned),
            ("actual_officers", attended),
            ("vehicles", vehicle),
            ("planned_dates", planned),
            ("actual_dates", actual),
        ):
            if value is None:
                continue
            if key == "locations" and re.fullmatch(r"trip\s*\d+", str(value), re.I):
                fields["source_trip_labels"].append(value)
                continue
            if key.endswith("_dates") and not re.fullmatch(
                r"\d{4}-\d{2}-\d{2}", str(value)
            ):
                current["issues"].append(f"Review {key} at row {n}: {value}")
                continue
            if key == "vehicles":
                value = str(value)
            if value not in fields[key]:
                fields[key].append(value)
            if key.endswith("_officers") and re.search(r"\bleader\b", str(value), re.I):
                leaders = fields[key.replace("_officers", "_leaders")]
                if value not in leaders:
                    leaders.append(value)
    frequencies = Counter(item["fields"]["trip_number"] for item in groups)
    for item in groups:
        if frequencies[item["fields"]["trip_number"]] > 1:
            item["issues"].append(
                "Repeated trip number in this sheet; match using the source row and location."
            )
    # Each trip lists a team and a set of dates independently. An overlap is a
    # scheduling warning, never proof of an individual's attendance on a date.
    bookings = defaultdict(list)
    for item in groups:
        f = item["fields"]
        for person in f["planned_officers"]:
            name = (
                re.sub(r"\s*[-–]?\s*leader\s*$", "", person, flags=re.I)
                .strip()
                .casefold()
            )
            for day in f["planned_dates"]:
                bookings[("planned officer", name, day)].append(item)
        for vehicle in f["vehicles"]:
            reg = re.sub(r"[\s-]+", "", str(vehicle)).casefold()
            for day in f["actual_dates"]:
                bookings[("recorded vehicle", reg, day)].append(item)
    for (resource, _, day), items in bookings.items():
        positions = sorted({item["row"] for item in items})
        if len(positions) > 1:
            message = f"Possible {resource} overlap on {day} in source rows {', '.join(map(str, positions))}."
            for item in items:
                if message not in item["issues"]:
                    item["issues"].append(message)
    return groups


def samples(sheet, season, cached):
    trip = place = crop = None
    for n, (
        number,
        location,
        crop_name,
        area,
        raw,
        survey,
        officer,
        target_note,
    ) in rows(sheet, 8, 5):
        if integer(number):
            trip, place, crop = number, location, None
        elif location and not str(location).lower().startswith("trip"):
            place = location
        crop = crop_name or crop
        if not any(value is not None for value in (area, raw, target_note, survey, officer)):
            continue
        parsed = numeric_cells(sheet, cached, n, 5, raw)
        kind = "detail" if area and str(area).lower() != "total" else "review"
        fields = {
            "trip_number": trip,
            "location": place,
            "crop": crop,
            "instructor_area": area,
            "target": parsed["count"] if kind == "detail" else None,
            "sample_cell": parsed,
            "reported_crop_target": target_note,
            "source_survey_date": survey,
            "source_assigned_officer": officer,
        }
        issues = []
        if kind == "review" and raw is None:
            issues.append("This source row records trip-level information without an area allocation.")
        elif kind == "review":
            issues.append("Confirm the area and whether this count is an aggregate.")
        elif parsed["count"] is None:
            issues.append("The area allocation has no usable sample count.")
        yield record(
            sheet,
            season,
            "sample",
            n,
            area or f"Trip {trip} allocation",
            fields,
            issues,
            kind,
        )


def attendance(sheet, season, cached):
    days = 4 if season == "Yala" else 3
    for n, values in rows(sheet, 3 + days, 5 if season == "Yala" else 3):
        person = values[1]
        if not person:
            continue
        cells = [
            numeric_cells(sheet, cached, n, col, values[col - 1])
            for col in range(3, 4 + days)
        ]
        computed = sum(
            i * v["count"]
            for i, v in enumerate(cells[:-1], 1)
            if v["count"] is not None
        )
        unusable = any(
            v["count"] is None and original is not None
            for v, original in zip(cells, values[2:])
        )
        available = any(v["count"] is not None for v in cells[:-1]) and not unusable
        designation = re.search(r"\(([a-zA-Z]{2,5})\)", person)
        fields = {
            "officer": person,
            "designation": designation.group(1).upper() if designation else None,
            "trip_counts": {
                str(i): cell["count"] for i, cell in enumerate(cells[:-1], 1)
            },
            "reported_person_days": cells[-1]["count"],
            "calculated_person_days": computed if available else None,
            "verified_person_days": None,
            "source_cells": cells,
        }
        issues = []
        if unusable:
            issues.append("A formula or count has no usable cached numeric value.")
        if (
            available
            and cells[-1]["count"] is not None
            and computed != cells[-1]["count"]
        ):
            issues.append(
                "The duration-weighted trip counts differ from the reported person-days."
            )
        yield record(sheet, season, "attendance", n, person, fields, issues, "summary")


def facilities(sheet, season, cached):
    for n, (_, number, place, rooms, address, telephone) in rows(sheet, 6, 5):
        if not place:
            continue
        yield record(
            sheet,
            season,
            "accommodation",
            n,
            place,
            {
                "location": place,
                "directory_number": number,
                "recorded_rooms": rooms,
                "address": address,
                "telephone": telephone,
                "booking_status": None,
                "verified_availability": None,
            },
        )


def questionnaires(sheet, season, cached):
    header = 3 if season == "Maha" else 4
    first_count = 7 if season == "Maha" else 6
    trip_col, officer_col, date_col = 1, 4, 5
    headers = {}
    number = place = None
    supplementary = False
    detail_by_col = defaultdict(list)
    buffered = list(rows(sheet, 21, 2))
    for idx, (n, values) in enumerate(buffered):
        if values[2] == "Trip No":
            supplementary = True
            trip_col, officer_col, date_col, first_count = 3, 6, 7, 9
            number = place = None
            headers = {}
            detail_by_col.clear()
            continue
        summary = None
        if all(isinstance(v, str) for v in values[14:19]):
            summary = dict(
                zip(
                    ("category", "crop", "irrigation", "location", "unit", "status"),
                    values[14:20],
                )
            )
            summary.update(numeric_cells(sheet, cached, n, 21, values[20]))
        # The parallel programme summary starts before the left-hand table.
        if n <= header:
            if summary:
                yield record(sheet, season, "questionnaire", n,
                             f"{summary['crop']} · {summary['location']}",
                             {"reported_summary": summary, "entries": []}, record_type="summary")
            continue
        number_here = values[trip_col - 1]
        if (
            not supplementary
            and number_here is None
            and idx + 1 < len(buffered)
            and integer(buffered[idx + 1][1][0])
            and (values[1] or values[2] or values[officer_col - 1])
        ):
            number_here = buffered[idx + 1][1][0]
        if integer(number_here):
            number = number_here
            if not place and not values[1] and idx + 1 < len(buffered):
                next_row = buffered[idx + 1][1]
                if next_row[0] == number_here and next_row[1]:
                    place = next_row[1]
        if (
            not supplementary
            and values[1]
            and not str(values[1]).lower().startswith("trip")
        ):
            place = values[1]
        officer = values[officer_col - 1]
        section = [
            (col, values[col - 1])
            for col in range(first_count, 15)
            if values[col - 1] is not None
        ]
        labels = [
            (c, v)
            for c, v in section
            if isinstance(v, str) and not v.startswith("=") and not v.isnumeric()
        ]
        if labels and len(labels) == len(section):
            headers = dict(labels)
            detail_by_col.clear()
            if not number_here and not officer:
                number = None
                place = None
            section = []
        source_date = values[date_col - 1]
        if not section and not summary and not officer and not source_date:
            continue
        entries = []
        issues = []
        # Preserve explicit blanks under an active crop heading as unknown.
        # No attempt is made to distribute a team's count between officers.
        actual_columns = dict(section)
        columns = sorted(set(actual_columns) | (set(headers) if officer else set()))
        for col in columns:
            raw = actual_columns.get(col)
            cell = numeric_cells(sheet, cached, n, col, raw)
            cell["crop"] = headers.get(col)
            entries.append(cell)
            if (raw is not None and cell["count"] is None) or not cell["crop"]:
                issues.append(f"Review the count or crop heading at {cell['cell']}.")
        kind = "detail" if officer else "subtotal" if entries else "summary" if summary else "review"
        if supplementary:
            kind = "review"
        # A count-only row immediately before a subtotal can be an unnamed
        # response. For example K86 is included in the following K87 subtotal.
        elif not officer and entries and idx + 1 < len(buffered):
            next_values = buffered[idx + 1][1]
            if not next_values[officer_col - 1] and any(
                isinstance(v, str) and v.startswith("=") for v in next_values[first_count-1:14]
            ):
                kind = "review"
                issues.append("A count precedes the subtotal but has no identified officer.")
        if kind in ("detail", "review") and not supplementary:
            for col, cell in zip(columns, entries):
                if cell["count"] is not None:
                    detail_by_col[col].append(cell["count"])
        elif kind == "subtotal":
            for col, cell in zip(columns, entries):
                values_in_detail = detail_by_col.get(col, [])
                if values_in_detail:
                    cell["calculated_detail_total"] = sum(values_in_detail)
                    if cell["count"] is not None and cell["count"] != sum(values_in_detail):
                        issues.append(f"{cell['cell']} reports {cell['count']}; recorded detail sums to {sum(values_in_detail)}.")
            detail_by_col.clear()
        if supplementary:
            issues.append(
                "Reconcile this supplementary table against the primary officer submissions."
            )
        if kind == "detail" and number is None:
            issues.append("The source does not identify this trip by number.")
        if officer and not any(cell["count"] is not None for cell in entries):
            issues.append("No questionnaire count is recorded for the officer.")
        fields = {
            "trip_number": number,
            "location": place,
            "officer": officer,
            "source_date": source_date,
            "source_trip_crops": None if supplementary else values[2],
            "entries": entries,
            "reported_summary": summary,
        }
        label = officer or (
            f"Trip {number} subtotal"
            if entries
            else f"{summary['crop']} · {summary['location']}" if summary else "Survey date awaiting attribution"
        )
        yield record(sheet, season, "questionnaire", n, label, fields, issues, kind)


def extract_directories(workbook, cached_workbook=None):
    """A workbook loaded with data_only=False supplies formulas; a second data_only view supplies caches."""
    mappings = {
        "field program": ("Maha", lambda s, season, _: trips(s, season, 3)),
        "2026 yala field program": ("Yala", lambda s, season, _: trips(s, season, 4)),
        "2026yala sample": ("Yala", samples),
        "officer attendens": ("Maha", attendance),
        "2026 officer attendens": ("Yala", attendance),
        "accommodation": ("Yala", facilities),
        "number of questionnaires": ("Maha", questionnaires),
        "2026yala number of completed qu": ("Yala", questionnaires),
    }
    records = []
    for sheet in workbook:
        mapping = mappings.get(sheet.title.strip().casefold())
        if mapping:
            season, parse = mapping
            cached = None
            if cached_workbook is not None:
                cached = {
                    (n, c): v
                    for n, cells in enumerate(
                        cached_workbook[sheet.title].iter_rows(
                            max_col=21, values_only=True
                        ),
                        1,
                    )
                    for c, v in enumerate(cells, 1)
                    if v is not None
                }
            records.extend(parse(sheet, season, cached))
    return records
