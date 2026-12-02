import React from 'react';

/**
 * SensorStatus Component
 * Formal NHS / WHO Hardware & Interface Audit Table:
 * - Module name, physical hardware bus interface, and live connectivity state
 * - Sync timestamp and node metadata attribution
 */
export function SensorStatus({
  sensors,
  deviceId = 'ESP32_001',
  deviceMeta = null,
  lastUpdated = null,
  isStale = false,
}) {
  const pulseOximeter = sensors?.pulseOximeter || {
    name: 'MAX30102 PPG',
    connected: true,
    statusText: 'Connected',
  };
  const temperatureProbe = sensors?.temperatureProbe || {
    name: 'DS18B20 Temp',
    connected: true,
    statusText: 'Connected',
  };
  const ecgModule = sensors?.ecgModule || {
    name: 'AD8232 ECG',
    connected: true,
    statusText: 'Connected',
  };

  const sensorList = [
    { id: 'ecg-mod', label: 'AD8232 ECG', bus: 'ADC1', ...ecgModule },
    { id: 'pulse-ox', label: 'MAX30102 PPG', bus: 'I2C 0x57', ...pulseOximeter },
    { id: 'temp-probe', label: 'DS18B20 Temp', bus: '1-Wire', ...temperatureProbe },
  ];

  const metaParts = [deviceId || 'ESP32_001'];
  if (deviceMeta?.location) metaParts.push(deviceMeta.location);
  if (deviceMeta?.firmware_version) metaParts.push(`v${deviceMeta.firmware_version}`);

  return (
    <article className="sensor-status-card" aria-label="Hardware Sensor Audit">
      <div className="sensor-header-row">
        <h2 className="sensor-card-title">Hardware &amp; Bus Audit</h2>
        {lastUpdated && (
          <span className="sensor-last-seen">
            {isStale ? `Stale (${lastUpdated})` : `Sync ${lastUpdated}`}
          </span>
        )}
      </div>

      <div className="sensor-table-wrap">
        <table className="sensor-audit-table">
          <thead>
            <tr>
              <th scope="col">Module</th>
              <th scope="col">Bus</th>
              <th scope="col" className="text-right">State</th>
            </tr>
          </thead>
          <tbody>
            {sensorList.map((sensor) => {
              const isConnected = sensor.connected && !isStale;
              const statusClass = isStale
                ? 'status-stale'
                : isConnected
                ? 'status-connected'
                : 'status-disconnected';
              const stateText = isStale
                ? 'No data'
                : sensor.statusText || (sensor.connected ? 'Connected' : 'Disconnected');

              return (
                <tr key={sensor.id}>
                  <td className="sensor-name-cell">{sensor.label}</td>
                  <td className="sensor-bus-cell">{sensor.bus}</td>
                  <td className="sensor-state-cell">
                    <div className={`sensor-state ${statusClass}`}>
                      <span className="sensor-dot" aria-hidden="true" />
                      <span className="sensor-state-text">{stateText}</span>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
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
