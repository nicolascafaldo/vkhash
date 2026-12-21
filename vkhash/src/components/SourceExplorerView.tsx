import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, FileCode2, Search } from 'lucide-react';
import { CPP_PROJECT_FILES, PROJECT_STATS, type ProjectFile } from '../data/cppProject';
import { triggerFileDownload } from '../utils/tarBuilder';
import { CodeViewer } from './CodeViewer';

interface SourceExplorerViewProps {
  onDownloadArchive: () => void;
}

const CATEGORIES: ProjectFile['category'][] = [
  'Vulkan GPU',
  'Core C++',
  'CLI & Engine',
  'Build & Docs',
];

export const SourceExplorerView: React.FC<SourceExplorerViewProps> = ({
  onDownloadArchive,
}) => {
  const [selectedPath, setSelectedPath] = useState<string>(CPP_PROJECT_FILES[0].path);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [copied, setCopied] = useState<boolean>(false);

  const selectedFile = useMemo(
    () => CPP_PROJECT_FILES.find((f) => f.path === selectedPath) ?? CPP_PROJECT_FILES[0],
    [selectedPath],
  );

  const filteredFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return CPP_PROJECT_FILES;
    return CPP_PROJECT_FILES.filter(
      (f) =>
        f.path.toLowerCase().includes(q) ||
        f.summary.toLowerCase().includes(q) ||
        f.content.toLowerCase().includes(q),
    );
  }, [searchQuery]);

  const handleCopyFile = async () => {
    try {
      await navigator.clipboard.writeText(selectedFile.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleDownloadSingle = () => {
    const baseName = selectedFile.path.split('/').pop() ?? 'source.txt';
    triggerFileDownload(baseName, selectedFile.content, 'text/plain;charset=utf-8');
  };

  const lineCount = selectedFile.content.split('\n').length;

  return (
    <div className="flex flex-col h-[calc(100vh-112px)] min-h-[620px] border border-slate-800 rounded-lg bg-[#111827] overflow-hidden">
      {/* Explorer toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 border-b border-slate-800 bg-[#0E1420]">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-100 truncate">
            Linux C++20 &amp; Vulkan Source Tree
          </h2>
          <p className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
            {PROJECT_STATS.totalFiles} files
            <span className="mx-2 text-slate-600">·</span>
            {PROJECT_STATS.totalLines.toLocaleString()} lines
            <span className="mx-2 text-slate-600">·</span>
            {PROJECT_STATS.externalDeps}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search code or files..."
              className="w-56 pl-8 pr-3 py-1.5 text-xs rounded-md bg-[#0B0F17] border border-slate-800 text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-amber-500/70"
            />
          </div>

          <button
            type="button"
            onClick={onDownloadArchive}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md bg-amber-500 text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export vkhash.tar</span>
          </button>
        </div>
      </div>

      {/* Main split: File tree + Code viewer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 flex-1 min-h-0">
        {/* File Tree */}
        <aside className="lg:col-span-3 border-b lg:border-b-0 lg:border-r border-slate-800 bg-[#0D131F] overflow-y-auto p-3">
          {filteredFiles.length === 0 ? (
            <div className="p-4 text-xs text-slate-500">
              No source files match "{searchQuery}".
            </div>
          ) : (
            CATEGORIES.map((category) => {
              const items = filteredFiles.filter((f) => f.category === category);
              if (items.length === 0) return null;
              return (
                <div key={category} className="mb-4 last:mb-0">
                  <div className="px-2.5 py-1 text-[11px] font-semibold text-slate-500 tracking-wide">
                    {category}
                  </div>
                  <ul className="mt-1 space-y-0.5">
                    {items.map((file) => {
                      const active = file.path === selectedFile.path;
                      const fileLines = file.content.split('\n').length;
                      return (
                        <li key={file.path}>
                          <button
                            type="button"
                            onClick={() => setSelectedPath(file.path)}
                            className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-md text-left text-xs transition-colors cursor-pointer ${
                              active
                                ? 'bg-slate-800/90 text-amber-300 font-medium'
                                : 'text-slate-300 hover:bg-slate-800/40 hover:text-slate-100'
                            }`}
                          >
                            <span className="inline-flex items-center gap-2 min-w-0">
                              <FileCode2 className="w-3.5 h-3.5 shrink-0 text-slate-500" />
                              <span className="font-mono truncate">{file.path}</span>
                            </span>
                            <span className="font-mono tabular-nums text-[11px] text-slate-500 shrink-0">
                              {fileLines}L
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })
          )}
        </aside>

        {/* Active File Viewer */}
        <section className="lg:col-span-9 flex flex-col min-h-0">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-800 bg-[#111827]">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-mono font-semibold text-slate-100 truncate">
                  vkhash/{selectedFile.path}
                </span>
                <span className="text-slate-600" aria-hidden="true">·</span>
                <span className="text-slate-400 font-mono tabular-nums whitespace-nowrap">
                  {lineCount} lines
                </span>
                <span className="text-slate-600" aria-hidden="true">·</span>
                <span className="text-slate-400 whitespace-nowrap">
                  {selectedFile.language.toUpperCase()}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1 truncate">{selectedFile.summary}</p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopyFile}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 bg-slate-800/60 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copied' : 'Copy File'}</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadSingle}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 bg-slate-800/60 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Save File</span>
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-0">
            <CodeViewer file={selectedFile} searchQuery={searchQuery} />
          </div>
        </section>
      </div>
    </div>
  );
};
