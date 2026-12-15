/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx,js,jsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // Optimizer (light lavender theme)
        lav: { 50: '#f6f3ff', 100: '#ece6fd', 200: '#ddd3fb', 300: '#c6b7f5', 400: '#a693e8', 500: '#8b7fc4', 600: '#6e62a8', 700: '#574b8c', 800: '#40366d', 900: '#2d2550', 950: '#1f1633' },
        // Coach (dark neon theme)
        ink: { 950: '#070a14', 900: '#0b1020', 850: '#0f162b', 800: '#141c36', 700: '#1c2647', 600: '#26335c' },
        neon: { cyan: '#22d3ee', pink: '#f472b6', lime: '#a3e635', amber: '#fbbf24', red: '#f43f5e' },
      },
      fontFamily: { display: ['"Rajdhani"', '"Segoe UI"', 'system-ui', 'sans-serif'] },
      boxShadow: { glow: '0 0 0 1px rgba(34,211,238,.35), 0 0 18px rgba(34,211,238,.15)' },
    },
  },
  plugins: [],
};
