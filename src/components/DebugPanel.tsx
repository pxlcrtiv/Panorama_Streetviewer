/** Debug overlay visibility: dev builds always; otherwise ?debug=1 (and ?debug=0 hides even in dev). */
export function resolveDebugVisibility(
  isDev: boolean,
  search: string,
): boolean {
  const param = new URLSearchParams(search).get("debug");
  if (param === null) return isDev;
  return param !== "0" && param !== "false";
}

export interface DebugPanelProps {
  /** Most recent messages first. */
  messages: readonly string[];
  visible: boolean;
}

/** Developer debug log overlay (shown only in dev or with ?debug=1). */
export function DebugPanel({ messages, visible }: DebugPanelProps) {
  if (!visible || messages.length === 0) return null;
  return (
    <div className="debug-panel" role="log" aria-label="Debug log">
      {messages.map((message, index) => (
        <div key={`${index}-${message}`} className="debug-message">
          {message}
        </div>
      ))}
    </div>
  );
}
