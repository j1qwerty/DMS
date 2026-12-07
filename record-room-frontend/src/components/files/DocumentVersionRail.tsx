import { ArrowsDownUp, FilePdf, PencilSimple, Trash } from '@phosphor-icons/react';
import { Link } from 'react-router-dom';
import { describePageCount, formatDocumentSize } from '../../lib/document';
import {
  documentVersionKey,
  documentVersionSourceLabel,
  type UnifiedDocumentVersion,
} from '../../lib/studioDraft';
import { cn } from '../../lib/utils';
import { Badge } from '../ui/Badge';
import { RowMenu, menuItemClass } from './RowMenu';

interface VersionActions {
  studioHref?: string;
  onCompress?: () => void;
  onDelete?: () => void;
}

export function DocumentVersionActions({
  filename,
  studioHref,
  onCompress,
  onDelete,
}: VersionActions & { filename: string }) {
  if (!studioHref && !onCompress && !onDelete) return null;

  return (
    <RowMenu label={`Actions for ${filename}`} className="size-8 shrink-0 border-transparent">
      {(close) => (
        <>
          {studioHref && (
            <Link role="menuitem" to={studioHref} onClick={close} className={menuItemClass}>
              <PencilSimple size={16} /> Edit in Studio
            </Link>
          )}
          {onCompress && (
            <button
              type="button"
              role="menuitem"
              className={menuItemClass}
              onClick={() => {
                close();
                onCompress();
              }}
            >
              <ArrowsDownUp size={16} /> Compress a copy
            </button>
          )}
          {onDelete && (
            <button
              type="button"
              role="menuitem"
              className={cn(menuItemClass, 'text-[var(--rr-danger)]')}
              onClick={() => {
                close();
                onDelete();
              }}
            >
              <Trash size={16} /> Delete version
            </button>
          )}
        </>
      )}
    </RowMenu>
  );
}

