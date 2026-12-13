# History Nav Rework: Plan and Handoff

> **Progress (Dec 8, 2026):** Phase 0 is done on branch `history-p0-bugfixes` (not merged). Bugs 1-4 are fixed. Bugs 3 and 4 were checked in the code and are real. The Admin feed fix was run against a throwaway local MongoDB, not clicked through in a browser. 
>
> **Progress (Dec 9, 2026):** The owner accepted the recommendations in section 6: CSV and PDF both; "requests" is the PENDING status filter; Admin per-user view waits until after the defense; date basis as in 3.2; option A (one PDF, one page per week), with the week range only; empty weeks skipped by default. Phase 1 is on branch `history-p1-period-export` and Phase 1b on `history-p1b-weekly-forms`, each stacked on the one before. Both are implemented and unit-tested but not clicked through in the app. Still to check in a real browser: that printing shows no date/URL header or footer (bug 8; a zero page margin on the forms, in `index.css`).
>
> **Progress (Dec 9, 2026, Phase 2):** Done on branch `history-p2-schedule-snapshots` (stacked on Phase 1b, not merged). Every schedule history event written from now on carries `details.snapshot`, the whole schedule after the change: tabs (including deleted ones), the dated tab log, classes, official and added hours. A past week is shown as it stood at the end of that week (the latest snapshot up to Sunday 23:59 Manila). This week and later weeks are always the live schedule. Clicking a schedule change opens its week as it stood just after the change (`asOf`). Clicking an import opens exactly what that PDF contained, at its effectivity week. Notices are not clickable. Older events have no snapshot, so those weeks show today's schedule under an orange "Approximate view" note. Tested: snapshot content, deleted tab, one-time hours, and a local-database check of a past week after an in-place edit. The past-week render in the modal is not covered by an automated test (the frontend has no component test setup) and needs a click-through.
>
> **Progress (Dec 9, 2026, Phase 3):** Done on branch `history-p3-admin-drilldown` (stacked on Phase 2, not merged). The owner asked for it after first deferring the per-user view. In System activity, the Action text is a link when there is something to open: appointment events open the details drawer; schedule changes (not notices or faculty status) open that faculty member's calendar right after the change; account events show their facts in place. Each subject name opens that user's history, using the same `HistoryPage` with a `subject` prop and a Back button. Admin only (the plan said Admin/Dean, but System activity is Admin-only, so the Dean was not given a new view of other users). Consultation hours stay hidden in this view (Doc 3), including the times stored in hours events and in imports.
>
> **Progress (Dec 9, 2026, Phase 4):** Done on branch `history-p4-completeness` (stacked on Phase 3, not merged). History tabs follow the role: Consultations (not for the Admin), Schedule and Status and notices (Faculty and Dean), and Account (everyone, so students now have one). The Admin's own account history is a "My account" tab on the Admin History page. The Status and notices tab merges three sources. `FacultyStatusEntry` holds each status and notice with its window and reason. Their history events supply the planned end of one cleared early, and bring back a notice cancelled before it started (its entry is deleted). Older `StatusHistory` records, from before the first entry, are listed as written. All phases of this plan are now implemented; the browser walkthrough in section 7 is still to do.

Repo: `Appointment-system-main` (React \+ TS \+ Chakra frontend, Express \+ Mongoose backend) Status: planning only, no code changed yet. Audit done by reading the uploaded zip (not by running the app), so items marked **VERIFY** need a quick check in the running app.

---

## 0\. Instructions for the implementing session (read first)

1. **UI work: read the `frontend-design` skill first** (`/mnt/skills/public/frontend-design/SKILL.md`) before building or reshaping any screen: `HistoryToolbar`, the history tabs, the weekly form preview dialog, the schedule snapshot banner. Keep the existing Chakra theme and the app's current look; the skill is for intentional layout, spacing and states (empty, loading, error), not for restyling the app.  
2. **Follow the repo rules** in `docs/CCIS_SYNC_AI_SESSION_DEVELOPMENT_RULES.md`: own feature branch from current `origin/main`, declare files you will edit, push after every working step, ask 1-3 multiple-choice questions when a request is unclear. Package manifests and lockfiles are "avoid simultaneous editing" files, so **ask the owner before adding any dependency** (section 3.6 names the only candidates).  
3. The audit below is from the zip, not a running app. Items marked **VERIFY** need a quick check first.

---

