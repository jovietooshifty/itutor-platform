export default function ComingLater({ title }: { title: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-gray-300 bg-white px-6 py-16 text-center">
      <h2 className="text-lg font-semibold text-fin-navy">{title}</h2>
      <p className="mt-2 text-sm text-gray-500">Coming in a later step.</p>
    </div>
  );
}
