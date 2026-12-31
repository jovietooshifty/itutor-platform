import { PublicDocShell, DocTitle } from '@/components/ui/PublicDocShell';
import MarketingShell from '@/components/landing/MarketingShell';
import { isNewUiEnabled } from '@/lib/featureFlags/newUi';

export const metadata = { title: 'Terms of Service — iTutor' };

const SECTIONS = [
  {
    title: 'Acceptance of Terms',
    body: 'By creating an account or using iTutor in any way, you agree to be bound by these Terms of Service and our Privacy Policy. If you do not agree, you may not use the platform. iTutor is operated by Nimbyl LLC ("iTutor", "we").',
  },
  {
    title: 'Who Can Use iTutor',
    body: 'You may create your own account if you are 13 or older. If you are under 18, you need the permission of a parent or guardian. Children under 13 may use iTutor only through an account that a parent or guardian creates and supervises, and may not sign themselves up. Tutors must be at least 18 years old. Tutor verification is optional for online classes and required to teach in person.',
  },
  {
    title: 'Accounts & Registration',
    body: 'You are responsible for maintaining the confidentiality of your account credentials and for all activity that occurs under your account. A parent or guardian is responsible for the accounts they create for their children. You must provide accurate, current, and complete information during registration and keep your profile up to date. iTutor reserves the right to suspend or terminate accounts that contain false information or that violate these Terms.',
  },
  {
    title: 'Tutor Verification & Standards',
    body: 'Tutors can choose to verify their identity and qualifications, and verified tutors carry a badge. Verification is required to teach in-person classes. A tutor without the badge has not been verified by iTutor. All tutors are expected to maintain punctuality, preparation, and professional conduct in every session. iTutor may remove or suspend tutors who receive repeated poor reviews, fail to complete sessions, or breach these Terms.',
  },
  {
    title: 'Booking & Cancellation',
    body: 'Bookings are confirmed once payment is processed. Students may cancel up to 24 hours before a session for a full refund. Cancellations made within 24 hours of a session may be subject to a cancellation fee as described in the relevant tutor\'s profile. Tutors who cancel sessions repeatedly without notice may have their accounts suspended.',
  },
  {
    title: 'Payments & Refunds',
    body: 'All payments are processed securely through our payment provider. Prices are displayed in Trinidad and Tobago dollars (TTD). iTutor charges a platform fee on each transaction. Refunds are issued at our discretion following investigation of disputes. Payouts to tutors are made within 3–5 business days following session completion.',
  },
  {
    title: 'Prohibited Conduct',
    body: 'You may not use iTutor for any unlawful purpose, to harass or harm other users, to distribute spam or malware, to attempt to bypass our verification systems, or to share another user\'s personal information without their consent. Academic dishonesty — including using iTutor to complete assessments on behalf of a student — is strictly prohibited and will result in immediate account termination.',
  },
  {
    title: 'Objectionable Content and Abusive Behaviour',
    body: 'iTutor has no tolerance for objectionable content or abusive users. You may not post, send or upload anything that is abusive, bullying, threatening, hateful, sexually explicit, violent, or that exploits or endangers a child. We filter some language automatically. Any conduct that puts a child at risk leads to permanent removal and may be reported to the authorities.',
  },
  {
    title: 'Reporting and Blocking',
    body: 'You can report a message, a class post or a reply using the Report option beside it, and you can block the person who sent it. You can also email support@myitutor.com. We review reports within 24 hours, remove content that breaks these Terms and suspend or remove the account responsible.',
  },
  {
    title: 'Your Content',
    body: 'You keep ownership of what you post, send or upload. You give iTutor permission to store and show it so that the platform can work, for example showing your class materials to your students. You are responsible for having the right to share it, including any student work.',
  },
  {
    title: 'AI Marking Tool',
    body: 'Where the AI marking tool is available, it sends the papers you choose to Google Gemini, only after you give permission. You must have the right to share those papers. AI marks can be wrong, and you must check them before relying on them.',
  },
  {
    title: 'Deleting Your Account',
    body: 'You can delete your account at any time from your account settings. If a paid class or lesson is still running, or money is still owed to or from your account, you will be asked to settle that first. We keep the payment records that the law and our accounts require.',
  },
  {
    title: 'Intellectual Property',
    body: 'The iTutor platform — including the logo, design, software, and original text — is the property of Nimbyl LLC and is protected by copyright law. Tutors retain ownership of their own session materials but grant iTutor a licence to display and deliver them within the platform.',
  },
  {
    title: 'Limitation of Liability',
    body: 'iTutor provides the platform as a marketplace connecting students and tutors. We are not liable for the quality, safety, or legality of sessions delivered by tutors. To the maximum extent permitted by law, Nimbyl LLC shall not be liable for any indirect, incidental, or consequential damages arising from your use of the platform.',
  },
  {
    title: 'Changes to These Terms',
    body: 'We may update these Terms from time to time. We will notify you of material changes via email or an in-app notification at least 14 days before they take effect. Continued use of iTutor after changes take effect constitutes your acceptance of the new Terms.',
  },
];

export default function TermsPage() {
  // Flag off: the marketing layout this page had before the new UI (same text).
  if (!isNewUiEnabled()) {
    return (
      <MarketingShell>
        <section className="mx-auto max-w-6xl px-6 py-20">
          <h1 className="text-5xl font-bold tracking-tight sm:text-6xl">Terms of Service</h1>
          <p className="mt-4 text-[#555555]">Operated by Nimbyl LLC</p>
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
            <p className="font-semibold text-black mb-2">Questions about these Terms?</p>
            <p>Email us at <a href="mailto:legal@myitutor.com" className="text-[#199356] hover:underline">legal@myitutor.com</a></p>
          </div>
        </section>
      </MarketingShell>
    );
  }

  return (
    <PublicDocShell>
      <DocTitle title="Terms of Service">
        <p className="m-0">Operated by Nimbyl LLC</p>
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
        <p className="m-0 font-extrabold text-ink">Questions about these Terms?</p>
        <p className="m-0 mt-ds-1">
          Email us at <a href="mailto:legal@myitutor.com" className="font-bold text-ink underline underline-offset-4">legal@myitutor.com</a>
        </p>
      </div>
    </PublicDocShell>
  );
}
