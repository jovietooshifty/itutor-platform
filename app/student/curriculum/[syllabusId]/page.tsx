'use client';

import { useEffect, useState } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { useProfile } from '@/lib/hooks/useProfile';
import { getSyllabusById } from '@/lib/services/curriculumService';
import type { SyllabusWithSubject } from '@/lib/types/curriculum';
import Link from 'next/link';
import { getDisplayName } from '@/lib/utils/displayName';
import { isSharedCurriculumRole } from '@/lib/utils/sharedCurriculumRoles';

export default function SyllabusViewerPage() {
  const { profile, loading: profileLoading } = useProfile();
  const router = useRouter();
  const params = useParams();
  const syllabusId = params.syllabusId as string;

  const [syllabus, setSyllabus] = useState<SyllabusWithSubject | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (profileLoading) return;

    if (!profile || !isSharedCurriculumRole(profile.role)) {
      router.push('/login');
      return;
    }

    loadSyllabus();
  }, [profile, profileLoading, router, syllabusId]);

  async function loadSyllabus() {
    setLoading(true);
    setError(null);

    try {
      const data = await getSyllabusById(syllabusId);
      
      if (!data) {
        setError('Syllabus not found or you do not have access to it.');
      } else {
        setSyllabus(data);
      }
    } catch (err) {
      console.error('Error loading syllabus:', err);
      setError('Failed to load syllabus. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  function handleDownload() {
    if (syllabus) {
      window.open(syllabus.pdf_url, '_blank', 'noopener,noreferrer');
    }
  }

  if (profileLoading || !profile) {
    return (
      <div className="min-h-screen flex items-center justify-center">
      </div>
    );
  }

  if (!isSharedCurriculumRole(profile.role)) {
    return (
      <div className="min-h-screen flex items-center justify-center">
      </div>
    );
  }

  const displayName = getDisplayName(profile);

  return (
    
      <div className="px-4 py-6 sm:px-0 max-w-7xl mx-auto">
        {/* Loading State */}
        {loading ? (
          <div className="flex items-center justify-center py-12">
          </div>
        ) : error ? (
          // Error State
          <div className="text-center py-16 bg-red-50 border-2 border-red-200 rounded-2xl">
            <svg className="w-16 h-16 text-red-400 mx-auto mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <h2 className="text-xl font-bold text-gray-900 mb-2">Error Loading Syllabus</h2>
            <p className="text-gray-600 mb-6">{error}</p>
            <Link
              href="/student/curriculum"
              className="inline-block bg-itutor-green hover:bg-emerald-600 text-white py-2 px-6 rounded-lg font-semibold transition"
            >
              Back to Curriculum
            </Link>
          </div>
        ) : syllabus ? (
          // Syllabus Viewer
          <div className="space-y-6">
            {/* Header */}
            <div className="bg-gradient-to-r from-blue-500 to-purple-600 text-white rounded-2xl p-6 shadow-lg">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div className="flex-1">
                  <div className="flex items-center gap-2 mb-2">
                    <Link
                      href="/student/curriculum"
                      className="text-white/80 hover:text-white transition flex items-center gap-1"
                    >
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                      </svg>
                      Back
                    </Link>
                  </div>
                  <h1 className="text-2xl sm:text-3xl font-bold mb-2">
                    {syllabus.subject_name}
                  </h1>
                  <p className="text-white/90 text-lg">
                    {syllabus.title}
                    {syllabus.version && ` - ${syllabus.version}`}
                  </p>
                  {syllabus.effective_year && (
                    <p className="text-white/80 text-sm mt-1">
                      Effective {syllabus.effective_year}
                    </p>
                  )}
                </div>

                <button
                  onClick={handleDownload}
                  className="bg-white text-blue-600 py-3 px-6 rounded-lg font-semibold hover:bg-gray-100 transition-all duration-300 shadow-md hover:shadow-lg flex items-center justify-center gap-2 whitespace-nowrap"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                  </svg>
                  Download PDF
                </button>
              </div>
            </div>

            {/* PDF Access Card */}
            <div className="bg-gradient-to-br from-blue-50 to-purple-50 rounded-2xl shadow-xl border-2 border-gray-200 p-12 text-center">
              <div className="max-w-2xl mx-auto">
                {/* Icon */}
                <div className="mb-6">
                  <svg className="w-24 h-24 text-blue-600 mx-auto" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
                  </svg>
                </div>

                {/* Message */}
                <h3 className="text-2xl font-bold text-gray-900 mb-3">
                  Official CXC Syllabus Document
                </h3>
                <p className="text-gray-700 mb-6">
                  Click the button below to view or download the complete syllabus in PDF format. 
                  This document contains the official curriculum content, learning objectives, and examination structure.
                </p>

                {/* Download Button */}
                <button
                  onClick={handleDownload}
                  className="bg-blue-600 hover:bg-blue-700 text-white py-4 px-8 rounded-xl font-bold text-lg transition-all duration-300 shadow-lg hover:shadow-xl inline-flex items-center gap-3 group"
                >
                  <svg className="w-6 h-6 group-hover:animate-bounce" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                  </svg>
                  View Full Syllabus (PDF)
                </button>

                {/* Additional Info */}
                <div className="mt-8 grid grid-cols-1 sm:grid-cols-3 gap-4 text-center">
                  <div className="bg-white rounded-lg p-4 border border-gray-200">
                    <div className="text-blue-600 font-bold text-sm mb-1">Qualification</div>
                    <div className="text-gray-900 font-semibold">{syllabus.qualification}</div>
                  </div>
                  <div className="bg-white rounded-lg p-4 border border-gray-200">
                    <div className="text-blue-600 font-bold text-sm mb-1">Category</div>
                    <div className="text-gray-900 font-semibold">{syllabus.category}</div>
                  </div>
                  {syllabus.effective_year && (
                    <div className="bg-white rounded-lg p-4 border border-gray-200">
                      <div className="text-blue-600 font-bold text-sm mb-1">Effective Year</div>
                      <div className="text-gray-900 font-semibold">{syllabus.effective_year}</div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Notes Section (if available) */}
            {syllabus.notes && (
              <div className="bg-amber-50 border-2 border-amber-200 rounded-2xl p-6">
                <div className="flex items-start gap-3">
                  <svg className="w-6 h-6 text-amber-600 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  <div>
                    <h4 className="font-bold text-gray-900 mb-2">Important Notes</h4>
                    <p className="text-gray-700">{syllabus.notes}</p>
                  </div>
                </div>
              </div>
            )}

            {/* Attribution */}
            <div className="bg-gray-50 border border-gray-200 rounded-lg p-4 text-center text-sm text-gray-600">
              This syllabus is the intellectual property of the Caribbean Examinations Council (CXC) and is provided for reference purposes.
            </div>
          </div>
        ) : null}
      </div>

  );
}
