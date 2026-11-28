(function () {
'use strict';

if (!window.Lampa || window.__lan_media_qnap_0120_loaded) return;
window.__lan_media_qnap_0120_loaded = true;
window.lan_media_initialized = true;

var VERSION = '0.13.2-qnap-public-root';
var NAS = {
  qnap: { name: 'QNAP WebDAV HTTP — локальный', host: 'http://192.168.1.62:5006' },
  qnapExternal: { name: 'QNAP WebDAV HTTP — внешний', host: 'http://ssabros.crazedns.ru:5006' }
};
var activeNas = null;
var network = (window.Lampa && Lampa.Reguest) ? new Lampa.Reguest() : null;
var isTizen = /tizen|Tizen/i.test(navigator.userAgent || '');
var isAndroidNative = typeof AndroidJS !== 'undefined' && AndroidJS && typeof AndroidJS.httpReq === 'function';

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
function getCredentials() {
  var user = (Lampa.Storage && Lampa.Storage.field) ? Lampa.Storage.field('lanmedia_user') : '';
  var password = (Lampa.Storage && Lampa.Storage.field) ? Lampa.Storage.field('lanmedia_password') : '';
  return { user: user || '', password: password || '' };
}
function request(options, callback) {
  var url = options.url;
  var timeout = options.timeout || 20000;
  var method = options.method || 'GET';
  var headers = options.headers || {};
  var body = options.body || null;
  log('request ' + method + ' ' + url + ' (androidNative=' + isAndroidNative + ', tizen=' + isTizen + ')');

  function describeHttpError(message) {
    if (/\b401\b/.test(message)) return 'HTTP 401: WebDAV требует авторизацию или логин/пароль не подходят.';
    if (/\b403\b/.test(message)) return 'HTTP 403: WebDAV-служба ответила, но запретила доступ. Проверь WebDAV permissions, права общей папки и IP Access Protection в QNAP.';
    if (/status 0|network|connection|CORS|preflight/i.test(message)) return 'Нет HTTP-ответа: проверь сеть, DNS и доступность WebDAV; для браузерной версии также возможен CORS.';
    return message || 'Ошибка запроса';
  }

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
        var detail = describeHttpError(errorToString(xhr, status) || error || status || '');
        log('ajax error: ' + detail);
        callback(new Error(detail));
      }
    });
  }

  // Android Lampa has a native OkHttp bridge. Current AndroidJS supports
  // arbitrary verbs (including PROPFIND), headers and an XML request body.
  // Use it to avoid WebView CORS/preflight restrictions.
  if (isAndroidNative && network && typeof network.native === 'function') {
    log('using Android native HTTP bridge');
    try { network.timeout(timeout); } catch (e) {}
    network.native(url, function (raw) {
      log('Android native success, response length=' + (raw ? String(raw).length : 0));
      callback(null, raw);
    }, function (err, code) {
      var detail = describeHttpError(errorToString(err, code));
      log('Android native error: ' + detail);
      callback(new Error(detail));
    }, body, {
      type: method,
      headers: headers,
      timeout: timeout,
      dataType: 'text',
      contentType: options.contentType || ''
    });
    return;
  }

  doAjax();
}
function showError(stage, error) {
  var message = '[' + stage + '] ' + errorToString(error);
  log('ERROR ' + message);
  note(message);
}
function getAuthHeader() {
  var auth = getCredentials();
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
    var blocks = xml.split(/<(?:[A-Za-z0-9_.-]+:)?response\b/i).slice(1);
    var currentPath = String(path || '/').replace(/\/$/, '') || '/';
    blocks.forEach(function (block) {
      var hrefMatch = block.match(/<(?:[A-Za-z0-9_.-]+:)?href\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_.-]+:)?href\s*>/i);
      if (!hrefMatch) return;
      var href = hrefMatch[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim();
      href = href.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
      var hrefPath = href.replace(/^https?:\/\/[^/]+/i, '');
      if (!hrefPath) hrefPath = '/';
      var normalizedPath = hrefPath.replace(/\/$/, '') || '/';
      if (normalizedPath === currentPath) return;
      var segments = hrefPath.split('/').filter(Boolean);
      var last = segments.length ? segments[segments.length - 1] : '';
      var name = last;
      try { name = decodeURIComponent(last); } catch (e) {}
      if (!name || name === '.' || name === '..') return;
      var isDir = /<(?:[A-Za-z0-9_.-]+:)?collection\b/i.test(block);
      entries.push({ name: name, path: hrefPath, dir: isDir });
    });
    log('parsed entries: ' + entries.length);
    if (!entries.length) {
      callback(new Error('WebDAV ответ получен, но элементы не найдены. HTTP-служба доступна; проверь WebDAV-корень и права общей папки. Ответ: ' + xml.slice(0, 220)));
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
  var auth = getCredentials();
  if (!auth.user) {
    note('Сначала заполни логин и пароль в Настройки → LAN Media');
    return;
  }
  activeNas = nas;
  note('Подключение к ' + nas.host + '…');
  webdavList(nas, '/Public/', function (error, entries) {
    if (error) { showError('WebDAV', error); return; }
    note('Список получен: ' + entries.length);
    showEntries(nas.name, entries, mainMenu);
  });
}
function mainMenu() {
  log('mainMenu opened');
  var auth = getCredentials();
  Lampa.Select.show({
    title: 'LAN Media ' + VERSION,
    items: [
      { title: NAS.qnap.name + ' — ' + NAS.qnap.host, action: function () { connectNas(NAS.qnap); } },
      { title: NAS.qnapExternal.name + ' — ' + NAS.qnapExternal.host, action: function () { connectNas(NAS.qnapExternal); } },
      { title: 'Проверить оба адреса', action: testHosts },
      { title: 'Логин: ' + (auth.user || 'не задан'), action: function () {
        note('Логин и пароль задаются в Настройки → LAN Media');
      }},
      { title: 'Информация', action: function () {
        note('Версия ' + VERSION + '. WebDAV HTTP на порту 5006. Начальная папка: Public. Логин/пароль в Настройках.');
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
  var auth = getAuthHeader();
  targets.forEach(function (nas) {
    var headers = { Depth: '0' };
    if (auth) headers.Authorization = auth;
    request({
      url: nas.host.replace(/\/$/, '') + '/Public/',
      method: 'PROPFIND',
      headers: headers,
      body: '<?xml version="1.0" encoding="utf-8"?><D:propfind xmlns:D="DAV:"><D:prop><D:resourcetype/></D:prop></D:propfind>',
      contentType: 'application/xml',
      timeout: 10000
    }, function (error, raw) {
      var result = error ? errorToString(error) : 'WebDAV ответ получен (' + String(raw || '').length + ' байт)';
      results.push(nas.name + ': ' + result);
      pending--;
      if (!pending) note(results.join(' | '));
    });
  });
}
function registerSettings() {
  if (!Lampa.SettingsApi || typeof Lampa.SettingsApi.addComponent !== 'function') {
    log('SettingsApi unavailable');
    return;
  }
  try {
    Lampa.SettingsApi.addComponent({
      component: 'lanmedia',
      name: 'LAN Media',
      icon: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" d="M4 4h16v4H4V4zm0 6h16v10H4V10zm2 2v6h12v-6H6z"/></svg>'
    });
    Lampa.SettingsApi.addParam({
      component: 'lanmedia',
      param: { name: 'lanmedia_user', type: 'input', placeholder: 'SsabroS', default: '' },
      field: { name: 'Логин QNAP', description: 'Имя пользователя для WebDAV' }
    });
    Lampa.SettingsApi.addParam({
      component: 'lanmedia',
      param: { name: 'lanmedia_password', type: 'input', placeholder: '******', default: '' },
      field: { name: 'Пароль QNAP', description: 'Пароль (хранится в настройках Lampa)' }
    });
    log('Settings registered');
  } catch (e) {
    log('Settings error: ' + errorToString(e));
  }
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
function init() {
  registerSettings();
  addButton(0);
}
if (window.appready) init();
else if (Lampa.Listener && typeof Lampa.Listener.follow === 'function') {
  Lampa.Listener.follow('app', function (event) {
    if (event && event.type === 'ready') init();
  });
  setTimeout(init, 2000);
} else init();
})();
