/**
 * A bar or line chart in plain SVG, for the reports (section 11) and the dashboard: no chart library, nothing loaded
 * from the internet (NFR-2). Hovering a bar or point shows its value.
 */
import { useTranslation } from 'react-i18next';

export interface ChartSeries {
  name: string;
  values: number[];
}

const COLOURS = ['#3a5bd9', '#e8a13a', '#3aa76d', '#9254de', '#d9363e', '#13a8a8'];
const WIDTH = 800;
const PLOT_LEFT = 90;
const PLOT_RIGHT = 16;
const PLOT_TOP = 16;

/** A round step for the axis: 1, 2 or 5 times a power of ten. */
function niceStep(span: number, ticks: number): number {
  const raw = span / ticks;
  if (raw <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(raw));
  const fraction = raw / power;
  return (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10) * power;
}

export function Chart({
  labels,
  series,
  type,
  format,
  height = 280,
}: {
  labels: string[];
  series: ChartSeries[];
  type: 'bar' | 'line';
  /** How a value is written, on the axis and when hovered. */
  format: (value: number) => string;
  height?: number;
}) {
  const { t } = useTranslation();
  if (labels.length === 0 || series.length === 0) return <div className="chart-empty">{t('reports.noData')}</div>;
  const plotBottom = height - 40;
  const values = series.flatMap((one) => one.values);
  const step = niceStep(Math.max(1, Math.max(0, ...values) - Math.min(0, ...values)), 4);
  const top = Math.max(step, Math.ceil(Math.max(0, ...values) / step) * step);
  const bottom = Math.min(0, Math.floor(Math.min(0, ...values) / step) * step);
  const y = (value: number) => PLOT_TOP + ((top - value) / (top - bottom)) * (plotBottom - PLOT_TOP);
  const plotWidth = WIDTH - PLOT_LEFT - PLOT_RIGHT;
  const slot = plotWidth / labels.length;
  const x = (index: number) => PLOT_LEFT + slot * index + slot / 2;
  const ticks: number[] = [];
  for (let value = bottom; value <= top + step / 2; value += step) ticks.push(value);
  // Show at most about twelve labels along the bottom.
  const every = Math.max(1, Math.ceil(labels.length / 12));
  const barWidth = Math.max(2, Math.min(40, (slot * 0.7) / series.length));
  return (
    <div className="chart">
      {series.length > 1 && (
        <div className="chart-legend">
          {series.map((one, index) => (
            <span key={one.name}>
              <i style={{ background: COLOURS[index % COLOURS.length] }} />
              {one.name}
            </span>
          ))}
        </div>
      )}
      <svg viewBox={`0 0 ${WIDTH} ${height}`} width="100%" role="img" aria-label={series.map((one) => one.name).join(', ')}>
        {ticks.map((value) => (
          <g key={value}>
            <line x1={PLOT_LEFT} x2={WIDTH - PLOT_RIGHT} y1={y(value)} y2={y(value)} className={value === 0 ? 'chart-zero' : 'chart-grid'} />
            <text x={PLOT_LEFT - 8} y={y(value) + 4} textAnchor="end" className="chart-axis">
              {format(value)}
            </text>
          </g>
        ))}
        {labels.map((label, index) =>
          index % every === 0 ? (
            <text key={`${label}-${index}`} x={x(index)} y={plotBottom + 18} textAnchor="middle" className="chart-axis">
              {label.length > 14 ? `${label.slice(0, 13)}…` : label}
            </text>
          ) : null,
        )}
        {series.map((one, seriesIndex) => {
          const colour = COLOURS[seriesIndex % COLOURS.length];
          if (type === 'line') {
            const points = one.values.map((value, index) => `${x(index)},${y(value)}`).join(' ');
            return (
              <g key={one.name}>
                <polyline points={points} fill="none" stroke={colour} strokeWidth={2} />
                {one.values.map((value, index) => (
                  <circle key={index} cx={x(index)} cy={y(value)} r={labels.length > 60 ? 1.5 : 3} fill={colour}>
                    <title>{`${labels[index]} · ${one.name}: ${format(value)}`}</title>
                  </circle>
                ))}
              </g>
            );
          }
          return (
            <g key={one.name}>
              {one.values.map((value, index) => {
                const left = x(index) - (barWidth * series.length) / 2 + barWidth * seriesIndex;
                return (
                  <rect key={index} x={left} width={barWidth} y={Math.min(y(value), y(0))} height={Math.max(1, Math.abs(y(value) - y(0)))} fill={colour}>
                    <title>{`${labels[index]} · ${one.name}: ${format(value)}`}</title>
                  </rect>
                );
              })}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
