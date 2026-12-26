import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useCreateUtilityType, useDeleteUtilityType, useRenameUtilityType, useSetUtilityTypeActive, useUtilityTypes } from '../api/hooks.js';
import type { UtilityType } from '../api/types.js';
import { ErrorBanner, Loading } from '../components/ui.tsx';

/**
 * The owner's own list of utility kinds (Electricity, Gas, Water, Rent,
 * Internet, …), used by the monthly utility-bill ledger. Its own list, like
 * purchase categories — add whatever overheads you pay.
 *
 * A type nothing has been recorded against can be deleted outright; one
 * already used by a bill is retired instead, so it leaves the picker but
 * stays attached to the history that references it.
 */
export function UtilityTypeConfigScreen(): JSX.Element {
  const types = useUtilityTypes(true);
  const create = useCreateUtilityType();
  const [name, setName] = useState('');

  return (
    <div className="col" style={{ maxWidth: 640 }}>
      <div>
        <p className="page-kicker">Overheads</p>
        <h1 style={{ margin: 0 }}>Bill types</h1>
      </div>
      <p className="muted" style={{ marginTop: 0 }}>
        The kinds of utility bill you record under <Link to="/expenses?tab=utilities">Utility bills</Link> — Electricity, Gas, Water, Rent,
        Internet, and whatever else you pay monthly. Your own list.
      </p>
      <ErrorBanner error={create.error} />

      <div className="card col">
        <h3 style={{ margin: 0 }}>Bill types</h3>
        {types.isLoading && <Loading />}
        {types.data?.length === 0 && <p className="muted">No bill types yet. Add your first below.</p>}

        <div className="col">
          {types.data?.map((type) => (
            <UtilityTypeRow key={type.id} type={type} />
          ))}
        </div>

        <input placeholder="New bill type (e.g. Electricity)" value={name} onChange={(event) => setName(event.target.value)} />
        <button className="primary" disabled={!name.trim() || create.isPending} onClick={() => create.mutate({ name: name.trim() }, { onSuccess: () => setName('') })}>
          Add bill type
        </button>
      </div>
    </div>
  );
}

function UtilityTypeRow({ type }: { type: UtilityType }): JSX.Element {
  const rename = useRenameUtilityType();
  const setActive = useSetUtilityTypeActive();
  const remove = useDeleteUtilityType();
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState(type.name);

  return (
    <div className="partner-row">
      <div className="row">
        {renaming ? (
          <input autoFocus value={draftName} onChange={(event) => setDraftName(event.target.value)} style={{ flex: 1 }} />
        ) : (
          <span style={{ flex: 1 }}>{type.name}</span>
        )}
        {!type.active && <span className="pill">Retired</span>}
      </div>

      <ErrorBanner error={rename.error ?? setActive.error ?? remove.error} />

      {renaming ? (
        <div className="row">
          <button
            className="primary"
            disabled={!draftName.trim() || rename.isPending}
            onClick={() => rename.mutate({ id: type.id, name: draftName.trim() }, { onSuccess: () => setRenaming(false) })}
          >
            Save name
          </button>
          <button
            className="ghost"
            onClick={() => {
              setDraftName(type.name);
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
              setDraftName(type.name);
              setRenaming(true);
            }}
          >
            Rename
          </button>
          {type.active ? (
            <button className="ghost" disabled={remove.isPending} onClick={() => remove.mutate(type.id)}>
              Remove
            </button>
          ) : (
            <button className="ghost" disabled={setActive.isPending} onClick={() => setActive.mutate({ id: type.id, active: true })}>
              Bring back
            </button>
          )}
        </div>
      )}
    </div>
  );
}
