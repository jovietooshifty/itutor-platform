import { TeachSubjects } from '@/components/native/TeachFlow';

export const metadata = { title: 'What do you teach · iTutor' };

export default function Page({ searchParams }: { searchParams: { redirect?: string } }) {
  return <TeachSubjects redirect={searchParams.redirect ?? null} />;
}
