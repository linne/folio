import Papa from "papaparse";
export type Row = {
  goodreads: string;
  isbn: string;
  isbn13: string;
  average: string;
};
export const csvMax = 20 * 1024 * 1024;
export function minimize(csv: string): Row[] {
  if (new TextEncoder().encode(csv).length > csvMax)
    throw Error("Choose a CSV under 20 MiB.");
  const parsed = Papa.parse<string[]>(csv.replace(/^\uFEFF/, ""), {
    delimiter: ",",
    skipEmptyLines: "greedy",
  });
  const header = parsed.data.shift()?.map((k) => k.trim()) || [];
  if (
    parsed.errors.length ||
    !header.includes("Average Rating") ||
    !["Book Id", "ISBN", "ISBN13"].some((k) => header.includes(k)) ||
    new Set(header).size !== header.length
  )
    throw Error(
      "Choose a Goodreads export with Average Rating and Book Id or ISBN.",
    );
  return parsed.data.map((cols) => {
    if (cols.length !== header.length)
      throw Error("Check the CSV column count.");
    const read = (name: string) =>
      (cols[header.indexOf(name)] || "").trim().replace(/^="([^"]*)"$/, "$1");
    return {
      goodreads: read("Book Id"),
      isbn: read("ISBN"),
      isbn13: read("ISBN13"),
      average: read("Average Rating"),
    };
  });
}
