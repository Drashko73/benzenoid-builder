# Prediction Viewer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show a finished current-density prediction in the page as coloured arrows over the molecule, with `.vtk` and PNG downloads.

**Architecture:** A DOM-free reader in `src/core` turns the `.vtk` text into a vector field. Pure functions turn the field into one SVG path per colour step. A dialog draws those paths over the existing `MoleculeLayer`, and the Predict panel keeps the last result and opens the dialog.

**Tech Stack:** React 19, TypeScript, SVG, Vitest with jsdom. Nothing new to install in the app.

**Spec:** `docs/superpowers/specs/2026-12-25-prediction-viewer-design.md`

## Global Constraints

- No new dependencies. No change to `server/`, the model or the `.vtk` format.
- `src/core` stays free of DOM and React imports.
- UI, README, comments and tests must not name other projects or datasets. Test data is synthetic.
- Arrows below 5% of the maximum are not drawn; hover still reads them.
- 32 colour steps, dark blue, light blue, pale yellow, orange, dark red, from 0 to this prediction's maximum. Dark slate backdrop in both themes. No unit on the colour bar.
- Prettier (single quotes, width 100). Comments explain why.
- Before each commit run these three at the same time: `npm run typecheck`, `npm run lint`, `npm test`. All must pass. Commit messages end with the session's attribution line.

## Review Focus

1. A web page returned with status 200 instead of a `.vtk` (wrong service URL): a clear message, never an empty viewer. Test in Task 2.
2. A `.vtk` with Windows line endings: reads normally. Test in Task 2.
3. A second prediction fails: the first result can still be reopened. Test in Task 5.
4. The molecule is edited while the prediction runs: the viewer shows the molecule that was sent. Test in Task 5.
5. Largest grid (273 × 273 points for a long 150-atom molecule): at most 32 paths, smooth panning. Test in Task 3, browser check in Task 6.

---

### Task 1: Branch and commit the existing work

**Files:** no edits. Commits only.

- [ ] **Step 1:** Run `git switch -c prediction-viewer`. The uncommitted work comes along.
- [ ] **Step 2:** Run typecheck, lint and tests. Expected: all pass before anything changes.
- [ ] **Step 3:** Stage by name: `.github/workflows/ci.yml .github/workflows/pages.yml .gitignore CLAUDE.md README.md src/core/validate.ts src/ui/App.tsx tests/ui.smoke.test.tsx .dockerignore .env.example deploy server src/ui/sidebar/Predict.tsx`. Run `git diff --cached --name-only`. Expected: no `model.onnx`, no `deploy/out`, no `.env.local`.
- [ ] **Step 4:** Commit as `Add optional current-density prediction`.
- [ ] **Step 5:** Commit `docs/superpowers` as `Add the prediction viewer design and plan`.

### Task 2: Read the `.vtk`

**Files:** Create `src/core/vtk.ts`, `tests/vtk.test.ts`. Modify `src/core/index.ts` (export it).

**Interfaces, produces:**

```ts
/** Parallel arrays, one entry per grid point. Positions in Å, in the export frame. */
export interface VectorField {
  x: Float64Array;
  y: Float64Array;
  vx: Float64Array;
  vy: Float64Array;
  /** Largest in-plane strength, always > 0. */
  max: number;
}
/** Throws Error with a readable message when the text is not a usable prediction. */
export function parseVtk(text: string): VectorField;
```

- [ ] **Step 1: Write the failing tests.** Use a 1 × 2 grid in the server's exact layout (`to_vtk` in `server/inference.py`): points `(-1, 0.25, 0.529)` and `(2, 0, 0.529)`, vectors `(3, 4, 0)` and `(0, -1, 9)`.
  - `reads points and vectors`: `x` is `[-1, 2]`, `y` is `[0.25, 0]`, `vx` is `[3, 0]`, `vy` is `[4, -1]`, `max` is `5` (so z is ignored).
  - `accepts Windows line endings`: the same text with `\r\n` gives an equal result.
  - `rejects unusable text`, one case each: `''`; `'<!doctype html><html></html>'`; the last vector row removed; one extra vector row; one number replaced by `abc`, and by `nan`; `DIMENSIONS 3 2 1`; `POINT_DATA 3`; every vector zero. Each `toThrow(Error)`.
