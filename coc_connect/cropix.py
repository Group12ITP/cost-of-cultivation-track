"""Read-only access to public DOA CROPIX reference endpoints."""

import json
from functools import lru_cache
import re
from time import monotonic
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener

from .database import now

BASE = "https://data.doa.gov.lk/cropix"
CATALOGUE = "https://www.apiweb.doa.gov.lk/"
MAX_BYTES = 4_000_000

QUERIES = {
    "districts": (
        "Administrative districts", "/api/v1/admin-divisions/districts", (),
        ("id", "name", "code")
    ),
    "crops": (
        "Crop names and IDs", "/api/v1/crop-details/crops", (),
        ("id", "cropId", "description", "cropType")
    ),
    "seasons": (
        "Agricultural season names and IDs", "/api/v1/geo-data/agriculture-seasons/all-seasons", (),
        ("id", "code", "year", "seasonName", "startDate", "endDate")
    ),
    "district_history": (
        "Historical district cultivation by crop and year",
        "/api/v1/historical-district-crop-cultivations/district-comparison-cultivation-per-year/cropId/{crop}/year/{year}",
        (("crop", "Official crop ID", "id", ""), ("year", "Reporting year", "id", "2025")),
        ("year", "district", "yalaTotal", "mahaTotal")
    ),
    "national_extent": (
        "Approved national crop extent by category and season",
        "/api/v1/crop-look/bi-week-damage-extents/approved/crop-extent/category-type/{category}/season/{season}",
        (("category", "Official category type", "code", "UP_COUNTRY_VEGETABLES"),
         ("season", "Official season ID", "id", "")),
        ("cropName", "targetExtent", "cultivationExtent")
    ),
}


class SourceUnavailable(Exception):
    pass


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def catalogue():
    return {
        "available": True,
        "message": "These are DOA reference datasets. Use the official AI-range export to build the sampling frame.",
        "queries":[dict(key=key, label=spec[0], parameters=[
            dict(key=name,label=label,type=kind,placeholder=hint)
            for name,label,kind,hint in spec[2]
        ]) for key,spec in QUERIES.items()]
    }


def lookup(key, values):
    if key not in QUERIES:
        raise ValueError("Choose a CROPIX reference dataset.")
    label, template, parameters, columns = QUERIES[key]
    validated = {}
    for name, caption, kind, _ in parameters:
        value = values.get(name, "")
        pattern = r"[1-9][0-9]{0,8}" if kind == "id" else r"[A-Z][A-Z0-9_]{1,60}"
        if not isinstance(value,str) or not re.fullmatch(pattern,value):
            raise ValueError("Enter a valid " + caption.lower() + ".")
        if name == "year" and not 1900 <= int(value) <= 2100:
            raise ValueError("Choose a reporting year between 1900 and 2100.")
        validated[name] = value
    source = BASE + template.format(**validated)
    if key in {"districts", "crops"}:
        source += "?page=0&size=200"
    return fetch(source,label,columns,int(monotonic()/600))


@lru_cache(maxsize=48)
def fetch(source,label,columns,_period):
    request = Request(source,headers={"Accept":"application/json","User-Agent":"COC-Connect/1.1"})
    try:
        with build_opener(NoRedirects()).open(request,timeout=9) as response:
            content = response.read(MAX_BYTES+1)
        if len(content)>MAX_BYTES:
            raise SourceUnavailable("The DOA response exceeded the reference download limit.")
        result = json.loads(content)
    except HTTPError as exc:
        if exc.code in (401,403):
            raise SourceUnavailable("The DOA gateway denied this endpoint. Use an authorized CROPIX export for this case.") from exc
        raise SourceUnavailable(f"The DOA gateway returned HTTP {exc.code}. Try again or attach the official export.") from exc
    except (URLError, TimeoutError, OSError, ValueError) as exc:
        raise SourceUnavailable("The DOA response was unavailable. Try again or attach the official export.") from exc
    if not isinstance(result,dict) or result.get("resultStatus") not in ("SUCCESSFUL",None):
        raise SourceUnavailable("The DOA gateway did not return a successful result.")
    raw = result.get("payloadDto",result.get("payload"))
    if not isinstance(raw,list):
        raise SourceUnavailable("The DOA response did not contain the documented reference rows.")
    total = result.get("totalElements")
    if type(total) is int and total > len(raw):
        raise SourceUnavailable("The DOA gateway returned a partial reference list. Use the official export for a complete copy.")
    # Expose only documented scalar fields. Crop image metadata and nested officer data
    # are unrelated to the sampling reference.
    records = [
        row for item in raw if isinstance(item,dict)
        if (row := {key:item[key] for key in columns
                    if key in item and (item[key] is None or type(item[key]) in (str,int,float))})
    ]
    if raw and len(records)!=len(raw):
        raise SourceUnavailable("The DOA reference dataset returned an unexpected row format.")
    return dict(label=label, source=source, fetched=now(), records=records)