## 1\. Requirement (panelist feedback, as understood)

For **every data type** (consultation logs, schedules, requests, status/notices, account events) and **for every user**:

| \# | Requirement | Applies to |
| :---- | :---- | :---- |
| R1 | Filter by **week, month, year, semester** | System history (Admin) and account history (all roles) |
| R2 | **Downloadable** | same |
| R3 | **Schedule** entries are clickable and open the **same calendar view** | same |
| R4 | **Consultation** entries are clickable and open the **details view** | same |
| R5 | **Consultation Log** (Faculty/Dean) downloads the official *Students' Consultation Form* (VAA-FM-035) **one form per week**, with the week's dates on it, and can cover a week, month, semester, a year or several years (many forms) | Faculty, Dean, Admin (per faculty) |

**Unverified assumptions (confirm against the panel notes before building):**

- "Downloadable" is not specified: CSV, PDF/print, or both? (`ExportBar` already offers both.)  
- "Weekly/monthly/yearly" may mean a filter, or a *grouped report* (one summary per week/month). One period control can serve both, but check.  
- "Requests" may mean appointment requests (PENDING lifecycle), or something broader.

---

## 2\. Audit: what exists today

### Done right (keep)

- `HistoryEvent` is append-only, per user, immutable. Good audit foundation (`backend/models/HistoryEvent.js`).  
- Consultations tab: academic year, semester, status, from/to filters, CSV export, click opens `AppointmentDetailsDrawer` (`HistoryPage.tsx`).  
- Admin System Activity: filters \+ CSV (`AdminHistoryPage.tsx`, `GET /api/history/activity`).  
- Schedule reads for a past **date** resolve the right schedule **tab** through `ScheduleActivation` (`utils/scheduleResolver.js`).  
- `FacultyScheduleModal` already has week navigation and uses `WeeklyCalendar`.

### Gaps against the requirement

| Req | Gap | Evidence |
| :---- | :---- | :---- |
| R1 | No week/month/year control. Only raw from/to \+ academic year \+ semester. Admin activity has no semester filter at all. | `HistoryPage.tsx` filter block; `AdminHistoryPage.tsx` |
| R2 | CSV only for Consultations and Admin activity. Schedule/account tab has **no export**. `GET /api/history/me/export.csv` exists but nothing calls it, ignores filters, and its "schedule" section is only the current week. No print/PDF in History. | grep: no frontend call to `me/export`; `utils/personalHistory.js` |
| R3 | Schedule imports and manual changes are plain text lines. One "View calendar" button shows the **current** week. Modal cannot open at a chosen date/semester. | `HistoryPage.tsx` schedule tab; `FacultyScheduleModal.tsx` (`weekStart` starts at today) |
| R3 | **Core blocker:** class/consultation rows are edited **in place**, and `SCHEDULE_BATCH_SAVED` stores only counts (`created/updated/removed`). The system can say *which tab* applied on a past date, but not *what that tab contained* then if it was edited since. | `routes/scheduleSets.js` \~L208; `models/Schedule.js` |
| R4 | Works for Student/Faculty/Dean consultations. **Not** available in Admin System Activity (rows are not clickable). | `AdminHistoryPage.tsx` table |
| R1-R4 | Students have no account history tab (`showScheduleAccount` is false for them). Admin has no history of their own account. Status/notice history (`StatusHistory`) is loaded by the backend but never displayed. | `StudentDashboard.tsx` L456; `loadPersonalHistory` |

### Bugs found (independent of the rework)

