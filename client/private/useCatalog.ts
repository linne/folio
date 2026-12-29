import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Book, Page } from "../shared/model";
import { api, message, RequestError } from "./api";
import { library } from "./collection";

export function useCatalog(revision: string) {
  const [items, setItems] = useState<Book[]>([]);
  const [loading, busy] = useState(true),
    [error, fail] = useState("");
  const [retry, reload] = useState(0);
  const [inspectId, inspect] = useState<string>(),
    [detail, setDetail] = useState<Book>();
  const [detailError, problem] = useState(""),
    [attempt, again] = useState(0);
  const complete = useRef(false);
  useEffect(() => {
    const ctrl = new AbortController();
    const { signal } = ctrl;
    busy(true);
    fail("");
    async function load() {
      for (let tries = 0; tries < 3; tries++) {
        try {
          const all: Book[] = [];
          let after: string | undefined;
          do {
            const page: Page = await api(
              "books?sort=newest" +
                (after ? "&after=" + encodeURIComponent(after) : ""),
              "GET",
              undefined,
              signal,
            );
            if (signal.aborted) return;
            all.push(...page.books);
            if (!complete.current && !after && page.next) setItems([...all]);
            after = page.next;
          } while (after);
          complete.current = true;
          setItems(all);
          return;
        } catch (e) {
          if (signal.aborted) return;
          if (e instanceof RequestError && e.status === 409 && tries < 2)
            continue;
          fail(message(e));
          return;
        }
      }
    }
    load().finally(() => {
      if (!signal.aborted) busy(false);
    });
    return () => ctrl.abort();
  }, [revision, retry]);
  useEffect(() => {
    const ctrl = new AbortController();
    problem("");
    if (!inspectId || inspectId.startsWith("offer-")) return;
    api<Book>("books/" + inspectId, "GET", undefined, ctrl.signal).then(
      (book) => {
        if (!ctrl.signal.aborted) setDetail(book);
      },
      (e) => {
        if (!ctrl.signal.aborted) {
          setDetail(undefined);
          problem(message(e));
        }
      },
    );
    return () => ctrl.abort();
  }, [inspectId, attempt, revision]);
  const books = useMemo(() => library(items), [items]);
  const volumes = useMemo(() => {
    if (!detail || inspectId !== detail.id) return books;
    return books.map((b) =>
      b.id === inspectId ? { ...b, ...detail, detailLoaded: true } : b,
    );
  }, [books, detail, inspectId]);
  // The lookup response already contains the committed score. Publish it
  // to the detail and shelf together before the revision refresh completes.
  const applyRating = useCallback((book: Book) => {
    setDetail((old) => (old?.id === book.id ? book : old));
    setItems((old) =>
      old.map((b) => (b.id === book.id ? { ...b, rating: book.rating } : b)),
    );
  }, []);
  const refresh = useCallback(() => reload((n) => n + 1), []);
  return {
    books,
    volumes,
    loading,
    error,
    inspect,
    applyRating,
    detailError,
    retryDetail: () => again((n) => n + 1),
    refresh,
  };
}
