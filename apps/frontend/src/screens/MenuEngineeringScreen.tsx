import { Link } from 'react-router-dom';
import { useMenuEngineeringReport, useOpenShift } from '../api/hooks.js';
import type { MenuClass, MenuEngineeringLine } from '../api/types.js';
import { useScope } from '../components/ScopePicker.tsx';
import { ErrorBanner, Loading, Money } from '../components/ui.tsx';

/** How each quadrant reads to the owner, and the colour it carries. */
const CLASS_META: Record<MenuClass, { label: string; hint: string; color: string }> = {
  star: { label: 'Star', hint: 'Sells well and earns well — protect and feature these.', color: '#15803d' },
  plowhorse: { label: 'Plowhorse', hint: 'Popular but thin — nudge the price or trim the cost.', color: '#b45309' },
  puzzle: { label: 'Puzzle', hint: 'High margin but slow — promote, reposition or explain.', color: '#1d4ed8' },
  dog: { label: 'Dog', hint: 'Neither sells nor earns — rework or drop.', color: '#b91c1c' },
};

const CLASS_ORDER: MenuClass[] = ['star', 'plowhorse', 'puzzle', 'dog'];

/**
 * Menu engineering: every costed dish on the popularity × margin grid.
 * Popularity is the dish's share of units sold in the period against the
 * classic 70%-of-equal-share line; profitability is its unit margin
 * against the menu's average. Only dishes with a costed recipe and a
 * price appear — the rest need a recipe or a price first.
 */
export function MenuEngineeringScreen(): JSX.Element {
  const openShift = useOpenShift();
  const scope = useScope(openShift.data?.id ?? null);
  const report = useMenuEngineeringReport(scope.range);

  const byClass = (klass: MenuClass): MenuEngineeringLine[] => (report.data?.byItem ?? []).filter((l) => l.klass === klass);

  return (
    <div className="col">
      <div>
        <p className="page-kicker">Inventory</p>
        <h1 style={{ margin: 0 }}>Menu engineering</h1>
      </div>
      <p className="muted" style={{ marginTop: 0 }}>
        Each costed dish placed by how much it sells against how much it earns, for {scope.label.toLowerCase()}. Costs come from the{' '}
        <Link to="/config/recipes">recipe book</Link>; see per-dish detail on <Link to="/menu-costing">Menu margins</Link>.
      </p>

      {scope.element}
      <ErrorBanner error={report.error} />
      {report.isLoading && <Loading />}

      {report.data && report.data.byItem.length === 0 && (
        <div className="card">
          <p className="muted" style={{ margin: 0 }}>
            No dishes are costed yet. Add a recipe under the <Link to="/config/recipes">recipe book</Link> and set a price to see them here.
          </p>
        </div>
      )}

      {report.data && report.data.byItem.length > 0 && (
        <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', alignItems: 'start' }}>
          {CLASS_ORDER.map((klass) => {
            const lines = byClass(klass);
            const meta = CLASS_META[klass];
            return (
              <div key={klass} className="card col" style={{ borderTop: `3px solid ${meta.color}` }}>
                <div>
                  <h3 style={{ margin: 0, color: meta.color }}>
                    {meta.label} <span className="muted" style={{ fontWeight: 400 }}>({lines.length})</span>
                  </h3>
                  <p className="muted" style={{ margin: '4px 0 0', fontSize: '0.85rem' }}>{meta.hint}</p>
                </div>
                {lines.length === 0 ? (
                  <p className="muted" style={{ margin: 0 }}>None.</p>
                ) : (
                  <table>
                    <thead>
                      <tr>
                        <th>Dish</th>
                        <th className="num">Sold</th>
                        <th className="num">Margin / unit</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map((line) => (
                        <tr key={line.itemId}>
                          <td>{line.itemName}</td>
                          <td className="num">{line.qty}</td>
                          <td className="num">
                            <Money minor={line.unitMarginMinor} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
