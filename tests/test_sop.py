from contextlib import ExitStack
from urllib.parse import urlsplit

import pytest
from fastapi.testclient import TestClient

from coc_connect import app, cropix
from coc_connect import database as db


@pytest.fixture()
def office(tmp_path, monkeypatch):
    engine = db.connect("sqlite:///" + (tmp_path / "sop.sqlite3").as_posix())
    monkeypatch.setattr(app, "engine", engine)
    with ExitStack() as clients:
        def client():
            return clients.enter_context(TestClient(app.app, headers={"x-coc-request": "workspace"}))

        coordinator, reviewer, other = client(), client(), client()
        password = "qa-only-setup-password"
        with engine.begin() as c:
            app.new_user(c,"coordinator",password,"System Administrator")
            app.new_user(c,"reviewer",password,"Supervisor")
            app.new_user(c,"outside",password,"Management Viewer")
        for connection, username in ((coordinator,"coordinator"),(reviewer,"reviewer"),(other,"outside")):
            assert connection.post("/api/login",json={"username":username,"password":password}).is_success
        identity = coordinator.get("/api/me").json()
        season = identity["seasons"][0]["id"]
        yield coordinator,reviewer,other,season
    engine.dispose()


def created(client, season, track, **fields):
    return check(client.post(f"/api/seasons/{season}/sop",json={"track":track,"title":"Office QA",**fields}))["id"]


def check(response):
    assert response.is_success, response.text
    return response.json()


def draft(client, path, fields, version=0, edit=0):
    return check(client.put(path+"/draft",json={"fields":fields,"version":version,"edit":edit}))


def advance(client, path, revision, action, comment=""):
    return client.post(path+"/action",json={"version":revision["version"],"edit":revision["edit"],
                                           "action":action,"comment":comment})


def test_coc_approvals_and_immutable_versioned_evidence(office):
    coordinator,reviewer,other,season = office
    identifier = created(coordinator,season,"coc")
    case = "/api/sop/"+identifier
    sample = case+"/sample"
    schedule = case+"/schedule"
    staff = check(coordinator.get(case))["staff"]
    officer = next(user["id"] for user in staff if user["username"] == "reviewer")

    assert other.get(case).status_code == 404
    assert check(other.get(f"/api/seasons/{season}/sop?track=coc"))["cases"] == []
    assert coordinator.get(sample+"/cropix").json()["available"]
    assert coordinator.get(schedule+"/cropix").status_code == 404
    for step in (sample,schedule):
        check(coordinator.put(step+"/assignment",json={
            "reviewer":officer,"reason":"Designated reviewer for the season","due":"2027-01-12"
        }))
    check(coordinator.put(sample+"/assignment",json={
        "reviewer":officer,"reason":"Updated due date for the season","due":"2027-01-23"
    }))
    assert reviewer.get(case).is_success
    sample_fields = dict(source="Approved CROPIX export",method="Reference to stratification sheet",
                         rows=[dict(district="Ampara",ai_range="AI-A",area="15.25",sample="3")])
    first = draft(coordinator,sample,sample_fields)
    planning = draft(coordinator,schedule,dict(schedule="Trip 001",team="Named survey team"))
    blocked = advance(coordinator,schedule,planning,"submit")
    assert blocked.status_code == 422 and "sample" in blocked.json()["detail"]
    pdf = b"%PDF-1.7 example evidence"
    uploaded = check(coordinator.post(sample+"/evidence?filename=source.pdf&version=1",content=pdf))
    file = "/api/sop/evidence/"+uploaded["id"]+"/download"
    assert other.get(file).status_code == 404
    assert reviewer.get(file).content == pdf
    check(advance(coordinator,sample,first,"submit"))
    assert check(reviewer.get(f"/api/seasons/{season}/sop?track=coc"))["cases"][0]["my_reviews"] == 1
    assert advance(coordinator,sample,first,"approve").status_code == 403
    assert coordinator.put(sample+"/draft",json={**first,"fields":sample_fields}).status_code == 409
    assert advance(reviewer,sample,first,"return").status_code == 422
    check(advance(reviewer,sample,first,"return","Verify the district allocation."))

    revised = draft(coordinator,sample,{**sample_fields,"rows":[dict(district="Ampara",ai_range="AI-A",area="15.25",sample="4")]},
                    first["version"],first["edit"])
    assert revised["version"] == 2
    assert advance(reviewer,sample,first,"approve").status_code == 409
    check(advance(coordinator,sample,revised,"submit"))
    check(advance(reviewer,sample,revised,"approve"))
    check(advance(coordinator,schedule,planning,"submit"))
    check(advance(reviewer,schedule,planning,"approve"))
    detail = check(coordinator.get(case))
    stored = detail["steps"][0]["versions"]
    assert [(v["version"],v["state"],v["fields"]["rows"][0]["sample"]) for v in stored] == [
        (2,"Approved",4),(1,"Returned",3)
    ]
    assert stored[0]["files"] == [] and stored[1]["files"][0]["id"] == uploaded["id"]
    assert any(e["comment"] == "Updated due date for the season" and e["details"]["previous"]["due"] == "2027-01-12"
               for e in detail["events"])