1. **Schedule filter misses newer events.** `ACTIVITY_GROUPS.SCHEDULE` (`routes/history.js`) lacks `SCHEDULE_BATCH_SAVED`, `SCHEDULE_TAB_ADDED/RENAMED/DELETED/ACTIVATED`, `SCHEDULE_ALTERNATE_*`, `SCHEDULE_CARRIED_OVER`. Admin's "Schedule" chip hides them. Same gap in `HistoryPage.tsx` `scheduleEvents` (uses `startsWith`).  
2. **Two sources of event wording.** Frontend `eventText()` duplicates backend `describeEvent()`. Unknown types fall through to raw text like "schedule batch saved". Fix: backend returns `description` for personal events too; delete `eventText()`.  
3. **Duplicate rows in Admin System Activity (VERIFY).** `appointmentHistoryEvents()` writes one event per person (student and faculty), and the admin feed lists every event, so one status change likely appears twice and inflates "N activity records".  
4. **Drawer can 404 for role-changed users (VERIFY).** History shows a user's earlier *student* consultations after they become Faculty, but `canViewAppointment` lets a FACULTY open only appointments where they are the faculty.  
5. **Inconsistent date meaning.** Consultations filter on `appointment.date` (scheduled day); events filter on `occurredAt` (when it happened). Define one rule per record type (see section 3).  
6. **Official form ignores the week and the filters.** `ConsultationPrintForm` is given the whole `consultLog` (`FacultyDashboard.tsx` \~L1614), not the filtered `savedLog` (\~L369), and renders them as ONE table with `max(15, n)` rows. With 40 consultations you get one long table that spills over pages; there is no week anywhere on it. "Consultation Schedule: \_\_\_\_" and "School Term: \_\_\_\_ Sem, AY \_\_\_\_" are always blank lines. (Confirmed by the screenshots: the form shows one entry, Dec 1, 2026, and no week.)  
7. **Table header is nearly invisible when printed.** `<Th color="white">` on `bg="gray.600"`; Chrome does not print background colors by default, so the header text prints white-on-white (faint grey in the screenshot). Fix in print CSS: header text black, no fill (or `print-color-adjust: exact`). Applies to `.consultation-print-table th` in `index.css`.  
8. **Browser header/footer text on the paper** (date/time, `localhost:5173/faculty-dashboard`, page 1/1). `document.title = ' '` removes only the title. **VERIFY** the fix: set `@page { margin: 0 }` and give the form its own 6mm padding, which makes Chrome drop its header/footer margin boxes. If a browser still shows them, tell the user to untick "Headers and footers" under More settings.  
9. Consultations load **all** matching appointments, then slice in memory (fine at capstone scale; note it, do not fix now).

---

## 3\. Target design

**Principle:** History is a set of *record lists by type*, each with the same toolbar and the same drill-down. The event log stays as the audit source, not the primary UI.

### 3.1 Shared toolbar (`HistoryToolbar`)

- Period: `Week | Month | Year | Semester | Custom`, with prev/next arrows and a label ("Nov 2 – Nov 8, 2026", "November 2026", "2026", "First Semester 2026-2027").  
- The toolbar only produces `{ from, to }`. The backend already accepts `from`/`to`, so **no new filter API is needed**.  
- Semester \= the term's `startDate`/`endDate`. The default calendar (Aug–Dec, Jan–Apr) lives in `utils/termCalendar.js`; `AdminHistoryPage` re-implements it. Prefer one backend source: `GET /api/terms/calendar` returning defaults merged with Admin terms.  
- Reuse `utils/weekUtils.ts` (`mondayOf`, `addDaysIso`, `weekLabel`).  
- Export buttons: reuse `ExportBar` (CSV \+ Print/Save as PDF), passing the active filters in `csvPath`.

### 3.2 Date basis per record type (decide and write on screen)

| Record | Filter date |
| :---- | :---- |
| Consultation / request | scheduled `date` (show requested-on in details) |
| Status / notice | `startAt` |
| Schedule change / account event | `occurredAt` |
| Schedule import | `effectivityDate` |

### 3.3 Tabs (own account, all roles)

Consultations · Consultation Log (Faculty/Dean, completed with case/intervention) · Schedule (Faculty/Dean) · Status & Notices (Faculty/Dean) · Account (all roles, **add for Student**). Open decision: keep "requests" as a status filter on Consultations (recommended, less scope) or a separate tab.

### 3.4 Drill-down

- Consultation row → `AppointmentDetailsDrawer` (exists).  
- Schedule row → calendar modal (see 3.5).  
- Admin activity row: appointment events → drawer; schedule events → calendar of the *subject* user; account events → show details inline (no page to open).

### 3.5 Schedule history that is actually correct

**Recommended: snapshot inside the event.** On every schedule write, add `details.snapshot = { classes, official, added, scheduleSetId, scheduleName }` to the existing append-only event.

- No new model, stays immutable, fits current design.  
- One helper (`buildScheduleSnapshot(facultyId, setId)`) called next to each existing `appendHistoryEvent` for schedule changes: batch save, import activation/rollback, legacy single-class routes in `faculty.js`, added hours, tab activation.  
- Clicking a schedule row opens `WeeklyCalendar` fed from the snapshot (not live tables).  
- **Old events with no snapshot:** open the date-resolved calendar with a visible banner: "Approximate view: edits before <deploy date> were not recorded."  
- Import snapshots (staged/cancelled/rolled back) already hold `classes` and `consultationHours` on `ScheduleImport`: render those directly.

