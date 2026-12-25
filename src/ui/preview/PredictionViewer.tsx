/**
 * A finished prediction, drawn as coloured arrows over the molecule it was made
 * for. Flat on purpose: the field is a single layer just above the molecule.
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { Molecule, VectorField } from '../../core';
import type { Camera } from '../canvas/HoneycombCanvas';
import { MoleculeLayer } from '../canvas/MoleculeLayer';
import { downloadBlob, downloadText, svgToPngBlob, svgToStandalone } from '../download';
import { ARROW_COLORS, COLOR_STEPS, arrowPaths, nearestPoint } from './arrows';

export interface Prediction {
  /** The molecule as it was sent, in the export frame the field is given in. */
  molecule: Molecule;
  title: string;
  /** File name without extension. */
  stem: string;
  vtk: string;
  field: VectorField;
}

interface Props {
  prediction: Prediction;
  open: boolean;
  onClose: () => void;
}

export function PredictionViewer({ prediction, open, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  return (
    <dialog ref={ref} className="viewer" onClose={onClose} aria-labelledby="viewer-title">
      <header className="viewer-header">
        <h2 id="viewer-title">Current density · {prediction.title}</h2>
        <button type="button" className="btn small" onClick={onClose}>
          Close
        </button>
      </header>
      {/* Mounted only while open, so every opening starts fitted to the molecule. */}
      {open && <Plot prediction={prediction} />}
    </dialog>
  );
}

interface Point {
  x: number;
  y: number;
}
interface Size {
  width: number;
  height: number;
}

/** Length of the strongest arrow at slider position 1, in Å. */
const ARROW_LENGTH = 1;
/** Å; a little more than half the diagonal of a grid square, so there are no gaps. */
const HOVER_DISTANCE = 0.3;
/** Å kept free around the molecule when fitting. */
const FIT_PADDING = 2;
/** Small enough to fit the longest predictable molecule (61 Å) on a phone. */
const MIN_SCALE = 2;
const MAX_SCALE = 400;
/** Room kept free on the right for the colour bar, in pixels. */
const BAR_SPACE = 84;

const clampScale = (scale: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));

function fitCamera({ extent }: Molecule, { width, height }: Size): Camera {
  const scale = clampScale(
    Math.min(
      (width - BAR_SPACE) / (extent.width + 2 * FIT_PADDING),
      height / (extent.height + 2 * FIT_PADDING),
    ),
  );
  return {
    cx: (extent.minX + extent.maxX) / 2 + BAR_SPACE / 2 / scale,
    cy: (extent.minY + extent.maxY) / 2,
    scale,
  };
}

/** Zoom by `factor` while the spot under `from` ends up under `to` (pixels in the plot). */
function moveCamera(cam: Camera, size: Size, from: Point, to: Point, factor: number): Camera {
  const scale = clampScale(cam.scale * factor);
  return {
    cx: cam.cx + (from.x - size.width / 2) / cam.scale - (to.x - size.width / 2) / scale,
    cy: cam.cy - (from.y - size.height / 2) / cam.scale + (to.y - size.height / 2) / scale,
    scale,
  };
}

interface Grip extends Point {
  /** Distance between the two fingers; constant for a single pointer. */
  spread: number;
}

function grip(pointers: ReadonlyMap<number, Point>): Grip {
  const [a, b = a] = [...pointers.values()];
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    spread: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
  };
}

