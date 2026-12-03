import {loadingPanel, errorPanel} from "./workspace.js";

const labels = {
  coc: {
    name: "COC case",
    intro: "Route samples, field schedules, final tables and reports through their assigned reviewers."
  },
  "crop-cut": {
    name: "Crop Cut case",
    intro: "Follow sample dispatch, voucher checks and land-factor surveys through the joint recheck and final report."
  }
};

function el(tag, text = "", cls = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

function button(text, action, cls = "") {
  const node = el("button",text,cls);
  node.type = "button";
  node.addEventListener("click",action);
  return node;
}

const ref = value => encodeURIComponent(value);
function downloadCSV(filename, rows) {
  const cell = value => {
    let text = String(value ?? "");
    if (typeof value === "string" && /^[=+@\t\r-]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"','""') + '"';
  };
  const csv = rows.map(row => row.map(cell).join(",")).join("\r\n");
  const link = el("a");
  link.href = URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href),1000);
}
const chip = state => {
  const node = el("span",state,"sop-chip");
  node.dataset.state = state;
  return node;
};

function field(label, input) {
  const node = el("label",label);
  input.setAttribute("aria-label",label);
  node.append(input);
  return node;
}

function inputFor(spec, value) {
  let input;
  if (spec.kind === "choice") {
    input = el("select");
    input.add(new Option("Select…",""));
    for (const option of spec.choices) input.add(new Option(option,option));
  } else if (spec.kind === "memo") {
    input = el("textarea");
    input.rows = 3;
  } else {
    input = el("input");
    input.type = {integer:"number",decimal:"number",date:"date",url:"url"}[spec.kind] || "text";
    if (["integer","decimal"].includes(spec.kind)) {
      input.min = "0";
      input.step = spec.kind === "decimal" ? "any" : "1";
    }
  }
  input.value = value ?? "";
  input.maxLength = 1200;
  return input;
}

function formDialog(title, fields, submitText, submit) {
  const dialog = el("dialog","","sop-dialog");
  const form = el("form","","sop-form");
  const message = el("p","","sop-message");
  message.setAttribute("role","status");
  dialog.setAttribute("aria-label",title);
  for (const [label, input] of fields) form.append(field(label,input));
  const submitButton = el("button",submitText,"primary");
  submitButton.type = "submit";
  const actions = el("div","","sop-actions");
  actions.append(button("Cancel",() => dialog.close()),submitButton);
  form.append(actions,message);
  form.addEventListener("submit",async event => {
    event.preventDefault();
    submitButton.disabled = true;
    try {
      await submit();
      dialog.close();
    } catch (error) {
      message.textContent = error.message;
    } finally {
      submitButton.disabled = false;
    }
  });
  dialog.append(el("h2",title),form);
  dialog.addEventListener("close",() => dialog.remove(),{once:true});
  document.body.append(dialog);
  dialog.showModal();
}

function dateLabel(value) {
  if (!value) return "";
  const day = new Date(value);
  return Number.isFinite(day.valueOf()) ? new Intl.DateTimeFormat("en-GB",{
    dateStyle:"medium", ...(value.includes("T") ? {timeStyle:"short"} : {}), timeZone:"Asia/Colombo"
  }).format(day) : value;
}

