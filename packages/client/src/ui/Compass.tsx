import {
  BalanceSchema,
  SourceWindDefSchema,
  angleDifference,
  pointOfSailMultiplier,
  project,
  windAt,
} from '@poputnogo-vetra/core';
import type { WindDef, WorldState } from '@poputnogo-vetra/core';
import balance from '../../../../data/balance.json';
import sourceWind from '../../../../data/wind.json';
import { t, type TranslationKey } from '../i18n/t';

const source = SourceWindDefSchema.parse(sourceWind);
const gameBalance = BalanceSchema.parse(balance);
const wind: WindDef = {
  ...source,
  regions: source.regions.map((region) => ({
    ...region,
    ...project(region.lon, region.lat),
  })),
};
const SECTOR_COUNT = 24;
const SECTOR_DEGREES = 360 / SECTOR_COUNT;
const INNER_RADIUS = 48;
const OUTER_RADIUS = 70;
const CENTER = 80;
const DEG_TO_RAD = Math.PI / 180;
const LOW_MULTIPLIER = Math.min(
  ...gameBalance.windCurve.map((point) => point[1]),
);
const HIGH_MULTIPLIER = Math.max(
  ...gameBalance.windCurve.map((point) => point[1]),
);

function polar(radius: number, degrees: number): { x: number; y: number } {
  const radians = degrees * DEG_TO_RAD;
  return {
    x: CENTER + radius * Math.sin(radians),
    y: CENTER - radius * Math.cos(radians),
  };
}

function sectorPath(start: number, end: number): string {
  const outerStart = polar(OUTER_RADIUS, start);
  const outerEnd = polar(OUTER_RADIUS, end);
  const innerEnd = polar(INNER_RADIUS, end);
  const innerStart = polar(INNER_RADIUS, start);
  return `M ${outerStart.x} ${outerStart.y} A ${OUTER_RADIUS} ${OUTER_RADIUS} 0 0 1 ${outerEnd.x} ${outerEnd.y} L ${innerEnd.x} ${innerEnd.y} A ${INNER_RADIUS} ${INNER_RADIUS} 0 0 0 ${innerStart.x} ${innerStart.y} Z`;
}

function pointOfSailKey(theta: number): TranslationKey {
  if (theta <= 30) return 'ui.compass.headwind';
  if (theta <= 60) return 'ui.compass.closeHauled';
  if (theta <= 90) return 'ui.compass.beamReach';
  if (theta <= 150) return 'ui.compass.broadReach';
  return 'ui.compass.run';
}

/** Shows geographic courses, local wind, and their sail-speed multipliers. */
export function Compass({ state }: { state: WorldState }) {
  const ship = state.player.ship;
  const windFrom = windAt(state, { wind }, ship.x, ship.y);
  const angle = Math.abs(angleDifference(ship.heading, windFrom));
  const multiplier = pointOfSailMultiplier(angle, gameBalance);
  const sectors = Array.from({ length: SECTOR_COUNT }, (_, index) => {
    const middle = index * SECTOR_DEGREES;
    const theta = Math.abs(angleDifference(middle, windFrom));
    const value = pointOfSailMultiplier(theta, gameBalance);
    const fraction =
      (value - LOW_MULTIPLIER) / (HIGH_MULTIPLIER - LOW_MULTIPLIER);
    return {
      path: sectorPath(
        middle - SECTOR_DEGREES / 2 + 0.4,
        middle + SECTOR_DEGREES / 2 - 0.4,
      ),
      color: `hsl(${Math.round(6 + fraction * 118)} 64% 47%)`,
    };
  });

  return (
    <aside class="hud-compass hud-surface" aria-label={t('ui.compass.title')}>
      <div class="hud-section-title">{t('ui.compass.title')}</div>
      <svg
        viewBox="0 0 160 160"
        role="img"
        aria-label={t('ui.compass.diagram')}
      >
        <circle cx="80" cy="80" r="73" class="compass-disc" />
        {sectors.map((sector, index) => (
          <path key={index} d={sector.path} fill={sector.color} />
        ))}
        <text x="80" y="21" class="compass-north" text-anchor="middle">
          {t('ui.compass.north')}
        </text>
        <g
          class="compass-wind-arrow"
          transform={`rotate(${windFrom + 180} 80 80)`}
        >
          <path d="M 80 36 L 73 48 L 77 48 L 77 59 L 83 59 L 83 48 L 87 48 Z" />
        </g>
        <g
          class="compass-ship-arrow"
          transform={`rotate(${ship.heading} 80 80)`}
        >
          <path d="M 80 49 L 68 93 L 80 87 L 92 93 Z" />
          <path d="M 80 56 L 80 86" />
        </g>
        <circle cx="80" cy="80" r="4" class="compass-center" />
      </svg>
      <div class="compass-key">
        <span class="compass-key-ship">{t('ui.compass.ship')}</span>
        <span class="compass-key-wind">{t('ui.compass.wind')}</span>
      </div>
      <strong class="compass-course">
        {t(pointOfSailKey(angle))}{' '}
        {t('ui.compass.multiplier', {
          value: multiplier.toFixed(multiplier < 0.2 ? 2 : 1),
        })}
      </strong>
    </aside>
  );
}
