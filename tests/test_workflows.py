from io import BytesIO
import os
import openpyxl
import pytest
from fastapi.testclient import TestClient
from coc_connect import app
from coc_connect import database as db
from coc_connect.config import workbook_path

HEAD = {"x-coc-request": "workspace"}


@pytest.fixture(scope="module")
def ctx(tmp_path_factory):
    source = workbook_path()
    if not source.is_file():
        pytest.skip("Provide the authorized workbook in data/imports or set COC_WORKBOOK_PATH.")
    original = app.engine
    app.engine = db.connect(
        os.getenv("COC_EMPTY_TEST_DATABASE")
        or "sqlite:///" + str(tmp_path_factory.mktemp("db") / "test.sqlite3")
    )
    from sqlalchemy import inspect

    if inspect(app.engine).has_table("users"):
        with app.engine.connect() as t:
            assert not t.scalar(
                db.select(db.users.c.id).limit(1)
            ), "Use an empty test database."
    with TestClient(app.app, headers=HEAD) as c:
        with app.engine.begin() as tx:
            app.new_user(tx, "admin", "example-test-password", "System Administrator")
            app.new_user(tx, "viewer", "another-test-password", "Management Viewer")
        assert (
            c.post(
                "/api/login",
                json={"username": "admin", "password": "example-test-password"},
            ).status_code
            == 200
        )
        seasons = {s["name"]: s["id"] for s in c.get("/api/me").json()["seasons"]}
        payload = source.read_bytes()
        url = "/api/imports?filename=source.xlsx"
        r = c.post(url, content=payload)
        assert r.status_code == 200, r.text
        key = r.json()["id"]
        yield c, seasons, key, payload
    app.engine.dispose()
    app.engine = original


def test_preview_and_benchmarks(ctx):
    c, seasons, key, _ = ctx
    summary = c.get("/api/imports/" + key).json()
    assert len(summary["sheets"]) == 14
    segments = summary["segments"]
    assert sum(bool(row["start"] and row["end"] and row["stage"]) for row in segments) == 3285
    assert sum(bool(row.get("date_evidence")) for row in segments) == 30
    assert sum(not (row["start"] and row["end"] and row["stage"]) for row in segments) == 86
    groups = ("programmes", "segments", "entries")
    assert {row["sheet"] for group in groups for row in summary[group]} == set(summary["sheets"])
    y = summary["metrics"]["Yala"]
    m = summary["metrics"]["Maha"]
    assert (y["programmes"], y["completed"], y["questionnaires"], y["reported"]) == (
        40,
        27,
        959,
        25,
    )
    assert y["stages"]["Tabulation"] == {
        "Completed": 8,
        "In Progress": 8,
        "Unreported": 24,
    }
    assert y["stages"]["Field Programme"]["Not Completed"] == 13
    assert (
        y["stages"]["Collecting"]["Completed"]
        == y["stages"]["Checking"]["Completed"]
        == 17
    )
    assert y["stages"]["Analysis"] == {"Unreported": 40}
    assert (
        m["programmes"],
        m["completed"],
        m["questionnaires"],
        m["stages"]["Analysis"]["Completed"],
    ) == (43, 43, 1661, 42)
    assert any(i["original"] == 40 and i["normalized"] == 43 for i in summary["issues"])
    assert (
        c.get("/api/workspace/" + seasons["2026 Yala"]).json()["metrics"]["programmes"]
        == 0
    )


def test_approve_repeat_export_and_failure_recovery(ctx):
    c, seasons, key, raw = ctx
    downloaded = c.get(f"/api/imports/{key}/source")
    assert downloaded.is_success and downloaded.content == raw
    for _ in range(2):
        r = c.post(f"/api/imports/{key}/approve")
        assert r.status_code == 200, r.text
    assert c.post("/api/imports?filename=copy.xlsx", content=raw).json() == {
        "id": key,
        "state": "approved",
    }
    assert (
        c.post("/api/imports?filename=damaged.xlsx", content=b"damaged").status_code
        == 422
    )
    sid = seasons["2026 Yala"]
    snap = c.get("/api/workspace/" + sid).json()
    assert snap["metrics"]["questionnaires"] == 959
    assert len(snap["programmes"]) == 40
    assert len(snap["segments"]) > 100 and {x["kind"] for x in snap["entries"]} == {
        "trip",
        "attendance",
        "questionnaire",
        "sample",
        "accommodation",
    }
    report = c.get("/api/export/" + sid, params={"status": "Completed"})
    ws = openpyxl.load_workbook(BytesIO(report.content)).active
    assert len(list(ws.values)[5:]) == 27
    assert sum(r[5] or 0 for r in list(ws.values)[5:]) == 959


