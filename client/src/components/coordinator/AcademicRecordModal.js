import React, { useState } from 'react';
import axios from '../../api/axios';
import { X, Loader2, ShieldCheck } from 'lucide-react';

const FIELDS = [
  { key: 'name', label: 'Full Name', type: 'text', span: 2 },
  { key: 'rollNumber', label: 'Roll Number', type: 'text' },
  { key: 'year', label: 'Graduation Year', type: 'number', step: '1' },
  { key: 'branch', label: 'Branch', type: 'text' },
  { key: 'department', label: 'Department', type: 'text' },
  { key: 'section', label: 'Section', type: 'text' },
  { key: 'cgpa', label: 'CGPA', type: 'number', step: '0.01' },
  { key: 'tenthPercent', label: '10th %', type: 'number', step: '0.01' },
  { key: 'twelfthPercent', label: '12th %', type: 'number', step: '0.01' },
  { key: 'activeBacklogs', label: 'Active Backlogs', type: 'number', step: '1' },
  { key: 'backlogs', label: 'Total Backlogs', type: 'number', step: '1' },
];

const PLACEMENT_STATUSES = [
  { value: 'not_placed', label: 'Not placed' },
  { value: 'placed_on_campus', label: 'Placed (on campus)' },
  { value: 'placed_off_campus', label: 'Placed (off campus)' },
  { value: 'higher_studies', label: 'Higher studies' },
  { value: 'opted_out', label: 'Opted out' },
];

const PLACED = ['placed_on_campus', 'placed_off_campus'];

const toFormValue = (v) => (v === undefined || v === null ? '' : String(v));

/**
 * Coordinator-only editor for a student's verified academic record.
 * Saved fields become "verified" and can no longer be changed by the student.
 */
const AcademicRecordModal = ({ student, onClose, onSaved }) => {
  const [form, setForm] = useState(() => {
    const offer = student.offers?.[0];
    const initial = {
      placementStatus: student.placementStatus || 'not_placed',
      offerCompany: offer?.company || '',
      offerCtc: offer?.ctc || ''
    };
    FIELDS.forEach(f => { initial[f.key] = toFormValue(student[f.key]); });
    return initial;
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    // Only send fields that changed, so untouched values aren't marked verified.
    const payload = {};
    FIELDS.forEach(f => {
      if (form[f.key] !== toFormValue(student[f.key]) && form[f.key] !== '') payload[f.key] = form[f.key];
    });
    if (form.placementStatus !== (student.placementStatus || 'not_placed')) payload.placementStatus = form.placementStatus;
    const offer = student.offers?.[0];
    if (PLACED.includes(form.placementStatus) &&
        (form.offerCompany !== (offer?.company || '') || form.offerCtc !== (offer?.ctc || ''))) {
      payload.offer = { company: form.offerCompany, ctc: form.offerCtc };
    }

    if (Object.keys(payload).length === 0) {
      onClose();
      return;
    }
    try {
      const { data } = await axios.put(`/batches/students/${student._id}/academics`, payload);
      onSaved(data);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save the academic record.');
    } finally {
      setSaving(false);
    }
  };

  const verified = new Set(student.verifiedFields || []);

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4 font-sans text-zinc-100">
      <div className="bg-zinc-900 border border-zinc-800 rounded-lg max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex justify-between items-center border-b border-zinc-800 pb-3">
          <div>
            <h3 className="text-sm font-semibold uppercase tracking-wider text-zinc-300">Academic Record</h3>
            <p className="text-xs text-zinc-500 mt-0.5">{student.email}</p>
          </div>
          <button onClick={onClose} className="text-zinc-500 hover:text-zinc-300" aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <p className="text-xs text-zinc-400 leading-relaxed">
          Fields you save here are marked <span className="text-emerald-400 font-medium">verified</span> and can't be changed by the student.
          Every change is recorded in the audit log.
        </p>

        {error && (
          <div className="bg-red-500/10 border border-red-500/30 p-3 rounded text-xs text-red-400">{error}</div>
        )}

        <form onSubmit={handleSubmit} className="grid grid-cols-2 gap-3">
          {FIELDS.map(f => (
            <div key={f.key} className={f.span === 2 ? 'col-span-2' : ''}>
              <label className="flex items-center gap-1 text-[10px] font-semibold text-zinc-500 uppercase tracking-widest mb-1">
                {f.label}
                {verified.has(f.key) && <ShieldCheck size={11} className="text-emerald-400" aria-label="Verified" />}
              </label>
              <input
                type={f.type}
                step={f.step}
                min={f.type === 'number' ? 0 : undefined}
                value={form[f.key]}
                onChange={e => setForm({ ...form, [f.key]: e.target.value })}
                className="w-full px-3 py-1.5 bg-zinc-950 border border-zinc-800 rounded text-sm text-zinc-100 focus:outline-none focus:border-zinc-700 font-mono"
              />
            </div>
          ))}

          <div className="col-span-2">
            <label className="block text-[10px] font-semibold text-zinc-500 uppercase tracking-widest mb-1">Placement Outcome</label>
            <select
              value={form.placementStatus}
              onChange={e => setForm({ ...form, placementStatus: e.target.value })}
              className="w-full px-3 py-1.5 bg-zinc-950 border border-zinc-800 rounded text-sm text-zinc-100 focus:outline-none focus:border-zinc-700"
            >
              {PLACEMENT_STATUSES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </div>

          {PLACED.includes(form.placementStatus) && (
            <>
              <div>
                <label htmlFor="offer-company" className="block text-[10px] font-semibold text-zinc-500 uppercase tracking-widest mb-1">Employer</label>
                <input id="offer-company" type="text" maxLength="200" value={form.offerCompany}
                  onChange={e => setForm({ ...form, offerCompany: e.target.value })}
                  className="w-full px-3 py-1.5 bg-zinc-950 border border-zinc-800 rounded text-sm text-zinc-100 focus:outline-none focus:border-zinc-700" />
              </div>
              <div>
                <label htmlFor="offer-ctc" className="block text-[10px] font-semibold text-zinc-500 uppercase tracking-widest mb-1">Package</label>
                <input id="offer-ctc" type="text" maxLength="50" placeholder="e.g. 6.5 LPA" value={form.offerCtc}
                  onChange={e => setForm({ ...form, offerCtc: e.target.value })}
                  className="w-full px-3 py-1.5 bg-zinc-950 border border-zinc-800 rounded text-sm text-zinc-100 focus:outline-none focus:border-zinc-700" />
              </div>
              <p className="col-span-2 text-xs text-zinc-500">
                For NAAC and NIRF reports. Leave blank if the offer is already recorded on a PlaceIQ application.
              </p>
            </>
          )}

          <div className="col-span-2 pt-2 flex justify-end gap-2">
            <button type="button" onClick={onClose} className="px-4 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-semibold rounded transition-colors">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="px-4 py-1.5 bg-primary-500 hover:bg-primary-400 text-zinc-950 text-xs font-semibold rounded transition-colors disabled:opacity-50 flex items-center gap-1.5">
              {saving && <Loader2 className="animate-spin" size={12} />}
              Save Record
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default AcademicRecordModal;
