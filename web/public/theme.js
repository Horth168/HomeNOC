// Applied before first paint so the page does not flash the wrong theme.
try {
  var t = localStorage.getItem('homenoc-theme') || 'dark'
  document.documentElement.classList.toggle('dark', t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches))
} catch { /* storage blocked: keep the default */ }