export async function renderSop(host, {api, seasonId, seasonName, track, programmes, openProgramme}) {
  const config = labels[track];
  const url = "/api/seasons/" + ref(seasonId) + "/sop";
  const board = el("div","","sop-board");
  const content = el("div","","sop-content");
  const feedback = el("p","","sop-feedback");
  feedback.setAttribute("role","status");
  host.append(el("p",config.intro,"sop-intro"),feedback,board,content);
  let view, selected, selectedStep, selectedVersion, onlyReviews = false, requestId = 0;
  const detailsUrl = () => "/api/sop/" + ref(selected);
  let statusTimer;
  const status = text => {
    feedback.textContent = text;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => { feedback.textContent = ""; },5500);
  };

  async function reload(id = selected) {
    const list = await api(url + "?track=" + ref(track));
    if (!host.isConnected) return;
    drawBoard(list);
    if (id && list.cases.some(item => item.id === id)) await openCase(id);
    else if (!list.cases.length) content.replaceChildren(el("p",
      "No cases in this season yet. Open a case to assign work and track its outputs.","sop-empty"));
    else content.replaceChildren(el("p","Choose a case to see its workflow and evidence.","sop-empty"));
  }

  function drawBoard(list) {
    const totals = el("div","","sop-totals");
    for (const [label,value] of [
      ["Cases",list.cases.length],
      ["Awaiting approval",list.cases.reduce((sum,item) => sum+item.waiting,0)],
      ["Assigned to me",list.cases.reduce((sum,item) => sum+item.my_reviews,0)],
    ]) {
      const metric = el("div","","sop-metric");
      metric.append(el("span",label),el("strong",String(value)));
      totals.append(metric);
    }
    const tools = el("div","","sop-actions");
    const toggle = button(onlyReviews ? "Show all cases" : "My approval inbox",() => {
      onlyReviews = !onlyReviews;
      drawBoard(list);
    });
    toggle.setAttribute("aria-pressed",String(onlyReviews));
    tools.append(toggle);
    if (list.can_create) tools.append(button("New " + config.name, createCase, "primary"));
    const grid = el("div","","sop-case-list");
    for (const item of list.cases.filter(x => !onlyReviews || x.my_reviews > 0)) {
      const card = button("",() => openCase(item.id),"sop-case");
      card.setAttribute("aria-pressed",String(item.id === selected));
      const progress = el("progress");
      progress.value = item.done;
      progress.max = item.total;
      progress.setAttribute("aria-label",item.title + " completion");
      card.append(el("strong",item.title),el("span",[item.crop,item.district].filter(Boolean).join(" · ")),
        progress,el("small",item.done + " of " + item.total + " steps complete" +
        (item.my_reviews ? " · Review assigned to you" : item.waiting ? " · Awaiting approval" : "")));
      card.dataset.case = item.id;
      grid.append(card);
    }
    if (onlyReviews && !grid.children.length) grid.append(el("p","No approvals assigned to you in this workspace and season."));
    board.replaceChildren(totals,tools,grid);
  }

  function createCase() {
    const title = inputFor({kind:"text"});
    title.required = true;
    title.maxLength = 120;
    const crop = inputFor({kind:"text"});
    const district = inputFor({kind:"text"});
    const programme = el("select");
    programme.add(new Option("No linked COC programme",""));
    for (const item of programmes) programme.add(new Option(
      [item.crop,item.district,item.irrigation,item.category].filter(Boolean).join(" · "),item.id
    ));
    programme.onchange = () => {
      const item = programmes.find(x => x.id === programme.value);
      if (item) { crop.value = item.crop || ""; district.value = item.district || ""; }
    };
    const formFields = [["Case title",title],["Crop (optional)",crop],["District or region (optional)",district]];
    if (track === "coc") formFields.push(["Link an existing COC programme",programme]);
    formDialog("New " + config.name,formFields,"Create case",async () => {
      const result = await api(url,"POST",{
        track,title:title.value,crop:crop.value,district:district.value,programme_id:programme.value||null
      });
      selectedStep = null;
      await reload(result.id);
      status("Case opened.");
    });
  }

  async function openCase(id) {
    if (id !== selected) { selectedStep = null; selectedVersion = null; }
    selected = id;
    const serial = ++requestId;
    content.replaceChildren(loadingPanel("Loading workflow case"));
    board.querySelectorAll("[data-case]").forEach(card =>
      card.setAttribute("aria-pressed",String(card.dataset.case === id)));
    try {
      const loaded = await api(detailsUrl());
      if (serial !== requestId || !host.isConnected) return;
      view = loaded;
      selectedStep ||= (onlyReviews ? view.steps.find(step=>step.can_review && step.versions[0]?.state==="Submitted")?.key : null) || view.steps[0].key;
      drawCase();
    } catch (error) {
      if (serial === requestId) content.replaceChildren(errorPanel(error.message,() => openCase(id)));
    }
  }

  function drawCase() {
    const heading = el("h2",view.case.title);
    const section = el("section","","sop-workflow");
    const selector = el("nav","","sop-steps");
    selector.setAttribute("aria-label","Workflow steps");
    const lanes = new Map();
    for (const item of view.steps) {
      if (!lanes.has(item.lane)) {
        const lane = el("section","","sop-lane");
        lane.append(el("h3",item.lane));
        selector.append(lane);
        lanes.set(item.lane,lane);
      }
      const current = item.versions[0];
      const option = button("",() => { selectedStep=item.key; selectedVersion=null; drawCase(); },"sop-step");
      option.append(el("span",item.title),chip(current?.state || "Not started"));
      option.setAttribute("aria-current",item.key === selectedStep ? "step" : "false");
      lanes.get(item.lane).append(option);
    }
    section.append(selector,detail(view.steps.find(item => item.key === selectedStep)));
    content.replaceChildren(heading);
    const commands = el("div","","sop-actions");
    if (view.case.programme_id) commands.append(button("Open linked COC programme",() => openProgramme(view.case.programme_id)));
    commands.append(button("Export workflow status (CSV)",() => downloadCSV(view.case.track+"-workflow.csv",[
      ["Case","Step","Status","Version","Responsible officer","Reviewer","Target date"],
      ...view.steps.map(item=>[view.case.title,item.title,item.versions[0]?.state||"Not started",
        item.versions[0]?.version,item.assignment.responsible?name(item.assignment.responsible):name(view.case.owner),
        item.assignment.reviewer?name(item.assignment.reviewer):"",item.assignment.due])
    ])));
    content.append(commands,section);
  }

  function name(id) {
    return view.staff.find(user => user.id === id)?.username || "Unassigned";
  }

  function setResponsibility(item) {
    function person(label, value, reviewersOnly = false) {
      const input = el("select");
      input.add(new Option(label,""));
      for (const user of view.staff.filter(x => !reviewersOnly || x.reviewer)) {
        input.add(new Option(user.username + " · " + user.role,user.id));
      }
      input.value = value || "";
      return input;
    }
    const responsible = person("Case coordinator",item.assignment.responsible);
    const reviewer = person("Choose authorized reviewer",item.assignment.reviewer,true);
    const due = inputFor({kind:"date"},item.assignment.due);
    const reason = inputFor({kind:"memo"});
    reason.required = true;
    const inputs = [["Responsible officer",responsible],["Target date",due],["Assignment or change reason",reason]];
    if (item.review) inputs.splice(1,0,["Reviewer",reviewer]);
    formDialog("Assign responsibilities",inputs,"Save assignment",async () => {
      await api(detailsUrl()+"/"+ref(item.key)+"/assignment","PUT",{
        responsible:responsible.value||null,reviewer:reviewer.value||null,due:due.value||null,reason:reason.value
      });
      await openCase(selected);
      status("Responsibilities saved.");
    });
  }

  function showDecision(item, version, action, label) {
    const note = inputFor({kind:"memo"});
    note.required = action === "return";
    formDialog(label + " · Version " + version.version,[["Review note",note]],label,async () => {
      await api(detailsUrl()+"/"+ref(item.key)+"/action","POST",{
        action,comment:note.value,version:version.version,edit:version.edit
      });
      selectedVersion = null;
      await reload();
      status(action === "approve" ? "Version approved." : "Returned for correction.");
    });
  }

  function detail(item) {
    const article = el("article","","sop-detail");
    const latest = item.versions[0];
    const current = item.versions.find(x => x.version === selectedVersion) || latest;
    const editable = item.can_edit && (!latest || ["Draft","Returned"].includes(latest.state)) && current === latest;
    const heading = el("header","","sop-detail-head");
    heading.append(el("h3",item.title),chip(current?.state||"Not started"));
    const responsibilities = el("div","","sop-responsibilities");
    responsibilities.append(el("p","Responsible · " + (item.assignment.responsible ? name(item.assignment.responsible) : name(view.case.owner))),
      el("p","SOP role · " + item.role));
    if (item.review) {
      responsibilities.append(el("p","Reviewer · " + name(item.assignment.reviewer)),
        el("p","SOP reviewer · " + item.reviewer));
    }
    const season = /maha/i.test(seasonName) ? "Maha" : /yala/i.test(seasonName) ? "Yala" : "";
    if (item.targets[season]) responsibilities.append(el("p","SOP target · " + item.targets[season]));
    if (item.assignment.due) responsibilities.append(el("p","Target date · " + dateLabel(item.assignment.due)));
    if (view.can_manage && !["Approved","Recorded"].includes(latest?.state)) {
      responsibilities.append(button("Assign responsibilities",() => setResponsibility(item)));
    }
    article.append(heading,responsibilities);

    if (item.versions.length) {
      const versions = el("select");
      for (const version of item.versions) versions.add(new Option(
        "Version " + version.version + " · " + version.state, String(version.version)
      ));
      versions.value = current.version;
      versions.onchange = () => { selectedVersion = Number(versions.value); drawCase(); };
      article.append(field("Output version",versions));
    }
    if (item.after.length) article.append(el("p","Requires " + item.after.map(k =>
      view.steps.find(s => s.key === k).title
    ).join(", ") + ".","sop-prerequisite"));

    const form = el("form","","sop-form");
    const inputs = {};
    const values = current?.fields || {};
    for (const spec of item.fields) {
      const control = inputFor(spec,values[spec.key]);
      control.disabled = !editable;
      inputs[spec.key] = control;
      form.append(field(spec.label,control));
    }
    const lockOnInput = [];
    const formFeedback = el("p","","sop-message");
    formFeedback.setAttribute("role","status");
    const dirty = () => {
      for (const control of lockOnInput) control.disabled = true;
      if (lockOnInput.length) formFeedback.textContent = "Save the changes to this draft before continuing.";
    };
    form.addEventListener("input",dirty);
    const rows = [];
    if (item.register) {
      const block = el("section","","sop-register");
      const container = el("div","","sop-entries");
      block.append(el("h4",item.register.label),container);
      const addRow = (data = {}) => {
        const row = el("div","","sop-entry");
        const mapping = {};
        for (const spec of item.register.columns) {
          const input = inputFor(spec,data[spec.key]);
          input.disabled = !editable;
          mapping[spec.key] = input;
          row.append(field(spec.label,input));
        }
        rows.push(mapping);
        if (editable) row.append(button("Remove row",() => {
          rows.splice(rows.indexOf(mapping),1);
          row.remove();
          dirty();
        }));
        container.append(row);
      };
      for (const row of values.rows || []) addRow(row);
      if (editable) block.append(button("Add register row",() => { addRow(); dirty(); }));
      if (!editable && !rows.length) container.append(el("p","No rows recorded."));
      if (values.rows?.length) block.append(button("Download saved register (CSV)",() =>
        downloadCSV(view.case.track+"-"+item.key+"-v"+current.version+".csv",[
          item.register.columns.map(spec=>spec.label),
          ...values.rows.map(row=>item.register.columns.map(spec=>row[spec.key]))
        ])));
      form.append(block);
    }
    const path = detailsUrl()+"/"+ref(item.key);
    const setFrom = map => Object.fromEntries(Object.entries(map).map(([key,node]) => [key,node.value]));
    const actions = el("div","","sop-actions");
    if (editable) {
      const save = el("button",latest?.state === "Returned" ? "Save corrected draft" : "Save draft","primary");
      save.type = "submit";
      actions.append(save);
      form.addEventListener("submit",async event => {
        event.preventDefault();
        save.disabled = true;
        const fields = setFrom(inputs);
        if (item.register) fields.rows = rows.map(setFrom);
        try {
          await api(path+"/draft","PUT",{fields,version:latest?.version||0,edit:latest?.edit||0});
          selectedVersion = null;
          await openCase(selected);
          status("Draft saved.");
        } catch (error) {
          formFeedback.textContent = error.message;
        } finally {
          save.disabled = false;
        }
      });
      if (latest?.state === "Draft") {
        const advance = button(item.review ? "Submit for review" : "Record completed step",async () => {
          advance.disabled = true;
          try {
            await api(path+"/action","POST",{action:item.review?"submit":"record",
              version:latest.version,edit:latest.edit});
            await reload();
            status(item.review ? "Version submitted for approval." : "Step recorded.");
          } catch (error) {
            formFeedback.textContent = error.message;
            advance.disabled = false;
          }
        });
        lockOnInput.push(advance);
        actions.append(advance);
      }
    }
    if (current === latest && latest?.state === "Submitted" && item.can_review) {
      actions.append(button("Approve version",() => showDecision(item,latest,"approve","Approve version"),"primary"),
        button("Return for correction",() => showDecision(item,latest,"return","Return for correction")));
    }
    form.append(actions,formFeedback);
    article.append(form);

    if (item.key === "sample" && editable) article.append(cropixPanel(api,path,status,latest?.state==="Draft"?latest.version:null,() => openCase(selected)));
    const files = el("section","","sop-section");
    files.append(el("h4",item.evidence ? "Required output file" : "Supporting evidence"));
    for (const file of current?.files || []) {
      const link = el("a",file.filename);
      link.href = "/api/sop/evidence/"+ref(file.id)+"/download";
      files.append(link);
    }
    if (!current?.files?.length) files.append(el("p","No files for this version."));
    if (editable && latest?.state === "Draft") {
      const picker = el("input");
      picker.type = "file";
      picker.accept = ".docx,.xlsx,.csv,.pdf,.png,.jpg,.jpeg";
      lockOnInput.push(picker);
      picker.onchange = async () => {
        const file = picker.files[0];
        if (!file) return;
        picker.disabled = true;
        try {
          const result = await fetch(path+"/evidence?filename="+ref(file.name)+"&version="+latest.version,{
            method:"POST",headers:{"x-coc-request":"workspace"},body:file
          });
          if (!result.ok) throw new Error((await result.json().catch(() => ({}))).detail || "Upload failed.");
          await openCase(selected);
          status("Evidence added to the draft version.");
        } catch (error) { status(error.message); picker.disabled = false; }
      };
      files.append(field("Attach a file (up to 5 MB)",picker));
    } else if (editable && (!latest || latest.state === "Returned")) {
      files.append(el("p","Save a draft to attach evidence to its version."));
    }
    article.append(files);
    const history = el("section","","sop-section");
    history.append(el("h4","Step history"));
    for (const event of view.events.filter(x => x.step === item.key).slice(0,20)) {
      const line = el("div","","sop-event");
      line.append(el("strong",event.action),el("span",name(event.actor)+" · "+dateLabel(event.at)));
      if (event.comment) line.append(el("p",event.comment));
      if (event.details?.previous) {
        line.append(el("p","Responsible "+name(event.details.previous.responsible)+" → "+name(event.details.current.responsible)
          +" · Reviewer "+name(event.details.previous.reviewer)+" → "+name(event.details.current.reviewer)
          +" · Target "+(event.details.current.due||"Unscheduled")));
      }
      history.append(line);
    }
    if (history.children.length === 1) history.append(el("p","No changes recorded yet."));
    article.append(history);
    return article;
  }

  await reload();
}

