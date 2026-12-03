"""Office administration, reference data and authenticated record evidence."""

from datetime import date
from urllib.parse import quote
from fastapi import Request, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from . import database as d
from . import relations as rel


class Alias(BaseModel):
    dimension: str
    original: str = Field(min_length=1, max_length=200)
    canonical: str = Field(min_length=1, max_length=200)


class Stage(BaseModel):
    name: str = Field(min_length=1, max_length=120)


class Holiday(Stage):
    day: date


class ActivityRange(BaseModel):
    programme: str
    stage: str
    kind: str = Field(pattern="^(planned|actual)$")
    start: date
    end: date
    reason: str = Field(min_length=1, max_length=500)
    progress: int | None = Field(default=None, ge=0, le=100)
    milestone: bool = False


class Dependency(BaseModel):
    predecessor: str
    successor: str


class Role(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    permissions: list[str]


def register(app, engine_fn, auth):
    @app.post("/api/aliases")
    def alias(b: Alias, req: Request):
        with engine_fn().begin() as c:
            u = auth(c, req, "admin")
            if b.dimension not in d.dimensions:
                raise ValueError("Unknown reference directory.")
            orig = " ".join(b.original.split()).casefold()
            canon = " ".join(b.canonical.split())
            if not orig or not canon:
                raise ValueError("Enter original and approved names.")
            k = d.uid()
            c.execute(
                d.aliases.insert().values(
                    id=k, dimension=b.dimension, original=orig, canonical=canon
                )
            )
            t = d.dimensions[b.dimension]
            dest = rel.get_id(c, t, {"name": canon})
            ids = [
                key
                for key, name in c.execute(select(t.c.id, t.c.name))
                if " ".join(name.split()).casefold() == orig and key != dest
            ]
            col = d.programmes.c[b.dimension + "_id"]
            if ids:
                for pid, old in c.execute(
                    select(d.programmes.c.id, col).where(col.in_(ids))
                ).all():
                    c.execute(
                        d.programmes.update()
                        .where(d.programmes.c.id == pid)
                        .values(
                            {
                                col: dest,
                                d.programmes.c.version: d.programmes.c.version + 1,
                            }
                        )
                    )
                    d.log(
                        c,
                        u.id,
                        "normalize",
                        "programme",
                        pid,
                        {b.dimension: old},
                        {b.dimension: dest},
                        canon,
                    )
            d.log(c, u.id, "approve alias", "alias", k, after=b.model_dump())
            return {"id": k}

    @app.post("/api/stages")
    def stage(b: Stage, req: Request):
        with engine_fn().begin() as c:
            u = auth(c, req, "admin")
            k = d.uid()
            c.execute(d.stages.insert().values(id=k, name=b.name.strip()))
            for pid in c.scalars(select(d.programmes.c.id)):
                c.execute(
                    d.activities.insert().values(
                        programme=pid, stage=k, status="Unreported"
                    )
                )
            d.log(c, u.id, "create", "stage", k, after=b.name)
            return {"id": k}

    @app.post("/api/seasons/{sid}/holidays")
    def holiday(sid: str, b: Holiday, req: Request):
        with engine_fn().begin() as c:
            u = auth(c, req, "admin")
            k = d.uid()
            c.execute(
                rel.holidays.insert().values(id=k, season=sid, label=b.name, day=b.day)
            )
            d.log(c, u.id, "create", "holiday", k, after=b.model_dump(mode="json"))
            return {"id": k}

    @app.get("/api/roles")
    def role_list(req: Request):
        with engine_fn().connect() as c:
            auth(c, req, "admin")
            return c.execute(select(d.roles)).mappings().all()

    @app.post("/api/roles")
    def role(b: Role, req: Request):
        with engine_fn().begin() as c:
            u = auth(c, req, "admin")
            if not set(b.permissions) <= set(d.PERMS):
                raise ValueError("Unknown permission.")
            if b.name == "System Administrator":
                raise ValueError("The system administrator retains full access.")
            old = (
                c.execute(
                    select(d.roles).where(d.roles.c.name == b.name).with_for_update()
                )
                .mappings()
                .first()
            )
            if old:
                k = old.id
                c.execute(
                    d.roles.update()
                    .where(d.roles.c.id == k)
                    .values(permissions=b.permissions)
                )
            else:
                k = d.uid()
                c.execute(d.roles.insert().values(id=k, **b.model_dump()))
            d.log(
                c,
                u.id,
                "configure",
                "role",
                k,
                old.permissions if old else None,
                b.permissions,
            )
            return {"id": k}

    @app.post("/api/activity-ranges")
    def add_range(b: ActivityRange, req: Request):
        from .service import snapshot

        with engine_fn().begin() as c:
            actor = auth(c, req, "schedule" if b.kind == "planned" else "workflow")
            if b.end < b.start or (b.milestone and b.start != b.end):
                raise ValueError(
                    "Check the start and end dates. Milestones fall on one day."
                )
            sid = c.scalar(
                select(d.programmes.c.season_id).where(
                    d.programmes.c.id == b.programme, d.programmes.c.archived == 0
                )
            )
            stage_id = c.scalar(select(d.stages.c.id).where(d.stages.c.name == b.stage))
            if not sid or not stage_id:
                raise ValueError("Choose a programme and stage.")
            p = next(
                x for x in snapshot(c, sid)["programmes"] if x["id"] == b.programme
            )
            key = d.uid()
            fields = dict(
                b.model_dump(mode="json"),
                crop=p["crop"],
                district=p["district"],
                irrigation=p["irrigation"],
                season=c.scalar(select(d.seasons.c.name).where(d.seasons.c.id == sid)),
                sheet="Office entry",
                source=key,
                row=None,
                issue=None,
                remarks=b.reason,
            )
            if b.kind == "planned":
                fields["baseline"] = {"start": fields["start"], "end": fields["end"]}
            c.execute(
                d.segments.insert().values(
                    id=key,
                    season_id=sid,
                    programme=b.programme,
                    stage_id=stage_id,
                    fields=fields,
                )
            )
            d.log(c, actor.id, "create", "segment", key, after=fields, reason=b.reason)
            return {"id": key}

    @app.get("/api/segments/{key}/history")
    def segment_history(key: str, req: Request):
        with engine_fn().connect() as c:
            auth(c, req)
            return (
                c.execute(
                    select(
                        d.audit.c.at,
                        d.audit.c.action,
                        d.audit.c.reason,
                        d.audit.c.before,
                        d.audit.c.after,
                    )
                    .where(d.audit.c.entity == "segment", d.audit.c.record == key)
                    .order_by(d.audit.c.at.desc())
                )
                .mappings()
                .all()
            )

    @app.post("/api/dependencies")
    def dependency(b: Dependency, req: Request):
        with engine_fn().begin() as c:
            u = auth(c, req, "schedule")
            parts = (
                c.execute(
                    select(d.segments)
                    .where(d.segments.c.id.in_([b.predecessor, b.successor]))
                    .order_by(d.segments.c.id)
                    .with_for_update()
                )
                .mappings()
                .all()
            )
            if (
                len(parts) != 2
                or parts[0].season_id != parts[1].season_id
                or any(p.fields["kind"] != "planned" for p in parts)
            ):
                raise ValueError("Choose two planned segments in one season.")
            predecessor = next(p for p in parts if p.id == b.predecessor)
            successor = next(p for p in parts if p.id == b.successor)
            if predecessor.fields["end"] >= successor.fields["start"]:
                raise ValueError("Successor must begin after the predecessor finishes.")
            k = d.uid()
            c.execute(d.dependencies.insert().values(id=k, **b.model_dump()))
            d.log(c, u.id, "create", "dependency", k, after=b.model_dump())
            return {"id": k}

    @app.get("/api/programmes/{key}/evidence")
    def evidence(key: str, req: Request):
        with engine_fn().connect() as c:
            auth(c, req)
            return {
                "files": c.execute(
                    select(
                        rel.attachments.c.id,
                        rel.attachments.c.name,
                        rel.attachments.c.uploaded,
                    ).where(rel.attachments.c.programme == key)
                )
                .mappings()
                .all(),
                "history": c.execute(
                    select(
                        d.audit.c.at,
                        d.audit.c.action,
                        d.audit.c.reason,
                        d.users.c.username,
                    )
                    .join(d.users)
                    .where(d.audit.c.entity == "programme", d.audit.c.record == key)
                    .order_by(d.audit.c.at.desc())
                )
                .mappings()
                .all(),
            }

    @app.post("/api/programmes/{key}/attachments")
    async def attach(key: str, filename: str, req: Request):
        with engine_fn().connect() as c:
            auth(c, req, "programme")
        if (
            not filename
            or len(filename) > 180
            or any(x in filename for x in ("/", "\\", "\r", "\n"))
        ):
            raise ValueError("Choose a valid file name.")
        content = bytearray()
        async for chunk in req.stream():
            if len(content) + len(chunk) > 5_000_000:
                raise HTTPException(413, "Attachment exceeds 5 MB.")
            content.extend(chunk)
        extension = filename.lower().rsplit(".", 1)[-1]
        signatures = {
            "pdf": (b"%PDF-", "application/pdf"),
            "png": (b"\x89PNG\r\n\x1a\n", "image/png"),
            "jpg": (b"\xff\xd8\xff", "image/jpeg"),
        }
        if extension not in signatures or not content.startswith(
            signatures[extension][0]
        ):
            raise ValueError("Choose a PDF, PNG or JPG file matching its extension.")
        with engine_fn().begin() as c:
            actor = auth(c, req, "programme")
            k = d.uid()
            c.execute(
                rel.attachments.insert().values(
                    id=k,
                    programme=key,
                    actor=actor.id,
                    name=filename,
                    mime=signatures[extension][1],
                    uploaded=d.now(),
                    content=bytes(content),
                )
            )
            d.log(
                c,
                actor.id,
                "attach",
                "programme",
                key,
                after={"file": filename, "id": k},
            )
            return {"id": k}

    @app.get("/api/attachments/{key}")
    def download(key: str, req: Request):
        with engine_fn().connect() as c:
            auth(c, req)
            r = (
                c.execute(select(rel.attachments).where(rel.attachments.c.id == key))
                .mappings()
                .first()
            )
            if not r:
                raise HTTPException(404)
            return Response(
                r.content,
                media_type="application/octet-stream",
                headers={
                    "Content-Disposition": "attachment; filename*=UTF-8''"
                    + quote(r.name, safe="")
                },
            )
