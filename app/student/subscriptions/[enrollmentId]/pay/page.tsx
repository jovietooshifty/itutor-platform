'use client';

import { useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';

export default function PayPage() {
  const { enrollmentId } = useParams<{ enrollmentId: string }>();
  const router = useRouter();

  useEffect(() => {
    if (!enrollmentId) return;
    // The renew API route decides where this link leads.
    window.location.href = `/api/subscriptions/${enrollmentId}/renew`;
  }, [enrollmentId]);

  return (
    <div className="flex flex-col items-center justify-center min-h-[60vh] gap-3">
    </div>
  );
}
