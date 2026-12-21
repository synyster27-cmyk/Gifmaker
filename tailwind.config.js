/** Tailwind config – mirrors the inline CDN config used by the web version. */
module.exports = {
  darkMode: 'class',
  content: ['./www/index.html', './www/js/**/*.js'],
  theme: {
    extend: {
      colors: {
        ink: { 950: '#0b0d12', 900: '#11141b', 800: '#171b24', 700: '#202531', 600: '#2a3040' },
        accent: { 400: '#a78bfa', 500: '#8b5cf6', 600: '#7c3aed' }
      }
    }
  }
};