def test_crop_cut_parallel_streams_and_voucher_gate(office):
    coordinator,reviewer,_,season = office
    case = "/api/sop/"+created(coordinator,season,"crop-cut")
    officer = next(user["id"] for user in check(coordinator.get(case))["staff"] if user["username"]=="reviewer")

    def record(step, **fields):
        path = case+"/"+step
        version = draft(coordinator,path,fields)
        check(advance(coordinator,path,version,"record"))

    record("sample",consent="Crop leader reference",source="CROPIX CSV",method="Supervisor sampling sheet",
           rows=[{"district":"Ampara","ai_range":"AI-A","aez":"DL1","sample":"2"}])
    record("dispatch",rows=[{"office":"Ampara","date":"2026-07-21","method":"Email","reference":"DD-18"}])
    record("collect",rows=[{"office":"Ampara","received":"2026-08-28","reference":"Box 9","count":"2"}])
    vouchers = case+"/vouchers"
    bad = draft(coordinator,vouchers,{"rows":[{"ref":"V-001","received":"2026-08-28","paid":"2026-09-02"}]})
    assert advance(coordinator,vouchers,bad,"record").status_code == 422
    fixed = draft(coordinator,vouchers,{"rows":[{"ref":"V-001","received":"2026-08-28","checked":"2026-08-29",
        "forwarded":"2026-08-30","paid":"2026-09-02","receipt":"Payment folio 7"}]},bad["version"],bad["edit"])
    check(advance(coordinator,vouchers,fixed,"record"))

    record("tabulate",worksheet="Tabulation sheet 1")
    record("cut_analysis",findings="Verified crop-cut worksheet")
    recheck = case+"/recheck"
    results = draft(coordinator,recheck,{"findings":"Rechecked both output sheets"})
    response = advance(coordinator,recheck,results,"record")
    assert response.status_code == 422 and "land factors" in response.json()["detail"]

    record("land_plan",schedule="Land-factor trip schedule")
    land = case+"/land_survey"
    invalid = draft(coordinator,land,{"method":"Land factor field sheet","rows":[
        {"plot":"P-5","surveyed":"2026-08-30","area":"10","empty":"12"}
    ]})
    assert advance(coordinator,land,invalid,"record").status_code == 422
    valid = draft(coordinator,land,{"method":"Land factor field sheet","rows":[
        {"plot":"P-5","surveyed":"2026-08-30","area":"10","empty":"1.25"}
    ]},invalid["version"],invalid["edit"])
    check(advance(coordinator,land,valid,"record"))
    record("land_analysis",findings="Approved land-factor calculation sheet")
    check(advance(coordinator,recheck,results,"record"))

    report = case+"/report"
    check(coordinator.put(report+"/assignment",json={"reviewer":officer,"reason":"Named report approver"}))
    submission = draft(coordinator,report,{"summary":"Combined verified results"})
    assert advance(coordinator,report,submission,"submit").status_code == 422
    check(coordinator.post(report+"/evidence?filename=final.pdf&version=1",content=b"%PDF-1.7 test"))
    check(advance(coordinator,report,submission,"submit"))
    check(advance(reviewer,report,submission,"approve","Approved for issue."))


def test_cropix_reference_dataset_capture(office, monkeypatch):
    coordinator,_,_,season = office
    case = "/api/sop/"+created(coordinator,season,"coc")
    sample = case+"/sample"
    upstream = "https://data.doa.gov.lk/cropix/api/v1/admin-divisions/districts?page=0&size=200"
    seen = []
    def fake(source,label,columns,_period):
        seen.append(urlsplit(source).hostname)
        return {"source":source,"label":label,"records":[{"id":1,"name":"Colombo","code":"1-1"}],"fetched":"2026-12-03"}
    monkeypatch.setattr(cropix,"fetch",fake)
    response = check(coordinator.get(sample+"/cropix?query=districts"))
    assert response["source"] == upstream and response["records"][0]["name"] == "Colombo"
    assert coordinator.get(sample+"/cropix?query=national_extent&category=../SECRET&season=1").status_code == 422
    before = draft(coordinator,sample,{"source":"DOA export","method":"Area-based selection"})
    captured = check(coordinator.post(sample+"/cropix",json={"query":"districts","parameters":{},"version":before["version"]}))
    file = check(coordinator.get(case))["steps"][0]["versions"][0]["files"][0]
    assert captured["rows"] == 1 and file["id"] == captured["id"] and file["mime"] == "application/json"
    assert seen == ["data.doa.gov.lk","data.doa.gov.lk"]
