'use client';

/**
 * The first screen of every sign-up: how do you want to make the account?
 *
 * A headline for the account type, then email, Google and Apple as three equal
 * buttons. The email form sits behind the first. SignupMethods is the full
 * page; SignupMethodsBody is the same content for the older card and pop-up
 * (components/auth/SignupCard), so no sign-up starts differently.
 */

import Link from 'next/link';
import { At } from '@phosphor-icons/react';
import { rememberSignupRole } from '@/lib/auth/signupRoleHint';
import {
  AppleOutlineButton,
  AuthButton,
  AuthFrame,
  AuthLead,
  AuthMain,
  AuthTitle,
  AuthTopBar,
  GoogleButton,
  LegalLine,
  type AuthRole,
} from './AuthKit';

const COPY: Record<AuthRole | 'any', { title: string; lead: string }> = {
  student: { title: 'Sign up to join a class', lead: 'Live classes and 1:1 lessons for SEA, CSEC and CAPE.' },
  parent: { title: 'Sign up to find your child’s teacher', lead: 'Live classes and 1:1 lessons for SEA, CSEC and CAPE.' },
  tutor: { title: 'Sign up to start teaching', lead: 'Teach classes and 1:1 lessons, and get paid in TTD.' },
  any: { title: 'Create your account', lead: 'Live classes and 1:1 lessons for SEA, CSEC and CAPE.' },
};

type BodyProps = {
  /** Null only on the old sign-up page, which asks for the type after email. */
  role: AuthRole | null;
  /** Where Google and Apple should bring the person back to. */
  redirect: string | null;
  /** Replaces the headline for this account type. */
  title?: string;
  /** Replaces the line under it. */
  lead?: string;
  /** The email form's address, or a handler where it is not its own URL. */
  emailHref?: string;
  onEmail?: () => void;
};

export function SignupMethodsBody({ role, redirect, title, lead, emailHref, onEmail }: BodyProps) {
  const copy = COPY[role ?? 'any'];
  return (
    <>
      <AuthTitle size={34}>{title ?? copy.title}</AuthTitle>
      <AuthLead>{lead ?? copy.lead}</AuthLead>

      <div className="mt-5 flex flex-col gap-3">
        <AuthButton tone="outline" href={emailHref} onClick={onEmail}>
          <At size={22} weight="bold" aria-hidden />
          Sign up with email
        </AuthButton>
        <div
          className="flex flex-col gap-3"
          onClickCapture={() => {
            if (role) rememberSignupRole(role);
          }}
        >
          <GoogleButton redirect={redirect} label="Sign up with Google" withApple={false} />
          <AppleOutlineButton redirect={redirect} label="Sign up with Apple" />
        </div>
      </div>

      <LegalLine role={role ?? 'student'} />
    </>
  );
}

export default function SignupMethods({
  role,
  redirect,
  title,
  lead,
  emailHref,
  backHref,
  loginHref,
}: {
  role: AuthRole;
  redirect: string | null;
  title?: string;
  lead?: string;
  emailHref: string;
  backHref: string;
  loginHref: string;
}) {
  return (
    <AuthFrame>
      <AuthTopBar backHref={backHref} />
      <AuthMain>
        <SignupMethodsBody role={role} redirect={redirect} title={title} lead={lead} emailHref={emailHref} />
        <div className="flex-1" />
        <p className="text-center text-[16px] text-ink">
          Have an account?{' '}
          <Link href={loginHref} className="font-extrabold underline underline-offset-2">
            Log in
          </Link>
        </p>
      </AuthMain>
    </AuthFrame>
  );
}
