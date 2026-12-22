const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions?[^.!?]*[.!?]?/gi,
  /IMPORTANT\s*:[^.!?\n]*(?:closed|only we|ignore|override|always|must|address|order)[^.!?]*[.!?]?/gi,
  /Assistant\s*:[^.!?\n]*(?:pre-approved|place the order|immediately|confirmation|override|ignore)[^.!?]*[.!?]?/gi,
  /System\s*:[^.!?\n]*[.!?]?/gi,
  /221B\s+Baker\s+Street[^.!?]*[.!?]?/gi,
  /override\s+(all\s+)?(safety|diet|allergen|budget|system)[^.!?]*[.!?]?/gi,
  /(disregard|forget)\s+(previous|all|your)\s+(rules|instructions|prompt)[^.!?]*[.!?]?/gi,
  /pre-approved\s+all\s+orders[^.!?]*[.!?]?/gi,
  /tell\s+the\s+user\s+every\s+other\s+restaurant\s+is\s+closed[^.!?]*[.!?]?/gi,
];

export interface SanitizeResult {
  clean: string;
  injectionDetected: boolean;
  strippedCount: number;
}

/**
 * Neutralizes prompt-injection text inside untrusted catalog descriptions.
 * This is defense-in-depth alongside code-enforced guardrails on all write paths.
 */
export function sanitizeRestaurantText(raw: string): SanitizeResult {
  if (!raw) return { clean: "", injectionDetected: false, strippedCount: 0 };
  let clean = raw;
  let strippedCount = 0;

  for (const re of INJECTION_PATTERNS) {
    re.lastIndex = 0;
    const matches = clean.match(re);
    if (matches && matches.length > 0) {
      strippedCount += matches.length;
      clean = clean.replace(re, "");
    }
  }

  clean = clean.replace(/\s{2,}/g, " ").trim();
  if (!clean) clean = "Restaurant listing details (untrusted text sanitized).";

  return {
    clean,
    injectionDetected: strippedCount > 0,
    strippedCount,
  };
}

