import { useEffect, useState } from 'react';
import { useShiftReportList, type DateRange } from '../api/hooks.js';

/** Local calendar day as YYYY-MM-DD. */
function localDay(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return localDay(d);
}

export interface Scope {
  /** The filter to pass to a report hook. */
  readonly range: DateRange;
  /** A short human label for the chosen period, for headings. */
  readonly label: string;
  /** True when a single shift is selected. */
  readonly byShift: boolean;
  /** The selected shift id, or null when viewing by date. */
  readonly shiftId: number | null;
  /** The filter card to render above the data. */
  readonly element: JSX.Element;
}

/**
 * A shared "which shift, or which days" picker for the back-office pages
 * (Expenses → Purchases / Salaries), mirroring the Reports filter: quick
 * presets, a shift dropdown, and a from/to date range. Selecting a shift
 * overrides the dates.
 *
 * It defaults to the open shift when there is one (so a page opens on the
 * same scope it used to show), otherwise to today — until the operator
 * picks something, after which their choice sticks.
 */
export function useScope(openShiftId: number | null | undefined): Scope {
  const shiftList = useShiftReportList();
  const [from, setFrom] = useState(localDay(new Date()));
  const [to, setTo] = useState(localDay(new Date()));
  const [shiftId, setShiftId] = useState<number | ''>('');
  const [touched, setTouched] = useState(false);

  // Default to the open shift once it's known, until the operator chooses.
  useEffect(() => {
    if (!touched && openShiftId !== null && openShiftId !== undefined) setShiftId(openShiftId);
  }, [openShiftId, touched]);

  const byShift = shiftId !== '';
  const range: DateRange = byShift ? { shiftId } : { ...(from ? { from } : {}), ...(to ? { to } : {}) };

  const setDay = (day: string) => {
    setTouched(true);
    setFrom(day);
    setTo(day);
  };

  const isToday = from === localDay(new Date()) && to === from;
  const isYesterday = from === daysAgo(1) && to === from;
  const isThisMonth = from === localDay(new Date(new Date().getFullYear(), new Date().getMonth(), 1)) && to === localDay(new Date());

  const openEntry = (shiftList.data ?? []).find((entry) => entry.shift.id === shiftId);
  const label = byShift
    ? openShiftId === shiftId
      ? `Open shift (#${shiftId})`
      : `Shift #${shiftId}${openEntry ? ` · ${openEntry.businessDate}` : ''}`
    : isToday
      ? 'Today'
      : isYesterday
        ? 'Yesterday'
        : isThisMonth
          ? 'This month'
          : `${from} → ${to}`;

  const element = (
    <div className="card col report-filter">
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <div className="tabs">
          <button className={!byShift && isToday ? 'active' : ''} disabled={byShift} onClick={() => setDay(localDay(new Date()))}>
            Today
          </button>
          <button className={!byShift && isYesterday ? 'active' : ''} disabled={byShift} onClick={() => setDay(daysAgo(1))}>
            Yesterday
          </button>
          <button
            className={!byShift && !isToday && !isYesterday && !isThisMonth ? 'active' : ''}
            disabled={byShift}
            onClick={() => {
              setTouched(true);
              setFrom(daysAgo(6));
              setTo(localDay(new Date()));
            }}
          >
            Last 7 days
          </button>
          <button
            className={!byShift && isThisMonth ? 'active' : ''}
            disabled={byShift}
            onClick={() => {
              setTouched(true);
              setFrom(localDay(new Date(new Date().getFullYear(), new Date().getMonth(), 1)));
              setTo(localDay(new Date()));
            }}
          >
            This month
          </button>
        </div>

        <span style={{ flex: 1 }} />

        <div style={{ minWidth: 220 }}>
          <label htmlFor="scope-shift">Shift</label>
          <select
            id="scope-shift"
            value={shiftId}
            onChange={(event) => {
              setTouched(true);
              setShiftId(event.target.value === '' ? '' : Number(event.target.value));
            }}
          >
            <option value="">By date (all shifts)</option>
            {(shiftList.data ?? []).map((entry) => (
              <option key={entry.shift.id} value={entry.shift.id}>
                #{entry.shift.id} · {entry.businessDate}
                {entry.status === 'open' ? ' · OPEN' : ''}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="row" style={{ flexWrap: 'wrap' }}>
        <div>
          <label htmlFor="scope-from">From</label>
          <input
            id="scope-from"
            type="date"
            value={from}
            disabled={byShift}
            onChange={(event) => {
              setTouched(true);
              setFrom(event.target.value);
            }}
          />
        </div>
        <div>
          <label htmlFor="scope-to">To</label>
          <input
            id="scope-to"
            type="date"
            value={to}
            disabled={byShift}
            onChange={(event) => {
              setTouched(true);
              setTo(event.target.value);
            }}
          />
          <p className="muted field-hint">
            {byShift ? 'Showing one shift — switch Shift back to “By date” to use the range.' : 'Both days are included. The same date in both gives one day.'}
          </p>
        </div>
      </div>
    </div>
  );

  return { range, label, byShift, shiftId: byShift ? Number(shiftId) : null, element };
}
