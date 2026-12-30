import { useEffect, useState } from 'react';
import type { RendererStats, SectionAlign, SectionField } from '../../render/api';
import { sectionLegend } from '../overlayLegend';
import { getRuntime } from '../runtime';
import { useLab } from '../store';
import { Icon } from './icons';

type Drawn = NonNullable<RendererStats['section']>;

function sameDrawn(a: Drawn | null, b: Drawn | null): boolean {
  if (!a || !b) return a === b;
  return (
    a.length === b.length &&
    a.depth === b.depth &&
    a.height === b.height &&
    a.velocity === b.velocity
  );
}

/**
 * Controls, colour scale and readout of the cross-section view. Where the view is narrow (a phone)
 * the styles show the slim colour scale alone, and it opens the rest, so the card does not hide
 * the cut it explains.
 */
export default function SectionCard() {
  const { align, field, orbits } = useLab((s) => s.section);
  const hasShip = useLab((s) => s.experiment.vessels.length > 0);
  const hs = useLab((s) => s.oceanHs);
  const rho = useLab((s) => s.experiment.environment.waterDensity);
  const g = useLab((s) => s.experiment.environment.gravity);
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const read = () => {
      const next = getRuntime().rendererApi?.stats.section ?? null;
      setDrawn((was) => (sameDrawn(was, next) ? was : next && { ...next }));
    };
    read();
    const id = window.setInterval(read, 250);
    return () => window.clearInterval(id);
  }, []);
  const set = useLab.getState().setSection;
  const spec = sectionLegend(field, { hs, rho, g }, drawn);
  return (
    <section className="hud__card section-card" aria-label="Cross-section" data-open={open}>
      <button
        type="button"
        className="section-card__bar"
        aria-expanded={open}
        aria-controls="section-card-settings"
        onClick={() => setOpen(!open)}
      >
        <span className="visually-hidden">Colour scale and settings: </span>
        {/* The unit stands at the other end. */}
        <span>{spec.ticks[0]!.split(' ')[0]}</span>
        <span className="legend__bar" style={{ background: spec.gradient }} />
        <span>{spec.ticks.at(-1)}</span>
        <Icon name="chevron-down" size={16} />
      </button>
      <div className="legend section-card__settings" id="section-card-settings">
        <div className="section-card__selects">
          <label>
            Colour by
            <select value={field} onChange={(e) => set({ field: e.target.value as SectionField })}>
              <option value="pressure">Pressure</option>
              <option value="speed">Water speed</option>
            </select>
          </label>
          <label>
            Cut along
            <select
              value={align === 'ship' && !hasShip ? 'waves' : align}
              onChange={(e) => set({ align: e.target.value as SectionAlign })}
            >
              <option value="waves">The waves</option>
              <option value="ship" disabled={!hasShip}>
                The ship
              </option>
              <option value="view">The screen</option>
            </select>
          </label>
        </div>
        <div className="legend__bar" style={{ background: spec.gradient }} aria-hidden="true" />
        <div className="legend__ticks">
          {spec.ticks.map((t) => (
            <span key={t}>{t}</span>
          ))}
        </div>
        <p className="legend__note">
          <strong>{spec.title}.</strong> {spec.note}
        </p>
        <label className="legend__toggle">
          <input
            type="checkbox"
            checked={orbits}
            onChange={(e) => set({ orbits: e.target.checked })}
          />
          Show water particles and their paths
        </label>
        <p className="legend__note" data-testid="section-size">
          {drawn
            ? `${metres(drawn.length)} long, ${metres(drawn.depth)} deep. Zoom to change it.`
            : 'Cutting the sea…'}
        </p>
      </div>
    </section>
  );
}

function metres(v: number): string {
  return v >= 1000 ? `${(v / 1000).toFixed(1)} km` : `${v.toFixed(v < 10 ? 1 : 0)} m`;
}
