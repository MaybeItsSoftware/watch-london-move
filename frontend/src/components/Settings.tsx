import { memo } from 'react';
import { MAP_STYLES, isMapStyleKey } from '../config';
import type { MapStyleKey } from '../config';

type SettingsProps = {
  mapStyle: MapStyleKey;
  onMapStyleChange: (style: MapStyleKey) => void;
  onClose: () => void;
};

export const Settings = memo(function Settings({
  mapStyle,
  onMapStyleChange,
  onClose,
}: SettingsProps) {
  return (
    <aside className="settings panel" aria-label="Settings">
      <div className="legend-head">
        <span className="legend-title">Settings</span>
        <button className="icon-button" onClick={onClose} aria-label="Close settings">
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden focusable="false">
            <g stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M3 3l8 8M11 3l-8 8" />
            </g>
          </svg>
        </button>
      </div>

      <label className="settings-row">
        Map style
        <select
          value={mapStyle}
          onChange={(event) => {
            if (isMapStyleKey(event.target.value)) {
              onMapStyleChange(event.target.value);
            }
          }}
        >
          {Object.entries(MAP_STYLES).map(([key, style]) => (
            <option key={key} value={key}>
              {style.label}
            </option>
          ))}
        </select>
      </label>
    </aside>
  );
});
