// Print ONE schedule sheet (components/SchedulePrintSheet.tsx, CCIS Sync 14): the sheet is marked .schedule-print-target and the
// body .printing-schedule while the print dialog is open; index.css leaves everything else out of the print.
// An empty page title keeps title text out of the browser's page header, like the consultation forms.
export function printSchedule(sheetId: string) {
  const sheet = document.getElementById(sheetId);
  if (!sheet) return;
  const previousTitle = document.title;
  document.title = ' ';
  sheet.classList.add('schedule-print-target');
  document.body.classList.add('printing-schedule');
  window.addEventListener('afterprint', () => {
    document.title = previousTitle;
    sheet.classList.remove('schedule-print-target');
    document.body.classList.remove('printing-schedule');
  }, { once: true });
  window.print();
}
