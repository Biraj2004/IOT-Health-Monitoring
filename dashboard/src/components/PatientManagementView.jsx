import React, { useMemo, useState } from 'react';
import {
  assignPatientDevice,
  dischargePatient,
  registerPatient,
  updatePatient,
} from '../services/api';
import { UserPlusIcon, UsersIcon } from './Icons';
import { DeviceRegisterForm } from './DeviceRegisterForm';

const EMPTY_FORM = {
  patient_id: '',
  name: '',
  age: '',
  ward: '',
  bed: '',
  device_id: '',
};

/**
 * PatientManagementView Component
 * NHS / WHO Clinical Patient Registration & Hardware Binding Workspace:
 * - Register new lightweight patient profiles or edit existing active patients
 * - Bind, transfer, or unbind ESP32 telemetry nodes with single-active-patient safety
 * - Discharge patients cleanly while preserving longitudinal history isolation
 */
export function PatientManagementView({
  patients = [],
  devices = [],
  onRegistryUpdated,
  onMonitorPatient,
}) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [customDeviceMode, setCustomDeviceMode] = useState(false);
  const [editingPatientId, setEditingPatientId] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [busyRowId, setBusyRowId] = useState(null);
  const [confirmDischargeId, setConfirmDischargeId] = useState(null);
  const [statusFilter, setStatusFilter] = useState('active');
  const [searchQuery, setSearchQuery] = useState('');
  const [feedback, setFeedback] = useState(null); // { type: 'success' | 'error', text: string }

  const activeHolderByDevice = useMemo(() => {
    const map = {};
    for (const pat of patients) {
      if (pat.status === 'active' && pat.device_id) {
        map[pat.device_id] = pat;
      }
    }
    return map;
  }, [patients]);

  const selectableDevices = useMemo(() => {
    const ids = new Set(devices.map((d) => d.device_id).filter(Boolean));
    if (form.device_id) {
      ids.add(form.device_id);
    }
    return Array.from(ids).sort();
  }, [devices, form.device_id]);

  const filteredPatients = useMemo(() => {
    const tokens = searchQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return patients.filter((pat) => {
      if (statusFilter !== 'all' && pat.status !== statusFilter) {
        return false;
      }
      if (tokens.length === 0) return true;
      const haystack = [
        pat.patient_id,
        pat.name,
        pat.ward,
        pat.bed,
        pat.device_id,
        pat.active_session_id,
        pat.status,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return tokens.every((tok) => haystack.includes(tok));
    });
  }, [patients, statusFilter, searchQuery]);

  const resetForm = () => {
    setForm(EMPTY_FORM);
    setEditingPatientId(null);
    setCustomDeviceMode(false);
  };

  const handleEditClick = (patient) => {
    setEditingPatientId(patient.patient_id);
    setForm({
      patient_id: patient.patient_id,
      name: patient.name || '',
      age: patient.age !== null && patient.age !== undefined ? String(patient.age) : '',
      ward: patient.ward || '',
      bed: patient.bed || '',
      device_id: patient.device_id || '',
    });
    setCustomDeviceMode(false);
    setFeedback(null);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const ageNum = Number(form.age);
    if (!form.name.trim()) {
      setFeedback({ type: 'error', text: 'Full Name is required.' });
      return;
    }
    if (!Number.isInteger(ageNum) || ageNum < 0 || ageNum > 130) {
      setFeedback({ type: 'error', text: 'Age must be a whole number between 0 and 130.' });
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    try {
      const normalizedDevice = form.device_id.trim() || null;
      const normalizedWard = form.ward.trim() || null;
      const normalizedBed = form.bed.trim() || null;
      if (editingPatientId) {
        const updated = await updatePatient(editingPatientId, {
          name: form.name.trim(),
          age: ageNum,
          ward: normalizedWard,
          bed: normalizedBed,
          device_id: normalizedDevice,
        });
        setFeedback({
          type: 'success',
          text: `Updated ${updated.patient_id} (${updated.name}).`,
        });
      } else {
        const created = await registerPatient({
          patient_id: form.patient_id.trim() || null,
          name: form.name.trim(),
          age: ageNum,
          ward: normalizedWard,
          bed: normalizedBed,
          device_id: normalizedDevice,
        });
        setFeedback({
          type: 'success',
          text: created.device_id
            ? `Registered ${created.patient_id} (${created.name} · ${created.ward} / ${created.bed}) and bound to ${created.device_id}.`
            : `Registered ${created.patient_id} (${created.name} · ${created.ward} / ${created.bed}).`,
        });
      }
      resetForm();
      if (onRegistryUpdated) {
        onRegistryUpdated();
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save patient record.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickAssign = async (patientId, nextDeviceId) => {
    setBusyRowId(patientId);
    setFeedback(null);
    try {
      const updated = await assignPatientDevice(patientId, nextDeviceId || null);
      setFeedback({
        type: 'success',
        text: updated.device_id
          ? `Assigned ${updated.device_id} to ${updated.name} (${updated.patient_id}).`
          : `Unbound hardware node from ${updated.name} (${updated.patient_id}).`,
      });
      if (onRegistryUpdated) {
        onRegistryUpdated();
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Device assignment failed.',
      });
    } finally {
      setBusyRowId(null);
    }
  };

  const handleConfirmDischarge = async (patientId) => {
    setBusyRowId(patientId);
    setFeedback(null);
    try {
      const discharged = await dischargePatient(patientId);
      setConfirmDischargeId(null);
      setFeedback({
        type: 'success',
        text: `Discharged ${discharged.name} (${discharged.patient_id}) and released hardware node.`,
      });
      if (onRegistryUpdated) {
        onRegistryUpdated();
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Discharge request failed.',
      });
    } finally {
      setBusyRowId(null);
    }
  };

  const currentHolderWarning =
    form.device_id.trim() &&
    activeHolderByDevice[form.device_id.trim()] &&
    activeHolderByDevice[form.device_id.trim()].patient_id !== editingPatientId
      ? activeHolderByDevice[form.device_id.trim()]
      : null;

  return (
    <div className="patient-workspace-grid">
      {/* Left Stack: Patient Registration + Standalone Device Registration */}
      <div className="patient-left-stack">
        <article className="nhs-panel-card" aria-label="Patient Registration Form">
        <div className="panel-card-header">
          <div className="panel-title-wrap">
            <UserPlusIcon size={16} className="panel-title-icon" />
            <h2 className="panel-card-title">
              {editingPatientId ? `Edit patient (${editingPatientId})` : 'Register new patient'}
            </h2>
          </div>
          {editingPatientId && (
            <button
              type="button"
              className="action-btn action-btn-quiet"
              onClick={resetForm}
            >
              Cancel edit
            </button>
          )}
        </div>

        <form className="patient-form" onSubmit={handleSubmit}>
          <div className="patient-form-field">
            <label className="field-label" htmlFor="pat-id-input">
              Patient ID / MRN
            </label>
            <input
              id="pat-id-input"
              type="text"
              className="field-input"
              placeholder="Auto-generated (PT-...) if left blank"
              value={form.patient_id}
              disabled={Boolean(editingPatientId)}
              maxLength={32}
              onChange={(e) => setForm((f) => ({ ...f, patient_id: e.target.value }))}
            />
          </div>

          <div className="patient-form-field">
            <label className="field-label" htmlFor="pat-name-input">
              Full Name <span className="required-mark">*</span>
            </label>
            <input
              id="pat-name-input"
              type="text"
              className="field-input"
              placeholder="e.g. Peter Parker"
              value={form.name}
              required
              maxLength={120}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            />
          </div>

          <div className="patient-form-row-3">
            <div className="patient-form-field">
              <label className="field-label" htmlFor="pat-age-input">
                Age (yrs) <span className="required-mark">*</span>
              </label>
              <input
                id="pat-age-input"
                type="number"
                className="field-input"
                placeholder="48"
                min={0}
                max={130}
                required
                value={form.age}
                onChange={(e) => setForm((f) => ({ ...f, age: e.target.value }))}
              />
            </div>

            <div className="patient-form-field">
              <label className="field-label" htmlFor="pat-ward-input">
                Ward
              </label>
              <input
                id="pat-ward-input"
                type="text"
                className="field-input"
                placeholder="Auto (Ward 1) if blank"
                maxLength={64}
                value={form.ward}
                onChange={(e) => setForm((f) => ({ ...f, ward: e.target.value }))}
              />
            </div>

            <div className="patient-form-field">
              <label className="field-label" htmlFor="pat-bed-input">
                Bed
              </label>
              <input
                id="pat-bed-input"
                type="text"
                className="field-input"
                placeholder="Auto (B-01..) if blank"
                maxLength={32}
                value={form.bed}
                onChange={(e) => setForm((f) => ({ ...f, bed: e.target.value }))}
              />
            </div>
          </div>

          <div className="patient-form-field">
            <div className="field-label-row">
              <label className="field-label" htmlFor="pat-device-select">
                Assign ESP32 Hardware Node
              </label>
              <button
                type="button"
                className="field-inline-toggle"
                onClick={() => setCustomDeviceMode((m) => !m)}
              >
                {customDeviceMode ? 'Select registered node' : 'Enter custom node ID'}
              </button>
            </div>

            {customDeviceMode ? (
              <input
                id="pat-device-select"
                type="text"
                className="field-input"
                placeholder="e.g. ESP32_001"
                maxLength={64}
                value={form.device_id}
                onChange={(e) => setForm((f) => ({ ...f, device_id: e.target.value }))}
              />
            ) : (
              <select
                id="pat-device-select"
                className="field-select"
                value={form.device_id}
                onChange={(e) => setForm((f) => ({ ...f, device_id: e.target.value }))}
              >
                <option value="">Unassigned (register without node)</option>
                {selectableDevices.map((devId) => {
                  const holder = activeHolderByDevice[devId];
                  const holderLabel = holder
                    ? holder.patient_id === editingPatientId
                      ? ' (Currently this patient)'
                      : ` (Assigned: ${holder.name})`
                    : ' (Available)';
                  return (
                    <option key={devId} value={devId}>
                      {devId}
                      {holderLabel}
                    </option>
                  );
                })}
              </select>
            )}

            {currentHolderWarning && (
              <p className="field-hint-warning">
                Saving will transfer node <strong>{form.device_id.trim()}</strong> from{' '}
                {currentHolderWarning.name} ({currentHolderWarning.patient_id}) and start a
                new telemetry session.
              </p>
            )}
          </div>

          {feedback && (
            <div
              className={`form-feedback-banner ${
                feedback.type === 'error' ? 'feedback-error' : 'feedback-success'
              }`}
              role="status"
            >
              {feedback.text}
            </div>
          )}

          <div className="patient-form-actions">
            <button
              type="submit"
              className="action-btn action-btn-nhs"
              disabled={submitting}
            >
              <UserPlusIcon size={14} />
              <span>
                {submitting
                  ? 'Saving...'
                  : editingPatientId
                  ? 'Save Patient Changes'
                  : 'Register Patient'}
              </span>
            </button>
          </div>
        </form>
        </article>

        <article className="nhs-panel-card" aria-label="Register Hardware Node">
          <div className="panel-card-header">
            <div className="panel-title-wrap">
              <h2 className="panel-card-title">Add hardware device</h2>
              <span className="panel-count-pill">{devices.length} registered</span>
            </div>
          </div>
          <DeviceRegisterForm onDeviceAdded={onRegistryUpdated} />
        </article>
      </div>

      {/* Right Card: Patient & Hardware Roster */}
      <article className="nhs-panel-card" aria-label="Registered Patients Roster">
        <div className="panel-card-header panel-header-wrap">
          <div className="panel-title-wrap">
            <UsersIcon size={16} className="panel-title-icon" />
            <h2 className="panel-card-title">Patient &amp; Node Roster</h2>
            <span className="panel-count-pill">{filteredPatients.length} shown</span>
          </div>

          <div className="roster-toolbar">
            <input
              type="search"
              className="roster-search-input"
              aria-label="Filter patients by ID, name, ward, or device"
              placeholder="Search relatable (ID, name, ward, node)..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />

            <div className="event-filter-tabs" role="tablist" aria-label="Patient status filter">
              {['active', 'discharged', 'all'].map((tab) => (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === tab}
                  className={`event-filter-tab ${statusFilter === tab ? 'tab-active' : ''}`}
                  onClick={() => setStatusFilter(tab)}
                >
                  {tab.charAt(0).toUpperCase() + tab.slice(1)}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="table-scroll-wrap">
          {filteredPatients.length === 0 ? (
            <div className="table-empty-state">
              No matching patient records. Register a patient on the left to begin
              longitudinal tracking.
            </div>
          ) : (
            <table className="nhs-data-table">
              <thead>
                <tr>
                  <th scope="col">Patient ID</th>
                  <th scope="col">Patient Name</th>
                  <th scope="col">Age</th>
                  <th scope="col">Ward / Bed</th>
                  <th scope="col">Assigned Node</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredPatients.map((pat) => {
                  const isBusy = busyRowId === pat.patient_id;
                  const isDischarged = pat.status === 'discharged';
                  return (
                    <tr key={pat.patient_id}>
                      <td className="mono-cell">{pat.patient_id}</td>
                      <td className="strong-cell">{pat.name}</td>
                      <td className="mono-cell">{pat.age}</td>
                      <td>
                        {pat.ward} · {pat.bed}
                      </td>
                      <td>
                        {isDischarged ? (
                          <span className="muted-dash">—</span>
                        ) : (
                          <select
                            className="inline-table-select"
                            aria-label={`Assign hardware node for ${pat.name}`}
                            disabled={isBusy}
                            value={pat.device_id || ''}
                            onChange={(e) => handleQuickAssign(pat.patient_id, e.target.value)}
                          >
                            <option value="">Unbound</option>
                            {Array.from(
                              new Set([
                                ...selectableDevices,
                                ...(pat.device_id ? [pat.device_id] : []),
                              ])
                            )
                              .sort()
                              .map((devId) => (
                                <option key={devId} value={devId}>
                                  {devId}
                                </option>
                              ))}
                          </select>
                        )}
                      </td>
                      <td>
                        <span
                          className={`vital-badge-tag ${
                            isDischarged ? 'tag-disconnected' : 'tag-normal'
                          }`}
                        >
                          {isDischarged ? 'DISCHARGED' : 'ACTIVE'}
                        </span>
                      </td>
                      <td className="actions-cell">
                        <div className="row-action-group">
                          {!isDischarged && pat.device_id && onMonitorPatient && (
                            <button
                              type="button"
                              className="action-btn action-btn-nhs row-btn"
                              onClick={() => onMonitorPatient(pat)}
                            >
                              Monitor
                            </button>
                          )}
                          {!isDischarged && (
                            <button
                              type="button"
                              className="action-btn action-btn-quiet row-btn"
                              disabled={isBusy}
                              onClick={() => handleEditClick(pat)}
                            >
                              Edit
                            </button>
                          )}
                          {!isDischarged &&
                            (confirmDischargeId === pat.patient_id ? (
                              <>
                                <button
                                  type="button"
                                  className="action-btn action-btn-danger row-btn"
                                  disabled={isBusy}
                                  onClick={() => handleConfirmDischarge(pat.patient_id)}
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  className="action-btn action-btn-quiet row-btn"
                                  onClick={() => setConfirmDischargeId(null)}
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                className="action-btn action-btn-quiet row-btn"
                                disabled={isBusy}
                                onClick={() => setConfirmDischargeId(pat.patient_id)}
                              >
                                Discharge
                              </button>
                            ))}
                        </div>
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

export default PatientManagementView;
