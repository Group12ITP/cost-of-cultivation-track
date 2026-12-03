"""Season-scoped SOP workflows with versioned evidence and named reviewers."""

from datetime import date
import json
from decimal import Decimal, InvalidOperation
from io import BytesIO
from urllib.parse import quote, urlsplit
from zipfile import BadZipFile, ZipFile

from fastapi import HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import exists, or_, select

from . import cropix, database as db
from .sop_models import assignments, cases, events, evidence, revisions
from .sop_templates import TRACKS

DONE = {"Approved", "Recorded"}
FIELD_LIMIT = 1200
MAX_UPLOAD = 5_000_000
COORDINATOR = {"admin", "programme", "schedule"}


class NewCase(BaseModel):
    track: str
    title: str = Field(min_length=1, max_length=120, pattern=r".*\S.*")
    crop: str | None = Field(default=None, max_length=120)
    district: str | None = Field(default=None, max_length=120)
    programme_id: str | None = None


class Assignment(BaseModel):
    responsible: str | None = None
    reviewer: str | None = None
    due: date | None = None
    reason: str = Field(min_length=1, max_length=FIELD_LIMIT, pattern=r".*\S.*")


class Version(BaseModel):
    version: int = Field(ge=0)
    edit: int = Field(ge=0)


class Draft(Version):
    fields: dict


class CropixCapture(BaseModel):
    version: int = Field(ge=1)
    query: str
    parameters: dict[str, str]


class Action(Version):
    action: str
    comment: str = Field(default="", max_length=FIELD_LIMIT)


def can_create(user):
    return bool(COORDINATOR.intersection(user.permissions))


def can_review(permissions):
    return "sop_approve" in permissions or "admin" in permissions


def manages(user, case):
    return user.id == case.owner or "admin" in user.permissions


def scope(user):
    if "admin" in user.permissions:
        return True
    return or_(cases.c.owner == user.id, exists(select(assignments.c.id).where(
        assignments.c.case_id == cases.c.id,
        or_(assignments.c.responsible == user.id, assignments.c.reviewer == user.id),
    )))


def case_for(c, key, user, *, lock=False):
    statement = select(cases).where(cases.c.id == key, scope(user))
    if lock:
        statement = statement.with_for_update()
    result = c.execute(statement).mappings().first()
    if result is None:
        raise HTTPException(404, "Workflow case is unavailable.")
    return result


def definition(case, key):
    for item in TRACKS[case.track]:
        if item["key"] == key:
            return item
    raise HTTPException(404, "Workflow step is unavailable.")


def assigned(c, case, step):
    return c.execute(select(assignments).where(
        assignments.c.case_id == case.id, assignments.c.step == step,
    )).mappings().first() or {}


def latest(c, case, step):
    return c.execute(select(revisions).where(
        revisions.c.case_id == case.id, revisions.c.step == step,
    ).order_by(revisions.c.version.desc()).limit(1)).mappings().first()


def may_edit(user, case, assignment):
    return manages(user, case) or assignment.get("responsible") == user.id


def authorize_editor(user, case, assignment):
    if not may_edit(user, case, assignment):
        raise HTTPException(403, "This step is assigned to another officer.")


def check_version(current, body):
    expected = (current.version, current.edit) if current else (0, 0)
    if expected != (body.version, body.edit):
        raise HTTPException(409, "This version changed. Refresh the workflow and review the latest record.")


def record_event(c, user, case, action, step=None, revision=None, comment=None, details=None):
    c.execute(events.insert().values(
        actor=user.id, case_id=case.id, step=step, revision_id=revision,
        action=action, at=db.now(), comment=comment, details=details,
    ))
    db.log(c, user.id, action, "sop", case.id, after={
        "step": step, "revision": revision, "details": details,
    })


def value_for(value, spec):
    title, kind = spec["label"], spec["kind"]
    if value is None or value == "":
        return None
    if not isinstance(value, str) or len(value) > FIELD_LIMIT:
        raise ValueError(f"Enter a valid value for {title}.")
    value = value.strip()
    if not value:
        return None
    if kind == "date":
        try:
            return date.fromisoformat(value).isoformat()
        except ValueError:
            raise ValueError(f"Enter a valid date for {title}.") from None
    if kind in ("integer", "decimal"):
        try:
            number = Decimal(value)
        except InvalidOperation:
            raise ValueError(f"Enter a number for {title}.") from None
        if not number.is_finite() or not 0 <= number <= 10**10:
            raise ValueError(f"Enter a non-negative number for {title}.")
        if kind == "integer":
            if number != number.to_integral_value():
                raise ValueError(f"Enter a whole number for {title}.")
            return int(number)
        if number.as_tuple().exponent < -8:
            raise ValueError(f"Use at most eight decimal places for {title}.")
        return format(number, "f")
    if kind == "choice" and value not in spec["choices"]:
        raise ValueError(f"Choose a listed value for {title}.")
    if kind == "url":
        parsed = urlsplit(value)
        if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username or parsed.password:
            raise ValueError(f"Enter an HTTP or HTTPS link for {title}.")
    return value


