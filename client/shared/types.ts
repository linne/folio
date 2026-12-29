export type Media = "ebook" | "audiobook";
export type Filter = Media | "all";
export type Preferences = {
  audio: boolean;
  find: boolean;
  language: "en" | "de" | "any";
  ebook: "epub" | "pdf";
  audiobook: "m4b" | "mp3";
};
export type Item = {
  id: string;
  title: string;
  author: string;
  media: Media;
  format: string;
};
export type Edition = Item & {
  narrator?: string;
  duration?: number;
  handle: string;
  source: string;
  language: string;
  size: number;
  free: boolean;
  book?: string;
};
export type Results = { rows: Edition[]; partial: boolean };
export type Phase =
  | "checking"
  | "queued"
  | "downloading"
  | "transfer"
  | "importing"
  | "ready"
  | "failed"
  | "unknown"
  | "unverified"
  | "attention";
export type Job = Item & {
  phase: Phase;
  created: number;
  updated: number;
  progress?: number;
  mine: boolean;
  book?: string;
  reason?: string;
  code?: string;
  dismissed?: boolean;
  prepareKindle?: boolean;
  alternatives?: import("./v2/ranker.ts").EditionCandidate[];
  priorBook?: string;
};
export type Integrations = {
  prefs: Preferences;
  available?: Pick<Preferences, "find" | "audio">;
  count: number;
  audioChecked: number;
  audioError: boolean;
  shelfError: boolean;
  audioRevision: string;
  revision: string;
  jobs: Job[];
  key: string;
  subscribed: boolean;
  syncing: boolean;
};
