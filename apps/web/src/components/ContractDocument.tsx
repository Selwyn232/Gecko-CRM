import type { ReactElement } from "react";

export interface ContractBlock {
  type: "title" | "heading" | "paragraph" | "item" | "note";
  text: string;
}

/** Contracttekst zoals de wederpartij hem ziet (dezelfde blokken als in de pdf). */
export function ContractDocument({ blocks }: { blocks: ContractBlock[] }) {
  const out: ReactElement[] = [];
  let items: string[] = [];
  const flush = () => {
    if (items.length) out.push(<ul key={`ul${out.length}`}>{items.map((t, i) => <li key={i}>{t}</li>)}</ul>);
    items = [];
  };
  blocks.forEach((b, i) => {
    if (b.type === "item") return void items.push(b.text);
    flush();
    if (b.type === "title") out.push(<h1 key={i}>{b.text}</h1>);
    else if (b.type === "heading") out.push(<h3 key={i}>{b.text}</h3>);
    else if (b.type === "note") out.push(<div key={i} className="alert warning">{b.text}</div>);
    else out.push(<p key={i}>{b.text}</p>);
  });
  flush();
  return <div className="contract-doc">{out}</div>;
}

export const CONTRACT_STATUS: Record<string, { label: string; color: string }> = {
  draft: { label: "Concept", color: "" },
  sent: { label: "Wacht op wederpartij", color: "yellow" },
  awaiting_gecko: { label: "Wacht op Gecko", color: "yellow" },
  signed: { label: "Getekend", color: "green" },
  declined: { label: "Geweigerd", color: "red" },
  revoked: { label: "Ingetrokken", color: "red" },
};

export const ContractStatus = ({ status }: { status: string }) => {
  const s = CONTRACT_STATUS[status] ?? { label: status, color: "" };
  return <span className={`badge ${s.color}`}>{s.label}</span>;
};

/** Bestand (ID-kopie) inlezen als data-URL. */
export const fileToDataUrl = (f: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(f);
  });
