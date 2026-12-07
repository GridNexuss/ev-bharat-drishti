/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'monospace'],
      },
      colors: {
        navy: {
          950: '#040c1b',
          900: '#061124',
          850: '#091833',
          800: '#0c2044',
          750: '#102956',
          700: '#15346b',
          600: '#1d448a',
        },
      },
    },
  },
  plugins: [],
};
