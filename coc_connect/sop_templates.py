"""Office work items from the COC and Crop Cut procedures."""

def field(key, label, kind="text", required=False, choices=()):
    return dict(key=key, label=label, kind=kind, required=required, choices=choices)


def step(key, title, lane, role, fields, *, after=(), targets=(), review=False,
         reviewer="", evidence=False, register=None):
    return dict(key=key, title=title, lane=lane, role=role, fields=fields, after=after,
                targets=dict(zip(("Maha", "Yala"), targets)), review=review,
                reviewer=reviewer, evidence=evidence, register=register)


def register(label, *columns):
    return dict(label=label, columns=columns)


notes = field("notes", "Notes", "memo")
methods = field("method", "Method or selection reference", "memo", True)
analysis = field("findings", "Findings and analysis reference", "memo", True)
sampling = (
    field("district", "District", required=True),
    field("ai_range", "AI range", required=True),
    field("area", "Cultivated area (ha)", "decimal"),
    field("sample", "Sample size", "integer", True),
)
COC = (
    step("sample", "Prepare and approve sample", "Planning", "COC team", (
        field("source", "CROPIX source or cultivation-area file reference", required=True),
        methods, notes,
    ), targets=("January", "July"), review=True, reviewer="Head COC / AD",
         register=register("Sample allocations", *sampling)),
    step("schedule", "Approve field programme", "Planning", "Head COC / COC unit", (
        field("schedule", "Planner range or field schedule reference", required=True),
        field("team", "Survey team and group leaders", "memo", True),
        notes,
    ), after=("sample",), review=True, reviewer="Designated field schedule approver"),
    step("circulation", "Circulate approved field schedule", "Planning", "Head COC / COC unit", (
        field("date", "Date circulated", "date", True),
        field("recipients", "Recipients or circulation reference", required=True), notes,
    ), after=("schedule",)),
    step("fieldwork", "Execute field programme", "Fieldwork", "COC group leaders", (
        field("visit", "Field visit or trip reference", required=True), notes,
    ), after=("circulation",), targets=("February–April", "August–October"),
         register=register("Received questionnaire files",
                           field("location", "Crop and district", required=True),
                           field("reference", "Questionnaire file reference", required=True),
                           field("received", "Received date", "date", True),
                           field("count", "Completed questionnaires", "integer"))),
    step("check", "Spot-check questionnaires", "Fieldwork", "Head COC / group leaders", (
        field("check", "Checks and resubmission outcome", "memo", True), notes,
    ), after=("fieldwork",), register=register("Questionnaire corrections",
                      field("reference", "File / questionnaire reference", required=True),
                      field("enumerator", "Enumerator"),
                      field("comment", "Finding or correction requested", required=True),
                      field("corrected", "Correction received", "date"))),
    step("tabulate", "Tabulate and log handovers", "Processing", "COC team / tabulation officers", (
        field("tabulated", "Tabulated worksheet reference", required=True), notes,
    ), after=("check",), targets=("February–April", "August–October"),
         register=register("COC record book",
                           field("reference", "File reference", required=True),
                           field("officer", "Tabulation officer", required=True),
                           field("sent", "Handed over", "date", True),
                           field("returned", "Returned", "date"))),
    step("analysis", "Analyze tabulated data", "Processing", "COC team",
         (analysis, notes), after=("tabulate",), targets=("March–May", "September–November")),
    step("tables", "Check and approve final tables", "Release", "Head COC", (
        field("comparison", "Comparison with historical data", "memo", True), notes,
    ), after=("analysis",), targets=("June", "December"), review=True, reviewer="AD",
         evidence=True),
    step("island", "Prepare whole-island datasets", "Release", "Head COC", (
        field("consolidated", "Dataset bundle or consolidation reference", required=True),
        field("rainfed", "Paddy rainfed dataset reference"),
        field("irrigated", "Paddy irrigated dataset reference"), notes,
    ), after=("tables",), targets=("July", "January")),
    step("island_analysis", "Analyze whole-island datasets", "Release", "COC team",
         (analysis, notes), after=("island",), targets=("July", "January")),
    step("report", "Review and approve report", "Release", "Head COC",
         (field("summary", "Report summary", "memo", True), notes),
         after=("island_analysis",), review=True, reviewer="Designated report approver", evidence=True),
    step("publication", "Record web publication", "Release", "Publication officer", (
        field("url", "Published report URL", "url", True),
        field("date", "Publication date", "date", True), notes,
    ), after=("report",), targets=("August", "February")),
)
CROP_CUT = (
    step("sample", "Prepare Crop Cut sample", "Planning", "Head CC / CC team", (
        field("consent", "Crop leader consent and allocation reference", required=True),
        field("source", "CROPIX cultivation-area reference", required=True), methods, notes,
    ), targets=("December", "July"), register=register("Stratified sample selections", *sampling,
                                                  field("aez", "Agro-ecological zone", required=True))),
    step("land_plan", "Prepare land-factor field programme", "Land-factor workstream", "Head CC / CC team", (
        field("schedule", "Field programme or trip reference", required=True), notes,
    ), after=("sample",)),
    step("land_survey", "Conduct land-factor surveys", "Land-factor workstream", "CC team",
         (field("method", "Approved measurement method or sheet reference", required=True), notes),
         after=("land_plan",), register=register("Land-factor observations",
            field("plot", "Plot / site reference", required=True),
            field("surveyed", "Survey date", "date", True),
            field("area", "Selected area (m²)", "decimal"),
            field("empty", "Measured empty area (m²)", "decimal"),
            field("observation", "Measurement notes"))),
    step("land_analysis", "Analyze land factors", "Land-factor workstream", "Head CC / CC team",
         (analysis, notes), after=("land_survey",)),
    step("dispatch", "Send samples and instruction letters", "Survey workstream", "CC team", (notes,),
         after=("sample",), register=register("Dispatch log",
            field("office", "DD office", required=True), field("date", "Date sent", "date", True),
            field("method", "Channel", "choice", True, ("Email", "Post")),
            field("reference", "Letter or delivery reference", required=True))),
    step("training", "Coordinate training requests", "Survey workstream", "CC team", (notes,),
         after=("dispatch",), register=register("Training log",
            field("office", "Requesting office", required=True), field("requested", "Request date", "date", True),
            field("conducted", "Training held", "date"), field("record", "Status or training reference"))),
    step("collect", "Follow up and collect questionnaires", "Survey workstream", "CC team", (notes,),
         after=("dispatch",), register=register("Follow-up and receipt log",
            field("office", "DD office", required=True), field("reminder", "Reminder date", "date"),
            field("received", "Received date", "date"), field("count", "Questionnaires received", "integer"),
            field("reference", "Submission reference", required=True))),
    step("vouchers", "Check and forward vouchers", "Survey workstream", "CC team", (notes,),
         after=("collect",), register=register("Voucher and payment book",
            field("ref", "Voucher reference", required=True), field("received", "Received date", "date", True),
            field("checked", "Checked date", "date"), field("forwarded", "Forwarded for payment", "date"),
            field("paid", "Payment confirmed date", "date"), field("receipt", "Payment evidence reference"))),
    step("tabulate", "Tabulate questionnaires", "Survey workstream", "CC team",
         (field("worksheet", "Tabulated worksheet reference", required=True), notes), after=("collect",)),
    step("cut_analysis", "Analyze Crop Cut data", "Survey workstream", "CC team",
         (analysis, notes), after=("tabulate",)),
    step("recheck", "Recheck both sets of findings", "Final report", "Head CC / CC team",
         (field("findings", "Findings, cross-checks and corrections", "memo", True), notes),
         after=("land_analysis", "cut_analysis")),
    step("report", "Approve final Crop Cut report", "Final report", "Head CC",
         (field("summary", "Report summary", "memo", True), notes),
         after=("recheck",), targets=("May", "December"), review=True,
         reviewer="Designated final report approver", evidence=True),
)
TRACKS = {"coc": COC, "crop-cut": CROP_CUT}
