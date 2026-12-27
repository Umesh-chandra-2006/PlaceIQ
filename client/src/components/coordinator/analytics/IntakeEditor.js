import React, { useState, useEffect } from 'react';
import { Loader2, Plus, X } from 'lucide-react';
import toast from 'react-hot-toast';
import axios from '../../../api/axios';

const COLUMNS = [
  { key: 'year', label: 'Graduating year', type: 'number' },
  { key: 'department', label: 'Department', type: 'text' },
  { key: 'sanctioned', label: 'Sanctioned intake', type: 'number' },
  { key: 'admitted', label: 'Admitted (1st year)', type: 'number' },
  { key: 'lateral', label: 'Lateral entry', type: 'number' },
];

/** Admission figures that PlaceIQ can't derive, needed for the NIRF report. */
const IntakeEditor = () => {
  const [rows, setRows] = useState(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    axios.get('/export/intake').then(({ data }) => setRows(data)).catch(() => setFailed(true));
  }, []);

  const save = async () => {
    setSaving(true);
    try {
      const { data } = await axios.put('/export/intake', { intake: rows });
      setRows(data);
      toast.success('Intake figures saved.');
    } catch (error) {
      toast.error(error.response?.data?.error || 'Could not save the intake figures.');
    } finally {
      setSaving(false);
    }
  };

  // Never show an empty editable table after a failed load: saving would erase the data.
  if (failed) return <p className="text-xs text-red-400">Could not load intake figures. Reload the page to try again.</p>;
  if (!rows) return <Loader2 className="animate-spin text-zinc-500" size={16} />;

  const update = (i, key, value) => setRows(rows.map((r, n) => (n === i ? { ...r, [key]: value } : r)));
  const lastYear = rows.length ? rows[rows.length - 1].year : new Date().getFullYear();

  return (
    <div className="space-y-3">
      <p className="text-xs text-zinc-500 leading-relaxed">
        Department names must match the students&apos; Department field. These figures fill the last three columns of the NIRF report.
      </p>
      {rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="text-zinc-500"><tr>{COLUMNS.map(c => <th key={c.key} className="pb-2 pr-2 font-medium">{c.label}</th>)}<th /></tr></thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i}>
                  {COLUMNS.map(c => (
                    <td key={c.key} className="pr-2 pb-2">
                      <input type={c.type} min="0" aria-label={`${c.label}, row ${i + 1}`} value={row[c.key] ?? ''}
                        onChange={e => update(i, c.key, e.target.value)}
                        className="w-full min-w-[90px] bg-zinc-900 border border-zinc-800 rounded px-2 py-1.5 text-zinc-200 focus:outline-none focus:border-zinc-600" />
                    </td>
                  ))}
                  <td className="pb-2">
                    <button onClick={() => setRows(rows.filter((_, n) => n !== i))} aria-label={`Remove row ${i + 1}`} className="p-1 text-zinc-500 hover:text-red-400"><X size={14} /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex gap-3">
        <button onClick={() => setRows([...rows, { year: lastYear, department: '' }])}
          className="text-xs text-zinc-300 hover:text-zinc-100 flex items-center gap-1"><Plus size={13} /> Add row</button>
        <button onClick={save} disabled={saving}
          className="bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-100 px-3 py-1.5 text-xs font-medium rounded disabled:opacity-50">
          {saving ? 'Saving…' : 'Save figures'}
        </button>
      </div>
    </div>
  );
};

export default IntakeEditor;
