import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  buildWebSocketUrl,
  fetchAlerts,
  fetchBackendHealth,
  fetchDevices,
  fetchLatestReading,
  fetchPatients,
  fetchReadingHistory,
} from '../services/api';

const IS_DEMO_FALLBACK_ENABLED =
  import.meta.env.VITE_ENABLE_DEMO_FALLBACK === 'true';
const INITIAL_DEVICE_FILTER = (import.meta.env.VITE_DEVICE_ID || '').trim();
const STALE_TIMEOUT_MS =
  Number(import.meta.env.VITE_TELEMETRY_STALE_MS) > 0
    ? Number(import.meta.env.VITE_TELEMETRY_STALE_MS)
    : 6000;
const MAX_EVENTS = 50;
const MAX_HISTORY_POINTS = 150;
const PING_INTERVAL_MS = 10000;
const RECONNECT_DELAYS_MS = [1000, 2000, 5000];

export const DEFAULT_THRESHOLDS = {
  hr_low: 60,
  hr_high: 100,
  spo2_warning: 95,
  spo2_critical: 90,
  temp_low: 35.5,
  temp_high: 37.5,
};

const EMPTY_VITALS = {
  heartRate: null,
  spo2: null,
  temperature: null,
};

function createIdleSensors(statusText = 'Awaiting data') {
  return {
    pulseOximeter: {
      name: 'Pulse oximeter',
      connected: false,
      statusText,
    },
    temperatureProbe: {
      name: 'Temperature probe',
      connected: false,
      statusText,
    },
    ecgModule: {
      name: 'ECG module',
      connected: false,
      statusText,
      signalQuality: 'No signal',
      leadsConnected: false,
    },
  };
}

function createDemoSensors() {
  return {
    pulseOximeter: {
      name: 'Pulse oximeter',
      connected: true,
      statusText: 'Connected',
    },
    temperatureProbe: {
      name: 'Temperature probe',
      connected: true,
      statusText: 'Connected',
    },
    ecgModule: {
      name: 'ECG module',
      connected: true,
      statusText: 'Connected',
      signalQuality: 'Good',
      leadsConnected: true,
    },
  };
}

function normalizeScore(rawScore) {
  if (typeof rawScore !== 'number' || Number.isNaN(rawScore)) {
    return null;
  }
  const bounded = rawScore < 0 ? (rawScore + 1) / 2 : rawScore;
  return Number(Math.max(0, Math.min(1, bounded)).toFixed(2));
}

function buildMlState(data, prevMl) {
  const pred = data.prediction || data.ml || null;
  const rawScore =
    typeof data.anomaly_score === 'number'
      ? data.anomaly_score
      : pred && typeof pred.anomaly_score === 'number'
      ? pred.anomaly_score
      : null;

  if (!pred && rawScore === null) {
    return prevMl;
  }

  const score = normalizeScore(rawScore) ?? prevMl?.anomalyScore ?? 0;
  const threshold =
    pred && typeof pred.threshold === 'number'
      ? pred.threshold
      : prevMl?.threshold ?? 0.65;
  const isAnomaly = Boolean(data.anomaly ?? pred?.anomaly ?? score >= threshold);
  const status =
    pred?.status ||
    (isAnomaly ? 'Elevated' : score > 0.45 ? 'Borderline' : 'Normal');
  const riskLevel =
    pred?.risk_level ||
    (isAnomaly ? 'Elevated' : score > 0.45 ? 'Borderline' : 'Nominal');

  return {
    status,
    isAnomaly,
    anomalyScore: score,
    threshold,
    riskLevel,
    trends: pred?.trends || prevMl?.trends || null,
    ecgPattern: pred?.ecg_pattern || prevMl?.ecgPattern || null,
    features: pred?.features || prevMl?.features || null,
    inferenceLatencyMs:
      pred && typeof pred.latency_ms === 'number'
        ? pred.latency_ms
        : prevMl?.inferenceLatencyMs ?? 0,
  };
}

function toHistoryPoint(record, formatTime) {
  if (!record || typeof record !== 'object') return null;
  const rawSensors = record.sensors || {};
  const pulseConnected = Boolean(rawSensors.pulse_oximeter ?? true);
  const tempConnected = Boolean(rawSensors.temp_probe ?? true);
  const ecgConnected = Boolean(rawSensors.ecg ?? true);
  const rawScore =
    typeof record.anomaly_score === 'number'
      ? record.anomaly_score
      : typeof record.prediction?.anomaly_score === 'number'
      ? record.prediction.anomaly_score
      : null;

  return {
    timestamp: formatTime(record.timestamp || undefined),
    rawTimestamp: record.timestamp || new Date().toISOString(),
    deviceId: record.device_id || 'ESP32_001',
    patientId: record.patient_id || null,
    heartRate:
      (pulseConnected || ecgConnected) && typeof record.heart_rate === 'number'
        ? Math.round(record.heart_rate)
        : null,
    spo2:
      pulseConnected && typeof record.spo2 === 'number'
        ? Math.round(record.spo2)
        : null,
    temperature:
      tempConnected && typeof record.temperature === 'number'
        ? Number(record.temperature.toFixed(1))
        : null,
    anomalyScore: normalizeScore(rawScore),
  };
}

