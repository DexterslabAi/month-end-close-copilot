/* End-to-end checks of the R2R Control Centre web app in headless Chromium.
   Run directly with `node tests/ui/ui_check.js` or through pytest (tests/test_ui.py). */
const path = require("path");
const assert = require("assert");
const { chromium } = require("playwright");

const ROOT = path.resolve(__dirname, "..", "..");
const URL = "file://" + path.join(ROOT, "docs", "index.html");
const VIEWS = ["home", "inbox", "workday", "calendar", "recs", "certify", "journals", "variance", "accruals", "schedules", "ic", "report", "evidence", "agent", "audit", "period", "register", "roles", "integrations", "controls", "settings"];
const GROUP = { home: "home", inbox: "work", workday: "plan", calendar: "plan", recs: "close", certify: "close", schedules: "close", ic: "close", register: "admin", journals: "close", variance: "close", accruals: "close", report: "reports", evidence: "reports", agent: "reports", audit: "reports", period: "admin", roles: "admin", integrations: "admin", controls: "admin", settings: "admin" };

async function open(browser, opts, hash = "inbox", user = "NW") {
  const page = await browser.newPage({ acceptDownloads: true, ...opts });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.goto(URL + "#" + hash);
  await page.waitForSelector(hash === "inbox" ? ".wi" : `.view[data-view=${hash.split("/")[0] || "home"}] h1`);
  if (user !== "RK") await page.selectOption("#user", user); // most checks act as Niamh Walsh, who prepared the planted items
  return { page, errors };
}
const go = (page, hash) => page.evaluate(h => { location.hash = h; }, hash).then(() => page.waitForTimeout(150));

