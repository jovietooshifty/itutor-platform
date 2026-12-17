'use client';

import { useEffect, useState } from 'react';
import { financeFetch } from './financeFetch';
import { ErrorBox, Modal, btnPrimary, btnSecondary } from './Modal';

export function downloadText(filename: string, text: string, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Shows a batch's saved CSV with Copy and Download. */
export default function CsvModal({ batchId, onClose }: { batchId: string; onClose: () => void }) {
  const [data, setData] = useState<{ filename: string; csv: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    financeFetch<{ filename: string; csv: string }>(`/api/admin/finance/batches/${batchId}/csv`)
      .then(setData)
      .catch((e) => setError((e as Error).message));
  }, [batchId]);

  return (
    <Modal title="Batch CSV" subtitle={data?.filename} onClose={onClose} wide>
      <div className="space-y-3">
        <ErrorBox>{error}</ErrorBox>
        <pre className="max-h-[50vh] overflow-auto rounded-lg bg-gray-900 p-3 text-xs leading-relaxed text-gray-100">
          {data ? data.csv || '(empty)' : 'Loading…'}
        </pre>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            disabled={!data}
            className={btnSecondary}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(data!.csv);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              } catch {
                setError('Could not copy. Select the text and copy it instead.');
              }
            }}
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
          <button type="button" disabled={!data} className={btnPrimary} onClick={() => downloadText(data!.filename || 'payouts.csv', data!.csv)}>
            Download
          </button>
        </div>
      </div>
    </Modal>
  );
}
