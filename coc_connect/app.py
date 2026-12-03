import argparse
import getpass
import hashlib
import hmac
import os
import secrets
import threading
import time
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone, date
from io import BytesIO
from pathlib import Path
from urllib.parse import quote

import openpyxl
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from sqlalchemy.exc import IntegrityError
from starlette.concurrency import run_in_threadpool
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import database as db
from . import relations
from . import office
from . import reporting, sop
from .config import workbook_path
from .database import select
from .workbook.ingest import LocalExcelAdapter, measure
from .service import approve, create_programme, programme_values, reschedule, schedule_batch, snapshot

ROOT = Path(__file__).resolve().parent
engine = db.connect()


@asynccontextmanager
async def lifespan(app):
    db.migrate(engine)
    with engine.connect() as c:
        if not c.scalar(select(db.users.c.id).limit(1)):
            app.state.setup_key = secrets.token_urlsafe(32)
            print(
                "First administrator setup: http://127.0.0.1:"
                + os.getenv("COC_PORT", "8000")
                + "/#setup="
                + app.state.setup_key,
                flush=True,
            )
    yield


app = FastAPI(title="COC Connect", version="1.0", lifespan=lifespan)
app.add_middleware(
    TrustedHostMiddleware,
    allowed_hosts=os.getenv("ALLOWED_HOSTS", "localhost,127.0.0.1,testserver").split(
        ","
    ),
)
app.mount("/static", StaticFiles(directory=ROOT / "static"), name="static")
attempts = {}
auth_lock = threading.Lock()
import_lock = threading.Lock()


def hash_password(password, salt=None):
    salt = salt or secrets.token_hex(16)
    return (
        salt
        + "."
        + hashlib.scrypt(
            password.encode(),
            salt=bytes.fromhex(salt),
            n=2**15,
            r=8,
            p=1,
            maxmem=64 * 1024 * 1024,
        ).hex()
    )


def new_user(c, username, password, role):
    if len(password) < 12:
        raise ValueError("Use at least 12 characters for the password.")
    role_id = c.scalar(select(db.roles.c.id).where(db.roles.c.name == role))
    if not role_id:
        raise ValueError("Unknown role.")
    user = db.uid()
    c.execute(
        db.users.insert().values(
            id=user,
            username=username.strip().lower(),
            password_hash=hash_password(password),
            role=role_id,
        )
    )
    return user


def auth(c, req, permission=None):
    digest = hashlib.sha256(req.cookies.get("coc_session", "").encode()).hexdigest()
    u = (
        c.execute(
            select(
                db.users.c.id,
                db.users.c.username,
                db.roles.c.name.label("role"),
                db.roles.c.permissions,
            )
            .select_from(db.sessions.join(db.users).join(db.roles))
            .where(db.sessions.c.digest == digest, db.sessions.c.expires > db.now())
        )
        .mappings()
        .first()
    )
    if not u:
        raise HTTPException(401, "Sign in to your workspace.")
    if permission and permission not in u.permissions:
        raise HTTPException(403, "Your role does not permit this action.")
    return u


@app.middleware("http")
async def protect(req, call_next):
    if (
        req.method not in ("GET", "HEAD", "OPTIONS")
        and req.headers.get("x-coc-request") != "workspace"
    ):
        return JSONResponse({"detail": "Workspace request header required."}, 403)
    r = await call_next(req)
    r.headers.update(
        {
            "X-Content-Type-Options": "nosniff",
            "X-Frame-Options": "DENY",
            "Referrer-Policy": "same-origin",
            "Cache-Control": "no-store",
            "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
        }
    )
    return r


@app.exception_handler(ValueError)
async def invalid(req, exc):
    return JSONResponse({"detail": str(exc)}, 422)


@app.exception_handler(IntegrityError)
async def conflict(req, exc):
    return JSONResponse(
        {"detail": "Record already exists or conflicts with a related record."}, 409
    )


class Login(BaseModel):
    username: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=1, max_length=512)


class Account(Login):
    role: str


class Named(BaseModel):
    name: str = Field(min_length=1, max_length=120, pattern=r".*\S.*")


class Edit(BaseModel):
    version: int = Field(ge=1)
    reason: str = Field(min_length=1, max_length=2000, pattern=r".*\S.*")


class Programme(BaseModel):
    crop: str = Field(min_length=1, max_length=120, pattern=r".*\S.*")
    district: str = Field(min_length=1, max_length=120, pattern=r".*\S.*")
    area_type: str = Field(default="district", pattern="^(district|region)$")
    category: str = Field(default="", max_length=120)
    unit: str = Field(default="", max_length=120)
    irrigation: str = Field(default="", max_length=120)
    officer: str = Field(default="", max_length=120)
    questionnaires: int | None = Field(default=None, ge=0, le=10000000)


