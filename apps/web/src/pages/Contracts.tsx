import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import { ContractDocument, ContractStatus, CONTRACT_STATUS, type ContractBlock } from "../components/ContractDocument";
import { SignaturePad } from "../components/SignaturePad";
import { toast } from "../components/Toast";
import { ErrorBox, Field, Loading, Modal, PageHead } from "../components/ui";
import { formatDate, formatDateTime } from "../format";
import { useOrganizations, useRoles } from "../hooks";

type Kind = "employment" | "supplier" | "installer" | "dpa";
interface FieldDef { key: string; label: string; type: "text" | "textarea" | "date" | "number" | "money" | "select" | "yesno"; options?: string[]; required?: boolean; help?: string }
interface ContractRow {
  id: string; displayNumber: string; kind: Kind; kindLabel: string; title: string; status: string; counterpartyName: string;
  signerName: string; signerEmail: string; startsOn: string | null; endsOn: string | null; sentAt: string | null; signedAt: string | null; createdAt: string;
}
interface Signer {
  id: string; role: "counterparty" | "gecko"; name: string; email: string; phone: string | null; status: string; viewedAt: string | null; signedAt: string | null;
  declinedReason: string | null; hasIdCopy: boolean; evidence: Record<string, unknown> | null; isMe: boolean;
}
interface Contract extends ContractRow {
  organizationId: string | null; userId: string | null; signerPhone: string; signerRole: string | null; values: Record<string, string>;
  fields: FieldDef[]; missing: string[]; gaps: number; blocks: ContractBlock[]; signers: Signer[]; documentHash: string | null; templateVersion: number | null;
  declinedReason: string | null; revokedReason: string | null; pdfFileId: string | null;
}
interface Template {
  kind: Kind; label: string; current: { id: string; version: number; name: string; body: string; createdAt: string };
  versions: { id: string; version: number; name: string; createdAt: string }[]; fields: FieldDef[]; autoFields: { key: string; label: string }[];
}

const KIND_HELP: Record<Kind, string> = {
  employment: "Nieuwe medewerker. Na ondertekening maak je hier het CRM-account aan.",
  supplier: "Inkoopafspraken met een leverancier.",
  installer: "Samenwerking met een installatiepartner. Nodig om klussen te kunnen krijgen.",
  dpa: "Verwerkersovereenkomst (AVG) met een partij die klantgegevens krijgt. Bij installatiepartners verplicht.",
};

