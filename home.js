'use strict';

(() => {
  const byId = id => document.getElementById(id);
  let loading = false;

  function renderStats(email, store) {
    const records = store && store.records && typeof store.records === 'object' ? store.records : {};
    const done = Object.values(records).filter(record => record && record.status === 'completed').length;
    const seconds = Object.values(records).reduce((sum, record) => {
      if (!record) return sum;
      return sum + (Number(record.actual_seconds) || Number(record.actual_minutes) * 60 || 0);
    }, 0);
    const works = Array.isArray(store?.portfolio) ? store.portfolio.length : 0;
    const next = Array.from({length: 20}, (_, i) => i + 1).find(day => records[day]?.status !== 'completed');

    byId('homeCompleted').textContent = done + ' / 20';
    byId('homeMinutes').textContent = Math.floor(seconds / 60) + ' 分';
    byId('homePortfolio').textContent = works + ' 件';
    byId('homeNextDay').textContent = next ? '接續 DAY ' + String(next).padStart(2, '0') : '20 天計畫已完成';

    const pending = AI_AUTH.pendingKey(email);
    byId('homeStatus').textContent = localStorage.getItem(pending)
      ? '此裝置有尚未同步的資料，請進入課程確認並完成同步。'
      : '已讀取你的學習紀錄。';
  }

  async function openAccount(account) {
    if (loading) return;
    loading = true;
    const message = byId('loginMessage');
    const resumed = !account?.credential && !!AI_AUTH.current();
    byId('homeLogout').disabled = true;
    try {
      account = AI_AUTH.account(account);
      const {email, name} = account;
      if (resumed) {
        AI_AUTH.resumeNotice('正在更新學習首頁紀錄…');
        byId('homeAccount').textContent = name === email ? email : name + ' · ' + email;
        byId('homeStatus').textContent = '正在讀取學習紀錄…';
      } else message.textContent = '正在讀取學習紀錄…';
      const result = await window.AI_BRIDGE.login(email, name);
      AI_AUTH.remember(account);
      byId('homeAccount').textContent = name === email ? email : name + ' · ' + email;
      renderStats(email, result.store);
      byId('loginScreen').classList.add('hidden');
      byId('homeApp').classList.remove('hidden');
      AI_AUTH.finishResume();
    } catch (error) {
      if (resumed) {
        byId('homeStatus').textContent = '學習紀錄暫時無法更新，請重新讀取。';
        AI_AUTH.resumeNotice('讀取失敗：' + error.message, true);
      } else {
        AI_AUTH.clear();
        AI_AUTH.finishResume();
        byId('homeApp').classList.add('hidden');
        byId('loginScreen').classList.remove('hidden');
        message.textContent = '無法登入／讀取：' + error.message;
      }
    } finally {
      loading = false;
      byId('homeLogout').disabled = false;
    }
  }

  byId('sessionRetry').addEventListener('click', () => {
    const account = AI_AUTH.current();
    if (account) openAccount(account);
  });
  byId('homeLogout').addEventListener('click', async () => {
    if (loading) return;
    loading = true;
    byId('homeLogout').disabled = true;
    const email = AI_AUTH.current()?.email;
    if (email) {
      try { await window.AI_BRIDGE.logout(email); }
      catch (error) { console.warn('登出紀錄未寫入', error); }
    }
    AI_AUTH.clear();
    AI_AUTH.finishResume();
    byId('homeApp').classList.add('hidden');
    byId('loginScreen').classList.remove('hidden');
    byId('loginMessage').textContent = '已登出，請重新使用 Google 帳號登入。';
    loading = false;
    byId('homeLogout').disabled = false;
  });

  AI_AUTH.prepare(openAccount);
})();
