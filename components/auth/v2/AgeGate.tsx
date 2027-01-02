'use client';

// Asked before a student account is created. Under-13s cannot sign themselves
// up (Terms, "Who can use iTutor"): a parent or guardian creates their account.
// The question does not say which answers pass, and an under-13 answer is
// remembered for the browser session so it is not simply changed.

import { useEffect, useState } from 'react';
import { AuthButton, AuthField, AuthFrame, AuthInput, AuthLead, AuthMain, AuthTitle, AuthTopBar } from './AuthKit';

export const MIN_SELF_SIGNUP_AGE = 13;
const KEY = 'itutor-age';
// Typed ages that can be sent. The floor of 3 stops the first digit of "15" or
// "24" counting as an answer while it is still being typed.
const MIN_TYPED_AGE = 3;
const MAX_TYPED_AGE = 99;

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

type AgeGateProps = {
  age: number | null;
  onAge: (age: number) => void;
  parentAccounts: boolean;
  /** Why an account is being made, for someone sent here from somewhere else. */
  lead?: string;
};

/** The question, or the under-13 answer, without the page around it: for the sign-up pop-up. */
export function AgeGateBody({ age, onAge, parentAccounts, lead }: AgeGateProps) {
  const [typed, setTyped] = useState('');
  const entered = Number(typed);
  const valid = entered >= MIN_TYPED_AGE && entered <= MAX_TYPED_AGE;
  const submit = () => {
    if (valid) onAge(entered);
  };

  if (age !== null && age < MIN_SELF_SIGNUP_AGE) {
    return (
      <>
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
      </>
    );
  }

  return (
    <>
      <AuthTitle>How old are you?</AuthTitle>
      {lead ? <AuthLead>{lead}</AuthLead> : null}
      <AuthField label="Age" htmlFor="su-age">
        <AuthInput
          id="su-age"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="off"
          maxLength={2}
          placeholder="Type your age"
          value={typed}
          onChange={(e) => setTyped(e.target.value.replace(/\D/g, ''))}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            submit();
          }}
        />
      </AuthField>
      <AuthButton tone="ink" disabled={!valid} onClick={submit}>
        Continue
      </AuthButton>
    </>
  );
}

export default function AgeGate({ backHref, ...props }: AgeGateProps & { backHref?: string }) {
  return (
    <AuthFrame>
      <AuthTopBar backHref={backHref} noBack={!backHref} />
      <AuthMain>
        <AgeGateBody {...props} />
      </AuthMain>
    </AuthFrame>
  );
}
