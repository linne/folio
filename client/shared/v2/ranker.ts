/**
 * Folio v2 — Smart Edition Ranker
 * Deterministic scoring engine enabling 1-tap optimal edition selection
 * and automatic 1-tap fallback ("Try next best edition") on failure.
 */

export type MediaType = "ebook" | "audiobook";

export interface EditionCandidate {
  id: string;
  mediaType: MediaType;
  format: string; // e.g. 'epub', 'pdf', 'azw3', 'mobi', 'm4b', 'mp3'
  language: string; // ISO 639-1 e.g. 'en', 'es', 'fr'
  sizeBytes: number;
  label?: string; // e.g. 'Standard EPUB', 'Illustrated EPUB', 'Unabridged M4B'
  isIllustrated?: boolean;
  isAbridged?: boolean;
  durationSeconds?: number;
  narrator?: string;
  sourceConfidence?: number; // 0..1 optional backend score
  rawFilename?: string; // Hidden behind "Technical details"
  rawSource?: string; // Hidden behind "Technical details"
}

export interface EditionPreferences {
  preferredLanguage: string; // default 'en'
  kindleEmailMaxBytes?: number; // default 25 MB (25 * 1024 * 1024)
  preferIllustrated?: boolean; // default false
  preferredEbookFormat?: string; // default 'epub'
  preferredAudioFormat?: string; // default 'm4b'
}

export interface RankedEdition {
  edition: EditionCandidate;
  score: number;
  displayLabel: string;
  displayReason: string;
  isRecommended: boolean;
}

const DEFAULT_KINDLE_MAX_BYTES = 25 * 1024 * 1024;

export function formatBytes(bytes: number): string {
  if (!bytes || bytes < 0) return "Unknown size";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function buildHumanLabel(ed: EditionCandidate): string {
  if (ed.label) return ed.label;
  const fmt = ed.format.toUpperCase();
  if (ed.mediaType === "audiobook") {
    const abridgement = ed.isAbridged ? "Abridged" : "Unabridged";
    return `${abridgement} ${fmt}`;
  }
  if (ed.isIllustrated) return `Illustrated ${fmt}`;
  return `Standard ${fmt}`;
}

export function rankEditions(
  candidates: EditionCandidate[],
  prefs: EditionPreferences,
  excludeIds: string[] = [],
): RankedEdition[] {
  const excluded = new Set(excludeIds);
  const eligible = candidates.filter((c) => !excluded.has(c.id));
  const targetLang = (prefs.preferredLanguage || "en").toLowerCase();
  const maxKindle = prefs.kindleEmailMaxBytes ?? DEFAULT_KINDLE_MAX_BYTES;

  const scored = eligible.map((ed) => {
    let score = 0;
    const fmt = ed.format.toLowerCase();
    const lang = (ed.language || "").toLowerCase();
    const reasons: string[] = [];

    // 1. Language match is highest priority
    if (targetLang === "any") {
      score += 0;
    } else if (lang === targetLang || lang.startsWith(`${targetLang}-`)) {
      score += 50;
    } else if (!lang || lang === "unknown") {
      score += 10;
    } else {
      score -= 40;
    }

    // 2. Format & compatibility scoring
    if (ed.mediaType === "ebook") {
      const prefFmt = (prefs.preferredEbookFormat || "epub").toLowerCase();
      if (fmt === prefFmt) {
        score += 35;
        reasons.push("Best for Kindle");
      } else if (fmt === "epub") {
        score += 32;
        reasons.push("Best for Kindle");
      } else if (fmt === "azw3" || fmt === "kf8") {
        score += 20;
      } else if (fmt === "pdf") {
        score += 8;
        reasons.push("Fixed layout");
      } else {
        score -= 10;
      }

      // 3. Size & Kindle email compatibility
      if (ed.sizeBytes > 0 && ed.sizeBytes <= maxKindle) {
        score += 15;
      } else if (ed.sizeBytes > maxKindle) {
        score -= 12;
        reasons.push("Larger file");
      }

      // 4. Illustrated handling
      if (ed.isIllustrated) {
        score += prefs.preferIllustrated ? 10 : -6;
      }
    } else {
      // Audiobook scoring
      const prefAudio = (prefs.preferredAudioFormat || "m4b").toLowerCase();
      if (fmt === prefAudio) {
        score += 35;
        reasons.push(fmt === "m4b" ? "Chaptered audio" : "Preferred format");
      } else if (fmt === "m4b") {
        score += 32;
        reasons.push("Chaptered audio");
      } else if (fmt === "mp3") {
        score += 22;
      } else {
        score += 5;
      }

      if (
        ed.sizeBytes > 0 &&
        (ed.sizeBytes < 1048576 || ed.sizeBytes > 2147483648)
      )
        score -= 18;
      if (ed.isAbridged) {
        score -= 25;
        reasons.push("Abridged");
      } else {
        score += 15;
      }
    }

    // 5. Optional backend source confidence
    if (typeof ed.sourceConfidence === "number") {
      score += Math.round(Math.max(0, Math.min(1, ed.sourceConfidence)) * 15);
    }

    return {
      edition: ed,
      score,
      displayLabel: buildHumanLabel(ed),
      displayReason:
        fmt === "pdf"
          ? "Fixed layout"
          : ed.isIllustrated
            ? "Illustrated edition"
            : reasons[0] || formatBytes(ed.sizeBytes),
      isRecommended: false,
    };
  });

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      a.edition.sizeBytes - b.edition.sizeBytes ||
      a.edition.id.localeCompare(b.edition.id),
  );
  if (scored.length > 0) {
    scored[0].isRecommended = true;
  }
  return scored;
}

/**
 * Picks the optimal edition, or the next best fallback when excluding failed edition IDs.
 */
export function selectBestEdition(
  candidates: EditionCandidate[],
  prefs: EditionPreferences,
  failedEditionIds: string[] = [],
): RankedEdition | null {
  const ranked = rankEditions(candidates, prefs, failedEditionIds);
  return ranked.length > 0 ? ranked[0] : null;
}
