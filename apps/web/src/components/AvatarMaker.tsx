import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { useAuth } from "../auth";
import { ErrorBox } from "./ui";

/**
 * Persoonlijke Gecko-avatar (B92): uit de profielfoto maakt Black Forest Labs (EU) een vlakke illustratie in de
 * huisstijl (stijl A: crème achtergrond, oranje trui, gecko-speldje). Alleen de foto gaat erheen, geen naam.
 */
const SKIP_KEY = "gecko.avatar.skip";
export const avatarSkipped = () => {
  try {
    return sessionStorage.getItem(SKIP_KEY) === "1";
  } catch {
    return false;
  }
};

const MESSAGES = ["Je Gecko-avatar wordt getekend…", "Even de oranje trui strijken…", "Het gecko-speldje opspelden…", "Bijna klaar…"];

/** Verkleint naar 512×512 JPEG (scheelt opslag en laadtijd). */
async function shrink(dataUrl: string) {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = c.height = 512;
  c.getContext("2d")!.drawImage(img, 0, 0, 512, 512);
  return c.toDataURL("image/jpeg", 0.88);
}

export function AvatarMaker({ onDone }: { onDone?: () => void }) {
  const { refresh, me, logout } = useAuth();
  const [image, setImage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [msg, setMsg] = useState(0);
  const started = useRef(false);

  const generate = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ dataUrl: string }>("/auth/me/avatar/generate");
      setImage(r.dataUrl);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void generate();
  }, []);
  useEffect(() => {
    if (!busy) return;
    setMsg(0);
    const t = setInterval(() => setMsg((m) => Math.min(m + 1, MESSAGES.length - 1)), 4000);
    return () => clearInterval(t);
  }, [busy]);

  const save = async () => {
    if (!image) return;
    setSaving(true);
    setError(null);
    try {
      await api.put("/auth/me/avatar", { dataUrl: await shrink(image) });
      await refresh();
      onDone?.();
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };
  const skip = () => {
    try {
      sessionStorage.setItem(SKIP_KEY, "1");
    } catch {
      /* geen opslag: dan komt het scherm na verversen terug */
    }
    onDone ? onDone() : void refresh();
  };

  return (
    <div className="auth-wrap">
      <div className="auth-card card" style={{ textAlign: "center" }}>
        <div className="brand" style={{ justifyContent: "center" }}>
          <span className="brand-mark">G</span> Gecko CRM
        </div>
        <h2>Jouw Gecko-avatar</h2>
        <p className="muted" style={{ marginTop: 0, fontSize: 14 }}>
          Van je profielfoto maken we een getekende avatar in de Gecko-stijl. Die zie je in het CRM bij je naam. Klanten blijven je gewone foto zien.
        </p>
        <div className="avatar-maker-frame">
          {image ? <img src={image} alt="Voorstel voor je Gecko-avatar" /> : busy ? <div className="avatar-maker-wait"><span className="spinner" /> {MESSAGES[msg]}</div> : null}
        </div>
        <ErrorBox error={error} />
        <div className="row" style={{ justifyContent: "center", marginTop: 12, flexWrap: "wrap" }}>
          {image && <button className="btn primary" disabled={saving || busy} onClick={() => void save()}>{saving ? "Opslaan…" : "Deze gebruiken"}</button>}
          {!busy && <button className="btn" disabled={saving} onClick={() => void generate()}>{image ? "Nog een keer" : "Opnieuw proberen"}</button>}
        </div>
        <p className="muted" style={{ fontSize: 12, marginTop: 16 }}>
          <button className="link-btn" onClick={skip}>Overslaan voor nu</button>
          {!onDone && <> · Ingelogd als {me?.name}. <button className="link-btn" onClick={logout}>Uitloggen</button></>}
        </p>
        <p className="muted" style={{ fontSize: 11 }}>Alleen je foto gaat (versleuteld) naar Black Forest Labs in de EU om de tekening te maken; geen naam of andere gegevens.</p>
      </div>
    </div>
  );
}
