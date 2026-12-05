import { useId, useRef, useState } from "react";
import type { Bar, TickPt } from "@/lib/game/types";
import { useDeviceCanvas } from "@/components/use-device-canvas";
import {
  LABEL_PADDING,
  LEGEND_SWATCH,
  BREAKOUT_TRIANGLE,
  bandPriceRange,
  candleBodyWidth,
  levelChartLabels,
  candlePriceRange,
  chartGutters,
  chartLabelLayers,
  chartLinePoints,
  chartWindow,
  completedBarsInWindow,
  deviceDashPattern,
  clearsPriceTag,
  emaReadout,
  emaSeries,
  emaSourceBars,
  formatPercentChange,
  hairlineDevicePixels,
  inChartWindow,
  isDrawableBar,
  bandGridRows,
  jiangboGridPrices,
  JIANGBO_BAND,
  jiangboPriceRange,
  limitChartLabels,
  lineRuns,
  minuteColumnWidth,
  nearestTimePoint,
  placeBreakoutTags,
  labelsToKeepClear,
  placeChartLabels,
  placedLabelRect,
  sessionExtremes,
  snapColumn,
  snapEdge,
  snapStroke,
  splitPriceLine,
  terminalReadout,
  timeAxisTicks,
  volumeScale,
  volumeTone,
  wrapReadout,
  type ChartLabel,
  type ChartRange,
  type PlacedChartLabel,
  type ReadoutTone,
} from "@/lib/market/chart-data";
import { formatPrice, limitDown, limitUp } from "@/lib/market/ticks";
import { formatIndex } from "@/lib/market/week";
import { formatTime } from "@/lib/utils";
import type { SwingHighResult } from "@/lib/market/swing-highs";

export type TapeChartProps = {
  bars: Bar[];
  ticks: TickPt[];
  prev: number;
  high: number;
  low: number;
  last: number;
  open?: number;
  cost?: number;
  poc?: number;
  fills?: { t: number; p: number; side: "buy" | "sell" }[];
  newsAt?: number[];
  showVolume?: boolean;
  /** Disable when the source does not support a session weighted average. */
  showAverage?: boolean;
  /** Independent of volume bars so unsupported volume is absent from all readouts. */
  showVolumeReadout?: boolean;
  /** Historical completed bars must not be extended with a synthetic current quote. */
  appendCurrentQuote?: boolean;
  /** Source-complete bars only. Centers candles in their interval and dates closes at its end. */
  completedBarSeconds?: number;
  /**
   * While the newest of the completedBarSeconds bars is still forming (the desk replaying a minute trade by trade):
   * the replay clock in seconds, before `now`. The line reaches this moment and nothing is drawn ahead of it; candles
   * and volume columns stay in their minute.
   */
  headT?: number;
  startT: number;
  endT: number;
  now: number;
  variant?: "index" | "stock" | "jiangbo" | "candles";
  /** Visual presentation only; source intervals and price coordinates are unchanged. */
  presentation?: "terminal";
  /** Optional visible interval, always bounded by the lesson and current time. */
  range?: ChartRange;
  interactive?: boolean;
  ariaLabel?: string;
  swingHighs?: SwingHighResult["confirmed"];
  /**
   * 過前高 (N 字攻擊's breakout, from breakoutsOf): the minute (its start, `t`) whose close `p` first went above a
   * confirmed 前高; marked in amber over that close.
   */
  breakouts?: { t: number; p: number }[];
  /**
   * Extra labelled dashed levels, e.g. yesterday's high (昨高), amber; `tone` draws one in the up or down colour
   * (自動出場's 停利 and 停損) or the accent, `solid` without dashes (a holding's 成本); `priceText` in place of the
   * tick-rounded price (a 成本 of 1462.50). Tone "gate" (三關價, 2026-12-06): a dash-dot line in --color-gate under the
   * price line and candles, whose label yields to every other label.
   */
  levels?: {
    price: number;
    label: string;
    tone?: "up" | "down" | "accent" | "gate";
    solid?: boolean;
    priceText?: string;
  }[];
  /** Outlines the candle of this minute (the daily question's moment). */
  markT?: number;
  /**
   * Cramped charts: keep each in-plot label within one line of its price, the key levels (前高,
   * 昨高) first, and leave out a label that cannot fit there instead of overlapping another.
   */
  fitLabels?: boolean;
  /**
   * Desk 江波 view: the price axis is the previous close ± this fraction (0.1 = ±10%), with the
   * 漲停／跌停 lines. The 開／高／低 labels and the open line are left out: they would crowd the centre.
   */
  priceBand?: number;
  /** Desk only: EMA lines over the minute closes, e.g. [11, 24]; the first uses --color-ema-fast, the second --color-ema-slow. */
  emaPeriods?: readonly number[];
};

function tokens(canvas: HTMLCanvasElement) {
  const style = getComputedStyle(canvas);
  const senior = document.documentElement.dataset.readingMode === "senior";
  const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  return {
    bg: read("--color-bg", "#080d14"),
    grid: read("--color-border", "#243040"),
    muted: read("--color-muted", "#8b9bb0"),
    up: read("--color-up", "#ff3b3b"),
    down: read("--color-down", "#17c964"),
    fg: read("--color-fg", "#e6edf5"),
    tape: read("--color-tape", "#e8c547"),
    vol: read("--color-vol", "#c084fc"),
    vwap: read("--color-vwap", "#9eb6d4"),
    warn: read("--color-warn", "#e7b549"),
    accent: read("--td-accent", "#5b9bff"),
    emaFast: read("--color-ema-fast", "#7dd3fc"),
    emaSlow: read("--color-ema-slow", "#c084fc"),
    gate: read("--color-gate", "#f06ad0"),
    font: read("--font-mono", "ui-monospace, monospace"),
    fontSize: Math.max(senior ? 16 : 12, (parseFloat(style.fontSize) || 16) * 0.75),
  };
}

type Cursor = { x: number; keyboard?: boolean } | null;

