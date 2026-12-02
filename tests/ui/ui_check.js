/* End-to-end checks of the R2R Control Centre web app in headless Chromium.
   Run directly with `node tests/ui/ui_check.js` or through pytest (tests/test_ui.py). */
const path = require("path");
const assert = require("assert");
const { chromium } = require("playwright");

const ROOT = path.resolve(__dirname, "..", "..");
const URL = "file://" + path.join(ROOT, "docs", "index.html");
const VIEWS = ["inbox", "calendar", "recs", "journals", "variance", "accruals", "agent", "report", "controls", "audit", "settings"];

async function open(browser, opts) {
  const page = await browser.newPage(opts);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.goto(URL);
  await page.waitForSelector(".wi");
  return { page, errors };
}
const go = (page, hash) => page.evaluate(h => { location.hash = h; }, hash).then(() => page.waitForTimeout(150));

const checks = {
  async "opens on the work queue with the expected position"(b) {
    const { page, errors } = await open(b, { viewport: { width: 1440, height: 900 } });
    assert.match(await page.locator("#rail .ready").innerText(), /60%/);
    assert.match(await page.locator(".tab[data-v=inbox]").innerText(), /42/);
    assert.strictEqual(await page.locator(".wi").count(), 42);
    assert.match(await page.locator(".wi").first().innerText(), /JE-2611-060/);
    assert.deepStrictEqual(errors, []);
  },

  async "every tab renders without errors"(b) {
    const { page, errors } = await open(b, { viewport: { width: 1440, height: 900 } });
    for (const v of VIEWS) {
      await go(page, v);
      assert.strictEqual(await page.locator(`.tab[data-v=${v}]`).getAttribute("aria-selected"), "true", v);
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
    const before = await page.locator(".tab[data-v=inbox] .ct").innerText();
    await page.fill("input[name=FLUX_ABS]", "500000");
    await page.locator("#cfg button[type=submit]").click();
    const after = await page.locator(".tab[data-v=inbox] .ct").innerText();
    assert.ok(Number(after) < Number(before), `${after} < ${before}`);
  },

  async "the Excel template uploads and reproduces the demo queue"(b) {
    const { page, errors } = await open(b, { viewport: { width: 1440, height: 900 } });
    await go(page, "settings");
    await page.locator("input[type=file]").setInputFiles(path.join(ROOT, "docs", "close-data-template.xlsx"));
    await page.waitForFunction(() => /Imported|Uploaded/.test(document.querySelector(".ctx").innerText), null, { timeout: 10000 });
    assert.match(await page.locator(".tab[data-v=inbox]").innerText(), /42/);
    assert.match(await page.locator("#rail .ready").innerText(), /60%/);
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
    assert.match(await page.locator("#rail .lock").innerText(), /WD\+5, 7 Dec/);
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