function Plot({ prediction }: { prediction: Prediction }) {
  const { molecule, title, stem, vtk, field } = prediction;
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  /** null = fitted to the molecule, which then also follows the window size. */
  const [moved, setMoved] = useState<Camera | null>(null);
  const [arrowSize, setArrowSize] = useState(1);
  const [showAtoms, setShowAtoms] = useState(true);
  const [hover, setHover] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fitted = useMemo(() => fitCamera(molecule, size), [molecule, size]);
  const camera = moved ?? fitted;

  useEffect(() => {
    const el = svgRef.current?.parentElement;
    if (!el) return;
    const update = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const toPlot = (e: { clientX: number; clientY: number }): Point => {
    const rect = svgRef.current?.getBoundingClientRect();
    return { x: e.clientX - (rect?.left ?? 0), y: e.clientY - (rect?.top ?? 0) };
  };

  // Wheel zoom needs a non-passive listener to prevent page scrolling.
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015));
      const at = toPlot(e);
      setMoved((cam) => moveCamera(cam ?? fitted, size, at, at, factor));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [fitted, size]);

  // One finger drags, two pinch. The start is retaken whenever a finger is added
  // or lifted, so the view does not jump when a pinch turns into a drag.
  const pointers = useRef(new Map<number, Point>());
  const start = useRef<{ cam: Camera; grip: Grip } | null>(null);
  const restart = () => {
    start.current = pointers.current.size ? { cam: camera, grip: grip(pointers.current) } : null;
  };

  const readAt = (p: Point) => {
    const x = camera.cx + (p.x - size.width / 2) / camera.scale;
    const y = camera.cy - (p.y - size.height / 2) / camera.scale;
    setHover(nearestPoint(field, x, y, HOVER_DISTANCE));
  };
  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    pointers.current.set(e.pointerId, toPlot(e));
    svgRef.current?.setPointerCapture(e.pointerId);
    restart();
    readAt(toPlot(e));
  };
  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!pointers.current.has(e.pointerId) || !start.current) {
      readAt(toPlot(e));
      return;
    }
    pointers.current.set(e.pointerId, toPlot(e));
    const { cam, grip: from } = start.current;
    const to = grip(pointers.current);
    setMoved(moveCamera(cam, size, from, to, to.spread / from.spread));
  };
  const endPointer = (e: ReactPointerEvent<SVGSVGElement>) => {
    pointers.current.delete(e.pointerId);
    restart();
  };

  // Panning only changes the group transform; these stay the same elements.
  const arrows = useMemo(
    () => (
      <g className="arrows">
        {arrowPaths(field, ARROW_LENGTH * arrowSize).map(
          (d, step) => d && <path key={step} d={d} stroke={ARROW_COLORS[step]} />,
        )}
      </g>
    ),
    [field, arrowSize],
  );
  const atoms = useMemo(
    () => (
      <MoleculeLayer
        molecule={molecule}
        view={{ showHydrogens: true, showLabels: false, showRingNumbers: false }}
        scale={0}
      />
    ),
    [molecule],
  );

  const downloadPng = async () => {
    const svg = svgRef.current;
    if (!svg) return;
    setError(null);
    try {
      const factor = Math.max(2, 1600 / size.width);
      const png = await svgToPngBlob(
        svgToStandalone(svg),
        size.width * factor,
        size.height * factor,
      );
      downloadBlob(png, `${stem}.png`);
    } catch (err) {
      setError(`PNG export failed: ${(err as Error).message}`);
    }
  };

  return (
    <>
      <div className="viewer-plot">
        <svg
          ref={svgRef}
          width={size.width}
          height={size.height}
          viewBox={`0 0 ${size.width} ${size.height}`}
          role="img"
          aria-label={`Predicted current density of ${title}`}
          onContextMenu={(e) => e.preventDefault()}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endPointer}
          onPointerCancel={endPointer}
          // A tap's reading has to outlive the finger, which "leaves" when lifted.
          onPointerLeave={(e) => e.pointerType !== 'touch' && setHover(null)}
        >
          <rect width={size.width} height={size.height} className="viewer-bg" />
          <g
            transform={`translate(${size.width / 2} ${size.height / 2}) scale(${camera.scale} ${-camera.scale}) translate(${-camera.cx} ${-camera.cy})`}
          >
            {showAtoms && atoms}
            {arrows}
            {hover !== null && (
              <circle cx={field.x[hover]} cy={field.y[hover]} r={0.12} className="viewer-mark" />
            )}
          </g>
          <ColorBar max={field.max} size={size} />
          <ScaleBar scale={camera.scale} height={size.height} />
        </svg>
      </div>
      <p className="viewer-reading">
        {hover === null
          ? 'Scroll or pinch to zoom, drag to move, point at the plot to read a value.'
          : reading(field, hover)}
      </p>
      {error && (
        <p className="hint blocked" role="alert">
          {error}
        </p>
      )}
      <div className="viewer-controls">
        <label className="toggle">
          Arrow size
          <input
            type="range"
            min={0.5}
            max={3}
            step={0.25}
            value={arrowSize}
            onChange={(e) => setArrowSize(Number(e.target.value))}
          />
        </label>
        <label className="toggle">
          <input
            type="checkbox"
            checked={showAtoms}
            onChange={(e) => setShowAtoms(e.target.checked)}
          />
          Atoms
        </label>
        <button type="button" className="btn" onClick={() => setMoved(null)}>
          Fit
        </button>
        <span className="viewer-gap" />
        <button type="button" className="btn" onClick={() => downloadText(vtk, `${stem}.vtk`)}>
          Download .vtk
        </button>
        <button type="button" className="btn" onClick={downloadPng}>
          Download PNG
        </button>
      </div>
    </>
  );
}

function reading(field: VectorField, i: number): string {
  const strength = Math.hypot(field.vx[i], field.vy[i]);
  return `Strength ${strength.toFixed(4)} at x ${field.x[i].toFixed(2)}, y ${field.y[i].toFixed(2)} Å`;
}

function ColorBar({ max, size }: { max: number; size: Size }) {
  const height = Math.min(240, size.height * 0.5);
  const step = height / COLOR_STEPS;
  const x = size.width - 26;
  const top = 24;
  return (
    <g className="viewer-legend">
      {ARROW_COLORS.map((color, i) => (
        // Overlap by a pixel, or hairlines of background show between the steps.
        <rect
          key={color}
          x={x}
          y={top + height - (i + 1) * step}
          width={14}
          height={i ? step + 1 : step}
          fill={color}
        />
      ))}
      {[1, 0.5, 0].map((t) => (
        <text key={t} x={x - 6} y={top + height * (1 - t) + 4} textAnchor="end">
          {t ? (max * t).toFixed(3) : '0'}
        </text>
      ))}
    </g>
  );
}

function ScaleBar({ scale, height }: { scale: number; height: number }) {
  const length = [20, 10, 5, 2, 1, 0.5].find((l) => l * scale <= 140) ?? 0.2;
  return (
    <g className="viewer-legend">
      <line x1={16} y1={height - 16} x2={16 + length * scale} y2={height - 16} />
      <text x={16} y={height - 24}>
        {length} Å
      </text>
    </g>
  );
}
