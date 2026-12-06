import React, { useEffect, useRef, useState } from 'react';
import { MapPin, Loader2 } from 'lucide-react';

interface CitySearchProps {
  /** The currently chosen place label, e.g. "Kyoto, Japan". */
  value: string;
  /** True when the current value came from a search result and has coordinates. */
  hasCoordinates: boolean;
  onSelect: (label: string, latitude: number, longitude: number) => void;
  inputClassName?: string;
}

interface GeoResult {
  id: number;
  name: string;
  admin1?: string;
  country?: string;
  latitude: number;
  longitude: number;
}

// Open-Meteo geocoding: free, keyless, same provider as the wind data
const GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search';

const labelFor = (r: GeoResult) => [r.name, r.admin1 && r.admin1 !== r.name ? r.admin1 : null, r.country].filter(Boolean).join(', ');

/**
 * City picker with real coordinates. Letters travel the true distance between two cities,
 * so a place only counts once it is picked from the results.
 */
export const CitySearch: React.FC<CitySearchProps> = ({ value, hasCoordinates, onSelect, inputClassName }) => {
  const [query, setQuery] = useState(value);
  const [results, setResults] = useState<GeoResult[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [lookupFailed, setLookupFailed] = useState(false);
  const requestId = useRef(0);

  useEffect(() => {
    setQuery(value);
  }, [value]);

  useEffect(() => {
    const term = query.trim();
    if (!isOpen || term.length < 2 || (hasCoordinates && term === value)) {
      setResults([]);
      return;
    }
    const id = ++requestId.current;
    const timer = setTimeout(async () => {
      setIsLoading(true);
      setLookupFailed(false);
      try {
        const res = await fetch(`${GEOCODING_URL}?name=${encodeURIComponent(term)}&count=6&language=en&format=json`);
        const json = await res.json();
        if (id === requestId.current) setResults(json.results || []);
      } catch {
        if (id === requestId.current) {
          setResults([]);
          setLookupFailed(true);
        }
      } finally {
        if (id === requestId.current) setIsLoading(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [query, isOpen, hasCoordinates, value]);

  const choose = (r: GeoResult) => {
    const label = labelFor(r);
    setQuery(label);
    setIsOpen(false);
    setResults([]);
    onSelect(label, r.latitude, r.longitude);
  };

  const showUnconfirmed = query.trim() !== '' && (!hasCoordinates || query.trim() !== value);

  return (
    <div className="relative">
      <MapPin className="w-4 h-4 text-stone-400 absolute left-3.5 top-[1.15rem] -translate-y-1/2 pointer-events-none" />
      <input
        type="text"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setIsOpen(true);
        }}
        onFocus={() => setIsOpen(true)}
        onBlur={() => setTimeout(() => setIsOpen(false), 150)}
        placeholder="Search your city, e.g. Pune or Lisbon"
        className={
          inputClassName ||
          'w-full pl-10 pr-9 py-2.5 rounded-xl bg-stone-50 border border-stone-200 text-stone-900 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-600 transition-all placeholder:text-stone-400'
        }
        autoComplete="off"
      />
      {isLoading && <Loader2 className="w-4 h-4 text-stone-400 absolute right-3 top-[1.15rem] -translate-y-1/2 animate-spin" />}

      {isOpen && results.length > 0 && (
        <ul className="absolute z-20 mt-1 w-full max-h-56 overflow-y-auto rounded-xl bg-white border border-stone-200 shadow-lg text-sm">
          {results.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(r)}
                className="w-full text-left px-3.5 py-2 hover:bg-amber-50 text-stone-800"
              >
                {labelFor(r)}
              </button>
            </li>
          ))}
        </ul>
      )}

      {showUnconfirmed && !isOpen && (
        <p className="mt-1 text-[11px] text-amber-700">Pick your city from the list so letters travel the real distance.</p>
      )}
      {lookupFailed && (
        <p className="mt-1 text-[11px] text-rose-600">City search is unavailable right now. Please try again shortly.</p>
      )}
    </div>
  );
};
