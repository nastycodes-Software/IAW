/**
 * Pixel-based scale: the overlay lives inside arbitrary web pages whose root
 * font-size we do not control, so rem units would be unreliable.
 */
const px = (n) => `${n}px`;
const spacing = {};
for (const n of [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 20, 24, 28, 32, 36, 40, 44, 48, 56, 64, 72, 80, 96]) {
  spacing[String(n)] = px(n * 4);
}
spacing.px = '1px';
const color = (v) => `rgb(var(--iaw-${v}) / <alpha-value>)`;
/** Hairlines are the foreground at a fixed opacity, as on nasty.codes. */
const hairline = (v) => `rgb(var(--iaw-fg) / calc(var(--iaw-${v}-alpha) * <alpha-value>))`;

module.exports = {
  content: ['./src/**/*.{ts,tsx,html}', './*.html'],
  darkMode: ['class', '[data-theme="dark"]'],
  theme: {
    spacing,
    fontSize: {
      '2xs': [px(10.5), { lineHeight: px(14) }],
      xs: [px(11.5), { lineHeight: px(16) }],
      sm: [px(13), { lineHeight: px(19) }],
      base: [px(14), { lineHeight: px(21) }],
      md: [px(15), { lineHeight: px(22) }],
      lg: [px(17), { lineHeight: px(24) }],
      xl: [px(20), { lineHeight: px(28) }],
      '2xl': [px(24), { lineHeight: px(32) }],
    },
    // nasty.codes radii: 4 / 8 / 14 (cards, floating panels) / 22 (large cards) / pill.
    borderRadius: { none: '0', sm: px(4), DEFAULT: px(4), md: px(8), lg: px(14), xl: px(14), '2xl': px(22), full: '9999px' },
    fontFamily: {
      sans: ['IAW Sans', 'Instrument Sans', 'Helvetica Neue', 'Arial', 'sans-serif'],
      display: ['IAW Display', 'Bricolage Grotesque', 'Helvetica Neue', 'Arial', 'sans-serif'],
      mono: ['IAW Mono', 'JetBrains Mono', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      serif: ['IAW Serif', 'Instrument Serif', 'Georgia', 'Times New Roman', 'serif'],
    },
    letterSpacing: {
      tighter: '-0.045em',
      tight: '-0.028em',
      normal: '0',
      wide: '0.08em',
      label: '0.14em',
    },
    extend: {
      colors: {
        bg: color('bg'),
        surface: color('surface'),
        'surface-2': color('surface-2'),
        'surface-3': color('surface-3'),
        line: hairline('line'),
        'line-strong': hairline('line-strong'),
        fg: color('fg'),
        muted: color('muted'),
        subtle: color('subtle'),
        accent: color('accent'),
        'accent-fg': color('accent-fg'),
        danger: color('danger'),
        warn: color('warn'),
        success: color('success'),
        info: color('info'),
      },
      boxShadow: {
        pop: '0 1px 0 0 rgb(var(--iaw-shadow) / 0.08), 0 30px 70px -30px rgb(var(--iaw-shadow) / 0.45), 0 4px 12px -4px rgb(var(--iaw-shadow) / 0.18)',
        card: '0 18px 50px -30px rgb(var(--iaw-shadow) / 0.35)',
        ring: '0 0 0 1px rgb(var(--iaw-accent) / 0.6), 0 0 0 4px rgb(var(--iaw-accent) / 0.18)',
      },
      transitionTimingFunction: { spring: 'cubic-bezier(0.16, 1, 0.3, 1)' },
      keyframes: {
        'iaw-in': { from: { opacity: '0', transform: 'translateY(4px) scale(0.98)' }, to: { opacity: '1', transform: 'none' } },
        'iaw-pulse': { '0%,100%': { opacity: '0.45' }, '50%': { opacity: '1' } },
        'iaw-shimmer': { from: { backgroundPosition: '-200% 0' }, to: { backgroundPosition: '200% 0' } },
      },
      animation: {
        in: 'iaw-in 220ms cubic-bezier(0.16, 1, 0.3, 1) both',
        pulse: 'iaw-pulse 1.4s ease-in-out infinite',
        shimmer: 'iaw-shimmer 2.2s linear infinite',
      },
    },
  },
  plugins: [],
};
