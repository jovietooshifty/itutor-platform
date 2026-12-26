import { PublicDocShell, DocTitle } from '@/components/ui/PublicDocShell';

export const metadata = { title: 'Delete your account — iTutor' };

const linkClass = 'font-bold text-ink underline underline-offset-4';

const SECTIONS = [
  {
    title: 'Delete it yourself',
    body: 'Sign in to the iTutor app or myitutor.com, open your account settings, choose to delete your account, and confirm.',
  },
  {
    title: 'Or ask us to delete it',
    body: (
      <>
        If you cannot sign in or cannot find the option, email{' '}
        <a href="mailto:support@myitutor.com" className={linkClass}>support@myitutor.com</a>{' '}
        from the email address on your account and ask us to delete it.
      </>
    ),
  },
  {
    title: 'What is deleted',
    body: 'We delete your account and the personal data linked to it within 30 days.',
  },
  {
    title: 'What we keep',
    body: 'We may keep limited records where the law requires it.',
  },
];

// Public page linked from Google Play Console. Information only: it deletes nothing.
export default function DeleteAccountPage() {
  return (
    <PublicDocShell>
      <DocTitle title="Delete your iTutor account">
        <p className="m-0">How to delete your account and data.</p>
      </DocTitle>

      <div className="flex flex-col gap-ds-3">
        {SECTIONS.map((s) => (
          <section key={s.title} className="rounded-ds-card bw-hair border-border bg-surface-card p-ds-4">
            <h2 className="m-0 font-display text-[19px] font-extrabold leading-[24px] text-ink">{s.title}</h2>
            <p className="m-0 mt-ds-2 text-[15px] leading-[23px] text-ink-muted">{s.body}</p>
          </section>
        ))}
      </div>
    </PublicDocShell>
  );
}
