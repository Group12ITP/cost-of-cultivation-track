// Run against an isolated workspace with a fresh database and a local server.
const {
  chromium
} = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

(async () => {
  const base = process.env.COC_TEST_URL;
  if (!base || !["127.0.0.1", "localhost"].includes(new URL(base).hostname)) throw Error(
    "Set COC_TEST_URL to the isolated test server.");
  const browser = await chromium.launch({
    executablePath: process.env.COC_BROWSER_PATH || undefined,
    headless: true
  });
  try {
    const page = await browser.newPage({
      viewport: {
        width: 1490,
        height: 950
      }
    });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(base);
    await page.getByLabel("Username", {
      exact: true
    }).fill(process.env.COC_TEST_USER);
    await page.getByLabel("Password", {
      exact: true
    }).fill(process.env.COC_TEST_PASSWORD);
    await page.getByRole("button", {
      name: "Open workspace"
    }).click();
    await page.getByRole("heading", {
      name: "Programme overview"
    }).waitFor();
    if (await page.getByRole("button", {
        name: "Preview supplied workbook"
      }).count()) {
      await page.getByRole("button", {
        name: "Preview supplied workbook"
      }).click();
      await page.getByRole("button", {
        name: "Inspect",
        exact: true
      }).first().click({
        timeout: 90000
      });
      await page.getByRole("button", {
        name: "Approve import",
        exact: true
      }).click();
      const confirm = page.getByRole("dialog").getByRole("button", {
        name: /approve|confirm/i
      });
      if (await confirm.isVisible().catch(() => false)) await confirm.click();
      await page.waitForFunction(() => !document.querySelector(".sync-root[aria-busy=true]"), null, {
        timeout: 90000
      });
      await page.locator('[data-nav="overview"]').click();
    }
    await page.locator(".metric strong").filter({
      hasText: "959"
    }).waitFor();

    const map=page.getByRole("region",{name:"Sri Lanka programme map",exact:true});
    const mapValue=(panel,label)=>panel.locator(".dm-metric").filter({has:page.getByText(label,{exact:true})}).locator("dd").innerText();
    const locations=panel=>panel.getByRole("combobox",{name:"Go to district or source location"});
    const showMap=panel=>panel.getByRole("button",{name:"Show map",exact:true}).click();
    await map.locator('[data-district="Ampara"]').waitFor();
    assert.equal(await map.locator("[data-district]").count(),25);
    assert.equal(await mapValue(map,"Completed"),"27");
    assert.equal(await mapValue(map,"Not Completed"),"13");
    assert.equal(await mapValue(map,"Recorded questionnaires"),"959");
    await map.getByRole("button",{name:"Ampara · 3 records",exact:true}).focus();
    await page.keyboard.press("Enter");
    assert.equal(await mapValue(map,"Completed"),"3");
    assert.equal(await mapValue(map,"Not Completed"),"0");
    assert.equal(await mapValue(map,"Recorded questionnaires"),"157");
    await map.getByRole("button",{name:"View records",exact:true}).click();
    assert.equal(await page.locator("#modal .body button").count(),3);
    assert.match(await page.locator("#modal").innerText(),/Amapara East/);
    await page.locator("#modal button[aria-label=Close]").click();
    await map.getByRole("button",{name:"Badulla · 5 records",exact:true}).click();
    assert.equal(await mapValue(map,"Not Completed"),"5");
    assert.equal(await mapValue(map,"Recorded questionnaires"),"Unreported");
    assert.equal(await map.locator(".dm-preview li").count(),3);
    await map.locator(".dm-preview button").first().click();
    await page.locator("#modal h2").filter({hasText:"Badulla"}).waitFor();
    await page.locator("#modal button[aria-label=Close]").click();
    if(process.env.COC_TEST_MAP_SCREENSHOT)
      await map.screenshot({path:process.env.COC_TEST_MAP_SCREENSHOT,animations:"disabled"});
    await locations(map).selectOption({label:"Mahaweli H"});
    assert.equal(await mapValue(map,"Recorded questionnaires"),"94");
    await locations(map).selectOption("Colombo");
    assert.match(await map.locator(".dm-empty").innerText(),/No records match/);
    await locations(map).selectOption("");
    await map.getByRole("combobox",{name:"Map shading",exact:true}).selectOption("questionnaires");
    assert.equal(await map.locator('[data-district="Badulla"]').getAttribute("data-shade"),"none");
    await map.getByRole("combobox",{name:"Map shading",exact:true}).selectOption("completed");
    await page.getByRole("button",{name:"Tabulation · In Progress · 8 of 40",exact:true}).click();
    assert.equal(await page.locator("#modal .body button").count(),8);
    await page.getByRole("button",{name:"Close",exact:true}).click();
    await page.getByRole("combobox",{name:"Location measure"}).selectOption("missing");
    assert.match(await page.locator(".viz-grid").nth(1).innerText(),/Missing counts/);
    await page.getByRole("combobox",{name:"Location measure"}).selectOption("volume");
    const launch=page.locator(".landing-header");
    await launch.waitFor();
    assert.match(await launch.evaluate(el=>getComputedStyle(el).backgroundImage),/field-landscape/);
    assert.equal(await page.locator(".workspace-launch-card").count(),11);
    await page.getByRole("link",{name:"Skip to main content"}).focus();
    await page.keyboard.press("Enter");
    assert.equal(await page.evaluate(()=>document.activeElement.id),"page-content");
    if(process.env.COC_TEST_DESIGN_DIR){
      await page.evaluate(()=>window.scrollTo(0,0));
      await page.screenshot({path:path.join(process.env.COC_TEST_DESIGN_DIR,"overview.png"),animations:"disabled"});
    }
    // A legacy per-season filter formerly made a Chrome profile silently show 25–0.
    const yala=await page.getByRole("combobox",{name:"Agricultural season"}).inputValue();
    await page.evaluate(season=>localStorage.setItem("filters:"+season,JSON.stringify({reported:true})),yala);
    await page.locator('[data-nav="progress"]').click();
    await page.reload();
    const tracker=page.getByRole("region",{name:"Programmes by status"});
    await tracker.getByRole("button",{name:"Completed · 27 programmes",exact:true}).waitFor();
    await tracker.getByRole("button",{name:"Not Completed · 13 programmes",exact:true}).waitFor();
    const coverage=page.getByRole("combobox",{name:"Questionnaire counts",exact:true});
    await page.getByRole("button",{name:"Filters",exact:true}).click();
    assert.equal(await coverage.inputValue(),"");
    await coverage.selectOption("reported");
    await page.getByRole("button",{name:"Apply",exact:true}).click();
    const notice=page.locator(".filter-scope");
    assert.match(await notice.innerText(),/25 of 40 programmes shown/);
    await tracker.getByRole("button",{name:"Completed · 25 programmes shown, 27 in season",exact:true}).waitFor();

    const progressMap=page.getByRole("region",{name:"Workflow district map",exact:true});
    await showMap(progressMap);
    assert.equal(await mapValue(progressMap,"Completed"),"25");
    assert.equal(await mapValue(progressMap,"Not Completed"),"0");
    assert.equal(await mapValue(progressMap,"Recorded questionnaires"),"959");
    await tracker.getByRole("button",{name:"Not Completed · 0 programmes shown, 13 in season",exact:true}).click();
    await tracker.getByText("No programmes with this status match the active filters.").waitFor();
    await page.locator('[data-nav="overview"]').click();
    assert.equal(await notice.count(),0,"Progress Tracker preferences must stay out of Overview");
    await page.locator('[data-nav="progress"]').click();
    await notice.getByRole("button",{name:"Clear filters"}).click();
    await tracker.getByRole("button",{name:"Not Completed · 13 programmes",exact:true}).waitFor();
    await page.reload();
    await tracker.getByRole("button",{name:"Completed · 27 programmes",exact:true}).waitFor();
    await page.locator('[data-nav="overview"]').click();
    if(process.env.COC_TEST_SCREENSHOT){
      await page.screenshot({path:process.env.COC_TEST_SCREENSHOT,animations:"disabled"});
    }
    await page.setViewportSize({width:390,height:844});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"Overview must fit mobile viewport");
    await locations(map).selectOption("Ampara");
    assert(await map.evaluate(node=>node.scrollWidth<=node.clientWidth),"District map fits the mobile viewport");
    if(process.env.COC_TEST_MAP_MOBILE_SCREENSHOT)
      await map.screenshot({path:process.env.COC_TEST_MAP_MOBILE_SCREENSHOT,animations:"disabled"});
    await page.getByRole("button",{name:"Toggle sidebar"}).click();
    await page.locator('[data-nav="field"]').click();
    await page.getByRole("button",{name:"Field trips",exact:true}).click();
    await page.locator(".trip-bar").first().click();
    assert(await page.locator(".month-detail").innerText());
    await page.getByRole("button",{name:"Toggle sidebar"}).click();
    await page.locator('[data-nav="overview"]').click();
    await page.setViewportSize({width:1490,height:950});
    await page.locator('[data-nav="planner"]').click();
    const planner=page.locator(".gp");
    await planner.getByRole("heading",{name:"Programme timeline"}).waitFor();
    assert.match(await planner.locator(".gp-month-summary").innerText(),/planned.*actual ranges/);
    assert.equal(await page.locator(".workspace-header .module-art").count(),1);
    const month=planner.getByRole("combobox",{name:"Go to month"});
    const calendar=planner.locator(".gp-scroll");
    assert.equal(await planner.getByRole("button",{name:"Month",exact:true}).getAttribute("aria-pressed"),"true");
    await planner.locator('.gp-tick[title="1 Sept 2026"], .gp-tick[title="1 Sep 2026"]').first().waitFor();
    const initialMonth=await month.inputValue();
    const pinned=planner.locator(".gp-axis-head .gp-pinned");
    const pinnedX=(await pinned.boundingBox()).x;
    await planner.getByRole("button",{name:"Next month",exact:true}).click();
    const secondMonth=await month.inputValue();
    assert.notEqual(secondMonth,initialMonth);
    assert(await calendar.evaluate(e=>e.scrollLeft>500));
    assert(Math.abs((await pinned.boundingBox()).x-pinnedX)<1,"Programme columns stay pinned");
    await calendar.evaluate(e=>e.scrollLeft=0);
    await page.waitForFunction(value=>document.querySelector('[aria-label="Go to month"]')?.value===value,initialMonth);
    await month.selectOption(secondMonth);
    await planner.getByRole("button",{name:"Full screen",exact:true}).click();
    await page.waitForFunction(()=>document.fullscreenElement?.classList.contains("gp"));
    assert.equal(await month.inputValue(),secondMonth,"Full screen preserves the chosen month");
    if(process.env.COC_TEST_PLANNER_SCREENSHOT){
      await planner.screenshot({path:process.env.COC_TEST_PLANNER_SCREENSHOT,animations:"disabled"});
    }
    await planner.getByRole("button",{name:"Month activities",exact:true}).click();
    const monthList=planner.getByRole("dialog",{name:"October 2026 activities"});
    await monthList.locator(".gp-activity-link").first().click();
    await planner.locator(".gp-drawer:not(.gp-month-drawer)[open]").getByText("Schedule",{exact:true}).waitFor();
    await planner.locator(".gp-drawer:not(.gp-month-drawer)[open]").getByRole("button",{name:"Close",exact:true}).click();
    await monthList.getByRole("button",{name:"Close",exact:true}).click();
    await planner.getByRole("button",{name:"Exit full screen",exact:true}).click();
    assert.equal(await month.inputValue(),secondMonth);
    await planner.getByRole("button",{name:"Previous month",exact:true}).click();
    assert.equal(await month.inputValue(),initialMonth);

    assert.equal(await planner.locator(".gp-stage-key").count(),14);
    assert.equal(await planner.locator(".district-map").count(),0,"Programme Planner has no map");
    assert(await page.evaluate(()=>typeof window.Motion?.animate==="function"),"Motion must load locally");
    await planner.getByRole("button",{name:"Planned",exact:true}).click();
    await planner.getByRole("combobox",{name:"Stage",exact:true}).selectOption("Field Programme");
    const bar=planner.locator(".gp-bar.planned").first();
    await bar.click();
    const drawer=planner.getByRole("dialog");
    await drawer.getByText("Source", {exact:true}).waitFor();
    const start=drawer.getByLabel("Start date");
    const original=await start.inputValue();
    const end=drawer.getByLabel("End date");
    const next=new Date((Date.parse(await end.inputValue())+86400000)).toISOString().slice(0,10);
    await end.fill(next);
    await drawer.getByLabel("Reason for change").fill("Verify undo, redo and commit");
    await drawer.getByRole("button",{name:"Stage change"}).click();
    const pending=planner.getByRole("button",{name:"Save 1 change",exact:true});
    await pending.waitFor();
    await planner.getByRole("button",{name:"Undo",exact:true}).click();
    assert.equal(await pending.count(),0);
    await planner.getByRole("button",{name:"Redo",exact:true}).click();
    const saved=page.waitForResponse(r=>r.url().endsWith("/api/schedule/commit"));
    await pending.click();
    const response=await saved;
    assert(response.ok(),"schedule should save atomically");
    assert.equal((await response.json())[0].start,original);
    await planner.getByText("Schedule changes saved.",{exact:true}).waitFor();
    const movable=planner.locator(".gp-bar.planned").first();
    const rect=await movable.boundingBox();
    assert(rect,"A planned bar should be available to drag");
    await page.mouse.move(rect.x+rect.width/2,rect.y+rect.height/2);
    await page.mouse.down();
    await page.mouse.move(rect.x+rect.width/2+16,rect.y+rect.height/2,{steps:6});
    await page.mouse.up();
    await drawer.waitFor();
    assert.notEqual(await drawer.getByLabel("Start date").inputValue(),original);
    await drawer.getByRole("button",{name:"Close",exact:true}).click();
    await planner.getByRole("button",{name:"Season",exact:true}).click();
    const seasonTicks=await planner.locator(".gp-tick").count();
    await planner.getByRole("button",{name:"Week",exact:true}).click();
    assert(await planner.locator(".gp-tick").count()>seasonTicks);
    await planner.getByRole("button",{name:"Season",exact:true}).click();
    await planner.getByRole("button",{name:"Full screen",exact:true}).click();
    await page.waitForFunction(()=>document.fullscreenElement?.classList.contains("gp"));
    await planner.getByRole("button",{name:"Exit full screen",exact:true}).click();
    await planner.getByRole("button",{name:"Actual",exact:true}).click();
    await planner.locator(".gp-bar.actual").first().waitFor();
    assert.equal(await planner.locator(".gp-bar.planned").count(),0);
    await planner.locator(".gp-bar.actual").first().click();
    await drawer.getByLabel("Measured progress (%)",{exact:true}).fill("63");
    await drawer.getByLabel("Reason for correction",{exact:true}).fill("Verified against field notes");
    await drawer.getByRole("button",{name:"Save actual correction",exact:true}).click();
    await planner.getByText("Actual activity corrected.",{exact:true}).waitFor();
    await planner.getByRole("button",{name:"Comparison",exact:true}).click();
    await planner.getByRole("combobox",{name:"Stage",exact:true}).selectOption("");
    await page.locator('[data-nav="field"]').click();
    const fieldRows=page.locator("tbody tr");
    assert.equal(await fieldRows.count(),40);
    assert.equal(await fieldRows.locator("svg.crop-art").count(),40);
    await page.getByRole("button",{name:"View all crops",exact:true}).click();
    assert(await page.locator("#modal .crop-tile").count()>10);
    await page.locator("#modal .crop-tile").first().click();
    await page.getByRole("dialog").getByRole("heading",{name:/programme records/}).waitFor();
    await page.locator("#modal[open] button").first().click();
    assert.equal(await fieldRows.locator("td:nth-child(4) .chip").filter({hasText:/^Completed$/}).count(),27);
    assert.equal(await fieldRows.locator("td:nth-child(4) .chip").filter({hasText:/^Not Completed$/}).count(),13);
    assert.equal(await fieldRows.locator("td:nth-child(5)").filter({hasText:/^Unreported$/}).count(),15);
    assert.equal(await fieldRows.locator("td:last-child").filter({hasText:/2026Yala Status:/}).count(),40);
    await page.locator('[data-nav="progress"]').click();
    await page.getByRole("heading",{name:/by crop category/}).waitFor();
    await page.locator('[data-nav="overview"]').click();
    const crop = "Browser QA " + Date.now();
    await page.locator(".metric").first().click();
    await page.getByRole("button", {
      name: "New programme"
    }).click();
    await page.getByRole("textbox", {
      name: "Crop", exact: true
    }).fill(crop);
    await page.getByLabel("District or region name").fill("QA district");
    await page.getByRole("button", {
      name: "Save",
      exact: true
    }).click();
    await page.getByRole("button", {
      name: crop,
      exact: true
    }).click();
    await page.getByRole("button", {
      name: "Update status",
      exact: true
    }).click();
    await page.locator("#modal select[name=status]").selectOption("Completed");
    await page.getByLabel("Reason for transition").fill("End-to-end verification");
    await page.getByRole("button", {
      name: "Save",
      exact: true
    }).click();
    await page.waitForSelector("#modal[open]", {
      state: "hidden"
    });
    const expected={
      field:"Field Programme comparison",progress:"Compare workflow stages",samples:"Compare sample coverage",
      officers:"Compare field officials",accommodation:"Compare accommodation facilities",
      reports:"Compare district / region groups",sync:"Compare worksheet reconciliation",admin:"Compare audit activity"
    };
    for(const [key,title] of Object.entries(expected)){
      if(key==="reports"){
        await page.route("**/reports/screen",async route=>{
          await new Promise(resolve=>setTimeout(resolve,250));
          await route.abort();
        },{times:1});
      }
      await page.locator('[data-nav="'+key+'"]').click();
      if(key==="reports"){
        await page.getByText("Compiling report",{exact:true}).waitFor();
        await page.getByRole("alert").getByText("The workspace could not load.",{exact:true}).waitFor();
        await page.getByRole("button",{name:"Try again",exact:true}).click();
      }
      const panel=page.getByRole("region",{name:title,exact:true});
      await panel.waitFor();
      assert.equal(await page.locator(".workspace-header svg.module-art").count(),1);
      if(process.env.COC_TEST_DESIGN_DIR){
        await page.evaluate(()=>window.scrollTo(0,0));
        await page.screenshot({path:path.join(process.env.COC_TEST_DESIGN_DIR,key+".png"),animations:"disabled"});
      }
      assert.equal(await panel.locator(".cmp-side").count(),2,key+" shows a two-group comparison");
      assert.equal(await page.locator(".cmp-page details").count(),0,key+" has no expand-arrow control");
      await page.setViewportSize({width:390,height:844});
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),key+" fits a narrow screen");
      await page.setViewportSize({width:1490,height:950});
      if(key==="field"){
        const old=await panel.getByRole("combobox",{name:"Location A"}).inputValue();
        const selectedB=await panel.getByRole("combobox",{name:"Location B"}).inputValue();
        await panel.getByRole("combobox",{name:"Location A"}).selectOption(selectedB);
        assert.equal(await panel.getByRole("combobox",{name:"Location B"}).inputValue(),old);
        await panel.getByRole("button",{name:"View records"}).first().click();
        await page.locator("#modal[open] button").first().click();
        await page.getByRole("button",{name:"Field trips",exact:true}).click();

        await page.getByRole("region",{name:"Compare survey coverage"}).waitFor();
        const tripMap=page.getByRole("region",{name:"Field trip map",exact:true});
        await showMap(tripMap);
        const allTrips=await mapValue(tripMap,"Field trips");
        await page.getByRole("searchbox",{name:"Search records"}).fill("no-trip-with-this-name");
        assert.equal(await mapValue(tripMap,"Field trips"),"0");
        await page.getByRole("searchbox",{name:"Search records"}).clear();
        assert.equal(await mapValue(tripMap,"Field trips"),allTrips);
      }
      if(key==="progress"){
        await panel.getByRole("combobox",{name:"Stage B"}).selectOption("Analysis");
        assert.match(await panel.locator(".cmp-side-b").innerText(),/Analysis/);
        assert.equal(await panel.locator('.cmp-measure').filter({hasText:"Unreported"}).locator('.cmp-b strong').innerText(),"41");
        const grid=page.getByRole("region",{name:"Programmes by status"});
        const complete=grid.getByRole("button",{name:"Completed · 28 programmes",exact:true});
        await complete.click();
        const cards=grid.locator(".wf-programme");
        assert.equal(await cards.count(),9);
        const firstSource=await cards.first().innerText();
        await grid.getByRole("button",{name:"Page 2",exact:true}).click();
        assert.notEqual(await cards.first().innerText(),firstSource);
        assert.match(await grid.getByRole("status").innerText(),/10–18 of 28/);
        await grid.getByRole("searchbox",{name:"Search programmes within status"}).fill(crop);
        assert.equal(await cards.count(),1);
        await cards.first().click();
        await page.getByRole("heading",{name:crop+" · QA district",exact:true}).waitFor();
        await page.locator("#modal[open] button").first().click();
        await grid.getByRole("searchbox").fill("nothing-to-match");
        await grid.getByText("No programmes match your search.").waitFor();
        await grid.getByRole("searchbox").clear();
        if(process.env.COC_TEST_STATUS_SCREENSHOT){
          await grid.screenshot({path:process.env.COC_TEST_STATUS_SCREENSHOT,animations:"disabled"});
        }
        await page.getByLabel("Workflow stage",{exact:true}).selectOption("Tabulation");
        await grid.getByRole("button",{name:"In Progress · 8 programmes",exact:true}).click();
        assert.equal(await cards.count(),8);
        await cards.first().dragTo(grid.getByRole("button",{name:"Completed · 8 programmes",exact:true}));
        assert.equal(await page.locator("#modal select[name=status]").inputValue(),"Completed");
        await page.locator("#modal[open] button").first().click();
        await page.setViewportSize({width:390,height:844});
        assert(await grid.evaluate(e=>e.scrollWidth<=e.clientWidth),"Status and programme cards fit the mobile viewport");
        await page.setViewportSize({width:1490,height:950});
        await page.getByRole("button",{name:"Activity table",exact:true}).click();
        await page.getByRole("heading",{name:"Programme register",exact:true}).waitFor();
      }
      if(key==="samples"){

        const samplesMap=page.getByRole("region",{name:"Sample allocation map",exact:true});
        await showMap(samplesMap);
        assert(Number((await mapValue(samplesMap,"Sample allocation rows")).replaceAll(",",""))>0);
        await page.getByRole("heading",{name:"Verified sample achievement"}).waitFor();
        assert.match(await page.locator(".sample-coverage").innerText(),/0 of \d+ target allocations/);
        await page.getByRole("button",{name:"Questionnaire submissions",exact:true}).click();

        await page.getByRole("region",{name:"Compare questionnaire reporting"}).waitFor();
        const submissionMap=page.getByRole("region",{name:"Questionnaire submission map",exact:true});
        await showMap(submissionMap);
        assert.equal(await mapValue(submissionMap,"Recorded questionnaires"),"760");
      }
      if(key==="officers"){
        const illustration=page.locator(".cmp-art");
        await page.waitForFunction(()=>document.querySelector(".cmp-art")?.naturalWidth>0);
        assert.equal(await illustration.getAttribute("alt"),"");
        assert.match(await panel.locator(".cmp-measures").innerText(),/Verified days[\s\S]*Unreported/);
        await panel.getByRole("button",{name:"View records"}).first().click();
        await page.getByRole("dialog").getByRole("heading",{name:"Linked records"}).waitFor();
        await page.getByRole("dialog").getByRole("button",{name:"Close",exact:true}).click();
        if(process.env.COC_TEST_COMPARISON_SCREENSHOT){
          await page.screenshot({path:process.env.COC_TEST_COMPARISON_SCREENSHOT,animations:"disabled"});
        }
        await page.setViewportSize({width:390,height:844});
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"Officer cards must fit mobile");
        await page.setViewportSize({width:1490,height:950});
        await page.getByRole("button",{name:"Officer attendance",exact:true}).click();
        await page.getByRole("region",{name:"Compare attendance evidence"}).waitFor();
      }

      if(key==="reports"){
        await page.getByRole("combobox",{name:"Report type",exact:true}).selectOption("district");
        const reportsMap=page.getByRole("region",{name:"Report district map",exact:true});
        await showMap(reportsMap);
        await locations(reportsMap).selectOption("Ampara");
        assert.equal(await mapValue(reportsMap,"Questionnaires"),"157");
        await reportsMap.getByRole("button",{name:"View records",exact:true}).click();
        const reportRows=page.getByRole("dialog",{name:"Ampara report rows"});
        assert.equal(await reportRows.locator("tbody tr").count(),2);
        await reportRows.getByRole("button",{name:"Close",exact:true}).click();
      }
      if(key==="accommodation"){
        const facilitiesMap=page.getByRole("region",{name:"Accommodation map",exact:true});
        await facilitiesMap.getByText("28 of 28 facilities mapped",{exact:true}).waitFor();
        assert.equal(await facilitiesMap.getByRole("button",{name:"Hide map",exact:true}).count(),0);
        await facilitiesMap.getByRole("button",{name:"Kilinochchi",exact:true}).click();
        await facilitiesMap.getByRole("heading",{name:"Kilinochchi",exact:true}).waitFor();
        assert.equal(await mapValue(facilitiesMap,"Recorded rooms"),"4");
        assert.equal(await mapValue(facilitiesMap,"Verified available rooms"),"Unreported");
        assert.match(await facilitiesMap.locator(".am-contact").innerText(),/021-2285406/);
        const grouped=facilitiesMap.getByRole("button",{name:/Colombo, Narahenpita · 2 nearby facilities/});
        await grouped.focus();
        await page.keyboard.press("Enter");
        await facilitiesMap.getByRole("button",{name:"Narahenpita",exact:true}).click();
        assert.equal(await mapValue(facilitiesMap,"Recorded rooms"),"1");
        await facilitiesMap.getByRole("button",{name:"View facility record",exact:true}).click();
        const detail=page.getByRole("dialog");
        await detail.getByRole("heading",{name:"Narahenpita",exact:true}).waitFor();
        await detail.getByRole("button",{name:"Close",exact:true}).click();
        const facilityPicker=facilitiesMap.getByRole("combobox",{name:"Find a facility"});
        await facilityPicker.selectOption({label:"Katunayake"});
        assert.equal(await mapValue(facilitiesMap,"Recorded rooms"),"5","Room count comes from the workbook");
        if(process.env.COC_TEST_MAP_SCREENSHOT)
          await facilitiesMap.screenshot({path:process.env.COC_TEST_MAP_SCREENSHOT.replace(/\.png$/,"-facilities.png"),animations:"disabled"});
        await page.setViewportSize({width:390,height:844});
        assert(await facilitiesMap.evaluate(node=>node.scrollWidth<=node.clientWidth),"Facility map fits mobile");
        await page.setViewportSize({width:1490,height:950});
        const searchFacilities=page.getByRole("searchbox",{name:"Search records"});
        await searchFacilities.fill("Katunayake");
        await facilitiesMap.getByText("1 of 1 facilities mapped",{exact:true}).waitFor();
        assert.equal(await facilitiesMap.locator(".am-marker").count(),1);
        await searchFacilities.clear();
        await facilitiesMap.getByText("28 of 28 facilities mapped",{exact:true}).waitFor();
        assert.match(await panel.locator(".cmp-measures").innerText(),/Verified available rooms[\s\S]*Unreported/);
      }
      if(key==="sync"){
        await page.getByRole("button",{name:"Inspect",exact:true}).first().click();
        await page.getByRole("button",{name:"Worksheet coverage",exact:true}).click();
        assert.equal(await page.locator(".sync-card tbody tr").count(),14);
        await page.getByRole("link",{name:"Download source workbook",exact:true}).waitFor();
        await page.getByRole("button",{name:"Timeline review (86)",exact:true}).click();
        const sync=page.locator(".sync-root");
        await sync.getByRole("searchbox",{name:"Search records",exact:true}).fill("DR36:DS36");
        await sync.getByText("DR36:DS36",{exact:true}).waitFor();
        assert.equal(await sync.locator("tbody tr").count(),1);
        await sync.getByRole("button",{name:"Details",exact:true}).click();
        await sync.getByRole("dialog").getByText(/DR6:DS6 has no month heading/).waitFor();
        await sync.getByRole("dialog").getByRole("button",{name:"Close",exact:true}).click();
        await page.getByRole("button",{name:"Worksheet coverage",exact:true}).click();
        await page.getByRole("button",{name:"Programmes in 2026Yala Status",exact:true}).click();
        await page.getByRole("table").getByText("2026Yala Status",{exact:true}).first().waitFor();
      }
      if(key==="admin"){
        await page.locator(".cmp-audit-card").first().click();
        await page.getByRole("heading",{name:"Audit event",exact:true}).waitFor();
        await page.locator("#modal[open] button").first().click();
      }
    }
    await page.locator('[data-nav="approvals"]').click();
    await page.getByRole("button",{name:"New COC case",exact:true}).click();
    const newCoc = page.getByRole("dialog",{name:"New COC case",exact:true});
    await newCoc.getByLabel("Case title").fill("COC browser approval");
    await newCoc.getByRole("button",{name:"Create case",exact:true}).click();
    await page.getByRole("heading",{name:"COC browser approval",exact:true}).waitFor();
    await page.getByRole("button",{name:"Assign responsibilities",exact:true}).click();
    const assign = page.getByRole("dialog",{name:"Assign responsibilities",exact:true});
    await assign.getByLabel("Reviewer",{exact:true}).selectOption({label:"workflow-test · System Administrator"});
    await assign.getByLabel("Assignment or change reason").fill("Reviewer for SOP check");
    await assign.getByRole("button",{name:"Save assignment",exact:true}).click();
    await page.getByText("Responsibilities saved.",{exact:true}).waitFor();
    const sop = page.locator(".sop-detail");
    await sop.getByLabel("CROPIX source or cultivation-area file reference").fill("Written export");
    await sop.getByLabel("Method or selection reference").fill("Supervisor's approved sample sheet");
    await sop.getByRole("button",{name:"Add register row",exact:true}).click();
    await sop.getByLabel("District", {exact:true}).fill("Ampara");
    await sop.getByLabel("AI range", {exact:true}).fill("AI-A");
    await sop.getByLabel("Sample size",{exact:true}).fill("3");
    await sop.getByRole("button",{name:"Save draft",exact:true}).click();
    await sop.getByRole("button",{name:"Submit for review",exact:true}).click();
    await sop.getByRole("button",{name:"Approve version",exact:true}).click();
    const approval = page.getByRole("dialog",{name:"Approve version · Version 1",exact:true});
    await approval.getByLabel("Review note").fill("Checked sample allocation");
    await approval.getByRole("button",{name:"Approve version",exact:true}).click();
    await page.getByText("Version approved.",{exact:true}).waitFor();

    await page.locator('[data-nav="cropcut"]').click();
    await page.getByRole("button",{name:"New Crop Cut case",exact:true}).click();
    const newCropCut = page.getByRole("dialog",{name:"New Crop Cut case",exact:true});
    await newCropCut.getByLabel("Case title").fill("Crop Cut browser case");
    await newCropCut.getByRole("button",{name:"Create case",exact:true}).click();
    await page.getByRole("heading",{name:"Land-factor workstream",exact:true}).waitFor();
    await page.getByRole("heading",{name:"Survey workstream",exact:true}).waitFor();
    await page.getByRole("button",{name:"Open CROPIX reference lookup",exact:true}).click();
    await page.getByRole("combobox",{name:"Reference dataset",exact:true}).waitFor();
    if(process.env.COC_TEST_SOP_SCREENSHOT)
      await page.screenshot({path:process.env.COC_TEST_SOP_SCREENSHOT,animations:"disabled"});
    await page.setViewportSize({width:390,height:844});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"SOP workspace fits mobile");
    await page.setViewportSize({width:1490,height:950});
    await page.locator('[data-nav="overview"]').click();

    assert.deepEqual(errors, []);
    console.log(
      "Passed all existing workspaces, district maps and drilldowns, illustrated navigation, report loading/retry, timeline filtering, SOP approvals and Crop Cut, mobile layouts, and workbook reconciliation."
      );
  } finally {
    await browser.close()
  }
})().catch(err => {
  console.error(err);
  process.exitCode = 1
});
