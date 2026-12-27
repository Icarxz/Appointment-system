import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import ts from 'typescript';
import { BANNED, TERMS, findBanned } from './terms.ts';
import { LANDING } from './landingCopy.ts';

// Every string inside a value, however deeply nested.
const strings = (v) => (typeof v === 'string' ? [v] : Object.values(v).flatMap(strings));

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

// The text a source file can show: page text, string literals and templates. Comments, imports, object keys, compared
// values and single lowercase words (code values such as 'login') are left out.
function visibleText(rel) {
  const file = ts.createSourceFile(rel, read(rel), ts.ScriptTarget.Latest, true, rel.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out = [];
  const add = (node, raw) => {
    const text = raw.replace(/\s+/g, ' ').trim();
    const p = node.parent;
    if (!text || ts.isImportDeclaration(p) || ts.isLiteralTypeNode(p)) return;
    if (ts.isPropertyAssignment(p) && p.name === node) return;
    if (ts.isBinaryExpression(p) && /^[!=]==?$/.test(p.operatorToken.getText(file))) return;
    if (!ts.isJsxText(node) && !/\s/.test(text) && !/^[A-Z][a-z]/.test(text)) return;
    out.push(text);
  };
  const visit = (node) => {
    if (ts.isCallExpression(node) && /^console\./.test(node.expression.getText(file))) return;
    if (ts.isJsxText(node) || ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) add(node, node.text);
    else if (ts.isTemplateExpression(node)) add(node, node.head.text + node.templateSpans.map((s) => `…${s.literal.text}`).join(''));
    ts.forEachChild(node, visit);
  };
  visit(file);
  return out;
}

test('the check catches each banned word and passes the agreed words', () => {
  for (const bad of ['Appoint a consultation', 'Set an appointment', 'Book now', 'Prof. Cruz', 'approves or declines',
    '2 seats left', 'live status', 'state the purpose of your meeting', 'Sign in', 'Sign-in failed', 'Login Successful',
    'talk to a consultant', 'Schedule your consultation today', 'office hours', 'Tick the box', 'By ticking the box',
    '12 requests, top reasons.', 'Student, faculty or reason...']) {
    assert.ok(findBanned(bad).length > 0, `not caught: ${bad}`);
  }
  for (const good of ['Request a consultation appointment', 'consultation appointments', 'approves or rejects', '2 spots left',
    'Log in', 'Logged in', 'write your Purpose', 'their consultation hours', "the faculty member's answer", 'Check the box', 'Tickets', 'Select a reason', 'Reasons students gave']) {
    assert.deepEqual(findBanned(good), [], `wrongly caught: ${good}`);
  }
  assert.ok(BANNED.length > 0);
});

test('every sentence on the landing page uses the glossary words only', () => {
  const bad = strings(LANDING).flatMap((s) => findBanned(s).map((f) => `"${f.word}" in "${s}" (use ${f.use})`));
  assert.deepEqual(bad, []);
});

// Files whose wording pass is done. Add a file here when its PR changes it.
const DONE = [
  'authFetch.ts',
  'AdminDashboard.tsx', 'AdminEditAccountModal.tsx', 'AdminHistoryPage.tsx', 'BulkSchedulePdfImporter.tsx', 'ScheduleDraftCalendar.tsx',
  'HistoryToolbar.tsx', 'ExportBar.tsx', 'PeopleUi.tsx', 'IdTray.tsx', '../utils/scheduleImportMessages.ts', '../utils/scheduleAdmin.ts', '../utils/scheduleChanges.ts', 'ScheduleChangeList.tsx',
  '../context/ImportSessionContext.tsx', '../context/ImportSessionMinimizedBar.tsx',
  'FacultyDashboard.tsx', 'DeanDashboard.tsx', 'DeanConsultationSettings.tsx', 'FacultyAnalytics.tsx', 'AnalyticsReport.tsx',
  'AnalyticsCharts.tsx', 'AnalyticsTables.tsx', 'ScheduleEditor.tsx', 'WeeklyCalendar.tsx', 'FacultyScheduleModal.tsx', 'HistoryPage.tsx',
  'ProfilePage.tsx', 'RoleAccessCard.tsx', '../utils/roleChange.ts', '../utils/roleAccess.ts', 'DashboardShell.tsx', 'ConsultationFormsDialog.tsx', 'ConsultationPrintForm.tsx', 'SchedulePdfImporter.tsx',
  'LandingPage.tsx', 'GoogleSignInButton.tsx', 'VerifyEmail.tsx', 'ErrorBoundary.tsx', 'OnboardingModal.tsx',
  'StudentDashboard.tsx', 'BookingConfirmModal.tsx', 'GroupSessionModal.tsx', 'ApproveTogetherModal.tsx', 'WeeklyBookingCalendar.tsx', 'RequestList.tsx',
  'AppointmentDetailsDrawer.tsx', 'AppealControls.tsx', 'AppealDialog.tsx', 'BulkCancelModal.tsx', 'CancelReasonPicker.tsx', 'appointmentStatus.ts',
  'RescheduleSection.tsx', '../utils/rescheduleView.ts', 'RequestDates.tsx', '../utils/requestDates.ts',
].map((f) => `../components/${f}`).concat('./friendlyError.ts');

test('no banned word is shown by the files already done', () => {
  const bad = DONE.flatMap((file) => visibleText(file)
    .flatMap((s) => findBanned(s).map((f) => `${file}: "${f.word}" in "${s}" (use ${f.use})`)));
  assert.deepEqual(bad, []);
  assert.deepEqual(findBanned(read('../../index.html')), []);
});

// Notices, emails, error messages and CSV files are written by the server, so its files are read too. console lines
// (server logs) are skipped: no user sees them.
const BACKEND = ['routes', 'jobs', 'utils', 'middleware'].flatMap((dir) => readdirSync(new URL(`../../../backend/${dir}/`, import.meta.url))
  .filter((f) => f.endsWith('.js') && !f.endsWith('.test.js') && !/^demo/.test(f))
  .map((f) => `../../../backend/${dir}/${f}`));

test('no banned word is sent by the server (notices, emails, errors, CSV files)', () => {
  assert.ok(BACKEND.length > 50, 'the backend files were not found');
  const bad = BACKEND.flatMap((file) => visibleText(file)
    .flatMap((s) => findBanned(s).map((f) => `${file}: "${f.word}" in "${s}" (use ${f.use})`)));
  assert.deepEqual(bad, []);
});

test('"decline" is only for a student answering an offered time', () => {
  for (const ok of ['Decline', 'Offer declined', 'Decline the offered time?', 'Please accept or decline by 2:30 PM.']) {
    assert.deepEqual(findBanned(ok), [], `wrongly caught: ${ok}`);
  }
  for (const bad of ['Request declined', 'Declined by me', 'The faculty member declined your request', 'will be declined']) {
    assert.equal(findBanned(bad)[0]?.use, 'reject', `not caught: ${bad}`);
  }
});

// Two or three requests with the same Purpose can be approved together (Dec 12, 2026), so "approves one" alone is wrong.
test('students are told that up to 3 requests with the same Purpose can be approved together', () => {
  assert.match(TERMS.answerRule, /approves one, or up to 3 with the same Purpose together$/);
  for (const file of ['BookingConfirmModal.tsx', 'WeeklyBookingCalendar.tsx']) {
    const source = read(`../components/${file}`);
    assert.ok(source.includes('TERMS.answerRule'), `${file} does not use the shared sentence`);
    assert.doesNotMatch(source, /approves one/, `${file} types the rule itself`);
  }
});

test('owner decisions of Dec 10 are on the page', () => {
  assert.equal(LANDING.howToTitle, 'How to Request a Consultation Appointment');
  assert.equal(LANDING.nav.howTo, 'How to Request');
  assert.equal(LANDING.cta, 'Request a consultation appointment');
  assert.equal(LANDING.logIn, 'Log in');
  assert.equal(LANDING.steps.length, 3);
  // No promise about a changed time until the doc 5 offers are on main.
  assert.ok(!strings(LANDING).some((s) => /differ|another time|new time/i.test(s)));
  assert.ok(LANDING.faqs.some((f) => f.q === `Can I join another student's ${TERMS.appointment}?`));
});