class ProgrammeEdit(Programme, Edit):
    pass


class Transition(Edit):
    stage: str
    status: str


class Schedule(Edit):
    start: date
    end: date


class ActualRangeEdit(Schedule):
    progress: int | None = Field(default=None, ge=0, le=100)


class Register(BaseModel):
    kind: str = Field(pattern="^(trip|sample|attendance|accommodation|questionnaire)$")
    label: str = Field(min_length=1, max_length=240, pattern=r".*\S.*")
    fields: dict


class RegisterEdit(Register, Edit):
    pass


@app.get("/")
def home():
    return FileResponse(ROOT / "static/index.html")


@app.post("/api/login")
def login(req: Request, body: Login, response: Response):
    key = req.client.host if req.client else "local"
    with auth_lock:
        cutoff = time.monotonic() - 300
        for k in list(attempts):
            attempts[k] = [i for i in attempts[k] if i > cutoff]
            if not attempts[k]:
                del attempts[k]
        if len(attempts.get(key, [])) >= 10:
            raise HTTPException(429, "Try again in five minutes.")
        attempts.setdefault(key, []).append(time.monotonic())
    with engine.begin() as c:
        u = (
            c.execute(
                select(db.users).where(
                    db.users.c.username == body.username.strip().lower()
                )
            )
            .mappings()
            .first()
        )
        stored = u.password_hash if u else "00" * 16 + "." + "00" * 64
        if (
            not hmac.compare_digest(
                stored, hash_password(body.password, stored.split(".")[0])
            )
            or not u
        ):
            raise HTTPException(401, "Incorrect username or password.")
        token = secrets.token_urlsafe(40)
        c.execute(db.sessions.delete().where(db.sessions.c.expires <= db.now()))
        c.execute(
            db.sessions.insert().values(
                user_id=u.id,
                digest=hashlib.sha256(token.encode()).hexdigest(),
                expires=(datetime.now(timezone.utc) + timedelta(hours=8)).isoformat(
                    timespec="seconds"
                ),
            )
        )
        response.set_cookie(
            "coc_session",
            token,
            max_age=28800,
            httponly=True,
            secure=os.getenv("COOKIE_SECURE") == "1",
            samesite="strict",
        )
    with auth_lock:
        attempts.pop(key, None)
    return {"signed_in": True}


class Setup(Login):
    token: str


@app.post("/api/setup")
def setup(b: Setup, req: Request):
    with auth_lock, engine.begin() as c:
        token = getattr(app.state, "setup_key", None)
        if (
            not token
            or not secrets.compare_digest(token, b.token)
            or c.scalar(select(db.users.c.id).limit(1))
        ):
            raise HTTPException(403, "Administrator setup is unavailable.")
        new_user(c, b.username, b.password, "System Administrator")
        app.state.setup_key = None
    return {"created": True}


@app.post("/api/logout")
def logout(req: Request, response: Response):
    with engine.begin() as c:
        c.execute(
            db.sessions.delete().where(
                db.sessions.c.digest
                == hashlib.sha256(
                    req.cookies.get("coc_session", "").encode()
                ).hexdigest()
            )
        )
    response.delete_cookie("coc_session")
    return {"signed_in": False}


@app.get("/api/me")
def me(req: Request):
    with engine.connect() as c:
        return dict(
            **auth(c, req),
            bundled_workbook_available=workbook_path().is_file(),
            seasons=c.execute(select(db.seasons).order_by(db.seasons.c.name.desc()))
            .mappings()
            .all(),
        )


@app.get("/api/workspace/{sid}")
def workspace(sid: str, req: Request):
    with engine.connect() as c:
        auth(c, req)
        return snapshot(c, sid)


def lock_version(c, t, key, body):
    old = c.execute(select(t).where(t.c.id == key).with_for_update()).mappings().first()
    if not old or old.get("archived"):
        raise HTTPException(404, "Record unavailable.")
    if (
        c.execute(
            t.update()
            .where(t.c.id == key, t.c.version == body.version)
            .values(version=body.version + 1)
        ).rowcount
        != 1
    ):
        raise HTTPException(
            409, "A colleague updated this record. Refresh and review their changes."
        )
    return old