Rejected alternatives: (a) replay events to reconstruct, fragile because events do not carry before/after rows; (b) show the live schedule for old dates, silently wrong, worst option for a defense demo.

`FacultyScheduleModal` changes: props `initialWeek?: string`, optional `data` override (snapshot mode), banner slot. Weekend columns and `canSeeWeekend` rules stay as they are.

### 3.6 Weekly Consultation Form export (R5)

**Rule:** one form \= one week (Monday to Sunday, `mondayOf` in `utils/weekUtils.ts`), one faculty, one term. A longer range is a **stack of weekly forms**, not one long table.

**Grouping**

- Input: completed consultations of the faculty in `{ from, to }` from the shared `HistoryToolbar` (week, month, semester, year, custom; "3 years" \= custom).  
- Week assignment uses the consultation's scheduled `date` (the same value printed in the form's Date column; see 3.2).  
- Group key \= `(weekMonday, term)`. A week that crosses a term boundary (for example Dec 28 to Jan 3\) therefore becomes **two forms**, each labelled with its own term. Term comes from the same `GET /api/terms/calendar` as the toolbar, so Admin-defined terms win over the Aug-Dec / Jan-Apr defaults, and a May-July week with no term prints a blank term line instead of a wrong one.  
- Weeks with no consultations are **skipped by default**; an "include empty weeks" checkbox adds blank forms. Hard cap (for example 160 forms) with a clear message, so three years cannot freeze the browser.  
- More than 15 entries in one week: chunk into sheets of exactly 15 rows and mark "Sheet 2 of 2". Every sheet keeps the same 15-row official look.

**What the form shows per week (fixes bug 7\)**

- `Consultation Schedule:` filled with the week range, e.g. `Nov 2 - Nov 8, 2026`. If the faculty's consultation hours for that week are known (Phase 2 snapshot), append them; otherwise show only the range. Never invent hours.  
- `School Term: First Sem, AY 2026-2027` filled from the term. Fall back to the existing blank lines only when no term applies.  
- Table rows, footer `VAA-FM-035` and `Rev.1/01-15-20` stay exactly as they are.  
- Faculty name comes from the logged-in faculty (Faculty/Dean) or the selected faculty (Admin; `printLog` in `AdminDashboard.tsx`).

**Two delivery options. Ask the owner which one the panel wants (open question 5):**

|  | A. One PDF, one page per week (recommended first) | B. Separate PDF files per week, bundled as a `.zip` |
| :---- | :---- | :---- |
| How | Render N forms in one container, `break-after: page` between them, then the browser's Print / Save as PDF. Same mechanism as today. | Backend builds each weekly PDF and streams a zip, e.g. `GET /api/history/consultation-forms.zip?from&to&facultyId`. File names like `VAA-FM-035_2026-11-02_to_2026-11-08.pdf`. |
| Dependencies | **None** | New packages (e.g. `pdfkit` \+ `archiver`) in the backend |
| Fidelity | Identical to the screen form | Layout is drawn a second time in code, so it must be kept in sync with the React form |
| Risk | Hundreds of pages in the DOM is slow: use the cap above | More code, needs tests; server-side role check (own account, or Admin/Dean for a faculty) |
| Why choose it | Simple, matches the existing "no PDF library" decision in `ExportBar` | Only option that really produces *separate files* |

Why not "many PDFs without a zip": the browser print dialog makes one file per click, and triggering many downloads at once is blocked or prompts the user for each. So "multiple PDFs" means either pages in one PDF (A) or a zip (B).

**Implementation notes**

- `ConsultationPrintForm` currently uses `id="printable-log"` (one per page). Rendering many forms needs a wrapper `#printable-log` containing N `.consultation-print-form` blocks (class, not id) with props `{ facultyName, weekStart, termLabel, entries, sheet, sheetCount }`. Keep one component for Faculty and Admin.  
- Print CSS (`index.css`, `@media print`): add `.consultation-print-form:not(:last-child) { break-after: page; }`, keep `@page { size: A4 landscape }`, fix bugs 8 and 9\.  
- Preview before printing: a small dialog listing the weeks that will be generated ("14 weeks, 2 sheets in Week of Nov 9") with the include-empty option. Design it with the `frontend-design` skill.  
- Faculty "Print / Save as PDF" button on the Consultation Log page and the Admin per-faculty print both use the same helper (`groupByWeek(entries, terms)`). Put it in `frontend/src/utils/consultationForms.ts` with unit tests: New Year week, term boundary week, 16 entries in one week, no term, empty range.