def parse_values(data, specs):
    if not isinstance(data, dict):
        raise ValueError("Enter structured workflow data.")
    return {spec["key"]: parsed for spec in specs
            if (parsed := value_for(data.get(spec["key"]), spec)) is not None}


def collect_draft(data, item):
    result = parse_values(data, item["fields"])
    if item["register"]:
        rows = data.get("rows", [])
        if not isinstance(rows, list) or len(rows) > 500:
            raise ValueError("Enter up to 500 register rows per case step.")
        result["rows"] = [checked for row in rows
                         if (checked := parse_values(row, item["register"]["columns"]))]
    return result


def require_fields(data, specs):
    for spec in specs:
        if spec["required"] and spec["key"] not in data:
            raise ValueError(f"Enter {spec['label']} before submitting or recording this step.")


def ready(c, case, item, row):
    for previous in item["after"]:
        ancestor = latest(c, case, previous)
        if not ancestor or ancestor.state not in DONE:
            raise ValueError("Complete “" + definition(case, previous)["title"] + "” first.")
    fields = row.fields
    require_fields(fields, item["fields"])
    rows = fields.get("rows", [])
    if item["key"] in {"sample", "dispatch", "land_survey"} and not rows:
        raise ValueError("Add the supporting register rows before completing this step.")
    if item["register"]:
        for index, record in enumerate(rows, 1):
            try:
                require_fields(record, item["register"]["columns"])
                if item["key"] == "land_survey" and {"area", "empty"} <= record.keys():
                    if Decimal(record["empty"]) > Decimal(record["area"]):
                        raise ValueError("Measured empty area cannot exceed selected area.")
                if item["key"] == "vouchers":
                    for later, earlier in (("checked", "received"), ("forwarded", "checked"), ("paid", "forwarded")):
                        if later in record and (earlier not in record or record[later] < record[earlier]):
                            raise ValueError("Voucher checks, forwarding and payment dates must follow receipt in order.")
                    if record.get("paid") and not record.get("receipt"):
                        raise ValueError("Enter the evidence reference for the confirmed payment.")
            except ValueError as error:
                raise ValueError(f"Register row {index}. {error}") from None
    if item["evidence"] and not c.scalar(select(evidence.c.id).where(
        evidence.c.revision_id == row.id
    ).limit(1)):
        raise ValueError("Attach the output file to this version before submitting.")


def summary(case, steps, step_revisions, step_assignments, user):
    states = [step_revisions.get(s["key"], {}).get("state", "Not started") for s in steps]
    waiting = sum(s == "Submitted" for s in states)
    my_reviews = sum(
        state == "Submitted" and step_assignments.get(step["key"], {}).get("reviewer") == user.id
        for step, state in zip(steps, states)
    )
    return {**case, "done":sum(state in DONE for state in states), "total":len(states),
            "waiting":waiting, "my_reviews":my_reviews,
            "active":[step["title"] for step, state in zip(steps, states) if state in ("Draft", "Returned", "Submitted")]}


def latest_by_case(rows):
    outputs = {}
    for row in rows:
        outputs[(row.case_id, row.step)] = dict(row)
    return outputs


