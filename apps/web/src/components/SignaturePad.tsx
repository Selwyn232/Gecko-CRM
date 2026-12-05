import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/**
 * Handtekening met vinger, pen of muis. Levert een JPEG (base64, zonder "data:"-voorvoegsel) met witte achtergrond.
 *
 * Tekenen gebeurt in een eigen scherm over de hele pagina (portal naar <body>): geen last van formulieren,
 * labels, scrollende kaarten of zoomen. Aanraken gaat via native touch-events met preventDefault (niet-passief),
 * zodat iOS Safari niet gaat scrollen of zoomen; muis en pen via pointer-events.
 */
export function SignaturePad({ onChange, hint = "Laat de klant hier tekenen" }: { onChange: (jpegBase64: string | null) => void; hint?: string }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState<string | null>(null);

  const done = (jpeg: string | null) => {
    setOpen(false);
    if (jpeg) {
      setValue(jpeg);
      onChange(jpeg);
    }
  };
  const clear = () => {
    setValue(null);
    onChange(null);
  };

  return (
    <div>
      <button type="button" className="sig-box" onClick={() => setOpen(true)} aria-label="Handtekening zetten">
        {value ? <img src={`data:image/jpeg;base64,${value}`} alt="Jouw handtekening" /> : <span>✍️ Tik hier om te tekenen</span>}
      </button>
      <div className="row" style={{ justifyContent: "space-between", marginTop: 4 }}>
        <span className="muted" style={{ fontSize: 12 }}>{value ? "Handtekening gezet" : hint}</span>
        {value && (
          <span className="row" style={{ gap: 6 }}>
            <button type="button" className="btn small" onClick={() => setOpen(true)}>Opnieuw</button>
            <button type="button" className="btn small" onClick={clear}>Wissen</button>
          </span>
        )}
      </div>
      {open && createPortal(<SignatureScreen hint={hint} onDone={done} />, document.body)}
    </div>
  );
}

/** Uitvoer: vaste maat, handtekening passend en gecentreerd, witte achtergrond. */
const OUT_W = 900;
const OUT_H = 300;

