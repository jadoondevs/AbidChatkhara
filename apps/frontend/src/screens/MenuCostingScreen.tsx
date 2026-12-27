import { Link } from 'react-router-dom';
import { useRecipeCosting } from '../api/hooks.js';
import type { RecipeCostLine } from '../api/types.js';
import { ErrorBanner, Loading, Money } from '../components/ui.tsx';

/**
 * Menu margins: what each dish costs to make — its recipe priced at the
 * weighted-average cost of the ingredients bought — against its selling
 * price. Thinnest margin first, so the dishes to reprice sit at the top.
 *
 * Cost is a floor, not the whole story: a dish whose recipe has an
 * ingredient with no purchase on record is marked, because its real cost
 * is higher than shown.
 */
export function MenuCostingScreen(): JSX.Element {
  const report = useRecipeCosting();

  return (
    <div className="col">
      <div>
        <p className="page-kicker">Inventory</p>
        <h1 style={{ margin: 0 }}>Menu margins</h1>
      </div>
      <p className="muted" style={{ marginTop: 0 }}>
        What each dish costs to make versus what it sells for. Costs come from the <Link to="/config/recipes">recipe book</Link> priced at the
        average cost of ingredients you've <Link to="/expenses">bought</Link>. Thinnest margin first.
      </p>

      <ErrorBanner error={report.error} />
      {report.isLoading && <Loading />}

      {report.data && report.data.byItem.length === 0 && (
        <div className="card">
          <p className="muted" style={{ margin: 0 }}>
            No dishes have a recipe yet. Add components under the <Link to="/config/recipes">recipe book</Link> to see margins here.
          </p>
        </div>
      )}

      {report.data && report.data.byItem.length > 0 && (
        <div className="card">
          <table>
            <thead>
              <tr>
                <th>Dish</th>
                <th className="num">Cost to make</th>
                <th className="num">Price</th>
                <th className="num">Margin</th>
                <th className="num">Margin %</th>
              </tr>
            </thead>
            <tbody>
              {report.data.byItem.map((line) => (
                <MarginRow key={line.itemId} line={line} />
              ))}
            </tbody>
          </table>
          <p className="muted" style={{ marginTop: 12, marginBottom: 0, fontSize: '0.85rem' }}>
            <span className="pill warn">partial</span> means a recipe ingredient has no purchase cost yet, so the dish costs more than shown.
          </p>
        </div>
      )}
    </div>
  );
}

function MarginRow({ line }: { line: RecipeCostLine }): JSX.Element {
  // Below a tenth of the price the dish is barely profitable; a negative
  // margin means it sells at a loss.
  const thin = line.marginPct !== null && line.marginPct < 10;
  const loss = line.marginPct !== null && line.marginPct < 0;
  const pctColor = loss ? 'var(--danger)' : thin ? 'var(--warn, #b45309)' : undefined;

  return (
    <tr>
      <td>
        {line.itemName}
        {!line.hasAllCosts && (
          <span className="pill warn" style={{ marginLeft: 8 }} title="A recipe ingredient has no purchase cost on record.">
            partial
          </span>
        )}
      </td>
      <td className="num">
        <Money minor={line.costMinor} />
      </td>
      <td className="num">{line.priceMinor === null ? <span className="muted">—</span> : <Money minor={line.priceMinor} />}</td>
      <td className="num">{line.marginMinor === null ? <span className="muted">—</span> : <Money minor={line.marginMinor} />}</td>
      <td className="num" style={pctColor ? { color: pctColor, fontWeight: 600 } : undefined}>
        {line.marginPct === null ? <span className="muted">—</span> : `${line.marginPct.toFixed(1)}%`}
      </td>
    </tr>
  );
}
