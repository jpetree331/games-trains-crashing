import type {
  HotspotObstacleKind,
  PhysicsModeId,
  StageId,
  ThrottleLevel,
  TrainConsistId,
} from '../core/types';
import type { CameraModeId } from '../renderer/CameraDirector';

/**
 * Pure inline SVG illustration library (zero external assets, zero network fetches).
 * Designed for zero-reading kid-friendly recognition alongside realistic train silhouettes.
 */

export function getStageSvg(stageId: StageId): string {
  switch (stageId) {
    case 'canyon_bridge':
      return `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <rect x="3" y="6" width="58" height="52" rx="10" fill="#1E3A5F"/>
        <path d="M3 45 H61 V58 H3 Z" fill="#1D78B4"/>
        <path d="M5 47 Q16 44 26 47 T47 47 T60 47" stroke="#7AD3FF" stroke-width="2" stroke-linecap="round"/>
        <path d="M3 25 L16 25 L19 52 L3 52 Z" fill="#A65A38"/>
        <path d="M61 25 L48 25 L45 52 L61 52 Z" fill="#A65A38"/>
        <rect x="21" y="25" width="4" height="27" fill="#9AA3B2"/>
        <rect x="39" y="25" width="4" height="27" fill="#9AA3B2"/>
        <path d="M12 25 H52 M15 16 H49 M15 25 L23 16 L32 25 L41 16 L49 25" stroke="#E5ECF4" stroke-width="2.6" stroke-linejoin="round"/>
        <rect x="20" y="19" width="18" height="5" rx="1.5" fill="#F59E0B"/>
        <rect x="21" y="20" width="4" height="2.5" rx="0.5" fill="#1E293B"/>
      </svg>`;

    case 'downtown_crossing':
      return `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <rect x="3" y="6" width="58" height="52" rx="10" fill="#1B2A44"/>
        <rect x="8" y="14" width="16" height="36" rx="2" fill="#38BDF8"/>
        <rect x="11" y="18" width="3" height="28" fill="#BAE6FD" opacity="0.7"/>
        <rect x="17" y="18" width="3" height="28" fill="#BAE6FD" opacity="0.7"/>
        <rect x="27" y="10" width="15" height="40" rx="2" fill="#2563EB"/>
        <rect x="30" y="14" width="9" height="4" fill="#93C5FD"/>
        <rect x="30" y="22" width="9" height="4" fill="#93C5FD"/>
        <rect x="30" y="30" width="9" height="4" fill="#93C5FD"/>
        <rect x="44" y="22" width="12" height="28" rx="1.5" fill="#B45309"/>
        <rect x="47" y="26" width="2.5" height="4" fill="#FDE68A"/>
        <rect x="51" y="26" width="2.5" height="4" fill="#FDE68A"/>
        <rect x="3" y="48" width="58" height="10" fill="#334155"/>
        <path d="M9 53 H55" stroke="#FACC15" stroke-width="2.5" stroke-dasharray="6 4"/>
        <circle cx="50" cy="40" r="4" fill="#EF4444" stroke="#F8FAFC" stroke-width="1.5"/>
      </svg>`;

    case 'domino_viaduct':
      return `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <rect x="3" y="6" width="58" height="52" rx="10" fill="#21344A"/>
        <path d="M5 24 H44 V30 H5 Z" fill="#CBD5E1"/>
        <path d="M7 30 V50 H13 V39 A4 4 0 0 1 21 39 V50 H27 V39 A4 4 0 0 1 35 39 V50 H41 V30 Z" fill="#94A3B8"/>
        <rect x="26" y="34" width="5" height="16" rx="1" transform="rotate(-14 28 42)" fill="#E2E8F0"/>
        <rect x="35" y="33" width="5" height="17" rx="1" transform="rotate(18 37 42)" fill="#F1F5F9"/>
        <path d="M48 31 L52 38 L59 35 L55 42 L60 48 L52 47 L49 54 L46 47 L39 48 L44 42 L40 35 L46 38 Z" fill="#F97316"/>
        <circle cx="49" cy="42" r="4" fill="#FEF08A"/>
        <rect x="3" y="50" width="58" height="8" fill="#3F6212"/>
      </svg>`;
  }
}

