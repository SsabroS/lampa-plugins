(function () {
  'use strict';

  if (!window.Lampa || window.__lan_media_home_media_loaded) return;
  window.__lan_media_home_media_loaded = true;

  var VERSION = '0.25.0-settings-scale-mediainfo-layouts';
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
  var MEDIA_INFO_STYLE_KEY = 'lan_media_info_style';
  var CARD_SCALE_KEY = 'lan_media_card_scale_percent';
  var CARD_SCALE_MODE_KEY = 'lan_media_card_scale_mode';
  var SETTINGS_COMPONENT = 'lan_media_settings';
  var mediaInfoApiKey = '';
  var mediaInfoDelay = 2;
  var mediaInfoStyle = 'classic';
  var cardScalePercent = 100;
  var cardScaleMode = 'zoom';

  function storageGet(key, fallback) {
    try {
      var value = Lampa.Storage.get(key, fallback);
      return typeof value === 'undefined' || value === null ? fallback : value;
    } catch (e) {
      return fallback;
    }
  }

  function storageSet(key, value) {
    try {
      Lampa.Storage.set(key, value);
      return true;
    } catch (e) {
      console.warn('[LAN Media] cannot save setting: ' + key, e);
      return false;
    }
  }

  function hiddenFolders() {
    var value = storageGet(HIDDEN_FOLDERS_KEY, []);
    return Array.isArray(value) ? value : [];
  }

  function refreshSavedSettings() {
    rememberPassword = storageGet(REMEMBER_KEY, false) === true;
    if (rememberPassword && !qnapPassword) {
      qnapPassword = String(storageGet(PASSWORD_KEY, '') || '');
    }
    mediaInfoApiKey = String(storageGet(MEDIA_INFO_KEY_STORAGE, '') || '');
    var savedDelay = parseInt(storageGet(MEDIA_INFO_DELAY_KEY, 2), 10);
    mediaInfoDelay = [1, 2, 3, 4, 5, 7, 10].indexOf(savedDelay) >= 0 ? savedDelay : 2;
    var savedStyle = String(storageGet(MEDIA_INFO_STYLE_KEY, 'classic'));
    mediaInfoStyle = ['classic', 'card', 'minimal'].indexOf(savedStyle) >= 0 ? savedStyle : 'classic';
    var savedScale = parseInt(storageGet(CARD_SCALE_KEY, 100), 10);
    cardScalePercent = [25, 50, 75, 100, 125, 150, 175, 200].indexOf(savedScale) >= 0 ? savedScale : 100;
    var savedMode = String(storageGet(CARD_SCALE_MODE_KEY, 'zoom'));
    cardScaleMode = ['zoom', 'transform', 'combined'].indexOf(savedMode) >= 0 ? savedMode : 'zoom';
  }

  function persistPassword() {
    if (!rememberPassword || !qnapPassword) return false;
    storageSet(PASSWORD_KEY, qnapPassword);
    return String(storageGet(PASSWORD_KEY, '') || '') === qnapPassword;
  }

  function note(message) {
    Lampa.Noty.show(String(message), { time: 1000 });
  }

  function applyMediaInfoAppearance() {
    var panel = document.querySelector('.lan-media-info');
    if (!panel) return;
    panel.classList.remove('lan-media-info--classic', 'lan-media-info--card', 'lan-media-info--minimal');
    panel.classList.add('lan-media-info--' + mediaInfoStyle);
  }

  function applyLanMediaCardScale() {
    var style = document.getElementById('lan-media-card-scale-style');
    var factor = cardScalePercent / 100, zoom = factor, scale = 1;
    if (cardScaleMode === 'transform') { zoom = 1; scale = factor; }
    else if (cardScaleMode === 'combined') { zoom = Math.sqrt(factor); scale = Math.sqrt(factor); }
    if (!style) { style = document.createElement('style'); style.id = 'lan-media-card-scale-style'; (document.head || document.documentElement).appendChild(style); }
    style.textContent = '.lan-media-grid .lan-media-card{zoom:' + zoom + ';transform:scale(' + scale + ');transform-origin:top left;}';
  }
  function setMediaInfoDelay(value) {
    var seconds = parseInt(value, 10); if ([1, 2, 3, 4, 5, 7, 10].indexOf(seconds) < 0) seconds = 2;
    mediaInfoDelay = seconds; storageSet(MEDIA_INFO_DELAY_KEY, seconds);
  }
  function setMediaInfoStyle(value) {
    mediaInfoStyle = ['classic', 'card', 'minimal'].indexOf(String(value)) >= 0 ? String(value) : 'classic';
    storageSet(MEDIA_INFO_STYLE_KEY, mediaInfoStyle); applyMediaInfoAppearance();
  }
  function setCardScale(value) {
    var percent = parseInt(value, 10); if ([25, 50, 75, 100, 125, 150, 175, 200].indexOf(percent) < 0) percent = 100;
    cardScalePercent = percent; storageSet(CARD_SCALE_KEY, String(percent)); applyLanMediaCardScale();
  }
  function setCardScaleMode(value) {
    cardScaleMode = ['zoom', 'transform', 'combined'].indexOf(String(value)) >= 0 ? String(value) : 'zoom';
    storageSet(CARD_SCALE_MODE_KEY, cardScaleMode); applyLanMediaCardScale();
  }

  function getPassword() {
    return qnapPassword;
  }

  function encodeQuery(data) {
    var parts = [];
    Object.keys(data || {}).forEach(function (key) {
      if (data[key] === undefined || data[key] === null) return;
      parts.push(encodeURIComponent(key) + '=' + encodeURIComponent(String(data[key])));
    });
    return parts.join('&');
  }

  function errorText(err, code) {
    if (!err) return code ? 'Ошибка запроса: ' + code : 'Неизвестная ошибка';
    var parts = [];
    if (err.message) parts.push(err.message);
    if (err.status) parts.push('HTTP ' + err.status);
    if (err.statusText) parts.push(err.statusText);
    if (err.responseText) parts.push(String(err.responseText).slice(0, 160));
    if (code) parts.push('код ' + code);
    return parts.join(' | ') || String(err);
  }

  function httpGet(nas, path, params, callback) {
    var url = nas.host + path + (params && Object.keys(params).length ? '?' + encodeQuery(params) : '');
    if (request && typeof request.native === 'function') {
      try {
        request.timeout(20000);
        request.native(url, function (raw) {
          callback(null, raw);
        }, function (err, code) {
          callback(new Error(errorText(err, code)));
        }, null, { dataType: 'text', timeout: 20000 });
        return;
      } catch (e) {
        console.warn('[LAN Media] native request failed, fallback to ajax');
      }
    }
    if (window.$ && $.ajax) {
      $.ajax({
        url: url,
        type: 'GET',
        timeout: 20000,
        cache: false,
        dataType: 'text'
      }).done(function (raw) {
        callback(null, raw);
      }).fail(function (xhr, status, error) {
        callback(new Error(errorText(xhr, status) || error || 'HTTP request failed'));
      });
      return;
    }
    callback(new Error('Нет доступного HTTP-клиента Lampa'));
  }

  function mediaInfoGet(path, params, callback) {
    var url = MEDIA_INFO_HOST + path + (params && Object.keys(params).length ? '?' + encodeQuery(params) : '');
    if (request && typeof request.native === 'function') {
      try {
        request.timeout(35000);
        request.native(url, function (raw) {
          callback(null, raw);
        }, function (err, code) {
          callback(new Error(errorText(err, code)));
        }, null, { dataType: 'text', timeout: 35000 });
        return;
      } catch (e) {
        console.warn('[LAN Media] MediaInfo native request failed, fallback to ajax');
      }
    }
    if (window.$ && $.ajax) {
      $.ajax({
        url: url,
        type: 'GET',
        timeout: 35000,
        cache: false,
        dataType: 'text'
      }).done(function (raw) {
        callback(null, raw);
      }).fail(function (xhr, status, error) {
        callback(new Error(errorText(xhr, status) || error || 'MediaInfo request failed'));
      });
      return;
    }
    callback(new Error('Нет HTTP-клиента для MediaInfo'));
  }

  function xmlValue(xml, tag) {
    var match = String(xml || '').match(new RegExp('<' + tag + '[^>]*>([\\s\\S]*?)<\\/' + tag + '>', 'i'));
    if (!match) return '';
    return match[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim();
  }

  function parseJson(raw) {
    try {
      return JSON.parse(String(raw || '').replace(/^\uFEFF/, '').trim());
    } catch (e) {
      throw new Error('QNAP вернул не JSON: ' + String(raw || '').slice(0, 180));
    }
  }

  function login(nas, callback) {
    var cached = sessions[nas.host];
    // Обновляем SID заранее, чтобы сессия QNAP не протухала во время работы Lampa.
    if (cached && Date.now() - cached.createdAt < 4 * 60 * 60 * 1000) {
      callback(null, cached.sid);
      return;
    }
    if (cached) delete sessions[nas.host];

    var password = getPassword();
    if (!password) {
      note('Сначала введи пароль QNAP');
      return;
    }

    var encoded;
    try {
      encoded = btoa(unescape(encodeURIComponent(password)));
    } catch (e) {
      callback(new Error('Не удалось закодировать пароль'));
      return;
    }

    // QNAP ordinary login uses only username + Base64 password.
    // serviceKey=1 is used for the separate two-step verification flow.
    httpGet(nas, '/cgi-bin/authLogin.cgi', {
      user: QNAP_USER,
      pwd: encoded
    }, function (error, raw) {
      if (error) {
        callback(error);
        return;
      }
      var passed = xmlValue(raw, 'authPassed');
      var sid = xmlValue(raw, 'authSid');
      if (passed === '1' && sid) {
        sessions[nas.host] = { sid: sid, createdAt: Date.now() };
        persistPassword();
        callback(null, sid);
      } else {
        var twoStep = xmlValue(raw, 'need_2sv');
        var errorCode = xmlValue(raw, 'errorValue') || xmlValue(raw, 'error');

        if (twoStep === '1') {
          callback(new Error('QNAP требует код двухэтапной проверки (2FA). Ввод кода пока не подключён.'));
          return;
        }

        if (passed === '0' || errorCode) {
          qnapPassword = '';
          if (rememberPassword) storageSet(PASSWORD_KEY, '');
          callback(new Error('QNAP отклонил вход. Код QNAP: ' + (errorCode || 'не указан') + '. Проверь пароль и имя пользователя.'));
          return;
        }

        var safeResponse = String(raw || '');
        var sidStart = safeResponse.indexOf('<authSid');
        if (sidStart >= 0) {
          var sidEnd = safeResponse.indexOf('</authSid>', sidStart);
          if (sidEnd >= 0) safeResponse = safeResponse.slice(0, sidStart) + '<authSid>[скрыт]</authSid>' + safeResponse.slice(sidEnd + 10);
        }
        callback(new Error('Неожиданный ответ QNAP на авторизацию: ' + (safeResponse.slice(0, 220) || 'пустой ответ')));
      }
    });
  }

  function listFolder(nas, path, callback, retried) {
    login(nas, function (loginError, sid) {
      if (loginError) {
        callback(loginError);
        return;
      }

      httpGet(nas, '/cgi-bin/filemanager/utilRequest.cgi', {
        func: 'get_list',
        sid: sid,
        is_iso: 0,
        list_mode: 'all',
        path: path,
        dir: 'ASC',
        limit: 200,
        sort: 'filename',
        start: 0,
        hidden_file: 0
      }, function (error, raw) {
        if (error) {
          if (/401|403|invalid sid|session/i.test(error.message || '')) {
            delete sessions[nas.host];
            if (!retried) {
              listFolder(nas, path, callback, true);
              return;
            }
          }
          callback(error);
          return;
        }

        var data;
        try {
          data = parseJson(raw);
        } catch (e) {
          callback(e);
          return;
        }

        if (data && Number(data.status) === 4) {
          callback(new Error('QNAP запретил чтение папки ' + path + ' (нет прав)'));
          return;
        }

        var rows = Array.isArray(data) ? data : (data && Array.isArray(data.datas) ? data.datas : []);
        var entries = rows.map(function (row) {
          var name = row.filename || row.name || row.text || '';
          var isDir = Number(row.isfolder) === 1 || row.isdir === true;
          return {
            name: name,
            dir: isDir,
            path: path.replace(/\/$/, '') + '/' + name,
            size: Number(row.filesize) || 0
          };
        }).filter(function (entry) {
          return entry.name && (entry.dir || VIDEO_EXT.test(entry.name));
        });

        callback(null, entries);
      });
    });
  }

  function humanSize(size) {
    if (!size) return '';
    var units = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'];
    var value = size;
    var unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
      value /= 1024;
      unit++;
    }
    return (unit ? value.toFixed(1) : value) + ' ' + units[unit];
  }

  function parentPath(path) {
    var clean = String(path || '').replace(/\/$/, '');
    var pos = clean.lastIndexOf('/');
    return pos > 0 ? clean.slice(0, pos) : null;
  }

  function hideFolder(path, title, onDone) {
    Lampa.Select.show({
      title: 'Скрыть папку «' + title + '»?',
      items: [
        { title: 'Скрыть папку', confirmHide: true },
        { title: 'Отмена' }
      ],
      onSelect: function (item) {
        if (item && item.confirmHide) {
          var list = hiddenFolders();
          if (list.indexOf(path) === -1) list.push(path);
          storageSet(HIDDEN_FOLDERS_KEY, list);
          note('Папка скрыта: ' + title);
          if (onDone) onDone();
        }
        Lampa.Controller.toggle('content');
      },
      onBack: function () { Lampa.Controller.toggle('content'); }
    });
  }

  function restoreHiddenFolders(onReturn) {
    var list = hiddenFolders();
    if (!list.length) {
      note('Скрытых папок нет');
      return;
    }

    var items = [{ title: 'Показать все скрытые папки', restoreAll: true }];
    list.forEach(function (path) {
      items.push({ title: baseName(path) + '  ·  ' + path, restorePath: path });
    });

    Lampa.Select.show({
      title: 'Скрытые папки',
      items: items,
      onSelect: function (item) {
        if (item.restoreAll) {
          storageSet(HIDDEN_FOLDERS_KEY, []);
          note('Все скрытые папки восстановлены');
        } else if (item.restorePath) {
          storageSet(HIDDEN_FOLDERS_KEY, hiddenFolders().filter(function (path) {
            return path !== item.restorePath;
          }));
          note('Папка восстановлена: ' + baseName(item.restorePath));
        }
        if (onReturn) onReturn(); else Lampa.Controller.toggle('content');
      },
      onBack: function () { if (onReturn) onReturn(); else Lampa.Controller.toggle('content'); }
    });
  }

  function baseName(path)
    var clean = String(path || '').replace(/\/$/, '');
    return clean.slice(clean.lastIndexOf('/') + 1) || 'Public';
  }

  function streamUrl(nas, path, filename, sid) {
    return nas.host + '/cgi-bin/filemanager/utilRequest.cgi/' + encodeURIComponent(filename) +
      '?' + encodeQuery({
        sid: sid,
        func: 'get_viewer',
        source_path: path,
        source_file: filename
      });
  }

  function timelineFor(item) {
    try {
      if (Lampa.Timeline && typeof Lampa.Timeline.view === 'function' &&
          Lampa.Utils && typeof Lampa.Utils.hash === 'function') {
        var stableKey = 'lan-media|' + item.parentPath.replace(/\/$/, '') + '/' + item.name;
        return Lampa.Timeline.view(Lampa.Utils.hash(stableKey));
      }
    } catch (e) {}
    return null;
  }

  function makePlayerItem(item, sid) {
    var result = {
      title: item.name.replace(/\.[^.]+$/, ''),
      url: streamUrl(currentNas, item.parentPath, item.name, sid)
    };
    var timeline = timelineFor(item);
    if (timeline) result.timeline = timeline;
    return result;
  }

  function playFile(entry, playlist) {
    login(currentNas, function (error, sid) {
      if (error) {
        note('Не удалось открыть видео: ' + error.message);
        return;
      }
      var video = makePlayerItem(entry, sid);
      var queue = (playlist || []).map(function (item) {
        return makePlayerItem(item, sid);
      });
      Lampa.Player.play(video);
      if (queue.length) Lampa.Player.playlist(queue);
    });
  }

  function formatDuration(seconds) {
    var value = Math.max(0, Math.floor(Number(seconds) || 0));
    var hours = Math.floor(value / 3600);
    var minutes = Math.floor((value % 3600) / 60);
    var secs = value % 60;
    return (hours ? hours + ':' + String(minutes).padStart(2, '0') : String(minutes)) + ':' + String(secs).padStart(2, '0');
  }

  function formatBitrate(value) {
    var bitrate = Number(value) || 0;
    if (!bitrate) return '';
    if (bitrate >= 1000000) return (bitrate / 1000000).toFixed(1) + ' Мбит/с';
    return Math.round(bitrate / 1000) + ' кбит/с';
  }

  function formatFps(value) {
    var parts = String(value || '').split('/');
    var fps = parts.length === 2 ? Number(parts[0]) / Number(parts[1]) : Number(value);
    if (!isFinite(fps) || !fps) return '';
    return fps.toFixed(3).replace(/0+$/, '').replace(/\.$/, '') + ' к/с';
  }

  function codecLabel(value) {
    return String(value || '').replace(/_/g, ' ').toUpperCase();
  }

  function streamLanguage(stream) {
    var tags = stream.tags || {};
    var language = String(tags.language || '').toUpperCase();
    var names = {
      RUS: 'РУС', RUSSIAN: 'РУС', RU: 'РУС',
      ENG: 'ENG', ENGLISH: 'ENG', EN: 'ENG',
      UKR: 'УКР', UKRAINIAN: 'УКР', UK: 'УКР',
      DEU: 'DEU', GER: 'DEU', FRA: 'FRA', FRE: 'FRA',
      SPA: 'SPA', ITA: 'ITA', JPN: 'JPN', KOR: 'KOR',
      UND: ''
    };
    return names.hasOwnProperty(language) ? names[language] : language;
  }

  function audioLayout(stream) {
    if (stream.channel_layout) return String(stream.channel_layout).replace(/\(side\)/g, '').replace(/\(back\)/g, '');
    var count = Number(stream.channels) || 0;
    if (count === 8) return '7.1';
    if (count === 6) return '5.1';
    if (count === 2) return 'стерео';
    if (count === 1) return 'моно';
    return count ? count + ' ch' : '';
  }

  function renderProbeLines(data) {
    var streams = data && Array.isArray(data.streams) ? data.streams : [];
    var video = streams.filter(function (item) { return item.codec_type === 'video'; });
    var audio = streams.filter(function (item) { return item.codec_type === 'audio'; });
    var subtitles = streams.filter(function (item) { return item.codec_type === 'subtitle'; });
    var format = data && data.format ? data.format : {};
    var lines = [];

    if (video.length) {
      var v = video[0];
      var resolution = v.width && v.height ? v.width + '×' + v.height : '';
      var height = Number(v.height) || 0;
      var quality = height >= 2100 ? '4K' : height >= 1400 ? '1440p' : height >= 1000 ? '1080p' : height >= 700 ? '720p' : (height ? height + 'p' : '');
      var hdr = '';
      if (v.color_transfer === 'smpte2084') hdr = 'HDR (PQ)';
      else if (v.color_transfer === 'arib-std-b67') hdr = 'HLG';
      var videoLine = ['Видео:', quality, resolution, codecLabel(v.codec_name), v.profile || '', formatFps(v.r_frame_rate), hdr, formatBitrate(v.bit_rate)].filter(Boolean).join(' · ');
      lines.push(videoLine);
    } else {
      lines.push('Видеопоток не обнаружен');
    }

    audio.forEach(function (track, index) {
      var tags = track.tags || {};
      var detail = [
        streamLanguage(track),
        codecLabel(track.codec_name),
        audioLayout(track),
        tags.title || tags.handler_name || '',
        formatBitrate(track.bit_rate)
      ].filter(Boolean);
      lines.push('Аудио ' + (index + 1) + ': ' + (detail.join(' · ') || 'информация отсутствует'));
    });

    if (!audio.length) lines.push('Аудиодорожек не обнаружено');

    subtitles.forEach(function (track, index) {
      var tags = track.tags || {};
      var detail = [
        streamLanguage(track),
        codecLabel(track.codec_name),
        tags.title || tags.handler_name || ''
      ].filter(Boolean);
      lines.push('Субтитры ' + (index + 1) + ': ' + (detail.join(' · ') || 'без описания'));
    });

    if (!subtitles.length) lines.push('Субтитры: нет');

    var duration = formatDuration(format.duration);
    var size = humanSize(Number(format.size) || 0);
    var overall = formatBitrate(format.bit_rate);
    var footer = [duration, size, overall].filter(Boolean);
    if (footer.length) lines.push('Файл: ' + footer.join(' · '));

    return lines;
  }

  var posterCache = {};
  var posterRequests = {};
  var posterCacheLoaded = false;

  function loadPosterCache() {
    if (posterCacheLoaded) return;
    posterCacheLoaded = true;
    try {
      posterCache = Lampa.Storage.get('lan_media_poster_cache', {}) || {};
      if (typeof posterCache !== 'object' || Array.isArray(posterCache)) posterCache = {};
    } catch (e) {
      posterCache = {};
    }
  }

  function savePosterCache() {
    try {
      var keys = Object.keys(posterCache);
      if (keys.length > 300) {
        keys.sort(function (a, b) {
          return (posterCache[a].savedAt || 0) - (posterCache[b].savedAt || 0);
        });
        keys.slice(0, keys.length - 300).forEach(function (key) {
          delete posterCache[key];
        });
      }
      Lampa.Storage.set('lan_media_poster_cache', posterCache);
    } catch (e) {
      console.warn('[LAN Media] poster cache save failed');
    }
  }

  function cleanMediaName(filename, path) {
    var raw = String(filename || '').replace(/\.[^.]+$/, '');
    var normalized = raw.replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim();
    var tvMatch = normalized.match(/^(.*?)(?:\s|[-_.])(?:S\d{1,2}\s*E\d{1,3}|\d{1,2}x\d{1,3})\b/i);
    var isTv = !!tvMatch || /(?:season|series|сезон|серия)/i.test(String(path || ''));

    if (tvMatch && tvMatch[1]) normalized = tvMatch[1];

    var yearMatch = normalized.match(/\b((?:19|20)\d{2})\b/);
    var year = yearMatch ? yearMatch[1] : '';
    if (yearMatch && !isTv) normalized = normalized.slice(0, yearMatch.index);

    normalized = normalized
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/\((?!19|20)\d{2,4}\)/g, ' ')
      .replace(/\b(?:2160p|1080p|1080i|720p|576p|480p|4k|8k|uhd|hdr10?\+?|hdr|dv|dolby[ .-]?vision|bluray|blu[ .-]?ray|bdrip|brrip|web[ .-]?dl|web[ .-]?rip|hdtv|pdtv|remux|dvdrip|x26[45]|h26[45]|hevc|avc|aac|ac3|dts(?:-hd)?|truehd|atmos|proper|repack|extended|limited|internal)\b/gi, ' ')
      .replace(/\s+-\s+[A-Za-z0-9]{2,12}$/g, ' ')
      .replace(/[()[\]{}]/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\s._-]+|[\s._-]+$/g, '')
      .trim();

    return {
      query: normalized || raw,
      year: year,
      type: isTv ? 'tv' : 'movie'
    };
  }

  function normalizeTitle(value) {
    return String(value || '')
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/[^\wа-яА-Я]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function chooseTmdbResult(result, parsed) {
    var candidates = [];
    var wanted = normalizeTitle(parsed.query);

    function addRows(group, type) {
      var rows = group && Array.isArray(group.results) ? group.results : [];
      rows.forEach(function (item) {
        var title = item.title || item.name || '';
        var original = item.original_title || item.original_name || '';
        var normalized = normalizeTitle(title);
        var originalNormalized = normalizeTitle(original);
        var score = 0;

        if (normalized === wanted || originalNormalized === wanted) score += 20;
        else if ((normalized && (normalized.indexOf(wanted) >= 0 || wanted.indexOf(normalized) >= 0)) ||
                 (originalNormalized && (originalNormalized.indexOf(wanted) >= 0 || wanted.indexOf(originalNormalized) >= 0))) score += 10;

        if (parsed.year) {
          var actualYear = String(item.release_date || item.first_air_date || '').slice(0, 4);
          if (actualYear === parsed.year) score += 12;
          else if (actualYear && Math.abs(Number(actualYear) - Number(parsed.year)) <= 1) score += 5;
        }

        if (parsed.type === type) score += 5;
        if (item.poster_path) score += 2;

        candidates.push({ item: item, score: score, type: type });
      });
    }

    addRows(result && result.movie, 'movie');
    addRows(result && result.tv, 'tv');

    if (!candidates.length) return null;

    candidates.sort(function (a, b) { return b.score - a.score; });
    if (candidates[0].score < 7) return null;

    var best = candidates[0].item;
    return {
      id: best.id,
      title: best.title || best.name || parsed.query,
      original_title: best.original_title || best.original_name || '',
      release_date: best.release_date || best.first_air_date || '',
      poster_path: best.poster_path || '',
      vote_average: Number(best.vote_average) || 0,
      kp_rating: Number(best.kp_rating || best.kinopoisk_rating) || 0,
      media_type: candidates[0].type,
      savedAt: Date.now()
    };
  }

  function findPoster(entry, callback) {
    loadPosterCache();

    var parsed = cleanMediaName(entry.name, entry.parentPath);
    var key = parsed.type + '|' + normalizeTitle(parsed.query) + '|' + parsed.year;
    var cached = posterCache[key];

    if (cached && cached.savedAt && cached.savedAt > Date.now() - 1000 * 60 * 60 * 24 * 30) {
      callback(cached.notFound ? null : cached);
      return;
    }

    if (posterRequests[key]) {
      posterRequests[key].push(callback);
      return;
    }

    posterRequests[key] = [callback];

    function finish(meta) {
      var calls = posterRequests[key] || [];
      delete posterRequests[key];

      posterCache[key] = meta ? meta : { notFound: true, savedAt: Date.now() };
      savePosterCache();

      calls.forEach(function (call) {
        try { call(meta); } catch (e) {}
      });
    }

    if (!parsed.query || !Lampa.Api || typeof Lampa.Api.search !== 'function') {
      finish(null);
      return;
    }

    try {
      var tmdbSource = Lampa.Api.sources && Lampa.Api.sources.tmdb;
      if (tmdbSource && typeof tmdbSource.get === 'function') {
        var searchType = parsed.type === 'tv' ? 'tv' : 'movie';
        tmdbSource.get('search/' + searchType, { query: parsed.query }, function (data) {
          var grouped = {};
          grouped[searchType] = data;
          finish(chooseTmdbResult(grouped, parsed));
        }, function () {
          finish(null);
        }, { life: 60 * 24 * 30 });
      } else if (typeof Lampa.Api.search === 'function') {
        Lampa.Api.search({ query: parsed.query }, function (result) {
          finish(chooseTmdbResult(result, parsed));
        });
      } else {
        finish(null);
      }
    } catch (e) {
      finish(null);
    }
  }

  function posterUrl(meta) {
    if (!meta || !meta.poster_path || !Lampa.Api || typeof Lampa.Api.img !== 'function') return '';
    try { return Lampa.Api.img(meta.poster_path); } catch (e) { return ''; }
  }

  function mediaFallbackSvg() {
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 450"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#27364c"/><stop offset="1" stop-color="#101722"/></linearGradient></defs><rect width="300" height="450" fill="url(#g)"/><path d="M100 170h100v82H100zM110 182h80v12h-80zm0 22h80v12h-80z" fill="none" stroke="#91a5c4" stroke-width="7"/><path d="m138 211 34 0-17 28z" fill="#91a5c4"/><text x="150" y="310" fill="#91a5c4" font-size="17" text-anchor="middle" font-family="Arial">LAN MEDIA</text></svg>';
    return 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg);
  }

  function folderSvg() {
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 450"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#263b59"/><stop offset="1" stop-color="#111a28"/></linearGradient><linearGradient id="f" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#8db9ff"/><stop offset="1" stop-color="#3977d9"/></linearGradient></defs><rect width="300" height="450" rx="12" fill="url(#g)"/><path d="M55 166a18 18 0 0 1 18-18h58l22 24h74a18 18 0 0 1 18 18v91a18 18 0 0 1-18 18H73a18 18 0 0 1-18-18z" fill="url(#f)"/><path d="M55 190h190v91a18 18 0 0 1-18 18H73a18 18 0 0 1-18-18z" fill="#6fa4f2"/></svg>';
    return 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg);
  }

  function applyPoster(card, meta, fallbackTitle) {
    var title = meta && meta.title ? meta.title : fallbackTitle;
    card.find('.card__title').text(title);

    var year = meta && meta.release_date ? String(meta.release_date).slice(0, 4) : '';
    var age = card.find('.card__age');
    if (year) {
      if (!age.length) {
        age = $('<div class="card__age"></div>');
        card.append(age);
      }
      age.text(year);
    }

    // Показываем именно рейтинг КП, если источник его вернул.
    // TMDB vote_average не подменяет рейтинг Кинопоиска.
    var vote = meta ? Number(meta.kp_rating || meta.kinopoisk_rating) || 0 : 0;
    var view = card.find('.card__view');
    card.find('.lan-media-vote').remove();
    if (vote > 0) {
      var rating = $('<div class="card__vote lan-media-vote"></div>').text('КП ' + vote.toFixed(1));
      view.append(rating);
    }

    var url = posterUrl(meta);
    if (url) {
      var image = card.find('.card__img');
      image.off('load.lanmedia error.lanmedia');
      image.on('load.lanmedia', function () { card.addClass('card--loaded'); });
      image.on('error.lanmedia', function () { image.attr('src', mediaFallbackSvg()); });
      image.attr('src', url);
    }
  }

  function addBrowserStyles() {
    if (document.getElementById('lan-media-poster-styles')) return;
    var css = [
      '.lan-media-screen{position:relative;width:100%;height:100%;overflow:hidden}',
      '.lan-media-head{padding:1.05em 1.5em .7em;font-size:1.08em;font-weight:500;opacity:.94;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.lan-media-head small{display:block;margin-top:.3em;font-size:.7em;font-weight:300;opacity:.62}',
      '.lan-media-info{display:none;position:absolute;z-index:30;top:5.1em;right:2em;width:39%;max-width:43em;max-height:52%;overflow:hidden;box-sizing:border-box;padding:1em 1.15em;border:1px solid rgba(65,174,255,.86);border-radius:1.05em;background:rgba(7,15,27,.96);box-shadow:0 .7em 2.4em rgba(0,0,0,.58),0 0 1.2em rgba(22,145,255,.16);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);font-size:.86em;line-height:1.36;pointer-events:none;opacity:0;transform:translateY(.45em);transition:opacity .18s ease,transform .18s ease}',
      '.lan-media-info.is-visible{display:block;opacity:1;transform:translateY(0)}',
      '.lan-media-info__title{font-weight:700;font-size:1.08em;margin-bottom:.65em;padding-bottom:.55em;border-bottom:1px solid rgba(255,255,255,.12);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.lan-media-info__line{display:grid;grid-template-columns:7.2em minmax(0,1fr);gap:.75em;align-items:start;padding:.42em 0;border-bottom:1px solid rgba(255,255,255,.08);opacity:.94;white-space:normal;overflow-wrap:anywhere}',
      '.lan-media-info__label{color:#51baff;font-weight:700}',
      '.lan-media-info__value{color:rgba(255,255,255,.94)}',
      '.lan-media-info__line:last-child{border-bottom:0}',
      '.lan-media-info--error .lan-media-info__value{color:#ffb5a8}',
      '.lan-media-info--card{width:48%;max-width:56em;max-height:68%;padding:1.15em;border-color:rgba(155,102,255,.88);background:rgba(5,12,25,.97);box-shadow:0 .8em 2.6em rgba(0,0,0,.62),0 0 1.25em rgba(132,76,255,.22)}',
      '.lan-media-info--card .lan-media-info__line{display:flex;flex-direction:column;gap:.22em;padding:.5em .7em;margin:.22em 0;border:1px solid rgba(76,165,255,.22);border-radius:.5em;background:rgba(20,43,76,.32)}',
      '.lan-media-info--card .lan-media-info__label{font-size:.84em;letter-spacing:.02em}',
      '.lan-media-info--card .lan-media-info__value{line-height:1.28}',
      '.lan-media-info--minimal{top:auto;bottom:1.7em;left:3.5%;right:3.5%;width:93%;max-width:none;max-height:27%;padding:.55em .9em;border-color:rgba(255,199,112,.85);border-radius:1.2em;background:rgba(8,12,25,.94);box-shadow:0 .4em 1.8em rgba(0,0,0,.58),0 0 .9em rgba(255,186,95,.12);font-size:.78em;line-height:1.25}',
      '.lan-media-info--minimal .lan-media-info__title{display:none}',
      '.lan-media-info--minimal .lan-media-info__line{display:inline-flex;grid-template-columns:none;gap:.35em;align-items:center;padding:.15em .65em;margin:0 .25em .15em 0;border:0;border-right:1px solid rgba(255,255,255,.2);white-space:nowrap;overflow:hidden;max-width:31%;vertical-align:middle}',
      '.lan-media-info--minimal .lan-media-info__label{color:#ffd18b;font-size:.92em}',
      '.lan-media-info--minimal .lan-media-info__value{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.lan-media-grid .card{box-sizing:border-box;border-radius:.65em;overflow:hidden}',
      '.lan-media-grid .lan-media-file.card--collection{width:12.5%!important;flex:0 0 12.5%;padding-left:.35em;padding-right:.35em}',
      '.lan-media-grid .lan-media-file.card--collection .card__view{padding-bottom:132%!important}',
      '.lan-media-grid .lan-media-folder{width:10.5%!important;flex:0 0 10.5%;padding-left:.3em;padding-right:.3em}',
      '.lan-media-grid .lan-media-folder .card__view{padding-bottom:92%!important}',
      '.lan-media-grid .card__view{border-radius:.65em;overflow:hidden;background:#151e2c}',
      '.lan-media-grid .card__img{object-fit:cover}',
      '.lan-media-grid .card__title{font-size:.9em;line-height:1.2;max-height:2.4em;overflow:hidden}',
      '.lan-media-grid .card__age{font-size:.78em;opacity:.7}',
      '.lan-media-grid .card__vote{font-size:.78em}',
      '.lan-media-grid .lan-media-folder .card__img{object-fit:contain;padding:12%;box-sizing:border-box;background:linear-gradient(145deg,#263c59,#111a28)}',
      '.lan-media-grid .lan-media-folder .card__title{font-weight:600;font-size:.86em}',
      '.lan-media-empty{padding:3em 1.5em;text-align:center;opacity:.7;font-size:1.1em}',
      '.lan-media-grid .card.focus .card__view{box-shadow:0 0 0 .14em rgba(80,155,255,.9),0 0 1.2em rgba(55,130,255,.45)}',
      '@media screen and (max-width:900px){.lan-media-grid .lan-media-file.card--collection{width:16.66%!important;flex-basis:16.66%}.lan-media-grid .lan-media-folder{width:13%!important;flex-basis:13%}.lan-media-info{right:1em;width:48%;top:4.7em}}',
      '@media screen and (max-width:600px){.lan-media-grid .lan-media-file.card--collection{width:25%!important;flex-basis:25%}.lan-media-grid .lan-media-folder{width:20%!important;flex-basis:20%}.lan-media-info{right:1em;left:1em;top:4.5em;width:auto;max-width:none;max-height:45%;font-size:.78em}}'
    ].join('');
    var style = document.createElement('style');
    style.id = 'lan-media-poster-styles';
    style.type = 'text/css';
    style.appendChild(document.createTextNode(css));
    document.head.appendChild(style);
  }

  function LanMediaBrowser(object) {
    var self = this;
    var nas = object.nas || currentNas;
    var stack = [{ path: object.path || SHARE_PATH, title: object.folderTitle || 'Public' }];
    var html = $('<div class="lan-media-screen"></div>');
    var topPanel = $('<div class="lan-media-top"></div>');
    var head = $('<div class="lan-media-head"></div>');
    var metaPanel = $('<div class="lan-media-info"></div>');
    var mediaTimer = null;
    var mediaRequestId = 0;
    var scroll = new Lampa.Scroll({ mask: true, over: true });
    var body = $('<div class="category-full lan-media-grid"></div>');
    var last = false;
    var videoPlaylist = [];

    currentNas = nas;

    function clearMediaInfo() {
      if (mediaTimer) clearTimeout(mediaTimer);
      mediaTimer = null;
      mediaRequestId++;
      metaPanel.empty().removeClass('is-visible');
    }

    function showMediaInfo(title, lines, isError) {
      metaPanel.empty(); applyMediaInfoAppearance();
      metaPanel.append($('<div class="lan-media-info__title"></div>').text('ⓘ  МЕДИАИНФО  ·  ' + title));
      var displayLines = lines || [];
      if (mediaInfoStyle === 'minimal') {
        var compact = [];
        displayLines.forEach(function (line) { var text = String(line || ''); if (/^Видео:|^Аудио 1:|^Субтитры(?: 1)?:|^Файл:/.test(text)) compact.push(text); });
        displayLines = compact.length ? compact : displayLines.slice(0, 3);
      }
      displayLines.forEach(function (line) {
        var text = String(line || '');
        var split = text.indexOf(':');
        var row = $('<div class="lan-media-info__line"></div>');
        if (split > 0) {
          row.append($('<span class="lan-media-info__label"></span>').text(text.slice(0, split)));
          row.append($('<span class="lan-media-info__value"></span>').text(text.slice(split + 1).trim()));
        } else {
          row.append($('<span class="lan-media-info__value"></span>').text(text));
        }
        metaPanel.append(row);
      });
      if (isError) metaPanel.addClass('lan-media-info--error');
      else metaPanel.removeClass('lan-media-info--error');
      metaPanel.addClass('is-visible');
    }

    function scheduleMediaInfo(entry) {
      clearMediaInfo();
      var ticket = mediaRequestId;
      mediaTimer = setTimeout(function () {
        mediaTimer = null;
        if (!mediaInfoApiKey) {
          showMediaInfo(entry.name, ['Для получения характеристик укажи ключ MediaInfo в «Дополнительных параметрах»']);
          return;
        }
        showMediaInfo(entry.name, ['Читаю характеристики видео…']);
        mediaInfoGet('/probe', {
          path: entry.parentPath.replace(/\/$/, '') + '/' + entry.name,
          key: mediaInfoApiKey
        }, function (error, raw) {
          if (ticket !== mediaRequestId) return;
          if (error) {
            showMediaInfo(entry.name, ['MediaInfo недоступен: ' + error.message], true);
            return;
          }
          try {
            var data = parseJson(raw);
            if (!data || data.ok !== true || !Array.isArray(data.streams)) {
              throw new Error('неожиданный ответ сервера');
            }
            showMediaInfo(entry.name, renderProbeLines(data));
          } catch (e) {
            showMediaInfo(entry.name, ['Не удалось разобрать ответ MediaInfo: ' + e.message], true);
          }
        });
      }, mediaInfoDelay * 1000);
    }

    function updateHead() {
      var names = stack.map(function (part) { return part.title; });
      head.empty();
      head.append($('<div></div>').text(nas.title + '  ›  ' + names.join('  ›  ')));
      head.append($('<small></small>').text('QNAP TS-462  ·  ' + stack[stack.length - 1].path));
    }

    function makeCard(title, image, kind, action) {
      var card = Lampa.Template.get('card', { title: '', release_year: '' });
      card.addClass('card--collection lan-media-card');
      if (kind === 'folder') card.addClass('lan-media-folder');
      else if (kind === 'file') card.addClass('lan-media-file');

      card.find('.card__title').text(title);
      card.find('.card__img').attr('src', image || mediaFallbackSvg());
      card.find('.card__age').remove();

      card.on('hover:focus', function () {
        clearMediaInfo();
        last = card[0];
        scroll.update(card, true);
      });

      card.on('hover:enter', function () {
        if (action) action();
      });

      body.append(card);
      applyLanMediaCardScale();
      return card;
    }

    function draw(entries, path) {
      clearMediaInfo();
      body.empty();
      scroll.reset();
      last = false;

      var hidden = hiddenFolders();
      var folders = entries.filter(function (entry) {
        return entry.dir && hidden.indexOf(entry.path) === -1;
      });
      var files = entries.filter(function (entry) { return !entry.dir; });
      videoPlaylist = files.map(function (entry) {
        return { name: entry.name, parentPath: path };
      });

      if (stack.length > 1) {
        makeCard('Вверх', folderSvg(), 'folder', function () {
          self.back();
        }).addClass('lan-media-up');
      }

      folders.forEach(function (entry) {
        var folderCard = makeCard(entry.name, folderSvg(), 'folder', function () {
          stack.push({ path: entry.path, title: entry.name });
          self.load();
        });
        folderCard.on('hover:long', function () {
          hideFolder(entry.path, entry.name, function () { self.load(); });
        });
      });

      var fileCards = [];
      files.forEach(function (entry) {
        var title = entry.name.replace(/\.[^.]+$/, '');
        var card = makeCard(title, mediaFallbackSvg(), 'file', function () {
          playFile({ name: entry.name, parentPath: path }, videoPlaylist);
        });
        var fileEntry = { name: entry.name, parentPath: path };
        card.on('hover:focus', function () {
          scheduleMediaInfo(fileEntry);
        });
        fileCards.push({
          card: card,
          entry: fileEntry
        });
      });

      if (!folders.length && !files.length) {
        body.append($('<div class="lan-media-empty"></div>').text('В этой папке пока нет видео или подпапок'));
      }

      if (self.activity) {
        self.activity.loader(false);
        self.activity.toggle();
      }

      var queue = fileCards.slice();
      var active = 0;
      function nextPoster() {
        while (active < 3 && queue.length) {
          var task = queue.shift();
          active++;
          findPoster(task.entry, function (meta) {
            applyPoster(task.card, meta, task.entry.name.replace(/\.[^.]+$/, ''));
            active--;
            nextPoster();
          });
        }
      }
      nextPoster();
    }

    this.load = function () {
      var current = stack[stack.length - 1];
      clearMediaInfo();
      updateHead();
      body.empty();
      scroll.reset();
      last = false;

      if (self.activity) self.activity.loader(true);
      listFolder(nas, current.path, function (error, entries) {
        if (error) {
          if (self.activity) {
            self.activity.loader(false);
            self.activity.toggle();
          }
          note('QNAP TS-462: ' + error.message);
          body.append($('<div class="lan-media-empty"></div>').text('Не удалось прочитать папку: ' + error.message));
          return;
        }
        draw(entries, current.path);
      });
    };

    this.back = function () {
      if (stack.length > 1) {
        stack.pop();
        self.load();
      } else {
        Lampa.Activity.backward();
      }
    };

    this.create = function () {
      Lampa.Background.immediately('');
      topPanel.append(head);
      html.append(topPanel);
      html.append(metaPanel);
      html.append(scroll.render());
      scroll.append(body);
      scroll.minus(topPanel);
      updateHead();
      this.load();
      return this.render();
    };

    this.start = function () {
      Lampa.Controller.add('content', {
        toggle: function () {
          Lampa.Controller.collectionSet(scroll.render());
          Lampa.Controller.collectionFocus(last || false, scroll.render());
        },
        left: function () {
          if (Navigator.canmove('left')) Navigator.move('left');
          else Lampa.Controller.toggle('menu');
        },
        right: function () {
          if (Navigator.canmove('right')) Navigator.move('right');
        },
        up: function () {
          if (Navigator.canmove('up')) Navigator.move('up');
          else Lampa.Controller.toggle('head');
        },
        down: function () {
          if (Navigator.canmove('down')) Navigator.move('down');
        },
        back: this.back.bind(this)
      });
      Lampa.Controller.toggle('content');
    };

    this.pause = function () { clearMediaInfo(); };
    this.stop = function () { clearMediaInfo(); };
    this.render = function () { return html; };
    this.destroy = function () {
      clearMediaInfo();
      body.empty();
      scroll.destroy();
      html.remove();
    };
  }

  function showFolder(nas, path, title, backPath) {
    if (!window.__lan_media_browser_component_registered) {
      Lampa.Component.add('lan_media_browser', LanMediaBrowser);
      window.__lan_media_browser_component_registered = true;
    }

    Lampa.Activity.push({
      url: '',
      title: 'QNAP TS-462',
      component: 'lan_media_browser',
      nas: nas,
      path: path,
      folderTitle: title
    });
  }

  function connect(nas) {
    function tryRoute(index, lastError) {
      var route = nas.routes[index];
      var target = {
        title: nas.title,
        host: route.host,
        routeLabel: route.label
      };

      if (!route) {
        note('QNAP TS-462: ' + (lastError ? lastError.message : 'нет доступного адреса'));
        return;
      }

      currentNas = target;
      note('Подключаюсь к QNAP TS-462 через ' + route.label + '…');

      login(target, function (error) {
        if (error) {
          delete sessions[target.host];

          // Ошибку неправильного пароля или 2FA не маскируем переключением адреса.
          if (/отклонил вход|двухэтапной проверки|код QNAP/i.test(error.message || '')) {
            qnapPassword = '';
            note('Авторизация QNAP: ' + error.message);
            return;
          }

          if (index + 1 < nas.routes.length) {
            tryRoute(index + 1, error);
            return;
          }

          note('QNAP TS-462: ' + error.message);
          return;
        }

        currentNas = target;
        showFolder(target, SHARE_PATH, 'Public', null);
      });
    }

    function start() {
      tryRoute(0, null);
    }

    refreshSavedSettings();
    if (qnapPassword) {
      start();
      return;
    }

    Lampa.Input.edit({
      title: 'Пароль QNAP (' + QNAP_USER + ')',
      value: '',
      free: true,
      nosave: true,
      nomic: true,
      password: true
    }, function (value) {
      qnapPassword = String(value || '');
      if (!qnapPassword) {
        note('Пароль не введён');
        return;
      }
      if (rememberPassword) persistPassword();
      start();
    });
  }

