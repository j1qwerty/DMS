import type { FileScan } from '../../types';

interface StudioBuildBlockerLinksProps {
  message: string;
  scans: readonly FileScan[];
  onOpenPage: (scanId: string) => void;
}

/** Adds page actions only for source identities that match the loaded workspace. */
export function StudioBuildBlockerLinks({
  message,
  scans,
  onOpenPage,
}: StudioBuildBlockerLinksProps) {
  const linkedScans = new Map<string, FileScan>();
  const pattern = /Cannot build PDF: approved scan #(\d+) \(sheet (\d+), version (\d+)\)/g;

  for (const match of message.matchAll(pattern)) {
    const [, id, pageNo, version] = match;
    const scan = scans.find(
      (candidate) =>
        candidate.id === id &&
        String(candidate.pageNo) === pageNo &&
        String(candidate.version) === version,
    );
    if (scan) linkedScans.set(scan.id, scan);
  }

  if (linkedScans.size === 0) return null;

  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {[...linkedScans.values()].map((scan) => (
        <button
          key={scan.id}
          type="button"
          className="focus-ring rounded-md border border-current/25 px-2 py-1 text-xs font-semibold underline underline-offset-2 hover:bg-black/5 dark:hover:bg-white/5"
          aria-label={`Open Studio page ${scan.pageNo}, version ${scan.version}`}
          onClick={() => onOpenPage(scan.id)}
        >
          Open page {scan.pageNo} · v{scan.version}
        </button>
      ))}
    </div>
  );
}
