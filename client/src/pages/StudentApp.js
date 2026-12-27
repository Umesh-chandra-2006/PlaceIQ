/**
 * Student layout and routing.
 */
import React, { Suspense, lazy, useEffect, useState } from 'react';
import { Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';

import axios from '../api/axios';
import Feed from '../components/student/Feed';
import Tracker from '../components/student/Tracker';
import Onboarding from '../components/student/Onboarding';
import Profile from '../components/student/Profile';
import StudentAnnouncements from '../components/student/StudentAnnouncements';
import { Loader2 } from 'lucide-react';
import Sidebar from '../components/shared/Sidebar';
import OnboardingTour from '../components/shared/OnboardingTour';

// Contains the PDF engine, by far the largest part of the app.
const ResumeBuilder = lazy(() => import('../components/student/ResumeBuilder'));

const StudentApp = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchMe = async () => {
      try {
        const { data } = await axios.get('/students/me');
        if (data.mustChangePassword) {
          // Legacy accounts still on the shared temporary password.
          navigate('/change-password');
        } else if (!data.isOnboarded && location.pathname !== '/student/onboard') {
          navigate('/student/onboard');
        }
      } catch (e) {
        console.error(e);
      } finally {
        setLoading(false);
      }
    };
    fetchMe();
  }, [location.pathname, navigate]);

  if (loading) return <div className="min-h-screen flex items-center justify-center"><Loader2 className="animate-spin text-primary-600" size={32} /></div>;

  const isOnboardRoute = location.pathname === '/student/onboard';

  return (
    <div className="flex min-h-screen bg-zinc-950 text-zinc-100 selection:bg-primary-500/30 selection:text-primary-100">
      {!isOnboardRoute && <Sidebar />}
      {!isOnboardRoute && <OnboardingTour role="student" />}
      <div className={`flex-1 ${!isOnboardRoute ? 'md:ml-64 pt-16 md:pt-8' : ''} p-4 md:p-8`}>
        <Suspense fallback={<Loader2 className="animate-spin text-primary-600 mx-auto mt-16" size={32} />}>
        <Routes>
          <Route path="/" element={<Feed />} />
          <Route path="/tracker" element={<Tracker />} />
          <Route path="/onboard" element={<Onboarding />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/resume" element={<ResumeBuilder />} />
          <Route path="/announcements" element={<StudentAnnouncements />} />
          <Route path="*" element={<Navigate to="/student" replace />} />
        </Routes>
        </Suspense>
      </div>
    </div>
  );
};

export default StudentApp;
