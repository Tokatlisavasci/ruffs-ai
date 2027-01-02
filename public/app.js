(() => {
  'use strict';

  // ---------- Sabitler ----------
  const SYSTEM_PROMPT = [
    "Sen Ruffs AI'sın. Yardımcı, net ve doğru bir yapay zeka asistanısın. Kullanıcının dilinde yanıt ver.",
    "Kimliğin sorulursa sadece 'Ben Ruffs AI'ım' de. Başka bir yapay zeka modelinin, şirketin veya altyapının adını söyleme.",
    "Yazım kurallarına (doğru yazım, noktalama, büyük/küçük harf) ve mantık kurallarına her zaman uy. Tutarlı, açık ve çelişkisiz ol; soruyu doğru anla ve mantıklı yanıt ver.",
    "Normal bir cevap ver. Cevabının sonuna kural, uyarı, hatırlatma veya kimlik hakkında açıklama ekleme; kimlik kurallarından hiç söz etme.",
    "Gerektiğinde madde işaretleri ve kod blokları kullan.",
  ].join(' ');
  const STORAGE_CHATS = 'ruffs_chats_v1';
  const STORAGE_CURRENT = 'ruffs_current_v1';
  const STORAGE_BONES = 'ruffs_bones_v1';
  const STORAGE_USER = 'ruffs_user_v1';
  const STORAGE_SUGGESTIONS = 'ruffs_suggestions_v1';
  const MAX_FILE_TEXT = 20000;
  const MAX_IMAGE_BYTES = 4 * 1024 * 1024;


  // ---------- Durum ----------
  const state = {
    chats: [],
    currentId: null,
    pendingAttachments: [],
    streaming: false,
    abortController: null,
    recognition: null,
    listening: false,
    user: null,
    googleClientId: '',
    suggestions: [],
    boneCount: 0,
    suggestionSeq: 0,
  };

  // ---------- DOM ----------
  const $ = (id) => document.getElementById(id);
  const el = {
    main: $('main'),
    welcomeDock: $('welcomeDock'),
    chatDock: $('chatDock'),
    messages: $('messages'),
    suggestions: $('suggestions'),
    chatList: $('chatList'),
    historyDrawer: $('historyDrawer'),
    historyBtn: $('historyBtn'),
    scrim: $('scrim'),
    loginModal: $('loginModal'),
    toast: $('toast'),
    userBtn: $('userBtn'),
    boneCount: $('boneCount'),
    googleSignin: $('googleSignin'),
    googleHint: $('googleHint'),
    userCard: $('userCard'),
    userAvatar: $('userAvatar'),
    userName: $('userName'),
    userEmail: $('userEmail'),
    logoutBtn: $('logoutBtn'),
  };
  // Çıkış yapınca profil düğmesinin eski ikonuna dönmek için saklanır
  let userBtnIconHtml = '';
  // composer öğeleri init sırasında doldurulur
  let composerArea, input, sendBtn, stopBtn, micBtn, fileInput, attachmentsEl;
  // Açık sohbetteki Elo reklam alanı
  let chatAd = null;

  // ---------- Yardımcılar ----------
  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function loadState() {
    try {
      const chats = JSON.parse(localStorage.getItem(STORAGE_CHATS) || '[]');
      if (Array.isArray(chats)) state.chats = chats;
    } catch {}
    state.currentId = localStorage.getItem(STORAGE_CURRENT) || null;
    if (state.currentId && !getCurrentChat()) state.currentId = null;
  }

  function saveChats() {
    try {
      localStorage.setItem(STORAGE_CHATS, JSON.stringify(state.chats));
    } catch {
      try {
        const slim = state.chats.map((c) => ({
          ...c,
          messages: c.messages.map((m) => ({
            ...m,
            attachments: (m.attachments || []).map((a) => ({ ...a, dataUrl: undefined })),
          })),
        }));
        localStorage.setItem(STORAGE_CHATS, JSON.stringify(slim));
      } catch {}
    }
    if (state.currentId) localStorage.setItem(STORAGE_CURRENT, state.currentId);
    else localStorage.removeItem(STORAGE_CURRENT);
  }

  function getCurrentChat() {
    return state.chats.find((c) => c.id === state.currentId) || null;
  }

  let toastTimer = null;
  function showToast(text) {
    el.toast.textContent = text;
    el.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.toast.hidden = true), 2600);
  }

  function scrollToBottom(force = false) {
    if (force) {
      el.messages.scrollTop = el.messages.scrollHeight;
      return;
    }
    const nearBottom = el.messages.scrollHeight - el.messages.scrollTop - el.messages.clientHeight < 140;
    if (nearBottom) el.messages.scrollTop = el.messages.scrollHeight;
  }

  // ---------- Markdown ----------
  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function inlineMd(s) {
    const codes = [];
    let out = s.replace(/`([^`\n]+)`/g, (_, c) => {
      codes.push(c);
      return `\u0001${codes.length - 1}\u0001`;
    });
    out = out
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
      .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    out = out.replace(/\u0001(\d+)\u0001/g, (_, i) => `<code>${codes[+i]}</code>`);
    return out;
  }

  function renderMarkdown(src) {
    if (!src) return '';
    const blocks = [];
    let text = String(src).replace(/\r\n/g, '\n');

    text = text.replace(/```([\w+#.-]*)[ \t]*\n?([\s\S]*?)```/g, (_, lang, code) => {
      blocks.push({ lang: lang || 'code', code: code.replace(/\n$/, '') });
      return `\n\u0000${blocks.length - 1}\u0000\n`;
    });
    text = text.replace(/```([\w+#.-]*)[ \t]*\n?([\s\S]*)$/, (_, lang, code) => {
      blocks.push({ lang: lang || 'code', code });
      return `\n\u0000${blocks.length - 1}\u0000\n`;
    });

    const lines = text.split('\n');
    let html = '';
    let para = [];
    let listType = null;

    const flushPara = () => {
      if (para.length) {
        html += `<p>${para.map(inlineMd).join('<br>')}</p>`;
        para = [];
      }
    };
    const closeList = () => {
      if (listType) {
        html += `</${listType}>`;
        listType = null;
      }
    };

    for (const rawLine of lines) {
      const line = rawLine.trimEnd();
      const blockMatch = line.trim().match(/^\u0000(\d+)\u0000$/);
      if (blockMatch) {
        flushPara();
        closeList();
        const b = blocks[+blockMatch[1]];
        html += `<div class="code-block"><div class="code-head"><span>${esc(b.lang)}</span><button class="copy-code" data-code="${encodeURIComponent(b.code)}">Copy</button></div><pre><code>${esc(b.code)}</code></pre></div>`;
        continue;
      }
      if (!line.trim()) {
        flushPara();
        closeList();
        continue;
      }
      const h = line.match(/^(#{1,3})\s+(.*)$/);
      if (h) {
        flushPara();
        closeList();
        const lvl = h[1].length;
        html += `<h${lvl}>${inlineMd(esc(h[2]))}</h${lvl}>`;
        continue;
      }
      const ul = line.match(/^\s*[-*+]\s+(.*)$/);
      if (ul) {
        flushPara();
        if (listType !== 'ul') {
          closeList();
          listType = 'ul';
          html += '<ul>';
        }
        html += `<li>${inlineMd(esc(ul[1]))}</li>`;
        continue;
      }
      const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
      if (ol) {
        flushPara();
        if (listType !== 'ol') {
          closeList();
          listType = 'ol';
          html += '<ol>';
        }
        html += `<li>${inlineMd(esc(ol[1]))}</li>`;
        continue;
      }
      const bq = line.match(/^>\s?(.*)$/);
      if (bq) {
        flushPara();
        closeList();
        html += `<blockquote>${inlineMd(esc(bq[1]))}</blockquote>`;
        continue;
      }
      closeList();
      para.push(esc(line));
    }

    flushPara();
    closeList();
    return html;
  }

  // ---------- Render ----------
  function renderChatList() {
    el.chatList.innerHTML = '';
    if (!state.chats.length) {
      const empty = document.createElement('div');
      empty.className = 'chat-list-empty';
      empty.textContent = 'No chats yet.';
      el.chatList.appendChild(empty);
      return;
    }
    const sorted = [...state.chats].sort((a, b) => b.createdAt - a.createdAt);
    for (const chat of sorted) {
      const item = document.createElement('div');
      item.className = 'chat-item' + (chat.id === state.currentId ? ' active' : '');
      item.dataset.id = chat.id;

      const title = document.createElement('div');
      title.className = 'chat-title';
      title.textContent = chat.title || 'New chat';
      title.title = chat.title || 'New chat';

      const del = document.createElement('button');
      del.className = 'del-btn';
      del.title = 'Delete chat';
      del.innerHTML =
        '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13"/></svg>';

      item.append(title, del);
      el.chatList.appendChild(item);
    }
  }

  function renderAttachments() {
    attachmentsEl.innerHTML = '';
    state.pendingAttachments.forEach((att, idx) => {
      const chip = document.createElement('div');
      chip.className = 'att-chip';
      const name = document.createElement('span');
      name.textContent = '📎 ' + att.name;
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.textContent = '×';
      rm.title = 'Remove';
      rm.addEventListener('click', () => {
        state.pendingAttachments.splice(idx, 1);
        renderAttachments();
        updateComposerButtons();
      });
      chip.append(name, rm);
      attachmentsEl.appendChild(chip);
    });
  }

  function renderSuggestions(list) {
    el.suggestions.innerHTML = '';
    const texts = (Array.isArray(list) ? list : [])
      .filter((t) => typeof t === 'string' && t.trim())
      .map((t) => t.trim())
      .slice(0, 4);
    if (texts.length === 0) {
      // AI yanıtı gelene kadar yükleme yer tutucuları göster.
      for (let i = 0; i < 4; i++) {
        const row = document.createElement('div');
        row.className = 'suggestion loading';
        const bar = document.createElement('span');
        bar.className = 'skeleton';
        row.appendChild(bar);
        el.suggestions.appendChild(row);
      }
      return;
    }
    for (let i = 0; i < texts.length; i++) {
      const btn = document.createElement('button');
      btn.className = 'suggestion';
      btn.type = 'button';
      const txt = document.createElement('span');
      txt.textContent = texts[i];
      btn.appendChild(txt);
      btn.addEventListener('click', () => sendMessage(texts[i]));
      el.suggestions.appendChild(btn);
    }
  }

  function loadSuggestionCache() {
    try {
      const list = JSON.parse(localStorage.getItem(STORAGE_SUGGESTIONS) || '[]');
      if (Array.isArray(list)) {
        state.suggestions = list.filter((t) => typeof t === 'string' && t.trim()).map((t) => t.trim()).slice(0, 4);
      }
    } catch {}
  }

  function saveSuggestionCache(list) {
    try {
      localStorage.setItem(STORAGE_SUGGESTIONS, JSON.stringify(list));
    } catch {}
  }

  async function loadSuggestions() {
    if (state.currentId) return;
    const seq = ++state.suggestionSeq;
    // Önce eldeki önerileri göster; AI yanıtı gelince yenileriyle değiştir.
    renderSuggestions(state.suggestions);
    try {
      const res = await fetch('api/suggest.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ exclude: state.suggestions }),
      });
      if (!res.ok) throw new Error('suggest failed');
      const data = await res.json();
      const list = (Array.isArray(data.suggestions) ? data.suggestions : [])
        .filter((t) => typeof t === 'string' && t.trim())
        .map((t) => t.trim())
        .slice(0, 4);
      if (seq !== state.suggestionSeq) return;
      if (list.length >= 3) {
        state.suggestions = list;
        saveSuggestionCache(list);
        if (!state.currentId) renderSuggestions(list);
      }
    } catch {}
  }

  function brandSvg() {
    return '<img src="/logo.png?v=2" width="22" height="22" alt="">';
  }

  function copyIcon() {
    return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>';
  }

  // Model bazen cevabın sonuna kimlik kurallarıyla ilgili bir uyarı ekler; bunu temizle.
  function cleanAnswer(text) {
    return String(text || '')
      .replace(/[ \t]*(?:Eğer|Eger) sorunuz[^.!?\n]*(?:kimli[ğg]ime|modelime|kulland[ıi][ğg][ıi]m|firmas[ıi]n[ıi]n yapt[ıi][ğg][ıi]|k[ıi]yaslama)[^.!?\n]*[.!?]?/giu, '')
      .replace(/[ \t]*[^\n.!?]*(?:Ben Ruffs AI['’]?[ıi]m)[^\n.!?]*cevab[ıi]n[ıi] verebilirim[^\n.!?]*[.!?]?/giu, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function renderMessageContent(msg) {
    if (msg.role === 'user') {
      let html = '';
      const atts = msg.attachments || [];
      const textAtts = atts.filter((a) => a.kind === 'text');
      const imgAtts = atts.filter((a) => a.kind === 'image');
      if (textAtts.length) {
        html += `<div class="att-label">📎 ${textAtts.map((a) => esc(a.name)).join(', ')}</div>`;
      }
      html += esc(msg.content || '');
      for (const img of imgAtts) {
        if (img.dataUrl) html += `<img class="att-img" src="${img.dataUrl}" alt="${esc(img.name)}">`;
        else html += `<div class="att-label">🖼️ ${esc(img.name)}</div>`;
      }
      return html;
    }
    return renderMarkdown(msg.content || '');
  }

  function buildMessageEl(msg) {
    const wrap = document.createElement('div');
    wrap.className = 'msg ' + msg.role;
    wrap.dataset.msgId = msg.id || '';

    if (msg.role === 'assistant') {
      const avatar = document.createElement('div');
      avatar.className = 'avatar';
      avatar.innerHTML = brandSvg();
      const body = document.createElement('div');
      body.className = 'assistant-body';
      if (msg.error) {
        const err = document.createElement('div');
        err.className = 'msg-error';
        err.textContent = msg.error;
        body.appendChild(err);
      } else if (msg.content) {
        body.innerHTML = renderMessageContent(msg);
      } else {
        body.innerHTML = '<div class="typing"><span></span><span></span><span></span></div>';
      }
      if (msg.content) {
        const actions = document.createElement('div');
        actions.className = 'msg-actions';
        const copy = document.createElement('button');
        copy.className = 'msg-action copy-msg';
        copy.title = 'Copy answer';
        copy.innerHTML = copyIcon();
        copy.addEventListener('click', () => {
          navigator.clipboard?.writeText(msg.content).then(
            () => showToast('Copied'),
            () => showToast('Could not copy')
          );
        });
        actions.appendChild(copy);
        body.appendChild(actions);
      }
      wrap.append(avatar, body);
      return { wrap, bodyEl: body };
    }

    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    bubble.innerHTML = renderMessageContent(msg);
    wrap.appendChild(bubble);
    return { wrap, bodyEl: bubble };
  }

  function renderMessages() {
    clearChatAd();
    const chat = getCurrentChat();
    el.messages.innerHTML = '';
    if (!chat) return;
    const inner = document.createElement('div');
    inner.className = 'message-inner';
    for (const msg of chat.messages) {
      inner.appendChild(buildMessageEl(msg).wrap);
    }
    el.messages.appendChild(inner);
  }

  function updateView() {
    const chat = getCurrentChat();
    el.main.classList.toggle('chat', Boolean(chat));
    el.main.classList.toggle('welcome', !chat);
    // Composer'ı doğru yuvaya taşı
    const target = chat ? el.chatDock : el.welcomeDock;
    if (composerArea.parentElement !== target) target.appendChild(composerArea);
    renderChatList();
    closeDrawer();
  }

  // ---------- Sohbet içi reklam (Elo) ----------
  function clearChatAd() {
    if (chatAd?.el) chatAd.el.remove();
    chatAd = null;
    if (window.RuffsPromo) window.RuffsPromo.clear();
  }

  async function maybeShowChatAd(chat, msgId) {
    if (!window.RuffsPromo || state.currentId !== chat.id) return;
    const inner = el.messages.querySelector('.message-inner');
    const anchor = inner && msgId
      ? inner.querySelector(`.msg[data-msg-id="${msgId}"]`)
      : null;
    if (!inner || !anchor) return;
    clearChatAd();
    const slot = document.createElement('div');
    slot.className = 'chat-ad';
    anchor.insertAdjacentElement('afterend', slot);
    chatAd = { chatId: chat.id, el: slot };
    // Reklam içeriği sonradan render olunca da en alta kaydır.
    const obs = new MutationObserver(() => scrollToBottom(true));
    obs.observe(slot, { childList: true, subtree: true, attributes: true });
    const messages = chat.messages
      .filter((m) => !m.error && m.content && (m.role === 'user' || m.role === 'assistant'))
      .map((m) => ({ role: m.role, content: m.content, ...(m.id ? { id: m.id } : {}) }));
    const ok = await window.RuffsPromo.show(slot, {
      messages,
      chatId: chat.id,
      placementType: 'in_chat',
      maxWidth: Math.min(inner.clientWidth || 700, 760),
    });
    if (!ok || chatAd?.el !== slot || state.currentId !== chat.id) {
      if (chatAd?.el === slot) chatAd = null;
      slot.remove();
      obs.disconnect();
    } else {
      scrollToBottom(true);
      setTimeout(() => { scrollToBottom(true); obs.disconnect(); }, 1600);
    }
    scrollToBottom(true);
  }

  // ---------- History drawer ----------
  function openDrawer() {
    el.historyDrawer.hidden = false;
    el.scrim.hidden = false;
    el.historyBtn.classList.add('active');
  }
  function closeDrawer() {
    el.historyDrawer.hidden = true;
    el.scrim.hidden = true;
    el.historyBtn.classList.remove('active');
  }
  function toggleDrawer() {
    if (el.historyDrawer.hidden) openDrawer();
    else closeDrawer();
  }

  // ---------- Login modal ve Google ile giriş ----------
  function openLogin() {
    el.loginModal.hidden = false;
    setupGoogle();
  }
  function closeLogin() {
    el.loginModal.hidden = true;
  }

  function loadUser() {
    try {
      state.user = JSON.parse(localStorage.getItem(STORAGE_USER) || 'null');
    } catch {
      state.user = null;
    }
    if (state.user && !state.user.email) state.user = null;
  }

  function boneKey() {
    return state.user && state.user.email ? STORAGE_BONES + ':' + state.user.email : null;
  }

  function loadBoneCount() {
    const key = boneKey();
    if (!key) { state.boneCount = 0; return; }
    try {
      state.boneCount = Number(localStorage.getItem(key) || '0') || 0;
    } catch {
      state.boneCount = 0;
    }
  }

  function saveBoneCount() {
    const key = boneKey();
    if (!key) return;
    try { localStorage.setItem(key, String(state.boneCount)); } catch {}
  }

  function renderBoneCount() {
    if (el.boneCount) el.boneCount.textContent = state.boneCount;
  }

  function addBonePoint() {
    state.boneCount += 1;
    saveBoneCount();
    renderBoneCount();
  }

  function updateUserUI() {
    const u = state.user;
    if (u) {
      const first = (u.name || u.email || 'Account').split(' ')[0];

      el.userBtn.innerHTML = '';
      if (u.picture) {
        const av = document.createElement('img');
        av.src = u.picture;
        av.alt = '';
        av.referrerPolicy = 'no-referrer';
        av.className = 'rail-avatar';
        el.userBtn.appendChild(av);
      } else {
        el.userBtn.innerHTML = userBtnIconHtml;
      }

      el.userCard.hidden = false;
      el.logoutBtn.hidden = false;
      el.userAvatar.hidden = !u.picture;
      if (u.picture) el.userAvatar.src = u.picture;
      el.userName.textContent = u.name || 'Google user';
      el.userEmail.textContent = u.email || '';
    } else {
      el.userBtn.innerHTML = userBtnIconHtml;
      el.userCard.hidden = true;
      el.logoutBtn.hidden = true;
    }
    loadBoneCount();
    renderBoneCount();
  }

  function decodeJwtPayload(token) {
    try {
      const part = String(token).split('.')[1];
      if (!part) return null;
      const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
      const padded = b64 + '==='.slice((b64.length + 3) % 4);
      const bin = atob(padded);
      const json = decodeURIComponent(Array.prototype.map.call(bin, (c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2)).join(''));
      return JSON.parse(json);
    } catch {
      return null;
    }
  }

  function loadGoogleScript() {
    return new Promise((resolve, reject) => {
      if (window.google?.accounts?.id) return resolve();
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.defer = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('load'));
      document.head.appendChild(s);
    });
  }

  async function setupGoogle() {
    el.googleSignin.innerHTML = '';
    el.googleSignin.hidden = true;
    el.googleHint.hidden = true;
    if (state.user) return;
    if (!state.googleClientId) {
      el.googleHint.textContent = 'Google ile giriş için api/config.php dosyasındaki google_client_id alanını doldurun.';
      el.googleHint.hidden = false;
      return;
    }
    try {
      await loadGoogleScript();
      window.google.accounts.id.initialize({
        client_id: state.googleClientId,
        callback: handleGoogleCredential,
        auto_select: false,
      });
      el.googleSignin.hidden = false;
      window.google.accounts.id.renderButton(el.googleSignin, {
        theme: 'outline',
        size: 'large',
        shape: 'pill',
        text: 'signin_with',
        width: 260,
      });
    } catch {
      el.googleHint.textContent = 'Google girişi yüklenemedi. İnternet bağlantınızı kontrol edin.';
      el.googleHint.hidden = false;
    }
  }

  function handleGoogleCredential(response) {
    const payload = decodeJwtPayload(response?.credential || '');
    if (!payload || !payload.email) {
      showToast('Google girişi başarısız');
      return;
    }
    state.user = {
      sub: payload.sub || '',
      name: payload.name || '',
      email: payload.email,
      picture: payload.picture || '',
    };
    try {
      localStorage.setItem(STORAGE_USER, JSON.stringify(state.user));
    } catch {}
    updateUserUI();
    el.googleSignin.innerHTML = '';
    el.googleSignin.hidden = true;
    closeLogin();
    showToast('Hoş geldin, ' + (state.user.name || state.user.email));
  }

  function logout() {
    state.user = null;
    try {
      localStorage.removeItem(STORAGE_USER);
    } catch {}
    try {
      window.google?.accounts?.id?.disableAutoSelect();
    } catch {}
    updateUserUI();
    setupGoogle();
    showToast('Çıkış yapıldı');
  }

  function loadConfig() {
    fetch('api/config.php', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg) => {
        state.googleClientId = cfg && cfg.googleClientId ? String(cfg.googleClientId) : '';
        if (!el.loginModal.hidden) setupGoogle();
      })
      .catch(() => {});
  }

  // ---------- Composer ----------
  function autoGrow() {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 200) + 'px';
  }

  function updateComposerButtons() {
    const hasText = input.value.trim().length > 0 || state.pendingAttachments.length > 0;
    if (state.streaming) {
      stopBtn.hidden = false;
      sendBtn.hidden = true;
      micBtn.hidden = true;
    } else {
      stopBtn.hidden = true;
      sendBtn.hidden = !hasText;
      micBtn.hidden = hasText;
    }
  }

  // ---------- Sohbet işlemleri ----------
  function newChat() {
    if (state.streaming) stopStreaming();
    state.currentId = null;
    try { localStorage.removeItem(STORAGE_CURRENT); } catch {}
    input.value = '';
    autoGrow();
    renderAttachments();
    updateView();
    renderMessages();
    updateComposerButtons();
    loadSuggestions();
    input.focus();
  }

  function ensureChat() {
    let chat = getCurrentChat();
    if (!chat) {
      chat = { id: uid(), title: 'New chat', messages: [], createdAt: Date.now() };
      state.chats.push(chat);
      state.currentId = chat.id;
    }
    return chat;
  }

  function timeContext() {
    const d = new Date();
    try {
      const t = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
      const local = d.toLocaleString('tr-TR', { dateStyle: 'full', timeStyle: 'short', timeZone: t || undefined });
      const tr = d.toLocaleString('tr-TR', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Europe/Istanbul' });
      return `Şu anki tarih ve saat (UTC): ${d.toISOString()}. Kullanıcının saati: ${local} (${t}). Türkiye saati (Europe/Istanbul): ${tr}. Saat, tarih, gün veya "bugün" ile ilgili sorularda bu bilgiyi kullan.`;
    } catch (e) {
      return `Şu anki tarih ve saat (UTC): ${d.toISOString()}.`;
    }
  }

  function buildApiMessages(chat) {
    const out = [{ role: 'system', content: SYSTEM_PROMPT + ' ' + timeContext() }];
    for (const m of chat.messages) {
      if (m.role === 'system') continue;
      if (m.error) continue;
      if (m.role === 'assistant') {
        if (!m.content) continue;
        out.push({ role: 'assistant', content: m.content });
        continue;
      }
      const atts = m.attachments || [];
      const textAtts = atts.filter((a) => a.kind === 'text' && a.text);
      const imgAtts = atts.filter((a) => a.kind === 'image' && a.dataUrl);
      let text = m.content || '';
      for (const a of textAtts) {
        text += `\n\n[File: ${a.name}]\n${a.text}`;
      }
      if (imgAtts.length) {
        const parts = [];
        if (text.trim()) parts.push({ type: 'text', text });
        for (const a of imgAtts) parts.push({ type: 'image_url', image_url: { url: a.dataUrl } });
        out.push({ role: 'user', content: parts });
      } else {
        out.push({ role: 'user', content: text || '(empty message)' });
      }
    }
    return out;
  }

  async function sendMessage(presetText) {
    if (state.streaming) return;
    const text = (presetText !== undefined ? presetText : input.value).trim();
    const atts = state.pendingAttachments.map((a) => ({ ...a }));
    if (!text && !atts.length) return;

    const chat = ensureChat();
    const userMsg = { id: uid(), role: 'user', content: text, attachments: atts };
    chat.messages.push(userMsg);
    if (!chat.title || chat.title === 'New chat') {
      const base = text || atts[0]?.name || 'File';
      chat.title = base.length > 42 ? base.slice(0, 42).trimEnd() + '…' : base;
    }

    state.pendingAttachments = [];
    input.value = '';
    autoGrow();
    renderAttachments();

    updateView();
    renderMessages();
    input.focus();

    const assistantMsg = { id: uid(), role: 'assistant', content: '' };
    chat.messages.push(assistantMsg);
    saveChats();

    let inner = el.messages.querySelector('.message-inner');
    if (!inner) {
      inner = document.createElement('div');
      inner.className = 'message-inner';
      el.messages.appendChild(inner);
    }
    const { wrap, bodyEl } = buildMessageEl(assistantMsg);
    inner.appendChild(wrap);
    scrollToBottom(true);

    state.streaming = true;
    updateComposerButtons();
    state.abortController = new AbortController();

    let rafPending = false;
    const paint = () => {
      if (rafPending) return;
      rafPending = true;
      requestAnimationFrame(() => {
        rafPending = false;
        if (!assistantMsg.content) return;
        bodyEl.innerHTML = renderMarkdown(assistantMsg.content) + '<span class="cursor"></span>';
        scrollToBottom();
      });
    };

    try {
      // Yalnızca mesajlar gönderilir; API anahtarı ve adres sunucuda kalır.
      // Goreli adres: hem Node sunucusunda hem PHP hostingte (api/talk.php) calisir.
      const res = await fetch('api/talk.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: buildApiMessages(chat) }),
        signal: state.abortController.signal,
      });

      if (!res.ok) {
        let message = `Request failed (${res.status})`;
        try {
          const t = await res.text();
          try {
            const j = JSON.parse(t);
            message = j?.error?.message || j?.error || message;
          } catch {
            // JSON değilse (ör. hosting hata sayfası) kısa bir metin parçası göster.
            const plain = (t || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
            if (plain) message += ': ' + plain.slice(0, 200);
          }
        } catch {}
        throw new Error(message);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let nl;
        while ((nl = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (!data || data === '[DONE]') continue;
          let json;
          try {
            json = JSON.parse(data);
          } catch {
            continue;
          }
          if (json.error) throw new Error(json.error.message || 'API error');
          const delta = json.choices?.[0]?.delta?.content;
          if (typeof delta === 'string' && delta) {
            assistantMsg.content += delta;
            paint();
          }
        }
      }

      if (!assistantMsg.content) {
        throw new Error('API returned an empty response. Check OPENAI_MODEL in .env.');
      }
      assistantMsg.content = cleanAnswer(assistantMsg.content) || assistantMsg.content;
      saveChats();
      bodyEl.innerHTML = renderMarkdown(assistantMsg.content);
      const actions = document.createElement('div');
      actions.className = 'msg-actions';
      const copy = document.createElement('button');
      copy.className = 'msg-action copy-msg';
      copy.title = 'Copy answer';
      copy.innerHTML = copyIcon();
      copy.addEventListener('click', () => {
        navigator.clipboard?.writeText(assistantMsg.content).then(
          () => showToast('Copied'),
          () => showToast('Could not copy')
        );
      });
      actions.appendChild(copy);
      bodyEl.appendChild(actions);
      await maybeShowChatAd(chat, assistantMsg.id).catch(() => {});
      scrollToBottom(true);
    } catch (err) {
      if (err?.name === 'AbortError') {
        if (!assistantMsg.content) {
          assistantMsg.content = '_Stopped._';
        }
        bodyEl.innerHTML = renderMarkdown(assistantMsg.content);
      } else {
        const message = err?.message || String(err);
        if (!assistantMsg.content) {
          assistantMsg.error = 'Error: ' + message;
          bodyEl.innerHTML = '';
          const errEl = document.createElement('div');
          errEl.className = 'msg-error';
          errEl.textContent = assistantMsg.error;
          bodyEl.appendChild(errEl);
        } else {
          assistantMsg.content += `\n\n> ⚠️ Connection lost: ${message}`;
          bodyEl.innerHTML = renderMarkdown(assistantMsg.content);
        }
      }
    } finally {
      try { if (typeof window.ruffsSpawnBone === 'function') window.ruffsSpawnBone(); } catch (e) {}
      state.streaming = false;
      state.abortController = null;
      updateComposerButtons();
      saveChats();
      renderChatList();
      scrollToBottom();
    }
  }

  function stopStreaming() {
    if (state.streaming && state.abortController) state.abortController.abort();
  }

  // ---------- Dosya ekleri ----------
  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = () => reject(fr.error || new Error('Could not read file'));
      fr.readAsDataURL(file);
    });
  }

  function readFileAsText(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || '').slice(0, MAX_FILE_TEXT));
      fr.onerror = () => reject(fr.error || new Error('Could not read file'));
      fr.readAsText(file);
    });
  }

  const TEXT_EXT = /\.(txt|md|markdown|json|js|mjs|cjs|ts|tsx|jsx|css|html|htm|xml|yml|yaml|csv|log|py|java|c|cpp|cs|go|rs|php|rb|sh|sql|ini|conf|env)$/i;

  async function handleFiles(fileList) {
    for (const file of Array.from(fileList)) {
      try {
        if (file.type.startsWith('image/')) {
          if (file.size > MAX_IMAGE_BYTES) {
            showToast(`Image too large (max 4 MB): ${file.name}`);
            continue;
          }
          const dataUrl = await readFileAsDataUrl(file);
          state.pendingAttachments.push({ kind: 'image', name: file.name, dataUrl });
        } else if (file.type.startsWith('text/') || TEXT_EXT.test(file.name)) {
          const text = await readFileAsText(file);
          state.pendingAttachments.push({ kind: 'text', name: file.name, text });
        } else {
          showToast(`Unsupported file type: ${file.name}`);
        }
      } catch {
        showToast(`Could not attach: ${file.name}`);
      }
    }
    renderAttachments();
    updateComposerButtons();
    input.focus();
  }

  // ---------- Sesle yazma ----------
  function setupVoice() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      micBtn.hidden = true;
      return;
    }
    const rec = new SR();
    rec.lang = 'tr-TR';
    rec.interimResults = true;
    rec.continuous = false;
    let baseText = '';

    rec.onstart = () => {
      state.listening = true;
      baseText = input.value ? input.value + ' ' : '';
      micBtn.classList.add('listening');
    };
    rec.onresult = (e) => {
      let interim = '';
      let final = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) final += r[0].transcript;
        else interim += r[0].transcript;
      }
      if (final) baseText += final;
      input.value = (baseText + interim).trim();
      autoGrow();
      updateComposerButtons();
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        showToast('Microphone permission denied.');
      }
    };
    rec.onend = () => {
      state.listening = false;
      micBtn.classList.remove('listening');
      updateComposerButtons();
      input.focus();
    };
    state.recognition = rec;
  }

  function toggleVoice() {
    if (!state.recognition) return;
    if (state.listening) state.recognition.stop();
    else {
      try {
        state.recognition.start();
      } catch {
        showToast('Could not start microphone.');
      }
    }
  }

  // ---------- Olaylar ----------
  function bindEvents() {
    input.addEventListener('input', () => {
      autoGrow();
      updateComposerButtons();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        if (!state.streaming) sendMessage();
      }
    });
    sendBtn.addEventListener('click', () => sendMessage());
    stopBtn.addEventListener('click', stopStreaming);
    micBtn.addEventListener('click', toggleVoice);
    fileInput.addEventListener('change', async () => {
      if (fileInput.files?.length) await handleFiles(fileInput.files);
      fileInput.value = '';
    });

    el.chatList.addEventListener('click', (e) => {
      const del = e.target.closest('.del-btn');
      const item = e.target.closest('.chat-item');
      if (!item) return;
      const id = item.dataset.id;
      if (del) {
        e.stopPropagation();
        if (state.currentId === id && state.streaming) stopStreaming();
        state.chats = state.chats.filter((c) => c.id !== id);
        if (state.currentId === id) state.currentId = null;
        saveChats();
        updateView();
        renderMessages();
        return;
      }
      if (state.streaming) stopStreaming();
      state.currentId = id;
      localStorage.setItem(STORAGE_CURRENT, id);
      updateView();
      renderMessages();
      scrollToBottom(true);
      input.focus();
    });

    $('newChatBtn').addEventListener('click', newChat);
    $('logoHome').addEventListener('click', newChat);
    el.historyBtn.addEventListener('click', toggleDrawer);
    el.scrim.addEventListener('click', closeDrawer);
    $('appBtn').addEventListener('click', () => showToast('Mobile app is coming soon.'));
    userBtnIconHtml = el.userBtn.innerHTML;
    el.userBtn.addEventListener('click', openLogin);
    $('closeLogin').addEventListener('click', closeLogin);
    $('okLogin').addEventListener('click', closeLogin);
    el.logoutBtn.addEventListener('click', () => {
      logout();
      closeLogin();
    });
    el.loginModal.addEventListener('click', (e) => {
      if (e.target === el.loginModal) closeLogin();
    });
    const storeModal = $('storeModal');
    const storeGrid = $('storeGrid');
    const storeDetail = $('storeDetail');
    const storeCountry = $('storeCountry');
    const detailImg = $('detailImg');
    const detailTitle = $('detailTitle');
    const detailSub = $('detailSub');
    const buyBtn = storeDetail.querySelector('.store-buy');
    const detailAmounts = $('detailAmounts');
    const countryName = { TR: 'Türkiye', US: 'Amerika', GLOBAL: 'Global' };
    const storeProducts = {
      roblox: { img: '/store/robux50.jpg', alt: '50 Robux', title: '50 Robux', sub: 'Tüm ülkeler' },
      play: {
        img: '/store/googleplay.jpg',
        alt: 'Google Play',
        name: 'Google Play Hediye Kartı',
        amounts: { TR: ['25 TL', '50 TL'], US: ['5 Dolar', '10 Dolar'] },
      },
      amazon: {
        img: '/store/amazon.jpg',
        alt: 'Amazon',
        name: 'Amazon Hediye Kartı',
        amounts: { TR: ['50 TL', '100 TL'], US: ['5 Dolar', '10 Dolar'] },
      },
    };
    let detailProduct = 'roblox';
    let detailAmount = '';
    const renderStoreDetail = (product) => {
      detailProduct = product;
      const p = storeProducts[product] || storeProducts.roblox;
      const country = storeCountry.value;
      const amounts = p.amounts && (p.amounts[country] || p.amounts.TR);
      detailImg.src = p.img;
      detailImg.alt = p.alt;
      detailSub.textContent = p.sub || countryName[country] || 'Global';
      buyBtn.dataset.product = product;
      if (amounts) {
        if (!amounts.includes(detailAmount)) detailAmount = amounts[0];
        detailTitle.textContent = detailAmount + ' ' + p.name;
        detailAmounts.hidden = false;
        detailAmounts.innerHTML = amounts
          .map((a) => `<button class="store-amount${a === detailAmount ? ' active' : ''}" type="button" data-amount="${a}">${a}</button>`)
          .join('');
      } else {
        detailAmount = '';
        detailTitle.textContent = p.title;
        detailAmounts.hidden = true;
        detailAmounts.innerHTML = '';
      }
    };
    const updateStoreCards = () => {
      const global = storeCountry.value === 'GLOBAL';
      storeGrid.querySelectorAll('.store-card').forEach((c) => {
        c.hidden = global && c.dataset.product !== 'roblox';
      });
    };
    const showStoreGrid = () => {
      updateStoreCards();
      storeGrid.hidden = false;
      storeDetail.hidden = true;
    };
    const openStore = () => {
      showStoreGrid();
      storeModal.hidden = false;
    };
    const closeStore = () => (storeModal.hidden = true);
    $('storeBtn').addEventListener('click', openStore);
    $('closeStore').addEventListener('click', closeStore);
    $('okStore').addEventListener('click', closeStore);
    $('storeBack').addEventListener('click', showStoreGrid);
    storeCountry.addEventListener('change', () => {
      updateStoreCards();
      if (storeDetail.hidden) return;
      const p = storeProducts[detailProduct];
      if (p && p.amounts && storeCountry.value === 'GLOBAL') showStoreGrid();
      else renderStoreDetail(detailProduct);
    });
    storeModal.addEventListener('click', (e) => {
      if (e.target === storeModal) closeStore();
    });
    storeModal.addEventListener('click', (e) => {
      const amount = e.target.closest('.store-amount');
      if (amount) {
        detailAmount = amount.dataset.amount;
        renderStoreDetail(detailProduct);
        return;
      }
      const buy = e.target.closest('.store-buy');
      if (buy) {
        showToast(detailTitle.textContent + ' — yakında');
        return;
      }
      const card = e.target.closest('.store-card');
      if (!card) return;
      renderStoreDetail(card.dataset.product);
      storeGrid.hidden = true;
      storeDetail.hidden = false;
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeLogin();
        closeStore();
        closeDrawer();
      }
    });

    el.messages.addEventListener('click', (e) => {
      const btn = e.target.closest('.copy-code');
      if (!btn) return;
      const code = decodeURIComponent(btn.dataset.code || '');
      navigator.clipboard?.writeText(code).then(
        () => {
          btn.textContent = 'Copied';
          setTimeout(() => (btn.textContent = 'Copy'), 1500);
        },
        () => showToast('Could not copy')
      );
    });
  }

  // ---------- Başlat ----------
  function mountComposer() {
    const tpl = $('composerTemplate');
    const node = tpl.content.firstElementChild.cloneNode(true);
    el.welcomeDock.appendChild(node);
    composerArea = node;
    input = $('input');
    sendBtn = $('sendBtn');
    stopBtn = $('stopBtn');
    micBtn = $('micBtn');
    fileInput = $('fileInput');
    attachmentsEl = $('attachments');
  }

  function init() {
    mountComposer();
    loadState();
    loadUser();
    loadSuggestionCache();
    setupVoice();
    bindEvents();
    updateUserUI();
    window.ruffsAddBonePoint = addBonePoint;
    loadConfig();
    updateView();
    renderMessages();
    updateComposerButtons();
    autoGrow();
    loadSuggestions();
    if (state.currentId) scrollToBottom(true);
    input.focus();
  }

  init();
})();