@app.post("/api/seasons/{sid}/programmes")
def add_programme(sid: str, b: Programme, req: Request):
    with engine.begin() as c:
        u = auth(c, req, "programme")
        k = create_programme(c, b.model_dump(), sid)
        db.log(c, u.id, "create", "programme", k, after=b.model_dump())
        return {"id": k}


@app.put("/api/programmes/{key}")
def edit_programme(key: str, b: ProgrammeEdit, req: Request):
    with engine.begin() as c:
        u = auth(c, req, "programme")
        old = lock_version(c, db.programmes, key, b)
        vals = programme_values(c, b.model_dump())
        c.execute(
            db.programmes.update().where(db.programmes.c.id == key).values(**vals)
        )
        db.log(c, u.id, "edit", "programme", key, dict(old), vals, b.reason)
        return {"id": key}


@app.post("/api/programmes/{key}/transition")
def transition(key: str, b: Transition, req: Request):
    with engine.begin() as c:
        u = auth(c, req, "workflow")
        lock_version(c, db.programmes, key, b)
        st = c.scalar(select(db.stages.c.id).where(db.stages.c.name == b.stage))
        if not st or b.status not in db.STATUSES:
            raise ValueError("Choose an available workflow stage and status.")
        where = (db.activities.c.programme == key) & (db.activities.c.stage == st)
        old = c.scalar(select(db.activities.c.status).where(where))
        if old is None:
            c.execute(
                db.activities.insert().values(programme=key, stage=st, status=b.status)
            )
        else:
            c.execute(db.activities.update().where(where).values(status=b.status))
        db.log(
            c,
            u.id,
            "transition",
            "programme",
            key,
            {b.stage: old},
            {b.stage: b.status},
            b.reason,
        )
        return {"id": key}


class ScheduleChange(Schedule):
    id: str


class ScheduleBatch(BaseModel):
    changes: list[ScheduleChange] = Field(min_length=1,max_length=500)


@app.post("/api/schedule/commit")
def commit_schedule(body:ScheduleBatch,req:Request):
    with engine.begin() as c:
        actor=auth(c,req,"schedule")
        return schedule_batch(c,[x.model_dump(mode="json") for x in body.changes],actor.id)


@app.put("/api/segments/{key}")
def schedule(key: str, b: Schedule, req: Request):
    with engine.begin() as c:
        return reschedule(
            c, key, b.model_dump(mode="json"), auth(c, req, "schedule").id
        )


@app.put("/api/segments/{key}/actual")
def correct_actual_range(key: str, b: ActualRangeEdit, req: Request):
    with engine.begin() as c:
        actor = auth(c, req, "workflow")
        old = lock_version(c, db.segments, key, b)
        if old.fields.get("kind") != "actual":
            raise ValueError("Choose an actual activity range.")
        if b.end < b.start or (old.fields.get("milestone") and b.start != b.end):
            raise ValueError("Check the dates. Milestones occupy one day.")
        values = b.model_dump(mode="json", include={"start", "end", "progress"})
        corrected = {**old.fields, **values}
        c.execute(db.segments.update().where(db.segments.c.id == key).values(fields=corrected))
        db.log(c, actor.id, "correct actual", "segment", key, old.fields, corrected, b.reason)
        return {"id": key, "version": b.version + 1, **values}


@app.post("/api/seasons/{sid}/entries")
def add_entry(sid: str, b: Register, req: Request):
    with engine.begin() as c:
        u = auth(c, req, "register")
        relations.validate(c, b.kind, b.fields, sid)
        k = db.uid()
        c.execute(db.entries.insert().values(id=k, season_id=sid, **b.model_dump()))
        relations.project(c, k, b.kind, b.fields)
        db.log(c, u.id, "create", b.kind, k, after=b.model_dump())
        return {"id": k}


@app.put("/api/entries/{key}")
def edit_entry(key: str, b: RegisterEdit, req: Request):
    with engine.begin() as c:
        u = auth(c, req, "register")
        old = lock_version(c, db.entries, key, b)
        relations.validate(c, b.kind, b.fields, old.season_id, old.fields)
        if b.kind != old.kind:
            raise ValueError("Register type cannot be changed.")
        c.execute(
            db.entries.update()
            .where(db.entries.c.id == key)
            .values(label=b.label, fields=b.fields)
        )
        relations.project(c, key, b.kind, b.fields)
        db.log(c, u.id, "edit", b.kind, key, dict(old), b.model_dump(), b.reason)
        return {"id": key}


