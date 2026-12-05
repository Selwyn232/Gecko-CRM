import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { useParams } from "react-router-dom";
import { api } from "../api";
import { ContractDocument, fileToDataUrl, type ContractBlock } from "../components/ContractDocument";
import { SignaturePad } from "../components/SignaturePad";
import { ErrorBox, Field } from "../components/ui";

interface PublicContract {
  displayNumber: string;
  title: string;
  kind: string;
  status: string;
  signerStatus: string;
  signerName: string;
  phone: string | null;
  needsIdCopy: boolean;
  canSign: boolean;
  expired: boolean;
  blocks: ContractBlock[];
  documentHash: string | null;
  pdfAvailable: boolean;
  company: { name: string; email: string | null; phone: string | null };
}

/** Ondertekenpagina voor de wederpartij (zonder login): lezen, code op de telefoon, handtekening. */
export function PublicContractPage() {
  const { token } = useParams();
  const data = useQuery({ queryKey: ["public-contract", token], queryFn: () => api.get<PublicContract>(`/public/contracts/${token}`), retry: false });
  const [done, setDone] = useState<"signed" | "declined" | null>(null);

  useEffect(() => {
    document.title = data.data ? `${data.data.title} ${data.data.displayNumber}` : "Contract";
  }, [data.data]);

  if (data.isLoading) return <div className="auth-wrap muted">Laden…</div>;
  if (!data.data) {
    return (
      <div className="auth-wrap">
        <div className="card auth-card"><ErrorBox error={data.error} /></div>
      </div>
    );
  }
  const c = data.data;
  const contact = `${c.company.email ? ` via ${c.company.email}` : ""}${c.company.phone ? ` of ${c.company.phone}` : ""}`;

  return (
    <div className="public-page">
      <header className="public-head">
        <div className="brand"><span className="brand-mark">G</span> {c.company.name}</div>
        <div className="muted">{c.title} <span className="mono">{c.displayNumber}</span></div>
      </header>

      {done === "signed" || (c.signerStatus === "signed" && c.status !== "signed") ? (
        <div className="card">
          <h1>Bedankt, {c.signerName.split(" ")[0]}!</h1>
          <p>Je hebt het contract ondertekend. Zodra {c.company.name} ook heeft getekend, krijg je het getekende contract (pdf) per e-mail.</p>
        </div>
      ) : done === "declined" ? (
        <div className="card"><h1>Je hebt het contract geweigerd</h1><p>We hebben {c.company.name} op de hoogte gebracht.</p></div>
      ) : c.status === "signed" ? (
        <div className="card">
          <h1>Getekend door beide partijen</h1>
          <p>Download het getekende contract en bewaar het goed.</p>
          {c.pdfAvailable && <a className="btn primary" href={`/api/public/contracts/${token}/pdf`}>Getekend contract downloaden (pdf)</a>}
        </div>
      ) : !c.canSign ? (
        <div className="alert warning">
          {c.expired ? "Deze link is verlopen." : "Dit contract kan niet (meer) worden ondertekend."} Neem contact op met {c.company.name}{contact}.
        </div>
      ) : (
        <div className="alert">Lees het contract hieronder. Onderaan zet je je handtekening; je krijgt daarvoor een code op je telefoon ({c.phone}).</div>
      )}

      <div className="card"><ContractDocument blocks={c.blocks} /></div>

      {c.canSign && !done && <SignForm token={token!} data={c} onDone={setDone} />}
      {c.documentHash && <p className="muted" style={{ fontSize: 11, wordBreak: "break-all" }}>Documenthash (SHA-256): {c.documentHash}</p>}
    </div>
  );
}

function SignForm({ token, data, onDone }: { token: string; data: PublicContract; onDone: (d: "signed" | "declined") => void }) {
  const [sent, setSent] = useState<{ sentTo: string; channel: string } | null>(null);
  const [code, setCode] = useState("");
  const [signature, setSignature] = useState<string | null>(null);
  const [idCopy, setIdCopy] = useState<string | null>(null);
  const [agree, setAgree] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const requestCode = useMutation({ mutationFn: () => api.post<{ sentTo: string; channel: string }>(`/public/contracts/${token}/code`), onSuccess: setSent });
  const sign = useMutation({
    mutationFn: () => api.post(`/public/contracts/${token}/sign`, { code: code.trim(), signature: `data:image/jpeg;base64,${signature}`, agree, idCopy }),
    onSuccess: () => onDone("signed"),
  });
  const decline = useMutation({ mutationFn: () => api.post(`/public/contracts/${token}/decline`, { reason }), onSuccess: () => onDone("declined") });
  const ready = Boolean(sent && code.trim().length >= 4 && signature && agree && (!data.needsIdCopy || idCopy));

  if (declining) {
    return (
      <div className="card">
        <h2>Contract weigeren</h2>
        <ErrorBox error={decline.error} />
        <Field label="Waarom teken je niet? (dit lezen we bij Gecko)"><textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <div className="row" style={{ marginTop: 12 }}>
          <button className="btn danger" disabled={reason.trim().length < 3 || decline.isPending} onClick={() => decline.mutate()}>Weigeren</button>
          <button className="btn" onClick={() => setDeclining(false)}>Terug</button>
        </div>
      </div>
    );
  }

  return (
    <div className="card">
      <h2>Ondertekenen</h2>
      <ErrorBox error={requestCode.error ?? sign.error} />
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); if (ready) sign.mutate(); }}>
        {/* Niet in een <label>: dan stuurt de browser elke tik door naar de knop "Wissen". */}
        <div className="field">Je handtekening</div>
        <SignaturePad onChange={setSignature} hint="Teken hier met je vinger of muis" />
        {data.needsIdCopy && (
          <Field label="Kopie identiteitsbewijs (foto of pdf; maak je BSN onleesbaar)">
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              onChange={async (e) => { const f = e.target.files?.[0]; setIdCopy(f ? await fileToDataUrl(f) : null); }}
            />
          </Field>
        )}
        <label className="checkbox" style={{ marginTop: 12 }}>
          <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          <span>Ik, {data.signerName}, heb het contract gelezen en ga ermee akkoord.</span>
        </label>
        <div style={{ marginTop: 16 }}>
          {!sent ? (
            <button type="button" className="btn" onClick={() => requestCode.mutate()} disabled={requestCode.isPending}>Stuur mij een code ({data.phone})</button>
          ) : (
            <>
              <p className="muted">Code gestuurd via {sent.channel} naar {sent.sentTo}. <button type="button" className="btn small" onClick={() => requestCode.mutate()}>Nieuwe code</button></p>
              <Field label="Code"><input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} style={{ maxWidth: 160 }} /></Field>
            </>
          )}
        </div>
        <div className="row" style={{ marginTop: 16, justifyContent: "space-between" }}>
          <button className="btn primary" disabled={!ready || sign.isPending}>{sign.isPending ? "Bezig…" : "Contract ondertekenen"}</button>
          <button type="button" className="btn small" onClick={() => setDeclining(true)}>Ik teken niet</button>
        </div>
      </form>
    </div>
  );
}
