import { useState } from "react";
import { Button, Card, Input } from "@workspace/ui";

// ─── Replace this page with your tool's actual UI ─────────────────────────────

export function HomePage() {
  const [text, setText] = useState("");
  const [result, setResult] = useState<string | null>(null);

  function handleRun() {
    // Example of browser-only work: no server needed.
    setResult(text.trim().split(/\s+/).filter(Boolean).length.toString());
  }

  return (
    <div className="flex flex-col gap-6 max-w-2xl" dir="rtl">
      <Card>
        <div className="flex flex-col gap-4">
          <Input
            label="טקסט"
            placeholder="הקלידו טקסט..."
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <Button onClick={handleRun} disabled={!text.trim()}>
            ספירת מילים
          </Button>
        </div>
      </Card>

      {result !== null && (
        <Card>
          <p className="text-sm text-surface-700">מספר מילים: {result}</p>
        </Card>
      )}
    </div>
  );
}
