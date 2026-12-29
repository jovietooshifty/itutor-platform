import AddChildScreen from '@/components/native/AddChildScreen';

export const metadata = { title: 'Add your child · iTutor' };

/** PO07. `?next=` is where the parent was headed before this step. */
export default function AppAddChildPage({ searchParams }: { searchParams: { next?: string } }) {
  return <AddChildScreen next={searchParams.next ?? null} />;
}
