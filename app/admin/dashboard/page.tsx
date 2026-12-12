'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase/client';
import DashboardLayout from '@/components/DashboardLayout';
import AdminBreadcrumb from '@/components/admin/AdminBreadcrumb';
import Link from 'next/link';

type SessionWithDetails = {
  id: string;
  status: string;
  scheduled_start_at: string;
  scheduled_end_at: string;
  charged_at: string | null;
  duration_minutes: number;
  charge_amount_ttd: number;
  tutor_name: string;
  student_name: string;
  join_url: string | null;
};

export default function AdminDashboardPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [recentSessions, setRecentSessions] = useState<SessionWithDetails[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [stats, setStats] = useState({
    totalUsers: 0,
    totalStudents: 0,
    totalTutors: 0,
    totalParents: 0,
    recentSignups: 0,
    totalSessions: 0,
    totalBookings: 0,
    completedSessions: 0,
    scheduledSessions: 0
  });
  const [disputesCount, setDisputesCount] = useState<number | null>(null);

  useEffect(() => {
    checkAdminAccess();
  }, []);

  useEffect(() => {
    if (!loading) {
      fetchRecentSessions();
    }
  }, [loading, statusFilter]);

  const checkAdminAccess = async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      
      if (!user) {
        router.push('/login');
        return;
      }

      const { data: profile } = await supabase
        .from('profiles')
        .select('role, email')
        .eq('id', user.id)
        .single();

      if (profile?.role !== 'admin') {
        router.push('/login');
        return;
      }


      // Fetch stats
      await fetchStats();

      // Fetch pending dispute count (best-effort, non-blocking).
      try {
        const res = await fetch('/api/admin/disputes/pending-count');
        if (res.ok) {
          const data = await res.json();
          setDisputesCount(data.total ?? 0);
        }
      } catch (e) {
        console.warn('disputes count fetch failed', e);
      }
    } catch (error) {
      console.error('Error checking admin access:', error);
      router.push('/login');
    }
  };

  const fetchStats = async () => {
    try {
      // Fetch all profiles
      const { data: allProfiles, error: profileError } = await supabase
        .from('profiles')
        .select('role, created_at');

      if (profileError) {
        console.error('Error fetching profiles:', profileError);
        throw profileError;
      }

      // Calculate stats from profiles
      const totalUsers = allProfiles?.length || 0;
      const totalStudents = allProfiles?.filter(p => p.role === 'student').length || 0;
      const totalTutors = allProfiles?.filter(p => p.role === 'tutor').length || 0;
      const totalParents = allProfiles?.filter(p => p.role === 'parent').length || 0;

      // Recent signups (last 7 days)
      const sevenDaysAgo = new Date();
      sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
      const recentSignups = allProfiles?.filter(
        p => new Date(p.created_at) >= sevenDaysAgo
      ).length || 0;

      // Total sessions
      const { count: totalSessions, error: totalSessionsError } = await supabase
        .from('sessions')
        .select('*', { count: 'exact', head: true });

      if (totalSessionsError) {
        console.error('Error fetching total sessions:', totalSessionsError);
      }

      // Completed sessions
      const { count: completedSessions, error: completedSessionsError } = await supabase
        .from('sessions')
        .select('*', { count: 'exact', head: true })
        .eq('status', 'COMPLETED_ASSUMED');

      if (completedSessionsError) {
        console.error('Error fetching completed sessions:', completedSessionsError);
      }

      // Scheduled sessions (upcoming)
      const { count: scheduledSessions, error: scheduledSessionsError } = await supabase
        .from('sessions')
        .select('*', { count: 'exact', head: true })
        .in('status', ['SCHEDULED', 'JOIN_OPEN']);

      if (scheduledSessionsError) {
        console.error('Error fetching scheduled sessions:', scheduledSessionsError);
      }

      // Total bookings
      const { count: totalBookings, error: totalBookingsError } = await supabase
        .from('bookings')
        .select('*', { count: 'exact', head: true });

      if (totalBookingsError) {
        console.error('Error fetching total bookings:', totalBookingsError);
      }

      console.log('Stats fetched:', {
        totalSessions,
        completedSessions,
        scheduledSessions,
        totalBookings
      });

      setStats({
        totalUsers,
        totalStudents,
        totalTutors,
        totalParents,
        recentSignups,
        totalSessions: totalSessions || 0,
        totalBookings: totalBookings || 0,
        completedSessions: completedSessions || 0,
        scheduledSessions: scheduledSessions || 0
      });

      setLoading(false);
    } catch (error) {
      console.error('Error fetching stats:', error);
      setLoading(false);
    }
  };

  const fetchRecentSessions = async () => {
    setSessionsLoading(true);
    try {
      let query = supabase
        .from('sessions')
        .select(`
          id,
          status,
          scheduled_start_at,
          scheduled_end_at,
          charged_at,
          duration_minutes,
          charge_amount_ttd,
          join_url,
          tutor:tutor_id (full_name),
          student:student_id (full_name)
        `)
        .order('scheduled_start_at', { ascending: false })
        .limit(50);

      if (statusFilter !== 'all') {
        query = query.eq('status', statusFilter);
      }

      const { data, error } = await query;

      if (error) {
        console.error('Error fetching sessions:', error);
        throw error;
      }

      console.log('Fetched sessions:', data?.length || 0, 'sessions');

      const sessionsWithNames = (data || []).map((s: any) => ({
        id: s.id,
        status: s.status,
        scheduled_start_at: s.scheduled_start_at,
        scheduled_end_at: s.scheduled_end_at,
        charged_at: s.charged_at,
        duration_minutes: s.duration_minutes,
        charge_amount_ttd: s.charge_amount_ttd,
        join_url: s.join_url,
        tutor_name: s.tutor?.full_name || 'Unknown',
        student_name: s.student?.full_name || 'Unknown'
      }));

      setRecentSessions(sessionsWithNames);
    } catch (error) {
      console.error('Error fetching sessions:', error);
    } finally {
      setSessionsLoading(false);
    }
  };

  const triggerProcessCharges = async () => {
    if (!confirm('Manually trigger session completion for all ended sessions?')) return;
    
    try {
      const response = await fetch('/api/cron/process-charges', {
        method: 'POST'
      });
      const data = await response.json();
      alert('Session processing triggered! Check console for details.');
      console.log('Process charges result:', data);
      
      // Refresh data
      await fetchStats();
      await fetchRecentSessions();
    } catch (error) {
      console.error('Error triggering process charges:', error);
      alert('Failed to trigger process charges');
    }
  };

  const getStatusBadgeColor = (status: string) => {
    switch (status) {
      case 'SCHEDULED':
        return 'bg-blue-100 text-blue-700 border-blue-300';
      case 'JOIN_OPEN':
        return 'bg-green-100 text-green-700 border-green-300';
      case 'COMPLETED_ASSUMED':
        return 'bg-emerald-100 text-emerald-700 border-emerald-300';
      case 'CANCELLED':
        return 'bg-red-100 text-red-700 border-red-300';
      case 'NO_SHOW_STUDENT':
        return 'bg-orange-100 text-orange-700 border-orange-300';
      case 'EARLY_END_SHORT':
        return 'bg-yellow-100 text-yellow-700 border-yellow-300';
      default:
        return 'bg-gray-100 text-gray-700 border-gray-300';
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-gray-900 mx-auto"></div>
          <p className="mt-4 text-gray-600">Loading admin dashboard...</p>
        </div>
      </div>
    );
  }

  return (
    <DashboardLayout role="admin" userName="Admin">
      <div className="p-6">
        <AdminBreadcrumb items={[{ label: 'Operations' }, { label: 'Dashboard' }]} />
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-gray-900">Admin Dashboard</h1>
          <p className="text-gray-600 mt-2">Accounts, verification, and session activity at a glance</p>
        </div>

        {/* Stats Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
          <div className="bg-white rounded-lg shadow border-l-4 border-blue-400 p-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-gray-600 text-sm font-medium">Total Users</p>
                <p className="text-3xl font-bold text-gray-900 mt-2">{stats.totalUsers}</p>
              </div>
              <div className="bg-blue-50 rounded-full p-3">
                <svg className="w-8 h-8 text-blue-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" />
                </svg>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-lg shadow border-l-4 border-green-400 p-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-gray-600 text-sm font-medium">Students</p>
                <p className="text-3xl font-bold text-gray-900 mt-2">{stats.totalStudents}</p>
              </div>
              <div className="bg-green-50 rounded-full p-3">
                <svg className="w-8 h-8 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
                </svg>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-lg shadow border-l-4 border-purple-400 p-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-gray-600 text-sm font-medium">iTutors</p>
                <p className="text-3xl font-bold text-gray-900 mt-2">{stats.totalTutors}</p>
              </div>
              <div className="bg-purple-50 rounded-full p-3">
                <svg className="w-8 h-8 text-purple-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 13.255A23.931 23.931 0 0112 15c-3.183 0-6.22-.62-9-1.745M16 6V4a2 2 0 00-2-2h-4a2 2 0 00-2 2v2m4 6h.01M5 20h14a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                </svg>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-lg shadow border-l-4 border-indigo-400 p-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-gray-600 text-sm font-medium">Parents</p>
                <p className="text-3xl font-bold text-gray-900 mt-2">{stats.totalParents}</p>
              </div>
              <div className="bg-indigo-50 rounded-full p-3">
                <svg className="w-8 h-8 text-indigo-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
                </svg>
              </div>
            </div>
          </div>
        </div>

        {/* Secondary Stats */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-6 mb-8">
          <div className="bg-white rounded-lg shadow p-6 border-l-4 border-amber-400">
            <h3 className="text-gray-600 text-sm font-medium">Recent Signups (7d)</h3>
            <p className="text-3xl font-bold text-gray-900 mt-2">{stats.recentSignups}</p>
          </div>

          <div className="bg-white rounded-lg shadow p-6 border-l-4 border-teal-400">
            <h3 className="text-gray-600 text-sm font-medium">Total Sessions</h3>
            <p className="text-3xl font-bold text-gray-900 mt-2">{stats.totalSessions}</p>
          </div>

          <div className="bg-white rounded-lg shadow p-6 border-l-4 border-emerald-400">
            <h3 className="text-gray-600 text-sm font-medium">Completed Sessions</h3>
            <p className="text-3xl font-bold text-gray-900 mt-2">{stats.completedSessions}</p>
          </div>

          <div className="bg-white rounded-lg shadow p-6 border-l-4 border-blue-400">
            <h3 className="text-gray-600 text-sm font-medium">Upcoming Sessions</h3>
            <p className="text-3xl font-bold text-gray-900 mt-2">{stats.scheduledSessions}</p>
          </div>

          <div className="bg-white rounded-lg shadow p-6 border-l-4 border-pink-400">
            <h3 className="text-gray-600 text-sm font-medium">Total Bookings</h3>
            <p className="text-3xl font-bold text-gray-900 mt-2">{stats.totalBookings}</p>
          </div>
        </div>

        {/* Session Tracking */}
        <div className="bg-white rounded-lg shadow-lg p-6 mb-8">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-6">
            <div>
              <h2 className="text-2xl font-bold text-gray-900">Session Tracking</h2>
              <p className="text-sm text-gray-600 mt-1">Monitor all sessions and their completion status</p>
            </div>
            <div className="flex gap-3">
              <button
                onClick={triggerProcessCharges}
                className="px-4 py-2 bg-itutor-green text-white rounded-lg hover:bg-green-600 transition-colors font-medium"
              >
                Trigger Session Processing
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-2 mb-6">
            {['all', 'SCHEDULED', 'JOIN_OPEN', 'COMPLETED_ASSUMED', 'CANCELLED', 'NO_SHOW_STUDENT'].map(status => (
              <button
                key={status}
                onClick={() => setStatusFilter(status)}
                className={`px-4 py-2 rounded-lg font-medium transition-colors ${
                  statusFilter === status
                    ? 'bg-itutor-green text-white'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                }`}
              >
                {status === 'all' ? 'All Sessions' : status.replace(/_/g, ' ')}
              </button>
            ))}
          </div>

          {sessionsLoading ? (
            <div className="text-center py-12">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-gray-900 mx-auto"></div>
              <p className="mt-4 text-gray-600">Loading sessions...</p>
            </div>
          ) : recentSessions.length === 0 ? (
            <div className="text-center py-12 bg-gray-50 rounded-lg">
              <p className="text-gray-600">No sessions found for this filter</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="bg-gray-50 border-b-2 border-gray-200">
                  <tr>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">Date & Time</th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">iTutor</th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">Student</th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">Duration</th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">Amount</th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">Status</th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">Charged</th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">Meeting</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                  {recentSessions.map((session) => {
                    const startDate = new Date(session.scheduled_start_at);
                    const endDate = new Date(session.scheduled_end_at);
                    return (
                      <tr key={session.id} className="hover:bg-gray-50">
                        <td className="px-4 py-4 whitespace-nowrap">
                          <div className="text-sm font-medium text-gray-900">
                            {startDate.toLocaleDateString('en-US', { 
                              month: 'short', 
                              day: 'numeric', 
                              year: 'numeric' 
                            })}
                          </div>
                          <div className="text-sm text-gray-500">
                            {startDate.toLocaleTimeString('en-US', { 
                              hour: 'numeric', 
                              minute: '2-digit', 
                              hour12: true 
                            })} - {endDate.toLocaleTimeString('en-US', { 
                              hour: 'numeric', 
                              minute: '2-digit', 
                              hour12: true 
                            })}
                          </div>
                        </td>
                        <td className="px-4 py-4 whitespace-nowrap">
                          <div className="text-sm font-medium text-gray-900">{session.tutor_name}</div>
                        </td>
                        <td className="px-4 py-4 whitespace-nowrap">
                          <div className="text-sm font-medium text-gray-900">{session.student_name}</div>
                        </td>
                        <td className="px-4 py-4 whitespace-nowrap">
                          <div className="text-sm text-gray-900">{session.duration_minutes} min</div>
                        </td>
                        <td className="px-4 py-4 whitespace-nowrap">
                          <div className="text-sm font-medium text-gray-900">TTD ${session.charge_amount_ttd.toFixed(2)}</div>
                        </td>
                        <td className="px-4 py-4 whitespace-nowrap">
                          <span className={`px-3 py-1 inline-flex text-xs leading-5 font-semibold rounded-full border ${getStatusBadgeColor(session.status)}`}>
                            {session.status.replace(/_/g, ' ')}
                          </span>
                        </td>
                        <td className="px-4 py-4 whitespace-nowrap">
                          {session.charged_at ? (
                            <span className="text-green-600 font-medium text-sm">✓ Charged</span>
                          ) : (
                            <span className="text-gray-400 text-sm">Not yet</span>
                          )}
                        </td>
                        <td className="px-4 py-4 whitespace-nowrap">
                          {session.join_url ? (
                            <span className="text-green-600 font-medium text-sm">✓ Created</span>
                          ) : (
                            <span className="text-orange-600 text-sm">Missing</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="mt-6 p-4 bg-blue-50 border border-blue-200 rounded-lg">
            <div className="flex items-start gap-3">
              <svg className="w-5 h-5 text-blue-600 mt-0.5 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <div className="text-sm text-blue-700">
                <strong>About Session Completion:</strong> Sessions are automatically marked as completed and charged by a cron job that runs every minute in production. Use the "Trigger Session Processing" button to manually run this process during development or to catch up on delayed processing.
              </div>
            </div>
          </div>
        </div>

        {/* Quick Actions */}
        <div className="bg-white rounded-lg shadow-lg p-6 mb-8">
          <h2 className="text-2xl font-bold mb-6 text-gray-900">Admin Tools</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            <Link
              href="/admin/verification/queue"
              className="flex items-center gap-4 p-6 border-2 border-gray-200 rounded-xl hover:border-yellow-500 hover:bg-yellow-50 transition-all group hover:shadow-lg"
            >
              <div className="bg-yellow-100 rounded-lg p-4 group-hover:bg-yellow-200 transition-colors">
                <svg className="w-8 h-8 text-yellow-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              </div>
              <div>
                <h3 className="font-bold text-gray-900 text-lg">Verification queue</h3>
                <p className="text-sm text-gray-600">Tutor certificates and degree submissions</p>
              </div>
            </Link>

            <Link
              href="/admin/accounts"
              className="flex items-center gap-4 p-6 border-2 border-gray-200 rounded-xl hover:border-blue-500 hover:bg-blue-50 transition-all group hover:shadow-lg"
            >
              <div className="bg-blue-100 rounded-lg p-4 group-hover:bg-blue-200 transition-colors">
                <svg className="w-8 h-8 text-blue-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" />
                </svg>
              </div>
              <div>
                <h3 className="font-bold text-gray-900 text-lg">Account Management</h3>
                <p className="text-sm text-gray-600">Suspend & manage users</p>
              </div>
            </Link>

            <Link
              href="/admin/emails"
              className="flex items-center gap-4 p-6 border-2 border-gray-200 rounded-xl hover:border-itutor-green hover:bg-green-50 transition-all group hover:shadow-lg"
            >
              <div className="bg-green-100 rounded-lg p-4 group-hover:bg-green-200 transition-colors">
                <svg className="w-8 h-8 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                </svg>
              </div>
              <div>
                <h3 className="font-bold text-gray-900 text-lg">Email Management</h3>
                <p className="text-sm text-gray-600">Send emails & templates</p>
              </div>
            </Link>

            <Link
              href="/admin/verified-tutors"
              className="flex items-center gap-4 p-6 border-2 border-gray-200 rounded-xl hover:border-purple-500 hover:bg-purple-50 transition-all group hover:shadow-lg"
            >
              <div className="bg-purple-100 rounded-lg p-4 group-hover:bg-purple-200 transition-colors">
                <svg className="w-8 h-8 text-purple-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4M7.835 4.697a3.42 3.42 0 001.946-.806 3.42 3.42 0 014.438 0 3.42 3.42 0 001.946.806 3.42 3.42 0 013.138 3.138 3.42 3.42 0 00.806 1.946 3.42 3.42 0 010 4.438 3.42 3.42 0 00-.806 1.946 3.42 3.42 0 01-3.138 3.138 3.42 3.42 0 00-1.946.806 3.42 3.42 0 01-4.438 0 3.42 3.42 0 00-1.946-.806 3.42 3.42 0 01-3.138-3.138 3.42 3.42 0 00-.806-1.946 3.42 3.42 0 010-4.438 3.42 3.42 0 00.806-1.946 3.42 3.42 0 013.138-3.138z" />
                </svg>
              </div>
              <div>
                <h3 className="font-bold text-gray-900 text-lg">Verified iTutors</h3>
                <p className="text-sm text-gray-600">View all verified tutors</p>
              </div>
            </Link>

            <Link
              href="/admin/disputes"
              className="flex items-center gap-4 p-6 border-2 border-gray-200 rounded-xl hover:border-amber-500 hover:bg-amber-50 transition-all group hover:shadow-lg relative"
            >
              <div className="bg-amber-100 rounded-lg p-4 group-hover:bg-amber-200 transition-colors">
                <svg className="w-8 h-8 text-amber-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M5.07 19h13.86c1.54 0 2.5-1.67 1.73-3L13.73 4a2 2 0 00-3.46 0L3.34 16c-.77 1.33.19 3 1.73 3z" />
                </svg>
              </div>
              <div className="flex-1">
                <h3 className="font-bold text-gray-900 text-lg">Disputes & Reliability</h3>
                <p className="text-sm text-gray-600">No-show claims, warnings, and appeals</p>
              </div>
              {disputesCount !== null && disputesCount > 0 && (
                <span className="absolute top-3 right-3 inline-flex items-center justify-center min-w-[24px] h-6 px-2 rounded-full bg-red-600 text-white text-xs font-bold">
                  {disputesCount}
                </span>
              )}
            </Link>

            <Link
              href="/admin/referrals"
              className="flex items-center gap-4 p-6 border-2 border-gray-200 rounded-xl hover:border-teal-500 hover:bg-teal-50 transition-all group hover:shadow-lg"
            >
              <div className="bg-teal-100 rounded-lg p-4 group-hover:bg-teal-200 transition-colors">
                <svg className="w-8 h-8 text-teal-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v13m0-13V6a2 2 0 112 2h-2zm0 0V5.5A2.5 2.5 0 109.5 8H12zm-7 4h14M5 12a2 2 0 110-4h14a2 2 0 110 4M5 12v7a2 2 0 002 2h10a2 2 0 002-2v-7" />
                </svg>
              </div>
              <div>
                <h3 className="font-bold text-gray-900 text-lg">Credits</h3>
                <p className="text-sm text-gray-600">Referral credits, campaign codes and balances</p>
              </div>
            </Link>
          </div>

          <div className="mt-6 p-4 bg-blue-50 border border-blue-200 rounded-lg">
            <div className="flex items-start gap-3">
              <svg className="w-5 h-5 text-blue-600 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <p className="text-sm text-blue-700">
                <strong>Tip:</strong> Finance tools (payments, payouts, refunds, commissions) now live under the <strong>Finance</strong> section in the sidebar. Use the navigation menu to reach every admin area.
              </p>
            </div>
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
}
