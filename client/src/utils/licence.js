export const hasFeature = (user, feature) => Boolean(user?.licence?.features?.includes(feature));

export const formatDate = (value) =>
  value ? new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

export const formatRupees = (paise) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format((paise || 0) / 100);

const BADGES = {
  active: { label: 'Paid', className: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' },
  grace: { label: 'Expired, in grace period', className: 'bg-amber-500/10 text-amber-400 border-amber-500/20' },
  expired: { label: 'Expired', className: 'bg-red-500/10 text-red-400 border-red-500/20' },
  free: { label: 'Free', className: 'bg-zinc-800 text-zinc-300 border-zinc-700' },
};

export const licenceBadge = (licence) => BADGES[licence?.status] || BADGES.free;
