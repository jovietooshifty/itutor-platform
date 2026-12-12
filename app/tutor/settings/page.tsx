'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { User, Bell, Lock, Wallet, GraduationCap, ChevronRight, Camera, Video, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useProfile } from '@/lib/hooks/useProfile';
import { useUnsavedGuard } from '@/lib/hooks/useUnsavedGuard';
import { UnsavedBar } from '@/components/UnsavedBar';
import { supabase } from '@/lib/supabase/client';
import CountrySelect from '@/components/CountrySelect';
import TutorShell from '@/components/tutor/TutorShell';
import { isNewUiEnabled } from '@/lib/featureFlags/newUi';
import TutorSettingsV2 from '@/components/tutor/v2/TutorSettingsV2';
import PayoutCurrencyCard from '@/components/tutor/PayoutCurrencyCard';

type Section = 'profile' | 'teaching' | 'notifications' | 'security' | 'payouts';

const SECTIONS: { id: Section; label: string; icon: typeof User }[] = [
  { id: 'profile', label: 'Account', icon: User },
  { id: 'teaching', label: 'Teaching', icon: GraduationCap },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'security', label: 'Security', icon: Lock },
  { id: 'payouts', label: 'Payouts', icon: Wallet },
];

export default function TutorSettingsPage() {
  if (isNewUiEnabled()) return <TutorSettingsV2 legacy={<LegacySettingsPage />} />;
  return <LegacySettingsPage />;
}

function LegacySettingsPage() {
  return (
    <TutorShell>
      <SettingsContent />
    </TutorShell>
  );
}

function SettingsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialSection = (searchParams.get('section') as Section | null) ?? 'profile';
  const { profile, loading: profileLoading } = useProfile();
  const [uploading, setUploading] = useState(false);

  const [section, setSection] = useState<Section>(initialSection);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [school, setSchool] = useState('');
  const [country, setCountry] = useState('');
  const [bio, setBio] = useState('');
  const [allowSameDay, setAllowSameDay] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [emailChangePassword, setEmailChangePassword] = useState('');
  const [showEmailPasswordPrompt, setShowEmailPasswordPrompt] = useState(false);
  const [pendingEmail, setPendingEmail] = useState('');

  const [deleteConfirmInput, setDeleteConfirmInput] = useState('');
  const [deleting, setDeleting] = useState(false);

  const [saved, setSaved] = useState({ username: '', displayName: '', email: '', school: '', country: '', bio: '' });
  const dirty = section === 'profile'
    ? (username !== saved.username || displayName !== saved.displayName || email !== saved.email || school !== saved.school || country !== saved.country)
    : section === 'teaching'
    ? bio !== saved.bio
    : false;
  useUnsavedGuard(dirty);

  const [saving, setSaving] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [sendingResetEmail, setSendingResetEmail] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (profileLoading) return;
    if (!profile || profile.role !== 'tutor') { router.push('/login'); return; }
    const u = profile.username || '';
    const dn = profile.display_name || profile.full_name || '';
    const em = profile.email || '';
    const sc = profile.school || '';
    const co = profile.country || '';
    const bi = profile.bio || '';
    setUsername(u); setDisplayName(dn); setEmail(em); setSchool(sc); setCountry(co); setBio(bi);
    setSaved({ username: u, displayName: dn, email: em, school: sc, country: co, bio: bi });
    if (profile.email === 'jovangoodluck@myitutor.com') {
      setAllowSameDay(profile.allow_same_day_bookings || false);
    }
  }, [profile, profileLoading, router]);

  const initials = (profile?.display_name || profile?.full_name || profile?.email || 'T').split(' ').map((s) => s[0]).join('').slice(0, 2).toUpperCase();

  const handleSaveProfile = async (opts: { auto?: boolean } = {}) => {
    setError('');
    if (!opts.auto) setMessage('');
    if (email !== profile?.email) { setPendingEmail(email); setShowEmailPasswordPrompt(true); return; }
    setSaving(true);
    try {
      if (!username.trim()) throw new Error('Username is required');
      if (!/^[a-zA-Z0-9_-]+$/.test(username)) throw new Error('Username can only contain letters, numbers, underscores, and hyphens');
      const updates: Record<string, unknown> = {
        username: username.trim(),
        display_name: displayName.trim() || null,
        email,
        school: school || null,
        country,
      };
      if (profile?.email === 'jovangoodluck@myitutor.com') updates.allow_same_day_bookings = allowSameDay;
      const { error: updateError } = await supabase.from('profiles').update(updates).eq('id', profile!.id);
      if (updateError) throw new Error(updateError.code === '23505' ? 'This username is already taken' : updateError.message);
      setSaved((s) => ({ ...s, username: username.trim(), displayName: displayName.trim(), email, school, country }));
      if (opts.auto) {
        setSavedFlash(true);
        setTimeout(() => setSavedFlash(false), 1500);
      } else {
        setMessage('Profile updated successfully!');
        setTimeout(() => window.location.reload(), 800);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveTeaching = async (opts: { auto?: boolean } = {}) => {
    setError('');
    if (!opts.auto) setMessage('');
    setSaving(true);
    try {
      const { error: updErr } = await supabase.from('profiles').update({ bio: bio.trim() || null }).eq('id', profile!.id);
      if (updErr) throw new Error(updErr.message);
      setSaved((s) => ({ ...s, bio: bio.trim() }));
      if (opts.auto) {
        setSavedFlash(true);
        setTimeout(() => setSavedFlash(false), 1500);
      } else {
        setMessage('Teaching info updated!');
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  // Auto-save the Profile section (username/display name/school/country/
  // same-day toggle) shortly after the user stops typing. Email is excluded —
  // changing it requires an explicit password-confirmation step, which
  // shouldn't pop up automatically mid-edit.
  useEffect(() => {
    if (section !== 'profile' || !profile) return;
    if (email !== saved.email) return;
    const profileDirty =
      username !== saved.username || displayName !== saved.displayName ||
      school !== saved.school || country !== saved.country;
    if (!profileDirty || saving) return;
    const t = setTimeout(() => { handleSaveProfile({ auto: true }); }, 1200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [username, displayName, school, country, allowSameDay, section]);

  // Auto-save the Teaching section's bio shortly after the user stops typing.
  useEffect(() => {
    if (section !== 'teaching' || !profile) return;
    if (bio === saved.bio || saving) return;
    const t = setTimeout(() => { handleSaveTeaching({ auto: true }); }, 1200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bio, section]);

  const handleConfirmEmailChange = async () => {
    setError(''); setMessage('');
    if (!emailChangePassword) { setError('Password is required'); return; }
    setSaving(true);
    try {
      const { error: signInError } = await supabase.auth.signInWithPassword({ email: profile?.email || '', password: emailChangePassword });
      if (signInError) throw new Error('Incorrect password');
      const { error: authError } = await supabase.auth.updateUser({ email: pendingEmail });
      if (authError) throw new Error(authError.message);
      const { error: updErr } = await supabase.from('profiles').update({
        username: username.trim(), display_name: displayName.trim() || null, email: pendingEmail, school: school || null, country,
      }).eq('id', profile!.id);
      if (updErr) throw new Error(updErr.message);
      setShowEmailPasswordPrompt(false);
      setEmailChangePassword('');
      setMessage('Profile and email updated! Check your new email for verification.');
      setTimeout(() => window.location.reload(), 1500);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleChangePassword = async () => {
    setError(''); setMessage('');
    if (!currentPassword) { setError('Current password is required'); return; }
    if (newPassword.length < 8) { setError('New password must be at least 8 characters'); return; }
    if (newPassword !== confirmPassword) { setError('Passwords do not match'); return; }
    setChangingPassword(true);
    try {
      const { error: signInErr } = await supabase.auth.signInWithPassword({ email, password: currentPassword });
      if (signInErr) throw new Error('Current password is incorrect');
      const { error: passErr } = await supabase.auth.updateUser({ password: newPassword });
      if (passErr) throw new Error(passErr.message);
      setMessage('Password changed successfully!');
      setCurrentPassword(''); setNewPassword(''); setConfirmPassword('');
      setTimeout(() => setMessage(''), 3000);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setChangingPassword(false);
    }
  };

  const handleSendResetEmail = async () => {
    setError(''); setMessage(''); setSendingResetEmail(true);
    try {
      const { error: rErr } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/reset-password` });
      if (rErr) throw new Error(rErr.message);
      setMessage('Password reset email sent! Check your inbox.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSendingResetEmail(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (!profile || deleteConfirmInput !== (profile.username || '')) return;
    setDeleting(true); setError('');
    try {
      const res = await fetch('/api/delete-account', { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) { setError(data.error || 'Failed to delete account'); return; }
      localStorage.clear(); sessionStorage.clear();
      window.location.href = '/login';
    } catch {
      setError('An unexpected error occurred');
    } finally {
      setDeleting(false);
    }
  };

  const handleAvatar = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !profile) return;
    setError(''); setMessage(''); setUploading(true);
    try {
      const path = `${profile.id}/avatar.jpg`;
      // Remove old avatar first to avoid CDN serving stale cached version
      await supabase.storage.from('avatars').remove([path]);
      const { error: upErr } = await supabase.storage.from('avatars').upload(path, file, {
        contentType: file.type || 'image/jpeg',
        upsert: true,
      });
      if (upErr) throw new Error(upErr.message);
      const { data } = supabase.storage.from('avatars').getPublicUrl(path);
      // Add cache-busting timestamp so browsers don't serve the old cached image
      const url = `${data.publicUrl}?t=${Date.now()}`;
      const { error: updErr } = await supabase.from('profiles').update({ avatar_url: url }).eq('id', profile.id);
      if (updErr) throw new Error(updErr.message);
      setMessage('Profile photo updated!');
      setTimeout(() => window.location.reload(), 800);
    } catch (e2) {
      setError((e2 as Error).message);
    } finally {
      setUploading(false);
    }
  };

  if (profileLoading || !profile) {
    return <div className="min-h-[400px] flex items-center justify-center"><div className="animate-spin rounded-full h-10 w-10 border-b-2 border-brand" /></div>;
  }

  return (
    <div className="max-w-5xl mx-auto">
      <div className="mb-6">
        <h1 className="text-2xl lg:text-3xl font-bold text-ink">Settings</h1>
        <p className="text-sm text-muted-foreground mt-1">Manage your account, teaching, and payouts</p>
      </div>

      {message && <div className="mb-4 px-4 py-3 rounded-xl bg-brand-soft border border-brand/30 text-brand-deep text-sm font-medium">{message}</div>}
      {error && <div className="mb-4 px-4 py-3 rounded-xl bg-coral-soft border border-coral/30 text-coral text-sm font-medium">{error}</div>}

      <div className="grid lg:grid-cols-[220px_1fr] gap-6">
        <nav className="space-y-1">
          {SECTIONS.map((s) => {
            const Icon = s.icon;
            const active = section === s.id;
            return (
              <button key={s.id} onClick={() => {
                if (dirty && !confirm('You have unsaved changes. Discard them and switch?')) return;
                setSection(s.id);
              }}
                className={cn('w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition group',
                  active ? 'bg-background border border-border text-ink shadow-sm' : 'text-muted-foreground hover:bg-background')}>
                <Icon className="size-4" />
                <span className="flex-1 text-left">{s.label}</span>
                <ChevronRight className={cn('size-3.5 transition', active && 'text-brand-deep')} />
              </button>
            );
          })}
        </nav>

        <div className="rounded-2xl bg-background border border-border p-6 space-y-6">
          {section === 'profile' && (
            <>
              <div className="flex items-center gap-4 pb-6 border-b border-border">
                <div className="relative">
                  <div className="size-20 rounded-full bg-gradient-to-br from-brand to-brand-deep grid place-items-center text-white text-2xl font-semibold overflow-hidden">
                    {profile.avatar_url ? <img src={profile.avatar_url} alt="" className="size-20 rounded-full object-cover" /> : initials}
                  </div>
                  <label className="absolute -bottom-1 -right-1 size-7 rounded-full bg-background border border-border grid place-items-center hover:bg-muted cursor-pointer">
                    <Camera className="size-3.5" />
                    <input type="file" accept="image/*" onChange={handleAvatar} className="hidden" />
                  </label>
                </div>
                <div>
                  <div className="font-semibold text-ink">{displayName || profile.full_name || profile.email}</div>
                  <div className="text-sm text-muted-foreground">{profile.email}</div>
                  {uploading && <div className="text-xs text-brand-deep mt-1">Uploading…</div>}
                </div>
              </div>

              <Field label="Username *" value={username} onChange={(v) => setUsername(v.toLowerCase())} placeholder="your-username" />
              <Field label="Display name" value={displayName} onChange={setDisplayName} placeholder="Your display name" />
              <Field label="Email *" type="email" value={email} onChange={setEmail} />
              <Field label="School / Institution" value={school} onChange={setSchool} />
              <div>
                <label className="text-sm font-medium text-ink mb-1.5 block">Country *</label>
                <CountrySelect value={country} onChange={setCountry} />
              </div>

              {profile.email === 'jovangoodluck@myitutor.com' && (
                <ToggleRow label="Allow same-day bookings" desc="Bypass the 24-hour advance notice for testing." checked={allowSameDay} onChange={setAllowSameDay} />
              )}

              <SaveBar onSave={() => handleSaveProfile()} saving={saving} savedFlash={savedFlash} />
            </>
          )}

          {section === 'teaching' && (
            <>
              <Link href="/tutor/availability" className="block rounded-xl border border-border p-4 hover:bg-muted transition">
                <div className="font-semibold text-ink">Manage availability</div>
                <div className="text-xs text-muted-foreground mt-1">Set your weekly schedule and time-off blocks.</div>
              </Link>
              <Pause1on1Toggle tutorId={profile?.id ?? ''} />
              <Link href="/tutor/get-listed" className="block rounded-xl border border-border p-4 hover:bg-muted transition">
                <div className="font-semibold text-ink">Manage subjects & rates</div>
                <div className="text-xs text-muted-foreground mt-1">Add, remove or update the subjects you teach and their pricing.</div>
              </Link>
              <Link href="/tutor/video-setup" className="block rounded-xl border border-border p-4 hover:bg-muted transition">
                <div className="flex items-center gap-2">
                  <Video className="size-4 text-brand-deep" />
                  <div>
                    <div className="font-semibold text-ink">Video conferencing</div>
                    <div className="text-xs text-muted-foreground mt-1">Connect Zoom or Google Meet for your sessions.</div>
                  </div>
                </div>
              </Link>
              <div>
                <label className="text-sm font-medium text-ink mb-1.5 block">Bio</label>
                <textarea value={bio} onChange={(e) => setBio(e.target.value)} rows={5} maxLength={500}
                  className="w-full px-3 py-2.5 rounded-xl border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent"
                  placeholder="Tell students about your teaching style, qualifications, and experience…" />
                <div className="text-xs text-muted-foreground mt-1">{bio.length}/500 · 150 characters minimum to get listed.</div>
              </div>
              <SaveBar onSave={() => handleSaveTeaching()} saving={saving} savedFlash={savedFlash} />
            </>
          )}

          {section === 'notifications' && (
            <div className="rounded-xl border border-border p-5 text-center">
              <Bell className="size-8 mx-auto text-muted-foreground/40" />
              <p className="text-sm font-medium text-ink mt-3">Manage notification preferences</p>
              <p className="text-xs text-muted-foreground mt-1">Toggle email/push categories from the Notifications page.</p>
              <Link href="/tutor/notifications" className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-brand text-white text-sm font-semibold hover:bg-brand-deep">
                Open Notifications
              </Link>
            </div>
          )}

          {section === 'security' && (
            <>
              <Field label="Current password" type="password" value={currentPassword} onChange={setCurrentPassword} />
              <Field label="New password" type="password" value={newPassword} onChange={setNewPassword} placeholder="Min 8 characters" />
              <Field label="Confirm new password" type="password" value={confirmPassword} onChange={setConfirmPassword} />
              <div className="flex flex-wrap gap-2">
                <button onClick={handleChangePassword} disabled={changingPassword || !currentPassword || !newPassword || !confirmPassword}
                  className="px-4 py-2 rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-deep disabled:opacity-50">
                  {changingPassword ? 'Updating…' : 'Update password'}
                </button>
                <button onClick={handleSendResetEmail} disabled={sendingResetEmail}
                  className="px-4 py-2 rounded-xl border border-border bg-background text-sm font-semibold hover:bg-muted">
                  {sendingResetEmail ? 'Sending…' : 'Forgot password?'}
                </button>
              </div>
              <div className="pt-4 border-t border-border">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-medium text-ink text-sm">Two-factor authentication</div>
                    <div className="text-xs text-muted-foreground mt-0.5">Add an extra layer of security.</div>
                  </div>
                  <span className="px-3 py-1.5 rounded-full text-xs font-bold uppercase tracking-wider bg-peach text-ink">Coming soon</span>
                </div>
              </div>
              <div className="pt-4 border-t border-border">
                <div className="rounded-2xl border border-coral/30 bg-coral-soft/40 p-5 space-y-4">
                  <div className="flex items-start gap-3">
                    <Trash2 className="size-5 text-coral mt-0.5" />
                    <div>
                      <h3 className="text-base font-semibold text-coral">Delete account</h3>
                      <p className="text-sm text-muted-foreground mt-1">Permanently delete your account and all associated data. This cannot be undone.</p>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-ink mb-1.5">
                      Type your username <span className="font-bold">@{profile.username}</span> to confirm
                    </label>
                    <input type="text" value={deleteConfirmInput} onChange={(e) => setDeleteConfirmInput(e.target.value)} placeholder={profile.username || ''}
                      className="w-full px-3 py-2.5 rounded-xl border border-coral/30 bg-background text-sm focus:outline-none focus:ring-2 focus:ring-coral" />
                  </div>
                  <button type="button" onClick={handleDeleteAccount} disabled={deleting || deleteConfirmInput !== (profile.username || '')}
                    className="w-full px-4 py-2.5 rounded-xl bg-coral hover:bg-coral/90 text-white text-sm font-semibold disabled:opacity-40">
                    {deleting ? 'Deleting…' : 'Permanently delete my account'}
                  </button>
                </div>
              </div>
            </>
          )}

          {section === 'payouts' && (<><PayoutAccountForm /><PayoutCurrencyCard /></>)}
        </div>
      </div>

      {showEmailPasswordPrompt && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-background rounded-2xl p-6 max-w-md w-full shadow-pop">
            <h3 className="text-xl font-bold text-ink mb-2">Confirm email change</h3>
            <p className="text-sm text-muted-foreground mb-4">Enter your password to confirm changing your email to <strong>{pendingEmail}</strong></p>
            <div className="mb-4">
              <label className="block text-sm font-medium text-ink mb-1.5">Current password</label>
              <input type="password" value={emailChangePassword} onChange={(e) => setEmailChangePassword(e.target.value)} placeholder="Enter your password"
                className="w-full px-3 py-2.5 rounded-xl border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-brand"
                onKeyDown={(e) => e.key === 'Enter' && handleConfirmEmailChange()} />
            </div>
            <div className="flex gap-2">
              <button onClick={handleConfirmEmailChange} disabled={saving || !emailChangePassword}
                className="flex-1 px-4 py-2.5 rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-deep disabled:opacity-50">
                {saving ? 'Confirming…' : 'Confirm'}
              </button>
              <button onClick={() => { setShowEmailPasswordPrompt(false); setEmailChangePassword(''); setEmail(profile.email || ''); }} disabled={saving}
                className="flex-1 px-4 py-2.5 rounded-xl border border-border bg-background text-sm font-semibold hover:bg-muted">
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      <UnsavedBar
        dirty={dirty}
        saving={saving}
        variant="secondary"
        onSave={() => (section === 'teaching' ? handleSaveTeaching() : handleSaveProfile())}
        onDiscard={() => {
          setUsername(saved.username); setDisplayName(saved.displayName);
          setEmail(saved.email); setSchool(saved.school); setCountry(saved.country); setBio(saved.bio);
        }}
        saveLabel="Save account settings"
      />
    </div>
  );
}

function Field({ label, value, onChange, type = 'text', placeholder }: { label: string; value: string; onChange: (v: string) => void; type?: string; placeholder?: string }) {
  return (
    <div>
      <label className="text-sm font-medium text-ink mb-1.5 block">{label}</label>
      <input type={type} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
        className="w-full px-3 py-2.5 rounded-xl border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent" />
    </div>
  );
}

function ToggleRow({ label, desc, checked, onChange }: { label: string; desc: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <div>
        <div className="font-medium text-ink text-sm">{label}</div>
        <div className="text-xs text-muted-foreground mt-0.5">{desc}</div>
      </div>
      <button type="button" onClick={() => onChange(!checked)}
        className={cn('relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition', checked ? 'bg-brand' : 'bg-muted')}>
        <span className={cn('inline-block size-5 rounded-full bg-white shadow transition-transform', checked ? 'translate-x-[22px]' : 'translate-x-0.5')} />
      </button>
    </div>
  );
}

function SaveBar({ onSave, saving, label = 'Save changes', savedFlash = false }: { onSave: () => void; saving: boolean; label?: string; savedFlash?: boolean }) {
  return (
    <div className="flex justify-end items-center gap-2 pt-4 border-t border-border">
      {savedFlash && <span className="text-xs font-medium text-emerald-600">Saved</span>}
      <button onClick={onSave} disabled={saving}
        className="px-4 py-2 rounded-xl border border-border bg-background text-ink text-sm font-semibold hover:bg-muted disabled:opacity-50">
        {saving ? 'Saving…' : label}
      </button>
    </div>
  );
}

const TT_BANKS: Record<string, { swift: string; code: string; branches: string[] }> = {
  'Republic Bank': {
    swift: 'RBNKTTPX', code: '004',
    branches: [
      'Ellerslie Court – Maraval', 'Glencoe', 'Long Circular Mall – St. James',
      'Starlite – Diego Martin', 'West Mall – Westmoorings', 'Hilton Agency – POS',
      'Independence Square – POS', 'Park Street – POS', 'Tragarete Road – POS', 'Woodbrook',
      'Grand Bazaar – Valsayn', 'Shops of Arima Agency', 'Arima – Broadway',
      'Trincity', 'Valpark – Valsayn', 'Chaguanas – Centre City', 'Couva',
      'Sangre Grande', 'San Juan', 'St. Augustine', 'Tunapuna',
      'Gulf View – La Romaine', 'South Park – Tarouba', 'Atlantic Plaza Agency – Point Lisas',
      'Cipero Street – San Fernando', 'Fyzabad', 'Harris Promenade – San Fernando',
      'High Street – San Fernando', 'Marabella', 'Mayaro', 'Penal',
      'Princes Town', 'Point Fortin', 'Rio Claro', 'Siparia',
    ],
  },
  'First Citizens Bank': {
    swift: 'FCBLTTPS', code: '006',
    branches: [
      'Arima', 'Sangre Grande', 'Tunapuna',
      'MovieTowne Financial Centre – Invaders Bay',
      'Port of Spain – Independence Square', 'Port of Spain – Maraval',
      'One Woodbrook Place – Tragarete Rd', 'Park Street – POS',
      'West Vale Mall – Diego Martin', 'San Juan',
      'Chaguanas – Market Street', 'Montrose',
      'Couva', 'Gulf View Mall – La Romaine', 'Marabella', 'Penal',
      'Point Fortin', 'Point Lisas', 'Princes Town', 'San Fernando', 'Siparia',
      'Milford Road – Tobago', 'Scarborough – Tobago', 'Roxborough – Tobago',
    ],
  },
  'RBC Royal Bank': {
    swift: 'ROYCTTPS', code: '007',
    branches: [
      'Arima', 'Chaguanas – Royal Plaza', 'Chaguaramas', 'Couva',
      'Diego Martin – Starlite', 'Guayaguayare', 'La Romaine – Gulf City',
      'Maraval', 'Point Fortin', 'Point Lisas', 'Pointe-a-Pierre',
      'Port of Spain – Independence Square', 'Port of Spain – Park Street',
      'Princes Town', 'San Fernando – Carlton Centre', 'San Fernando – High Street',
      'San Juan', 'Sangre Grande', 'Siparia', 'St. Augustine',
      'St. James', 'Trincity', 'Westmoorings',
    ],
  },
  'Scotiabank': {
    swift: 'NOSCTTPS', code: '003',
    branches: [
      'Diego Martin', 'Maraval', 'Independence Square – POS', 'Scotia Centre – Park & Richmond',
      'Sangre Grande', 'Trincity', 'Tunapuna', 'Arima',
      'Couva', 'Price Plaza – Chaguanas', 'Chaguanas',
      'Marabella', 'Princes Town', 'San Fernando', 'Penal',
    ],
  },
  'ANSA Bank': {
    swift: 'ANBATTPS', code: '015',
    branches: [
      'Head Office – Maraval Road, POS', 'Westmoorings – The Falls',
      'San Fernando / La Romaine – Gulf City', 'Chaguanas – Endeavour Road',
    ],
  },
  'ANSA Merchant Bank': {
    swift: 'ANFMTTP1', code: '016',
    branches: ['Port of Spain – Head Office'],
  },
  'CIBC Caribbean Bank': {
    swift: 'CIBLTTPS', code: '019',
    branches: [
      'Maraval Finance Centre', 'Chaguanas Finance Centre',
      'Corporate & Investment Banking Centre – Chaguanas',
    ],
  },
  'Citibank': {
    swift: 'CITITTPS', code: '009',
    branches: ["Port of Spain – Queen's Park East"],
  },
  'JMMB Bank': {
    swift: 'JMMBTTPS', code: '020',
    branches: [
      'San Fernando – SouthPark', 'Woodbrook / Port of Spain',
      'Tunapuna', 'Chaguanas – DSM Plaza', 'Princes Town Mall',
    ],
  },
  'Agricultural Development Bank': {
    swift: 'ADEVTTP1', code: '017',
    branches: ['Port of Spain – Head Office', 'Couva', 'Sangre Grande', 'San Fernando', 'Scarborough – Tobago'],
  },
};

function PayoutAccountForm() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [hasAccount, setHasAccount] = useState(false);
  const [verified, setVerified] = useState(false);
  const [payoutName, setPayoutName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [bankName, setBankName] = useState('');
  const [branch, setBranch] = useState('');
  const [accountType, setAccountType] = useState('chequing');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/tutor/payout-account');
        const json = await res.json();
        if (cancelled) return;
        if (json.account) {
          setHasAccount(true);
          setVerified(!!json.account.verified_at);
          setPayoutName(json.account.payout_name ?? '');
          setAccountNumber(json.account.payout_account_identifier ?? '');
          setBankName(json.account.bank_name ?? '');
          setBranch(json.account.branch ?? '');
          setAccountType(json.account.account_type ?? 'chequing');
        }
      } catch (err: any) {
        setError(err.message || 'Failed to load payout account');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  async function save() {
    setSaving(true); setError(''); setMessage('');
    try {
      const res = await fetch('/api/tutor/payout-account', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payout_name: payoutName,
          payout_account_identifier: accountNumber,
          bank_name: bankName,
          branch,
          account_type: accountType,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save');
      setHasAccount(true);
      setVerified(false);
      setMessage('Bank details saved. Payouts will use this account.');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <div className="text-sm text-muted-foreground">Loading payout details…</div>;
  }

  return (
    <>
      <div className="rounded-2xl bg-mint p-4">
        <div className="text-xs text-muted-foreground uppercase tracking-wider font-semibold">Payouts</div>
        <div className="font-semibold text-ink mt-1">
          {hasAccount ? (verified ? 'Bank account verified' : 'Bank account on file') : 'No payout method connected yet'}
        </div>
        <div className="text-xs text-muted-foreground mt-0.5">
          iTutor pays out tutor earnings via bulk bank transfer. Your earnings accumulate as you teach paid sessions and are released on the next payout cycle.
        </div>
      </div>

      {error && <div className="rounded-xl bg-coral/10 border border-coral/30 p-3 text-sm text-coral">{error}</div>}
      {message && <div className="rounded-xl bg-mint border border-brand/30 p-3 text-sm text-ink">{message}</div>}

      <div className="space-y-4">
        <div>
          <label className="block text-xs font-medium text-ink mb-1.5">Account holder name</label>
          <input type="text" value={payoutName} onChange={(e) => setPayoutName(e.target.value)}
            placeholder="As it appears on your bank statement"
            className="w-full px-3 py-2.5 rounded-xl border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-brand" />
        </div>
        <div>
          <label className="block text-xs font-medium text-ink mb-1.5">Bank</label>
          <select value={bankName} onChange={(e) => { setBankName(e.target.value); setBranch(''); }}
            className="w-full px-3 py-2.5 rounded-xl border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-brand">
            <option value="">Select bank…</option>
            {Object.keys(TT_BANKS).map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>
          {bankName && TT_BANKS[bankName] && (
            <div className="mt-1.5 text-[11px] text-muted-foreground font-mono">
              SWIFT: {TT_BANKS[bankName].swift} · Bank code: {TT_BANKS[bankName].code}
            </div>
          )}
        </div>
        <div>
          <label className="block text-xs font-medium text-ink mb-1.5">Branch</label>
          <select value={branch} onChange={(e) => setBranch(e.target.value)}
            disabled={!bankName || !TT_BANKS[bankName]}
            className="w-full px-3 py-2.5 rounded-xl border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-brand disabled:opacity-60">
            <option value="">{bankName ? 'Select branch…' : 'Select bank first…'}</option>
            {(TT_BANKS[bankName]?.branches ?? []).map((b) => (
              <option key={b} value={b}>{b}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-ink mb-1.5">Account number</label>
          <input type="text" value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)}
            inputMode="numeric"
            className="w-full px-3 py-2.5 rounded-xl border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-brand" />
        </div>
        <div>
          <label className="block text-xs font-medium text-ink mb-1.5">Account type</label>
          <select value={accountType} onChange={(e) => setAccountType(e.target.value)}
            className="w-full px-3 py-2.5 rounded-xl border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-brand">
            <option value="chequing">Chequing</option>
            <option value="savings">Savings</option>
          </select>
        </div>
      </div>

      <SaveBar onSave={save} saving={saving} label={hasAccount ? 'Update bank details' : 'Save bank details'} />
    </>
  );
}

function Pause1on1Toggle({ tutorId }: { tutorId: string }) {
  const [paused, setPaused] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!tutorId) return;
    supabase.from('profiles').select('pause_1on1').eq('id', tutorId).single()
      .then(({ data }) => { if (data) setPaused(!!(data as any).pause_1on1); });
  }, [tutorId]);

  const toggle = async () => {
    setSaving(true);
    const next = !paused;
    await supabase.from('profiles').update({ pause_1on1: next } as any).eq('id', tutorId);
    setPaused(next);
    setSaving(false);
  };

  return (
    <div className={`rounded-xl border p-4 flex items-start justify-between gap-4 ${paused ? 'border-amber-200 bg-amber-50' : 'border-border'}`}>
      <div>
        <div className="font-semibold text-ink text-sm">Pause 1:1 bookings</div>
        <div className="text-xs text-muted-foreground mt-0.5">
          {paused ? 'You are hidden from the 1:1 tutor marketplace.' : 'You are visible to students for 1:1 bookings.'}
        </div>
      </div>
      <button disabled={saving} onClick={toggle}
        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors disabled:opacity-50 ${paused ? 'bg-amber-500' : 'bg-brand'}`}
        role="switch" aria-checked={paused}>
        <span className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${paused ? 'translate-x-5' : 'translate-x-0'}`} />
      </button>
    </div>
  );
}
