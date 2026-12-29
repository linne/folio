import type { Book } from "../shared/model.ts";
import type { Volume, Kind } from "../shared/v2/domain.ts";
import type { EditionCandidate } from "../shared/v2/ranker.ts";

// Only the reviewed sample assets have downloadable URLs. Editions, durations
// and sizes are fictional metadata for the interactive acquisition preview.
const narrators = [
  "Nadia Finch",
  "Miles Finch",
  "Hana Mori",
  "Claire Vance",
  "Luca Serrat",
  "Julian Mercer",
  "Nadia Finch",
  "Hana Mori",
  "Miles Finch",
  "Claire Vance",
  "Julian Mercer",
  "Arthur Pendelton",
];
const minutes = [702, 364, 407, 730, 296, 329, 495, 506, 371, 472, 605, 558];
const pages = [416, 264, 302, 384, 216, 168, 342, 224, 298, 312, 251, 336];
const newest = [1, 4, 10, 3, 2, 8, 5, 6, 11, 9];
function editions(book: Book, kind: Kind, i: number): EditionCandidate[] {
  const list: EditionCandidate[] = [];
  function add(
    format: string,
    mb: number,
    other: Partial<EditionCandidate> = {},
  ) {
    const id = book.id + "-" + kind + "-" + list.length;
    list.push({
      id,
      mediaType: kind,
      format,
      language: "en",
      sizeBytes: Math.round(mb * 1048576),
      rawFilename: id + "." + format,
      sourceConfidence: 0.95,
      ...other,
    });
  }
  if (kind === "audiobook") {
    add("m4b", i === 11 ? 312 : 210 + i * 17, {
      durationSeconds: minutes[i] * 60,
      narrator: narrators[i],
    });
    add("mp3", 420 + i * 9, {
      durationSeconds: minutes[i] * 60,
      narrator: narrators[i],
    });
  } else {
    if (book.formats.some((f) => f.format === "epub"))
      add("epub", i === 6 ? 2.4 : 1.5 + i * 0.3);
    if (i === 6 || i === 7 || i === 10)
      add("epub", 18.4, { isIllustrated: true });
    if (i === 6 || book.formats.some((f) => f.format === "pdf"))
      add("pdf", 14.2, { label: "PDF", sourceConfidence: 0.78 });
  }
  return list;
}
export function prepare(samples: Book[]): Volume[] {
  return samples.flatMap((b, i) =>
    (["ebook", "audiobook"] as const).map((kind) => {
      const audio = kind === "audiobook",
        rank = newest.indexOf(i + 1);
      const owned = rank !== -1 && (i === 0 || audio === (i === 7 || i === 10));
      return {
        ...b,
        id: b.id + (audio ? "-audio" : ""),
        workId: b.id,
        availableFormats: audio ? ["m4b"] : b.formats.map((f) => f.format),
        kind,
        cover: "/demo-data/" + b.cover,
        media: audio ? ("audiobook" as const) : undefined,
        formats: audio
          ? []
          : b.formats.map((f) => ({ ...f, file: "/demo-data/" + f.file })),
        duration: audio ? minutes[i] * 60 : undefined,
        narrator: audio ? narrators[i] : undefined,
        year: rank === -1 ? 2025 : 2024 - (i % 4),
        pages: audio ? undefined : pages[i],
        added: owned ? newest.length - rank : undefined,
        editions: editions(b, kind, i),
      };
    }),
  );
}