function SignatureScreen({ hint, onDone }: { hint: string; onDone: (jpeg: string | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [empty, setEmpty] = useState(true);
  const bounds = useRef({ x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });

  // Pagina vastzetten zolang het tekenscherm open is (iOS: ook geen rubberband-scroll).
  useEffect(() => {
    const y = window.scrollY;
    const b = document.body.style;
    const prev = { position: b.position, top: b.top, width: b.width, overflow: b.overflow };
    Object.assign(b, { position: "fixed", top: `-${y}px`, width: "100%", overflow: "hidden" });
    return () => {
      Object.assign(b, prev);
      window.scrollTo(0, y);
    };
  }, []);

  useEffect(() => {
    const c = ref.current!;
    let ctx: CanvasRenderingContext2D;
    const setup = () => {
      const r = c.getBoundingClientRect();
      const ratio = window.devicePixelRatio || 1;
      c.width = Math.round(r.width * ratio);
      c.height = Math.round(r.height * ratio);
      ctx = c.getContext("2d")!;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, r.width, r.height);
      ctx.lineWidth = 2.6;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = "#111";
      bounds.current = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      setEmpty(true);
    };
    // Na de eerste layout meten (anders soms 0×0 op iOS).
    const raf = requestAnimationFrame(setup);

    let drawing = false;
    let last: [number, number] | null = null;
    const point = (clientX: number, clientY: number): [number, number] => {
      const r = c.getBoundingClientRect();
      return [clientX - r.left, clientY - r.top];
    };
    const start = (p: [number, number]) => {
      drawing = true;
      last = p;
      ctx.beginPath();
      ctx.arc(p[0], p[1], 1.3, 0, Math.PI * 2);
      ctx.fillStyle = "#111";
      ctx.fill();
      grow(p);
    };
    const move = (p: [number, number]) => {
      if (!drawing || !last) return;
      ctx.beginPath();
      ctx.moveTo(last[0], last[1]);
      ctx.lineTo(p[0], p[1]);
      ctx.stroke();
      last = p;
      grow(p);
    };
    const end = () => {
      drawing = false;
      last = null;
    };
    const grow = ([x, y]: [number, number]) => {
      const b = bounds.current;
      b.x0 = Math.min(b.x0, x); b.y0 = Math.min(b.y0, y); b.x1 = Math.max(b.x1, x); b.y1 = Math.max(b.y1, y);
      setEmpty(false);
    };

    // Aanraken (iPhone, iPad, Android): native en niet-passief, zodat preventDefault scrollen/zoomen blokkeert.
    const ts = (e: TouchEvent) => { e.preventDefault(); const t = e.touches[0]; if (t) start(point(t.clientX, t.clientY)); };
    const tm = (e: TouchEvent) => { e.preventDefault(); const t = e.touches[0]; if (t) move(point(t.clientX, t.clientY)); };
    const te = (e: TouchEvent) => { e.preventDefault(); end(); };
    // Muis en pen (aanraken is hierboven al afgehandeld).
    const pd = (e: PointerEvent) => { if (e.pointerType === "touch") return; e.preventDefault(); c.setPointerCapture?.(e.pointerId); start(point(e.clientX, e.clientY)); };
    const pm = (e: PointerEvent) => { if (e.pointerType === "touch") return; move(point(e.clientX, e.clientY)); };
    const pu = (e: PointerEvent) => { if (e.pointerType === "touch") return; end(); };
    const opts = { passive: false } as const;
    c.addEventListener("touchstart", ts, opts);
    c.addEventListener("touchmove", tm, opts);
    c.addEventListener("touchend", te, opts);
    c.addEventListener("touchcancel", te, opts);
    c.addEventListener("pointerdown", pd);
    c.addEventListener("pointermove", pm);
    c.addEventListener("pointerup", pu);
    c.addEventListener("pointercancel", pu);
    // Telefoon gedraaid: opnieuw beginnen op de nieuwe maat.
    const onResize = () => requestAnimationFrame(setup);
    window.addEventListener("resize", onResize);
    (c as HTMLCanvasElement & { __clear?: () => void }).__clear = setup;
    return () => {
      cancelAnimationFrame(raf);
      c.removeEventListener("touchstart", ts);
      c.removeEventListener("touchmove", tm);
      c.removeEventListener("touchend", te);
      c.removeEventListener("touchcancel", te);
      c.removeEventListener("pointerdown", pd);
      c.removeEventListener("pointermove", pm);
      c.removeEventListener("pointerup", pu);
      c.removeEventListener("pointercancel", pu);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  const finish = () => {
    const c = ref.current!;
    const b = bounds.current;
    if (!Number.isFinite(b.x0)) return onDone(null);
    const ratio = c.width / c.getBoundingClientRect().width;
    const pad = 12;
    const sx = Math.max(0, (b.x0 - pad) * ratio);
    const sy = Math.max(0, (b.y0 - pad) * ratio);
    const sw = Math.min(c.width - sx, (b.x1 - b.x0 + 2 * pad) * ratio);
    const sh = Math.min(c.height - sy, (b.y1 - b.y0 + 2 * pad) * ratio);
    const out = document.createElement("canvas");
    out.width = OUT_W;
    out.height = OUT_H;
    const o = out.getContext("2d")!;
    o.fillStyle = "#fff";
    o.fillRect(0, 0, OUT_W, OUT_H);
    const k = Math.min(OUT_W / sw, OUT_H / sh, 2);
    o.drawImage(c, sx, sy, sw, sh, (OUT_W - sw * k) / 2, (OUT_H - sh * k) / 2, sw * k, sh * k);
    onDone(out.toDataURL("image/jpeg", 0.9).split(",")[1]!);
  };

  return (
    <div className="sig-screen" role="dialog" aria-modal="true" aria-label="Handtekening zetten">
      <div className="sig-top">
        <button type="button" className="btn" onClick={() => onDone(null)}>Annuleren</button>
        <strong>Zet je handtekening</strong>
        <button type="button" className="btn" disabled={empty} onClick={() => (ref.current as HTMLCanvasElement & { __clear?: () => void })?.__clear?.()}>Wissen</button>
      </div>
      <div className="sig-area">
        <canvas ref={ref} />
        <div className="sig-line" aria-hidden="true" />
        {empty && <div className="sig-placeholder">{hint.replace(/^Laat de klant hier tekenen$/, "Laat de klant hier tekenen met de vinger")}</div>}
      </div>
      <div className="sig-bottom">
        <span className="muted sig-rotate">Tip: draai je telefoon voor meer ruimte</span>
        <button type="button" className="btn primary" disabled={empty} onClick={finish}>Klaar</button>
      </div>
    </div>
  );
}
