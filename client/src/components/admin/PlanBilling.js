import React, { useState, useEffect, useCallback } from 'react';
import { Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import axios from '../../api/axios';
import LicenceBadge from '../shared/LicenceBadge';
import { formatDate, formatRupees } from '../../utils/licence';

const inputClass = 'w-full px-3 py-2 bg-zinc-900 border border-zinc-800 rounded text-sm text-zinc-100 focus:outline-none focus:border-zinc-600';

/** College admin: current plan, invoices and quote requests. */
const PlanBilling = () => {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const [form, setForm] = useState({ studentCount: '', phone: '', message: '' });
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const response = await axios.get('/billing/me');
      setData(response.data);
      setForm(f => ({ ...f, studentCount: f.studentCount || String(response.data.activeStudents || '') }));
    } catch (error) {
      setFailed(true);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const submit = async (e) => {
    e.preventDefault();
    setSending(true);
    try {
      const response = await axios.post('/billing/quote-requests', form);
      toast.success(response.data.message);
      await load();
    } catch (error) {
      toast.error(error.response?.data?.error || 'Could not send your request. Please try again.');
    } finally {
      setSending(false);
    }
  };

  if (failed) {
    return (
      <div className="text-sm text-zinc-400">
        Could not load billing details. <button onClick={load} className="text-primary-500 underline">Try again</button>
      </div>
    );
  }
  if (!data) return <Loader2 className="animate-spin text-primary-500 mx-auto mt-16" size={24} />;

  const { licence, activeStudents, invoices, openQuoteRequest } = data;
  const rows = [
    ['Status', <LicenceBadge licence={licence} />],
    ['Valid until', licence.expiresAt ? formatDate(licence.expiresAt) : licence.isPaid ? 'No end date' : '—'],
    ['Active students', `${activeStudents}${licence.studentLimit ? ` of ${licence.studentLimit}` : ''}`],
    ['Active jobs', licence.activeJobLimit ? `Up to ${licence.activeJobLimit}` : 'Unlimited'],
  ];

  return (
    <div className="space-y-8 max-w-4xl">
      <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">Plan &amp; Billing</h1>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <section className="border border-zinc-800 rounded-lg p-6">
          <h2 className="text-sm font-semibold text-zinc-200 mb-3">Current plan</h2>
          <dl className="divide-y divide-zinc-800/60">
            {rows.map(([label, value]) => (
              <div key={label} className="flex justify-between items-center py-2.5 text-sm">
                <dt className="text-zinc-400">{label}</dt>
                <dd className="text-zinc-100">{value}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="border border-zinc-800 rounded-lg p-6">
          <h2 className="text-sm font-semibold text-zinc-200 mb-3">{licence.isPaid ? 'Renew or change your plan' : 'Request a quote'}</h2>
          {openQuoteRequest ? (
            <p className="text-sm text-zinc-400 leading-relaxed">
              We received your request on {formatDate(openQuoteRequest.createdAt)} and will contact you by email.
            </p>
          ) : (
            <form onSubmit={submit} className="space-y-3">
              <label className="block text-sm text-zinc-400">
                Number of students
                <input type="number" min="1" step="1" required value={form.studentCount}
                  onChange={e => setForm({ ...form, studentCount: e.target.value })} className={`${inputClass} mt-1`} />
              </label>
              <label className="block text-sm text-zinc-400">
                Phone (optional)
                <input type="tel" maxLength="20" value={form.phone}
                  onChange={e => setForm({ ...form, phone: e.target.value })} className={`${inputClass} mt-1`} />
              </label>
              <label className="block text-sm text-zinc-400">
                Anything we should know? (optional)
                <textarea rows="3" maxLength="2000" value={form.message}
                  onChange={e => setForm({ ...form, message: e.target.value })} className={`${inputClass} mt-1`} />
              </label>
              <button type="submit" disabled={sending}
                className="bg-primary-500 hover:bg-primary-400 text-zinc-950 font-semibold px-4 py-2 rounded text-sm flex items-center gap-2 disabled:opacity-50">
                {sending && <Loader2 className="animate-spin" size={14} />} Send request
              </button>
            </form>
          )}
        </section>
      </div>

      <section>
        <h2 className="text-sm font-semibold text-zinc-200 mb-3">Invoices</h2>
        {invoices.length === 0 ? (
          <p className="text-sm text-zinc-500">No invoices yet.</p>
        ) : (
          <div className="border border-zinc-800 rounded-lg overflow-x-auto">
            <table className="w-full text-sm text-left whitespace-nowrap">
              <thead className="text-xs text-zinc-500 border-b border-zinc-800">
                <tr>{['Invoice', 'Licence period', 'Total (incl. GST)', 'Status'].map(h => <th key={h} className="px-4 py-2.5 font-medium">{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/60 text-zinc-300">
                {invoices.map(inv => (
                  <tr key={inv._id}>
                    <td className="px-4 py-2.5">{inv.invoiceNumber}</td>
                    <td className="px-4 py-2.5">{formatDate(inv.periodStart)} – {formatDate(inv.periodEnd)}</td>
                    <td className="px-4 py-2.5">{formatRupees(inv.totalPaise)}</td>
                    <td className="px-4 py-2.5">
                      {inv.status === 'paid' ? `Paid on ${formatDate(inv.paidAt)}` : inv.dueAt ? `Due ${formatDate(inv.dueAt)}` : 'Awaiting payment'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};

export default PlanBilling;
