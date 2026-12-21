'use client';

/**
 * Invite students: pick a class, then share or copy its link.
 *
 * Opened from the "Invite students" button on Home (no students yet). Two
 * steps in one bottom sheet:
 *   1. Which class?  Every class, newest first. A draft has no public page to
 *      send, so it is listed but cannot be picked ("Publish it to share").
 *   2. Share <class>.  The class link with Share / Copy link, the same
 *      ShareLinkButton every other share surface uses.
 *
 * Shortcuts so nobody taps through a step with nothing to decide: one class
 * that can be shared goes straight to step 2; no classes at all says so and
 * offers to create one. The list is fetched here (Home only carries 4).
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, DsIcon, Tag } from '@/components/ui';
import { Sheet } from '@/components/parent/v2/Sheet';
import { ShareCard, shareBase } from './TutorClassManageV2';
import { STATE_TAG, stateTagLabel, type ClassItem } from './classState';

export function InviteStudentsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [classes, setClasses] = useState<ClassItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<ClassItem | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setFailed(false);
    fetch('/api/tutor/class-list', { cache: 'no-store' })
      .then((r) => r.json())
      .then((json) => {
        if (cancelled) return;
        if (!json?.success) throw new Error('load');
        const list = (json.data.classes as ClassItem[]) ?? [];
        setClasses(list);
        const shareable = list.filter((c) => c.state !== 'draft');
        // Nothing to choose between: go straight to the link.
        if (list.length === 1 && shareable.length === 1) setPicked(shareable[0]);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const close = () => {
    onClose();
    // Reset after the sheet has slid away, so it never flashes the old step.
    window.setTimeout(() => setPicked(null), 300);
  };

  const shareable = (classes ?? []).filter((c) => c.state !== 'draft');
  const canGoBack = Boolean(picked) && (classes?.length ?? 0) > 1;

  return (
    <Sheet open={open} onClose={close} title={picked ? `Share ${picked.name}` : 'Invite students'}>
      {picked ? (
        <div className="flex flex-col gap-ds-3">
          <p className="m-0 text-[14px] leading-5 text-ink-muted">
            Send families the class link. Nobody is enrolled or charged until they join and pay themselves.
          </p>
          <ShareCard url={`${shareBase()}/student/explore/${picked.id}`} bare />
          {canGoBack ? (
            <Button variant="outline" size="md" block="always" onClick={() => setPicked(null)}>
              Choose a different class
            </Button>
          ) : null}
        </div>
      ) : failed ? (
        <p className="m-0 text-[14px] leading-5 text-ink-muted">We couldn’t load your classes. Close this and try again.</p>
      ) : classes === null ? (
        <p className="m-0 text-[14px] leading-5 text-ink-muted" role="status">Loading your classes…</p>
      ) : classes.length === 0 ? (
        <div className="flex flex-col gap-ds-3">
          <p className="m-0 text-[14px] leading-5 text-ink-muted">You need a class before you can invite anyone. Create one, then come back to share it.</p>
          <Button variant="primary" size="lg" block="always" onClick={() => router.push('/tutor/classes/new')}>
            Create a class
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-ds-3">
          <p className="m-0 text-[14px] leading-5 text-ink-muted">Which class are you inviting students to?</p>
          <ul className="m-0 flex list-none flex-col gap-ds-2 p-0">
            {classes.map((c) => {
              const draft = c.state === 'draft';
              const tag = stateTagLabel(c);
              return (
                <li key={c.id}>
                  <button
                    type="button"
                    disabled={draft}
                    onClick={() => setPicked(c)}
                    className="ds-press flex min-h-[64px] w-full cursor-pointer items-center gap-ds-3 rounded-ds-card bw-hair border-border bg-surface-card px-ds-card py-ds-3 text-left disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-[2px]">
                      <span className="truncate font-display text-[16px] font-extrabold leading-tight text-ink">{c.name}</span>
                      <span className="truncate text-[13px] leading-[18px] text-ink-muted">
                        {draft ? 'Draft. Publish it to share.' : c.schedule?.split(/\r?\n/)[0] ?? 'No schedule set'}
                      </span>
                    </span>
                    {!draft ? <Tag tone={tag.tone}>{STATE_TAG[c.state].short}</Tag> : null}
                    {!draft ? <DsIcon name="chevron" size={18} className="shrink-0 text-ink-muted" /> : null}
                  </button>
                </li>
              );
            })}
          </ul>
          {shareable.length === 0 ? (
            <Button variant="primary" size="lg" block="always" onClick={() => router.push(`/tutor/classes/${classes[0].id}`)}>
              Open your draft to publish it
            </Button>
          ) : null}
        </div>
      )}
    </Sheet>
  );
}
