import {
  active,
  failed,
  imported,
  completion,
  fallback,
  type Task,
  type Prefs,
  type Volume,
  type StartOptions,
} from "../shared/v2/domain.ts";
import { selectBestEdition } from "../shared/v2/ranker.ts";

export type Queue = {
  jobs: Task[];
  ready?: Task;
  announcement: string;
  failNext?: Task["failure"];
};
export const empty: Queue = { jobs: [], announcement: "" };
export type Action =
  | { type: "tick"; now: number }
  | { type: "dismiss" }
  | { type: "remove"; id: string }
  | { type: "simulate"; failure: Task["failure"] }
  | { type: "add"; now: number; v: Volume; p: Prefs; options: StartOptions };

function progress(job: Task, now: number): Task {
  if (!active(job)) return job;
  const t = now - job.start;
  const phase =
    t < 600
      ? "queued"
      : job.failure === "download" && t >= 2300
        ? "failed"
        : t < 4500
          ? "downloading"
          : t < 5700
            ? "importing"
            : !job.autoSendToKindle
              ? "ready"
              : t < 6850
                ? "sending"
                : job.failure === "send"
                  ? "sendFailed"
                  : "ready";
  const amount =
    phase === "queued"
      ? 0
      : phase === "downloading"
        ? Math.max(1, Math.floor((t - 600) / 39))
        : phase === "failed"
          ? job.progress
          : 100;
  if (phase === job.phase && amount === job.progress) return job;
  return {
    ...job,
    phase,
    updated: now,
    progress: amount,
    failedEditionIds:
      phase === "failed"
        ? Array.from(new Set([...job.failedEditionIds, job.edition.id]))
        : job.failedEditionIds,
  };
}
function announce(j: Task) {
  const t = j.volume.title;
  switch (j.phase) {
    case "queued":
      return "Added " + t + " to your downloads.";
    case "downloading":
      return "Downloading " + t;
    case "importing":
      return t + " downloaded. Adding to your library.";
    case "sending":
      return "Previewing Kindle delivery for " + t;
    case "ready":
      return (j.autoSendToKindle ? "Preview only. " : "") + completion(j);
    case "failed":
      return "Couldn’t add " + t + ". Open Activity to try another edition.";
    case "sendFailed":
      return t + " is in your library. Kindle preview failed.";
  }
}
export function queue(state: Queue, a: Action): Queue {
  switch (a.type) {
    case "simulate":
      return { ...state, failNext: a.failure };
    case "dismiss":
      return { ...state, ready: undefined };
    case "remove": {
      const jobs = state.jobs.flatMap((j) => {
        if (j.volume.id !== a.id) return [j];
        if (!imported(j)) return [];
        return [{ ...j, phase: "ready" as const, autoSendToKindle: false }];
      });
      return { ...state, jobs, announcement: "Activity dismissed." };
    }
    case "add": {
      const { v, p, options: o, now } = a;
      const previous = state.jobs.find((j) => j.volume.id === v.id);
      if (
        (v.added && o.retry !== "send") ||
        (previous && (!failed(previous) || !o.retry))
      )
        return state;
      const sendAgain = o.retry === "send" && previous?.phase === "sendFailed";
      const edition =
        o.retry === "next" && previous
          ? fallback(previous, p)
          : (previous?.edition ??
            o.edition ??
            selectBestEdition(v.editions, p)?.edition);
      if (!edition || !v.editions.some((x) => x.id === edition.id))
        return state;
      const autoSendToKindle =
        v.kind === "ebook" && !!(previous?.autoSendToKindle ?? o.autoSend);
      const failure =
        state.failNext === "send" && !autoSendToKindle
          ? undefined
          : state.failNext;
      const job: Task = {
        volume: previous?.volume ?? v,
        edition,
        phase: sendAgain ? "sending" : "queued",
        progress: sendAgain ? 100 : 0,
        start: sendAgain ? now - 5700 : now,
        updated: now,
        autoSendToKindle,
        method: previous?.method ?? p.method,
        failedEditionIds: previous?.failedEditionIds ?? [],
        failure,
      };
      return {
        jobs: [job, ...state.jobs.filter((j) => j.volume.id !== v.id)],
        failNext: failure ? undefined : state.failNext,
        announcement: announce(job),
      };
    }
    case "tick": {
      let ready = state.ready;
      const updates: string[] = [];
      const jobs = state.jobs.map((j) => {
        const next = progress(j, a.now);
        if (next.phase !== j.phase) {
          updates.push(announce(next));
          if (next.phase === "ready") ready = next;
        }
        return next;
      });
      return {
        ...state,
        jobs,
        ready,
        announcement: updates.join(" ") || state.announcement,
      };
    }
  }
}
