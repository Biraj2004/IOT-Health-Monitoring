import React, { useState } from 'react';
import { registerDevice } from '../services/api';

/**
 * DeviceRegisterForm Component
 * Shared compact NHS form for pre-registering or updating an ESP32 telemetry node
 * (location & firmware metadata) in both Patients & Devices and Database Audit views.
 */
export function DeviceRegisterForm({ onDeviceAdded, compact = false }) {
  const [deviceId, setDeviceId] = useState('');
  const [location, setLocation] = useState('');
  const [firmwareVersion, setFirmwareVersion] = useState('1.0.0');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const cleanedId = deviceId.trim();
    if (!cleanedId) {
      setFeedback({ type: 'error', text: 'Device ID is required (e.g. ESP32_002).' });
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    try {
      const created = await registerDevice({
        device_id: cleanedId,
        location: location.trim() || null,
        firmware_version: firmwareVersion.trim() || null,
      });
      setDeviceId('');
      setLocation('');
      setFeedback({
        type: 'success',
        text: `Saved device node ${created.device_id}.`,
      });
      if (onDeviceAdded) {
        onDeviceAdded(created);
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to register hardware device.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      className={compact ? 'device-inline-form' : 'patient-form'}
      onSubmit={handleSubmit}
      aria-label="Register Hardware Device Form"
    >
      <div className={compact ? 'device-inline-grid' : 'patient-form-row-3'}>
        <div className="patient-form-field">
          <label className="field-label" htmlFor={compact ? 'dev-id-inline' : 'dev-id-input'}>
            Device ID <span className="required-mark">*</span>
          </label>
          <input
            id={compact ? 'dev-id-inline' : 'dev-id-input'}
            type="text"
            className="field-input"
            placeholder="e.g. ESP32_002"
            required
            maxLength={64}
            value={deviceId}
            onChange={(e) => setDeviceId(e.target.value)}
          />
        </div>

        <div className="patient-form-field">
          <label className="field-label" htmlFor={compact ? 'dev-loc-inline' : 'dev-loc-input'}>
            Location / Ward
          </label>
          <input
            id={compact ? 'dev-loc-inline' : 'dev-loc-input'}
            type="text"
            className="field-input"
            placeholder="Ward 2"
            maxLength={120}
            value={location}
            onChange={(e) => setLocation(e.target.value)}
          />
        </div>

        <div className="patient-form-field">
          <label className="field-label" htmlFor={compact ? 'dev-fw-inline' : 'dev-fw-input'}>
            Firmware
          </label>
          <input
            id={compact ? 'dev-fw-inline' : 'dev-fw-input'}
            type="text"
            className="field-input"
            placeholder="1.0.0"
            maxLength={32}
            value={firmwareVersion}
            onChange={(e) => setFirmwareVersion(e.target.value)}
          />
        </div>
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
          <span>{submitting ? 'Saving...' : 'Add / Update Device'}</span>
        </button>
      </div>
    </form>
  );
}

export default DeviceRegisterForm;
