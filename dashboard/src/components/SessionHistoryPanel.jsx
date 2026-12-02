import React, { useState, useMemo } from 'react';
import { DownloadIcon, ChevronDownIcon } from './Icons';
import { DEFAULT_THRESHOLDS } from '../hooks/useTelemetry';

const METRICS = [
  { key: 'heartRate', label: 'Heart rate', unit: 'bpm', precision: 0 },
  { key: 'spo2', label: 'SpO₂', unit: '%', precision: 0 },
  { key: 'temperature', label: 'Body temperature', unit: '°C', precision: 1 },
];

/**
 * SessionHistoryPanel Component
 * Below-the-fold collapsible historical vital trends and CSV export.
 * Adheres strictly to DESIGN-GUIDE.md: neutral surface, single-color data line,
 * tabular numerals, zero gradients.
 */
export function SessionHistoryPanel({
  historyPoints = [],
  thresholds = DEFAULT_THRESHOLDS,
  deviceId = 'ESP32_001',
  activePatient = null,
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [activeMetric, setActiveMetric] = useState('heartRate');

  const metricMeta = METRICS.find((m) => m.key === activeMetric) || METRICS[0];
  const cfg = thresholds || DEFAULT_THRESHOLDS;

  const chartData = useMemo(() => {
    const valid = historyPoints
      .map((pt, index) => ({ ...pt, index, val: pt[activeMetric] }))
      .filter((pt) => typeof pt.val === 'number' && Number.isFinite(pt.val));

    if (valid.length === 0) {
      return null;
    }

    const vals = valid.map((p) => p.val);
    const minVal = Math.min(...vals);
    const maxVal = Math.max(...vals);
    const avgVal = vals.reduce((a, b) => a + b, 0) / vals.length;

    let domainMin = minVal;
    let domainMax = maxVal;
    if (activeMetric === 'heartRate') {
      domainMin = Math.min(minVal, cfg.hr_low - 5);
      domainMax = Math.max(maxVal, cfg.hr_high + 5);
    } else if (activeMetric === 'spo2') {
      domainMin = Math.min(minVal, cfg.spo2_critical - 2);
      domainMax = 100;
    } else {
      domainMin = Math.min(minVal, cfg.temp_low - 0.5);
      domainMax = Math.max(maxVal, cfg.temp_high + 0.5);
    }
    if (domainMax <= domainMin) {
      domainMax = domainMin + 1;
    }

    const svgW = 760;
    const svgH = 160;
    const padL = 42;
    const padR = 14;
    const padT = 12;
    const padB = 24;
    const plotW = svgW - padL - padR;
    const plotH = svgH - padT - padB;

    const toY = (v) => padT + plotH - ((v - domainMin) / (domainMax - domainMin)) * plotH;
    const toX = (i) =>
      valid.length === 1 ? padL + plotW / 2 : padL + (i / (valid.length - 1)) * plotW;

    const polylinePoints = valid
      .map((pt, i) => `${toX(i).toFixed(1)},${toY(pt.val).toFixed(1)}`)
      .join(' ');

    const refLow =
      activeMetric === 'heartRate'
        ? cfg.hr_low
        : activeMetric === 'spo2'
        ? cfg.spo2_warning
        : cfg.temp_low;
    const refHigh =
      activeMetric === 'heartRate'
        ? cfg.hr_high
        : activeMetric === 'spo2'
        ? 100
        : cfg.temp_high;

    return {
      valid,
      svgW,
      svgH,
      padL,
      padR,
      padT,
      padB,
      plotW,
      plotH,
      domainMin,
      domainMax,
      polylinePoints,
      refLowY: toY(refLow),
      refHighY: toY(refHigh),
      minText: minVal.toFixed(metricMeta.precision),
      avgText: avgVal.toFixed(metricMeta.precision),
      maxText: maxVal.toFixed(metricMeta.precision),
      firstTime: valid[0].timestamp,
      lastTime: valid[valid.length - 1].timestamp,
    };
  }, [historyPoints, activeMetric, metricMeta.precision, cfg]);

  const handleExportCsv = () => {
    if (historyPoints.length === 0) return;
    const headers = [
      'timestamp',
      'patient_id',
      'device_id',
      'heart_rate_bpm',
      'spo2_pct',
      'temperature_c',
      'anomaly_score',
    ];
    const rows = historyPoints.map((pt) => [
      pt.rawTimestamp || pt.timestamp,
      pt.patientId || activePatient?.patient_id || '',
      pt.deviceId || deviceId,
      pt.heartRate ?? '',
      pt.spo2 ?? '',
      pt.temperature ?? '',
      pt.anomalyScore ?? '',
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const patientPart = activePatient?.patient_id ? `${activePatient.patient_id}-` : '';
    link.href = url;
    link.download = `vital-session-${patientPart}${deviceId || 'ESP32'}-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="history-panel-card" aria-label="Session Vital History">
      <div className="history-panel-header">
        <button
          type="button"
          className="history-collapse-btn"
          onClick={() => setIsOpen((o) => !o)}
          aria-expanded={isOpen}
        >
          <ChevronDownIcon
            size={15}
            className={`history-chevron ${isOpen ? 'chevron-open' : ''}`}
          />
          <span className="history-panel-title">Session trend history</span>
          <span className="history-count-meta">
            {historyPoints.length} {historyPoints.length === 1 ? 'sample' : 'samples'}
          </span>
        </button>

        <div className="history-header-actions">
          <button
            type="button"
            className="action-btn action-btn-quiet"
            onClick={handleExportCsv}
            disabled={historyPoints.length === 0}
            title="Download session telemetry as CSV"
          >
            <DownloadIcon size={13} />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {isOpen && (
        <div className="history-panel-body">
          <div className="history-toolbar">
            <div className="event-filter-tabs" role="tablist" aria-label="Historical metric">
              {METRICS.map((m) => (
                <button
                  key={m.key}
                  type="button"
                  role="tab"
                  aria-selected={activeMetric === m.key}
                  className={`event-filter-tab ${activeMetric === m.key ? 'tab-active' : ''}`}
                  onClick={() => setActiveMetric(m.key)}
                >
                  {m.label} ({m.unit})
                </button>
              ))}
            </div>

            {chartData && (
              <div className="history-stats-row">
                <span>Min: <strong>{chartData.minText} {metricMeta.unit}</strong></span>
                <span>Avg: <strong>{chartData.avgText} {metricMeta.unit}</strong></span>
                <span>Max: <strong>{chartData.maxText} {metricMeta.unit}</strong></span>
              </div>
            )}
          </div>

          {!chartData ? (
            <div className="history-empty-state">
              No historical telemetry samples recorded yet for {metricMeta.label.toLowerCase()}.
            </div>
          ) : (
            <div className="history-chart-wrap">
              <svg
                className="history-chart-svg"
                viewBox={`0 0 ${chartData.svgW} ${chartData.svgH}`}
                role="img"
                aria-label={`${metricMeta.label} session trend chart from ${chartData.firstTime} to ${chartData.lastTime}`}
              >
                {/* Reference range boundary lines */}
                <line
                  x1={chartData.padL}
                  y1={chartData.refLowY}
                  x2={chartData.padL + chartData.plotW}
                  y2={chartData.refLowY}
                  stroke="#d8dee5"
                  strokeDasharray="4 4"
                  strokeWidth="1"
                />
                <line
                  x1={chartData.padL}
                  y1={chartData.refHighY}
                  x2={chartData.padL + chartData.plotW}
                  y2={chartData.refHighY}
                  stroke="#d8dee5"
                  strokeDasharray="4 4"
                  strokeWidth="1"
                />

                {/* Axes */}
                <line
                  x1={chartData.padL}
                  y1={chartData.padT}
                  x2={chartData.padL}
                  y2={chartData.padT + chartData.plotH}
                  stroke="#d8dee5"
                  strokeWidth="1"
                />
                <line
                  x1={chartData.padL}
                  y1={chartData.padT + chartData.plotH}
                  x2={chartData.padL + chartData.plotW}
                  y2={chartData.padT + chartData.plotH}
                  stroke="#d8dee5"
                  strokeWidth="1"
                />

                {/* Y labels */}
                <text x={chartData.padL - 6} y={chartData.padT + 8} textAnchor="end" className="history-axis-text">
                  {chartData.domainMax.toFixed(metricMeta.precision)}
                </text>
                <text x={chartData.padL - 6} y={chartData.padT + chartData.plotH} textAnchor="end" className="history-axis-text">
                  {chartData.domainMin.toFixed(metricMeta.precision)}
                </text>

                {/* X labels */}
                <text x={chartData.padL} y={chartData.svgH - 6} textAnchor="start" className="history-axis-text">
                  {chartData.firstTime}
                </text>
                <text x={chartData.padL + chartData.plotW} y={chartData.svgH - 6} textAnchor="end" className="history-axis-text">
                  {chartData.lastTime}
                </text>

                {/* Data Line */}
                <polyline
                  fill="none"
                  stroke="var(--color-nhs-blue)"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={chartData.polylinePoints}
                />
              </svg>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export default SessionHistoryPanel;
