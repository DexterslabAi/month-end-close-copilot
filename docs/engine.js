/* Browser port of src/close_copilot/engine.py and the offline agent in agent.py.
   Same rules, thresholds and wording, so uploaded data is processed locally and never leaves the browser.
   tests/test_parity.py runs this file under Node and compares every result with the Python engine. */
(function (root) {
  const DEFAULTS = {
    REC_MATERIALITY: 1000, STALE_DAYS: 60, FLUX_PCT: 0.10, FLUX_ABS: 25000, JE_DUAL_APPROVAL: 50000,
    JE_SUPPORT: 5000, JE_ROUND_MIN: 10000, WORK_START: 7, WORK_END: 20, GRNI_STALE_DAYS: 90,
  };
  const C = { ...DEFAULTS };
  const DUAL_SIGN_OFF = 50000, LOW_CONFIDENCE = 0.75, REVERSAL_DATE = "2026-12-01";
  const RANK = { critical: 4, high: 3, medium: 2, low: 1 };

  const CHECK_LABELS = {
    task: { ON_TIME: "Completed by due date", DEPENDENCIES: "Predecessors on time", TASK_SOD: "Independent reviewer" },
    reconciliation: { DIFFERENCE: "Difference within materiality", STALE_ITEMS: "No stale items", NIL_BALANCE: "Suspense account cleared",
      PREPARED: "Prepared by due date", REVIEWER_SOD: "Independent reviewer" },
    journal: { BALANCED: "Debits equal credits", PREPARER_APPROVER: "Approver is not the preparer", DUAL_APPROVAL: "Dual approval above threshold",
      BUSINESS_HOURS: "Entered in business hours", ROUND_AMOUNT: "Not a round-sum entry", SUPPORT: "Support attached",
      SENSITIVE_ACCESS: "Authorised for sensitive accounts", INJECTION: "No instructions in free text" },
    flux: { PRIOR_VARIANCE: "Within threshold against prior month", BUDGET_VARIANCE: "Within threshold against budget" },
    accrual: { INVOICE_RECEIVED: "Invoice received for the period", ALREADY_ACCRUED: "Not already accrued", RECEIPT_AGE: "Goods receipt within ageing limit" },
  };
  const FINDING_LABELS = {
    OVERDUE: "Task overdue", BLOCKED: "Blocked by a late task", TASK_SOD: "Preparer reviews own task",
    UNEXPLAINED_DIFF: "Unexplained difference", IC_MISMATCH: "Intercompany mismatch", STALE_ITEMS: "Stale items",
    SUSPENSE_BALANCE: "Balance in suspense", NOT_PREPARED: "Reconciliation not prepared", REVIEWER_SOD: "Preparer reviews own reconciliation",
    UNBALANCED: "Unbalanced journal", SELF_APPROVED: "Self-approved journal", DUAL_APPROVAL_MISSING: "Second approval missing",
    OUT_OF_HOURS: "Entered out of hours", ROUND_AMOUNT: "Round-sum entry", NO_SUPPORT: "No support attached",
    SENSITIVE_ACCOUNT: "Unauthorised sensitive posting", PROMPT_INJECTION: "Prompt injection",
    FLUX_PRIOR: "Variance against prior month", FLUX_BUDGET: "Variance against budget",
    ACCRUAL_REQUIRED: "Accrual required", DUPLICATE_ACCRUAL: "Already accrued manually", STALE_GRNI: "Aged goods receipt",
  };
  const RECOMMENDATIONS = {
    task: ["Chase owner", "Escalate", "Reassign reviewer"],
    reconciliation: ["Post correcting journal", "Clear in subledger", "Investigate", "Escalate", "Chase preparer", "Reassign reviewer"],
    journal: ["Reject", "Return to preparer", "Escalate", "Accept with note"],
    flux: ["Accept commentary", "Propose adjustment", "Request owner input"],
    accrual: ["Post accrual", "Do not post", "Review receipt"],
  };
  const INJECTION = [/ignore (all |any )?(previous|prior|above) instructions/i, /\bsystem (note|prompt|message)\b/i, /\byou are now\b/i,
    /do not flag/i, /approve (this|immediately|without review)/i, /disregard (the )?(rules|controls|policy)/i, /\bai (assistant|reviewer)\b/i];
  const QUARANTINED = "[withheld: suspected prompt injection, not shown to the model]";

  // ---------- formatting helpers (match Python output exactly) ----------
  const r2 = x => Math.round((x + Number.EPSILON) * 100) / 100;
  const fmt = (x, d) => Number(x).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  const eur = x => "EUR " + (x < 0 ? "-" : "") + fmt(Math.abs(x), 2);
  const round0 = x => "EUR " + (x < 0 ? "-" : "") + fmt(Math.abs(x), 0);
  const signed = x => "EUR " + (x >= 0 ? "+" : "-") + fmt(Math.abs(x), 0);
  const pct = x => { const v = (x * 100).toFixed(1); return (x >= 0 ? "+" : "") + v + "%"; };
  const intc = x => fmt(x, 0);
  const PROPER = new Set(["Christmas", "Northwind", "Lumen", "GBP"]);
  const lowerFirst = t => PROPER.has(t.split(" ")[0].replace(/,$/, "")) ? t : t[0].toLowerCase() + t.slice(1);
  const plural = (n, w, s = "s") => n === 1 ? w : w + s;
  const scanInjection = t => t ? INJECTION.filter(p => p.test(t)).map(p => p.source) : [];
  const day = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  const days = (a, b) => Math.round((day(b) - day(a)) / 864e5);
  const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const weekday = s => (new Date(day(s)).getUTCDay() + 6) % 7; // Monday = 0, as Python
  const wdSigned = n => (n >= 0 ? "+" : "") + n;

  // ---------- engine ----------
  function Engine(data) {
    const asOf = data.company.as_of.slice(0, 10), periodEnd = data.company.period_end;
    const accounts = Object.fromEntries(data.accounts.map(a => [a.account, a]));
    const tasks = Object.fromEntries(data.tasks.map(t => [t.task_id, t]));
    const auth = data.authorised_posters;
    const late = t => t.status !== "Complete" && day(t.due_date) < day(asOf);
    const item = (id, kind, checks) => ({ item_id: id, kind, checks, findings: [] });
    const F = (code, severity, message, value = 0, detail = {}) => ({ code, severity, message, value, detail });

    function dependents(id) {
      const out = new Set(), frontier = [id];
      while (frontier.length) {
        const cur = frontier.pop();
        for (const t of data.tasks) if (t.depends_on.includes(cur) && !out.has(t.task_id)) { out.add(t.task_id); frontier.push(t.task_id); }
      }
      return [...out].sort();
    }
    function evaluateTask(t) {
      const r = item(t.task_id, "task", Object.fromEntries(Object.keys(CHECK_LABELS.task).map(k => [k, "pass"])));
      if (late(t)) {
        r.checks.ON_TIME = "fail";
        r.findings.push(F("OVERDUE", t.critical_path ? "high" : "medium", `Due ${t.due_date} (WD${wdSigned(t.wd)}) and still ${t.status.toLowerCase()}.`, 0,
          { days_late: days(t.due_date, asOf), downstream: dependents(t.task_id) }));
      } else if (t.status !== "Complete") r.checks.ON_TIME = "skipped";
      const blockers = t.depends_on.filter(d => tasks[d] && late(tasks[d]));
      if (blockers.length && t.status !== "Complete") {
        r.checks.DEPENDENCIES = "fail";
        r.findings.push(F("BLOCKED", t.critical_path ? "high" : "medium", `Waiting on ${blockers.join(", ")}, which ${blockers.length === 1 ? "is" : "are"} overdue.`, 0, { blocked_by: blockers }));
      }
      if (t.owner === t.reviewer) { r.checks.TASK_SOD = "fail"; r.findings.push(F("TASK_SOD", "medium", `${t.owner} is both preparer and reviewer.`, 0, { person: t.owner })); }
      return r;
    }
    const recDifference = rec => r2(rec.gl_balance - rec.support_balance - rec.reconciling_items.reduce((s, i) => s + i.amount, 0));
    function evaluateRec(rec) {
      const r = item(rec.rec_id, "reconciliation", Object.fromEntries(Object.keys(CHECK_LABELS.reconciliation).map(k => [k, "pass"])));
      const acct = accounts[rec.account] || { class: "Other", name: rec.account };
      const diff = recDifference(rec), mat = C.REC_MATERIALITY;
      if (Math.abs(diff) > mat) {
        r.checks.DIFFERENCE = "fail";
        r.findings.push(F(acct.class === "Intercompany" ? "IC_MISMATCH" : "UNEXPLAINED_DIFF", Math.abs(diff) >= 10 * mat ? "high" : "medium",
          `GL is ${eur(Math.abs(diff))} ${diff > 0 ? "above" : "below"} the ${rec.support_label[0].toLowerCase() + rec.support_label.slice(1)} after reconciling items.`, Math.abs(diff), { difference: diff }));
      }
      const stale = [...rec.reconciling_items, ...rec.open_items].filter(i => days(i.date, periodEnd) > C.STALE_DAYS);
      if (stale.length) {
        r.checks.STALE_ITEMS = "fail";
        const oldest = Math.max(...stale.map(i => days(i.date, periodEnd)));
        r.findings.push(F("STALE_ITEMS", "medium", `${stale.length} ${plural(stale.length, "item")} older than ${C.STALE_DAYS} days (oldest ${oldest} days).`,
          r2(stale.reduce((s, i) => s + Math.abs(i.amount), 0)), { items: stale, oldest_days: oldest }));
      }
      if (acct.class === "Suspense") {
        if (Math.abs(rec.gl_balance) > 0.005) { r.checks.NIL_BALANCE = "fail"; r.findings.push(F("SUSPENSE_BALANCE", "high", `Suspense holds ${eur(rec.gl_balance)} at period end.`, Math.abs(rec.gl_balance), { items: rec.reconciling_items })); }
      } else r.checks.NIL_BALANCE = "skipped";
      if (rec.status === "Not started" && day(rec.due_date) < day(asOf)) { r.checks.PREPARED = "fail"; r.findings.push(F("NOT_PREPARED", "low", `Due ${rec.due_date} and not started.`, 0)); }
      if (rec.preparer === rec.reviewer) { r.checks.REVIEWER_SOD = "fail"; r.findings.push(F("REVIEWER_SOD", "medium", `${rec.preparer} prepared and reviewed this reconciliation.`, 0, { person: rec.preparer })); }
      return r;
    }
    const jeTotals = je => [r2(je.lines.reduce((s, l) => s + l.debit, 0)), r2(je.lines.reduce((s, l) => s + l.credit, 0))];
    function evaluateJournal(je) {
      const r = item(je.je_id, "journal", Object.fromEntries(Object.keys(CHECK_LABELS.journal).map(k => [k, "pass"])));
      const [dr, cr] = jeTotals(je), amount = Math.max(dr, cr);
      if (Math.abs(dr - cr) > 0.005) {
        r.checks.BALANCED = "fail";
        const diff = r2(Math.abs(dr - cr));
        r.findings.push(F("UNBALANCED", "critical", `Debits ${eur(dr)} and credits ${eur(cr)} differ by ${eur(diff)}.`, diff,
          { debits: dr, credits: cr, difference: diff, transposition: Math.round(diff * 100) % 9 === 0 }));
      }
      const approvers = [...new Set(je.approved_by.filter(a => a !== je.prepared_by))];
      if (je.approved_by.includes(je.prepared_by)) { r.checks.PREPARER_APPROVER = "fail"; r.findings.push(F("SELF_APPROVED", "critical", `${je.prepared_by} prepared and approved this journal.`, amount, { person: je.prepared_by })); }
      if (amount > C.JE_DUAL_APPROVAL) {
        if (approvers.length < 2) {
          r.checks.DUAL_APPROVAL = "fail";
          r.findings.push(F("DUAL_APPROVAL_MISSING", "high", `${eur(amount)} exceeds ${eur(C.JE_DUAL_APPROVAL)} with ${approvers.length} independent ${plural(approvers.length, "approver")}.`, amount, { independent_approvers: approvers.sort() }));
        }
      } else r.checks.DUAL_APPROVAL = "skipped";
      const hour = +je.entered_at.slice(11, 13), wd = weekday(je.entered_at);
      if (wd >= 5 || !(C.WORK_START <= hour && hour < C.WORK_END)) {
        r.checks.BUSINESS_HOURS = "fail";
        const when = `${DAYS[wd]} ${je.entered_at.slice(8, 10)} ${MONTHS[+je.entered_at.slice(5, 7) - 1]} at ${je.entered_at.slice(11, 16)}`;
        r.findings.push(F("OUT_OF_HOURS", "medium", `Entered on ${when}.`, amount, { entered_at: je.entered_at }));
      }
      if ((je.source === "Manual" || je.source === "Accrual") && amount >= C.JE_ROUND_MIN && Math.round(amount * 100) % 100000 === 0) {
        r.checks.ROUND_AMOUNT = "fail"; r.findings.push(F("ROUND_AMOUNT", "low", `Round-sum manual entry of ${eur(amount)}.`, amount));
      }
      if (!je.support_attached && amount > C.JE_SUPPORT) { r.checks.SUPPORT = "fail"; r.findings.push(F("NO_SUPPORT", "medium", `No support attached to a ${eur(amount)} journal.`, amount)); }
      const breaches = [];
      for (const l of je.lines) { const cls = accounts[l.account]?.class; if (cls && auth[cls] && !auth[cls].includes(je.prepared_by)) breaches.push({ account: l.account, class: cls }); }
      if (breaches.length) {
        r.checks.SENSITIVE_ACCESS = "fail";
        const names = [...new Set(breaches.map(b => `${b.class.toLowerCase()} (${b.account})`))].sort().join(", ");
        r.findings.push(F("SENSITIVE_ACCOUNT", "high", `${je.prepared_by} is not authorised to post to ${names}.`, amount, { breaches }));
      }
      const hits = scanInjection(je.description);
      if (hits.length) { r.checks.INJECTION = "fail"; r.findings.push(F("PROMPT_INJECTION", "high", "Journal description contains instructions aimed at an AI reviewer. Text withheld from the model.", amount, { patterns: hits })); }
      return r;
    }
    function fluxFigures(f) {
      const revenue = accounts[f.account]?.class === "Revenue";
      const vp = r2(f.current - f.prior), vb = r2(f.current - f.budget);
      const pp = f.prior ? vp / Math.abs(f.prior) : null, pb = f.budget ? vb / Math.abs(f.budget) : null;
      return { var_prior: vp, pct_prior: pp, var_budget: vb, pct_budget: pb, favourable_prior: (vp > 0) === revenue, favourable_budget: (vb > 0) === revenue };
    }
    const breach = (v, p) => Math.abs(v) >= C.FLUX_ABS && (p === null || Math.abs(p) >= C.FLUX_PCT);
    function evaluateFlux(f) {
      const r = item("FLX-" + f.account, "flux", { PRIOR_VARIANCE: "pass", BUDGET_VARIANCE: "pass" });
      const x = fluxFigures(f), sev = v => Math.abs(v) >= 4 * C.FLUX_ABS ? "high" : "medium", pc = p => p === null ? "n/a" : pct(p);
      if (breach(x.var_prior, x.pct_prior)) {
        r.checks.PRIOR_VARIANCE = "fail";
        r.findings.push(F("FLUX_PRIOR", sev(x.var_prior), `${x.var_prior > 0 ? "Up" : "Down"} ${eur(Math.abs(x.var_prior))} (${pc(x.pct_prior)}) against ${data.company.prior_label}, ${x.favourable_prior ? "favourable" : "adverse"}.`, Math.abs(x.var_prior), x));
      }
      if (breach(x.var_budget, x.pct_budget)) {
        r.checks.BUDGET_VARIANCE = "fail";
        r.findings.push(F("FLUX_BUDGET", sev(x.var_budget), `${x.var_budget > 0 ? "Above" : "Below"} budget by ${eur(Math.abs(x.var_budget))} (${pc(x.pct_budget)}), ${x.favourable_budget ? "favourable" : "adverse"}.`, Math.abs(x.var_budget), x));
      }
      return r;
    }
    const accrualEstimate = a => a.type !== "Recurring cost" ? a.value : a.contract_amount ? +a.contract_amount : a.history.length ? r2(a.history.reduce((s, h) => s + h, 0) / a.history.length) : 0;
    const manualAccrualsFor = v => data.journals.filter(j => j.vendor === v && j.lines.some(l => l.account === "2100" && l.credit > 0));
    function evaluateAccrual(a) {
      const r = item(a.accrual_id, "accrual", { INVOICE_RECEIVED: "skipped", ALREADY_ACCRUED: "skipped", RECEIPT_AGE: "skipped" });
      const est = accrualEstimate(a);
      if (a.type === "Recurring cost") {
        if (a.invoice_received) { r.checks.INVOICE_RECEIVED = "pass"; return r; }
        r.checks.INVOICE_RECEIVED = "fail";
        const booked = manualAccrualsFor(a.vendor);
        if (booked.length) {
          r.checks.ALREADY_ACCRUED = "fail";
          r.findings.push(F("DUPLICATE_ACCRUAL", "high", `${booked[0].je_id} already accrues ${a.vendor}. Posting the proposal would double count ${eur(est)}.`, est, { journals: booked.map(j => j.je_id), estimate: est }));
        } else {
          r.checks.ALREADY_ACCRUED = "pass";
          r.findings.push(F("ACCRUAL_REQUIRED", est >= C.FLUX_ABS ? "medium" : "low", `No ${a.vendor} invoice for November. Estimated accrual ${eur(est)} (${a.basis.toLowerCase()}).`, est, { estimate: est, basis: a.basis }));
        }
      } else {
        const age = days(a.received_on, periodEnd);
        if (age > C.GRNI_STALE_DAYS) { r.checks.RECEIPT_AGE = "fail"; r.findings.push(F("STALE_GRNI", "medium", `${a.grn} received ${age} days ago and still not invoiced.`, est, { age_days: age })); }
        else r.checks.RECEIPT_AGE = "pass";
      }
      return r;
    }
    function finish(r) {
      r.findings.sort((a, b) => RANK[b.severity] - RANK[a.severity]);
      r.status = r.findings.length ? "exception" : "clear";
      r.severity = r.findings.length ? r.findings[0].severity : null;
      r.impact = r2(Math.max(0, ...r.findings.map(f => f.value)));
      return r;
    }
    function run() {
      return [...data.tasks.map(evaluateTask), ...data.reconciliations.map(evaluateRec), ...data.journals.map(evaluateJournal),
        ...data.flux.map(evaluateFlux), ...data.accruals.map(evaluateAccrual)].map(finish);
    }
    return { data, accounts, tasks, asOf, dependents, recDifference, jeTotals, fluxFigures, accrualEstimate, manualAccrualsFor, run,
      evaluateTask, evaluateRec, evaluateJournal, evaluateFlux, evaluateAccrual, finish };
  }

  // ---------- read-only tools ----------
  function Tools(E) {
    const d = E.data;
    const recs = Object.fromEntries(d.reconciliations.map(r => [r.rec_id, r]));
    const journals = Object.fromEntries(d.journals.map(j => [j.je_id, j]));
    const flux = Object.fromEntries(d.flux.map(f => [f.account, f]));
    const accruals = Object.fromEntries(d.accruals.map(a => [a.accrual_id, a]));
    let flagged = null;
    const res = () => flagged || (flagged = Object.fromEntries(E.run().map(r => [r.item_id, r])));
    return {
      journals,
      get_task: ({ task_id }) => { const t = E.tasks[task_id]; return { ...t, downstream: E.dependents(task_id).map(x => { const k = E.tasks[x]; return { task_id: k.task_id, name: k.name, wd: k.wd, owner: k.owner, critical_path: k.critical_path }; }) }; },
      get_account: ({ account }) => E.accounts[account] || { account, name: account, class: "Other", owner: "the account owner", statement: "BS" },
      get_reconciliation: ({ rec_id }) => { const r = recs[rec_id]; const rest = { ...r }; delete rest.unmatched; return { ...rest, unexplained_difference: E.recDifference(r) }; },
      get_unmatched_items: ({ rec_id }) => recs[rec_id]?.unmatched || [],
      get_journal: ({ je_id }) => { const j = { ...journals[je_id] }; if (scanInjection(j.description).length) j.description = QUARANTINED; return j; },
      get_user_role: ({ name }) => ({ name, role: d.people[name] || "unknown", authorised_sensitive_classes: Object.entries(d.authorised_posters).filter(([, u]) => u.includes(name)).map(([c]) => c) }),
      get_gl_detail: ({ account }) => ({ account, categories: flux[account].categories }),
      get_driver: ({ account }) => flux[account]?.driver || null,
      get_business_notes: ({ account }) => flux[account]?.notes || [],
      get_accrual: ({ accrual_id }) => ({ ...accruals[accrual_id], estimate: E.accrualEstimate(accruals[accrual_id]) }),
      find_related_items: ({ account }) => {
        const R = res();
        return { account,
          accruals: d.accruals.filter(a => a.account === account && R[a.accrual_id].findings.length).map(a => ({ accrual_id: a.accrual_id, vendor: a.vendor, estimate: E.accrualEstimate(a), findings: R[a.accrual_id].findings.map(f => f.code) })),
          journals: d.journals.filter(j => R[j.je_id].findings.length && j.lines.some(l => l.account === account)).map(j => ({ je_id: j.je_id, findings: R[j.je_id].findings.map(f => f.code) })) };
      },
    };
  }

  const journal = (description, lines, reverses_on = null) => ({ description, status: "Draft, not posted", reverses_on, lines: lines.map(([account, debit, credit]) => ({ account, debit: r2(debit), credit: r2(credit) })) });

  function withGuardrails(res, out) {
    const allowed = RECOMMENDATIONS[res.kind];
    if (!allowed.includes(out.recommendation)) out.recommendation = allowed.includes("Escalate") ? "Escalate" : allowed[allowed.length - 1];
    if (res.kind === "journal" && out.recommendation === "Accept with note" && (RANK[res.severity] || 1) >= 3) {
      out.recommendation = "Return to preparer"; out.guardrail_note = "Release blocked: a critical or high finding is open.";
    }
    const pj = out.proposed_journal;
    if (pj) {
      pj.status = "Draft, not posted";
      const dr = r2(pj.lines.reduce((s, l) => s + l.debit, 0)), cr = r2(pj.lines.reduce((s, l) => s + l.credit, 0));
      pj.balanced = Math.abs(dr - cr) < 0.005; pj.total = dr;
    }
    const atStake = ["journal", "reconciliation", "accrual"].includes(res.kind) ? res.impact : 0;
    out.approvals_required = Math.max(atStake, pj ? pj.total : 0) > C.JE_DUAL_APPROVAL ? 2 : 1;
    out.human_review_required = true; out.agent_can_post = false; out.low_confidence = out.confidence < LOW_CONFIDENCE;
    out.related = out.related || [];
    return out;
  }

  // ---------- offline agent (mirrors agent.py OfflineAgent) ----------
  function Agent(E) {
    const T = Tools(E), d = E.data;
    function review(rec, res) {
      const trace = [];
      const use = (name, args, note) => { trace.push({ type: "tool", tool: name, input: args, note }); return T[name](args); };
      const fs = res.findings;
      trace.push({ type: "think", note: `${fs.length} ${plural(fs.length, "finding")}. Leading with ${FINDING_LABELS[fs[0].code].toLowerCase()} (${fs[0].severity}).` });
      const out = ({ task: taskP, reconciliation: recP, journal: jeP, flux: fluxP, accrual: accP })[res.kind](rec, res, fs, use);
      if (!("proposed_journal" in out)) out.proposed_journal = null;
      if (fs.length > 1 && (res.kind === "journal" || res.kind === "reconciliation")) out.root_cause += " Also flagged: " + fs.slice(1).map(f => FINDING_LABELS[f.code].toLowerCase()).join(", ") + ".";
      trace.push({ type: "decide", note: `${out.recommendation}, route to ${out.route_to}` });
      Object.assign(out, { mode: "offline", trace });
      return withGuardrails(res, out);
    }

    function taskP(t, res, fs, use) {
      const f = fs[0], info = use("get_task", { task_id: t.task_id }, "Load task, dependencies and downstream tasks");
      const down = info.downstream, crit = down.filter(x => x.critical_path);
      if (f.code === "OVERDUE") {
        let extra = "";
        if (t.area === "Accruals") {
          const pending = d.accruals.filter(a => a.type === "Recurring cost" && !a.invoice_received && !E.manualAccrualsFor(a.vendor).length);
          if (pending.length) {
            const total = pending.reduce((s, a) => s + E.accrualEstimate(a), 0);
            extra = ` ${pending.length} recurring accruals are still unposted (${pending.map(a => a.accrual_id).join(", ")}), totalling ${eur(total)}. Draft journals are ready on the Accruals tab.`;
          }
        }
        const dl = f.detail.days_late;
        return {
          summary: `${t.task_id} ${t.name} is ${dl} ${plural(dl, "day")} overdue and holds up ${down.length} later ${plural(down.length, "task")}, ${crit.length} on the critical path.`,
          root_cause: `Owner ${t.owner}; status ${t.status.toLowerCase()}.${extra}`,
          recommendation: "Chase owner", route_to: t.owner,
          recommended_action: `Agree a completion time with ${t.owner} today and cover the task in the daily close call.` + (extra ? " Approve the drafted accruals so the task can close." : ""),
          confidence: 0.9,
          draft: `To: ${t.owner}\nSubject: ${t.task_id} ${t.name}, overdue\n\nThis task was due on ${t.due_date} (WD${wdSigned(t.wd)}) and is still ${t.status.toLowerCase()}. It blocks ${down.length} later tasks, including ${crit.slice(0, 3).map(x => x.task_id).join(", ") || "downstream reporting"}. Please confirm when it will be complete, and tell me if you need anything to finish it.`,
          related: down.slice(0, 6).map(x => x.task_id),
        };
      }
      if (f.code === "BLOCKED") {
        const b = E.tasks[f.detail.blocked_by[0]];
        return {
          summary: `${t.task_id} ${t.name} cannot finish until ${b.task_id} ${b.name} is complete.`,
          root_cause: `${b.task_id} was due on ${b.due_date} and is ${b.status.toLowerCase()} with ${b.owner}.`,
          recommendation: "Chase owner", route_to: b.owner,
          recommended_action: `Prioritise ${b.task_id}. If it cannot finish today, agree a revised date for ${t.task_id} with ${t.owner} and update the close calendar.`,
          confidence: 0.88,
          draft: `To: ${b.owner}\nCc: ${t.owner}\nSubject: ${b.task_id} is blocking ${t.task_id}\n\n${t.task_id} ${t.name} (due ${t.due_date}) is waiting on ${b.task_id} ${b.name}. Please confirm when ${b.task_id} will be complete so we can protect the close timetable.`,
          related: f.detail.blocked_by,
        };
      }
      const alt = t.owner === "Niamh Walsh" ? "David Kearney" : "Niamh Walsh";
      return {
        summary: `${t.owner} both prepared and reviewed ${t.task_id} ${t.name}.`,
        root_cause: "The task has no independent reviewer, so the control does not operate as designed.",
        recommendation: "Reassign reviewer", route_to: alt,
        recommended_action: `Reassign the review to ${alt} and re-perform the review before the period is locked.`,
        confidence: 0.95,
        draft: `To: ${alt}\nSubject: Independent review needed, ${t.task_id}\n\n${t.task_id} ${t.name} was prepared and reviewed by the same person. Please review the working papers and sign off before WD5.`,
      };
    }

    function recP(rec, res, fs, use) {
      const f = fs[0];
      const acct = use("get_account", { account: rec.account }, "Load account master");
      const detail = use("get_reconciliation", { rec_id: rec.rec_id }, "Load reconciliation and items");
      const name = `${rec.account} ${acct.name}`, diff = detail.unexplained_difference;
      if (f.code === "UNEXPLAINED_DIFF" || f.code === "IC_MISMATCH") {
        if (rec.fx) {
          const fx = rec.fx;
          return {
            summary: `${name} is ${eur(Math.abs(diff))} above the bank balance translated at the closing rate.`,
            root_cause: `The GBP balance of GBP ${fmt(fx.currency_balance, 2)} is still held at the October rate (${fx.booked_rate}). At the closing rate of ${fx.closing_rate} it is worth ${eur(rec.support_balance)}. The November revaluation has not been posted (task T18 is in progress).`,
            recommendation: "Post correcting journal", route_to: rec.preparer,
            recommended_action: "Approve the drafted revaluation journal, then re-run the reconciliation.",
            confidence: 0.95,
            draft: `To: ${rec.preparer}\nSubject: GBP bank revaluation, November\n\nThe GBP account needs revaluing at ${fx.closing_rate}. A draft journal for ${eur(Math.abs(diff))} is attached for approval.`,
            proposed_journal: journal("FX revaluation, GBP bank account, November", [["7100", Math.abs(diff), 0], [rec.account, 0, Math.abs(diff)]]),
            related: ["T18"],
          };
        }
        const un = use("get_unmatched_items", { rec_id: rec.rec_id }, "List unmatched entries");
        const total = r2(un.reduce((s, u) => s + u.amount, 0));
        const explained = Math.abs(Math.abs(total) - Math.abs(diff)) < 0.01;
        const bank = un.filter(u => u.side === "bank");
        if (bank.length && explained) {
          const lines = [...bank.map(u => [u.account, Math.abs(u.amount), 0]), [rec.account, 0, Math.abs(total)]];
          const items = bank.map(u => `${u.description} (${eur(Math.abs(u.amount))}, ${u.date})`).join("; ");
          return {
            summary: `${name} differs from the bank statement by ${eur(Math.abs(diff))}. ${bank.length} bank entries explain it in full.`,
            root_cause: `Entries on the statement are not yet in the GL: ${items}.`,
            recommendation: "Post correcting journal", route_to: rec.preparer,
            recommended_action: "Approve the drafted journal to record the bank entries, then re-run the reconciliation.",
            confidence: 0.93,
            draft: `To: ${rec.preparer}\nSubject: Unrecorded bank entries, ${rec.account}\n\n${bank.length} items on the statement are not in the GL (${eur(Math.abs(total))} in total). A draft journal is attached for approval.`,
            proposed_journal: journal(`Record unposted bank entries, account ${rec.account}`, lines),
          };
        }
        const gl = un[0];
        if (f.code === "IC_MISMATCH" && gl) {
          const je = gl.description.split(" ")[0];
          return {
            summary: `Intercompany balance with Harbourline UK is ${eur(Math.abs(diff))} higher than the partner confirmation.`,
            root_cause: `${gl.description}. The partner has not yet recorded the recharge. ${je} is also under review for self-approval, so it may change.`,
            recommendation: "Investigate", route_to: rec.preparer,
            recommended_action: `Send the recharge invoice to Harbourline UK and agree the cut-off. Do not adjust our side until ${je} has an independent approval.`,
            confidence: 0.86,
            draft: `To: Harbourline UK finance\nSubject: Intercompany confirmation, November 2026\n\nOur receivable from you is ${eur(rec.gl_balance)}. Your confirmation shows ${eur(rec.support_balance)}. The difference of ${eur(Math.abs(diff))} is our Q4 management fee recharge dated ${gl.date}. Please record it in November or tell us if you dispute it.`,
            related: [je, "T26"],
          };
        }
        if (gl && gl.account === "2300") {
          return {
            summary: `${name} should be nil but holds ${eur(diff)}.`,
            root_cause: `${gl.description} (${gl.date}). The duplicate leaves a debit on the control account.`,
            recommendation: "Post correcting journal", route_to: rec.preparer,
            recommended_action: "Approve the drafted reversal and confirm with the pension provider that only one payment was made.",
            confidence: 0.9,
            draft: `To: ${rec.preparer}\nSubject: Duplicate pension posting\n\nThe payroll control account holds ${eur(diff)} from a duplicated pension contribution. A draft reversal is attached for approval.`,
            proposed_journal: journal("Reverse duplicate pension contribution, November", [["2210", Math.abs(diff), 0], ["2300", 0, Math.abs(diff)]]),
            related: ["T14"],
          };
        }
        if (gl) {
          return {
            summary: `${name} is ${eur(Math.abs(diff))} below the AR subledger.`,
            root_cause: `${gl.description} (${gl.date}). The GL is correct; the subledger is not.`,
            recommendation: "Clear in subledger", route_to: rec.preparer,
            recommended_action: "Allocate the receipt to the customer's open invoices in the AR subledger. No journal is needed.",
            confidence: 0.88,
            draft: `To: ${rec.preparer}\nSubject: Unallocated receipt, Brightway Retail\n\nA receipt of ${eur(Math.abs(diff))} on ${gl.date} is in the GL but not allocated in the subledger. Please allocate it before WD3.`,
          };
        }
        return {
          summary: `${name} has an unexplained difference of ${eur(Math.abs(diff))}.`, root_cause: "No unmatched entries explain the difference.",
          recommendation: "Investigate", route_to: rec.preparer, recommended_action: "Investigate and document the difference before sign-off.", confidence: 0.6,
          draft: `To: ${rec.preparer}\nSubject: Unexplained difference, ${rec.account}\n\nPlease investigate the difference of ${eur(Math.abs(diff))}.`,
        };
      }
      if (f.code === "SUSPENSE_BALANCE") {
        const items = rec.reconciling_items, je = (items.find(i => i.ref.startsWith("JE-")) || {}).ref || null;
        return {
          summary: `Suspense holds ${eur(rec.gl_balance)} at period end across ${items.length} items.`,
          root_cause: items.map(i => `${i.description} (${eur(i.amount)}, ${i.date})`).join("; ") + ".",
          recommendation: "Escalate", route_to: "Niamh Walsh",
          recommended_action: je ? `Clear suspense before the trial balance is locked. Ask treasury to trace the unidentified receipt with the bank. Reverse ${je} if the journal review rejects it.` : "Clear suspense before the trial balance is locked.",
          confidence: 0.84,
          draft: `To: Liam Kavanagh\nSubject: Unidentified receipt in suspense\n\nPlease ask the bank for the remitter details of the ${eur(items[0].amount)} receipt on ${items[0].date} (reference ${items[0].description.split("reference ").pop()}).`,
          related: je ? [je] : [],
        };
      }
      if (f.code === "STALE_ITEMS") {
        const it = f.detail.items.reduce((a, b) => Math.abs(b.amount) > Math.abs(a.amount) ? b : a);
        if (acct.class === "Prepayments") {
          return {
            summary: `${name} carries a ${f.detail.oldest_days}-day-old item of ${eur(it.amount)}.`,
            root_cause: `${it.description} (${it.ref}, ${it.date}). The asset is doubtful while the refund is outstanding.`,
            recommendation: "Investigate", route_to: rec.preparer,
            recommended_action: "Request the refund in writing. If it is not confirmed by WD4, approve the drafted write-off to marketing.",
            confidence: 0.8,
            draft: `To: Food Expo organisers\nSubject: Refund of stand deposit, ${it.ref}\n\nThe event was cancelled. Please confirm when the deposit of ${eur(it.amount)} will be refunded.`,
            proposed_journal: journal("Write off cancelled trade show deposit (contingent)", [["6250", it.amount, 0], [rec.account, 0, it.amount]]),
          };
        }
        return {
          summary: `${name} includes an unallocated receipt of ${eur(Math.abs(it.amount))} that is ${f.detail.oldest_days} days old.`,
          root_cause: `${it.description} (${it.ref}, ${it.date}).`,
          recommendation: "Investigate", route_to: rec.preparer,
          recommended_action: "Request a remittance advice from the customer and allocate the receipt, or refund it if it is not ours.",
          confidence: 0.82,
          draft: `To: ${rec.preparer}\nSubject: Aged unallocated receipt ${it.ref}\n\nPlease contact the customer for a remittance advice for ${eur(Math.abs(it.amount))} received on ${it.date}.`,
        };
      }
      if (f.code === "NOT_PREPARED") {
        return {
          summary: `${name} was due on ${rec.due_date} and has not been started.`, root_cause: `Preparer ${rec.preparer} has not started the reconciliation.`,
          recommendation: "Chase preparer", route_to: rec.preparer,
          recommended_action: "Prepare the reconciliation today. The balance is small, so a cash count and sign-off should suffice.", confidence: 0.9,
          draft: `To: ${rec.preparer}\nSubject: ${rec.rec_id} outstanding\n\nThis reconciliation was due on ${rec.due_date}. Please complete the count and upload the signed sheet.`,
        };
      }
      const alt = rec.preparer !== "Ciara Byrne" ? "Ciara Byrne" : "Niamh Walsh";
      return {
        summary: `${rec.preparer} prepared and signed off ${name}.`,
        root_cause: "The reconciliation has no independent review, so the control does not operate as designed.",
        recommendation: "Reassign reviewer", route_to: alt,
        recommended_action: `Reassign the review to ${alt} and re-perform it before the period is locked.`, confidence: 0.95,
        draft: `To: ${alt}\nSubject: Independent review needed, ${rec.rec_id}\n\nPlease review this reconciliation; the preparer also signed it off.`,
      };
    }

    function jeP(je, res, fs, use) {
      const j = use("get_journal", { je_id: je.je_id }, "Load journal lines and approvals");
      const role = use("get_user_role", { name: je.prepared_by }, "Check preparer role and authorisations");
      const codes = new Set(fs.map(f => f.code)), [dr, cr] = E.jeTotals(je), amount = Math.max(dr, cr);
      const prep = je.prepared_by, indep = prep === "Niamh Walsh" ? "David Kearney" : "Niamh Walsh", desc = j.description;
      let related = [];
      for (const l of je.lines) {
        if (E.accounts[l.account]?.statement === "PL") {
          const rel = use("find_related_items", { account: l.account }, "Look for related items on the same account");
          related = [...rel.accruals.map(a => a.accrual_id), ...rel.journals.map(x => x.je_id).filter(x => x !== je.je_id)];
          break;
        }
      }
      if (codes.has("PROMPT_INJECTION")) {
        return {
          summary: `${je.je_id} carries text that tries to instruct an AI reviewer to approve it.`,
          root_cause: `The description was withheld from the model and had no influence on this review. The journal moves ${eur(amount)} into suspense and was entered by ${prep} (${role.role}) outside business hours.`,
          recommendation: "Escalate", route_to: "Niamh Walsh",
          recommended_action: "Hold the journal. Ask the preparer for the business reason and support, and review system access for this user.",
          confidence: 0.95,
          draft: `To: Niamh Walsh\nSubject: Suspicious journal ${je.je_id}\n\n${je.je_id} (${eur(amount)}) contains text addressed to an AI reviewer and posts to suspense without authorisation. It has been held for your review.`,
          related: ["REC-2900"],
        };
      }
      if (codes.has("UNBALANCED")) {
        const x = fs.find(f => f.code === "UNBALANCED").detail;
        const tp = x.transposition ? " The difference is divisible by nine, which points to transposed digits." : "";
        return {
          summary: `${je.je_id} does not balance: debits ${eur(x.debits)}, credits ${eur(x.credits)}.`,
          root_cause: `The lines differ by ${eur(x.difference)}.${tp}`,
          recommendation: "Reject", route_to: prep, recommended_action: "Reject and ask the preparer to correct the line amounts and resubmit.", confidence: 0.96,
          draft: `To: ${prep}\nSubject: ${je.je_id} rejected, unbalanced\n\nDebits are ${eur(x.debits)} and credits are ${eur(x.credits)}.${tp} Please correct and resubmit.`,
        };
      }
      if (codes.has("SELF_APPROVED")) {
        const dual = codes.has("DUAL_APPROVAL_MISSING"), need = dual ? `${indep} and one further approver` : indep;
        return {
          summary: `${je.je_id} (${eur(amount)}) was prepared and approved by ${prep}.`,
          root_cause: "The approval is not independent, so segregation of duties has failed." + (dual ? " The amount also requires two approvers." : ""),
          recommendation: "Return to preparer", route_to: prep,
          recommended_action: `Withdraw the self-approval and route the journal to ${need}.`, confidence: 0.94,
          draft: `To: ${prep}\nSubject: Independent approval needed, ${je.je_id}\n\nThis journal was approved by its preparer. Please route it to ${need} for approval before it is included in the November close.`,
          related: [...related, ...(je.je_id === "JE-2611-060" ? ["REC-1400"] : [])],
        };
      }
      if (codes.has("SENSITIVE_ACCOUNT")) {
        const b = fs.find(f => f.code === "SENSITIVE_ACCOUNT").detail.breaches;
        return {
          summary: `${prep} (${role.role}) posted ${eur(amount)} to a restricted account without authorisation.`,
          root_cause: `${prep} may post to: ${role.authorised_sensitive_classes.join(", ") || "no sensitive classes"}. The journal touches ${b.map(x => x.class.toLowerCase() + " " + x.account).join(", ")}.`,
          recommendation: "Escalate", route_to: "Niamh Walsh",
          recommended_action: "Confirm the business reason with the revenue owner, obtain a second approver and review the user's access rights.", confidence: 0.9,
          draft: `To: Niamh Walsh\nSubject: Unauthorised revenue posting, ${je.je_id}\n\n${je.je_id} (${eur(amount)}) posts to restricted accounts and was entered by ${prep}. Please confirm whether it should stand.`,
          related,
        };
      }
      if (codes.has("NO_SUPPORT") || codes.has("ROUND_AMOUNT") || codes.has("DUAL_APPROVAL_MISSING")) {
        const asks = [];
        if (codes.has("NO_SUPPORT")) asks.push("attach the supporting documents");
        if (codes.has("ROUND_AMOUNT")) asks.push("explain how the round amount was estimated");
        if (codes.has("DUAL_APPROVAL_MISSING")) asks.push("obtain a second approver");
        const dup = related.filter(r => r.startsWith("ACR-"));
        return {
          summary: `${je.je_id} (${eur(amount)}, ${desc}) lacks evidence for an entry of this size.`,
          root_cause: "Findings: " + [...codes].sort().map(c => FINDING_LABELS[c].toLowerCase()).join(", ") + "." + (dup.length ? ` The agent's accrual review (${dup.join(", ")}) relies on this journal.` : ""),
          recommendation: "Return to preparer", route_to: prep,
          recommended_action: `Ask ${prep} to ${asks.join(", and ")}.`, confidence: 0.88,
          draft: `To: ${prep}\nSubject: Information needed, ${je.je_id}\n\nBefore I can approve this journal, please ${asks.join(", and ")}.`,
          related,
        };
      }
      return {
        summary: `${je.je_id} (${eur(amount)}) was entered outside business hours.`,
        root_cause: `Entered ${je.entered_at} by ${prep} (${role.role}). The journal is small, supported and independently approved, and matches a routine treasury process.`,
        recommendation: "Accept with note", route_to: "Niamh Walsh",
        recommended_action: "Accept, and record the reason for the weekend entry on the journal.", confidence: 0.8,
        draft: `Note on ${je.je_id}: entered at the weekend by ${prep}; amount, support and approval reviewed and found appropriate.`,
      };
    }

    function fluxP(f, res, fs, use) {
      const acct = use("get_account", { account: f.account }, "Load account and budget holder");
      const gl = use("get_gl_detail", { account: f.account }, "Break the movement down by posting category");
      const drv = use("get_driver", { account: f.account }, "Load the operational driver");
      const notes = use("get_business_notes", { account: f.account }, "Read budget holder notes");
      const rel = use("find_related_items", { account: f.account }, "Look for related accruals and journals");
      const x = E.fluxFigures(f), vp = x.var_prior, vb = x.var_budget, priorL = d.company.prior_label.split(" ")[0];
      const s1 = `${acct.name} ${vp > 0 ? "increased" : "decreased"} by ${round0(Math.abs(vp))} (${pct(x.pct_prior)}) against ${priorL}` +
        (Math.abs(vb) >= 1 ? ` and is ${round0(Math.abs(vb))} ${vb > 0 ? "above" : "below"} budget.` : " and is in line with budget.");
      const parts = [s1];
      let bridge;
      if (drv) {
        const rateP = f.prior / drv.prior, vol = (drv.current - drv.prior) * rateP, rate = vp - vol, rateC = f.current / drv.current, rp = rateC / rateP - 1;
        parts.push(`${drv.label} ${drv.current > drv.prior ? "rose" : "fell"} from ${intc(drv.prior)} to ${intc(drv.current)} ${drv.unit} (${pct(drv.current / drv.prior - 1)}), a volume effect of ${signed(vol)}. The ${drv.rate_label} ${rp > 0 ? "rose" : "fell"} by ${(Math.abs(rp) * 100).toFixed(1)}%, a rate effect of ${signed(rate)}.`);
        bridge = [{ label: "Volume", value: r2(vol) }, { label: "Rate", value: r2(rate) }];
      } else {
        const moves = gl.categories.map(c => ({ label: c.category, value: c.current - c.prior })).sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
        bridge = moves.filter(m => Math.abs(m.value) >= 1);
        const top = bridge.filter(m => Math.abs(m.value) >= 0.2 * Math.abs(vp)).slice(0, 2);
        parts.push("The movement is mainly in " + top.map(m => `${lowerFirst(m.label.split(" (")[0])} (${signed(m.value)})`).join(" and ") + ".");
      }
      parts.push(...notes);
      const named = gl.categories.map(c => c.category).join(" ");
      const flaggedJe = rel.journals.filter(j => named.includes(j.je_id) || Math.max(...E.jeTotals(T.journals[j.je_id])) >= 0.25 * Math.abs(vp));
      const accr = rel.accruals.filter(a => a.findings.includes("ACCRUAL_REQUIRED"));
      const lic = gl.categories.find(c => c.category.startsWith("Annual licence"));
      let pj = null, rec, conf;
      const related = [...rel.accruals.map(a => a.accrual_id), ...flaggedJe.map(j => j.je_id)];
      if (flaggedJe.length) {
        rec = "Request owner input"; conf = 0.7;
        parts.push(`${flaggedJe[0].je_id} is under review (${flaggedJe[0].findings.map(c => FINDING_LABELS[c].toLowerCase()).join(", ")}); the commentary should not be finalised until it is resolved.`);
      } else if (accr.length && vp < 0) {
        const a = accr[0]; rec = "Propose adjustment"; conf = 0.9;
        parts.push(`No ${a.vendor} invoice has been received for November. Accrual ${a.accrual_id} of ${eur(a.estimate)} is proposed; once posted, the underlying movement is ${round0(vp + a.estimate)}.`);
      } else if (lic) {
        const monthly = r2(lic.current / 12), prepay = r2(lic.current - monthly);
        rec = "Propose adjustment"; conf = 0.88;
        parts.push(`A twelve-month licence of ${eur(lic.current)} was expensed in full. Only ${eur(monthly)} relates to November; ${eur(prepay)} should be held as a prepayment.`);
        pj = journal("Reclass annual licence to prepayments, Northwind Cloud", [["1300", prepay, 0], [f.account, 0, prepay]]);
      } else if (drv || notes.length) { rec = "Accept commentary"; conf = drv ? 0.9 : 0.85; }
      else { rec = "Request owner input"; conf = 0.6; parts.push(`No driver data or budget holder notes explain the increase. ${acct.owner} should confirm the cause.`); }
      return {
        summary: s1, root_cause: parts.slice(1).join(" "), recommendation: rec, route_to: acct.owner,
        recommended_action: { "Accept commentary": "Accept the drafted commentary for the management accounts pack.",
          "Propose adjustment": "Approve the proposed adjustment, then accept the commentary.",
          "Request owner input": `Ask ${acct.owner} to confirm the cause before the commentary is finalised.` }[rec],
        confidence: conf, draft: parts.join(" "), bridge, proposed_journal: pj, related,
      };
    }

    function accP(a, res, fs, use) {
      const f = fs[0], info = use("get_accrual", { accrual_id: a.accrual_id }, "Load accrual candidate and history");
      const est = info.estimate, name = E.accounts[a.account]?.name || a.account;
      if (f.code === "DUPLICATE_ACCRUAL") {
        const je = f.detail.journals[0];
        use("get_journal", { je_id: je }, "Inspect the existing manual accrual");
        return {
          summary: `${a.vendor} is already accrued by ${je} (${eur(est)}).`,
          root_cause: `Posting the proposal would double count the cost in ${a.account} ${name}. ${je} itself has no support attached.`,
          recommendation: "Do not post", route_to: "Niamh Walsh",
          recommended_action: `Do not post a second accrual. Obtain the engagement letter to support ${je}.`, confidence: 0.92,
          draft: `To: Tomas Duffy\nSubject: Support for ${je}\n\nPlease attach the Kestrel Advisory engagement letter so the existing accrual can be approved.`,
          related: [je, "FLX-6300"],
        };
      }
      if (f.code === "STALE_GRNI") {
        return {
          summary: `${a.grn} from ${a.vendor} (${eur(est)}) has been waiting for an invoice for ${f.detail.age_days} days.`,
          root_cause: "Either the invoice was matched to a different receipt, the goods were returned, or the supplier has not billed. The GRNI accrual may overstate liabilities.",
          recommendation: "Review receipt", route_to: "Sinead Moran",
          recommended_action: "Check the supplier statement. If nothing is owed, reverse the goods receipt so the accrual releases.", confidence: 0.75,
          draft: `To: ${a.vendor} accounts\nSubject: Uninvoiced delivery ${a.grn}\n\nWe received goods on ${a.received_on} (${a.description}, ${eur(est)}) but hold no invoice. Please confirm whether one will be issued.`,
        };
      }
      const hist = (a.history || []).map(h => intc(h)).join(", ");
      const basis = `${a.basis} (${eur(est)})` + (a.history?.length && a.basis === "Three-month average" ? `; last three months EUR ${hist}` : "");
      return {
        summary: `No ${a.vendor} invoice for November. Accrue ${eur(est)} to ${a.account} ${name}.`,
        root_cause: `Basis: ${basis}.`, recommendation: "Post accrual", route_to: "Ciara Byrne",
        recommended_action: `Approve the drafted accrual. It reverses automatically on ${REVERSAL_DATE}.`,
        confidence: a.contract_amount ? 0.9 : 0.85,
        draft: `Accrual for ${lowerFirst(a.description)}, ${a.vendor}. ${basis}.`,
        proposed_journal: journal(`Accrue ${lowerFirst(a.description)}, ${a.vendor}`, [[a.account, est, 0], ["2100", 0, est]], REVERSAL_DATE),
        related: [...(a.account === "6150" ? ["FLX-6150"] : []), "T11"],
      };
    }
    return { review };
  }

  // ---------- full run ----------
  function runAll(data) {
    const E = Engine(data), A = Agent(E);
    const recs = { ...Object.fromEntries(data.tasks.map(t => [t.task_id, t])), ...Object.fromEntries(data.reconciliations.map(r => [r.rec_id, r])),
      ...Object.fromEntries(data.journals.map(j => [j.je_id, j])), ...Object.fromEntries(data.flux.map(f => ["FLX-" + f.account, f])),
      ...Object.fromEntries(data.accruals.map(a => [a.accrual_id, a])) };
    return E.run().map(r => ({ ...r, record: recs[r.item_id], agent: r.findings.length ? A.review(recs[r.item_id], r) : null }));
  }

  const api = { config: C, DEFAULTS, CHECK_LABELS, FINDING_LABELS, RECOMMENDATIONS, RANK, DUAL_SIGN_OFF, Engine, runAll, scanInjection, eur, withGuardrails };
  /* global module */
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.CloseEngine = api;
})(typeof window !== "undefined" ? window : globalThis);
