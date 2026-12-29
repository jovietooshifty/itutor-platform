import { TeachWelcome } from '@/components/native/TeachFlow';

export const metadata = { title: 'Teach on iTutor · iTutor' };

export default function Page({ searchParams }: { searchParams: { redirect?: string } }) {
  return <TeachWelcome redirect={searchParams.redirect ?? null} />;
}
