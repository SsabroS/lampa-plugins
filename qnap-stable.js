(function () {
  'use strict';

  if (!window.Lampa || window.__qnap_syno_test_loaded) return;
  window.__qnap_syno_test_loaded = true;

  var VERSION = '0.25.38';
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
  var sessions = {};
  var qnapPassword = '';
  var rememberPassword = false;
  var PASSWORD_KEY = 'qnap_syno_test_qnap_password';
  var REMEMBER_KEY = 'qnap_syno_test_remember_password';
  var HIDDEN_FOLDERS_KEY = 'qnap_syno_test_hidden_folders';
  var MEDIA_INFO_HOST = 'http://192.168.1.62:8787';
  var MEDIA_INFO_KEY_STORAGE = 'qnap_syno_test_ffprobe_api_key';
  var MEDIA_INFO_DELAY_KEY = 'qnap_syno_test_ffprobe_delay_seconds';
  var CONNECTION_MODE_KEY = 'qnap_syno_test_connection_mode';
  var CONNECTION_MODES = [
    { value: 'auto', title: 'Автоматически' },
    { value: 'lan', title: 'LAN' },
    { value: 'https', title: 'HTTPS' }
  ];
  var KP_API_KEY_STORAGE = 'qnap_syno_test_kp_api_key';
  var KP_RATING_TTL = 24 * 60 * 60 * 1000;
  var mediaInfoApiKey = '';
  var mediaInfoDelay = 2;
  var DEFAULT_KP_API_KEY = "f031e591-0227-4d3d-9e73-3381bdf31cc5";
  var kpApiKey = '';

  function storageGet(key, fallback) {
    try {
      var defaultsFromMain = [HIDDEN_FOLDERS_KEY, MEDIA_INFO_KEY_STORAGE, MEDIA_INFO_DELAY_KEY, CONNECTION_MODE_KEY, KP_API_KEY_STORAGE];
      var value = Lampa.Storage.get(key, null);
      if (value == null && defaultsFromMain.indexOf(key) >= 0) value = Lampa.Storage.get(key.replace(/^qnap_syno_test_/, 'lan_media_'), fallback);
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
    kpApiKey = String(storageGet(KP_API_KEY_STORAGE, '') || DEFAULT_KP_API_KEY);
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

  // File Station deletion requires POST (GET returns QTS status 25).
  function httpPost(nas, path, params, callback) {
    var url = nas.host + path;
    var body = encodeQuery(params);
    var done = false;
    function finish(error, raw) {
      if (done) return;
      done = true;
      callback(error, raw);
    }
    if (Lampa.Reguest) {
      try {
        var client = new Lampa.Reguest();
        if (typeof client.native === 'function') {
          client.timeout(20000);
          client.native(url, function(raw){finish(null,raw);}, function(err,code){finish(new Error(errorText(err,code)));}, body, {type:'POST',dataType:'text',contentType:'application/x-www-form-urlencoded; charset=UTF-8',timeout:20000});
          return;
        }
      } catch(e) {
        // Do not automatically replay a destructive request after an uncertain dispatch.
        finish(new Error('Не удалось отправить запрос удаления QNAP.'));
        return;
      }
    }
    if (window.$ && $.ajax) {
      $.ajax({url:url,type:'POST',data:body,contentType:'application/x-www-form-urlencoded; charset=UTF-8',dataType:'text',timeout:20000})
        .done(function(raw){finish(null,raw);})
        .fail(function(xhr,status,err){finish(new Error(errorText(xhr,status)||err||'HTTP request failed'));});
      return;
    }
    finish(new Error('Нет доступного HTTP-клиента для удаления.'));
  }

  function mediaInfoGet(path, params, callback, timeoutMs, isolated) {
    var url = MEDIA_INFO_HOST + path + (params && Object.keys(params).length ? '?' + encodeQuery(params) : '');
    var timeout = timeoutMs || 35000;
    var client = isolated && Lampa.Reguest ? new Lampa.Reguest() : request;
    if (client && typeof client.native === 'function') {
      try {
        client.timeout(timeout);
        client.native(url, function (raw) {
          callback(null, raw);
        }, function (err, code) {
          callback(new Error(errorText(err, code)));
        }, null, { dataType: 'text', timeout: timeout });
        return;
      } catch (e) {
        console.warn('[LAN Media] MediaInfo native request failed, fallback to ajax');
      }
    }
    if (window.$ && $.ajax) {
      $.ajax({
        url: url,
        type: 'GET',
        timeout: timeout,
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
    if (!nas || !nas.host) return callback(new Error('Адрес QNAP не выбран. Открой QNAP заново из меню.'));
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
          if (isDir && name.toLowerCase() === '@eadir') return;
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

  function restoreHiddenFolders(back) {
    var list = hiddenFolders();
    if (!list.length) {
      note('Скрытых папок нет');
      if (back) back();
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
        if (back) back(); else Lampa.Controller.toggle('content');
      },
      onBack: function () { if (back) back(); else Lampa.Controller.toggle('content'); }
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

  function playbackStorageKey(hash, profile) {
    return 'qnap_playback_' + (profile || 0) + '_' + hash;
  }

  var activePlayback = null;
  try { window.localStorage.removeItem('qnap_progress_diagnostic_v1'); Lampa.Storage.set('qnap_progress_diagnostic_v1', []); } catch (e) {}
  function readPlayback(key) {
    var saved = storageGet(key, null);
    try { var local = JSON.parse(window.localStorage.getItem(key) || 'null'); if (local && (!saved || local.updated > saved.updated)) saved = local; } catch (e) {}
    return saved;
  }
  function rememberPlayback(key, percent, time, duration) {
    time = Number(time);
    duration = Number(duration);
    if (!isFinite(time) || time < 0 || !isFinite(duration) || duration < 0) return;
    if (duration <= 0 || time <= 0) return;
    var data = { time: time, duration: duration, percent: viewedPercent({ percent: percent, time: time, duration: duration }) || 0, updated: Date.now() };
    var previous = readPlayback(key);
    if (previous && previous.time === data.time && previous.duration === data.duration && previous.percent === data.percent) return;
    try { window.localStorage.setItem(key, JSON.stringify(data)); } catch (e) {}
    try { Lampa.Storage.set(key, data, true); } catch (e) {}
  }

  function checkpointPlayback() {
    var active = activePlayback;
    if (!active || active.hash == null || active.waiting_for_user || active.stop_recording) return;
    try {
      var current = Lampa.Timeline.view(active.hash);
      if (current && (current.profile || 0) === (active.profile || 0) && Number(current.time) > 0) {
        rememberPlayback(playbackStorageKey(active.hash, active.profile), current.percent, current.time, current.duration);
      }
    } catch (e) {}
  }

  // Companion API: canonical File Station path, seconds, Unix milliseconds.
  // Keep direct QNAP playback unchanged; APK resolves source_path/source_file from the URL.
  var companionHistory = Object.create(null);
  var companionCacheKey = 'qnap_companion_history_v1';
  var companionCacheDirty = false;
  var companionCacheTimer = null;
  var recentPlaybackPath = '';
  try {
    var cachedHistory = JSON.parse(window.localStorage.getItem(companionCacheKey) || '{}');
    Object.keys(cachedHistory).forEach(function(path) {
      var row = cachedHistory[path];
      if (row && isFinite(Number(row.updated)) && Number(row.updated) > 0 &&
          isFinite(Number(row.time)) && Number(row.time) >= 0 &&
          isFinite(Number(row.duration)) && Number(row.duration) >= Number(row.time)) {
        companionHistory[path] = {time:Number(row.time),duration:Number(row.duration),
          percent:Number(row.duration) ? Number(row.time) / Number(row.duration) * 100 : 0,
          updated:Number(row.updated)};
      }
    });
  } catch(e) {}
  function flushCompanionCache() {
    clearTimeout(companionCacheTimer);
    companionCacheTimer = null;
    if (!companionCacheDirty) return;
    try {
      var saved = {};
      Object.keys(companionHistory).sort(function(a,b) {
        return companionHistory[b].updated - companionHistory[a].updated;
      }).slice(0,1500).forEach(function(path) { saved[path] = companionHistory[path]; });
      window.localStorage.setItem(companionCacheKey, JSON.stringify(saved));
      companionCacheDirty = false;
    } catch(e) {}
  }
  function cacheCompanionRow(row) {
    if (!row || typeof row.path !== 'string') return false;
    var time=Number(row.time), duration=Number(row.duration), updated=Number(row.updated);
    if (!isFinite(time) || time < 0 || !isFinite(duration) || duration < time ||
        !isFinite(updated) || updated <= 0) return false;
    var previous=companionHistory[row.path];
    if (previous && updated <= previous.updated) return false;
    companionHistory[row.path] = {time:time,duration:duration,
      percent:duration ? time/duration*100 : 0,updated:updated};
    companionCacheDirty = true;
    if (!companionCacheTimer) companionCacheTimer = setTimeout(flushCompanionCache,100);
    return true;
  }
  window.addEventListener('pagehide', flushCompanionCache);
  // A small isolated query avoids waiting for the whole folder or MediaInfo.
  var quickHistoryBusy = false;
  function refreshRecentProgress(path, callback) {
    if (!path || !mediaInfoApiKey || quickHistoryBusy) return;
    quickHistoryBusy = true;
    var done = false;
    var timeout = setTimeout(function(){ finish(null,null); },2200);
    function finish(error, raw) {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      quickHistoryBusy = false;
      if (!error && raw) try {
        var data = parseJson(raw);
        if (data && data.ok && Array.isArray(data.rows)) data.rows.forEach(function(row) {
          if (row && row.path === path) cacheCompanionRow(row);
        });
      } catch(e) {}
      callback();
    }
    mediaInfoGet('/progress/history',{key:mediaInfoApiKey,paths:JSON.stringify([path])},finish,2000,true);
  }
  var companionBusy = false;
  var companionLast = 0;
  var companionScope = '';
  function companionPath(entry) {
    return entry.parentPath.replace(/\/$/, '') + '/' + entry.name;
  }
  function refreshCompanionHistory(entries, callback, force) {
    var paths = entries.map(companionPath);
    var scope = JSON.stringify(paths);
    if (!paths.length || !mediaInfoApiKey || companionBusy ||
        (!force && scope === companionScope && Date.now() - companionLast < 6000)) return;
    companionBusy = true;
    companionScope = scope;
    companionLast = Date.now();
    var index = 0;
    function batch() {
      if (index >= paths.length) { companionBusy = false; callback(); return; }
      var group = paths.slice(index, index + 20);
      index += group.length;
      mediaInfoGet('/progress/history', { key: mediaInfoApiKey, paths: JSON.stringify(group) }, function (error, raw) {
        if (error) { companionBusy = false; callback(); return; }
        try {
          var data = parseJson(raw);
          if (!data || data.ok !== true || !Array.isArray(data.rows)) throw new Error('Invalid progress response');
          data.rows.forEach(function (row) {
            if (!row || group.indexOf(row.path) < 0) return;
            var time = Number(row.time), duration = Number(row.duration), updated = Number(row.updated);
            if (!isFinite(time) || time < 0 || !isFinite(duration) || duration < 0 ||
                !isFinite(updated) || updated <= 0 || time > duration) return;
            cacheCompanionRow(row);
          });
        } catch (e) { companionBusy = false; callback(); return; }
        callback();
        batch();
      });
    }
    batch();
  }

  // Import the authoritative NAS checkpoint into Lampa's own timeline storage.
  // Android.openPlayer calls Timeline.view again, not just the supplied object.
  function persistResume(timeline, saved) {
    if (!timeline || !saved || !Number(saved.updated)) return;
    var key = playbackStorageKey(timeline.hash, timeline.profile);
    var checkpoint = { time: Number(saved.time), duration: Number(saved.duration),
      percent: Number(saved.percent) || 0, updated: Number(saved.updated) };
    try { window.localStorage.setItem(key, JSON.stringify(checkpoint)); } catch (e) {}
    try { Lampa.Storage.set(key, checkpoint, true); } catch (e) {}
    try {
      if (typeof Lampa.Timeline.update === 'function') Lampa.Timeline.update({
        hash: timeline.hash, profile: timeline.profile || 0,
        time: checkpoint.time, duration: checkpoint.duration, percent: checkpoint.percent,
        updated: checkpoint.updated, received: true
      });
    } catch (e) {}
    timeline.time = checkpoint.time;
    timeline.duration = checkpoint.duration;
    timeline.percent = checkpoint.percent;
    timeline.updated = checkpoint.updated;
  }

  function fetchResume(entry, callback) {
    var finished = false;
    var path = companionPath(entry);
    var timer = setTimeout(done, 2200);
    function done() {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      callback();
    }
    if (!mediaInfoApiKey) { done(); return; }
    mediaInfoGet('/progress/history', { key: mediaInfoApiKey, paths: JSON.stringify([path]) }, function(error, raw) {
      if (finished) return;
      if (!error) try {
        var result = parseJson(raw);
        if (result && result.ok && Array.isArray(result.rows)) result.rows.forEach(function(row) {
          if (!row || row.path !== path) return;
          var time = Number(row.time), duration = Number(row.duration), updated = Number(row.updated);
          if (!isFinite(time) || time < 0 || !isFinite(duration) || duration < time ||
              !isFinite(updated) || updated <= 0) return;
          cacheCompanionRow(row);
        });
      } catch (e) {}
      done();
    });
  }

  function restorePosition(road, saved) {
    if (!saved || !(Number(saved.updated) > 0)) return;
    if (Number(saved.updated) < Number(road.updated || 0) && (road.time || road.percent)) return;
    road.time = saved.time;
    road.duration = saved.duration;
    road.percent = saved.percent;
    road.updated = saved.updated;
  }

  function timelineFor(item) {
    try {
      if (Lampa.Timeline && typeof Lampa.Timeline.view === 'function' &&
          Lampa.Utils && typeof Lampa.Utils.hash === 'function') {
        var stableKey = 'lan-media|' + item.parentPath.replace(/\/$/, '') + '/' + item.name;
        var hash = Lampa.Utils.hash(stableKey);
        var timeline = Lampa.Timeline.view(hash);
        if (!timeline) return null;
        var key = playbackStorageKey(hash, timeline.profile);
        var saved = readPlayback(key);
        restorePosition(timeline, saved);
        var remote = companionHistory[companionPath(item)];
        if (remote && (!saved || remote.updated >= saved.updated)) {
          // A Timeline.view timestamp can be generated by Lampa itself. Compare
          // only our actual checkpoints, not the timestamp of an empty native road.
          timeline.time = remote.time;
          timeline.duration = remote.duration;
          timeline.percent = remote.percent;
          timeline.updated = remote.updated;
        }
        return timeline;
      }
    } catch (e) {}
    return null;
  }

  function installPlaybackCheckpoints() {
    var events = Lampa.Player && Lampa.Player.listener;
    if (!events || typeof events.follow !== 'function' || window.__qnap_playback_checkpoints) return;
    window.__qnap_playback_checkpoints = true;

    var api = Lampa.Timeline;
    // Android re-reads Timeline.view just before handing data to the native player.
    if (api && api.listener && typeof api.listener.follow === 'function') api.listener.follow('view', function (event) {
      var data = event && (event.data || event);
      if (!activePlayback || !data || !data.road || data.hash == null ||
          String(data.hash) !== String(activePlayback.hash) ||
          (data.road.profile || 0) !== (activePlayback.profile || 0)) return;
      var saved = readPlayback(playbackStorageKey(data.hash, data.road.profile));
      if (saved && Number(saved.updated) > 0) {
        data.road.time = saved.time;
        data.road.duration = saved.duration;
        data.road.percent = saved.percent;
        data.road.updated = saved.updated;
      }
    });
    var originalUpdate = api && api.update;
    if (typeof originalUpdate === 'function') api.update = function (data) {
      if (activePlayback && data && String(data.hash) === String(activePlayback.hash)) rememberPlayback(playbackStorageKey(activePlayback.hash, activePlayback.profile), data.percent, data.time, data.duration);
      return originalUpdate.apply(this, arguments);
    };
    if (api && api.listener && typeof api.listener.follow === 'function') api.listener.follow('update', function (event) {
      var data = event && (event.data || event);
      if (activePlayback && data && data.road && String(data.hash) === String(activePlayback.hash)) rememberPlayback(playbackStorageKey(activePlayback.hash, activePlayback.profile), data.road.percent, data.road.time, data.road.duration);
    });
    var timeline = null;
    var timer = null;
    var savedTime = 0;
    var savedPercent = 0;

    function save() {
      if (!timeline || timeline.waiting_for_user || timeline.stop_recording) return;
      var time = Number(timeline.time);
      var duration = Number(timeline.duration);
      var percent = viewedPercent(timeline);
      if (!isFinite(time) || time <= 0 || !isFinite(duration) || duration <= 0 ||
          percent === null || (time === savedTime && percent === savedPercent)) return;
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
      checkpointPlayback();
      activePlayback = null;
    }

    var videoEvents = Lampa.PlayerVideo && Lampa.PlayerVideo.listener;
    if (videoEvents && typeof videoEvents.follow === 'function') {
      videoEvents.follow('timeupdate', function (event) {
        var data = event && (event.data || event);
        if (timeline && data) recordTimelinePosition(timeline, data.current, data.duration);
      });
    }

    events.follow('start', function (event) {
      var item = event && (event.data || event);
      stop();
      if (!item || !item.qnapPlayback || !item.timeline || typeof item.timeline.handler !== 'function') return;
      timeline = item.timeline;
      timeline.qnapResumeTime = Number(timeline.time) || 0;
      timeline.qnapStartedAt = Date.now();
      activePlayback = timeline;
      savedTime = Number(timeline.time) || 0;
      savedPercent = Number(timeline.percent) || 0;
      timer = setInterval(save, 10000);
    });
    events.follow('destroy', stop);
    events.follow('close', stop);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden || document.visibilityState === 'hidden') { save(); checkpointPlayback(); }
    });
    window.addEventListener('pagehide', function () { save(); checkpointPlayback(); });
  }

  function makePlayerItem(item, sid, nas) {
    var result = {
      title: item.name.replace(/\.[^.]+$/, ''),
      url: streamUrl(nas, item.parentPath, item.name, sid),
      qnapPlayback: true
    };
    var timeline = timelineFor(item);
    if (timeline) {
      var handler = timeline.handler;
      var key = playbackStorageKey(timeline.hash || Lampa.Utils.hash('lan-media|' + item.parentPath.replace(/\/$/, '') + '/' + item.name), timeline.profile);
      if (!timeline.qnapCheckpointWrapped) {
        timeline.handler = function (percent, time, duration) {
          rememberPlayback(key, percent, time, duration);
          if (typeof handler === 'function') handler.call(this, percent, time, duration);
        };
        timeline.qnapCheckpointWrapped = true;
      }
      result.timeline = timeline;
    }
    return result;
  }

  var playbackByUrl = Object.create(null);

  function mediaUrlKey(url) {
    var link = document.createElement('a');
    link.href = url;
    return link.href;
  }

  function recordTimelinePosition(timeline, time, duration, force) {
    time = Number(time);
    duration = Number(duration);
    if (timeline.waiting_for_user || timeline.stop_recording || !isFinite(time) || time <= 0 ||
        !isFinite(duration) || duration <= 0) return;
    var now = Date.now();
    if (timeline.qnapResumeTime > 10 && time < 5 && now - timeline.qnapStartedAt < 5000 && !force) return;
    timeline.qnapResumeTime = 0;
    timeline.time = time;
    timeline.duration = duration;
    timeline.percent = Math.min(100, time / duration * 100);
    if (!force && now - (timeline.qnapSavedAt || 0) < 5000) return;
    try {
      timeline.handler(timeline.percent, time, duration);
      timeline.qnapSavedAt = now;
    } catch (e) {}
  }

  function recordVideoPosition(event) {
    var video = event.target;
    if (!video || video.tagName !== 'VIDEO') return;
    var url = video.currentSrc || video.src;
    var playback = url && playbackByUrl[mediaUrlKey(url)];
    // Capture listeners fire before Lampa decides whether to seek or restart.
    if (playback && playback.timeline.time > 10 && !playback.timeline.continued &&
        video.currentTime < 10 && event.type === 'timeupdate') return;
    if (playback) recordTimelinePosition(playback.timeline, video.currentTime, video.duration, event.type !== 'timeupdate');
  }

  // Formovie identifies a video by its exact URL. The NAS signs a stable
  // address that has no QTS session ID; existing companion APK recognizes
  // the source_path/source_file query parameters.
  function prepareStablePlayback(entry, nas, callback) {
    var finished = false;
    var timer = setTimeout(function () { done(''); }, 2500);
    function done(url) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      callback(url);
    }
    if (!mediaInfoApiKey || !nas || nas.host !== 'http://192.168.1.62:8080') {
      done('');
      return;
    }
    var path = companionPath(entry);
    mediaInfoGet('/play', { key: mediaInfoApiKey, path: path }, function(error, raw) {
      if (finished) return;
      if (!error) try {
        var result = parseJson(raw);
        if (result && result.ok === true && typeof result.url === 'string' &&
            /^\/stream\/qnap\/[a-f0-9]{64}\/[^?]+\?/.test(result.url)) {
          var row = result.progress;
          if (row && row.path === path) {
            var time = Number(row.time), duration = Number(row.duration), updated = Number(row.updated);
            if (isFinite(time) && time >= 0 && isFinite(duration) && duration >= time &&
                isFinite(updated) && updated > 0) {
              cacheCompanionRow(row);
            }
          }
          done(MEDIA_INFO_HOST + result.url);
          return;
        }
      } catch (e) {}
      done('');
    });
  }

  function playFile(entry, playlist, nas) {
    login(nas, function (error, sid) {
      if (error) {
        note('Не удалось открыть видео: ' + error.message);
        return;
      }
      function launch(stableUrl) {
      var video = makePlayerItem(entry, sid, nas);
      if (stableUrl) video.url = stableUrl;
      if (video.timeline) {
        var local = readPlayback(playbackStorageKey(video.timeline.hash, video.timeline.profile));
        var remote = companionHistory[companionPath(entry)];
        var resume = remote && (!local || remote.updated >= local.updated) ? remote : local;
        if (resume) persistResume(video.timeline, resume);
        video.position = Math.round(Number(video.timeline.time) || 0);
      }
      var queue = (playlist || []).map(function (item) {
        var next = makePlayerItem(item, sid, nas);
        if (stableUrl && companionPath(item) === companionPath(entry)) next.url = stableUrl;
        return next;
      });
      playbackByUrl = Object.create(null);
      queue.concat(video).forEach(function (item) {
        if (item.timeline) playbackByUrl[mediaUrlKey(item.url)] = { timeline: item.timeline };
      });
      if (video.timeline && Lampa.Platform && typeof Lampa.Platform.is === 'function' && Lampa.Platform.is('android')) {
        video.playlist = [{ url: video.url, title: video.title, timeline: video.timeline }];
      }
      recentPlaybackPath = companionPath(entry);
      activePlayback = video.timeline || null;
      Lampa.Player.play(video);
      if (queue.length) Lampa.Player.playlist(queue);
      }
      // Stable LAN streaming is preferred. Keep the original File Station
      // playback as a fallback if the service or the file is unavailable.
      prepareStablePlayback(entry, nas, function (url) {
        if (url) launch(url);
        else fetchResume(entry, function () { launch(''); });
      });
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
      posterCache = Lampa.Storage.get('qnap_syno_test_poster_cache', {}) || {};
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
      Lampa.Storage.set('qnap_syno_test_poster_cache', posterCache);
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

  function decodeFactText(value) {
    var decoder = document.createElement('textarea');
    var text = String(value || '').replace(/<[^>]*>/g, '');
    for (var i = 0; i < 2; i++) {
      decoder.innerHTML = text.replace(/</g, '&lt;').replace(/>/g, '&gt;');
      if (decoder.value === text) break;
      text = decoder.value;
    }
    return text.replace(/<[^>]*>/g, '');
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
      overview: best.overview || '',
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
    return isFinite(rating) && rating > 0 && rating <= 10 ? rating : 0;
  }

  function cachedKpRating(meta) {
    return meta ? kpRating(meta.kp_lookup_rating) : 0;
  }

  function chooseKpFilm(items, meta) {
    var year = Number(String(meta.release_date || meta.year || '').slice(0, 4));
    var type = meta.media_type === 'tv' ? 'TV_SERIES' : 'FILM';
    var titles = [normalizeTitle(meta.title), normalizeTitle(meta.original_title), normalizeTitle(meta.qnapParsedTitle)].filter(Boolean);
    var matches = (items || []).filter(function (film) {
      return film && (film.kinopoiskId || film.filmId) && (!film.type || film.type === type || (type === 'TV_SERIES' && film.type === 'MINI_SERIES')) &&
        (!year || !film.year || Math.abs(Number(film.year) - year) <= 1) &&
        [film.nameRu, film.nameEn, film.nameOriginal].some(function (title) {
          return titles.indexOf(normalizeTitle(title)) !== -1;
        });
    });
    var exact = matches.filter(function (film) { return Number(film.year) === year; });
    if (exact.length === 1) return exact[0];
    return matches.length === 1 ? matches[0] : null;
  }

  function videoTitle(entry) { return entry.name.replace(/\.[^.]+$/, ''); }
  function viewedPercent(timeline) {
    if (!timeline) return null;
    var n = Number(timeline.percent);
    if (isFinite(n) && n > 0) return Math.min(100, n);
    var time = Number(timeline.time);
    var duration = Number(timeline.duration);
    return isFinite(time) && isFinite(duration) && time > 0 && duration > 0
      ? Math.min(100, time / duration * 100)
      : null;
  }
  var KP_OPTIONS = [
    {key:'qnap_kp_rating_days',title:'Кэш рейтингов',values:[30,7,14,60,90],unit:'сут.'},
    {key:'qnap_kp_facts_days',title:'Кэш фактов',values:[90,7,30,60,180],unit:'сут.'},
    {key:'qnap_kp_empty_hours',title:'Кэш пустых фактов',values:[24,1,6,12,48,72],unit:'ч.'},
    {key:'qnap_kp_queue_limit',title:'Размер очереди API',values:[250,30,50,100,150],unit:'запр.'},
    {key:'qnap_kp_facts_delay',title:'Задержка фактов',values:[2,0,1,3,5,10],unit:'сек.'}
  ];
  function kpChoices(option){return option.values.map(function(v){return {value:v,title:v+' '+option.unit};});}
  function kpOption(index){var o=KP_OPTIONS[index];return savedChoice(o.key,kpChoices(o)).value;}
  function factsDelay() { return kpOption(4); }
  function kpOptimizationSettings(back){
    function show(){
      Lampa.Select.show({title:'Оптимизация Кинопоиска',items:KP_OPTIONS.map(function(o,i){
        return {title:o.title,subtitle:savedChoice(o.key,kpChoices(o)).title,index:i};
      }),onSelect:function(item){
        var o=KP_OPTIONS[item.index];if(o)selectChoice(o.title,o.key,kpChoices(o),show);
      },onBack:back});
    }
    show();
  }
  var KP_CACHE_KEY = 'qnap_kp_responses_v2';
  var KP_MOVIE_CACHE_KEY = 'qnap_kp_movie_cache_v1';
  var kpMovieCache = null;
  var kpRatingPending = Object.create(null);
  function kpMovieDisk() {
    if (!kpMovieCache) {
      var saved = storageGet(KP_MOVIE_CACHE_KEY, {});
      kpMovieCache = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
    }
    return kpMovieCache;
  }
  function kpMovieKey(meta) {
    return [meta && meta.media_type || 'movie', normalizeTitle(meta && (meta.qnapParsedTitle || meta.title)), String(meta && (meta.release_date || meta.year) || '').slice(0, 4)].join('|');
  }
  function saveKpMovie(key, data) {
    var disk = kpMovieDisk(), current = disk[key] && disk[key].data || {};
    var merged = {id:data.id || current.id, rating:kpRating(data.rating) || current.rating || 0, description:data.description || current.description || ''};
    if (Array.isArray(data.facts) && data.facts.length) merged.facts = data.facts;
    else if (Array.isArray(current.facts) && current.facts.length) merged.facts = current.facts;
    disk[key] = {data:merged, updated:Date.now()};
    var keys=Object.keys(disk);
    if(keys.length>250){keys.sort(function(a,b){return disk[b].updated-disk[a].updated;});keys.slice(250).forEach(function(k){delete disk[k];});}
    storageSet(KP_MOVIE_CACHE_KEY,disk);
    return merged;
  }
  function cachedKpMovie(meta){return kpMovieDisk()[kpMovieKey(meta)] || null;}
  function primeKpRating(meta, callback){
    if (!meta || !meta.title) return;
    var key=kpMovieKey(meta), saved=cachedKpMovie(meta);
    if(saved && saved.data && saved.data.rating) callback(saved.data.rating);
    if(saved && Date.now()-saved.updated<kpOption(0)*86400000 && saved.data && saved.data.rating) return;
    if(kpRatingPending[key]){kpRatingPending[key].push(callback);return;}
    kpRatingPending[key]=[callback];
    lookupKP(meta,function(score){
      var calls=kpRatingPending[key]||[];
      if(score){saveKpMovie(key,{rating:score});calls.forEach(function(fn){fn(score);});}
    },function(){delete kpRatingPending[key];},function(){return true;},true);
  }
  var factCache, factQueue = [], factActive = false, factBlockedUntil = Number(storageGet('qnap_kp_block_until', 0)) || 0, factBlockedError = 'Кинопоиск: временная пауза после ошибки API.';

  function kpCache() {
    if (!factCache) {
      var saved = storageGet(KP_CACHE_KEY, {});
      factCache = Object.assign(Object.create(null), saved);
    }
    return factCache;
  }

  function cacheKpResponse(path, data) {
    var cache = kpCache();
    var isFacts = /\/facts$/.test(path), isSearch = path.charAt(0) === '?' || path.indexOf('/search-by-keyword?') === 0;
    var days = isFacts ? (data.items.length ? kpOption(1) : kpOption(2)/24) : isSearch ? (data.items.length ? kpOption(0) : 1) : kpOption(0);
    cache[path] = { data: data, until: Date.now() + days * 86400000 };
    var size = 0;
    Object.keys(cache).sort(function (a, b) { return cache[b].until - cache[a].until; }).forEach(function (key) {
      size += key.length + JSON.stringify(cache[key]).length;
      if (size > 500000) delete cache[key];
    });
    storageSet(KP_CACHE_KEY, cache);
  }

  function kpGet(path, callback, isCurrent) {
    if (isCurrent && !isCurrent()) return;
    var cached = kpCache()[path];
    if (cached && cached.until > Date.now()) return callback(cached.data);
    if (!kpApiKey) {
      return callback(cached ? cached.data : null, 'В доп. параметрах QNAP укажи ключ kinopoiskapiunofficial.tech.');
    }
    if (typeof Lampa.Reguest !== 'function' && typeof $.ajax !== 'function') {
      return callback(cached ? cached.data : null, 'В этой сборке Lampa нет клиента для запроса фактов.');
    }
    if (factQueue.length >= kpOption(3)) return callback(cached ? cached.data : null, 'Очередь Кинопоиска занята.');
    factQueue.push({ path: path, callback: callback, isCurrent: isCurrent });
    kpPump();
  }

  function kpPump() {
    if (factActive || !factQueue.length) return;
    var next = factQueue.shift(), cached = kpCache()[next.path];
    if (next.isCurrent && !next.isCurrent()) return kpPump();
    if (cached && cached.until > Date.now()) { next.callback(cached.data); return kpPump(); }
    if (factBlockedUntil > Date.now()) {
      next.callback(cached ? cached.data : null, factBlockedError);
      return kpPump();
    }
    factActive = true;
    var finished = false;
    function done(data, error) {
      if (finished) return;
      finished = true;
      factActive = false;
      try {
        if (data) cacheKpResponse(next.path, data);
        next.callback(data || (cached && cached.data) || null, error);
      } finally { setTimeout(kpPump, 0); }
    }
    var apiVersion = next.path.indexOf('/search-by-keyword?') === 0 ? 'v2.1' : 'v2.2';
    var url = 'https://kinopoiskapiunofficial.tech/api/' + apiVersion + '/films' + next.path;
    var headers = { 'X-API-KEY': kpApiKey };
    function success(raw) {
      try {
        var data = typeof raw === 'string' ? JSON.parse(raw.replace(/^\uFEFF/, '')) : raw;
        var legacySearch = next.path.indexOf('/search-by-keyword?') === 0;
        if (legacySearch && Array.isArray(data && data.films)) {
          data = { items: data.films.map(function (film) {
            return Object.assign({}, film, { kinopoiskId: film.filmId });
          }) };
        }
        var isList = legacySearch || next.path.charAt(0) === '?' || /\/facts$/.test(next.path);
        if (!data || (isList ? !Array.isArray(data.items) : !data.kinopoiskId)) {
          return done(null, 'API Кинопоиска вернул неполные данные.');
        }
        done(data);
      } catch (e) { done(null, 'Ответ Кинопоиска не прочитан.'); }
    }
    function failure(err, status) {
      var code = Number(err && err.status || status || err);
      var message = 'Кинопоиск недоступен' + (code ? ' (HTTP ' + code + ')' : '') + '.';
      if (code === 401 || code === 403 || code === 429 || code === 402) {
        factBlockedUntil = Date.now() + (code === 429 || code === 402 ? 6 : 1) * 3600000;
        factBlockedError = message;
        storageSet('qnap_kp_block_until', factBlockedUntil);
      }
      done(null, message);
    }
    try {
      if (typeof Lampa.Reguest === 'function') {
        var network = new Lampa.Reguest();
        network.timeout(10000);
        network.silent(url, success, failure, false, { headers: headers });
      } else {
        $.ajax({ url: url, headers: headers, timeout: 10000, dataType: 'json' }).done(success).fail(failure);
      }
    } catch (e) { done(null, 'Запрос Кинопоиска не выполнен.'); }
  }

  function lookupKP(meta, onFilm, onFacts, isCurrent, ratingOnly) {
    if (!meta || !meta.title) return onFacts(null, 'Фильм не найден.');
    isCurrent = typeof isCurrent === 'function' ? isCurrent : function(){return true;};
    var movieKey=kpMovieKey(meta), disk=cachedKpMovie(meta);
    if(disk && disk.data) onFilm(disk.data.rating, disk.data.description);
    if(!ratingOnly && disk && disk.data && disk.data.description && Array.isArray(disk.data.facts) && disk.data.facts.length && Date.now()-disk.updated<kpOption(1)*86400000){onFacts(disk.data.facts);return;}
    if(ratingOnly && disk && disk.data && disk.data.rating && Date.now()-disk.updated<kpOption(0)*86400000) {onFacts(null);return;}
    var titles = [meta.title, meta.original_title, meta.qnapParsedTitle].filter(function (title, i, all) { return title && all.map(normalizeTitle).indexOf(normalizeTitle(title)) === i; });
    function found(film) {
      if (!isCurrent()) return;
      var id = film.kinopoiskId || film.filmId;
      meta.kp_film_id = id;
      saveKpMovie(movieKey,{id:id,rating:kpRating(film.ratingKinopoisk || film.rating)});
      meta.qnapKpMatchV2 = true;
      savePosterCache();
      var rating = kpRating(film.ratingKinopoisk || film.rating) || cachedKpRating(meta);
      function deliverRating(score){
        score=kpRating(score);
        if(score && isCurrent()){saveKpMovie(movieKey,{id:id,rating:score});onFilm(score);}
      }
      if (rating) deliverRating(rating);
      if (!ratingOnly) kpGet('/' + encodeURIComponent(id), function (details) {
        if (isCurrent() && details) {
          var overview = details.description || details.shortDescription || '';
          saveKpMovie(movieKey,{id:id,rating:details.ratingKinopoisk,description:overview});
          onFilm(kpRating(details.ratingKinopoisk) || rating, overview);
        }
      }, isCurrent);
      if(ratingOnly){
        if(rating){onFacts(null);return;}
        kpGet('/' + encodeURIComponent(id),function(details){
          if(isCurrent() && details)deliverRating(details.ratingKinopoisk);
          onFacts(null);
        },isCurrent);
        return;
      }
      function loadFacts(attempt){
        kpGet('/' + encodeURIComponent(id) + '/facts', function (data,error) {
          if(!isCurrent())return;
          var facts=data && data.items;
          if(Array.isArray(facts) && facts.length){saveKpMovie(movieKey,{id:id,facts:facts});onFacts(facts);return;}
          if(!error && Array.isArray(facts) && !facts.length){onFacts([],null);return;}
          var old=cachedKpMovie(meta),previous=old&&old.data&&old.data.facts;
          onFacts(previous&&previous.length?previous:null,error||'Не удалось получить факты: пустой ответ API.');
        },isCurrent);
      }
      loadFacts(0);
    }
    if (meta.kp_film_id && meta.qnapKpMatchV2) return found({ kinopoiskId: meta.kp_film_id });
    if (disk && disk.data && disk.data.id) return found({kinopoiskId:disk.data.id,ratingKinopoisk:disk.data.rating});
    function search(index) {
      if (!isCurrent()) return;
      if(index>=titles.length)return onFacts(null,'Фильм не найден в Кинопоиске.');
      kpGet('?' + encodeQuery({ keyword: titles[index] }), function (data, error) {
        if (!isCurrent()) return;
        var film = data && chooseKpFilm(data.items, meta);
        if (film) return found(film);
        if (!error && index + 1 < titles.length) return search(index + 1);
        if (error) return onFacts(null, error);
        kpGet('/search-by-keyword?' + encodeQuery({ keyword: titles[0] }), function (fallback, failure) {
          if (!isCurrent()) return;
          var match = fallback && chooseKpFilm(fallback.items, meta);
          if (match) return found(match);
          onFacts(null, failure || 'Фильм не найден в Кинопоиске.');
        }, isCurrent);
      }, isCurrent);
    }
    search(0);
  }

  function addStyles() {
    if (document.getElementById('qnap-syno-test-css')) return;
    var style = document.createElement('style');
    style.id = 'qnap-syno-test-css';
    style.textContent = [
      '.qnap-syno-test{position:relative;width:100%;height:100%;overflow:hidden;background:#0e1621;color:#eef3f8}',
      '.qnap-syno-test__top{position:relative;box-sizing:border-box;height:3em;border-bottom:1px solid #253347}',
      '.qnap-syno-test__head{box-sizing:border-box;display:block;padding:0 1em;line-height:2.63;font-size:1.14em;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.qnap-syno-test__scroll{box-sizing:border-box;width:100%;max-width:100%}',
      '.qnap-syno-test--info .qnap-syno-test__scroll{width:70%;max-width:70%}',
      '.qnap-syno-test__body{box-sizing:border-box;width:100%;padding:.55em .88em 2em}',
      '.qnap-syno-test__actions{display:block;margin:.25em .35em .55em}',
      '.qnap-syno-test__action{display:inline-block;vertical-align:middle;box-sizing:border-box;margin:0 .4em 0 0;padding:0 .7em;border-radius:.45em;background:#23344a;font-size:.82em;height:2.55em;min-height:0;max-height:2.55em;line-height:2.55em;white-space:nowrap}',
      '.qnap-syno-test__action .qnap-syno-test__icon{display:inline-block;vertical-align:middle;width:1em;height:1em;margin-right:.4em}',
      '.qnap-syno-test__section{margin:.6em .35em .45em;color:#b9c8d9;font-size:.85em;font-weight:600}',
      '.qnap-syno-test__tiles{display:block;width:100%}',
      '.qnap-syno-test__tile{display:inline-block;vertical-align:top;width:16.666%;box-sizing:border-box;padding:.38em;min-width:0}',
      '.qnap-syno-test--info .qnap-syno-test__tile{width:20%}',
      '.qnap-syno-test__card{position:relative;box-sizing:border-box;border-radius:.58em;background:#1b2b3d;border:1px solid #304159;overflow:hidden}',
      '.qnap-syno-test__tile--video .qnap-syno-test__card{background:#171f36;border-color:#303954}',
      '.qnap-syno-test__poster{position:relative;height:0;padding-bottom:132%;overflow:hidden;background:#202e48}',
      '.qnap-syno-test__poster .qnap-syno-test__icon{position:absolute;top:50%;left:50%;width:2em;height:2em;transform:translate(-50%,-50%)}',
      '.qnap-syno-test__tile--folder .qnap-syno-test__poster{background:linear-gradient(150deg,#274764,#18283c)}',
      '.qnap-syno-test__tile--folder .qnap-syno-test__poster .qnap-syno-test__icon{width:2.55em;height:2.55em}',
      '.qnap-syno-test__poster img{display:none;position:absolute;top:0;left:0;width:100%;height:100%;object-fit:cover}',
      '.qnap-syno-test__poster.is-loaded img{display:block}',
      '.qnap-syno-test__card .qnap-syno-test__title{margin:.5em .6em .45em;min-height:2.5em}',
      '.qnap-syno-test__tile--folder .qnap-syno-test__title{text-align:center}',
      '.qnap-syno-test__tile.focus .qnap-syno-test__card,.qnap-syno-test__action.focus{background:#214b69;box-shadow:0 0 0 .13em #93dbff;color:#fff}',
      '.qnap-syno-test__icon{display:block;width:1.46em;height:1.46em;line-height:0;color:#9edbfa}',
      '.qnap-syno-test__icon svg{display:block;width:100%;height:100%}',
      '.qnap-syno-test__title{display:block;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;max-height:2.5em;word-wrap:break-word;line-height:1.25;font-size:.85em}',
      '.qnap-syno-test__action .qnap-syno-test__title{display:inline-block;vertical-align:middle;margin:0;line-height:1.15;font-size:1em;max-height:none}',
      '.qnap-syno-test__rating{position:absolute;z-index:1;top:.42em;left:.42em;padding:.24em .42em;border-radius:.32em;background:#101b30;color:#f2f7ff;font-size:.68em;font-weight:700;line-height:1.15}',
      '.qnap-syno-test__duration{position:absolute;z-index:2;bottom:.42em;right:.42em;padding:.24em .42em;border-radius:.32em;background:#101b30;color:#f2f7ff;font-size:.68em;font-weight:700;line-height:1.15}',
      '.qnap-syno-test__progress-slot{display:block;box-sizing:border-box;height:.88em;padding:.16em .5em .34em}',
      '.qnap-syno-test__progress{display:block;height:.38em;border-radius:1em;background:#45526d;overflow:hidden}',
      '.qnap-syno-test__watched{display:block;width:0;height:100%;background:#94dcff}',
      '.qnap-syno-test__status{padding:.6em .38em;color:#b9c8d9;font-size:.88em}',
      '.qnap-syno-test__info{display:none;position:absolute;top:3.65em;right:.8em;box-sizing:border-box;width:calc(30% - 1em);height:calc(100% - 4.4em);overflow:hidden;flex-direction:column;gap:.6em}',
      '.qnap-syno-test--info .qnap-syno-test__info{display:flex}',
      '.qnap-syno-test__technical,.qnap-syno-test__description{box-sizing:border-box;min-height:0;overflow:auto;padding:.85em;background:#172538;border:1px solid #30445e;border-radius:.6em}',
      '.qnap-syno-test__panel-actions{display:flex;flex:0 0 auto;gap:.45em}.qnap-syno-test__panel-button{flex:1;min-width:0;padding:.65em .3em;text-align:center;background:#172538;border:1px solid #30445e;border-radius:.5em;font-size:1em;line-height:1.15;display:flex;align-items:center;justify-content:center;overflow-wrap:break-word}.qnap-syno-test__panel-button:first-child{color:#ffaaaa}.qnap-syno-test__info .selector.focus{box-shadow:inset 0 0 0 .14em #94dcff}.qnap-syno-test--expand-info .qnap-syno-test__technical{flex:1}.qnap-syno-test--expand-info .qnap-syno-test__description{display:none}.qnap-syno-test--expand-description .qnap-syno-test__technical{display:none}',
      '.qnap-syno-test__technical{flex:45 1 0}.qnap-syno-test__description{flex:35 1 0}.qnap-syno-test__facts{flex:20 1 0}.qnap-syno-test__spoiler{border-top:1px dashed #e6b45e;color:#e6b45e;margin-top:1em;padding-top:.7em;font-weight:bold}.qnap-syno-test--expand-info .qnap-syno-test__facts,.qnap-syno-test--expand-description .qnap-syno-test__facts,.qnap-syno-test--expand-facts .qnap-syno-test__technical,.qnap-syno-test--expand-facts .qnap-syno-test__description:not(.qnap-syno-test__facts){display:none}.qnap-syno-test--expand-facts .qnap-syno-test__facts{flex:1}.qnap-syno-test__overview{font-size:.9em;line-height:1.5;white-space:pre-wrap;overflow-wrap:break-word}',
      '.qnap-syno-test__info-label{color:#a8dafa;font-size:.77em;font-weight:700}',
      '.qnap-syno-test__info-title{margin:.38em 0 .65em;font-weight:700;font-size:.96em;line-height:1.25;word-break:break-word}',
      '.qnap-syno-test__info-row{display:flex;align-items:baseline;border-top:1px solid #2b3d54;padding:.34em 0;font-size:.74em;line-height:1.4;overflow-wrap:break-word}',
      '.qnap-syno-test__info-key{flex:0 0 5.7em;color:#a6c8df;padding-right:.45em}',
      '.qnap-syno-test__info-value{min-width:0}.qnap-syno-test__info-message{color:#b9c8d9;font-size:.79em;line-height:1.4;margin:.45em 0}',
      '@media(max-width:1020px){.qnap-syno-test__card .qnap-syno-test__title{font-size:.76em;margin:.46em .36em .48em;-webkit-line-clamp:3;min-height:3.75em;max-height:3.75em}}',
      '@media(max-width:900px){.qnap-syno-test__tile{width:20%}.qnap-syno-test--info .qnap-syno-test__tile{width:25%}}',
      '@media(max-width:700px){.qnap-syno-test__tile{width:33.333%}.qnap-syno-test--info .qnap-syno-test__tile{width:50%}.qnap-syno-test--info .qnap-syno-test__scroll{width:57%;max-width:57%}.qnap-syno-test__info{width:calc(43% - .55em);right:.4em;padding:.55em}.qnap-syno-test__info-row{display:block}.qnap-syno-test__info-key{display:block}.qnap-syno-test__body{padding-left:.45em;padding-right:.45em}}'
    ].join('');
    document.head.appendChild(style);
  }

  var ICON_SERVER = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h1m-1 9h1m3-9h6m-6 9h6"/></svg>';
  var ICON_FOLDER = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
  var ICON_PLAY = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="m9 5 11 7-11 7z"/></svg>';

  function adjacentRowTile(current, tiles, direction) {
    var bounds = current.getBoundingClientRect();
    var center = (bounds.left + bounds.right) / 2;
    var sign = direction === 'up' ? -1 : 1;
    var rowTolerance = 3;
    var nearest = null;
    var rowDistance = Infinity;
    var columnDistance = Infinity;

    for (var index = 0; index < tiles.length; index++) {
      var tile = tiles[index];
      if (tile === current) continue;
      var rect = tile.getBoundingClientRect();
      if (!(rect.width > 0 && rect.height > 0)) continue;
      var row = (rect.top - bounds.top) * sign;
      if (row <= rowTolerance) continue;
      var column = Math.abs((rect.left + rect.right) / 2 - center);
      if (row < rowDistance - rowTolerance ||
          (Math.abs(row - rowDistance) <= rowTolerance && column < columnDistance)) {
        nearest = tile;
        rowDistance = row;
        columnDistance = column;
      }
    }
    return nearest;
  }

  function LanMediaBrowser(params) {
    params = params || {};
    var mode = savedChoice(CONNECTION_MODE_KEY, CONNECTION_MODES).value;
    var nas = params.nas && params.nas.host ? params.nas : NAS.routes.filter(function (route) {
      return route.mode === (params.qnapRoute || (mode === 'auto' ? storageGet('qnap_last_route', 'lan') : mode));
    })[0] || NAS.routes[0];
    var drives = [], playlist = [];
    var renderedDurations = Object.create(null);
    var owner = this;
    var screen = $('<div class="qnap-syno-test"></div>');
    var top = $('<div class="qnap-syno-test__top"></div>');
    var heading = $('<div class="qnap-syno-test__head"></div>');
    var body = $('<div class="qnap-syno-test__body"></div>');
    var infoPanel = $('<aside class="qnap-syno-test__info"></aside>');
    var info = $('<div class="qnap-syno-test__technical"></div>');
    var description = $('<div class="qnap-syno-test__description"></div>');
    var actions = $('<div class="qnap-syno-test__panel-actions"></div>');
    var removeButton = $('<div class="qnap-syno-test__panel-button selector">Удалить</div>');
    var resetButton = $('<div class="qnap-syno-test__panel-button selector">Сбросить тайм-код</div>');
    actions.append(removeButton, resetButton);
    info.addClass('selector');
    description.addClass('selector');
    var facts = $('<div class="qnap-syno-test__description qnap-syno-test__facts selector"></div>');
    facts.append($('<div class="qnap-syno-test__info-label"></div>').text('Знаете ли вы, что…'));
    facts.append($('<div class="qnap-syno-test__overview"></div>').text('Источник фактов пока не подключён.'));
    infoPanel.append(info, description, facts, actions);
    var panelEntry, panelIndex = 0, expanded = -1;
    var panelTargets = [info, description, facts, removeButton, resetButton];

    function expandPanel(index) {
      expanded = expanded === index ? -1 : index;
      infoPanel.toggleClass('qnap-syno-test--expand-info', expanded === 0);
      infoPanel.toggleClass('qnap-syno-test--expand-description', expanded === 1);
      infoPanel.toggleClass('qnap-syno-test--expand-facts', expanded === 2);
    }
    function panelFocus(index) {
      panelIndex = index;
      Lampa.Controller.collectionSet(infoPanel);
      Lampa.Controller.collectionFocus(panelTargets[index][0], infoPanel);
    }
    function leavePanel() {
      expanded = -1;
      infoPanel.removeClass('qnap-syno-test--expand-info qnap-syno-test--expand-description qnap-syno-test--expand-facts');
      Lampa.Controller.toggle('content');
    }
    function enterPanel(entry) {
      
      panelEntry = entry;
      focusInfo(entry);
      panelIndex = 0;
      Lampa.Controller.toggle('qnap_syno_test_panel');
    }
    panelTargets.forEach(function (target, index) {
      target.on('hover:focus', function () { panelIndex = index; });
      target.on('hover:enter', function () {
        if (!panelEntry) return;
        if (index < 3) { expandPanel(index); panelFocus(index); }
        else {
          var entry = panelEntry;
          leavePanel();
          if (index === 3) confirmDelete(entry);
          else confirmResetTimecode(entry);
        }
      });
    });
    var scroll = new Lampa.Scroll({ mask: true, over: true, nopadding: true });
    var stack = [{ title: params.folderTitle || 'Public', path: typeof params.path === 'string' && /^\/Public(?:\/|$)/.test(params.path) ? params.path : SHARE_PATH }];
    var requestId = 0;
    var started = false;
    var last = false;
    var fileCards = [];
    var infoTimer = null, factsTimer = null;
    var activeProbe;
    var focusedFile;
    var deletingFile = false;


    function status(message) {
      body.append($('<div class="qnap-syno-test__status"></div>').text(message));
    }

    function refreshFocus() {
      if (started && owner.activity) owner.activity.toggle();
    }

    function cancelInfo() {
      clearTimeout(infoTimer);
      clearTimeout(factsTimer);
      factsTimer = null;
      infoTimer = null;
      if (activeProbe) {
        activeProbe.cancelled = true;
        clearTimeout(activeProbe.deadline);

        activeProbe = null;
      }
    }

    function showInfo(entry, rows, message) {
      info.empty();
      info.append($('<div class="qnap-syno-test__info-label"></div>').text('MediaInfo'));
      if (entry) info.append($('<div class="qnap-syno-test__info-title"></div>').text(videoTitle(entry)));
      if (message) info.append($('<p class="qnap-syno-test__info-message"></p>').text(message));
      rows.forEach(function (data) {
        var line = $('<div class="qnap-syno-test__info-row"></div>');
        line.append($('<span class="qnap-syno-test__info-key"></span>').text(data[0]));
        line.append($('<span class="qnap-syno-test__info-value"></span>').text(data[1]));
        info.append(line);
      });
    }

    function applyInfoLayout() {
      screen.toggleClass('qnap-syno-test--info', fileCards.length > 0);
    }

    function showDescription(entry) {
      facts.empty();
      facts.append($('<div class="qnap-syno-test__info-label"></div>').text('Знаете ли вы, что…'));
      var trivia = $('<div class="qnap-syno-test__overview"></div>').text(entry ? 'Загрузка фактов…' : 'Выбери фильм.');
      facts.append(trivia);
      description.empty();
      description.append($('<div class="qnap-syno-test__info-label"></div>').text('TMDB · Описание'));
      var content = $('<div class="qnap-syno-test__overview"></div>').text(entry ? 'Загрузка описания…' : 'Выбери фильм.');
      description.append(content);
      if (!entry) return;
      var current = requestId;
      findPoster(entry, function (meta) {
        if (current !== requestId || focusedFile !== entry) return;
        if (meta && meta.title) content.before($('<div class="qnap-syno-test__info-title"></div>').text(meta.title + (meta.release_date ? ' (' + String(meta.release_date).slice(0, 4) + ')' : '')));
        content.text(meta && meta.overview ? meta.overview : 'Описание на русском не найдено.');
        function isCurrent() { return current === requestId && focusedFile === entry; }
        factsTimer = setTimeout(function () {
          if (!isCurrent()) return;
          var parsed = cleanMediaName(entry.name, entry.parentPath);
          var queryMeta = meta || { title: parsed.query, release_date: parsed.year, media_type: parsed.type };
          queryMeta.qnapParsedTitle = parsed.query;
          lookupKP(queryMeta, function (score, overview) {
            var card = fileCards.filter(function (candidate) { return candidate.entry === entry; })[0];
            var rating = kpRating(score);
            if (rating) {
              queryMeta.kp_lookup_rating = rating;
              queryMeta.kp_checked_at = Date.now();
              savePosterCache();
              if (card) showRating(card, rating, 'КП');
            }
            if (overview) {
              content.text(overview);
              description.find('.qnap-syno-test__info-label').text('КиноПоиск · Описание');
            }
          }, function (result, error) {
            if (!result) { trivia.text(error || 'Не удалось загрузить факты.'); return; }
            var items = result.map(function(fact) { if (!fact) return null; var value = typeof fact === 'string' ? fact : (fact.text || fact.value || fact.fact || fact.description); if (typeof value !== 'string' || !value.trim()) return null; return {value:value,type:fact.type,spoiler:fact.spoiler === true}; }).filter(function (fact) { return fact && (!fact.type || String(fact.type).toUpperCase() === 'FACT' || String(fact.type).toUpperCase() === 'FACTS'); });
            trivia.empty();
            if (!items.length) trivia.text(error || ('API: записей '+result.length+', фактов 0. Типы: '+result.map(function(f){return f && typeof f === 'object' ? Object.keys(f).join('/') : typeof f;}).filter(function(t,i,a){return a.indexOf(t)===i;}).join(', ')));
            function appendFact(fact) { trivia.append($('<p></p>').text(decodeFactText(fact.value))); }
            items.filter(function (fact) { return !fact.spoiler; }).forEach(appendFact);
            var spoilers = items.filter(function (fact) { return fact.spoiler; });
            if (spoilers.length) {
              trivia.append($('<div class="qnap-syno-test__spoiler"></div>').text('Внимание! Далее спойлеры'));
              spoilers.forEach(appendFact);
            }
          }, isCurrent);
        }, factsDelay() * 1000);
      });
    }

    function focusInfo(entry) {
      if (focusedFile === entry && activeProbe && !activeProbe.cancelled) return;
      var changedFile = focusedFile !== entry;
      focusedFile = entry;
      cancelInfo();
      if (changedFile) { info.scrollTop(0); description.scrollTop(0); facts.scrollTop(0); }
      showDescription(entry);
      if (changedFile) { info.scrollTop(0); description.scrollTop(0); facts.scrollTop(0); }
      if (!fileCards.length) return;
      if (!entry) {
        showInfo(null, [], 'Выбери видео, чтобы увидеть характеристики.');
        return;
      }
      var basic = [];
      var size = entry.size ? humanSize(entry.size) : '';
      if (size) basic.push(['Размер', size]);
      var position = timelineFor(entry);
      var progress = viewedPercent(position);
      if (progress !== null) {
        basic.push(['Просмотрено', [formatDuration(position.time), formatDuration(position.duration)].filter(Boolean).join(' / ') ||
          progress + '%']);
      }
      var probe = { cancelled: false };
      activeProbe = probe;
      showInfo(entry, basic, mediaInfoApiKey ? '' : 'Задай ключ MediaInfo в дополнительных параметрах.');
      if (!mediaInfoApiKey) return;
      if (storageGet('qnap_auto_probe', true) === false) { showInfo(entry, basic, 'Автозагрузка MediaInfo отключена в настройках.'); return; }
      infoTimer = setTimeout(function () {
        if (probe.cancelled) return;
        showInfo(entry, basic, 'Читаю характеристики…');
        mediaInfoGet('/probe', { path: entry.path, key: mediaInfoApiKey }, function (error, raw) {
          if (probe.cancelled) return;
          try {
            if (error) throw error;
            var data = parseJson(raw);
            if (!data || data.ok !== true || !Array.isArray(data.streams)) throw new Error('Неожиданный ответ сервера.');
            var duration = formatDuration(data.format && data.format.duration);
            if (duration) {
              renderedDurations[entry.path] = duration;
              fileCards.forEach(function (card) { if (card.entry === entry) card.duration.text(duration); });
            }
            var rows = renderProbeLines(data).map(function (line) {
              var colon = line.indexOf(':');
              return colon > 0 ? [line.slice(0, colon), line.slice(colon + 1).replace(/^\s*·?\s*/, '')] : ['', line];
            });
            showInfo(entry, basic.concat(rows), '');
          } catch (e) {
            showInfo(entry, basic, 'MediaInfo: ' + e.message);
          }
        });
      }, mediaInfoDelay * 1000);
    }

    function deletableFolder(entry) {
      if (!entry || entry.folder !== true || typeof entry.name !== 'string' || typeof entry.parentPath !== 'string' || typeof entry.path !== 'string') return false;
      if (!/^\/Public(?:\/[^/]+)*$/.test(entry.parentPath) || entry.path !== entry.parentPath + '/' + entry.name) return false;
      if (entry.path.split('/').slice(1).some(function(part){return !part || /^[.@#]/.test(part) || /[\\\x00-\x1f]/.test(part);})) return false;
      if (/^\[?HDD\s+\d+\]?$/i.test(entry.name.trim())) return false;
      if (!entry.name || /[\\/]/.test(entry.name)) return false;
      return true;
    }

    function folderActions(entry) {
      if (deletingFile) return;
      var current = requestId;
      var items = [{title:'Скрыть папку',hide:true}];
      if (deletableFolder(entry)) items.push({title:'Удалить папку',remove:true});
      items.push({title:'Отмена',selected:true});
      Lampa.Select.show({title:entry.title,items:items,onSelect:function(choice){
        if (!choice || current !== requestId || deletingFile) return;
        if (choice.hide || choice.remove) {
          Lampa.Controller.toggle('content');
          setTimeout(function(){
            if (current !== requestId || deletingFile) return;
            if (choice.hide) hideFolder(entry.path,entry.title,load);
            else confirmDelete(entry);
          },100);
        }
        else Lampa.Controller.toggle('content');
      },onBack:function(){Lampa.Controller.toggle('content');}});
    }

    function confirmDelete(entry) {
      if (deletingFile || !entry || !entry.parentPath) return;
      var folder = entry.folder === true;
      if (folder ? !deletableFolder(entry) : (!VIDEO_EXT.test(entry.name) || /[\\/]/.test(entry.name))) return;
      var current = requestId;
      Lampa.Select.show({
        title: 'Удалить с QNAP: ' + entry.name + '?',
        items: [
          { title: 'Отмена', selected: true },
          { title: folder ? 'Удалить через File Station' : 'Удалить файл', subtitle: folder ? 'Обычное удаление папки со всем содержимым' : '', deleteFile: true }
        ].concat(folder ? [{title:'Удалить без корзины',subtitle:'Навсегда, включая все вложенные файлы и папки',deleteFile:true,forceDelete:true}] : []),
        onBack: function () { Lampa.Controller.toggle('content'); },
        onSelect: function (choice) {
          Lampa.Controller.toggle('content');
          if (!choice || !choice.deleteFile || deletingFile || current !== requestId) return;
          deletingFile = true;

          function finish(message, success) {
            deletingFile = false;
            note(message);
            if (success && current === requestId) load();
          }

          login(nas, function (error, sid) {
            if (error) return finish('Не удалось войти на QNAP: ' + error.message);
            listFolder(nas, entry.parentPath, function (checkError, entries) {
            if (checkError || current !== requestId || !entries.some(function (file) { return !!file.dir === folder && file.name === entry.name && (folder ? file.path === entry.path : (!entry.size || Number(file.size) === Number(entry.size))); })) return finish('Объект изменился или недоступен. Обнови папку.');
            if (sessions[nas.host] && sessions[nas.host].sid) sid = sessions[nas.host].sid;
            var params = {func:'delete',sid:sid,path:entry.parentPath,file_total:1,file_name:entry.name,v:1};
            if (!folder || choice.forceDelete) params.force = 1;
            httpPost(nas, '/cgi-bin/filemanager/utilRequest.cgi', params, function (failure, raw) {
              var result;
              try { result = typeof raw === 'string' ? parseJson(raw) : raw; } catch (e) {}
              var code = result ? String(result.status) : '';
              // Verify deletion against the directory listing even on a success response.
              if (code === '4') return finish('QNAP отказал в удалении: проверь права на файл и папку.');
              if (code === '17' && sessions[nas.host] && sessions[nas.host].sid === sid) delete sessions[nas.host];
              function verify(attempt) { listFolder(nas, entry.parentPath, function (listError, entries) {
                if (!listError && !entries.some(function (file) { return file.name === entry.name; })) {
                  return finish(folder ? 'Папка удалена с QNAP' : 'Файл больше не отображается в папке QNAP', true);
                }
                if (code === '17') return finish('Сеанс QNAP истёк. Повтори удаление.');
                if ((code === '1' || (folder && result && /^\d+$/.test(String(result.pid || '')))) && attempt < (folder ? 60 : 2)) return setTimeout(function () {
                  if (result && /^\d+$/.test(String(result.pid || ''))) {
                    httpGet(nas, '/cgi-bin/filemanager/utilRequest.cgi', {func:'get_delete_status',sid:sid,pid:result.pid}, function () { verify(attempt + 1); });
                  } else verify(attempt + 1);
                }, 1000);
                var reason = result && (result.error_code || result.errorCode || result.errno || result.message || result.error);
                // Only expose numeric firmware error values. Messages may include paths or session data.
                var diagnostic = /^-?\d+$/.test(String(reason)) ? ', ошибка ' + reason : '';
                var detail = code === '25' ? 'Код QNAP 25: целевой каталог недоступен.' : (/^\d+$/.test(code) ? 'Код QNAP ' + code + diagnostic : (failure ? 'Ошибка HTTP-запроса' : ''));
                finish((folder ? 'Удаление папки не подтверждено.' : 'Файл остался в папке или список недоступен.') + (detail ? ' ' + detail : '') + (folder && !choice.forceDelete ? ' Если корзина недоступна, можно выбрать удаление без корзины.' : ''));
              }); }
              verify(0);
            });
            });
          });
        }
      });
    }

    function confirmResetTimecode(entry) {
      Lampa.Select.show({
        title: 'Сбросить тайм-код: ' + entry.name + '?',
        items: [
          { title: 'Отмена', selected: true },
          { title: 'Сбросить тайм-код', reset: true }
        ],
        onBack: function () { Lampa.Controller.toggle('content'); },
        onSelect: function (choice) {
          if (choice.reset) {
            var timeline = timelineFor(entry);
            try {
              if (!timeline || typeof timeline.handler !== 'function') throw new Error();
              timeline.handler(0, 0, 0);
              var key = playbackStorageKey(timeline.hash || Lampa.Utils.hash('lan-media|' + entry.parentPath.replace(/\/$/, '') + '/' + entry.name), timeline.profile);
              var reset = {time:0,duration:0,percent:0,updated:Date.now()};
              try { window.localStorage.setItem(key, JSON.stringify(reset)); } catch (e) {}
              try { Lampa.Storage.set(key, reset, true); } catch (e) {}
              cacheCompanionRow({path:companionPath(entry),time:0,duration:0,updated:reset.updated});
              flushCompanionCache();
              timeline.time = timeline.duration = timeline.percent = 0;
              timeline.updated = reset.updated;
              if (mediaInfoApiKey) mediaInfoGet('/progress/reset', {key:mediaInfoApiKey,path:companionPath(entry),updated:reset.updated}, function(error, raw) {
                if (error) return;
                try { if (parseJson(raw).ok !== true) return; } catch(e) {}
              });
              updatePlayback();
              cancelInfo();
              note('Тайм-код сброшен');
            } catch (e) {
              note('Не удалось сбросить тайм-код');
            }
          }
          Lampa.Controller.toggle('content');
        }
      });
    }

    function addSelector(item, icon, title, action, entry) {
      var target = entry ? $('<div class="qnap-syno-test__card"></div>') : item;
      var glyph = $('<span class="qnap-syno-test__icon"></span>').html(icon);
      var poster = entry ? $('<div class="qnap-syno-test__poster"></div>').append(glyph) : null;
      target.append(poster || glyph);
      target.append($('<span class="qnap-syno-test__title"></span>').text(title));
      if (entry) {
        item.append(target);
        if (!entry.folder) {
          var bar = $('<span class="qnap-syno-test__progress" role="progressbar" aria-label="Просмотрено" aria-valuemin="0" aria-valuemax="100"></span>');
          var fill = $('<span class="qnap-syno-test__watched"></span>');
          bar.append(fill);
          target.append($('<span class="qnap-syno-test__progress-slot"></span>').append(bar));
          var timeline = timelineFor(entry);
          var duration = $('<span class="qnap-syno-test__duration"></span>').text(renderedDurations[entry.path] || (timeline && formatDuration(timeline.duration)) || '--:--');
          poster.append(duration);
          fileCards.push({ entry: entry, bar: bar, fill: fill, poster: poster, duration: duration });
        }
        else target.append($('<span class="qnap-syno-test__progress-slot" aria-hidden="true"></span>'));
      }
      item.on('hover:focus', function () {
        last = item[0];
        if (entry) stack[stack.length - 1].focus = entry.path;
        if (entry) scroll.update(item, true);
        focusInfo(entry && !entry.folder ? entry : null);
      });
      if (entry && !entry.folder) {
        item.on('hover:long', function () { enterPanel(entry); });
      }
      item.on('hover:enter', action);
      return item;
    }

    function updatePlayback(localOnly) {
      if (!localOnly) refreshCompanionHistory(fileCards.map(function(card) { return card.entry; }), function() { updatePlayback(true); });
      fileCards.forEach(function (card) {
        var percent = viewedPercent(timelineFor(card.entry));
        card.fill.css('width', (percent === null ? 0 : Math.max(1, percent)) + '%');
        card.bar.attr('aria-valuenow', percent === null ? 0 : Math.max(1, Math.round(percent)));
      });
    }

    function showRating(card, rating, source) {
      if (!rating) return;
      card.poster.find('.qnap-syno-test__rating').remove();
      card.poster.append($('<span class="qnap-syno-test__rating"></span>').text(source + ' ' + rating.toFixed(1)));
    }

    function loadPosters(isCurrent) {
      var cards = fileCards.slice();
      var next = 0;
      var active = 0;

      function loadPoster(card) {
        active++;
        findPoster(card.entry, function (meta) {
          active--;
          if (!isCurrent()) return;
          var rating = cachedKpRating(meta);
          var tmdb = meta && kpRating(meta.tmdb_rating);
          showRating(card, rating || tmdb, rating ? 'КП' : 'TMDB');
          if (meta && meta.title) {
            var parsed=cleanMediaName(card.entry.name,card.entry.parentPath);
            meta.qnapParsedTitle=parsed.query;
            primeKpRating(meta,function(score){if(isCurrent()){meta.kp_lookup_rating=kpRating(score);meta.kp_checked_at=Date.now();savePosterCache();showRating(card,kpRating(score),'КП');}});
          }
          if (meta && meta.poster_path) {
            var url;
            try { url = posterUrl(meta); } catch (e) {}
            if (url) {
              var image = $('<img alt="" loading="lazy" decoding="async">');
              image.on('load', function () { card.poster.addClass('is-loaded'); });
              // Shared persistent cache on QNAP; direct source remains the fallback.
              var posterPath = String(meta.poster_path || '');
              var cachedUrl = storageGet('qnap_poster_cache_enabled', true) !== false && /^\/[A-Za-z0-9_-]{1,160}\.(?:jpg|jpeg|png|webp)$/i.test(posterPath)
                ? 'http://192.168.1.62:8789/poster/' + posterPath.slice(1) : '';
              var usingCache = !!cachedUrl;
              image.on('error', function () {
                if (usingCache) {
                  usingCache = false;
                  image.attr('src', url);
                  return;
                }
                card.poster.removeClass('is-loaded');
                image.remove();
              });
              card.poster.append(image);
              image.attr('src', cachedUrl || url);
            }
          }
          if (next < cards.length) setTimeout(fill, 0);
        });
      }

      function fill() {
        if (!isCurrent()) return;
        while (next < cards.length && active < 3) loadPoster(cards[next++]);
      }

      fill();
    }

    function action(parent, title, icon, callback) {
      parent.append(addSelector($('<div class="qnap-syno-test__action selector"></div>'), icon, title, callback));
    }

    function bodyActions() {
      var tools = $('<div class="qnap-syno-test__actions"></div>');
      body.append(tools);
      return tools;
    }

    function drawSection(title, entries, folder) {
      if (!entries.length) return;
      body.append($('<div class="qnap-syno-test__section"></div>').text(title));
      var grid = $('<div class="qnap-syno-test__tiles"></div>');
      entries.forEach(function (entry) {
        var item = $('<div class="qnap-syno-test__tile selector"></div>');
        item.addClass(entry.folder ? 'qnap-syno-test__tile--folder' : 'qnap-syno-test__tile--video');
        addSelector(item, entry.folder ? ICON_FOLDER : ICON_PLAY, entry.folder ? entry.title : videoTitle(entry), function () {
          if (entry.folder) {
            stack.push({ title: entry.title, path: entry.path });
            load();
          } else {
            playFile(entry, playlist, nas);
          }
        }, entry);
        if (entry.folder) item.on('hover:long', function () { folderActions(entry); });
        grid.append(item);
        if (folder.focus === entry.path || !last) last = item[0];
      });
      body.append(grid);
    }

    function load() {
      panelEntry = null;
      expanded = -1;
      infoPanel.removeClass('qnap-syno-test--expand-info qnap-syno-test--expand-description qnap-syno-test--expand-facts');
      var id = ++requestId;
      var folder = stack[stack.length - 1];
      last = false;
      focusedFile = null;
      showDescription(null);
      fileCards = [];
      cancelInfo();
      applyInfoLayout();
      body.empty();
      scroll.reset();
      heading.text(['QNAP TS-462'].concat(stack.map(function (part) { return part.title; })).join('  ›  '));

      function isCurrent() { return id === requestId; }

      status('Читаю папку QNAP…');
      listFolder(nas, folder.path, function (error, entries) {
        if (!isCurrent()) return;
        body.empty();
        if (error) {
          action(bodyActions(), 'Повторить', ICON_SERVER, load);
          status(error.message);
          refreshFocus();
          return;
        }
        var hidden = hiddenFolders();
        entries = entries.filter(function (entry) { return !entry.dir || hidden.indexOf(entry.path) < 0; }).map(function (entry) {
          return { name: entry.name, title: entry.name, path: entry.path, parentPath: folder.path, folder: entry.dir, size: entry.size };
        });
        var folders = entries.filter(function (entry) { return entry.folder; });
        var files = entries.filter(function (entry) { return !entry.folder; });
        if (folder.path === SHARE_PATH) drives = folders.filter(function (entry) { return /^\[?HDD\s+\d+\]?$/i.test(entry.title); });
        if (stack.length > 1 && drives.length) {
          var links = bodyActions();
          drives.forEach(function (drive) {
            action(links, drive.title, ICON_SERVER, function () {
              if (folder.path === drive.path) return;
              stack.splice(1, stack.length - 1, { path: drive.path, title: drive.title });
              load();
            });
          });
        }
        playlist = files;
        drawSection('Папки', folders, folder);
        drawSection('Видео', files, folder);
        if (!entries.length) status('В папке нет видео или подпапок.');
        updatePlayback();
        applyInfoLayout();
        showInfo(null, [], 'Выбери видео, чтобы увидеть характеристики.');
        refreshFocus();
        loadPosters(isCurrent);
      });
    }

    function back() {
      if (stack.length > 1) {
        stack.pop();
        load();
      } else {
        Lampa.Activity.backward();
      }
    }

    function move(direction) {
      var navigator = Lampa.Navigator || window.Navigator;
      if (!navigator || typeof navigator.canmove !== 'function' || !navigator.canmove(direction)) return false;
      navigator.move(direction);
      return true;
    }

    function moveVertically(direction) {
      if (last && last.classList.contains('qnap-syno-test__tile') && body[0].contains(last)) {
        var target = adjacentRowTile(last, body[0].querySelectorAll('.qnap-syno-test__tile.selector'), direction);
        if (target) {
          Lampa.Controller.collectionFocus(target, scroll.render());
          return;
        }
      }
      if (!move(direction) && direction === 'up') Lampa.Controller.toggle('head');
    }

    var quickUntil = 0, lastHistoryTick = 0, lastFullRefresh = 0;
    function refreshOnReturn() {
      if (document.hidden) return;
      updatePlayback(true);
      if (recentPlaybackPath && fileCards.some(function(card) {
        return companionPath(card.entry) === recentPlaybackPath;
      })) {
        quickUntil = Date.now() + 15000;
        refreshRecentProgress(recentPlaybackPath, function(){ updatePlayback(true); });
      } else updatePlayback();
    }
    var companionTimer = null;
    this.create = function () {
      companionTimer = setInterval(function () {
        var now = Date.now(), gap = now - lastHistoryTick;
        lastHistoryTick = now;
        if (!started || document.hidden) return;
        // Android can suspend the WebView without a visibility event.
        if (gap > 2500 && recentPlaybackPath) refreshOnReturn();
        if (now < quickUntil && recentPlaybackPath) {
          refreshRecentProgress(recentPlaybackPath,function(){updatePlayback(true);});
        } else if (now - lastFullRefresh >= 8000) {
          lastFullRefresh = now;
          updatePlayback();
        }
      }, 1000);
      window.addEventListener('focus', refreshOnReturn);
      document.addEventListener('visibilitychange', refreshOnReturn);
      top.append(heading);
      screen.append(top).append(scroll.render().addClass('qnap-syno-test__scroll')).append(infoPanel);
      scroll.append(body);
      scroll.minus(top);
      load();
      return screen;
    };
    this.start = function () {
      started = true;
      refreshOnReturn();
      Lampa.Controller.add('qnap_syno_test_panel', {
        toggle: function () { panelFocus(panelIndex); },
        up: function () {
          if (expanded >= 0 && panelIndex === expanded) { panelTargets[expanded][0].scrollTop -= 90; return; }
          panelFocus(panelIndex >= 3 ? (expanded >= 0 ? expanded : 2) : Math.max(0, panelIndex - 1));
        },
        down: function () {
          if (expanded >= 0 && panelIndex === expanded) { panelTargets[expanded][0].scrollTop += 90; return; }
          panelFocus(panelIndex < 3 ? panelIndex + 1 : panelIndex);
        },
        left: function () { if (panelIndex === 4) panelFocus(3); else leavePanel(); },
        right: function () { if (panelIndex === 3) panelFocus(4); },
        back: function () { if (expanded >= 0) { var index = expanded; expandPanel(index); panelFocus(index); } else leavePanel(); }
      });
      Lampa.Controller.add('content', {
        toggle: function () {
          refreshOnReturn();
          Lampa.Controller.collectionSet(scroll.render());
          Lampa.Controller.collectionFocus(last || false, scroll.render());
        },
        left: function () { if (!move('left')) Lampa.Controller.toggle('menu'); },
        right: function () { move('right'); },
        up: function () { moveVertically('up'); },
        down: function () { moveVertically('down'); },
        back: back
      });
      Lampa.Controller.toggle('content');
    };
    this.pause = function () { started = false; cancelInfo(); focusedFile = null; };
    this.stop = this.pause;
    this.render = function () { return screen; };
    this.destroy = function () {
      clearInterval(companionTimer);
      window.removeEventListener('focus', refreshOnReturn);
      document.removeEventListener('visibilitychange', refreshOnReturn);
      requestId++;
      cancelInfo();
      scroll.destroy();
      screen.remove();
    };
  }

  function showFolder(nas, path, title) {
    if (!window.__qnap_syno_test_component_registered) {
      Lampa.Component.add('qnap_syno_test_browser', LanMediaBrowser);
      window.__qnap_syno_test_component_registered = true;
    }

    Lampa.Activity.push({
      url: '',
      title: 'QNAP TS-462',
      component: 'qnap_syno_test_browser',
      nas: nas,
      qnapRoute: nas.mode,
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
        mode: route.mode,
        routeLabel: route.label || route.host
      };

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

        storageSet('qnap_last_route', route.mode);
        showFolder(target, SHARE_PATH, 'Public');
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
      title: 'Ключ kinopoiskapiunofficial.tech',
      value: kpApiKey,
      free: true,
      nosave: true,
      nomic: true,
      password: true
    }, function (value) {
      var key = String(value || '').trim();
      if (key !== kpApiKey) {
        factBlockedUntil = 0;
        factBlockedError = '';
        storageSet('qnap_kp_block_until', 0);
      }
      kpApiKey = key || DEFAULT_KP_API_KEY;
      storageSet(KP_API_KEY_STORAGE, key);
      showMenu();
    });
  }

  function additionalSettings() {
    function menu(title,items,back) {
      Lampa.Select.show({title:title,items:items,onSelect:function(item){
        if(item && typeof item.action === 'function') item.action();
      },onBack:back});
    }
    function toggle(title,key,defaultValue) {
      return {title:title,checkbox:true,checked:storageGet(key,defaultValue) === true,
        onCheck:function(item){storageSet(key,!!item.checked);}};
    }
    function connection() {
      menu('QNAP — подключение',[
        {title:'Режим подключения',subtitle:savedChoice(CONNECTION_MODE_KEY,CONNECTION_MODES).title,
          action:function(){selectChoice('Подключение к QNAP',CONNECTION_MODE_KEY,CONNECTION_MODES,connection);}},
        {title:'Сохранять пароль',checkbox:true,checked:rememberPassword,onCheck:function(item){
          rememberPassword=!!item.checked; storageSet(REMEMBER_KEY,rememberPassword);
          if(rememberPassword){persistPassword();}else storageSet(PASSWORD_KEY,'');
        }},
        {title:'Ключ MediaInfo и прогресса',subtitle:mediaInfoApiKey?'Сохранён':'Не задан',
          action:function(){editMediaInfoKey(connection);}}
      ],show);
    }
    function appearance() {
      menu('QNAP — интерфейс',[
        toggle('Общий кэш постеров на QNAP','qnap_poster_cache_enabled',true),
        toggle('Автозагрузка MediaInfo при выборе фильма','qnap_auto_probe',true),
        {title:'Задержка MediaInfo',subtitle:mediaInfoDelay+' сек.',action:function(){editMediaInfoDelay(appearance);}},
        {title:'Скрытые папки',subtitle:String(hiddenFolders().length),action:function(){restoreHiddenFolders(appearance);}}
      ],show);
    }
    function kinopoisk() {
      menu('QNAP — Кинопоиск',[
        {title:'Ключ API Кинопоиска',subtitle:kpApiKey?'Сохранён':'Не задан',action:function(){editKpApiKey(kinopoisk);}},
        {title:'Параметры кэша и запросов',action:function(){kpOptimizationSettings(kinopoisk);}}
      ],show);
    }
    function diagnose() {
      var jobs=[
        {title:'MediaInfo / сервер',url:MEDIA_INFO_HOST+'/health?'+encodeQuery({key:mediaInfoApiKey})},
        {title:'Прогресс',url:MEDIA_INFO_HOST+'/progress/history?'+encodeQuery({key:mediaInfoApiKey,paths:'[]'})},
        {title:'Кэш постеров',url:'http://192.168.1.62:8789/health'}
      ], results=[], index=0;
      function next() {
        if(index>=jobs.length){menu('QNAP — диагностика',results.concat([{title:'Повторить проверку',action:diagnose}]),show);return;}
        var job=jobs[index++],done=false,timer=setTimeout(function(){finish(null);},3500);
        function finish(raw){if(done)return;done=true;clearTimeout(timer);var ok=false;
          try{var reply=typeof raw==='string'?parseJson(raw):raw;ok=!!reply&&reply.ok===true&&(job.title!=='Прогресс'||Array.isArray(reply.rows));}catch(e){}
          results.push({title:job.title,subtitle:ok?'Работает':'Недоступен / проверь настройки'});next();
        }
        try{
          if(Lampa.Reguest){var net=new Lampa.Reguest();net.timeout(3000);net.native(job.url,finish,function(){finish(null);},null,{dataType:'text'});}
          else $.ajax({url:job.url,dataType:'text',timeout:3000}).done(finish).fail(function(){finish(null);});
        }catch(e){finish(null);}
      }
      next();
    }
    function show() {
      menu('QNAP — настройки',[
        {title:'Подключение',subtitle:'LAN, HTTPS, пароль и ключ',action:connection},
        {title:'Интерфейс',subtitle:'Постеры, MediaInfo и папки',action:appearance},
        {title:'Кинопоиск и кэш',action:kinopoisk},
        {title:'Диагностика сервисов',action:diagnose}
      ],mainMenu);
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
          title: 'Настройки',
          action: additionalSettings
        }
      ],
      onSelect: function (item) { if (item && item.action) item.action(); },
      onBack: function () { Lampa.Controller.toggle('menu'); }
    });
  }

  var testMenuItem, testMenuObserver;
  function addButton(attempt) {
    attempt = attempt || 0;
    var menu = document.querySelector('.menu');
    if (!menu || !menu.querySelector('.menu__list') || !window.$) {
      if (attempt < 40) setTimeout(function () { addButton(attempt + 1); }, 400);
      return;
    }
    function position() {
      var items = menu.querySelectorAll('.menu__item');
      var main;
      for (var i = 0; i < items.length; i++) {
        var label = items[i].querySelector('.menu__text');
        if (items[i] !== testMenuItem[0] && label && label.textContent.trim() === 'QNAP TS-462') { main = items[i]; break; }
      }
      if (main) {
        if (main.nextSibling !== testMenuItem[0]) main.parentNode.insertBefore(testMenuItem[0], main.nextSibling);
      } else if (!menu.contains(testMenuItem[0])) {
        var list = menu.querySelector('.menu__list');
        if (list) list.appendChild(testMenuItem[0]);
      }
    }
    if (!testMenuItem) {
      testMenuItem = $('<li class="menu__item selector qnap-syno-test-menu"></li>');
      testMenuItem.append($('<div class="menu__ico"></div>').html('<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7.5 7v10M12 7v10M16.5 7v10"/><path d="M5.5 17h1m4.5 0h1m4.5 0h1"/></svg>'));
      testMenuItem.append($('<div class="menu__text"></div>').text('QNAP TS-462'));
      testMenuItem.on('hover:enter', mainMenu);
    }
    position();
    if (!testMenuObserver && window.MutationObserver) {
      testMenuObserver = new window.MutationObserver(position);
      testMenuObserver.observe(menu, { childList: true, subtree: true });
    }
  }

  function init() {
    refreshSavedSettings();
    installPlaybackCheckpoints();
    ['timeupdate', 'pause', 'ended'].forEach(function (event) {
      document.addEventListener(event, recordVideoPosition, true);
    });
    if (Lampa.Storage && Lampa.Storage.listener && typeof Lampa.Storage.listener.follow === 'function' && !window.__qnap_syno_test_storage_listener) {
      Lampa.Storage.listener.follow('change', function (event) {
        if (!event) return;
        if (event.name === REMEMBER_KEY) rememberPassword = event.value === true;
        if (event.name === PASSWORD_KEY && rememberPassword) qnapPassword = String(event.value || '');
      });
      window.__qnap_syno_test_storage_listener = true;
    }
    addStyles();
    if (Lampa.Component && typeof Lampa.Component.add === 'function' && !window.__qnap_syno_test_component_registered) {
      Lampa.Component.add('qnap_syno_test_browser', LanMediaBrowser);
      window.__qnap_syno_test_component_registered = true;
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
