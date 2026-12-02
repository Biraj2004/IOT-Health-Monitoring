import React, { useMemo } from 'react';
import { VitalCard } from './VitalCard';
import { DEFAULT_THRESHOLDS } from '../hooks/useTelemetry';

/**
 * VitalsGrid Component
 * Renders the 3 core physiological metrics in responsive 3-column layout:
 * - Heart rate (bpm)
 * - Oxygen Saturation SpO₂ (%)
 * - Body temperature (°C)
 * Reference ranges & status states match backend AlertService thresholds.
 */
export function VitalsGrid({
  vitals,
  sensors,
  thresholds = DEFAULT_THRESHOLDS,
  historyPoints = [],
  isStale = false,
}) {
  const { heartRate, spo2, temperature } = vitals;
  const cfg = thresholds || DEFAULT_THRESHOLDS;

  const hasHr = typeof heartRate === 'number' && Number.isFinite(heartRate);
  const hasSpo2 = typeof spo2 === 'number' && Number.isFinite(spo2);
  const hasTemp = typeof temperature === 'number' && Number.isFinite(temperature);

  const pulseConnected = sensors?.pulseOximeter?.connected ?? true;
  const tempConnected = sensors?.temperatureProbe?.connected ?? true;
  const ecgConnected = sensors?.ecgModule?.connected ?? true;

  const { hrSeries, spo2Series, tempSeries } = useMemo(() => {
    return {
      hrSeries: historyPoints.map((pt) => pt.heartRate),
      spo2Series: historyPoints.map((pt) => pt.spo2),
      tempSeries: historyPoints.map((pt) => pt.temperature),
    };
  }, [historyPoints]);

  // Heart rate evaluation aligned with AlertService
  const hrStatusType = isStale
    ? 'warning'
    : !hasHr
    ? 'disconnected'
    : heartRate > cfg.hr_high || heartRate < cfg.hr_low
    ? 'warning'
    : 'normal';
  const hrStatusText = isStale
    ? 'Stale reading'
    : !hasHr
    ? !pulseConnected && !ecgConnected
      ? 'Sensor disconnected'
      : 'Awaiting reading'
    : heartRate > cfg.hr_high
    ? 'Elevated rate'
    : heartRate < cfg.hr_low
    ? 'Low rate'
    : 'Within expected range';

  // SpO2 evaluation aligned with AlertService
  const spo2StatusType = isStale
    ? 'warning'
    : !hasSpo2
    ? 'disconnected'
    : spo2 < cfg.spo2_critical
    ? 'alert'
    : spo2 < cfg.spo2_warning
    ? 'warning'
    : 'normal';
  const spo2StatusText = isStale
    ? 'Stale reading'
    : !hasSpo2
    ? !pulseConnected
      ? 'Sensor disconnected'
      : 'Awaiting reading'
    : spo2 < cfg.spo2_critical
    ? 'Low saturation'
    : spo2 < cfg.spo2_warning
    ? 'Borderline saturation'
    : 'Within expected range';

  // Temperature evaluation aligned with AlertService
  const tempStatusType = isStale
    ? 'warning'
    : !hasTemp
    ? 'disconnected'
    : temperature > cfg.temp_high || temperature < cfg.temp_low
    ? 'warning'
    : 'normal';
  const tempStatusText = isStale
    ? 'Stale reading'
    : !hasTemp
    ? !tempConnected
      ? 'Sensor disconnected'
      : 'Awaiting reading'
    : temperature > cfg.temp_high
    ? 'Elevated temperature'
    : temperature < cfg.temp_low
    ? 'Low temperature'
    : 'Within expected range';

  return (
    <section className="vitals-grid" aria-label="Current Vital Signs">
      <VitalCard
        label="Heart rate"
        value={heartRate}
        unit="bpm"
        refRange={`Ref: ${cfg.hr_low}–${cfg.hr_high} bpm`}
        statusText={hrStatusText}
        statusType={hrStatusType}
        sparklineValues={hrSeries}
        precision={0}
      />

      <VitalCard
        label="SpO₂"
        value={spo2}
        unit="%"
        refRange={`Ref: ≥ ${cfg.spo2_warning}%`}
        statusText={spo2StatusText}
        statusType={spo2StatusType}
        sparklineValues={spo2Series}
        precision={0}
      />

      <VitalCard
        label="Body temperature"
        value={temperature}
        unit="°C"
        refRange={`Ref: ${cfg.temp_low}–${cfg.temp_high} °C`}
        statusText={tempStatusText}
        statusType={tempStatusType}
        sparklineValues={tempSeries}
        precision={1}
      />
    </section>
  );
}

export default VitalsGrid;
