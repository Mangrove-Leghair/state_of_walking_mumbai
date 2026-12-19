module.exports = {
  content: ['./index.html', './app.js'],
  theme: { extend: {
    fontFamily: {
      sans: ["'Open Sans'", 'system-ui', '-apple-system', 'BlinkMacSystemFont', "'Segoe UI'", 'Roboto', 'sans-serif'],
      futura: ["'Open Sans'", 'system-ui', '-apple-system', 'BlinkMacSystemFont', "'Segoe UI'", 'Roboto', 'sans-serif'],
      mono: ["'Open Sans'", 'system-ui', '-apple-system', 'BlinkMacSystemFont', "'Segoe UI'", 'Roboto', 'sans-serif']
    },
    colors: { audit: { accent:'#FDC700', accentHover:'#E5B400', accentSoft:'#FFF8D6', accentBorder:'#E6B800', ink:'#14181F', slate:'#374151', muted:'#6B7280', surface:'#FFFFFF', canvas:'#F6F7F9', line:'#E5E7EB' } }
  } }
};
