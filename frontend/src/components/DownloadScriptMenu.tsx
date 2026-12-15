import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Download, FileCode, FileText, Printer } from 'lucide-react';
import type { DebateScript } from '../utils/debateScript';
import {
  SCRIPT_MIME_TYPES,
  buildMarkdownScript,
  buildPlainTextScript,
  buildScriptFilename,
  downloadScriptFile,
} from '../utils/debateScript';

interface DownloadScriptMenuProps {
  script: DebateScript;
}

/**
 * Compact export menu for the transcript header.
 *
 * PDF uses the browser's native print dialog with the dedicated
 * `DebateScriptPrint` layout, so no PDF library or external service is needed.
 * TXT and Markdown are generated and downloaded entirely in the browser.
 */
export function DownloadScriptMenu({ script }: DownloadScriptMenuProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canExport = script.hasContent;

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const handleTextDownload = (format: 'txt' | 'md') => {
    if (!canExport) return;
    const content =
      format === 'md' ? buildMarkdownScript(script) : buildPlainTextScript(script);
    downloadScriptFile(
      buildScriptFilename(script.topic, script.generatedAt, format),
      SCRIPT_MIME_TYPES[format],
      content
    );
    setOpen(false);
  };

  const handlePrint = () => {
    if (!canExport) return;
    setOpen(false);

    // Browsers use document.title as the default PDF filename.
    const previousTitle = document.title;
    document.title = buildScriptFilename(script.topic, script.generatedAt, 'pdf').replace(
      /\.pdf$/i,
      ''
    );

    let restored = false;
    const restoreTitle = () => {
      if (restored) return;
      restored = true;
      document.title = previousTitle;
      window.removeEventListener('afterprint', restoreTitle);
      window.removeEventListener('focus', restoreTitle);
    };

    window.addEventListener('afterprint', restoreTitle);
    window.addEventListener('focus', restoreTitle);
    window.setTimeout(restoreTitle, 60_000);

    window.print();
  };

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((previous) => !previous)}
        disabled={!canExport}
        aria-haspopup="menu"
        aria-expanded={open}
        title={
          canExport
            ? 'Download the complete debate as PDF, text, or Markdown'
            : 'No debate content to export yet'
        }
        className="inline-flex items-center gap-1 rounded-sm border border-[#d6d3cd] bg-white px-2.5 py-1 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-50 hover:text-gray-900 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Download className="h-3 w-3" />
        <span>Download Debate Script</span>
        <ChevronDown
          className={`h-3 w-3 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Download debate script"
          className="absolute right-0 z-20 mt-1 w-72 overflow-hidden rounded-sm border border-[#d6d3cd] bg-white shadow-lg"
        >
          <div className="border-b border-[#e5e2dc] bg-[#f8f7f4] px-3 py-2 text-[10px] font-semibold uppercase tracking-wider text-gray-500">
            Export Debate Script
          </div>

          <button
            type="button"
            role="menuitem"
            onClick={handlePrint}
            className="flex w-full items-start gap-2.5 px-3 py-2.5 text-left hover:bg-[#f8f7f4]"
          >
            <Printer className="mt-0.5 h-4 w-4 shrink-0 text-gray-600" />
            <span className="min-w-0">
              <span className="block text-xs font-semibold text-gray-900">
                PDF (print)
              </span>
              <span className="mt-0.5 block text-[11px] leading-snug text-gray-500">
                Opens the print dialog — choose “Save as PDF”.
              </span>
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => handleTextDownload('txt')}
            className="flex w-full items-start gap-2.5 border-t border-[#f0eee9] px-3 py-2.5 text-left hover:bg-[#f8f7f4]"
          >
            <FileText className="mt-0.5 h-4 w-4 shrink-0 text-gray-600" />
            <span className="min-w-0">
              <span className="block text-xs font-semibold text-gray-900">
                Plain Text (.txt)
              </span>
              <span className="mt-0.5 block text-[11px] leading-snug text-gray-500">
                Portable transcript with numbered references.
              </span>
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => handleTextDownload('md')}
            className="flex w-full items-start gap-2.5 border-t border-[#f0eee9] px-3 py-2.5 text-left hover:bg-[#f8f7f4]"
          >
            <FileCode className="mt-0.5 h-4 w-4 shrink-0 text-gray-600" />
            <span className="min-w-0">
              <span className="block text-xs font-semibold text-gray-900">
                Markdown (.md)
              </span>
              <span className="mt-0.5 block text-[11px] leading-snug text-gray-500">
                Headings, tables, and clickable citations.
              </span>
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
