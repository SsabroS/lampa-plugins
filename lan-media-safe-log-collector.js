(function () {
  'use strict';

  if (!window.Lampa || window.__lan_media_home_media_loaded) return;
  window.__lan_media_home_media_loaded = true;

  var VERSION = '0.25.9';
  var QNAP_USER = 'SsabroS';
  // В автоматическом режиме сначала пробуем LAN, затем внешний HTTPS.
  var NAS = {
    title: 'QNAP TS-462',
    routes: [
      { mode: 'lan', label: 'локальная сеть', host: 'http://192.168.1.62:8080' },
      { mode: 'https', label: 'внешний доступ', host: 'https://ssabros.crazedns.ru:444', requiresHttps: true }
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
  var CONNECTION_MODE_KEY = 'lan_media_connection_mode';
  var CONNECTION_MODES = [
    { value: 'auto', title: 'Автоматически' },
    { value: 'lan', title: 'LAN' },
    { value: 'https', title: 'HTTPS' }
  ];
  var LIBRARY_STYLE_KEY = 'lan_media_library_style';
  var MEDIA_INFO_POSITION_KEY = 'lan_media_info_position';
  var KP_API_KEY_STORAGE = 'lan_media_kp_api_key';
  var KP_RATING_TTL = 24 * 60 * 60 * 1000;
  var LIBRARY_STYLES = [
    { value: 'gallery', title: 'Киногалерея' },
    { value: 'explorer', title: 'Проводник' },
    { value: 'dashboard', title: 'Панель медиатеки' }
  ];
  var MEDIA_INFO_POSITIONS = [
    { value: 'cloud', title: 'В облаке' },
    { value: 'top', title: 'Сверху' },
    { value: 'bottom', title: 'Снизу' }
  ];
  var mediaInfoApiKey = '';
  var mediaInfoDelay = 2;
  var kpApiKey = '';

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

  function savedChoice(key, choices) {
    var saved = storageGet(key, choices[0].value);
    return choices.filter(function (choice) { return choice.value === saved; })[0] || choices[0];
  }

  function selectChoice(title, key, choices, showMenu) {
    var current = savedChoice(key, choices);
    Lampa.Select.show({
      title: title,
      items: choices.map(function (choice) {
        return { title: choice.title, value: choice.value, selected: choice.value === current.value };
      }),
      onSelect: function (item) {
        if (item && choices.some(function (choice) { return choice.value === item.value; })) {
          if (!storageSet(key, item.value)) note('Не удалось сохранить настройку');
        }
        showMenu();
      },
      onBack: showMenu
    });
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
    kpApiKey = String(storageGet(KP_API_KEY_STORAGE, '') || '');
    var savedDelay = parseInt(storageGet(MEDIA_INFO_DELAY_KEY, 2), 10);
    mediaInfoDelay = [1, 2, 3, 4, 5, 7, 10].indexOf(savedDelay) >= 0 ? savedDelay : 2;
  }

  function persistPassword() {
    if (!rememberPassword || !qnapPassword) return false;
    storageSet(PASSWORD_KEY, qnapPassword);
    return String(storageGet(PASSWORD_KEY, '') || '') === qnapPassword;
  }

  function note(message, duration) {
    Lampa.Noty.show(String(message), { time: duration || 1000 });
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
    var message = typeof err === 'string' ? err : (err.message || '');
    if (message) parts.push(message);
    if (err.status) parts.push('HTTP ' + err.status);
    if (err.statusText && err.statusText !== message) parts.push(err.statusText);
    var responseMessage = err.responseJSON && (err.responseJSON.message || err.responseJSON.error);
    if (responseMessage) parts.push(String(responseMessage).slice(0, 180));
    else if (err.responseText) {
      var body = String(err.responseText).replace(/\s+/g, ' ').trim();
      if (body && !/^<!doctype|^<html/i.test(body)) parts.push(body.slice(0, 180));
    }
    if (code && code !== message && code !== err.statusText) parts.push('код ' + code);
    return parts.join(' | ') || 'Не удалось выполнить запрос';
  }

  function qnapConnectionError(error) {
    var message = error.message || '';
    var status = message.match(/\bHTTP ([1-5]\d{2})\b/i);
    if (status) return 'API вернул HTTP ' + status[1];
    if (/timeout|timed out|тайм-аут/i.test(message)) return 'истекло время ожидания API';
    if (/certificate|ERR_CERT|ERR_SSL|SSLHandshakeException|сертификат/i.test(message)) return 'ошибка TLS или сертификата';
    if (/\bCORS\b|Access-Control-Allow-Origin/i.test(message)) return 'браузер заблокировал запрос (CORS)';
    if (/Неожиданный ответ QNAP|Пустой ответ QNAP|Нет доступного HTTP-клиента Lampa/.test(message)) return message;
    return 'сетевой запрос к API завершился ошибкой без кода HTTP';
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
      callback(new Error('Сначала введи пароль QNAP'));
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

        callback(new Error(raw ? 'Неожиданный ответ QNAP на авторизацию' : 'Пустой ответ QNAP на авторизацию'));
      }
    });
  }

  function listFolder(nas, path, callback) {
    var limit = 200;
    var entries = [];
    var seenNames = Object.create(null);
    var relogged = false;
    var pathPrefix = path.replace(/\/$/, '') + '/';

    function readPage(sid, start) {
      httpGet(nas, '/cgi-bin/filemanager/utilRequest.cgi', {
        func: 'get_list',
        sid: sid,
        is_iso: 0,
        list_mode: 'all',
        path: path,
        dir: 'ASC',
        limit: limit,
        sort: 'filename',
        start: start,
        hidden_file: 0
      }, function (error, raw) {
        if (error) {
          if (/\b(?:401|403)\b|invalid sid|session/i.test(error.message || '')) {
            renewSession(sid, start);
          } else {
            callback(new Error('Не удалось получить список файлов QNAP'));
          }
          return;
        }

        var data;
        try {
          data = parseJson(raw);
        } catch (e) {
          callback(new Error('QNAP вернул некорректный список файлов'));
          return;
        }

        var status = data && data.status != null ? String(data.status) : '';
        if (status === '17') {
          renewSession(sid, start);
          return;
        }
        if (status === '4') {
          callback(new Error('QNAP запретил чтение папки ' + path + ' (нет прав)'));
          return;
        }

        var rows = Array.isArray(data) ? data : data && data.datas;
        if ((status && status !== '1') || !Array.isArray(rows)) {
          var statusCode = /^\d+$/.test(status) ? ' (код QNAP ' + status + ')' : '';
          callback(new Error('QNAP не вернул список файлов' + statusCode));
          return;
        }

        var total = data.total != null && /^\d+$/.test(String(data.total)) ? Number(data.total) : null;
        var newNames = 0;
        rows.forEach(function (row) {
          var name = row && (row.filename || row.name || row.text);
          if (typeof name !== 'string' || !name || seenNames[name]) return;
          seenNames[name] = true;
          newNames++;
          var isDir = Number(row.isfolder) === 1 || row.isdir === true;
          if (isDir || VIDEO_EXT.test(name)) {
            entries.push({ name: name, dir: isDir, path: pathPrefix + name, size: Number(row.filesize) || 0 });
          }
        });

        var next = start + rows.length;
        if ((rows.length && start && !newNames) || (!rows.length && total !== null && start < total)) {
          callback(new Error('QNAP вернул неполный список файлов'));
          return;
        }
        if (total === null ? rows.length >= limit : next < total) {
          readPage(sid, next);
        } else {
          callback(null, entries);
        }
      });
    }

    function renewSession(sid, start) {
      if (sessions[nas.host] && sessions[nas.host].sid === sid) delete sessions[nas.host];
      if (relogged) {
        callback(new Error('Сессия QNAP недействительна. Подключись к медиатеке заново.'));
        return;
      }
      relogged = true;
      readWithLogin(start);
    }

    function readWithLogin(start) {
      login(nas, function (error, sid) {
        if (error) callback(error);
        else readPage(sid, start);
      });
    }

    readWithLogin(0);
  }

  function deleteVideo(nas, path, entry, isCurrent, callback) {
    if (!entry || entry.dir !== false || !VIDEO_EXT.test(entry.name) ||
        /[\/\\\x00-\x1f]/.test(entry.name) ||
        (path !== SHARE_PATH && path.indexOf(SHARE_PATH + '/') !== 0) ||
        path.split('/').some(function (part) { return part === '.' || part === '..' || /^@recycle$/i.test(part); }) ||
        /[\\\x00-\x1f]/.test(path)) {
      callback(new Error('Можно удалить только отдельное видео из Public.'));
      return;
    }

    listFolder(nas, path, function (error, entries) {
      if (!isCurrent()) return;
      if (error) {
        callback(new Error('Не удалось проверить файл перед удалением.'));
        return;
      }
      var file = entries.filter(function (item) { return !item.dir && item.name === entry.name; })[0];
      var session = sessions[nas.host];
      if (!file || file.size !== entry.size || !session) {
        callback(new Error('Файл изменился или недоступен. Обнови папку.'));
        return;
      }
      httpGet(nas, '/cgi-bin/filemanager/utilRequest.cgi', {
        func: 'delete', sid: session.sid, path: path, file_total: 1, file_name: entry.name
      }, function (requestError, raw) {
        var reply;
        if (!requestError) {
          try { reply = parseJson(raw); } catch (e) {}
        }
        if (reply && Number(reply.status) === 1 && (reply.success === true || reply.success === 'true')) {
          callback(null);
        } else {
          callback(new Error('QNAP не подтвердил удаление. Проверь права и обнови список файлов.'));
        }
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

  function restoreHiddenFolders() {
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
        Lampa.Controller.toggle('content');
      },
      onBack: function () { Lampa.Controller.toggle('content'); }
    });
  }

  function baseName(path) {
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

  function updateWatchedProgress(view, entry) {
    var timeline = timelineFor(entry);
    var time = Number(timeline && timeline.time);
    var duration = Number(timeline && timeline.duration);
    var percent = Number(timeline && timeline.percent);
    var hasTime = isFinite(time) && time > 0;
    var hasPercent = isFinite(percent) && percent > 0;
    var started = hasTime || hasPercent;
    if (!hasPercent) percent = hasTime && isFinite(duration) && duration > 0 ? time / duration * 100 : 0;
    percent = Math.min(100, Math.round(percent));
    view.toggleClass('is-started', started);
    view.attr('aria-valuenow', percent);
    view.find('.lan-media-watched').css('width', (started ? Math.max(1, percent) : 0) + '%');
  }

  function installPlaybackCheckpoints() {
    var events = Lampa.Player && Lampa.Player.listener;
    if (!events || typeof events.follow !== 'function' || window.__lan_media_checkpoints) return;
    window.__lan_media_checkpoints = true;

    var timeline = null;
    var timer = null;
    var savedTime = 0;
    var savedPercent = 0;

    function save() {
      if (!timeline || timeline.waiting_for_user || timeline.stop_recording) return;
      var time = Number(timeline.time);
      var duration = Number(timeline.duration);
      var percent = Number(timeline.percent);
      if (!isFinite(time) || time <= 0 || !isFinite(duration) || duration <= 0 ||
          !isFinite(percent) || (time === savedTime && percent === savedPercent)) return;
      try {
        timeline.handler(percent, time, duration);
      } catch (e) {
        return;
      }
      savedTime = time;
      savedPercent = percent;
    }

    function stop() {
      save();
      clearInterval(timer);
      timer = null;
      timeline = null;
    }

    events.follow('start', function (event) {
      stop();
      var item = event && (event.data || event);
      if (!item || !item.lanMediaPlayback || !item.timeline || typeof item.timeline.handler !== 'function') return;
      timeline = item.timeline;
      savedTime = Number(timeline.time) || 0;
      savedPercent = Number(timeline.percent) || 0;
      timer = setInterval(save, 10000);
    });
    events.follow('destroy', stop);
    events.follow('close', stop);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden || document.visibilityState === 'hidden') save();
    });
    window.addEventListener('pagehide', save);
  }

  function makePlayerItem(item, sid) {
    var result = {
      title: item.name.replace(/\.[^.]+$/, ''),
      url: streamUrl(currentNas, item.parentPath, item.name, sid),
      lanMediaPlayback: true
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
      tmdb_rating: Number(best.vote_average) || 0,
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

  function kpRating(value) {
    var rating = Number(value);
    return rating > 0 && rating <= 10 ? rating : 0;
  }

  function cachedKpRating(meta) {
    if (!meta) return 0;
    if (meta.kp_checked_at > Date.now() - KP_RATING_TTL && kpRating(meta.kp_lookup_rating)) {
      return kpRating(meta.kp_lookup_rating);
    }
    // rating.js indexes its shared cache by movie ID.
    var cache = storageGet('kp_rating', {});
    var entry = meta.id && cache[meta.id];
    if (entry && entry.timestamp > Date.now() - KP_RATING_TTL && kpRating(entry.kp)) {
      return kpRating(entry.kp);
    }
    return kpRating(meta.kp_rating || meta.kinopoisk_rating);
  }

  function chooseKpFilm(items, meta) {
    var year = Number(String(meta.release_date || '').slice(0, 4));
    var type = meta.media_type === 'tv' ? 'TV_SERIES' : 'FILM';
    var titles = [normalizeTitle(meta.title), normalizeTitle(meta.original_title)].filter(Boolean);
    var matches = items.filter(function (film) {
      return film && (!film.type || film.type === type || (type === 'TV_SERIES' && film.type === 'MINI_SERIES')) &&
        (!year || Number(film.year) === year) &&
        [film.nameRu, film.nameEn, film.nameOriginal].some(function (title) {
          return titles.indexOf(normalizeTitle(title)) !== -1;
        });
    });
    return matches.length === 1 && matches[0].kinopoiskId ? matches[0] : null;
  }

  var kpRequests = {};

  function lookupKpRating(meta, callback) {
    if (!kpApiKey || !meta.id || !meta.title || !Lampa.Reguest ||
        meta.kp_checked_at > Date.now() - KP_RATING_TTL) return;
    var key = meta.media_type + '|' + meta.id;
    if (kpRequests[key]) {
      if (kpRequests[key].indexOf(callback) < 0) kpRequests[key].push(callback);
      return;
    }
    var network = new Lampa.Reguest();
    if (typeof network.silent !== 'function') return;
    kpRequests[key] = [callback];

    function complete(film) {
      var callbacks = kpRequests[key] || [];
      delete kpRequests[key];
      if (film === undefined) return;
      meta.kp_lookup_rating = film ? kpRating(film.ratingKinopoisk) : 0;
      meta.kp_checked_at = Date.now();
      savePosterCache();
      callbacks.forEach(function (notify) { notify(); });
    }

    var params = { keyword: meta.title };
    var year = Number(String(meta.release_date || '').slice(0, 4));
    if (year) params.yearFrom = params.yearTo = year;
    try {
      network.timeout(10000);
      network.silent('https://kinopoiskapiunofficial.tech/api/v2.2/films?' + encodeQuery(params), function (raw) {
        try {
          var result = typeof raw === 'string' ? parseJson(raw) : raw;
          complete(result && Array.isArray(result.items) ? chooseKpFilm(result.items, meta) : undefined);
        } catch (e) {
          complete();
        }
      }, function () { complete(); }, false, { headers: { 'X-API-KEY': kpApiKey } });
    } catch (e) {
      complete();
    }
  }

    function mediaFallbackSvg() {
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 450"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#1a2744"/><stop offset="1" stop-color="#0d1526"/></linearGradient><linearGradient id="play" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#6eb6ff"/><stop offset="1" stop-color="#3d8bff"/></linearGradient></defs><rect width="300" height="450" rx="16" fill="url(#g)"/><circle cx="150" cy="210" r="42" fill="none" stroke="url(#play)" stroke-width="6" opacity=".9"/><path d="M138 188l36 22-36 22z" fill="#6eb6ff"/><text x="150" y="320" fill="#8eb4e0" font-size="15" text-anchor="middle" font-family="system-ui,Arial" opacity=".8">LAN MEDIA</text></svg>';
    return 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg);
  }

  function folderSvg(style) {
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 450"><defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#1e2f4d"/><stop offset="1" stop-color="#0f1728"/></linearGradient><linearGradient id="fold" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#7eb3ff"/><stop offset="1" stop-color="#4d8eff"/></linearGradient></defs><rect width="300" height="450" rx="16" fill="url(#bg)"/><path d="M48 168a16 16 0 0 1 16-16h62l20 22h90a16 16 0 0 1 16 16v88a16 16 0 0 1-16 16H64a16 16 0 0 1-16-16z" fill="url(#fold)" opacity=".95"/><path d="M48 192h204v80a16 16 0 0 1-16 16H64a16 16 0 0 1-16-16z" fill="#5a9bff" opacity=".85"/></svg>';
    if (style === 'explorer') svg = svg.replace('#7eb3ff', '#ffd088').replace('#4d8eff', '#c88239').replace('#5a9bff', '#e7a856');
    if (style === 'dashboard') svg = svg.replace('#7eb3ff', '#b7f6d2').replace('#4d8eff', '#58a982').replace('#5a9bff', '#76c7a0');
    svg = svg.replace('<rect width="300" height="450" rx="16" fill="url(#bg)"/>', '');
    if (style !== 'gallery') svg = svg.replace('0 0 300 450', '0 135 300 180');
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

    applyRating(card, meta);

    var url = posterUrl(meta);
    if (url) {
      var image = card.find('.card__img');
      image.off('load.lanmedia error.lanmedia');
      image.on('load.lanmedia', function () { card.addClass('card--loaded'); });
      image.on('error.lanmedia', function () { image.attr('src', mediaFallbackSvg()); });
      image.attr('src', url);
    }
  }

  function applyRating(card, meta) {
    var kpVote = cachedKpRating(meta);
    var tmdbVote = meta ? kpRating(meta.tmdb_rating || meta.vote_average) : 0;
    var rating = kpVote || tmdbVote;
    card.find('.lan-media-vote').remove();
    if (rating) {
      card.find('.card__view').append(
        $('<div class="card__vote lan-media-vote"></div>').text((kpVote ? 'КП ' : 'TMDB ') + rating.toFixed(1))
      );
    }
    return kpVote;
  }

  function addBrowserStyles() {
    if (document.getElementById('lan-media-poster-styles')) return;
    var css = [
      '.lan-media-screen{position:relative;width:100%;height:100%;overflow:hidden;background:radial-gradient(ellipse at 20% 10%, rgba(40,70,120,.15), transparent 50%), #0a0e16}',
      '.lan-media-head{padding:1.2em 1.6em .85em;font-size:1.12em;font-weight:600;letter-spacing:.01em;color:#e8f0ff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;background:linear-gradient(180deg,rgba(12,20,36,.85),transparent);border-bottom:1px solid rgba(100,160,255,.12)}',
      '.lan-media-head small{display:block;margin-top:.35em;font-size:.68em;font-weight:400;color:rgba(160,190,230,.65);letter-spacing:.02em}',
      '.lan-media-info{display:none;position:absolute;z-index:30;top:5.4em;right:1.8em;width:38%;max-width:42em;max-height:54%;overflow:auto;box-sizing:border-box;padding:1.1em 1.25em;border:1px solid rgba(90,170,255,.55);border-radius:1.15em;background:linear-gradient(160deg,rgba(12,22,40,.92),rgba(8,14,26,.94));box-shadow:0 1em 3em rgba(0,0,0,.65),0 0 1.5em rgba(40,140,255,.18),inset 0 1px 0 rgba(255,255,255,.06);backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);font-size:.84em;line-height:1.4;pointer-events:none;opacity:0;transform:translateY(.5em) scale(.98);transition:opacity .22s cubic-bezier(.2,.8,.2,1),transform .22s cubic-bezier(.2,.8,.2,1)}',
      '.lan-media-info.is-visible{display:block;opacity:1;transform:translateY(0) scale(1)}',
      '.lan-media-info__title{font-weight:700;font-size:1.1em;margin-bottom:.7em;padding-bottom:.6em;border-bottom:1px solid rgba(120,180,255,.2);color:#d0e4ff;letter-spacing:.015em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.lan-media-info__line{display:grid;grid-template-columns:7.4em minmax(0,1fr);gap:.8em;align-items:start;padding:.48em 0;border-bottom:1px solid rgba(255,255,255,.06);opacity:.95;white-space:normal;overflow-wrap:anywhere}',
      '.lan-media-info__label{color:#5eb8ff;font-weight:700;font-size:.95em}',
      '.lan-media-info__value{color:rgba(230,240,255,.95)}',
      '.lan-media-info__line:last-child{border-bottom:0}',
      '.lan-media-info--error .lan-media-info__value{color:#ffb8a8}',
      '.lan-media-grid .card{box-sizing:border-box;border-radius:.75em;overflow:hidden;transition:transform .18s ease,box-shadow .18s ease}',
      '.lan-media-grid .lan-media-file.card--collection{width:12.5%!important;flex:0 0 12.5%;padding-left:.4em;padding-right:.4em}',
      '.lan-media-grid .lan-media-file.card--collection .card__view{padding-bottom:138%!important}',
      '.lan-media-grid .lan-media-folder{width:10.5%!important;flex:0 0 10.5%;padding-left:.35em;padding-right:.35em}',
      '.lan-media-grid .lan-media-folder .card__view{padding-bottom:96%!important}',
      '.lan-media-grid .card__view{border-radius:.75em;overflow:hidden;background:#141c2c;box-shadow:0 .3em 1em rgba(0,0,0,.35)}',
      '.lan-media-grid .lan-media-progress-slot{box-sizing:border-box;height:.58em;padding:.23em .36em .11em}',
      '.lan-media-grid .lan-media-progress{display:none;height:.23em;overflow:hidden;border-radius:1em;background:#2e3b51}',
      '.lan-media-grid .lan-media-progress.is-started{display:block}',
      '.lan-media-grid .lan-media-watched{display:block;width:0;height:100%;background:#94dcff}',
      '.lan-media-grid .card__img{object-fit:cover;transition:transform .3s ease}',
      '.lan-media-grid .card__title{font-size:.88em;line-height:1.25;max-height:2.5em;overflow:hidden;color:#e6eefc;font-weight:500}',
      '.lan-media-grid .card__age{font-size:.76em;opacity:.65;color:#a0b8d8}',
      '.lan-media-grid .card__vote{font-size:.76em;background:rgba(20,40,70,.7);padding:.15em .4em;border-radius:.4em}',
      '.lan-media-grid .lan-media-folder .card__img{object-fit:contain;padding:14%;box-sizing:border-box;background:linear-gradient(150deg,#1e3050,#0e1624)}',
      '.lan-media-grid .lan-media-folder .card__title{font-weight:600;font-size:.84em;color:#c8ddff}',
      '.lan-media-empty{padding:3.5em 1.5em;text-align:center;opacity:.65;font-size:1.08em;color:#9ab0d0;letter-spacing:.02em}',
      '.lan-media-grid .card.focus{z-index:5}',
      '.lan-media-grid .card.focus .card__view{box-shadow:0 0 0 .16em rgba(90,170,255,.95),0 0 1.6em rgba(50,140,255,.5),0 .5em 1.5em rgba(0,0,0,.4);transform:scale(1.035)}',
      '.lan-media-grid .card.focus .card__img{transform:scale(1.04)}',
      '@media screen and (max-width:900px){.lan-media-grid .lan-media-file.card--collection{width:16.66%!important;flex-basis:16.66%}.lan-media-grid .lan-media-folder{width:13%!important;flex-basis:13%}.lan-media-info{right:1em;width:46%;top:5em}}',
      '@media screen and (max-width:600px){.lan-media-info{right:1em;left:1em;top:4.6em;width:auto;max-width:none;max-height:48%;font-size:.76em}}',
      '.lan-media-screen .lan-media-grid{box-sizing:border-box;display:flex;flex-wrap:wrap;align-content:flex-start;padding:.65em 1.1em 2em}',
      '.lan-media-screen .lan-media-grid .lan-media-card{margin:0 0 .8em;padding:0 .5em}',
      '.lan-media-screen .lan-media-head{background:none;padding:.9em 1.6em}',
      '.lan-media-brand{display:inline-block;margin-right:.75em;font-weight:800}',
      '.lan-media-path{color:#bdcce0}',
      '.lan-media-content{position:relative}',
      '.lan-media-drives{display:flex;flex-wrap:wrap;flex:0 0 100%;margin:0 .5em .65em}',
      '.lan-media-drive{margin:0 .45em .35em 0;padding:.45em .75em;border-radius:.5em;background:#223145;color:#e9f3ff}',
      '.lan-media-drive.is-current{font-weight:700}',
      '.lan-media-drive.focus{outline:.14em solid #7ebcff}',
      '.lan-media-preview{display:none}',
      '.lan-media-gallery .lan-media-grid .lan-media-card{width:20%!important;flex:0 0 20%}',
      '.lan-media-gallery .lan-media-grid .lan-media-card .card__view{padding-bottom:138%!important}',
      '.lan-media-gallery .lan-media-card.focus,.lan-media-dashboard .lan-media-card.focus,.lan-media-gallery .lan-media-card.focus .card__view,.lan-media-dashboard .lan-media-card.focus .card__view,.lan-media-gallery .lan-media-card.focus .card__img,.lan-media-dashboard .lan-media-card.focus .card__img{transform:none!important;box-shadow:none!important}',
      '.lan-media-gallery .lan-media-card .card__view::after,.lan-media-dashboard .lan-media-card .card__view::after{content:none!important}',
      '.lan-media-gallery .lan-media-card.focus .card__view::after,.lan-media-dashboard .lan-media-card.focus .card__view::after{content:""!important;position:absolute;top:0;right:0;bottom:0;left:0;z-index:6;border:0;border-radius:inherit;box-shadow:inset 0 0 0 .17em #69b8ff;pointer-events:none}',
      '.lan-media-dashboard .lan-media-card.focus .card__view::after{box-shadow:inset 0 0 0 .17em #7ff0bb}',
      '.lan-media-explorer{background:#201b18}',
      '.lan-media-explorer .lan-media-drive{background:#3c2d23;color:#fff3e1}',
      '.lan-media-explorer .lan-media-drive.focus{outline-color:#ffc165}',
      '.lan-media-explorer .lan-media-grid{padding-right:33%}',
      '.lan-media-explorer .lan-media-grid .lan-media-card{width:100%!important;flex:0 0 100%;display:flex;align-items:center;min-height:3.6em;margin-bottom:.38em;padding:.35em .6em;background:#302923}',
      '.lan-media-explorer .lan-media-grid .lan-media-card .card__view{width:5.4em;height:3em;padding-bottom:0!important;flex:0 0 5.4em;margin-right:.7em}',
      '.lan-media-explorer .lan-media-grid .lan-media-card .card__title{flex:1;font-size:1em;color:#f8eee2}',
      '.lan-media-explorer .lan-media-grid .lan-media-card .card__age{position:static;margin-left:.6em;color:#dac0a1}',
      '.lan-media-explorer .lan-media-grid .lan-media-card.focus{background:#60401e;box-shadow:inset 0 0 0 .14em #ffc165}',
      '.lan-media-explorer .lan-media-grid .lan-media-card.focus .card__view,.lan-media-dashboard .lan-media-grid .lan-media-card.focus .card__view{transform:none;box-shadow:none}',
      '.lan-media-explorer .lan-media-preview.is-visible{display:block;position:absolute;z-index:2;top:.65em;right:1.25em;width:29%;max-height:92%;overflow:hidden;pointer-events:none;padding:.75em;box-sizing:border-box;background:#302923;border:1px solid #674a32;border-radius:.85em}',
      '.lan-media-preview img{display:block;max-height:46vh;max-width:100%;width:auto;margin:0 auto;object-fit:contain;border-radius:.45em}',
      '.lan-media-preview strong{display:block;margin-top:.65em;color:#fff2e2;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}',
      '.lan-media-dashboard{background:#141e1a}',
      '.lan-media-dashboard .lan-media-drive{background:#263a31;color:#e2f8eb}',
      '.lan-media-dashboard .lan-media-drive.focus{outline-color:#7ff0bb}',
      '.lan-media-dashboard .lan-media-grid .lan-media-card{width:33.333%!important;flex:0 0 33.333%}',
      '.lan-media-dashboard .lan-media-grid .lan-media-card .card__view{padding-bottom:56%!important;background:#263a31}',
      '.lan-media-dashboard .lan-media-grid .lan-media-folder .card__view{padding-bottom:29%!important}',
      '.lan-media-gallery .lan-media-grid .lan-media-folder .card__img{background:#172c49;padding:5%}',
      '.lan-media-explorer .lan-media-grid .lan-media-folder .card__view,.lan-media-explorer .lan-media-grid .lan-media-folder .card__img{background:#453322!important}',
      '.lan-media-dashboard .lan-media-grid .lan-media-folder .card__view,.lan-media-dashboard .lan-media-grid .lan-media-folder .card__img{background:#264538!important}',
      '.lan-media-dashboard .lan-media-grid .lan-media-folder .card__img,.lan-media-explorer .lan-media-grid .lan-media-folder .card__img{padding:.4em;object-fit:contain}',
      '.lan-media-dashboard .lan-media-group{display:block;flex:0 0 100%;margin:.85em .5em .55em;font-weight:700;color:#b6efd2}',
      '.lan-media-gallery .lan-media-group,.lan-media-explorer .lan-media-group{display:none}',
      '.lan-media-screen .lan-media-info--top,.lan-media-screen .lan-media-info--bottom{left:1.3em;right:1.3em;width:auto;max-width:none;max-height:35%;padding:.65em .9em;background:rgba(12,20,30,.96)}',
      '.lan-media-screen .lan-media-info--top{top:3.5em;bottom:auto}',
      '.lan-media-screen .lan-media-info--bottom{top:auto;bottom:.65em}',
      '.lan-media-screen .lan-media-info--cloud{right:auto;bottom:auto;transform:none;transition:none}',
      '@media screen and (min-width:821px){.lan-media-explorer .lan-media-info--top,.lan-media-explorer .lan-media-info--bottom{right:33%}}',
      '.lan-media-info--top .lan-media-info__rows,.lan-media-info--bottom .lan-media-info__rows{display:flex;flex-wrap:wrap}',
      '.lan-media-info--top .lan-media-info__line,.lan-media-info--bottom .lan-media-info__line{display:block;box-sizing:border-box;width:50%;padding:.3em .75em .3em 0}',
      '.lan-media-info--top .lan-media-info__label,.lan-media-info--bottom .lan-media-info__label{margin-right:.6em}',
      '@media screen and (max-width:820px){.lan-media-gallery .lan-media-grid .lan-media-card{width:25%!important;flex-basis:25%}.lan-media-explorer .lan-media-grid{padding-right:1.1em}.lan-media-explorer .lan-media-preview.is-visible{display:none}}',
      '@media screen and (max-width:540px){.lan-media-gallery .lan-media-grid .lan-media-card,.lan-media-dashboard .lan-media-grid .lan-media-card{width:50%!important;flex-basis:50%}.lan-media-info--top .lan-media-info__line,.lan-media-info--bottom .lan-media-info__line{width:100%}}'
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
    var content = $('<div class="lan-media-content"></div>');
    var head = $('<div class="lan-media-head"></div>');
    var metaPanel = $('<div class="lan-media-info"></div>');
    var preview = $('<aside class="lan-media-preview" aria-hidden="true"><img alt=""><strong></strong></aside>');
    var mediaTimer = null;
    var mediaRequestId = 0;
    var loadRequestId = 0;
    var removingFile = false;
    var scroll = new Lampa.Scroll({ mask: true, over: true });
    var body = $('<div class="category-full lan-media-grid"></div>');
    var last = false;
    var videoPlaylist = [];
    var visibleFileCards = [];
    var drives = [];
    var libraryStyle;

    currentNas = nas;

    function updateAppearance() {
      LIBRARY_STYLES.forEach(function (choice) { html.removeClass('lan-media-' + choice.value); });
      MEDIA_INFO_POSITIONS.forEach(function (choice) { metaPanel.removeClass('lan-media-info--' + choice.value); });
      libraryStyle = savedChoice(LIBRARY_STYLE_KEY, LIBRARY_STYLES).value;
      html.addClass('lan-media-' + libraryStyle);
      body.find('.lan-media-folder .card__img').attr('src', folderSvg(libraryStyle));
      metaPanel.css({ left: '', top: '', width: '', maxHeight: '', visibility: '' });
      var position = savedChoice(MEDIA_INFO_POSITION_KEY, MEDIA_INFO_POSITIONS).value;
      metaPanel.addClass('lan-media-info--' + position);
      clearMediaInfo();
    }

    function refreshProgress() {
      visibleFileCards.forEach(function (file) { updateWatchedProgress(file.view, file.entry); });
    }

    function updatePreview(card) {
      preview.toggleClass('is-visible', !!card);
      if (!card) return;
      preview.find('img').attr('src', card.find('.card__img').attr('src') || mediaFallbackSvg());
      preview.find('strong').text(card.find('.card__title').text());
    }

    function clearMediaInfo() {
      if (mediaTimer) clearTimeout(mediaTimer);
      mediaTimer = null;
      mediaRequestId++;
      metaPanel.empty().removeClass('is-visible');
    }

    function positionCloud() {
      if (!last || !metaPanel.hasClass('lan-media-info--cloud')) return;
      var screen = html[0].getBoundingClientRect();
      var card = last.getBoundingClientRect();
      var width = html[0].clientWidth;
      var height = html[0].clientHeight;
      if (!width || !height || !screen.width || !screen.height) return;

      var sx = width / screen.width;
      var sy = height / screen.height;
      var gap = 12;
      var headBottom = (topPanel[0].getBoundingClientRect().bottom - screen.top) * sy;
      var top = Math.max(gap, headBottom + gap);
      var bottom = height - gap;
      if (libraryStyle === 'explorer' && preview[0].offsetWidth) {
        width = Math.min(width, (preview[0].getBoundingClientRect().left - screen.left) * sx);
      }
      var leftEdge = Math.max(gap, (card.left - screen.left) * sx - gap);
      var rightEdge = Math.min(width - gap, (card.right - screen.left) * sx + gap);
      var above = Math.min(bottom, (card.top - screen.top) * sy - gap);
      var below = Math.max(top, (card.bottom - screen.top) * sy + gap);
      var desiredWidth = Math.min(width - 2 * gap, metaPanel[0].offsetWidth);
      var leftSpace = leftEdge - gap;
      var rightSpace = width - gap - rightEdge;
      var useRight = rightSpace >= leftSpace;
      var sideSpace = useRight ? rightSpace : leftSpace;
      var maxHeight = bottom - top;
      var x;
      var y;
      if (sideSpace >= Math.min(240, desiredWidth)) {
        desiredWidth = Math.min(desiredWidth, sideSpace);
        x = useRight ? rightEdge : leftEdge - desiredWidth;
        y = Math.max(top, (card.top - screen.top) * sy);
      } else {
        var belowSpace = bottom - below;
        var aboveSpace = above - top;
        var useBelow = belowSpace >= aboveSpace;
        maxHeight = Math.max(0, useBelow ? belowSpace : aboveSpace);
        x = Math.max(gap, Math.min((card.left - screen.left) * sx, width - gap - desiredWidth));
        y = useBelow ? below : top;
        if (maxHeight < 36 && sideSpace >= Math.min(120, desiredWidth)) {
          desiredWidth = Math.min(desiredWidth, sideSpace);
          x = useRight ? rightEdge : leftEdge - desiredWidth;
          y = top;
          maxHeight = bottom - top;
        }
      }
      metaPanel.css({ width: desiredWidth, maxHeight: maxHeight, left: x, top: y,
        visibility: maxHeight >= 36 ? 'visible' : 'hidden' });
      if (y + metaPanel[0].offsetHeight > bottom) {
        metaPanel.css('top', Math.max(top, bottom - metaPanel[0].offsetHeight));
      }
    }

    function showMediaInfo(title, lines, isError) {
      metaPanel.empty();
      metaPanel.append($('<div class="lan-media-info__title"></div>').text('ⓘ  МЕДИАИНФО  ·  ' + title));
      var rows = $('<div class="lan-media-info__rows"></div>');
      (lines || []).forEach(function (line) {
        var text = String(line || '');
        var split = text.indexOf(':');
        var row = $('<div class="lan-media-info__line"></div>');
        if (split > 0) {
          row.append($('<span class="lan-media-info__label"></span>').text(text.slice(0, split)));
          row.append($('<span class="lan-media-info__value"></span>').text(text.slice(split + 1).trim()));
        } else {
          row.append($('<span class="lan-media-info__value"></span>').text(text));
        }
        rows.append(row);
      });
      metaPanel.append(rows);
      if (isError) metaPanel.addClass('lan-media-info--error');
      else metaPanel.removeClass('lan-media-info--error');
      metaPanel.css({ left: '', top: '', width: '', maxHeight: '', visibility: '' });
      metaPanel.addClass('is-visible');
      positionCloud();
    }

    function scheduleMediaInfo(entry, onDwell) {
      clearMediaInfo();
      var ticket = mediaRequestId;
      mediaTimer = setTimeout(function () {
        mediaTimer = null;
        onDwell();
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
      head.append($('<span class="lan-media-brand"></span>').text('LAN Media'));
      head.append($('<span class="lan-media-path"></span>').text(names.join('  ›  ')));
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
        updatePreview(card);
        scroll.update(card, true);
      });

      card.on('hover:enter', function () {
        if (action) action();
      });

      body.append(card);
      return card;
    }

    function drawDriveShortcuts() {
      if (stack.length < 2 || !drives.length) return;
      var shortcuts = $('<div class="lan-media-drives"></div>');
      drives.forEach(function (drive) {
        var shortcut = $('<div class="selector lan-media-drive"></div>').text(drive.name);
        shortcut.toggleClass('is-current', drive.path === stack[1].path);
        shortcut.on('hover:focus', function () {
          clearMediaInfo();
          updatePreview(null);
          last = shortcut[0];
          scroll.update(shortcut, true);
        });
        shortcut.on('hover:enter', function () {
          if (stack.length === 2 && stack[1].path === drive.path) return;
          stack.splice(1, stack.length - 1, { path: drive.path, title: drive.name });
          self.load();
        });
        shortcuts.append(shortcut);
      });
      body.append(shortcuts);
    }

    function confirmDelete(entry, path) {
      if (removingFile) return;
      removingFile = true;
      clearMediaInfo();
      var loadId = loadRequestId;
      var confirmed = false;
      function isCurrent() { return loadId === loadRequestId; }

      function close() {
        if (!isCurrent()) return;
        removingFile = false;
        Lampa.Controller.toggle('content');
      }

      var title = entry.name.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      Lampa.Select.show({
        title: 'Удалить с QNAP «' + title + '»?',
        items: [
          { title: 'Отмена', selected: true },
          { title: 'Удалить файл', subtitle: 'Если корзина выключена, файл не восстановить.', remove: true }
        ],
        onBack: close,
        onSelect: function (item) {
          if (!isCurrent() || confirmed) return;
          if (!item || !item.remove) {
            close();
            return;
          }
          confirmed = true;
          deleteVideo(nas, path, entry, isCurrent, function (error) {
            if (!isCurrent()) return;
            if (error) {
              note(error.message);
              close();
              return;
            }
            removingFile = false;
            note('Видео удалено с QNAP');
            self.load();
          });
        }
      });
    }

    function draw(entries, path) {
      clearMediaInfo();
      body.empty();
      scroll.reset();
      last = false;
      updatePreview(null);

      var hidden = hiddenFolders();
      var folders = entries.filter(function (entry) {
        return entry.dir && hidden.indexOf(entry.path) === -1;
      });
      var files = entries.filter(function (entry) { return !entry.dir; });
      if (path === SHARE_PATH) {
        drives = folders.filter(function (entry) { return /^\[?HDD\s+\d+\]?$/i.test(entry.name); });
      }
      videoPlaylist = files.map(function (entry) {
        return { name: entry.name, parentPath: path };
      });

      drawDriveShortcuts();
      if (stack.length > 1) {
        makeCard('Вверх', folderSvg(libraryStyle), 'folder', function () {
          self.back();
        }).addClass('lan-media-up');
      }

      if (folders.length) {
        body.append($('<div class="lan-media-group"></div>').text(path === SHARE_PATH ? 'Папки и диски' : 'Папки'));
      }
      folders.forEach(function (entry) {
        var folderCard = makeCard(entry.name, folderSvg(libraryStyle), 'folder', function () {
          stack.push({ path: entry.path, title: entry.name });
          self.load();
        });
        folderCard.on('hover:long', function () {
          hideFolder(entry.path, entry.name, function () { self.load(); });
        });
      });

      var fileCards = [];
      visibleFileCards = [];
      if (files.length) body.append($('<div class="lan-media-group"></div>').text('Видео'));
      files.forEach(function (entry) {
        var title = entry.name.replace(/\.[^.]+$/, '');
        var card = makeCard(title, mediaFallbackSvg(), 'file', function () {
          if (!removingFile) playFile({ name: entry.name, parentPath: path }, videoPlaylist);
        });
        card.on('hover:long', function () { confirmDelete(entry, path); });
        var fileEntry = { name: entry.name, parentPath: path };
        var progress = $('<div class="lan-media-progress" role="progressbar" aria-label="Просмотрено" aria-valuemin="0" aria-valuemax="100"><span class="lan-media-watched"></span></div>');
        card.find('.card__view').after($('<div class="lan-media-progress-slot"></div>').append(progress));
        visibleFileCards.push({ view: progress, entry: fileEntry });
        updateWatchedProgress(progress, fileEntry);
        var task = { card: card, entry: fileEntry, meta: null };
        task.updateRating = function () {
          if (task.meta) applyRating(card, task.meta);
        };
        task.lookupRating = function () {
          if (task.meta && !applyRating(card, task.meta)) lookupKpRating(task.meta, task.updateRating);
        };
        card.on('hover:focus', function () {
          updateWatchedProgress(progress, fileEntry);
          task.updateRating();
          scheduleMediaInfo(fileEntry, task.lookupRating);
        });
        fileCards.push(task);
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
      function loadPoster(task) {
        var synchronous = true;
        findPoster(task.entry, function (meta) {
          task.meta = meta;
          applyPoster(task.card, meta, task.entry.name.replace(/\.[^.]+$/, ''));
          if (last === task.card[0]) {
            updatePreview(task.card);
            if (!mediaTimer) task.lookupRating();
          }
          active--;
          if (!synchronous) nextPoster();
        });
        synchronous = false;
      }
      function nextPoster() {
        while (active < 3 && queue.length) {
          active++;
          loadPoster(queue.shift());
        }
      }
      nextPoster();
    }

    this.load = function () {
      var loadId = ++loadRequestId;
      removingFile = false;
      visibleFileCards = [];
      var current = stack[stack.length - 1];
      clearMediaInfo();
      updateHead();
      body.empty();
      scroll.reset();
      last = false;
      updatePreview(null);

      if (self.activity) self.activity.loader(true);
      listFolder(nas, current.path, function (error, entries) {
        if (loadId !== loadRequestId) return;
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
      updateAppearance();
      topPanel.append(head);
      html.append(topPanel);
      content.append(scroll.render());
      content.append(preview);
      html.append(content);
      html.append(metaPanel);
      scroll.append(body);
      scroll.minus(topPanel);
      updateHead();
      this.load();
      return this.render();
    };

    this.start = function () {
      updateAppearance();
      Lampa.Controller.add('content', {
        toggle: function () {
          refreshProgress();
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
      loadRequestId++;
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
    var mode = savedChoice(CONNECTION_MODE_KEY, CONNECTION_MODES).value;
    var routes = nas.routes.filter(function (route) {
      return mode === 'auto' || route.mode === mode;
    });

    function tryRoute(index, lastError) {
      var route = routes[index];
      if (!route || !route.host) {
        note('QNAP TS-462: ' + (lastError ? lastError.message : 'нет доступного адреса'));
        return;
      }
      if (route.requiresHttps && !/^https:\/\//i.test(route.host)) {
        note('Внешний доступ к QNAP требует HTTPS');
        return;
      }
      var target = {
        title: nas.title || 'QNAP TS-462',
        host: route.host,
        routeLabel: route.label || route.host
      };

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

          if (index + 1 < routes.length) {
            tryRoute(index + 1, error);
            return;
          }

          note(route.requiresHttps
            ? 'QNAP HTTPS: ' + qnapConnectionError(error)
            : 'QNAP TS-462: ' + error.message, 8000);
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

  function editMediaInfoDelay(showMenu) {
    var values = [1, 2, 3, 4, 5, 7, 10];
    Lampa.Select.show({
      title: 'Задержка появления MediaInfo',
      items: values.map(function (seconds) {
        return {
          title: seconds + (seconds === 1 ? ' секунда' : seconds < 5 ? ' секунды' : ' секунд'),
          selected: seconds === mediaInfoDelay,
          delay: seconds
        };
      }),
      onSelect: function (item) {
        if (item && values.indexOf(item.delay) >= 0) {
          mediaInfoDelay = item.delay;
          storageSet(MEDIA_INFO_DELAY_KEY, mediaInfoDelay);
          note('MediaInfo будет появляться через ' + mediaInfoDelay + ' сек.');
        }
        if (showMenu) showMenu();
      },
      onBack: function () {
        if (showMenu) showMenu();
      }
    });
  }

  function editMediaInfoKey(showMenu) {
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

  function checkMediaInfo(showMenu) {
    if (!mediaInfoApiKey) {
      note('Сначала укажи ключ MediaInfo API');
      if (showMenu) showMenu();
      return;
    }
    mediaInfoGet('/health', { key: mediaInfoApiKey }, function (error, raw) {
      if (error) {
        note('MediaInfo: ' + error.message);
      } else {
        try {
          var result = parseJson(raw);
          note(result.ok ? 'MediaInfo работает: ' + result.ffprobe : 'MediaInfo вернул неожиданный ответ');
        } catch (e) {
          note('MediaInfo: некорректный ответ сервера');
        }
      }
      if (showMenu) showMenu();
    });
  }

  function editKpApiKey(showMenu) {
    Lampa.Input.edit({
      title: 'Ключ API Кинопоиска',
      value: kpApiKey,
      free: true,
      nosave: true,
      nomic: true,
      password: true
    }, function (value) {
      kpApiKey = String(value || '').trim();
      storageSet(KP_API_KEY_STORAGE, kpApiKey);
      showMenu();
    });
  }

  function additionalSettings() {
    function show() {
      Lampa.Select.show({
        title: 'Дополнительные параметры',
        items: [
          {
            title: 'Сохранять пароль',
            checkbox: true,
            checked: rememberPassword,
            onCheck: function (item) {
              rememberPassword = !!item.checked;
              storageSet(REMEMBER_KEY, rememberPassword);
              if (rememberPassword) {
                var saved = persistPassword();
                note(qnapPassword
                  ? (saved ? 'Сохранение пароля включено' : 'Не удалось подтвердить сохранение пароля')
                  : 'Сохранение включено: пароль запишется после следующего входа');
              } else {
                storageSet(PASSWORD_KEY, '');
                note('Сохранение пароля выключено');
              }
            }
          },
          { title: 'Подключение к QNAP', subtitle: savedChoice(CONNECTION_MODE_KEY, CONNECTION_MODES).title, action: 'connection_mode' },
          { title: 'Вид медиатеки', subtitle: savedChoice(LIBRARY_STYLE_KEY, LIBRARY_STYLES).title, action: 'library_style' },
          { title: 'Положение MediaInfo', subtitle: savedChoice(MEDIA_INFO_POSITION_KEY, MEDIA_INFO_POSITIONS).title, action: 'mediainfo_position' },
          { title: 'Ключ API Кинопоиска', subtitle: kpApiKey ? 'Ключ сохранён' : 'Используется кэш rating.js', action: 'kp_api_key' },
          { title: 'Задержка MediaInfo', subtitle: mediaInfoDelay + ' сек.', action: 'mediainfo_delay' },
          { title: 'Ключ MediaInfo API', subtitle: mediaInfoApiKey ? 'Ключ сохранён' : 'Не задан', action: 'mediainfo_key' },
          { title: 'Проверить MediaInfo', action: 'mediainfo_test' },
          { title: 'Управление скрытыми папками', action: 'hidden' }
        ],
        onSelect: function (item) {
          if (item.action === 'remember') {
            rememberPassword = !rememberPassword;
            storageSet(REMEMBER_KEY, rememberPassword);
            if (rememberPassword) {
              if (qnapPassword) storageSet(PASSWORD_KEY, qnapPassword);
            } else {
              storageSet(PASSWORD_KEY, '');
            }
            show();
          } else if (item.action === 'connection_mode') {
            selectChoice('Подключение к QNAP', CONNECTION_MODE_KEY, CONNECTION_MODES, show);
          } else if (item.action === 'library_style') {
            selectChoice('Вид медиатеки', LIBRARY_STYLE_KEY, LIBRARY_STYLES, show);
          } else if (item.action === 'mediainfo_position') {
            selectChoice('Положение MediaInfo', MEDIA_INFO_POSITION_KEY, MEDIA_INFO_POSITIONS, show);
          } else if (item.action === 'kp_api_key') {
            editKpApiKey(show);
          } else if (item.action === 'mediainfo_delay') {
            editMediaInfoDelay(show);
          } else if (item.action === 'mediainfo_key') {
            editMediaInfoKey(show);
          } else if (item.action === 'mediainfo_test') {
            checkMediaInfo(show);
          } else if (item.action === 'hidden') {
            restoreHiddenFolders();
          }
        },
        onBack: function () { Lampa.Controller.toggle('menu'); }
      });
    }
    show();
  }

  function mainMenu() {
    refreshSavedSettings();
    Lampa.Select.show({
      title: 'QNAP TS-462',
      items: [
        {
          title: 'Открыть медиатеку',
          action: function () { connect(NAS); }
        },
        {
          title: 'Дополнительные параметры',
          action: additionalSettings
        }
      ],
      onSelect: function (item) { if (item && item.action) item.action(); },
      onBack: function () { Lampa.Controller.toggle('menu'); }
    });
  }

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
    installPlaybackCheckpoints();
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
