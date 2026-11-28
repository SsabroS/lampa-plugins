(function () {
  'use strict';

  if (!window.Lampa || window.__lan_media_home_media_loaded) return;
  window.__lan_media_home_media_loaded = true;

  var VERSION = '0.20.2-auth-fix';
  var QNAP_USER = 'SsabroS';
  var NAS = [
    { title: 'QNAP — локальная сеть', host: 'http://192.168.1.62:8080' },
    { title: 'QNAP — внешний адрес', host: 'http://ssabros.crazedns.ru:8080' }
  ];
  var SHARE_PATH = '/Public';
  var VIDEO_EXT = /\.(mkv|mp4|m4v|avi|mov|mpg|mpeg|m2ts|mts|ts|wmv|webm|flv|vob|ogv|3gp)$/i;
  var request = Lampa.Reguest ? new Lampa.Reguest() : null;
  var currentNas = null;
  var sessions = {};
  var qnapPassword = '';

  function note(message) {
    Lampa.Noty.show(String(message), { time: 10000 });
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
    if (sessions[nas.host]) {
      callback(null, sessions[nas.host]);
      return;
    }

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
        sessions[nas.host] = sid;
        callback(null, sid);
      } else {
        var twoStep = xmlValue(raw, 'need_2sv');
        var errorCode = xmlValue(raw, 'errorValue') || xmlValue(raw, 'error');
        qnapPassword = '';

        if (twoStep === '1') {
          callback(new Error('QNAP требует код двухэтапной проверки (2FA). Ввод кода пока не подключён.'));
          return;
        }

        if (passed === '0' || errorCode) {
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

  function listFolder(nas, path, callback) {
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
          if (/401|403|invalid sid|session/i.test(error.message || '')) delete sessions[nas.host];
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

  function playFile(entry, playlist) {
    login(currentNas, function (error, sid) {
      if (error) {
        note('Не удалось открыть видео: ' + error.message);
        return;
      }
      var video = {
        title: entry.name.replace(/\.[^.]+$/, ''),
        url: streamUrl(currentNas, entry.parentPath, entry.name, sid)
      };
      var queue = (playlist || []).map(function (item) {
        return {
          title: item.name.replace(/\.[^.]+$/, ''),
          url: streamUrl(currentNas, item.parentPath, item.name, sid)
        };
      });
      Lampa.Player.play(video);
      if (queue.length) Lampa.Player.playlist(queue);
    });
  }

  function showFolder(nas, path, title, backPath) {
    note('Читаю: ' + path);
    listFolder(nas, path, function (error, entries) {
      if (error) {
        note('LAN Media: ' + error.message);
        return;
      }

      var videos = entries.filter(function (entry) { return !entry.dir; }).map(function (entry) {
        return { name: entry.name, parentPath: path };
      });
      var items = [];

      if (backPath) {
        items.push({
          title: '← Назад',
          action: function () {
            showFolder(nas, backPath, baseName(backPath), parentPath(backPath));
          }
        });
      }

      entries.forEach(function (entry) {
        items.push({
          title: entry.dir ? '📁 ' + entry.name : '▶ ' + entry.name + (entry.size ? '  ·  ' + humanSize(entry.size) : ''),
          action: function () {
            if (entry.dir) showFolder(nas, entry.path, entry.name, path);
            else playFile({ name: entry.name, parentPath: path }, videos);
          }
        });
      });

      if (!entries.length) items.push({ title: 'В этой папке пока нет видео или подпапок' });

      Lampa.Select.show({
        title: 'LAN Media · ' + title,
        items: items,
        onSelect: function (item) { if (item && item.action) item.action(); },
        onBack: function () {
          if (backPath) showFolder(nas, backPath, baseName(backPath), parentPath(backPath));
          else mainMenu();
        }
      });
    });
  }

  function connect(nas) {
    currentNas = nas;

    function start() {
      note('Подключаюсь к QNAP…');
      login(nas, function (error) {
        if (error) {
          note('Авторизация QNAP: ' + error.message);
          return;
        }
        showFolder(nas, SHARE_PATH, 'Public', null);
      });
    }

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
      start();
    });
  }

  function mainMenu() {
    Lampa.Select.show({
      title: 'LAN Media ' + VERSION,
      items: NAS.map(function (nas) {
        return {
          title: nas.title,
          action: function () { connect(nas); }
        };
      }),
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
      Lampa.Menu.addButton('🗄️', 'HOME Media', mainMenu);
      window.__lan_media_home_media_button = true;
      console.log('[LAN Media] ' + VERSION + ' loaded');
    } catch (e) {
      if (attempt < 40) setTimeout(function () { addButton(attempt + 1); }, 400);
    }
  }

  function init() {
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