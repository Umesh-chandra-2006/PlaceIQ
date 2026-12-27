import React from 'react';
import { Link } from 'react-router-dom';
import { formatDate } from '../../utils/licence';

const RENEWAL_NOTICE_DAYS = 30;

/** Plan notice for college admins. Renders nothing while the licence is healthy. */
const UpgradeBanner = ({ licence }) => {
  if (!licence) return null;

  let title;
  let text;
  if (licence.status === 'free') {
    title = 'You are on the free plan';
    text = 'The paid plan adds NAAC and NIRF reports, analytics, WhatsApp alerts and unlimited active jobs.';
  } else if (licence.status === 'expired') {
    title = 'Your licence has expired';
    text = 'Your data is safe. Reports, analytics and WhatsApp alerts are paused until you renew.';
  } else if (licence.status === 'grace') {
    title = `Your licence expired on ${formatDate(licence.expiresAt)}`;
    text = `Everything keeps working until ${formatDate(licence.graceEndsAt)}. Renew before then to avoid interruption.`;
  } else if (licence.daysLeft !== null && licence.daysLeft <= RENEWAL_NOTICE_DAYS) {
    title = `Your licence expires on ${formatDate(licence.expiresAt)}`;
    text = 'Request a renewal quote now so nothing is interrupted.';
  } else {
    return null;
  }

  return (
    <div className="border border-primary-500/30 bg-primary-500/5 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div>
        <h3 className="font-semibold text-zinc-100 text-sm">{title}</h3>
        <p className="text-sm text-zinc-400 mt-0.5">{text}</p>
      </div>
      <Link
        to="/admin/billing"
        className="flex-shrink-0 bg-primary-500 hover:bg-primary-400 text-zinc-950 px-4 py-2 rounded font-semibold text-sm text-center transition-colors"
      >
        {licence.status === 'free' ? 'Request a quote' : 'Renew licence'}
      </Link>
    </div>
  );
};

export default UpgradeBanner;
