import React from 'react';

/**
 * SensorStatus Component
 * Displays the hardware module connectivity list and active device attribution.
 * Adheres strictly to DESIGN-GUIDE.md:
 * - Module names and text connection state
 * - Clear indicator dot + freshness timestamp
 * - Node metadata (location / firmware) when available
 */
export function SensorStatus({
  sensors,
  deviceId = 'ESP32_001',
  deviceMeta = null,
  lastUpdated = null,
  isStale = false,
}) {
  const pulseOximeter = sensors?.pulseOximeter || {
    name: 'Pulse oximeter',
    connected: true,
    statusText: 'Connected',
  };
  const temperatureProbe = sensors?.temperatureProbe || {
    name: 'Temperature probe',
    connected: true,
    statusText: 'Connected',
  };
  const ecgModule = sensors?.ecgModule || {
    name: 'ECG module',
    connected: true,
    statusText: 'Connected',
  };

  const sensorList = [
    { id: 'pulse-ox', ...pulseOximeter },
    { id: 'temp-probe', ...temperatureProbe },
    { id: 'ecg-mod', ...ecgModule },
  ];

  const metaParts = [deviceId || 'ESP32_001'];
  if (deviceMeta?.location) metaParts.push(deviceMeta.location);
  if (deviceMeta?.firmware_version) metaParts.push(`v${deviceMeta.firmware_version}`);

  return (
    <article className="sensor-status-card" aria-label="Hardware Sensor Status">
      <div className="sensor-header-row">
        <h2 className="sensor-card-title">Sensor status</h2>
        {lastUpdated && (
          <span className="sensor-last-seen">
            {isStale ? `Stale (${lastUpdated})` : `Sync ${lastUpdated}`}
          </span>
        )}
      </div>

      <div className="sensor-list">
        {sensorList.map((sensor) => {
          const isConnected = sensor.connected && !isStale;
          const statusClass = isStale
            ? 'status-stale'
            : isConnected
            ? 'status-connected'
            : 'status-disconnected';
          const stateText = isStale
            ? 'No recent data'
            : sensor.statusText || (sensor.connected ? 'Connected' : 'Disconnected');

          return (
            <div key={sensor.id} className="sensor-item">
              <span className="sensor-name">{sensor.name}</span>
              <div className={`sensor-state ${statusClass}`}>
                <span className="sensor-dot" aria-hidden="true" />
                <span className="sensor-state-text">{stateText}</span>
              </div>
            </div>
          );
        })}
      </div>

      <div className="sensor-card-footer">
        <span className="sensor-source-label">
          Node: {metaParts.join(' · ')}
        </span>
      </div>
    </article>
  );
}

export default SensorStatus;
