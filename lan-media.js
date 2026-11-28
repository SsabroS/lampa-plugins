(function () {
'use strict';

if (!window.Lampa || window.__lan_media_qnap_0104_loaded) return;
window.__lan_media_qnap_0104_loaded = true;
window.lan_media_initialized = true;

var VERSION = '0.10.4-qnap-tizen-fix';
var NAS = {
  qnap: { name: 'QNAP — локальный IP', type: 'qnap', host: 'http://192.168.1.62:8080' },
  qnapExternal: { name: 'QNAP — внешний адрес', type: 'qnap', host: 'http://ssabros.crazedns.ru:8080' }
};
var credentials = {};
var sessions = {};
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
  if (err.responseText) parts.push(String(err.responseText).slice(0, 250));
  if (code) parts.push('code ' + code);
  try {
    if (parts.length) return parts.join(' | ');
    return JSON.stringify(err).slice(0, 300);
  } catch (e) {
    return String(err);
  }
}
function request(options, callback) {
  var url = options.url;
  if (options.data && typeof options.data === 'object') {
    var qs = Object.keys(options.data).map(function (k) {
      return encodeURIComponent(k) + '=' + encodeURIComponent(String(options.data[k]));
    }).join('&');
    url += (url.indexOf('?') >= 0 ? '&' : '?') + qs;
  }
  var timeout = options.timeout || 20000;

  // On Tizen / non-Android prefer $.ajax (native may not exist or fail differently)
  var useNative = network && typeof network.native === 'function' && !/tizen|webos|lg/i.test(navigator.userAgent || '');

  if (useNative) {
    try { network.timeout(timeout); } catch (e) {}
    network.native(url, function (raw) {
      callback(null, raw);
    }, function (err, code) {
      var msg = errorToString(err, code);
      console.error('[LAN Media] native error:', err, code);
      callback(new Error(msg));
    }, null, { dataType: 'text' });
    return;
  }

  if (window.$ && $.ajax) {
    options.timeout = timeout;
    options.cache = false;
    options.dataType = options.dataType || 'text';
    options.success = function (data) { callback(null, data); };
    options.error = function (xhr, status, error) {
      var detail = errorToString(xhr, status) || error || status || 'Ошибка запроса';
      if (xhr && xhr.status === 0) detail = 'Сеть недоступна (status 0). На Tizen проверь адрес в браузере ТВ.';
      callback(new Error(detail));
    };
    $.ajax(options);
    return;
  }
  callback(new Error('Lampa.Reguest и jQuery недоступны'));
}
function parseXmlField(xml, tag) {
  var m = String(xml).match(new RegExp('<' + tag + '[^>]*>([\\s\\S]*?)<\\/' + tag + '>', 'i'));
  if (!m) return '';
  return m[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim();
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
function encodePwd(password) {
  try {
    return btoa(unescape(encodeURIComponent(password)));
  } catch (e) {
    return null;
  }
}
function tryQnapLoginVariant(nas, variant, callback) {
  var auth = credentials.qnap;
  var data = { user: auth.user };
  var label = variant;

  if (variant === 'encoded') {
    data.pwd = encodePwd(auth.password);
    data.serviceKey = 1;
  } else if (variant === 'plain') {
    data.plain_pwd = auth.password;
    data.serviceKey = 1;
  } else if (variant === 'encoded-noservice') {
    data.pwd = encodePwd(auth.password);
  } else if (variant === 'plain-noservice') {
    data.plain_pwd = auth.password;
  } else {
    callback(new Error('unknown variant'));
    return;
  }

  if (!data.pwd && !data.plain_pwd) {
    callback(new Error('empty password param'));
    return;
  }

  request({
    url: nas.host + '/cgi-bin/authLogin.cgi',
    method: 'GET',
    data: data
  }, function (error, raw) {
    if (error) { callback(error); return; }
    var xml = String(raw);
    var passed = parseXmlField(xml, 'authPassed');
    var sid = parseXmlField(xml, 'authSid');
    var errCode = parseXmlField(xml, 'errorValue') || parseXmlField(xml, 'error');
    console.log('[LAN Media] QNAP login (' + label + '): passed=' + (passed || 'missing') + ', sid=' + (sid ? 'yes' : 'no') + ', err=' + (errCode || '-'));
    if (passed === '1' && sid) {
      sessions.qnap = sid;
      callback(null);
      return;
    }
    var safe = xml.replace(/(<authSid[^>]*>)[\s\S]*?(<\/authSid>)/i, '$1[REDACTED]$2');
    callback(new Error(label + ' failed. errCode=' + (errCode || 'none') + ' | ' + safe.slice(0, 220)));
  });
}
function qnapLogin(callback) {
  var nas = activeNas || NAS.qnap;
  var variants = ['encoded', 'plain', 'encoded-noservice', 'plain-noservice'];
  var idx = 0;
  function next(lastErr) {
    if (idx >= variants.length) {
      callback(lastErr || new Error('all login variants failed'));
      return;
    }
    var v = variants[idx++];
    tryQnapLoginVariant(nas, v, function (err) {
      if (!err) { callback(null); return; }
      console.warn('[LAN Media] variant ' + v + ' failed:', err.message);
      next(err);
    });
  }
  next();
}
function qnapTree(node, callback) {
  var nas = activeNas || NAS.qnap;
  request({
    url: nas.host + '/cgi-bin/filemanager/utilRequest.cgi',
    method: 'GET',
    data: { func: 'get_tree', sid: sessions.qnap, is_iso: 0, node: node || 'share_root' }
  }, function (error, raw) {
    if (error) { callback(error); return; }
    parseJson(raw, function (parseError, data) {
      if (parseError) { callback(new Error('QNAP get_tree: ' + parseError.message)); return; }
      var entries = Array.isArray(data) ? data :
        (data && Array.isArray(data.datas) ? data.datas :
        (data && Array.isArray(data.data) ? data.data :
        (data && Array.isArray(data.tree) ? data.tree : null)));
      if (!entries) {
        callback(new Error('QNAP ответил, но формат неизвестен: ' + JSON.stringify(data).slice(0, 300)));
        return;
      }
      callback(null, entries.map(function (entry) {
        return {
          name: entry.text || entry.name || entry.filename || entry.label || entry.id || 'Без имени',
          path: entry.id || entry.path || entry.node || entry.text,
          dir: entry.isdir !== false && entry.isfolder !== 0
        };
      }));
    });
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
  qnapTree(entry.path, function (error, entries) {
    if (error) { showError('QNAP: чтение папки', error); return; }
    showEntries(entry.name, entries, function () { connectQnap(activeNas); });
  });
}
function connectQnap(nas) {
  activeNas = nas || NAS.qnap;
  note('Подключение к QNAP…');
  qnapLogin(function (error) {
    if (error) { showError('QNAP авторизация', error); return; }
    note('Авторизация успешна, загружаю общие папки…');
    qnapTree('share_root', function (treeError, entries) {
      if (treeError) { showError('QNAP список общих папок', treeError); return; }
      showEntries('QNAP — общие папки', entries, mainMenu);
    });
  });
}
function mainMenu() {
  Lampa.Select.show({
    title: 'LAN Media ' + VERSION,
    items: [
      { title: NAS.qnap.name + ' — ' + NAS.qnap.host, action: function () {
        if (askCredentials()) connectQnap(NAS.qnap);
      }},
      { title: NAS.qnapExternal.name + ' — ' + NAS.qnapExternal.host, action: function () {
        if (askCredentials()) connectQnap(NAS.qnapExternal);
      }},
      { title: 'Проверить оба адреса (HTTP)', action: testHosts },
      { title: 'Информация', action: function () {
        note('Версия ' + VERSION + '. 4 варианта логина. На Tizen используется $.ajax. Пароль только в памяти.');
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
    request({ url: nas.host + '/', method: 'GET', timeout: 12000 }, function (error) {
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