- [ ] **Step 2:** Run `npx vitest run tests/vtk.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** Find the `DIMENSIONS`, `POINTS`, `POINT_DATA` and `VECTORS` header lines. The numbers between sections must be finite and exactly `3n`; `n` must equal the product of the dimensions and the `POINT_DATA` count.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit as `Read predicted vector fields from .vtk text`.

### Task 3: Turn the field into arrows

**Files:** Create `src/ui/preview/arrows.ts`, `tests/arrows.test.ts`.

**Interfaces**, consumes `VectorField`; produces:

```ts
export const COLOR_STEPS = 32;
export const MIN_FRACTION = 0.05;
/** COLOR_STEPS hex colours, weakest first. */
export const ARROW_COLORS: readonly string[];
/** One SVG path per colour step ('' when unused), y up. The strongest arrow is `length` Å long. */
export function arrowPaths(field: VectorField, length: number): string[];
/** Index of the closest grid point, or null when none is within `maxDistance` Å. */
export function nearestPoint(
  field: VectorField,
  x: number,
  y: number,
  maxDistance: number,
): number | null;
```

- [ ] **Step 1: Write the failing tests.**
  - `points the arrow along the vector`: point `(1, 2)`, vector `(0, 5)`, length `1`. The last path starts at `1 2` and its shaft ends at `1 3`. This is the guard against mirrored or rotated arrows.
  - `scales length and colour with strength`: vectors `(4, 0)` and `(2, 0)`, length `1`. The shafts are `1` and `0.5` Å long, in steps `31` and `16`.
  - `skips weak arrows`: strengths `1`, `0.05` and `0.049` draw two arrows.
  - `keeps a large grid to 32 paths`: a 273 × 273 field with varying strength gives an array of length `32`.
  - `finds the nearest point`: returns the closest index, and `null` beyond `maxDistance`.
  - `ARROW_COLORS` has `32` distinct entries.
- [ ] **Step 2:** Run `npx vitest run tests/arrows.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** Each arrow starts at its grid point: a shaft, then an open two-stroke head sized relative to the arrow. Step is `min(31, floor(32 * strength / max))`. Colours are interpolated between the five named ones. `nearestPoint` is a plain scan.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit as `Turn vector fields into coloured arrow paths`.

### Task 4: The viewer dialog

**Files:** Create `src/ui/preview/PredictionViewer.tsx`, `tests/prediction-viewer.test.tsx`. Modify `src/styles.css`, `src/ui/App.tsx` (`onKey`), `src/ui/canvas/HoneycombCanvas.tsx` (Space handler).

**Interfaces**, consumes Tasks 2 and 3, `MoleculeLayer`, and `downloadText`, `downloadBlob`, `svgToStandalone`, `svgToPngBlob` from `src/ui/download.ts`; produces:

```ts
export interface Prediction {
  molecule: Molecule; // as sent, export frame
  title: string; // the user's name for it, else the formula
  stem: string; // file name without extension
  vtk: string;
  field: VectorField;
}
export function PredictionViewer(props: {
  prediction: Prediction;
  open: boolean;
  onClose: () => void;
}): React.JSX.Element;
```

- [ ] **Step 1: Write the failing tests** with a benzene `Prediction` built by `buildMolecule([[0, 0]], ...)` and a small synthetic field.
  - `shows the plot`: a dialog named `Current density · C6H6`, an image named `Predicted current density of C6H6`, and the maximum on the colour bar.
  - `hides the atoms`: unticking `Atoms` removes `.molecule` and keeps the arrows.
  - `resizes the arrows`: changing the `Arrow size` slider changes the path data.
  - `downloads the .vtk`: the button calls `downloadText` with the exact text and `C6H6.vtk` (mock `src/ui/download`).
  - `reports a failed PNG inside the dialog`: `svgToPngBlob` rejects with `boom`; the dialog shows `PNG export failed: boom`.
  - `closes`: the Close button calls `onClose`.
  - `pauses editor shortcuts` (render `App` with one ring): with the help dialog open, Ctrl+Z on `window` leaves the molecule; after closing it, Ctrl+Z removes the ring.
