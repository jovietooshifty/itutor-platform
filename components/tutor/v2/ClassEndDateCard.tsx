'use client';

/**
 * The end-date prompt, inside one class. A class made before end dates were required
 * has none, and students keep being billed until it has one. Each class is asked for
 * its own date here; nothing else in Classes or Business is held back for it. The Home
 * card (EndDatesPrompt) points a tutor to the class that needs it.
 */

import { useState } from 'react';
import DateInput from '@/components/ui/DateInput';
import { Button, Card } from '@/components/ui';

const ymd = (d: Date) => d.toISOString().slice(0, 10);

export default function ClassEndDateCard({ classId, className, onSaved }: { classId: string; className?: string; onSaved: () => void }) {
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const today = ymd(new Date());
  const max = (() => {
    const d = new Date();
    d.setFullYear(d.getFullYear() + 2);
    return ymd(d);
  })();

  async function save() {
    setSaving(true);
    setError('');
    try {
      const res = await fetch('/api/tutor/classes/end-dates', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates: [{ id: classId, end_date: value }] }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d?.error || 'Could not save the end date');
      const failed = (d.failed ?? []).find((f: { id: string }) => f.id === classId);
      if (failed) throw new Error(failed.error || 'Could not save the end date');
      onSaved();
    } catch (e: any) {
      setError(e?.message || 'Could not save the end date');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card
      tone="alert"
      eyebrow="Needs your attention"
      title="Add an end date to this class"
      body="Classes need a date they finish, so students stop being billed once the class ends."
      className={className}
    >
      <label className="mt-ds-2 flex flex-col gap-ds-1 text-[13px] font-extrabold">
        Ends on
        <DateInput
          type="date"
          min={today}
          max={max}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="rounded-ds-btn bw-hair border-border bg-surface-card px-ds-3 py-ds-2 font-body text-[16px] font-normal text-ink"
        />
      </label>
      {error ? <div className="mt-ds-1 text-[13px] font-bold text-danger">{error}</div> : null}
      <Button variant="primary" size="md" className="mt-ds-2 self-start" onClick={save} disabled={!value || saving}>
        {saving ? 'Saving…' : 'Save end date'}
      </Button>
    </Card>
  );
}
