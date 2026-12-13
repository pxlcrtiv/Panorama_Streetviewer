export interface DebugPanelProps {
  /** Most recent messages first. */
  messages: readonly string[];
  visible: boolean;
}

/** Developer debug log overlay (shown only in dev or with ?debug=1). */
export function DebugPanel({ messages, visible }: DebugPanelProps) {
  if (!visible || messages.length === 0) return null;
  return (
    <div className="debug-panel" aria-label="Debug log">
      {messages.map((message, index) => (
        <div key={`${index}-${message}`} className="debug-message">
          {message}
        </div>
      ))}
    </div>
  );
}
