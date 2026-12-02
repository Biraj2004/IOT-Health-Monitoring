import React, { useState, useEffect, useRef, useMemo } from 'react';
import { DashboardHeader } from './components/DashboardHeader';
import { VitalsGrid } from './components/VitalsGrid';
import { ECGMonitor } from './components/ECGMonitor';
import { SensorStatus } from './components/SensorStatus';
import { MLAnalysisCard } from './components/MLAnalysisCard';
import { EventLog } from './components/EventLog';
import { SessionHistoryPanel } from './components/SessionHistoryPanel';
import { ErrorPage } from './components/ErrorPage';
import { useTelemetry } from './hooks/useTelemetry';
import './App.css';

function playClinicalChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    [880, 660].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);
      gain.gain.setValueAtTime(0.001, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.06, now + idx * 0.14 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.13);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.14);
    });

    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 500);
  } catch {
    // Audio playback blocked or unsupported
  }
}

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
  const [audioEnabled, setAudioEnabled] = useState(false);
  const lastAlertSoundAtRef = useRef(0);
  const lastPlayedEventIdRef = useRef(null);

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

  // Opt-in audible alert chime for critical alerts (off by default)
  useEffect(() => {
    if (!audioEnabled || eventLogs.length === 0) return;
    const latest = eventLogs[0];
    if (!latest || latest.id === lastPlayedEventIdRef.current) return;
    const sev = (latest.severity || '').toLowerCase();
    if (sev === 'critical' || sev === 'alert') {
      const now = Date.now();
      if (now - lastAlertSoundAtRef.current >= 8000) {
        lastAlertSoundAtRef.current = now;
        lastPlayedEventIdRef.current = latest.id;
        playClinicalChime();
      }
    }
  }, [audioEnabled, eventLogs]);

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

  return (
    <div className="app-viewport">
      <div className="dashboard-container">
        <p className="sr-only" aria-live="polite">
          {accessibleStatusSummary}
        </p>

        {/* 1. Persistent Top Header */}
        <DashboardHeader
          connectionStatus={connectionStatus}
          dataSource={dataSource}
          isStale={isStale}
          lastUpdated={lastUpdated}
          deviceId={deviceId}
          devices={devices}
          selectedDeviceId={selectedDeviceId}
          onSelectDevice={onSelectDevice}
          audioEnabled={audioEnabled}
          onToggleAudio={() => setAudioEnabled((a) => !a)}
        />

        {/* 2. Overview Heading */}
        <div className="overview-heading-block">
          <h1 className="overview-title">Patient overview</h1>
          <p className="overview-subtitle">{overviewSubtitle}</p>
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
            SmartHealth IoT — Educational &amp; research telemetry surveillance prototype. Not validated for primary clinical diagnosis.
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
