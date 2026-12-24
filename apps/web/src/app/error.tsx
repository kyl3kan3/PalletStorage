"use client";
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <main className="door"><h1>Something broke</h1><p>What you did last may not have been saved. Check before doing it again.{error.digest && ` Error ${error.digest}.`}</p><button className="btn main" onClick={reset}>Try again</button></main>;
}
