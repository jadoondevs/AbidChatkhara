import type { Paisa } from '@pos/shared';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useOwnerOverview } from '../api/hooks.js';
import { ErrorBanner, Loading, Money } from '../components/ui.tsx';

/** The current local month as YYYY-MM, for the default and the picker. */
function thisMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** A human month label, e.g. "December 2026", from YYYY-MM. */
function monthLabel(month: string): string {
  const [year, mon] = month.split('-').map(Number) as [number, number];
  return new Date(year, mon - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

/**
 * The owner's dashboard: one month's profit-and-loss at a glance — what the
 * restaurant earned, what it spent (purchases, wages, utilities), the
 * result, and the value of stock on hand right now. Every figure links
 * through to the page it comes from, so the number is never a dead end.
 */
export function DashboardScreen(): JSX.Element {
  const [month, setMonth] = useState(thisMonth());
  const overview = useOwnerOverview(month);
  const data = overview.data;
  const profit = data ? data.netMinor >= 0 : true;

  return (
    <div className="col">
      <div className="row" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <div style={{ flex: 1 }}>
          <p className="page-kicker">Owner</p>
          <h1 style={{ margin: 0 }}>Dashboard</h1>
        </div>
        <div>
          <label htmlFor="dash-month">Month</label>
          <input id="dash-month" type="month" value={month} onChange={(event) => setMonth(event.target.value || thisMonth())} />
        </div>
      </div>
      <p className="muted" style={{ marginTop: 0 }}>
        {monthLabel(month)} — a record only; nothing here moves a balance. Figures come from Sales, Expenses and Inventory.
      </p>

      {overview.isLoading && <Loading />}
      <ErrorBanner error={overview.error} />

      {data && (
        <>
          {/* Headline P&L */}
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', alignItems: 'stretch' }}>
            <Tile title="Sales (net)" to="/reports" minor={data.salesMinor} hint={`${data.orderCount} ${data.orderCount === 1 ? 'bill' : 'bills'}`} />
            <Tile title="Expenses" to="/expenses" minor={data.expensesMinor} hint="purchases + wages + utilities" />
            <Tile
              title={profit ? 'Profit' : 'Loss'}
              minor={data.netMinor}
              strong
              tone={profit ? 'good' : 'bad'}
              hint="sales − expenses"
            />
            <Tile title="Stock value now" to="/inventory" minor={data.stockValueMinor} hint="at average cost" />
          </div>

          {data.lowStockCount > 0 && (
            <Link to="/inventory" style={{ textDecoration: 'none' }}>
              <div className="card row" style={{ alignItems: 'center', gap: 10, borderColor: 'var(--danger)' }}>
                <span className="pill warn">{data.lowStockCount}</span>
                <span>
                  {data.lowStockCount === 1 ? 'ingredient is' : 'ingredients are'} running low — tap to see what to buy.
                </span>
              </div>
            </Link>
          )}

          {/* Expense breakdown */}
          <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', alignItems: 'start' }}>
            <div className="card col">
              <h3 style={{ margin: 0 }}>Where the money went</h3>
              <table>
                <tbody>
                  <tr>
                    <td>
                      <Link to="/expenses?tab=purchases">Purchases</Link>
                    </td>
                    <td className="num">
                      <Money minor={data.purchasesMinor} />
                    </td>
                  </tr>
                  <tr>
                    <td>
                      <Link to="/expenses?tab=salaries">Wages</Link>
                    </td>
                    <td className="num">
                      <Money minor={data.salariesMinor} />
                    </td>
                  </tr>
                  <tr>
                    <td>
                      <Link to="/expenses?tab=utilities">Utilities</Link>
                    </td>
                    <td className="num">
                      <Money minor={data.utilitiesMinor} />
                    </td>
                  </tr>
                </tbody>
              </table>
              <div className="total-line grand">
                <span>Total expenses</span>
                <Money minor={data.expensesMinor} />
              </div>
            </div>

            <div className="card col">
              <h3 style={{ margin: 0 }}>Sales</h3>
              <div className="total-line">
                <span>Rung up (gross)</span>
                <Money minor={data.grossSalesMinor} />
              </div>
              <div className="total-line">
                <span>Less: discounts</span>
                <Money minor={data.discountsMinor} />
              </div>
              <div className="total-line grand">
                <span>Net sales</span>
                <Money minor={data.salesMinor} />
              </div>
              {data.paymentMethodBreakdown.length > 0 && (
                <>
                  <h4 style={{ marginBottom: 4 }}>Collected by method</h4>
                  <table>
                    <tbody>
                      {data.paymentMethodBreakdown.map((line) => (
                        <tr key={line.paymentMethodId}>
                          <td>{line.paymentMethodName}</td>
                          <td className="num">
                            <Money minor={line.totalMinor} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function Tile({
  title,
  minor,
  hint,
  to,
  strong,
  tone,
}: {
  title: string;
  minor: Paisa;
  hint?: string;
  to?: string;
  strong?: boolean;
  tone?: 'good' | 'bad';
}): JSX.Element {
  const color = tone === 'good' ? 'var(--success, #16a34a)' : tone === 'bad' ? 'var(--danger)' : undefined;
  const body = (
    <div className="card col" style={{ gap: 4, height: '100%' }}>
      <span className="muted">{title}</span>
      <strong style={{ fontSize: strong ? '1.9rem' : '1.5rem', color }}>
        <Money minor={minor} />
      </strong>
      {hint && <span className="muted" style={{ fontSize: '0.85rem' }}>{hint}</span>}
    </div>
  );
  return to ? (
    <Link to={to} style={{ textDecoration: 'none', color: 'inherit' }}>
      {body}
    </Link>
  ) : (
    body
  );
}
