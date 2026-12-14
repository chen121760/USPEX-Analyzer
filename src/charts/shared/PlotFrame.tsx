import { PointInspection } from './pointInspection';
import { escapeHtml } from '@/utils/htmlText';
import { useContext, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import * as echarts from 'echarts';
import 'echarts-gl';
import { adaptToECharts } from './echartsAdapter';
import { CARTESIAN_AUTORANGE_PATCH, dataZoomRelayoutPatch, shouldUseDirtyRect, toolboxIconName } from './echartsInteraction';
import type { PlotFrameProps } from './plotTypes';

const DEFAULT_PLOT_STYLE: CSSProperties = { width: '100%', height: '100%' };

/** Shared Apache ECharts renderer for every analysis chart. */
export function PlotFrame({
  boundaryClassName,
  boundaryHandlers,
  boundaryStyle,
  editableAxisTitles,
  axisTitleEditHint,
  className,
  config = {},
  data,
  hoverTooltip,
  overlay,
  layout = {},
  onClick,
  onInitialized,
  onRelayout,
  onUndo,
  onAxisTitleDoubleClick,
  onStructureClick,
  onLegendSelectionChange,
  onUpdate,
  revision,
  style,
}: PlotFrameProps) {
  const inspection = useContext(PointInspection);
  const inspectionRef = useRef(inspection);
  inspectionRef.current = inspection;
  const hostRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const hoverLockRef = useRef<HTMLDivElement | null>(null);
  const legendSelectedRef = useRef<Record<string, boolean>>({});
  const callbacksRef = useRef({ onClick, onInitialized, onRelayout, onUndo, onStructureClick, onLegendSelectionChange, onUpdate });
  callbacksRef.current = { onClick, onInitialized, onRelayout, onUndo, onStructureClick, onLegendSelectionChange, onUpdate };

  // Chart layouts are expressed in Plotly domains (fractions of the plot area),
  // so the adapter needs the measured container for two things: letterboxing a
  // fixed-aspect box (ECharts has no `scaleanchor`) and turning a domain into
  // ECharts' pixel insets.  Passing it only for the former left marginal panels
  // laid out against a fictional 1000x700 canvas.
  const [frameSize, setFrameSize] = useState<{ width: number; height: number } | null>(null);
  const reportFrameSize = useCallback(() => {
    const host = hostRef.current;
    if (!host) return;
    const width = host.clientWidth;
    const height = host.clientHeight;
    if (!(width > 0) || !(height > 0)) return;
    setFrameSize((current) => (
      current && current.width === width && current.height === height ? current : { width, height }
    ));
  }, []);
  useLayoutEffect(() => { reportFrameSize(); }, [reportFrameSize]);

  const measuredFrame = frameSize;
  const adapted = useMemo(
    () => {
      const chart = adaptToECharts(data, layout, config, measuredFrame);
      const tip = chart.option.tooltip;
      if (inspectionRef.current && isRecord(tip) && typeof tip.formatter === 'function') {
        const format = tip.formatter;
        tip.formatter = (params: unknown) => {
          const text = format(params);
          const id = isRecord(params) && isRecord(params.data) ? coerceStructureId(params.data.customdata) : null;
          if (id === null) return text;
          const extra = inspectionRef.current?.preview(id) ?? [];
          return [text, ...extra.map(escapeHtml)].filter(Boolean).join('<br>');
        };
      }
      return chart;
    },
    [config, data, layout, revision, measuredFrame],
  );
  const adaptedRef = useRef(adapted);
  adaptedRef.current = adapted;
  const plotStyle = useMemo(() => ({ ...DEFAULT_PLOT_STYLE, ...style }), [style]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    echarts.getInstanceByDom(host)?.dispose();
    const hasVisualMap = adaptedRef.current.option.visualMap !== undefined;
    const chart = echarts.init(host, undefined, {
      renderer: 'canvas',
      // Continuous visualMap updates its indicator on every point hover.  With
      // dirty rectangles enabled, zrender can clear a repaint rectangle without
      // repainting every scatter/line element crossing it, leaving gaps in the
      // colour bar or rectangular holes in a dense hull plot.  Keep the 2D
      // optimisation for ordinary charts, but use deterministic full repaints
      // for charts whose visualMap changes during hover.
      useDirtyRect: shouldUseDirtyRect(adaptedRef.current.is3D, hasVisualMap),
    });
    chartRef.current = chart;
    chart.setOption(adaptedRef.current.option, { notMerge: true, lazyUpdate: false });
    callbacksRef.current.onInitialized?.(adaptedRef.current.option, chart);

    // The first click may resize the plot when the guide was closed. Keep
    // its original ID so a double click still opens the intended structure.
    let firstPoint: number | null = null;
    let pointClick = false;
    const beginClick = (event: MouseEvent) => {
      pointClick = false;
      if (event.detail !== 2) firstPoint = null;
    };
    const handleDoubleClick = () => {
      if (firstPoint !== null) inspectionRef.current?.open(firstPoint);
      firstPoint = null;
    };
    const handleClick = (params: unknown) => {
      const record = isRecord(params) ? params : {};
      const datum = isRecord(record.data) ? record.data : {};
      const structureId = coerceStructureId(datum.customdata);
      if (structureId !== null && inspectionRef.current) {
        pointClick = true;
        const event = isRecord(record.event) ? record.event.event : null;
        if (isRecord(event) && event.detail === 2 && firstPoint !== null) return;
        firstPoint = structureId;
      }
      if (structureId !== null) callbacksRef.current.onStructureClick?.(structureId);

      callbacksRef.current.onClick?.({
        points: [{
          customdata: datum.customdata,
          curveNumber: optionalFinite(record.seriesIndex),
          pointIndex: optionalFinite(record.dataIndex),
          pointNumber: optionalFinite(record.dataIndex),
          data: { customdata: datum.customdata },
        }],
      });
    };

    const handleDataZoom = (event: unknown) => {
      const callback = callbacksRef.current.onRelayout;
      if (!callback) return;
      const patch = dataZoomRelayoutPatch(event, adaptedRef.current.axisRanges);
      if (Object.keys(patch).length) callback(patch);
    };

    const handleRestore = () => callbacksRef.current.onRelayout?.({ ...CARTESIAN_AUTORANGE_PATCH });
    const handleLegend = (event: unknown) => {
      if (!isRecord(event) || !isRecord(event.selected)) return;
      const selected = Object.fromEntries(Object.entries(event.selected).filter((pair): pair is [string, boolean] => typeof pair[1] === 'boolean'));
      legendSelectedRef.current = { ...legendSelectedRef.current, ...selected };
      callbacksRef.current.onLegendSelectionChange?.(selected);
    };

    const handleToolboxClick = (event: unknown) => {
      // ECharts' own toolbox "back" button replays a dataZoom snapshot that is
      // always empty once the app rewrites the axis extents, so the app undoes
      // its own viewport history instead.
      if (toolboxIconName(event) !== 'back') return;
      callbacksRef.current.onUndo?.();
    };

    const handleBlankDoubleClick = (event: unknown) => {
      // ECharts emits series dblclick events through `chart.on`, but blank plot
      // space belongs to ZRender.  Plotly reset the viewport from precisely this
      // gesture, so listen at the canvas layer and ignore actual painted targets.
      if (isRecord(event) && event.target) return;
      chart.dispatchAction({ type: 'restore' });
    };

    let hovered3D: { record: Record<string, unknown>; datum: Record<string, unknown> } | null = null;
    const hideHoverLock = () => {
      hovered3D = null;
      if (hoverLockRef.current) hoverLockRef.current.style.display = 'none';
    };

    const handlePointMouseOver = (params: unknown) => {
      const record = isRecord(params) ? params : {};
      const datum = isRecord(record.data) ? record.data : {};
      if (coerceStructureId(datum.customdata) === null) {
        hideHoverLock();
        return;
      }

      hovered3D = record.seriesType === 'scatter3D' ? { record, datum } : null;
      positionLock(record, datum);
    };

    const positionLock = (record: Record<string, unknown>, datum: Record<string, unknown>) => {
      const pixel = structurePointPixel(chart, record, datum);
      const left = pixel?.[0];
      const top = pixel?.[1];
      const lock = hoverLockRef.current;
      if (!lock || left === undefined || top === undefined) return;

      const hostBounds = hostRef.current?.getBoundingClientRect();
      const boundaryBounds = lock.parentElement?.getBoundingClientRect();
      const hostOffsetX = hostBounds && boundaryBounds ? hostBounds.left - boundaryBounds.left : 0;
      const hostOffsetY = hostBounds && boundaryBounds ? hostBounds.top - boundaryBounds.top : 0;
      lock.style.display = 'block';
      lock.style.left = `${hostOffsetX + left}px`;
      lock.style.top = `${hostOffsetY + top}px`;
    };

    const handleCamera = (event: unknown) => {
      const callback = callbacksRef.current.onRelayout;
      if (!callback || !isRecord(event)) return;
      const alpha = finite(event.alpha, 20);
      const beta = finite(event.beta, 40);
      const distance = Math.max(1, finite(event.distance, 140));
      const radial = distance / 70;
      const alphaRad = alpha * Math.PI / 180;
      const betaRad = beta * Math.PI / 180;
      callback({
        'scene.camera': {
          eye: {
            x: radial * Math.cos(alphaRad) * Math.cos(betaRad),
            y: radial * Math.cos(alphaRad) * Math.sin(betaRad),
            z: radial * Math.sin(alphaRad),
          },
          center: { x: 0, y: 0, z: 0 },
        },
      });
    };

    chart.on('rendered', () => {
      if (hovered3D) positionLock(hovered3D.record, hovered3D.datum);
    });
    chart.on('click', handleClick);
    host.addEventListener('click', beginClick, true);
    host.addEventListener('dblclick', handleDoubleClick);
    chart.getZr().on('click', event => {
      if (!inspectionRef.current || event.target || event.event?.detail === 2) return;
      // The chart-level series listener can run after ZRender's click.
      queueMicrotask(() => {
        if (!pointClick && !chart.isDisposed()) inspectionRef.current?.clear();
      });
    });
    chart.on('datazoom', handleDataZoom);
    chart.on('restore', handleRestore);
    chart.on('legendselectchanged', handleLegend);
    chart.on('grid3dcamerachanged', handleCamera);
    chart.on('mouseover', handlePointMouseOver);
    chart.on('mouseout', hideHoverLock);
    chart.on('globalout', hideHoverLock);
    chart.getZr().on('dblclick', handleBlankDoubleClick);
    chart.getZr().on('click', handleToolboxClick);

    const resizeObserver = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(() => {
          chart.resize();
          reportFrameSize();
        });
    resizeObserver?.observe(host);
    if (host.parentElement) resizeObserver?.observe(host.parentElement);

    return () => {
      host.removeEventListener('click', beginClick, true);
      host.removeEventListener('dblclick', handleDoubleClick);
      resizeObserver?.disconnect();
      hideHoverLock();
      chart.dispose();
      chartRef.current = null;
    };
  }, [reportFrameSize]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const option = adapted.option;
    const legend = isRecord(option.legend) ? { ...option.legend, selected: legendSelectedRef.current } : option.legend;
    chart.setOption({ ...option, legend }, { notMerge: true, lazyUpdate: false });
    callbacksRef.current.onUpdate?.(adapted.option, chart);
  }, [adapted]);

  return (
    <div
      className={['chart-interaction-boundary', 'notranslate', boundaryClassName].filter(Boolean).join(' ')}
      translate="no"
      style={{ position: 'relative', ...boundaryStyle }}
      {...boundaryHandlers}
    >
      <div ref={hostRef} className={className} style={plotStyle} data-chart-engine="echarts" />
      <div
        ref={hoverLockRef}
        aria-hidden="true"
        className="chart-structure-hover-lock notranslate"
        translate="no"
        style={hoverLockStyle}
      />
      {editableAxisTitles && onAxisTitleDoubleClick && (
        adapted.is3D ? (
          <div style={{ position: 'absolute', left: 10, bottom: 8, display: 'flex', gap: 6, zIndex: 4 }}>
            {(['x', 'y', 'z'] as const).map((axis) => editableAxisTitles[axis] ? (
              <button
                key={axis}
                type="button"
                aria-label={`${axis.toUpperCase()}: ${editableAxisTitles[axis]}`}
                title={axisTitleEditHint}
                onDoubleClick={() => onAxisTitleDoubleClick(axis)}
                style={axisChipStyle}
              >
                <strong>{axis.toUpperCase()}</strong> · {editableAxisTitles[axis]}
              </button>
            ) : null)}
          </div>
        ) : (
          <>
            <button
              type="button"
              aria-label={`X: ${editableAxisTitles.x}`}
              title={axisTitleEditHint}
              onDoubleClick={() => onAxisTitleDoubleClick('x')}
              style={{ ...axisOverlayStyle, left: '50%', bottom: 7, transform: 'translateX(-50%)' }}
            >
              {editableAxisTitles.x}
            </button>
            <button
              type="button"
              aria-label={`Y: ${editableAxisTitles.y}`}
              title={axisTitleEditHint}
              onDoubleClick={() => onAxisTitleDoubleClick('y')}
              style={{ ...axisOverlayStyle, left: 2, top: '50%', transform: 'translate(-35%, -50%) rotate(-90deg)' }}
            >
              {editableAxisTitles.y}
            </button>
          </>
        )
      )}
      {overlay}
      {hoverTooltip}
    </div>
  );
}

