const SHORTCUTS: [string, string][] = [
  ['Space', 'Play / pause'],
  ['.', 'Step 0.1 s (while paused)'],
  ['R', 'Restart the experiment from t = 0'],
  ['[ / ]', 'Slower / faster simulation'],
  ['C', 'Cycle camera (orbit, top, follow, bridge, plane)'],
  ['O', 'Cycle surface overlay'],
  ['F', 'Follow the selected vessel'],
  ['V', 'Enlarge the 3D view (hide or restore the side panels and charts)'],
  ['X', 'Open or close the cross-section'],
  ['S', 'Open or close the split screen'],
  ['Esc', 'Clear selection / close dialog (in the Plane view: land)'],
  ['C (Plane view)', 'Cycle the plane camera (chase, cockpit, wing, fly-by)'],
  ['N (Plane view)', 'Change to the next aircraft'],
  ['Delete', 'Remove the selected item'],
  ['Ctrl + Z / Ctrl + Shift + Z', 'Undo / redo'],
  ['Arrow keys, + / −, Home', 'Orbit, zoom and reset the 3D view (when the view is focused)'],
  ['?', 'This help'],
];

export default function HelpContent() {
  return (
    <div className="prose">
      <h3>What is this?</h3>
      <p>
        Wave Laboratory simulates ocean waves from oceanographic wave spectra and lets you put ships
        into them. Waves come from linear (Airy) wave theory with choppy Lagrangian displacement;
        ships feel the same waves through pressure integration over their instantaneous wetted hull,
        with added mass, damping, propulsion and steering.
      </p>
      <h3>Getting started</h3>
      <p>
        Pick a preset, or edit the sea in the <strong>Scene</strong> panel: add wave systems
        (spectra, wind seas or regular waves), vessels and wave gauges. Select anything to edit it
        in the <strong>Inspector</strong>. Data appears in the dock at the bottom; the Statistics
        tab can export everything as CSV, and the Response tab measures how a ship answers waves of
        each period. On a phone the ocean fills the top of the screen and Scene, Inspector and Data
        switch underneath it. Drag with one finger to orbit and pinch with two fingers to zoom. On a
        laptop, drag the edges of the 3D view to make it larger, hide a panel from its header, or
        press <kbd>V</kbd> to enlarge the ocean. Presets stays in the header; everything else is in
        the More menu, including Settings for theme and graphics quality.
      </p>
      <h3>Day, night and weather</h3>
      <p>
        The sky follows a day:night cycle: the sun rises in the east around 06:00, crosses the south
        and sets in the west around 18:00, and the moon and stars come out at night. The clock runs
        with the simulation (faster at higher speeds, stopped while paused). Clouds, rain and
        squalls come from the experiment's weather (Weather in the Scene panel) and darken the sky
        by day and night alike. Turn the cycle off, change the day length or set the time under{' '}
        <strong>Settings → Day &amp; night</strong>; islands, sea life, birds, sailors and planes
        can be switched off there too. None of this affects the physics.
      </p>
      <h3>Keyboard shortcuts</h3>
      <table className="data-table">
        <caption className="visually-hidden">Keyboard shortcuts</caption>
        <thead>
          <tr>
            <th scope="col">Keys</th>
            <th scope="col">Action</th>
          </tr>
        </thead>
        <tbody>
          {SHORTCUTS.map(([k, a]) => (
            <tr key={k}>
              <td style={{ textAlign: 'left' }}>
                <kbd>{k}</kbd>
              </td>
              <td style={{ textAlign: 'left', whiteSpace: 'normal' }}>{a}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>Scientific notes</h3>
      <p>
        Spectra: JONSWAP, Pierson–Moskowitz and Bretschneider, with the TMA finite-depth factor;
        wind seas follow Hasselmann et al. (1973) fetch-limited growth. Directional spreading:
        Mitsuyasu, cos-2s or Donelan–Banner. Dispersion includes finite depth and surface tension.
        The sea is a sum of four FFT cascades (1 km down to centimetre ripples); the ship physics
        uses the same components at wavelengths above ~2.7 m.
      </p>
      <p>
        Limits: linear wave theory (no wave–wave interaction or true breaking dynamics), constant
        added mass and empirical damping. Model-validity warnings appear in the inspector when you
        leave the range where these assumptions hold.
      </p>
    </div>
  );
}
