import { PublicDocShell, DocTitle } from '@/components/ui/PublicDocShell';

export const metadata = { title: 'Terms of Service — iTutor' };

const SECTIONS = [
  {
    title: 'Acceptance of Terms',
    body: 'By creating an account or using iTutor in any way, you agree to be bound by these Terms of Service and our Privacy Policy. If you do not agree, you may not use the platform. iTutor is operated by Astronova Technologies Ltd., a company incorporated in Trinidad and Tobago.',
  },
  {
    title: 'Eligibility',
    body: 'You must be at least 13 years old to use iTutor. Students under 18 require parental or guardian consent. By registering, you confirm that you meet these requirements. Tutors must be at least 18 years old and pass our verification process before going live on the platform.',
  },
  {
    title: 'Accounts & Registration',
    body: 'You are responsible for maintaining the confidentiality of your account credentials and for all activity that occurs under your account. You must provide accurate, current, and complete information during registration and keep your profile up to date. iTutor reserves the right to suspend or terminate accounts that contain false information or that violate these Terms.',
  },
  {
    title: 'Tutor Verification & Standards',
    body: 'All tutors on iTutor must complete our verification process, including a subject-specific assessment and identity check. Once verified, tutors are expected to maintain punctuality, preparation, and professional conduct in every session. iTutor may remove or suspend tutors who receive repeated poor reviews, fail to complete sessions, or breach these Terms.',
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
    title: 'Intellectual Property',
    body: 'All content on the iTutor platform — including the logo, design, software, and original text — is the property of Astronova Technologies Ltd. and is protected by copyright law. Tutors retain ownership of their own session materials but grant iTutor a licence to display and deliver them within the platform.',
  },
  {
    title: 'Limitation of Liability',
    body: 'iTutor provides the platform as a marketplace connecting students and tutors. We are not liable for the quality, safety, or legality of sessions delivered by tutors. To the maximum extent permitted by law, Astronova Technologies Ltd. shall not be liable for any indirect, incidental, or consequential damages arising from your use of the platform.',
  },
  {
    title: 'Changes to These Terms',
    body: 'We may update these Terms from time to time. We will notify you of material changes via email or an in-app notification at least 14 days before they take effect. Continued use of iTutor after changes take effect constitutes your acceptance of the new Terms.',
  },
];

export default function TermsPage() {
  return (
    <PublicDocShell>
      <DocTitle title="Terms of Service">
        <p className="m-0">Operated by Astronova Technologies Ltd.</p>
        <p className="m-0 text-[13px]">Last updated: June 2026</p>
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
