'use strict';

// GitHub Pages 與 Apps Script 之間的傳送層。
window.AI_BRIDGE = (() => {
  const config = window.AI_LMS_CONFIG || {};
  let serial = 0;
  const endpoint = () => String(config.APPS_SCRIPT_URL || '').trim();

  function configured() {
    return /^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec$/.test(endpoint());
  }

  function login(email, name) {
    if (!configured()) return Promise.reject(new Error('請先在 config.js 填入 Apps Script 部署網址'));
    const request = anonymous => new Promise((resolve, reject) => {
      const callback = `__AI_LMS_CB_${++serial}`;
      const script = document.createElement('script');
      let done = false;
      const timer = setTimeout(() => finish(new Error('讀取逾時；請確認 Apps Script 部署、網路及帳號狀態')), 20000);
      function finish(error, result) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        script.remove();
        delete window[callback];
        if (error) reject(error);
        else if (!result?.ok) reject(new Error(result?.error || '登入讀取失敗'));
        else resolve({store: result.store, catalog: result.catalog || {courses: [], materials: {}}});
      }
      window[callback] = result => finish(null, result);
      script.onerror = () => {
        const error = new Error('Apps Script 連線被阻擋或無法載入');
        error.code = 'SCRIPT_LOAD';
        finish(error);
      };
      script.onload = () => finish(new Error('Apps Script 未回傳學習紀錄；請檢查部署權限及回傳格式'));
      const url = new URL(endpoint());
      Object.entries({action: 'login', email, name: name || '', callback, _: String(Date.now())})
        .forEach(([key, value]) => url.searchParams.set(key, value));
      if (anonymous) script.crossOrigin = 'anonymous';
      script.src = url.href;
      document.head.appendChild(script);
    });
    // 保留既有可用的 JSONP 流程；僅在載入失敗時重試不攜帶跨站 Cookie 的請求。
    return request(false).catch(error => {
      if (error.code !== 'SCRIPT_LOAD') throw error;
      return request(true).catch(retryError => {
        if (retryError.code !== 'SCRIPT_LOAD') throw retryError;
        throw new Error('無法連線 Apps Script。請先以無痕視窗只登入一個 Google 帳號測試；若仍失敗，請檢查 Cookie、擴充功能、網路及部署權限。');
      });
    });
  }

  function post(action, email, payload) {
    return new Promise((resolve, reject) => {
      if (!configured()) { reject(new Error('尚未設定 Apps Script 部署網址')); return; }
      const requestId = `save-${Date.now()}-${++serial}`;
      const iframe = document.createElement('iframe');
      iframe.hidden = true;
      iframe.name = requestId;
      const form = document.createElement('form');
      form.hidden = true;
      form.action = endpoint();
      form.method = 'POST';
      form.target = requestId;
      const values = {action, email, requestId, payload: payload ? JSON.stringify(payload) : ''};
      Object.keys(values).forEach(key => {
        const field = document.createElement('input');
        field.type = 'hidden';
        field.name = key;
        field.value = values[key];
        form.appendChild(field);
      });
      let done = false;
      const timeout = setTimeout(() => finish(new Error('儲存逾時；請確認 Apps Script 的存取權設定')), 30000);
      function finish(error, result) {
        if (done) return;
        done = true;
        clearTimeout(timeout);
        window.removeEventListener('message', onMessage);
        iframe.remove();
        form.remove();
        if (error) reject(error);
        else if (!result.ok) reject(new Error(result.error || '儲存失敗'));
        else resolve(result.data || {});
      }
      function onMessage(event) {
        const result = event.data;
        if (!result || result.source !== 'ai-lms-apps-script' || result.requestId !== requestId) return;
        finish(null, result);
      }
      window.addEventListener('message', onMessage);
      document.body.append(iframe, form);
      form.submit();
    });
  }

  return {configured, login, save: (email, store) => post('save', email, store), logout: email => post('logout', email)};
})();

// 首頁與課程頁共用帳號處理；前端解析不等同於伺服器驗證 Google 身分。
window.AI_AUTH = (() => {
  const config = window.AI_LMS_CONFIG || {};
  const emailKey = 'ai-learning-current-email';
  const nameKey = 'ai-learning-current-name';
  const storageKey = email => (config.STORAGE_PREFIX || 'ai-learning-sync-v1:') + String(email || '').toLowerCase();
  const pendingKey = email => storageKey(email) + ':pending';
  function account(response) {
    let value = response;
    if (typeof response?.credential === 'string') {
      const part = response.credential.split('.')[1];
      if (!part) throw new Error('無法取得 Google 帳號資訊');
      const base64 = part.replace(/-/g, '+').replace(/_/g, '/');
      const bytes = Uint8Array.from(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')), c => c.charCodeAt(0));
      value = JSON.parse(new TextDecoder().decode(bytes));
    }
    const email = String(value?.email || '').trim().toLowerCase();
    if (!email.includes('@')) throw new Error('Google 帳號未提供 Email');
    return {...value, email, name: String(value.name || email)};
  }
  function remember(value) {
    sessionStorage.setItem(emailKey, value.email);
    sessionStorage.setItem(nameKey, value.name);
  }
  function clear() {
    sessionStorage.removeItem(emailKey);
    sessionStorage.removeItem(nameKey);
    window.google?.accounts?.id?.disableAutoSelect();
  }
  function current() {
    const email = sessionStorage.getItem(emailKey);
    return email?.includes('@') ? {email, name: sessionStorage.getItem(nameKey) || email} : null;
  }
  function resumeNotice(message, failed = false) {
    document.documentElement.classList.add('resuming-session');
    const notice = document.getElementById('sessionNotice');
    if (!notice) return;
    notice.classList.toggle('failed', failed);
    document.getElementById('sessionNoticeText').textContent = message;
    document.getElementById('sessionRetry').hidden = !failed;
  }
  function finishResume() {
    document.documentElement.classList.remove('resuming-session');
  }
  function prepare(onAccount, width = 300) {
    const message = document.getElementById('loginMessage');
    if (!AI_BRIDGE.configured() || !String(config.GOOGLE_CLIENT_ID || '').endsWith('.apps.googleusercontent.com')) {
      finishResume();
      message.textContent = '請先完成 config.js 的 Google 用戶端 ID 與 Apps Script 網址設定。';
      return;
    }
    const remembered = current();
    if (remembered) onAccount(remembered);
    else message.textContent = '請使用個人 Google 帳號登入。';
    let attempts = 0;
    function setup() {
      if (!window.google?.accounts?.id) {
        if (++attempts < 40) setTimeout(setup, 500);
        else if (!remembered) message.textContent = '無法載入 Google 登入，請檢查網路後重新整理。';
        return;
      }
      google.accounts.id.initialize({client_id: config.GOOGLE_CLIENT_ID, callback: onAccount, auto_select: false});
      google.accounts.id.renderButton(document.getElementById('googleButton'), {
        theme: 'outline', size: 'large', shape: 'pill', text: 'signin_with',
        width: Math.min(width, Math.max(190, window.innerWidth - 110))
      });
    }
    setup();
  }
  return {account, remember, clear, current, prepare, storageKey, pendingKey, resumeNotice, finishResume};
})();
