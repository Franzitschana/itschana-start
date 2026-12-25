/* Itschana: cookielose Vercel-Besucherstatistik nur auf öffentlichen Produktionsseiten. */
(() => {
  if (location.hostname !== 'itschana-start.vercel.app') return;
  if (navigator.doNotTrack === '1' || navigator.globalPrivacyControl === true) return;
  try { if (localStorage.getItem('itschana-analytics-disabled') === '1') return; } catch (_) {}
  window.va = window.va || function () { (window.vaq = window.vaq || []).push(arguments); };
  window.va('beforeSend', (event) => {
    if (event.type !== 'pageview') return null;
    try {
      const url = new URL(event.url, location.origin);
      url.search = '';
      url.hash = '';
      return { ...event, url: url.href };
    } catch (_) { return null; }
  });
  const script = document.createElement('script');
  script.defer = true;
  script.src = '/_vercel/insights/script.js';
  document.head.appendChild(script);
})();
