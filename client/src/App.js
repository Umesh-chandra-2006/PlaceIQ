import React, { Suspense, lazy } from 'react';
import { Loader2 } from 'lucide-react';
import { Toaster } from 'react-hot-toast';
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import ProtectedRoute from './components/shared/ProtectedRoute';
import Login from './pages/Login';
import Register from './pages/Register';
import SetupAccount from './pages/SetupAccount';
import ErrorBoundary from './components/shared/ErrorBoundary';
import { ThemeProvider } from './context/ThemeContext';
import ForgotPassword from './pages/ForgotPassword';
import ResetPassword from './pages/ResetPassword';
import ChangePassword from './pages/ChangePassword';

// Each role downloads only its own part of the app.
const Landing = lazy(() => import('./pages/Landing'));
const CoordinatorApp = lazy(() => import('./pages/CoordinatorApp'));
const StudentApp = lazy(() => import('./pages/StudentApp'));
const AdminApp = lazy(() => import('./pages/AdminApp'));

const PageLoader = () => (
  <div className="min-h-screen flex items-center justify-center" role="status" aria-label="Loading">
    <Loader2 className="animate-spin text-primary-500" size={24} />
  </div>
);

function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <ErrorBoundary>
        <Router>
          <Suspense fallback={<PageLoader />}>
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route path="/login" element={<Login />} />
            <Route path="/register" element={<Register />} />
            <Route path="/setup-account" element={<SetupAccount />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/reset-password" element={<ResetPassword />} />
            <Route 
              path="/change-password" 
              element={
                <ProtectedRoute>
                  <ChangePassword />
                </ProtectedRoute>
              } 
            />
            
            <Route 
              path="/coordinator/*" 
              element={
                <ProtectedRoute roles={['coordinator']}>
                  <CoordinatorApp />
                </ProtectedRoute>
              } 
            />
            
            <Route 
              path="/student/*" 
              element={
                <ProtectedRoute roles={['student']}>
                  <StudentApp />
                </ProtectedRoute>
              } 
            />
            
            <Route 
              path="/admin/*" 
              element={
                <ProtectedRoute roles={['admin', 'superadmin']}>
                  <AdminApp />
                </ProtectedRoute>
              } 
            />
          </Routes>
          </Suspense>
        </Router>
        </ErrorBoundary>
        <Toaster position="top-right" toastOptions={{ duration: 4000, style: { background: '#18181b', color: '#e4e4e7', border: '1px solid #27272a', fontSize: '14px' } }} />
      </AuthProvider>
    </ThemeProvider>
  );
};

export default App;
