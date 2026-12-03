# Changelog

## 2.2.0 (3 December 2026)

- New **Calendar** area next to Reports. **Workday plan** shows every R2R process against each working day, with the close stage (soft close, hard close, posting, accruals, reconciliation, review and approval, reporting) and a RAG status worked out live from tasks, reconciliations, journals, variances and accruals. Today's column is highlighted, each activity opens the related items, and phones get a day-by-day view. The task timeline moves here from Close.
- **Month switcher** on the workday plan (previous and next month, six months either way). Working-day dates are worked out for each month, skipping weekends and Irish public holidays. The current period shows live status; closed months show as closed and future months as planned, both read only. The plan exports to CSV for any month.
- Browser end-to-end checks grow to 23.
- **RAG status on the Close report headline figures**, each with an icon, a label and the rule behind it. Reconciliations use the materiality set in Settings.

## 2.1.0 (3 December 2026)

- **Run agent** button with a 3D robot icon in the top bar next to the signed-in user, on every screen, which replays the agent reviewing each exception.
- Home page **Agent run** panel: exceptions investigated, read-only lookups, bank and ledger entries matched, journals and commentaries drafted. It counts up on the first visit.
- Browser end-to-end checks grow to 22.
- Audit fixes: audit timestamps now start after the 15:00 position, not before it; the lock message names every role that can lock; bulk approval while the period is locked says why it is refused; the full user name shows on phones.

## 2.0.0 (3 December 2026)

Enterprise redesign of the web application. Headline figures, control checks and agent output are unchanged.

### Layout
- Light shell bar with five areas: Home, My work, Close, Reports and Admin, each with section tabs.
- Context line on every screen: company, period, working day, readiness and period lock.
- Role-based Home page: readiness, items you can approve now, reconciliations, draft journals, working-day plan and items that need attention.
- Calmer worklist and object page; list reports gain a toolbar with CSV export.
- Default signed-in user is Rahul Dilip Kumar, Group financial controller. Niamh Walsh stays in the data as the preparer of the planted items.

### New features
- **Period close:** six pre-lock checks, lock and reopen with a written reason. A locked period blocks approvals, overrides, settings changes and uploads.
- **Users and roles:** permissions matrix for five roles, enforced by the application.
- **Audit evidence pack:** one Excel workbook with seven sheets and a SHA-256 fingerprint of the audit log.
- **Integrations:** simulated source systems with refresh and connection tests.

### Quality
- WCAG 2.2 AA: axe-core scans every screen on desktop and phone with zero violations; every row and control works with the keyboard.
- New GitHub Actions workflow "Quality gates": ESLint, Ruff, accessibility scan and Lighthouse (accessibility 100, best practices 100, SEO 100).
- Browser end-to-end checks grow from 14 to 21; pytest runs 46 tests.
- README badges, screenshots and demo video refreshed.

## 1.0.0 (27 November 2026)

First release: rules engine with 21 checks, Claude agent with offline mode, policy layer, web application with work queue, object pages, close calendar, reconciliations, journals, variances, accruals, close report, controls, audit log, settings and Excel upload.
