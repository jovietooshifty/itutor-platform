import { NextRequest, NextResponse } from 'next/server';
import { getEmailForStage, getCtaUrl } from '@/lib/email-templates';
import { UserType, EmailStage } from '@/lib/email-templates/types';

export const dynamic = 'force-dynamic';

const USER_TYPES: string[] = ['student', 'tutor', 'parent'];
const STAGES: number[] = [0, 1, 2, 3, 4, 5, 7];

export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const rawType = searchParams.get('userType') || 'student';
    const userType = (USER_TYPES.includes(rawType as UserType) ? rawType : 'student') as UserType;
    const rawStage = parseInt(searchParams.get('stage') || '0', 10);
    const stage = (STAGES.includes(rawStage) ? rawStage : 0) as EmailStage;
    const firstName = (searchParams.get('firstName') || 'Alex')
      .replace(/[^\p{L}\p{N} '’-]/gu, '')
      .slice(0, 40) || 'Alex';

    const ctaUrl = getCtaUrl(userType, stage);
    const { html, subject } = getEmailForStage(userType, stage, {
      firstName,
      ctaUrl
    });

    return new NextResponse(html, {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "sandbox; default-src 'none'; img-src https: data:; style-src 'unsafe-inline'",
      },
    });
  } catch (error) {
    console.error('Error generating email preview:', error);
    return NextResponse.json(
      { error: 'Failed to generate email preview' },
      { status: 500 }
    );
  }
}