def test_edit_reopen_stale_guard_and_reschedule(ctx):
    c, seasons, key, _ = ctx
    assert c.post(f"/api/imports/{key}/approve").is_success
    sid = seasons["2026 Yala"]
    snap = c.get("/api/workspace/" + sid).json()
    p = snap["programmes"][0]
    changes = dict(
        stage="Field Programme",
        status="Returned for Correction",
        version=p["version"],
        reason="Verify field return",
    )
    assert c.post("/api/programmes/" + p["id"] + "/transition", json=changes).is_success
    assert (
        c.post("/api/programmes/" + p["id"] + "/transition", json=changes).status_code
        == 409
    )
    seg = next(s for s in snap["segments"] if s["kind"] == "planned")
    body = dict(
        start="2027-01-11",
        end="2027-01-12",
        version=seg["version"],
        reason="Revised field visit",
    )
    assert (
        c.put(
            "/api/segments/" + seg["id"], json={**body, "end": "2027-01-01"}
        ).status_code
        == 422
    )
    assert c.put("/api/segments/" + seg["id"], json=body).is_success
    assert c.put("/api/segments/" + seg["id"], json=body).status_code == 422
    assert any(x["action"] == "reschedule" for x in c.get("/api/audit").json())


def test_auth(ctx):
    _, seasons, key, _ = ctx
    with TestClient(app.app, headers=HEAD) as client:
        assert client.get("/api/workspace/" + seasons["2026 Yala"]).status_code == 401
        assert client.post(
            "/api/login",
            json={"username": "viewer", "password": "another-test-password"},
        ).is_success
        assert (
            client.post("/api/seasons", json={"name": "Future season"}).status_code
            == 403
        )
        assert client.get("/api/imports").status_code == 403
        assert client.get(f"/api/imports/{key}/source").status_code == 403
        assert client.get("/api/export/" + seasons["2026 Yala"]).status_code == 200


def test_reports_and_register_validation(ctx):
    c, seasons, key, _ = ctx
    assert c.post(f"/api/imports/{key}/approve").is_success
    sid = seasons["2026 Yala"]
    for kind in (
        "season",
        "district",
        "crop",
        "attendance",
        "days",
        "collection",
        "sample",
        "trips",
        "delay",
        "analysis",
        "publication",
        "accommodation",
        "quality",
    ):
        response = c.post(f"/api/seasons/{sid}/reports/screen", json={"kind": kind})
        assert response.is_success, response.text
        result = response.json()
        assert all(len(row) == len(result["columns"]) for row in result["rows"])
    report = c.post(f"/api/seasons/{sid}/reports/xlsx", json={"kind": "district"})
    assert report.is_success
    ws = openpyxl.load_workbook(BytesIO(report.content)).active
    assert sum(row[3] or 0 for row in list(ws.values)[7:]) == 959
    pdf = c.post(f"/api/seasons/{sid}/reports/pdf", json={"kind": "crop"})
    assert pdf.content.startswith(b"%PDF-")
    endpoint = f"/api/seasons/{sid}/entries"
    assert (
        c.post(
            endpoint,
            json={
                "kind": "sample",
                "label": "Invalid allocation",
                "fields": {"target": -1},
            },
        ).status_code
        == 422
    )
    valid = {
        "kind": "sample",
        "label": "Test allocation",
        "fields": {
            "instructor_area": "Test area",
            "location": "Test district",
            "record_type": "detail",
            "target": 10,
            "verified_completed": 12,
        },
    }
    assert c.post(endpoint, json=valid).is_success
    sample = c.post(
        f"/api/seasons/{sid}/reports/screen",
        json={"kind": "sample", "query": "Test area"},
    ).json()
    assert sample["rows"][0][-1] == 120
    bad = {
        "kind": "attendance",
        "label": "Unverified day",
        "fields": {
            "officer": "Test officer",
            "record_type": "detail",
            "attendance_dates": ["2026-12-01"],
        },
    }
    assert c.post(endpoint, json=bad).status_code == 422


