import React from 'react';
import { licenceBadge } from '../../utils/licence';

const LicenceBadge = ({ licence }) => {
  const { label, className } = licenceBadge(licence);
  return <span className={`inline-flex px-2 py-0.5 rounded text-[11px] font-medium border ${className}`}>{label}</span>;
};

export default LicenceBadge;