const axisOverlayStyle: CSSProperties = {
  position: 'absolute',
  zIndex: 4,
  padding: '2px 5px',
  border: 0,
  borderRadius: 4,
  background: 'color-mix(in srgb, var(--color-bg) 88%, transparent)',
  color: 'var(--color-text-secondary)',
  fontSize: 12,
  cursor: 'text',
  whiteSpace: 'nowrap',
};

const axisChipStyle: CSSProperties = {
  padding: '3px 7px',
  border: '1px solid var(--color-border)',
  borderRadius: 5,
  background: 'color-mix(in srgb, var(--color-bg) 82%, transparent)',
  color: 'var(--color-text-secondary)',
  fontSize: 11,
  cursor: 'text',
};

const hoverLockStyle: CSSProperties = {
  position: 'absolute',
  display: 'none',
  left: 0,
  top: 0,
  zIndex: 29,
  width: 18,
  height: 18,
  border: '2px solid var(--color-primary)',
  borderRadius: '999px',
  background: 'rgba(37, 99, 235, 0.10)',
  boxShadow: '0 0 0 4px rgba(37, 99, 235, 0.14)',
  pointerEvents: 'none',
  transform: 'translate(-50%, -50%)',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function coerceStructureId(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  if (Array.isArray(value)) {
    for (const entry of value) {
      const id = coerceStructureId(entry);
      if (id !== null) return id;
    }
  }
  if (isRecord(value)) return coerceStructureId(value.structureId ?? value.id ?? value.eaId);
  return null;
}

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function optionalFinite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function structurePointPixel(
  chart: echarts.ECharts,
  params: Record<string, unknown>,
  datum: Record<string, unknown>,
): [number, number] | null {
  const seriesIndex = optionalFinite(params.seriesIndex);
  const value = Array.isArray(datum.value) ? datum.value : [];
  const x = optionalFinite(value[0]);
  const y = optionalFinite(value[1]);

  if (params.seriesType === 'scatter3D' && seriesIndex !== undefined) {
    // ECharts GL's Cartesian3D supplies world coordinates and its camera uses
    // column-major matrices. The GL viewport origin is the bottom left.
    type Matrix = { array: ArrayLike<number> };
    type Grid = {
      dataToPoint: (value: unknown[]) => number[];
      viewGL: { camera: { viewMatrix: Matrix; projectionMatrix: Matrix };
        viewport: { x: number; y: number; width: number; height: number } };
    };
    const model = (chart as unknown as { getModel(): {
      getSeriesByIndex(i: number): { coordinateSystem?: Grid } | undefined
    } }).getModel();
    const grid = model.getSeriesByIndex(seriesIndex)?.coordinateSystem;
    if (!grid?.viewGL) return null;
    const { camera, viewport } = grid.viewGL;
    let point = [...grid.dataToPoint(value), 1];
    for (const matrix of [camera.viewMatrix.array, camera.projectionMatrix.array]) {
      point = [0, 1, 2, 3].map(row => point.reduce((sum, v, col) => sum + matrix[col * 4 + row] * v, 0));
    }
    return [
      viewport.x + (1 + point[0] / point[3]) * viewport.width / 2,
      chart.getHeight() - viewport.y - (1 + point[1] / point[3]) * viewport.height / 2,
    ];
  }

  if (seriesIndex !== undefined && x !== undefined && y !== undefined) {
    try {
      const converted = chart.convertToPixel(
        { seriesIndex },
        [x, y],
      );
      if (
        Array.isArray(converted)
        && optionalFinite(converted[0]) !== undefined
        && optionalFinite(converted[1]) !== undefined
      ) {
        return [Number(converted[0]), Number(converted[1])];
      }
    } catch {
      // ECharts GL does not expose convertToPixel for every 3D series.  Its
      // native event coordinate remains the best available fallback.
    }
  }

  const nativeEvent = isRecord(params.event) ? params.event : {};
  const zrenderEvent = isRecord(nativeEvent.event) ? nativeEvent.event : nativeEvent;
  const left = optionalFinite(zrenderEvent.offsetX);
  const top = optionalFinite(zrenderEvent.offsetY);
  return left === undefined || top === undefined ? null : [left, top];
}
