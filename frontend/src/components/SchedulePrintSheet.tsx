import { createPortal } from 'react-dom';
import { blockLines, clockText, dayBlocks, PRINT_DAY_NAMES, printDays, printedOn, printHours } from '../utils/schedulePrint';
import type { PrintEntry } from '../utils/schedulePrint';

// The printable weekly schedule (panelist request 3, CCIS Sync 14): one landscape page drawn from rows already on the page.
// Invisible on screen; printSchedule(id) (utils/printSchedule.ts) prints that one sheet and leaves everything else out (index.css, .schedule-print-sheet).
// Two sheets can exist at once (Edit Schedule, and the import review open over it), so each has its own id.
// Black on white, every block named in words: classes have a solid outline, official consultation hours a light grey fill,
// added hours a dashed outline.

interface Props {
  /** The id printSchedule() is given. */
  sheetId: string;
  personName: string;
  scheduleName: string;
  /** "2nd Semester, AY 2026-2027" when known. */
  term?: string;
  /** Above the grid, e.g. "New schedule, not saved yet" in the import review. */
  status?: string;
  entries: readonly PrintEntry[];
}

export default function SchedulePrintSheet({ sheetId, personName, scheduleName, term, status, entries }: Props) {
  const days = printDays(entries);
  const hours = printHours(entries);
  const hourMarks: number[] = [];
  for (let m = hours.first; m <= hours.last; m += 60) hourMarks.push(m);
  const pct = (m: number) => ((m - hours.first) / (hours.last - hours.first)) * 100;
  const hasAdded = entries.some(e => e.type === 'added');
  const hasHours = entries.some(e => e.type === 'consultation');
  const clock = (m: number) => clockText(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);

  return createPortal(
    <div id={sheetId} className="print-only schedule-print-root">
      <section className="schedule-print-sheet" aria-label="Printable schedule">
        <header className="schedule-print-head">
          <div>
            <div className="schedule-print-name">{personName}</div>
            <div>{[scheduleName, term].filter(Boolean).join(', ')}</div>
            {status && <div className="schedule-print-status">{status}</div>}
          </div>
          <div className="schedule-print-date">{printedOn()}</div>
        </header>
        <div className="schedule-print-grid" style={{ gridTemplateColumns: `14mm repeat(${days.length}, 1fr)` }}>
          <div className="schedule-print-corner" />
          {days.map(d => <div key={d} className="schedule-print-day">{PRINT_DAY_NAMES[d]}</div>)}
          <div className="schedule-print-times">
            {hourMarks.map(m => <span key={m} style={{ top: `${pct(m)}%` }}>{clock(m)}</span>)}
          </div>
          {days.map(d => (
            <div key={d} className="schedule-print-col">
              {hourMarks.map(m => <i key={m} className="schedule-print-rule" style={{ top: `${pct(m)}%` }} />)}
              {dayBlocks(entries, d, hours).map((b, i) => (
                <div key={i} className={`schedule-print-block is-${b.entry.type}`} style={{ top: `${b.top}%`, height: `${b.height}%`, left: `calc(${(b.lane / b.lanes) * 100}% + 0.8mm)`, width: `calc(${100 / b.lanes}% - 1.6mm)`, right: 'auto' }}>
                  {blockLines(b.entry).map((line, j) => <div key={j} className={j === 0 ? 'schedule-print-title' : undefined}>{line}</div>)}
                </div>
              ))}
            </div>
          ))}
        </div>
        <footer className="schedule-print-key">
          <span><i className="schedule-print-swatch is-class" /> Class</span>
          {hasHours && <span><i className="schedule-print-swatch is-consultation" /> Consultation hours</span>}
          {hasAdded && <span><i className="schedule-print-swatch is-added" /> Added consultation hours</span>}
          {!entries.length && <span>Nothing in this schedule yet.</span>}
        </footer>
      </section>
    </div>,
    document.body,
  );
}
