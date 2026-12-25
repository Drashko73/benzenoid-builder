# Prediction viewer: design

Status: approved 2026-12-25.

## Why

A finished prediction is only a `.vtk` download today, so seeing it means opening ParaView.
The page should show it straight away, in the style of the ParaView arrow plots used so far.

## Goals

- Show the predicted current density as coloured arrows over the molecule when a prediction
  finishes.
- Keep the `.vtk` available for ParaView, and offer the picture as a PNG.

## Not included

- 3D rotation, streamlines, or a colour scale shared between molecules.
- Opening `.vtk` files from disk (they carry no atoms).
- Any change to the server, the model or the `.vtk` format.

## Approaches

| Approach                       | Trade-off                                                                |
| ------------------------------ | ------------------------------------------------------------------------ |
| **Flat SVG in the page**       | Sharp, no new dependency, reuses `MoleculeLayer` and PNG export; no tilt |
| 3D scene (vtk.js or three.js)  | Closest to ParaView; large dependency to rotate a flat layer             |
| Image rendered by the server   | Little page code; no zoom or hover, more server load                     |

**Picked: flat SVG** (user's choice, 2026-12-25). The field is one layer 1 bohr above the
molecule. In 14 saved predictions the out-of-plane part was at most about 4% of the strongest
arrow.

## What the user sees

- **Predict panel:** the button reads "Predict current density". On success the viewer opens and
  nothing downloads by itself. A "Show last prediction" button reopens the latest result until the
  page is reloaded. It is disabled while a prediction runs, because the open viewer would cover
  that prediction's outcome.
- **Viewer:** a large dialog titled with the molecule's name or formula. It has the plot, a colour
  bar, a scale bar in Å, an arrow-size slider, an "Atoms" checkbox, and Fit, Download .vtk,
  Download PNG and Close buttons. Escape closes it.
- **Moving around:** scroll or pinch to zoom, drag to pan. Hovering, or tapping on touch, shows
  the strength and position of the nearest grid point.

## Rules

- **Arrows:** one per grid point, centred on it and drawn above the atoms. Length and colour follow the in-plane
  strength. Points below 5% of the maximum are not drawn, but hover still reads them.
- **Colours:** dark blue, light blue, pale yellow, orange, dark red, from 0 to this prediction's
  maximum. The backdrop is dark slate in both themes, because the pale colours vanish on white.
- **Units:** the colour bar shows the file's numbers without a unit.
- **Snapshot:** the result keeps the molecule and file name it was requested with, so editing
  during or after a prediction cannot mix two molecules.
- **PNG:** shows the current view, including the colour bar and scale bar.
- **Shortcuts:** the editor's keyboard shortcuts pause while a dialog is open. Otherwise Ctrl+Z
  would change the molecule behind it.

## Errors

- A failed request behaves as today, and the previous result is kept.
- If the file cannot be read or has no non-zero arrows, the `.vtk` is downloaded with a message saying why, so
  a prediction that took minutes is not lost.
- A failed PNG export shows its message inside the viewer, since the toast is hidden behind it.

## Code

- `src/core/vtk.ts` (new, no DOM): reads the legacy ASCII structured grid into points and vectors.
  It rejects missing sections, wrong counts and non-finite numbers.
- `src/ui/preview/PredictionViewer.tsx` (new): the dialog. Arrows are grouped into one SVG path
  per colour step (about 32), so thousands of arrows stay a handful of elements. It has its own
  small zoom and pan code, because the editor's is tied to painting rings.
- `src/ui/sidebar/Predict.tsx`: keeps the last result and opens the viewer.
- `src/ui/App.tsx` and `HoneycombCanvas.tsx`: the shortcut pause.
- `src/styles.css`, `HelpDialog.tsx`, `README.md`, `CLAUDE.md`: styles and documentation.

No new dependencies.

## Checks

- Unit tests for the reader: a small valid file, then truncated, malformed and non-finite ones.
- UI tests: a prediction opens the viewer without downloading; both downloads and reopening work;
  an unreadable file is still downloaded; editing afterwards leaves the shown result unchanged.
- In the browser: a synthetic field with a known direction, to prove arrows are not mirrored or
  rotated; both themes; phone width; and the largest grid a 150-atom molecule can produce, for
  smooth zooming.
- Test data is synthetic. No real predictions are added to the repository.

## Left to the builder

Exact arrow shape, default arrow length, colour values and layout, tuned in the browser against
the reference picture.