function cropixPanel(api,path,status,draftVersion,refresh) {
  const box = el("section","","sop-section sop-cropix");
  const message = el("p","Use official area exports for the sampling frame. A CROPIX lookup is optional.","sop-message");
  message.setAttribute("role","status");
  const guide = el("a","DOA CROPIX API catalogue");
  guide.href="https://www.apiweb.doa.gov.lk/";
  guide.target="_blank";
  guide.rel="noopener noreferrer";
  const controls = el("div","","sop-cropix-controls");
  const lookup = el("select");
  let inputs;
  const results = el("div","","sop-cropix-results");
  const launch = button("Open CROPIX reference lookup",async () => {
    launch.disabled = true;
    try {
      const config = await api(path + "/cropix");
      box.append(controls,results);
      for (const query of config.queries) lookup.add(new Option(query.label,query.key));
      const fields = el("div","","sop-cropix-fields");
      const load = button("Fetch reference data",async () => {
        const args = new URLSearchParams({query:lookup.value,...Object.fromEntries(inputs.map(
          ([key,input]) => [key,input.value]
        ))});
        load.disabled = true;
        results.replaceChildren();
        message.textContent = "Contacting the DOA gateway…";
        try {
          const response = await api(path+"/cropix?"+args.toString());
          message.textContent = response.label + " · " + response.fetched;
          const source = el("a","Source endpoint");
          source.href=response.source;
          source.target="_blank";
          source.rel="noopener noreferrer";
          const list = el("ul");
          results.append(source);
          if (!response.records.length) {
            results.append(el("p","The DOA gateway returned no rows for this selection."));
          } else {
            const search = el("input");
            search.type = "search";
            const matches = el("small");
            const format = row => Object.entries(row).map(([k,v])=>k+" "+(v===null?"—":v)).join(" · ");
            const renderRows = () => {
              const term = search.value.trim().toLowerCase();
              const visible = response.records.map(format).filter(line=>line.toLowerCase().includes(term));
              list.replaceChildren(...visible.slice(0,30).map(line=>el("li",line)));
              matches.textContent = "Showing " + Math.min(visible.length,30) + " of " + visible.length + " matching records";
            };
            search.addEventListener("input",renderRows);
            results.append(field("Find a reference row",search),matches,list);
            renderRows();
          }
          if (draftVersion && response.records.length) {
            const save = button("Attach reference to draft",async () => {
              save.disabled = true;
              try {
                await api(path+"/cropix","POST",{query:args.get("query"),
                  parameters:Object.fromEntries([...args].filter(([name])=>name!=="query")),version:draftVersion});
                await refresh();
                status("CROPIX reference attached to the sample draft.");
              } catch (error) { status(error.message); save.disabled = false; }
            });
            results.append(save);
          }
          const exportButton = button("Download lookup as JSON",() => {
            const file = new Blob([JSON.stringify(response,null,2)],{type:"application/json"});
            const anchor = el("a");
            anchor.href = URL.createObjectURL(file);
            anchor.download = "cropix-reference.json";
            anchor.click();
            setTimeout(() => URL.revokeObjectURL(anchor.href),1000);
          });
          results.append(exportButton);
        } catch (error) { message.textContent=error.message; status(error.message); }
        finally { load.disabled=false; }
      });
      function update() {
        fields.replaceChildren();
        const query = config.queries.find(item => item.key===lookup.value);
        inputs=query.parameters.map(param => {
          const input=el("input");
          input.type=param.type==="id"?"number":"text";
          if (param.type==="id") input.min="1";
          input.placeholder=param.placeholder||"";
          fields.append(field(param.label,input));
          return [param.key,input];
        });
        results.replaceChildren();
      }
      lookup.onchange=update;
      controls.append(field("Reference dataset",lookup),fields,load);
      message.textContent=config.message;
      if (!config.available) load.disabled=true;
      update();
      launch.remove();
    } catch (error) {
      message.textContent=error.message;
      launch.disabled=false;
    }
  });
  box.append(el("h4","CROPIX cultivation-area source"),message,guide,launch);
  return box;
}
