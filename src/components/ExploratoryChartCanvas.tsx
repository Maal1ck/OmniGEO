/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState, forwardRef } from 'react';
import {
  ChartConfig,
  ChartExportBg,
  ChartResult,
  formatMetricValue,
  getChartPalette,
} from '../core/edaEngine';

interface ExploratoryChartCanvasProps {
  config: ChartConfig;
  result: ChartResult;
  theme: 'light' | 'dark';
  exportBg?: ChartExportBg;
  compact?: boolean;
}

const VIEW_W = 880;
const VIEW_H = 500;

function niceTicks(minVal: number, maxVal: number, targetCount = 5): number[] {
  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) return [0, 1];
  if (minVal === maxVal) {
    const pad = minVal === 0 ? 1 : Math.abs(minVal) * 0.2;
    return [minVal - pad, minVal, minVal + pad];
  }
  const range = maxVal - minVal;
  const roughStep = range / Math.max(2, targetCount);
  const mag = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const norm = roughStep / mag;
  let step: number;
  if (norm <= 1) step = 1 * mag;
  else if (norm <= 2) step = 2 * mag;
  else if (norm <= 2.5) step = 2.5 * mag;
  else if (norm <= 5) step = 5 * mag;
  else step = 10 * mag;

  const start = Math.floor(minVal / step) * step;
  const end = Math.ceil(maxVal / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= end + step * 0.001; v += step) {
    ticks.push(Math.abs(v) < 1e-10 ? 0 : v);
    if (ticks.length > 12) break;
  }
  return ticks;
}

