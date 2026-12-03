from fastapi.testclient import TestClient

from coc_connect import app
from coc_connect import database as db


def test_new_workspace_can_start_without_the_operational_workbook(tmp_path, monkeypatch):
    monkeypatch.setenv("COC_WORKBOOK_PATH", str(tmp_path / "absent.xlsx"))
    engine = db.connect("sqlite:///" + (tmp_path / "workspace.sqlite3").as_posix())
    monkeypatch.setattr(app, "engine", engine)
    try:
        with TestClient(app.app, headers={"x-coc-request": "workspace"}) as client:
            assert client.get("/").is_success
            assert client.get("/static/app.js").is_success
            account = {"username": "setup-admin", "password": "example-setup-password"}
            token = app.app.state.setup_key
            created = client.post("/api/setup", json={**account, "token": token})
            assert created.is_success, created.text
            assert client.post("/api/login", json=account).is_success
            me = client.get("/api/me").json()
            assert me["bundled_workbook_available"] is False
            assert me["role"] == "System Administrator"
            assert client.post("/api/imports/bundled/preview").status_code == 404

            season = me["seasons"][0]["id"]
            baseline = client.get(f"/api/workspace/{season}").json()
            assert baseline["metrics"]["programmes"] == 0
    finally:
        engine.dispose()
