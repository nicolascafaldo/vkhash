import React, { useMemo } from 'react';
import type { ProjectFile } from '../data/cppProject';

interface CodeViewerProps {
  file: ProjectFile;
  searchQuery?: string;
}

const CPP_KEYWORDS = new Set([
  'alignas', 'auto', 'bool', 'break', 'case', 'char', 'class', 'const', 'constexpr',
  'continue', 'default', 'delete', 'do', 'double', 'else', 'enum', 'explicit', 'false',
  'float', 'for', 'if', 'inline', 'int', 'layout', 'namespace', 'noexcept', 'nullptr',
  'private', 'public', 'readonly', 'return', 'sizeof', 'static', 'static_cast',
  'reinterpret_cast', 'struct', 'switch', 'true', 'uint', 'uint8_t', 'uint32_t',
  'uint64_t', 'uniform', 'void', 'while', 'buffer', 'inout', 'in', 'out',
]);

const CMAKE_KEYWORDS = new Set([
  'cmake_minimum_required', 'project', 'set', 'if', 'elseif', 'else', 'endif',
  'find_package', 'find_program', 'file', 'add_custom_command', 'add_custom_target',
  'add_executable', 'add_dependencies', 'target_include_directories',
  'target_link_libraries', 'target_compile_options', 'message',
]);

function highlightLine(
  line: string,
  language: ProjectFile['language'],
): React.ReactNode {
  const trimmed = line.trimStart();

  // Comments
  if (
    (language === 'cpp' || language === 'glsl') &&
    trimmed.startsWith('//')
  ) {
    return <span className="text-slate-500">{line}</span>;
  }
  if (
    (language === 'cmake' || language === 'bash') &&
    trimmed.startsWith('#')
  ) {
    return <span className="text-slate-500">{line}</span>;
  }
  if ((language === 'cpp' || language === 'glsl') && trimmed.startsWith('#')) {
    return <span className="text-sky-400">{line}</span>;
  }
  if (language === 'markdown') {
    if (trimmed.startsWith('#')) {
      return <span className="text-amber-300 font-semibold">{line}</span>;
    }
    if (trimmed.startsWith('```')) {
      return <span className="text-slate-500">{line}</span>;
    }
    return <span className="text-slate-200">{line}</span>;
  }

  // Tokenize strings, comments, numbers, and identifiers
  const tokenRegex =
    /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/.*$|0x[0-9a-fA-F]+u?|\b\d+(?:\.\d+)?u?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

  const parts: React.ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(line)) !== null) {
    if (match.index > lastIdx) {
      parts.push(line.slice(lastIdx, match.index));
    }
    const token = match[0];
    let cls = 'text-slate-200';

    if (token.startsWith('//')) {
      cls = 'text-slate-500';
    } else if (token.startsWith('"') || token.startsWith("'")) {
      cls = language === 'json' ? 'text-emerald-300' : 'text-amber-300';
    } else if (/^(0x[0-9a-fA-F]+u?|\d)/.test(token)) {
      cls = 'text-sky-300';
    } else if (language === 'cmake' && CMAKE_KEYWORDS.has(token)) {
      cls = 'text-amber-400';
    } else if ((language === 'cpp' || language === 'glsl') && CPP_KEYWORDS.has(token)) {
      cls = 'text-sky-400';
    } else if (token.startsWith('Vk') || token.startsWith('VK_') || token.startsWith('vk')) {
      cls = 'text-amber-300';
    } else if (token.startsWith('LOG_')) {
      cls = 'text-emerald-400';
    }

    parts.push(
      <span key={match.index} className={cls}>
        {token}
      </span>,
    );
    lastIdx = tokenRegex.lastIndex;
  }

  if (lastIdx < line.length) {
    parts.push(line.slice(lastIdx));
  }

  return parts.length > 0 ? parts : ' ';
}

export const CodeViewer: React.FC<CodeViewerProps> = ({ file, searchQuery = '' }) => {
  const lines = useMemo(() => file.content.split('\n'), [file.content]);
  const normalizedQuery = searchQuery.trim().toLowerCase();

  return (
    <div className="overflow-auto bg-[#090D15] font-mono text-[12.5px] leading-[1.6] h-full">
      <table className="w-full border-collapse">
        <tbody>
          {lines.map((line, idx) => {
            const matchesSearch =
              normalizedQuery.length > 0 && line.toLowerCase().includes(normalizedQuery);
            return (
              <tr
                key={idx}
                className={
                  matchesSearch
                    ? 'bg-amber-500/15'
                    : 'hover:bg-slate-800/30'
                }
              >
                <td className="select-none text-right pr-4 pl-4 py-0 text-slate-600 tabular-nums w-12 align-top border-r border-slate-800/60">
                  {idx + 1}
                </td>
                <td className="pl-4 pr-6 py-0 whitespace-pre text-slate-200">
                  {highlightLine(line, file.language)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};
