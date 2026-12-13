"use client";

import { useEffect } from "react";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main style={{ padding: "2rem", fontFamily: "system-ui, sans-serif" }}>
      <h1>Something went wrong</h1>
      <p>
        The panorama viewer hit an unexpected error. Your project file on disk
        is unaffected; the in-browser autosave may need a reload.
      </p>
      <button type="button" onClick={reset}>
        Try again
      </button>
    </main>
  );
}
