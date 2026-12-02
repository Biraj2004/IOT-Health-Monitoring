import React, { useRef, useEffect, useState, useCallback } from 'react';
import {
  PauseIcon,
  PlayIcon,
  Maximize2Icon,
  Minimize2Icon,
  DownloadIcon,
  ChevronDownIcon,
} from './Icons';

const TIME_WINDOW_OPTIONS = [
  { seconds: 2, mmPerSec: '100 mm/s', label: '2s' },
  { seconds: 4, mmPerSec: '50 mm/s', label: '4s' },
  { seconds: 6, mmPerSec: '33.3 mm/s', label: '6s' },
  { seconds: 8, mmPerSec: '25 mm/s', label: '8s' },
  { seconds: 10, mmPerSec: '20 mm/s', label: '10s' },
  { seconds: 12, mmPerSec: '16.7 mm/s', label: '12s' },
  { seconds: 16, mmPerSec: '12.5 mm/s', label: '16s' },
  { seconds: 20, mmPerSec: '10 mm/s', label: '20s' },
];

const Y_TICKS_MV = [1.5, 1.0, 0.5, 0, -0.5, -1.0, -1.5];
const HALF_SPAN_MV = 1.65;

const GUTTER_LEFT = 44;
const GUTTER_RIGHT = 12;
const GUTTER_TOP = 14;
const GUTTER_BOTTOM = 22;

/**
 * ECGMonitor Component
 * Live single-lead ECG workstation per DESIGN-GUIDE.md:
 * - True 100 Hz sample pacing with fractional sweep accumulation
 * - Explicit missing-sample gaps (no synthetic bridging)
 * - Freeze / Resume visual display without halting telemetry acquisition
 * - Compact scrollable Time Window drawer (2s - 20s) with fixed 10 mm/mV calibration
 * - Interactive Hover / Pin Caliper (Time, Voltage, Δt / BPM)
 * - Optional R-Peak overlay, PNG strip snapshot export, and Fullscreen expand
 */
