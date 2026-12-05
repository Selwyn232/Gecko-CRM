import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "../api";

interface Hint {
  status: "ok" | "warning" | "error" | "unavailable";
  message: string;
  suggestion?: string;
}

/**
 * Controle van een telefoonnummer of e-mailadres terwijl je typt (Bird Lookup, via de server).
 * Alleen een hint: opslaan blijft altijd mogelijk. Het oorspronkelijke adres (bij wijzigen) wordt niet opnieuw gecontroleerd.
 */
export function ContactHint({ kind, value, initial, onSuggestion }: { kind: "phone" | "email"; value: string; initial?: string | null; onSuggestion?: (v: string) => void }) {
  const [debounced, setDebounced] = useState(value.trim());
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value.trim()), 800);
    return () => clearTimeout(t);
  }, [value]);
  const enabled = debounced.length >= (kind === "phone" ? 8 : 6) && debounced !== (initial ?? "").trim() && (kind === "phone" || debounced.includes("."));
  const q = useQuery({
    queryKey: ["lookup", kind, debounced],
    queryFn: () => api.post<Hint>("/lookup", { kind, value: debounced }),
    enabled,
    staleTime: Infinity,
    retry: false,
  });
  if (!enabled || !q.data || q.data.status === "unavailable" || debounced !== value.trim()) return null;
  const h = q.data;
  return (
    <span className={`contact-hint ${h.status}`} role={h.status === "ok" ? undefined : "status"}>
      {h.status === "ok" ? "✓ " : "⚠ "}
      {h.message}
      {h.suggestion && onSuggestion && (
        <>
          {" "}
          <button type="button" className="link-btn" onClick={() => onSuggestion(h.suggestion!)}>Gebruik {h.suggestion}</button>
        </>
      )}
    </span>
  );
}
