import { createPortal } from 'react-dom';
import { formatDate } from './dateUtils';
import { PrintedMonthlyCounts } from './MonthlyCountTable';
import type { ConsultationEntry } from './ConsultationPrintForm';
import { termLine } from '../utils/consultationForms.ts';
import { cssString } from '../utils/consultationLog.ts';
import type { ConsultationLog } from '../utils/consultationLog.ts';
import type { MonthlyCounts } from '../utils/monthlyCounts.ts';

// CCIS Sync 13: the STUDENTS' CONSULTATION LOG for every period but a week (owner approved the layout, Dec 26 2026).
// The official form's header and six columns, ONE table numbered 1..n in date order, the column header on every printed page
// (a <thead> repeats by itself), "Page n of N" in the page margin, and the count per month at the end.
// It is not the official VAA-FM-035 form, so it carries neither that title nor its code. Layout rules: index.css, .consultation-print-log.

const gender = (entry: ConsultationEntry) =>
  entry.studentId && typeof entry.studentId === 'object' ? entry.studentId.gender || '' : '';

export const LOG_TITLE = "STUDENTS' CONSULTATION LOG";

export default function ConsultationLogPrint({ facultyName, log, counts }: {
  facultyName: string;
  log: ConsultationLog<ConsultationEntry> | null;
  counts: MonthlyCounts;
}) {
  if (!log) return null;
  const terms = log.terms.map(termLine).filter(Boolean).join('; ');
  const footer = `Students' Consultation Log · ${facultyName}${log.scheduleLabel ? ` · ${log.scheduleLabel}` : ''}`;
  return createPortal(
    <div id="printable-log" className="print-only">
      {/* The page margin text can only come from CSS, so this one rule carries the faculty member and the range. */}
      <style>{`@page consultation-log { @bottom-left { content: ${cssString(footer)}; } }`}</style>
      <div className="consultation-print-log" style={{ background: 'white', color: 'black' }}>
        <div className="consultation-print-heading consultation-log-heading">
          <div>Republic of the Philippines</div>
          <div><b>UNIVERSITY OF ANTIQUE</b></div>
          <div>Sibalom, Antique</div>
          <div className="consultation-log-title">{LOG_TITLE}</div>
        </div>
        <div className="consultation-print-meta consultation-log-meta">
          <div>
            <div>Name of Faculty: <b>{facultyName}</b></div>
            <div>School Term: {terms ? <b>{terms}</b> : '__________ Sem, AY __________'}</div>
          </div>
          <div>Consultation Schedule: <b>{log.scheduleLabel}</b></div>
        </div>
        <table className="consultation-print-table">
          <thead>
            <tr>
              <th>Name of Student/Advisee</th><th>Gender</th><th>Course and Year</th><th>Date</th><th>Case Presented</th><th>Intervention/Action Taken</th>
            </tr>
          </thead>
          <tbody>
            {log.entries.map((entry, i) => (
              <tr key={entry._id || i}>
                <td>{`${i + 1}. ${entry.studentName || ''}`}</td>
                <td>{gender(entry)}</td>
                <td>{entry.studentSection || ''}</td>
                <td>{entry.date ? formatDate(entry.date) : ''}</td>
                <td>{entry.casePresented || ''}</td>
                <td>{entry.interventionTaken || ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <PrintedMonthlyCounts counts={counts} />
      </div>
    </div>,
    document.body,
  );
}