def check_upload(filename, content):
    if (not filename or len(filename) > 180
            or any(ord(c) < 32 or c in "/\\\\" for c in filename)):
        raise ValueError("Choose a file with a valid name.")
    ext = filename.lower().rsplit(".", 1)[-1]
    prefixes = {"pdf":b"%PDF-", "png":b"\x89PNG\r\n\x1a\n", "jpg":b"\xff\xd8\xff", "jpeg":b"\xff\xd8\xff"}
    if ext in prefixes and content.startswith(prefixes[ext]):
        return {"pdf":"application/pdf", "png":"image/png"}.get(ext, "image/jpeg")
    if ext == "csv":
        try:
            content.decode("utf-8-sig")
            if content and b"\x00" not in content:
                return "text/csv"
        except UnicodeDecodeError:
            pass
    if ext in {"xlsx", "docx"}:
        required = {"xlsx":"xl/workbook.xml", "docx":"word/document.xml"}[ext]
        try:
            with ZipFile(BytesIO(content)) as archive:
                names = set(archive.namelist())
                if {"[Content_Types].xml", required} <= names and not any(
                    name.lower().endswith("vbaproject.bin") for name in names
                ):
                    family = "spreadsheetml.sheet" if ext == "xlsx" else "wordprocessingml.document"
                    return "application/vnd.openxmlformats-officedocument." + family
        except BadZipFile:
            pass
    raise ValueError("Choose a PDF, XLSX, DOCX, CSV, PNG or JPEG file matching its extension.")


