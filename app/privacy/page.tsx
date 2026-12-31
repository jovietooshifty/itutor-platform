import { PublicDocShell, DocTitle } from '@/components/ui/PublicDocShell';
import MarketingShell from '@/components/landing/MarketingShell';
import { isNewUiEnabled } from '@/lib/featureFlags/newUi';

export const metadata = { title: 'Privacy Policy — iTutor' };

const SECTIONS = [
  {
    title: 'Who We Are',
    body: 'iTutor is operated by Nimbyl LLC. We are the data controller for personal information collected through the iTutor website and mobile apps. Contact us at privacy@myitutor.com.',
  },
  {
    title: 'Information We Collect',
    body: 'What you give us: your name, email address, phone number, date of birth or age, country, school and year, profile photo and details, the messages, posts, files and assignments you share, and reviews. What is created as you use iTutor: bookings, attendance, payment and payout records, how you reached us, and device, log and notification data. If you sign in with Google or Apple, we receive your name and email address (Apple lets you hide your email). Tutors who apply for verification also provide qualifications and verification documents.',
  },
  {
    title: 'Identity Checks for Tutors',
    body: 'If a tutor chooses to verify, the identity check is run by Didit, which handles your ID document and selfie, including a face match. We do not see or store those images or your ID number. We keep a reference to the check, whether it passed, and your first and last name as they appear on the ID.',
  },
  {
    title: 'How We Use Your Information',
    body: 'We use it to run your account, process bookings, payments and payouts, send confirmations, reminders and notifications, support you, keep users safe (including reviewing reports and filtering language), understand how the platform is used, prevent fraud and meet legal duties. We send marketing only if you have agreed, and you can stop it at any time. We do not sell your personal data, and we do not use third-party advertising or track you across other companies\' apps and websites.',
  },
  {
    title: 'Service Providers We Share With',
    body: 'We share only what each needs: Supabase (database, sign-in and file storage), Vercel (hosting), Stripe (payments), Didit (identity checks), Resend and Customer.io (email), Google Firebase (notifications), Google and Apple (sign-in), Google Meet and Zoom (video lessons), and Google Gemini (AI marking, only with permission). We require providers to protect your data to at least the standard in this policy. We may also disclose information where the law requires it.',
  },
  {
    title: 'AI Marking',
    body: 'If a tutor uses the AI marking tool, the marking scheme, the student\'s answer papers and any name on them are sent to Google Gemini to produce marks. This happens only after the tutor gives permission. Parents and students who do not want their work marked this way can tell the tutor or email privacy@myitutor.com.',
  },
  {
    title: 'What Others Can See',
    body: 'Tutor profiles — including name, subjects, biography and ratings — are public. Student profiles are private and shared only with tutors you have booked or classes you have joined. What you post in a class is seen by that class, its tutor, and parents of students in it. We may review messages and posts that are reported.',
  },
  {
    title: 'Children\'s Privacy',
    body: 'Children under 13 use iTutor only through an account created by their parent or guardian, who consents to our collecting the information needed to provide lessons and can see, correct or delete it. Users aged 13 to 17 need a parent or guardian\'s permission. If you believe we hold a child\'s data without that consent, email privacy@myitutor.com and we will delete it.',
  },
  {
    title: 'Data Retention and Deletion',
    body: 'We keep your data while your account is open. You can delete your account from settings in the app or on the website, or follow the steps at myitutor.com/delete-account. We remove your personal data within 30 days. Payment, payout and credit records are kept for 7 years, and safety reports are kept as long as needed to protect users.',
  },
  {
    title: 'Cookies',
    body: 'We use cookies and similar storage to keep you signed in and to understand how people reach and use iTutor. We do not use third-party advertising cookies.',
  },
  {
    title: 'Your Rights',
    body: 'You can see and correct your details in your account, delete your account, stop marketing and turn off notifications. To get a copy of your data, to withdraw a permission, or for anything you cannot do yourself, email privacy@myitutor.com and we will respond within 30 days.',
  },
  {
    title: 'Changes to This Policy',
    body: 'We may update this Privacy Policy from time to time. We will notify you of material changes via email at least 14 days before they take effect. The date at the top of this page always reflects the most recent update.',
  },
];

export default function PrivacyPage() {
  // Flag off: the marketing layout this page had before the new UI (same text).
  if (!isNewUiEnabled()) {
    return (
      <MarketingShell>
        <section className="mx-auto max-w-6xl px-6 py-20">
          <h1 className="text-5xl font-bold tracking-tight sm:text-6xl">Privacy Policy</h1>
          <p className="mt-4 text-[#555555]">Data controller: Nimbyl LLC</p>
          <p className="mt-1 text-sm text-black/50">Last updated: December 2026</p>
        </section>

        <section className="mx-auto max-w-3xl px-6 pb-32">
          <div className="space-y-12">
            {SECTIONS.map((s, i) => (
              <div key={i}>
                <p className="text-xs uppercase tracking-wider text-black/40">Section {i + 1}</p>
                <h3 className="mt-2 text-2xl font-bold text-black">{s.title}</h3>
                <p className="mt-4 leading-relaxed text-[#555555]">{s.body}</p>
              </div>
            ))}
          </div>
          <div className="mt-16 rounded-2xl bg-[#F5F5F5] p-6 text-sm text-[#555555]">
            <p className="font-semibold text-black mb-2">Privacy enquiries</p>
            <p>Email <a href="mailto:privacy@myitutor.com" className="text-[#199356] hover:underline">privacy@myitutor.com</a> — we respond within 30 days.</p>
          </div>
        </section>
      </MarketingShell>
    );
  }

  return (
    <PublicDocShell>
      <DocTitle title="Privacy Policy">
        <p className="m-0">Data controller: Nimbyl LLC</p>
        <p className="m-0 text-[13px]">Last updated: December 2026</p>
      </DocTitle>

      <div className="flex flex-col gap-ds-3">
        {SECTIONS.map((s, i) => (
          <section key={i} className="rounded-ds-card bw-hair border-border bg-surface-card p-ds-4">
            <p className="m-0 text-[12px] font-extrabold uppercase tracking-[0.08em] text-ink-muted">Section {i + 1}</p>
            <h2 className="m-0 mt-ds-1 font-display text-[19px] font-extrabold leading-[24px] text-ink">{s.title}</h2>
            <p className="m-0 mt-ds-2 text-[15px] leading-[23px] text-ink-muted">{s.body}</p>
          </section>
        ))}
      </div>

      <div className="mt-ds-5 rounded-ds-card bg-surface-sunken p-ds-4 text-[15px] leading-[22px] text-ink-muted">
        <p className="m-0 font-extrabold text-ink">Privacy enquiries</p>
        <p className="m-0 mt-ds-1">
          Email <a href="mailto:privacy@myitutor.com" className="font-bold text-ink underline underline-offset-4">privacy@myitutor.com</a>. We respond within 30 days.
        </p>
      </div>
    </PublicDocShell>
  );
}
