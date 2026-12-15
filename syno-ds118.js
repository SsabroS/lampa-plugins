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
  var DELETE = 'SYNO.FileStation.Delete';
  var VIDEO = /\.(mkv|mp4|m4v|avi|mov|mpg|mpeg|m2ts|mts|ts|wmv|webm|flv|vob|ogv|3gp)$/i;
  var PAGE_SIZE = 200;
  var origin = savedOrigin() || DEFAULT_ORIGIN;
  var apis;
  var session;
  var account = '';
  var mediaEngine;
  var mediaQueue;
  var mediaCache = [];
  var activePlayback;
  var serverProgress = {};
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

  function hiddenFolderKey() { return 'syno_ds118_hidden_folders_' + origin; }
  function hiddenFolders() {
    var value = setting(hiddenFolderKey(), []);
    return Array.isArray(value) ? value.filter(function(path){return typeof path === 'string' && path.indexOf(VIDEO_ROOT + '/') === 0 && isVideoPath(path);}) : [];
  }
  function hideFolder(entry, done) {
    var list = hiddenFolders();
    if (list.indexOf(entry.path) < 0) list.push(entry.path);
    if (saveSetting(hiddenFolderKey(),list)) {
      Lampa.Noty.show('Папка скрыта: ' + entry.title);
      done();
    }
  }
  function restoreHiddenFolders(back) {
    var list = hiddenFolders();
    if (!list.length) { Lampa.Noty.show('Скрытых папок нет'); back(); return; }
    var items = [{title:'Показать все скрытые папки',restoreAll:true}];
    list.forEach(function(path){items.push({title:path.split('/').pop(),subtitle:path,path:path});});
    Lampa.Select.show({title:'Скрытые папки Synology',items:items,onSelect:function(choice){
      if (choice && (choice.restoreAll || choice.path)) {
        if (saveSetting(hiddenFolderKey(),choice.restoreAll ? [] : hiddenFolders().filter(function(path){return path!==choice.path;}))) Lampa.Noty.show('Папки восстановлены');
      }
      back();
    },onBack:back});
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
    var body = null;
    if (post) {
      var fields = Object.assign({}, params);
      if (fields._sid) {
        var auth = { _sid: fields._sid };
        if (fields.SynoToken) auth.SynoToken = fields.SynoToken;
        url += '?' + encode(auth);
        delete fields._sid;
        delete fields.SynoToken;
      }
      body = encode(fields);
    } else {
      url += '?' + encode(params);
    }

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

  function supportedApi(info, maximum, minimum) {
    if (!info || !/^(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.cgi$/i.test(info.path)) return null;
    var version = Math.min(maximum, Number(info.maxVersion));
    if (!(version >= Math.max(minimum, Number(info.minVersion)))) return null;
    return { path: info.path, version: version, json: info.requestFormat === 'JSON' };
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
      query: [AUTH, LIST, DOWNLOAD, DELETE].join(',')
    }, false, function (error, data) {
      if (error) {
        callback(error);
        return;
      }

      var result = {};
      var required = [[AUTH, 6, 3], [LIST, 2, 1], [DOWNLOAD, 2, 2]];
      for (var index = 0; index < required.length; index++) {
        var spec = required[index];
        var api = supportedApi(data && data[spec[0]], spec[1], spec[2]);
        if (!api) {
          callback(new Error('Недоступен API ' + spec[0] + '. Проверь File Station в DSM.'));
          return;
        }
        result[spec[0]] = api;
      }
      var deletion = supportedApi(data && data[DELETE], 2, 2);
      if (deletion) result[DELETE] = deletion;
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
          if (row.isdir === true && row.name.toLowerCase() === '@eadir') return;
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

  function deletableFolder(entry) {
    return !!entry && entry.folder === true && isVideoPath(entry.path) && entry.path.indexOf(VIDEO_ROOT + '/') === 0 &&
      entry.path.split('/').slice(1).every(function(part){return part && !/^[.@#]/.test(part) && !/[\\\x00-\x1f]/.test(part);}) &&
      entry.title === entry.path.split('/').pop();
  }

  function inspectDeletion(entry, current, callback) {
    if (!current || current !== session || !apis || !apis[DELETE]) {
      callback(new Error('Удаление недоступно в этом сеансе DSM.'));
      return;
    }
    if (!entry || (entry.folder ? !deletableFolder(entry) : (!VIDEO.test(entry.title) || !isVideoPath(entry.path) ||
        entry.path === VIDEO_ROOT || entry.path.split('/').indexOf('#recycle') !== -1))) {
      callback(new Error('Удалять можно только видеофайлы и обычные подпапки video.'));
      return;
    }

    call(LIST, 'getinfo', {
      path: JSON.stringify([entry.path]),
      additional: JSON.stringify(['perm', 'size', 'time'])
    }, current, false, function (error, data) {
      if (error) {
        callback(error);
        return;
      }
      var rows = data && Array.isArray(data.files) ? data.files : [];
      var file = rows.filter(function (row) { return row && row.path === entry.path && row.isdir === !!entry.folder; })[0];
      if (!file) {
        callback(new Error('Объект больше не найден. Обнови папку.'));
        return;
      }
      var additional = file.additional || {};
      var permission = additional.perm && additional.perm.acl;
      if (!permission || permission.del !== true) {
        callback(new Error(permission && permission.del === false
          ? 'У этой учётной записи DSM нет права удалить файл.'
          : 'DSM не подтвердил право удалить файл.'));
        return;
      }
      callback(null, {
        size: additional.size == null ? null : Number(additional.size),
        modified: !additional.time || additional.time.mtime == null ? null : Number(additional.time.mtime)
      });
    });
  }

  function deleteConfirmedFile(entry, current, initial, isCurrent, callback) {
    inspectDeletion(entry, current, function (error, snapshot) {
      if (!isCurrent()) return;
      if (error) {
        callback(error);
        return;
      }

      var changed = ['size', 'modified'].some(function (key) {
        return initial[key] !== null && snapshot[key] !== null && initial[key] !== snapshot[key];
      });
      if (changed) {
        callback(new Error('Файл изменился. Открой папку заново и выбери его ещё раз.'));
        return;
      }
      if (current !== session) {
        callback(new Error('Сменился сеанс DSM. Попробуй ещё раз.'));
        return;
      }
      if (!entry.folder) {
        call(DELETE, 'delete', { path: JSON.stringify([entry.path]), recursive: 'false' }, current, true, callback);
        return;
      }
      call(DELETE, 'start', { path: JSON.stringify([entry.path]), recursive: 'true', accurate_progress: 'false' }, current, true, function(error, result){
        if (!isCurrent()) return;
        if (error || !result || typeof result.taskid !== 'string' || !result.taskid) { callback(error || new Error('DSM не вернул идентификатор удаления.')); return; }
        var taskid = result.taskid, attempts = 0;
        function poll(){
          if (!isCurrent()) return;
          if (current !== session || ++attempts > 120) { callback(new Error('Удаление ещё не подтверждено. Обнови папку позже.')); return; }
          call(DELETE, 'status', {taskid:valueFor(DELETE,taskid)}, current, false, function(error,data){
            if (!isCurrent()) return;
            if (error || !data) { callback(error || new Error('Не удалось проверить удаление.')); return; }
            if (data.finished !== true) { setTimeout(poll,1000); return; }
            var parent = entry.path.slice(0,entry.path.lastIndexOf('/'));
            readFolder(parent,isCurrent,function(err,entries){
              if (!isCurrent()) return;
              callback(err || (entries.some(function(item){return item.path===entry.path;}) ? new Error('Папка осталась на Synology.') : null));
            });
          });
        }
        poll();
      });
    });
  }

  function titleForDialog(value) {
    return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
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

  function synoService(action, path, accept, fail) {
    if (origin !== DEFAULT_ORIGIN || !session) {
      fail();
      return null;
    }
    var url = 'http://192.168.1.118:8788/' + action;
    var body = encode({ path: path, sid: session.sid, token: session.token || '' });
    function receive(reply) {
      try {
        if (typeof reply === 'string') reply = JSON.parse(reply);
        if (!reply || reply.error) throw new Error('Ошибка сервиса Synology.');
      } catch (error) {
        fail(error);
        return;
      }
      accept(reply);
    }
    var network = typeof Lampa.Reguest === 'function' ? new Lampa.Reguest() : null;
    if (network && typeof network.native === 'function') {
      if (typeof network.timeout === 'function') network.timeout(12000);
      network.native(url, receive, fail, body, { dataType: 'json' });
      return null;
    }
    return $.ajax({ url: url, type: 'POST', data: body, dataType: 'json', timeout: 12000 })
      .done(receive).fail(fail);
  }

  function playbackKey(timeline) {
    return 'storage_syno_ds118_progress_' + (timeline.profile || 0) + '_' + timeline.hash;
  }

  function readPlayback(timeline) {
    var saved = setting(playbackKey(timeline), null);
    try {
      var local = JSON.parse(window.localStorage.getItem(playbackKey(timeline)) || 'null');
      var legacy = JSON.parse(window.localStorage.getItem(
        'syno_ds118_progress:' + (timeline.profile || 0) + ':' + timeline.hash
      ) || 'null');
      if (local && (!saved || local.updated > saved.updated)) saved = local;
      if (legacy && (!saved || legacy.updated > saved.updated)) saved = legacy;
    } catch (e) {}
    return saved;
  }

  function rememberPlayback(timeline, percent, time, duration) {
    percent = Number(percent);
    time = Number(time);
    duration = Number(duration);
    if (!isFinite(percent) || !isFinite(time) || !isFinite(duration) || duration <= 0 || time < 0) return;
    var previous = readPlayback(timeline);
    if (time === 0 && percent === 0 && !previous) return;
    if (previous && previous.time === time && previous.duration === duration && previous.percent === percent) return;
    var checkpoint = { time: time, duration: duration, percent: percent, updated: Date.now() };
    try { window.localStorage.setItem(playbackKey(timeline), JSON.stringify(checkpoint)); } catch (e) {}
    try { Lampa.Storage.set(playbackKey(timeline), checkpoint, true); } catch (e) {}
  }

  function checkpointPlayback() {
    if (!activePlayback) return;
    var current = Lampa.Timeline.view(activePlayback.hash);
    if (current && Number(current.time) > 0) {
      rememberPlayback(activePlayback, current.percent, current.time, current.duration);
    }
  }

  function timelineFor(entry) {
    if (!Lampa.Timeline || typeof Lampa.Timeline.view !== 'function' ||
        !Lampa.Utils || typeof Lampa.Utils.hash !== 'function') return null;
    var timeline = Lampa.Timeline.view(Lampa.Utils.hash('syno-ds118|' + origin + '|' + entry.path));
    if (!timeline) return null;
    var saved = readPlayback(timeline);
    if (saved && (saved.updated > Number(timeline.updated || 0) || (!timeline.time && !timeline.percent))) {
      timeline.time = saved.time;
      timeline.duration = saved.duration;
      timeline.percent = saved.percent;
    }
    var remote = origin === DEFAULT_ORIGIN && serverProgress[entry.path];
    if (remote && Number(remote.duration) > 0) {
      timeline.time = Number(remote.time);
      timeline.duration = Number(remote.duration);
      timeline.percent = Math.round(timeline.time / timeline.duration * 100);
    }
    return timeline;
  }

  function viewedPercent(timeline) {
    if (!timeline) return null;
    var duration = Number(timeline.duration);
    var time = Number(timeline.time);
    var percent = Number(timeline.percent);
    var hasTime = isFinite(time) && time > 0;
    var hasPercent = isFinite(percent) && percent > 0;
    if (!hasTime && !hasPercent) return null;
    if (!hasPercent) percent = isFinite(duration) && duration > 0 ? time / duration * 100 : 0;
    return Math.round(Math.min(100, percent));
  }

  function installPlaybackCheckpoints() {
    var events = Lampa.Player && Lampa.Player.listener;
    if (!events || typeof events.follow !== 'function' || window.__syno_ds118_checkpoints) return;
    window.__syno_ds118_checkpoints = true;

    var timelineApi = Lampa.Timeline;
    var updateTimeline = timelineApi && timelineApi.update;
    if (typeof updateTimeline === 'function') {
      timelineApi.update = function (data) {
        if (activePlayback && data && String(data.hash) === String(activePlayback.hash)) {
          rememberPlayback(activePlayback, data.percent, data.time, data.duration);
        }
        return updateTimeline.apply(this, arguments);
      };
    }
    var timelineEvents = timelineApi && timelineApi.listener;
    if (timelineEvents && typeof timelineEvents.follow === 'function') {
      timelineEvents.follow('update', function (event) {
        var data = event && (event.data || event);
        if (!activePlayback || !data || !data.road || String(data.hash) !== String(activePlayback.hash)) return;
        rememberPlayback(activePlayback, data.road.percent, data.road.time, data.road.duration);
      });
    }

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
    function finishPlayback() {
      stop();
      checkpointPlayback();
    }
    events.follow('destroy', finishPlayback);
    events.follow('close', finishPlayback);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden || document.visibilityState === 'hidden') {
        save();
        checkpointPlayback();
      }
    });
    window.addEventListener('pagehide', finishPlayback);
  }

  function play(entry) {
    var fallback = mediaUrl(entry);
    if (!fallback) return;
    if (origin !== DEFAULT_ORIGIN) {
      playUrl(entry, fallback);
      return;
    }
    synoService('play', entry.path, function (result) {
      if (!/^[a-f0-9]{64}$/.test(result.id || '')) {
        Lampa.Noty.show('Synology не выдала ссылку на фильм.');
        return;
      }
      if (Number(result.duration) > 0) serverProgress[entry.path] = result;
      playUrl(entry, 'http://192.168.1.118:8788/stream/' + result.id);
    }, function () {
      Lampa.Noty.show('Сервис прогресса недоступен. Открываю фильм напрямую.');
      playUrl(entry, fallback);
    });
  }

  function playUrl(entry, url) {
    var video = { title: videoTitle(entry), url: url, synoDs118Playback: true };
    var timeline = timelineFor(entry);
    activePlayback = timeline;
    if (timeline) {
      var handler = timeline.handler;
      timeline.handler = function (percent, time, duration) {
        rememberPlayback(timeline, percent, time, duration);
        if (typeof handler === 'function') handler(percent, time, duration);
      };
      video.timeline = timeline;
      if (Lampa.Platform && typeof Lampa.Platform.is === 'function' && Lampa.Platform.is('android')) {
        video.playlist = [{ url: url, title: video.title, timeline: timeline }];
      }
    }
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
      if (state.cancelled) {
        reject(new Error('Чтение прервано.'));
        return;
      }

      var xhr = new XMLHttpRequest();
      var end = offset + length - 1;
      var timer;
      var completed = false;
      state.xhr = xhr;

      function done(error, bytes) {
        if (completed) return;
        completed = true;
        clearTimeout(timer);
        if (state.xhr === xhr) state.xhr = null;
        xhr.onreadystatechange = xhr.onload = xhr.onerror = xhr.onabort = xhr.ontimeout = null;
        if (error) reject(error);
        else resolve(bytes);
      }

      function fail(message, abort) {
        done(new Error(message));
        if (abort) xhr.abort();
      }

      try {
        xhr.open('GET', url, true);
        xhr.responseType = 'arraybuffer';
        xhr.setRequestHeader('Range', 'bytes=' + offset + '-' + end);
        xhr.onreadystatechange = function () {
          if (xhr.readyState === 2 && xhr.status && xhr.status !== 206) {
            fail(xhr.status === 200
              ? 'DSM не отдаёт видео по частям.'
              : 'DSM не открыл видео для MediaInfo (HTTP ' + xhr.status + ').', true);
          }
        };
        xhr.onload = function () {
          try {
            var range = xhr.getResponseHeader('Content-Range');
            var validRange = !range || new RegExp('^bytes ' + offset + '-' + end + '/(?:[0-9]+|\\*)$', 'i').test(range);
            if (xhr.status !== 206 || !validRange || !xhr.response || xhr.response.byteLength !== length) {
              fail('DSM вернул неверный фрагмент видео.');
              return;
            }
            done(null, new Uint8Array(xhr.response));
          } catch (e) {
            fail('Устройство не смогло прочитать ответ DSM.');
          }
        };
        xhr.onerror = function () { fail('Устройство не смогло прочитать фрагмент видео с DSM.'); };
        xhr.onabort = function () { fail('Чтение прервано.'); };
        timer = setTimeout(function () { fail('DSM не ответил на запрос фрагмента видео.', true); }, 8000);
        xhr.send();
      } catch (e) {
        fail('Не удалось запросить фрагмент видео.');
      }
    });
  }

  var MKV = {
    header: 0x1A45DFA3, segment: 0x18538067, seekHead: 0x114D9B74,
    info: 0x1549A966, tracks: 0x1654AE6B, cluster: 0x1F43B675
  };

  function ebmlVint(data, offset, limit, isId) {
    if (offset >= limit) return null;
    var first = data[offset];
    var mask = 128;
    for (var length = 1; length <= (isId ? 4 : 8); length++, mask >>= 1) {
      if (!(first & mask)) continue;
      if (offset + length > limit) return null;
      var value = isId ? first : first & (mask - 1);
      var unknownSize = !isId && value === mask - 1;
      for (var index = 1; index < length; index++) {
        var byte = data[offset + index];
        value = value * 256 + byte;
        unknownSize = unknownSize && byte === 255;
      }
      return { value: unknownSize ? Infinity : value, next: offset + length };
    }
    return null;
  }

  function ebmlEach(data, start, limit, visit) {
    while (start < limit) {
      var id = ebmlVint(data, start, limit, true);
      if (!id) return;
      var size = ebmlVint(data, id.next, limit, false);
      if (!size) return;
      var end = size.next + size.value;
      var element = { id: id.value, start: size.next, end: end, complete: end <= limit };
      if (visit(element) === false || !element.complete) return;
      start = end;
    }
  }

  function ebmlFields(data, parent) {
    var fields = {};
    if (parent && parent.complete) {
      ebmlEach(data, parent.start, parent.end, function (item) {
        if (item.complete && !fields[item.id]) fields[item.id] = item;
      });
    }
    return fields;
  }

  function ebmlUnsigned(data, element) {
    if (!element || !element.complete || element.end - element.start > 8) return 0;
    var number = 0;
    for (var i = element.start; i < element.end; i++) number = number * 256 + data[i];
    return number;
  }

  function ebmlFloat(data, element) {
    if (!element || !element.complete) return 0;
    var size = element.end - element.start;
    if (size !== 4 && size !== 8) return 0;
    var view = new DataView(data.buffer, data.byteOffset + element.start, size);
    return size === 4 ? view.getFloat32(0) : view.getFloat64(0);
  }

  function ebmlString(data, element) {
    if (!element || !element.complete) return '';
    var escaped = '';
    var raw = '';
    for (var i = element.start; i < Math.min(element.start + 500, element.end) && data[i]; i++) {
      raw += String.fromCharCode(data[i]);
      escaped += '%' + ('0' + data[i].toString(16)).slice(-2);
    }
    try { return decodeURIComponent(escaped); } catch (e) { return raw; }
  }

  function mkvCodec(id) {
    var names = {
      'V_MPEG4/ISO/AVC': 'AVC', 'V_MPEGH/ISO/HEVC': 'HEVC', V_AV1: 'AV1', V_VP8: 'VP8',
      V_VP9: 'VP9', V_MPEG2: 'MPEG-2', A_AAC: 'AAC', A_AC3: 'AC-3', A_EAC3: 'E-AC-3',
      A_DTS: 'DTS', A_TRUEHD: 'TrueHD', A_FLAC: 'FLAC', A_OPUS: 'Opus', A_VORBIS: 'Vorbis',
      'A_MPEG/L3': 'MP3', 'S_TEXT/UTF8': 'UTF-8', 'S_TEXT/ASS': 'ASS', 'S_TEXT/SSA': 'SSA',
      'S_HDMV/PGS': 'PGS', S_VOBSUB: 'VobSub'
    };
    return names[id] || id;
  }

  function mkvSection(data, element, result) {
    if (!element.complete) return;
    if (element.id === MKV.info) {
      var fields = ebmlFields(data, element);
      var scale = ebmlUnsigned(data, fields[0x2AD7B1]) || 1000000;
      result.duration = ebmlFloat(data, fields[0x4489]) * scale / 1000000000;
      result.hasInfo = true;
    } else if (element.id === MKV.tracks) {
      result.tracks = [];
      ebmlEach(data, element.start, element.end, function (track) {
        if (!track.complete || track.id !== 0xAE) return;
        var values = ebmlFields(data, track);
        var type = { 1: 'Video', 2: 'Audio', 17: 'Text' }[ebmlUnsigned(data, values[0x83])];
        if (!type) return;
        var output = {
          '@type': type,
          Format: mkvCodec(ebmlString(data, values[0x86])),
          Language: ebmlString(data, values[0x22B59D]) || ebmlString(data, values[0x22B59C]),
          Title: ebmlString(data, values[0x536E])
        };
        if (type === 'Video') {
          var video = ebmlFields(data, values[0xE0]);
          var colour = ebmlFields(data, video[0x55B0]);
          var transfer = ebmlUnsigned(data, colour[0x55BA]);
          var frameTime = ebmlUnsigned(data, values[0x23E383]);
          output.Width = ebmlUnsigned(data, video[0xB0]);
          output.Height = ebmlUnsigned(data, video[0xBA]);
          if (frameTime) output.FrameRate = 1000000000 / frameTime;
          output.HDR_Format = transfer === 16 ? 'HDR (PQ)' : transfer === 18 ? 'HLG' : '';
        } else if (type === 'Audio') {
          output.Channels = ebmlUnsigned(data, ebmlFields(data, values[0xE1])[0x9F]) || 1;
        }
        result.tracks.push(output);
      });
    } else if (element.id === MKV.seekHead) {
      ebmlEach(data, element.start, element.end, function (seek) {
        if (!seek.complete || seek.id !== 0x4DBB) return;
        var location = ebmlFields(data, seek);
        var id = ebmlUnsigned(data, location[0x53AB]);
        if ((id === MKV.info || id === MKV.tracks) && location[0x53AC]) {
          result.seek[id] = ebmlUnsigned(data, location[0x53AC]);
        }
      });
    }
  }

  function inspectMkv(url, size, state) {
    var prefixLength = Math.min(MEDIA_CHUNK, size);
    return readBytes(url, 0, prefixLength, state).then(function (data) {
      var result = { start: 0, seek: {}, duration: 0, tracks: [] };
      ebmlEach(data, 0, data.length, function (element) {
        if (!result.header && element.id !== MKV.header) return false;
        if (element.id === MKV.header) result.header = true;
        if (element.id !== MKV.segment || !result.header) return;
        result.start = element.start;
        ebmlEach(data, element.start, Math.min(element.end, data.length), function (item) {
          if (item.id === MKV.cluster) return false;
          mkvSection(data, item, result);
        });
        return false;
      });

      function readSection(id) {
        var offset = result.start + result.seek[id];
        if (!result.start || !(offset >= result.start && offset < size)) return Promise.resolve();
        return readBytes(url, offset, Math.min(MEDIA_CHUNK, size - offset), state).then(function (chunk) {
          ebmlEach(chunk, 0, chunk.length, function (item) {
            if (item.id === id) mkvSection(chunk, item, result);
            return false;
          });
        });
      }

      var tracks = result.tracks.length ? Promise.resolve() : readSection(MKV.tracks);
      return tracks.then(function () {
        if (!result.tracks.some(function (track) { return track['@type'] === 'Video'; })) return null;
        return (result.hasInfo ? Promise.resolve() : readSection(MKV.info)).then(function () {
          var summary = { '@type': 'General', Format: 'Matroska' };
          if (isFinite(result.duration) && result.duration > 0) {
            summary.Duration = result.duration;
            summary.OverallBitRate = size * 8 / result.duration;
          }
          return { media: { track: [summary].concat(result.tracks) } };
        });
      });
    });
  }

  function inspectOnSynology(entry, state) {
    return new Promise(function (resolve, reject) {
      if (state.cancelled) {
        reject(new Error('Чтение прервано.'));
        return;
      }
      state.xhr = synoService('probe', entry.path, function (data) {
        if (describeMedia(data).length) resolve(data);
        else reject(new Error('MediaInfo на Synology не вернул дорожки.'));
      }, function () {
        reject(new Error('MediaInfo на Synology недоступен.'));
      });
    });
  }

  var durationCacheKey = 'syno_ds118_duration_cache_v1';
  var durationCache = setting(durationCacheKey, {}) || {};
  function durationKey(entry) {
    return [origin, entry.path, entry.size, entry.modified].join('|');
  }
  function cacheDuration(entry, result) {
    var tracks = result && result.media && result.media.track;
    if (!Array.isArray(tracks)) return;
    var general = tracks.filter(function (t) { return t['@type'] === 'General'; })[0];
    var value = general && durationLabel(general.Duration);
    if (!value) return;
    durationCache[durationKey(entry)] = value;
    var keys = Object.keys(durationCache);
    if (keys.length > 2000) keys.slice(0, keys.length - 2000).forEach(function (key) { delete durationCache[key]; });
    try { Lampa.Storage.set(durationCacheKey, durationCache); } catch (e) {}
  }

  function inspectMedia(entry, state) {
    var url = mediaUrl(entry);
    var cacheKey = [origin, entry.path, entry.size, entry.modified].join('|');
    if (!url || !entry.size) return Promise.reject(new Error('DSM не сообщил размер видео.'));
    var cached = mediaCache.filter(function (item) { return item.key === cacheKey; })[0];
    if (cached) return Promise.resolve(cached.rows);
    if (mediaDiskEnabled() && entry.modified) {
      var disk = setting('syno_media_rows_v1', {});
      if (disk && disk[cacheKey] && Array.isArray(disk[cacheKey].rows)) return Promise.resolve(disk[cacheKey].rows);
    }

    function active() {
      if (state.cancelled) throw new Error('Чтение прервано.');
    }

    function wasmInspect() {
      var task = (mediaQueue || Promise.resolve()).then(function () {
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
      });
      mediaQueue = task.catch(function () {});
      return task;
    }

    function inspectOnDevice() {
      active();
      return /\.mkv$/i.test(entry.title)
        ? inspectMkv(url, entry.size, state).then(function (result) { return result || wasmInspect(); })
        : wasmInspect();
    }

    var analysis = origin === DEFAULT_ORIGIN
      ? inspectOnSynology(entry, state).catch(inspectOnDevice)
      : inspectOnDevice();
    return analysis.then(function (result) {
      active();
      cacheDuration(entry, result);
      var rows = describeMedia(result);
      if (!rows.length) throw new Error('В этом файле не удалось прочитать дорожки.');
      mediaCache.push({ key: cacheKey, rows: rows });
      if (mediaCache.length > 40) mediaCache.shift();
      if (mediaDiskEnabled() && entry.modified) {
        var disk = setting('syno_media_rows_v1', {}) || {};
        disk[cacheKey]={rows:rows,time:Date.now()};
        var keys=Object.keys(disk).sort(function(a,b){return disk[b].time-disk[a].time;});
        keys.slice(500).forEach(function(k){delete disk[k];});
        try{Lampa.Storage.set('syno_media_rows_v1',disk);}catch(e){}
      }
      return rows;
    });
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
    var best = null;
    ['movie', 'tv'].forEach(function (type) {
      var group = result && result[type];
      var rows = group && Array.isArray(group.results) ? group.results : [];
      rows.forEach(function (item) {
        if (!item) return;
        var titles = [item.title || item.name, item.original_title || item.original_name].map(normalizeTitle);
        var exact = titles.indexOf(wanted) !== -1;
        var near = wanted.length >= 4 && titles.some(function (title) {
          return title.length >= 4 && ((' ' + title + ' ').indexOf(' ' + wanted + ' ') >= 0 ||
            (' ' + wanted + ' ').indexOf(' ' + title + ' ') >= 0);
        });
        if (!exact && !near) return;
        var score = (exact ? 20 : 10) + (type === parsed.type ? 5 : 0) + (item.poster_path ? 2 : 0);
        var year = String(item.release_date || item.first_air_date || '').slice(0, 4);
        if (parsed.year && year) score += year === parsed.year ? 12 : -8;
        if (!best || score > best.score) {
          best = { id: item.id, score: score, path: item.poster_path || '', kp: validRating(item.kp_rating || item.kinopoisk_rating), tmdb: validRating(item.vote_average), overview: /[а-яё]/i.test(item.overview || '') ? item.overview : '', title: item.title || item.name || '', year: year };
        }
      });
    });
    return best;
  }

  function optNumber(key, fallback, allowed) { var n=Number(setting('syno_opt_'+key,fallback)); return allowed.indexOf(n)>=0?n:fallback; }
  function factsDelay(){return optNumber('facts_delay',2,[0,1,2,3,5,10]);}
  function kpDays(){return optNumber('kp_days',90,[7,30,60,90,180,365]);}
  function kpParallel(){return optNumber('parallel',2,[1,2,3,4]);}
  function kpPause(){return optNumber('pause',60,[15,30,60,120,360,1440]);}
  function mediaDiskEnabled(){return setting('syno_opt_media_disk',true)!==false;}
  var kpDisk=null,kpQueue=[],kpActive=0,kpBlocked=0,kpPending={};
  var kpDiskKey='syno_ds118_kp_full_v1';
  function kpRequest(path,ok,fail,priority){
    var job={path:path,ok:ok,fail:fail};
    if(priority)kpQueue.unshift(job);else kpQueue.push(job);
    kpPump();
  }
  function kpPump(){
    while(kpActive<kpParallel()&&kpQueue.length){
      var job=kpQueue.shift();
      if(Date.now()<kpBlocked){job.fail({status:403},'quota');continue;}
      kpActive++;
      (function(j){
        $.ajax({url:'https://api.poiskkino.dev/v1.4/'+j.path,headers:{'X-API-KEY':'HNA5E8W-S574T1D-KEHTDS2-XAJQE2R'},dataType:'json',timeout:12000,
          success:function(data){kpActive--;j.ok(data);kpPump();},
          error:function(xhr,status){kpActive--;if(xhr.status===403||xhr.status===429){kpBlocked=Date.now()+kpPause()*60000;try{Lampa.Storage.set('syno_kp_blocked_until',kpBlocked);}catch(e){}}j.fail(xhr,status);kpPump();}
        });
      })(job);
    }
  }
  function lookupKP(entry,meta,done,ratingOnly){
    var parsed=cleanMediaName(entry.title,entry.path),key=meta&&meta.id?'tmdb:'+meta.id:parsed.query+'|'+parsed.year;
    if(!kpDisk){kpDisk=setting(kpDiskKey,{});if(!kpDisk||typeof kpDisk!=='object'||Array.isArray(kpDisk))kpDisk={};kpBlocked=Number(setting('syno_kp_blocked_until',0))||0;}
    var saved=kpDisk[key],data=saved&&saved.data;
    if(data&&Date.now()-saved.time<kpDays()*86400000&&(ratingOnly||Array.isArray(data.facts))){done(data);return;}
    var pk=key+(ratingOnly?'|rating':'|full');
    if(kpPending[pk]){kpPending[pk].push(done);return;}kpPending[pk]=[done];
    function store(v,full){
      var p=kpDisk[key]&&kpDisk[key].data||{},m={id:v.id||p.id,rating:v.rating||p.rating,description:v.description||p.description};
      if(full&&Array.isArray(v.facts)&&(v.facts.length||!Array.isArray(p.facts)))m.facts=v.facts;else if(Array.isArray(p.facts))m.facts=p.facts;
      kpDisk[key]={time:Date.now(),data:m};try{Lampa.Storage.set(kpDiskKey,kpDisk);}catch(e){}return m;
    }
    function finish(v){var c=kpPending[pk]||[];delete kpPending[pk];c.forEach(function(cb){cb(v);});}
    function unavailable(xhr,status){var c=kpDisk[key]&&kpDisk[key].data;if(c){if(ratingOnly||Array.isArray(c.facts))finish(c);else finish({rating:c.rating,description:c.description,factsUnavailable:true});}else finish({lookupError:'ПоискКино: '+(xhr.status?'HTTP '+xhr.status:status)});}
    function details(id,attempt){
      kpRequest('movie/'+id,function(v){if(v&&Array.isArray(v.facts))finish(store(v,true));else if(attempt<2)setTimeout(function(){details(id,attempt+1);},1200*(attempt+1));else unavailable({},'неполная карточка');},function(xhr,status){if(xhr.status!==403&&xhr.status!==429&&attempt<2)setTimeout(function(){details(id,attempt+1);},1200*(attempt+1));else unavailable(xhr,status);},true);
    }
    if(data&&data.id&&!ratingOnly){details(data.id,0);return;}
    var queries=[];
    if(meta&&meta.id)queries.push({path:'movie?limit=10&externalId.tmdb='+encodeURIComponent(meta.id),id:true});
    [meta&&meta.title,parsed.query].forEach(function(n){if(n&&!queries.some(function(q){return q.name===n;}))queries.push({path:'movie/search?limit=20&query='+encodeURIComponent(n),name:n});});
    var pos=0,lastError=null;
    function next(){
      if(pos>=queries.length){finish(data||lastError||null);return;}
      var q=queries[pos++];
      kpRequest(q.path,function(result){
        var rows=result&&result.docs||[],names=[parsed.query,meta&&meta.title].filter(Boolean).map(normalizeTitle),year=parsed.year||(meta&&meta.year);
        var match=rows.filter(function(m){if(meta&&meta.id&&m.externalId&&String(m.externalId.tmdb)===String(meta.id))return true;return !q.id&&(!year||String(m.year)===String(year))&&[m.name,m.alternativeName,m.enName].concat((m.names||[]).map(function(n){return n.name;})).some(function(n){return names.indexOf(normalizeTitle(n||''))!==-1;});})[0];
        if(!match){next();return;}var v=store(match,false);if(ratingOnly){finish(v);return;}if(match.id)details(match.id,0);else unavailable({},'нет ID');
      },function(xhr,status){if(xhr.status===403||xhr.status===429)unavailable(xhr,status);else{lastError={lookupError:'ПоискКино: '+(xhr.status?'HTTP '+xhr.status:status)};next();}},!ratingOnly);
    }
    next();
  }

  function validRating(value) {
    var score = Number(value);
    return isFinite(score) && score > 0 && score <= 10 ? score : 0;
  }

  function findPoster(entry, callback) {
    if (!Lampa.Api || typeof Lampa.Api.img !== 'function') {
      callback(null);
      return;
    }
    var parsed = cleanMediaName(entry.title, entry.path);
    if (!normalizeTitle(parsed.query)) {
      callback(null);
      return;
    }
    if (!posterCache) {
      posterCache = setting(POSTER_KEY, {});
      if (!posterCache || typeof posterCache !== 'object' || Array.isArray(posterCache)) posterCache = {};
    }
    var key = [parsed.type, normalizeTitle(parsed.query), parsed.year].join('|');
    var cached = posterCache[key];
    if (cached && Object.prototype.hasOwnProperty.call(cached, 'meta') && (!cached.meta || Object.prototype.hasOwnProperty.call(cached.meta, 'id')) &&
        Date.now() - cached.savedAt < (cached.meta ? 2592000000 : 1200000)) {
      callback(cached.meta);
      return;
    }
    if (posterRequests[key]) {
      posterRequests[key].push(callback);
      return;
    }

    posterRequests[key] = [callback];
    var done = false;
    var timer = setTimeout(function () { finish(null); }, 9500);
    function finish(meta) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      var callbacks = posterRequests[key];
      delete posterRequests[key];
      posterCache[key] = { meta: meta, savedAt: Date.now() };
      var keys = Object.keys(posterCache);
      if (keys.length > 250) {
        keys.sort(function (left, right) { return posterCache[left].savedAt - posterCache[right].savedAt; });
        keys.slice(0, keys.length - 250).forEach(function (old) { delete posterCache[old]; });
      }
      try { Lampa.Storage.set(POSTER_KEY, posterCache); } catch (e) {}
      callbacks.forEach(function (notify) { notify(meta); });
    }

    try {
      var tmdb = Lampa.Api.sources && Lampa.Api.sources.tmdb;
      if (tmdb && typeof tmdb.get === 'function') {
        tmdb.get('search/' + parsed.type, { query: parsed.query, language: 'ru-RU' }, function (result) {
          var grouped = {};
          grouped[parsed.type] = result;
          finish(matchPoster(grouped, parsed));
        }, function () { finish(null); }, { life: 60 * 24 });
      } else if (typeof Lampa.Api.search === 'function') {
        Lampa.Api.search({ query: parsed.query }, function (result) { finish(matchPoster(result, parsed)); });
      } else {
        finish(null);
      }
    } catch (e) {
      finish(null);
    }
  }

  function addStyles() {
    if (document.getElementById('syno-ds118-css')) return;
    var style = document.createElement('style');
    style.id = 'syno-ds118-css';
    style.textContent = [
      '.syno-ds118{position:relative;width:100%;height:100%;overflow:hidden;background:#0e1621;color:#eef3f8}',
      '.syno-ds118__top{position:relative;box-sizing:border-box;height:3em;border-bottom:1px solid #253347}',
      '.syno-ds118__head{box-sizing:border-box;display:block;padding:0 1em;line-height:2.63;font-size:1.14em;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.syno-ds118__scroll{box-sizing:border-box;width:100%;max-width:100%}',
      '.syno-ds118--info .syno-ds118__scroll{width:70%;max-width:70%}',
      '.syno-ds118__body{box-sizing:border-box;width:100%;padding:.55em .88em 2em}',
      '.syno-ds118__actions{display:block;margin:.25em .35em .55em}',
      '.syno-ds118__action{display:inline-block;vertical-align:middle;box-sizing:border-box;margin:0 .4em 0 0;padding:0 .7em;border-radius:.45em;background:#23344a;font-size:.82em;height:2.55em;min-height:0;max-height:2.55em;line-height:2.55em;white-space:nowrap}',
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
      '.syno-ds118__tile--folder .syno-ds118__title{text-align:center}',
      '.syno-ds118__tile.focus .syno-ds118__card,.syno-ds118__action.focus{background:#214b69;box-shadow:0 0 0 .13em #93dbff;color:#fff}',
      '.syno-ds118__icon{display:block;width:1.46em;height:1.46em;line-height:0;color:#9edbfa}',
      '.syno-ds118__icon svg{display:block;width:100%;height:100%}',
      '.syno-ds118__title{display:block;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;max-height:2.5em;word-wrap:break-word;line-height:1.25;font-size:.85em}',
      '.syno-ds118__action .syno-ds118__title{display:inline-block;vertical-align:middle;margin:0;line-height:1.15;font-size:1em;max-height:none}',
      '.syno-ds118__rating{position:absolute;z-index:1;top:.42em;left:.42em;padding:.24em .42em;border-radius:.32em;background:#101b30;color:#f2f7ff;font-size:.68em;font-weight:700;line-height:1.15}',
      '.syno-ds118__duration{position:absolute;z-index:2;bottom:.42em;right:.42em;padding:.24em .42em;border-radius:.32em;background:#101b30;color:#f2f7ff;font-size:.68em;font-weight:700;line-height:1.15}',
      '.syno-ds118__progress-slot{display:block;box-sizing:border-box;height:.88em;padding:.16em .5em .34em}',
      '.syno-ds118__progress{display:block;height:.38em;border-radius:1em;background:#45526d;overflow:hidden}',
      '.syno-ds118__watched{display:block;width:0;height:100%;background:#94dcff}',
      '.syno-ds118__status{padding:.6em .38em;color:#b9c8d9;font-size:.88em}',
      '.syno-ds118__info{display:none;position:absolute;top:3.65em;right:.8em;box-sizing:border-box;width:calc(30% - 1em);height:calc(100% - 4.4em);overflow:hidden;flex-direction:column;gap:.6em}',
      '.syno-ds118--info .syno-ds118__info{display:flex}',
      '.syno-ds118__technical,.syno-ds118__description{box-sizing:border-box;min-height:0;overflow:auto;padding:.85em;background:#172538;border:1px solid #30445e;border-radius:.6em}',
      '.syno-ds118__panel-actions{display:flex;flex:0 0 auto;gap:.45em}.syno-ds118__panel-button{flex:1;min-width:0;padding:.65em .3em;text-align:center;background:#172538;border:1px solid #30445e;border-radius:.5em;font-size:1em;line-height:1.15;display:flex;align-items:center;justify-content:center;overflow-wrap:break-word}.syno-ds118__panel-button:first-child{color:#ffaaaa}.syno-ds118__info .selector.focus{box-shadow:inset 0 0 0 .14em #94dcff}.syno-ds118--expand-info .syno-ds118__technical{flex:1}.syno-ds118--expand-info .syno-ds118__description{display:none}.syno-ds118--expand-description .syno-ds118__technical{display:none}',
      '.syno-ds118__technical{flex:45 1 0}.syno-ds118__description{flex:35 1 0}.syno-ds118__facts{flex:20 1 0}.syno-ds118__spoiler{border-top:1px dashed #e6b45e;color:#e6b45e;margin-top:1em;padding-top:.7em;font-weight:bold}.syno-ds118--expand-info .syno-ds118__facts,.syno-ds118--expand-description .syno-ds118__facts,.syno-ds118--expand-facts .syno-ds118__technical,.syno-ds118--expand-facts .syno-ds118__description:not(.syno-ds118__facts){display:none}.syno-ds118--expand-facts .syno-ds118__facts{flex:1}.syno-ds118__overview{font-size:.9em;line-height:1.5;white-space:pre-wrap;overflow-wrap:break-word}',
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

  function Browser(params) {
    var resetMode = !!(params && params.synoResetProgress);
    var progressTimer;
    var durationProbe;
    var durationTimer;
    var progressLoading = false;
    var owner = this;
    var screen = $('<div class="syno-ds118"></div>');
    var top = $('<div class="syno-ds118__top"></div>');
    var heading = $('<div class="syno-ds118__head"></div>');
    var body = $('<div class="syno-ds118__body"></div>');
    var infoPanel = $('<aside class="syno-ds118__info"></aside>');
    var info = $('<div class="syno-ds118__technical"></div>');
    var description = $('<div class="syno-ds118__description"></div>');
    var actions = $('<div class="syno-ds118__panel-actions"></div>');
    var removeButton = $('<div class="syno-ds118__panel-button selector">Удалить</div>');
    var resetButton = $('<div class="syno-ds118__panel-button selector">Сбросить тайм-код</div>');
    actions.append(removeButton, resetButton);
    info.addClass('selector');
    description.addClass('selector');
    var facts = $('<div class="syno-ds118__description syno-ds118__facts selector"></div>');
    facts.append($('<div class="syno-ds118__info-label"></div>').text('Знаете ли вы, что…'));
    facts.append($('<div class="syno-ds118__overview"></div>').text('Источник фактов пока не подключён.'));
    infoPanel.append(info, description, facts, actions);
    var panelEntry, panelItem, panelIndex = 0, expanded = -1;
    var panelTargets = [info, description, facts, removeButton, resetButton];

    function expandPanel(index) {
      expanded = expanded === index ? -1 : index;
      infoPanel.toggleClass('syno-ds118--expand-info', expanded === 0);
      infoPanel.toggleClass('syno-ds118--expand-description', expanded === 1);
      infoPanel.toggleClass('syno-ds118--expand-facts', expanded === 2);
    }
    function panelFocus(index) {
      panelIndex = index;
      Lampa.Controller.collectionSet(infoPanel);
      Lampa.Controller.collectionFocus(panelTargets[index][0], infoPanel);
    }
    function leavePanel() {
      expanded = -1;
      infoPanel.removeClass('syno-ds118--expand-info syno-ds118--expand-description syno-ds118--expand-facts');
      Lampa.Controller.toggle('content');
    }
    function enterPanel(entry, item) {
      if (!mediaInfoEnabled() || resetMode) { showFileActions(entry, item); return; }
      panelEntry = entry;
      panelItem = item;
      focusInfo(entry);
      panelIndex = 0;
      Lampa.Controller.toggle('syno_ds118_panel');
    }
    panelTargets.forEach(function (target, index) {
      target.on('hover:focus', function () { panelIndex = index; });
      target.on('hover:enter', function () {
        if (!panelEntry) return;
        if (index < 3) { expandPanel(index); panelFocus(index); }
        else {
          var entry = panelEntry, item = panelItem;
          leavePanel();
          if (index === 3) confirmRemoval(entry, item);
          else resetTimecode(entry);
        }
      });
    });
    var scroll = new Lampa.Scroll({ mask: true, over: true, nopadding: true });
    var stack = [{ title: 'video', path: VIDEO_ROOT }];
    var requestId = 0;
    var started = false;
    var last = false;
    var fileCards = [];
    var infoTimer = null, factsTimer = null;
    var activeProbe;
    var focusedFile;
    var pendingRemoval;

    function status(message) {
      body.append($('<div class="syno-ds118__status"></div>').text(message));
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

    function showDescription(entry) {
      facts.empty();
      facts.append($('<div class="syno-ds118__info-label"></div>').text('Знаете ли вы, что…'));
      var trivia = $('<div class="syno-ds118__overview"></div>').text(entry ? 'Загрузка фактов…' : 'Выбери фильм.');
      facts.append(trivia);
      description.empty();
      description.append($('<div class="syno-ds118__info-label"></div>').text('TMDB · Описание'));
      var content = $('<div class="syno-ds118__overview"></div>').text(entry ? 'Загрузка описания…' : 'Выбери фильм.');
      description.append(content);
      if (!entry) return;
      var current = requestId;
      findPoster(entry, function (meta) {
        if (current !== requestId || focusedFile !== entry) return;
        if (meta && meta.title) content.before($('<div class="syno-ds118__info-title"></div>').text(meta.title + (meta.year ? ' (' + meta.year + ')' : '')));
        content.text(meta && meta.overview ? meta.overview : 'Описание на русском не найдено.');
        factsTimer = setTimeout(function () {
        if (current !== requestId || focusedFile !== entry) return;
        lookupKP(entry, meta, function (kp) {
          if (current !== requestId || focusedFile !== entry) return;
          if (!kp || kp.lookupError) { trivia.text(kp && kp.lookupError ? kp.lookupError : 'Фильм не найден в ПоискКино.'); return; }
          if (kp.description) { content.text(kp.description); description.find('.syno-ds118__info-label').text('КиноПоиск · Описание'); }
          var items = (kp.facts || []).filter(function(f){return f && f.value && (!f.type || f.type === 'FACT');});
          trivia.empty();
          if (!items.length) trivia.text(kp.factsUnavailable ? 'Не удалось загрузить факты. Повтори выбор фильма.' : 'Интересные факты не найдены.');
          function appendFact(f){trivia.append($('<p></p>').text(String(f.value).replace(/<[^>]*>/g,'')));}
          items.filter(function(f){return !f.spoiler;}).forEach(appendFact);
          var spoilers = items.filter(function(f){return f.spoiler;});
          if (spoilers.length) { trivia.append($('<div class="syno-ds118__spoiler"></div>').text('Внимание! Далее спойлеры')); spoilers.forEach(appendFact); }
        });
        }, factsDelay()*1000);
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
      if (!mediaInfoEnabled() || !fileCards.length) return;
      if (!entry) {
        showInfo(null, [], 'Выбери видео, чтобы увидеть характеристики.');
        return;
      }
      var basic = [];
      var size = sizeLabel(entry.size);
      if (size) basic.push(['Размер', size]);
      var position = timelineFor(entry);
      var progress = viewedPercent(position);
      if (progress !== null) {
        basic.push(['Просмотрено', [durationLabel(position.time), durationLabel(position.duration)].filter(Boolean).join(' / ') ||
          progress + '%']);
      }
      var probe = { cancelled: false, xhr: null };
      activeProbe = probe;
      showInfo(entry, basic, '');
      infoTimer = setTimeout(function () {
        showInfo(entry, basic, 'Читаю характеристики…');
        probe.deadline = setTimeout(function () {
          probe.cancelled = true;
          if (probe.xhr) probe.xhr.abort();
          showInfo(entry, basic, 'MediaInfo не успел прочитать характеристики.');
        }, 16000);

        function failed(error) {
          clearTimeout(probe.deadline);
          if (!probe.cancelled) showInfo(entry, basic, error.message || 'Не удалось прочитать характеристики.');
        }

        try {
          inspectMedia(entry, probe).then(function (rows) {
            clearTimeout(probe.deadline);
            if (!probe.cancelled) showInfo(entry, basic.concat(rows), '');
          }, failed);
        } catch (error) {
          failed(error);
        }
      }, mediaInfoDelay() * 1000);
    }

    function folderActions(entry,item) {
      if (pendingRemoval) return;
      var current = requestId;
      var items = [{title:'Скрыть папку',hide:true}];
      if (deletableFolder(entry)) items.push({title:'Удалить папку',remove:true});
      items.push({title:'Отмена',selected:true});
      Lampa.Select.show({title:titleForDialog(entry.title),items:items,onSelect:function(choice){
        Lampa.Controller.toggle('content');
        if (!choice || current!==requestId || pendingRemoval) return;
        if (choice.hide) hideFolder(entry,load);
        else if (choice.remove) setTimeout(function(){if(current===requestId) confirmRemoval(entry,item);},100);
      },onBack:function(){Lampa.Controller.toggle('content');}});
    }

    function confirmRemoval(entry, item) {
      if (pendingRemoval) return;
      var operation = { folderLoad: requestId, current: session };
      pendingRemoval = operation;
      cancelInfo();

      function isCurrent() {
        return pendingRemoval === operation && requestId === operation.folderLoad;
      }

      function finish(error, reload) {
        if (!isCurrent()) return;
        pendingRemoval = null;
        if (error) Lampa.Noty.show(errorMessage(error));
        if (reload) {
          Lampa.Noty.show(entry.folder ? 'Папка удалена с Synology.' : 'Видео удалено с Synology.');
          load();
        }
        Lampa.Controller.toggle('content');
      }

      inspectDeletion(entry, operation.current, function (error, initial) {
        if (!isCurrent()) return;
        var controller = typeof Lampa.Controller.enabled === 'function' ? Lampa.Controller.enabled() : null;
        if (last !== item || (controller && controller.name !== 'content')) {
          pendingRemoval = null;
          return;
        }
        if (error) {
          finish(error);
          return;
        }

        Lampa.Select.show({
          title: 'Удалить с Synology «' + titleForDialog(entry.title) + '»?',
          items: [
            { title: 'Отмена', selected: true },
            { title: entry.folder ? 'Удалить папку со всем содержимым' : 'Удалить файл', subtitle: 'Если корзина выключена, восстановление не гарантировано.', remove: true }
          ],
          onSelect: function (choice) {
            if (!isCurrent() || operation.confirmed) return;
            if (!choice || !choice.remove) {
              finish();
              return;
            }
            operation.confirmed = true;
            deleteConfirmedFile(entry, operation.current, initial, isCurrent, function (removeError) {
              finish(removeError, !removeError);
            });
          },
          onBack: function () { finish(); }
        });
      });
    }

    function resetTimecode(entry) {
      Lampa.Select.show({
        title: 'Сбросить тайм-код «' + titleForDialog(videoTitle(entry)) + '»?',
        items: [{ title: 'Отмена', selected: true }, { title: 'Сбросить тайм-код', reset: true }],
        onSelect: function (choice) {
          if (!choice || !choice.reset) { Lampa.Controller.toggle('content'); return; }
          synoService('reset-progress', entry.path, function () {
            var timeline = timelineFor(entry);
            if (timeline) {
              if (activePlayback && activePlayback.hash === timeline.hash) activePlayback = null;
              try {
                window.localStorage.removeItem(playbackKey(timeline));
                window.localStorage.removeItem('syno_ds118_progress:' + (timeline.profile || 0) + ':' + timeline.hash);
              } catch (e) {}
              try { Lampa.Storage.set(playbackKey(timeline), null, true); } catch (e) {}
              if (typeof timeline.handler === 'function') timeline.handler(0, 0, 0);
            }
            delete serverProgress[entry.path];
            updatePlayback();
            Lampa.Noty.show('Тайм-код сброшен.');
            Lampa.Controller.toggle('content');
          }, function () {
            Lampa.Noty.show('Не удалось сбросить тайм-код. Проверь сеанс DSM.');
            Lampa.Controller.toggle('content');
          });
        },
        onBack: function () { Lampa.Controller.toggle('content'); }
      });
    }

    function showFileActions(entry, item) {
      Lampa.Select.show({
        title: titleForDialog(videoTitle(entry)),
        items: [
          { title: 'Сбросить тайм-код', action: function () { resetTimecode(entry); } },
          { title: 'Удалить файл', action: function () {
            Lampa.Controller.toggle('content');
            confirmRemoval(entry, item);
          } }
        ],
        onSelect: function (choice) { if (choice && choice.action) choice.action(); },
        onBack: function () { Lampa.Controller.toggle('content'); }
      });
    }

    function refreshProgress() {
      if (origin !== DEFAULT_ORIGIN || !session || progressLoading || !fileCards.length) return;
      var files = fileCards.slice();
      var current = requestId;
      progressLoading = true;
      function loadBatch(offset) {
        if (current !== requestId || offset >= files.length) {
          progressLoading = false;
          return;
        }
        var batch = files.slice(offset, offset + 100);
        synoService('history', JSON.stringify(batch.map(function (card) { return card.entry.path; })), function (result) {
          if (current === requestId) {
            batch.forEach(function (card) {
              var path = card.entry.path;
              if (result.items && result.items[path]) serverProgress[path] = result.items[path];
              else delete serverProgress[path];
            });
            updatePlayback();
          }
          loadBatch(offset + batch.length);
        }, function () { progressLoading = false; });
      }
      loadBatch(0);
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
          target.append($('<span class="syno-ds118__progress-slot"></span>').append(bar));
          var duration = $('<span class="syno-ds118__duration"></span>').text(durationCache[durationKey(entry)] || '--:--');
          poster.append(duration);
          fileCards.push({ entry: entry, bar: bar, fill: fill, poster: poster, duration: duration });
        }
      }
      item.on('hover:focus', function () {
        last = item[0];
        stack[stack.length - 1].focus = entry ? entry.path : null;
        if (entry) scroll.update(item, true);
        focusInfo(entry && !entry.folder ? entry : null);
      });
      if (entry && !entry.folder) {
        item.on('hover:long', function () { enterPanel(entry, item[0]); });
      } else if (entry && entry.folder) {
        item.on('hover:long', function () { folderActions(entry, item[0]); });
      }
      item.on('hover:enter', function () {
        if (!pendingRemoval) action();
      });
      return item;
    }

    function updatePlayback() {
      checkpointPlayback();
      fileCards.forEach(function (card) {
        var percent = viewedPercent(timelineFor(card.entry));
        card.fill.css('width', (percent === null ? 0 : Math.max(1, percent)) + '%');
        card.bar.attr('aria-valuenow', percent === null ? 0 : percent);
      });
    }

    function cancelDurations() {
      clearTimeout(durationTimer);
      if (durationProbe) {
        durationProbe.cancelled = true;
        clearTimeout(durationProbe.deadline);
        if (durationProbe.xhr) durationProbe.xhr.abort();
        durationProbe = null;
      }
    }

    function loadDurations(isCurrent) {
      cancelDurations();
      var cards = fileCards.slice();
      var index = 0;
      function next() {
        if (!isCurrent()) return;
        while (index < cards.length) {
          var card = cards[index++];
          var cached = durationCache[durationKey(card.entry)];
          if (cached) { card.duration.text(cached); continue; }
          var probe = { cancelled: false, xhr: null };
          durationProbe = probe;
          function finish() {
            if (durationProbe !== probe) return;
            clearTimeout(probe.deadline);
            durationProbe = null;
            if (!isCurrent()) return;
            var value = durationCache[durationKey(card.entry)];
            if (value) card.duration.text(value);
            durationTimer = setTimeout(next, 350);
          }
          probe.deadline = setTimeout(function () {
            probe.cancelled = true;
            if (probe.xhr) probe.xhr.abort();
            finish();
          }, 16000);
          try { inspectMedia(card.entry, probe).then(finish, finish); }
          catch (e) { finish(); }
          return;
        }
      }
      durationTimer = setTimeout(next, 500);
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
          if (meta && (meta.kp || meta.tmdb)) {
            card.poster.append($('<span class="syno-ds118__rating"></span>').text(
              (meta.kp ? 'КП ' : 'TMDB ') + (meta.kp || meta.tmdb).toFixed(1)
            ));
          }
          lookupKP(card.entry, meta, function (kp) {
            if (!isCurrent() || !kp) return;
            var rating = validRating(kp.rating && kp.rating.kp);
            if (rating) { card.poster.find('.syno-ds118__rating').remove(); card.poster.append($('<span class="syno-ds118__rating"></span>').text('КП ' + rating.toFixed(1))); }
          }, true);
          if (meta && meta.path) {
            var url;
            try { url = Lampa.Api.img(meta.path); } catch (e) {}
            if (url) {
              var image = $('<img alt="" loading="lazy" decoding="async">');
              image.on('load', function () { card.poster.addClass('is-loaded'); });
              // Shared persistent cache on QNAP; direct source remains the fallback.
              var posterPath = String(meta.path || '');
              var cachedUrl = setting('syno_poster_cache_enabled', true) !== false && /^\/[A-Za-z0-9_-]{1,160}\.(?:jpg|jpeg|png|webp)$/i.test(posterPath)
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
      parent.append(addSelector($('<div class="syno-ds118__action selector"></div>'), icon, title, callback));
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
            if (resetMode) resetTimecode(entry);
            else play(entry);
          }
        }, entry);
        grid.append(item);
        if (folder.focus === entry.path || !last) last = item[0];
      });
      body.append(grid);
    }

    function load(openSignIn) {
      cancelDurations();
      panelEntry = null;
      expanded = -1;
      infoPanel.removeClass('syno-ds118--expand-info syno-ds118--expand-description syno-ds118--expand-facts');
      var id = ++requestId;
      pendingRemoval = null;
      var folder = stack[stack.length - 1];
      last = false;
      focusedFile = null;
      showDescription(null);
      fileCards = [];
      cancelInfo();
      applyInfoLayout();
      body.empty();
      scroll.reset();
      heading.text([resetMode ? 'Выбери фильм для сброса тайм-кода' : TITLE].concat(stack.map(function (part) { return part.title; })).join('  ›  '));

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
          var hidden = hiddenFolders();
          entries = entries.filter(function(entry){return !entry.folder || hidden.indexOf(entry.path) < 0;});
          drawSection('Папки', entries.filter(function (entry) { return entry.folder; }), folder);
          drawSection('Видео', entries.filter(function (entry) { return !entry.folder; }), folder);
          if (!entries.length) status('В папке нет видео или подпапок.');
          updatePlayback();
          refreshProgress();
          applyInfoLayout();
          showInfo(null, [], 'Выбери видео, чтобы увидеть характеристики.');
          refreshFocus();
          loadPosters(isCurrent);
          loadDurations(isCurrent);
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

    function moveVertically(direction) {
      if (last && last.classList.contains('syno-ds118__tile') && body[0].contains(last)) {
        var target = adjacentRowTile(last, body[0].querySelectorAll('.syno-ds118__tile.selector'), direction);
        if (target) {
          Lampa.Controller.collectionFocus(target, scroll.render());
          return;
        }
      }
      if (!move(direction) && direction === 'up') Lampa.Controller.toggle('head');
    }

    this.create = function () {
      top.append(heading);
      screen.append(top).append(scroll.render().addClass('syno-ds118__scroll')).append(infoPanel);
      scroll.append(body);
      scroll.minus(top);
      load(!!rememberedLogin());
      return screen;
    };
    this.start = function () {
      started = true;
      var durationRequest = requestId;
      loadDurations(function () { return durationRequest === requestId; });
      updatePlayback();
      refreshProgress();
      clearInterval(progressTimer);
      progressTimer = setInterval(refreshProgress, 6000);
      Lampa.Controller.add('syno_ds118_panel', {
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
          updatePlayback();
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
    this.pause = function () { started = false; clearInterval(progressTimer); cancelInfo(); cancelDurations(); };
    this.stop = this.pause;
    this.render = function () { return screen; };
    this.destroy = function () {
      requestId++;
      cancelDurations();
      clearInterval(progressTimer);
      cancelInfo();
      scroll.destroy();
      screen.remove();
    };
  }

  function openLibrary(resetMode) {
    Lampa.Activity.push({ url: '', title: TITLE, component: COMPONENT, page: 1, synoResetProgress: resetMode === true });
  }

  function showOptimization(){
    function choose(title,key,values,current,suffix){
      return function(){Lampa.Select.show({title:title,items:values.map(function(v){return {title:v+suffix,value:v,selected:v===current};}),onSelect:function(item){if(item)saveSetting('syno_opt_'+key,item.value);showOptimization();},onBack:showOptimization});};
    }
    Lampa.Select.show({title:'Syno DS118 — Кинопоиск и кэш',items:[
      {title:'Задержка фактов',subtitle:factsDelay()+' сек.',action:choose('Задержка фактов','facts_delay',[0,1,2,3,5,10],factsDelay(),' сек.')},
      {title:'Срок кеша КиноПоиска',subtitle:kpDays()+' дней',action:choose('Срок кеша','kp_days',[7,30,60,90,180,365],kpDays(),' дней')},
      {title:'Параллельные запросы',subtitle:String(kpParallel()),action:choose('Параллельные запросы','parallel',[1,2,3,4],kpParallel(),'')},
      {title:'Пауза при 403/429',subtitle:kpPause()+' мин.',action:choose('Пауза API','pause',[15,30,60,120,360,1440],kpPause(),' мин.')},
      {title:'Постоянный кэш MediaInfo',checkbox:true,checked:mediaDiskEnabled(),onCheck:function(item){saveSetting('syno_opt_media_disk',!!item.checked);}},
      {title:'Статистика кэша',action:function(){var k=setting(kpDiskKey,{})||{},m=setting('syno_media_rows_v1',{})||{};Lampa.Noty.show('КиноПоиск: '+Object.keys(k).length+' · MediaInfo: '+Object.keys(m).length);showOptimization();}}
    ],onSelect:function(item){if(item&&item.action)item.action();},onBack:showSettings});
  }
  function showSettings() {
    function menu(title,items,back) {
      Lampa.Select.show({title:title,items:items,onSelect:function(item){
        if(item && typeof item.action === 'function') item.action();
      },onBack:back});
    }
    function connection() {
      menu(TITLE+' — подключение',[
        {title:'Адрес Synology',subtitle:origin,action:function(){editAddress(connection);}},
        {title:'Сохранять пароль',checkbox:true,checked:setting(SAVE_PASSWORD_KEY,false)===true,
          onCheck:function(item){
            if(!item.checked && !saveSetting(CREDENTIAL_KEY,''))return;
            if(saveSetting(SAVE_PASSWORD_KEY,!!item.checked)&&item.checked&&!rememberedLogin())
              Lampa.Noty.show('Пароль сохранится после следующего входа в DSM.');
          }},
        {title:'Сменить учётную запись',action:function(){changeAccount();showMainMenu();}}
      ],showSettings);
    }
    function editDelay() {
      Lampa.Select.show({title:'Задержка MediaInfo',items:INFO_DELAYS.map(function(seconds){
        return {title:seconds+' сек.',selected:seconds===mediaInfoDelay(),seconds:seconds};
      }),onSelect:function(item){
        if(item&&INFO_DELAYS.indexOf(item.seconds)!==-1)saveSetting(INFO_DELAY_KEY,item.seconds);
        appearance();
      },onBack:appearance});
    }
    function appearance() {
      menu(TITLE+' — интерфейс',[
        {title:'Общий кэш постеров на QNAP',checkbox:true,checked:setting('syno_poster_cache_enabled',true)!==false,
          onCheck:function(item){saveSetting('syno_poster_cache_enabled',!!item.checked);}},
        {title:'Показывать информационную панель',checkbox:true,checked:mediaInfoEnabled(),
          onCheck:function(item){saveSetting(INFO_ENABLED_KEY,!!item.checked);}},
        {title:'Задержка MediaInfo',subtitle:mediaInfoDelay()+' сек.',action:editDelay},
        {title:'Скрытые папки',subtitle:String(hiddenFolders().length),action:function(){restoreHiddenFolders(appearance);}}
      ],showSettings);
    }
    function diagnose() {
      var jobs=[
        {title:'MediaInfo / сервер прогресса',url:'http://192.168.1.118:8788/health'},
        {title:'Кэш постеров',url:'http://192.168.1.62:8789/health'}
      ],results=[],index=0;
      function next() {
        if(index>=jobs.length){menu(TITLE+' — диагностика',results.concat([{title:'Повторить проверку',action:diagnose}]),showSettings);return;}
        var job=jobs[index++],done=false,timer=setTimeout(function(){finish(null);},3500);
        function finish(raw){if(done)return;done=true;clearTimeout(timer);var ok=false;
          try{ok=(typeof raw==='string'?JSON.parse(raw):raw).ok===true;}catch(e){}
          results.push({title:job.title,subtitle:ok?'Работает':'Недоступен / проверь настройки'});next();
        }
        try{
          if(Lampa.Reguest){var net=new Lampa.Reguest();net.timeout(3000);net.native(job.url,finish,function(){finish(null);},null,{dataType:'text'});}
          else $.ajax({url:job.url,dataType:'text',timeout:3000}).done(finish).fail(function(){finish(null);});
        }catch(e){finish(null);}
      }
      next();
    }
    menu(TITLE+' — настройки',[
      {title:'Подключение',subtitle:'Адрес, учётная запись и пароль',action:connection},
      {title:'Интерфейс',subtitle:'Постеры и MediaInfo',action:appearance},
      {title:'Кинопоиск и кэш',action:showOptimization},
      {title:'Диагностика сервисов',action:diagnose}
    ],showMainMenu);
  }

  function showMainMenu() {
    Lampa.Select.show({
      title: TITLE,
      items: [
        { title: 'Открыть медиатеку', action: openLibrary },
        { title: 'Настройки', action: showSettings }
      ],
      onSelect: function (item) { if (item && item.action) item.action(); },
      onBack: function () { Lampa.Controller.toggle('menu'); }
    });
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
      menuItem.on('hover:enter', showMainMenu);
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
