import { useState } from 'react';
import { PREDICT_MAX_ATOMS, TRAINED_MAX_ATOMS, parseVtk, toXyz } from '../../core';
import { downloadText } from '../download';
import { PredictionViewer, type Prediction } from '../preview/PredictionViewer';
import { fileStem, type Builder } from '../state/useBuilder';

interface Props {
  builder: Builder;
  /** Base URL of the prediction service (VITE_PREDICT_URL). */
  endpoint: string;
  notify: (message: string) => void;
}

/**
 * A 150-atom molecule takes ~90 s on a modest 4-core server, and longer for stretched shapes
 * (bigger grid); anything past this is a dead server.
 */
const TIMEOUT_MS = 300_000;

/**
 * Sends the molecule's .xyz to the prediction service and shows the predicted
 * current density. The result keeps the molecule it was made for, so later
 * edits cannot put the arrows over a different one.
 */
export function Predict({ builder, endpoint, notify }: Props) {
  const { molecule, validation, canExport, state } = builder;
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<Prediction | null>(null);
  const [open, setOpen] = useState(false);
  const stem = fileStem(state.name, molecule.formula);
  const nAtoms = molecule.atoms.length;
  const blockedReason = !canExport
    ? (validation.errors[0]?.title ?? 'The selection is not a valid molecule.')
    : nAtoms > PREDICT_MAX_ATOMS
      ? `${nAtoms} atoms — the model handles at most ${PREDICT_MAX_ATOMS}`
      : null;

  const show = (vtk: string) => {
    try {
      const title = state.name.trim() || molecule.formula;
      setLast({ molecule, title, stem, vtk, field: parseVtk(vtk) });
      setOpen(true);
    } catch (err) {
      // It may have taken minutes: hand over the file rather than lose it.
      downloadText(vtk, `${stem}.vtk`);
      notify(`Could not draw it: ${(err as Error).message}. Downloaded ${stem}.vtk instead`);
    }
  };

  const predict = async () => {
    setBusy(true);
    try {
      const res = await fetch(`${endpoint.replace(/\/+$/, '')}/predict`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        // Atomic-number rows, the format the model was trained on.
        body: toXyz(molecule),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) {
        const detail = await res
          .json()
          .then((b: { detail?: unknown }) => b.detail)
          .catch(() => null);
        throw new Error(typeof detail === 'string' ? detail : `server answered ${res.status}`);
      }
      show(await res.text());
    } catch (err) {
      const e = err as Error;
      const reason =
        e.name === 'TimeoutError'
          ? 'the prediction service did not answer in time'
          : e.name === 'TypeError'
            ? 'the prediction service is unreachable'
            : e.message;
      notify(`Prediction failed: ${reason}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel predict" aria-label="Predict">
      <div className="button-row wrap">
        <button
          type="button"
          className="btn primary"
          onClick={predict}
          disabled={blockedReason !== null || busy}
          title={blockedReason ?? 'Predict the current density and show it here'}
        >
          {busy ? 'Predicting…' : 'Predict current density'}
        </button>
        {last && (
          <button
            type="button"
            className="btn"
            onClick={() => setOpen(true)}
            // The open viewer would cover the outcome of the running prediction.
            disabled={busy}
            title={`Current density of ${last.title}`}
          >
            Show last prediction
          </button>
        )}
      </div>
      {canExport && nAtoms > PREDICT_MAX_ATOMS && (
        <p className="hint blocked">
          Prediction unavailable: {nAtoms} atoms, the model handles at most {PREDICT_MAX_ATOMS}. The
          .xyz export is unaffected.
        </p>
      )}
      {canExport && nAtoms > TRAINED_MAX_ATOMS && nAtoms <= PREDICT_MAX_ATOMS && (
        <p className="hint">
          Larger than any training molecule ({TRAINED_MAX_ATOMS} atoms): the prediction is an
          extrapolation.
        </p>
      )}
      <p className="hint">
        The model predicts the induced current density on a plane 1 bohr above the molecule. The
        result opens here as arrows, and can be saved as a .vtk file for ParaView or VisIt.
      </p>
      {last && <PredictionViewer prediction={last} open={open} onClose={() => setOpen(false)} />}
    </section>
  );
}
