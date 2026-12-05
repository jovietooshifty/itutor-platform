import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { ocrProvider } from '@/lib/ocr/ocrProvider';
import { forbidden, requireSignedIn } from '@/lib/server/ownerOrAdmin';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  // The tutor who uploaded the document (the verification pages start the
  // check right after upload), or an admin/reviewer.
  const auth = await requireSignedIn();
  if (auth.error) return auth.error;

  try {
    const requestId = params.id;

    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      { auth: { autoRefreshToken: false, persistSession: false } }
    );

    const { data: verificationRequest, error: requestError } = await supabase
      .from('tutor_verification_requests')
      .select('*')
      .eq('id', requestId)
      .single();

    if (requestError || !verificationRequest) {
      return NextResponse.json({ error: 'Verification request not found' }, { status: 404 });
    }

    if (!auth.isAdmin && verificationRequest.tutor_id !== auth.userId) return forbidden();

    if (verificationRequest.status !== 'SUBMITTED') {
      return NextResponse.json(
        { error: `Request already in status: ${verificationRequest.status}` },
        { status: 400 }
      );
    }

    await supabase
      .from('tutor_verification_requests')
      .update({ status: 'PROCESSING', updated_at: new Date().toISOString() })
      .eq('id', requestId);

    await supabase
      .from('profiles')
      .update({ tutor_verification_status: 'PROCESSING' })
      .eq('id', verificationRequest.tutor_id);

    await supabase.from('tutor_verification_events').insert({
      request_id: requestId,
      event_type: 'OCR_STARTED',
      payload: { file_path: verificationRequest.file_path, file_type: verificationRequest.file_type },
    });

    const { data: tutorProfile, error: profileError } = await supabase
      .from('profiles')
      .select('id, full_name, display_name')
      .eq('id', verificationRequest.tutor_id)
      .single();

    if (profileError) throw new Error('Tutor profile not found');

    const ocrResult = await ocrProvider.processDocument(
      verificationRequest.file_path,
      verificationRequest.file_type
    );

    await supabase.from('tutor_verification_events').insert({
      request_id: requestId,
      event_type: 'OCR_DONE',
      payload: { confidence_score: ocrResult.confidenceScore, extracted_fields: ocrResult.extractedJson },
    });

    const recommendation = ocrProvider.generateRecommendation(ocrResult, tutorProfile);

    await supabase.from('tutor_verification_events').insert({
      request_id: requestId,
      event_type: 'SYSTEM_RECOMMENDED',
      payload: {
        recommendation: recommendation.recommendation,
        reason: recommendation.reason,
        confidence_score: ocrResult.confidenceScore,
      },
    });

    const { error: updateError } = await supabase
      .from('tutor_verification_requests')
      .update({
        status: 'READY_FOR_REVIEW',
        extracted_text: ocrResult.extractedText,
        extracted_json: ocrResult.extractedJson,
        confidence_score: ocrResult.confidenceScore,
        system_recommendation: recommendation.recommendation,
        system_reason: recommendation.reason,
        updated_at: new Date().toISOString(),
      })
      .eq('id', requestId);

    if (updateError) throw updateError;

    return NextResponse.json({
      success: true,
      requestId,
      status: 'READY_FOR_REVIEW',
      ocrResult: {
        extractedText: ocrResult.extractedText.substring(0, 200) + '...',
        extractedJson: ocrResult.extractedJson,
        confidenceScore: ocrResult.confidenceScore,
      },
      systemRecommendation: recommendation.recommendation,
      systemReason: recommendation.reason,
    });
  } catch (error: any) {
    console.error('Verification processing error:', error);

    try {
      const supabase = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.SUPABASE_SERVICE_ROLE_KEY!
      );
      await supabase
        .from('tutor_verification_requests')
        .update({
          status: 'SUBMITTED',
          notes: { error: error.message, timestamp: new Date().toISOString() },
          updated_at: new Date().toISOString(),
        })
        .eq('id', params.id);
    } catch (_) {}

    return NextResponse.json(
      { error: 'Processing failed', details: error.message },
      { status: 500 }
    );
  }
}