- [ ] **Step 2:** Run `npx vitest run tests/prediction-viewer.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Build the dialog**, following `HelpDialog` for opening and closing.
  - The SVG is measured with `ResizeObserver` and uses the editor's camera model (`cx`, `cy`, `scale`, y up). Atoms are below the arrows. The colour bar (32 rectangles) and Å scale bar stay fixed on screen and are part of the SVG, so the PNG has them.
  - Fit frames the molecule plus 2 Å, and runs when a prediction opens. Wheel zooms at the cursor, drag pans, two fingers pinch; after a pinch the remaining finger must not make the view jump.
  - Hover or tap within 0.3 Å of a grid point shows its strength, x and y below the plot.
  - Memoise the arrow paths on field and size, so panning only changes the group transform.
  - PNG is at least 1600 px wide, with the slate backdrop, saved as `<stem>.png`.
- [ ] **Step 4: Style it.** Dialog nearly full window, and full width on phones; long titles end in an ellipsis. Inside the plot, override `--bond`, `--bond-h` and `--atom-outline` with values readable on slate, so both themes look the same.
- [ ] **Step 5: Pause shortcuts.** In both `keydown` handlers, return early while `document.querySelector('dialog[open]')` finds something.
- [ ] **Step 6:** Run the same command. Expected: PASS.
- [ ] **Step 7:** Commit as `Add the prediction viewer`.

### Task 5: Connect the Predict panel, and document it

**Files:** Modify `src/ui/sidebar/Predict.tsx`, `tests/ui.smoke.test.tsx`, `src/ui/HelpDialog.tsx`, `README.md`, `CLAUDE.md`.

**Interfaces:** consumes `parseVtk`, `Prediction`, `PredictionViewer`.

- [ ] **Step 1: Write the failing tests** in the existing `Predict` block.
  - `opens the viewer without downloading`: a valid response opens the dialog; no `a[download]` click happens; the request is still the default `.xyz` to `/predict`.
  - `reopens the last prediction`: after Close, `Show last prediction` opens it again. The button is absent before the first result.
  - `shows the molecule that was sent`: add a ring before the response arrives; the dialog title is still `C6H6`.
  - `keeps the last result when a new prediction fails`: a second response with status 422 shows the error, and `Show last prediction` still works.
  - Change `posts the .xyz and downloads the returned .vtk` to the unreadable case: its header-only response is still downloaded as `C6H6.vtk`, with the message `Could not draw the prediction, so C6H6.vtk was downloaded instead`.
- [ ] **Step 2:** Run `npx vitest run tests/ui.smoke.test.tsx`. Expected: the new and changed tests FAIL.
- [ ] **Step 3: Implement.** Keep `last: Prediction | null` and `open: boolean` in the panel. Capture molecule, title and stem when the button is clicked. Button label: `Predict current density`. The hint says the result opens here and can be saved for ParaView or VisIt.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Document it.** Help dialog: a short "Predicted current density" section, shown only when the service is configured. README: the feature bullet and the prediction section. CLAUDE.md: the three new files in Layout, and the rule that a result keeps its own molecule.
- [ ] **Step 6:** Commit as `Show predictions in the page`.

### Task 6: Check it in the browser

**Files:** fixes only, in the files above. Helper scripts and the Python environment live in the session scratchpad.

- [ ] **Step 1: Stand-in service.** A small script on port 8000 answers `/predict` with a synthetic counter-clockwise vortex on an 81 × 81 or 273 × 273 grid, in the server's layout, allowing `http://localhost:5173`. Create `.env.local` with `VITE_PREDICT_URL=http://localhost:8000` (the file does not exist today) and start the `dev` preview.
- [ ] **Step 2: Look and check.** Arrows run counter-clockwise and match the hover position; light and dark themes; phone width with no sideways scrolling; wheel, drag and pinch; Escape; the PNG matches the view.
- [ ] **Step 3: Largest grid.** Use a 24-ring acene (150 atoms) and the 273 × 273 answer. Measure frame times while panning. Expected: median under 20 ms. If not, reduce what is drawn and re-measure.
- [ ] **Step 4: Real model.** Install `server/requirements.txt` into a virtual environment in the scratchpad, run the service with `server/model/model.onnx`, and predict C42H18, the molecule in the reference picture. Compare the pattern with that picture and tune colours and arrow length.
- [ ] **Step 5: Clean up.** Stop both services and remove `.env.local`.
- [ ] **Step 6:** Run typecheck, lint, tests and `npm run build`. Commit any tuning as `Tune the prediction viewer`. Nothing is pushed.