export function DocumentVersionRail({
  versions,
  selectedKey,
  defaultKey,
  onSelect,
  actionsFor,
  draftHref,
  selectionPrompt,
}: {
  versions: UnifiedDocumentVersion[];
  selectedKey: string;
  defaultKey?: string;
  onSelect: (key: string) => void;
  actionsFor: (version: UnifiedDocumentVersion) => VersionActions;
  draftHref?: string;
  selectionPrompt?: string;
}) {
  return (
    <aside
      aria-label="Document versions"
      className="min-w-0 self-start rounded-xl border border-base bg-[var(--rr-surface)]"
    >
      <div className="flex items-center justify-between gap-2 border-b border-base px-4 py-3">
        <h2 className="text-sm font-semibold">Versions</h2>
        <span className="muted text-xs tabular-nums">{versions.length}</span>
      </div>
      {draftHref && (
        <Link
          to={draftHref}
          className="focus-ring flex items-center gap-2 border-b border-base px-4 py-2 text-xs font-semibold text-accent"
        >
          <PencilSimple size={15} /> Resume Studio draft
        </Link>
      )}
      {!selectedKey && selectionPrompt && (
        <p role="status" className="muted border-b border-base px-4 py-3 text-xs leading-4">
          {selectionPrompt}
        </p>
      )}
      <ul className="divide-y divide-[var(--rr-border)] lg:max-h-[calc(100dvh-16rem)] lg:overflow-y-auto">
        {versions.map((version) => {
          const key = documentVersionKey(version);
          const selected = key === selectedKey;
          const isDefault = key === defaultKey;
          const source = documentVersionSourceLabel(version);
          const accessibleSourceLabel = `${selected ? 'Selected source' : 'Select source'}: ${source}, ${version.filename}, ${version.versionLabel}${isDefault ? ', default approved source' : ''}`;
          const pageCount = version.pageCount ? describePageCount(version.pageCount) : '';
          const meta = [source, version.versionLabel, pageCount].filter(Boolean).join(' · ');
          const derivative = version.rawDeriv;
          return (
            <li
              key={key}
              className={cn(
                'flex min-w-0 items-start gap-1 border-l-2 py-1 pl-1 pr-2',
                selected ? 'border-l-[var(--rr-accent)] bg-accent-soft' : 'border-l-transparent',
              )}
            >
              <div className="min-w-0 flex-1">
                <button
                  type="button"
                  aria-current={selected ? 'true' : undefined}
                  aria-label={accessibleSourceLabel}
                  onClick={() => onSelect(key)}
                  className="focus-ring flex w-full min-w-0 items-start gap-2.5 rounded-md px-2.5 py-2 text-left hover:bg-[var(--rr-surface-2)]"
                >
                  <FilePdf
                    size={19}
                    weight={selected ? 'fill' : 'regular'}
                    className={cn('mt-0.5 shrink-0', selected ? 'text-accent' : 'muted')}
                  />
                  <span className="min-w-0">
                    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                      <span
                        className="min-w-0 flex-1 break-words text-sm font-semibold"
                        title={version.filename}
                      >
                        {version.filename}
                      </span>
                      {selected && (
                        <span className="shrink-0 rounded-full bg-[var(--rr-accent-fill)] px-2 py-0.5 text-[10px] font-semibold leading-4 text-white">
                          Selected
                        </span>
                      )}
                      {isDefault && (
                        <span
                          title="Newest approved source selected automatically when no source is specified"
                          className="shrink-0 rounded-full border border-base px-2 py-0.5 text-[10px] font-semibold leading-4"
                        >
                          Default
                        </span>
                      )}
                    </span>
                    <span className="muted mt-0.5 block break-words text-xs leading-4">{meta}</span>
                    <span className="muted mt-0.5 block text-xs">
                      {new Date(version.updatedAt).toLocaleDateString()}
                      {version.sizeBytes ? ` · ${formatDocumentSize(version.sizeBytes)}` : ''}
                    </span>
                    {version.rawDeriv?.compressedFrom && (
                      <span
                        className="muted mt-1 block truncate text-xs"
                        title={`Compressed from ${version.rawDeriv.compressedFrom}${version.rawDeriv.savedPercent === undefined ? '' : ` · ${version.rawDeriv.savedPercent}% smaller`}`}
                      >
                        Compressed from {version.rawDeriv.compressedFrom}
                        {version.rawDeriv.savedPercent === undefined
                          ? ''
                          : ` · ${version.rawDeriv.savedPercent}% smaller`}
                      </span>
                    )}
                    {derivative && (
                      <span className="muted mt-1 block text-xs">
                        {textLayerLabel(derivative.textLayerOutcome, derivative.includesOcrText)}
                      </span>
                    )}
                    {version.reviewNote && (
                      <span
                        className="muted mt-1 block truncate text-xs"
                        title={`Review note: ${version.reviewNote}`}
                      >
                        Review note: {version.reviewNote}
                      </span>
                    )}
                    {version.source === 'derivative' && version.status !== 'Approved' && (
                      <span className="mt-1.5 block">
                        <Badge tone={version.status === 'Rejected' ? 'danger' : 'warning'}>
                          {version.status}
                        </Badge>
                      </span>
                    )}
                  </span>
                </button>
                {derivative?.provenance && (
                  <details className="muted px-2.5 pb-2 text-xs">
                    <summary className="focus-ring inline-flex cursor-pointer rounded-sm font-medium">
                      Source and text provenance
                    </summary>
                    <span className="mt-1 block break-all">
                      {provenanceSourceLabel(derivative.provenance)}
                      {derivative.provenance.sourceSha256
                        ? ` · SHA-256 ${derivative.provenance.sourceSha256}`
                        : ''}
                    </span>
                    <ul className="mt-1 space-y-1 pl-3">
                      {derivative.provenance.pages.map((page) => (
                        <li key={page.outputPage}>
                          Output page {page.outputPage}
                          {page.scanId === undefined ? '' : ` · scan #${page.scanId}`}
                          {page.scanVersion === undefined ? '' : ` v${page.scanVersion}`}
                          {page.scanPageNo === undefined ? '' : ` · sheet ${page.scanPageNo}`}
                          {page.sourceVariant ? ` · ${page.sourceVariant}` : ''}
                          {page.sourceSettings ? ` · ${page.sourceSettings}` : ''}
                          {page.ocrRevision === undefined
                            ? ''
                            : ` · OCR revision ${page.ocrRevision}`}
                          {` · ${page.textSource} → ${page.textOutcome}`}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
              <DocumentVersionActions filename={version.filename} {...actionsFor(version)} />
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

function textLayerLabel(outcome: string | undefined, includesText: boolean): string {
  switch (outcome) {
    case 'searchable':
      return 'Searchable text included';
    case 'partially_searchable':
      return 'Text included on some pages';
    case 'image_only_glyph_fallback':
      return 'Image only · text omitted after font fallback';
    case 'image_only_no_text':
      return 'Image only · no source text available';
    case 'unknown':
      return 'Searchability not measured in demo mode';
    default:
      return includesText ? 'Searchable text included' : 'Searchability not recorded';
  }
}

function provenanceSourceLabel(
  provenance: NonNullable<NonNullable<UnifiedDocumentVersion['rawDeriv']>['provenance']>,
): string {
  if (provenance.sourceKind === 'approved_scan_pages') return 'Approved Studio scan pages';
  const version = provenance.sourceVersion === undefined ? '' : ` v${provenance.sourceVersion}`;
  const id = provenance.sourceId === undefined ? '' : ` #${provenance.sourceId}`;
  return `${provenance.sourceKind}${id}${version}`;
}
