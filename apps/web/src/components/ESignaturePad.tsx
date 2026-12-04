import { useCallback, useEffect, useRef, useState } from "react";
import { Eraser, PenTool, Type } from "lucide-react";

interface ESignaturePadProps {
  value: string | null;
  onChange: (dataUrl: string | null) => void;
  signerName?: string;
}

export function ESignaturePad({ value, onChange, signerName }: ESignaturePadProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef(false);
  const [mode, setMode] = useState<"draw" | "type">("draw");
  const [typedText, setTypedText] = useState("");

  const initCanvas = useCallback((ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement) => {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = "#3b0764";
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    initCanvas(ctx, canvas);
  }, [initCanvas]);

  const getPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / (rect.width || canvas.width);
    const scaleY = canvas.height / (rect.height || canvas.height);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (mode !== "draw") return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    canvas.setPointerCapture?.(e.pointerId);
    const pt = getPoint(e);
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
    isDrawingRef.current = true;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (mode !== "draw" || !isDrawingRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const pt = getPoint(e);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
  };

  const finishStroke = () => {
    if (mode !== "draw" || !isDrawingRef.current) return;
    isDrawingRef.current = false;
    const canvas = canvasRef.current;
    if (!canvas) return;
    onChange(canvas.toDataURL("image/png"));
  };

  const handleClear = () => {
    setTypedText("");
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (canvas && ctx) {
      initCanvas(ctx, canvas);
    }
    onChange(null);
  };

  const handleTypedChange = (text: string) => {
    setTypedText(text);
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) {
      onChange(text.trim() ? `typed:${text.trim()}` : null);
      return;
    }
    initCanvas(ctx, canvas);
    const trimmed = text.trim();
    if (!trimmed) {
      onChange(null);
      return;
    }
    ctx.fillStyle = "#3b0764";
    ctx.font = "italic 28px Georgia, 'Times New Roman', serif";
    ctx.textBaseline = "middle";
    ctx.fillText(trimmed, 18, canvas.height / 2);
    onChange(canvas.toDataURL("image/png"));
  };

  return (
    <div
      style={{
        border: "1px solid var(--border)",
        borderRadius: "10px",
        padding: "10px",
        background: "var(--surface-muted, #faf8ff)",
        display: "grid",
        gap: "8px",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "8px",
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", gap: "6px" }}>
          <button
            type="button"
            className={`btn btn-sm ${mode === "draw" ? "btn-primary" : "btn-secondary"}`}
            onClick={() => setMode("draw")}
          >
            <PenTool size={12} />
            <span>Draw</span>
          </button>
          <button
            type="button"
            className={`btn btn-sm ${mode === "type" ? "btn-primary" : "btn-secondary"}`}
            onClick={() => setMode("type")}
          >
            <Type size={12} />
            <span>Type</span>
          </button>
        </div>

        <button
          type="button"
          className="btn btn-sm btn-secondary"
          onClick={handleClear}
          disabled={!value && !typedText}
        >
          <Eraser size={12} />
          <span>Clear</span>
        </button>
      </div>

      {mode === "type" && (
        <input
          type="text"
          className="input"
          aria-label="Typed E-Signature"
          placeholder={signerName ? `Type "${signerName}" to sign` : "Type your full name to sign"}
          value={typedText}
          onChange={(e) => handleTypedChange(e.target.value)}
        />
      )}

      <canvas
        ref={canvasRef}
        width={420}
        height={110}
        aria-label="E-Signature Canvas"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishStroke}
        onPointerCancel={finishStroke}
        onPointerLeave={finishStroke}
        style={{
          width: "100%",
          height: "110px",
          background: "#ffffff",
          border: "1px dashed #a78bfa",
          borderRadius: "8px",
          touchAction: "none",
          cursor: mode === "draw" ? "crosshair" : "default",
          display: "block",
        }}
      />

      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          fontSize: "0.75rem",
          color: "var(--text-muted)",
        }}
      >
        <span>
          {mode === "draw"
            ? "Sign inside the box using your mouse, trackpad, or touch."
            : "Your typed name is rendered as your electronic signature."}
        </span>
        <span style={{ color: value ? "#6d28d9" : "var(--text-muted)", fontWeight: 600 }}>
          {value ? "Signature captured" : "Signature required"}
        </span>
      </div>
    </div>
  );
}
