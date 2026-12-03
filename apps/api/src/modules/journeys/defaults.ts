/**
 * Startinrichting van de klantreis (zie docs/03). Wordt per productgroep aangemaakt als die nog geen
 * statussen heeft. Daarna volledig aan te passen in het beheer.
 */
export interface DefaultStatus {
  key: string;
  name: string;
  phase: string;
  color: string;
  isInitial?: boolean;
  isFinal?: boolean;
  invoiceTrigger?: "deposit" | "final";
  autoOnEvents?: string[];
  next: string[];
}

/** B89: geen schouw meer (de adviseur van de verkooppartner schouwt bij de offerte). Order → installatie. */
export const DEFAULT_JOURNEY: DefaultStatus[] = [
  { key: "order_getekend", name: "Offerte getekend", phase: "Verkoop", color: "blue", isInitial: true, next: ["wacht_financiering", "installatie_inplannen", "installatie_ingepland"] },
  { key: "wacht_financiering", name: "Wacht op financiering", phase: "Financiering", color: "yellow", next: ["installatie_inplannen", "installatie_ingepland"] },
  { key: "installatie_inplannen", name: "Installatie in te plannen", phase: "Installatie", color: "yellow", next: ["installatie_ingepland"] },
  { key: "installatie_ingepland", name: "Installatie ingepland — aanbetaling open", phase: "Installatie", color: "blue", invoiceTrigger: "deposit", autoOnEvents: ["installation.scheduled"], next: ["aanbetaling_ontvangen", "oplevering_controle", "installatie_inplannen"] },
  { key: "aanbetaling_ontvangen", name: "Installatie ingepland — aanbetaling ontvangen", phase: "Installatie", color: "green", autoOnEvents: ["deposit.paid"], next: ["oplevering_controle", "installatie_inplannen"] },
  { key: "oplevering_controle", name: "Opgeleverd — controle rapport", phase: "Installatie", color: "blue", autoOnEvents: ["installation.report_submitted"], next: ["eindfactuur_open", "installatie_inplannen"] },
  { key: "eindfactuur_open", name: "Eindfactuur open", phase: "Afronding", color: "yellow", invoiceTrigger: "final", autoOnEvents: ["installation.report_approved"], next: ["afgerond"] },
  { key: "afgerond", name: "Afgerond", phase: "Afronding", color: "green", isFinal: true, autoOnEvents: ["final.paid"], next: [] },
  { key: "geannuleerd", name: "Geannuleerd", phase: "Afronding", color: "red", isFinal: true, next: [] },
];

/** Annuleren kan vanuit elke niet-eindstatus. */
export const CANCEL_KEY = "geannuleerd";