export function TapeChart(props: TapeChartProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const cursor = useRef<Cursor>(null);
  const readoutId = useId();
  const [readout, setReadout] = useState("");
  // paint() fills the whole canvas with an opaque colour, so an opaque context lets browsers use
  // their sharper (LCD) text rendering on it.
  const redraw = useDeviceCanvas(
    ref,
    (ctx, width, height) => {
      const description = paint(
        ctx,
        width,
        height,
        props,
        tokens(ctx.canvas),
        props.interactive === false ? null : cursor.current,
      );
      setReadout(description ?? "");
    },
    { opaque: true },
  );

  const clear = () => {
    cursor.current = null;
    redraw();
  };
  const interact = props.interactive !== false;
  const label =
    props.ariaLabel ??
    `${props.variant === "candles" ? "K 線" : "價格走勢"}與${props.showVolume ? "成交量，" : ""}最新報價 ${props.variant === "index" ? formatIndex(props.last) : formatPrice(props.last)}`;
  return (
    <div className="relative h-full w-full">
      <canvas
        ref={ref}
        className="block h-full w-full"
        style={{ touchAction: "pan-y pinch-zoom" }}
        role="img"
        aria-describedby={interact ? readoutId : undefined}
        tabIndex={interact ? 0 : undefined}
        aria-label={`${label}。${interact ? "點按或移動游標查看資料，方向鍵移動，Escape 關閉。" : ""}`}
        onPointerDown={(event) => {
          if (interact) {
            event.currentTarget.focus({ preventScroll: true });
            cursor.current = {
              x: event.clientX - event.currentTarget.getBoundingClientRect().left,
            };
            redraw();
          }
        }}
        onPointerMove={(event) => {
          if (interact && (event.pointerType === "mouse" || event.buttons > 0)) {
            cursor.current = {
              x: event.clientX - event.currentTarget.getBoundingClientRect().left,
            };
            redraw();
          }
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") clear();
        }}
        onPointerCancel={clear}
        onBlur={clear}
        onKeyDown={(event) => {
          if (event.key === "Escape") clear();
          if (!interact || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
          event.preventDefault();
          const width = event.currentTarget.getBoundingClientRect().width;
          cursor.current = {
            x: Math.min(
              width - 12,
              Math.max(
                12,
                (cursor.current?.x ?? width / 2) +
                  (event.key === "ArrowRight" ? 1 : -1) * Math.max(8, width / 30),
              ),
            ),
            keyboard: true,
          };
          redraw();
        }}
      />
      {interact && (
        <output id={readoutId} className="sr-only" aria-live="polite" aria-atomic="true">
          {readout || "點按圖表或按左右方向鍵，查看所選時間的行情。"}
        </output>
      )}
    </div>
  );
}

function paint(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  opt: TapeChartProps,
  c: ReturnType<typeof tokens>,
  cursor: Cursor,
) {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = c.bg;
  ctx.fillRect(0, 0, w, h);
  // Device pixels per CSS pixel. Straight lines and rectangles are snapped to this grid so they
  // cover whole device pixels; anti-aliasing is kept only for diagonal price lines and text.
  const transform = ctx.getTransform();
  const sx = transform.a > 0 ? transform.a : 1;
  const sy = transform.d > 0 ? transform.d : 1;
  const hairline = hairlineDevicePixels(Math.min(sx, sy));
  const gridPixels = Math.max(1, Math.round(0.75 * Math.min(sx, sy)));
  const cssPixels = (devicePixels: number) => devicePixels / Math.min(sx, sy);
  const hRule = (y: number, devicePixels = hairline) => snapStroke(y, sy, devicePixels);
  const vRule = (x: number, devicePixels = hairline) => snapStroke(x, sx, devicePixels);
  const isIndex = opt.variant === "index";
  const isCandles = opt.variant === "candles";
  const terminal = opt.presentation === "terminal";
  // The trading desk's own rules (spec 2026-10-15): symmetric intraday range, padded candle range,
  // wider candles, merged labels and a readout strip. Other screens keep the previous drawing.
  const deskChart = terminal && !isIndex;
  const interval = opt.completedBarSeconds;
  // The bars are those revealed by `now`. While the newest one is still forming, everything dated by a moment (the
  // line's latest point, fills, marks) is drawn up to the replay clock and never ahead of it.
  const head =
    interval && opt.headT !== undefined && Number.isFinite(opt.headT) && opt.headT < opt.now ? opt.headT : undefined;
  const barWindow = chartWindow({ ...opt, wave: opt.variant === "jiangbo" });
  const window =
    head === undefined ? barWindow : chartWindow({ ...opt, now: head, wave: opt.variant === "jiangbo" });
  /** Where a bar's close is drawn on a line: the end of its interval, or the replay clock inside the forming one. */
  const closeAt = (t: number) => (head === undefined ? t + (interval ?? 0) : Math.min(t + (interval ?? 0), head));
  const bars = (
    interval ? completedBarsInWindow(opt.bars, barWindow, interval) : inChartWindow(opt.bars, barWindow)
  ).filter(isDrawableBar);
  // Desk 江波 view: a fixed axis at the previous close ±priceBand (±10%, or the 放大 step).
  const band =
    deskChart && !isCandles && opt.priceBand ? bandPriceRange(opt.prev, opt.priceBand) : null;
  // 漲停／跌停 lie on a ±10% frame; a zoomed one leaves them outside, so they are not drawn.
  const limitsShown = band !== null && opt.priceBand! >= JIANGBO_BAND;
  ctx.canvas.dataset.band = band ? String(opt.priceBand) : "";
  // EMA lines (desk only): every revealed minute since 09:00 feeds them, not only the visible window.
  const emaSource =
    deskChart && opt.emaPeriods?.length ? emaSourceBars(opt.bars, barWindow.dataEnd, interval) : [];
  const emaLines = (opt.emaPeriods ?? []).slice(0, 2).map((period, index) => {
    const values = emaSeries(
      emaSource.map((bar) => bar.c),
      period,
    );
    return {
      period,
      color: index ? c.emaSlow : c.emaFast,
      values,
      points: emaSource
        .map((bar, at) => ({ t: bar.t, v: values[at]! }))
        .filter((point) => point.t >= window.start),
    };
  });
  const emaAt = new Map(
    emaSource.map((bar, at) => [
      bar.t,
      emaLines.map((line) => ({ period: line.period, value: line.values[at]! })),
    ]),
  );
  const ticks = inChartWindow(opt.ticks, window).filter((point) => Number.isFinite(point.p));
  const points = chartLinePoints({
    bars,
    ticks,
    variant: opt.variant,
    completedBarSeconds: interval,
    headT: head,
    current:
      opt.appendCurrentQuote !== false && barWindow.dataEnd >= opt.now && opt.now >= barWindow.start
        ? { t: opt.now, p: opt.last }
        : undefined,
  });
  const current =
    barWindow.dataEnd >= opt.now ? opt.last : (points.at(-1)?.p ?? bars.at(-1)?.c ?? opt.prev);
  const label = (price: number) => (isIndex ? formatIndex(price) : formatPrice(price));
  const font = `${c.fontSize}px ${c.font}`;
  ctx.font = font;
  // Every grid the band can have is measured: which one fits is only known once the plot is laid out.
  const bandPrices = band
    ? [10, 8, 6, 4, 2].flatMap((rows) => jiangboGridPrices(opt.prev, opt.priceBand!, rows))
    : [];
  // In the 江波 view the previous close is labelled 「昨」 in the price gutter, not over the line.
  const prevAxisText = band ? `昨 ${label(opt.prev)}` : "";
  const axisWidth = Math.max(
    ...[opt.prev, current, ...bandPrices, ...bars.flatMap((bar) => [bar.h, bar.l])].map(
      (price) => ctx.measureText(label(price)).width,
    ),
    30,
  );
  // The trading desk shows prices on the left and change from the previous close on the right.
  const { left: padL, right: padR } = chartGutters({
    price: axisWidth,
    prevAxis: band ? ctx.measureText(prevAxisText).width : 0,
    percent: terminal ? ctx.measureText("+10.00%").width : 0,
  });
  const plotW = w - padL - padR;
  const timeSpan = Math.max(window.end - window.start, 1);
  // The minute under the crosshair, found before the layout so the desk's readout strip can
  // reserve as many lines as its fields need.
  const pointed =
    cursor && (cursor.keyboard || (cursor.x >= padL && cursor.x <= w - padR))
      ? (() => {
          const time = window.start + Math.min(1, Math.max(0, (cursor.x - padL) / plotW)) * timeSpan;
          return isCandles
            ? nearestTimePoint(bars, time - (interval ? interval / 2 : 0))
            : nearestTimePoint(points, time);
        })()
      : undefined;
  const focus =
    deskChart && pointed
      ? "c" in pointed
        ? pointed
        : (bars.find((bar) => closeAt(bar.t) === pointed.t && bar.c === pointed.p) ??
          bars.find((bar) => closeAt(bar.t) === pointed.t))
      : undefined;
  // The desk draws its readout in a strip above the plot, so it never covers the line or axis text.
  // On narrow screens the strip wraps onto more lines rather than dropping fields. A narrow chart (the phone's 江波圖
  // beside its 五檔, 2026-11-06) leaves out the change the quote above says, names the EMAs by period and uses the
  // strip's whole width, so it stays two lines.
  const compactReadout = deskChart && w < 300;
  const readoutLeft = compactReadout ? 4 : padL;
  const readoutGap = compactReadout ? 10 : 14;
  const readoutStep = c.fontSize + 6;
  const readoutLinesFor = (bar: Bar | undefined) =>
    bar
      ? wrapReadout(
          [
            ...terminalReadout({
              bar,
              previousClose: opt.prev,
              candles: isCandles,
              intervalSeconds: interval ?? 60,
              withVolume: opt.showVolume === true && opt.showVolumeReadout !== false,
              compact: compactReadout,
            }),
            ...emaReadout(emaAt.get(bar.t) ?? [], { compact: compactReadout }),
          ],
          (text) => ctx.measureText(text).width,
          w - 4 - readoutLeft,
          readoutGap,
        )
      : [];
  const readoutLines = deskChart ? readoutLinesFor(focus ?? bars.at(-1)) : [];
  // Also reserve the latest minute's lines, so pointing at a minute rarely resizes the plot.
  const readoutRows = deskChart
    ? Math.max(1, readoutLines.length, focus ? readoutLinesFor(bars.at(-1)).length : 0)
    : 0;
  const infoH = deskChart ? readoutRows * readoutStep + 4 : 0;
  const padT = deskChart ? infoH + 6 : c.fontSize;
  const axisH = c.fontSize + 12;
  const volH = opt.showVolume ? Math.max(32, h * 0.21) : 0;
  const plotH = h - padT - axisH - volH - 4;
  if (plotW < 15 || plotH < 20) return;
  const values = [
    opt.prev,
    current,
    opt.open ?? opt.prev,
    opt.cost,
    opt.poc,
    ...(opt.variant === "jiangbo" && !opt.range ? [opt.high, opt.low] : []),
    ...bars.flatMap((bar) => [bar.h, bar.l]),
    ...points.map((point) => point.p),
    ...(opt.levels ?? []).map((level) => level.price),
    ...(deskChart && opt.showAverage ? bars.map((bar) => bar.a) : []),
    ...emaLines.flatMap((line) => line.points.map((point) => point.v)),
  ].filter((price): price is number => price !== undefined && Number.isFinite(price) && price > 0);
  const high = Math.max(...values);
  const low = Math.min(...values);
  const legacySpan = Math.max((high - low) * 1.16, Math.abs(opt.prev) * 0.003, isIndex ? 40 : 0.05);
  const range =
    band ??
    (deskChart
      ? isCandles
        ? candlePriceRange(high, low, opt.prev)
        : jiangboPriceRange(opt.prev, high, low)
      : { min: (high + low - legacySpan) / 2, max: (high + low + legacySpan) / 2 });
  const max = range.max;
  const span = range.max - range.min;
  const yOf = (price: number) => padT + ((max - price) / span) * plotH;
  const xOf = (time: number) => padL + ((time - window.start) / timeSpan) * plotW;
  const candleTime = (bar: Bar) => bar.t + (interval ? interval / 2 : 0);
  const plotBottom = padT + plotH;
  // The last-price tag sits in the right gutter; percent labels it would cover are skipped.
  const tagHeight = c.fontSize + 8;
  const tagY = Math.min(plotBottom - tagHeight / 2, Math.max(padT + tagHeight / 2, yOf(current)));
  ctx.font = font;
  ctx.lineWidth = cssPixels(gridPixels);
  // 模擬: a faint mark under everything in the plot's bottom right corner, so a picture of the desk is never taken
  // for a broker's chart. It stays clear of the middle, where 昨 and the latest price's dashes run at ±10%.
  if (deskChart) {
    ctx.save();
    ctx.globalAlpha = 0.1;
    ctx.fillStyle = c.fg;
    ctx.textAlign = "right";
    ctx.textBaseline = "bottom";
    ctx.font = `600 ${Math.round(Math.min(plotH * 0.14, plotW * 0.12, 44))}px ${c.font}`;
    ctx.fillText("模擬", padL + plotW - 8, padT + plotH - 6);
    ctx.restore();
  }
  ctx.strokeStyle = c.grid;
  ctx.fillStyle = c.muted;
  ctx.textBaseline = "middle";
  ctx.textAlign = "right";
  const gridLeft = snapEdge(padL, sx);
  const gridRight = snapEdge(w - padR, sx);
  const gridTop = snapEdge(padT, sy);
  const gridBottom = snapEdge(h - axisH, sy);
  const fittedRows = Math.max(2, Math.min(5, Math.floor(plotH / (c.fontSize * 2.6))));
  // An even count puts the previous close (0.00%) on the middle grid line of the intraday chart.
  // The ±10% band has 2% steps when the plot is tall enough, 5% steps otherwise; a zoomed band whole small steps.
  const rows = band
    ? bandGridRows(opt.priceBand!, plotH, c.fontSize)
    : deskChart && !isCandles
      ? Math.max(2, fittedRows - (fittedRows % 2))
      : fittedRows;
  for (let i = 0; i <= rows; i++) {
    const price = max - (span * i) / rows;
    const y = yOf(price);
    ctx.beginPath();
    ctx.moveTo(gridLeft, hRule(y, gridPixels));
    ctx.lineTo(gridRight, hRule(y, gridPixels));
    ctx.stroke();
    // The 江波 band's middle line is the previous close: 「昨」 and its price in the tape colour.
    const prevRow = band !== null && i * 2 === rows;
    if (prevRow) ctx.fillStyle = c.tape;
    ctx.fillText(prevRow ? prevAxisText : label(price), snapEdge(padL - 7, sx), snapEdge(y, sy));
    if (prevRow) ctx.fillStyle = c.muted;
    if (terminal && clearsPriceTag(y, tagY, tagHeight, c.fontSize)) {
      ctx.textAlign = "left";
      ctx.fillText(formatPercentChange(price, opt.prev), snapEdge(w - padR + 8, sx), snapEdge(y, sy));
      ctx.textAlign = "right";
    }
  }
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  const labelWidth = ctx.measureText("09:00").width;
  for (const time of timeAxisTicks(window.start, window.end, plotW, labelWidth)) {
    const x = xOf(time);
    ctx.beginPath();
    ctx.moveTo(vRule(x, gridPixels), gridTop);
    ctx.lineTo(vRule(x, gridPixels), gridBottom);
    ctx.stroke();
    // Keep the first label inside the canvas instead of letting the left edge crop it.
    const labelX = Math.max(x, labelWidth / 2 + 1);
    ctx.fillText(formatTime(time).slice(0, 5), snapEdge(labelX, sx), snapEdge(h - axisH + 4, sy));
  }

  // The desk's in-plot labels are placed together, so no two overlap (昨・開・低 2575 when they meet).
  // 漲停／跌停 are drawn under the price and EMA lines, so a price at the limit stays visible; the
  // others over them, except in the 江波 view, where every label is under the lines.
  const lineHeight = c.fontSize + 4;
  // The latest session average, from the source's own bar.a (the desk never derives one).
  const averageNow =
    deskChart && opt.showAverage
      ? bars.filter((bar) => typeof bar.a === "number" && Number.isFinite(bar.a)).at(-1)?.a
      : undefined;
  let labelLayers = chartLabelLayers([]);
  if (deskChart) {
    // At ±10% a flat line hugs the previous close: its 昨 label is in the gutter, where it covers nothing.
    const labels: ChartLabel[] = band
      ? []
      : [
          { key: "prev", text: "昨", price: opt.prev, priceText: label(opt.prev), color: c.tape, x: padL + 4, anchor: "start", y: yOf(opt.prev) },
        ];
    if (opt.open && !band)
      labels.push({ key: "open", text: "開", price: opt.open, priceText: label(opt.open), color: c.muted, x: padL + 4, anchor: "start", y: yOf(opt.open) });
    // At ±10% the price hugs its average too, and a 均 label at the left edge would hide the line's first minutes
    // (a phone's first twenty): the readout above the chart names 均 and its value.
    if (averageNow !== undefined && !band)
      labels.push({ key: "average", text: "均", price: averageNow, priceText: averageNow.toFixed(2), color: c.vwap, x: padL + 4, anchor: "start", y: yOf(averageNow) });
    if (limitsShown)
      labels.push(
        ...limitChartLabels(opt.prev, { x: padL + 4, lineHeight, up: c.up, down: c.down, yOf, priceText: label }),
      );
    // 高／低 would sit in the crowded centre of the ±10% band; the quote table still lists them.
    const extremes = band ? null : sessionExtremes(bars);
    if (extremes && extremes.high.p > extremes.low.p) {
      const at = (point: TickPt) => xOf(point.t + (interval ? interval / 2 : 0));
      labels.push(
        { key: "high", text: "高", price: extremes.high.p, priceText: label(extremes.high.p), color: c.up, x: at(extremes.high), anchor: "center", y: yOf(extremes.high.p) - lineHeight },
        { key: "low", text: "低", price: extremes.low.p, priceText: label(extremes.low.p), color: c.down, x: at(extremes.low), anchor: "center", y: yOf(extremes.low.p) + lineHeight },
      );
    }
    (opt.swingHighs ?? [])
      .filter((point) => point.confirmedAt <= window.dataEnd && point.t >= window.start && point.t <= window.dataEnd)
      .forEach((point, index) => {
        const y = yOf(point.p);
        const above = y - padT >= lineHeight;
        labels.push({ key: `swing-${index}`, text: "前高", price: point.p, priceText: label(point.p), color: c.warn, x: w - padR - 4, anchor: "end", y: above ? y - lineHeight / 2 - 1 : y + lineHeight / 2 + 1 });
      });
    labels.push(
      ...levelChartLabels((opt.levels ?? []).map((level) => ({ ...level, color: level.tone && c[level.tone] })), {
        x: w - padR - 4, top: padT, lineHeight, color: c.warn, yOf, priceText: label,
      }),
    );
    ctx.save();
    ctx.font = font;
    // The 三關價 labels yield to every other label: left out where they would crowd 成本, 停利, 停損 or 前高.
    const placed = placeChartLabels(
      labels,
      { left: padL + 2, right: w - padR - 2, top: padT, bottom: plotBottom },
      (text) => ctx.measureText(text).width,
      lineHeight,
      { fit: opt.fitLabels === true },
    );
    ctx.restore();
    labelLayers = chartLabelLayers(placed, { band: band !== null });
  }
  // Runs draw() with the under labels' boxes (漲停／跌停; every label at ±10% and 放大) cut out of the clip, when there
  // are any. Not a 三關價 label's: it yields, so 成本, 停利, 停損 and 前高 run through it.
  const cutOut = labelsToKeepClear(labelLayers.under);
  const clearOfUnderLabels = (draw: () => void) => {
    if (!cutOut.length) return draw();
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    for (const item of cutOut) ctx.rect(item.left, item.y - lineHeight / 2, item.width, lineHeight);
    ctx.clip("evenodd");
    draw();
    ctx.restore();
  };
  const drawLabels = (items: readonly PlacedChartLabel[]) => {
    if (!items.length) return;
    ctx.save();
    ctx.font = font;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    for (const item of items) {
      const left = snapEdge(item.left, sx);
      const top = snapEdge(item.y - lineHeight / 2, sy);
      ctx.fillStyle = c.bg;
      ctx.fillRect(left, top, snapEdge(item.left + item.width, sx) - left, snapEdge(item.y + lineHeight / 2, sy) - top);
      let x = item.left + LABEL_PADDING;
      item.parts.forEach((part, index) => {
        const text = index ? `・${part.text}` : part.text;
        ctx.fillStyle = part.color;
        ctx.fillText(text, snapEdge(x, sx), snapEdge(item.y, sy));
        x += ctx.measureText(text).width;
      });
      ctx.fillStyle = item.parts[0]!.color;
      ctx.fillText(` ${item.priceText}`, snapEdge(x, sx), snapEdge(item.y, sy));
    }
    ctx.restore();
  };

  // Every time-based layer is clipped, including volume, indicators and events.
  ctx.save();
  ctx.beginPath();
  ctx.rect(padL, padT, plotW, plotH);
  ctx.clip();
  const reference = (price: number | undefined, color: string, dash: number[]) => {
    if (price === undefined || !Number.isFinite(price) || price <= 0) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = cssPixels(hairline);
    ctx.setLineDash(deviceDashPattern(dash, sx));
    ctx.beginPath();
    ctx.moveTo(gridLeft, hRule(yOf(price)));
    ctx.lineTo(gridRight, hRule(yOf(price)));
    ctx.stroke();
    ctx.restore();
  };
  if (limitsShown) {
    // 漲停／跌停 at the real limit prices, just inside the ±10% frame.
    ctx.save();
    ctx.globalAlpha = 0.7;
    ctx.lineWidth = cssPixels(hairline);
    for (const [price, color] of [
      [limitUp(opt.prev), c.up],
      [limitDown(opt.prev), c.down],
    ] as const) {
      if (!(price > 0)) continue;
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.moveTo(gridLeft, hRule(yOf(price)));
      ctx.lineTo(gridRight, hRule(yOf(price)));
      ctx.stroke();
    }
    ctx.restore();
  }
  // 三關價 (2026-12-06): dash-dot hairlines in their own colour, apart from every other line's dashes, drawn under the
  // price line, the candles and the labels, so the price always shows over them. Square ends keep the dashes sharp.
  const drawGates = () => {
    if (!terminal) return;
    for (const level of opt.levels ?? []) {
      if (level.tone !== "gate") continue;
      ctx.save();
      ctx.lineCap = "butt";
      ctx.strokeStyle = c.gate;
      ctx.lineWidth = cssPixels(hairline);
      ctx.setLineDash(deviceDashPattern([8, 3, 2, 3], sx));
      ctx.beginPath();
      ctx.moveTo(snapEdge(padL, sx), hRule(yOf(level.price)));
      ctx.lineTo(gridRight, hRule(yOf(level.price)));
      ctx.stroke();
      ctx.restore();
    }
  };
  reference(opt.prev, c.tape, [4, 4]);
  if (terminal) reference(current, current >= opt.prev ? c.up : c.down, [2, 5]);
  let vwapNow = current;
  // EMA lines: 1.25px, broken where minutes are missing, like the price line.
  const drawEma = (x: (time: number) => number) => {
    if (!emaLines.length) return;
    ctx.save();
    ctx.lineWidth = 1.25;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.setLineDash([]);
    for (const line of emaLines) {
      ctx.strokeStyle = line.color;
      for (const run of lineRuns(line.points, interval ?? 60)) {
        if (run.length < 2) continue;
        ctx.beginPath();
        run.forEach((point, at) =>
          at ? ctx.lineTo(x(point.t), yOf(point.v)) : ctx.moveTo(x(point.t), yOf(point.v)),
        );
        ctx.stroke();
      }
    }
    ctx.restore();
  };
  if (!isIndex) {
    if (!band) reference(opt.open, c.muted, [2, 4]);
    reference(opt.cost, c.warn, [6, 3]);
    reference(opt.poc, c.vol, [1, 4]);
  }
  if (deskChart) {
    // The desk draws only the source's own session average (bar.a); it never derives one.
    if (opt.showAverage) {
      ctx.save();
      ctx.strokeStyle = c.vwap;
      ctx.lineWidth = cssPixels(hairline);
      ctx.lineJoin = "round";
      ctx.beginPath();
      let begun = false;
      for (const bar of bars) {
        if (typeof bar.a !== "number" || !Number.isFinite(bar.a)) continue;
        const x = xOf(isCandles ? candleTime(bar) : closeAt(bar.t));
        if (begun) ctx.lineTo(x, yOf(bar.a));
        else ctx.moveTo(x, yOf(bar.a));
        begun = true;
      }
      ctx.stroke();
      ctx.restore();
    }
  } else if (!isIndex && opt.showAverage !== false) {
    // Accumulate existing session bars before the window to retain the same VWAP definition.
    let weighted = 0;
    let volume = 0;
    let begun = false;
    ctx.beginPath();
    ctx.strokeStyle = c.vwap;
    ctx.lineWidth = 1.25;
    for (const bar of opt.bars) {
      if (bar.t + (interval ?? 0) > barWindow.dataEnd || ![bar.t, bar.c, bar.v].every(Number.isFinite))
        continue;
      weighted += bar.c * bar.v;
      volume += bar.v;
      vwapNow = volume > 0 ? weighted / volume : bar.c;
      if (bar.t < window.start) continue;
      const x = xOf(closeAt(bar.t));
      const y = yOf(vwapNow);
      if (!begun) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      begun = true;
    }
    ctx.stroke();
  }
  ctx.save();
  ctx.setLineDash(deviceDashPattern([2, 4], sy));
  ctx.strokeStyle = c.grid;
  ctx.lineWidth = cssPixels(hairline);
  for (const time of opt.newsAt ?? []) {
    if (time < window.start || time > window.dataEnd) continue;
    const x = vRule(xOf(time));
    ctx.beginPath();
    ctx.moveTo(x, gridTop);
    ctx.lineTo(x, snapEdge(plotBottom, sy));
    ctx.stroke();
  }
  ctx.restore();
  const barWidth = deskChart
    ? candleBodyWidth(plotW, timeSpan)
    : Math.min(minuteColumnWidth(plotW, timeSpan), terminal ? 7 : Infinity);
  if (isCandles) {
    // The 三關價 and their labels (the only labels under the candles here) first, so no candle is hidden.
    drawGates();
    drawLabels(labelLayers.under);
    // Wicks and bodies are filled rectangles on whole device pixels, so every candle has the
    // same crisp edges and no neighbour looks thicker than the next.
    const wickWidth = hairline / sx;
    const minHeight = hairline / sy;
    for (const bar of bars) {
      ctx.fillStyle = bar.c >= bar.o ? c.up : c.down;
      const column = snapColumn(xOf(candleTime(bar)), barWidth, sx, hairline);
      const wickTop = snapEdge(yOf(bar.h), sy);
      const wickBottom = snapEdge(yOf(bar.l), sy);
      ctx.fillRect(
        column.center - wickWidth / 2,
        wickTop,
        wickWidth,
        Math.max(minHeight, wickBottom - wickTop),
      );
      if (bar.o === bar.c) {
        ctx.fillRect(column.left, hRule(yOf(bar.o)) - minHeight / 2, column.width, minHeight);
      } else {
        const top = snapEdge(Math.min(yOf(bar.o), yOf(bar.c)), sy);
        const bottom = snapEdge(Math.max(yOf(bar.o), yOf(bar.c)), sy);
        ctx.fillRect(column.left, top, column.width, Math.max(minHeight, bottom - top));
      }
    }
    const marked = opt.markT === undefined ? undefined : bars.find((bar) => bar.t === opt.markT);
    if (marked) {
      // The daily question's moment: a thin frame around that one candle.
      const column = snapColumn(xOf(candleTime(marked)), barWidth, sx, hairline);
      const gap = 3;
      const left = snapEdge(column.left - gap, sx);
      const right = snapEdge(column.left + column.width + gap, sx);
      const top = snapEdge(yOf(marked.h) - gap, sy);
      const bottom = snapEdge(yOf(marked.l) + gap, sy);
      ctx.save();
      ctx.strokeStyle = c.fg;
      ctx.lineWidth = cssPixels(hairline);
      ctx.setLineDash([]);
      ctx.strokeRect(left, top, right - left, bottom - top);
      ctx.restore();
    }
    drawEma((time) => xOf(time + (interval ? interval / 2 : 0)));
  } else {
    const runs = isIndex ? [{ above: true, points }] : splitPriceLine(points, opt.prev, interval);
    if (terminal && !isIndex) {
      // Shade between each run and the previous close; the colour follows the run's side.
      const base = yOf(opt.prev);
      ctx.save();
      ctx.globalAlpha = 0.16;
      for (const run of runs) {
        if (run.points.length < 2) continue;
        ctx.fillStyle = run.above ? c.up : c.down;
        ctx.beginPath();
        ctx.moveTo(xOf(run.points[0]!.t), base);
        for (const point of run.points) ctx.lineTo(xOf(point.t), yOf(point.p));
        ctx.lineTo(xOf(run.points.at(-1)!.t), base);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
    // The 三關價 over the shading, under the labels, the EMA and the price line.
    drawGates();
    // The 江波 view's labels (漲停／跌停, 前高, levels; the line chart only) go over the shading and under the EMA
    // and price lines, so the price stays visible at the limit, at a 前高 and anywhere else.
    drawLabels(labelLayers.under);
    // Under the price line, so the price stays on top.
    drawEma((time) => xOf(closeAt(time)));
    ctx.lineWidth = terminal ? 1.5 : 2;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    for (const run of runs) {
      ctx.strokeStyle = isIndex ? c.tape : run.above ? c.up : c.down;
      ctx.beginPath();
      run.points.forEach((point, i) => {
        if (i) ctx.lineTo(xOf(point.t), yOf(point.p));
        else ctx.moveTo(xOf(point.t), yOf(point.p));
      });
      ctx.stroke();
    }
    const point = points.at(-1);
    if (point) {
      ctx.fillStyle = isIndex ? c.tape : point.p >= opt.prev ? c.up : c.down;
      ctx.beginPath();
      ctx.arc(xOf(point.t), yOf(point.p), 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // 過前高: an amber point-down mark over the close of the breakout minute, and its name in an amber tag above it, or
  // beside or under it when that would cover an in-plot label (前高 at the right edge), a triangle or another tag; with
  // no room anywhere the triangle stands alone (2026-11-29, class 12/1).
  const breakoutMarks = isIndex
    ? []
    : inChartWindow(opt.breakouts ?? [], window)
        .slice(0, 8)
        .map((mark) => ({
          x: xOf(isCandles ? mark.t + (interval ? interval / 2 : 0) : closeAt(mark.t)),
          y: yOf(mark.p),
        }));
  if (breakoutMarks.length) {
    ctx.save();
    ctx.font = `600 ${c.fontSize}px ${c.font}`;
    const text = "過前高";
    // The newest breakout is placed first, so it is the one that keeps its tag when they crowd.
    const tags = placeBreakoutTags(
      [...breakoutMarks].reverse(),
      { width: ctx.measureText(text).width + 8, height: c.fontSize + 5 },
      // The 三關價 labels yield: a tag goes over one rather than move or be left out.
      labelsToKeepClear([...labelLayers.under, ...labelLayers.over]).map((item) => placedLabelRect(item, lineHeight)),
      { left: padL, right: w - padR, top: padT, bottom: plotBottom },
    ).reverse();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    breakoutMarks.forEach(({ x, y }, index) => {
      ctx.fillStyle = c.warn;
      ctx.beginPath();
      ctx.moveTo(x, y - BREAKOUT_TRIANGLE.tip);
      ctx.lineTo(x - BREAKOUT_TRIANGLE.half, y - BREAKOUT_TRIANGLE.base);
      ctx.lineTo(x + BREAKOUT_TRIANGLE.half, y - BREAKOUT_TRIANGLE.base);
      ctx.closePath();
      ctx.fill();
      const tag = tags[index];
      if (!tag) return;
      const left = snapEdge(tag.left, sx);
      const top = snapEdge(tag.top, sy);
      ctx.fillRect(left, top, snapEdge(left + tag.width, sx) - left, snapEdge(top + tag.height, sy) - top);
      ctx.fillStyle = c.bg;
      ctx.fillText(text, left + tag.width / 2, top + tag.height / 2);
    });
    ctx.restore();
  }
  // Dashed levels (昨高 and the like, 前高) skip the 漲停／跌停 labels' boxes, so those labels stay readable.
  clearOfUnderLabels(() => {
    if (terminal) {
      // What is drawn, for checks that cannot read the canvas: 「成本 1462.50|停利 1485」.
      ctx.canvas.dataset.levels = (opt.levels ?? [])
        .map((level) => `${level.label} ${level.priceText ?? label(level.price)}`)
        .join("|");
      for (const level of opt.levels ?? []) {
        // The 三關價 are drawn under the price line (drawGates).
        if (level.tone === "gate") continue;
        const y = hRule(yOf(level.price));
        ctx.save();
        ctx.lineCap = "butt";
        ctx.strokeStyle = level.tone ? c[level.tone] : c.warn;
        ctx.lineWidth = cssPixels(hairline);
        ctx.setLineDash(level.solid ? [] : deviceDashPattern([5, 4], sx));
        ctx.beginPath();
        ctx.moveTo(snapEdge(padL, sx), y);
        ctx.lineTo(gridRight, y);
        ctx.stroke();
        ctx.restore();
      }
    }
    // These are minute-high intervals; the exact trade second is not in a Bar.
    for (const [index, highPoint] of (opt.swingHighs ?? []).entries()) {
      if (
        highPoint.confirmedAt > window.dataEnd ||
        highPoint.t < window.start ||
        highPoint.t > window.dataEnd
      )
        continue;
      if (terminal) {
        // Desk style: a dashed level from the confirmed high to the right edge; its "前高" label is
        // placed with the other in-plot labels below.
        const y = hRule(yOf(highPoint.p));
        ctx.save();
        // The price line above set round caps in this scope; dashes need square ends to stay sharp.
        ctx.lineCap = "butt";
        ctx.strokeStyle = c.warn;
        ctx.lineWidth = cssPixels(hairline);
        ctx.setLineDash(deviceDashPattern([5, 4], sx));
        ctx.beginPath();
        // Start on a pixel edge so every dash begins and ends on whole device pixels.
        ctx.moveTo(snapEdge(xOf(highPoint.t + (interval ? interval / 2 : 0)), sx), y);
        ctx.lineTo(gridRight, y);
        ctx.stroke();
        ctx.restore();
        continue;
      }
      const x = xOf(highPoint.t);
      const y = yOf(highPoint.p);
      const endX = xOf(Math.min(highPoint.t + 60, window.dataEnd));
      const color = index === 0 && opt.swingHighs?.length === 2 ? c.vwap : c.warn;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(endX, y);
      ctx.stroke();
      const radius = c.fontSize * 0.7 + 3;
      const badgeX = Math.min(w - padR - radius, Math.max(padL + radius, (x + endX) / 2));
      const badgeY = Math.max(padT + radius, y - radius - 5 - index * radius * 2);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(badgeX, badgeY + radius);
      ctx.lineTo((x + endX) / 2, y);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(badgeX, badgeY, radius, 0, Math.PI * 2);
      ctx.fillStyle = c.bg;
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(opt.swingHighs?.length === 2 ? String(index + 1) : "高", badgeX, badgeY);
      ctx.restore();
    }
  });
  ctx.restore();
  drawLabels(labelLayers.over);

  // The learner's fills: a buy points up from under its price, a sell down from over it. The desk draws them larger,
  // outlined in the background colour and over the levels (a buy's tip is at about its 成本), so a holding's entry
  // is seen on the line (2026-11-04, the owner). Drawn last, over the labels and 過前高 tags too, clipped to the plot
  // (2026-11-29: a label's box hid a fill under it).
  ctx.save();
  ctx.beginPath();
  ctx.rect(padL, padT, plotW, plotH);
  ctx.clip();
  const fillHalf = terminal ? 6 : 4;
  const fillTall = terminal ? 10 : 7;
  for (const fill of inChartWindow(opt.fills ?? [], window).slice(0, 48)) {
    if (isIndex) break;
    const x = xOf(fill.t);
    const y = yOf(fill.p);
    const dir = fill.side === "buy" ? 1 : -1;
    ctx.save();
    ctx.fillStyle = fill.side === "buy" ? c.up : c.down;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - fillHalf, y + dir * fillTall);
    ctx.lineTo(x + fillHalf, y + dir * fillTall);
    ctx.closePath();
    if (terminal) {
      ctx.strokeStyle = c.bg;
      ctx.lineWidth = 1.5;
      ctx.lineJoin = "round";
      ctx.setLineDash([]);
      ctx.stroke();
    }
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();

  if (opt.showVolume) {
    // On the desk a 09:00 call auction that dwarfs every later minute is cut at the top (volumeScale).
    const scale = deskChart
      ? volumeScale(bars)
      : { max: Math.max(1, ...bars.map((bar) => bar.v)), clipOpening: false };
    const base = h - axisH;
    ctx.save();
    ctx.beginPath();
    ctx.rect(padL, plotBottom + 4, plotW, volH - 4);
    ctx.clip();
    const closeBefore = new Map<number, number>();
    opt.bars.forEach((bar, index) => closeBefore.set(bar.t, index ? opt.bars[index - 1]!.c : opt.prev));
    for (const bar of bars) {
      const height = Math.min(volH - 8, (Math.max(0, bar.v) / scale.max) * (volH - 8));
      if (deskChart) {
        const tone = volumeTone(bar.c, closeBefore.get(bar.t) ?? opt.prev);
        ctx.fillStyle = tone === "up" ? c.up : tone === "down" ? c.down : c.muted;
      } else
        ctx.fillStyle = isIndex
          ? c.vol
          : (isCandles ? bar.c >= bar.o : bar.c >= opt.prev)
            ? c.up
            : c.down;
      ctx.globalAlpha = 0.8;
      const column = snapColumn(xOf(candleTime(bar)), barWidth, sx, hairline);
      const top = snapEdge(base - height, sy);
      ctx.fillRect(column.left, top, column.width, Math.max(0, snapEdge(base, sy) - top));
      if (scale.clipOpening && bar === bars[0]) {
        // A gap across the cut 09:00 bar, just under its top: it is taller than the pane shows.
        ctx.globalAlpha = 1;
        ctx.fillStyle = c.bg;
        const gap = snapEdge(top + 4, sy);
        ctx.fillRect(column.left, gap, column.width, snapEdge(gap + 2, sy) - gap);
      }
    }
    ctx.restore();
    if (deskChart) {
      ctx.strokeStyle = c.grid;
      ctx.lineWidth = cssPixels(gridPixels);
      ctx.beginPath();
      ctx.moveTo(gridLeft, hRule(plotBottom + 2, gridPixels));
      ctx.lineTo(gridRight, hRule(plotBottom + 2, gridPixels));
      ctx.stroke();
    }
  }
  ctx.font = font;
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.fillStyle = current >= opt.prev ? c.up : c.down;
  const tagLeft = snapEdge(w - padR + 3, sx);
  const tagTop = snapEdge(tagY - tagHeight / 2, sy);
  ctx.fillRect(
    tagLeft,
    tagTop,
    snapEdge(w - 2, sx) - tagLeft,
    snapEdge(tagY + tagHeight / 2, sy) - tagTop,
  );
  ctx.fillStyle = c.bg;
  ctx.fillText(label(current), snapEdge(w - padR / 2 + 1, sx), snapEdge(tagY, sy));
  if (!deskChart) {
    const marks = [{ text: "昨", price: opt.prev, color: c.tape }];
    if (!isIndex) {
      if (opt.open) marks.push({ text: "開", price: opt.open, color: c.muted });
      if (bars.length && opt.showAverage !== false)
        marks.push({ text: "均", price: vwapNow, color: c.vwap });
      if (opt.cost) marks.push({ text: "成", price: opt.cost, color: c.warn });
      if (opt.poc) marks.push({ text: "堆", price: opt.poc, color: c.vol });
      if (opt.variant === "jiangbo" && !opt.range && opt.high > opt.low) {
        marks.push(
          { text: "壓", price: opt.high, color: c.up },
          { text: "撐", price: opt.low, color: c.down },
        );
      }
    }
    const visibleMarks = marks
      .map((mark) => ({ ...mark, y: yOf(mark.price) }))
      .sort((a, b) => a.y - b.y);
    const markGap = c.fontSize + 3;
    let lastMarkY = padT - markGap / 2;
    ctx.textAlign = "left";
    for (const mark of visibleMarks) {
      const y = Math.max(lastMarkY + markGap, mark.y - c.fontSize / 2);
      if (y > plotBottom - c.fontSize / 2) continue;
      ctx.fillStyle = mark.color;
      ctx.fillText(mark.text, snapEdge(padL + 4, sx), snapEdge(y, sy));
      lastMarkY = y;
    }
  }
  if (!points.length && !bars.length) {
    ctx.fillStyle = c.muted;
    ctx.textAlign = "center";
    ctx.fillText("此區間尚無資料", padL + plotW / 2, padT + plotH / 2);
  }

  if (pointed) {
    const point = pointed;
    const candle = "c" in point ? point : undefined;
    const price = candle ? candle.c : (point as TickPt).p;
    const x = xOf(candle ? candleTime(candle) : point.t);
    const y = yOf(price);
    ctx.save();
    ctx.strokeStyle = c.fg;
    ctx.lineWidth = cssPixels(hairline);
    ctx.setLineDash(deviceDashPattern([3, 3], Math.min(sx, sy)));
    ctx.beginPath();
    ctx.moveTo(vRule(x), gridTop);
    ctx.lineTo(vRule(x), gridBottom);
    ctx.moveTo(gridLeft, hRule(y));
    ctx.lineTo(gridRight, hRule(y));
    ctx.stroke();
    ctx.restore();
    if (!deskChart) {
      const intervalLabel = interval
        ? `${formatTime(candle ? point.t : point.t - interval).slice(0, 5)}–${formatTime(candle ? point.t + interval : point.t).slice(0, 5)}`
        : undefined;
      const fields = candle
        ? [
            intervalLabel ?? formatTime(point.t).slice(0, 5),
            `開 ${label(candle.o)}`,
            `高 ${label(candle.h)}`,
            `低 ${label(candle.l)}`,
            `收 ${label(candle.c)}`,
            ...(opt.showVolumeReadout !== false ? [`量 ${candle.v} 張`] : []),
          ]
        : [intervalLabel ?? formatTime(point.t), `${interval ? "收價" : "價格"} ${label(price)}`];
      ctx.font = font;
      const lines: string[] = [];
      let line = "";
      for (const field of fields) {
        const next = line ? `${line}  ${field}` : field;
        if (line && ctx.measureText(next).width > w - 32) {
          lines.push(line);
          line = field;
        } else line = next;
      }
      if (line) lines.push(line);
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      const boxWidth = Math.min(
        w - 16,
        Math.max(...lines.map((line) => ctx.measureText(line).width)) + 16,
      );
      const boxHeight = lines.length * (c.fontSize + 7) + 9;
      const boxX = Math.max(8, Math.min(w - boxWidth - 8, x - boxWidth / 2));
      const boxLeft = vRule(boxX);
      const boxTop = hRule(3);
      const boxRect = [
        boxLeft,
        boxTop,
        vRule(boxX + boxWidth) - boxLeft,
        hRule(3 + boxHeight) - boxTop,
      ] as const;
      ctx.fillStyle = c.bg;
      ctx.fillRect(...boxRect);
      ctx.strokeStyle = c.grid;
      ctx.lineWidth = cssPixels(hairline);
      ctx.strokeRect(...boxRect);
      ctx.fillStyle = c.fg;
      lines.forEach((line, i) =>
        ctx.fillText(
          line,
          snapEdge(boxX + 8, sx),
          snapEdge(8 + i * (c.fontSize + 7), sy),
          boxWidth - 16,
        ),
      );
      return fields.join("，");
    }
  }
  if (deskChart) {
    if (!readoutLines.length) return "";
    const tones: Record<ReadoutTone, string> = {
      muted: c.muted,
      fg: c.fg,
      up: c.up,
      down: c.down,
      average: c.vwap,
      emaFast: c.emaFast,
      emaSlow: c.emaSlow,
    };
    ctx.save();
    ctx.font = font;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    readoutLines.forEach((line, row) => {
      const y = 2 + row * readoutStep + readoutStep / 2;
      let x = readoutLeft;
      for (const field of line) {
        ctx.fillStyle = tones[field.tone];
        if (field.legend) {
          // A short swatch of the line's colour before its value.
          const left = snapEdge(x, sx);
          const top = snapEdge(y - 1, sy);
          ctx.fillRect(left, top, snapEdge(x + 10, sx) - left, snapEdge(y + 1, sy) - top);
          x += LEGEND_SWATCH;
        }
        ctx.fillText(field.text, snapEdge(x, sx), snapEdge(y, sy));
        x += ctx.measureText(field.text).width + readoutGap;
      }
    });
    ctx.restore();
    // Announce only what the viewer pointed at; the latest minute is already in the chart label.
    return focus ? readoutLines.flat().map((field) => field.text).join("，") : "";
  }
  return "";
}
