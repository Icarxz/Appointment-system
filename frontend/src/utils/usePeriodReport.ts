import { useEffect, useState } from 'react';
import { authFetch } from '../components/authFetch';
import { friendlyError, responseError } from './friendlyError';
import { newPeriod } from './periods.ts';
import { reportPeriod } from './reportPeriod.ts';
import { useTermCalendar } from './useTermCalendar.ts';

// Load an Analytics report for a chosen period. It opens on the current semester.
// onShown gets the address of the CSV file of the report on the screen, or null while there is none, so
// Download CSV and Print (in the Welcome bar, outside the report) never use another period than the one shown.
export function usePeriodReport<T>(path: string, failedText: string, onShown?: (csvPath: string | null) => void) {
  const { calendar, failed: calendarFailed } = useTermCalendar();
  const [chosen, setPeriod] = useState(() => newPeriod('semester'));
  const [round, setRound] = useState(0); // Refresh and Try again
  const [answer, setAnswer] = useState<{ key: string; heading: string; data?: T; error?: string } | null>(null);

  const { period, waiting, query, heading, note } = reportPeriod(chosen, calendar, calendarFailed);
  const key = `${round} ${query}`;
  const loading = waiting || answer?.key !== key;

  useEffect(() => {
    if (waiting) return;
    let active = true; // an answer for a period that is no longer chosen is ignored
    authFetch(`${import.meta.env.VITE_API_URL}${path}${query}`)
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) throw responseError(res, body.error || failedText);
        return body as T;
      })
      .then((data) => { if (active) setAnswer({ key, heading, data }); })
      .catch((e: unknown) => { if (active) setAnswer({ key, heading, error: friendlyError(e, failedText) }); });
    return () => { active = false; };
  }, [waiting, path, query, key, heading, failedText]);

  const ready = !loading && !!answer?.data;
  useEffect(() => {
    onShown?.(ready ? `${path}.csv${query}` : null);
    return () => onShown?.(null);
  }, [onShown, ready, path, query]);

  return {
    data: answer?.data ?? null,
    error: loading ? '' : answer?.error || '',
    loading,
    heading: loading ? answer?.heading || '' : heading, // the period of the numbers on the screen
    reload: () => setRound((n) => n + 1),
    toolbar: { period, onChange: setPeriod, calendar, calendarFailed, dateBasis: `Consultations are counted by their scheduled date.${note}` },
  };
}
