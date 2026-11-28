/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        slate: { 500: '#8593a8', 600: '#7a889d' },   // muted text: ≥4.5:1 on the dark glass surfaces (WCAG AA)
        ink: { 950: '#05070d', 900: '#080c16', 800: '#0c1220', 700: '#111a2e' },
        brand: { DEFAULT: '#4f8cff', soft: '#7aa8ff' },
        cyanx: '#38d6f5', violetx: '#9b7bff', amberx: '#f5b84a', redx: '#ff5d73', greenx: '#3ddc97',
      },
      fontFamily: { sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'], mono: ['ui-monospace', 'SF Mono', 'Menlo', 'monospace'] },
      boxShadow: { glass: '0 8px 32px rgba(0,0,0,.35), inset 0 1px 0 rgba(255,255,255,.07)', glow: '0 0 40px rgba(79,140,255,.25)' },
      keyframes: { float: { '0%,100%': { transform: 'translate3d(0,0,0)' }, '50%': { transform: 'translate3d(30px,-20px,0)' } }, rise: { from: { opacity: 0, transform: 'translateY(8px)' }, to: { opacity: 1, transform: 'none' } }, shimmer: { '100%': { transform: 'translateX(100%)' } } },
      animation: { float: 'float 22s ease-in-out infinite', rise: 'rise .35s ease-out both' },
    },
  },
  plugins: [],
};
