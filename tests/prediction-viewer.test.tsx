import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildMolecule, parseVtk } from '../src/core';
import { App } from '../src/ui/App';
import * as download from '../src/ui/download';
import { PredictionViewer, type Prediction } from '../src/ui/preview/PredictionViewer';

// jsdom has neither file downloads nor image decoding.
vi.mock('../src/ui/download', { spy: true });

const VTK = `# vtk DataFile Version 3.0
Predicted current density vector field
ASCII

DATASET STRUCTURED_GRID
DIMENSIONS 1 2 1
POINTS 2 float
    -1.000000  0.250000  0.529177
     1.000000  0.250000  0.529177

POINT_DATA 2
VECTORS point_vectors float
     0.000000  0.098000  0.000000
     0.000000 -0.049000  0.000000
`;

const prediction: Prediction = {
  molecule: buildMolecule([[0, 0]]),
  title: 'C6H6',
  stem: 'C6H6',
  vtk: VTK,
  field: parseVtk(VTK),
};

function show(onClose = () => {}) {
  render(<PredictionViewer prediction={prediction} open onClose={onClose} />);
  return screen.getByRole('dialog', { name: 'Current density · C6H6' });
}

const arrowData = () =>
  [...document.querySelectorAll('.arrows path')].map((p) => p.getAttribute('d')).join('|');

describe('PredictionViewer', () => {
  beforeEach(() => {
    vi.mocked(download.downloadText).mockImplementation(() => {});
    vi.mocked(download.downloadBlob).mockImplementation(() => {});
  });
  afterEach(() => {
    cleanup();
    vi.resetAllMocks();
  });

  it('shows the plot with the maximum on the colour bar', () => {
    const dialog = show();
    const plot = within(dialog).getByRole('img', { name: 'Predicted current density of C6H6' });
    expect(within(plot as HTMLElement).getByText('0.098')).toBeInTheDocument();
    expect(arrowData()).not.toBe('');
  });

  it('hides the atoms but keeps the arrows', () => {
    show();
    const before = arrowData();
    expect(document.querySelector('.molecule')).not.toBeNull();
    fireEvent.click(screen.getByLabelText('Atoms'));
    expect(document.querySelector('.molecule')).toBeNull();
    expect(arrowData()).toBe(before);
  });

  it('resizes the arrows', () => {
    show();
    const before = arrowData();
    fireEvent.change(screen.getByLabelText('Arrow size'), { target: { value: '2' } });
    expect(arrowData()).not.toBe(before);
  });

  it('downloads the .vtk unchanged', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Download .vtk' }));
    expect(download.downloadText).toHaveBeenCalledWith(VTK, 'C6H6.vtk');
  });

  it('downloads the picture', async () => {
    const png = new Blob(['png']);
    vi.mocked(download.svgToPngBlob).mockResolvedValue(png);
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Download PNG' }));
    await waitFor(() => expect(download.downloadBlob).toHaveBeenCalledWith(png, 'C6H6.png'));
  });

  it('reports a failed PNG inside the dialog', async () => {
    vi.mocked(download.svgToPngBlob).mockRejectedValue(new Error('boom'));
    const dialog = show();
    fireEvent.click(screen.getByRole('button', { name: 'Download PNG' }));
    expect(await within(dialog).findByText('PNG export failed: boom')).toBeInTheDocument();
  });

  it('closes', () => {
    const onClose = vi.fn();
    show(onClose);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe('PredictionViewer on a phone', () => {
  const WIDTH = 309;
  const HEIGHT = 540;
  /** The colour bar's share of the width. */
  const BAR = 84;

  beforeEach(() => {
    // jsdom has no layout, so give the plot its size.
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(WIDTH);
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(HEIGHT);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('fits the longest molecule a prediction allows', () => {
    const molecule = buildMolecule(Array.from({ length: 24 }, (_, q) => [q, 0] as const));
    expect(molecule.atoms).toHaveLength(150);
    render(<PredictionViewer prediction={{ ...prediction, molecule }} open onClose={() => {}} />);
    const transform = document.querySelector('.viewer-plot svg > g')!.getAttribute('transform')!;
    const scale = Number(/scale\(([\d.]+)/.exec(transform)![1]);
    expect(scale * molecule.extent.width).toBeLessThanOrEqual(WIDTH - BAR);
  });

  it('reads the grid point under the pointer', () => {
    // Benzene is centred on the origin, and fitting centres it beside the colour bar.
    const field = {
      x: Float64Array.of(0, 5),
      y: Float64Array.of(0, 5),
      vx: Float64Array.of(0.03, 0.1),
      vy: Float64Array.of(0.04, 0),
      max: 0.1,
    };
    render(<PredictionViewer prediction={{ ...prediction, field }} open onClose={() => {}} />);
    const plot = document.querySelector('.viewer-plot svg')!;
    fireEvent.pointerMove(plot, { clientX: (WIDTH - BAR) / 2, clientY: HEIGHT / 2, pointerId: 1 });
    expect(screen.getByText('Strength 0.0500 at x 0.00, y 0.00 Å')).toBeInTheDocument();
  });

  it('keeps the browser menu out of a right-button drag', () => {
    render(<PredictionViewer prediction={prediction} open onClose={() => {}} />);
    expect(fireEvent.contextMenu(document.querySelector('.viewer-plot svg')!)).toBe(false);
  });
});

describe('editor shortcuts', () => {
  afterEach(cleanup);

  it('pause while a dialog is open', () => {
    window.history.replaceState(null, '', '/');
    render(<App />);
    const canvas = document.querySelector('svg.honeycomb')!;
    fireEvent.pointerDown(canvas, { button: 0, clientX: 0, clientY: 0, pointerId: 1 });
    fireEvent.pointerUp(canvas, { button: 0, clientX: 0, clientY: 0, pointerId: 1 });
    expect(screen.getByTitle('C6H6')).toBeInTheDocument();

    fireEvent.click(screen.getByTitle('Help (?)'));
    const dialog = screen.getByRole('dialog') as HTMLDialogElement;
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    expect(screen.getByTitle('C6H6')).toBeInTheDocument();
    // Space must reach the dialog's buttons instead of being taken for panning.
    expect(fireEvent.keyDown(dialog, { code: 'Space', key: ' ' })).toBe(true);

    dialog.close();
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    expect(screen.getByText('No rings selected')).toBeInTheDocument();
  });
});