const checks = {
  async "opens on Home with the role-based summary"(b) {
    const { page, errors } = await open(b, { viewport: { width: 1440, height: 900 } }, "", "RK");
    assert.strictEqual(await page.evaluate(() => CloseApp.state().view), "home");
    assert.match(await page.locator(".view[data-view=home] h1").innerText(), /Good afternoon, Rahul/);
    assert.match(await page.locator("#role").innerText(), /Group financial controller/);
    assert.match(await page.locator(".htile").first().innerText(), /60%/);
    assert.strictEqual(await page.locator(".att li").count(), 5);
    await page.locator('.att [data-id="JE-2611-060"]').click();
    assert.match(await page.locator(".op-head h2").innerText(), /JE-2611-060/);
    await page.selectOption("#user", "AB");
    await go(page, "home");
    assert.match(await page.locator(".view[data-view=home] h1").innerText(), /Aoife/);
    assert.match(await page.locator(".quick").innerText(), /Period close/);
    assert.deepStrictEqual(errors, []);
  },

  async "My work shows the queue with the expected position"(b) {
    const { page, errors } = await open(b, { viewport: { width: 1440, height: 900 } });
    assert.match(await page.locator("#ctx .ready").innerText(), /60%/);
    assert.match(await page.locator(".nav a[data-g=work]").innerText(), /42/);
    assert.strictEqual(await page.locator(".wi").count(), 42);
    assert.match(await page.locator(".wi").first().innerText(), /JE-2611-060/);
    assert.deepStrictEqual(errors, []);
  },

  async "every tab renders without errors"(b) {
    const { page, errors } = await open(b, { viewport: { width: 1440, height: 900 } });
    for (const v of VIEWS) {
      await go(page, v);
      assert.strictEqual(await page.locator(".nav a[aria-current=page]").getAttribute("data-g"), GROUP[v], v);
      if (GROUP[v] !== "home" && GROUP[v] !== "work") assert.strictEqual(await page.locator(".subnav a[aria-current=page]").getAttribute("data-v"), v);
      if (v !== "inbox") assert.ok(await page.locator(`.view[data-view=${v}] h1`).count(), `${v} has a heading`);
    }
    assert.deepStrictEqual(errors, []);
  },

  async "object page sections all render"(b) {
    const { page, errors } = await open(b, { viewport: { width: 1440, height: 900 } });
    const n = await page.locator(".op-sec button").count();
    assert.ok(n >= 6);
    for (let i = 0; i < n; i++) {
      await page.locator(".op-sec button").nth(i).click();
      assert.strictEqual(await page.locator(".op-sec button").nth(i).getAttribute("aria-selected"), "true");
      assert.ok((await page.locator(".op-body").innerText()).length > 20);
    }
    assert.deepStrictEqual(errors, []);
  },

  async "segregation of duties blocks the preparer and dual approval needs a second person"(b) {
    const { page } = await open(b, { viewport: { width: 1440, height: 900 } });
    const approve = page.locator(".op-head button[data-act=approve]");
    assert.ok(await approve.isDisabled(), "Niamh prepared JE-2611-060 and cannot approve it");
    await page.selectOption("#user", "DK");
    assert.ok(!(await approve.isDisabled()));
    await approve.click();
    assert.match(await page.locator("#toast").innerText(), /second approver/i);
    await page.locator(".seg button[data-k=pending2]").click();
    assert.match(await page.locator(".wi").first().innerText(), /JE-2611-060/);
    await page.locator(".wi").first().click();
    assert.ok(await page.locator(".op-head button[data-act=approve]").isDisabled(), "the same person cannot give both approvals");
  },

  async "an override needs a written reason and is logged"(b) {
    const { page } = await open(b, { viewport: { width: 1440, height: 900 } });
    await page.locator(".wi", { hasText: "REC-1300" }).click();
    await page.locator(".op-head button[data-act=override]").click();
    await page.locator("button[data-act=ov-save]").click();
    assert.match(await page.locator("#ov-err").innerText(), /at least 10/);
    await page.fill("#ov-why", "Refund confirmed by the organiser in writing.");
    await page.locator("button[data-act=ov-save]").click();
    await go(page, "audit");
    assert.match(await page.locator(".view[data-view=audit]").innerText(), /Recommendation overridden/);
  },

  async "prompt-injection tester flags instruction-like text"(b) {
    const { page } = await open(b, { viewport: { width: 1440, height: 900 } });
    await go(page, "controls");
    await page.locator("button[data-act=inj]").click();
    assert.match(await page.locator("#injr").innerText(), /withheld|quarantin|flag/i);
  },

  async "a changed threshold re-runs the controls"(b) {
    const { page } = await open(b, { viewport: { width: 1440, height: 900 } });
    await go(page, "settings");
    const before = await page.locator(".nav a[data-g=work] .ct").innerText();
    await page.fill("input[name=FLUX_ABS]", "500000");
    await page.locator("#cfg button[type=submit]").click();
    const after = await page.locator(".nav a[data-g=work] .ct").innerText();
    assert.ok(parseInt(after) < parseInt(before), `${after} < ${before}`);
  },

  async "the Excel template uploads and reproduces the demo queue"(b) {
    const { page, errors } = await open(b, { viewport: { width: 1440, height: 900 } });
    await go(page, "settings");
    await page.locator("input[type=file]").setInputFiles(path.join(ROOT, "docs", "close-data-template.xlsx"));
    await page.waitForFunction(() => /Imported|Uploaded/.test(document.querySelector(".ctx").innerText), null, { timeout: 10000 });
    assert.match(await page.locator(".nav a[data-g=work]").innerText(), /42/);
    assert.match(await page.locator("#ctx .ready").innerText(), /60%/);
    assert.deepStrictEqual(errors, []);
  },

  async "mobile layout has no horizontal scroll"(b) {
    const { page, errors } = await open(b, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    for (const v of [...VIEWS, "inbox/REC-1300"]) {
      await go(page, v);
      const w = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(w <= 391, `${v} scrollWidth ${w}`);
    }
    assert.deepStrictEqual(errors, []);
  },

  async "headline figures match the data"(b) {
    const { page } = await open(b, { viewport: { width: 1440, height: 900 } });
    const k = await page.evaluate(() => CloseApp.kpis());
    assert.deepStrictEqual([k.readiness, k.queue, k.tasksDone, k.recsClean, k.jesHeld, k.proposals], [60, 42, 15, 14, 8, 9]);
    assert.strictEqual(k.proposalValue.toFixed(2), "124096.69");
    assert.strictEqual(k.pnl.toFixed(2), "-50284.19");
    assert.match(await page.locator("#ctx .lock").innerText(), /WD\+5, 7 Dec/);
  },

  async "a third approver completes a dual approval the preparer cannot give"(b) {
    const { page } = await open(b, { viewport: { width: 1440, height: 900 } });
    await page.selectOption("#user", "DK");
    await page.locator(".op-head button[data-act=approve]").click();
    await page.selectOption("#user", "AB");
    await page.locator(".seg button[data-k=pending2]").click();
    await page.locator('.wi[data-id="JE-2611-060"]').click();
    await page.locator(".op-head button[data-act=approve]").click();
    const wf = await page.evaluate(() => CloseApp.state().byId["JE-2611-060"].wf);
    assert.strictEqual(wf.state, "done");
    assert.deepStrictEqual(wf.approvals, ["David Kearney", "Aoife Brennan"]);
  },

  async "an override after a first approval clears that approval"(b) {
    const { page } = await open(b, { viewport: { width: 1440, height: 900 } });
    await page.selectOption("#user", "DK");
    await page.locator('.wi[data-id="REC-1400"]').click();
    await page.locator(".op-head button[data-act=approve]").click();
    await page.selectOption("#user", "NW");
    await page.locator(".seg button[data-k=pending2]").click();
    await page.locator('.wi[data-id="REC-1400"]').click();
    await page.locator(".op-head button[data-act=override]").click();
    await page.fill("#ov-why", "Counterparty confirmed a timing difference.");
    await page.locator("button[data-act=ov-save]").click();
    const wf = await page.evaluate(() => CloseApp.state().byId["REC-1400"].wf);
    assert.strictEqual(wf.state, "pending2");
    assert.deepStrictEqual(wf.approvals, ["Niamh Walsh"]);
  },

  async "invalid settings and files are rejected with a clear message"(b) {
    const { page } = await open(b, { viewport: { width: 1440, height: 900 } });
    await go(page, "settings");
    await page.fill("input[name=WORK_START]", "22");
    await page.locator("#cfg button[type=submit]").click();
    assert.match(await page.locator("#toast").innerText(), /Not saved/);
    assert.strictEqual(await page.evaluate(() => CloseEngine.config.WORK_START), 7);
    const bad = path.join(require("os").tmpdir(), "not-a-workbook.txt");
    require("fs").writeFileSync(bad, "plain text");
    await page.locator("input[type=file]").setInputFiles(bad);
    assert.match(await page.locator(".vlist").innerText(), /not an Excel workbook/);
  },

  async "settings changes keep a continuous audit trail"(b) {
    const { page } = await open(b, { viewport: { width: 1440, height: 900 } });
    await go(page, "settings");
    await page.fill("input[name=REC_MATERIALITY]", "5000");
    await page.locator("#cfg button[type=submit]").click();
    await page.locator("[data-act=reset-cfg]").click();
    const audit = await page.evaluate(() => CloseApp.state().audit);
    assert.ok(audit.every((a, i) => a.n === i + 1), "entries are numbered in order");
    assert.ok(audit.every((a, i) => !i || a.ts >= audit[i - 1].ts), "timestamps never go backwards");
    assert.ok(audit.some(a => a.event === "Settings changed") && audit.some(a => a.event === "Settings restored"));
  },
  async "only finance leads can lock the period, and a lock stops approvals until the CFO reopens it"(b) {
    const { page, errors } = await open(b, { viewport: { width: 1440, height: 900 } }, "period");
    assert.ok(await page.locator("button[data-act=lock]").isDisabled(), "the financial controller cannot lock");
    await page.selectOption("#user", "DK");
    await page.locator("button[data-act=lock]").click();
    await page.locator("button[data-act=lock-save]").click();
    assert.match(await page.locator("#lk-err").innerText(), /at least 10/);
    await page.fill("#lk-why", "Open items carried to December with CFO agreement.");
    await page.locator("button[data-act=lock-save]").click();
    assert.match(await page.locator("#ctx .lock").innerText(), /locked by David Kearney/i);
    assert.ok(await page.locator("button[data-act=reopen]").isDisabled(), "the head of finance cannot reopen");
    await go(page, "inbox/REC-1400");
    assert.ok(await page.locator(".op-head button[data-act=approve]").isDisabled(), "no approvals while locked");
    await go(page, "settings");
    await page.fill("input[name=REC_MATERIALITY]", "5000");
    await page.locator("#cfg button[type=submit]").click();
    assert.match(await page.locator("#toast").innerText(), /locked/);
    assert.strictEqual(await page.evaluate(() => CloseEngine.config.REC_MATERIALITY), 1000);
    await page.selectOption("#user", "AB");
    await go(page, "period");
    await page.locator("button[data-act=reopen]").click();
    await page.fill("#ro-why", "Late supplier credit note must be booked in November.");
    await page.locator("button[data-act=reopen-save]").click();
    assert.match(await page.locator("#ctx .lock").innerText(), /Period open/);
    const ev = await page.evaluate(() => CloseApp.state().audit.map(a => a.event));
    assert.ok(ev.includes("Period locked") && ev.includes("Period reopened"));
    assert.deepStrictEqual(errors, []);
  },

  async "permissions are shown by role and enforced"(b) {
    const { page, errors } = await open(b, { viewport: { width: 1440, height: 900 } }, "roles");
    assert.strictEqual(await page.locator(".matrix tbody tr").count(), 10);
    assert.strictEqual(await page.locator(".matrix thead th").count(), 6);
    await page.selectOption("#user", "DK");
    await go(page, "settings");
    await page.locator("input[type=file]").setInputFiles(path.join(ROOT, "docs", "close-data-template.xlsx"));
    assert.match(await page.locator(".vlist").innerText(), /cannot upload/);
    assert.deepStrictEqual(errors, []);
  },

  async "the audit evidence pack downloads as a workbook and the export is logged"(b) {
    const { page, errors } = await open(b, { viewport: { width: 1440, height: 900 } }, "evidence");
    await page.waitForFunction(() => /^[0-9a-f]{64}$/.test(document.querySelector("#ev-hash").textContent));
    const [dl] = await Promise.all([page.waitForEvent("download"), page.locator("button[data-act=evidence-dl]").click()]);
    assert.strictEqual(dl.suggestedFilename(), "R2R-evidence-pack-IE01-2026-11.xlsx");
    const file = await dl.path();
    const names = await page.evaluate(b64 => XLSX.read(b64, { type: "base64" }).SheetNames, require("fs").readFileSync(file).toString("base64"));
    assert.deepStrictEqual(names, ["Summary", "Decisions", "Control results", "Segregation of duties", "Adjustments", "Settings", "Key controls", "Rec certification", "Schedules", "Intercompany", "Audit log"]);
    const last = await page.evaluate(() => CloseApp.state().audit.at(-1));
    assert.strictEqual(last.event, "Evidence pack exported");
    assert.match(last.detail, /SHA-256 [0-9a-f]{16}/);
    assert.deepStrictEqual(errors, []);
  },

  async "integrations refresh is simulated and logged"(b) {
    const { page, errors } = await open(b, { viewport: { width: 1440, height: 900 } }, "integrations");
    assert.strictEqual(await page.locator("button[data-act=test-conn]").count(), 6);
    await page.locator("button[data-act=sync]").click();
    assert.match(await page.locator("#toast").innerText(), /simulated/);
    assert.ok(await page.evaluate(() => CloseApp.state().audit.some(a => a.event === "Integrations refreshed")));
    assert.deepStrictEqual(errors, []);
  },

  async "list reports export to CSV"(b) {
    const { page } = await open(b, { viewport: { width: 1440, height: 900 } }, "recs");
    const [dl] = await Promise.all([page.waitForEvent("download"), page.locator("button[data-act=export-csv]").click()]);
    const csv = require("fs").readFileSync(await dl.path(), "utf8").split("\n");
    assert.strictEqual(csv.length, 25, "header plus 24 reconciliations");
    assert.match(csv[0], /^"Account","Name"/);
  },

  async "rows can be opened with the keyboard"(b) {
    const { page } = await open(b, { viewport: { width: 1440, height: 900 } }, "journals");
    await page.locator('.view[data-view=journals] .lnk[data-id="JE-2611-060"]').focus();
    await page.keyboard.press("Enter");
    assert.ok(await page.locator("#drawer.on").count());
    assert.match(await page.locator("#drawer h2").innerText(), /JE-2611-060/);
    await page.keyboard.press("Escape");
    assert.strictEqual(await page.locator("#drawer.on").count(), 0);
  },
  async "Run agent is one click away and replays the review"(b) {
    const { page, errors } = await open(b, { viewport: { width: 1440, height: 900 } }, "", "RK");
    await page.waitForFunction(() => document.querySelector(".agent-panel [data-n]").textContent === "42", null, { timeout: 10000 });
    assert.match(await page.locator(".agent-panel").innerText(), /154 records screened/);
    await page.locator(".shell button[data-act=run-agent]").click();
    await page.locator("button[data-act=speed][data-k='99']").click();
    await page.waitForFunction(() => /Run complete/.test(document.querySelector("#term").innerText), null, { timeout: 15000 });
    assert.strictEqual(await page.evaluate(() => CloseApp.state().view), "agent");
    assert.ok(await page.evaluate(() => CloseApp.state().audit.some(a => a.event === "Agent run started")));
    assert.deepStrictEqual(errors, []);
  },  async "R2R additions: certification, schedules, journal limits, intercompany and key controls"(b) {
    const { page, errors } = await open(b, { viewport: { width: 1440, height: 900 } }, "certify", "RK");
    await page.locator("button[data-act=certify][data-id=REC-1010]").click();
    assert.match(await page.locator("tr", { hasText: "Bank, AIB current account" }).innerText(), /Certified by Rahul Dilip Kumar/);
    assert.ok(await page.locator("button[data-act=certify][data-id=REC-1015]").isDisabled(), "open exceptions block certification");
    await page.selectOption("#user", "NW");
    await page.evaluate(() => { location.hash = "schedules"; });
    await page.waitForTimeout(150);
    await page.locator("button[data-act=sched-approve][data-k=lease]").click();
    assert.match(await page.locator(".view[data-view=schedules]").innerText(), /Approved by Niamh Walsh/);
    assert.match(await page.locator(".view[data-view=schedules]").innerText(), /agrees to the supporting balance in REC-1300/);
    await page.selectOption("#user", "RK");
    await page.evaluate(() => { location.hash = "journals"; });
    await page.waitForTimeout(150);
    assert.match(await page.locator(".view[data-view=journals]").innerText(), /3 journals outside limits/);
    await page.evaluate(() => { location.hash = "ic"; });
    await page.waitForTimeout(150);
    assert.match(await page.locator(".view[data-view=ic]").innerText(), /72,000\.00 held back until UK01 records it/);
    await page.evaluate(() => { location.hash = "register"; });
    await page.waitForTimeout(150);
    assert.strictEqual(await page.locator(".view[data-view=register] tbody tr").count(), 17);
    const audit = await page.evaluate(() => CloseApp.state().audit.map(a => a.event));
    assert.ok(audit.includes("Reconciliation certified") && audit.includes("Lease schedule approved"));
    assert.deepStrictEqual(errors, []);
  },
  async "workday plan shows live RAG status and switches months with working-day dates"(b) {
    const { page, errors } = await open(b, { viewport: { width: 1440, height: 900 } }, "workday", "RK");
    const heads = async () => page.$$eval(".wdp thead th:not(.pc) span", s => s.map(x => x.innerText).join(", "));
    assert.strictEqual(await heads(), "Thu 26 Nov, Fri 27 Nov, Mon 30 Nov, Tue 1 Dec, Wed 2 Dec, Thu 3 Dec, Fri 4 Dec, Mon 7 Dec");
    assert.ok(await page.locator(".wdp thead th.today").count() === 1);
    assert.ok(await page.locator(".wdp button.act.r").count() > 0, "late or critical activities are red");
    await page.locator("[data-act=wd-month][data-n='1']").click();
    assert.strictEqual(await heads(), "Tue 29 Dec, Wed 30 Dec, Thu 31 Dec, Mon 4 Jan, Tue 5 Jan, Wed 6 Jan, Thu 7 Jan, Fri 8 Jan", "skips 25 and 28 Dec and 1 Jan");
    assert.match(await page.locator(".mlbl").innerText(), /Planned/);
    assert.strictEqual(await page.locator(".wdp button.act").count(), 0, "a future month is read only");
    await page.locator("[data-act=wd-month][data-n='0']").click();
    await page.locator("[data-act=wd-month][data-n='-1']").click();
    assert.match(await page.locator(".mlbl").innerText(), /October 2026\s+Closed/);
    await page.locator("[data-act=wd-month][data-n='0']").click();
    await page.locator(".wdp button.act", { hasText: "account reconciliations due" }).first().click();
    await page.waitForFunction(() => CloseApp.state().view === "recs", null, { timeout: 5000 });
    assert.deepStrictEqual(errors, []);
  },
};

(async () => {
  const browser = await chromium.launch();
  let failed = 0;
  for (const [name, fn] of Object.entries(checks)) {
    try { await fn(browser); console.log("ok   " + name); }
    catch (e) { failed++; console.log("FAIL " + name + "\n     " + e.message); }
  }
  await browser.close();
  console.log(`${Object.keys(checks).length - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
