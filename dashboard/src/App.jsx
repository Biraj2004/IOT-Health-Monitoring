import React, { useState, useEffect, useMemo } from 'react';
import { DashboardHeader } from './components/DashboardHeader';
import { VitalsGrid } from './components/VitalsGrid';
import { ECGMonitor } from './components/ECGMonitor';
import { SensorStatus } from './components/SensorStatus';
import { MLAnalysisCard } from './components/MLAnalysisCard';
import { EventLog } from './components/EventLog';
import { SessionHistoryPanel } from './components/SessionHistoryPanel';
import { ErrorPage } from './components/ErrorPage';
import { useTelemetry, DEFAULT_THRESHOLDS } from './hooks/useTelemetry';
import './App.css';

/**
 * App Component
 * SmartHealth IoT Health Monitoring Dashboard & Routing System
 *
 * Adheres strictly to DESIGN-GUIDE.md and Impeccable (https://impeccable.style/):
 * - Pure minimalism: zero clutter, zero emojis, quiet neutrals, tabular typography
 * - Clean abstractions (useTelemetry handles hardware transports and streaming)
 * - Single-screen error pages (404, 500, 503) matching dashboard design language
 * - Complete AI/ML analysis, historical trend review, and live event logging
 */
export function App() {
  const [currentPath, setCurrentPath] = useState(() => window.location.pathname);
  const [ecgPaused, setEcgPaused] = useState(false);
  const [ecgExpanded, setEcgExpanded] = useState(false);

  // Synchronize route on browser back/forward and pushState
  useEffect(() => {
    const onLocationChange = () => {
      setCurrentPath(window.location.pathname);
    };

    window.addEventListener('popstate', onLocationChange);
    return () => window.removeEventListener('popstate', onLocationChange);
  }, []);

  // Keyboard shortcuts: Space to freeze/resume ECG display, Esc to exit expanded mode
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && ecgExpanded) {
        setEcgExpanded(false);
        return;
      }
      if (e.code === 'Space' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const tag = (e.target?.tagName || '').toUpperCase();
        if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A'].includes(tag)) {
          return;
        }
        e.preventDefault();
        setEcgPaused((prev) => !prev);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [ecgExpanded]);

  const navigate = (path) => {
    window.history.pushState(null, '', path);
    setCurrentPath(path);
  };

  const {
    connectionStatus,
    dataSource,
    isStale,
    backendMeta,
    thresholds,
    lastUpdated,
    vitals,
    sensorStatus,
    mlAnalysis,
    ecgSamples,
    ecgBatchId,
    ecgSampleRateHz,
    telemetryLatencyMs,
    historyPoints,
    deviceId,
    selectedDeviceId,
    onSelectDevice,
    devices,
    eventLogs,
    clearEvents,
  } = useTelemetry();

  const activeDeviceMeta = useMemo(
    () => devices.find((d) => d.device_id === deviceId) || null,
    [devices, deviceId]
  );

  // Normalize path
  const normalizedPath = currentPath.toLowerCase().replace(/\/$/, '') || '/';

  if (normalizedPath === '/404') {
    return <ErrorPage initialErrorCode="404" onNavigateHome={() => navigate('/')} />;
  }
  if (normalizedPath === '/500') {
    return <ErrorPage initialErrorCode="500" onNavigateHome={() => navigate('/')} />;
  }
  if (normalizedPath === '/503') {
    return <ErrorPage initialErrorCode="503" onNavigateHome={() => navigate('/')} />;
  }
  if (normalizedPath !== '/' && normalizedPath !== '/index.html') {
    return <ErrorPage initialErrorCode="404" onNavigateHome={() => navigate('/')} />;
  }

  const overviewSubtitle =
    connectionStatus === 'connected' && dataSource === 'live'
      ? 'Live readings from connected sensors.'
      : isStale
      ? 'Sensor signal timed out; waiting for incoming hardware packets.'
      : dataSource === 'demo'
      ? 'Simulated baseline telemetry (backend offline).'
      : dataSource === 'snapshot'
      ? 'Showing last recorded telemetry snapshot; waiting for live sensor stream.'
      : 'Waiting for telemetry from connected hardware.';

  const accessibleStatusSummary = isStale
    ? 'Telemetry stale: waiting for fresh hardware packets.'
    : connectionStatus === 'connected'
    ? `Connected to ${deviceId}. Heart rate ${vitals.heartRate ?? 'unavailable'} bpm, SpO2 ${vitals.spo2 ?? 'unavailable'} percent, temperature ${vitals.temperature ?? 'unavailable'} degrees Celsius.`
    : `Dashboard ${connectionStatus}.`;

  const cfg = thresholds || DEFAULT_THRESHOLDS;
  const spo2Critical = typeof vitals.spo2 === 'number' && vitals.spo2 < cfg.spo2_critical;
  const mlAnomaly = Boolean(mlAnalysis?.isAnomaly);
  const vitalOutOfRange =
    (typeof vitals.heartRate === 'number' &&
      (vitals.heartRate > cfg.hr_high || vitals.heartRate < cfg.hr_low)) ||
    (typeof vitals.spo2 === 'number' && vitals.spo2 < cfg.spo2_warning) ||
    (typeof vitals.temperature === 'number' &&
      (vitals.temperature > cfg.temp_high || vitals.temperature < cfg.temp_low));
  const hasAnyVital =
    vitals.heartRate != null || vitals.spo2 != null || vitals.temperature != null;

  let bannerClass = 'banner-normal';
  let bannerTag = 'SURVEILLANCE';
  let bannerMsg =
    connectionStatus === 'connected' && dataSource === 'live'
      ? 'All active telemetry channels reporting within normal clinical parameters.'
      : overviewSubtitle;

  if (spo2Critical || mlAnomaly) {
    bannerClass = 'banner-alert';
    bannerTag = 'ALERT';
    bannerMsg =
      'Physiological alert active: critical threshold or waveform anomaly flagged.';
  } else if (isStale) {
    bannerClass = 'banner-warning';
    bannerTag = 'STALE';
    bannerMsg = 'Sensor signal timed out; awaiting fresh telemetry packets.';
  } else if (connectionStatus !== 'connected' && dataSource !== 'demo' && !hasAnyVital) {
    bannerClass = 'banner-warning';
    bannerTag = 'AWAITING';
    bannerMsg = 'Waiting for incoming physiological packets from sensor node.';
  } else if (vitalOutOfRange) {
    bannerClass = 'banner-warning';
    bannerTag = 'REVIEW';
    bannerMsg = 'One or more vital signs outside configured clinical reference range.';
  }

  const transportProtocol =
    connectionStatus === 'connected'
      ? 'WebSocket'
      : dataSource === 'demo'
      ? 'Demo Stream'
      : 'Standby';

  return (
    <div className="app-viewport nhs-app-viewport">
      {/* 1. Persistent Full-Width NHS / WHO Institutional Header */}
      <DashboardHeader
        connectionStatus={connectionStatus}
        dataSource={dataSource}
        isStale={isStale}
        lastUpdated={lastUpdated}
        deviceId={deviceId}
        devices={devices}
        selectedDeviceId={selectedDeviceId}
        onSelectDevice={onSelectDevice}
      />

      <div className="dashboard-container">
        <p className="sr-only" aria-live="polite">
          {accessibleStatusSummary}
        </p>

        {/* 2. Overview Heading */}
        <div className="overview-heading-block">
          <h1 className="overview-title">Patient overview</h1>
          <p className="overview-subtitle">{overviewSubtitle}</p>
        </div>

        {/* 2b. Clinical Surveillance Status Banner */}
        <div className={`clinical-status-banner ${bannerClass}`} role="status">
          <div className="clinical-banner-left">
            <span className="clinical-banner-tag">{bannerTag}</span>
            <span className="clinical-banner-msg">{bannerMsg}</span>
          </div>
          <span className="clinical-banner-meta">
            Sampling: {ecgSampleRateHz} Hz · Protocol: {transportProtocol}
          </span>
        </div>

        {/* 3. Vitals Readings Grid (Heart Rate, SpO2, Body Temperature) */}
        <VitalsGrid
          vitals={vitals}
          sensors={sensorStatus}
          thresholds={thresholds}
          historyPoints={historyPoints}
          isStale={isStale}
        />

        {/* 4. Telemetry Monitor Grid (ECG Waveform + Hardware Sensor Status) */}
        <div className={`monitor-grid ${ecgExpanded ? 'monitor-grid-expanded' : ''}`}>
          <ECGMonitor
            heartRate={vitals.heartRate}
            leadsConnected={sensorStatus?.ecgModule?.leadsConnected ?? false}
            signalQuality={sensorStatus?.ecgModule?.signalQuality || 'No signal'}
            ecgSamples={ecgSamples}
            ecgBatchId={ecgBatchId}
            sampleRateHz={ecgSampleRateHz}
            latencyMs={telemetryLatencyMs}
            connectionStatus={connectionStatus}
            dataSource={dataSource}
            isPaused={ecgPaused}
            onTogglePause={() => setEcgPaused((p) => !p)}
            isExpanded={ecgExpanded}
            onToggleExpand={() => setEcgExpanded((e) => !e)}
          />

          <SensorStatus
            sensors={sensorStatus}
            deviceId={deviceId}
            deviceMeta={activeDeviceMeta}
            lastUpdated={lastUpdated}
            isStale={isStale}
          />
        </div>

        {/* 5. Clinical Analytics & Event Stream Grid (AI/ML Analysis + Event Log) */}
        <div className="analytics-grid">
          <MLAnalysisCard
            mlData={mlAnalysis}
            heartRate={vitals.heartRate}
          />

          <EventLog
            events={eventLogs}
            onClear={clearEvents}
            connectionStatus={connectionStatus}
            dataSource={dataSource}
            backendDatabase={backendMeta?.database}
          />
        </div>

        {/* 6. Below-the-Fold Session History & CSV Export */}
        <SessionHistoryPanel
          historyPoints={historyPoints}
          thresholds={thresholds}
          deviceId={deviceId}
        />

        {/* 7. Clinical Prototype Disclaimer */}
        <footer className="dashboard-disclaimer-footer">
          <span>
            CLINICAL TELEMETRY SURVEILLANCE INTERFACE · RESEARCH &amp; EDUCATIONAL PROTOTYPE
          </span>
          <span className="disclaimer-shortcuts">
            Shortcuts: Space (freeze/resume ECG) · Esc (exit expanded view)
          </span>
        </footer>
      </div>
    </div>
  );
}

export default App;