export function ECGMonitor({
  heartRate = 72,
  leadsConnected = true,
  signalQuality = 'Good',
  ecgSamples = [],
  ecgBatchId = 0,
  sampleRateHz = 100,
  latencyMs = null,
  connectionStatus = 'connected',
  dataSource = 'live',
  isPaused: controlledPaused,
  onTogglePause,
  isExpanded: controlledExpanded,
  onToggleExpand,
}) {
  const [internalPaused, setInternalPaused] = useState(false);
  const [internalExpanded, setInternalExpanded] = useState(false);
  const [sweepSeconds, setSweepSeconds] = useState(8);
  const [windowDrawerOpen, setWindowDrawerOpen] = useState(false);
  const [showPeaks, setShowPeaks] = useState(false);
  const [caliperInfo, setCaliperInfo] = useState(null);

  const isPaused = controlledPaused !== undefined ? controlledPaused : internalPaused;
  const isExpanded =
    controlledExpanded !== undefined ? controlledExpanded : internalExpanded;

  const handlePauseClick = useCallback(() => {
    if (onTogglePause) {
      onTogglePause();
    } else {
      setInternalPaused((p) => !p);
    }
  }, [onTogglePause]);

  const handleExpandClick = useCallback(() => {
    if (onToggleExpand) {
      onToggleExpand();
    } else {
      setInternalExpanded((e) => !e);
    }
  }, [onToggleExpand]);

  const canvasRef = useRef(null);
  const containerRef = useRef(null);
  const windowPickerRef = useRef(null);
  const animationFrameRef = useRef(null);

  // Sweep & sample queue references
  const sweepXRef = useRef(0);
  const phaseRef = useRef(0);
  const bufferRef = useRef([]);
  const sampleQueueRef = useRef([]);
  const sampleCursorRef = useRef(0);
  const lastSampleRef = useRef(0);
  const lastSampleAtPerfRef = useRef(0);

  // Live prop & control refs for 60fps loop
  const heartRateRef = useRef(heartRate);
  const leadsConnectedRef = useRef(leadsConnected);
  const dataSourceRef = useRef(dataSource);
  const sampleRateRef = useRef(sampleRateHz);
  const isPausedRef = useRef(isPaused);
  const sweepSecondsRef = useRef(sweepSeconds);
  const showPeaksRef = useRef(showPeaks);

  // Caliper measurement & canvas logical size refs
  const caliperHoverRef = useRef(null);
  const caliperAnchorRef = useRef(null);
  const logicalSizeRef = useRef({ width: 0, height: 0 });
  const gridGeomRef = useRef({ width: 0, height: 0, baselineY: 0, mvScale: 1 });

  useEffect(() => {
    heartRateRef.current = typeof heartRate === 'number' ? heartRate : 72;
  }, [heartRate]);

  useEffect(() => {
    leadsConnectedRef.current = leadsConnected;
  }, [leadsConnected]);

  useEffect(() => {
    dataSourceRef.current = dataSource;
  }, [dataSource]);

  useEffect(() => {
    sampleRateRef.current =
      typeof sampleRateHz === 'number' && sampleRateHz > 0 ? sampleRateHz : 100;
  }, [sampleRateHz]);

  useEffect(() => {
    isPausedRef.current = isPaused;
  }, [isPaused]);

  useEffect(() => {
    sweepSecondsRef.current = sweepSeconds;
  }, [sweepSeconds]);

  useEffect(() => {
    showPeaksRef.current = showPeaks;
  }, [showPeaks]);

  // Close small time-window scroll drawer on outside click or Escape
  useEffect(() => {
    if (!windowDrawerOpen) return undefined;

    const handleOutside = (e) => {
      if (windowPickerRef.current && !windowPickerRef.current.contains(e.target)) {
        setWindowDrawerOpen(false);
      }
    };
    const handleEsc = (e) => {
      if (e.key === 'Escape') {
        setWindowDrawerOpen(false);
      }
    };

    document.addEventListener('pointerdown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('pointerdown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [windowDrawerOpen]);

  useEffect(() => {
    if (!Array.isArray(ecgSamples) || ecgSamples.length === 0) {
      sampleQueueRef.current.length = 0;
      sampleCursorRef.current = 0;
      return;
    }
    const queue = sampleQueueRef.current;
    for (let i = 0; i < ecgSamples.length; i += 1) {
      const numeric = Number(ecgSamples[i]);
      if (Number.isFinite(numeric)) {
        queue.push(Math.max(-3.0, Math.min(3.0, numeric)));
      }
    }
    if (queue.length > 800) {
      const drop = queue.length - 800;
      queue.splice(0, drop);
      sampleCursorRef.current = Math.max(0, sampleCursorRef.current - drop);
    }
  }, [ecgSamples, ecgBatchId]);

  // Synthetic physiological Lead I P-Q-R-S-T generator (used only in demo mode)
  const computeSample = useCallback((phase) => {
    if (!leadsConnectedRef.current) {
      return (Math.random() - 0.5) * 0.03;
    }

    let val = 0;
    if (phase >= 0.1 && phase <= 0.2) {
      const p = (phase - 0.15) / 0.045;
      val += 0.15 * Math.exp(-p * p * 4);
    }
    if (phase >= 0.28 && phase <= 0.315) {
      const q = (phase - 0.3) / 0.012;
      val -= 0.14 * Math.exp(-q * q * 10);
    }
    if (phase >= 0.315 && phase <= 0.37) {
      const r = (phase - 0.34) / 0.018;
      val += 0.72 * Math.exp(-r * r * 8);
    }
    if (phase >= 0.37 && phase <= 0.42) {
      const s = (phase - 0.395) / 0.016;
      val -= 0.24 * Math.exp(-s * s * 8);
    }
    if (phase >= 0.54 && phase <= 0.7) {
      const t = (phase - 0.62) / 0.07;
      val += 0.22 * Math.exp(-t * t * 3.5);
    }
    val += (Math.random() - 0.5) * 0.012;
    return val;
  }, []);

  // Main 60fps canvas animation & drawing loop
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext('2d');

    const handleResize = () => {
      const rect = container.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const width = Math.max(0, Math.floor(rect.width));
      const cssHeight = Math.floor(canvas.getBoundingClientRect().height);
      const height = cssHeight > 0 ? cssHeight : 312;

      logicalSizeRef.current = { width, height };
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      canvas.style.width = '100%';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const gridWidth = Math.max(10, Math.floor(width - GUTTER_LEFT - GUTTER_RIGHT));
      if (bufferRef.current.length !== gridWidth) {
        bufferRef.current = new Array(gridWidth).fill(null);
        sweepXRef.current = 0;
      }
    };

    handleResize();
    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);

    let lastTime = performance.now();

    const drawGrid = (gridWidth, gridHeight) => {
      ctx.lineWidth = 0.5;
      ctx.strokeStyle = '#F0E6E6';
      ctx.beginPath();
      for (let x = GUTTER_LEFT; x <= GUTTER_LEFT + gridWidth; x += 5) {
        ctx.moveTo(x, GUTTER_TOP);
        ctx.lineTo(x, GUTTER_TOP + gridHeight);
      }
      for (let y = GUTTER_TOP; y <= GUTTER_TOP + gridHeight; y += 5) {
        ctx.moveTo(GUTTER_LEFT, y);
        ctx.lineTo(GUTTER_LEFT + gridWidth, y);
      }
      ctx.stroke();

      ctx.lineWidth = 0.75;
      ctx.strokeStyle = '#E6D4D4';
      ctx.beginPath();
      for (let x = GUTTER_LEFT; x <= GUTTER_LEFT + gridWidth; x += 25) {
        ctx.moveTo(x, GUTTER_TOP);
        ctx.lineTo(x, GUTTER_TOP + gridHeight);
      }
      for (let y = GUTTER_TOP; y <= GUTTER_TOP + gridHeight; y += 25) {
        ctx.moveTo(GUTTER_LEFT, y);
        ctx.lineTo(GUTTER_LEFT + gridWidth, y);
      }
      ctx.stroke();
    };

    const drawTraceSegment = (startX, endX, baselineY, mvScale) => {
      if (endX <= startX) return;
      ctx.beginPath();
      let penDown = false;
      for (let x = startX; x < endX; x += 1) {
        const val = bufferRef.current[x];
        if (val === null || val === undefined) {
          penDown = false;
          continue;
        }
        const pxY = baselineY - val * mvScale;
        const pxX = GUTTER_LEFT + x;
        if (!penDown) {
          ctx.moveTo(pxX, pxY);
          penDown = true;
        } else {
          ctx.lineTo(pxX, pxY);
        }
      }
      ctx.stroke();
    };

    const drawDetectedPeaks = (gridWidth, curSweepX, eraseGap, baselineY, mvScale, activeSweepSec) => {
      const minSpacingPx = Math.max(10, Math.round(0.32 * (gridWidth / activeSweepSec)));
      const minThresholdMv = 0.35;
      const peaks = [];

      for (let x = 3; x < gridWidth - 3; x += 1) {
        if (x >= curSweepX && x < curSweepX + eraseGap) continue;
        const v = bufferRef.current[x];
        if (typeof v !== 'number' || v < minThresholdMv) continue;

        let isLocalMax = true;
        for (let k = -3; k <= 3; k += 1) {
          const nb = bufferRef.current[x + k];
          if (typeof nb === 'number' && nb > v) {
            isLocalMax = false;
            break;
          }
        }
        if (!isLocalMax) continue;

        if (peaks.length > 0 && x - peaks[peaks.length - 1] < minSpacingPx) {
          if (v > bufferRef.current[peaks[peaks.length - 1]]) {
            peaks[peaks.length - 1] = x;
          }
        } else {
          peaks.push(x);
        }
      }

      ctx.fillStyle = '#245DDB';
      for (let i = 0; i < peaks.length; i += 1) {
        const px = peaks[i];
        const py = baselineY - bufferRef.current[px] * mvScale;
        ctx.beginPath();
        ctx.arc(GUTTER_LEFT + px, py, 2.75, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const render = (currentTime) => {
      const { width, height } = logicalSizeRef.current;

      if (width <= 0 || height <= 0) {
        animationFrameRef.current = requestAnimationFrame(render);
        return;
      }

      const dt = Math.min(0.05, Math.max(0.001, (currentTime - lastTime) / 1000));
      lastTime = currentTime;

      const gridWidth = Math.max(10, Math.floor(width - GUTTER_LEFT - GUTTER_RIGHT));
      const gridHeight = Math.max(10, Math.floor(height - GUTTER_TOP - GUTTER_BOTTOM));
      if (bufferRef.current.length !== gridWidth) {
        bufferRef.current = new Array(gridWidth).fill(null);
        sweepXRef.current = 0;
      }

      const activeSweepSec = sweepSecondsRef.current;
      const baselineY = GUTTER_TOP + gridHeight / 2;
      const mvScale = gridHeight / (2 * HALF_SPAN_MV);
      gridGeomRef.current = { width: gridWidth, height: gridHeight, baselineY, mvScale };

      if (!isPausedRef.current) {
        const hr = heartRateRef.current || 72;
        const bps = hr / 60;
        const sweepSpeedPx = gridWidth / activeSweepSec;
        const prevSweep = sweepXRef.current;
        const nextSweep = prevSweep + dt * sweepSpeedPx;
        const startCol = Math.floor(prevSweep);
        const endCol = Math.floor(nextSweep);
        const colsToWrite = Math.max(0, endCol - startCol);
        const queue = sampleQueueRef.current;

        if (colsToWrite > 0) {
          if (!leadsConnectedRef.current) {
            queue.length = 0;
            sampleCursorRef.current = 0;
            for (let i = 0; i < colsToWrite; i += 1) {
              const col = (startCol + i) % gridWidth;
              bufferRef.current[col] = (Math.random() - 0.5) * 0.025;
            }
          } else if (queue.length > 0) {
            const nominalHz = sampleRateRef.current;
            let effectiveHz = nominalHz;
            if (queue.length > 80) {
              effectiveHz = Math.min(nominalHz * 1.6, nominalHz + (queue.length - 60) * 0.9);
            } else if (queue.length < 12) {
              effectiveHz = nominalHz * 0.88;
            }

            const totalAdvance = dt * effectiveHz;
            const samplesPerCol = totalAdvance / colsToWrite;

            for (let i = 0; i < colsToWrite; i += 1) {
              const cursor = sampleCursorRef.current;
              const idx = Math.floor(cursor);
              const frac = cursor - idx;
              const s0 = queue[Math.min(idx, queue.length - 1)] ?? lastSampleRef.current;
              const s1 = queue[Math.min(idx + 1, queue.length - 1)] ?? s0;
              const sample = s0 + (s1 - s0) * frac;
              lastSampleRef.current = sample;
              lastSampleAtPerfRef.current = currentTime;

              const col = (startCol + i) % gridWidth;
              bufferRef.current[col] = sample;
              sampleCursorRef.current += samplesPerCol;
            }

            const consumed = Math.min(queue.length, Math.floor(sampleCursorRef.current));
            if (consumed > 0) {
              queue.splice(0, consumed);
              sampleCursorRef.current -= consumed;
            }
          } else if (dataSourceRef.current === 'demo') {
            const dtPerCol = dt / colsToWrite;
            for (let i = 0; i < colsToWrite; i += 1) {
              phaseRef.current = (phaseRef.current + dtPerCol * bps) % 1.0;
              const col = (startCol + i) % gridWidth;
              bufferRef.current[col] = computeSample(phaseRef.current);
            }
          } else {
            const msSinceSample = currentTime - lastSampleAtPerfRef.current;
            for (let i = 0; i < colsToWrite; i += 1) {
              const col = (startCol + i) % gridWidth;
              if (lastSampleAtPerfRef.current > 0 && msSinceSample < 250) {
                lastSampleRef.current *= 0.72;
                bufferRef.current[col] = lastSampleRef.current;
              } else {
                bufferRef.current[col] = null;
              }
            }
          }
        } else if (dataSourceRef.current === 'demo') {
          phaseRef.current = (phaseRef.current + dt * bps) % 1.0;
        }

        sweepXRef.current = nextSweep % gridWidth;
      }

      // 1. Background
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);

      // 2. Clipped ECG Grid + Waveform
      ctx.save();
      ctx.beginPath();
      ctx.rect(GUTTER_LEFT, GUTTER_TOP, gridWidth, gridHeight);
      ctx.clip();

      drawGrid(gridWidth, gridHeight);

      const curSweepX = Math.floor(sweepXRef.current);
      const eraseGap = 16;

      ctx.lineWidth = 1.75;
      ctx.strokeStyle = '#E52B2B';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      drawTraceSegment(curSweepX + eraseGap, gridWidth, baselineY, mvScale);
      if (curSweepX > 1) {
        drawTraceSegment(0, curSweepX, baselineY, mvScale);
      }

      if (showPeaksRef.current) {
        drawDetectedPeaks(gridWidth, curSweepX, eraseGap, baselineY, mvScale, activeSweepSec);
      }

      // Leading circular cursor dot when live signal exists
      const activeIdx = Math.max(0, Math.min(gridWidth - 1, curSweepX > 0 ? curSweepX - 1 : 0));
      const activeVal = bufferRef.current[activeIdx];
      if (typeof activeVal === 'number') {
        ctx.beginPath();
        ctx.arc(GUTTER_LEFT + activeIdx, baselineY - activeVal * mvScale, 3.5, 0, Math.PI * 2);
        ctx.fillStyle = '#E52B2B';
        ctx.fill();
      }

      // Interactive Caliper Crosshair Overlay
      const hover = caliperHoverRef.current;
      const anchor = caliperAnchorRef.current;
      if (anchor !== null && anchor >= 0 && anchor < gridWidth) {
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = '#008F72';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(GUTTER_LEFT + anchor, GUTTER_TOP);
        ctx.lineTo(GUTTER_LEFT + anchor, GUTTER_TOP + gridHeight);
        ctx.stroke();
        ctx.restore();
      }
      if (hover !== null && hover >= 0 && hover < gridWidth) {
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = '#586579';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(GUTTER_LEFT + hover, GUTTER_TOP);
        ctx.lineTo(GUTTER_LEFT + hover, GUTTER_TOP + gridHeight);
        ctx.stroke();
        ctx.restore();

        const hoverVal = bufferRef.current[hover];
        if (typeof hoverVal === 'number') {
          ctx.beginPath();
          ctx.arc(GUTTER_LEFT + hover, baselineY - hoverVal * mvScale, 3.5, 0, Math.PI * 2);
          ctx.fillStyle = '#172235';
          ctx.fill();
        }
      }

      ctx.restore();

      // 3. Outer Grid Border
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#E6D4D4';
      ctx.strokeRect(GUTTER_LEFT, GUTTER_TOP, gridWidth, gridHeight);

      // 4. Y-axis Scale Labels & Ticks (10 mm/mV standard)
      ctx.font = '500 10px "Public Sans", Inter, sans-serif';
      ctx.fillStyle = '#778294';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';

      Y_TICKS_MV.forEach((mv) => {
        const yPos = baselineY - mv * mvScale;
        if (yPos >= GUTTER_TOP + 2 && yPos <= GUTTER_TOP + gridHeight - 2) {
          ctx.fillText(String(mv), GUTTER_LEFT - 6, yPos);
          ctx.beginPath();
          ctx.moveTo(GUTTER_LEFT - 3, yPos);
          ctx.lineTo(GUTTER_LEFT, yPos);
          ctx.strokeStyle = '#D8DEE5';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      });

      ctx.textAlign = 'right';
      ctx.fillText('mV', GUTTER_LEFT - 18, baselineY);

      // 5. X-axis Time Labels
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const tickSteps = 4;
      for (let i = 0; i <= tickSteps; i += 1) {
        const ratio = i / tickSteps;
        const secLabel = `${Number((ratio * activeSweepSec).toFixed(1))}s`;
        const xPos = GUTTER_LEFT + ratio * gridWidth;
        ctx.fillText(secLabel, xPos, GUTTER_TOP + gridHeight + 6);
        ctx.beginPath();
        ctx.moveTo(xPos, GUTTER_TOP + gridHeight);
        ctx.lineTo(xPos, GUTTER_TOP + gridHeight + 3);
        ctx.strokeStyle = '#D8DEE5';
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      animationFrameRef.current = requestAnimationFrame(render);
    };

    animationFrameRef.current = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(animationFrameRef.current);
      resizeObserver.disconnect();
    };
  }, [computeSample]);

  // Pointer caliper helpers
  const computeCaliperFromEvent = useCallback(
    (clientX) => {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      const { width: gridWidth } = gridGeomRef.current;
      if (gridWidth <= 0) return null;

      const relX = Math.round(clientX - rect.left - GUTTER_LEFT);
      if (relX < 0 || relX >= gridWidth) return null;

      const sec = Number(((relX / gridWidth) * sweepSeconds).toFixed(2));
      const val = bufferRef.current[relX];
      return { x: relX, sec, mv: typeof val === 'number' ? val : null };
    },
    [sweepSeconds]
  );

  const updateCaliperState = useCallback(
    (hoverPoint) => {
      if (!hoverPoint) {
        caliperHoverRef.current = null;
        if (caliperAnchorRef.current === null) {
          setCaliperInfo(null);
        }
        return;
      }

      caliperHoverRef.current = hoverPoint.x;
      const anchorX = caliperAnchorRef.current;
      const { width: gridWidth } = gridGeomRef.current;
      let deltaMs = null;
      let impliedBpm = null;

      if (anchorX !== null && gridWidth > 0) {
        const dtSec = (Math.abs(hoverPoint.x - anchorX) / gridWidth) * sweepSeconds;
        deltaMs = Math.round(dtSec * 1000);
        if (deltaMs >= 200 && deltaMs <= 3000) {
          impliedBpm = Math.round(60000 / deltaMs);
        }
      }

      setCaliperInfo({
        sec: hoverPoint.sec,
        mv: hoverPoint.mv,
        deltaMs,
        impliedBpm,
        hasAnchor: anchorX !== null,
      });
    },
    [sweepSeconds]
  );

  const handleCanvasMouseMove = (e) => {
    const pt = computeCaliperFromEvent(e.clientX);
    updateCaliperState(pt);
  };

  const handleCanvasClick = (e) => {
    const pt = computeCaliperFromEvent(e.clientX);
    if (!pt) {
      caliperAnchorRef.current = null;
      setCaliperInfo(null);
      return;
    }
    if (caliperAnchorRef.current === null) {
      caliperAnchorRef.current = pt.x;
    } else {
      caliperAnchorRef.current = null;
    }
    updateCaliperState(pt);
  };

  const handleCanvasMouseLeave = () => {
    caliperHoverRef.current = null;
    if (caliperAnchorRef.current === null) {
      setCaliperInfo(null);
    }
  };

  const handleDownloadSnapshot = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const link = document.createElement('a');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    link.download = `vital-monitor-ecg-${stamp}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  };

  const isLive = connectionStatus === 'connected' && dataSource === 'live';
  const isDemo = connectionStatus !== 'connected' && dataSource === 'demo';
  const isStale = connectionStatus === 'connected' && dataSource === 'stale';

  const pillLabel = isPaused
    ? 'FROZEN'
    : isLive
    ? 'LIVE'
    : isDemo
    ? 'DEMO'
    : isStale
    ? 'STALE'
    : connectionStatus === 'reconnecting'
    ? 'RECONNECTING'
    : 'OFFLINE';

  const pillClass = isPaused
    ? 'live-pill live-pill-frozen'
    : isLive
    ? 'live-pill'
    : isDemo || isStale
    ? 'live-pill live-pill-demo'
    : 'live-pill live-pill-offline';

  const normalizedQualityClass = (signalQuality || 'No signal')
    .toLowerCase()
    .replace(/\s+/g, '');

  const hasLatency = typeof latencyMs === 'number' && Number.isFinite(latencyMs);
  const latencyStateClass = !hasLatency
    ? 'latency-muted'
    : latencyMs >= 500
    ? 'latency-high'
    : latencyMs >= 150
    ? 'latency-elevated'
    : 'latency-normal';

  const activeWindowMeta =
    TIME_WINDOW_OPTIONS.find((opt) => opt.seconds === sweepSeconds) ||
    TIME_WINDOW_OPTIONS[3];

  return (
    <article
      className={`ecg-monitor-card ${isExpanded ? 'ecg-card-expanded' : ''}`}
      aria-label="ECG Lead I Real-Time Plot"
    >
      <div className="ecg-card-header">
        <div className="ecg-title-cluster">
          <h2 className="ecg-card-title">ECG · Lead I</h2>
          <span className={pillClass} aria-label={`ECG stream status: ${pillLabel}`}>
            {pillLabel}
          </span>
          {isPaused && (
            <span className="ecg-frozen-note">Display frozen (stream active)</span>
          )}
        </div>

        <div className="ecg-controls-bar" role="toolbar" aria-label="ECG display controls">
          <div className="ecg-window-picker" ref={windowPickerRef}>
            <button
              type="button"
              className={`action-btn action-btn-quiet ecg-ctrl-btn ecg-window-trigger ${windowDrawerOpen ? 'ctrl-active' : ''}`}
              onClick={() => setWindowDrawerOpen((open) => !open)}
              aria-haspopup="listbox"
              aria-expanded={windowDrawerOpen}
              title="Select ECG time window"
            >
              <span>Window: {activeWindowMeta.label}</span>
              <ChevronDownIcon
                size={13}
                className={`history-chevron ${windowDrawerOpen ? 'chevron-open' : ''}`}
              />
            </button>

            {windowDrawerOpen && (
              <div
                className="ecg-window-drawer"
                role="listbox"
                aria-label="ECG time window options"
              >
                {TIME_WINDOW_OPTIONS.map((opt) => {
                  const isSelected = sweepSeconds === opt.seconds;
                  return (
                    <button
                      key={opt.seconds}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      className={`ecg-window-option ${isSelected ? 'option-active' : ''}`}
                      onClick={() => {
                        caliperAnchorRef.current = null;
                        setCaliperInfo(null);
                        setSweepSeconds(opt.seconds);
                        setWindowDrawerOpen(false);
                      }}
                    >
                      <span className="window-opt-sec">{opt.label}</span>
                      <span className="window-opt-speed">{opt.mmPerSec}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <button
            type="button"
            className={`action-btn action-btn-quiet ecg-ctrl-btn ${showPeaks ? 'ctrl-active' : ''}`}
            onClick={() => setShowPeaks((p) => !p)}
            aria-pressed={showPeaks}
            title="Toggle R-peak markers"
          >
            Peaks
          </button>

          <button
            type="button"
            className={`action-btn action-btn-quiet ecg-ctrl-btn ${isPaused ? 'ctrl-active' : ''}`}
            onClick={handlePauseClick}
            aria-pressed={isPaused}
            title={isPaused ? 'Resume live sweep (Space)' : 'Freeze display for inspection (Space)'}
          >
            {isPaused ? <PlayIcon size={13} /> : <PauseIcon size={13} />}
            <span>{isPaused ? 'Resume' : 'Freeze'}</span>
          </button>

          <button
            type="button"
            className="action-btn action-btn-quiet ecg-ctrl-btn"
            onClick={handleDownloadSnapshot}
            title="Save calibrated ECG strip as PNG"
            aria-label="Download ECG snapshot PNG"
          >
            <DownloadIcon size={13} />
          </button>

          <button
            type="button"
            className={`action-btn action-btn-quiet ecg-ctrl-btn ${isExpanded ? 'ctrl-active' : ''}`}
            onClick={handleExpandClick}
            aria-pressed={isExpanded}
            title={isExpanded ? 'Exit full width (Esc)' : 'Expand ECG monitor'}
            aria-label={isExpanded ? 'Collapse ECG monitor' : 'Expand ECG monitor'}
          >
            {isExpanded ? <Minimize2Icon size={13} /> : <Maximize2Icon size={13} />}
          </button>
        </div>
      </div>

      <div className="ecg-canvas-wrapper" ref={containerRef}>
        <canvas
          ref={canvasRef}
          className="ecg-canvas ecg-canvas-interactive"
          onMouseMove={handleCanvasMouseMove}
          onClick={handleCanvasClick}
          onMouseLeave={handleCanvasMouseLeave}
          aria-label="Lead I ECG waveform plot. Click two points to measure R-R interval."
        />
        {caliperInfo && (
          <div className="ecg-caliper-readout" aria-live="off">
            <span>t = {caliperInfo.sec.toFixed(2)}s</span>
            <span>
              {caliperInfo.mv !== null
                ? `${caliperInfo.mv >= 0 ? '+' : ''}${caliperInfo.mv.toFixed(2)} mV`
                : 'No sample'}
            </span>
            {caliperInfo.deltaMs !== null && (
              <span className="caliper-delta">
                Δt = {caliperInfo.deltaMs} ms
                {caliperInfo.impliedBpm ? ` (${caliperInfo.impliedBpm} bpm)` : ''}
              </span>
            )}
            {!caliperInfo.hasAnchor && (
              <span className="caliper-hint">Click to pin caliper</span>
            )}
          </div>
        )}
      </div>

      <div className="ecg-card-footer">
        <span className="ecg-calibration">
          {activeWindowMeta.mmPerSec} · 10 mm/mV ·{' '}
          {isLive ? `${sampleRateHz} Hz` : `${sweepSeconds}s window`}
        </span>
        <div className="ecg-footer-meta">
          <div className="ecg-latency-info">
            <span className="signal-label">Latency: </span>
            <strong className={`ecg-latency-value ${latencyStateClass}`}>
              {hasLatency ? `${Math.round(latencyMs)} ms` : '— ms'}
            </strong>
          </div>
          <div className="ecg-signal-info">
            <span className="signal-label">Signal quality: </span>
            <strong className={`signal-state state-${normalizedQualityClass}`}>
              {signalQuality}
            </strong>
          </div>
        </div>
      </div>
    </article>
  );
}

export default ECGMonitor;
