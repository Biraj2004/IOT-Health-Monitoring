import React from 'react';
import { FileTextIcon, ExternalLinkIcon } from './Icons';

/**
 * DashboardHeader Component
 * NHS / WHO Clinical Surveillance Institutional Header:
 * - Royal Dark Blue (#003087) top institutional utility bar
 * - NHS Blue (#005EB8) primary surveillance bar with crisp white typography
 * - NHS Institutional sub-navigation tabs (Live Monitor, Patients & Devices, Database Audit)
 */
export function DashboardHeader({
  connectionStatus = 'connected',
  dataSource = 'live',
  isStale = false,
  lastUpdated,
  deviceId,
  devices = [],
  selectedDeviceId = '',
  onSelectDevice,
  activeView = 'monitor',
  onNavigate,
  activePatientCount = 0,
  databaseConnected = false,
}) {
  const isConnected = connectionStatus === 'connected';
  const isReconnecting = connectionStatus === 'reconnecting';
  const isDemo = !isConnected && dataSource === 'demo';

  const connectionLabel = isStale
    ? 'SIGNAL STALE'
    : isConnected
    ? 'DEVICE CONNECTED'
    : isDemo
    ? 'DEMO MODE'
    : isReconnecting
    ? 'RECONNECTING'
    : 'DEVICE DISCONNECTED';

  const badgeStatusClass = isStale
    ? 'reconnecting'
    : isDemo
    ? 'reconnecting'
    : connectionStatus;

  return (
    <header className="nhs-header-shell" role="banner">
      <div className="nhs-utility-strip">
        <div className="nhs-header-inner nhs-utility-inner">
          <span className="nhs-utility-left">
            CLINICAL SURVEILLANCE SERVICE · REAL-TIME VITAL SIGNS
          </span>
          <span className="nhs-utility-right">
            STANDARD: 25 MM/S · 10 MM/MV
          </span>
        </div>
      </div>

      <div className="nhs-primary-header">
        <div className="nhs-header-inner nhs-primary-inner">
          <div className="header-primary-group">
            <div className="nhs-brand-wrap">
              <span className="nhs-brand-rule" aria-hidden="true" />
              <div className="nhs-brand-text">
                <div className="header-brand">
                  <span className="brand-vital">VITAL</span>
                  <span className="brand-slash">/</span>
                  <span className="brand-monitor">MONITOR</span>
                </div>
                <span className="nhs-brand-subtitle">
                  Patient Physiological Telemetry &amp; Anomaly Surveillance
                </span>
              </div>
            </div>

            {devices.length >= 1 && onSelectDevice ? (
              <select
                className="header-device-select nhs-header-select"
                aria-label="Select hardware device"
                value={selectedDeviceId}
                onChange={(e) => onSelectDevice(e.target.value)}
              >
                <option value="">Auto ({deviceId || 'Latest'})</option>
                {devices.map((dev) => (
                  <option key={dev.device_id} value={dev.device_id}>
                    {dev.patient_name
                      ? `${dev.device_id} · ${dev.patient_name}`
                      : dev.device_id}
                  </option>
                ))}
              </select>
            ) : deviceId ? (
              <span className="header-device-pill nhs-header-pill" title="Active hardware node">
                {deviceId}
              </span>
            ) : null}
          </div>

          <div className="header-meta nhs-header-meta">
            <a
              href="/workflow-report.pdf"
              target="_blank"
              rel="noopener noreferrer"
              className="action-btn nhs-report-btn header-report-btn"
              title="Open SmartHealth IoT Workflow Report (PDF)"
            >
              <FileTextIcon size={14} />
              <span>Workflow report</span>
              <ExternalLinkIcon size={12} className="nhs-external-icon" />
            </a>

            <div className={`nhs-status-pill connection-${badgeStatusClass}`}>
              <span className="connection-dot" aria-hidden="true" />
              <span className="connection-label">{connectionLabel}</span>
            </div>

            <div className="nhs-update-status">
              <span className="nhs-update-label">Last sync:</span>
              <span className="update-timestamp nhs-update-time">
                {lastUpdated || '--:--:--'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {onNavigate && (
        <nav className="nhs-nav-bar" aria-label="Dashboard sections">
          <div className="nhs-header-inner nhs-nav-inner">
            <button
              type="button"
              className={`nhs-nav-tab ${activeView === 'monitor' ? 'tab-active' : ''}`}
              aria-current={activeView === 'monitor' ? 'page' : undefined}
              onClick={() => onNavigate('/')}
            >
              <span>Live Monitor</span>
            </button>

            <button
              type="button"
              className={`nhs-nav-tab ${activeView === 'patients' ? 'tab-active' : ''}`}
              aria-current={activeView === 'patients' ? 'page' : undefined}
              onClick={() => onNavigate('/patients')}
            >
              <span>Patients &amp; Devices</span>
              <span className="nhs-nav-count">{activePatientCount}</span>
            </button>

            <button
              type="button"
              className={`nhs-nav-tab ${activeView === 'database' ? 'tab-active' : ''}`}
              aria-current={activeView === 'database' ? 'page' : undefined}
              onClick={() => onNavigate('/database')}
            >
              <span>Database Audit</span>
              <span className={`nhs-db-tag ${databaseConnected ? 'db-online' : 'db-mem'}`}>
                {databaseConnected ? 'MongoDB' : 'Memory'}
              </span>
            </button>
          </div>
        </nav>
      )}
    </header>
  );
}

export default DashboardHeader;
