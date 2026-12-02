import React, { useMemo } from 'react';

/**
 * VitalCard Component
 * Displays a single primary vital measurement with optional monochrome session sparkline.
 * Adheres strictly to DESIGN-GUIDE.md:
 * - Current value is prominent (tabular numerals)
 * - Label and unit are secondary
 * - Status + session range are tertiary
 * - Zero gradients or decorative effects
 */
export function VitalCard({
  label,
  value,
  unit,
  unitHint,
  statusText = 'Within expected range',
  statusType = 'normal', // 'normal' | 'warning' | 'alert' | 'disconnected'
  sparklineValues = [],
  precision = 0,
}) {
  const sparkData = useMemo(() => {
    const valid = sparklineValues.filter(
      (v) => typeof v === 'number' && Number.isFinite(v)
    );
    if (valid.length < 2) {
      return null;
    }

    const recent = valid.slice(-30);
    const min = Math.min(...recent);
    const max = Math.max(...recent);
    const avg = recent.reduce((acc, v) => acc + v, 0) / recent.length;
    const span = max - min || 1;
    const width = 120;
    const height = 24;
    const padY = 3;

    const points = recent
      .map((val, idx) => {
        const x = (idx / (recent.length - 1)) * width;
        const y = height - padY - ((val - min) / span) * (height - padY * 2);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');

    return {
      points,
      min: min.toFixed(precision),
      avg: avg.toFixed(precision),
      max: max.toFixed(precision),
      width,
      height,
    };
  }, [sparklineValues, precision]);

  const strokeColor =
    statusType === 'alert'
      ? 'var(--color-danger)'
      : statusType === 'warning'
      ? 'var(--color-warning)'
      : 'var(--color-text-muted)';

  return (
    <article className="vital-card" aria-label={`${label} reading`}>
      <div className="vital-card-header">
        <h2 className="vital-label">{label}</h2>
        <span className="vital-unit-hint">{unitHint || unit}</span>
      </div>

      <div className="vital-value-row">
        <div className="vital-value-group">
          <span className="vital-number">
            {value !== null && value !== undefined ? value : '—'}
          </span>
          <span className="vital-unit">{unit}</span>
        </div>

        {sparkData && (
          <svg
            className="vital-sparkline"
            viewBox={`0 0 ${sparkData.width} ${sparkData.height}`}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <polyline
              fill="none"
              stroke={strokeColor}
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={sparkData.points}
            />
          </svg>
        )}
      </div>

      <div className="vital-card-footer">
        <div className="vital-status-wrap">
          <span className={`vital-status-dot status-${statusType}`} aria-hidden="true" />
          <span className="vital-status-text">{statusText}</span>
        </div>
        {sparkData && (
          <span className="vital-range-summary" title="Recent session Min / Avg / Max">
            {sparkData.min}–{sparkData.max} (avg {sparkData.avg})
          </span>
        )}
      </div>
    </article>
  );
}

export default VitalCard;
