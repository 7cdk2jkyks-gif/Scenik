import { useEffect, useRef, useState } from "react";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { loadGoogleMaps } from "@/lib/google-maps-loader";

type Suggestion = { id: string; text: string };

export function AddressAutocomplete({
  id,
  label,
  value,
  onChange,
  placeholder,
  providerEnabled = true,
  displayLabel,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  providerEnabled?: boolean;
  /** A non-editable device-location label; value remains the manual query. */
  displayLabel?: string;
}) {
  const [focused, setFocused] = useState(false);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  const sessionRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const timerRef = useRef<number | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const allowed = useRef(providerEnabled);
  allowed.current = providerEnabled;
  const requestVersion = useRef(0);

  useEffect(() => {
    if (displayLabel) {
      requestVersion.current += 1;
      if (timerRef.current) window.clearTimeout(timerRef.current);
      setSuggestions([]);
      setOpen(false);
    }
  }, [displayLabel]);

  useEffect(() => {
    if (!providerEnabled) {
      setSuggestions([]);
      setOpen(false);
    }
    return () => {
      requestVersion.current += 1;
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, [providerEnabled]);

  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  async function fetchSuggestions(input: string) {
    if (!allowed.current) return;
    const version = ++requestVersion.current;
    if (!input.trim() || input.trim().length < 2) {
      setSuggestions([]);
      setOpen(false);
      return;
    }
    try {
      await loadGoogleMaps();
      if (!allowed.current || version !== requestVersion.current) return;
      // Google returns a union for importLibrary; this literal requests Places.
      const places = (await google.maps.importLibrary("places")) as google.maps.PlacesLibrary;
      if (!allowed.current || version !== requestVersion.current) return;
      if (!sessionRef.current) sessionRef.current = new places.AutocompleteSessionToken();
      const { suggestions: s } = await places.AutocompleteSuggestion.fetchAutocompleteSuggestions({
        input,
        sessionToken: sessionRef.current,
      });
      if (!allowed.current || version !== requestVersion.current) return;
      const mapped: Suggestion[] = (s ?? [])
        .slice(0, 6)
        .map((sg, i) => {
          const p = sg.placePrediction;
          return {
            id: p?.placeId ?? `${i}`,
            text: p?.text?.toString?.() ?? "",
          };
        })
        .filter((x: Suggestion) => x.text);
      setSuggestions(mapped);
      setOpen(mapped.length > 0);
    } catch (e) {
      console.error("[autocomplete]", e);
    }
  }

  function onInput(e: React.ChangeEvent<HTMLInputElement>) {
    const v = e.target.value;
    onChange(v);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    requestVersion.current += 1;
    if (v.trim().length < 2) {
      setSuggestions([]);
      setOpen(false);
      return;
    }
    if (!allowed.current) return;
    timerRef.current = window.setTimeout(() => fetchSuggestions(v), 200);
  }

  function pick(s: Suggestion) {
    // Controlled onChange does not emit an input event. Invalidate pending work
    // here without suppressing the user's next real keystroke.
    requestVersion.current += 1;
    if (timerRef.current) window.clearTimeout(timerRef.current);
    onChange(s.text);
    setOpen(false);
    setSuggestions([]);
    sessionRef.current = null;
  }

  return (
    <div ref={wrapRef} className="address-field relative">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        value={displayLabel ? (focused ? "" : displayLabel) : value}
        onChange={onInput}
        placeholder={displayLabel || placeholder}
        autoComplete="off"
        onFocus={() => {
          setFocused(true);
          if (!displayLabel && suggestions.length > 0) setOpen(true);
        }}
        onBlur={() => setFocused(false)}
      />
      {open && suggestions.length > 0 && (
        <ul className="absolute z-30 mt-1 max-h-72 w-full overflow-auto rounded-md border border-border bg-popover shadow-paper">
          {suggestions.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(s)}
                className="block w-full px-3 py-2 text-left text-sm hover:bg-muted"
              >
                {s.text}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