export function ContractsPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState<"list" | "templates">("list");
  const [kind, setKind] = useState("");
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);
  const list = useQuery({
    queryKey: ["contracts", kind, status, q],
    queryFn: () => api.get<ContractRow[]>(`/contracts?${new URLSearchParams({ ...(kind && { kind }), ...(status && { status }), ...(q && { q }) })}`),
  });

  return (
    <>
      <PageHead
        title="Contracten"
        sub="Opstellen en digitaal laten ondertekenen: arbeids-, leveranciers-, samenwerkings- en verwerkersovereenkomsten."
        actions={<button className="btn primary" onClick={() => setCreating(true)}>Nieuw contract</button>}
      />
      <div className="alert warning" style={{ marginBottom: 12 }}>
        De sjablonen zijn <strong>voorbeeldteksten</strong> en nog niet juridisch gecontroleerd. Laat ze nakijken voordat je echte contracten verstuurt.
      </div>
      <div className="tabs">
        <button className={tab === "list" ? "active" : ""} onClick={() => setTab("list")}>Contracten</button>
        <button className={tab === "templates" ? "active" : ""} onClick={() => setTab("templates")}>Sjablonen</button>
      </div>
      {tab === "templates" ? <Templates /> : (
        <>
          <div className="row" style={{ marginBottom: 12, flexWrap: "wrap" }}>
            <input placeholder="Zoeken op naam" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 240 }} />
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="">Alle soorten</option>
              {can("contracts.hr") && <option value="employment">Arbeidsovereenkomst</option>}
              {can("contracts.manage") && <><option value="supplier">Leverancier</option><option value="installer">Installatiepartner</option><option value="dpa">Verwerkersovereenkomst</option></>}
            </select>
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Alle statussen</option>
              {Object.entries(CONTRACT_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          </div>
          <div className="card flush">
            {list.isLoading ? <Loading /> : !list.data?.length ? <div className="empty">Nog geen contracten.</div> : (
              <table>
                <thead><tr><th>Nummer</th><th>Soort</th><th>Wederpartij</th><th>Ondertekenaar</th><th>Ingang</th><th>Status</th><th>Laatst</th></tr></thead>
                <tbody>
                  {list.data.map((c) => (
                    <tr key={c.id} className="clickable">
                      <td className="mono"><Link to={`/contracten/${c.id}`}>{c.displayNumber}</Link></td>
                      <td>{c.kindLabel}</td>
                      <td>{c.counterpartyName}</td>
                      <td>{c.signerName}</td>
                      <td>{formatDate(c.startsOn)}</td>
                      <td><ContractStatus status={c.status} /></td>
                      <td className="muted">{formatDateTime(c.signedAt ?? c.sentAt ?? c.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
      {creating && <NewContract onClose={() => setCreating(false)} />}
    </>
  );
}

function NewContract({ onClose }: { onClose: () => void }) {
  const { can } = useAuth();
  const nav = useNavigate();
  const orgs = useOrganizations();
  const kinds = ([can("contracts.hr") && "employment", can("contracts.manage") && "supplier", can("contracts.manage") && "installer", can("contracts.manage") && "dpa"].filter(Boolean) as Kind[]);
  const [kind, setKind] = useState<Kind>(kinds[0] ?? "installer");
  const [orgId, setOrgId] = useState("");
  const [f, setF] = useState({ signerName: "", signerEmail: "", signerPhone: "", signerRole: "" });
  const create = useMutation({
    mutationFn: () => api.post<Contract>("/contracts", { kind, organizationId: kind === "employment" ? null : orgId, ...f, signerRole: f.signerRole || null }),
    onSuccess: (c) => nav(`/contracten/${c.id}`),
  });
  const orgOptions = (orgs.data ?? []).filter((o) => (kind === "installer" ? o.type === "installation_partner" : kind === "supplier" ? o.type === "supplier" : o.type !== "gecko"));
  // Contactpersoon van de organisatie alvast invullen.
  useEffect(() => {
    const o = orgs.data?.find((x) => x.id === orgId) as { contactName?: string | null; email?: string | null; phone?: string | null } | undefined;
    if (o) setF((v) => ({ ...v, signerName: v.signerName || o.contactName || "", signerEmail: v.signerEmail || o.email || "", signerPhone: v.signerPhone || o.phone || "" }));
  }, [orgId, orgs.data]);

  return (
    <Modal title="Nieuw contract" onClose={onClose}>
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); create.mutate(); }}>
        <ErrorBox error={create.error} />
        <Field label="Soort">
          <select value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
            {kinds.map((k) => <option key={k} value={k}>{{ employment: "Arbeidsovereenkomst", supplier: "Leveranciersovereenkomst", installer: "Samenwerkingsovereenkomst installatiepartner", dpa: "Verwerkersovereenkomst" }[k]}</option>)}
          </select>
        </Field>
        <p className="muted" style={{ marginTop: 4 }}>{KIND_HELP[kind]}</p>
        {kind !== "employment" && (
          <Field label="Organisatie">
            <select value={orgId} onChange={(e) => setOrgId(e.target.value)} required>
              <option value="">Kies…</option>
              {orgOptions.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </Field>
        )}
        <div className="grid-2">
          <Field label={kind === "employment" ? "Naam medewerker" : "Naam ondertekenaar (tekenbevoegd)"}><input value={f.signerName} onChange={(e) => setF({ ...f, signerName: e.target.value })} required /></Field>
          {kind !== "employment" && <Field label="Functie ondertekenaar"><input value={f.signerRole} onChange={(e) => setF({ ...f, signerRole: e.target.value })} placeholder="bijv. directeur" /></Field>}
          <Field label="E-mail"><input type="email" value={f.signerEmail} onChange={(e) => setF({ ...f, signerEmail: e.target.value })} required /></Field>
          <Field label="Mobiel (voor de code)"><input value={f.signerPhone} onChange={(e) => setF({ ...f, signerPhone: e.target.value })} required placeholder="06…" /></Field>
        </div>
        <div className="row" style={{ marginTop: 16 }}>
          <button className="btn primary" disabled={create.isPending}>Opstellen</button>
          <button type="button" className="btn" onClick={onClose}>Annuleren</button>
        </div>
      </form>
    </Modal>
  );
}

function FieldInput({ def, value, onChange }: { def: FieldDef; value: string; onChange: (v: string) => void }) {
  if (def.type === "textarea") return <textarea rows={3} value={value} onChange={(e) => onChange(e.target.value)} />;
  if (def.type === "select") return <select value={value} onChange={(e) => onChange(e.target.value)}><option value="">Kies…</option>{def.options!.map((o) => <option key={o}>{o}</option>)}</select>;
  if (def.type === "yesno") return <select value={value} onChange={(e) => onChange(e.target.value)}><option value="">Kies…</option><option value="ja">Ja</option><option value="nee">Nee</option></select>;
  return <input type={def.type === "date" ? "date" : "text"} inputMode={def.type === "number" || def.type === "money" ? "decimal" : undefined} value={value} onChange={(e) => onChange(e.target.value)} />;
}

export function ContractDetailPage() {
  const { id } = useParams();
  const { can } = useAuth();
  const qc = useQueryClient();
  const nav = useNavigate();
  const c = useQuery({ queryKey: ["contract", id], queryFn: () => api.get<Contract>(`/contracts/${id}`) });
  const [values, setValues] = useState<Record<string, string>>({});
  const [signer, setSigner] = useState({ signerName: "", signerEmail: "", signerPhone: "", signerRole: "" });
  const [revoking, setRevoking] = useState(false);
  const [signing, setSigning] = useState(false);
  const [account, setAccount] = useState(false);
  useEffect(() => {
    if (c.data) {
      setValues(c.data.values);
      setSigner({ signerName: c.data.signerName, signerEmail: c.data.signerEmail, signerPhone: c.data.signerPhone, signerRole: c.data.signerRole ?? "" });
    }
  }, [c.data?.id, c.data?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const refresh = () => { qc.invalidateQueries({ queryKey: ["contract", id] }); qc.invalidateQueries({ queryKey: ["contracts"] }); };
  const save = useMutation({ mutationFn: () => api.patch<Contract>(`/contracts/${id}`, { values, ...signer, signerRole: signer.signerRole || null }), onSuccess: (d) => { qc.setQueryData(["contract", id], d); toast("Opgeslagen"); } });
  const send = useMutation({
    mutationFn: async () => { await save.mutateAsync(); return api.post<{ emailStatus: string; url: string | null }>(`/contracts/${id}/send`); },
    onSuccess: (r) => { refresh(); toast(r.url ? "Verstuurd, maar de e-mail is niet afgeleverd; kopieer de link" : "Verstuurd ter ondertekening"); if (r.url) window.prompt("Ondertekenlink", r.url); },
  });
  const remind = useMutation({ mutationFn: () => api.post<{ url: string | null }>(`/contracts/${id}/remind`), onSuccess: (r) => { toast("Herinnering verstuurd (nieuwe link)"); if (r.url) window.prompt("Ondertekenlink", r.url); } });
  const del = useMutation({ mutationFn: () => api.del(`/contracts/${id}`), onSuccess: () => { qc.invalidateQueries({ queryKey: ["contracts"] }); nav("/contracten"); } });

  if (c.isLoading) return <Loading />;
  if (!c.data) return <ErrorBox error={c.error} />;
  const d = c.data;
  const draft = d.status === "draft";
  const gecko = d.signers.find((s) => s.role === "gecko");

  return (
    <>
      <PageHead
        title={`${d.kindLabel} ${d.displayNumber}`}
        sub={`${d.counterpartyName} · sjabloon v${d.templateVersion ?? "?"}`}
        actions={
          <div className="row">
            <ContractStatus status={d.status} />
            {d.status === "signed" && <a className="btn primary" href={`/api/contracts/${id}/pdf`}>Pdf downloaden</a>}
            {d.status === "awaiting_gecko" && gecko?.isMe && <button className="btn primary" onClick={() => setSigning(true)}>Ondertekenen</button>}
            {d.status === "sent" && <button className="btn" onClick={() => remind.mutate()} disabled={remind.isPending}>Herinnering sturen</button>}
            {(d.status === "sent" || d.status === "awaiting_gecko") && <button className="btn" onClick={() => setRevoking(true)}>Intrekken</button>}
            {d.kind === "employment" && d.status === "signed" && !d.userId && can("users.manage") && <button className="btn" onClick={() => setAccount(true)}>CRM-account aanmaken</button>}
            {d.userId && <Link className="btn" to="/gebruikers">Account bestaat</Link>}
          </div>
        }
      />
      <ErrorBox error={save.error ?? send.error ?? remind.error ?? del.error} />
      {d.status === "declined" && <div className="alert danger">Geweigerd door de wederpartij: {d.declinedReason}</div>}
      {d.status === "revoked" && <div className="alert danger">Ingetrokken: {d.revokedReason}</div>}
      {d.status === "awaiting_gecko" && !gecko?.isMe && <div className="alert">De wederpartij heeft getekend. Nu tekent {gecko?.name} namens Gecko.</div>}

      <div className="grid-2" style={{ alignItems: "start" }}>
        <div>
          {draft ? (
            <div className="card">
              <h3>Gegevens</h3>
              <div className="grid-2">
                <Field label="Ondertekenaar"><input value={signer.signerName} onChange={(e) => setSigner({ ...signer, signerName: e.target.value })} /></Field>
                <Field label="Functie"><input value={signer.signerRole} onChange={(e) => setSigner({ ...signer, signerRole: e.target.value })} /></Field>
                <Field label="E-mail"><input value={signer.signerEmail} onChange={(e) => setSigner({ ...signer, signerEmail: e.target.value })} /></Field>
                <Field label="Mobiel"><input value={signer.signerPhone} onChange={(e) => setSigner({ ...signer, signerPhone: e.target.value })} /></Field>
              </div>
              <div className="grid-2" style={{ marginTop: 8 }}>
                {d.fields.map((f) => (
                  <Field key={f.key} label={`${f.label}${f.required ? " *" : ""}`}>
                    <FieldInput def={f} value={values[f.key] ?? ""} onChange={(v) => setValues({ ...values, [f.key]: v })} />
                    {f.help && <div className="muted" style={{ fontSize: 12 }}>{f.help}</div>}
                  </Field>
                ))}
              </div>
              {d.missing.length > 0 && <div className="alert warning" style={{ marginTop: 12 }}>Nog in te vullen: {d.missing.join(", ")}</div>}
              {d.gaps > 0 && <div className="alert warning" style={{ marginTop: 12 }}>In de tekst staat {d.gaps}× […]: gegevens die het CRM niet kent (bijv. KvK- of btw-nummer bij de organisatie). Vul die aan bij Organisaties.</div>}
              <div className="row" style={{ marginTop: 16 }}>
                <button className="btn" onClick={() => save.mutate()} disabled={save.isPending}>Opslaan en voorbeeld bijwerken</button>
                <button className="btn primary" onClick={() => send.mutate()} disabled={send.isPending || !can("contracts.sign")} title={can("contracts.sign") ? "" : "Alleen wie namens Gecko tekent kan versturen"}>Versturen ter ondertekening</button>
                <button className="btn danger small" onClick={() => confirm("Concept verwijderen?") && del.mutate()}>Verwijderen</button>
              </div>
            </div>
          ) : (
            <div className="card">
              <h3>Ondertekening</h3>
              {d.signers.map((s) => (
                <div key={s.id} style={{ padding: "8px 0", borderBottom: "1px solid var(--border)" }}>
                  <div className="row" style={{ justifyContent: "space-between" }}>
                    <strong>{s.name}</strong>
                    <span className={`badge ${s.status === "signed" ? "green" : s.status === "declined" ? "red" : "yellow"}`}>{s.status === "signed" ? "Getekend" : s.status === "declined" ? "Geweigerd" : "Nog niet"}</span>
                  </div>
                  <div className="muted" style={{ fontSize: 13 }}>
                    {s.role === "gecko" ? "Namens Gecko" : "Wederpartij"} · {s.email}{s.phone ? ` · ${s.phone}` : ""}
                    {s.viewedAt && <> · geopend {formatDateTime(s.viewedAt)}</>}
                    {s.signedAt && <> · getekend {formatDateTime(s.signedAt)}</>}
                    {typeof s.evidence?.ip === "string" && <> · IP {s.evidence.ip}</>}
                  </div>
                  {s.hasIdCopy && can("contracts.hr") && <a className="btn small" style={{ marginTop: 6 }} href={`/api/contracts/${id}/id-copy`} target="_blank" rel="noreferrer">ID-kopie bekijken (wordt gelogd)</a>}
                </div>
              ))}
              <p className="muted" style={{ fontSize: 11, wordBreak: "break-all", marginTop: 8 }}>Documenthash: {d.documentHash}</p>
            </div>
          )}
        </div>
        <div className="card"><ContractDocument blocks={d.blocks} /></div>
      </div>

      {revoking && <Revoke id={id!} onClose={() => { setRevoking(false); refresh(); }} />}
      {signing && <GeckoSign id={id!} onClose={() => { setSigning(false); refresh(); }} />}
      {account && <CreateAccount id={id!} onClose={() => { setAccount(false); refresh(); }} />}
    </>
  );
}

function Revoke({ id, onClose }: { id: string; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const m = useMutation({ mutationFn: () => api.post(`/contracts/${id}/revoke`, { reason }), onSuccess: onClose });
  return (
    <Modal title="Contract intrekken" onClose={onClose}>
      <ErrorBox error={m.error} />
      <p>De ondertekenlink werkt daarna niet meer.</p>
      <Field label="Reden"><input value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
      <div className="row" style={{ marginTop: 12 }}><button className="btn danger" disabled={reason.trim().length < 3 || m.isPending} onClick={() => m.mutate()}>Intrekken</button></div>
    </Modal>
  );
}

function GeckoSign({ id, onClose }: { id: string; onClose: () => void }) {
  const [sig, setSig] = useState<string | null>(null);
  const m = useMutation({ mutationFn: () => api.post(`/contracts/${id}/sign`, { signature: `data:image/jpeg;base64,${sig}` }), onSuccess: () => { toast("Getekend; beide partijen krijgen de pdf"); onClose(); } });
  return (
    <Modal title="Ondertekenen namens Gecko" onClose={onClose}>
      <ErrorBox error={m.error} />
      <SignaturePad onChange={setSig} hint="Zet hier je handtekening" />
      <p className="muted" style={{ fontSize: 13 }}>Daarna maakt het CRM de getekende pdf (met bewijspagina) en mailt die naar de wederpartij.</p>
      <button className="btn primary" disabled={!sig || m.isPending} onClick={() => m.mutate()}>Ondertekenen</button>
    </Modal>
  );
}

function CreateAccount({ id, onClose }: { id: string; onClose: () => void }) {
  const roles = useRoles();
  const [roleIds, setRoleIds] = useState<string[]>([]);
  const m = useMutation({ mutationFn: () => api.post(`/contracts/${id}/create-account`, { roleIds }), onSuccess: () => { toast("Account aangemaakt; uitnodiging verstuurd"); onClose(); } });
  return (
    <Modal title="CRM-account aanmaken" onClose={onClose}>
      <ErrorBox error={m.error} />
      <p>De nieuwe medewerker krijgt een uitnodiging per e-mail om een wachtwoord en tweestapsverificatie in te stellen.</p>
      {(roles.data ?? []).map((r) => (
        <label key={r.id} className="checkbox">
          <input type="checkbox" checked={roleIds.includes(r.id)} onChange={(e) => setRoleIds(e.target.checked ? [...roleIds, r.id] : roleIds.filter((x) => x !== r.id))} />
          <span>{r.name}</span>
        </label>
      ))}
      <button className="btn primary" style={{ marginTop: 12 }} disabled={!roleIds.length || m.isPending} onClick={() => m.mutate()}>Account aanmaken</button>
    </Modal>
  );
}

function Templates() {
  const qc = useQueryClient();
  const t = useQuery({ queryKey: ["contract-templates"], queryFn: () => api.get<Template[]>("/contracts/templates") });
  const [editing, setEditing] = useState<Template | null>(null);
  const [body, setBody] = useState("");
  const [name, setName] = useState("");
  const save = useMutation({
    mutationFn: () => api.post(`/contracts/templates/${editing!.kind}`, { name, body }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["contract-templates"] }); setEditing(null); toast("Nieuwe versie opgeslagen"); },
  });
  if (t.isLoading) return <Loading />;
  return (
    <>
      <div className="card flush">
        <table>
          <thead><tr><th>Soort</th><th>Huidige versie</th><th>Sinds</th><th /></tr></thead>
          <tbody>
            {(t.data ?? []).map((x) => (
              <tr key={x.kind}>
                <td><strong>{x.label}</strong><div className="muted" style={{ fontSize: 12 }}>{KIND_HELP[x.kind]}</div></td>
                <td>v{x.current.version} · {x.current.name}</td>
                <td>{formatDate(x.current.createdAt)}</td>
                <td><button className="btn small" onClick={() => { setEditing(x); setBody(x.current.body); setName(x.current.name); }}>Bewerken</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editing && (
        <Modal title={`Sjabloon: ${editing.label}`} onClose={() => setEditing(null)} wide>
          <ErrorBox error={save.error} />
          <p className="muted" style={{ fontSize: 13 }}>
            Opslaan maakt een nieuwe versie; al verstuurde contracten houden hun eigen tekst. Opmaak: <code># titel</code>, <code>## kop</code>, <code>- opsomming</code>,
            <code>&gt; opmerking</code>, invulveld <code>{"{veld}"}</code>, alleen-als <code>[[als veld]] … [[einde]]</code> of <code>[[als veld=waarde]]</code>.
          </p>
          <Field label="Naam"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Tekst"><textarea value={body} onChange={(e) => setBody(e.target.value)} rows={22} style={{ fontFamily: "var(--mono, monospace)", fontSize: 13 }} /></Field>
          <details style={{ marginTop: 8 }}>
            <summary>Beschikbare invulvelden</summary>
            <div className="muted" style={{ fontSize: 13, columns: 2 }}>
              {[...editing.autoFields, ...editing.fields].map((f) => <div key={f.key}><code>{`{${f.key}}`}</code> {f.label}</div>)}
            </div>
          </details>
          <div className="row" style={{ marginTop: 12 }}><button className="btn primary" disabled={save.isPending} onClick={() => save.mutate()}>Opslaan als nieuwe versie</button></div>
        </Modal>
      )}
    </>
  );
}
