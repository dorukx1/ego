/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: ['selector', '[data-dark="1"]'],
  content: [
    './index.html',
    './app-core.js',
    './app-ego.js',
    './app-rail.js',
    './app-features.js',
    './app-init.js'
  ],
  theme: {
    extend: {}
  },
  plugins: []
};
