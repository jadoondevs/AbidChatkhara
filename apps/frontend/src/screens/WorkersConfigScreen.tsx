import { paisa, type Paisa } from '@pos/shared';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useCreateWorker, useDeleteWorker, useRenameWorker, useSetWorkerActive, useSetWorkerRate, useWorkers } from '../api/hooks.js';
import type { Worker } from '../api/types.js';
import { ErrorBanner, Loading, Money, MoneyInput } from '../components/ui.tsx';

/**
 * The workers the restaurant pays a daily wage — cooks, cleaners, helpers.
 * Separate on purpose from the login users (Settings → Users) and from the
 * People whose meals are tracked: a cook who never touches the till is
 * still paid, and is recorded here.
 *
 * Each worker carries a standing daily rate, which pre-fills the amount on
 * the Salaries form; the amount stays editable there for a half-day or an
 * advance. A worker nothing has been paid against can be deleted outright;
 * one with salary history is retired instead, so it leaves the picker but
 * stays attached to the payments that reference it.
 */
export function WorkersConfigScreen(): JSX.Element {
  const workers = useWorkers(true);
  const create = useCreateWorker();
  const [name, setName] = useState('');
  const [rateMinor, setRateMinor] = useState<Paisa>(paisa(0));

  const add = () => {
    if (!name.trim() || create.isPending) return;
    create.mutate(
      { name: name.trim(), dailyRateMinor: rateMinor },
      {
        onSuccess: () => {
          setName('');
          setRateMinor(paisa(0));
        },
      },
    );
  };

  return (
    <div className="col" style={{ maxWidth: 640 }}>
      <div>
        <p className="page-kicker">Staff</p>
        <h1 style={{ margin: 0 }}>Workers</h1>
      </div>
      <p className="muted" style={{ marginTop: 0 }}>
        The staff you pay a daily wage, used by <Link to="/expenses">Salaries</Link>. Not the same as the users who sign in to the till, or the
        people whose meals you track — a cook can be paid here without ever having a login. The daily rate pre-fills the salary form and can
        still be changed per payment.
      </p>
      <ErrorBanner error={create.error} />

      <div className="card col">
        <h3 style={{ margin: 0 }}>Workers</h3>
        {workers.isLoading && <Loading />}
        {workers.data?.length === 0 && <p className="muted">No workers yet. Add your first below.</p>}

        <div className="col">
          {workers.data?.map((worker) => (
            <WorkerRow key={worker.id} worker={worker} />
          ))}
        </div>

        <div>
          <label htmlFor="worker-name">Name</label>
          <input id="worker-name" placeholder="e.g. Bilal (cook)" value={name} onChange={(event) => setName(event.target.value)} />
        </div>
        <div style={{ maxWidth: 220 }}>
          <label htmlFor="worker-rate">Daily rate (Rs)</label>
          <MoneyInput id="worker-rate" valueMinor={rateMinor} onChange={setRateMinor} />
        </div>
        <button className="primary" disabled={!name.trim() || create.isPending} onClick={add}>
          Add worker
        </button>
      </div>
    </div>
  );
}

function WorkerRow({ worker }: { worker: Worker }): JSX.Element {
  const rename = useRenameWorker();
  const setRate = useSetWorkerRate();
  const setActive = useSetWorkerActive();
  const remove = useDeleteWorker();
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(worker.name);
  const [draftRate, setDraftRate] = useState<Paisa>(worker.dailyRateMinor);

  const startEdit = () => {
    setDraftName(worker.name);
    setDraftRate(worker.dailyRateMinor);
    setEditing(true);
  };

  const save = () => {
    if (!draftName.trim()) return;
    // Name and rate are separate server actions, so each change is audited
    // on its own; only send the one that actually changed.
    const tasks: Promise<unknown>[] = [];
    if (draftName.trim() !== worker.name) tasks.push(rename.mutateAsync({ id: worker.id, name: draftName.trim() }));
    if (draftRate !== worker.dailyRateMinor) tasks.push(setRate.mutateAsync({ id: worker.id, dailyRateMinor: draftRate }));
    void Promise.all(tasks).then(() => setEditing(false));
  };

  return (
    <div className="partner-row">
      <div className="row" style={{ alignItems: 'center' }}>
        {editing ? (
          <input autoFocus value={draftName} onChange={(event) => setDraftName(event.target.value)} style={{ flex: 1 }} />
        ) : (
          <span style={{ flex: 1 }}>{worker.name}</span>
        )}
        {!editing && (
          <span className="muted">
            <Money minor={worker.dailyRateMinor} />
            /day
          </span>
        )}
        {!worker.active && <span className="pill">Retired</span>}
      </div>

      {editing && (
        <div style={{ maxWidth: 220 }}>
          <label htmlFor={`worker-rate-${worker.id}`}>Daily rate (Rs)</label>
          <MoneyInput id={`worker-rate-${worker.id}`} valueMinor={draftRate} onChange={setDraftRate} />
        </div>
      )}

      <ErrorBanner error={rename.error ?? setRate.error ?? setActive.error ?? remove.error} />

      {editing ? (
        <div className="row">
          <button className="primary" disabled={!draftName.trim() || rename.isPending || setRate.isPending} onClick={save}>
            Save
          </button>
          <button className="ghost" onClick={() => setEditing(false)}>
            Cancel
          </button>
        </div>
      ) : (
        <div className="row partner-row-actions">
          <button className="ghost" onClick={startEdit}>
            Edit
          </button>
          {worker.active ? (
            <button className="ghost" disabled={remove.isPending} onClick={() => remove.mutate(worker.id)}>
              Remove
            </button>
          ) : (
            <button className="ghost" disabled={setActive.isPending} onClick={() => setActive.mutate({ id: worker.id, active: true })}>
              Bring back
            </button>
          )}
        </div>
      )}
    </div>
  );
}
