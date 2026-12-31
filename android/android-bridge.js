// Routes Taskmaster /api/* fetch requests to the on-device native Android SQLite database.
(function () {
  const native = window.TaskmasterNative;
  if (!native) return;

  const originalFetch = window.fetch.bind(window);

  window.fetch = async function (input, init) {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(rawUrl, window.location.origin);

    if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/')) {
      return originalFetch(input, init);
    }

    const method = (init && init.method) || (typeof input === 'object' && input.method) || 'GET';
    const bodyText = init && typeof init.body === 'string' ? init.body : '';

    const rawResult = native.request(method, url.pathname + url.search, bodyText);
    const parsed = JSON.parse(rawResult);
    const status = Number(parsed.status) || 500;

    if (status === 204) {
      return new Response(null, { status: 204 });
    }

    return new Response(JSON.stringify(parsed.body), {
      status,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  };

  // Sync system bar appearance with Taskmaster's light/dark theme toggle.
  const syncTheme = () => {
    const theme = document.documentElement.getAttribute('data-theme') || 'light';
    if (typeof native.setTheme === 'function') {
      native.setTheme(theme);
    }
  };

  const observer = new MutationObserver(syncTheme);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
  syncTheme();
})();