def test_conflicting_source_keeps_office_value(ctx):
    from copy import deepcopy
    from coc_connect.service import approve

    c, seasons, key, _ = ctx
    sid = seasons["2026 Yala"]
    c.post(f"/api/imports/{key}/approve")
    with app.engine.begin() as tx:
        old = (
            tx.execute(db.select(db.batches).where(db.batches.c.id == key))
            .mappings()
            .one()
        )
        preview = deepcopy(old.preview)
        p = next(p for p in preview["programmes"] if p["season"] == "Yala")
        p["questionnaires"] = 300
        # Only exercise the changed mapping. Missing other rows must be retained.
        preview.update(programmes=[p], entries=[], segments=[], issues=[])
        bid = db.uid()
        tx.execute(
            db.batches.insert().values(
                id=bid,
                hash="isolated-change-fixture",
                filename="test.xlsx",
                state="preview",
                created=db.now(),
                creator=old.creator,
                snapshot=b"test fixture",
                preview=preview,
            )
        )
        approve(tx, bid, old.creator)
    snap = c.get("/api/workspace/" + sid).json()
    assert (
        snap["metrics"]["programmes"] == 40 and snap["metrics"]["questionnaires"] == 959
    )
    assert any(
        i["batch"] == bid and "Source changed" in i["message"]
        for i in c.get("/api/issues").json()
    )



def test_actual_correction_preserves_source_and_history(ctx):
    c, seasons, _, _ = ctx
    url = "/api/workspace/" + seasons["2026 Yala"]
    before = c.get(url).json()["segments"]
    actual = next(row for row in before if row["kind"] == "actual")
    planned = next(row for row in before if row["kind"] == "planned")
    body = dict(start=actual["start"], end=actual["end"], progress=61,
                version=actual["version"], reason="Verified field evidence")
    endpoint = "/api/segments/" + actual["id"]
    assert c.put(endpoint + "/actual", json={**body, "progress":101}).status_code == 422
    assert c.put("/api/segments/" + planned["id"] + "/actual",
                 json={**body, "version":planned["version"]}).status_code == 422
    corrected = c.put(endpoint + "/actual", json=body)
    assert corrected.is_success, corrected.text
    assert c.put(endpoint + "/actual", json=body).status_code == 409
    assert c.put(endpoint + "/actual", json={
        **body, "version":corrected.json()["version"], "progress":None,
        "reason":"Measured percentage retracted after review"
    }).is_success
    after = next(row for row in c.get(url).json()["segments"] if row["id"] == actual["id"])
    assert after["baseline"] == actual["baseline"] and after["progress"] is None
    history = c.get(endpoint + "/history").json()
    assert any(row["reason"] == body["reason"] and row["after"]["progress"] == 61 for row in history)


def test_office_register_lifecycle_and_evidence(ctx):
    c, seasons, _, _ = ctx
    sid = seasons["2026 Yala"]
    create_url = f"/api/seasons/{sid}/entries"

    def create(kind, **fields):
        result = c.post(create_url, json={"kind":kind, "label":f"QA {kind}",
                                         "fields":{"record_type":"detail", **fields}})
        assert result.is_success, result.text
        return result.json()["id"]

    trip = create("trip", locations=["Ampara"], planned_dates=["2026-12-08"],
                  planned_officers=["QA field officer"], actual_dates=["2026-12-09"],
                  vehicles=["QA-1234"])
    records = {
        "trip": trip,
        "sample": create("sample", trip_id=trip, target=8, verified_completed=6),
        "questionnaire": create("questionnaire", trip_id=trip, entries=[{"crop":"Paddy", "count":6}]),
        "attendance": create("attendance", trip_id=trip, officer="QA field officer",
                             attendance_dates=["2026-12-09"], verification_note="Signed field sheet"),
        "accommodation": create("accommodation", recorded_rooms=8, verified_availability=3,
                                availability_date="2026-12-08", bookings=[{"trip_id":trip,
                                "rooms":2, "status":"Confirmed", "start":"2026-12-08", "end":"2026-12-09"}]),
    }
    workspace = "/api/workspace/" + sid
    saved = {row["id"]:row for row in c.get(workspace).json()["entries"]}
    for kind, key in reversed(records.items()):
        row = saved[key]
        edit = dict(kind=kind, label=row["label"]+" revised", fields=row["fields"],
                    reason="Verified entry", version=row["version"])
        assert c.put(f"/api/entries/{key}", json=edit).is_success
        assert c.put(f"/api/entries/{key}", json=edit).status_code == 409
        archive = c.post(f"/api/archive/register/{key}",
                         json={"version":row["version"]+1, "reason":"QA cleanup"})
        assert archive.is_success, archive.text
    assert not set(records.values()).intersection(row["id"] for row in c.get(workspace).json()["entries"])

    programme = c.get(workspace).json()["programmes"][0]["id"]
    payload = b"%PDF-" + bytes(range(256)) * 350
    attachment = c.post(f"/api/programmes/{programme}/attachments?filename=evidence.pdf", content=payload,
                        headers={"Content-Type":"application/pdf", **HEAD})
    assert attachment.is_success, attachment.text
    assert c.get("/api/attachments/" + attachment.json()["id"]).content == payload
