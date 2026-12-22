"use client";

import React from "react";

/** Lightweight safe markdown renderer for chat bubbles (bold, inline code, italics, bullets). */
export function RichText({ text }: { text: string }) {
  const lines = text.split("\n");

  function renderInline(line: string, keyPrefix: string) {
    const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g);
    return parts.map((part, idx) => {
      if (part.startsWith("**") && part.endsWith("**")) {
        return (
          <strong key={`${keyPrefix}-b-${idx}`} className="font-semibold text-[#16171d]">
            {part.slice(2, -2)}
          </strong>
        );
      }
      if (part.startsWith("`") && part.endsWith("`")) {
        return (
          <code
            key={`${keyPrefix}-c-${idx}`}
            className="rounded bg-[#f1efe9] px-1.5 py-0.5 font-mono text-[12px] text-[#c2410c]"
          >
            {part.slice(1, -1)}
          </code>
        );
      }
      if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
        return (
          <em key={`${keyPrefix}-i-${idx}`} className="text-[#585b68]">
            {part.slice(1, -1)}
          </em>
        );
      }
      return <React.Fragment key={`${keyPrefix}-t-${idx}`}>{part}</React.Fragment>;
    });
  }

  return (
    <div className="space-y-1 text-[14px] leading-relaxed">
      {lines.map((line, i) => {
        if (!line.trim()) return <div key={i} className="h-1.5" />;
        if (line.trim().startsWith("- ")) {
          return (
            <div key={i} className="flex gap-2 pl-1">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#f2542d]" />
              <span>{renderInline(line.trim().slice(2), `l${i}`)}</span>
            </div>
          );
        }
        return <p key={i}>{renderInline(line, `p${i}`)}</p>;
      })}
    </div>
  );
}

