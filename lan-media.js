(function () {
'use strict';

if (!window.Lampa || window.__lan_media_qnap_0110_loaded) return;
window.__lan_media_qnap_0110_loaded = true;
window.lan_media_initialized = true;

var VERSION = '0.11.0-webdav';
var NAS = {
  qnap: { name: 'QNAP WebDAV — локальный', host: 'http://192.168.1.62:8080' },
  qnapExternal: { name: 'QNAP WebDAV — внешний', host: 'http://ssabros.crazedns.ru:8080' }
};
var credentials = {};
var activeNas = null;
var network = (window.Lampa && Lampa.Reguest) ? new Lampa.Reguest() : null;

function note(message) {
  Lampa.Noty.show(String(message), { time: 20000 });
}
function errorToString(err, code) {
  if (!err) return 'unknown error';
  if (typeof err === 'string') return err;
  if (err.message && typeof err.message === 'string') return err.message;
  var parts = [];
  if (err.status !== undefined) parts.push('status ' + err.status);
  if (err.statusText) parts.push(err.statusText);
  if (err.responseText) parts.push(String(err.responseText).slice(0, 200));
  if (code) parts.push('code ' + code);
  try {
    return parts.length ? parts.join(' | ') : JSON.stringify(err).slice(0, 250);
  } catch (e) {
    return String(err);
  }
}
function request(options, callback) {
  var url = options.url;
  var timeout = options.timeout || 20000;
  var method = options.method || 'GET';
  var headers = options.headers || {};
  var body = options.body || null;

  function doAjax() {
    if (!window.$ || !$.ajax) {
      callback(new Error('jQuery недоступен'));
      return;
    }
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
      success: function (data) { callback(null, data); },
      error: function (xhr, status, error) {
        var detail = errorToString(xhr, status) || error || status || 'Ошибка запроса';
        if (xhr && xhr.status === 0) detail = 'Сеть недоступна (status 0). Проверь адрес в браузере.';
        callback(new Error(detail));
      }
    });
  }

  // Try native first, fall back to ajax on any failure (especially status 0)
  if (network && typeof network.native === 'function' && method === 'GET' && !body) {
    try { network.timeout(timeout); } catch (e) {}
    network.native(url, function (raw) {
      callback(null, raw);
    }, function (err, code) {
      console.warn('[LAN Media] native failed, fallback to ajax:', errorToString(err, code));
      doAjax();
    }, null, { dataType: 'text' });
    return;
  }
  doAjax();
}
function askCredentials() {
  var previous = credentials.qnap || {};
  var user = prompt('Логин QNAP:', previous.user || 'SsabroS');
  if (user === null) return false;
  var password = prompt('Пароль QNAP:', '');
  if (password === null) return false;
  credentials.qnap = { user: user, password: password };
  return true;
}
function showError(stage, error) {
  var message = '[' + stage + '] ' + errorToString(error);
  console.error('[LAN Media ' + VERSION + '] ' + message, error);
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

  request({
    url: url,
    method: 'PROPFIND',
    headers: headers,
    body: '<?xml version="1.0" encoding="utf-8" ?><D:propfind xmlns:D="DAV:"><D:prop><D:displayname/><D:resourcetype/><D:getcontentlength/></D:prop></D:propfind>',
    contentType: 'application/xml'
  }, function (error, raw) {
    if (error) { callback(error); return; }
    var xml = String(raw);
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
    if (!entries.length && /<html|unauthorized|401|403/i.test(xml)) {
      callback(new Error('WebDAV отказал (авторизация или путь). Ответ: ' + xml.slice(0, 200)));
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
  if (!entries.length) items.push({ title: 'Список пуст или нет доступа' });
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
  note('Подключение к WebDAV…');
  webdavList(nas, '/', function (error, entries) {
    if (error) { showError('WebDAV', error); return; }
    note('Список получен');
    showEntries(nas.name, entries, mainMenu);
  });
}
function mainMenu() {
  Lampa.Select.show({
    title: 'LAN Media ' + VERSION,
    items: [
      { title: NAS.qnap.name + ' — ' + NAS.qnap.host, action: function () {
        if (askCredentials()) connectNas(NAS.qnap);
      }},
      { title: NAS.qnapExternal.name + ' — ' + NAS.qnapExternal.host, action: function () {
        if (askCredentials()) connectNas(NAS.qnapExternal);
      }},
      { title: 'Проверить оба адреса', action: testHosts },
      { title: 'Информация', action: function () {
        note('Версия ' + VERSION + '. WebDAV (PROPFIND + Basic). Native с фолбэком на $.ajax. Пароль только в памяти.');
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
    else console.error('[LAN Media ' + VERSION + '] Menu unavailable');
    return;
  }
  if (window.__lan_media_qnap_button_added) return;
  try {
    Lampa.Menu.addButton('🗄️', 'LAN MEDIA', mainMenu);
    window.__lan_media_qnap_button_added = true;
    window.lan_media_menu_added = true;
    console.log('[LAN Media] ' + VERSION + ' button added');
  } catch (e) {
    console.error('[LAN Media] button error:', e);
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
