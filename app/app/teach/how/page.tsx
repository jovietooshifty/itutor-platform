import { TeachHow } from '@/components/native/TeachFlow';

export const metadata = { title: 'How you teach · iTutor' };

export default function Page({ searchParams }: { searchParams: { redirect?: string } }) {
  return <TeachHow redirect={searchParams.redirect ?? null} />;
}
