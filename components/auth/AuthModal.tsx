'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import LoginForm from '@/components/auth/LoginForm';

/** The header's log-in pop-up. Signing up happens on /signup. */
interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  redirectTo?: string;
}

export default function AuthModal({ isOpen, onClose, redirectTo }: AuthModalProps) {
  const router = useRouter();

  useEffect(() => {
    if (!isOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[100]">
      <button
        aria-label="Close authentication modal"
        className="absolute inset-0 bg-black/60"
        onClick={onClose}
      />

      <div className="relative h-full w-full flex items-center justify-center p-4">
        <div
          className="relative w-full max-w-md rounded-2xl bg-white shadow-2xl border border-gray-200 p-5 sm:p-6"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            onClick={onClose}
            aria-label="Close"
            className="absolute top-3 right-3 text-gray-500 hover:text-gray-700 transition-colors"
          >
            <span className="text-xl leading-none">×</span>
          </button>

          <div className="mb-4 pr-8">
            <h2 className="text-2xl font-bold text-gray-900">Log In</h2>
          </div>

          <LoginForm
            redirectTo={redirectTo}
            onSuccess={onClose}
            onSwitchMode={() => {
              onClose();
              router.push(redirectTo ? `/signup?redirect=${encodeURIComponent(redirectTo)}` : '/signup');
            }}
          />
        </div>
      </div>
    </div>
  );
}
