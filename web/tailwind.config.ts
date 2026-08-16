import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Utilitarian dark dashboard palette. `ink` = surfaces, `accent` = actions.
        ink: {
          950: '#0a0c10',
          900: '#0f1218',
          800: '#161a22',
          700: '#1f2530',
          600: '#2b3240',
          500: '#3d4657',
          400: '#5b667c',
        },
        accent: {
          400: '#4ade80',
          500: '#22c55e',
          600: '#16a34a',
        },
      },
      fontFamily: {
        sans: ['ui-sans-serif', 'system-ui', 'Segoe UI', 'Roboto', 'Helvetica', 'Arial', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Consolas', 'Liberation Mono', 'monospace'],
      },
    },
  },
  plugins: [],
};

export default config;
