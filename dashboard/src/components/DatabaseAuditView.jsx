import React, { useCallback, useEffect, useState } from 'react';
import {
  deleteDevice,
  fetchDatabaseRecords,
  fetchDatabaseSummary,
} from '../services/api';
import { DeviceRegisterForm } from './DeviceRegisterForm';
import { DatabaseIcon, RefreshIcon, TrashIcon } from './Icons';

const COLLECTIONS = [
  { key: 'patients', label: 'Patients' },
  { key: 'devices', label: 'Devices' },
  { key: 'vitals_records', label: 'Vitals Records' },
  { key: 'alerts', label: 'Alerts' },
];

function formatShortTimestamp(raw) {
  if (!raw) return '—';
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return String(raw);
  return new Date(parsed).toLocaleString(undefined, {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

/**
 * DatabaseAuditView Component
 * Live MongoDB Atlas & In-Memory Storage Audit Console:
 * - Displays active storage engine, collection counts, indexes, and 15-day TTL policy
 * - Supports partial relatable search across patients, devices, vitals_records, and alerts
 * - Provides inline hardware node registration and guarded cleanup for unbound nodes
 */
export function DatabaseAuditView({ onRegistryUpdated }) {
  const [summary, setSummary] = useState(null);
  const [activeCollection, setActiveCollection] = useState('vitals_records');
  const [records, setRecords] = useState([]);
  const [searchFilter, setSearchFilter] = useState('');
  const [showAddDevice, setShowAddDevice] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [purgeTelemetry, setPurgeTelemetry] = useState(false);
  const [cleanupMsg, setCleanupMsg] = useState(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const reloadAuditData = useCallback(() => {
    setLoading(true);
    setErrorMsg(null);
    setRefreshTick((t) => t + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    async function fetchAudit() {
      try {
        const [summaryRes, recordsRes] = await Promise.all([
          fetchDatabaseSummary({ signal: controller.signal }),
          fetchDatabaseRecords(activeCollection, {
            limit: 25,
            search: searchFilter.trim() || undefined,
            signal: controller.signal,
          }),
        ]);
        if (controller.signal.aborted) return;
        setSummary(summaryRes);
        setRecords(recordsRes?.records || []);
        setErrorMsg(null);
      } catch (err) {
        if (!controller.signal.aborted) {
          setErrorMsg(
            err instanceof Error ? err.message : 'Unable to query database audit API.'
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    fetchAudit();
    return () => controller.abort();
  }, [activeCollection, searchFilter, refreshTick]);

  const handleConfirmDeleteDevice = async (deviceId) => {
    setCleanupMsg(null);
    try {
      const res = await deleteDevice(deviceId, { purgeTelemetry });
      setConfirmDeleteId(null);
      setPurgeTelemetry(false);
      setCleanupMsg({
        type: 'success',
        text: res.purged_telemetry
          ? `Deleted node ${deviceId} (${res.deleted_vitals_count} vitals, ${res.deleted_alerts_count} alerts purged).`
          : `Removed unbound device record ${deviceId}.`,
      });
      reloadAuditData();
      if (onRegistryUpdated) {
        onRegistryUpdated();
      }
    } catch (err) {
      setCleanupMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to delete device.',
      });
    }
  };

  const colStats = summary?.collections || {};

  return (
    <div className="audit-workspace">
      {/* Storage Summary KPI Cards */}
      <section className="audit-kpi-grid" aria-label="Database Storage Overview">
        <article className="audit-kpi-card">
          <div className="audit-kpi-label">Storage Engine</div>
          <div className="audit-kpi-value">
            {summary?.connected ? 'MongoDB Atlas' : 'In-Memory'}
          </div>
          <div className="audit-kpi-meta">
            DB: {summary?.database_name || 'smarthealth_iot'} · TTL:{' '}
            {summary?.ttl_days ?? 15}d
          </div>
        </article>

        <article className="audit-kpi-card">
          <div className="audit-kpi-label">Patients Collection</div>
          <div className="audit-kpi-value tnum-inline">
            {colStats.patients?.count ?? '—'}
          </div>
          <div className="audit-kpi-meta">
            Latest: {formatShortTimestamp(colStats.patients?.latest_timestamp)}
          </div>
        </article>

        <article className="audit-kpi-card">
          <div className="audit-kpi-label">Vitals Records</div>
          <div className="audit-kpi-value tnum-inline">
            {colStats.vitals_records?.count ?? '—'}
          </div>
          <div className="audit-kpi-meta">
            Latest: {formatShortTimestamp(colStats.vitals_records?.latest_timestamp)}
          </div>
        </article>

        <article className="audit-kpi-card">
          <div className="audit-kpi-label">Alerts &amp; Devices</div>
          <div className="audit-kpi-value tnum-inline">
            {colStats.alerts?.count ?? '—'}{' '}
            <span className="audit-kpi-sub">/ {colStats.devices?.count ?? '—'} nodes</span>
          </div>
          <div className="audit-kpi-meta">
            Latest alert: {formatShortTimestamp(colStats.alerts?.latest_timestamp)}
          </div>
        </article>
      </section>

      {/* Collection Browser */}
      <article className="nhs-panel-card" aria-label="Database Collection Inspector">
        <div className="panel-card-header panel-header-wrap">
          <div className="panel-title-wrap">
            <DatabaseIcon size={16} className="panel-title-icon" />
            <h2 className="panel-card-title">Stored Records Inspector</h2>
            {colStats[activeCollection]?.indexes && (
              <span
                className="panel-count-pill"
                title={colStats[activeCollection].indexes.join(', ')}
              >
                {colStats[activeCollection].indexes.length} indexes
              </span>
            )}
          </div>

          <div className="audit-toolbar">
            <div className="event-filter-tabs" role="tablist" aria-label="Database collection">
              {COLLECTIONS.map((col) => (
                <button
                  key={col.key}
                  type="button"
                  role="tab"
                  aria-selected={activeCollection === col.key}
                  className={`event-filter-tab ${
                    activeCollection === col.key ? 'tab-active' : ''
                  }`}
                  onClick={() => {
                    setConfirmDeleteId(null);
                    setLoading(true);
                    setActiveCollection(col.key);
                  }}
                >
                  <span>{col.label}</span>
                  {typeof colStats[col.key]?.count === 'number' && (
                    <span className="filter-count-badge filter-count-neutral">
                      {colStats[col.key].count}
                    </span>
                  )}
                </button>
              ))}
            </div>

            <div className="audit-filter-inputs">
              <input
                type="search"
                className="roster-search-input audit-search-input"
                aria-label="Relatable search across stored records"
                placeholder="Search any partial word (e.g. esp, ana, pt, ward)..."
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
              />
              {activeCollection === 'devices' && (
                <button
                  type="button"
                  className={`action-btn ${showAddDevice ? 'action-btn-quiet' : 'action-btn-nhs'}`}
                  onClick={() => setShowAddDevice((s) => !s)}
                >
                  <span>{showAddDevice ? 'Close' : '+ Add Device'}</span>
                </button>
              )}
              <button
                type="button"
                className="action-btn action-btn-quiet"
                onClick={reloadAuditData}
                disabled={loading}
              >
                <RefreshIcon size={13} />
                <span>Refresh</span>
              </button>
            </div>
          </div>
        </div>

        {activeCollection === 'devices' && showAddDevice && (
          <div className="device-inline-box">
            <DeviceRegisterForm
              compact
              onDeviceAdded={() => {
                reloadAuditData();
                if (onRegistryUpdated) {
                  onRegistryUpdated();
                }
              }}
            />
          </div>
        )}

        {cleanupMsg && (
          <div
            className={`form-feedback-banner ${
              cleanupMsg.type === 'error' ? 'feedback-error' : 'feedback-success'
            }`}
            role="status"
          >
            {cleanupMsg.text}
          </div>
        )}

        {errorMsg && (
          <div className="form-feedback-banner feedback-error" role="alert">
            {errorMsg}
          </div>
        )}

        <div className="table-scroll-wrap">
          {loading ? (
            <div className="table-empty-state">Loading database records...</div>
          ) : records.length === 0 ? (
            <div className="table-empty-state">
              No records found in <code>{activeCollection}</code> for the active filter.
            </div>
          ) : activeCollection === 'vitals_records' ? (
            <table className="nhs-data-table">
              <thead>
                <tr>
                  <th scope="col">Timestamp</th>
                  <th scope="col">Device</th>
                  <th scope="col">Patient ID</th>
                  <th scope="col">Session</th>
                  <th scope="col">HR</th>
                  <th scope="col">SpO₂</th>
                  <th scope="col">Temp</th>
                  <th scope="col">ECG Buffer</th>
                  <th scope="col">ML Score</th>
                </tr>
              </thead>
              <tbody>
                {records.map((rec, idx) => (
                  <tr key={rec.id || `${rec.device_id}-${rec.timestamp}-${idx}`}>
                    <td className="mono-cell">{formatShortTimestamp(rec.timestamp)}</td>
                    <td className="strong-cell">{rec.device_id}</td>
                    <td className="mono-cell">{rec.patient_id || 'Unstamped'}</td>
                    <td className="mono-cell">{rec.session_id || '—'}</td>
                    <td className="mono-cell">{rec.heart_rate ?? '—'}</td>
                    <td className="mono-cell">{rec.spo2 ?? '—'}</td>
                    <td className="mono-cell">{rec.temperature ?? '—'}</td>
                    <td className="mono-cell">
                      {rec.ecg_sample_count ?? 0} pts
                      {Array.isArray(rec.ecg_preview_mv) && rec.ecg_preview_mv.length > 0
                        ? ` [${rec.ecg_preview_mv.slice(0, 3).join(', ')}...]`
                        : ''}
                    </td>
                    <td className="mono-cell">
                      {typeof rec.anomaly_score === 'number'
                        ? rec.anomaly_score.toFixed(2)
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : activeCollection === 'alerts' ? (
            <table className="nhs-data-table">
              <thead>
                <tr>
                  <th scope="col">Timestamp</th>
                  <th scope="col">Severity</th>
                  <th scope="col">Category</th>
                  <th scope="col">Device</th>
                  <th scope="col">Patient ID</th>
                  <th scope="col">Message</th>
                </tr>
              </thead>
              <tbody>
                {records.map((rec, idx) => (
                  <tr key={rec.id || `${rec.device_id}-${rec.timestamp}-${idx}`}>
                    <td className="mono-cell">{formatShortTimestamp(rec.timestamp)}</td>
                    <td>
                      <span
                        className={`vital-badge-tag ${
                          rec.severity === 'critical' ? 'tag-alert' : 'tag-warning'
                        }`}
                      >
                        {String(rec.severity || 'warning').toUpperCase()}
                      </span>
                    </td>
                    <td>{rec.category}</td>
                    <td className="mono-cell">{rec.device_id}</td>
                    <td className="mono-cell">{rec.patient_id || 'Unstamped'}</td>
                    <td>{rec.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : activeCollection === 'patients' ? (
            <table className="nhs-data-table">
              <thead>
                <tr>
                  <th scope="col">Patient ID</th>
                  <th scope="col">Name</th>
                  <th scope="col">Age</th>
                  <th scope="col">Ward / Bed</th>
                  <th scope="col">Device</th>
                  <th scope="col">Session</th>
                  <th scope="col">Status</th>
                  <th scope="col">Updated</th>
                </tr>
              </thead>
              <tbody>
                {records.map((rec) => (
                  <tr key={rec.patient_id}>
                    <td className="mono-cell">{rec.patient_id}</td>
                    <td className="strong-cell">{rec.name}</td>
                    <td className="mono-cell">{rec.age}</td>
                    <td>
                      {rec.ward} · {rec.bed}
                    </td>
                    <td className="mono-cell">{rec.device_id || '—'}</td>
                    <td className="mono-cell">{rec.active_session_id || '—'}</td>
                    <td>
                      <span
                        className={`vital-badge-tag ${
                          rec.status === 'discharged' ? 'tag-disconnected' : 'tag-normal'
                        }`}
                      >
                        {String(rec.status || 'active').toUpperCase()}
                      </span>
                    </td>
                    <td className="mono-cell">
                      {formatShortTimestamp(rec.updated_at || rec.registered_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="nhs-data-table">
              <thead>
                <tr>
                  <th scope="col">Device ID</th>
                  <th scope="col">Patient ID</th>
                  <th scope="col">Patient Name</th>
                  <th scope="col">Location</th>
                  <th scope="col">Firmware</th>
                  <th scope="col">Last Seen</th>
                  <th scope="col" className="text-right">Node Cleanup</th>
                </tr>
              </thead>
              <tbody>
                {records.map((dev) => {
                  const isAssigned = Boolean(dev.patient_id);
                  const isConfirming = confirmDeleteId === dev.device_id;
                  return (
                    <tr key={dev.device_id}>
                      <td className="strong-cell mono-cell">{dev.device_id}</td>
                      <td className="mono-cell">{dev.patient_id || 'Unbound'}</td>
                      <td>{dev.patient_name || '—'}</td>
                      <td>{dev.location || '—'}</td>
                      <td className="mono-cell">{dev.firmware_version || '—'}</td>
                      <td className="mono-cell">{formatShortTimestamp(dev.last_seen)}</td>
                      <td className="actions-cell">
                        {isAssigned ? (
                          <span className="vital-badge-tag tag-normal">ASSIGNED</span>
                        ) : isConfirming ? (
                          <div className="row-action-group">
                            <label className="purge-checkbox-label">
                              <input
                                type="checkbox"
                                checked={purgeTelemetry}
                                onChange={(e) => setPurgeTelemetry(e.target.checked)}
                              />
                              <span>Purge rows</span>
                            </label>
                            <button
                              type="button"
                              className="action-btn action-btn-danger row-btn"
                              onClick={() => handleConfirmDeleteDevice(dev.device_id)}
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              className="action-btn action-btn-quiet row-btn"
                              onClick={() => {
                                setConfirmDeleteId(null);
                                setPurgeTelemetry(false);
                              }}
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="action-btn action-btn-quiet row-btn"
                            onClick={() => {
                              setConfirmDeleteId(dev.device_id);
                              setPurgeTelemetry(false);
                            }}
                          >
                            <TrashIcon size={12} />
                            <span>Remove</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </article>
    </div>
  );
}

export default DatabaseAuditView;