function mergeThresholds(raw) {
  if (!raw || typeof raw !== 'object') return DEFAULT_THRESHOLDS;
  return {
    hr_low: typeof raw.hr_low === 'number' ? raw.hr_low : DEFAULT_THRESHOLDS.hr_low,
    hr_high: typeof raw.hr_high === 'number' ? raw.hr_high : DEFAULT_THRESHOLDS.hr_high,
    spo2_warning:
      typeof raw.spo2_warning === 'number'
        ? raw.spo2_warning
        : DEFAULT_THRESHOLDS.spo2_warning,
    spo2_critical:
      typeof raw.spo2_critical === 'number'
        ? raw.spo2_critical
        : DEFAULT_THRESHOLDS.spo2_critical,
    temp_low: typeof raw.temp_low === 'number' ? raw.temp_low : DEFAULT_THRESHOLDS.temp_low,
    temp_high:
      typeof raw.temp_high === 'number' ? raw.temp_high : DEFAULT_THRESHOLDS.temp_high,
  };
}

/**
 * Custom Hook: useTelemetry
 * Coordinates REST bootstrap hydration, real-time WebSocket streaming,
 * hardware sensor states, ML inference metrics, and clinical event alerts.
 */
export function useTelemetry() {
  const [connectionStatus, setConnectionStatus] = useState('reconnecting'); // 'connected' | 'reconnecting' | 'disconnected'
  const [dataSource, setDataSource] = useState(
    IS_DEMO_FALLBACK_ENABLED ? 'demo' : 'unavailable'
  ); // 'live' | 'snapshot' | 'demo' | 'unavailable'
  const [backendMeta, setBackendMeta] = useState({
    reachable: false,
    database: 'unknown',
    version: null,
  });

  const [selectedDeviceId, setSelectedDeviceId] = useState(INITIAL_DEVICE_FILTER);
  const [activeDeviceId, setActiveDeviceId] = useState(
    INITIAL_DEVICE_FILTER || 'ESP32_001'
  );
  const [devices, setDevices] = useState([]);
  const [patients, setPatients] = useState([]);
  const [registryRevision, setRegistryRevision] = useState(0);
  const [livePatientTag, setLivePatientTag] = useState(null);

  const formatTime = useCallback((value) => {
    const dateObj =
      value instanceof Date ? value : value ? new Date(value) : new Date();
    if (Number.isNaN(dateObj.getTime())) {
      return new Date().toTimeString().split(' ')[0];
    }
    return dateObj.toTimeString().split(' ')[0];
  }, []);

  const [lastUpdated, setLastUpdated] = useState(null);
  const [vitals, setVitals] = useState(() =>
    IS_DEMO_FALLBACK_ENABLED
      ? { heartRate: 72, spo2: 99, temperature: 36.8 }
      : EMPTY_VITALS
  );
  const [sensorStatus, setSensorStatus] = useState(() =>
    IS_DEMO_FALLBACK_ENABLED ? createDemoSensors() : createIdleSensors()
  );
  const [mlAnalysis, setMlAnalysis] = useState(null);
  const [ecgStream, setEcgStream] = useState({ samples: [], batchId: 0 });
  const [ecgSampleRateHz, setEcgSampleRateHz] = useState(100);
  const [telemetryLatencyMs, setTelemetryLatencyMs] = useState(null);
  const [thresholds, setThresholds] = useState(DEFAULT_THRESHOLDS);
  const [historyPoints, setHistoryPoints] = useState([]);
  const [eventLogs, setEventLogs] = useState([]);

  const wsRef = useRef(null);
  const reconnectTimeoutRef = useRef(null);
  const reconnectAttemptsRef = useRef(0);
  const pingIntervalRef = useRef(null);
  const pingSentPerfRef = useRef(null);
  const wsRttMsRef = useRef(null);
  const lastPacketReceivedAtRef = useRef(0);
  const lastEcgBatchPerfRef = useRef(0);
  const staleMarkedRef = useRef(false);
  const activeDeviceRef = useRef(activeDeviceId);
  const selectedDeviceRef = useRef(selectedDeviceId);
  const seenAlertKeysRef = useRef(new Set());
  const lastPayloadKeyRef = useRef('');
  const backendReachableRef = useRef(false);
  const recentHistoryRef = useRef([]);
  const lastAlertTimeRef = useRef({});
  const periodicLogCounterRef = useRef(0);
  const lastPatientIdByDeviceRef = useRef({});

  const refreshRegistry = useCallback(() => {
    setLivePatientTag(null);
    setRegistryRevision((prev) => prev + 1);
  }, []);

  const handleSelectDevice = useCallback((nextDeviceId) => {
    lastPacketReceivedAtRef.current = 0;
    lastEcgBatchPerfRef.current = 0;
    staleMarkedRef.current = false;
    setLivePatientTag(null);
    setTelemetryLatencyMs(null);
    setSelectedDeviceId(nextDeviceId);
    if (nextDeviceId) {
      setActiveDeviceId(nextDeviceId);
    }
  }, []);

  useEffect(() => {
    selectedDeviceRef.current = selectedDeviceId;
  }, [selectedDeviceId]);

  useEffect(() => {
    activeDeviceRef.current = activeDeviceId;
  }, [activeDeviceId]);

  const appendEvents = useCallback(
    (items) => {
      if (!Array.isArray(items) || items.length === 0) return;

      setEventLogs((prev) => {
        const additions = [];
        for (const item of items) {
          if (!item || !item.message) continue;
          const rawTs = item.rawTimestamp || item.timestamp || '';
          const devId = item.deviceId || 'ESP32_001';
          const category = item.category || 'Telemetry';
          const dedupeKey = item.dedupe
            ? `${devId}|${rawTs}|${category}|${item.message}`
            : null;

          if (dedupeKey) {
            if (seenAlertKeysRef.current.has(dedupeKey)) {
              continue;
            }
            seenAlertKeysRef.current.add(dedupeKey);
            if (seenAlertKeysRef.current.size > 400) {
              const firstKey = seenAlertKeysRef.current.values().next().value;
              seenAlertKeysRef.current.delete(firstKey);
            }
          }

          additions.push({
            id:
              item.id ||
              `evt-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
            timestamp: formatTime(item.timestamp),
            severity: item.severity || 'nominal',
            category,
            message: item.message,
            deviceId: devId,
          });
        }

        if (additions.length === 0) {
          return prev;
        }
        return [...additions, ...prev].slice(0, MAX_EVENTS);
      });
    },
    [formatTime]
  );

  const addEvent = useCallback(
    (eventItem) => {
      appendEvents([eventItem]);
    },
    [appendEvents]
  );

  const clearEvents = useCallback(() => {
    setEventLogs([]);
  }, []);

  const registerSeenDevice = useCallback((deviceId) => {
    if (!deviceId) return;
    setDevices((prev) => {
      if (prev.some((d) => d.device_id === deviceId)) {
        return prev;
      }
      return [...prev, { device_id: deviceId, status: 'online' }];
    });
  }, []);

  const applyTelemetryPayload = useCallback(
    (data, source = 'live') => {
      if (!data || typeof data !== 'object') return;

      const payloadDeviceId = data.device_id || 'ESP32_001';
      registerSeenDevice(payloadDeviceId);

      // If filtering to a specific device, ignore telemetry from other nodes
      if (
        selectedDeviceRef.current &&
        payloadDeviceId !== selectedDeviceRef.current
      ) {
        return;
      }

      setActiveDeviceId(payloadDeviceId);

      const incomingPatientId = data.patient_id || null;
      const incomingPatientName = data.patient_name || null;
      const incomingSessionId = data.session_id || null;

      if (source === 'live') {
        setLivePatientTag({
          deviceId: payloadDeviceId,
          patientId: incomingPatientId,
          patientName: incomingPatientName,
          sessionId: incomingSessionId,
        });

        const prevPid = lastPatientIdByDeviceRef.current[payloadDeviceId];
        if (prevPid !== undefined && prevPid !== incomingPatientId) {
          seenAlertKeysRef.current.clear();
          setHistoryPoints([]);
          setEventLogs([]);
          refreshRegistry();
        }
        lastPatientIdByDeviceRef.current[payloadDeviceId] = incomingPatientId;
      }

      const isDeviceOffline = data.device_status === 'offline';

      if (source === 'live') {
        if (isDeviceOffline) {
          lastPacketReceivedAtRef.current = 0;
          staleMarkedRef.current = true;
          setTelemetryLatencyMs(null);
          setDataSource('unavailable');
        } else {
          lastPacketReceivedAtRef.current = Date.now();
          staleMarkedRef.current = false;
          setDataSource('live');

          const parsedTs = data.timestamp ? Date.parse(data.timestamp) : NaN;
          const deliveryDelta = Number.isFinite(parsedTs)
            ? Date.now() - parsedTs
            : NaN;
          if (
            Number.isFinite(deliveryDelta) &&
            deliveryDelta >= 0 &&
            deliveryDelta <= 10000
          ) {
            setTelemetryLatencyMs(Math.max(1, Math.round(deliveryDelta)));
          } else if (
            typeof data.latency_ms === 'number' ||
            typeof wsRttMsRef.current === 'number'
          ) {
            const backendMs =
              typeof data.latency_ms === 'number' ? data.latency_ms : 0;
            const rttMs =
              typeof wsRttMsRef.current === 'number' ? wsRttMsRef.current : 0;
            setTelemetryLatencyMs(Math.max(1, Math.round(backendMs + rttMs)));
          } else if (typeof data.prediction?.latency_ms === 'number') {
            setTelemetryLatencyMs(
              Math.max(1, Math.round(data.prediction.latency_ms))
            );
          } else {
            setTelemetryLatencyMs(null);
          }
        }
      } else {
        setDataSource(isDeviceOffline ? 'unavailable' : source);
        setTelemetryLatencyMs(null);
      }

      const rawSensors = data.sensors || {};
      const pulseConnected = isDeviceOffline
        ? false
        : Boolean(rawSensors.pulse_oximeter ?? true);
      const tempConnected = isDeviceOffline
        ? false
        : Boolean(rawSensors.temp_probe ?? true);
      const ecgConnected = isDeviceOffline
        ? false
        : Boolean(rawSensors.ecg ?? true);
      const leadsConnected = isDeviceOffline
        ? false
        : Boolean(data.leads_connected ?? ecgConnected);

      setVitals({
        heartRate:
          isDeviceOffline ||
          (!pulseConnected && !ecgConnected) ||
          data.heart_rate === null
            ? null
            : typeof data.heart_rate === 'number'
            ? Math.round(data.heart_rate)
            : null,
        spo2:
          isDeviceOffline || !pulseConnected || data.spo2 === null
            ? null
            : typeof data.spo2 === 'number'
            ? Math.round(data.spo2)
            : null,
        temperature:
          isDeviceOffline || !tempConnected || data.temperature === null
            ? null
            : typeof data.temperature === 'number'
            ? Number(data.temperature.toFixed(1))
            : null,
      });

      setSensorStatus({
        pulseOximeter: {
          name: 'Pulse oximeter',
          connected: pulseConnected,
          statusText: pulseConnected ? 'Connected' : 'Disconnected',
        },
        temperatureProbe: {
          name: 'Temperature probe',
          connected: tempConnected,
          statusText: tempConnected ? 'Connected' : 'Disconnected',
        },
        ecgModule: {
          name: 'ECG module',
          connected: ecgConnected,
          statusText: ecgConnected ? 'Connected' : 'Disconnected',
          signalQuality: isDeviceOffline
            ? 'No signal'
            : data.ecg_signal_quality ||
              (leadsConnected ? 'Good' : 'Leads Off'),
          leadsConnected,
        },
      });

      if (isDeviceOffline) {
        setEcgStream((prev) => ({ samples: [], batchId: prev.batchId + 1 }));
      } else {
        setMlAnalysis((prev) => buildMlState(data, prev));
        if (Array.isArray(data.ecg_samples) && data.ecg_samples.length > 0) {
          const nowPerf = performance.now();
          if (source === 'live' && lastEcgBatchPerfRef.current > 0) {
            const elapsedSec = (nowPerf - lastEcgBatchPerfRef.current) / 1000;
            if (elapsedSec >= 0.08 && elapsedSec <= 3.0) {
              const instantHz = data.ecg_samples.length / elapsedSec;
              const clampedHz = Math.max(25, Math.min(250, instantHz));
              setEcgSampleRateHz((prevHz) => Math.round(prevHz * 0.7 + clampedHz * 0.3));
            }
          }
          if (source === 'live') {
            lastEcgBatchPerfRef.current = nowPerf;
          }
          setEcgStream((prev) => ({
            samples: data.ecg_samples,
            batchId: prev.batchId + 1,
          }));
        }
      }

      const payloadTimestamp = data.timestamp || '';
      const payloadKey = `${payloadDeviceId}|${payloadTimestamp}`;
      const isNewPayload = payloadKey !== lastPayloadKeyRef.current;
      lastPayloadKeyRef.current = payloadKey;

      if (source === 'live' && !isDeviceOffline && isNewPayload) {
        const nextPoint = toHistoryPoint(data, formatTime);
        if (nextPoint) {
          setHistoryPoints((prev) => [...prev, nextPoint].slice(-MAX_HISTORY_POINTS));
        }
      }

      if (isNewPayload && Array.isArray(data.alerts) && data.alerts.length > 0) {
        appendEvents(
          data.alerts
            .slice()
            .reverse()
            .map((alert) => ({
              severity: alert.severity || 'warning',
              category: alert.category || 'System',
              message: alert.message || alert.text,
              deviceId: payloadDeviceId,
              timestamp: payloadTimestamp || undefined,
              rawTimestamp: payloadTimestamp,
              dedupe: true,
            }))
        );
      } else if (isNewPayload && data.alert) {
        appendEvents([
          {
            severity: 'warning',
            category: 'Alert',
            message: String(data.alert),
            deviceId: payloadDeviceId,
            timestamp: payloadTimestamp || undefined,
            rawTimestamp: payloadTimestamp,
            dedupe: true,
          },
        ]);
      }

      setLastUpdated(formatTime(payloadTimestamp || undefined));
    },
    [appendEvents, formatTime, refreshRegistry, registerSeenDevice]
  );

  const activePatient = useMemo(() => {
    const matchedFromRoster = patients.find(
      (p) => p.status === 'active' && p.device_id === activeDeviceId
    );
    if (matchedFromRoster) {
      return matchedFromRoster;
    }

    const matchedDevice = devices.find((d) => d.device_id === activeDeviceId);
    const patientId =
      matchedDevice?.patient_id ||
      (livePatientTag?.deviceId === activeDeviceId ? livePatientTag.patientId : null);
    if (!patientId) {
      return null;
    }
    const existingById = patients.find((p) => p.patient_id === patientId);
    if (existingById) {
      return existingById.status === 'active' ? existingById : null;
    }
    return {
      patient_id: patientId,
      name:
        matchedDevice?.patient_name ||
        (livePatientTag?.deviceId === activeDeviceId ? livePatientTag.patientName : null) ||
        patientId,
      age: null,
      ward: matchedDevice?.location || null,
      bed: null,
      device_id: activeDeviceId,
      active_session_id:
        matchedDevice?.active_session_id ||
        (livePatientTag?.deviceId === activeDeviceId ? livePatientTag.sessionId : null),
      status: 'active',
    };
  }, [activeDeviceId, devices, livePatientTag, patients]);

  const activePatientId = activePatient?.patient_id || undefined;

  // Initial & device/patient-change REST bootstrap hydration
  useEffect(() => {
    const controller = new AbortController();
    const deviceFilter = selectedDeviceId || undefined;

    async function hydrateFromBackend() {
      const [healthRes, devicesRes, patientsRes] = await Promise.allSettled([
        fetchBackendHealth({ signal: controller.signal }),
        fetchDevices({ signal: controller.signal }),
        fetchPatients({ status: 'all', signal: controller.signal }),
      ]);

      if (controller.signal.aborted) return;

      if (healthRes.status === 'fulfilled' && healthRes.value) {
        backendReachableRef.current = true;
        setBackendMeta({
          reachable: true,
          database: healthRes.value.database || 'in-memory',
          version: healthRes.value.version || null,
        });
        if (healthRes.value.thresholds) {
          setThresholds(mergeThresholds(healthRes.value.thresholds));
        }
      }

      let resolvedDevice = deviceFilter;
      let resolvedDevicesList = [];
      if (devicesRes.status === 'fulfilled' && Array.isArray(devicesRes.value)) {
        resolvedDevicesList = devicesRes.value;
        setDevices(devicesRes.value);
        const deviceExists =
          resolvedDevice &&
          devicesRes.value.some((d) => d.device_id === resolvedDevice);
        if (resolvedDevice && devicesRes.value.length > 0 && !deviceExists) {
          resolvedDevice = devicesRes.value[0].device_id;
          setSelectedDeviceId('');
          setActiveDeviceId(resolvedDevice);
        } else if (resolvedDevice) {
          setActiveDeviceId(resolvedDevice);
        } else if (devicesRes.value.length > 0) {
          resolvedDevice = devicesRes.value[0].device_id;
          setActiveDeviceId(resolvedDevice);
        }
      } else if (resolvedDevice) {
        setActiveDeviceId(resolvedDevice);
      }

      let resolvedPatientId;
      let resolvedPatientsList = [];
      if (patientsRes.status === 'fulfilled' && Array.isArray(patientsRes.value)) {
        resolvedPatientsList = patientsRes.value;
        setPatients(patientsRes.value);
      }

      const targetDevice = resolvedDevice || activeDeviceRef.current || 'ESP32_001';
      const boundPatient = resolvedPatientsList.find(
        (p) => p.status === 'active' && p.device_id === targetDevice
      );
      if (boundPatient) {
        resolvedPatientId = boundPatient.patient_id;
      } else {
        const boundDev = resolvedDevicesList.find((d) => d.device_id === targetDevice);
        if (boundDev?.patient_id) {
          resolvedPatientId = boundDev.patient_id;
        }
      }

      const [latestRes, alertsRes, historyRes] = await Promise.allSettled([
        fetchLatestReading({
          deviceId: resolvedPatientId ? undefined : deviceFilter,
          patientId: resolvedPatientId,
          signal: controller.signal,
        }),
        fetchAlerts({
          limit: MAX_EVENTS,
          deviceId: resolvedPatientId ? undefined : deviceFilter,
          patientId: resolvedPatientId,
          signal: controller.signal,
        }),
        fetchReadingHistory({
          limit: 120,
          deviceId: resolvedPatientId ? undefined : deviceFilter,
          patientId: resolvedPatientId,
          signal: controller.signal,
        }),
      ]);

      if (controller.signal.aborted) return;

      if (historyRes.status === 'fulfilled' && Array.isArray(historyRes.value?.readings)) {
        const mapped = historyRes.value.readings
          .slice()
          .reverse()
          .map((item) => toHistoryPoint(item, formatTime))
          .filter(Boolean);
        setHistoryPoints((prev) =>
          deviceFilter || resolvedPatientId || prev.length === 0
            ? mapped.slice(-MAX_HISTORY_POINTS)
            : prev
        );
      } else if (resolvedPatientId) {
        setHistoryPoints([]);
      }

      if (alertsRes.status === 'fulfilled' && alertsRes.value?.alerts) {
        if (resolvedPatientId || deviceFilter) {
          seenAlertKeysRef.current.clear();
        }
        const hydratedAlerts = alertsRes.value.alerts.map((alert, idx) => {
          const rawTs = alert.timestamp || alert.created_at || '';
          const devId = alert.device_id || deviceFilter || targetDevice;
          const category = alert.category || 'System';
          const message = alert.message || alert.text || '';
          const key = `${devId}|${rawTs}|${category}|${message}`;
          seenAlertKeysRef.current.add(key);

          return {
            id: alert.id || `hist-${idx}-${rawTs}`,
            timestamp: formatTime(rawTs || undefined),
            severity: alert.severity || 'warning',
            category,
            message,
            deviceId: devId,
          };
        });
        setEventLogs((prev) => {
          if (deviceFilter || resolvedPatientId) {
            return hydratedAlerts.slice(0, MAX_EVENTS);
          }
          const hydratedKeys = new Set(
            hydratedAlerts.map(
              (e) => `${e.deviceId}|${e.timestamp}|${e.category}|${e.message}`
            )
          );
          const newerLive = prev.filter(
            (e) =>
              !hydratedKeys.has(
                `${e.deviceId}|${e.timestamp}|${e.category}|${e.message}`
              )
          );
          return [...newerLive, ...hydratedAlerts].slice(0, MAX_EVENTS);
        });
      }

      if (
        latestRes.status === 'fulfilled' &&
        latestRes.value &&
        (lastPacketReceivedAtRef.current === 0 ||
          !wsRef.current ||
          wsRef.current.readyState !== WebSocket.OPEN)
      ) {
        applyTelemetryPayload(latestRes.value, 'snapshot');
      } else if (
        (deviceFilter || resolvedPatientId) &&
        (!latestRes.value || latestRes.status !== 'fulfilled') &&
        lastPacketReceivedAtRef.current === 0
      ) {
        setDataSource('unavailable');
        setVitals(EMPTY_VITALS);
        setMlAnalysis(null);
        setEcgStream((prev) => ({ samples: [], batchId: prev.batchId + 1 }));
        setSensorStatus(createIdleSensors('Awaiting data'));
      }
    }

    hydrateFromBackend();

    return () => {
      controller.abort();
    };
  }, [selectedDeviceId, activePatientId, registryRevision, applyTelemetryPayload, formatTime]);

  // Persistent WebSocket stream with ping/pong keepalive and bounded backoff
  useEffect(() => {
    let isMounted = true;
    const wsUrl = buildWebSocketUrl();

    const clearSocketTimers = () => {
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }
      if (pingIntervalRef.current) {
        clearInterval(pingIntervalRef.current);
        pingIntervalRef.current = null;
      }
    };

    const scheduleReconnect = () => {
      if (!isMounted) return;
      const attempt = reconnectAttemptsRef.current;
      const delay =
        RECONNECT_DELAYS_MS[Math.min(attempt, RECONNECT_DELAYS_MS.length - 1)];
      reconnectAttemptsRef.current += 1;

      setConnectionStatus(attempt >= 2 ? 'disconnected' : 'reconnecting');
      if (attempt >= 2 && !IS_DEMO_FALLBACK_ENABLED) {
        setTelemetryLatencyMs(null);
        setSensorStatus((prev) => ({
          pulseOximeter: {
            ...prev.pulseOximeter,
            connected: false,
            statusText: 'Offline',
          },
          temperatureProbe: {
            ...prev.temperatureProbe,
            connected: false,
            statusText: 'Offline',
          },
          ecgModule: {
            ...prev.ecgModule,
            connected: false,
            statusText: 'Offline',
            signalQuality: 'No signal',
          },
        }));
      }

      reconnectTimeoutRef.current = setTimeout(connectWebSocket, delay);
    };

    const connectWebSocket = () => {
      if (!isMounted) return;
      clearSocketTimers();
      setConnectionStatus(
        reconnectAttemptsRef.current >= 2 ? 'disconnected' : 'reconnecting'
      );

      try {
        const socket = new WebSocket(wsUrl);
        wsRef.current = socket;

        socket.onopen = () => {
          if (!isMounted) return;
          reconnectAttemptsRef.current = 0;
          setConnectionStatus('connected');
          setBackendMeta((prev) => ({ ...prev, reachable: true }));

          if (!backendReachableRef.current) {
            const deviceFilter = selectedDeviceRef.current || undefined;
            Promise.allSettled([
              fetchBackendHealth(),
              fetchDevices(),
              fetchPatients({ status: 'all' }),
              fetchAlerts({ limit: MAX_EVENTS, deviceId: deviceFilter }),
            ]).then(([healthRes, devicesRes, patientsRes, alertsRes]) => {
              if (!isMounted) return;
              if (healthRes.status === 'fulfilled' && healthRes.value) {
                backendReachableRef.current = true;
                setBackendMeta({
                  reachable: true,
                  database: healthRes.value.database || 'in-memory',
                  version: healthRes.value.version || null,
                });
                if (healthRes.value.thresholds) {
                  setThresholds(mergeThresholds(healthRes.value.thresholds));
                }
              }
              if (devicesRes.status === 'fulfilled' && Array.isArray(devicesRes.value)) {
                setDevices(devicesRes.value);
              }
              if (patientsRes.status === 'fulfilled' && Array.isArray(patientsRes.value)) {
                setPatients(patientsRes.value);
              }
              if (alertsRes.status === 'fulfilled' && alertsRes.value?.alerts) {
                appendEvents(
                  alertsRes.value.alerts
                    .slice()
                    .reverse()
                    .map((alert) => ({
                      severity: alert.severity || 'warning',
                      category: alert.category || 'System',
                      message: alert.message || alert.text || '',
                      deviceId: alert.device_id || deviceFilter || 'ESP32_001',
                      timestamp: alert.timestamp || alert.created_at || undefined,
                      rawTimestamp: alert.timestamp || alert.created_at || '',
                      dedupe: true,
                    }))
                );
              }
            });
          }

          addEvent({
            severity: 'nominal',
            category: 'Network',
            message: 'WebSocket stream connected',
            deviceId: selectedDeviceRef.current || 'Backend',
          });

          const sendPing = () => {
            if (socket.readyState === WebSocket.OPEN) {
              pingSentPerfRef.current = performance.now();
              socket.send(JSON.stringify({ type: 'ping' }));
            }
          };

          sendPing();
          pingIntervalRef.current = setInterval(sendPing, PING_INTERVAL_MS);
        };

        socket.onmessage = (event) => {
          if (!isMounted) return;
          try {
            const data = JSON.parse(event.data);
            if (!data) return;
            if (data.type === 'pong') {
              if (pingSentPerfRef.current !== null) {
                wsRttMsRef.current = Math.max(
                  1,
                  Math.round(performance.now() - pingSentPerfRef.current)
                );
                pingSentPerfRef.current = null;
              }
              return;
            }
            setConnectionStatus('connected');
            applyTelemetryPayload(data, 'live');
          } catch {
            // Non-JSON frame ignored
          }
        };

        socket.onclose = () => {
          if (!isMounted) return;
          clearSocketTimers();
          if (wsRef.current === socket) {
            wsRef.current = null;
          }
          scheduleReconnect();
        };

        socket.onerror = () => {
          if (socket.readyState === WebSocket.OPEN) {
            socket.close();
          }
        };
      } catch {
        scheduleReconnect();
      }
    };

    connectWebSocket();

    return () => {
      isMounted = false;
      clearSocketTimers();
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [addEvent, appendEvents, applyTelemetryPayload]);

  // Real-time sensor staleness watchdog when hardware stops transmitting
  useEffect(() => {
    if (IS_DEMO_FALLBACK_ENABLED) return undefined;

    const timer = setInterval(() => {
      if (lastPacketReceivedAtRef.current === 0 || staleMarkedRef.current) {
        return;
      }
      if (Date.now() - lastPacketReceivedAtRef.current > STALE_TIMEOUT_MS) {
        staleMarkedRef.current = true;
        lastEcgBatchPerfRef.current = 0;
        setTelemetryLatencyMs(null);
        setDataSource('stale');
        setVitals(EMPTY_VITALS);
        setEcgStream((prev) => ({ samples: [], batchId: prev.batchId + 1 }));
        setSensorStatus(createIdleSensors('Disconnected'));
        addEvent({
          severity: 'warning',
          category: 'Hardware',
          message: `No telemetry received from ${activeDeviceRef.current || 'ESP32_001'} (${Math.round(STALE_TIMEOUT_MS / 1000)}s timeout)`,
          deviceId: activeDeviceRef.current || 'ESP32_001',
        });
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [addEvent]);

  // Opt-in offline demo simulation (only active when VITE_ENABLE_DEMO_FALLBACK=true)
  useEffect(() => {
    if (!IS_DEMO_FALLBACK_ENABLED) return undefined;

    const checkDemoThresholds = (hr, spo2, temp) => {
      const now = Date.now();
      const cooldown = 25000;
      if (spo2 < 95 && now - (lastAlertTimeRef.current.low_spo2 || 0) > cooldown) {
        lastAlertTimeRef.current.low_spo2 = now;
        addEvent({
          severity: spo2 < 90 ? 'critical' : 'warning',
          category: 'Vitals',
          message: `Low SpO2: ${spo2}% (Threshold: 95%)`,
        });
      }
      if (hr > 100 && now - (lastAlertTimeRef.current.high_hr || 0) > cooldown) {
        lastAlertTimeRef.current.high_hr = now;
        addEvent({
          severity: 'warning',
          category: 'Vitals',
          message: `High heart rate: ${hr} BPM (Threshold: 100 BPM)`,
        });
      }
      if (temp > 37.5 && now - (lastAlertTimeRef.current.high_temp || 0) > cooldown) {
        lastAlertTimeRef.current.high_temp = now;
        addEvent({
          severity: 'warning',
          category: 'Vitals',
          message: `High temperature: ${temp} °C (Threshold: 37.5 °C)`,
        });
      }
    };

    const interval = setInterval(() => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        return;
      }

      setDataSource('demo');
      setSensorStatus(createDemoSensors());
      setVitals((prev) => {
        const baseHr = typeof prev.heartRate === 'number' ? prev.heartRate : 72;
        const baseSpo2 = typeof prev.spo2 === 'number' ? prev.spo2 : 99;
        const baseTemp =
          typeof prev.temperature === 'number' ? prev.temperature : 36.8;

        const newHr = Math.round(
          Math.min(76, Math.max(69, baseHr + (Math.random() - 0.5) * 1.0))
        );
        const spo2Delta =
          Math.random() > 0.85 ? (Math.random() > 0.5 ? 0 : -1) : 0;
        const newSpo2 = Math.min(99, Math.max(98, baseSpo2 + spo2Delta));
        const newTemp = Number(
          Math.min(
            37.0,
            Math.max(36.6, baseTemp + (Math.random() - 0.49) * 0.04)
          ).toFixed(1)
        );

        const history = recentHistoryRef.current;
        history.push({ hr: newHr, spo2: newSpo2, temp: newTemp });
        if (history.length > 15) history.shift();

        const hrMean = history.reduce((acc, v) => acc + v.hr, 0) / history.length;
        const hrStd = Math.sqrt(
          history.reduce((acc, v) => acc + Math.pow(v.hr - hrMean, 2), 0) /
            history.length
        );
        const spo2Mean =
          history.reduce((acc, v) => acc + v.spo2, 0) / history.length;
        const tempMean =
          history.reduce((acc, v) => acc + v.temp, 0) / history.length;
        const deltaTemp = Math.abs(
          history[history.length - 1].temp - history[0].temp
        );
        const currentAnomalyScore = Number(
          Math.min(
            0.35,
            Math.max(
              0.04,
              0.07 +
                (Math.abs(newHr - 72) / 30) * 0.2 +
                ((100 - newSpo2) / 5) * 0.15 +
                (Math.random() - 0.5) * 0.02
            )
          ).toFixed(2)
        );

        setMlAnalysis({
          status: 'Normal',
          isAnomaly: false,
          anomalyScore: currentAnomalyScore,
          threshold: 0.65,
          riskLevel: 'Nominal',
          trends: {
            heartRate: { direction: 'Stable', slope: '+0.0 bpm/min' },
            spo2: { direction: 'Steady', slope: '0.0 %/min' },
            temperature: { direction: 'Constant', slope: '+0.0 °C/hr' },
          },
          ecgPattern: {
            classification: 'Normal Sinus Rhythm',
            rrInterval: Math.round(60000 / newHr),
            rrVariance: Math.round(10 + Math.random() * 4),
          },
          features: {
            meanHr: Number(hrMean.toFixed(1)),
            stdHr: Number(hrStd.toFixed(1)),
            meanSpo2: Number(spo2Mean.toFixed(1)),
            meanTemp: Number(tempMean.toFixed(1)),
            deltaTemp: Number(deltaTemp.toFixed(2)),
            rmsEcg: Math.round(138 + Math.random() * 8),
          },
          inferenceLatencyMs: Number((3.5 + Math.random() * 0.8).toFixed(1)),
        });

        checkDemoThresholds(newHr, newSpo2, newTemp);

        setHistoryPoints((prevHist) =>
          [
            ...prevHist,
            {
              timestamp: formatTime(),
              rawTimestamp: new Date().toISOString(),
              deviceId: activeDeviceRef.current || 'ESP32_001',
              heartRate: newHr,
              spo2: newSpo2,
              temperature: newTemp,
              anomalyScore: currentAnomalyScore,
            },
          ].slice(-MAX_HISTORY_POINTS)
        );

        periodicLogCounterRef.current += 1;
        if (periodicLogCounterRef.current >= 18) {
          periodicLogCounterRef.current = 0;
          addEvent({
            severity: 'nominal',
            category: 'ML Model',
            message: `Demo evaluation: Normal (Score: ${currentAnomalyScore.toFixed(2)})`,
          });
        }

        return { heartRate: newHr, spo2: newSpo2, temperature: newTemp };
      });

      setTelemetryLatencyMs(Math.round(4 + Math.random() * 6));
      setLastUpdated(formatTime());
    }, 2500);

    return () => clearInterval(interval);
  }, [addEvent, formatTime]);

  return {
    connectionStatus,
    dataSource,
    isStale: dataSource === 'stale',
    backendMeta,
    thresholds,
    lastUpdated,
    vitals,
    sensorStatus,
    mlAnalysis,
    ecgSamples: ecgStream.samples,
    ecgBatchId: ecgStream.batchId,
    ecgSampleRateHz,
    telemetryLatencyMs,
    historyPoints,
    deviceId: activeDeviceId,
    selectedDeviceId,
    onSelectDevice: handleSelectDevice,
    devices,
    patients,
    activePatient,
    refreshRegistry,
    eventLogs,
    clearEvents,
    addEvent,
  };
}

export default useTelemetry;