@app.post("/api/archive/{kind}/{key}")
def archive(kind: str, key: str, b: Edit, req: Request):
    with engine.begin() as c:
        if kind not in ("programme", "register"):
            raise ValueError("Unknown register.")
        u = auth(c, req, kind)
        t = db.programmes if kind == "programme" else db.entries
        old = lock_version(c, t, key, b)
        c.execute(t.update().where(t.c.id == key).values(archived=1))
        db.log(c, u.id, "archive", kind, key, dict(old), {"archived": True}, b.reason)
        return {"id": key}


def stage_file(content, filename, user):
    from fastapi.encoders import jsonable_encoder

    if not filename.lower().endswith(".xlsx") or len(content) > 12_000_000:
        raise ValueError("Choose an XLSX workbook under 12 MB.")
    digest = hashlib.sha256(content).hexdigest()
    with engine.begin() as c:
        existing = (
            c.execute(
                select(db.batches.c.id, db.batches.c.state).where(
                    db.batches.c.hash == digest
                )
            )
            .mappings()
            .first()
        )
        if existing:
            return dict(existing)
    try:
        preview = jsonable_encoder(LocalExcelAdapter().preview(content))
    except (ValueError, HTTPException):
        raise
    except Exception as exc:
        raise ValueError(
            "Workbook could not be parsed. Verify its format and worksheet mappings."
        ) from exc
    with engine.begin() as c:
        k = db.uid()
        c.execute(
            db.batches.insert().values(
                id=k,
                filename=Path(filename).name[:240],
                hash=digest,
                state="preview",
                created=db.now(),
                creator=user,
                snapshot=content,
                preview=preview,
            )
        )
        db.log(c, user, "preview", "import", k, after={"hash": digest})
        return {"id": k, "state": "preview"}


@app.post("/api/imports")
async def upload(req: Request, filename: str):
    with engine.connect() as c:
        user = auth(c, req, "import").id
    if not import_lock.acquire(False):
        raise HTTPException(409, "Another preview is being prepared.")
    try:
        data = bytearray()
        async for chunk in req.stream():
            if len(data) + len(chunk) > 12_000_000:
                raise HTTPException(413, "Maximum workbook size is 12 MB.")
            data.extend(chunk)
        return await run_in_threadpool(stage_file, bytes(data), filename, user)
    finally:
        import_lock.release()


@app.get("/api/imports")
def history(req: Request):
    with engine.connect() as c:
        auth(c, req, "import")
        return (
            c.execute(
                select(
                    db.batches.c.id,
                    db.batches.c.filename,
                    db.batches.c.state,
                    db.batches.c.created,
                    db.batches.c.approved,
                    db.batches.c.hash,
                ).order_by(db.batches.c.created.desc())
            )
            .mappings()
            .all()
        )


@app.get("/api/imports/{key}")
def preview(key: str, req: Request):
    with engine.connect() as c:
        auth(c, req, "import")
        b = c.execute(
            select(db.batches.c.preview, db.batches.c.state).where(
                db.batches.c.id == key
            )
        ).first()
        if not b:
            raise HTTPException(404)
        return dict(**b.preview, state=b.state)


@app.get("/api/imports/{key}/source")
def download_source(key: str, req: Request):
    with engine.connect() as c:
        auth(c, req, "import")
        row = c.execute(
            select(db.batches.c.filename, db.batches.c.snapshot).where(db.batches.c.id == key)
        ).first()
        if not row:
            raise HTTPException(404, "Workbook snapshot unavailable.")
        return Response(
            row.snapshot,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": "attachment; filename*=UTF-8''" + quote(row.filename, safe="")},
        )


@app.post("/api/imports/{key}/approve")
def commit(key: str, req: Request):
    with engine.begin() as c:
        approve(c, key, auth(c, req, "import").id)
    return {"state": "approved"}


@app.get("/api/issues")
def quality(req: Request):
    with engine.connect() as c:
        auth(c, req)
        return c.execute(select(db.issues)).mappings().all()


@app.post("/api/issues/{key}/resolve")
def resolve(key: str, b: Named, req: Request):
    with engine.begin() as c:
        u = auth(c, req, "import")
        if (
            c.execute(
                db.issues.update()
                .where(db.issues.c.id == key, db.issues.c.state == "Open")
                .values(state="Reviewed", resolution=b.name)
            ).rowcount
            != 1
        ):
            raise HTTPException(409, "Issue already reviewed or unavailable.")
        db.log(
            c,
            u.id,
            "review",
            "issue",
            key,
            {"state": "Open"},
            {"state": "Reviewed"},
            b.name,
        )
        return {"state": "Reviewed"}


