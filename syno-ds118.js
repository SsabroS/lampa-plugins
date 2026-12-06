(function () {
  'use strict';

  var Lampa = window.Lampa;
  var $ = window.jQuery || window.$;
  if (!Lampa || !$ || window.__syno_ds118_plugin) return;
  window.__syno_ds118_plugin = true;

  var TITLE = 'Syno DS118';
  var ADDRESS_KEY = 'syno_ds118_local_address';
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

  function savedOrigin() {
    try {
      return normalizeOrigin(Lampa.Storage.get(ADDRESS_KEY, ''));
    } catch (e) {
      return '';
    }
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
        try { Lampa.Storage.set(ADDRESS_KEY, origin); } catch (e) {}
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
      var args = { folder_path: valueFor(LIST, path), offset: offset, limit: PAGE_SIZE };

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
            entries.push({ title: row.name, path: row.path, folder: row.isdir === true });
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

  function signIn(onReady, onError) {
    discover(function (error) {
      if (error) {
        onError(error);
        return;
      }
      prompt('Имя пользователя DSM', account, false, function (username) {
        username = username.trim();
        if (!username) return;
        prompt('Пароль DSM', '', true, function (password) {
          function login(otp) {
            var args = { account: username, passwd: password, session: 'FileStation', format: 'sid' };
            if (apis[AUTH].version >= 6) args.enable_syno_token = 'yes';
            if (otp) args.otp_code = otp;
            call(AUTH, 'login', args, null, true, function (loginError, data) {
              if (loginError && loginError.code === 403 && !otp) {
                prompt('Код двухфакторной проверки DSM', '', true, function (code) {
                  if (code.trim()) login(code.trim());
                });
                return;
              }
              password = '';
              if (loginError || !data || typeof data.sid !== 'string' || !data.sid) {
                onError(loginError || new Error('DSM не выдал сессию File Station.'));
                return;
              }
              account = username;
              session = { sid: data.sid, token: data.synotoken || '' };
              onReady();
            });
          }
          login('');
        });
      });
    });
  }

  function play(entry) {
    if (!session || !isVideoPath(entry.path) || entry.path === VIDEO_ROOT) return;
    var params = parameters(DOWNLOAD, 'download', {
      path: JSON.stringify([entry.path]),
      mode: valueFor(DOWNLOAD, 'open')
    }, session);
    var title = entry.title.replace(/\.[^.]+$/, '');
    var url = origin + '/webapi/' + apis[DOWNLOAD].path + '?' + encode(params);
    Lampa.Player.play({ title: title, url: url });
  }

  function addStyles() {
    if (document.getElementById('syno-ds118-css')) return;
    var style = document.createElement('style');
    style.id = 'syno-ds118-css';
    style.textContent = [
      '.syno-ds118{height:100%;overflow:hidden;color:#f2f5fa}',
      '.syno-ds118__head{padding:1em 1.2em;border-bottom:1px solid rgba(255,255,255,.17);font-size:1.15em;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.syno-ds118__body{padding:.75em 1.2em 2em}',
      '.syno-ds118__row{display:flex;align-items:center;gap:.8em;min-height:2.8em;margin:.3em .14em;padding:.42em .7em;border-radius:.5em;background:rgba(255,255,255,.075)}',
      '.syno-ds118__row.focus{background:#16425e;box-shadow:0 0 0 .12em #a3e3ff}',
      '.syno-ds118__icon{flex:0 0 1.45em;color:#a3e3ff}.syno-ds118__icon svg{display:block;width:100%}',
      '.syno-ds118__title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.syno-ds118__status{padding:.6em .7em;color:#c1cbd4}'
    ].join('');
    document.head.appendChild(style);
  }

  var ICON_SERVER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h1m-1 9h1m3-9h6m-6 9h6"/></svg>';
  var ICON_FOLDER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
  var ICON_PLAY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="m9 5 11 7-11 7z"/></svg>';

  function Browser() {
    var owner = this;
    var screen = $('<div class="syno-ds118"></div>');
    var heading = $('<div class="syno-ds118__head"></div>');
    var body = $('<div class="syno-ds118__body"></div>');
    var scroll = new Lampa.Scroll({ mask: true, over: true });
    var stack = [{ title: 'video', path: VIDEO_ROOT }];
    var requestId = 0;
    var started = false;
    var last = false;

    function status(message) {
      body.append($('<div class="syno-ds118__status"></div>').text(message));
    }

    function row(title, icon, action, path) {
      var item = $('<div class="syno-ds118__row selector"></div>');
      item.append($('<span class="syno-ds118__icon"></span>').html(icon));
      item.append($('<div class="syno-ds118__title"></div>').text(title));
      item.on('hover:focus', function () {
        last = item[0];
        stack[stack.length - 1].focus = path || null;
        scroll.update(item, true);
      });
      item.on('hover:enter', action);
      body.append(item);
      return item[0];
    }

    function refreshFocus() {
      if (started && owner.activity) owner.activity.toggle();
    }

    function showError(error) {
      last = false;
      body.empty();
      status(errorMessage(error));
      row(session ? 'Повторить' : 'Войти в DSM', ICON_SERVER, function () { load(!session); });
      addressRow();
      refreshFocus();
    }

    function addressRow() {
      row('Адрес Synology', ICON_SERVER, function () {
        editAddress(function () {
          stack = [{ title: 'video', path: VIDEO_ROOT }];
          load();
        });
      });
    }

    function load(openSignIn) {
      var id = ++requestId;
      var folder = stack[stack.length - 1];
      last = false;
      body.empty();
      scroll.reset();
      heading.text([TITLE].concat(stack.map(function (part) { return part.title; })).join('  ›  '));

      function isCurrent() { return id === requestId; }

      function read() {
        if (!isCurrent()) return;
        body.empty();
        status('Читаю папки Synology…');
        readFolder(folder.path, isCurrent, function (error, entries) {
          if (error) {
            showError(error);
            return;
          }
          body.empty();
          if (stack.length > 1) row('Назад', ICON_FOLDER, back);
          entries.forEach(function (entry) {
            var element = row(entry.title, entry.folder ? ICON_FOLDER : ICON_PLAY, function () {
              if (entry.folder) {
                stack.push({ title: entry.title, path: entry.path });
                load();
              } else {
                play(entry);
              }
            }, entry.path);
            if (folder.focus === entry.path) last = element;
          });
          if (!entries.length) status('В папке нет видео или подпапок.');
          if (!body.find('.selector').length) row('Обновить', ICON_SERVER, load);
          if (folder.path === VIDEO_ROOT) addressRow();
          refreshFocus();
        });
      }

      if (session) {
        read();
      } else {
        status('Войди в DSM, чтобы открыть общие папки.');
        function beginSignIn() {
          signIn(read, function (error) { if (isCurrent()) showError(error); });
        }
        row('Войти в DSM', ICON_SERVER, beginSignIn);
        addressRow();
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
      if (navigator && typeof navigator.canmove === 'function' && navigator.canmove(direction)) {
        navigator.move(direction);
      }
    }

    this.create = function () {
      screen.append(heading).append(scroll.render());
      scroll.append(body);
      scroll.minus(heading);
      load();
      return screen;
    };
    this.start = function () {
      started = true;
      Lampa.Controller.add('content', {
        toggle: function () {
          Lampa.Controller.collectionSet(scroll.render());
          Lampa.Controller.collectionFocus(last || false, scroll.render());
        },
        left: function () { Lampa.Controller.toggle('menu'); },
        up: function () { move('up'); },
        down: function () { move('down'); },
        back: back
      });
      Lampa.Controller.toggle('content');
    };
    this.pause = function () {};
    this.stop = function () {};
    this.render = function () { return screen; };
    this.destroy = function () {
      requestId++;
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
