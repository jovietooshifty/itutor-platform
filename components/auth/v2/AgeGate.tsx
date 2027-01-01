'use client';

// Asked before a student account is created. Under-13s cannot sign themselves
// up (Terms, "Who can use iTutor"): a parent or guardian creates their account.
// The question does not say which answers pass, and an under-13 answer is
// remembered for the browser session so it is not simply changed.

import { useEffect, useState } from 'react';
import { AuthButton, AuthField, AuthFrame, AuthLead, AuthMain, AuthSelect, AuthTitle, AuthTopBar } from './AuthKit';

export const MIN_SELF_SIGNUP_AGE = 13;
const KEY = 'itutor-age';

function read(): number | null {
  try {
    const v = Number(sessionStorage.getItem(KEY));
    return v > 0 ? v : null;
  } catch {
    return null;
  }
}

export function useStudentAge() {
  const [age, setAge] = useState<number | null>(null);
  useEffect(() => setAge(read()), []);
  const save = (v: number) => {
    try {
      sessionStorage.setItem(KEY, String(v));
    } catch {
      /* private mode: the answer lasts for this screen only */
    }
    setAge(v);
  };
  return { age, oldEnough: age !== null && age >= MIN_SELF_SIGNUP_AGE, save };
}

export default function AgeGate({
  age,
  onAge,
  parentAccounts,
  backHref,
}: {
  age: number | null;
  onAge: (age: number) => void;
  parentAccounts: boolean;
  backHref?: string;
}) {
  const [pick, setPick] = useState('');

  if (age !== null && age < MIN_SELF_SIGNUP_AGE) {
    return (
      <AuthFrame>
        <AuthTopBar backHref={backHref} noBack={!backHref} />
        <AuthMain>
          <AuthTitle>Ask a parent or guardian</AuthTitle>
          <AuthLead>
            A parent or guardian needs to create your account for you. Show them this screen.
          </AuthLead>
          {parentAccounts ? (
            <a href="/signup?role=parent" className="font-extrabold underline">
              I am the parent or guardian
            </a>
          ) : (
            <a href="mailto:support@myitutor.com" className="font-extrabold underline">
              Email support@myitutor.com
            </a>
          )}
        </AuthMain>
      </AuthFrame>
    );
  }

  return (
    <AuthFrame>
      <AuthTopBar backHref={backHref} noBack={!backHref} />
      <AuthMain>
        <AuthTitle>How old are you?</AuthTitle>
        <AuthField label="Age" htmlFor="su-age">
          <AuthSelect id="su-age" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">Choose your age</option>
            {Array.from({ length: 93 }, (_, i) => i + 7).map((n) => (
              <option key={n} value={n}>
                {n === 99 ? '99 or older' : n}
              </option>
            ))}
          </AuthSelect>
        </AuthField>
        <AuthButton tone="ink" disabled={!pick} onClick={() => onAge(Number(pick))}>
          Continue
        </AuthButton>
      </AuthMain>
    </AuthFrame>
  );
}
