// Doc 5 F6 (owner decision B): a class may be saved over a Pending request. The server lists the requests the save
// covered (pendingCovered) with the line to show (pendingMessage, e.g. "This class covers 1 Pending request. Offer
// another time or reject it."). This turns them into the toast the person who saved sees. Pure, no imports.

export interface CoveredRequest { _id: string; date: string; time: string; studentName?: string }
export interface CoveredResult { pendingCovered?: CoveredRequest[]; pendingMessage?: string }

const pad = (n: number) => String(n).padStart(2, '0');
const clock = (t: string) => { const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${pad(m || 0)} ${h >= 12 ? 'PM' : 'AM'}`; };
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const SHOWN = 5;

/** The toast after a save, or null when the save covered no Pending request. */
export function coveredToast(data: CoveredResult | null | undefined): { title: string; description: string } | null {
  const list = (data && data.pendingCovered) || [];
  if (!list.length || !data || !data.pendingMessage) return null;
  const lines = list.slice(0, SHOWN).map(r => `${r.studentName || 'A student'} (${day(r.date)}, ${clock(r.time)})`);
  const more = list.length > SHOWN ? `, and ${list.length - SHOWN} more` : '';
  return {
    title: data.pendingMessage,
    description: `${lines.join(', ')}${more}. Each student was told; the request${list.length === 1 ? ' stays' : 's stay'} Pending.`,
  };
}
