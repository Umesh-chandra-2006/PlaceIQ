import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import axios from '../../api/axios';
import { formatDate } from '../../utils/licence';

/** Super admin: open quote requests from colleges. Hidden when there are none. */
const QuoteRequests = () => {
  const [requests, setRequests] = useState([]);

  useEffect(() => {
    axios.get('/billing/quote-requests')
      .then(({ data }) => setRequests(data))
      .catch(() => toast.error('Could not load quote requests.'));
  }, []);

  const close = async (id) => {
    try {
      await axios.post(`/billing/quote-requests/${id}/close`);
      setRequests(list => list.filter(r => r._id !== id));
    } catch (error) {
      toast.error('Could not close the request.');
    }
  };

  if (requests.length === 0) return null;
  return (
    <section className="border border-primary-500/30 rounded-lg p-5">
      <h2 className="text-sm font-semibold text-zinc-200">Quote requests ({requests.length})</h2>
      <ul className="divide-y divide-zinc-800/60 mt-2">
        {requests.map(r => (
          <li key={r._id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm">
            <div>
              <p className="text-zinc-200">{r.collegeId?.name || 'Deleted college'}, {r.studentCount} students</p>
              <p className="text-zinc-500">
                {[r.requestedBy?.name, r.requestedBy?.email, r.phone, formatDate(r.createdAt)].filter(Boolean).join(' · ')}
              </p>
              {r.message && <p className="text-zinc-400 mt-1 whitespace-pre-wrap">{r.message}</p>}
            </div>
            <div className="flex gap-4 flex-shrink-0">
              {r.collegeId && <Link to={`/admin/colleges/${r.collegeId._id}/billing`} className="text-primary-500 hover:text-primary-400 font-medium">Open billing</Link>}
              <button onClick={() => close(r._id)} className="text-zinc-400 hover:text-zinc-200">Dismiss</button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
};

export default QuoteRequests;