function truncateLabel(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(2, maxChars - 1))}…`;
}

export const ExploratoryChartCanvas = forwardRef<SVGSVGElement, ExploratoryChartCanvasProps>(
  ({ config, result, theme, exportBg = 'theme', compact = false }, ref) => {
    const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
    const [hoverCoords, setHoverCoords] = useState<{ x: number; y: number } | null>(null);

    const isLightSurface =
      exportBg === 'white' ||
      (exportBg === 'theme' && theme === 'light') ||
      (exportBg === 'transparent' && theme === 'light');

    const bgFill =
      exportBg === 'transparent'
        ? 'none'
        : exportBg === 'white'
          ? '#FFFFFF'
          : exportBg === 'dark'
            ? '#1C1C1C'
            : theme === 'light'
              ? '#FFFFFF'
              : '#1C1C1C';

    const ink = isLightSurface ? '#171717' : '#FFFFFF';
    const mutedInk = isLightSurface ? '#707070' : '#9A9A9A';
    const gridColor = isLightSurface ? '#EDEDED' : '#2E2E2E';
    const axisColor = isLightSurface ? '#C7C7C7' : '#404040';
    const surfaceStroke = isLightSurface ? '#DFDFDF' : '#2E2E2E';
    const palette = getChartPalette(config.paletteId);

    const hasTitle = Boolean(config.title.trim());
    const hasSubtitle = Boolean(config.subtitle.trim());
    const headerHeight = compact
      ? (hasTitle ? 40 : 18)
      : hasTitle && hasSubtitle
        ? 78
        : hasTitle || hasSubtitle
          ? 56
          : 26;

    const showLegendRow = config.showLegend && !compact && (
      result.chartType === 'pie' ||
      result.chartType === 'donut' ||
      result.chartType === 'scatter' ||
      result.categories.length > 0
    );

    const margin = useMemo(() => {
      if (result.chartType === 'horizontal_bar') {
        return {
          top: headerHeight + 12,
          right: config.showDataLabels ? 64 : 30,
          bottom: 58,
          left: compact ? 120 : 176,
        };
      }
      if (result.chartType === 'pie' || result.chartType === 'donut') {
        return { top: headerHeight + 12, right: 24, bottom: 28, left: 24 };
      }
      const needsRotatedX =
        (result.chartType === 'bar' ||
          result.chartType === 'line' ||
          result.chartType === 'area' ||
          result.chartType === 'histogram') &&
        result.categories.length > 6;
      return {
        top: headerHeight + 16,
        right: 34,
        bottom: needsRotatedX ? 96 : 64,
        left: 78,
      };
    }, [result.chartType, result.categories.length, headerHeight, config.showDataLabels, compact]);

    const plotW = VIEW_W - margin.left - margin.right;
    const plotH = VIEW_H - margin.top - margin.bottom;

    const empty =
      (result.chartType === 'scatter' && result.scatterPoints.length === 0) ||
      (result.chartType !== 'scatter' && result.categories.length === 0);

    const renderHeader = () => (
      <g>
        {hasTitle && (
          <text
            x={32}
            y={compact ? 26 : 36}
            fill={ink}
            fontFamily="Inter, Helvetica Neue, Arial, sans-serif"
            fontSize={compact ? 15 : 21}
            fontWeight={500}
            letterSpacing="-0.02em"
          >
            {truncateLabel(config.title.trim(), compact ? 52 : 68)}
          </text>
        )}
        {hasSubtitle && !compact && (
          <text
            x={32}
            y={hasTitle ? 58 : 34}
            fill={mutedInk}
            fontFamily="Inter, Helvetica Neue, Arial, sans-serif"
            fontSize={12.5}
          >
            {truncateLabel(config.subtitle.trim(), 96)}
          </text>
        )}
        {!compact && (
          <text
            x={VIEW_W - 32}
            y={34}
            textAnchor="end"
            fill={mutedInk}
            fontFamily="ui-monospace, Menlo, Monaco, Consolas, monospace"
            fontSize={10.5}
          >
            {result.isSampled
              ? `n = ${result.plottedRecords.toLocaleString()} (sampled)`
              : `n = ${result.plottedRecords.toLocaleString()}`}
          </text>
        )}
      </g>
    );

    const renderVerticalBarsOrLine = () => {
      const items = result.categories;
      const rawMax = Math.max(0, result.valueMax);
      const rawMin = Math.min(0, result.valueMin);
      const ticks = niceTicks(rawMin, rawMax === rawMin ? rawMin + 1 : rawMax, 5);
      const domainMin = ticks[0];
      const domainMax = ticks[ticks.length - 1];
      const domainSpan = domainMax - domainMin || 1;
      const yPos = (val: number) => margin.top + plotH - ((val - domainMin) / domainSpan) * plotH;
      const zeroY = yPos(0);

      const stepX = plotW / Math.max(1, items.length);
      const barW = Math.max(4, Math.min(64, stepX * (result.chartType === 'histogram' ? 0.92 : 0.68)));
      const rotateLabels = items.length > 6;
      const labelStep = items.length > 24 ? Math.ceil(items.length / 16) : 1;

      const linePath = items
        .map((d, i) => {
          const cx = margin.left + i * stepX + stepX / 2;
          const cy = yPos(d.value);
          return `${i === 0 ? 'M' : 'L'} ${cx.toFixed(1)} ${cy.toFixed(1)}`;
        })
        .join(' ');

      const areaPath =
        items.length > 0
          ? `${linePath} L ${(margin.left + (items.length - 1) * stepX + stepX / 2).toFixed(1)} ${zeroY.toFixed(1)} L ${(margin.left + stepX / 2).toFixed(1)} ${zeroY.toFixed(1)} Z`
          : '';

      const barColor = config.customColor || palette.colors[0];

      return (
        <g>
          {/* Gridlines & Y ticks */}
          {ticks.map((tick) => {
            const y = yPos(tick);
            return (
              <g key={tick}>
                {config.showGrid && (
                  <line
                    x1={margin.left}
                    y1={y}
                    x2={margin.left + plotW}
                    y2={y}
                    stroke={gridColor}
                    strokeWidth={1}
                    strokeDasharray={tick === 0 ? undefined : '3 3'}
                  />
                )}
                <text
                  x={margin.left - 10}
                  y={y + 4}
                  textAnchor="end"
                  fill={mutedInk}
                  fontFamily="IBM Plex Mono, monospace"
                  fontSize={10.5}
                >
                  {formatMetricValue(tick, 1)}
                </text>
              </g>
            );
          })}

          {/* Axes */}
          <line x1={margin.left} y1={margin.top} x2={margin.left} y2={margin.top + plotH} stroke={axisColor} strokeWidth={1} />
          <line x1={margin.left} y1={zeroY} x2={margin.left + plotW} y2={zeroY} stroke={axisColor} strokeWidth={1.2} />

          {/* Area fill */}
          {result.chartType === 'area' && (
            <path d={areaPath} fill={barColor} fillOpacity={isLightSurface ? 0.16 : 0.24} />
          )}

          {/* Bars */}
          {(result.chartType === 'bar' || result.chartType === 'histogram') &&
            items.map((d, i) => {
              const cx = margin.left + i * stepX + stepX / 2;
              const y = yPos(d.value);
              const top = Math.min(y, zeroY);
              const h = Math.max(1.5, Math.abs(zeroY - y));
              const isHovered = hoveredIdx === i;
              return (
                <g
                  key={i}
                  onMouseEnter={() => {
                    setHoveredIdx(i);
                    setHoverCoords({ x: cx, y: top });
                  }}
                  onMouseLeave={() => {
                    setHoveredIdx(null);
                    setHoverCoords(null);
                  }}
                  style={{ cursor: 'crosshair' }}
                >
                  <rect
                    x={cx - barW / 2}
                    y={top}
                    width={barW}
                    height={h}
                    rx={result.chartType === 'histogram' ? 1 : 3}
                    fill={d.color}
                    fillOpacity={hoveredIdx === null || isHovered ? 0.94 : 0.52}
                  />
                  {config.showDataLabels && items.length <= 20 && (
                    <text
                      x={cx}
                      y={d.value >= 0 ? top - 6 : top + h + 13}
                      textAnchor="middle"
                      fill={ink}
                      fontFamily="IBM Plex Mono, monospace"
                      fontSize={9.5}
                      fontWeight={600}
                    >
                      {formatMetricValue(d.value, 1)}
                    </text>
                  )}
                </g>
              );
            })}

          {/* Line / Area Stroke & Points */}
          {(result.chartType === 'line' || result.chartType === 'area') && (
            <g>
              <path
                d={linePath}
                fill="none"
                stroke={barColor}
                strokeWidth={2.5}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {items.map((d, i) => {
                const cx = margin.left + i * stepX + stepX / 2;
                const cy = yPos(d.value);
                const isHovered = hoveredIdx === i;
                return (
                  <g
                    key={i}
                    onMouseEnter={() => {
                      setHoveredIdx(i);
                      setHoverCoords({ x: cx, y: cy });
                    }}
                    onMouseLeave={() => {
                      setHoveredIdx(null);
                      setHoverCoords(null);
                    }}
                    style={{ cursor: 'crosshair' }}
                  >
                    <circle cx={cx} cy={cy} r={12} fill="transparent" />
                    <circle
                      cx={cx}
                      cy={cy}
                      r={isHovered ? 5.5 : items.length <= 28 ? 3.5 : 2}
                      fill={isLightSurface ? '#FFFFFF' : '#1c1c1c'}
                      stroke={barColor}
                      strokeWidth={2}
                    />
                    {config.showDataLabels && items.length <= 16 && (
                      <text
                        x={cx}
                        y={cy - 10}
                        textAnchor="middle"
                        fill={ink}
                        fontFamily="IBM Plex Mono, monospace"
                        fontSize={9.5}
                        fontWeight={600}
                      >
                        {formatMetricValue(d.value, 1)}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          )}

          {/* X-axis tick labels */}
          {items.map((d, i) => {
            if (i % labelStep !== 0) return null;
            const cx = margin.left + i * stepX + stepX / 2;
            const label = truncateLabel(d.label, rotateLabels ? 16 : 14);
            return rotateLabels ? (
              <text
                key={i}
                transform={`translate(${cx}, ${margin.top + plotH + 12}) rotate(-34)`}
                textAnchor="end"
                fill={mutedInk}
                fontFamily="Sora, sans-serif"
                fontSize={10}
              >
                {label}
              </text>
            ) : (
              <text
                key={i}
                x={cx}
                y={margin.top + plotH + 20}
                textAnchor="middle"
                fill={mutedInk}
                fontFamily="Sora, sans-serif"
                fontSize={10.5}
              >
                {label}
              </text>
            );
          })}

          {/* Axis Titles */}
          <text
            x={margin.left + plotW / 2}
            y={VIEW_H - 16}
            textAnchor="middle"
            fill={ink}
            fontFamily="Sora, sans-serif"
            fontSize={11.5}
            fontWeight={600}
          >
            {result.xLabel}
          </text>
          <text
            transform={`translate(22, ${margin.top + plotH / 2}) rotate(-90)`}
            textAnchor="middle"
            fill={ink}
            fontFamily="Sora, sans-serif"
            fontSize={11.5}
            fontWeight={600}
          >
            {result.yLabel}
          </text>
        </g>
      );
    };

    const renderHorizontalBars = () => {
      const items = result.categories;
      const rawMax = Math.max(0, result.valueMax);
      const rawMin = Math.min(0, result.valueMin);
      const ticks = niceTicks(rawMin, rawMax === rawMin ? rawMin + 1 : rawMax, 5);
      const domainMin = ticks[0];
      const domainMax = ticks[ticks.length - 1];
      const domainSpan = domainMax - domainMin || 1;
      const xPos = (val: number) => margin.left + ((val - domainMin) / domainSpan) * plotW;
      const zeroX = xPos(0);

      const stepY = plotH / Math.max(1, items.length);
      const barH = Math.max(6, Math.min(34, stepY * 0.68));

      return (
        <g>
          {ticks.map((tick) => {
            const x = xPos(tick);
            return (
              <g key={tick}>
                {config.showGrid && (
                  <line
                    x1={x}
                    y1={margin.top}
                    x2={x}
                    y2={margin.top + plotH}
                    stroke={gridColor}
                    strokeWidth={1}
                    strokeDasharray={tick === 0 ? undefined : '3 3'}
                  />
                )}
                <text
                  x={x}
                  y={margin.top + plotH + 18}
                  textAnchor="middle"
                  fill={mutedInk}
                  fontFamily="IBM Plex Mono, monospace"
                  fontSize={10.5}
                >
                  {formatMetricValue(tick, 1)}
                </text>
              </g>
            );
          })}

          <line x1={zeroX} y1={margin.top} x2={zeroX} y2={margin.top + plotH} stroke={axisColor} strokeWidth={1.2} />
          <line x1={margin.left} y1={margin.top + plotH} x2={margin.left + plotW} y2={margin.top + plotH} stroke={axisColor} strokeWidth={1} />

          {items.map((d, i) => {
            const cy = margin.top + i * stepY + stepY / 2;
            const x = xPos(d.value);
            const left = Math.min(x, zeroX);
            const w = Math.max(1.5, Math.abs(x - zeroX));
            const isHovered = hoveredIdx === i;
            return (
              <g
                key={i}
                onMouseEnter={() => {
                  setHoveredIdx(i);
                  setHoverCoords({ x: left + w, y: cy });
                }}
                onMouseLeave={() => {
                  setHoveredIdx(null);
                  setHoverCoords(null);
                }}
                style={{ cursor: 'crosshair' }}
              >
                <text
                  x={margin.left - 10}
                  y={cy + 3.5}
                  textAnchor="end"
                  fill={ink}
                  fontFamily="Sora, sans-serif"
                  fontSize={10.5}
                >
                  {truncateLabel(d.label, compact ? 15 : 22)}
                </text>
                <rect
                  x={left}
                  y={cy - barH / 2}
                  width={w}
                  height={barH}
                  rx={3}
                  fill={d.color}
                  fillOpacity={hoveredIdx === null || isHovered ? 0.94 : 0.5}
                />
                {config.showDataLabels && (
                  <text
                    x={d.value >= 0 ? left + w + 6 : left - 6}
                    y={cy + 3.5}
                    textAnchor={d.value >= 0 ? 'start' : 'end'}
                    fill={ink}
                    fontFamily="IBM Plex Mono, monospace"
                    fontSize={9.5}
                    fontWeight={600}
                  >
                    {formatMetricValue(d.value, 1)}
                  </text>
                )}
              </g>
            );
          })}

          <text
            x={margin.left + plotW / 2}
            y={VIEW_H - 16}
            textAnchor="middle"
            fill={ink}
            fontFamily="Sora, sans-serif"
            fontSize={11.5}
            fontWeight={600}
          >
            {result.yLabel}
          </text>
        </g>
      );
    };

    const renderPieOrDonut = () => {
      const items = result.categories.filter((d) => d.value > 0);
      const total = items.reduce((sum, d) => sum + d.value, 0) || 1;
      const showSideLegend = config.showLegend && !compact;
      const cx = showSideLegend ? VIEW_W * 0.34 : VIEW_W * 0.5;
      const cy = margin.top + plotH * 0.5;
      const radius = Math.min(showSideLegend ? plotW * 0.31 : plotW * 0.38, plotH * 0.44);
      const innerR = result.chartType === 'donut' ? radius * 0.56 : 0;

      let startAngle = -Math.PI / 2;
      const slices = items.map((d, idx) => {
        const angle = (d.value / total) * Math.PI * 2;
        const endAngle = startAngle + angle;
        const midAngle = startAngle + angle / 2;
        const largeArc = angle > Math.PI ? 1 : 0;

        const x1 = cx + Math.cos(startAngle) * radius;
        const y1 = cy + Math.sin(startAngle) * radius;
        const x2 = cx + Math.cos(endAngle) * radius;
        const y2 = cy + Math.sin(endAngle) * radius;

        let pathD: string;
        if (items.length === 1) {
          pathD = `M ${cx} ${cy - radius} A ${radius} ${radius} 0 1 1 ${cx - 0.01} ${cy - radius} Z`;
        } else if (innerR > 0) {
          const ix1 = cx + Math.cos(endAngle) * innerR;
          const iy1 = cy + Math.sin(endAngle) * innerR;
          const ix2 = cx + Math.cos(startAngle) * innerR;
          const iy2 = cy + Math.sin(startAngle) * innerR;
          pathD = `M ${x1} ${y1} A ${radius} ${radius} 0 ${largeArc} 1 ${x2} ${y2} L ${ix1} ${iy1} A ${innerR} ${innerR} 0 ${largeArc} 0 ${ix2} ${iy2} Z`;
        } else {
          pathD = `M ${cx} ${cy} L ${x1} ${y1} A ${radius} ${radius} 0 ${largeArc} 1 ${x2} ${y2} Z`;
        }

        const pct = (d.value / total) * 100;
        const lx = cx + Math.cos(midAngle) * (innerR > 0 ? (radius + innerR) / 2 : radius * 0.65);
        const ly = cy + Math.sin(midAngle) * (innerR > 0 ? (radius + innerR) / 2 : radius * 0.65);
        startAngle = endAngle;
        return { d, idx, pathD, pct, lx, ly };
      });

      return (
        <g>
          {slices.map(({ d, idx, pathD, pct, lx, ly }) => {
            const isHovered = hoveredIdx === idx;
            return (
              <g
                key={idx}
                onMouseEnter={() => {
                  setHoveredIdx(idx);
                  setHoverCoords({ x: lx, y: ly });
                }}
                onMouseLeave={() => {
                  setHoveredIdx(null);
                  setHoverCoords(null);
                }}
                style={{ cursor: 'pointer' }}
              >
                <path
                  d={pathD}
                  fill={d.color}
                  stroke={bgFill === 'none' ? '#FFFFFF' : bgFill}
                  strokeWidth={2}
                  fillOpacity={hoveredIdx === null || isHovered ? 0.96 : 0.55}
                />
                {config.showDataLabels && pct >= 5 && (
                  <text
                    x={lx}
                    y={ly + 4}
                    textAnchor="middle"
                    fill="#FFFFFF"
                    fontFamily="IBM Plex Mono, monospace"
                    fontSize={10.5}
                    fontWeight={700}
                  >
                    {pct.toFixed(0)}%
                  </text>
                )}
              </g>
            );
          })}

          {result.chartType === 'donut' && (
            <g>
              <text
                x={cx}
                y={cy - 4}
                textAnchor="middle"
                fill={ink}
                fontFamily="IBM Plex Mono, monospace"
                fontSize={compact ? 16 : 22}
                fontWeight={700}
              >
                {formatMetricValue(total, 1)}
              </text>
              <text
                x={cx}
                y={cy + 16}
                textAnchor="middle"
                fill={mutedInk}
                fontFamily="Sora, sans-serif"
                fontSize={11}
              >
                {result.yLabel}
              </text>
            </g>
          )}

          {showSideLegend && (
            <g transform={`translate(${VIEW_W * 0.6}, ${margin.top + 18})`}>
              {slices.slice(0, 12).map(({ d, idx, pct }) => (
                <g
                  key={idx}
                  transform={`translate(0, ${idx * 26})`}
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  style={{ cursor: 'pointer' }}
                >
                  <rect width={11} height={11} rx={2} y={-9} fill={d.color} />
                  <text x={18} y={0} fill={ink} fontFamily="Sora, sans-serif" fontSize={11.5}>
                    {truncateLabel(d.label, 24)}
                  </text>
                  <text
                    x={290}
                    y={0}
                    textAnchor="end"
                    fill={mutedInk}
                    fontFamily="IBM Plex Mono, monospace"
                    fontSize={10.5}
                  >
                    {formatMetricValue(d.value, 1)} ({pct.toFixed(1)}%)
                  </text>
                </g>
              ))}
              {slices.length > 12 && (
                <text x={0} y={12 * 26 + 4} fill={mutedInk} fontFamily="Sora, sans-serif" fontSize={10.5}>
                  +{slices.length - 12} more categories
                </text>
              )}
            </g>
          )}
        </g>
      );
    };

    const renderScatter = () => {
      const pts = result.scatterPoints;
      const xTicks = niceTicks(result.xMin, result.xMax, 6);
      const yTicks = niceTicks(result.valueMin, result.valueMax, 5);
      const xDomMin = xTicks[0];
      const xDomMax = xTicks[xTicks.length - 1];
      const yDomMin = yTicks[0];
      const yDomMax = yTicks[yTicks.length - 1];
      const xPos = (val: number) => margin.left + ((val - xDomMin) / (xDomMax - xDomMin || 1)) * plotW;
      const yPos = (val: number) => margin.top + plotH - ((val - yDomMin) / (yDomMax - yDomMin || 1)) * plotH;
      const dotColor = config.customColor || palette.colors[0];
      const trendColor = palette.colors[1] || '#24b47e';

      return (
        <g>
          {yTicks.map((t) => {
            const y = yPos(t);
            return (
              <g key={`y-${t}`}>
                {config.showGrid && (
                  <line x1={margin.left} y1={y} x2={margin.left + plotW} y2={y} stroke={gridColor} strokeDasharray="3 3" />
                )}
                <text x={margin.left - 10} y={y + 4} textAnchor="end" fill={mutedInk} fontFamily="IBM Plex Mono, monospace" fontSize={10.5}>
                  {formatMetricValue(t, 1)}
                </text>
              </g>
            );
          })}
          {xTicks.map((t) => {
            const x = xPos(t);
            return (
              <g key={`x-${t}`}>
                {config.showGrid && (
                  <line x1={x} y1={margin.top} x2={x} y2={margin.top + plotH} stroke={gridColor} strokeDasharray="3 3" />
                )}
                <text x={x} y={margin.top + plotH + 18} textAnchor="middle" fill={mutedInk} fontFamily="IBM Plex Mono, monospace" fontSize={10.5}>
                  {formatMetricValue(t, 1)}
                </text>
              </g>
            );
          })}

          <line x1={margin.left} y1={margin.top} x2={margin.left} y2={margin.top + plotH} stroke={axisColor} strokeWidth={1.2} />
          <line x1={margin.left} y1={margin.top + plotH} x2={margin.left + plotW} y2={margin.top + plotH} stroke={axisColor} strokeWidth={1.2} />

          {pts.map((p, i) => {
            const cx = xPos(p.x);
            const cy = yPos(p.y);
            const isHovered = hoveredIdx === i;
            return (
              <circle
                key={i}
                cx={cx}
                cy={cy}
                r={isHovered ? 6 : 3.6}
                fill={dotColor}
                fillOpacity={isHovered ? 1 : 0.65}
                stroke={isHovered ? ink : 'none'}
                strokeWidth={isHovered ? 1.5 : 0}
                onMouseEnter={() => {
                  setHoveredIdx(i);
                  setHoverCoords({ x: cx, y: cy });
                }}
                onMouseLeave={() => {
                  setHoveredIdx(null);
                  setHoverCoords(null);
                }}
                style={{ cursor: 'crosshair' }}
              />
            );
          })}

          {config.showTrendline && result.trendline && (
            <g>
              <line
                x1={xPos(result.trendline.xMin)}
                y1={yPos(result.trendline.slope * result.trendline.xMin + result.trendline.intercept)}
                x2={xPos(result.trendline.xMax)}
                y2={yPos(result.trendline.slope * result.trendline.xMax + result.trendline.intercept)}
                stroke={trendColor}
                strokeWidth={2}
                strokeDasharray="6 4"
              />
              {showLegendRow && (
                <text
                  x={margin.left + plotW - 6}
                  y={margin.top + 16}
                  textAnchor="end"
                  fill={trendColor}
                  fontFamily="IBM Plex Mono, monospace"
                  fontSize={11}
                  fontWeight={600}
                >
                  Trendline · R² = {result.trendline.rSquared.toFixed(3)}
                </text>
              )}
            </g>
          )}

          <text x={margin.left + plotW / 2} y={VIEW_H - 16} textAnchor="middle" fill={ink} fontFamily="Sora, sans-serif" fontSize={11.5} fontWeight={600}>
            {result.xLabel}
          </text>
          <text
            transform={`translate(22, ${margin.top + plotH / 2}) rotate(-90)`}
            textAnchor="middle"
            fill={ink}
            fontFamily="Sora, sans-serif"
            fontSize={11.5}
            fontWeight={600}
          >
            {result.yLabel}
          </text>
        </g>
      );
    };

    const renderTooltip = () => {
      if (hoveredIdx === null || !hoverCoords) return null;
      let line1 = '';
      let line2 = '';
      if (result.chartType === 'scatter') {
        const pt = result.scatterPoints[hoveredIdx];
        if (!pt) return null;
        line1 = `${result.xLabel}: ${formatMetricValue(pt.x, 3)}`;
        line2 = `${result.yLabel}: ${formatMetricValue(pt.y, 3)}`;
      } else {
        const d = result.categories[hoveredIdx];
        if (!d) return null;
        line1 = truncateLabel(d.label, 28);
        const total = result.valueSum || 1;
        const pct = result.chartType === 'pie' || result.chartType === 'donut'
          ? ` (${((d.value / total) * 100).toFixed(1)}%)`
          : '';
        line2 = `${formatMetricValue(d.value, 2)}${pct} · ${d.count.toLocaleString()} rows`;
      }

      const boxW = Math.max(150, Math.min(250, Math.max(line1.length, line2.length) * 7 + 24));
      const boxH = 48;
      const tx = Math.min(VIEW_W - boxW - 14, Math.max(14, hoverCoords.x + 12));
      const ty = Math.min(VIEW_H - boxH - 14, Math.max(14, hoverCoords.y - boxH - 10));

      return (
        <g pointerEvents="none">
          <rect
            x={tx}
            y={ty}
            width={boxW}
            height={boxH}
            rx={8}
            fill={isLightSurface ? '#171717' : '#FFFFFF'}
            fillOpacity={0.96}
          />
          <text
            x={tx + 12}
            y={ty + 19}
            fill={isLightSurface ? '#FFFFFF' : '#171717'}
            fontFamily="Sora, sans-serif"
            fontSize={11.5}
            fontWeight={600}
          >
            {line1}
          </text>
          <text
            x={tx + 12}
            y={ty + 36}
            fill={isLightSurface ? '#d4d4d4' : '#707070'}
            fontFamily="IBM Plex Mono, monospace"
            fontSize={10.5}
          >
            {line2}
          </text>
        </g>
      );
    };

    return (
      <svg
        ref={ref}
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        role="img"
        aria-label={config.title || 'Exploratory Data Analysis Chart'}
        className="w-full h-auto block select-none"
      >
        <rect width={VIEW_W} height={VIEW_H} rx={exportBg === 'transparent' ? 0 : 10} fill={bgFill} stroke={exportBg === 'transparent' ? 'none' : surfaceStroke} strokeWidth={1} />
        {renderHeader()}
        {empty ? (
          <text
            x={VIEW_W / 2}
            y={VIEW_H / 2}
            textAnchor="middle"
            fill={mutedInk}
            fontFamily="Sora, sans-serif"
            fontSize={14}
          >
            Select numeric or categorical columns to render this chart.
          </text>
        ) : result.chartType === 'horizontal_bar' ? (
          renderHorizontalBars()
        ) : result.chartType === 'pie' || result.chartType === 'donut' ? (
          renderPieOrDonut()
        ) : result.chartType === 'scatter' ? (
          renderScatter()
        ) : (
          renderVerticalBarsOrLine()
        )}
        {renderTooltip()}
      </svg>
    );
  },
);

ExploratoryChartCanvas.displayName = 'ExploratoryChartCanvas';