export function getConsistSvg(consistId: TrainConsistId): string {
  switch (consistId) {
    case 'heavy_freight':
      return `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <rect x="4" y="23" width="44" height="20" rx="3" fill="#D97706"/>
        <path d="M35 23 H48 V43 H35 Z" fill="#DC2626"/>
        <path d="M44 26 L56 31 V43 H44 Z" fill="#F59E0B"/>
        <rect x="47" y="29" width="6" height="5" rx="1" fill="#BAE6FD"/>
        <rect x="6" y="34" width="42" height="4" fill="#1E293B"/>
        <path d="M51 37 L57 43 H49 Z" fill="#FACC15"/>
        <rect x="5" y="42" width="50" height="4" rx="1.5" fill="#334155"/>
        <circle cx="14" cy="48" r="4.5" fill="#1E293B" stroke="#CBD5E1" stroke-width="2"/>
        <circle cx="24" cy="48" r="4.5" fill="#1E293B" stroke="#CBD5E1" stroke-width="2"/>
        <circle cx="38" cy="48" r="4.5" fill="#1E293B" stroke="#CBD5E1" stroke-width="2"/>
        <circle cx="48" cy="48" r="4.5" fill="#1E293B" stroke="#CBD5E1" stroke-width="2"/>
        <circle cx="55" cy="34" r="2.2" fill="#FEF08A"/>
      </svg>`;

    case 'bullet_express':
      return `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <path d="M6 27 H40 C49 27 58 34 60 41 H6 V27 Z" fill="#F8FAFC"/>
        <path d="M6 36 H59 L58 41 H6 Z" fill="#2563EB"/>
        <path d="M41 29 C46 29 52 32 54 35 H40 Z" fill="#0F172A"/>
        <rect x="11" y="30" width="24" height="4" rx="1.5" fill="#0F172A"/>
        <path d="M18 27 L23 20 L29 27" stroke="#94A3B8" stroke-width="2.5" stroke-linecap="round"/>
        <rect x="6" y="41" width="52" height="3.5" rx="1.5" fill="#475569"/>
        <circle cx="15" cy="47" r="4" fill="#1E293B" stroke="#E2E8F0" stroke-width="1.8"/>
        <circle cx="26" cy="47" r="4" fill="#1E293B" stroke="#E2E8F0" stroke-width="1.8"/>
        <circle cx="44" cy="47" r="4" fill="#1E293B" stroke="#E2E8F0" stroke-width="1.8"/>
        <circle cx="57" cy="38" r="2" fill="#E0F2FE"/>
      </svg>`;

    case 'tanker_boom':
      return `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <rect x="7" y="24" width="44" height="17" rx="8.5" fill="#1E293B" stroke="#94A3B8" stroke-width="2"/>
        <rect x="21" y="24" width="16" height="17" fill="#DC2626"/>
        <rect x="21" y="31" width="16" height="3.5" fill="#FACC15"/>
        <rect x="25" y="19" width="8" height="5" rx="1.5" fill="#64748B"/>
        <path d="M51 20 L54 24 L59 22 L56 27 L61 30 L55 31 L56 36 L52 32 L47 35 L49 29 L45 26 L50 25 Z" fill="#F97316"/>
        <circle cx="52" cy="28" r="3" fill="#FEF08A"/>
        <rect x="6" y="42" width="48" height="3.5" rx="1.5" fill="#475569"/>
        <circle cx="14" cy="48" r="4.2" fill="#0F172A" stroke="#CBD5E1" stroke-width="2"/>
        <circle cx="24" cy="48" r="4.2" fill="#0F172A" stroke="#CBD5E1" stroke-width="2"/>
        <circle cx="38" cy="48" r="4.2" fill="#0F172A" stroke="#CBD5E1" stroke-width="2"/>
        <circle cx="47" cy="48" r="4.2" fill="#0F172A" stroke="#CBD5E1" stroke-width="2"/>
      </svg>`;

    case 'steam_northern':
      return `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <circle cx="38" cy="14" r="4.5" fill="#E2E8F0" opacity="0.9"/>
        <circle cx="31" cy="11" r="5.5" fill="#F8FAFC" opacity="0.85"/>
        <rect x="8" y="22" width="14" height="20" rx="2" fill="#1E293B"/>
        <rect x="11" y="26" width="7" height="6" rx="1" fill="#F97316"/>
        <rect x="20" y="27" width="30" height="14" rx="4" fill="#0F172A"/>
        <rect x="40" y="19" width="6" height="9" rx="1" fill="#334155"/>
        <rect x="29" y="22" width="7" height="5" rx="2.5" fill="#FBBF24"/>
        <path d="M50 34 L58 43 H48 Z" fill="#B91C1C"/>
        <circle cx="51" cy="31" r="2.6" fill="#FEF08A" stroke="#FBBF24" stroke-width="1.2"/>
        <circle cx="14" cy="47" r="4" fill="#1E293B" stroke="#94A3B8" stroke-width="1.8"/>
        <circle cx="25" cy="46" r="5.2" fill="#1E293B" stroke="#F87171" stroke-width="2"/>
        <circle cx="36" cy="46" r="5.2" fill="#1E293B" stroke="#F87171" stroke-width="2"/>
        <circle cx="46" cy="47" r="3.6" fill="#1E293B" stroke="#94A3B8" stroke-width="1.6"/>
        <path d="M25 46 H42" stroke="#E2E8F0" stroke-width="2.4" stroke-linecap="round"/>
      </svg>`;
  }
}

