import AllowNotificationsScreen from '@/components/native/AllowNotificationsScreen';

export const metadata = { title: 'Notifications · iTutor' };

/** OB11. `?next=` is where to go afterwards; see components/native/NativeNotificationPrompt. */
export default function AppNotificationsPage({ searchParams }: { searchParams: { next?: string } }) {
  return <AllowNotificationsScreen next={searchParams.next ?? null} />;
}
