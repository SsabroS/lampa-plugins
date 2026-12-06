(function () {
  'use strict';

  var Lampa = window.Lampa;
  var $ = window.jQuery || window.$;
  if (!Lampa || !$ || window.__syno_ds118_plugin) return;
  window.__syno_ds118_plugin = true;

  var TITLE = 'Syno DS118';
  var ADDRESS_KEY = 'syno_ds118_local_address';
  var SAVE_PASSWORD_KEY = 'syno_ds118_save_password';
  var CREDENTIAL_KEY = 'syno_ds118_credentials';
  var INFO_ENABLED_KEY = 'syno_ds118_media_info';
  var INFO_DELAY_KEY = 'syno_ds118_media_info_delay';
  var INFO_DELAYS = [1, 2, 3, 5, 7, 10];
  var DEFAULT_ORIGIN = 'http://192.168.1.118:5000';
  var COMPONENT = 'syno_ds118_library';
  var VIDEO_ROOT = '/video';
  var AUTH = 'SYNO.API.Auth';
  var LIST = 'SYNO.FileStation.List';
  var DOWNLOAD = 'SYNO.FileStation.Download';
  var VIDEO = /\.(mkv|mp4|m4v|avi|mov|mpg|mpeg|m2ts|mts|ts|wmv|webm|flv|vob|ogv|3gp)$/i;
  var PAGE_SIZE = 200;
  var origin = savedOrigin() || DEFAULT_ORIGIN;
  var apis;
  var session;
  var account = '';
  var mediaEngine;
  var mediaQueue;
  var mediaCache = [];
  var menuItem;
  var menuObserver;
  var componentRegistered = false;

  function normalizeOrigin(value) {
    var match = /^(?:(https?):\/\/)?(\d{1,3}(?:\.\d{1,3}){3})(?::(\d{1,5}))?\/?$/i.exec(String(value || '').trim());
    if (!match) return '';
    var ip = match[2].split('.').map(Number);
    if (ip.some(function (part) { return part > 255; })) return '';
    if (!(ip[0] === 10 || (ip[0] === 192 && ip[1] === 168) ||
        (ip[0] === 172 && ip[1] >= 16 && ip[1] <= 31))) return '';
    var scheme = (match[1] || 'http').toLowerCase();
    var port = match[3] ? Number(match[3]) : (scheme === 'https' ? 5001 : 5000);
    if (port < 1 || port > 65535) return '';
    return scheme + '://' + ip.join('.') + ':' + port;
  }

  function setting(key, fallback) {
    try {
      return Lampa.Storage.get(key, fallback);
    } catch (e) {
      return fallback;
    }
  }

  function saveSetting(key, value) {
    try {
      Lampa.Storage.set(key, value);
      return true;
    } catch (e) {
      Lampa.Noty.show('Не удалось сохранить настройку Syno.');
      return false;
    }
  }

  function savedOrigin() {
    return normalizeOrigin(setting(ADDRESS_KEY, ''));
  }

  function rememberedLogin() {
    if (setting(SAVE_PASSWORD_KEY, false) !== true) return null;
    var credentials = setting(CREDENTIAL_KEY, null);
    return credentials && credentials.origin === origin && typeof credentials.user === 'string' &&
      credentials.user && typeof credentials.password === 'string' && credentials.password ? credentials : null;
  }

  function mediaInfoEnabled() {
    return setting(INFO_ENABLED_KEY, true) !== false;
  }

  function mediaInfoDelay() {
    var value = Number(setting(INFO_DELAY_KEY, 2));
    return INFO_DELAYS.indexOf(value) === -1 ? 2 : value;
  }

  function editAddress(onReady) {
    prompt('Локальный IP или адрес DSM', origin, false, function (value) {
      var next = normalizeOrigin(value);
      if (!next) {
        Lampa.Noty.show('Введи локальный IP Synology или его адрес DSM.');
        return;
      }
      if (origin !== next) {
        origin = next;
        apis = null;
        session = null;
        account = '';
        mediaCache = [];
        saveSetting(CREDENTIAL_KEY, '');
        saveSetting(ADDRESS_KEY, origin);
      }
      onReady();
    });
  }

  function encode(params) {
    return Object.keys(params).map(function (key) {
      return encodeURIComponent(key) + '=' + encodeURIComponent(params[key]);
    }).join('&');
  }

  function errorMessage(error) {
    var messages = {
      105: 'У этой учётной записи нет доступа к File Station.',
      106: 'Сессия DSM закончилась. Войди снова.',
      107: 'Сессия DSM закончилась. Войди снова.',
      119: 'Сессия DSM закончилась. Войди снова.'
    };
    var authMessages = {
      400: 'DSM отклонил имя пользователя или пароль.',
      401: 'Учётная запись DSM отключена.',
      402: 'У этой учётной записи нет доступа к File Station.',
      403: 'DSM требует код двухфакторной проверки.',
      404: 'DSM отклонил код двухфакторной проверки.'
    };
    return messages[error.code] || (error.api === AUTH && authMessages[error.code]) || error.message;
  }

  function request(path, params, post, callback) {
    var host = origin;
    var url = host + '/webapi/' + path;
    var body = post ? encode(params) : null;
    if (!post) url += '?' + encode(params);

    var completed = false;
    function finish(error, data) {
      if (completed || host !== origin) return;
      completed = true;
      callback(error, data);
    }

    function reject() {
      finish(new Error('Не удалось связаться с DSM по локальной сети.'));
    }

    function accept(reply) {
      if (typeof reply === 'string') {
        try {
          reply = JSON.parse(reply.replace(/^\uFEFF/, ''));
        } catch (e) {
          finish(new Error('DSM отправил ответ в неизвестном формате.'));
          return;
        }
      }
      if (!reply || reply.success !== true) {
        var code = Number(reply && reply.error && reply.error.code) || 0;
        var error = new Error('Ошибка DSM' + (code ? ' (код ' + code + ')' : '.'));
        error.code = code;
        finish(error);
        return;
      }
      finish(null, reply.data);
    }

    var network = typeof Lampa.Reguest === 'function' ? new Lampa.Reguest() : null;
    if (network && typeof network.native === 'function') {
      if (typeof network.timeout === 'function') network.timeout(12000);
      network.native(url, accept, reject, body, { dataType: 'json' });
      return;
    }
    $.ajax({ url: url, type: post ? 'POST' : 'GET', data: body, dataType: 'json', timeout: 12000 })
      .done(accept).fail(reject);
  }

  function discover(callback) {
    if (apis) {
      callback(null);
      return;
    }

    request('query.cgi', {
      api: 'SYNO.API.Info',
      version: 1,
      method: 'query',
      query: [AUTH, LIST, DOWNLOAD].join(',')
    }, false, function (error, data) {
      if (error) {
        callback(error);
        return;
      }

      var result = {};
      var required = [[AUTH, 6, 3], [LIST, 2, 1], [DOWNLOAD, 2, 2]];
      for (var index = 0; index < required.length; index++) {
        var spec = required[index];
        var info = data && data[spec[0]];
        var version = info && Math.min(spec[1], Number(info.maxVersion));
        if (!info || !/^(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.cgi$/i.test(info.path) ||
            !(version >= Math.max(spec[2], Number(info.minVersion)))) {
          callback(new Error('Недоступен API ' + spec[0] + '. Проверь File Station в DSM.'));
          return;
        }
        result[spec[0]] = { path: info.path, version: version, json: info.requestFormat === 'JSON' };
      }
      apis = result;
      callback(null);
    });
  }

  function parameters(api, method, args, current) {
    var params = { api: api, method: method, version: apis[api].version };
    Object.keys(args).forEach(function (key) {
      params[key] = args[key];
    });
    if (current) {
      params._sid = current.sid;
      if (current.token) params.SynoToken = current.token;
    }
    return params;
  }

  function call(api, method, args, current, post, callback) {
    request(apis[api].path, parameters(api, method, args, current), post, function (error, data) {
      if (error) error.api = api;
      if (error && current && current === session && [106, 107, 119].indexOf(error.code) !== -1) {
        session = null;
      }
      callback(error, data);
    });
  }

  function valueFor(api, value) {
    return apis[api].json ? JSON.stringify(value) : value;
  }

  function isVideoPath(path) {
    return typeof path === 'string' &&
      (path === VIDEO_ROOT || path.indexOf(VIDEO_ROOT + '/') === 0) &&
      !/(?:^|\/)\.{1,2}(?:\/|$)/.test(path);
  }

  function readFolder(path, isCurrent, callback) {
    if (!isVideoPath(path)) {
      callback(new Error('Доступна только папка video.'));
      return;
    }
    var current = session;
    var entries = [];
    var seen = Object.create(null);

    function page(offset) {
      var args = {
        folder_path: valueFor(LIST, path),
        additional: JSON.stringify(['size', 'time']),
        offset: offset,
        limit: PAGE_SIZE
      };

      call(LIST, 'list', args, current, false, function (error, data) {
        if (!isCurrent()) return;
        if (error) {
          callback(error);
          return;
        }
        var rows = data && data.files;
        var total = data && data.total;
        var next = offset + (Array.isArray(rows) ? rows.length : 0);
        if (!Array.isArray(rows) || (data.offset != null && Number(data.offset) !== offset) ||
            (!rows.length && total != null && Number(total) > offset)) {
          callback(new Error('DSM вернул неполный список папок или файлов.'));
          return;
        }

        var added = 0;
        rows.forEach(function (row) {
          if (!row || typeof row.path !== 'string' || row.path.charAt(0) !== '/' ||
              typeof row.name !== 'string' || !row.name || seen[row.path]) return;
          seen[row.path] = true;
          added++;
          if (!isVideoPath(row.path) || row.path === path) return;
          if (row.isdir === true || VIDEO.test(row.name)) {
            var additional = row.additional || {};
            entries.push({
              title: row.name,
              path: row.path,
              folder: row.isdir === true,
              size: Number(additional.size) || 0,
              modified: Number(additional.time && additional.time.mtime) || 0
            });
          }
        });
        if (rows.length && !added) {
          callback(new Error('DSM повторил страницу списка.'));
          return;
        }
        if (total == null ? rows.length >= PAGE_SIZE : next < Number(total)) {
          page(next);
          return;
        }
        callback(null, entries);
      });
    }

    page(0);
  }

  function prompt(title, value, secret, callback) {
    Lampa.Input.edit({
      title: title, value: value, free: true, nomic: true, nosave: true, password: secret
    }, function (result) {
      if (typeof result === 'string' && result.length) callback(result);
    });
  }

  function signIn(isCurrent, onReady, onError) {
    var host = origin;
    function stillOpen() { return isCurrent() && host === origin; }
    discover(function (error) {
      if (!stillOpen()) return;
      if (error) {
        onError(error);
        return;
      }
      var saved = rememberedLogin();
      if (saved) {
        authenticate(saved.user, saved.password, '');
      } else {
        prompt('Имя пользователя DSM', account, false, function (username) {
          username = username.trim();
          if (!username || !stillOpen()) return;
          prompt('Пароль DSM', '', true, function (password) {
            authenticate(username, password, '');
          });
        });
      }
    });

    function authenticate(username, password, otp) {
      if (!stillOpen()) return;
      var args = { account: username, passwd: password, session: 'FileStation', format: 'sid' };
      if (apis[AUTH].version >= 6) args.enable_syno_token = 'yes';
      if (otp) args.otp_code = otp;
      call(AUTH, 'login', args, null, true, function (error, data) {
        if (!stillOpen()) return;
        if (error && error.code === 403 && !otp) {
          prompt('Код двухфакторной проверки DSM', '', true, function (code) {
            if (code.trim()) authenticate(username, password, code.trim());
          });
          return;
        }
        if (error || !data || typeof data.sid !== 'string' || !data.sid) {
          if (error && error.code === 400 && rememberedLogin()) saveSetting(CREDENTIAL_KEY, '');
          onError(error || new Error('DSM не выдал сессию File Station.'));
          return;
        }
        account = username;
        session = { sid: data.sid, token: data.synotoken || '' };
        if (setting(SAVE_PASSWORD_KEY, false) === true) {
          saveSetting(CREDENTIAL_KEY, { origin: origin, user: username, password: password });
        }
        onReady();
      });
    }
  }

  function changeAccount() {
    var current = session;
    session = null;
    mediaCache = [];
    saveSetting(CREDENTIAL_KEY, '');
    if (current) {
      call(AUTH, 'logout', { session: 'FileStation' }, current, true, function () {});
    }
  }

  function videoTitle(entry) {
    return entry.title.replace(/\.[^.]+$/, '');
  }

  function mediaUrl(entry) {
    if (!session || !isVideoPath(entry.path) || entry.path === VIDEO_ROOT) return '';
    var params = parameters(DOWNLOAD, 'download', {
      path: JSON.stringify([entry.path]),
      mode: valueFor(DOWNLOAD, 'open')
    }, session);
    return origin + '/webapi/' + apis[DOWNLOAD].path + '?' + encode(params);
  }

  function timelineFor(entry) {
    if (!Lampa.Timeline || typeof Lampa.Timeline.view !== 'function' ||
        !Lampa.Utils || typeof Lampa.Utils.hash !== 'function') return null;
    return Lampa.Timeline.view(Lampa.Utils.hash('syno-ds118|' + origin + '|' + entry.path));
  }

  function viewedPercent(timeline) {
    if (!timeline) return 0;
    var duration = Number(timeline.duration);
    var time = Number(timeline.time);
    var percent = Number(timeline.percent) || (duration > 0 && time > 0 ? time / duration * 100 : 0);
    return isFinite(percent) ? Math.round(Math.max(0, Math.min(100, percent))) : 0;
  }

  function installPlaybackCheckpoints() {
    var events = Lampa.Player && Lampa.Player.listener;
    if (!events || typeof events.follow !== 'function' || window.__syno_ds118_checkpoints) return;
    window.__syno_ds118_checkpoints = true;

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
      if (!item || !item.synoDs118Playback || !item.timeline || typeof item.timeline.handler !== 'function') return;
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

  function play(entry) {
    var url = mediaUrl(entry);
    if (!url) return;
    var video = { title: videoTitle(entry), url: url, synoDs118Playback: true };
    var timeline = timelineFor(entry);
    if (timeline) video.timeline = timeline;
    Lampa.Player.play(video);
  }

  var MEDIA_CDN = 'https://cdn.jsdelivr.net/npm/mediainfo.js@0.1.9/dist/';
  var MEDIA_CHUNK = 256 * 1024;
  var MEDIA_BUDGET = 8 * 1024 * 1024;

  function getMediaEngine() {
    if (!mediaEngine) {
      mediaEngine = new Promise(function (resolve, reject) {
        if (!window.WebAssembly) {
          reject(new Error('На этом устройстве MediaInfo недоступен.'));
          return;
        }
        var script = document.createElement('script');
        var timer = setTimeout(function () {
          script.onload = script.onerror = null;
          if (script.parentNode) script.parentNode.removeChild(script);
          reject(new Error('MediaInfo не загрузился.'));
        }, 15000);
        script.src = MEDIA_CDN + 'mediainfo.min.js';
        script.integrity = 'sha384-3wBBR+m3qqdyYlhfLgnRhgNYCru/D/B3R1Jrd2kVFKGUdstcvRDnT7mXpHNiApAj';
        script.crossOrigin = 'anonymous';
        script.onload = function () {
          var factory = window.MediaInfo;
          if (typeof factory !== 'function') {
            clearTimeout(timer);
            reject(new Error('MediaInfo не загрузился.'));
            return;
          }
          Promise.resolve().then(function () {
            return factory({
              format: 'object',
              chunkSize: MEDIA_CHUNK,
              coverData: false,
              locateFile: function () { return MEDIA_CDN + 'MediaInfoModule.wasm'; }
            });
          }).then(function (engine) {
            clearTimeout(timer);
            resolve(engine);
          }, function () {
            clearTimeout(timer);
            reject(new Error('Не удалось запустить MediaInfo на этом устройстве.'));
          });
        };
        script.onerror = function () {
          clearTimeout(timer);
          reject(new Error('Не удалось загрузить MediaInfo.'));
        };
        document.head.appendChild(script);
      }).catch(function (error) {
        mediaEngine = null;
        throw error;
      });
    }
    return mediaEngine;
  }

  function readBytes(url, offset, length, state) {
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      state.xhr = xhr;
      var end = offset + length - 1;
      function done(error, bytes) {
        state.xhr = null;
        xhr.onreadystatechange = xhr.onload = xhr.onerror = xhr.onabort = xhr.ontimeout = null;
        if (error) reject(error);
        else resolve(bytes);
      }
      xhr.open('GET', url, true);
      xhr.timeout = 8000;
      xhr.responseType = 'arraybuffer';
      xhr.setRequestHeader('Range', 'bytes=' + offset + '-' + end);
      xhr.onreadystatechange = function () {
        if (xhr.readyState === 2 && xhr.status && xhr.status !== 206) {
          var error = xhr.status === 200
            ? new Error('DSM не отдаёт видео по частям.')
            : new Error('DSM не открыл видео для MediaInfo.');
          done(error);
          xhr.abort();
        }
      };
      xhr.onload = function () {
        var range = xhr.getResponseHeader('Content-Range');
        var validRange = !range || new RegExp('^bytes ' + offset + '-' + end + '/(?:[0-9]+|\\*)$', 'i').test(range);
        if (xhr.status !== 206 || !validRange || !xhr.response || xhr.response.byteLength !== length) {
          done(new Error('DSM вернул неверный фрагмент видео.'));
          return;
        }
        done(null, new Uint8Array(xhr.response));
      };
      xhr.onerror = xhr.ontimeout = function () {
        done(new Error('Не удалось прочитать видео для MediaInfo.'));
      };
      xhr.onabort = function () { done(new Error('Чтение прервано.')); };
      try {
        xhr.send();
      } catch (error) {
        done(new Error('Не удалось прочитать видео для MediaInfo.'));
      }
    });
  }

  function inspectMedia(entry, state) {
    var url = mediaUrl(entry);
    var cacheKey = [origin, entry.path, entry.size, entry.modified].join('|');
    if (!url || !entry.size) return Promise.reject(new Error('DSM не сообщил размер видео.'));
    var cached = mediaCache.filter(function (item) { return item.key === cacheKey; })[0];
    if (cached) return Promise.resolve(cached.rows);

    function active() {
      if (state.cancelled) throw new Error('Чтение прервано.');
    }

    var job = (mediaQueue || Promise.resolve()).then(function () {
      active();
      return getMediaEngine().then(function (engine) {
        active();
        var bytesRead = 0;
        if (typeof engine.reset === 'function') engine.reset();
        return engine.analyzeData(function () { return entry.size; }, function (amount, offset) {
          active();
          var length = Math.min(amount, entry.size - offset, MEDIA_BUDGET - bytesRead);
          // An empty chunk tells MediaInfo to finalize with the metadata it has already parsed.
          if (length <= 0) return new Uint8Array(0);
          bytesRead += length;
          return readBytes(url, offset, length, state);
        }).catch(function (error) {
          engine.close();
          mediaEngine = null;
          throw error;
        });
      });
    }).then(function (result) {
      active();
      var rows = describeMedia(result);
      if (!rows.length) throw new Error('В этом файле не удалось прочитать дорожки.');
      mediaCache.push({ key: cacheKey, rows: rows });
      if (mediaCache.length > 40) mediaCache.shift();
      return rows;
    });

    mediaQueue = job.catch(function () {});
    return job;
  }

  function sizeLabel(bytes) {
    if (!bytes) return '';
    if (bytes >= 1073741824) return (bytes / 1073741824).toFixed(2) + ' ГБ';
    if (bytes >= 1048576) return (bytes / 1048576).toFixed(1) + ' МБ';
    return (bytes / 1024).toFixed(1) + ' КБ';
  }

  function durationLabel(value) {
    var seconds = Math.round(Number(value));
    if (!(seconds > 0) || !isFinite(seconds)) return '';
    var parts = [Math.floor(seconds / 60) % 60, seconds % 60].map(function (n) {
      return ('0' + n).slice(-2);
    });
    if (seconds >= 3600) parts.unshift(Math.floor(seconds / 3600));
    return parts.join(':');
  }

  function bitrateLabel(value) {
    var rate = Number(value);
    if (!(rate > 0) || !isFinite(rate)) return '';
    return rate >= 1000000 ? (rate / 1000000).toFixed(1) + ' Мбит/с' : Math.round(rate / 1000) + ' кбит/с';
  }

  function describeMedia(result) {
    var tracks = result && result.media && result.media.track;
    if (!Array.isArray(tracks)) return [];
    var rows = [];
    var audio = 0;
    var subtitles = 0;
    function add(label, values) {
      var text = values.filter(Boolean).join(' · ');
      if (text) rows.push([label, text]);
    }
    tracks.forEach(function (track) {
      switch (track['@type']) {
        case 'General':
          add('Файл', [track.Format, durationLabel(track.Duration), bitrateLabel(track.OverallBitRate)]);
          break;
        case 'Video':
          var dimensions = track.Width && track.Height ? track.Width + '×' + track.Height : '';
          var fps = Number(track.FrameRate);
          add('Видео', [
            dimensions, track.Format, track.Format_Profile,
            fps > 0 ? String(Math.round(fps * 100) / 100) + ' к/с' : '',
            track.HDR_Format_Commercial || track.HDR_Format, bitrateLabel(track.BitRate)
          ]);
          break;
        case 'Audio':
          audio++;
          if (audio <= 4) add('Аудио ' + audio, [
            track.Language, track.Format_Commercial_IfAny || track.Format,
            track.Channels ? track.Channels + ' кан.' : '', track.Title, bitrateLabel(track.BitRate)
          ]);
          break;
        case 'Text':
          subtitles++;
          if (subtitles <= 4) add('Субтитры ' + subtitles, [track.Language, track.Format, track.Title]);
          break;
      }
    });
    if (audio > 4) rows.push(['Аудио', 'Ещё дорожек: ' + (audio - 4)]);
    if (subtitles > 4) rows.push(['Субтитры', 'Ещё дорожек: ' + (subtitles - 4)]);
    return rows;
  }

  var POSTER_KEY = 'syno_ds118_poster_cache';
  var posterCache;
  var posterRequests = Object.create(null);

  function cleanMediaName(filename, path) {
    var raw = String(filename || '').replace(/\.[^.]+$/, '');
    var normalized = raw.replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim();
    var tvMatch = normalized.match(/^(.*?)(?:\s|[-_.])(?:S\d{1,2}\s*E\d{1,3}|\d{1,2}x\d{1,3})\b/i);
    var isTv = !!tvMatch || /(?:season|series|сезон|серия|сериал)/i.test(String(path || ''));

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

  function matchPoster(result, parsed) {
    var wanted = normalizeTitle(parsed.query);
    var best = { score: 0, path: '' };
    ['movie', 'tv'].forEach(function (type) {
      var group = result && result[type];
      var rows = group && Array.isArray(group.results) ? group.results : [];
      rows.forEach(function (item) {
        if (!item || !item.poster_path) return;
        var titles = [item.title || item.name, item.original_title || item.original_name].map(normalizeTitle);
        var exact = titles.indexOf(wanted) !== -1;
        var near = wanted.length >= 4 && titles.some(function (title) {
          return title.length >= 4 && ((' ' + title + ' ').indexOf(' ' + wanted + ' ') >= 0 ||
            (' ' + wanted + ' ').indexOf(' ' + title + ' ') >= 0);
        });
        if (!exact && !near) return;
        var score = (exact ? 20 : 10) + (type === parsed.type ? 5 : 0);
        var year = String(item.release_date || item.first_air_date || '').slice(0, 4);
        if (parsed.year && year) score += year === parsed.year ? 12 : -8;
        if (score > best.score) best = { score: score, path: item.poster_path };
      });
    });
    return best.path;
  }

  function findPoster(entry, callback) {
    if (!Lampa.Api || typeof Lampa.Api.img !== 'function') {
      callback('');
      return;
    }
    var parsed = cleanMediaName(entry.title, entry.path);
    if (!normalizeTitle(parsed.query)) {
      callback('');
      return;
    }
    if (!posterCache) {
      posterCache = setting(POSTER_KEY, {});
      if (!posterCache || typeof posterCache !== 'object' || Array.isArray(posterCache)) posterCache = {};
    }
    var key = [parsed.type, normalizeTitle(parsed.query), parsed.year].join('|');
    var cached = posterCache[key];
    if (cached && Date.now() - cached.savedAt < (cached.path ? 2592000000 : 1200000)) {
      callback(cached.path);
      return;
    }
    if (posterRequests[key]) {
      posterRequests[key].push(callback);
      return;
    }

    posterRequests[key] = [callback];
    var done = false;
    var timer = setTimeout(function () { finish(''); }, 9500);
    function finish(path) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      var callbacks = posterRequests[key];
      delete posterRequests[key];
      posterCache[key] = { path: path, savedAt: Date.now() };
      var keys = Object.keys(posterCache);
      if (keys.length > 250) {
        keys.sort(function (left, right) { return posterCache[left].savedAt - posterCache[right].savedAt; });
        keys.slice(0, keys.length - 250).forEach(function (old) { delete posterCache[old]; });
      }
      try { Lampa.Storage.set(POSTER_KEY, posterCache); } catch (e) {}
      callbacks.forEach(function (notify) { notify(path); });
    }

    try {
      var tmdb = Lampa.Api.sources && Lampa.Api.sources.tmdb;
      if (tmdb && typeof tmdb.get === 'function') {
        tmdb.get('search/' + parsed.type, { query: parsed.query }, function (result) {
          var grouped = {};
          grouped[parsed.type] = result;
          finish(matchPoster(grouped, parsed));
        }, function () { finish(''); }, { life: 60 * 24 });
      } else if (typeof Lampa.Api.search === 'function') {
        Lampa.Api.search({ query: parsed.query }, function (result) { finish(matchPoster(result, parsed)); });
      } else {
        finish('');
      }
    } catch (e) {
      finish('');
    }
  }

  function addStyles() {
    if (document.getElementById('syno-ds118-css')) return;
    var style = document.createElement('style');
    style.id = 'syno-ds118-css';
    style.textContent = [
      '.syno-ds118{position:relative;width:100%;height:100%;overflow:hidden;background:#0e1621;color:#eef3f8}',
      '.syno-ds118__top{position:relative;box-sizing:border-box;height:3em;border-bottom:1px solid #253347}',
      '.syno-ds118__head{box-sizing:border-box;display:block;padding:0 13em 0 1em;line-height:2.63;font-size:1.14em;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.syno-ds118__controls{position:absolute;right:1em;top:.4em;white-space:nowrap}',
      '.syno-ds118__scroll{box-sizing:border-box;width:100%;max-width:100%}',
      '.syno-ds118--info .syno-ds118__scroll{width:70%;max-width:70%}',
      '.syno-ds118__body{box-sizing:border-box;width:100%;padding:.55em .88em 2em}',
      '.syno-ds118__actions{display:block;margin:.25em .35em .55em}',
      '.syno-ds118__action{display:inline-block;vertical-align:middle;box-sizing:border-box;margin:0 .4em 0 0;padding:0 .7em;border-radius:.45em;background:#23344a;font-size:.82em;height:2.55em;min-height:0;max-height:2.55em;line-height:2.55em;white-space:nowrap}',
      '.syno-ds118__controls .syno-ds118__action:last-child{margin-right:0}',
      '.syno-ds118__action .syno-ds118__icon{display:inline-block;vertical-align:middle;width:1em;height:1em;margin-right:.4em}',
      '.syno-ds118__section{margin:.6em .35em .45em;color:#b9c8d9;font-size:.85em;font-weight:600}',
      '.syno-ds118__tiles{display:block;width:100%}',
      '.syno-ds118__tile{display:inline-block;vertical-align:top;width:16.666%;box-sizing:border-box;padding:.38em;min-width:0}',
      '.syno-ds118--info .syno-ds118__tile{width:20%}',
      '.syno-ds118__card{position:relative;box-sizing:border-box;border-radius:.58em;background:#1b2b3d;border:1px solid #304159;overflow:hidden}',
      '.syno-ds118__tile--video .syno-ds118__card{background:#171f36;border-color:#303954}',
      '.syno-ds118__poster{position:relative;height:0;padding-bottom:132%;overflow:hidden;background:#202e48}',
      '.syno-ds118__poster .syno-ds118__icon{position:absolute;top:50%;left:50%;width:2em;height:2em;transform:translate(-50%,-50%)}',
      '.syno-ds118__tile--folder .syno-ds118__poster{background:linear-gradient(150deg,#274764,#18283c)}',
      '.syno-ds118__tile--folder .syno-ds118__poster .syno-ds118__icon{width:2.55em;height:2.55em}',
      '.syno-ds118__poster img{display:none;position:absolute;top:0;left:0;width:100%;height:100%;object-fit:cover}',
      '.syno-ds118__poster.is-loaded img{display:block}',
      '.syno-ds118__card .syno-ds118__title{margin:.5em .6em .45em;min-height:2.5em}',
      '.syno-ds118__tile.focus .syno-ds118__card,.syno-ds118__action.focus{background:#214b69;box-shadow:0 0 0 .13em #93dbff;color:#fff}',
      '.syno-ds118__icon{display:block;width:1.46em;height:1.46em;line-height:0;color:#9edbfa}',
      '.syno-ds118__icon svg{display:block;width:100%;height:100%}',
      '.syno-ds118__title{display:block;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;max-height:2.5em;word-wrap:break-word;line-height:1.25;font-size:.85em}',
      '.syno-ds118__action .syno-ds118__title{display:inline-block;vertical-align:middle;margin:0;line-height:1.15;font-size:1em;max-height:none}',
      '.syno-ds118__progress{display:block;margin:0 .55em .45em;height:.21em;border-radius:1em;background:#45526d;overflow:hidden}',
      '.syno-ds118__watched{display:block;width:0;height:100%;background:#94dcff}',
      '.syno-ds118__status{padding:.6em .38em;color:#b9c8d9;font-size:.88em}',
      '.syno-ds118__info{display:none;position:absolute;top:3.65em;right:.8em;box-sizing:border-box;width:calc(30% - 1em);max-height:calc(100% - 4.4em);overflow:auto;padding:.85em;background:#172538;border:1px solid #30445e;border-radius:.6em}',
      '.syno-ds118--info .syno-ds118__info{display:block}',
      '.syno-ds118__info-label{color:#a8dafa;font-size:.77em;font-weight:700}',
      '.syno-ds118__info-title{margin:.38em 0 .65em;font-weight:700;font-size:.96em;line-height:1.25;word-break:break-word}',
      '.syno-ds118__info-row{display:flex;align-items:baseline;border-top:1px solid #2b3d54;padding:.34em 0;font-size:.74em;line-height:1.4;overflow-wrap:break-word}',
      '.syno-ds118__info-key{flex:0 0 5.7em;color:#a6c8df;padding-right:.45em}',
      '.syno-ds118__info-value{min-width:0}.syno-ds118__info-message{color:#b9c8d9;font-size:.79em;line-height:1.4;margin:.45em 0}',
      '@media(max-width:1020px){.syno-ds118__card .syno-ds118__title{font-size:.76em;margin:.46em .36em .48em;-webkit-line-clamp:3;min-height:3.75em;max-height:3.75em}}',
      '@media(max-width:900px){.syno-ds118__tile{width:20%}.syno-ds118--info .syno-ds118__tile{width:25%}}',
      '@media(max-width:700px){.syno-ds118__tile{width:33.333%}.syno-ds118--info .syno-ds118__tile{width:50%}.syno-ds118--info .syno-ds118__scroll{width:57%;max-width:57%}.syno-ds118__info{width:calc(43% - .55em);right:.4em;padding:.55em}.syno-ds118__info-row{display:block}.syno-ds118__info-key{display:block}.syno-ds118__body{padding-left:.45em;padding-right:.45em}}'
    ].join('');
    document.head.appendChild(style);
  }

  var ICON_SERVER = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h1m-1 9h1m3-9h6m-6 9h6"/></svg>';
  var ICON_FOLDER = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
  var ICON_PLAY = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="m9 5 11 7-11 7z"/></svg>';

  function Browser() {
    var owner = this;
    var screen = $('<div class="syno-ds118"></div>');
    var top = $('<div class="syno-ds118__top"></div>');
    var heading = $('<div class="syno-ds118__head"></div>');
    var controls = $('<div class="syno-ds118__controls"></div>');
    var body = $('<div class="syno-ds118__body"></div>');
    var info = $('<aside class="syno-ds118__info"></aside>');
    var scroll = new Lampa.Scroll({ mask: true, over: true, nopadding: true });
    var stack = [{ title: 'video', path: VIDEO_ROOT }];
    var requestId = 0;
    var started = false;
    var last = false;
    var fileCards = [];
    var infoTimer = null;
    var activeProbe;
    var focusedFile;

    function status(message) {
      body.append($('<div class="syno-ds118__status"></div>').text(message));
    }

    function refreshFocus() {
      if (started && owner.activity) owner.activity.toggle();
    }

    function cancelInfo() {
      clearTimeout(infoTimer);
      infoTimer = null;
      if (activeProbe) {
        activeProbe.cancelled = true;
        if (activeProbe.xhr) activeProbe.xhr.abort();
        activeProbe = null;
      }
    }

    function showInfo(entry, rows, message) {
      info.empty();
      info.append($('<div class="syno-ds118__info-label"></div>').text('MediaInfo'));
      if (entry) info.append($('<div class="syno-ds118__info-title"></div>').text(videoTitle(entry)));
      if (message) info.append($('<p class="syno-ds118__info-message"></p>').text(message));
      rows.forEach(function (data) {
        var line = $('<div class="syno-ds118__info-row"></div>');
        line.append($('<span class="syno-ds118__info-key"></span>').text(data[0]));
        line.append($('<span class="syno-ds118__info-value"></span>').text(data[1]));
        info.append(line);
      });
    }

    function applyInfoLayout() {
      screen.toggleClass('syno-ds118--info', mediaInfoEnabled() && fileCards.length > 0);
    }

    function focusInfo(entry) {
      if (focusedFile === entry && activeProbe && !activeProbe.cancelled) return;
      focusedFile = entry;
      cancelInfo();
      if (!mediaInfoEnabled() || !fileCards.length) return;
      if (!entry) {
        showInfo(null, [], 'Выбери видео, чтобы увидеть характеристики.');
        return;
      }
      var basic = [];
      var size = sizeLabel(entry.size);
      if (size) basic.push(['Размер', size]);
      var position = timelineFor(entry);
      if (position && viewedPercent(position)) {
        basic.push(['Просмотрено', [durationLabel(position.time), durationLabel(position.duration)].filter(Boolean).join(' / ') ||
          viewedPercent(position) + '%']);
      }
      var probe = { cancelled: false, xhr: null };
      activeProbe = probe;
      showInfo(entry, basic, '');
      infoTimer = setTimeout(function () {
        showInfo(entry, basic, 'Читаю характеристики…');
        inspectMedia(entry, probe).then(function (rows) {
          if (!probe.cancelled) showInfo(entry, basic.concat(rows), '');
        }, function (error) {
          if (!probe.cancelled) showInfo(entry, basic, error.message);
        });
      }, mediaInfoDelay() * 1000);
    }

    function addSelector(item, icon, title, action, entry) {
      var target = entry ? $('<div class="syno-ds118__card"></div>') : item;
      var glyph = $('<span class="syno-ds118__icon"></span>').html(icon);
      var poster = entry ? $('<div class="syno-ds118__poster"></div>').append(glyph) : null;
      target.append(poster || glyph);
      target.append($('<span class="syno-ds118__title"></span>').text(title));
      if (entry) {
        item.append(target);
        if (!entry.folder) {
          var bar = $('<span class="syno-ds118__progress" role="progressbar" aria-label="Просмотрено" aria-valuemin="0" aria-valuemax="100"></span>');
          var fill = $('<span class="syno-ds118__watched"></span>');
          bar.append(fill);
          target.append(bar);
          fileCards.push({ entry: entry, bar: bar, fill: fill, poster: poster });
        }
      }
      item.on('hover:focus', function () {
        last = item[0];
        stack[stack.length - 1].focus = entry ? entry.path : null;
        if (entry) scroll.update(item, true);
        focusInfo(entry && !entry.folder ? entry : null);
      });
      item.on('hover:enter', action);
      return item;
    }

    function updatePlayback() {
      fileCards.forEach(function (card) {
        var percent = viewedPercent(timelineFor(card.entry));
        card.fill.css('width', percent + '%');
        card.bar.attr('aria-valuenow', percent);
      });
    }

    function loadPosters(isCurrent) {
      var cards = fileCards.slice();
      var next = 0;
      var active = 0;

      function loadPoster(card) {
        active++;
        findPoster(card.entry, function (path) {
          active--;
          if (!isCurrent()) return;
          if (path) {
            var url;
            try { url = Lampa.Api.img(path); } catch (e) {}
            if (url) {
              var image = $('<img alt="" loading="lazy" decoding="async">');
              image.on('load', function () { card.poster.addClass('is-loaded'); });
              image.on('error', function () {
                card.poster.removeClass('is-loaded');
                image.remove();
              });
              card.poster.append(image);
              image.attr('src', url);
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

    function resume() {
      applyInfoLayout();
      updatePlayback();
      Lampa.Controller.toggle('content');
    }

    function openSettings() {
      function editDelay() {
        Lampa.Select.show({
          title: 'Задержка MediaInfo',
          items: INFO_DELAYS.map(function (seconds) {
            return { title: seconds + ' сек.', selected: seconds === mediaInfoDelay(), seconds: seconds };
          }),
          onSelect: function (item) {
            if (INFO_DELAYS.indexOf(item.seconds) !== -1) saveSetting(INFO_DELAY_KEY, item.seconds);
            openSettings();
          },
          onBack: openSettings
        });
      }

      Lampa.Select.show({
        title: TITLE + ' — настройки',
        items: [
          {
            title: 'Сохранять пароль',
            checkbox: true,
            checked: setting(SAVE_PASSWORD_KEY, false) === true,
            onCheck: function (item) {
              if (!item.checked && !saveSetting(CREDENTIAL_KEY, '')) return;
              if (saveSetting(SAVE_PASSWORD_KEY, !!item.checked) && item.checked && !rememberedLogin()) {
                Lampa.Noty.show('Пароль сохранится после следующего входа в DSM.');
              }
            }
          },
          {
            title: 'Показывать MediaInfo',
            checkbox: true,
            checked: mediaInfoEnabled(),
            onCheck: function (item) { saveSetting(INFO_ENABLED_KEY, !!item.checked); }
          },
          { title: 'Задержка MediaInfo', subtitle: mediaInfoDelay() + ' сек.', action: editDelay },
          { title: 'Адрес Synology', subtitle: origin, action: function () {
            editAddress(function () {
              stack = [{ title: 'video', path: VIDEO_ROOT }];
              load();
              resume();
            });
          } },
          { title: 'Сменить учётную запись', action: function () {
            changeAccount();
            load(true);
            resume();
          } }
        ],
        onSelect: function (item) { if (item && item.action) item.action(); },
        onBack: resume
      });
    }

    function action(parent, title, icon, callback) {
      parent.append(addSelector($('<div class="syno-ds118__action selector"></div>'), icon, title, callback));
    }

    function toolbar() {
      controls.empty();
      if (stack.length > 1) action(controls, 'Назад', ICON_FOLDER, back);
      action(controls, 'Настройки', ICON_SERVER, openSettings);
    }

    function bodyActions() {
      var tools = $('<div class="syno-ds118__actions"></div>');
      body.append(tools);
      return tools;
    }

    function drawSection(title, entries, folder) {
      if (!entries.length) return;
      body.append($('<div class="syno-ds118__section"></div>').text(title));
      var grid = $('<div class="syno-ds118__tiles"></div>');
      entries.forEach(function (entry) {
        var item = $('<div class="syno-ds118__tile selector"></div>');
        item.addClass(entry.folder ? 'syno-ds118__tile--folder' : 'syno-ds118__tile--video');
        addSelector(item, entry.folder ? ICON_FOLDER : ICON_PLAY, entry.folder ? entry.title : videoTitle(entry), function () {
          if (entry.folder) {
            stack.push({ title: entry.title, path: entry.path });
            load();
          } else {
            play(entry);
          }
        }, entry);
        grid.append(item);
        if (folder.focus === entry.path || !last) last = item[0];
      });
      body.append(grid);
    }

    function load(openSignIn) {
      var id = ++requestId;
      var folder = stack[stack.length - 1];
      last = false;
      focusedFile = null;
      fileCards = [];
      cancelInfo();
      applyInfoLayout();
      body.empty();
      scroll.reset();
      heading.text([TITLE].concat(stack.map(function (part) { return part.title; })).join('  ›  '));
      toolbar();

      function isCurrent() { return id === requestId; }

      function failed(error) {
        last = false;
        body.empty();
        var tools = bodyActions();
        action(tools, session ? 'Повторить' : 'Войти в DSM', ICON_SERVER, function () { load(!session); });
        status(errorMessage(error));
        refreshFocus();
      }

      function read() {
        if (!isCurrent()) return;
        body.empty();
        status('Читаю папку Synology…');
        readFolder(folder.path, isCurrent, function (error, entries) {
          if (error) {
            failed(error);
            return;
          }
          body.empty();
          drawSection('Папки', entries.filter(function (entry) { return entry.folder; }), folder);
          drawSection('Видео', entries.filter(function (entry) { return !entry.folder; }), folder);
          if (!entries.length) status('В папке нет видео или подпапок.');
          updatePlayback();
          applyInfoLayout();
          showInfo(null, [], 'Выбери видео, чтобы увидеть характеристики.');
          refreshFocus();
          loadPosters(isCurrent);
        });
      }

      function beginSignIn() {
        signIn(isCurrent, read, failed);
      }

      if (session) {
        read();
      } else {
        var tools = bodyActions();
        action(tools, 'Войти в DSM', ICON_SERVER, beginSignIn);
        status('Войди в DSM, чтобы открыть папку video.');
        refreshFocus();
        if (openSignIn === true) beginSignIn();
      }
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

    this.create = function () {
      top.append(heading).append(controls);
      screen.append(top).append(scroll.render().addClass('syno-ds118__scroll')).append(info);
      scroll.append(body);
      scroll.minus(top);
      load(!!rememberedLogin());
      return screen;
    };
    this.start = function () {
      started = true;
      updatePlayback();
      Lampa.Controller.add('content', {
        toggle: function () {
          Lampa.Controller.collectionSet(screen);
          Lampa.Controller.collectionFocus(last || false, screen);
        },
        left: function () { if (!move('left')) Lampa.Controller.toggle('menu'); },
        right: function () { move('right'); },
        up: function () { move('up'); },
        down: function () { move('down'); },
        back: back
      });
      Lampa.Controller.toggle('content');
    };
    this.pause = function () { started = false; cancelInfo(); };
    this.stop = this.pause;
    this.render = function () { return screen; };
    this.destroy = function () {
      requestId++;
      cancelInfo();
      scroll.destroy();
      screen.remove();
    };
  }

  function openLibrary() {
    Lampa.Activity.push({ url: '', title: TITLE, component: COMPONENT, page: 1 });
  }

  function positionMenuItem(menu) {
    var old = menu.querySelector('.syno-ds118-menu');
    var qnap;
    $(menu).find('.menu__text').each(function () {
      if (this.textContent.trim() !== 'QNAP TS-462') return;
      qnap = $(this).closest('.menu__item')[0];
      return false;
    });
    var target = qnap ? qnap.parentNode : menu.querySelector('.menu__list');
    if (!target) return;
    var element = old || menuItem[0];
    if (qnap) {
      if (qnap.nextSibling !== element) target.insertBefore(element, qnap.nextSibling);
    } else if (element.parentNode !== target) {
      target.appendChild(element);
    }
  }

  function init(attempt) {
    var menu = document.querySelector('.menu');
    if (!menu || !menu.querySelector('.menu__list') || !Lampa.Component || typeof Lampa.Component.add !== 'function') {
      if (attempt < 40) setTimeout(function () { init(attempt + 1); }, 400);
      return;
    }
    if (!componentRegistered) {
      addStyles();
      installPlaybackCheckpoints();
      Lampa.Component.add(COMPONENT, Browser);
      componentRegistered = true;
    }
    if (!menuItem) {
      menuItem = $('<li class="menu__item selector syno-ds118-menu"></li>');
      menuItem.append($('<div class="menu__ico"></div>').html(ICON_SERVER));
      menuItem.append($('<div class="menu__text"></div>').text(TITLE));
      menuItem.on('hover:enter', openLibrary);
    }
    positionMenuItem(menu);
    if (!menuObserver && window.MutationObserver) {
      menuObserver = new window.MutationObserver(function () { positionMenuItem(menu); });
      menuObserver.observe(menu, { childList: true, subtree: true });
    }
  }

  if (window.appready) init(0);
  else if (Lampa.Listener && typeof Lampa.Listener.follow === 'function') {
    Lampa.Listener.follow('app', function (event) {
      if (event && event.type === 'ready') init(0);
    });
  } else init(0);
})();
