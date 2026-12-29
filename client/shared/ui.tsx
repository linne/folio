import { useEffect, useRef, useState, type ReactNode } from "react";
import { Star, X } from "lucide-react";
import type { Book, Format } from "./model";
export function Mark() {
  return (
    <svg
      viewBox="0 0 28 26"
      className="mark"
      aria-hidden="true"
      fill="currentColor"
    >
      <rect width="6" y="1" height="24" rx="1.7" />
      <rect x="8" y="5" width="5" height="20" rx="1.5" />
      <rect
        x="14"
        y="2"
        width="5.5"
        height="24"
        rx=".7"
        transform="rotate(-17 14 2)"
      />
    </svg>
  );
}
export function Brand() {
  return (
    <div className="brand">
      <Mark />
      Folio
    </div>
  );
}
export function Demo() {
  return (
    <span
      className="demo"
      aria-label="Demo. Fictional books and ratings. Nothing is sent."
      title="Fictional books and ratings. Nothing is sent."
    >
      Demo
    </span>
  );
}
export function Rating({ book, demo = false }: { book: Book; demo?: boolean }) {
  if (!book.rating) return null;
  const value = book.rating.toFixed(2);
  return (
    <span className="rating">
      <Star aria-hidden size={15} strokeWidth={0} fill="currentColor" />
      <span className="sr">
        {demo ? "Sample rating" : "Goodreads average"}{" "}
      </span>
      {value}
      <span className="sr"> out of 5</span>
    </span>
  );
}
export function Cover({
  book,
  hero = false,
  priority = false,
}: {
  book: Book;
  hero?: boolean;
  priority?: boolean;
}) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [book.cover]);
  return (
    <span className="cover" aria-hidden>
      {book.cover && !broken ? (
        <img
          alt=""
          src={book.cover}
          loading={hero || priority ? "eager" : "lazy"}
          decoding="async"
          onError={() => setBroken(true)}
        />
      ) : (
        <span className="paper">
          <span>{book.title}</span>
          <small>{book.authors.join(", ")}</small>
        </span>
      )}
    </span>
  );
}
export function Modal({
  label,
  close,
  children,
  kind = "",
}: {
  label: string;
  close: () => void;
  children: ReactNode;
  kind?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      aria-label={label}
      ref={ref}
      className={"sheet private-sheet " + kind}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div>
        <header>
          <h2>{label}</h2>
          <button className="icon close" aria-label="Close" onClick={close}>
            <X />
          </button>
        </header>
        <div className="sheet-body">{children}</div>
      </div>
    </dialog>
  );
}
export type DeliveryProps = { book: Book; format: Format; close: () => void };
export function Sheet({
  book,
  format,
  close,
  children,
}: DeliveryProps & { children: ReactNode }) {
  return (
    <Modal label="Send to Kindle" close={close}>
      <div className="sheetBook">
        <Cover book={book} />
        <div>
          <strong>{book.title}</strong>
          <div className="muted">
            {book.authors.join(", ")} · {format.format.toUpperCase()}
          </div>
        </div>
      </div>
      {children}
    </Modal>
  );
}
export function Problem({
  message,
  retry,
  label = "Retry",
}: {
  message: string;
  retry: () => void;
  label?: string;
}) {
  return (
    <section className="problem" role="alert">
      <Mark />
      <h2>{message}</h2>
      <button className="link" onClick={retry}>
        {label}
      </button>
    </section>
  );
}
