'use strict';

// app.js 之後載入：沿用原本的 20 天介面，把本機保存加上跨裝置同步。
(() => {
  const originalSave = saveStore;
  let queued = null;
  let sending = null;
  let scheduled = null;
  let lastSent = '';
  let lastStart = 0;

  const {pendingKey} = AI_AUTH;
  let signingIn = false;
  const main = document.querySelector('#appShell > main');
  const logoutButton = document.getElementById('logoutBtn');
  function setReadOnly(value) {
    main.inert = value;
    main.setAttribute('aria-busy', String(value));
  }
  const status = message => {
    const el = document.getElementById('syncStatus');
    if (el) el.textContent = message;
  };

  saveStore = function () {
    if (!profile?.email || !data?.store) return;
    originalSave();
    queued = JSON.stringify(data.store);
    localStorage.setItem(pendingKey(profile.email), queued);
    status('等待同步');
    planSync();
  };

  function planSync(immediate = false) {
    if (scheduled) clearTimeout(scheduled);
    const delay = immediate ? 0 : Math.max(1200, 12000 - (Date.now() - lastStart));
    scheduled = setTimeout(() => { scheduled = null; flush(); }, delay);
  }

  async function flush(force = false) {
    if (!profile?.email) return;
    if (sending) return sending;
    if (!queued) return;
    if (force && scheduled) { clearTimeout(scheduled); scheduled = null; }
    const snapshot = queued;
    if (snapshot === lastSent) {
      queued = null;
      localStorage.removeItem(pendingKey(profile.email));
      status('已同步');
      return;
    }
    const email = profile.email;
    lastStart = Date.now();
    status('同步中…');
    sending = AI_BRIDGE.save(email, JSON.parse(snapshot));
    try {
      await sending;
      lastSent = snapshot;
      if (queued === snapshot) {
        queued = null;
        localStorage.removeItem(pendingKey(email));
        status('已同步');
      } else {
        planSync(true);
      }
    } catch (error) {
      status('同步失敗，點此重試');
      console.error('學習紀錄同步失敗', error);
    } finally {
      sending = null;
    }
  }

  async function signIn(response) {
    if (signingIn) return;
    signingIn = true;
    const msg = document.getElementById('loginMessage');
    const resumed = !response?.credential && !!AI_AUTH.current();
    logoutButton.disabled = true;
    setReadOnly(true);
    try {
      const account = AI_AUTH.account(response);
      const {email} = account;
      if (resumed) {
        AI_AUTH.resumeNotice('正在讀取課程與學習紀錄…');
        document.getElementById('userName').textContent = account.name;
        document.getElementById('userEmail').textContent = email;
        status('正在讀取紀錄…');
      } else msg.textContent = '正在讀取學習紀錄…';
      const loaded = await AI_BRIDGE.login(email, account.name || '');
      const remote = loaded.store;
      (loaded.catalog.courses || []).forEach(course => {
        const plan = PLAN.find(item => item.day_no === Number(course.day_no));
        if (!plan) return;
        Object.assign(plan, course);
        plan.summary = `以實際工作情境練習「${plan.title}」，把學習轉成可重複使用的成果。`;
        plan.checklist[3] = `完成今日成果：${plan.deliverable}`;
        plan.output_task = `完成並記錄：${plan.deliverable}`;
      });
      const materialKey = 'ai-learning-frontend-materials-v1';
      let savedMaterials = {};
      try { savedMaterials = JSON.parse(localStorage.getItem(materialKey) || '{}'); } catch (_) {}
      const official = loaded.catalog.materials || {};
      for (let day = 1; day <= 20; day++) {
        const personal = (Array.isArray(savedMaterials[day]) ? savedMaterials[day] : [])
          .filter(item => item.source !== 'official');
        savedMaterials[day] = [...personal, ...(official[day] || [])];
      }
      localStorage.setItem(materialKey, JSON.stringify(savedMaterials));
      profile = {email, name: account.name || email, picture: account.picture || ''};
      AI_AUTH.remember(profile);

      let store = remote;
      const pending = localStorage.getItem(pendingKey(email));
      if (pending && window.confirm('此裝置上次有尚未同步完成的學習紀錄，是否先用該紀錄繼續？')) {
        try { store = JSON.parse(pending); } catch (_) {}
      } else if (pending) {
        localStorage.removeItem(pendingKey(email));
      }
      if (!store) {
        // 舊純前端版的資料沒有帳號識別，僅在首次登入且使用者同意時匯入。
        const legacy = localStorage.getItem('ai-learning-frontend-v1:local');
        if (legacy && window.confirm('發現此瀏覽器舊版學習紀錄，是否匯入到目前的 Google 帳號？')) {
          try { store = JSON.parse(legacy); } catch (_) {}
        }
      }
      data = {store: store && typeof store === 'object' ? store : blankStore()};
      localStorage.setItem(userKey(), JSON.stringify(data.store));
      lastSent = remote ? JSON.stringify(remote) : '';
      document.getElementById('userEmail').textContent = email;
      document.getElementById('loginScreen').classList.add('hidden');
      document.getElementById('appShell').classList.remove('hidden');
      renderAll();
      const returnId = decodeURIComponent(location.hash.slice(1));
      if (returnId) requestAnimationFrame(() => document.getElementById(returnId)?.scrollIntoView());
      status('已讀取雲端紀錄');
      if (!remote || JSON.stringify(data.store) !== lastSent) saveStore();
      setReadOnly(false);
      AI_AUTH.finishResume();
    } catch (error) {
      profile = null;
      data = null;
      document.getElementById('appShell').classList.add('hidden');
      if (resumed) {
        status('讀取失敗，點此重試');
        AI_AUTH.resumeNotice('讀取失敗：' + error.message, true);
      } else {
        AI_AUTH.clear();
        AI_AUTH.finishResume();
        document.getElementById('loginScreen').classList.remove('hidden');
        msg.textContent = '無法登入／讀取：' + error.message;
      }
    } finally {
      signingIn = false;
      logoutButton.disabled = false;
    }
  }

  window.addEventListener('DOMContentLoaded', () => AI_AUTH.prepare(signIn));

  function retryRead() {
    const account = AI_AUTH.current();
    if (account && !profile) signIn(account);
  }
  document.getElementById('sessionRetry').addEventListener('click', retryRead);
  document.getElementById('syncStatus').addEventListener('click', () => {
    if (queued) flush(true);
    else retryRead();
  });
  logoutButton.addEventListener('click', async () => {
    if (signingIn) return;
    const email = profile?.email || AI_AUTH.current()?.email;
    if (!email) return;
    signingIn = true;
    logoutButton.disabled = true;
    if (timer.running) document.getElementById('timerToggle').click();
    if (scheduled) { clearTimeout(scheduled); scheduled = null; }
    await flush(true);
    try { await AI_BRIDGE.logout(email); } catch (error) { console.warn('登出紀錄未寫入', error); }
    profile = null;
    data = null;
    queued = null;
    lastSent = '';
    AI_AUTH.clear();
    AI_AUTH.finishResume();
    setReadOnly(true);
    document.getElementById('appShell').classList.add('hidden');
    document.getElementById('loginScreen').classList.remove('hidden');
    document.getElementById('loginMessage').textContent = '已登出，請重新使用 Google 帳號登入。';
    signingIn = false;
    logoutButton.disabled = false;
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && queued) flush(true);
  });
  window.addEventListener('pageshow', () => {
    if (profile?.email && localStorage.getItem(pendingKey(profile.email))) {
      queued = localStorage.getItem(pendingKey(profile.email));
      planSync(true);
    }
  });
})();
