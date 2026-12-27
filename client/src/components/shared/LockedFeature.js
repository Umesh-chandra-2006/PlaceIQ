import React from 'react';
import { Lock } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

/** Shown in place of a page the college's plan doesn't include. */
const LockedFeature = ({ title, description }) => {
  const { user } = useAuth();
  const expired = user?.licence?.status === 'expired';
  return (
    <div className="max-w-lg mx-auto mt-16 border border-zinc-800 rounded-lg bg-zinc-950 p-8 text-center">
      <Lock size={24} className="mx-auto text-zinc-500 mb-4" />
      <h1 className="text-lg font-medium text-zinc-100">{title}</h1>
      <p className="text-sm text-zinc-400 mt-2 leading-relaxed">{description}</p>
      <p className="text-sm text-zinc-300 mt-4">
        {expired
          ? "Your college's licence has expired. Ask your college admin to renew it under Plan & Billing."
          : 'This is part of the paid plan. Ask your college admin to request a quote under Plan & Billing.'}
      </p>
    </div>
  );
};

export default LockedFeature;
