import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useCategories, useIngredients, useMenu, useRecipe, useRecipeCounts, useRemoveRecipeComponent, useSetRecipeComponent } from '../api/hooks.js';
import type { RecipeComponent } from '../api/types.js';
import { ErrorBanner, Loading } from '../components/ui.tsx';

/**
 * The recipe book (Inventory phase 1): for each dish, how many grams of each
 * ingredient it uses. No stock is moved yet — this just records the recipes.
 * Later phases will read them to take stock down when a bill is paid.
 *
 * Pick a dish, then add its ingredients with the grams each portion uses.
 */
export function RecipesScreen(): JSX.Element {
  const categories = useCategories();
  const [categoryId, setCategoryId] = useState<number | ''>('');
  const menu = useMenu(categoryId === '' ? undefined : categoryId);
  const counts = useRecipeCounts();
  const [itemId, setItemId] = useState<number | null>(null);

  const countByItem = useMemo(() => {
    const map = new Map<number, number>();
    for (const row of counts.data ?? []) map.set(row.itemId, row.componentCount);
    return map;
  }, [counts.data]);

  return (
    <div className="col" style={{ maxWidth: 820 }}>
      <div>
        <p className="page-kicker">Inventory</p>
        <h1 style={{ margin: 0 }}>Recipe book</h1>
      </div>
      <p className="muted" style={{ marginTop: 0 }}>
        How much of each ingredient a dish uses, in grams. Add ingredients first under <Link to="/config/ingredients">Ingredients</Link>. This is a
        record only — no stock is tracked yet.
      </p>

      <div className="card col">
        <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
          <div>
            <label htmlFor="recipe-category">Category</label>
            <select
              id="recipe-category"
              value={categoryId}
              onChange={(event) => {
                setCategoryId(event.target.value === '' ? '' : Number(event.target.value));
                setItemId(null);
              }}
            >
              <option value="">All categories</option>
              {categories.data?.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          </div>
          <div style={{ flex: 1, minWidth: 220 }}>
            <label htmlFor="recipe-item">Dish</label>
            <select id="recipe-item" value={itemId ?? ''} onChange={(event) => setItemId(event.target.value === '' ? null : Number(event.target.value))}>
              <option value="">Select a dish…</option>
              {menu.data?.map((item) => {
                const n = countByItem.get(item.id) ?? 0;
                return (
                  <option key={item.id} value={item.id}>
                    {item.name}
                    {n > 0 ? ` — ${n} ingredient${n === 1 ? '' : 's'}` : ''}
                  </option>
                );
              })}
            </select>
          </div>
        </div>
        {menu.isLoading && <Loading />}
      </div>

      {itemId !== null && <RecipeEditor itemId={itemId} />}
    </div>
  );
}

function RecipeEditor({ itemId }: { itemId: number }): JSX.Element {
  const recipe = useRecipe(itemId);
  const ingredients = useIngredients();
  const setComponent = useSetRecipeComponent();
  const removeComponent = useRemoveRecipeComponent();

  const [newIngredientId, setNewIngredientId] = useState<number | ''>('');
  const [newGrams, setNewGrams] = useState('');

  // Ingredients not already in this recipe, for the add picker.
  const inRecipe = new Set((recipe.data ?? []).map((c) => c.ingredientId));
  const available = (ingredients.data ?? []).filter((i) => !inRecipe.has(i.id));

  const gramsValid = /^\d+$/.test(newGrams) && Number(newGrams) > 0;
  const canAdd = newIngredientId !== '' && gramsValid && !setComponent.isPending;

  const add = () => {
    if (!canAdd) return;
    setComponent.mutate(
      { itemId, ingredientId: Number(newIngredientId), grams: Number(newGrams) },
      {
        onSuccess: () => {
          setNewIngredientId('');
          setNewGrams('');
        },
      },
    );
  };

  return (
    <div className="card col">
      <h3 style={{ margin: 0 }}>Ingredients in this dish</h3>
      {recipe.isLoading && <Loading />}
      <ErrorBanner error={recipe.error ?? setComponent.error ?? removeComponent.error} />

      {recipe.data && recipe.data.length === 0 && <p className="muted">No ingredients yet. Add the first below.</p>}

      {recipe.data && recipe.data.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Ingredient</th>
              <th className="num">Grams</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {recipe.data.map((component) => (
              <RecipeRow key={component.ingredientId} itemId={itemId} component={component} />
            ))}
          </tbody>
        </table>
      )}

      {available.length > 0 ? (
        <div className="row" style={{ gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 180 }}>
            <label htmlFor="recipe-new-ingredient">Add ingredient</label>
            <select id="recipe-new-ingredient" value={newIngredientId} onChange={(event) => setNewIngredientId(event.target.value === '' ? '' : Number(event.target.value))}>
              <option value="">Select…</option>
              {available.map((ingredient) => (
                <option key={ingredient.id} value={ingredient.id}>
                  {ingredient.name}
                </option>
              ))}
            </select>
          </div>
          <div style={{ width: 120 }}>
            <label htmlFor="recipe-new-grams">Grams</label>
            <input id="recipe-new-grams" inputMode="numeric" value={newGrams} onChange={(event) => setNewGrams(event.target.value.replace(/[^\d]/g, ''))} />
          </div>
          <button className="primary" disabled={!canAdd} onClick={add}>
            Add
          </button>
        </div>
      ) : (
        ingredients.data &&
        ingredients.data.length > 0 && <p className="muted">Every ingredient is already in this recipe.</p>
      )}
      {ingredients.data?.length === 0 && (
        <p className="muted">
          No ingredients to add. Create some under <Link to="/config/ingredients">Ingredients</Link> first.
        </p>
      )}
    </div>
  );
}

function RecipeRow({ itemId, component }: { itemId: number; component: RecipeComponent }): JSX.Element {
  const setComponent = useSetRecipeComponent();
  const removeComponent = useRemoveRecipeComponent();
  const [editing, setEditing] = useState(false);
  const [grams, setGrams] = useState(String(component.grams));

  const gramsValid = /^\d+$/.test(grams) && Number(grams) > 0;

  return (
    <tr>
      <td>
        {component.ingredientName}
        {!component.ingredientActive && <span className="pill" style={{ marginLeft: 8 }}>Retired</span>}
      </td>
      <td className="num">
        {editing ? (
          <input
            autoFocus
            inputMode="numeric"
            value={grams}
            onChange={(event) => setGrams(event.target.value.replace(/[^\d]/g, ''))}
            style={{ width: 90, textAlign: 'right' }}
          />
        ) : (
          `${component.grams} g`
        )}
      </td>
      <td>
        {editing ? (
          <div className="row">
            <button
              className="ghost"
              disabled={!gramsValid || setComponent.isPending}
              onClick={() =>
                setComponent.mutate({ itemId, ingredientId: component.ingredientId, grams: Number(grams) }, { onSuccess: () => setEditing(false) })
              }
            >
              Save
            </button>
            <button
              className="ghost"
              onClick={() => {
                setGrams(String(component.grams));
                setEditing(false);
              }}
            >
              Cancel
            </button>
          </div>
        ) : (
          <div className="row partner-row-actions">
            <button className="ghost" onClick={() => setEditing(true)}>
              Edit
            </button>
            <button className="ghost" disabled={removeComponent.isPending} onClick={() => removeComponent.mutate({ itemId, ingredientId: component.ingredientId })}>
              Remove
            </button>
          </div>
        )}
      </td>
    </tr>
  );
}
