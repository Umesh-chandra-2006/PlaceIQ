import React, { useState } from 'react';
import axios from '../../../api/axios';
import IntakeEditor from './IntakeEditor';
import { FileSpreadsheet, Loader2, Info } from 'lucide-react';

const REPORTS = [
  {
    id: 'naac',
    endpoint: '/export/naac-placement',
    title: 'NAAC 5.2.1 — Placement of outgoing students',
    description: 'One row per placed student: year, student contact, programme, employer and contact, pay package (INR p.a.).',
    filename: 'NAAC_5.2.1_placements',
  },
  {
    id: 'nirf',
    endpoint: '/export/nirf-placement',
    title: 'NIRF — Graduation outcomes',
    description: 'Per graduating year and department: graduating, placed, placement %, median / highest / average salary, higher studies, intake.',
    filename: 'NIRF_placement_outcomes',
  },
];

/** Error responses for blob requests arrive as Blobs; pull the JSON message out. */
const readBlobError = async (error) => {
  try {
    const text = await error.response.data.text();
    return JSON.parse(text).error;
  } catch (e) {
    return null;
  }
};

const AccreditationReports = () => {
  const currentYear = new Date().getFullYear();
  const [fromYear, setFromYear] = useState(String(currentYear - 4));
  const [toYear, setToYear] = useState(String(currentYear));
  const [downloading, setDownloading] = useState(null);
  const [error, setError] = useState('');

  const download = async (report) => {
    setDownloading(report.id);
    setError('');
    try {
      const params = new URLSearchParams();
      if (fromYear) params.set('fromYear', fromYear);
      if (toYear) params.set('toYear', toYear);
      const response = await axios.get(`${report.endpoint}?${params.toString()}`, { responseType: 'blob' });

      const url = window.URL.createObjectURL(new Blob([response.data], { type: 'text/csv' }));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `${report.filename}_${fromYear || 'start'}-${toYear || 'end'}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
    } catch (err) {
      setError((await readBlobError(err)) || 'Failed to generate the report.');
    } finally {
      setDownloading(null);
    }
  };

  return (
    <div className="bg-zinc-950 border border-zinc-800 rounded-lg p-5 space-y-4">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-200 uppercase tracking-wider">Accreditation Reports</h2>
          <p className="text-xs text-zinc-500 mt-1">Excel-ready CSVs built from verified student records and offers.</p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <label className="text-zinc-500 font-mono" htmlFor="report-from-year">Graduating</label>
          <input
            id="report-from-year"
            type="number" min="1990" max="2100"
            value={fromYear}
            onChange={e => setFromYear(e.target.value)}
            className="w-20 bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-zinc-200 font-mono focus:outline-none focus:border-zinc-700"
          />
          <span className="text-zinc-600">to</span>
          <input
            type="number" min="1990" max="2100"
            value={toYear}
            onChange={e => setToYear(e.target.value)}
            aria-label="To graduation year"
            className="w-20 bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-zinc-200 font-mono focus:outline-none focus:border-zinc-700"
          />
        </div>
      </div>

      {error && <div className="bg-red-500/10 border border-red-500/30 p-2.5 rounded text-xs text-red-400">{error}</div>}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {REPORTS.map(report => (
          <div key={report.id} className="border border-zinc-800 rounded-md p-4 bg-zinc-900/40 flex flex-col justify-between gap-3">
            <div>
              <h3 className="text-sm font-medium text-zinc-200">{report.title}</h3>
              <p className="text-xs text-zinc-500 mt-1 leading-relaxed">{report.description}</p>
            </div>
            <button
              onClick={() => download(report)}
              disabled={downloading !== null}
              className="self-start bg-zinc-800 hover:bg-zinc-700 text-zinc-100 px-3 py-1.5 text-xs font-medium rounded flex items-center gap-1.5 transition-colors border border-zinc-700 disabled:opacity-50"
            >
              {downloading === report.id ? <Loader2 size={13} className="animate-spin" /> : <FileSpreadsheet size={13} />}
              Download CSV
            </button>
          </div>
        ))}
      </div>

      <details className="border border-zinc-800 rounded-md p-4 bg-zinc-900/40">
        <summary className="text-sm font-medium text-zinc-200 cursor-pointer">Intake and admission figures for NIRF</summary>
        <div className="mt-3"><IntakeEditor /></div>
      </details>

      <p className="text-[11px] text-zinc-500 leading-relaxed flex items-start gap-1.5">
        <Info size={12} className="mt-0.5 flex-shrink-0" />
        <span>
          Students are grouped by graduation year. A student counts as placed with a full-time or PPO offer (internships don&apos;t count)
          or when their outcome is set to placed. Packages use the verified offer-letter CTC where available; salary ranges use the lower bound.
          Record higher studies, and employers for offers made outside PlaceIQ, via &quot;Edit Academic Record&quot; in the student directory. Review the file before submitting.
        </span>
      </p>
    </div>
  );
};

export default AccreditationReports;