remove delay menu  function editMediaInfoKey(showMenu) {
    Lampa.Input.edit({
      title: 'Ключ MediaInfo API',
      value: mediaInfoApiKey,
      free: true,
      nosave: true,
      nomic: true,
      password: true
    }, function (value) {
      mediaInfoApiKey = String(value || '').trim();
      storageSet(MEDIA_INFO_KEY_STORAGE, mediaInfoApiKey);
      note(mediaInfoApiKey ? 'Ключ MediaInfo сохранён' : 'Ключ MediaInfo удалён');
      if (showMenu) showMenu();
    });
  }

  function checkMediaInfo() {
    if (!mediaInfoApiKey) { note('Сначала укажи ключ MediaInfo API'); return; }
    mediaInfoGet('/health', { key: mediaInfoApiKey }, function (error, raw) {
      if (error) note('MediaInfo: ' + error.message);
      else { try { var result = parseJson(raw); note(result.ok ? 'MediaInfo работает: ' + result.ffprobe : 'MediaInfo вернул неожиданный ответ'); }
        catch (e) { note('MediaInfo: некорректный ответ сервера'); } }
    });
  }

  function registerLanMediaSettings() {
    var api = Lampa.SettingsApi;
    if (!api || typeof api.addComponent !== 'function' || typeof api.addParam !== 'function' || window.__lan_media_settings_registered) return;
    if (!(api.getComponent && api.getComponent(SETTINGS_COMPONENT))) api.addComponent({ component: SETTINGS_COMPONENT, name: 'LAN Media', icon: '<svg><use xlink:href="#sprite-settings"></use></svg>' });
    window.__lan_media_settings_registered = true;
    function addSelect(name, title, values, def, callback, description) {
      api.addParam({ component: SETTINGS_COMPONENT, param: { name: name, type: 'select', values: values, default: def }, field: { name: title, description: description || '' }, onChange: callback });
    }
    addSelect(CARD_SCALE_MODE_KEY, 'Метод масштабирования плиток', { zoom:'Zoom — учитывает сетка', transform:'Transform — визуальный', combined:'Комбинированный' }, 'zoom',
      function (value) { setCardScaleMode(value || storageGet(CARD_SCALE_MODE_KEY, 'zoom')); }, 'Масштабируется только LAN Media.');
    addSelect(CARD_SCALE_KEY, 'Масштаб плиток LAN Media', { '25':'Очень мелкие — 25%','50':'Мелкие — 50%','75':'Уменьшенные — 75%','100':'Оригинал — 100%','125':'Увеличенные — 125%','150':'Крупные — 150%','175':'Очень крупные — 175%','200':'Максимальные — 200%' }, '100',
      function (value) { setCardScale(value || storageGet(CARD_SCALE_KEY, 100)); }, 'Изолированный масштаб этого плагина (значения из styling.js).');
    addSelect(MEDIA_INFO_STYLE_KEY, 'Оформление MediaInfo', { classic:'Вариант 1 — Neon классический', card:'Вариант 2 — Карточный расширенный', minimal:'Вариант 3 — Минималистичная полоса' }, 'classic',
      function (value) { setMediaInfoStyle(value || storageGet(MEDIA_INFO_STYLE_KEY, 'classic')); }, 'Выбери оформление прямо на ТВ.');
    addSelect(MEDIA_INFO_DELAY_KEY, 'Задержка появления MediaInfo', { '1':'1 секунда','2':'2 секунды','3':'3 секунды','4':'4 секунды','5':'5 секунд','7':'7 секунд','10':'10 секунд' }, '2',
      function (value) { setMediaInfoDelay(value || storageGet(MEDIA_INFO_DELAY_KEY, 2)); }, 'Задержка после фокуса на видео.');
    api.addParam({ component: SETTINGS_COMPONENT, param: { name: REMEMBER_KEY, type: 'trigger', default: false }, field: { name: 'Сохранять пароль QNAP', description: 'Пароль хранится локально в Lampa на этом устройстве.' }, onChange: function (value) {
      rememberPassword = typeof value === 'boolean' ? value : storageGet(REMEMBER_KEY, false) === true;
      storageSet(REMEMBER_KEY, rememberPassword);
      if (rememberPassword) note(qnapPassword ? (persistPassword() ? 'Сохранение пароля включено' : 'Не удалось сохранить пароль') : 'Пароль сохранится после следующего входа');
      else { storageSet(PASSWORD_KEY, ''); note('Сохранение пароля выключено'); }
    }});
    api.addParam({ component: SETTINGS_COMPONENT, param: { name: 'lan_media_edit_api_key', type: 'button' }, field: { name: 'Ключ MediaInfo API', description: 'Нажми, чтобы задать или изменить ключ' }, onChange: function () { editMediaInfoKey(); }});
    api.addParam({ component: SETTINGS_COMPONENT, param: { name: 'lan_media_test_api', type: 'button' }, field: { name: 'Проверить MediaInfo' }, onChange: function () { checkMediaInfo(); }});
    api.addParam({ component: SETTINGS_COMPONENT, param: { name: 'lan_media_manage_hidden', type: 'button' }, field: { name: 'Управление скрытыми папками' }, onChange: function () { restoreHiddenFolders(function () { Lampa.Settings.create(SETTINGS_COMPONENT); }); }});
  }

  function mainMenu() { refreshSavedSettings(); connect(NAS); }

  function addButton(attempt) {
    attempt = attempt || 0;
    if (!Lampa.Menu || typeof Lampa.Menu.addButton !== 'function') {
      if (attempt < 40) setTimeout(function () { addButton(attempt + 1); }, 400);
      return;
    }
    if (window.__lan_media_home_media_button) return;
    try {
      Lampa.Menu.addButton('🗄️', 'QNAP TS-462', mainMenu);
      window.__lan_media_home_media_button = true;
      console.log('[LAN Media] ' + VERSION + ' loaded');
    } catch (e) {
      if (attempt < 40) setTimeout(function () { addButton(attempt + 1); }, 400);
    }
  }

  function init() {
    refreshSavedSettings();
    registerLanMediaSettings();
    applyLanMediaCardScale();
    if (Lampa.Storage && Lampa.Storage.listener && typeof Lampa.Storage.listener.follow === 'function' && !window.__lan_media_storage_listener) {
      Lampa.Storage.listener.follow('change', function (event) {
        if (!event) return;
        if (event.name === REMEMBER_KEY) rememberPassword = event.value === true;
        if (event.name === PASSWORD_KEY && rememberPassword) qnapPassword = String(event.value || '');
      });
      window.__lan_media_storage_listener = true;
    }
    addBrowserStyles();
    if (Lampa.Component && typeof Lampa.Component.add === 'function' && !window.__lan_media_browser_component_registered) {
      Lampa.Component.add('lan_media_browser', LanMediaBrowser);
      window.__lan_media_browser_component_registered = true;
    }
    addButton(0);
  }

  if (window.appready) init();
  else if (Lampa.Listener && typeof Lampa.Listener.follow === 'function') {
    Lampa.Listener.follow('app', function (event) {
      if (event && event.type === 'ready') init();
    });
    setTimeout(init, 2000);
  } else {
    init();
  }
})();