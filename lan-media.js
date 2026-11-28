(function () {
'use strict';

if (!window.Lampa || window.__lan_media_qnap_0103_loaded) return;
window.__lan_media_qnap_0103_loaded = true;
window.lan_media_initialized = true;

var VERSION = '0.10.3-qnap-dual-login';
var NAS = {
  qnap: { name: 'QNAP — локальный IP', type: 'qnap', host: 'http://192.168.1.62:8080' },
  qnapExternal: { name: 'QNAP — внешний адрес', type: 'qnap', host: 'http://ssabros.crazedns.ru:8080' }
};
var credentials = {};
var sessions = {};
var activeNas = null;
var network = (window.Lampa && Lampa.Reguest) ? new Lampa.Reguest() : null;

function note(message) {
  Lampa.Noty.show(String(message), { time: 18000 });
}
function errorToString(err, code) {
  if (!err) return 'unknown error';
  if (typeof err === 'string') return err;
  if (err.message && typeof err.message === 'string') return err.message;
  var parts = [];
  if (err.status !== undefined) parts.push('status ' + err.status);
  if (err.statusText) parts.push(err.statusText);
  if (err.responseText) parts.push(String(err.responseText).slice(0, 220));
  if (err.responseJSON) parts.push(JSON.stringify(err.responseJSON).slice(0, 220));
  if (code) parts.push('code ' + code);
  if (err.exception) parts.push(String(err.exception));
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

  if (network && typeof network.native === 'function') {
    try { network.timeout(timeout); } catch (e) {}
    network.native(url, function (raw) {
      callback(null, raw);
    }, function (err, code) {
      var msg = errorToString(err, code);
      if (!code && /0|timeout|network|CORS|failed|status 0/i.test(msg)) {
        msg += ' — сеть/CORS. На Android используется native.';
      }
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
      if (xhr && xhr.status === 0) detail = 'CORS или сеть недоступна (status 0). На веб-версии нужен Android-приложение или прокси.';
      callback(new Error(detail));
    };
    $.ajax(options);
    return;
  }
  callback(new Error('Lampa.Reguest и jQuery недоступны'));
}
function parseJson(raw, callback) {
  if (raw && typeof raw === 'object') {
    callback(null, raw);
    return;
  }
  try {
    callback(null, JSON.parse(String(raw)));
  } catch (e) {
    callback(new Error('Ответ не JSON: ' + String(raw).slice(0, 280)));
  }
}
function askCredentials(nas) {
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
function tryQnapLogin(nas, usePlain, callback) {
  var auth = credentials.qnap;
  var data = { user: auth.user, serviceKey: 1 };
  if (usePlain) {
    data.plain_pwd = auth.password;
  } else {
    var encoded = encodePwd(auth.password);
    if (!encoded) {
      callback(new Error('Не удалось закодировать пароль'));
      return;
    }
    data.pwd = encoded;
  }
  request({
    url: nas.host + '/cgi-bin/authLogin.cgi',
    method: 'GET',
    data: data
  }, function (error, raw) {
    if (error) { callback(error); return; }
    var xml = String(raw);
    var passed = (xml.match(/<authPassed[^>]*>([\s\S]*?)<\/authPassed>/i) || [])[1];
    var sid = (xml.match(/<authSid[^>]*>([\s\S]*?)<\/authSid>/i) || [])[1];
    sid = sid ? sid.replace(/<!\[CDATA\[|\]\]>/g, '').trim() : '';
    var method = usePlain ? 'plain_pwd' : 'encoded';
    console.log('[LAN Media] QNAP login (' + method + '): authPassed=' + String(passed || 'missing').trim() + ', sid=' + (sid ? 'yes' : 'no'));
    if (String(passed || '').trim() === '1' && sid) {
      sessions.qnap = sid;
      callback(null);
      return;
    }
    var safeXml = xml.replace(/(<authSid[^>]*>)[\s\S]*?(<\/authSid>)/i, '$1[REDACTED]$2');
    callback(new Error('Login failed (' + method + '). Ответ: ' + safeXml.slice(0, 280)));
  });
}
function qnapLogin(callback) {
  var nas = activeNas || NAS.qnap;
  // Сначала классический encoded, при неудаче — plain_pwd
  tryQnapLogin(nas, false, function (err1) {
    if (!err1) { callback(null); return; }
    console.warn('[LAN Media] encoded login failed, trying plain_pwd…');
    tryQnapLogin(nas, true, function (err2) {
      if (!err2) { callback(null); return; }
      callback(new Error('Auth failed both ways. Encoded: ' + errorToString(err1) + ' | Plain: ' + errorToString(err2)));
    });
  });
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
        callback(new Error('QNAP ответил, но формат неизвестен: ' + JSON.stringify(data).slice(0, 350)));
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
        note('Версия ' + VERSION + '. Два способа входа (encoded + plain_pwd). Пароль только в памяти. Лучше на Android.');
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
