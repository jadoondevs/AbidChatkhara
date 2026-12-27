import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useCreateIngredient, useDeleteIngredient, useIngredients, useRenameIngredient, useSetIngredientActive, useSetIngredientPar } from '../api/hooks.js';
import type { Ingredient } from '../api/types.js';
import { ErrorBanner, Loading } from '../components/ui.tsx';
import { formatGrams } from '../components/grams.ts';

/** Grams from a quantity string + unit, or null when not a valid amount.
 * An empty string is treated as 0 (alert off). */
function parsePar(qty: string, unit: 'kg' | 'g'): number | null {
  if (qty.trim() === '') return 0;
  if (!/^\d*\.?\d+$/.test(qty)) return null;
  const n = Number(qty);
  if (n < 0) return null;
  return unit === 'kg' ? Math.round(n * 1000) : Math.round(n);
}

/**
 * The ingredients the restaurant buys and consumes — granular, as the
 * kitchen buys them (biryani chicken, bbq leg/chest, bbq boneless, tawa
 * leg/chest, rice, oil …). They are tracked in grams and used by the recipe
 * book, which says how much of each a dish uses.
 *
 * An ingredient nothing references can be deleted outright; one already used
 * in a recipe is retired instead, so it leaves the picker but stays attached
 * to the recipes that reference it.
 */
export function IngredientsConfigScreen(): JSX.Element {
  const ingredients = useIngredients(true);
  const create = useCreateIngredient();
  const [name, setName] = useState('');

  return (
    <div className="col" style={{ maxWidth: 640 }}>
      <div>
        <p className="page-kicker">Inventory</p>
        <h1 style={{ margin: 0 }}>Ingredients</h1>
      </div>
      <p className="muted" style={{ marginTop: 0 }}>
        What the kitchen buys and cooks with, tracked in grams. These feed the <Link to="/config/recipes">recipe book</Link>, where you say how
        many grams of each a dish uses. Set a <strong>reorder level</strong> to be warned on the <Link to="/inventory">Stock</Link> page when one runs low.
      </p>
      <ErrorBanner error={create.error} />

      <div className="card col">
        <h3 style={{ margin: 0 }}>Ingredients</h3>
        {ingredients.isLoading && <Loading />}
        {ingredients.data?.length === 0 && <p className="muted">No ingredients yet. Add your first below.</p>}

        <div className="col">
          {ingredients.data?.map((ingredient) => (
            <IngredientRow key={ingredient.id} ingredient={ingredient} />
          ))}
        </div>

        <input placeholder="New ingredient (e.g. Biryani chicken)" value={name} onChange={(event) => setName(event.target.value)} />
        <button className="primary" disabled={!name.trim() || create.isPending} onClick={() => create.mutate({ name: name.trim() }, { onSuccess: () => setName('') })}>
          Add ingredient
        </button>
      </div>
    </div>
  );
}

function IngredientRow({ ingredient }: { ingredient: Ingredient }): JSX.Element {
  const rename = useRenameIngredient();
  const setActive = useSetIngredientActive();
  const setPar = useSetIngredientPar();
  const remove = useDeleteIngredient();
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState(ingredient.name);

  // Reorder level, editable in kg (its natural unit for most ingredients).
  const [parQty, setParQty] = useState(ingredient.parGrams > 0 ? String(ingredient.parGrams / 1000) : '');
  const parGrams = parsePar(parQty, 'kg');
  const parChanged = parGrams !== null && parGrams !== ingredient.parGrams;

  return (
    <div className="partner-row">
      <div className="row">
        {renaming ? (
          <input autoFocus value={draftName} onChange={(event) => setDraftName(event.target.value)} style={{ flex: 1 }} />
        ) : (
          <span style={{ flex: 1 }}>
            {ingredient.name}
            {ingredient.parGrams > 0 && <span className="muted" style={{ marginLeft: 8, fontSize: '0.85rem' }}>reorder at {formatGrams(ingredient.parGrams)}</span>}
          </span>
        )}
        {!ingredient.active && <span className="pill">Retired</span>}
      </div>

      <ErrorBanner error={rename.error ?? setActive.error ?? setPar.error ?? remove.error} />

      {/* Reorder level (par) in kg; blank or 0 turns the alert off. */}
      <div className="row" style={{ alignItems: 'flex-end', gap: 6 }}>
        <div style={{ width: 160 }}>
          <label htmlFor={`par-${ingredient.id}`} style={{ fontSize: '0.85rem' }}>Reorder level (kg)</label>
          <input
            id={`par-${ingredient.id}`}
            inputMode="decimal"
            placeholder="off"
            value={parQty}
            onChange={(event) => setParQty(event.target.value.replace(/[^\d.]/g, ''))}
          />
        </div>
        <button
          className="ghost"
          disabled={!parChanged || setPar.isPending}
          onClick={() => parGrams !== null && setPar.mutate({ id: ingredient.id, parGrams })}
        >
          Save level
        </button>
      </div>

      {renaming ? (
        <div className="row">
          <button
            className="primary"
            disabled={!draftName.trim() || rename.isPending}
            onClick={() => rename.mutate({ id: ingredient.id, name: draftName.trim() }, { onSuccess: () => setRenaming(false) })}
          >
            Save name
          </button>
          <button
            className="ghost"
            onClick={() => {
              setDraftName(ingredient.name);
              setRenaming(false);
            }}
          >
            Cancel
          </button>
        </div>
      ) : (
        <div className="row partner-row-actions">
          <button
            className="ghost"
            onClick={() => {
              setDraftName(ingredient.name);
              setRenaming(true);
            }}
          >
            Rename
          </button>
          {ingredient.active ? (
            <button className="ghost" disabled={remove.isPending} onClick={() => remove.mutate(ingredient.id)}>
              Remove
            </button>
          ) : (
            <button className="ghost" disabled={setActive.isPending} onClick={() => setActive.mutate({ id: ingredient.id, active: true })}>
              Bring back
            </button>
          )}
        </div>
      )}
    </div>
  );
}
