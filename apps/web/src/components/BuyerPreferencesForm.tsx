import { useState } from "react";
import type { BuyerPreferences } from "../lib/api";

const COMMON_AREAS = ["Austin", "TX", "Dallas", "COIMBATORE", "Miami", "FL", "New York", "NY", "Los Angeles", "CA"];
const COMMON_TYPES = ["Single Family", "Luxury Villa", "Townhouse", "Condominium"];

interface BuyerPreferencesFormProps {
  initial?: BuyerPreferences | null;
  submitLabel?: string;
  secondaryLabel?: string;
  onSecondary?: () => void;
  onSubmit: (prefs: BuyerPreferences) => void | Promise<void>;
  submitting?: boolean;
}

export function BuyerPreferencesForm({
  initial,
  submitLabel = "Save Preferences",
  secondaryLabel,
  onSecondary,
  onSubmit,
  submitting = false,
}: BuyerPreferencesFormProps) {
  const [selectedAreas, setSelectedAreas] = useState<string[]>(initial?.preferred_areas ?? []);
  const [customArea, setCustomArea] = useState("");
  const [selectedTypes, setSelectedTypes] = useState<string[]>(initial?.preferred_types ?? []);
  const [minBudget, setMinBudget] = useState(
    initial?.min_budget_usd != null ? String(initial.min_budget_usd) : ""
  );
  const [maxBudget, setMaxBudget] = useState(
    initial?.max_budget_usd != null ? String(initial.max_budget_usd) : ""
  );
  const [minBedrooms, setMinBedrooms] = useState(
    initial?.min_bedrooms != null ? String(initial.min_bedrooms) : ""
  );
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [validationError, setValidationError] = useState<string | null>(null);

  const toggleItem = (list: string[], setList: (next: string[]) => void, value: string) => {
    if (list.includes(value)) {
      setList(list.filter((item) => item !== value));
    } else {
      setList([...list, value]);
    }
  };

  const addCustomArea = () => {
    const trimmed = customArea.trim();
    if (!trimmed) return;
    if (!selectedAreas.includes(trimmed)) {
      setSelectedAreas([...selectedAreas, trimmed]);
    }
    setCustomArea("");
  };

  const handleApply = async () => {
    setValidationError(null);
    const pendingCustom = customArea.trim();
    const finalAreas =
      pendingCustom && !selectedAreas.includes(pendingCustom)
        ? [...selectedAreas, pendingCustom]
        : selectedAreas;

    if (finalAreas.length === 0 && selectedTypes.length === 0) {
      setValidationError("Select at least one preferred area or property type.");
      return;
    }

    await onSubmit({
      preferred_areas: finalAreas,
      preferred_types: selectedTypes,
      min_budget_usd: minBudget.trim() ? Number(minBudget) : null,
      max_budget_usd: maxBudget.trim() ? Number(maxBudget) : null,
      min_bedrooms: minBedrooms.trim() ? Number(minBedrooms) : null,
      notes: notes.trim() || null,
    });
  };

  return (
    <div style={{ display: "grid", gap: "14px" }}>
      <div className="form-field">
        <span className="form-label">Preferred Areas / Cities / States</span>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
          {COMMON_AREAS.map((area) => {
            const active = selectedAreas.includes(area);
            return (
              <button
                key={area}
                type="button"
                className={`btn btn-sm ${active ? "btn-primary" : "btn-secondary"}`}
                onClick={() => toggleItem(selectedAreas, setSelectedAreas, area)}
              >
                {area}
              </button>
            );
          })}
          {selectedAreas
            .filter((a) => !COMMON_AREAS.includes(a))
            .map((area) => (
              <button
                key={area}
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => toggleItem(selectedAreas, setSelectedAreas, area)}
              >
                {area} ×
              </button>
            ))}
        </div>
        <div style={{ display: "flex", gap: "8px", marginTop: "6px" }}>
          <input
            aria-label="Custom Preferred Area"
            className="input"
            placeholder="Add city or state (e.g. Phoenix, AZ)"
            value={customArea}
            onChange={(e) => setCustomArea(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addCustomArea();
              }
            }}
          />
          <button type="button" className="btn btn-secondary btn-sm" onClick={addCustomArea}>
            Add
          </button>
        </div>
      </div>

      <div className="form-field">
        <span className="form-label">Preferred Property Types</span>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
          {COMMON_TYPES.map((ptype) => {
            const active = selectedTypes.includes(ptype);
            return (
              <button
                key={ptype}
                type="button"
                className={`btn btn-sm ${active ? "btn-primary" : "btn-secondary"}`}
                onClick={() => toggleItem(selectedTypes, setSelectedTypes, ptype)}
              >
                {ptype}
              </button>
            );
          })}
        </div>
      </div>

      <div className="form-grid" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: "10px" }}>
        <div className="form-field">
          <label htmlFor="pref-min-budget" className="form-label">
            Min Budget ($)
          </label>
          <input
            id="pref-min-budget"
            type="number"
            min={0}
            className="input"
            placeholder="500000"
            value={minBudget}
            onChange={(e) => setMinBudget(e.target.value)}
          />
        </div>
        <div className="form-field">
          <label htmlFor="pref-max-budget" className="form-label">
            Max Budget ($)
          </label>
          <input
            id="pref-max-budget"
            type="number"
            min={0}
            className="input"
            placeholder="1500000"
            value={maxBudget}
            onChange={(e) => setMaxBudget(e.target.value)}
          />
        </div>
        <div className="form-field">
          <label htmlFor="pref-min-beds" className="form-label">
            Min Bedrooms
          </label>
          <input
            id="pref-min-beds"
            type="number"
            min={0}
            className="input"
            placeholder="3"
            value={minBedrooms}
            onChange={(e) => setMinBedrooms(e.target.value)}
          />
        </div>
      </div>

      <div className="form-field">
        <label htmlFor="pref-notes" className="form-label">
          Additional Preference Notes
        </label>
        <input
          id="pref-notes"
          className="input"
          placeholder="Gated community, corner plot, pool..."
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>

      {validationError && (
        <div style={{ color: "var(--danger, #b91c1c)", fontSize: "0.82rem", fontWeight: 600 }}>
          {validationError}
        </div>
      )}

      <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end", flexWrap: "wrap" }}>
        {secondaryLabel && onSecondary && (
          <button type="button" className="btn btn-secondary" onClick={onSecondary}>
            {secondaryLabel}
          </button>
        )}
        <button
          type="button"
          className="btn btn-primary"
          disabled={submitting}
          onClick={() => void handleApply()}
        >
          {submitting ? "Saving..." : submitLabel}
        </button>
      </div>
    </div>
  );
}
