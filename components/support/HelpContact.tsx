'use client';

// The "Still need help?" box on the Help page. Signed in, it offers the contact
// form (POST /api/support/contact, which emails support@). Signed out it shows
// only the address, because the API needs a session.

import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui';
import { AUTH_INPUT_CLASS, AuthField, AuthInput, ULink } from '@/components/auth/v2/AuthKit';
import { useProfile } from '@/lib/hooks/useProfile';
import { cn } from '@/lib/utils';

const SUPPORT = 'support@myitutor.com';
const HOURS = 'Our support team is available Monday to Friday, 8 AM to 6 PM AST.';
const SEND_FAILED = `We couldn't send your message. Please email ${SUPPORT} instead.`;

const HEADING = 'm-0 font-display text-[20px] font-extrabold leading-[24px]';
const CARD = 'mt-ds-5 scroll-mt-[72px] rounded-ds-card p-ds-4';
const GREEN =
  'inline-flex min-h-11 cursor-pointer items-center rounded-ds-btn border-0 bg-brand px-ds-4 font-body text-[15px] font-extrabold text-ink no-underline';

export function HelpContact() {
  const { profile, user } = useProfile();
  const [view, setView] = useState<'closed' | 'form' | 'sent'>('closed');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const open = () => {
    setName((v) => v || profile?.full_name || profile?.display_name || '');
    setEmail((v) => v || user?.email || '');
    setError('');
    setView('form');
  };

  const send = async (event: FormEvent) => {
    event.preventDefault();
    setSending(true);
    setError('');
    try {
      const response = await fetch('/api/support/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, issue: message }),
      });
      if (response.ok) {
        setMessage('');
        setView('sent');
        return;
      }
      const data = await response.json().catch(() => null);
      setError(
        response.status === 401
          ? `You've been logged out. Log in again, or email ${SUPPORT}.`
          : data?.error || SEND_FAILED
      );
    } catch {
      setError(SEND_FAILED);
    } finally {
      setSending(false);
    }
  };

  if (view === 'closed') {
    return (
      <section id="contact" className={cn(CARD, 'bg-ink text-on-ink')}>
        <h2 className={HEADING}>Still need help?</h2>
        <p className="m-0 mt-ds-1 text-[15px] leading-[22px] text-on-ink-muted">{HOURS}</p>
        {user ? (
          <div className="mt-ds-3 flex flex-wrap items-center gap-x-ds-4 gap-y-ds-1">
            <button type="button" onClick={open} className={GREEN}>
              Send us a message
            </button>
            <a
              href={`mailto:${SUPPORT}`}
              className="inline-flex min-h-11 items-center text-[14px] font-bold text-on-ink underline underline-offset-4"
            >
              {SUPPORT}
            </a>
          </div>
        ) : (
          <a href={`mailto:${SUPPORT}`} className={cn(GREEN, 'mt-ds-3')}>
            {SUPPORT}
          </a>
        )}
      </section>
    );
  }

  return (
    <section id="contact" className={cn(CARD, 'bw-hair border-border bg-surface-card')}>
      {view === 'sent' ? (
        <div role="status">
          <h2 className={HEADING}>Message sent</h2>
          <p className="m-0 mt-ds-1 break-words text-[15px] leading-[22px] text-ink-muted">
            We&apos;ll reply to {email}.
          </p>
          <ULink onClick={() => setView('closed')} className="mt-ds-2">
            Done
          </ULink>
        </div>
      ) : (
        <>
          <h2 className={HEADING}>Send us a message</h2>
          <p className="m-0 mt-ds-1 text-[15px] leading-[22px] text-ink-muted">We reply by email. {HOURS}</p>
          <form onSubmit={send} className="mt-ds-3 flex max-w-[520px] flex-col gap-ds-3">
            <AuthField label="Your name" htmlFor="support-name">
              <AuthInput
                id="support-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="name"
                maxLength={100}
                required
              />
            </AuthField>
            <AuthField label="Email for our reply" htmlFor="support-email">
              <AuthInput
                id="support-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                maxLength={254}
                required
              />
            </AuthField>
            <AuthField label="How can we help?" htmlFor="support-message">
              <textarea
                id="support-message"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                rows={5}
                maxLength={5000}
                required
                autoFocus
                className={cn(AUTH_INPUT_CLASS, 'h-auto min-h-[132px] resize-y py-3 leading-[22px]')}
              />
            </AuthField>
            {error && (
              <p role="alert" className="m-0 text-[14px] font-bold text-danger">
                {error}
              </p>
            )}
            <Button type="submit" size="lg" block="always" disabled={sending}>
              {sending ? 'Sending…' : 'Send message'}
            </Button>
            <ULink onClick={() => setView('closed')}>Cancel</ULink>
          </form>
        </>
      )}
    </section>
  );
}
