'use client';

import { nonStudentRedirect } from '@/lib/routing/nonStudentRedirect';
import { useEffect, useState, useRef } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { useProfile } from '@/lib/hooks/useProfile';
import { 
  getBooking, 
  getBookingMessages, 
  addBookingMessage,
  subscribeToBooking,
  subscribeToBookingMessages
} from '@/lib/services/bookingService';
import { supabase } from '@/lib/supabase/client';
import { getDisplayName } from '@/lib/utils/displayName';
import { Booking, BookingMessage, BookingMessageWithSender, BookingStatus } from '@/lib/types/booking';
import { formatDateTime, formatTimeRange, getRelativeTime } from '@/lib/utils/calendar';
import { getBookingStatusColor, getBookingStatusLabel } from '@/lib/types/booking';
import SessionJoinButton from '@/components/sessions/SessionJoinButton';
import ReportNoShowFlow from '@/components/sessions/ReportNoShowFlow';
import { Session } from '@/lib/types/sessions';
import StudentSessionAttendance, { type SessionAttendanceState } from '@/components/student/StudentSessionAttendance';
import CancelBookingModal from '@/components/cancellation/CancelBookingModal';

export default function BookingThreadPage() {
  const { profile, loading: profileLoading } = useProfile();
  const router = useRouter();
  const params = useParams();
  const bookingId = params.bookingId as string;
  
  const [booking, setBooking] = useState<Booking | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [sessionAttendance, setSessionAttendance] = useState<SessionAttendanceState>(null);
  const [messages, setMessages] = useState<BookingMessageWithSender[]>([]);
  const [tutorName, setTutorName] = useState('');
  const [subjectName, setSubjectName] = useState('');
  const [loading, setLoading] = useState(true);
  const [newMessage, setNewMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  // PAID_CLASSES_ENABLED is read on the server and served by
  // /api/feature-flags. It is not a NEXT_PUBLIC_ variable, so calling
  // isPaidClassesEnabled() from this client component read `undefined` in the
  // browser and fell through to the "enabled" default no matter what the
  // environment said.
  //
  // `null` means "not known yet". The price/Free difference is not rendered
  // in that state, so the user never sees one answer replaced by the other.
  const [paidClassesEnabled, setPaidClassesEnabled] = useState<boolean | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (profileLoading) return;
    
    if (!profile || profile.role !== 'student') {
      router.push(nonStudentRedirect(profile));
      return;
    }

    loadBookingData();
    fetchPaidClassesFlag();

    // Set up real-time subscriptions
    const bookingChannel = subscribeToBooking(bookingId, (payload) => {
      console.log('Booking updated:', payload);
      loadBookingData();
    });

    const messagesChannel = subscribeToBookingMessages(bookingId, (payload) => {
      console.log('New message:', payload);
      loadMessages();
    });

    return () => {
      supabase.removeChannel(bookingChannel);
      supabase.removeChannel(messagesChannel);
    };
  }, [profile, profileLoading, router, bookingId]);

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  function scrollToBottom() {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }

  async function fetchPaidClassesFlag() {
    try {
      const res = await fetch('/api/feature-flags', { cache: 'no-store' });
      if (!res.ok) throw new Error(`feature-flags responded ${res.status}`);
      const data = await res.json();
      const value = data?.paidClassesEnabled;
      // Only an explicit boolean is trusted. A malformed body falls back the
      // same way a failed request does.
      setPaidClassesEnabled(typeof value === 'boolean' ? value : true);
    } catch {
      // Fall back to TRUE — the server's own default for this flag. Showing a
      // paid booking as "Free" because a flag fetch failed is the worse of the
      // two errors, and the API routes still enforce the real value, so the
      // off-switch keeps working whatever this renders.
      setPaidClassesEnabled(true);
    }
  }

  async function loadBookingData() {
    try {
      const bookingData = await getBooking(bookingId);
      
      // Verify this is the student's booking
      if (bookingData.student_id !== profile?.id) {
        alert('Unauthorized access');
        router.push('/student/bookings');
        return;
      }

      setBooking(bookingData);

      // Fetch tutor and subject details
      const [tutorRes, subjectRes] = await Promise.all([
        supabase
          .from('profiles')
          .select('username, display_name, full_name')
          .eq('id', bookingData.tutor_id)
          .single(),
        supabase
          .from('subjects')
          .select('name, label')
          .eq('id', bookingData.subject_id)
          .single()
      ]);

      setTutorName(tutorRes.data ? getDisplayName(tutorRes.data) : 'Unknown Tutor');
      setSubjectName(subjectRes.data?.label || subjectRes.data?.name || 'Unknown Subject');

      // Fetch session if booking is confirmed
      if (bookingData.status === 'CONFIRMED') {
        const { data: sessionData, error: sessionError } = await supabase
          .from('sessions')
          .select('*')
          .eq('booking_id', bookingId)
          .single();
        
        if (!sessionError && sessionData) {
          setSession(sessionData as Session);
          const { data: attRow } = await supabase
            .from('session_student_attendance')
            .select('status, updated_at')
            .eq('session_id', sessionData.id)
            .maybeSingle();
          setSessionAttendance(
            attRow
              ? {
                  status: attRow.status as 'attending' | 'not_attending',
                  updatedAt: attRow.updated_at,
                }
              : null
          );
        } else {
          setSession(null);
          setSessionAttendance(null);
        }
      } else {
        setSession(null);
        setSessionAttendance(null);
      }

      await loadMessages();
    } catch (error) {
      console.error('Error loading booking:', error);
      alert('Failed to load booking details');
    } finally {
      setLoading(false);
    }
  }

  async function loadMessages() {
    try {
      const messagesData = await getBookingMessages(bookingId);
      
      // Enrich with sender info
      const enrichedMessages: BookingMessageWithSender[] = await Promise.all(
        messagesData.map(async (msg) => {
          const { data: sender } = await supabase
            .from('profiles')
            .select('username, display_name, full_name, role')
            .eq('id', msg.sender_id)
            .single();

          return {
            ...msg,
            sender_name: sender ? getDisplayName(sender) : 'Unknown',
            sender_username: sender?.username,
            sender_role: sender?.role,
            is_own_message: msg.sender_id === profile?.id
          };
        })
      );

      setMessages(enrichedMessages);
    } catch (error) {
      console.error('Error loading messages:', error);
    }
  }

  async function handleSendMessage(e: React.FormEvent) {
    e.preventDefault();
    if (!newMessage.trim() || sending) return;

    setSending(true);
    try {
      await addBookingMessage(bookingId, newMessage.trim());
      setNewMessage('');
      await loadMessages();
    } catch (error) {
      console.error('Error sending message:', error);
      alert('Failed to send message');
    } finally {
      setSending(false);
    }
  }


  if (profileLoading || loading || !profile || !booking) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-itutor-green"></div>
      </div>
    );
  }

  const displayStartTime = booking.confirmed_start_at || booking.requested_start_at;
  const displayEndTime = booking.confirmed_end_at || booking.requested_end_at;
  const hasSessionStarted = displayStartTime ? new Date(displayStartTime) <= new Date() : false;

  // If the linked session was cancelled, treat the booking as cancelled
  // even if bookings.status wasn't updated (e.g. tutor cancelled via message).
  const effectiveStatus: BookingStatus =
    session?.status === 'CANCELLED' && booking.status === 'CONFIRMED'
      ? 'CANCELLED'
      : booking.status;

  const canCancel = (booking.status === 'PENDING' || booking.status === 'CONFIRMED') &&
    effectiveStatus !== 'CANCELLED' &&
    !hasSessionStarted;

  return (
    
      <div className="px-4 py-6 sm:px-0 max-w-4xl mx-auto">
        {/* Back Button */}
        <button
          onClick={() => router.back()}
          className="mb-6 text-itutor-green hover:text-emerald-400 flex items-center gap-2 transition-colors"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
          </svg>
          Back to Bookings
        </button>

        {/* Booking Header */}
        <div className="bg-gradient-to-br from-blue-50 to-purple-50 border border-blue-200 rounded-2xl p-6 mb-6 shadow-sm">
          <div className="flex items-start justify-between mb-4">
            <div>
              <h1 className="text-2xl font-bold text-gray-900 mb-2">Booking with {tutorName}</h1>
              <p className="text-gray-600">{subjectName}</p>
            </div>
            <span className={`
              px-3 py-1.5 rounded-lg text-sm font-semibold border
              ${getBookingStatusColor(effectiveStatus)}
            `}>
              {getBookingStatusLabel(effectiveStatus)}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
            <div className="flex items-center gap-2 text-gray-700">
              <svg className="w-5 h-5 text-itutor-green" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
              </svg>
              <div>
                <div className="font-medium">{formatDateTime(displayStartTime)}</div>
                <div className="text-gray-500 text-xs">{getRelativeTime(displayStartTime)}</div>
              </div>
            </div>

            <div className="flex items-center gap-2 text-gray-700">
              <svg className="w-5 h-5 text-itutor-green" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <div>
                <div className="font-medium">
                  {(() => {
                    const endTime = booking.confirmed_end_at || booking.requested_end_at;
                    if (displayStartTime && endTime) {
                      const durationMs = new Date(endTime).getTime() - new Date(displayStartTime).getTime();
                      const durationMinutes = Math.round(durationMs / 60000);
                      const hours = Math.floor(durationMinutes / 60);
                      const mins = durationMinutes % 60;
                      if (hours > 0) {
                        return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
                      }
                      return `${mins} min`;
                    }
                    return '60 min';
                  })()}
                </div>
                <div className="text-gray-500 text-xs">Duration</div>
              </div>
            </div>

            {/* Hidden until the flag is known, so "Free" is never shown and
                then replaced by a price (or the reverse). */}
            {paidClassesEnabled !== null && (
              <div className="flex items-center gap-2 text-gray-700">
                <svg className="w-5 h-5 text-itutor-green" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                <div>
                  <div className="font-medium">
                    {paidClassesEnabled ? `$${booking.price_ttd} TTD` : 'Free'}
                  </div>
                  <div className="text-gray-500 text-xs">
                    {paidClassesEnabled ? 'Payment' : 'No payment required'}
                  </div>
                </div>
              </div>
            )}
          </div>

          {booking.student_notes && (
            <div className="mt-4 pt-4 border-t border-blue-200">
              <p className="text-sm text-gray-600 mb-1">Your notes:</p>
              <p className="text-gray-900">{booking.student_notes}</p>
            </div>
          )}

          {/* Cancel Button */}
          {canCancel && (
            <div className="mt-4 pt-4 border-t border-blue-200">
              <button
                type="button"
                onClick={() => setCancelOpen(true)}
                disabled={actionLoading}
                className="bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded-lg font-medium text-sm transition disabled:opacity-50"
              >
                Cancel Booking
              </button>
            </div>
          )}
        </div>

        <CancelBookingModal
          open={cancelOpen}
          bookingId={bookingId}
          role="student"
          onClose={() => setCancelOpen(false)}
          onCancelled={() => loadBookingData()}
        />

        {session && booking.status === 'CONFIRMED' && (
          <div className="mb-6 space-y-4">
            <SessionJoinButton session={session} userRole="student" />
            
            {/* No-show dispute report */}
            <ReportNoShowFlow
              session={session}
              userRole="student"
              onSuccess={() => loadBookingData()}
            />

            <StudentSessionAttendance
              sessionId={session.id}
              scheduledStartAt={session.scheduled_start_at}
              sessionStatus={session.status}
              attendance={sessionAttendance}
              onUpdated={() => void loadBookingData()}
            />
          </div>
        )}

        {/* Messages Thread */}
        <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden shadow-sm">
          <div className="p-4 border-b border-gray-200 bg-gray-50">
            <h2 className="text-lg font-bold text-gray-900">Messages</h2>
          </div>

          {/* Messages List */}
          <div className="h-96 overflow-y-auto p-4 space-y-4 bg-gray-50">
            {messages.length === 0 ? (
              <div className="text-center text-gray-500 py-8">
                No messages yet
              </div>
            ) : (
              messages.map((msg) => {
                if (msg.message_type === 'system') {
                  return (
                    <div key={msg.id} className="flex justify-center">
                      <div className="bg-blue-50 px-4 py-2 rounded-full text-xs text-blue-600 border border-blue-200">
                        {msg.body}
                      </div>
                    </div>
                  );
                }


                // Regular text message
                return (
                  <div key={msg.id} className={`flex ${msg.is_own_message ? 'justify-end' : 'justify-start'}`}>
                    <div className="max-w-md">
                      <div className={`rounded-lg p-3 ${
                        msg.is_own_message
                          ? 'bg-itutor-green text-white'
                          : 'bg-white border border-gray-300 text-gray-900'
                      }`}>
                        <p>{msg.body}</p>
                      </div>
                      <p className="text-xs text-gray-500 mt-1 px-2">
                        {msg.sender_name} • {new Date(msg.created_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })}
                      </p>
                    </div>
                  </div>
                );
              })
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Message Input */}
          {booking.status !== 'CANCELLED' && booking.status !== 'DECLINED' && booking.status !== 'COMPLETED' && (
            <form onSubmit={handleSendMessage} className="p-4 border-t border-gray-700">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newMessage}
                  onChange={(e) => setNewMessage(e.target.value)}
                  placeholder="Type a message..."
                  disabled={sending}
                  className="flex-1 px-4 py-2 bg-white border border-gray-300 text-gray-900 rounded-lg focus:ring-2 focus:ring-itutor-green focus:border-itutor-green focus:outline-none transition placeholder-gray-400 disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={sending || !newMessage.trim()}
                  className="bg-gradient-to-r from-itutor-green to-emerald-600 hover:from-emerald-600 hover:to-itutor-green text-white px-6 py-2 rounded-lg font-semibold transition disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {sending ? 'Sending...' : 'Send'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

  );
}