def register(app, engine_fn, auth):
    @app.get("/api/seasons/{season}/sop")
    def list_cases(season: str, track: str, req: Request):
        if track not in TRACKS:
            raise HTTPException(404, "Workflow is unavailable.")
        with engine_fn().connect() as c:
            user = auth(c, req)
            items = c.execute(select(cases).where(
                cases.c.season_id == season, cases.c.track == track, scope(user),
            ).order_by(cases.c.created.desc(), cases.c.id)).mappings().all()
            keys = [x.id for x in items]
            current = latest_by_case(c.execute(select(revisions).where(
                revisions.c.case_id.in_(keys)).order_by(revisions.c.version)
            ).mappings())
            designated = latest_by_case(c.execute(select(assignments).where(
                assignments.c.case_id.in_(keys)
            )).mappings())
            return {"can_create":can_create(user),
                    "cases":[summary(dict(x), TRACKS[track],
                                     {s["key"]:current.get((x.id,s["key"]),{}) for s in TRACKS[track]},
                                     {s["key"]:designated.get((x.id,s["key"]),{}) for s in TRACKS[track]},
                                     user) for x in items]}

    @app.post("/api/seasons/{season}/sop")
    def create_case(season: str, body: NewCase, req: Request):
        with engine_fn().begin() as c:
            user = auth(c, req)
            if not can_create(user):
                raise HTTPException(403, "A programme coordinator must open this case.")
            if body.track not in TRACKS or not c.scalar(select(db.seasons.c.id).where(db.seasons.c.id == season)):
                raise ValueError("Choose a valid season and workflow.")
            if body.programme_id and (body.track != "coc" or not c.scalar(
                select(db.programmes.c.id).where(db.programmes.c.id == body.programme_id,
                    db.programmes.c.season_id == season, db.programmes.c.archived == 0)
            )):
                raise ValueError("Link an active COC programme from the same season.")
            key = db.uid()
            fields = body.model_dump()
            fields.update(title=body.title.strip(), crop=(body.crop or "").strip() or None,
                          district=(body.district or "").strip() or None)
            c.execute(cases.insert().values(id=key, season_id=season, owner=user.id, created=db.now(), **fields))
            case = case_for(c, key, user)
            record_event(c, user, case, "Opened SOP case")
            return {"id":key}

    @app.get("/api/sop/{key}")
    def get_case(key: str, req: Request):
        with engine_fn().connect() as c:
            user = auth(c, req)
            case = case_for(c, key, user)
            roles = c.execute(select(assignments).where(assignments.c.case_id == key)).mappings().all()
            all_revisions = c.execute(select(revisions).where(revisions.c.case_id == key)
                                      .order_by(revisions.c.version.desc())).mappings().all()
            uploads = c.execute(select(
                evidence.c.id, evidence.c.revision_id, evidence.c.filename,
                evidence.c.mime, evidence.c.uploaded, evidence.c.actor,
            ).join(revisions).where(revisions.c.case_id == key).order_by(evidence.c.uploaded)).mappings().all()
            activity = c.execute(select(events).where(events.c.case_id == key)
                                 .order_by(events.c.at.desc(), events.c.id).limit(200)).mappings().all()
            names = {case.owner, *(e.actor for e in activity), *(v.editor for v in all_revisions),
                     *(row.responsible for row in roles), *(row.reviewer for row in roles)}
            staff_query = select(db.users.c.id, db.users.c.username, db.roles.c.name.label("role"),
                                 db.roles.c.permissions).join(db.roles)
            if not manages(user,case):
                staff_query = staff_query.where(db.users.c.id.in_(names - {None}))
            staff = [dict(id=row.id, username=row.username, role=row.role, reviewer=can_review(row.permissions))
                     for row in c.execute(staff_query.order_by(db.users.c.username))]
            record = []
            for spec in TRACKS[case.track]:
                step = spec["key"]
                role = next((dict(x) for x in roles if x.step == step),{})
                steps = [{**v,"files":[dict(x) for x in uploads if x.revision_id == v.id]}
                         for v in all_revisions if v.step == step]
                record.append({**spec, "assignment":role,"versions":steps,
                               "can_edit":may_edit(user,case,role),
                               "can_review":role.get("reviewer")==user.id and can_review(user.permissions)})
            return {"case":dict(case),"steps":record,"events":activity,"staff":staff,
                    "can_manage":manages(user,case)}

    @app.put("/api/sop/{key}/{step}/assignment")
    def assign(key: str, step: str, body: Assignment, req: Request):
        with engine_fn().begin() as c:
            user = auth(c, req)
            case = case_for(c, key, user, lock=True)
            if not manages(user, case):
                raise HTTPException(403, "Only the case coordinator can assign responsibilities.")
            item = definition(case, step)
            if body.reviewer and not item["review"]:
                raise ValueError("This step does not require a formal approver.")
            for identifier in (body.responsible, body.reviewer):
                if identifier and not c.scalar(select(db.users.c.id).where(db.users.c.id == identifier)):
                    raise ValueError("Choose an existing officer account.")
            if body.reviewer:
                permissions = c.scalar(select(db.roles.c.permissions).select_from(db.users.join(db.roles))
                                       .where(db.users.c.id == body.reviewer))
                if not can_review(permissions):
                    raise ValueError("Choose a reviewer whose role has SOP approval permission.")
            current = latest(c, case, step)
            if current and current.state in DONE:
                raise HTTPException(409, "The recorded step already has a final responsibility history.")
            if current and current.state == "Submitted" and not body.reviewer:
                raise ValueError("A submitted version requires an assigned reviewer.")
            before = assigned(c,case,step)
            values = body.model_dump(mode="json", exclude={"reason"})
            if before:
                c.execute(assignments.update().where(assignments.c.id == before["id"]).values(**values))
            else:
                c.execute(assignments.insert().values(case_id=key, step=step, **values))
            record_event(c,user,case,"Assigned responsibilities",step,comment=body.reason.strip(),
                         details={"previous":{k:before.get(k) for k in values},"current":values})
            return {"saved":True}

    @app.put("/api/sop/{key}/{step}/draft")
    def save_draft(key: str, step: str, body: Draft, req: Request):
        with engine_fn().begin() as c:
            user = auth(c, req)
            case = case_for(c,key,user,lock=True)
            item = definition(case,step)
            authorize_editor(user,case,assigned(c,case,step))
            old = latest(c,case,step)
            check_version(old,body)
            if old and old.state not in {"Draft","Returned"}:
                raise HTTPException(409,"This version is locked.")
            fields = collect_draft(body.fields,item)
            values = dict(editor=user.id, updated=db.now(), fields=fields)
            if old and old.state == "Draft":
                revision, version, edit = old.id, old.version, old.edit+1
                c.execute(revisions.update().where(revisions.c.id == revision).values(edit=edit,**values))
            else:
                revision, version, edit = db.uid(), (old.version+1 if old else 1), 1
                c.execute(revisions.insert().values(id=revision,case_id=key,step=step,version=version,
                                                   edit=edit,state="Draft",**values))
            record_event(c,user,case,"Saved draft",step,revision,details={"version":version})
            return {"id":revision,"version":version,"edit":edit}

    @app.post("/api/sop/{key}/{step}/action")
    def act(key: str, step: str, body: Action, req: Request):
        with engine_fn().begin() as c:
            user = auth(c, req)
            case = case_for(c,key,user,lock=True)
            item = definition(case,step)
            role = assigned(c,case,step)
            row = latest(c,case,step)
            check_version(row,body)
            if not row:
                raise HTTPException(409,"Save a draft before advancing the step.")
            comment = body.comment.strip()
            if body.action in ("submit","record"):
                authorize_editor(user,case,role)
                if row.state != "Draft" or item["review"] != (body.action == "submit"):
                    raise HTTPException(409,"This action is unavailable for the current version.")
                if item["review"] and not role.get("reviewer"):
                    raise ValueError("Assign the authorized reviewer before submitting.")
                ready(c,case,item,row)
                state = "Submitted" if body.action == "submit" else "Recorded"
            elif body.action in ("approve","return"):
                if role.get("reviewer") != user.id or not can_review(user.permissions):
                    raise HTTPException(403,"Only the assigned reviewer may make this decision.")
                if row.state != "Submitted":
                    raise HTTPException(409,"Review a submitted version.")
                if body.action == "return" and not comment:
                    raise ValueError("Describe the corrections required.")
                state = "Approved" if body.action == "approve" else "Returned"
            else:
                raise ValueError("Choose a workflow action.")
            c.execute(revisions.update().where(revisions.c.id == row.id).values(state=state, updated=db.now()))
            record_event(c,user,case,state,step,row.id,comment or None,{"version":row.version})
            return {"state":state}

    @app.post("/api/sop/{key}/{step}/evidence")
    async def attach(key: str, step: str, filename: str, version: int, req: Request):
        with engine_fn().connect() as c:
            user = auth(c, req)
            case = case_for(c,key,user)
            definition(case,step)
            authorize_editor(user,case,assigned(c,case,step))
        data = bytearray()
        async for chunk in req.stream():
            if len(data)+len(chunk) > MAX_UPLOAD:
                raise HTTPException(413,"Attachment exceeds 5 MB.")
            data.extend(chunk)
        mime = check_upload(filename,data)
        with engine_fn().begin() as c:
            user = auth(c,req)
            case = case_for(c,key,user,lock=True)
            authorize_editor(user,case,assigned(c,case,step))
            row = latest(c,case,step)
            if row is None or row.state != "Draft" or row.version != version:
                raise HTTPException(409,"Attachments can be added only to the current draft version.")
            entry = db.uid()
            c.execute(evidence.insert().values(id=entry,revision_id=row.id,actor=user.id,
                      filename=filename,mime=mime,uploaded=db.now(),content=bytes(data)))
            record_event(c,user,case,"Attached evidence",step,row.id,details={"file":filename})
            return {"id":entry}

    def sample_case(c, key, user, *, lock=False):
        case = case_for(c,key,user,lock=lock)
        authorize_editor(user,case,assigned(c,case,"sample"))
        return case

    def reference(query, parameters):
        try:
            return cropix.lookup(query,parameters)
        except cropix.SourceUnavailable as error:
            raise HTTPException(502,str(error)) from error

    @app.get("/api/sop/{key}/sample/cropix")
    def query_cropix(key: str, req: Request, query: str = "",
                    crop: str = "", year: str = "", category: str = "", season: str = ""):
        with engine_fn().connect() as c:
            sample_case(c,key,auth(c,req))
        if not query:
            return cropix.catalogue()
        return reference(query,dict(crop=crop,year=year,category=category,season=season))

    @app.post("/api/sop/{key}/sample/cropix")
    def save_cropix(key: str, body: CropixCapture, req: Request):
        with engine_fn().connect() as c:
            sample_case(c,key,auth(c,req))
        result = reference(body.query,body.parameters)
        if not result["records"]:
            raise ValueError("The DOA gateway returned no rows for this selection.")
        content = json.dumps(result,ensure_ascii=False).encode("utf8")
        with engine_fn().begin() as c:
            user = auth(c,req)
            case = sample_case(c,key,user,lock=True)
            current = latest(c,case,"sample")
            if not current or current.state != "Draft" or current.version != body.version:
                raise HTTPException(409,"Save the current sample draft before attaching the reference.")
            identifier = db.uid()
            c.execute(evidence.insert().values(id=identifier,revision_id=current.id,actor=user.id,
                filename=f"cropix-{body.query}.json",mime="application/json",uploaded=db.now(),content=content))
            record_event(c,user,case,"Attached CROPIX reference","sample",current.id,
                         details={"source":result["source"],"fetched":result["fetched"],"rows":len(result["records"])})
            return {"id":identifier,"rows":len(result["records"])}

    @app.get("/api/sop/evidence/{key}/download")
    def download(key: str, req: Request):
        with engine_fn().connect() as c:
            user = auth(c,req)
            row = c.execute(select(evidence, revisions.c.case_id).join(revisions).where(
                evidence.c.id == key)).mappings().first()
            if row is None:
                raise HTTPException(404)
            case_for(c,row.case_id,user)
            return Response(row.content, media_type="application/octet-stream",
                headers={"Content-Disposition":"attachment; filename*=UTF-8''" + quote(row.filename,safe="")})
