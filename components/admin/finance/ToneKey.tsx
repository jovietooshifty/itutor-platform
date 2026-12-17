import { TONE_LABEL, type Tone } from '@/lib/finance/status';

export const TONE_ROW: Record<Tone, string> = {
  red: 'bg-red-50 border-l-4 border-l-red-500',
  amber: 'bg-amber-50 border-l-4 border-l-amber-500',
  blue: 'bg-blue-50/60 border-l-4 border-l-blue-500',
  green: 'bg-emerald-50 border-l-4 border-l-fin-green',
  grey: 'bg-gray-100 border-l-4 border-l-gray-400 text-gray-500',
};

export const TONE_DOT: Record<Tone, string> = {
  red: 'bg-red-500',
  amber: 'bg-amber-500',
  blue: 'bg-blue-500',
  green: 'bg-fin-green',
  grey: 'bg-gray-400',
};

export const TONE_PILL: Record<Tone, string> = {
  red: 'bg-red-100 text-red-700',
  amber: 'bg-amber-100 text-amber-800',
  blue: 'bg-blue-100 text-blue-700',
  green: 'bg-emerald-100 text-emerald-800',
  grey: 'bg-gray-200 text-gray-600',
};

export function TonePill({ tone, label }: { tone: Tone; label: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ${TONE_PILL[tone]}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${TONE_DOT[tone]}`} />
      {label}
    </span>
  );
}

/** The small colour key shown above every colour-coded table. */
export default function ToneKey({
  tones = ['red', 'amber', 'blue', 'green', 'grey'] as Tone[],
  labels = {},
}: {
  tones?: Tone[];
  labels?: Partial<Record<Tone, string>>;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-600" aria-label="Colour key">
      {tones.map((t) => (
        <span key={t} className="inline-flex items-center gap-1.5">
          <span className={`h-2.5 w-2.5 rounded-sm ${TONE_DOT[t]}`} />
          {labels[t] ?? TONE_LABEL[t]}
        </span>
      ))}
    </div>
  );
}