---

## 4\. Phases (small PRs, in priority order)

**Phase 0: Bug fixes (1 PR, low risk)**

- Add missing types to `ACTIVITY_GROUPS.SCHEDULE`; frontend uses backend `description`.  
- Admin feed dedupe (group by `details.appointmentId + eventType + occurredAt`, or show one row per appointment event).  
- Let a user open appointments they were party to under an earlier role (`canViewAppointment`: also allow when `studentId` matches regardless of current role).  
- Tests: extend `historyEvents.test.js` and add a `canViewAppointment` test.

**Phase 1: Period toolbar \+ export (R1, R2)**

- `HistoryToolbar` \+ `GET /api/terms/calendar`.  
- Wire into Consultations (student/faculty/dean) and Admin activity.  
- Wire `ExportBar` (CSV \+ print) with filters. Fix `me/export.csv` to honor `from/to` or replace it with per-tab exports.  
- Print layout: use `#printable-report` / `no-print` conventions from `index.css`.

**Phase 1b: Weekly Consultation Form (R5)** (do right after Phase 1, same toolbar)

- Fix bugs 7, 8, 9 (print only the filtered entries; header visible; no browser header/footer).  
- `groupByWeek` helper \+ tests; `ConsultationPrintForm` takes `weekStart`, `termLabel`, sheet info; option A (one PDF, page per week).  
- Option B (zip of separate PDFs) only if the owner says the panel needs separate files; needs owner approval for new dependencies.

**Phase 2: Schedule history (R3)**

- Snapshot helper \+ wiring; `FacultyScheduleModal` props; clickable import/change rows; fallback banner.  
- Tests: snapshot content, past-week render, deleted-tab case.

**Phase 3: Admin drill-down \+ per-user view (R3, R4 for Admin)**

- Clickable activity rows; "view this user's history" reusing the same tab components with a `userId` param (Admin/Dean only; check `ownerOrStaff`\-style guard).

**Phase 4: Completeness**

- Student Account tab; Status & Notices tab from `StatusHistory`/`FacultyStatusEntry`; Admin own-account history.

**Defense cut line:** Phases 0, 1, 1b and Phase 2 with the fallback banner are the defensible minimum. Phases 3-4 are stretch. If time runs out, say plainly what is out of scope rather than demo something misleading.

---

## 5\. Test and acceptance checklist

- [ ] Each role: pick Week/Month/Year/Semester, prev/next, label correct across New Year and the May-July gap.  
- [ ] CSV rows \== on-screen rows for the same filters; print preview shows the same list, light theme.  
- [ ] Click consultation → drawer (incl. a user whose role changed).  
- [ ] Click schedule entry → calendar; a past edit shows the old classes (snapshot), an old event without a snapshot shows the banner.  
- [ ] Admin: filter "Schedule" now includes tab/batch events; one appointment change \= one row.  
- [ ] Student sees an Account tab; no schedule tab.  
- [ ] Consultation Log "Print / Save as PDF" with a 1-week range: one form, week range and term filled, only that week's rows.  
- [ ] Same with a semester and a year: one form per week that has entries, in date order, no empty forms unless "include empty weeks" is ticked.  
- [ ] Week crossing New Year or a term boundary gives two forms with the right term on each.  
- [ ] A week with 16+ consultations gives two 15-row sheets ("Sheet 1 of 2").  
- [ ] Printed header row is readable in Chrome with default settings; no URL/date text printed in the margins.  
- [ ] Admin per-faculty print gives the same forms as that faculty's own print.

## 6\. Open questions for the owner

1. CSV, PDF, or both (what exactly did the panel say)?  
2. "Requests": status filter or separate tab?  
3. Is Admin per-user drill-down in scope before defense?  
4. Date basis in 3.2 acceptable?  
5. Weekly form: one PDF with a page per week (option A, no new packages), or separate PDF files in a zip (option B)? Does the panel want the consultation hours printed in "Consultation Schedule", or just the week range?  
6. Is skipping empty weeks the right default for a yearly download?