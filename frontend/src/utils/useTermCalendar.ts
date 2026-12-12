import { useEffect, useState } from 'react';
import { authFetch } from '../components/authFetch';
import type { CalendarTerm } from './periods.ts';

// GET /api/terms/calendar: the default semesters merged with the Admin terms.
// Used by the period control (Semester steps) and the weekly consultation forms.
// enabled false: do not load yet (a page that is not open).
export function useTermCalendar(enabled = true) {
  const [calendar, setCalendar] = useState<CalendarTerm[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    authFetch(`${import.meta.env.VITE_API_URL}/api/terms/calendar`)
      .then(async (response) => {
        if (!response.ok) throw new Error();
        return response.json() as Promise<CalendarTerm[]>;
      })
      .then((data) => { if (active) setCalendar(data); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [enabled]);
  return { calendar, failed };
}