@app.get("/api/audit")
def audit(req: Request):
    with engine.connect() as c:
        auth(c, req, "admin")
        return (
            c.execute(
                select(db.audit, db.users.c.username)
                .join(db.users)
                .order_by(db.audit.c.at.desc())
                .limit(500)
            )
            .mappings()
            .all()
        )


@app.post("/api/users")
def user(b: Account, req: Request):
    with engine.begin() as c:
        actor = auth(c, req, "admin")
        k = new_user(c, b.username, b.password, b.role)
        db.log(
            c,
            actor.id,
            "create",
            "account",
            k,
            after={"username": b.username, "role": b.role},
        )
        return {"id": k}


@app.post("/api/seasons")
def season(b: Named, req: Request):
    with engine.begin() as c:
        actor = auth(c, req, "admin")
        k = db.uid()
        c.execute(db.seasons.insert().values(id=k, name=b.name.strip()))
        db.log(c, actor.id, "create", "season", k, after=b.name)
        return {"id": k}


@app.get("/api/export/{sid}")
def export(
    sid: str,
    req: Request,
    stage: str = "Field Programme",
    status: str = "",
    query: str = "",
    category: str = "",
    district: str = "",
    irrigation: str = "",
    unit: str = "",
    officer: str = "",
):
    with engine.connect() as c:
        auth(c, req, "export")
        s = snapshot(c, sid)
        season = c.scalar(select(db.seasons.c.name).where(db.seasons.c.id == sid))
    rows = [
        p
        for p in s["programmes"]
        if (not status or p["statuses"].get(stage) == status)
        and query.lower()
        in " ".join(
            str(p.get(k) or "")
            for k in ("crop", "district", "category", "unit", "officer")
        ).lower()
        and all(
            not v or p.get(k) == v
            for k, v in {
                "category": category,
                "district": district,
                "irrigation": irrigation,
                "unit": unit,
                "officer": officer,
            }.items()
        )
    ]
    book = openpyxl.Workbook()
    ws = book.active
    ws.title = "Programme report"
    for row in [
        ["COC Connect", season],
        ["Generated UTC", db.now()],
        ["Validated snapshot", s["freshness"]],
        ["Filters", str(dict(req.query_params))],
        [
            "Crop",
            "Category",
            "District / region",
            "Unit",
            "Irrigation",
            "Questionnaires",
            stage,
            "Source",
        ],
        *[
            [
                p["crop"],
                p["category"],
                p["district"],
                p["unit"],
                p["irrigation"],
                p["questionnaires"],
                p["statuses"].get(stage),
                p["source"],
            ]
            for p in rows
        ],
    ]:
        ws.append(row)
        for cell in ws[ws.max_row]:
            if isinstance(cell.value, str):
                cell.data_type = "s"
    ws.freeze_panes = "A6"
    ws.auto_filter.ref = f"A5:H{ws.max_row}"
    for cell in ws[5]:
        ws.column_dimensions[cell.column_letter].width = 25
    output = BytesIO()
    book.save(output)
    return Response(
        output.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": "attachment; filename=COC-programme-report.xlsx"
        },
    )


@app.post("/api/imports/bundled/preview")
def bundled_preview(req: Request):
    with engine.connect() as c:
        actor = auth(c, req, "import")
    source = workbook_path()
    if not source.is_file():
        raise HTTPException(404, "Upload the workbook in Data Synchronization.")
    if not import_lock.acquire(False):
        raise HTTPException(409, "Another preview is being prepared.")
    try:
        return stage_file(source.read_bytes(), source.name, actor.id)
    finally:
        import_lock.release()


office.register(app, lambda: engine, auth)
reporting.register(app, lambda: engine, auth)
sop.register(app, lambda: engine, auth)

if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cmds = cli.add_subparsers(dest="cmd", required=True)
    cmds.add_parser("migrate")
    a = cmds.add_parser("create-admin")
    a.add_argument("username")
    a = cmds.add_parser("preview")
    a.add_argument("path", type=Path)
    a.add_argument("--as-user", required=True)
    args = cli.parse_args()
    db.migrate(engine)
    if args.cmd == "create-admin":
        with engine.begin() as c:
            new_user(
                c,
                args.username,
                getpass.getpass("Administrator password (12+ characters): "),
                "System Administrator",
            )
    elif args.cmd == "preview":
        with engine.connect() as c:
            user = c.scalar(
                select(db.users.c.id)
                .join(db.roles)
                .where(
                    db.users.c.username == args.as_user,
                    db.roles.c.name == "System Administrator",
                )
            )
        if not user:
            cli.error("Choose an existing administrator.")
        print(stage_file(args.path.read_bytes(), args.path.name, user))
