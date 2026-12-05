import PDFDocument from "pdfkit";
import { toBlocks } from "./templates.js";

export interface PdfSigner {
  role: "counterparty" | "gecko";
  name: string;
  roleLabel: string;
  signedAt: Date;
  signaturePng: Buffer | null;
  evidence: Record<string, unknown>;
}

const ORANGE = "#fc8801";
const INK = "#1f2a24";
const MUTED = "#5f6b62";

const stamp = (d: Date) => new Intl.DateTimeFormat("nl-NL", { timeZone: "Europe/Amsterdam", dateStyle: "long", timeStyle: "medium" }).format(d);

/**
 * Getekend contract als pdf: de tekst, een handtekeningenpagina en een bewijspagina.
 * Elke pagina vermeldt het contractnummer en de documenthash, zodat een losse pagina herleidbaar is.
 */
export function contractPdf(input: {
  title: string;
  number: string;
  companyName: string;
  body: string;
  documentHash: string;
  sentAt: Date;
  signers: PdfSigner[];
}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margins: { top: 64, bottom: 64, left: 64, right: 64 },
      bufferPages: true,
      info: { Title: `${input.title} ${input.number}`, Author: input.companyName, Subject: `Documenthash ${input.documentHash}` },
    });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const width = doc.page.width - 128;
    // Kop
    doc.fillColor(ORANGE).font("Helvetica-Bold").fontSize(11).text(input.companyName.toUpperCase(), { characterSpacing: 1 });
    doc.fillColor(MUTED).font("Helvetica").fontSize(9).text(`Contract ${input.number}`);
    doc.moveDown(1.2);

    for (const b of toBlocks(input.body)) {
      if (b.type === "title") {
        doc.fillColor(INK).font("Helvetica-Bold").fontSize(20).text(b.text);
        doc.moveDown(0.6);
      } else if (b.type === "heading") {
        doc.moveDown(0.5);
        doc.fillColor(INK).font("Helvetica-Bold").fontSize(12).text(b.text);
        doc.moveDown(0.25);
      } else if (b.type === "item") {
        doc.fillColor(INK).font("Helvetica").fontSize(10.5).text(`•  ${b.text}`, { indent: 0, paragraphGap: 3, align: "left" });
      } else if (b.type === "note") {
        doc.fillColor("#9a6200").font("Helvetica-Oblique").fontSize(9.5).text(b.text, { paragraphGap: 6 });
      } else {
        doc.fillColor(INK).font("Helvetica").fontSize(10.5).text(b.text, { paragraphGap: 6, align: "left", lineGap: 1.5 });
      }
    }

    // Handtekeningen
    doc.addPage();
    doc.fillColor(INK).font("Helvetica-Bold").fontSize(16).text("Ondertekening");
    doc.moveDown(0.8);
    for (const s of input.signers) {
      const top = doc.y;
      doc.fillColor(MUTED).font("Helvetica").fontSize(9).text(s.roleLabel.toUpperCase(), { characterSpacing: 0.5 });
      doc.fillColor(INK).font("Helvetica-Bold").fontSize(12).text(s.name);
      doc.fillColor(MUTED).font("Helvetica").fontSize(9.5).text(`Getekend op ${stamp(s.signedAt)}`);
      if (s.signaturePng) {
        try {
          doc.image(s.signaturePng, 64, doc.y + 6, { fit: [220, 90] });
        } catch {
          /* onleesbare afbeelding: tekst blijft staan */
        }
      }
      doc.y = top + 150;
      doc.moveTo(64, doc.y - 20).lineTo(64 + width, doc.y - 20).strokeColor("#e5e1da").lineWidth(0.5).stroke();
    }

    // Bewijs
    doc.addPage();
    doc.fillColor(INK).font("Helvetica-Bold").fontSize(16).text("Bewijs van ondertekening");
    doc.moveDown(0.4);
    doc
      .fillColor(MUTED)
      .font("Helvetica")
      .fontSize(9.5)
      .text(
        "Deze pagina legt vast hoe het contract is ondertekend. De documenthash is een vingerafdruk (SHA-256) van de tekst zoals die is verstuurd; bij elke wijziging verandert de hash.",
      );
    doc.moveDown(0.8);
    const row = (label: string, value: string) => {
      const y = doc.y;
      doc.fillColor(MUTED).font("Helvetica").fontSize(9.5).text(label, 64, y, { width: 150 });
      doc.fillColor(INK).font("Helvetica").fontSize(9.5).text(value || "—", 220, y, { width: width - 156 });
      doc.x = 64;
      doc.moveDown(0.35);
    };
    row("Contract", `${input.title} (${input.number})`);
    row("Verstuurd", stamp(input.sentAt));
    row("Documenthash", input.documentHash);
    for (const s of input.signers) {
      doc.moveDown(0.6);
      doc.fillColor(INK).font("Helvetica-Bold").fontSize(11).text(`${s.roleLabel}: ${s.name}`, 64);
      doc.moveDown(0.2);
      const e = s.evidence;
      row("Getekend op", stamp(s.signedAt));
      if (e.email) row("E-mail", String(e.email));
      if (e.phone) row("Telefoon (code)", `${e.phone}${e.codeChannel ? ` via ${e.codeChannel}` : ""}`);
      if (e.method) row("Methode", String(e.method));
      if (e.ip) row("IP-adres", String(e.ip));
      if (e.userAgent) row("Apparaat", String(e.userAgent).slice(0, 180));
      if (e.idCopy) row("ID-kopie", "Ontvangen (versleuteld bewaard)");
    }

    // Voettekst op elke pagina
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      // Onderste marge tijdelijk weg, anders maakt pdfkit voor de voettekst een nieuwe pagina aan.
      const bottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc
        .fillColor(MUTED)
        .font("Helvetica")
        .fontSize(7.5)
        .text(`${input.number} · hash ${input.documentHash.slice(0, 16)}… · pagina ${i + 1} van ${range.count}`, 64, doc.page.height - 44, {
          width,
          align: "center",
          lineBreak: false,
        });
      doc.page.margins.bottom = bottom;
    }
    doc.end();
  });
}
