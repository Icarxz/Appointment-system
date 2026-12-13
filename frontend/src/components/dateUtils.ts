// dateUtils.ts — single source of truth for date display across all dashboards.
// Change the format here once and every dashboard updates automatically.
//
// WHY T00:00:00 on date-only strings?
//   "2026-10-09" without a time is parsed as UTC midnight.
//   In Philippines (UTC+8) that shifts the displayed day back by 8 hours.
//   Appending T00:00:00 forces it to be read as LOCAL midnight instead.

const LOCALE = 'en-PH';

/**
 * "YYYY-MM-DD" or any ISO string → "Fri, Oct 9, 2026"
 */
export const formatDate = (val: string | null | undefined): string => {
  if (!val) return '—';
  const iso = val.includes('T') ? val : `${val}T00:00:00`;
  return new Date(iso).toLocaleDateString(LOCALE, {
    weekday: 'short',
    month:   'short',
    day:     'numeric',
    year:    'numeric',
  });
};

/**
 * Full ISO datetime string or Date object → "Fri, Oct 9, 2026, 2:30 PM"
 * Use for completedAt / generated-at timestamps.
 */
export const formatDateTime = (val: string | Date | null | undefined): string => {
  if (!val) return '—';
  return new Date(val).toLocaleString(LOCALE, {
    weekday: 'short',
    month:   'short',
    day:     'numeric',
    year:    'numeric',
    hour:    'numeric',
    minute:  '2-digit',
    hour12:  true,
  });
};

/** "13:20" -> "1:20 PM" */
export const formatTime = (timeStr: string | null | undefined): string => {
  if (!timeStr) return '';
  const [h, m] = timeStr.split(':').map(Number);
  if (Number.isNaN(h)) return timeStr;
  return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};

const DEFAULT_MINUTES = 60; // appointments from before the length was saved; the server counts them the same way
const minutesOf = (duration: number | null | undefined) => Number(duration) || DEFAULT_MINUTES;

/** "10:00" and 60 -> "10:00 AM – 11:00 AM". Used wherever a consultation appointment is listed. */
export const formatTimeRange = (time: string | null | undefined, duration: number | null | undefined): string => {
  const [h, m] = String(time || '').split(':').map(Number);
  if (!time || Number.isNaN(h)) return formatTime(time);
  const end = h * 60 + (m || 0) + minutesOf(duration);
  return `${formatTime(time)} – ${formatTime(`${Math.floor(end / 60) % 24}:${end % 60}`)}${end > 1440 ? ' (next day)' : ''}`;
};

/** 60 -> "60 minutes" */
export const formatLength = (duration: number | null | undefined): string => `${minutesOf(duration)} minutes`;
