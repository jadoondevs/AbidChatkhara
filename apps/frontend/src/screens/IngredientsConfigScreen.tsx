import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useCreateIngredient, useDeleteIngredient, useIngredients, useRenameIngredient, useSetIngredientActive } from '../api/hooks.js';
import type { Ingredient } from '../api/types.js';
import { ErrorBanner, Loading } from '../components/ui.tsx';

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
        many grams of each a dish uses.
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
  const remove = useDeleteIngredient();
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState(ingredient.name);

  return (
    <div className="partner-row">
      <div className="row">
        {renaming ? (
          <input autoFocus value={draftName} onChange={(event) => setDraftName(event.target.value)} style={{ flex: 1 }} />
        ) : (
          <span style={{ flex: 1 }}>{ingredient.name}</span>
        )}
        {!ingredient.active && <span className="pill">Retired</span>}
      </div>

      <ErrorBanner error={rename.error ?? setActive.error ?? remove.error} />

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
