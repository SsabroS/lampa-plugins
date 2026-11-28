(function () {
  'use strict';

  if (!window.Lampa || window.__lan_media_jellyfin_loader_0150) return;
  window.__lan_media_jellyfin_loader_0150 = true;
  window.lan_media_initialized = true;

  var VERSION = '0.15.0-jellyfin-loader';
  var SOURCE = 'https://lampaplugins.github.io/store/pavelpikta/jellyfin.js';

  function report(message) {
    try {
      console.log('[LAN Media ' + VERSION + '] ' + message);
      if (window.Lampa && Lampa.Noty) Lampa.Noty.show(message, { time: 12000 });
    } catch (e) {}
  }

  // The Jellyfin plugin already waits for Lampa app-ready and guards against
  // duplicate initialization. Load its maintained upstream source unchanged.
  if (window.__jellyfinPlugin_loaded) {
    report('Jellyfin plugin уже загружен');
    return;
  }

  var script = document.createElement('script');
  script.src = SOURCE;
  script.async = false;
  script.onload = function () {
    console.log('[LAN Media ' + VERSION + '] Jellyfin source loaded');
  };
  script.onerror = function () {
    window.__lan_media_jellyfin_loader_0150 = false;
    report('Не удалось загрузить Jellyfin-плагин. Проверь доступ к lampaplugins.github.io');
  };

  (document.head || document.documentElement).appendChild(script);
})();