export function getThrottleSvg(level: ThrottleLevel): string {
  if (level === 1) {
    return `<svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M18 14 L30 24 L18 34" stroke="#E2E8F0" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
  }
  if (level === 2) {
    return `<svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M12 14 L23 24 L12 34 M24 14 L35 24 L24 34" stroke="#38BDF8" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
  }
  if (level === 3) {
    return `<svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M8 14 L18 24 L8 34 M19 14 L29 24 L19 34 M30 14 L40 24 L30 34" stroke="#FACC15" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
  }
  // Level 4: Rocket Overdrive flame!
  return `<svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path d="M25 6 C32 14 36 21 35 29 C34 36 29 41 24 41 C18 41 13 36 13 29 C13 23 16 18 19 15 C19 20 22 22 22 22 C21 15 23 10 25 6 Z" fill="#F97316"/>
    <path d="M24 17 C28 22 30 26 29 31 C28 35 26 37 24 37 C21 37 19 35 19 31 C19 27 21 23 24 17 Z" fill="#FEF08A"/>
    <path d="M24 25 C26 28 27 31 26 34 C25 35 23 35 22 34 C21 31 22 28 24 25 Z" fill="#38BDF8"/>
  </svg>`;
}

export function getHornSvg(): string {
  return `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path d="M12 27 H24 L39 16 V48 L24 37 H12 C9 37 9 27 12 27 Z" fill="#FBBF24" stroke="#FEF3C7" stroke-width="2.2" stroke-linejoin="round"/>
    <path d="M16 37 V46 H22 V37" fill="#D97706"/>
    <path d="M45 23 C49 27 49 37 45 41" stroke="#FEF08A" stroke-width="3.5" stroke-linecap="round"/>
    <path d="M51 17 C58 25 58 39 51 47" stroke="#F97316" stroke-width="3.5" stroke-linecap="round"/>
  </svg>`;
}

export function getPhysicsModeSvg(mode: PhysicsModeId): string {
  if (mode === 'heavy_iron') {
    // Realistic Heavy Steel Anvil
    return `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M10 21 H48 L56 26 L44 31 V40 L51 48 H15 L22 40 V31 H16 C11 31 8 27 10 21 Z" fill="#94A3B8" stroke="#E2E8F0" stroke-width="2.2" stroke-linejoin="round"/>
      <path d="M14 24 H46" stroke="#F8FAFC" stroke-width="2.5" stroke-linecap="round"/>
      <rect x="19" y="48" width="28" height="5" rx="2" fill="#475569"/>
    </svg>`;
  }
  // Cartoon Chaos Bouncy Spring + Pop Stars
  return `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path d="M18 48 H46 M21 41 L43 36 L21 31 L43 26 L21 21 L43 16" stroke="#F472B6" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>
    <rect x="16" y="48" width="32" height="5" rx="2.5" fill="#FACC15"/>
    <path d="M13 14 L15 19 L20 19 L16 22 L17 27 L13 24 L9 27 L10 22 L6 19 L11 19 Z" fill="#FACC15"/>
    <path d="M51 10 L53 14 L57 14 L54 17 L55 21 L51 18 L47 21 L48 17 L45 14 L49 14 Z" fill="#38BDF8"/>
  </svg>`;
}

export function getLaunchSvg(launched: boolean): string {
  if (launched) {
    // Octagonal / Big STOP square pause block
    return `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <circle cx="32" cy="32" r="24" fill="#DC2626" stroke="#FECACA" stroke-width="3"/>
      <rect x="21" y="21" width="22" height="22" rx="4" fill="#FFFFFF"/>
    </svg>`;
  }
  // Glowing Railway Plunger / GO arrow!
  return `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <circle cx="32" cy="32" r="25" fill="#16A34A" stroke="#BBF7D0" stroke-width="3"/>
    <path d="M25 18 L48 32 L25 46 Z" fill="#FFFFFF" stroke="#DCFCE7" stroke-width="2" stroke-linejoin="round"/>
  </svg>`;
}

export function getSlowMoSvg(): string {
  return `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <circle cx="32" cy="35" r="20" fill="#1E293B" stroke="#38BDF8" stroke-width="4"/>
    <rect x="26" y="8" width="12" height="5" rx="2" fill="#38BDF8"/>
    <path d="M32 35 V23 M32 35 L41 40" stroke="#FACC15" stroke-width="4" stroke-linecap="round"/>
    <circle cx="32" cy="35" r="3" fill="#FFFFFF"/>
  </svg>`;
}

export function getCameraSvg(mode: CameraModeId): string {
  if (mode === 'helicopter_orbit') {
    return `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M12 16 H52" stroke="#38BDF8" stroke-width="4" stroke-linecap="round"/>
      <path d="M32 16 V24" stroke="#CBD5E1" stroke-width="3.5"/>
      <rect x="20" y="24" width="24" height="14" rx="7" fill="#F8FAFC"/>
      <circle cx="35" cy="31" r="4" fill="#0284C7"/>
      <path d="M10 30 H20 L14 25" stroke="#94A3B8" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M22 44 H42 M26 38 L24 44 M38 38 L40 44" stroke="#94A3B8" stroke-width="3" stroke-linecap="round"/>
    </svg>`;
  }
  if (mode === 'nose_cam') {
    return `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <rect x="14" y="14" width="36" height="34" rx="8" fill="#F59E0B" stroke="#FEF3C7" stroke-width="2.5"/>
      <rect x="20" y="20" width="24" height="11" rx="3" fill="#0F172A"/>
      <circle cx="32" cy="39" r="5" fill="#FEF08A" stroke="#FFFFFF" stroke-width="2"/>
      <path d="M16 52 L22 48 H42 L48 52" stroke="#94A3B8" stroke-width="3" stroke-linecap="round"/>
    </svg>`;
  }
  // action_cam
  return `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <rect x="10" y="22" width="34" height="24" rx="5" fill="#F43F5E" stroke="#FFE4E6" stroke-width="2.2"/>
    <path d="M44 29 L56 22 V46 L44 39 Z" fill="#FB7185"/>
    <circle cx="27" cy="34" r="7" fill="#0F172A" stroke="#FDE047" stroke-width="2.5"/>
    <path d="M16 14 L22 20 M28 11 V18 M40 14 L34 20" stroke="#FACC15" stroke-width="3" stroke-linecap="round"/>
  </svg>`;
}

export function getResetSvg(): string {
  return `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path d="M48 27 A17 17 0 1 0 46 43" stroke="#FFFFFF" stroke-width="5.5" stroke-linecap="round"/>
    <path d="M39 14 L52 26 L36 30 Z" fill="#FACC15"/>
  </svg>`;
}

export function getTiltShiftSvg(): string {
  return `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <rect x="10" y="16" width="44" height="32" rx="7" fill="#1E293B" stroke="#E2E8F0" stroke-width="2.5"/>
    <circle cx="32" cy="32" r="10" fill="#38BDF8" stroke="#FFFFFF" stroke-width="2.5"/>
    <circle cx="32" cy="32" r="4" fill="#0F172A"/>
    <path d="M14 23 H50 M14 41 H50" stroke="#FACC15" stroke-width="2" stroke-dasharray="4 3"/>
  </svg>`;
}

export function getAudioSvg(muted: boolean): string {
  if (muted) {
    return `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M13 25 H23 L36 15 V49 L23 39 H13 Z" fill="#94A3B8"/>
      <path d="M43 24 L55 36 M55 24 L43 36" stroke="#EF4444" stroke-width="5" stroke-linecap="round"/>
    </svg>`;
  }
  return `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path d="M13 25 H23 L36 15 V49 L23 39 H13 Z" fill="#F8FAFC"/>
    <path d="M43 24 C47 28 47 36 43 40" stroke="#4ADE80" stroke-width="4" stroke-linecap="round"/>
    <path d="M49 18 C56 26 56 38 49 46" stroke="#4ADE80" stroke-width="4" stroke-linecap="round"/>
  </svg>`;
}

export function getStarSvg(filled: boolean): string {
  return `<svg viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path d="M16 2.5 L20.1 10.8 L29.2 12.1 L22.6 18.5 L24.2 27.6 L16 23.3 L7.8 27.6 L9.4 18.5 L2.8 12.1 L11.9 10.8 Z"
      fill="${filled ? '#FACC15' : '#1E293B'}"
      stroke="${filled ? '#FEF08A' : '#475569'}"
      stroke-width="2"
      stroke-linejoin="round"/>
  </svg>`;
}

export function getHotspotKindSvg(kind: HotspotObstacleKind): string {
  switch (kind) {
    case 'none':
      return `<svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <circle cx="24" cy="24" r="16" stroke="#94A3B8" stroke-width="3" stroke-dasharray="5 4"/>
        <path d="M24 16 V32 M16 24 H32" stroke="#E2E8F0" stroke-width="3.5" stroke-linecap="round"/>
      </svg>`;
    case 'launch_ramp':
      return `<svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <path d="M6 36 L40 18 V36 Z" fill="#FACC15" stroke="#FEF08A" stroke-width="2" stroke-linejoin="round"/>
        <path d="M18 36 L25 26 M28 36 L34 21" stroke="#1E293B" stroke-width="3"/>
        <path d="M12 22 L28 11 M22 10 L29 10 L27 17" stroke="#38BDF8" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>`;
    case 'domino_tower':
      return `<svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <rect x="8" y="14" width="9" height="24" rx="2" fill="#E2E8F0" stroke="#94A3B8" stroke-width="1.5"/>
        <rect x="20" y="14" width="9" height="24" rx="2" transform="rotate(14 24 26)" fill="#CBD5E1" stroke="#64748B" stroke-width="1.5"/>
        <rect x="31" y="15" width="9" height="24" rx="2" transform="rotate(28 35 28)" fill="#94A3B8" stroke="#475569" stroke-width="1.5"/>
      </svg>`;
    case 'fuel_barrels':
      return `<svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <rect x="13" y="12" width="22" height="28" rx="4" fill="#DC2626" stroke="#FCA5A5" stroke-width="2"/>
        <rect x="13" y="21" width="22" height="6" fill="#FACC15"/>
        <path d="M24 14 C27 18 28 21 27 24 C26 26 22 26 21 24 C20 21 21 18 24 14 Z" fill="#FEF08A"/>
      </svg>`;
    case 'bowling_pins':
      return `<svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <path d="M24 7 C27 7 28 10 27 13 C26 16 31 20 31 28 C31 35 28 40 24 40 C20 40 17 35 17 28 C17 20 22 16 21 13 C20 10 21 7 24 7 Z" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1.8"/>
        <rect x="19" y="16" width="10" height="3.5" fill="#EF4444"/>
      </svg>`;
    case 'oncoming_train':
      return `<svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <rect x="11" y="10" width="26" height="26" rx="6" fill="#EF4444" stroke="#FECACA" stroke-width="2"/>
        <rect x="16" y="15" width="16" height="8" rx="2" fill="#0F172A"/>
        <circle cx="24" cy="29" r="3.5" fill="#FEF08A"/>
        <path d="M12 40 L18 36 H30 L36 40" stroke="#CBD5E1" stroke-width="3" stroke-linecap="round"/>
      </svg>`;
  }
}

export function getTrackSwitchSvg(branchIndex: 0 | 1): string {
  const color = branchIndex === 0 ? '#22EE66' : '#FF8822';
  const arrowPath =
    branchIndex === 0
      ? 'M24 38 V12 M16 20 L24 12 L32 20'
      : 'M20 38 V26 C20 20 26 17 34 13 M26 11 L35 12 L32 21';
  return `<svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <circle cx="24" cy="24" r="20" fill="#0F172A" stroke="${color}" stroke-width="3.5"/>
    <path d="${arrowPath}" stroke="${color}" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;
}
