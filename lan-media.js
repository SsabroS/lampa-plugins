(function () {
'use strict';

if (!window.Lampa || window.__lan_media_qnap_0113_loaded) return;
window.__lan_media_qnap_0113_loaded = true;
window.lan_media_initialized = true;

var VERSION = '0.11.3-webdav-fix';
var NAS = {
  qnap: { name: 'QNAP WebDAV — локальный', host: 'http://192.168.1.62:8080' },
  qnapExternal: { name: 'QNAP WebDAV — внешний', host: 'http://ssabros.crazedns.ru:8080' }
};
var credentials = {};
var activeNas = null;
var network = (window.Lampa && Lampa.Reguest) ? new Lampa.Reguest() : null;
var isTizen = /tizen|Tizen/i.test(navigator.userAgent || '');

function log(msg, extra) {
  console.log('[LAN Media ' + VERSION + '] ' + msg, extra || '');
}
function note(message) {
  var text = String(message);
  log('Noty: ' + text);
  Lampa.Noty.show(text, { time: 20000 });
}
function errorToString(err, code) {
  if (!err && err !== 0) return 'no error object';
  if (typeof err === 'string') return err || 'empty string';
  if (err && err.message && typeof err.message === 'string') return err.message;
  var parts = [];
  if (err && err.status !== undefined) parts.push('status ' + err.status);
  if (err && err.statusText) parts.push(String(err.statusText));
  if (err && err.responseText) parts.push(String(err.responseText).slice(0, 180));
  if (code) parts.push('code ' + code);
  try {
    if (parts.length) return parts.join(' | ');
    var s = JSON.stringify(err);
    return s && s !== '{}' && s !== '[]' ? s.slice(0, 200) : 'empty error (' + typeof err + ')';
  } catch (e) {
    return String(err);
  }
}
function restoreController() {
  setTimeout(function () {
    try {
      if (Lampa.Controller && typeof Lampa.Controller.toggle === 'function') {
        Lampa.Controller.toggle('content');
      }
    } catch (e) {}
  }, 150);
}
function request(options, callback) {
  var url = options.url;
  var timeout = options.timeout || 20000;
  var method = options.method || 'GET';
  var headers = options.headers || {};
  var body = options.body || null;
  log('request ' + method + ' ' + url + ' (tizen=' + isTizen + ')');

  function doAjax() {
    if (!window.$ || !$.ajax) {
      callback(new Error('jQuery недоступен'));
      return;
    }
    log('using $.ajax');
    $.ajax({
      url: url,
      method: method,
      headers: headers,
      data: body,
      timeout: timeout,
      cache: false,
      dataType: 'text',
      processData: false,
      contentType: options.contentType || false,
      success: function (data) {
        log('ajax success, length=' + (data ? String(data).length : 0));
        callback(null, data);
      },
      error: function (xhr, status, error) {
        var detail = errorToString(xhr, status) || error || status || 'Ошибка запроса';
        if (xhr && xhr.status === 0) detail = 'Сеть недоступна (status 0). На Android WebDAV через ajax может блокироваться.';
        log('ajax error: ' + detail);
        callback(new Error(detail));
      }
    });
  }

  // native only for simple GET without body
  if (!isTizen && network && typeof network.native === 'function' && method === 'GET' && !body) {
    log('trying native');
    try { network.timeout(timeout); } catch (e) {}
    network.native(url, function (raw) {
      log('native success');
      callback(null, raw);
    }, function (err, code) {
      log('native failed: ' + errorToString(err, code) + ', fallback to ajax');
      doAjax();
    }, null, { dataType: 'text' });
    return;
  }
  doAjax();
}
function askInput(title, defaultValue, callback) {
  if (Lampa.Input && typeof Lampa.Input.edit === 'function') {
    Lampa.Input.edit({
      title: title,
      value: defaultValue || '',
      free: true,
      nosave: true
    }, function (value) {
      restoreController();
      callback(value);
    });
    return;
  }
  var result = prompt(title, defaultValue || '');
  callback(result);
}
function askCredentials(callback) {
  var previous = credentials.qnap || {};
  askInput('Логин QNAP', previous.user || 'SsabroS', function (user) {
    if (user === null || user === undefined || user === false || user === '') {
      callback(false);
      return;
    }
    askInput('Пароль QNAP', '', function (password) {
      if (password === null || password === undefined || password === false) {
        callback(false);
        return;
      }
      credentials.qnap = { user: String(user), password: String(password) };
      log('credentials set for ' + user);
      restoreController();
      callback(true);
    });
  });
}
function showError(stage, error) {
  var message = '[' + stage + '] ' + errorToString(error);
  log('ERROR ' + message);
  note(message);
}
function getAuthHeader() {
  var auth = credentials.qnap || {};
  if (!auth.user) return '';
  try {
    return 'Basic ' + btoa(unescape(encodeURIComponent(auth.user + ':' + (auth.password || ''))));
  } catch (e) {
    return '';
  }
}
function webdavList(nas, path, callback) {
  var url = nas.host.replace(/\/$/, '') + (path || '/');
  var auth = getAuthHeader();
  var headers = { Depth: '1' };
  if (auth) headers.Authorization = auth;
  log('webdavList ' + url);

  request({
    url: url,
    method: 'PROPFIND',
    headers: headers,
    body: '<?xml version="1.0" encoding="utf-8" ?><D:propfind xmlns:D="DAV:"><D:prop><D:displayname/><D:resourcetype/><D:getcontentlength/></D:prop></D:propfind>',
    contentType: 'application/xml'
  }, function (error, raw) {
    if (error) { callback(error); return; }
    var xml = String(raw || '');
    log('webdav response length=' + xml.length + ' start=' + xml.slice(0, 120));
    var entries = [];
    var responses = xml.split(/<D:response|<d:response/i).slice(1);
    responses.forEach(function (block) {
      var href = (block.match(/<(?:D:)?href[^>]*>([\s\S]*?)<\/(?:D:)?href>/i) || [])[1];
      if (!href) return;
      href = href.replace(/<!\[CDATA\[|\]\]>/g, '').trim();
      var name = decodeURIComponent(href.split('/').filter(Boolean).pop() || href);
      var isDir = /<(?:D:)?collection/i.test(block);
      if (href === path || href === path + '/' || name === '.' || name === '..') return;
      entries.push({ name: name, path: href, dir: isDir });
    });
    log('parsed entries: ' + entries.length);
    if (!entries.length) {
      callback(new Error('Нет элементов или не WebDAV. Ответ: ' + xml.slice(0, 200)));
      return;
    }
    callback(null, entries);
  });
}
function showEntries(title, entries, backAction) {
  var items = [];
  if (backAction) items.push({ title: '← Назад', action: backAction });
  entries.forEach(function (entry) {
    items.push({
      title: (entry.dir ? '📁 ' : '🎬 ') + entry.name,
      action: function () {
        if (entry.dir) openFolder(entry);
        else note('Файл: ' + entry.name + ' (воспроизведение — следующий этап)');
      }
    });
  });
  if (!entries.length) items.push({ title: 'Список пуст' });
  Lampa.Select.show({
    title: title,
    items: items,
    onSelect: function (item) { if (item && item.action) item.action(); },
    onBack: function () { mainMenu(); }
  });
}
function openFolder(entry) {
  if (!activeNas) return;
  webdavList(activeNas, entry.path, function (error, entries) {
    if (error) { showError('WebDAV папка', error); return; }
    showEntries(entry.name, entries, function () { connectNas(activeNas); });
  });
}
function connectNas(nas) {
  activeNas = nas;
  note('Подключение к ' + nas.host + '…');
  webdavList(nas, '/', function (error, entries) {
    if (error) { showError('WebDAV', error); return; }
    note('Список получен: ' + entries.length);
    showEntries(nas.name, entries, mainMenu);
  });
}
function startConnect(nas) {
  askCredentials(function (ok) {
    if (ok) connectNas(nas);
    else note('Ввод отменён');
  });
}
function mainMenu() {
  log('mainMenu opened');
  Lampa.Select.show({
    title: 'LAN Media ' + VERSION,
    items: [
      { title: NAS.qnap.name + ' — ' + NAS.qnap.host, action: function () { startConnect(NAS.qnap); } },
      { title: NAS.qnapExternal.name + ' — ' + NAS.qnapExternal.host, action: function () { startConnect(NAS.qnapExternal); } },
      { title: 'Проверить оба адреса', action: testHosts },
      { title: 'Информация', action: function () {
        note('Версия ' + VERSION + '. Tizen=' + isTizen + '. WebDAV. После ввода возвращает управление.');
      }}
    ],
    onSelect: function (item) { if (item && item.action) item.action(); },
    onBack: function () { Lampa.Controller.toggle('menu'); }
  });
}
function testHosts() {
  var targets = [NAS.qnap, NAS.qnapExternal];
  var pending = targets.length;
  var results = [];
  targets.forEach(function (nas) {
    request({ url: nas.host + '/', method: 'GET', timeout: 10000 }, function (error) {
      results.push(nas.name + ': ' + (error ? errorToString(error) : 'OK'));
      pending--;
      if (!pending) note(results.join(' | '));
    });
  });
}
function addButton(attempt) {
  attempt = attempt || 0;
  if (!Lampa.Menu || typeof Lampa.Menu.addButton !== 'function') {
    if (attempt < 40) setTimeout(function () { addButton(attempt + 1); }, 400);
    else {
      log('Menu unavailable after retries');
      console.error('[LAN Media ' + VERSION + '] Menu unavailable');
    }
    return;
  }
  if (window.__lan_media_qnap_button_added) return;
  try {
    Lampa.Menu.addButton('🗄️', 'LAN MEDIA', mainMenu);
    window.__lan_media_qnap_button_added = true;
    window.lan_media_menu_added = true;
    log('button added, tizen=' + isTizen);
  } catch (e) {
    log('button error: ' + errorToString(e));
    if (attempt < 40) setTimeout(function () { addButton(attempt + 1); }, 400);
  }
}
if (window.appready) addButton(0);
else if (Lampa.Listener && typeof Lampa.Listener.follow === 'function') {
  Lampa.Listener.follow('app', function (event) {
    if (event && event.type === 'ready') addButton(0);
  });
  setTimeout(function () { addButton(0); }, 2000);
} else addButton(0);
})();
