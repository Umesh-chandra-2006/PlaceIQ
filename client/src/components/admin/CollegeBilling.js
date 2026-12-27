import React, { useState, useEffect, useCallback } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Loader2, ArrowLeft } from 'lucide-react';
import toast from 'react-hot-toast';
import axios from '../../api/axios';
import LicenceBadge from '../shared/LicenceBadge';
import { formatDate, formatRupees } from '../../utils/licence';

const inputClass = 'w-full mt-1 px-3 py-2 bg-zinc-900 border border-zinc-800 rounded text-sm text-zinc-100 focus:outline-none focus:border-zinc-600';
const buttonClass = 'bg-primary-500 hover:bg-primary-400 text-zinc-950 font-semibold px-4 py-2 rounded text-sm disabled:opacity-50';

const pad = (n) => String(n).padStart(2, '0');
const toDateInput = (value) => {
  if (!value) return '';
  const d = new Date(value);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
// Licences run to the end of the chosen day, local time.
const startOfDay = (value) => (value ? new Date(`${value}T00:00:00`).toISOString() : '');
const endOfDay = (value) => (value ? new Date(`${value}T23:59:59`).toISOString() : '');

const newInvoice = () => {
  const end = new Date();
  end.setFullYear(end.getFullYear() + 1);
  end.setDate(end.getDate() - 1);
  return {
    invoiceNumber: '', periodStart: toDateInput(new Date()), periodEnd: toDateInput(end),
    dueAt: '', amount: '', gstPercent: '18', studentLimit: '', notes: ''
  };
};

const Field = ({ label, value, onChange, wide, ...props }) => (
  <label className={`block text-sm text-zinc-400 ${wide ? 'sm:col-span-2' : ''}`}>
    {label}
    <input value={value} onChange={e => onChange(e.target.value)} className={inputClass} {...props} />
  </label>
);

/** Super admin: licence, billing details and invoices of one college. */
const CollegeBilling = ({ onChanged }) => {
  const { id } = useParams();
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [licence, setLicence] = useState({});
  const [billing, setBilling] = useState({});
  const [invoice, setInvoice] = useState(newInvoice);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const { data: result } = await axios.get(`/billing/colleges/${id}`);
      setData(result);
      setLicence({
        licenceStatus: result.licence.isPaid ? 'paid' : result.licence.status,
        licenceExpiresAt: toDateInput(result.licence.expiresAt),
        studentLimit: result.licence.studentLimit ?? ''
      });
      const { legalName = '', gstin = '', address = '', contactName = '', contactEmail = '' } = result.billing;
      setBilling({ legalName, gstin, address, contactName, contactEmail });
    } catch (error) {
      setFailed(true);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const run = async (request, message) => {
    setBusy(true);
    try {
      await request();
      toast.success(message);
      await load();
      onChanged();
      return true;
    } catch (error) {
      toast.error(error.response?.data?.error || 'Something went wrong. Please try again.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const saveLicence = (e) => {
    e.preventDefault();
    run(() => axios.put(`/admin/colleges/${id}/upgrade`, {
      ...licence, licenceExpiresAt: endOfDay(licence.licenceExpiresAt)
    }), 'Licence updated.');
  };

  const saveBilling = (e) => {
    e.preventDefault();
    run(() => axios.put(`/billing/colleges/${id}`, billing), 'Billing details saved.');
  };

  const addInvoice = async (e) => {
    e.preventDefault();
    const saved = await run(() => axios.post(`/billing/colleges/${id}/invoices`, {
      ...invoice,
      periodStart: startOfDay(invoice.periodStart),
      periodEnd: endOfDay(invoice.periodEnd),
      dueAt: endOfDay(invoice.dueAt)
    }), 'Invoice recorded.');
    if (saved) setInvoice(newInvoice());
  };

  const markPaid = (inv) => {
    const paymentReference = window.prompt(`Payment reference (UTR, cheque no.) for invoice ${inv.invoiceNumber}. This also activates the licence.`);
    if (paymentReference === null) return;
    run(() => axios.post(`/billing/invoices/${inv._id}/pay`, { paymentReference }), 'Payment recorded and licence activated.');
  };

  const voidInvoice = (inv) => {
    if (!window.confirm(`Void invoice ${inv.invoiceNumber}? This can't be undone.`)) return;
    run(() => axios.post(`/billing/invoices/${inv._id}/void`), 'Invoice voided.');
  };

  const back = (
    <Link to="/admin" className="inline-flex items-center gap-1.5 text-sm text-zinc-400 hover:text-zinc-200">
      <ArrowLeft size={14} /> All colleges
    </Link>
  );

  if (failed) {
    return (
      <div className="space-y-4 text-sm text-zinc-400">
        {back}
        <p>Could not load this college. <button onClick={load} className="text-primary-500 underline">Try again</button></p>
      </div>
    );
  }
  if (!data) return <Loader2 className="animate-spin text-primary-500 mx-auto mt-16" size={24} />;

  const gross = Math.round(Number(invoice.amount || 0) * 100);
  const total = gross + Math.round(gross * Number(invoice.gstPercent || 0) / 100);

  return (
    <div className="space-y-6 max-w-5xl">
      {back}
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">{data.college.name}</h1>
        <LicenceBadge licence={data.licence} />
        <span className="text-sm text-zinc-500">{data.activeStudents} active students</span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <form onSubmit={saveLicence} className="border border-zinc-800 rounded-lg p-6 grid sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <h2 className="text-sm font-semibold text-zinc-200">Licence</h2>
            <p className="text-sm text-zinc-500 mt-1">Marking an invoice paid sets this for you. Edit it directly for pilots and corrections.</p>
          </div>
          <label className="block text-sm text-zinc-400">
            Plan
            <select value={licence.licenceStatus} onChange={e => setLicence({ ...licence, licenceStatus: e.target.value })} className={inputClass}>
              <option value="free">Free</option>
              <option value="paid">Paid</option>
              <option value="expired">Expired</option>
            </select>
          </label>
          <Field label="Valid until (blank = no end)" type="date" value={licence.licenceExpiresAt} onChange={v => setLicence({ ...licence, licenceExpiresAt: v })} />
          <Field label="Student limit (blank = unlimited)" type="number" min="1" value={licence.studentLimit} onChange={v => setLicence({ ...licence, studentLimit: v })} />
          <div className="sm:col-span-2"><button type="submit" disabled={busy} className={buttonClass}>Save licence</button></div>
        </form>

        <form onSubmit={saveBilling} className="border border-zinc-800 rounded-lg p-6 grid sm:grid-cols-2 gap-4">
          <h2 className="sm:col-span-2 text-sm font-semibold text-zinc-200">Billing details</h2>
          <Field wide label="Legal name" maxLength="200" value={billing.legalName} onChange={v => setBilling({ ...billing, legalName: v })} />
          <Field label="GSTIN" maxLength="15" value={billing.gstin} onChange={v => setBilling({ ...billing, gstin: v.toUpperCase() })} />
          <Field label="Contact name" maxLength="100" value={billing.contactName} onChange={v => setBilling({ ...billing, contactName: v })} />
          <Field wide label="Contact email" type="email" value={billing.contactEmail} onChange={v => setBilling({ ...billing, contactEmail: v })} />
          <Field wide label="Address" maxLength="500" value={billing.address} onChange={v => setBilling({ ...billing, address: v })} />
          <div className="sm:col-span-2"><button type="submit" disabled={busy} className={buttonClass}>Save details</button></div>
        </form>
      </div>

      <form onSubmit={addInvoice} className="border border-zinc-800 rounded-lg p-6 grid sm:grid-cols-2 lg:grid-cols-4 gap-4 items-end">
        <div className="sm:col-span-2 lg:col-span-4">
          <h2 className="text-sm font-semibold text-zinc-200">Record an invoice</h2>
          <p className="text-sm text-zinc-500 mt-1">Issue the GST invoice from your accounting software, then enter it here.</p>
        </div>
        <Field label="Invoice number" required maxLength="50" value={invoice.invoiceNumber} onChange={v => setInvoice({ ...invoice, invoiceNumber: v })} />
        <Field label="Licence from" type="date" required value={invoice.periodStart} onChange={v => setInvoice({ ...invoice, periodStart: v })} />
        <Field label="Licence to" type="date" required value={invoice.periodEnd} onChange={v => setInvoice({ ...invoice, periodEnd: v })} />
        <Field label="Due date" type="date" value={invoice.dueAt} onChange={v => setInvoice({ ...invoice, dueAt: v })} />
        <Field label="Amount before GST (₹)" type="number" min="0.01" step="0.01" required value={invoice.amount} onChange={v => setInvoice({ ...invoice, amount: v })} />
        <Field label="GST %" type="number" min="0" max="100" step="0.01" required value={invoice.gstPercent} onChange={v => setInvoice({ ...invoice, gstPercent: v })} />
        <Field label="Student limit" type="number" min="1" placeholder="Unlimited" value={invoice.studentLimit} onChange={v => setInvoice({ ...invoice, studentLimit: v })} />
        <Field label="Internal notes" maxLength="2000" value={invoice.notes} onChange={v => setInvoice({ ...invoice, notes: v })} />
        <div className="sm:col-span-2 lg:col-span-4 flex items-center gap-4">
          <button type="submit" disabled={busy} className={buttonClass}>Record invoice</button>
          <span className="text-sm text-zinc-400">Total {formatRupees(total)}</span>
        </div>
      </form>

      <section>
        <h2 className="text-sm font-semibold text-zinc-200 mb-3">Invoices</h2>
        {data.invoices.length === 0 ? (
          <p className="text-sm text-zinc-500">No invoices recorded.</p>
        ) : (
          <div className="border border-zinc-800 rounded-lg overflow-x-auto">
            <table className="w-full text-sm text-left whitespace-nowrap">
              <thead className="text-xs text-zinc-500 border-b border-zinc-800">
                <tr>{['Invoice', 'Period', 'Students', 'Total', 'Status', ''].map((h, i) => <th key={i} className="px-4 py-2.5 font-medium">{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/60 text-zinc-300">
                {data.invoices.map(inv => (
                  <tr key={inv._id}>
                    <td className="px-4 py-2.5">{inv.invoiceNumber}</td>
                    <td className="px-4 py-2.5">{formatDate(inv.periodStart)} – {formatDate(inv.periodEnd)}</td>
                    <td className="px-4 py-2.5">{inv.studentLimit ?? 'Unlimited'}</td>
                    <td className="px-4 py-2.5">{formatRupees(inv.totalPaise)}</td>
                    <td className="px-4 py-2.5">
                      {inv.status === 'paid'
                        ? `Paid ${formatDate(inv.paidAt)}${inv.paymentReference ? ` (${inv.paymentReference})` : ''}`
                        : inv.status === 'void' ? 'Void' : inv.dueAt ? `Due ${formatDate(inv.dueAt)}` : 'Issued'}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {inv.status === 'issued' && (
                        <span className="inline-flex gap-4">
                          <button onClick={() => markPaid(inv)} disabled={busy} className="text-primary-500 hover:text-primary-400 font-medium">Mark paid</button>
                          <button onClick={() => voidInvoice(inv)} disabled={busy} className="text-red-400 hover:text-red-300">Void</button>
                        </span>
                      )}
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

export default CollegeBilling;
