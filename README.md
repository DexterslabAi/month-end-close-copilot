# R2R Control Centre

[![Tests](https://github.com/DexterslabAi/month-end-close-copilot/actions/workflows/tests.yml/badge.svg)](https://github.com/DexterslabAi/month-end-close-copilot/actions/workflows/tests.yml)
[![Quality gates](https://github.com/DexterslabAi/month-end-close-copilot/actions/workflows/quality.yml/badge.svg)](https://github.com/DexterslabAi/month-end-close-copilot/actions/workflows/quality.yml)
![Accessibility: WCAG 2.2 AA](https://img.shields.io/badge/accessibility-WCAG%202.2%20AA-1D8150)
![Lighthouse accessibility 100](https://img.shields.io/badge/Lighthouse%20accessibility-100-1D8150)
![Data: synthetic](https://img.shields.io/badge/data-synthetic-2453C6)

**An AI agent that runs the month-end close checks and prepares every exception for a person to decide.** R2R (Record to Report) Control Centre is the web app built on this agent.

The rules engine screens the close calendar, balance sheet reconciliations, manual journals, P&L variances and accruals. For each exception, the agent investigates with read-only tools, finds the root cause, recommends an action, drafts the correcting journal or variance commentary and routes it to the right owner. A controller approves, overrides or reassigns the decision. Nothing is posted by the agent.

**[Open the live demo](https://dexterslabai.github.io/month-end-close-copilot/)**. The demo runs in the browser, requires no sign-in or API key, and uses synthetic data only.

[![Demo of R2R Control Centre](docs/demo/demo-2.2.gif)](https://dexterslabai.github.io/month-end-close-copilot/)

*A one-minute walkthrough: Home, then the agent running live, then the human review, the workday plan, the R2R controls (key controls, certification, leases and intercompany), the close report and period lock. [Watch the full-quality video (MP4)](docs/demo/demo-2.2.mp4) or [open the live demo](https://dexterslabai.github.io/month-end-close-copilot/).*

---

## Business problem

A month-end close is a fixed deadline with hundreds of dependent tasks. Most of the effort goes into a small number of problems: a reconciliation that does not agree, a journal that was approved by the person who posted it, a cost line that moved 80% with no explanation, an invoice that has not arrived. Controllers find these late, chase them by email and write the variance commentary by hand on the last day.

| | Manual close | With R2R Control Centre |
|---|---|---|
| Finding the exceptions | Reviewers open each reconciliation, journal and P&L line | 21 control checks screen 154 records; 42 need a decision |
| Investigating a reconciliation difference | Search bank lines and the ledger by hand | Unmatched items, ageing and a proposed correcting journal, ready to approve |
| Manual journal review | Sample-based, after posting | Every journal checked for balance, self-approval, dual approval, timing, round sums, support and sensitive accounts |
| Variance commentary | Written on the last day from spreadsheets | Drafted from volume and price drivers, with links to the related accruals and journals |
| Accruals | Spreadsheet of expected invoices | Recurring costs and goods received not invoiced are proposed, and duplicates of manual accruals are stopped |
| Audit evidence | Spread across email, spreadsheets and the ERP | One log of every check, lookup and decision that cannot be edited |

*Figures come from the synthetic demo data set, not from a live client.*

## What the controls check

| Area | Checks | Example exceptions in the demo |
|---|---|---|
| **Close calendar** | Due date against the working-day calendar, upstream dependencies, preparer and reviewer separation | Recurring accruals posted a day late, blocking two dependent tasks |
| **Reconciliations** | Unexplained difference above materiality, intercompany agreement, stale reconciling items, suspense balances, preparation status, reviewer independence | EUR 4,860.20 of bank entries not in the ledger; an intercompany balance that does not agree with Harbourline UK |
| **Manual journals** | Debits equal credits, self-approval, dual approval above EUR 50,000, out-of-hours posting, round sums, missing support, sensitive accounts, instruction-like text | A EUR 72,000 recharge prepared and approved by the same person; an unbalanced bonus provision |
| **P&L variances** | Movement against prior month and budget above EUR 25,000 and 10% | Marketing up 83%, explained by a Christmas television campaign |
| **Accruals** | Recurring costs with no invoice, duplicates of manual accruals, goods received and not invoiced over 90 days | A EUR 45,000 advisory fee that was already accrued by journal |

Every threshold can be changed on the **Settings** tab, and the controls re-run immediately.

## Application overview

The application is built as a working tool rather than a dashboard. It follows familiar enterprise finance patterns: a light shell bar with six areas, a context line that always shows the company, period, working day, readiness and period lock, worklists, object pages with header facts, sections and an action toolbar, and list reports with filter bars and an export toolbar. It is fully responsive and works on mobile devices.

| Area | Screen | Purpose |
|---|---|---|
| **Home** | Home | Role-based start page: readiness, the items you can approve now, reconciliations, draft journals, a live summary of the agent run, the working-day plan and the items that need attention. A **Run agent** button next to your name, on every screen, replays the agent reviewing each exception. |
| **My work** | My work | The work queue, prioritised by severity and value. Each item opens an object page with the agent's recommendation, the control results, the evidence (bridges, T-accounts, a variance waterfall, dependency chains), the draft journal or message, the agent's steps, related items, comments and history. |
| **Calendar** | Workday plan | Every R2R process (AP and AR close, cash and treasury, fixed assets, inventory, payroll, accruals, intercompany, tax, journals, reconciliations, P&L review, reporting, period end) against each working day. Each activity shows its close stage and a RAG status worked out live from tasks, reconciliations, journals, variances and accruals, and opens the related items. A month switcher shows the working-day dates for any month, skipping weekends and Irish public holidays. Phones get a day-by-day view. |
| | Task timeline | A timeline of all 36 close tasks by working day, with the critical path, late and blocked tasks. |
| **Close** | Reconciliations | All 24 balance sheet reconciliations with GL, supporting balance, reconciling items and unexplained difference. |
| | Certification | Risk rating for every reconciliation, the review standard it sets, reviewer sign-off (never by the preparer) and ageing of reconciling items. |
| | Journals | All 60 journals by type (standard, recurring, auto-reversing accrual, reversal, reclass), approval limits by amount and the control results for each. |
| | Variances | The P&L against prior month and budget, with commentary status. |
| | Accruals | Recurring cost and goods received accrual candidates. |
| | Leases and prepayments | An IFRS 16 lease schedule and a prepayment schedule that agrees to the reconciliation, with November entries for approval. |
| | Intercompany | A matching matrix with group partners, consolidation eliminations and settlement. |
| **Reports** | Close report | RAG-rated headline figures (readiness against plan, tasks, reconciliations against the materiality in Settings, held journals and draft journals), readiness score, a written controller briefing, the proposed adjustments and their profit effect, and a printable close pack. |
| | Audit evidence pack | One Excel workbook for audit (decisions, control results, segregation of duties, adjustments, settings, key controls, reconciliation certification, schedules, intercompany and the full log) with a SHA-256 fingerprint of the audit log. |
| | Agent activity | A replay of the agent reviewing every flagged item, tool call by tool call. |
| | Audit log | Every rule result, lookup, recommendation and human decision, with CSV export. |
| **Admin** | Period close | Pre-lock checks, then lock and reopen with a written reason. A locked period blocks approvals, overrides, settings changes and uploads. |
| | Key controls | A register of 17 controls in the style of a SOX or ICFR risk and control matrix, with risk, owner, frequency and a live result. |
| | Users and roles | Users and a permissions matrix by role (group financial controller, financial controller, head of finance, chief financial officer, internal audit). |
| | Integrations | Source systems (general ledger extract, bank statements, subledgers, identity provider, Claude API), refresh and connection tests. Simulated in the demo. |
| | Agent guardrails | The guardrails that govern the agent, with live evidence and a test for the prompt-injection filter. |
| | Settings | Control parameters and Excel data upload. |

Keyboard shortcuts: **Ctrl+K** opens the command palette; in My work, **J** and **K** move between items, **A** approves and **/** filters. Every row and control can be reached with the keyboard.

![Home](docs/screenshots/00-home.png)

## Screenshots

| My work and object page | Journal evidence with segregation of duties |
|---|---|
| ![Work queue](docs/screenshots/01-work-queue.png) | ![Journal evidence](docs/screenshots/02-journal-evidence-sod.png) |
| **Variance bridge** | **Draft variance commentary** |
| ![Variance bridge](docs/screenshots/03-variance-bridge.png) | ![Draft commentary](docs/screenshots/04-draft-commentary.png) |
| **Period close** | **Users and roles** |
| ![Period close](docs/screenshots/15-period-close.png) | ![Users and roles](docs/screenshots/16-users-and-roles.png) |
| **Audit evidence pack** | **Integrations** |
| ![Audit evidence pack](docs/screenshots/17-audit-evidence-pack.png) | ![Integrations](docs/screenshots/18-integrations.png) |
| **Key control register** | **Reconciliation certification** |
| ![Key controls](docs/screenshots/21-key-controls.png) | ![Reconciliation certification](docs/screenshots/22-rec-certification.png) |
| **Leases and prepayments** | **Intercompany** |
| ![Leases and prepayments](docs/screenshots/23-leases-prepayments.png) | ![Intercompany](docs/screenshots/24-intercompany.png) |
| **Workday plan** | **Task timeline** |
| ![Workday plan](docs/screenshots/20-workday-plan.png) | ![Task timeline](docs/screenshots/06-close-calendar.png) |
| **Reconciliations** | **Close report** |
| ![Reconciliations](docs/screenshots/07-reconciliations.png) | ![Close report](docs/screenshots/09-close-report.png) |
| **Agent guardrails** | **Agent activity** |
| ![Agent guardrails](docs/screenshots/10-controls.png) | ![Agent activity](docs/screenshots/11-agent-activity.png) |
| **Settings and Excel upload** | |
| ![Settings](docs/screenshots/12-settings-excel-upload.png) | |

| Mobile home | Mobile work queue | Mobile object page |
|---|---|---|
| <img src="docs/screenshots/19-mobile-home.png" width="260" alt="Mobile home"> | <img src="docs/screenshots/13-mobile-queue.png" width="260" alt="Mobile work queue"> | <img src="docs/screenshots/14-mobile-object-page.png" width="260" alt="Mobile object page"> |

## Architecture

```
 Excel upload or ERP extract (tasks, reconciliations, journals, P&L, accruals)
        |
        v
 +------------------+
 |  Rules engine    |  21 rule-based checks across five areas
 |  engine.py       |
 +------------------+
        |
        | exceptions only
        v
 +------------------+
 |  AI agent        |  Investigates with read-only tools: task, account, reconciliation,
 |  agent.py        |  unmatched items, journal, user role, GL detail, drivers, notes, accruals
 +------------------+
        |
        | root cause, recommendation, owner, draft journal or commentary
        v
 +------------------+
 |  Policy layer    |  Allowed actions only, no release of flagged journals, two approvers
 |                  |  above EUR 50,000, closer review below 75% confidence
 +------------------+
        |
        v
 +------------------+
 |  Web application |  Role permissions, segregation of duties, dual approval,
 |  docs/app.js     |  period lock and reopen with a written reason
 +------------------+
        |
        v
   Controller decision  --->  audit log  --->  close report and audit evidence pack (Excel, SHA-256)
```

**Rules first, AI second.** Whether a control fails must be consistent and explainable, so fixed rules decide it. The agent does the slow part: working out why, who should fix it, what the correcting entry is and how to explain the movement.

**Two agent modes, one output format:**
- **Live:** Claude investigates each exception through the read-only tools, using a tool-use loop.
- **Offline:** a rule-based version calls the same tools and returns the same fields. The public demo uses this mode, so it runs at no cost and without an API key.

**Enterprise controls in the application.** Five roles carry fixed permissions; the app checks them before every approval, override, upload, settings change, lock and reopen. A locked period refuses all changes until the chief financial officer reopens it with a reason. Every action is written to the append-only audit log, which exports with the rest of the close as one Excel evidence pack.

The browser engine (`docs/engine.js`) is a copy of the Python engine and offline agent written in JavaScript. An automated test runs both on the same data and confirms that every check, finding and recommendation matches.

## Security and control guardrails

1. **Read-only agent.** The agent has no tool that writes to the ledger, changes a status or sends a message.
2. **Drafts are never posted.** Every proposed journal is marked as a draft and is released to the GL team only after approval.
3. **Human approval for every exception.** The agent recommends; a person decides.
4. **Segregation of duties.** The preparer of an item cannot approve the decision on it. Try it in the demo: you are signed in as Rahul Dilip Kumar (Group financial controller). JE-2611-060 was prepared by Niamh Walsh, so if you switch to her, approval is blocked. Because it is above EUR 50,000, it needs two approvers who did not prepare it, for example Rahul Dilip Kumar and David Kearney.
5. **Dual approval.** Decisions above EUR 50,000 (adjustable in Settings) need two different approvers, neither of whom prepared the item.
6. **No release of flagged journals.** A journal with a critical or high finding cannot be accepted; the policy layer changes the recommendation to return it to the preparer.
7. **Prompt-injection screening.** Journal text that tries to instruct the AI is withheld from the model and shown only to the human reviewer.
8. **Overrides need a reason**, which is written to the audit log. If an override changes a decision that already has a first approval, that approval is cleared and the new decision must be approved again.
9. **Complete audit trail.** Every rule result, lookup, recommendation and decision is recorded and cannot be edited.
10. **Role-based permissions.** Each role has a fixed set of permissions (see Admin, Users and roles). For example, only the group financial controller, the head of finance and the chief financial officer can lock the period, and only the chief financial officer can reopen it.
11. **Period lock.** Locking the period stops approvals, overrides, settings changes and uploads. Locking with open exceptions, and every reopening, needs a written reason.
12. **Audit evidence pack.** The full state of the close exports to one Excel workbook, with a SHA-256 fingerprint of the audit log so the copy can be checked later.
13. **Data stays in the browser.** Uploaded workbooks are processed on the device; formulas are never executed. The Claude API key is never exposed to the browser.

## Running locally

```bash
git clone https://github.com/DexterslabAi/month-end-close-copilot.git
cd month-end-close-copilot
pip install -r requirements.txt

# Offline agent (no API key required)
PYTHONPATH=src python -m close_copilot.pipeline

# Live agent using Claude (model set by CLOSE_AGENT_MODEL)
export ANTHROPIC_API_KEY=your-key-here
PYTHONPATH=src python -m close_copilot.pipeline --live

# Process your own workbook
PYTHONPATH=src python -m close_copilot.pipeline --input my-close.xlsx

# Run the tests
pytest -q

# Run the web application
cd docs && python -m http.server 8000   # then open http://localhost:8000
```

To use your own data, fill in `docs/close-data-template.xlsx` (sheets Tasks, Reconciliations, ReconItems, Journals, PnL, PnLDetail and Accruals) and upload it on the **Settings** tab.

## Tests and quality gates

`pytest -q` runs 46 tests:

- **Engine:** every planted scenario is detected, and clean records pass.
- **Agent:** recommendations, owners, draft journals and the guardrails (dual approval, no release of flagged journals, withholding suspicious journal text).
- **Excel:** the template round trip reproduces the data exactly, and the pipeline runs on an uploaded workbook.
- **Browser and Python match:** the browser engine and the Python engine produce identical results.
- **Browser end to end:** 24 checks in headless Chromium cover Home, every screen, the object page sections, the headline figures, segregation of duties, dual approval with a third approver, overrides, threshold changes and their validation, period lock and reopen, permissions by role, the evidence pack download, the Run agent action, the workday plan and its month switcher, reconciliation certification, schedule approval, journal approval limits, intercompany and the key control register, integrations, CSV export, keyboard access, the audit trail, Excel upload (valid and invalid files) and the mobile layout.
- **Accessibility:** axe-core scans all 17 screens, the item drawer and a dialog on desktop and phone against WCAG 2.2 level AA. Any violation fails the build.

Every push and pull request runs two GitHub Actions workflows:

| Workflow | Job | Fails when |
|---|---|---|
| Tests | Unit, parity, browser and accessibility tests | Any test fails |
| Quality gates | Lint | ESLint (JavaScript) or Ruff (Python) reports an issue |
| | Accessibility | axe-core finds a WCAG 2.2 AA violation on any screen |
| | Lighthouse | Accessibility is below 100, best practices below 95, SEO below 90 or performance below 60 (median of three runs; shared CI machines vary, the local score is 95 to 99) |

Run them locally with `npm ci`, then `npx eslint .`, `ruff check src tests`, `node tests/ui/a11y_check.js` and `npx lhci autorun`.

## Test data

The demo uses synthetic data for a fictional Irish food manufacturer, **Harbourline Foods Ltd**, closing November 2026 in EUR. The position is shown at working day 2 (2 December 2026, 15:00). The data set holds 44 accounts, 36 close tasks, 24 reconciliations, 60 manual journals, 20 P&L lines and 14 accrual candidates, with planted scenarios including:

- a late critical-path task that blocks the tasks that depend on it
- bank entries missing from the ledger and an unrevalued GBP bank account
- an intercompany balance that does not agree with the counterparty
- a self-approved EUR 72,000 journal and an unbalanced journal
- journals entered at the weekend and a revenue adjustment above EUR 50,000 with only one approver
- a balance left in suspense and a reconciliation reviewed by its own preparer
- a journal description that tries to instruct the AI
- a duplicate accrual and goods received but not invoiced for over 90 days

No client, employer or personal data is used.

## Repository structure

```
src/close_copilot/
  data_gen.py    generates the synthetic data set and planted scenarios
  engine.py      the 21 control checks
  tools.py       the read-only tools available to the agent
  agent.py       the Claude agent, the offline agent and the policy layer
  excel_io.py    Excel template import and export
  pipeline.py    end-to-end processing and the controller briefing
tests/           engine, agent, Excel, matching, browser and accessibility tests
.github/         GitHub Actions: tests and quality gates (lint, accessibility, Lighthouse)
package.json     ESLint, axe-core and Lighthouse CI for the quality gates
CHANGELOG.md     release notes
docs/
  index.html     the web application (hosted on GitHub Pages)
  app.js         screens, approvals, comments, upload and audit log
  engine.js      the same controls and offline agent, running in the browser
  styles.css     styling
  sample-data.js the synthetic data set used by the demo
  vendor/        SheetJS for reading Excel in the browser
  close-data-template.xlsx   Excel template for your own data
  screenshots/   images used in this README
  demo/          demo video (GIF and MP4)
```

## Changelog

See [CHANGELOG.md](CHANGELOG.md). Current version: **2.1.0**.

## Roadmap

- Direct extracts from SAP S/4HANA, Oracle and Dynamics through read-only APIs
- An MCP server exposing the tools to Claude Desktop
- Learning from past overrides to tune thresholds by account

---

Built by **Rahul Dilip Kumar**, Programme Manager, Finance Technology and Transformation. [GitHub: DexterslabAi](https://github.com/DexterslabAi)
