export type Sort = "newest" | "title" | "author" | "rating";
export type Format = { format: string; file: string; size?: number };
export type Book = {
  id: string;
  title: string;
  series?: string;
  seriesIndex?: number;
  availableFormats?: string[];
  audiobookUrl?: string;
  media?: "audiobook";
  duration?: number;
  narrator?: string;
  authors: string[];
  cover?: string;
  summary?: string;
  formats: Format[];
  rating: number | null;
  ratingCount?: number | null;
  observed?: number;
  source?: string;
  isbn?: string;
  goodreads?: string;
  lookupRevision?: string;
  lookupEligible?: boolean;
};
export type Page = {
  books: Book[];
  total: number;
  rated?: number;
  next?: string;
  revision?: string;
};
export function fold(value: string) {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll("ß", "ss")
    .replaceAll("ς", "σ")
    .replace(/\s+/g, " ")
    .trim();
}
export function compare(sort: Sort) {
  const by = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return (a: Book, b: Book) =>
    (sort === "author"
      ? by(fold(a.authors.join(" ")), fold(b.authors.join(" ")))
      : sort === "rating"
        ? (b.rating || 0) - (a.rating || 0)
        : 0) ||
    by(fold(a.title), fold(b.title)) ||
    by(a.id, b.id);
}

export interface DeliveryIssue {
  book: string;
  format: string;
  code: string;
  updated: number;
}
