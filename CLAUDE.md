# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev        # Start development server
npm run build      # Production build
npm run lint       # Run ESLint
npm run start      # Start production server
```

Migration scripts are in `scripts/` and can be run with `npx ts-node scripts/<name>.ts`.

## Tech Stack

- **Framework**: Next.js 14 App Router, React 18, TypeScript
- **Database/Auth**: Supabase (PostgreSQL + Auth with SSR cookie-based sessions)
- **Styling**: TailwindCSS with custom brand colors (`green: #199356`, dark card backgrounds)
- **Client data fetching**: TanStack React Query v5
- **Email**: Resend + `@react-email/components`
- **Push notifications**: Firebase Cloud Messaging (FCM)
- **Video**: Google Meet / Zoom OAuth integration
- **Payments**: Stripe. 1:1 bookings, group-class subscriptions, secure spot,
  parent approval and credits all go through `lib/payments/stripeClient.ts`.
  **LuniPay** is the previous processor and is not fully removed: it still owns
  **refunds** (`lib/payments/refundService.ts`,
  `lib/payments/subscriptionRemovalRefund.ts`) and two `finalize` call sites on
  the payment-success and subscription-confirmed pages. **WiPay is an unused
  stub** — `lib/payments/wipayClient.ts` logs `STUB MODE` and its keys default
  to `YOUR_API_KEY_HERE`; nothing charges through it. There is no provider
  switch: the processor is whichever code path a screen calls.

## Architecture

### App Router structure

All pages live in `app/`. Role-based route groups:
- `/student/` — student dashboard, find tutors, messages
- `/tutor/` — tutor dashboard, find students, messages, groups
- `/parent/` — parent dashboard, messages
- `/admin/` — admin panel
- `/reviewer/` — tutor verification reviewer
- `/communities/` and `/groups/` — community/group session features

Auth flow: `AuthProvider` (in `components/AuthProvider.tsx`) checks Supabase session on mount and redirects based on `profile.role` (student → `/student/dashboard`, tutor → `/tutor/dashboard`, etc.). The reviewer role is a special case that redirects to `/reviewer/dashboard`.

Edge middleware (`middleware.ts`) intercepts navigation to enforce pending-feedback redirects (e.g., after sessions that need ratings). It runs before all page requests but skips `/api/`, `/_next/`, and `/assets/`.

### Supabase client pattern

Two clients — never mix them up:
- `lib/supabase/client.ts` — browser client; supports "Keep me signed in" toggle (localStorage vs. sessionStorage). Use in Client Components.
- `lib/supabase/server.ts` — server-side client using `@supabase/ssr`; uses `SUPABASE_SERVICE_ROLE_KEY` for admin ops. Use in API routes and Server Components.

### Service layer (`lib/services/`)

Business logic lives here, not in components:
- `bookingService.ts` — booking creation, cancellation, counter-offers
- `sessionService.ts` — session status management
- `notificationService.ts` — push notification delivery
- `emailService.ts` — sends via Resend
- `videoProviders.ts` — Google Meet / Zoom meeting link generation
- `commissionCalculator.ts` is in `lib/utils/` — calculates tutor earnings after platform cut

### Data types (`lib/types/`)

Key interfaces: `Profile` (with `role`, `tutor_verification_status`, `billing_mode`, `is_suspended`), `Session`, `Booking`. The `billing_mode` field (`parent_required` | `self_allowed`) controls whether a child account needs parent approval for bookings.

### Feature flags (`lib/featureFlags/`)

Flags read from env vars:
- `isPaidClassesEnabled()` — `PAID_CLASSES_ENABLED`. Defaults to **enabled**;
  only the exact string `false` turns it off. Paid classes are live in
  production. **It is not `NEXT_PUBLIC_`**, so it reads `undefined` in the
  browser and falls through to that default — client components must take it
  from `/api/feature-flags`, never by calling this function directly.
- `isCommunitiesArchived()`
- `isGroupsFeatureEnabled()`
- `isClassMatchWeekEnabled()` — `CLASS_MATCH_WEEK_ENABLED`. The campaign kill
  switch. Enforced inside `getLiveCampaign()`, so `false` makes every Class
  Match Week surface — top-bar countdown, dashboard banners, the teacher tab in
  My Classes, the portal pages, all `/api/class-match` routes — behave as if no
  campaign were running. Nothing is deleted; turning it back on restores the
  same campaign, opt-ins, sessions, reservations and coupons.

