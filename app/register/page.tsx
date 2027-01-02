'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export default function LegacyRegisterRedirect() {
  const router = useRouter();

  useEffect(() => {
    router.replace('/signup');
  }, [router]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-blue-50 to-indigo-100">
      <div className="text-center">
        <p className="text-gray-600">Redirecting to sign up...</p>
      </div>
    </div>
  );
}

