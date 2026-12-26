import React from 'react';
import { blockPosition, clockLabel } from '../utils/masterScheduleEvents.ts';
import type { MasterEvent } from '../utils/masterScheduleEvents.ts';

// CCIS Sync 16: one block of the Master Schedule weekly grid (FacultyDashboard.tsx, faculty and Dean). Back-layer blocks
// (classes, consultation hours, added hours) fill the column; top-layer blocks (consultations, pending requests, notes)
// sit above them, inset when they cover a back-layer block so its colour still shows, and split the width when they
// overlap each other. Approved, completed and pending blocks open the request's details; a note opens its editor.

const SLOT_PX = 30;
export interface MasterColors {
  teach: string; teachBg: string; teachText: string;
  consult: string; consultBg: string; consultText: string;
  added: string; addedBg: string; addedText: string;
  appt: string; apptBg: string; apptText: string;
  note: string; noteBg: string; noteText: string;
  surface: string;
}
interface Props { event: MasterEvent; C: MasterColors; startHour: number; overBack: boolean; onOpen: () => void }

const shortDate = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const line: React.CSSProperties = { lineHeight: 1.2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };

export default function MasterScheduleBlock({ event, C, startHour, overBack, onOpen }: Props) {
  const { top, height } = blockPosition(event, startHour, SLOT_PX);
  const k = event.kind;
  const [accent, bg, fg] =
    k === 'teaching' ? [C.teach, C.teachBg, C.teachText]
    : k === 'consultation' ? [C.consult, C.consultBg, C.consultText]
    : k === 'added' ? [C.added, C.addedBg, C.addedText]
    : k === 'note' ? [C.note, C.noteBg, C.noteText]
    : [C.appt, k === 'pending' ? C.surface : C.apptBg, C.apptText];
  const opensDetails = k === 'appointment' || k === 'pending';
  const clickable = opensDetails || k === 'note';
  const time = `${clockLabel(event.start)} to ${clockLabel(event.end)}`;

  // Second and third lines, by kind.
  const second = k === 'added' ? (event.date ? `This week only, ${shortDate(event.date)}` : 'Every week')
    : k === 'pending' ? 'Pending' : event.section;
  const third = k === 'appointment' && event.completed ? '(Completed)' : k === 'teaching' || k === 'appointment' || k === 'pending' ? event.room : '';
  const title = k === 'note' ? event.title
    : [event.title, event.section, event.room, time, k === 'pending' ? 'Pending' : '', event.completed ? 'Completed' : '', opensDetails ? 'Click for details' : '']
      .filter(Boolean).join(' · ');

  // Horizontal place: back layer full width; top layer inset over a back-layer block, then its lane.
  const leftPad = event.layer === 1 && overBack ? 12 : 3;
  const width = `calc((100% - ${leftPad + 3}px) / ${event.lanes})`;
  const left = `calc(${leftPad}px + (100% - ${leftPad + 3}px) * ${event.lane} / ${event.lanes})`;

  // Added hours do not block a note: a click on them goes on to the column (week view: open the day; day view: add a
  // note there), as when they were not drawn. Classes and official hours still keep the click, as before.
  const activate = (e: React.SyntheticEvent) => { if (k === 'added') return; e.stopPropagation(); if (clickable) onOpen(); };
  return (
    <div
      title={title}
      {...(opensDetails ? {
        role: 'button', tabIndex: 0,
        'aria-label': k === 'pending' ? `Details of the pending request from ${event.title}` : `Details of the consultation with ${event.title}`,
        onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(e); } },
      } : {})}
      onClick={activate}
      style={{
        position: 'absolute', top: `${top}px`, height: `${height}px`, left, width, boxSizing: 'border-box',
        background: bg, borderRadius: '4px', padding: '4px 7px', overflow: 'hidden',
        borderLeft: `3px solid ${accent}`,
        ...(k === 'pending' ? { border: `1.5px dashed ${accent}`, borderLeftWidth: '3px' } : {}),
        ...(event.layer === 1 ? { boxShadow: `0 0 0 1px ${C.surface}` } : {}),
        cursor: clickable ? 'pointer' : 'default',
        zIndex: k === 'appointment' || k === 'pending' ? 3 : event.layer === 1 ? 2 : 1,
      }}
    >
      <div style={{ ...line, fontSize: '11px', fontWeight: 700, color: fg, lineHeight: 1.3 }}>{k === 'note' ? `📝 ${event.title}` : event.title}</div>
      {second && height > 44 && <div style={{ ...line, fontSize: '10px', color: fg, opacity: 0.8 }}>{second}</div>}
      {third && height > (event.completed ? 44 : 62) && <div style={{ ...line, fontSize: '9.5px', color: fg, opacity: 0.7, marginTop: '1px', fontStyle: event.completed ? 'italic' : 'normal', fontWeight: event.completed ? 700 : 400 }}>{third}</div>}
    </div>
  );
}