Check these before adding functionality tied to premium/gated features.

### Cron jobs

API routes under `/api/cron/` handle scheduled tasks: `send-reminders`, `process-charges`, `send-onboarding-emails`. Protected by `CRON_SECRET` env var.

## Key conventions

- **Server vs. client components**: Landing page and static content use Server Components with ISR (`revalidate: 300`). Dashboards are `'use client'` with React Query.
- **Absolute imports**: Use `@/` alias (e.g., `@/lib/supabase/client`, `@/components/DashboardLayout`).
- **TailwindCSS custom tokens**: Use `bg-card` (dark card), `text-muted`, `text-green-brand`, etc. from the custom palette rather than raw hex colors.
- **Firebase is browser-only**: The `next.config.js` excludes Firebase from the server bundle. Never import Firebase in Server Components or API routes.
- **Image domain**: Supabase storage images must come from `nfkrfciozjxrodkusrhh.supabase.co` — already in `next.config.js` allowed domains.

## Staging safety (outbound email)

Staging is a Supabase branch of production and holds **real customer email addresses**. So outside production the app sends email to **nobody** unless `EMAIL_ALLOWLIST` is set:

- `EMAIL_ALLOWLIST` is comma-separated; an entry starting with `@` matches a whole domain, anything else must match exactly; case-insensitive.
- Production (`VERCEL_ENV=production`, or `NODE_ENV=production` off Vercel) with the list unset sends to everyone, as it always has. Everywhere else, an unset or empty list means **no email at all**.
- The rule lives in `lib/email/allowlist.ts`. `sendEmail` (`lib/services/emailService.ts`), `app/api/auth/send-verification` and every Customer.io call (`lib/customerio/*`) use it. New code that sends email or talks to Customer.io must use the same function, never call Resend directly.
- Not covered by it (they run outside this app): Supabase Auth emails and the `send-payment-receipt` edge function.
- Never run a script that mails, messages or charges existing users against staging.

## Environment variables

Required in `.env.local`:
```
NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY
RESEND_API_KEY
RESEND_FROM_EMAIL
NEXT_PUBLIC_APP_URL
CRON_SECRET
NEXT_PUBLIC_VAPID_PUBLIC_KEY   # Web push notifications
TOKEN_ENCRYPTION_KEY           # For encrypting OAuth tokens
PAID_CLASSES_ENABLED           # Paid classes on/off (default true). Server-only
STRIPE_SECRET_KEY              # Live payment processor
STRIPE_WEBHOOK_SECRET
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
CLASS_MATCH_WEEK_ENABLED       # Class Match Week on/off (default true)
USD_PAYOUTS_ENABLED            # Lets tutors elect USD payouts (default false)
CBTT_RATE_URL                  # Optional override for the CBTT TTD/USD rate source
```

Customer.io (all optional — the integration is inert unless `CUSTOMERIO_ENABLED`
is exactly `true`, and `getCustomerIoConfig()` returns null before any database
read, so an unconfigured environment costs nothing):
```
CUSTOMERIO_ENABLED             # 'true' switches the integration on. Anything else = off
CUSTOMERIO_SITE_ID             # Track API site id
CUSTOMERIO_API_KEY             # Track API key
CUSTOMERIO_REGION              # us | eu (default us)
CUSTOMERIO_ALLOWED_EMAILS      # Comma list. When non-empty ONLY these addresses sync
CUSTOMERIO_INCLUDE_DEV_ACCOUNTS# Sync is_dev_account profiles too (default false)
```
**Set `CUSTOMERIO_ALLOWED_EMAILS` to a single inbox before ever setting
`CUSTOMERIO_ENABLED=true`.** Staging is a Supabase branch of production and
holds real customer addresses; enabling with an empty allow-list loads all of
them into a tool that can mail them. And read the note in `lib/customerio/sync.ts`
before clearing the allow-list again — a skipped profile is recorded as
delivered, so simply removing the list does not bring those profiles back.

Google OAuth and Zoom OAuth credentials are also required for those integrations.
