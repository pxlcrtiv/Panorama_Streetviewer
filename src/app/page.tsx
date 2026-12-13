export default function HomePage() {
  return (
    <main style={{ padding: "2rem", fontFamily: "system-ui, sans-serif" }}>
      <h1>360° Panorama Viewer</h1>
      <p>
        The Next.js rewrite is in progress. The panorama viewer and map land in
        the tickets on the{" "}
        <a href="https://github.com/pxlcrtiv/Panorama_Streetviewer/issues/2">
          rewrite epic
        </a>
        .
      </p>
      <p>
        Service status: <a href="/api/health">/api/health</a>
      </p>
    </main>
  );
}
