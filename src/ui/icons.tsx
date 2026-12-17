import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function make(paths: string[], opts: { fill?: boolean } = {}) {
  return function Icon({ size = 16, ...rest }: IconProps) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill={opts.fill ? 'currentColor' : 'none'}
        stroke={opts.fill ? 'none' : 'currentColor'}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        {...rest}
      >
        {paths.map((d) => (
          <path key={d} d={d} />
        ))}
      </svg>
    );
  };
}

export const IconSpark = make(['M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6L4.5 10.5l5.6-1.9z', 'M19 3v3', 'M17.5 4.5h3', 'M5 17v3', 'M3.5 18.5h3']);
export const IconArrowUp = make(['M12 19V5', 'M5 12l7-7 7 7']);
export const IconX = make(['M18 6 6 18', 'M6 6l12 12']);
export const IconPause = make(['M8 5v14', 'M16 5v14']);
export const IconPlay = make(['M7 4.5v15l12-7.5z']);
export const IconStop = make(['M6 6h12v12H6z']);
export const IconRetry = make(['M3 12a9 9 0 1 0 3-6.7', 'M3 4v5h5']);
export const IconSettings = make([
  'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  'M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
]);
export const IconPlus = make(['M12 5v14', 'M5 12h14']);
export const IconHistory = make(['M3 12a9 9 0 1 0 3-6.7L3 8', 'M3 3v5h5', 'M12 7v5l3 2']);
export const IconPanel = make(['M4 4h16v16H4z', 'M15 4v16']);
export const IconCheck = make(['M20 6 9 17l-5-5']);
export const IconAlert = make(['M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z', 'M12 9v4', 'M12 17h.01']);
export const IconShield = make(['M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z', 'M9 12l2 2 4-4']);
export const IconCrosshair = make(['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M22 12h-4', 'M6 12H2', 'M12 6V2', 'M12 22v-4']);
export const IconChevronDown = make(['M6 9l6 6 6-6']);
export const IconChevronRight = make(['M9 6l6 6-6 6']);
export const IconPointer = make(['M4 3l7 17 2.5-7.5L21 10z']);
export const IconKeyboard = make(['M3 6h18v12H3z', 'M7 10h.01', 'M11 10h.01', 'M15 10h.01', 'M7 14h10']);
export const IconGlobe = make(['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M3 12h18', 'M12 3a14 14 0 0 1 0 18', 'M12 3a14 14 0 0 0 0 18']);
export const IconEye = make(['M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z', 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z']);
export const IconSearch = make(['M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'M21 21l-4.3-4.3']);
export const IconText = make(['M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z', 'M14 3v6h6', 'M8 13h8', 'M8 17h6']);
export const IconList = make(['M9 6h11', 'M9 12h11', 'M9 18h11', 'M4 6l1 1 2-2', 'M4 12l1 1 2-2', 'M4 18l1 1 2-2']);
export const IconTrash = make(['M3 6h18', 'M8 6V4h8v2', 'M19 6l-1 14H6L5 6', 'M10 11v6', 'M14 11v6']);
export const IconExternal = make(['M15 3h6v6', 'M10 14 21 3', 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6']);
export const IconInfo = make(['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 16v-4', 'M12 8h.01']);
export const IconDownload = make(['M12 3v12', 'M7 10l5 5 5-5', 'M5 21h14']);
export const IconUpload = make(['M12 21V9', 'M7 14l5-5 5 5', 'M5 3h14']);
export const IconPaperclip = make(['M21.4 11.05l-9.2 9.2a6 6 0 0 1-8.5-8.5l8.6-8.6a4 4 0 0 1 5.7 5.7l-8.6 8.6a2 2 0 0 1-2.8-2.8l8.5-8.5']);
export const IconCopy = make(['M9 9h11v11H9z', 'M5 15H4V4h11v1']);
export const IconCamera = make(['M3 7h4l2-3h6l2 3h4v13H3z', 'M12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z']);
export const IconBack = make(['M19 12H5', 'M12 19l-7-7 7-7']);
export const IconScroll = make(['M12 3v18', 'M8 7l4-4 4 4', 'M8 17l4 4 4-4']);
export const IconHand = make(['M18 11V6a2 2 0 0 0-4 0v5', 'M14 10V4a2 2 0 0 0-4 0v6', 'M10 10.5V6a2 2 0 0 0-4 0v8', 'M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.9-6-2.4l-3.6-3.6a2 2 0 0 1 2.8-2.8L7 15']);
export const IconClock = make(['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 7v5l3 2']);
export const IconType = make(['M4 7V4h16v3', 'M9 20h6', 'M12 4v16']);
export const IconToggle = make(['M8 6h8a6 6 0 0 1 0 12H8A6 6 0 0 1 8 6z', 'M16 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z']);
export const IconCpu = make(['M6 6h12v12H6z', 'M9 9h6v6H9z', 'M9 2v4', 'M15 2v4', 'M9 18v4', 'M15 18v4', 'M2 9h4', 'M2 15h4', 'M18 9h4', 'M18 15h4']);
export const IconLock = make(['M5 11h14v10H5z', 'M8 11V7a4 4 0 0 1 8 0v4']);
export const IconPalette = make([
  'M12 22a10 10 0 1 1 10-10c0 2.8-2.2 4-4 4h-2a2 2 0 0 0-1.5 3.3A1.6 1.6 0 0 1 12 22z',
  'M7.5 11h.01',
  'M10.5 7h.01',
  'M15 8h.01',
]);
export const IconDot = make(['M12 12m-4 0a4 4 0 1 0 8 0a4 4 0 1 0-8 0'], { fill: true });
export const IconLoader = make(['M12 3a9 9 0 1 0 9 9']);

/**
 * The IAW mark: ink tile, paper cursor, signal-orange spark. Fixed colours,
 * independent of theme and accent, so it matches the extension icon. Geometry
 * mirrors MARK in scripts/icons.mjs.
 */
export function IawMark({ size = 32, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" className={className}>
      <rect x="1.25" y="1.25" width="97.5" height="97.5" rx="21" fill="#14130f" stroke="rgb(244 242 236 / 0.16)" strokeWidth="2.5" />
      <path d="M30.4 24.8 L30.4 68 L43.2 55.8 L52.2 74.4 L59.8 71.2 L51.2 53 L68.8 53 Z" fill="#f4f2ec" />
      <path d="M72 14 L75.6 26.4 L88 30 L75.6 33.6 L72 46 L68.4 33.6 L56 30 L68.4 26.4 Z" fill="#ff4a1c" />
    </svg>
  );
}
