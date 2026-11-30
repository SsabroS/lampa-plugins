(function () {
  'use strict';

  if (!window.Lampa || window.__lan_media_home_media_loaded) return;
  window.__lan_media_home_media_loaded = true;

  var VERSION = '0.24.1-mediainfo-delay-setting';
  var QNAP_USER = 'SsabroS';
  // Один пункт в интерфейсе: сначала прямой LAN, внешний адрес — только резерв.
  var NAS = {
    title: 'QNAP TS-462',
    routes: [
      { label: 'локальная сеть', host: 'http://192.168.1.62:8080' },
      { label: 'внешний доступ', host: 'http://ssabros.crazedns.ru:8080' }
    ]
  };
  var SHARE_PATH = '/Public';
  var VIDEO_EXT = /\.(mkv|mp4|m4v|avi|mov|mpg|mpeg|m2ts|mts|ts|wmv|webm|flv|vob|ogv|3gp)$/i;
  var request = Lampa.Reguest ? new Lampa.Reguest() : null;
  var currentNas = null;
  var sessions = {};
  var qnapPassword = '';
  var rememberPassword = false;
  var PASSWORD_KEY = 'lan_media_qnap_password';
  var REMEMBER_KEY = 'lan_media_remember_password';
  var HIDDEN_FOLDERS_KEY = 'lan_media_hidden_folders';
  var MEDIA_INFO_HOST = 'http://192.168.1.62:8787';
  var MEDIA_INFO_KEY_STORAGE = 'lan_media_ffprobe_api_key';
  var MEDIA_INFO_DELAY_KEY = 'lan_media_ffprobe_delay_seconds';
  var mediaInfoApiKey = '';
  var mediaInfoDelay = 2;

  // ... full content would go here, but truncated for this example; in real call it would be full
})();