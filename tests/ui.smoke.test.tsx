import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeState, hexFlake } from '../src/core';
import { App } from '../src/ui/App';

function svg(): SVGSVGElement {
  return document.querySelector('svg.honeycomb') as SVGSVGElement;
}

/** In jsdom the SVG has no size, so every pointer position maps to cell (0, 0). */
function clickOrigin() {
  fireEvent.pointerDown(svg(), { button: 0, clientX: 0, clientY: 0, pointerId: 1 });
  fireEvent.pointerUp(svg(), { button: 0, clientX: 0, clientY: 0, pointerId: 1 });
}

describe('App', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
  });
  afterEach(cleanup);

  it('starts empty and explains what to do', () => {
    render(<App />);
    expect(screen.getByRole('heading', { name: 'Benzenoid Builder' })).toBeInTheDocument();
    expect(screen.getByText('No rings selected')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /download \.xyz/i })).toBeDisabled();
  });

  it('adds benzene when a cell is clicked and exposes the .xyz text', () => {
    render(<App />);
    clickOrigin();
    expect(screen.getByTitle('C6H6')).toHaveTextContent('C₆H₆');
    const pre = screen.getByLabelText('.xyz preview');
    expect(pre.textContent!.startsWith('    12\n  \n     6')).toBe(true);
    expect(screen.getByRole('button', { name: /download \.xyz/i })).toBeEnabled();
    expect(window.location.hash).toBe('#c=0:0');
  });

  it('toggles the cell off again and supports undo', () => {
    render(<App />);
    clickOrigin();
    clickOrigin();
    expect(screen.getByText('No rings selected')).toBeInTheDocument();
    fireEvent.click(screen.getByTitle('Undo (Ctrl+Z)'));
    expect(screen.getByTitle('C6H6')).toBeInTheDocument();
  });

  it('loads a preset', () => {
    render(<App />);
    fireEvent.change(screen.getByLabelText('Named molecule'), { target: { value: 'coronene' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Load' })[0]);
    expect(screen.getByTitle('C24H12')).toBeInTheDocument();
    expect(screen.getByText(/single connected benzenoid/i)).toBeInTheDocument();
  });

  it('restores a molecule from the URL hash', () => {
    window.history.replaceState(null, '', '/#c=0,0;1,0&o=none&n=naph');
    render(<App />);
    expect(screen.getByTitle('C10H8')).toBeInTheDocument();
    expect(screen.getByLabelText('File name')).toHaveValue('naph');
    expect(screen.getByLabelText('as drawn')).toBeChecked();
  });

  it('on touch, a tap toggles a ring but a drag does not', () => {
    render(<App />);
    const touch = (type: string, x: number, y: number) =>
      fireEvent(
        svg(),
        new PointerEvent(type, {
          bubbles: true,
          pointerId: 1,
          pointerType: 'touch',
          isPrimary: true,
          button: 0,
          clientX: x,
          clientY: y,
        }),
      );
    touch('pointerdown', 0, 0);
    touch('pointermove', 60, 0);
    touch('pointerup', 60, 0);
    expect(screen.getByText('No rings selected')).toBeInTheDocument();
    touch('pointerdown', 0, 0);
    touch('pointerup', 0, 0);
    expect(screen.getByTitle('C6H6')).toBeInTheDocument();
  });

  it('reports an enclosed ring and fixes it on request', () => {
    window.history.replaceState(null, '', '/#c=1,0;0,1;-1,1;-1,0;0,-1;1,-1');
    render(<App />);
    expect(screen.getByText('1 enclosed ring not selected')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Fill enclosed rings' }));
    expect(screen.getByTitle('C24H12')).toBeInTheDocument();
  });

  it('does not offer prediction unless a service is configured', () => {
    // Explicit, so a developer's .env.local cannot change the outcome.
    vi.stubEnv('VITE_PREDICT_URL', '');
    render(<App />);
    expect(screen.queryByRole('button', { name: /predict/i })).toBeNull();
    vi.unstubAllEnvs();
  });
});

describe('Predict', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  /** A 1 × 2 grid in the service's layout. */
  const VTK = [
    '# vtk DataFile Version 3.0',
    'Predicted current density vector field',
    'ASCII',
    '',
    'DATASET STRUCTURED_GRID',
    'DIMENSIONS 1 2 1',
    'POINTS 2 float',
    '    -1.000000  0.250000  0.529177',
    '     1.000000  0.250000  0.529177',
    '',
    'POINT_DATA 2',
    'VECTORS point_vectors float',
    '     0.000000  0.098000  0.000000',
    '     0.000000 -0.049000  0.000000',
    '',
  ].join('\n');

  /** Benzene on screen, and a service that gives these answers in turn. */
  function setup(...answers: (() => Response | Promise<Response>)[]) {
    window.history.replaceState(null, '', '/#c=0:0');
    vi.stubEnv('VITE_PREDICT_URL', 'https://predict.test/');
    const fetchMock = vi.fn(async () => answers.shift()!());
    vi.stubGlobal('fetch', fetchMock);
    // jsdom has no object URLs.
    const createObjectURL = vi.fn(() => 'blob:x');
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = () => {};
    render(<App />);
    return { fetchMock, createObjectURL };
  }
  const predict = () =>
    fireEvent.click(screen.getByRole('button', { name: 'Predict current density' }));
  const viewer = () => screen.findByRole('dialog', { name: 'Current density · C6H6' });

  it('opens the viewer without downloading', async () => {
    const { fetchMock, createObjectURL } = setup(() => new Response(VTK));
    expect(screen.queryByRole('button', { name: 'Show last prediction' })).toBeNull();
    predict();
    expect(await viewer()).toBeInTheDocument();
    expect(createObjectURL).not.toHaveBeenCalled();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://predict.test/predict');
    expect(String(init.body).startsWith('    12\n')).toBe(true);
  });

  it('reopens the last prediction', async () => {
    setup(() => new Response(VTK));
    predict();
    await viewer();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show last prediction' }));
    expect(await viewer()).toBeInTheDocument();
  });

  it('shows the molecule that was sent, not the one edited meanwhile', async () => {
    let answer!: (r: Response) => void;
    setup(() => new Promise<Response>((resolve) => (answer = resolve)));
    predict();
    fireEvent.change(screen.getByLabelText('Named molecule'), { target: { value: 'coronene' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Load' })[0]);
    expect(screen.getByTitle('C24H12')).toBeInTheDocument();
    answer(new Response(VTK));
    const dialog = await viewer();
    expect(dialog.querySelectorAll('.atom')).toHaveLength(12);
  });

  // The viewer would cover the outcome of the running prediction, and its
  // reading would point into a grid that is swapped underneath it.
  it('does not reopen the last result while a prediction runs', async () => {
    setup(
      () => new Response(VTK),
      () => new Promise<Response>(() => {}),
    );
    predict();
    await viewer();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('button', { name: 'Show last prediction' })).toBeEnabled();
    predict();
    expect(screen.getByRole('button', { name: 'Show last prediction' })).toBeDisabled();
  });

  it('says so when the answer is a web page', async () => {
    setup(() => new Response('<!doctype html><html></html>'));
    predict();
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('the answer is not a prediction file'),
    );
  });

  it('keeps the last result when a new prediction fails', async () => {
    setup(
      () => new Response(VTK),
      () => Response.json({ detail: 'the model is busy' }, { status: 422 }),
    );
    predict();
    await viewer();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    predict();
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('Prediction failed: the model is busy'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show last prediction' }));
    expect(await viewer()).toBeInTheDocument();
  });

  it('downloads an answer it cannot draw', async () => {
    const { createObjectURL } = setup(() => new Response('# vtk DataFile Version 3.0\n'));
    predict();
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'Could not draw it: the answer is not a prediction file. Downloaded C6H6.vtk instead',
      ),
    );
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does not offer prediction above the model atom limit', () => {
    window.history.replaceState(null, '', `/#${encodeState({ cells: hexFlake(4) })}`); // 180 atoms
    vi.stubEnv('VITE_PREDICT_URL', 'https://predict.test');
    render(<App />);
    expect(screen.getByRole('button', { name: /download \.xyz/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /predict current density/i })).toBeDisabled();
    expect(screen.getByText(/Prediction unavailable: 180 atoms/)).toBeInTheDocument();
  });

  it('shows the server error message', async () => {
    window.history.replaceState(null, '', '/#c=0:0');
    vi.stubEnv('VITE_PREDICT_URL', 'https://predict.test');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ detail: 'only H and C are supported' }, { status: 422 })),
    );
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /predict current density/i }));
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'Prediction failed: only H and C are supported',
      ),
    );
  });
});
