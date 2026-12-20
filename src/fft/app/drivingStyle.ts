export type DrivingStyle = 'realistic' | 'cinematic';

/** Realistic driving is the default. The URL can open the cinematic experience directly. */
export function initialDrivingStyle(search: string): DrivingStyle {
  return new URLSearchParams(search).get('style') === 'cinematic' ? 'cinematic' : 'realistic';
}

export function mountDrivingStyleButton(parent: HTMLElement, initial: DrivingStyle,
  change: (style: DrivingStyle) => void): (style: DrivingStyle) => void {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'driving-style-toggle';
  let current = initial;
  const paint = (style: DrivingStyle) => {
    current = style;
    button.textContent = `Driving: ${style === 'realistic' ? 'Realistic' : 'Cinematic'} · R`;
    button.setAttribute('aria-label', `Driving mode ${style}. Switch driving mode`);
  };
  button.addEventListener('click', () => change(current === 'realistic' ? 'cinematic' : 'realistic'));
  parent.appendChild(button);
  paint(initial);
  return paint;
}

/** A small helm display, refreshed at 4 Hz to keep DOM work out of the frame loop. */
export class HelmReadout {
  private readonly el: HTMLElement;
  private readonly speed: HTMLElement;
  private readonly heading: HTMLElement;
  private readonly throttle: HTMLElement;
  private elapsed = 0;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('aside');
    this.el.className = 'helm-readout';
    this.el.setAttribute('aria-label', 'Helm instruments');
    this.el.innerHTML = '<div class="helm-title">HELM</div><div class="helm-speed">0 <small>kn</small></div><div class="helm-details"><span class="helm-heading">000°</span><span class="helm-throttle">Throttle 0%</span></div><div class="helm-hint">W/S throttle · A/D steer · C view · Space brake</div>';
    this.speed = this.el.querySelector('.helm-speed')!;
    this.heading = this.el.querySelector('.helm-heading')!;
    this.throttle = this.el.querySelector('.helm-throttle')!;
    parent.appendChild(this.el);
  }

  setVisible(visible: boolean): void { this.el.hidden = !visible; }

  update(dt: number, speed: number, heading: number, throttle: number): void {
    this.elapsed += dt;
    if (this.elapsed < 0.25) return;
    this.elapsed = 0;
    const knots = Math.round(Math.abs(speed) * 1.94384);
    const degrees = Math.round((-heading * 180 / Math.PI % 360 + 360) % 360) % 360;
    this.speed.innerHTML = `${knots} <small>kn</small>`;
    this.heading.textContent = `${String(degrees).padStart(3, '0')}°`;
    this.throttle.textContent = `Throttle ${Math.round(Math.abs(throttle) * 100)}%${throttle < 0 ? ' R' : ''}`;
  }
}
