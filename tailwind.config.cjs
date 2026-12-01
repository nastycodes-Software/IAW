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
    borderRadius: { none: '0', sm: px(4), DEFAULT: px(6), md: px(8), lg: px(10), xl: px(14), '2xl': px(18), full: '9999px' },
    fontFamily: {
      sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
      mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'Cascadia Code', 'Consolas', 'monospace'],
    },
    extend: {
      colors: {
        bg: color('bg'),
        surface: color('surface'),
        'surface-2': color('surface-2'),
        'surface-3': color('surface-3'),
        line: color('line'),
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
        pop: '0 1px 0 0 rgb(255 255 255 / 0.04) inset, 0 12px 32px -8px rgb(0 0 0 / 0.35), 0 2px 6px -1px rgb(0 0 0 / 0.18)',
        ring: '0 0 0 3px rgb(var(--iaw-accent) / 0.28)',
      },
      transitionTimingFunction: { spring: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      keyframes: {
        'iaw-in': { from: { opacity: '0', transform: 'translateY(4px) scale(0.98)' }, to: { opacity: '1', transform: 'none' } },
        'iaw-pulse': { '0%,100%': { opacity: '0.45' }, '50%': { opacity: '1' } },
        'iaw-shimmer': { from: { backgroundPosition: '-200% 0' }, to: { backgroundPosition: '200% 0' } },
      },
      animation: {
        in: 'iaw-in 180ms cubic-bezier(0.22, 1, 0.36, 1) both',
        pulse: 'iaw-pulse 1.4s ease-in-out infinite',
        shimmer: 'iaw-shimmer 2.2s linear infinite',
      },
    },
  },
  plugins: [],
};
