// Social preview for a shared class link (/student/explore/<id>, the canonical
// class URL every Share button hands out).
//
// This layout exists only to carry generateMetadata: the page it wraps is a
// client component, and Next forbids a 'use client' module from exporting
// metadata. Without it a class shared to WhatsApp, Instagram or iMessage
// unfurled as the generic site card.
//
// The image is the class's own banner (owner, 13 Dec 2026: the shared link
// should preview with the class banner), falling back to the site card when
// the class has none. Ported from 120faeab, which never reached this branch.

import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { getServiceClient } from '@/lib/supabase/server';

// The site-wide card from app/layout.tsx. Repeated here because a segment's
// openGraph replaces the root's whole openGraph object rather than merging.
const SITE_CARD = { url: '/og-image-v3.png', width: 1200, height: 630, alt: 'iTutor' };

/** A real uploaded image: an http(s) URL. Built-in default thumbnails are stored as "__default_N" keys. */
function bannerUrl(value: unknown): string | null {
  return typeof value === 'string' && /^https?:\/\//i.test(value.trim()) ? value.trim() : null;
}

export async function generateMetadata({ params }: { params: { groupId: string } }): Promise<Metadata> {
  try {
    const supabase = getServiceClient();
    // select('*') on purpose: the optional art columns have moved between
    // migrations, and naming one that is not there fails the whole query.
    const { data: group } = await supabase.from('groups').select('*').eq('id', params.groupId).maybeSingle();
    if (!group) return {};

    // Never leak a private or archived class into an unfurl: the class API
    // 404s these for strangers, and the preview has to agree with it.
    const isPublic = String(group.visibility ?? 'public').toLowerCase() === 'public';
    if (!isPublic || group.archived_at) return {};

    const name: string = (typeof group.name === 'string' && group.name.trim()) || 'A class';
    const subject: string | null = typeof group.subject === 'string' && group.subject.trim() ? group.subject.trim() : null;
    const title = subject && !name.toLowerCase().includes(subject.toLowerCase())
      ? `${name} (${subject}) on iTutor`
      : `${name} on iTutor`;
    const description: string =
      typeof group.description === 'string' && group.description.trim()
        ? group.description.trim().replace(/\s+/g, ' ').slice(0, 200)
        : `Join ${name} on iTutor: live online classes with a Caribbean tutor.`;

    // Banners are 4:1 (1600x400) from the Banner Builder; no size is claimed
    // for them because older uploads vary.
    const banner = bannerUrl(group.cover_image) ?? bannerUrl(group.header_image);
    const images = banner ? [{ url: banner, alt: name }] : [SITE_CARD];

    return {
      title,
      description,
      openGraph: {
        title,
        description,
        images,
        type: 'website',
        siteName: 'iTutor',
        url: `/student/explore/${params.groupId}`,
      },
      twitter: { card: 'summary_large_image', title, description, images: images.map((i) => i.url) },
    };
  } catch {
    // A preview is never worth failing a page render over: fall back to the
    // site-wide card from app/layout.tsx.
    return {};
  }
}

export default function ClassShareLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
