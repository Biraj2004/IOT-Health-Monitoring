import React from 'react';
import { UserPlusIcon } from './Icons';

/**
 * ActivePatientStrip Component
 * NHS / WHO Clinical Attribution Bar above VitalsGrid:
 * - Displays active patient demographics, ward/bed, ESP32 node, and session ID
 * - Surfaces unassigned-node action CTA when telemetry arrives without patient binding
 */
export function ActivePatientStrip({
  activePatient = null,
  deviceId = 'ESP32_001',
  onManagePatients,
}) {
  if (!activePatient) {
    return (
      <section
        className="active-patient-strip strip-unassigned"
        aria-label="Active Patient Assignment"
      >
        <div className="patient-strip-main">
          <span className="patient-strip-tag tag-unassigned">UNASSIGNED NODE</span>
          <span className="patient-strip-name">
            Hardware node <span className="tnum-inline">{deviceId}</span> has no active patient bound
          </span>
          <span className="patient-strip-meta">
            Telemetry will be stamped with patient identity once assigned.
          </span>
        </div>

        {onManagePatients && (
          <button
            type="button"
            className="action-btn action-btn-nhs"
            onClick={onManagePatients}
          >
            <UserPlusIcon size={14} />
            <span>Register / Assign Patient</span>
          </button>
        )}
      </section>
    );
  }

  const wardBedParts = [
    activePatient.ward ? `Ward: ${activePatient.ward}` : null,
    activePatient.bed ? `Bed: ${activePatient.bed}` : null,
  ].filter(Boolean);

  return (
    <section
      className="active-patient-strip strip-assigned"
      aria-label="Assigned Patient Summary"
    >
      <div className="patient-strip-main">
        <span className="patient-strip-tag tag-assigned">PATIENT</span>
        <span className="patient-strip-name">{activePatient.name}</span>
        <span className="patient-strip-id" title="Clinical Patient Identifier">
          {activePatient.patient_id}
        </span>

        <div className="patient-strip-details">
          {activePatient.age !== null && activePatient.age !== undefined && (
            <span className="patient-detail-item">
              Age: <strong>{activePatient.age} yrs</strong>
            </span>
          )}
          {wardBedParts.map((part) => (
            <span key={part} className="patient-detail-item">
              {part}
            </span>
          ))}
          <span className="patient-detail-item">
            Node: <strong>{activePatient.device_id || deviceId}</strong>
          </span>
          {activePatient.active_session_id && (
            <span className="patient-detail-item patient-session-id">
              Session: {activePatient.active_session_id}
            </span>
          )}
        </div>
      </div>

      {onManagePatients && (
        <button
          type="button"
          className="action-btn action-btn-quiet"
          onClick={onManagePatients}
        >
          <span>Manage / Reassign</span>
        </button>
      )}
    </section>
  );
}

export default ActivePatientStrip;
