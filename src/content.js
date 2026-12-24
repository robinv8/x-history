(() => {
  "use strict";

  const NAV_ID = "x-history-nav-item";
  const PAGE_ID = "x-history-page";
  // Use hash on a real X page so refresh never hits "page doesn't exist".
  // /i/xh-history is NOT a real X route and 404s on full reload.
  const HISTORY_HASH = "xh-history";

  let lastHref = "";
  let lastRecordedId = "";
  let historyViewActive = false;
  let pollTimer = null;
  const pendingRecordTimers = [];
  let originalView = null;
  let mountedPage = null;
  /** History panel search query */
  let searchQuery = "";
  let historyScope = ""; // empty follows the signed-in X account
  let identityGeneration = 0;
  let observedAccount = null;
  let lastIdentifiedAccount = null;
  const rowOwners = new WeakMap();
  let searchDebounce = null;
  let composingSearch = false;
  /** History panel source filter: "" | detail | like | repost | reply | view | bookmark */
  let sourceFilter = "";
  const advanced = { author: "", media: "", from: "", to: "" };
  const batchSize = 50;
  let visibleLimit = batchSize;

  /** First successful list paint for the current overlay mount */
  let historyListPainted = false;
  /** Last rendered list signature — skip identical innerHTML rewrites */
  let listRenderSig = "";
  let refreshGen = 0;
  let pauseTimer;
  let lastThemeSig = "";

  // Focus / capture runtime (accuracy-first)
  let lastDetailSig = "";
  let focusRawId = null;
  let focusCommittedId = null;
  let focusRawSince = 0;
  let focusCommittedSince = 0;
  let focusHardLockId = null;
  let focusHardLockUntil = 0;
  let focusDwellArmedFor = null;
  let focusLastScrollY = 0;
  let focusLastScrollT = 0;
  let focusScrollSpeed = 0;
  let focusRaf = 0;
  let focusIo = null;
  let lastViewRecorded = Object.create(null); // id -> ts
  let lastActionRecorded = Object.create(null); // `${id}:${source}` -> ts
  let repostMenuArticle = null;
  let repostMenuUntil = 0;

  // ——— i18n ———

  const I18N = {
    en: {
      aiBusy: "Preparing local search…",
      aiProgress: (done, total) => "Searching locally · " + done + " / " + total,
      aiError: "Related matches unavailable. Press Enter to retry.",
      account: "X account",
      searchAccounts: "Search all accounts",
      accounts: "All accounts",
      archive: "Legacy archive",
      paused: "Recording paused until X confirms your account.",
      storageFull: "Storage full. Delete some history to keep recording.",
      filters: "Filters",
      author: "Author",
      media: "Media",
      photo: "Photos",
      video: "Videos",
      viewedFrom: "Viewed from",
      viewedTo: "Through",
      resetFilters: "Reset filters",
      more: "Show more",
      nav: "Local History",
      title: "Local History",
      clear: "Clear",
      clearAria: "Clear history",
      clearConfirm: "Clear this account’s browsing history? If sync is on, this account’s synced history will also be cleared on other devices.",
      loadError: "Could not load history. Please refresh the page.",
      emptyTitle: "No history yet",
      emptyDesc:
        "Posts you open, like, repost, reply to, or carefully read will show up here.",
      filterAll: "All",
      filterDetail: "Opened",
      filterLike: "Liked",
      filterRepost: "Reposted",
      filterReply: "Replied",
      filterView: "Read",
      filterBookmark: "Saved",
      sourceDetail: "Opened",
      sourceLike: "Liked",
      sourceRepost: "Reposted",
      sourceReply: "Replied",
      sourceView: "Read",
      sourceBookmark: "Saved",
      emptySearchTitle: "No results",
      emptySearchDesc: "Try a different name or keyword.",
      searchPlaceholder: "Search history or describe a post",
      searchAria: "Search history",
      remove: "Remove from history",
      noTitle: "(No title)",
      tweetOf: (a) => `Post by @${a}`,
      tweetDetail: "Post",
      justNow: "now",
      minutes: (n) => `${n}m`,
      hours: (n) => `${n}h`,
      days: (n) => `${n}d`,
      docTitle: "Local History / X",
      groupToday: "Today",
      groupYesterday: "Yesterday",
      groupWeek: "This week",
      groupEarlier: "Earlier",
      itemsCount: (n) => `${n} ${n === 1 ? "post" : "posts"}`,
    },
    zh: {
      aiBusy: "正在准备本地搜索…",
      aiProgress: (done, total) => "正在本机搜索 · " + done + " / " + total,
      aiError: "暂时无法查找相关帖子，按回车重试。",
      account: "X 账号",
      searchAccounts: "搜索全部账号",
      accounts: "全部账号",
      archive: "旧版归档",
      paused: "暂未识别当前 X 账号，已暂停记录。",
      storageFull: "本地空间已满，请删除部分历史记录以继续记录。",
      filters: "筛选",
      author: "作者",
      media: "媒体",
      photo: "图片",
      video: "视频",
      viewedFrom: "浏览起始日",
      viewedTo: "截止日",
      resetFilters: "重置筛选",
      more: "加载更多",
      nav: "本地历史",
      title: "本地历史",
      clear: "清空",
      clearAria: "清空历史",
      clearConfirm: "清空此账号的浏览历史？若已开启同步，其他设备上此账号的同步记录也会被清空。",
      loadError: "无法加载历史记录，请刷新页面重试。",
      emptyTitle: "还没有历史记录",
      emptyDesc:
        "打开详情、点赞、转发、回复，或认真读过的帖会出现在这里。",
      filterAll: "全部",
      filterDetail: "打开过",
      filterLike: "赞过",
      filterRepost: "转发",
      filterReply: "回复",
      filterView: "读过",
      filterBookmark: "书签",
      sourceDetail: "打开",
      sourceLike: "赞",
      sourceRepost: "转",
      sourceReply: "回",
      sourceView: "读",
      sourceBookmark: "藏",
      emptySearchTitle: "没有匹配结果",
      emptySearchDesc: "试试其他用户名或关键词。",
      searchPlaceholder: "搜索历史，或描述你记得的内容",
      searchAria: "搜索历史",
      remove: "从历史中移除",
      noTitle: "(无标题)",
      tweetOf: (a) => `@${a} 的推文`,
      tweetDetail: "推文详情",
      justNow: "刚刚",
      minutes: (n) => `${n} 分钟`,
      hours: (n) => `${n} 小时`,
      days: (n) => `${n} 天`,
      docTitle: "本地历史 / X",
      groupToday: "今天",
      groupYesterday: "昨天",
      groupWeek: "本周",
      groupEarlier: "更早",
      itemsCount: (n) => `${n} 条`,
    },
    "zh-tw": {
      aiBusy: "正在準備本機搜尋…",
      aiProgress: (done, total) => "正在本機搜尋 · " + done + " / " + total,
      aiError: "暫時無法尋找相關貼文，按 Enter 重試。",
      account: "X 帳號",
      searchAccounts: "搜尋所有帳號",
      accounts: "所有帳號",
      archive: "舊版封存",
      paused: "尚未辨識目前的 X 帳號，已暫停記錄。",
      storageFull: "本機空間已滿，請刪除部分歷史紀錄以繼續記錄。",
      filters: "篩選",
      author: "作者",
      media: "媒體",
      photo: "圖片",
      video: "影片",
      viewedFrom: "瀏覽起始日",
      viewedTo: "截止日",
      resetFilters: "重設篩選",
      more: "載入更多",
      nav: "本機紀錄",
      title: "本機紀錄",
      clear: "清除",
      clearAria: "清除紀錄",
      clearConfirm: "清除此帳號的瀏覽紀錄？若已開啟同步，其他裝置上此帳號的同步紀錄也會被清除。",
      loadError: "無法載入歷史紀錄，請重新整理頁面。",
      emptyTitle: "尚無紀錄",
      emptyDesc:
        "開啟詳情、按讚、轉發、回覆，或認真讀過的貼文會出現在這裡。",
      filterAll: "全部",
      filterDetail: "開啟",
      filterLike: "按讚",
      filterRepost: "轉發",
      filterReply: "回覆",
      filterView: "讀過",
      filterBookmark: "書籤",
      sourceDetail: "開啟",
      sourceLike: "讚",
      sourceRepost: "轉",
      sourceReply: "回",
      sourceView: "讀",
      sourceBookmark: "藏",
      emptySearchTitle: "沒有符合的結果",
      emptySearchDesc: "試試其他使用者名稱或關鍵字。",
      searchPlaceholder: "搜尋紀錄，或描述你記得的內容",
      searchAria: "搜尋紀錄",
      remove: "從紀錄中移除",
      noTitle: "(無標題)",
      tweetOf: (a) => `@${a} 的貼文`,
      tweetDetail: "貼文詳情",
      justNow: "剛剛",
      minutes: (n) => `${n} 分鐘`,
      hours: (n) => `${n} 小時`,
      days: (n) => `${n} 天`,
      docTitle: "本機紀錄 / X",
      groupToday: "今天",
      groupYesterday: "昨天",
      groupWeek: "本週",
      groupEarlier: "更早",
      itemsCount: (n) => `${n} 則`,
    },
    ja: {
      account: "X アカウント",
      searchAccounts: "すべてのアカウントを検索",
      accounts: "すべてのアカウント",
      archive: "以前の履歴",
      paused: "アカウントを確認するまで記録を一時停止します。",
      storageFull: "空き容量がありません。記録を続けるには履歴の一部を削除してください。",
      filters: "絞り込み",
      author: "投稿者",
      media: "メディア",
      photo: "画像",
      video: "動画",
      viewedFrom: "閲覧開始日",
      viewedTo: "終了日",
      resetFilters: "条件をリセット",
      more: "さらに表示",
      nav: "ローカル履歴",
      title: "ローカル履歴",
      clear: "消去",
      clearAria: "履歴を消去",
      clearConfirm: "このアカウントの閲覧履歴を消去しますか？ 同期が有効な場合、他のデバイスの同期済み履歴も消去されます。",
      emptyTitle: "履歴はまだありません",
      emptyDesc:
        "開いた・いいね・リポスト・返信・しっかり読んだポストがここに表示されます。",
      filterAll: "すべて",
      filterDetail: "開いた",
      filterLike: "いいね",
      filterRepost: "リポスト",
      filterReply: "返信",
      filterView: "読んだ",
      filterBookmark: "保存",
      sourceDetail: "開",
      sourceLike: "いいね",
      sourceRepost: "RP",
      sourceReply: "返信",
      sourceView: "読",
      sourceBookmark: "保存",
      emptySearchTitle: "結果なし",
      emptySearchDesc: "別のキーワードを試してください。",
      searchPlaceholder: "履歴を検索",
      searchAria: "履歴を検索",
      remove: "履歴から削除",
      noTitle: "(無題)",
      tweetOf: (a) => `@${a} のポスト`,
      tweetDetail: "ポスト",
      justNow: "今",
      minutes: (n) => `${n}分`,
      hours: (n) => `${n}時間`,
      days: (n) => `${n}日`,
      docTitle: "ローカル履歴 / X",
      groupToday: "今日",
      groupYesterday: "昨日",
      groupWeek: "今週",
      groupEarlier: "それ以前",
      itemsCount: (n) => `${n} 件`,
    },
    ko: {
      account: "X 계정",
      searchAccounts: "모든 계정 검색",
      accounts: "모든 계정",
      archive: "이전 기록",
      paused: "계정이 확인될 때까지 기록을 일시 중지합니다.",
      storageFull: "저장 공간이 가득 찼습니다. 계속 기록하려면 일부 기록을 삭제하세요.",
      filters: "필터",
      author: "작성자",
      media: "미디어",
      photo: "사진",
      video: "동영상",
      viewedFrom: "조회 시작일",
      viewedTo: "종료일",
      resetFilters: "필터 초기화",
      more: "더 보기",
      nav: "로컬 기록",
      title: "로컬 기록",
      clear: "지우기",
      clearAria: "기록 지우기",
      clearConfirm: "이 계정의 방문 기록을 지울까요? 동기화가 켜져 있으면 다른 기기의 동기화된 기록도 삭제됩니다.",
      emptyTitle: "기록이 없습니다",
      emptyDesc:
        "열거나 좋아요·리포스트·답글·꼼꼼히 읽은 게시물이 여기에 표시됩니다.",
      filterAll: "전체",
      filterDetail: "열람",
      filterLike: "좋아요",
      filterRepost: "리포스트",
      filterReply: "답글",
      filterView: "읽음",
      filterBookmark: "북마크",
      sourceDetail: "열람",
      sourceLike: "좋아요",
      sourceRepost: "RP",
      sourceReply: "답글",
      sourceView: "읽음",
      sourceBookmark: "북마크",
      emptySearchTitle: "결과 없음",
      emptySearchDesc: "다른 키워드를 시도해 보세요.",
      searchPlaceholder: "기록 검색",
      searchAria: "기록 검색",
      remove: "기록에서 삭제",
      noTitle: "(제목 없음)",
      tweetOf: (a) => `@${a} 님의 게시물`,
      tweetDetail: "게시물",
      justNow: "지금",
      minutes: (n) => `${n}분`,
      hours: (n) => `${n}시간`,
      days: (n) => `${n}일`,
      docTitle: "로컬 기록 / X",
      groupToday: "오늘",
      groupYesterday: "어제",
      groupWeek: "이번 주",
      groupEarlier: "이전",
      itemsCount: (n) => `${n}개`,
    },
    es: {
      account: "Cuenta de X",
      searchAccounts: "Buscar en todas las cuentas",
      accounts: "Todas las cuentas",
      archive: "Archivo anterior",
      paused: "Registro en pausa hasta identificar tu cuenta de X.",
      storageFull: "Almacenamiento lleno. Borra parte del historial para seguir guardando.",
      filters: "Filtros",
      author: "Autor",
      media: "Multimedia",
      photo: "Fotos",
      video: "Vídeos",
      viewedFrom: "Visto desde",
      viewedTo: "Hasta",
      resetFilters: "Restablecer filtros",
      more: "Ver más",
      nav: "Historial local",
      title: "Historial local",
      clear: "Borrar",
      clearAria: "Borrar historial",
      clearConfirm: "¿Borrar el historial de esta cuenta? Si la sincronización está activada, también se borrará el historial sincronizado de tus demás dispositivos.",
      emptyTitle: "Aún no hay historial",
      emptyDesc:
        "Aparecerán posts que abras, des con me gusta, repostees, respondas o leas con atención.",
      filterAll: "Todos",
      filterDetail: "Abiertos",
      filterLike: "Me gusta",
      filterRepost: "Repost",
      filterReply: "Respuestas",
      filterView: "Leídos",
      filterBookmark: "Guardados",
      sourceDetail: "Abierto",
      sourceLike: "Like",
      sourceRepost: "Repost",
      sourceReply: "Reply",
      sourceView: "Leído",
      sourceBookmark: "Guardado",
      emptySearchTitle: "Sin resultados",
      emptySearchDesc: "Prueba con otro nombre o palabra.",
      searchPlaceholder: "Buscar en el historial",
      searchAria: "Buscar en el historial",
      remove: "Quitar del historial",
      noTitle: "(Sin título)",
      tweetOf: (a) => `Post de @${a}`,
      tweetDetail: "Post",
      justNow: "ahora",
      minutes: (n) => `${n} min`,
      hours: (n) => `${n} h`,
      days: (n) => `${n} d`,
      docTitle: "Historial local / X",
      groupToday: "Hoy",
      groupYesterday: "Ayer",
      groupWeek: "Esta semana",
      groupEarlier: "Anteriores",
      itemsCount: (n) => `${n} posts`,
    },
    fr: {
      account: "Compte X",
      searchAccounts: "Rechercher dans tous les comptes",
      accounts: "Tous les comptes",
      archive: "Anciennes archives",
      paused: "Enregistrement suspendu en attendant l’identification du compte X.",
      storageFull: "Stockage plein. Supprimez des éléments pour continuer à enregistrer.",
      filters: "Filtres",
      author: "Auteur",
      media: "Média",
      photo: "Photos",
      video: "Vidéos",
      viewedFrom: "Vu à partir du",
      viewedTo: "Jusqu’au",
      resetFilters: "Réinitialiser",
      more: "Voir plus",
      nav: "Historique local",
      title: "Historique local",
      clear: "Effacer",
      clearAria: "Effacer l’historique",
      clearConfirm: "Effacer l’historique de ce compte ? Si la synchronisation est active, l’historique synchronisé sur vos autres appareils sera aussi effacé.",
      emptyTitle: "Pas encore d’historique",
      emptyDesc:
        "Les posts ouverts, aimés, repostés, auxquels vous répondez ou que vous lisez apparaîtront ici.",
      filterAll: "Tous",
      filterDetail: "Ouverts",
      filterLike: "Aimés",
      filterRepost: "Repost",
      filterReply: "Réponses",
      filterView: "Lus",
      filterBookmark: "Enregistrés",
      sourceDetail: "Ouvert",
      sourceLike: "Like",
      sourceRepost: "Repost",
      sourceReply: "Réponse",
      sourceView: "Lu",
      sourceBookmark: "Enreg.",
      emptySearchTitle: "Aucun résultat",
      emptySearchDesc: "Essayez un autre mot-clé.",
      searchPlaceholder: "Rechercher dans l’historique",
      searchAria: "Rechercher dans l’historique",
      remove: "Retirer de l’historique",
      noTitle: "(Sans titre)",
      tweetOf: (a) => `Post de @${a}`,
      tweetDetail: "Post",
      justNow: "maintenant",
      minutes: (n) => `${n} min`,
      hours: (n) => `${n} h`,
      days: (n) => `${n} j`,
      docTitle: "Historique local / X",
      groupToday: "Aujourd’hui",
      groupYesterday: "Hier",
      groupWeek: "Cette semaine",
      groupEarlier: "Plus tôt",
      itemsCount: (n) => `${n} posts`,
    },
    de: {
      account: "X-Konto",
      searchAccounts: "Alle Konten durchsuchen",
      accounts: "Alle Konten",
      archive: "Altes Archiv",
      paused: "Aufzeichnung pausiert, bis dein X-Konto erkannt wird.",
      storageFull: "Speicher voll. Lösche einige Einträge, um weiter aufzuzeichnen.",
      filters: "Filter",
      author: "Autor",
      media: "Medien",
      photo: "Fotos",
      video: "Videos",
      viewedFrom: "Angesehen ab",
      viewedTo: "Bis",
      resetFilters: "Zurücksetzen",
      more: "Mehr anzeigen",
      nav: "Lokaler Verlauf",
      title: "Lokaler Verlauf",
      clear: "Löschen",
      clearAria: "Verlauf löschen",
      clearConfirm: "Verlauf dieses Kontos löschen? Bei aktiver Synchronisierung wird auch der synchronisierte Verlauf auf anderen Geräten gelöscht.",
      emptyTitle: "Noch kein Verlauf",
      emptyDesc:
        "Geöffnete, gelikte, repostete, beantwortete oder aufmerksam gelesene Posts erscheinen hier.",
      filterAll: "Alle",
      filterDetail: "Geöffnet",
      filterLike: "Geliked",
      filterRepost: "Repost",
      filterReply: "Antworten",
      filterView: "Gelesen",
      filterBookmark: "Gespeichert",
      sourceDetail: "Geöffnet",
      sourceLike: "Like",
      sourceRepost: "Repost",
      sourceReply: "Antwort",
      sourceView: "Gelesen",
      sourceBookmark: "Gespeichert",
      emptySearchTitle: "Keine Ergebnisse",
      emptySearchDesc: "Anderen Suchbegriff versuchen.",
      searchPlaceholder: "Verlauf durchsuchen",
      searchAria: "Verlauf durchsuchen",
      remove: "Aus Verlauf entfernen",
      noTitle: "(Kein Titel)",
      tweetOf: (a) => `Post von @${a}`,
      tweetDetail: "Post",
      justNow: "jetzt",
      minutes: (n) => `${n} Min.`,
      hours: (n) => `${n} Std.`,
      days: (n) => `${n} T.`,
      docTitle: "Lokaler Verlauf / X",
      groupToday: "Heute",
      groupYesterday: "Gestern",
      groupWeek: "Diese Woche",
      groupEarlier: "Früher",
      itemsCount: (n) => `${n} Posts`,
    },
    pt: {
      account: "Conta do X",
      searchAccounts: "Pesquisar em todas as contas",
      accounts: "Todas as contas",
      archive: "Arquivo anterior",
      paused: "Registro pausado até identificar sua conta do X.",
      storageFull: "Armazenamento cheio. Exclua parte do histórico para continuar gravando.",
      filters: "Filtros",
      author: "Autor",
      media: "Mídia",
      photo: "Fotos",
      video: "Vídeos",
      viewedFrom: "Visto desde",
      viewedTo: "Até",
      resetFilters: "Redefinir filtros",
      more: "Mostrar mais",
      nav: "Histórico local",
      title: "Histórico local",
      clear: "Limpar",
      clearAria: "Limpar histórico",
      clearConfirm: "Limpar o histórico desta conta? Com a sincronização ativa, o histórico sincronizado nos outros dispositivos também será apagado.",
      emptyTitle: "Ainda sem histórico",
      emptyDesc:
        "Posts que você abrir, curtir, repostar, responder ou ler com atenção aparecem aqui.",
      filterAll: "Todos",
      filterDetail: "Abertos",
      filterLike: "Curtidos",
      filterRepost: "Repost",
      filterReply: "Respostas",
      filterView: "Lidos",
      filterBookmark: "Salvos",
      sourceDetail: "Aberto",
      sourceLike: "Like",
      sourceRepost: "Repost",
      sourceReply: "Resposta",
      sourceView: "Lido",
      sourceBookmark: "Salvo",
      emptySearchTitle: "Sem resultados",
      emptySearchDesc: "Tente outro nome ou palavra.",
      searchPlaceholder: "Buscar no histórico",
      searchAria: "Buscar no histórico",
      remove: "Remover do histórico",
      noTitle: "(Sem título)",
      tweetOf: (a) => `Post de @${a}`,
      tweetDetail: "Post",
      justNow: "agora",
      minutes: (n) => `${n} min`,
      hours: (n) => `${n} h`,
      days: (n) => `${n} d`,
      docTitle: "Histórico local / X",
      groupToday: "Hoje",
      groupYesterday: "Ontem",
      groupWeek: "Esta semana",
      groupEarlier: "Anteriores",
      itemsCount: (n) => `${n} posts`,
    },
    ru: {
      account: "Аккаунт X",
      searchAccounts: "Искать во всех аккаунтах",
      accounts: "Все аккаунты",
      archive: "Архив",
      paused: "Запись приостановлена до определения аккаунта X.",
      storageFull: "Хранилище заполнено. Удалите часть истории, чтобы продолжить запись.",
      filters: "Фильтры",
      author: "Автор",
      media: "Медиа",
      photo: "Фото",
      video: "Видео",
      viewedFrom: "Просмотрено с",
      viewedTo: "По",
      resetFilters: "Сбросить фильтры",
      more: "Показать ещё",
      nav: "Локальная история",
      title: "Локальная история",
      clear: "Очистить",
      clearAria: "Очистить историю",
      clearConfirm: "Очистить историю этого аккаунта? При включённой синхронизации история на других устройствах тоже будет очищена.",
      emptyTitle: "Истории пока нет",
      emptyDesc:
        "Здесь появятся посты, которые вы открыли, лайкнули, сделали репост, ответили или внимательно прочитали.",
      filterAll: "Все",
      filterDetail: "Открытые",
      filterLike: "Лайки",
      filterRepost: "Репосты",
      filterReply: "Ответы",
      filterView: "Прочитанные",
      filterBookmark: "Закладки",
      sourceDetail: "Открыт",
      sourceLike: "Лайк",
      sourceRepost: "Репост",
      sourceReply: "Ответ",
      sourceView: "Чтение",
      sourceBookmark: "Закладка",
      emptySearchTitle: "Ничего не найдено",
      emptySearchDesc: "Попробуйте другой запрос.",
      searchPlaceholder: "Поиск по истории",
      searchAria: "Поиск по истории",
      remove: "Удалить из истории",
      noTitle: "(Без названия)",
      tweetOf: (a) => `Пост @${a}`,
      tweetDetail: "Пост",
      justNow: "сейчас",
      minutes: (n) => `${n} мин`,
      hours: (n) => `${n} ч`,
      days: (n) => `${n} д`,
      docTitle: "Локальная история / X",
      groupToday: "Сегодня",
      groupYesterday: "Вчера",
      groupWeek: "На этой неделе",
      groupEarlier: "Ранее",
      itemsCount: (n) => `${n}`,
    },
    ar: {
      account: "حساب X",
      searchAccounts: "البحث في كل الحسابات",
      accounts: "كل الحسابات",
      archive: "الأرشيف السابق",
      paused: "توقف التسجيل مؤقتًا حتى يتم التعرف على حساب X.",
      storageFull: "مساحة التخزين ممتلئة. احذف بعض السجلات لمواصلة التسجيل.",
      filters: "عوامل التصفية",
      author: "المؤلف",
      media: "الوسائط",
      photo: "الصور",
      video: "الفيديوهات",
      viewedFrom: "شوهد من",
      viewedTo: "حتى",
      resetFilters: "إعادة ضبط الفلاتر",
      more: "عرض المزيد",
      nav: "السجل المحلي",
      title: "السجل المحلي",
      clear: "مسح",
      clearAria: "مسح السجل",
      clearConfirm: "هل تريد مسح سجل هذا الحساب؟ إذا كانت المزامنة مفعّلة، فسيتم حذف السجل المتزامن على أجهزتك الأخرى أيضًا.",
      emptyTitle: "لا يوجد سجل بعد",
      emptyDesc:
        "ستظهر هنا المنشورات التي تفتحها أو تعجب بها أو تعيد نشرها أو ترد عليها أو تقرأها بتمعن.",
      filterAll: "الكل",
      filterDetail: "مفتوح",
      filterLike: "إعجاب",
      filterRepost: "إعادة نشر",
      filterReply: "رد",
      filterView: "مقروء",
      filterBookmark: "محفوظ",
      sourceDetail: "فتح",
      sourceLike: "إعجاب",
      sourceRepost: "إعادة",
      sourceReply: "رد",
      sourceView: "قراءة",
      sourceBookmark: "حفظ",
      emptySearchTitle: "لا نتائج",
      emptySearchDesc: "جرّب كلمة أخرى.",
      searchPlaceholder: "البحث في السجل",
      searchAria: "البحث في السجل",
      remove: "إزالة من السجل",
      noTitle: "(بدون عنوان)",
      tweetOf: (a) => `منشور @${a}`,
      tweetDetail: "منشور",
      justNow: "الآن",
      minutes: (n) => `${n} د`,
      hours: (n) => `${n} س`,
      days: (n) => `${n} ي`,
      docTitle: "السجل المحلي / X",
      groupToday: "اليوم",
      groupYesterday: "أمس",
      groupWeek: "هذا الأسبوع",
      groupEarlier: "سابقًا",
      itemsCount: (n) => `${n}`,
    },
  };

  let langPref = "auto";
  let savedPageLang = "";
  let hideNativeHistory = false;
  let hideSidebar = false;

  function detectPageLang() {
    const raw = (
      document.documentElement.lang ||
      document.querySelector('meta[http-equiv="content-language"]')?.content ||
      savedPageLang ||
      chrome.i18n?.getUILanguage?.() ||
      navigator.language ||
      "en"
    ).toLowerCase();

    if (I18N[raw]) return raw;
    if (raw.startsWith("zh-tw") || raw.startsWith("zh-hk") || raw === "zh-hant") {
      return "zh-tw";
    }
    if (raw.startsWith("zh")) return "zh";

    const base = raw.split("-")[0];
    if (I18N[base]) return base;

    // Infer from X's own nav labels when lang attr is missing/wrong
    const home = document.querySelector(
      'a[href="/home"], a[data-testid="AppTabBar_Home_Link"]',
    );
    const t = (home?.textContent || "").replace(/\s+/g, " ").trim();
    if (/首页|主页/.test(t)) return "zh";
    if (/首頁|主頁/.test(t)) return "zh-tw";
    if (/ホーム/.test(t)) return "ja";
    if (/홈/.test(t)) return "ko";
    if (/Inicio/i.test(t) && !/Home/i.test(t)) return "es";
    if (/Accueil/i.test(t)) return "fr";
    if (/Startseite/i.test(t)) return "de";

    return "en";
  }

  function detectLang() {
    if (langPref === "zh" || langPref === "en") return langPref;
    return detectPageLang();
  }

  async function loadUiPrefs() {
    const data = await chrome.storage.local.get([
      "xhLang", "xhPageLang", "xhHideNativeHistory", "xhHideSidebar",
    ]);
    langPref = data.xhLang === "zh" || data.xhLang === "en" ? data.xhLang : "auto";
    savedPageLang = data.xhPageLang || "";
    hideNativeHistory = !!data.xhHideNativeHistory;
    hideSidebar = !!data.xhHideSidebar;
  }

  function rememberPageLang() {
    if (langPref !== "auto") return;
    const lang = detectPageLang();
    if (!lang || lang === savedPageLang) return;
    savedPageLang = lang;
    chrome.storage.local.set({ xhPageLang: lang }).catch(() => {});
  }

  function applyDisplayPrefs() {
    const nav = findNav();
    const nativeRow = findNativeHistoryRow(nav);
    if (nativeRow && nativeRow.id !== NAV_ID && !nativeRow.querySelector?.("#" + NAV_ID)) {
      nativeRow.hidden = hideNativeHistory;
      nativeRow.style.display = hideNativeHistory ? "none" : "";
    }
    const ours = document.getElementById(NAV_ID);
    if (ours) {
      const row = (nav && getNavRow(ours, nav)) || ours;
      if (row.id !== nativeRow?.id) {
        row.hidden = hideSidebar;
        row.style.display = hideSidebar ? "none" : "";
      }
    }
  }

  function t(key, ...args) {
    const pack = I18N[detectLang()] || I18N.en;
    const v = pack[key] ?? I18N.en[key];
    return typeof v === "function" ? v(...args) : v;
  }

  function applyNavLabelText(root = document.getElementById(NAV_ID)) {
    if (!root) return;
    const label = t("nav");
    root.querySelectorAll("[data-xh-label]").forEach((el) => {
      if (el.textContent !== label) el.textContent = label;
    });
    root.setAttribute("aria-label", label);
    const link = root.querySelector("a");
    if (link) link.setAttribute("aria-label", label);
  }

  // ——— MAIN-world navigation (so Back stack matches X) ———

  function mainNavigate(type, url, state) {
    window.postMessage(
      {
        source: "x-history",
        type, // "xh-push" | "xh-replace"
        url,
        state: state ?? { xhHistory: true },
      },
      "*",
    );
  }

  /**
   * Always open History on the Home shell (`/home#xh-history`) so it is not
   * stacked on Chat / full-width layouts. Hash keeps refresh from 404-ing.
   */
  function historyPageUrl() {
    return `${location.origin}/home#${HISTORY_HASH}`;
  }

  function isOnHomePath() {
    return normalizePath(location.pathname) === "/home";
  }

  /** If history hash is on a non-home route (legacy), move to /home#xh-history */
  function ensureHistoryHomeShell() {
    if (!isHistoryRoute()) return false;
    if (isOnHomePath()) return false;
    mainNavigate("xh-replace", historyPageUrl(), { xhHistory: true });
    return true;
  }

  function hashIsHistory(hash = location.hash) {
    const h = String(hash || "")
      .replace(/^#/, "")
      .replace(/^\//, "");
    return h === HISTORY_HASH;
  }

  // ——— Theme ———

  function parseRgb(input) {
    if (!input) return null;
    const m = String(input).match(
      /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i,
    );
    if (!m) return null;
    return {
      r: Number(m[1]),
      g: Number(m[2]),
      b: Number(m[3]),
      a: 1,
    };
  }

  function isTransparent(color) {
    if (!color || color === "transparent") return true;
    const m = String(color).match(
      /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?/i,
    );
    if (!m) return false;
    return m[4] !== undefined && Number(m[4]) === 0;
  }

  function firstOpaqueBg(el, depth = 8) {
    let cur = el;
    for (let i = 0; i < depth && cur; i++) {
      const bg = getComputedStyle(cur).backgroundColor;
      if (!isTransparent(bg)) return bg;
      cur = cur.parentElement;
    }
    return null;
  }

  function luminance(rgb) {
    return (rgb.r * 299 + rgb.g * 587 + rgb.b * 114) / 1000;
  }

  function sampleTheme() {
    const root = document.documentElement;
    const body = document.body;
    if (!body) return;

    const primary = findPrimaryColumn();
    const bg =
      firstOpaqueBg(primary) ||
      firstOpaqueBg(body) ||
      getComputedStyle(body).backgroundColor ||
      "rgb(255, 255, 255)";

    const textEl =
      document.querySelector('nav a[href="/home"] span') ||
      document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"] span') ||
      document.querySelector("main span") ||
      body;
    let textColor = getComputedStyle(textEl).color || "rgb(15, 20, 25)";

    const rgb = parseRgb(bg) || { r: 255, g: 255, b: 255 };
    const lum = luminance(rgb);
    const isDark = lum < 90;

    // Force readable text if sampling failed (e.g. white text on white)
    const textRgb = parseRgb(textColor);
    if (textRgb) {
      const textLum = luminance(textRgb);
      if (isDark && textLum < 100) textColor = "rgb(231, 233, 234)";
      if (!isDark && textLum > 180) textColor = "rgb(15, 20, 25)";
    } else {
      textColor = isDark ? "rgb(231, 233, 234)" : "rgb(15, 20, 25)";
    }

    let muted;
    let border;
    let hover;
    let headerBg;

    if (lum < 25) {
      // Lights out
      muted = "rgb(113, 118, 123)";
      border = "rgb(47, 51, 54)";
      hover = "rgba(255, 255, 255, 0.03)";
      headerBg = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.65)`;
    } else if (isDark) {
      // Dim
      muted = "rgb(139, 152, 165)";
      border = "rgb(56, 68, 77)";
      hover = "rgba(255, 255, 255, 0.03)";
      headerBg = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.75)`;
    } else {
      muted = "rgb(83, 100, 113)";
      border = "rgb(239, 243, 244)";
      hover = "rgba(0, 0, 0, 0.03)";
      headerBg = `rgba(255, 255, 255, 0.85)`;
    }

    let accent = "rgb(29, 155, 240)";
    const accentEl =
      document.querySelector('[data-testid="SideNav_NewTweet_Button"]') ||
      document.querySelector('a[href="/compose/post"]') ||
      document.querySelector('[data-testid="tweetButtonInline"]');
    if (accentEl) {
      const bgA = getComputedStyle(accentEl).backgroundColor;
      if (!isTransparent(bgA)) accent = bgA;
    }

    const tokens = {
      "--xh-bg": bg,
      "--xh-scheme": isDark ? "dark" : "light",
      "--xh-text": textColor,
      "--xh-muted": muted,
      "--xh-border": border,
      "--xh-hover": hover,
      "--xh-header-bg": headerBg,
      "--xh-accent": accent,
    };

    const themeSig = XHistoryViewStability.themeSignature(tokens, bg, textColor);
    if (themeSig === lastThemeSig) return;
    lastThemeSig = themeSig;

    // Apply on :root AND the page node (page had local defaults that shadowed root)
    const page = document.getElementById(PAGE_ID);
    for (const [k, v] of Object.entries(tokens)) {
      root.style.setProperty(k, v);
      if (page) page.style.setProperty(k, v);
    }

    root.setAttribute("data-xh-theme", isDark ? "dark" : "light");
    if (page) {
      page.style.backgroundColor = bg;
      page.style.color = textColor;
    }
  }

  // ——— URL helpers ———

  function normalizePath(pathname) {
    try {
      return decodeURIComponent(pathname || "").replace(/\/+$/, "") || "/";
    } catch {
      return (pathname || "").replace(/\/+$/, "") || "/";
    }
  }

  function isHistoryRoute() {
    return hashIsHistory(location.hash);
  }

  function parseStatus(pathnameOrUrl) {
    let path = pathnameOrUrl || "";
    if (/^https?:\/\//i.test(path)) {
      try {
        path = new URL(path).pathname;
      } catch {
        /* keep */
      }
    }
    path = normalizePath(path);
    let m = path.match(/^\/i\/web\/status\/(\d+)/);
    if (m) return { id: m[1], author: "" };
    m = path.match(/^\/([^/]+)\/status\/(\d+)/);
    if (m) return { id: m[2], author: m[1] === "i" ? "" : m[1] };
    return null;
  }

  function statusUrl(id, author) {
    if (author) return `${location.origin}/${author}/status/${id}`;
    return `${location.origin}/i/web/status/${id}`;
  }

  // ——— Record / article meta ———

  /** Accuracy-first focus + view thresholds */
  const FOCUS_CFG = {
    readLineRatio: 0.38,
    minIntersection: 0.45,
    minVisiblePx: 120,
    scoreGapPx: 48,
    debounceMs: 800,
    dwellMs: 3000,
    vFast: 1.0, // px/ms — above this, freeze / clear raw focus
    hardLockTtlMs: 8000,
    viewCooldownMs: 10 * 60 * 1000,
    actionCooldownMs: 2500,
    viewEnabled: true,
    debug:
      typeof localStorage !== "undefined" &&
      localStorage.getItem("xhFocusDebug") === "1",
  };

  function upgradeAvatarUrl(url) {
    if (!url) return "";
    return String(url)
      .replace(/_mini\.(jpg|jpeg|png|webp)/i, "_bigger.$1")
      .replace(/_normal\.(jpg|jpeg|png|webp)/i, "_bigger.$1")
      .replace(/_x96\.(jpg|jpeg|png|webp)/i, "_bigger.$1");
  }

  function extractAvatarUrl(article, author) {
    if (!article) return "";

    const candidates = [
      article.querySelector('[data-testid="Tweet-User-Avatar"] img'),
      article.querySelector('[data-testid^="UserAvatar-Container"] img'),
      article.querySelector(
        'div[data-testid="UserAvatar-Container-' + (author || "") + '"] img',
      ),
      ...article.querySelectorAll('img[src*="profile_images"]'),
      ...article.querySelectorAll('img[src*="pbs.twimg.com"]'),
    ].filter(Boolean);

    for (const img of candidates) {
      const src = img.currentSrc || img.src || img.getAttribute("src") || "";
      if (!src || src.startsWith("data:")) continue;
      if (/\/media\//i.test(src) || /\/emoji\//i.test(src)) continue;
      if (/profile_images/i.test(src) || /twimg\.com\/.*profile/i.test(src)) {
        return upgradeAvatarUrl(src);
      }
    }

    const bgNodes = article.querySelectorAll(
      '[data-testid="Tweet-User-Avatar"] div, [data-testid^="UserAvatar-Container"] div',
    );
    for (const node of bgNodes) {
      const bg = getComputedStyle(node).backgroundImage || "";
      const m = bg.match(/url\(["']?(https?:\/\/[^"')]+)["']?\)/i);
      if (m && /profile_images/i.test(m[1])) {
        return upgradeAvatarUrl(m[1]);
      }
    }

    return "";
  }

  function findPrimaryColumn() {
    return (
      document.querySelector('[data-testid="primaryColumn"]') ||
      document.querySelector('[role="main"]') ||
      document.querySelector("main") ||
      null
    );
  }

  function stickyHeaderOffset(column) {
    let offset = 0;
    const banner =
      document.querySelector('[data-testid="primaryColumn"] h2[role="heading"]')
        ?.closest?.("div") ||
      column?.querySelector?.('[data-testid="ScrollSnap-List"]')?.parentElement;
    // Prefer measuring X's sticky top bars inside the column
    const stickies = column
      ? column.querySelectorAll('[style*="position: sticky"], [style*="position:sticky"]')
      : [];
    for (const el of stickies) {
      const r = el.getBoundingClientRect();
      if (r.top <= 8 && r.height > 0 && r.height < 120) {
        offset = Math.max(offset, r.bottom);
      }
    }
    if (!offset) {
      // Fallback: typical top app bar ~53px
      offset = 53;
    }
    void banner;
    return offset;
  }

  const POST_TEXT = '[data-testid="tweetText"], div[dir="auto"].text-body.whitespace-pre-wrap';
  const QUOTED = '[data-testid="quoteTweet"], blockquote, [data-slot="quoted-post"]';
  function ownsNode(article, node) {
    return node.closest("article") === article && !node.closest(QUOTED);
  }

  function isPromoted(article) {
    const ad = '[data-testid="placementTracking"], [data-testid="promotedIndicator"], [data-promoted="true"], [data-slot="ad"]';
    if (article.closest(ad) || article.querySelector(ad)) return true;
    for (const el of article.querySelectorAll('span, [aria-label="Ad"], [aria-label="广告"]')) {
      if (!el.childElementCount && /^(Ad|Promoted|Sponsored|广告|廣告|推广|推廣)$/i.test(
        (el.getAttribute("aria-label") || el.textContent).trim()
      ) && !el.closest(POST_TEXT) && ownsNode(article,el)) return true;
    }
    return false;
  }

  function parseStatusFromArticle(article, includePromoted = false) {
    if (!article || (!includePromoted && isPromoted(article))) return null;
    // XDS puts the permalink in the byline or a direct link overlay.
    // Never infer the outer post from a quoted post, an inline link or a reply.
    const links = article.querySelectorAll('a[href*="/status/"]');
    let timed = null, fallback = null;
    for (const a of links) {
      if (a.origin !== location.origin || !ownsNode(article,a) || a.closest(POST_TEXT)) continue;
      const parsed = parseStatus(a.pathname);
      if (!parsed) continue;
      if (a.matches(".x-middot-group a.x-link") && /^\/\w+\/status\/\d+\/?$/.test(a.pathname)) return parsed;
      if (a.parentElement === article && a.matches("a.x-link") && !a.childElementCount) return parsed;
      if (!timed && a.querySelector("time")) timed = parsed;
      if (!fallback && article.matches('article[data-testid="tweet"]')) fallback = parsed;
    }
    return timed || fallback;
  }

  function articleMedia(article) {
    if (!article) return [];
    const media = new Set();
    const video = 'video, [data-testid="videoPlayer"], [data-testid="videoComponent"]';
    for (const el of article.querySelectorAll(`${video}, [data-testid="tweetPhoto"], img[src*="pbs.twimg.com/media/"]`)) {
      if (!ownsNode(article, el)) continue;
      // X also wraps video posters in tweetPhoto.
      if (el.closest(video) || el.querySelector(video)) media.add("video");
      else media.add("photo");
    }
    return [...media];
  }

  function extractMetaFromArticle(article, parsedHint) {
    const parsed = parsedHint || parseStatusFromArticle(article);
    if (!parsed) return null;

    const media = articleMedia(article);
    let title = "";
    let subtitle = "";
    let author = parsed.author || "";
    let avatar = "";

    if (article) {
      // Prefer primary tweet text, not quoted nested text when possible
      const textEl = [...article.querySelectorAll(POST_TEXT)].find(node=>ownsNode(article,node));
      if (textEl) {
        title = (textEl.innerText || textEl.textContent || "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 160);
      }
      if (!title) {
        if (media.includes("video")) title = "[视频]";
        else if (media.includes("photo")) title = "[图片]";
      }
      const userName = [...article.querySelectorAll('[data-testid="User-Name"]')].find(node=>ownsNode(article,node));
      if (userName) {
        const raw = userName.innerText || userName.textContent || "";
        const handleMatch = raw.match(/@(\w+)/);
        if (handleMatch) {
          author = handleMatch[1];
          subtitle = `@${handleMatch[1]}`;
        }
      }
      avatar = extractAvatarUrl(article, author);
    }

    if (!title && document.title && parsedHint) {
      const docT = document.title.replace(/\s*[|/].*$/, "").trim();
      const quote = docT.match(/[“"](.+?)[”"]/);
      if (quote) title = quote[1].slice(0, 160);
      else if (docT && !/^X$/.test(docT)) title = docT.slice(0, 160);
    }
    if (!title) title = author ? t("tweetOf", author) : t("tweetDetail");
    if (!subtitle && author) subtitle = `@${author}`;

    return {
      id: parsed.id,
      url: statusUrl(parsed.id, author || parsed.author),
      title,
      subtitle,
      author,
      avatar,
      media,
    };
  }

  function extractStatusMeta(parsed) {
    // A parent post can precede the opened reply in a conversation.
    const article = findArticleById(parsed.id, true);
    if (article && isPromoted(article)) return null;
    if (!article && listTweetArticles().length) return null;
    return (
      extractMetaFromArticle(article, parsed) || {
        id: parsed.id,
        url: statusUrl(parsed.id, parsed.author),
        title: parsed.author ? t("tweetOf", parsed.author) : t("tweetDetail"),
        subtitle: parsed.author ? `@${parsed.author}` : "",
        author: parsed.author || "",
        avatar: "",
      }
    );
  }

  async function recordMeta(meta, source, opts = {}) {
    if (!meta?.id || !meta?.url || !XHistoryStorage.current()) return null;
    if (isHistoryRoute() || historyViewActive) return null;

    const src = source || XHistoryStorage.SOURCES.detail;
    const bump = opts.bump !== false;
    // Dedupe noisy repeats (esp. like toggles / focus dwell ticks)
    const key = `${meta.id}:${src}`;
    const now = Date.now();
    const cooldown =
      src === XHistoryStorage.SOURCES.view
        ? FOCUS_CFG.viewCooldownMs
        : FOCUS_CFG.actionCooldownMs;
    if (!opts.force && lastActionRecorded[key] && now - lastActionRecorded[key] < cooldown) {
      // Still allow meta enrichment for detail hydration
      if (src !== XHistoryStorage.SOURCES.detail) return null;
    }
    lastActionRecorded[key] = now;
    if (src === XHistoryStorage.SOURCES.view) {
      lastViewRecorded[meta.id] = now;
    }

    try {
      return await XHistoryStorage.upsert(meta, {
        source: src,
        bump,
        at: now,
      });
    } catch (err) {
      console.warn("[X History] record failed", err);
      return null;
    }
  }

  async function maybeRecord(force) {
    if (!XHistoryStorage.current()) return;
    if (isHistoryRoute() || historyViewActive) return;
    try {
      const parsed = parseStatus(location.pathname);
      if (!parsed) return;
      const meta = extractStatusMeta(parsed);
      if (!meta) return;
      const sig = `${meta.id}:${meta.title}:${meta.avatar || ""}:${meta.media?.join(",") || ""}`;
      if (!force && sig === lastDetailSig) return;
      lastDetailSig = sig;
      lastRecordedId = meta.id;
      await recordMeta(meta, XHistoryStorage.SOURCES.detail, {
        bump: true,
        force: true,
      });
    } catch (err) {
      console.warn("[X History] detail record failed", err);
    }
  }

  function scheduleRecord() {
    if (!XHistoryStorage.current()) return;
    if (isHistoryRoute() || historyViewActive) return;
    maybeRecord(false);
    while (pendingRecordTimers.length) clearTimeout(pendingRecordTimers.pop());
    [200, 600, 1200, 2500, 4500].forEach((ms, i, arr) => {
      pendingRecordTimers.push(
        setTimeout(() => maybeRecord(i === arr.length - 1), ms),
      );
    });
  }

  // ——— Focus engine (accuracy-first) ———
  // X scrolls inside nested containers — do NOT rely on window.scroll alone.

  let focusScrollRoots = new Set();
  let focusMetricY = 0;
  let focusHardLockMetricY = 0;
  let focusDebugLineEl = null;
  let focusTickTimer = 0;

  function isFocusDebugOn() {
    try {
      return (
        FOCUS_CFG.debug ||
        (typeof localStorage !== "undefined" &&
          localStorage.getItem("xhFocusDebug") === "1")
      );
    } catch {
      return !!FOCUS_CFG.debug;
    }
  }

  function listTweetArticles() {
    const col = findPrimaryColumn();
    const root = col || document;
    return [...root.querySelectorAll("article")].filter(article =>
      !article.parentElement?.closest("article, aside") && !article.closest(QUOTED) &&
      (article.matches('[data-testid="tweet"]') ||
        article.querySelector(':scope > a.x-link[href*="/status/"], .x-middot-group a.x-link[href*="/status/"], a[href*="/status/"] time')));
  }

  /** Viewport clip (screen space) — independent of primaryColumn document height */
  function getReadViewport() {
    const vv = window.visualViewport;
    const top = vv ? vv.offsetTop : 0;
    const height = vv ? vv.height : window.innerHeight;
    const width = vv ? vv.width : window.innerWidth;
    const col = findPrimaryColumn();
    let headerPad = 0;
    if (col) headerPad = stickyHeaderOffset(col);
    // Also clamp to column's horizontal band when available
    let left = 0;
    let right = width;
    if (col) {
      const cr = col.getBoundingClientRect();
      if (cr.width >= 100) {
        left = Math.max(0, cr.left);
        right = Math.min(width, cr.right);
      }
    }
    const contentTop = top + Math.max(headerPad, 0);
    const contentBottom = top + height;
    const contentH = Math.max(80, contentBottom - contentTop);
    const readY = contentTop + contentH * FOCUS_CFG.readLineRatio;
    return {
      top: contentTop,
      bottom: contentBottom,
      left,
      right,
      height: contentH,
      width: Math.max(0, right - left),
      readY,
    };
  }

  /**
   * Metric that changes when the *timeline* scrolls (nested or window).
   * First visible article top is a stable proxy for virtualized feeds.
   */
  function sampleTimelineMetric() {
    const articles = listTweetArticles();
    for (const a of articles) {
      const r = a.getBoundingClientRect();
      if (r.height > 8 && r.bottom > 0 && r.top < window.innerHeight) {
        return r.top;
      }
    }
    return window.scrollY || document.documentElement.scrollTop || 0;
  }

  function scoreArticleForFocus(article, vp) {
    const r = article.getBoundingClientRect();
    if (r.height < 8 || r.width < 8) return null;

    // Must overlap viewport content band
    const top = Math.max(r.top, vp.top);
    const bottom = Math.min(r.bottom, vp.bottom);
    const visibleH = Math.max(0, bottom - top);
    if (visibleH <= 0) return null;

    // Horizontal: mostly inside main column
    if (vp.width > 0) {
      const midX = (r.left + r.right) / 2;
      if (midX < vp.left - 20 || midX > vp.right + 20) return null;
    }

    // Reading line must fall inside the card (core accuracy rule)
    if (vp.readY < r.top - 1 || vp.readY > r.bottom + 1) return null;

    const minPx = Math.min(FOCUS_CFG.minVisiblePx, r.height * 0.35);
    if (visibleH < minPx) return null;

    const ratio = visibleH / r.height;
    // Allow tall cards that are only partially on screen if the line is well inside
    const inset = Math.min(vp.readY - r.top, r.bottom - vp.readY);
    if (ratio < 0.2 && inset < 40) return null;

    // Score: prefer line deep inside card + more visible area (lower is better)
    const edgePenalty = inset < 16 ? 24 : 0;
    const score = -inset * 2 + edgePenalty - visibleH * 0.015;

    return { article, visibleH, ratio, inset, score };
  }

  function pickRawFocusCandidate() {
    if (isHistoryRoute() || historyViewActive) return null;

    // Fast scroll: freeze claiming (hard-lock still handled outside)
    if (focusScrollSpeed > FOCUS_CFG.vFast) return null;

    const vp = getReadViewport();
    const scored = [];

    for (const article of listTweetArticles()) {
      if (article.querySelector('[data-testid="placementTracking"]')) continue;
      const vis = scoreArticleForFocus(article, vp);
      if (!vis) continue;
      const parsed = parseStatusFromArticle(article);
      if (!parsed) continue;
      scored.push({ ...vis, id: parsed.id });
    }

    if (!scored.length) return null;
    scored.sort((a, b) => a.score - b.score);
    const best = scored[0];
    const second = scored[1];
    // Ambiguous only when two cards both contain the line with near scores
    if (
      second &&
      Math.abs(second.score - best.score) < FOCUS_CFG.scoreGapPx &&
      Math.abs(second.inset - best.inset) < 20
    ) {
      return null;
    }
    return best;
  }

  function pickRawFocusId() {
    const now = Date.now();
    const geometric = pickRawFocusCandidate();
    const geoId = geometric?.id || null;

    // Hard-lock: keep until TTL, but release early if user clearly scrolled away
    if (focusHardLockId && now < focusHardLockUntil) {
      const metric = sampleTimelineMetric();
      const scrolledAway =
        Math.abs(metric - focusHardLockMetricY) > 280 &&
        geoId &&
        geoId !== focusHardLockId;
      if (!scrolledAway) return focusHardLockId;
      // release
      focusHardLockId = null;
      focusHardLockUntil = 0;
    }

    return geoId;
  }

  function clearFocusDebugOutlines() {
    document.querySelectorAll("[data-xh-focus-outline]").forEach((el) => {
      el.removeAttribute("data-xh-focus-outline");
      el.style.removeProperty("outline");
      el.style.removeProperty("outline-offset");
    });
  }

  function ensureFocusDebugLine(vp) {
    if (!isFocusDebugOn()) {
      if (focusDebugLineEl) {
        focusDebugLineEl.remove();
        focusDebugLineEl = null;
      }
      return;
    }
    if (!focusDebugLineEl) {
      focusDebugLineEl = document.createElement("div");
      focusDebugLineEl.id = "xh-focus-read-line";
      focusDebugLineEl.style.cssText =
        "position:fixed;left:0;right:0;height:0;border-top:1px dashed rgba(29,155,240,0.75);" +
        "z-index:2147483646;pointer-events:none;opacity:0.9;";
      document.documentElement.appendChild(focusDebugLineEl);
    }
    focusDebugLineEl.style.top = `${Math.round(vp.readY)}px`;
    if (vp.left || vp.right) {
      focusDebugLineEl.style.left = `${Math.round(vp.left)}px`;
      focusDebugLineEl.style.right = `${Math.round(window.innerWidth - vp.right)}px`;
    }
  }

  function findArticleById(id, includePromoted = false) {
    if (!id) return null;
    for (const article of listTweetArticles()) {
      const p = parseStatusFromArticle(article, includePromoted);
      if (p?.id === id) return article;
    }
    return null;
  }

  /**
   * Always re-paint against live DOM (virtual list recycles nodes).
   * committed = solid blue; raw-only (pending debounce) = dashed cyan.
   */
  function paintFocusDebug(rawId, committedId) {
    if (!isFocusDebugOn()) {
      clearFocusDebugOutlines();
      if (focusDebugLineEl) {
        focusDebugLineEl.remove();
        focusDebugLineEl = null;
      }
      return;
    }

    ensureFocusDebugLine(getReadViewport());
    clearFocusDebugOutlines();

    const paint = (id, dashed) => {
      const article = findArticleById(id);
      if (!article) return;
      article.setAttribute("data-xh-focus-outline", dashed ? "raw" : "committed");
      article.style.outline = dashed
        ? "2px dashed rgba(0, 200, 255, 0.9)"
        : "2px solid rgba(29,155,240,0.95)";
      article.style.outlineOffset = "-2px";
    };

    if (committedId) paint(committedId, false);
    if (rawId && rawId !== committedId) paint(rawId, true);
  }

  function hardLockFocus(id) {
    if (!id) return;
    focusHardLockId = String(id);
    focusHardLockUntil = Date.now() + FOCUS_CFG.hardLockTtlMs;
    focusHardLockMetricY = sampleTimelineMetric();
    focusRawId = focusHardLockId;
    focusRawSince = Date.now();
    focusCommittedId = focusHardLockId;
    focusCommittedSince = Date.now();
    focusDwellArmedFor = null;
    paintFocusDebug(focusRawId, focusCommittedId);
  }

  function tickFocus() {
    focusRaf = 0;
    if (!XHistoryStorage.current() || isHistoryRoute() || historyViewActive) {
      focusRawId = null;
      focusCommittedId = null;
      paintFocusDebug(null, null);
      return;
    }

    // Nested scroll speed via timeline metric (not window.scrollY)
    const metric = sampleTimelineMetric();
    const t = performance.now();
    if (focusLastScrollT) {
      const dy = Math.abs(metric - focusMetricY);
      const dt = Math.max(1, t - focusLastScrollT);
      // Only treat as motion if geometry actually moved
      if (dy > 0.5) {
        const inst = dy / dt;
        focusScrollSpeed = focusScrollSpeed * 0.55 + inst * 0.45;
      }
    }
    focusMetricY = metric;
    focusLastScrollY = metric;
    focusLastScrollT = t;

    const now = Date.now();
    const raw = pickRawFocusId();

    if (raw !== focusRawId) {
      focusRawId = raw;
      focusRawSince = now;
    }

    if (
      focusRawId &&
      now - focusRawSince >= FOCUS_CFG.debounceMs &&
      focusRawId !== focusCommittedId
    ) {
      focusCommittedId = focusRawId;
      focusCommittedSince = now;
      focusDwellArmedFor = focusCommittedId;
    } else if (!focusRawId) {
      if (!focusHardLockId || now >= focusHardLockUntil) {
        if (focusCommittedId && now - focusRawSince > 400) {
          focusCommittedId = null;
          focusCommittedSince = 0;
          focusDwellArmedFor = null;
        }
      }
    }

    // Debug paint every frame so outline tracks live DOM + scroll
    paintFocusDebug(focusRawId, focusCommittedId);

    // Careful-read view record
    if (
      FOCUS_CFG.viewEnabled &&
      focusDwellArmedFor &&
      focusCommittedId === focusDwellArmedFor &&
      now - focusCommittedSince >= FOCUS_CFG.dwellMs &&
      focusScrollSpeed <= FOCUS_CFG.vFast * 0.45
    ) {
      const id = focusCommittedId;
      const last = lastViewRecorded[id] || 0;
      if (now - last >= FOCUS_CFG.viewCooldownMs) {
        const article = findArticleById(id);
        const meta = extractMetaFromArticle(article);
        if (meta) {
          recordMeta(meta, XHistoryStorage.SOURCES.view, { bump: false });
        }
      }
      focusDwellArmedFor = null;
    }
  }

  function scheduleFocusTick() {
    if (focusRaf) return;
    focusRaf = requestAnimationFrame(tickFocus);
  }

  function onFocusScrollEvent() {
    scheduleFocusTick();
  }

  function bindScrollRoot(el) {
    if (!el || focusScrollRoots.has(el)) return;
    focusScrollRoots.add(el);
    el.addEventListener("scroll", onFocusScrollEvent, {
      passive: true,
      capture: true,
    });
  }

  function discoverScrollRoots() {
    bindScrollRoot(window);
    bindScrollRoot(document);
    bindScrollRoot(document.documentElement);
    bindScrollRoot(document.body);

    const col = findPrimaryColumn();
    const seeds = [
      col,
      document.querySelector('[data-testid="primaryColumn"]'),
      document.querySelector('main[role="main"]'),
      document.querySelector("[data-testid='cellInnerDiv']")?.parentElement,
    ].filter(Boolean);

    for (const seed of seeds) {
      let el = seed;
      for (let i = 0; i < 12 && el; i++) {
        try {
          const st = getComputedStyle(el);
          const oy = st.overflowY;
          if (
            (oy === "auto" || oy === "scroll" || oy === "overlay") &&
            el.scrollHeight > el.clientHeight + 20
          ) {
            bindScrollRoot(el);
          }
        } catch {
          /* ignore */
        }
        el = el.parentElement;
      }
    }

    // Any scrollable under main (X often uses a tall region)
    document.querySelectorAll("main div").forEach((div) => {
      if (focusScrollRoots.size > 24) return;
      try {
        const st = getComputedStyle(div);
        if (
          (st.overflowY === "auto" ||
            st.overflowY === "scroll" ||
            st.overflowY === "overlay") &&
          div.scrollHeight > div.clientHeight + 40 &&
          div.clientHeight > 200
        ) {
          bindScrollRoot(div);
        }
      } catch {
        /* ignore */
      }
    });
  }

  function startFocusEngine() {
    focusMetricY = sampleTimelineMetric();
    focusLastScrollY = focusMetricY;
    focusLastScrollT = performance.now();

    discoverScrollRoots();

    // Capture-phase scroll on document catches bubbling from nested roots
    document.addEventListener("scroll", onFocusScrollEvent, {
      passive: true,
      capture: true,
    });
    window.addEventListener("scroll", onFocusScrollEvent, {
      passive: true,
      capture: true,
    });
    // Wheel/touch: X may scroll without a scroll event on window
    window.addEventListener("wheel", scheduleFocusTick, {
      passive: true,
      capture: true,
    });
    window.addEventListener("touchmove", scheduleFocusTick, {
      passive: true,
      capture: true,
    });
    window.addEventListener("resize", scheduleFocusTick, { passive: true });
    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", scheduleFocusTick);
      window.visualViewport.addEventListener("scroll", scheduleFocusTick);
    }

    // High-frequency poll — primary fix for virtualized / nested scroll
    if (focusTickTimer) clearInterval(focusTickTimer);
    focusTickTimer = setInterval(() => {
      focusScrollSpeed *= 0.55;
      if (focusScrollSpeed < 0.04) focusScrollSpeed = 0;
      // Re-discover scroll roots occasionally (SPA layout swaps)
      if (Math.random() < 0.05) discoverScrollRoots();
      scheduleFocusTick();
    }, 100);

    if (focusIo) {
      try {
        focusIo.disconnect();
      } catch {
        /* ignore */
      }
    }
    focusIo = new MutationObserver(() => scheduleFocusTick());
    focusIo.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });

    document.addEventListener("selectionchange", () => {
      const sel = document.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) return;
      const node = sel.anchorNode;
      const el = node?.nodeType === 1 ? node : node?.parentElement;
      const article = closestTweetArticle(el);
      if (!article) return;
      const parsed = parseStatusFromArticle(article);
      if (!parsed) return;
      hardLockFocus(parsed.id);
      focusDwellArmedFor = parsed.id;
      focusCommittedSince = Date.now() - Math.floor(FOCUS_CFG.dwellMs * 0.4);
    });

    scheduleFocusTick();
  }

  // ——— Interaction capture (L0) ———

  function closestTweetArticle(el) {
    const article = el?.closest?.("article");
    return article && !article.parentElement.closest("article, aside") && ownsNode(article,el)
      && parseStatusFromArticle(article) ? article : null;
  }

  function isInteractiveInTweet(el) {
    if (!el || !el.closest) return null;
    // XDS uses localized action labels. Ignore counts and match only the
    // final verb so "liked by" summaries cannot trigger an interaction.
    const control = el.closest('button[aria-label], [role="button"][aria-label]');
    if (control && !el.closest('[role="menuitem"]')) {
      const verb = control.getAttribute("aria-label").trim().split(/[。.,，]/).pop().trim();
      if (/^(like|unlike|点赞|取消点赞|喜歡|取消喜歡)$/i.test(verb)) return {source:"like",phase:"done"};
      if (/^(reply|回复|回覆)$/i.test(verb)) return {source:"reply",phase:"done"};
      if (/^(add bookmark|remove bookmark|bookmark|书签|添加书签|移除书签|書籤|加入書籤|移除書籤)$/i.test(verb)) return {source:"bookmark",phase:"done"};
      if (/^(repost|undo repost|转帖|取消转帖|轉發|取消轉發)$/i.test(verb)) return {source:"repost",phase:"menu"};
    }
    // Like / unlike
    if (el.closest('[data-testid="like"], [data-testid="unlike"]')) {
      return { source: XHistoryStorage.SOURCES.like, phase: "done" };
    }
    // Reply opens composer — count as intent
    if (el.closest('[data-testid="reply"]')) {
      return { source: XHistoryStorage.SOURCES.reply, phase: "done" };
    }
    // Bookmark
    if (
      el.closest(
        '[data-testid="bookmark"], [data-testid="removeBookmark"]',
      )
    ) {
      return { source: XHistoryStorage.SOURCES.bookmark, phase: "done" };
    }
    // Retweet button opens menu — wait for confirm
    if (el.closest('[data-testid="retweet"], [data-testid="unretweet"]')) {
      return { source: XHistoryStorage.SOURCES.repost, phase: "menu" };
    }
    // Confirmed repost / quote from menu
    if (
      el.closest(
        '[data-testid="retweetConfirm"], [data-testid="unretweetConfirm"]',
      )
    ) {
      return { source: XHistoryStorage.SOURCES.repost, phase: "done" };
    }
    // Quote tweet menu item (testid varies; also match role=menuitem text later)
    const menuitem = el.closest('[role="menuitem"], [role="menuitemcheckbox"]');
    if (menuitem) {
      const label = (
        menuitem.getAttribute("data-testid") ||
        menuitem.textContent ||
        ""
      ).toLowerCase();
      if (
        /retweetconfirm|unretweetconfirm|repost|reposted|quote|转帖|转贴|转推|轉發|引用|リポスト|인용/.test(
          label,
        ) ||
        menuitem.getAttribute("data-testid") === "retweetConfirm" ||
        menuitem.getAttribute("data-testid") === "unretweetConfirm"
      ) {
        return { source: XHistoryStorage.SOURCES.repost, phase: "done" };
      }
    }
    // Show more / expand text — careful read signal
    if (el.closest('[data-testid="tweet-text-show-more-link"]')) {
      return { source: XHistoryStorage.SOURCES.view, phase: "soft" };
    }
    const showMore = el.closest('button, [role="button"]');
    if (showMore && closestTweetArticle(showMore)) {
      const tx = (showMore.textContent || "").trim();
      if (
        /^(show more|显示更多|顯示更多|さらに表示|더 보기|mostrar más|afficher plus|mehr anzeigen|…|\.\.\.)$/i.test(
          tx,
        ) ||
        /show more|显示更多|顯示更多/i.test(tx)
      ) {
        return { source: XHistoryStorage.SOURCES.view, phase: "soft" };
      }
    }
    // Photo / video open
    if (
      el.closest(
        '[data-testid="tweetPhoto"], [data-testid="videoPlayer"], a[href*="/photo/"], a[href*="/video/"]',
      )
    ) {
      return { source: XHistoryStorage.SOURCES.view, phase: "soft" };
    }
    return null;
  }

  async function captureFromArticle(article, source, opts = {}) {
    if (!article || !source) return;
    const meta = extractMetaFromArticle(article);
    if (!meta) return;
    hardLockFocus(meta.id);
    const bump = source !== XHistoryStorage.SOURCES.view;
    await recordMeta(meta, source, { bump, force: opts.force });
  }

  function onDocClickCapture(e) {
    if (isHistoryRoute() || historyViewActive) return;
    if (!XHistoryStorage.current()) return;
    const tEl = e.target;
    if (!tEl || !tEl.closest) return;

    // Repost confirm may be outside the article (portaled menu)
    const action = isInteractiveInTweet(tEl);
    if (!action) return;

    let article = closestTweetArticle(tEl);

    if (action.phase === "menu" && action.source === XHistoryStorage.SOURCES.repost) {
      if (article) {
        repostMenuArticle = article;
        repostMenuUntil = Date.now() + 12_000;
      }
      return;
    }

    if (!article && action.source === XHistoryStorage.SOURCES.repost) {
      if (repostMenuArticle && Date.now() < repostMenuUntil) {
        article = repostMenuArticle;
      }
    }

    if (!article) return;

    if (action.phase === "soft") {
      // Soft signals: hard-lock focus + accelerate dwell, don't immediately force-write
      // unless show-more / media (then write view once)
      const parsed = parseStatusFromArticle(article);
      if (!parsed) return;
      hardLockFocus(parsed.id);
      focusDwellArmedFor = parsed.id;
      focusCommittedSince = Date.now() - Math.floor(FOCUS_CFG.dwellMs * 0.55);
      // Media / show-more: record careful view immediately (still accuracy-gated by cooldown)
      captureFromArticle(article, XHistoryStorage.SOURCES.view, { force: false });
      return;
    }

    if (action.source === XHistoryStorage.SOURCES.repost) {
      repostMenuArticle = null;
      repostMenuUntil = 0;
    }

    captureFromArticle(article, action.source);
  }

  function onVideoPlay(e) {
    if (!XHistoryStorage.current()) return;
    if (isHistoryRoute() || historyViewActive) return;
    const video = e.target;
    if (!video || video.tagName !== "VIDEO") return;
    // Ignore tiny preview blips
    if (video.paused) return;
    const article = closestTweetArticle(video);
    if (!article) return;
    const parsed = parseStatusFromArticle(article);
    if (!parsed) return;
    hardLockFocus(parsed.id);
    // Require short play before counting as view
    const start = Date.now();
    const generation = identityGeneration;
    const check = () => {
      if (generation !== identityGeneration || !article.isConnected || video.paused || video.ended) return;
      if (Date.now() - start < 1500) {
        setTimeout(check, 400);
        return;
      }
      captureFromArticle(article, XHistoryStorage.SOURCES.view);
    };
    setTimeout(check, 400);
  }

  function startInteractionCapture() {
    document.addEventListener("click", onDocClickCapture, true);
    document.addEventListener("play", onVideoPlay, true);
  }

  /** Public debug helper */
  function getFocusedTweetId() {
    return focusCommittedId;
  }
  try {
    globalThis.__xhGetFocusedTweetId = getFocusedTweetId;
    globalThis.__xhFocusCfg = FOCUS_CFG;
  } catch {
    /* ignore */
  }

  // ——— Utils ———

  function formatTime(ts) {
    if (!ts) return "";
    const d = new Date(ts);
    const now = Date.now();
    const diff = Math.max(0, now - ts);
    if (diff < 60_000) return t("justNow");
    if (diff < 3_600_000) return t("minutes", Math.floor(diff / 60_000));
    if (diff < 86_400_000) return t("hours", Math.floor(diff / 3_600_000));
    if (diff < 86_400_000 * 7) return t("days", Math.floor(diff / 86_400_000));
    try {
      const lang = detectLang();
      const locale =
        lang === "zh" ? "zh-CN" : lang === "zh-tw" ? "zh-TW" : lang;
      return d.toLocaleDateString(locale, {
        month: "short",
        day: "numeric",
        year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
      });
    } catch {
      return `${d.getMonth() + 1}/${d.getDate()}`;
    }
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function avatarLetter(item) {
    const s = (item.author || item.subtitle || item.title || "?").replace(
      /^@/,
      "",
    );
    return (s[0] || "?").toUpperCase();
  }

  /** Stable muted hue per author so fallback avatars aren't all one color. */
  function avatarHue(item) {
    const s = String(item.author || item.subtitle || "?");
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return h % 360;
  }

  function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  /** Wrap query matches in <mark> — input must already be HTML-escaped. */
  function highlightHtml(escaped, q) {
    if (!q) return escaped;
    const tokens = q
      .split(/\s+/)
      .filter(Boolean)
      .map((tok) => escapeRegExp(escapeHtml(tok)));
    if (!tokens.length) return escaped;
    try {
      return escaped.replace(
        new RegExp(`(${tokens.join("|")})`, "gi"),
        '<mark class="xh-mark">$1</mark>',
      );
    } catch {
      return escaped;
    }
  }

  function dayStart(ts) {
    const d = new Date(ts);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }

  const GROUP_LABEL_KEYS = {
    today: "groupToday",
    yesterday: "groupYesterday",
    week: "groupWeek",
    earlier: "groupEarlier",
  };

  function groupKeyFor(ts) {
    const today = dayStart(Date.now());
    const day = dayStart(ts);
    if (day >= today) return "today";
    if (day >= today - 86_400_000) return "yesterday";
    if (today - day < 7 * 86_400_000) return "week";
    return "earlier";
  }

  const BADGE_ICONS = {
    like: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M16.697 5.5c-1.222-.06-2.679.51-3.89 2.16l-.805 1.09-.806-1.09C9.984 6.01 8.526 5.44 7.304 5.5c-1.243.07-2.349.78-2.91 1.91-.552 1.12-.633 2.78.479 4.82 1.074 1.97 3.257 4.27 7.129 6.61 3.87-2.34 6.052-4.64 7.126-6.61 1.111-2.04 1.03-3.7.477-4.82-.561-1.13-1.666-1.84-2.908-1.91zm4.187 7.69c-1.351 2.48-4.001 5.12-8.379 7.67l-.503.3-.504-.3c-4.379-2.55-7.029-5.19-8.382-7.67-1.36-2.5-1.41-4.86-.514-6.67.887-1.79 2.647-2.91 4.601-3.01 1.651-.09 3.368.56 4.798 2.01 1.429-1.45 3.146-2.1 4.796-2.01 1.954.1 3.714 1.22 4.601 3.01.896 1.81.846 4.17-.514 6.67z"/></svg>',
    repost:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M4.5 3.88l4.432 4.14-1.364 1.46L5.5 7.55V16c0 1.1.896 2 2 2H13v2H7.5c-2.209 0-4-1.79-4-4V7.55L1.432 9.48.068 8.02 4.5 3.88zM16.5 6H11V4h5.5c2.209 0 4 1.79 4 4v8.45l2.068-1.93 1.364 1.46-4.432 4.14-4.432-4.14 1.364-1.46 2.068 1.93V8c0-1.1-.896-2-2-2z"/></svg>',
    reply:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M1.751 10c0-4.42 3.584-8 8.005-8h4.366c4.49 0 8.129 3.64 8.129 8.13 0 2.96-1.607 5.68-4.196 7.11l-8.054 4.46v-3.69h-.067c-4.49.1-8.183-3.51-8.183-8.01zm8.005-6c-3.317 0-6.005 2.69-6.005 6 0 3.37 2.77 6.08 6.138 6.01l.351-.01h1.761v2.3l5.087-2.81c1.951-1.08 3.163-3.13 3.163-5.36 0-3.39-2.744-6.13-6.129-6.13H9.756z"/></svg>',
    detail:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M19 19H5V5h7V3H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2v-7h-2v7zM14 3v2h3.59l-9.83 9.83 1.41 1.41L19 6.41V10h2V3h-7z"/></svg>',
    view: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 3.99c-4.96 0-9.25 3.09-11.02 7.51C2.75 15.91 7.04 19 12 19s9.25-3.09 11.02-7.5C21.25 7.08 16.96 3.99 12 3.99zm0 12.5c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z"/></svg>',
    bookmark:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M4 4.5C4 3.12 5.119 2 6.5 2h11C18.881 2 20 3.12 20 4.5v18.44l-8-5.71-8 5.71V4.5zM6.5 4c-.276 0-.5.22-.5.5v14.56l6-4.29 6 4.29V4.5c0-.28-.224-.5-.5-.5h-11z"/></svg>',
  };

  // ——— History page ———
  // Share the native column and document scroller. React owns the feed:
  // leave its nodes in place and let CSS hide only our direct siblings.
  function findContentAnchor() {
    return document.querySelector('[data-testid="primaryColumn"]') ||
      document.querySelector("main") || document.querySelector('[role="main"]');
  }

  function mountColumn() {
    if (!historyViewActive || !mountedPage) return;
    const anchor = findContentAnchor();
    if (!anchor || mountedPage.contains(anchor)) return;
    if (mountedPage.parentElement !== anchor) anchor.appendChild(mountedPage);
  }

  function scrollHistoryTop() {
    window.scrollTo({top:0,behavior:"instant"});
  }

  function setNavActive(active) {
    const item = document.getElementById(NAV_ID);
    maskNativeSelection(active ? item?.closest("nav") : null);
    if (!item) return;
    item.classList.toggle("xh-nav-active", active);
    if (item.matches('[class*="group/sidebar-"]')) item.classList.toggle("active", active);
    // Also toggle on row wrapper if id is on the <a>
    const row = item.closest?.("nav > *") || item.parentElement;
    if (row && row !== item) row.classList.toggle("xh-nav-row-active", active);

    if (active) {
      item.setAttribute("aria-current", "page");
    } else {
      item.removeAttribute("aria-current");
    }
    // Prefer class over inline fontWeight so icon-rail CSS isn't overridden
    item.querySelectorAll("[data-xh-label]").forEach((span) => {
      span.classList.toggle("xh-label-active", active);
    });
  }

  // Keep React's native links and event handlers intact. Remember only
  // selected attributes on this rail and restore them when leaving history.
  const maskedNav = new Map();
  const navSelectionObserver = new MutationObserver(() => {
    maskNativeSelection(document.getElementById(NAV_ID)?.closest("nav"));
  });

  function maskNativeSelection(nav) {
    navSelectionObserver.disconnect();
    for (const [link, original] of maskedNav) {
      const sameLink = link.getAttribute("href") === original.href;
      if (nav?.contains(link) && sameLink) continue;
      link.removeAttribute("data-xh-masked");
      if (sameLink && link.isConnected) {
        if (original.current && !link.hasAttribute("aria-current")) {
          link.setAttribute("aria-current", "page");
        }
        if (original.classes && link.getAttribute("class") === original.maskedClasses) {
          link.setAttribute("class", original.classes);
        }
      }
      maskedNav.delete(link);
    }
    if (!nav) return;
    for (const link of nav.querySelectorAll('a[aria-current="page"], a.active')) {
      if (link.id === NAV_ID) continue;
      const original = maskedNav.get(link) || {href:link.getAttribute("href")};
      if (link.getAttribute("aria-current") === "page") {
        original.current = true;
        link.removeAttribute("aria-current");
      }
      if (link.classList.contains("active")) {
        original.classes = link.getAttribute("class");
        link.classList.remove("active");
        original.maskedClasses = link.getAttribute("class");
      }
      link.setAttribute("data-xh-masked", "");
      maskedNav.set(link, original);
    }
    navSelectionObserver.observe(nav, {childList:true, subtree:true, attributes:true,
      attributeFilter:["aria-current","class","href"]});
  }

  const proLabels = {
    en:["Pro active","Upgrade to Pro"], zh:["Pro 已开通","升级 Pro"],
    "zh-tw":["Pro 已開通","升級 Pro"], ja:["Pro 利用中","Pro に変更"],
    ko:["Pro 사용 중","Pro로 업그레이드"], es:["Pro activo","Mejorar a Pro"],
    fr:["Pro actif","Passer à Pro"], de:["Pro aktiv","Pro holen"],
    pt:["Pro ativo","Assinar Pro"], ru:["Pro активен","Перейти на Pro"],
    ar:["Pro مفعّل","الترقية إلى Pro"],
  };
  let badgeRequest = 0;
  async function refreshProBadge() {
    const page = mountedPage;
    if (!page || document.hidden) return;
    const current = ++badgeRequest;
    let status = "unknown";
    try {
      const reply = await chrome.runtime.sendMessage({type:"xh:pro-badge"});
      if (reply?.status==="active" || reply?.status==="upgrade") status=reply.status;
      replySync = reply?.sync || "off";
      lastSyncAt = reply?.lastSync || null;
      localCount = reply?.localCount || 0;
    } catch { /* Leave the Pro entry available without a cached plan. */ }
    if (current!==badgeRequest || page!==mountedPage) return;
    const button = page.querySelector("[data-xh-pro]");
    const [,upgrade] = proLabels[detectLang()] || proLabels.en;
    const label = status==="upgrade" ? upgrade : "Pro";
    const sync = replySync;
    button.dataset.xhPro = status;
    button.dataset.xhSync = sync;
    const syncText = syncCue(sync, lastSyncAt, localCount);
    button.title = status==="unknown" ? "X History Pro" : `${label}${syncText ? " · " + syncText : ""}`;
    button.setAttribute("aria-label",button.title);
    button.querySelector("span").textContent = label;
    const dot = button.querySelector("[data-xh-sync]");
    if (dot) {
      dot.hidden = status !== "active";
      dot.dataset.xhSync = sync;
    }
  }
  let replySync = "off", lastSyncAt = null, localCount = 0;
  function syncCue(sync, lastSync, count) {
    const when = lastSync ? new Date(lastSync).toLocaleString() : "";
    if (sync === "syncing") return detectLang()==="zh" ? "同步中" : "Syncing";
    if (sync === "off") return detectLang()==="zh" ? "同步已关闭" : "Sync off";
    if (sync === "paused") return detectLang()==="zh" ? "同步已暂停" : "Sync paused";
    if (sync === "synced") {
      const base = detectLang()==="zh" ? "已同步" : "Synced";
      return [base, when, count ? `${count}` : ""].filter(Boolean).join(" · ");
    }
    return "";
  }
  document.addEventListener("visibilitychange", refreshProBadge);
  window.addEventListener("pageshow", refreshProBadge);
  chrome.runtime.onMessage.addListener(msg=>{
    if (msg?.type==="xh:badge-changed") refreshProBadge();
  });

  let legacyBannerDismissed = false;
  function legacyBannerCopy(count, handle) {
    const zh = detectLang() === "zh" || detectLang() === "zh-tw";
    return {
      text: zh
        ? `发现 ${count} 条旧版历史记录（未分配账号）。`
        : `Found ${count} older posts from before multi-account.`,
      view: zh ? "查看旧版记录" : "View legacy archive",
      claim: handle ? (zh ? `归入当前账号 @${handle}` : `Move to @${handle}`) : (zh ? "归入当前账号" : "Move to this account"),
      dismiss: zh ? "稍后" : "Not now",
      confirm: zh
        ? `这些 1.3.1 旧版记录可能包含同一浏览器配置里其他 X 账号的帖子。全部归入${handle ? " @" + handle : "当前账号"}会把它们合并进该账号；如果此账号已开启 Pro 同步，这些帖子也会上传到云端。是否继续？`
        : `This 1.3.1 archive may include posts from other X accounts used in this browser profile. Moving it into ${handle ? "@" + handle : "this account"} will merge all of those posts into that account, and upload them if Pro sync is enabled. Continue?`,
    };
  }
  async function renderLegacyBanner(page, current, hasArchive) {
    const banner = page.querySelector("[data-xh-legacy]");
    if (!banner) return;
    const show = hasArchive && current && historyScope !== "legacy" && !legacyBannerDismissed;
    banner.hidden = !show;
    if (!show) return;
    const rows = await XHistoryStorage.getAll("legacy");
    const account = (await XHistoryStorage.accounts()).find(({id}) => id === current);
    const copy = legacyBannerCopy(rows.length, account?.handle);
    banner.querySelector("[data-xh-legacy-text]").textContent = copy.text;
    banner.querySelector("[data-xh-legacy-view]").textContent = copy.view;
    banner.querySelector("[data-xh-legacy-claim]").textContent = copy.claim;
    banner.querySelector("[data-xh-legacy-dismiss]").textContent = copy.dismiss;
  }
  async function claimLegacyHistory(page) {
    const scope = XHistoryStorage.current();
    if (!scope) return;
    const account = (await XHistoryStorage.accounts()).find(({id}) => id === scope);
    const copy = legacyBannerCopy(0, account?.handle);
    if (!confirm(copy.confirm)) return;
    const response = await chrome.runtime.sendMessage({ type: "xh:claim-legacy", scope });
    if (!response?.ok) throw new Error(response?.error || "Could not move legacy history");
    if (historyScope === "legacy") historyScope = "";
    refreshPageList();
  }

  function ensurePageShell() {
    let page = document.getElementById(PAGE_ID);
    if (page) return page;

    visibleLimit = batchSize;
    page = document.createElement("div");
    page.id = PAGE_ID;
    page.className = "xh-page";
    page.setAttribute("aria-label", t("title"));
    page.innerHTML = `
      <div class="xh-page-inner">
        <div class="xh-top" role="banner">
          <div class="xh-top-row">
            <div class="xh-title-wrap">
              <h2 class="xh-top-title" role="heading" aria-level="1"></h2>
              <span class="xh-count" data-xh-count hidden></span>
              <span data-xh-scope role="status" hidden></span>
            </div>
            <button type="button" class="xh-clear-btn" data-xh-pro="unknown" aria-label="X History Pro">
              <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
                <path d="M10 2 12.5 7.4 18 8.2 14 12.2 15 18 10 15.2 5 18 6 12.2 2 8.2 7.5 7.4Z"/>
                <path d="M3 10 8 15 17 5" stroke-width="3"/>
              </svg><span>Pro</span><i data-xh-sync hidden></i>
            </button>
            <button type="button" class="xh-clear-btn" data-xh-reset hidden>${escapeHtml(t("resetFilters"))}</button>
            <button type="button" class="xh-clear-btn" data-xh-clear hidden>
              <span></span>
            </button>
          </div>
          <div data-xh-paused hidden role="status">${escapeHtml(t("paused"))}</div>
          <div data-xh-full hidden role="status">${escapeHtml(t("storageFull"))}</div>
          <div data-xh-legacy hidden role="status">
            <p data-xh-legacy-text></p>
            <div class="xh-legacy-actions">
              <button type="button" class="xh-clear-btn" data-xh-legacy-view></button>
              <button type="button" class="xh-clear-btn" data-xh-legacy-claim></button>
              <button type="button" class="xh-clear-btn" data-xh-legacy-dismiss></button>
            </div>
          </div>
          <div class="xh-tools">
            <div class="xh-search">
              <svg class="xh-search-icon" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="currentColor" d="M10.25 3.75a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zm-8.5 6.5a8.5 8.5 0 1 1 15.176 5.262l4.531 4.53-1.414 1.415-4.53-4.531A8.5 8.5 0 0 1 1.75 10.25z"/>
              </svg>
              <input type="search" class="xh-search-input" data-xh-search autocomplete="off" spellcheck="false" />
              <button type="button" class="xh-search-clear" data-xh-search-clear hidden aria-label="Clear">×</button>
            </div>
            <button type="button" data-xh-toggle aria-controls="xh-fields" aria-expanded="false" aria-label="${escapeHtml(t("filters"))}" title="${escapeHtml(t("filters"))}">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
                <path d="M3 7h3m6 0h9M3 17h9m6 0h3"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/>
              </svg>
            </button>
          </div>
          <div id="xh-fields" hidden>
            <label class="xh-scope-option"><input type="checkbox" data-xh-all>${escapeHtml(t("searchAccounts"))}</label>
            <label class="xh-scope-option" hidden><input type="checkbox" data-xh-archive>${escapeHtml(t("archive"))}</label>
            <label>${escapeHtml(t("author"))}<input data-xh-author name="author" dir="ltr" placeholder="@username" autocomplete="off" spellcheck="false"></label>
            <label>${escapeHtml(t("media"))}<select data-xh-media name="media">
              <option value="">${escapeHtml(t("filterAll"))}</option>
              <option value="photo">${escapeHtml(t("photo"))}</option>
              <option value="video">${escapeHtml(t("video"))}</option>
            </select></label>
            <label>${escapeHtml(t("viewedFrom"))}<input type="date" name="from" data-xh-from></label>
            <label>${escapeHtml(t("viewedTo"))}<input type="date" name="to" data-xh-to></label>
          </div>
          <div class="xh-filters" data-xh-filters role="toolbar"></div>
        </div>
        <section class="xh-section" aria-label="" tabindex="-1">
          <div class="xh-stream" data-xh-list></div>
          <div data-xh-ai-status role="status" data-state="idle" hidden></div>
        </section>
      </div>
    `;
    applyPageChrome(page);
    const allAccounts = page.querySelector("[data-xh-all]");
    const archive = page.querySelector("[data-xh-archive]");
    function changeScope(scope) {
      disconnectAI();
      historyScope = scope;
      page.querySelector("[data-xh-list]").replaceChildren();
      page.querySelector("[data-xh-count]").hidden = true;
      listRenderSig = "";
    }
    for (const checkbox of [allAccounts, archive]) {
      checkbox.addEventListener("change", (event) => {
        if (!event.isTrusted) return;
        changeScope(checkbox.checked ? (checkbox === archive ? "legacy" : "all") : "");
        refreshPageList();
      });
    }

    const searchInput = page.querySelector("[data-xh-search]");
    if (searchInput) {
      searchInput.value = searchQuery;
      let compositionValue;
      searchInput.addEventListener("compositionstart", (e) => {
        if (!e.isTrusted) return;
        composingSearch = true;
        compositionValue = searchInput.value;
        clearTimeout(searchDebounce);
        cancelRanking(page);
      });
      searchInput.addEventListener("compositionend", (e) => {
        if (!composingSearch) return;
        composingSearch = false;
        // Chromium can mark compositionend untrusted even after trusted
        // IME input. Accept only the value observed during that composition.
        if (e.isTrusted || searchInput.value === compositionValue) updateSearch();
        compositionValue = null;
      });
      searchInput.addEventListener("input", (e) => {
        if (composingSearch || e.isComposing) {
          if (e.isTrusted) compositionValue = searchInput.value;
          return;
        }
        if (e.isTrusted) updateSearch();
      });
      function updateSearch() {
        if (page !== mountedPage) return;
        searchQuery = searchInput.value;
        const clearBtn = page.querySelector("[data-xh-search-clear]");
        if (clearBtn) clearBtn.hidden = !searchQuery.trim();
        refreshPageList();
      }
      searchInput.addEventListener("keydown", (e) => {
        if (composingSearch || e.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter" && searchQuery.trim()) {
          e.preventDefault();
          e.stopPropagation();
          if (!e.isTrusted || e.repeat) return;
          if (page.querySelector("[data-xh-ai-status]").dataset.state === "error") refreshPageList();
          expediteRanking = true;
          startRanking?.();
          return;
        }
        if (e.key === "Escape") {
          if (searchQuery) {
            e.preventDefault();
            e.stopPropagation();
            clearTimeout(searchDebounce);
            searchQuery = "";
            searchInput.value = "";
            const clearBtn = page.querySelector("[data-xh-search-clear]");
            if (clearBtn) clearBtn.hidden = true;
            refreshPageList();
          }
        } else if (e.key === "Enter") {
          // Open the top result directly
          const first = page.querySelector("a.xh-cell-hit");
          if (first) {
            e.preventDefault();
            first.click();
          }
        }
      });
    }

    const fields = page.querySelector("#xh-fields");
    const toggle = page.querySelector("[data-xh-toggle]");
    const controls = fields.querySelectorAll("[name]");
    function syncFields() {
      for (const control of controls) control.value = advanced[control.name];
    }
    syncFields();
    fields.addEventListener("input", (event) => {
      const { name, value } = event.target;
      if (!Object.hasOwn(advanced, name)) return;
      advanced[name] = value;
      refreshPageList();
    });
    toggle.addEventListener("click", () => {
      fields.hidden = !fields.hidden;
      toggle.setAttribute("aria-expanded", String(!fields.hidden));
    });
    function resetFilters() {
      if (historyScope) changeScope("");
      searchQuery = "";
      sourceFilter = "";
      for (const name in advanced) advanced[name] = "";
      syncFields();
      searchInput.value = "";
      clearTimeout(searchDebounce);
      refreshPageList();
    }

    page.addEventListener("click", async (e) => {
      if (e.target.closest("[data-xh-pro]")) {
        if (e.isTrusted) await chrome.runtime.sendMessage({ type: "xh:open-pro" });
        return;
      }
      if (e.target.closest("[data-xh-legacy-view]")) {
        if (!e.isTrusted) return;
        changeScope("legacy");
        refreshPageList();
        return;
      }
      if (e.target.closest("[data-xh-legacy-dismiss]")) {
        if (!e.isTrusted) return;
        legacyBannerDismissed = true;
        page.querySelector("[data-xh-legacy]").hidden = true;
        return;
      }
      if (e.target.closest("[data-xh-legacy-claim]")) {
        if (!e.isTrusted) return;
        await claimLegacyHistory(page);
        return;
      }
      if (e.target.closest("[data-xh-reset]")) {
        resetFilters();
        searchInput.focus();
        return;
      }
      if (e.target.closest("[data-xh-search-clear]")) {
        e.preventDefault();
        clearTimeout(searchDebounce);
        searchQuery = "";
        const input = page.querySelector("[data-xh-search]");
        if (input) {
          input.value = "";
          input.focus();
        }
        const clearBtn = page.querySelector("[data-xh-search-clear]");
        if (clearBtn) clearBtn.hidden = true;
        refreshPageList();
        return;
      }
      if (e.target.closest("[data-xh-clear]")) {
        if (!e.isTrusted) return;
        e.preventDefault();
        e.stopPropagation();
        const scope = XHistoryStorage.current();
        const gen = refreshGen;
        if (!scope || historyScope || page.querySelector("[data-xh-clear]").hidden) return;
        const account = (await XHistoryStorage.accounts()).find(({id}) => id === scope);
        const label = account?.handle ? "@" + account.handle : "X · " + scope;
        const unchanged = () => page.isConnected && refreshGen === gen &&
          !historyScope && scope === XHistoryStorage.current() &&
          !searchQuery.trim() && !sourceFilter && !Object.values(advanced).some(Boolean);
        if (unchanged() && confirm(label + "\n\n" + t("clearConfirm")) && unchanged()) {
          await XHistoryStorage.clear(scope);
          if (page.isConnected) resetFilters();
        }
        return;
      }
      const filterBtn = e.target.closest("[data-xh-filter]");
      if (filterBtn) {
        e.preventDefault();
        e.stopPropagation();
        sourceFilter = filterBtn.getAttribute("data-xh-filter") || "";
        applyPageChrome(page);
        await refreshPageList();
        return;
      }
      const del = e.target.closest("[data-xh-del]");
      if (del) {
        if (!e.isTrusted) return;
        e.preventDefault();
        e.stopPropagation();
        const row = rowOwners.get(del);
        if (!row || !row.scope || !page.isConnected) return;
        await XHistoryStorage.remove(row.id, row.scope);
        if (page.isConnected) await refreshPageList(false);
        return;
      }
      // Let the actual navigation close the view. Opening a post in a
      // background tab must leave this page and its scroll position intact.
    });

    // Leave the timeline in place until the first list or empty state is ready.
    page.hidden = true;
    mountedPage = page;
    refreshProBadge();
    mountColumn();
    sampleTheme();
    return page;
  }

  function filterChipDefs() {
    return [
      { id: "", labelKey: "filterAll" },
      { id: "detail", labelKey: "filterDetail" },
      { id: "like", labelKey: "filterLike" },
      { id: "repost", labelKey: "filterRepost" },
      { id: "reply", labelKey: "filterReply" },
      { id: "view", labelKey: "filterView" },
      { id: "bookmark", labelKey: "filterBookmark" },
    ];
  }

  function applyPageChrome(page) {
    if (!page) return;
    const title = t("title");
    page.setAttribute("aria-label", title);
    const h2 = page.querySelector(".xh-top-title");
    if (h2) h2.textContent = title;
    const clearBtn = page.querySelector("[data-xh-clear]");
    if (clearBtn) {
      clearBtn.setAttribute("aria-label", t("clearAria"));
      const span = clearBtn.querySelector("span");
      if (span) span.textContent = t("clear");
    }
    const section = page.querySelector(".xh-section");
    if (section) section.setAttribute("aria-label", title);
    const searchInput = page.querySelector("[data-xh-search]");
    if (searchInput) {
      searchInput.setAttribute("placeholder", t("searchPlaceholder"));
      searchInput.setAttribute("aria-label", t("searchAria"));
    }
    const searchClear = page.querySelector("[data-xh-search-clear]");
    if (searchClear) {
      searchClear.setAttribute("aria-label", t("clear"));
      searchClear.hidden = !String(searchQuery || "").trim();
    }
    const filters = page.querySelector("[data-xh-filters]");
    if (filters && !filters.children.length) renderFilterChips(page, {});
  }

  let chipSig = "";

  function renderFilterChips(page, counts) {
    const filters = page.querySelector("[data-xh-filters]");
    if (!filters) return;
    // Skip re-render when nothing changed — keeps chip focus during search
    const sig = JSON.stringify([counts, sourceFilter, detectLang()]);
    if (sig === chipSig && filters.children.length) return;
    chipSig = sig;
    filters.innerHTML = filterChipDefs()
      .map((f) => {
        const active = sourceFilter === f.id ? " is-active" : "";
        const n = counts[f.id] || 0;
        const countHtml = n > 0 ? `<span class="xh-chip-n">${n}</span>` : "";
        return `<button type="button" class="xh-filter-chip${active}" data-xh-filter="${escapeHtml(f.id)}" aria-pressed="${sourceFilter === f.id ? "true" : "false"}"><span>${escapeHtml(t(f.labelKey))}</span>${countHtml}</button>`;
      })
      .join("");
  }

  function sourceBadgesHtml(item) {
    const sources = Array.isArray(item.sources) ? item.sources : [];
    const order = ["like", "repost", "reply", "detail", "view", "bookmark"];
    const seen = new Set();
    const labels = [];
    for (const s of order) {
      if (!sources.includes(s) || seen.has(s)) continue;
      seen.add(s);
      const key =
        s === "detail"
          ? "sourceDetail"
          : s === "like"
            ? "sourceLike"
            : s === "repost"
              ? "sourceRepost"
              : s === "reply"
                ? "sourceReply"
                : s === "view"
                  ? "sourceView"
                  : s === "bookmark"
                    ? "sourceBookmark"
                    : null;
      if (!key) continue;
      const icon = BADGE_ICONS[s] || "";
      labels.push(
        `<span class="xh-badge xh-badge-${escapeHtml(s)}" title="${escapeHtml(t(key))}">${icon}<span>${escapeHtml(t(key))}</span></span>`,
      );
    }
    if (!labels.length) {
      labels.push(
        `<span class="xh-badge xh-badge-detail" title="${escapeHtml(t("sourceDetail"))}">${BADGE_ICONS.detail}<span>${escapeHtml(t("sourceDetail"))}</span></span>`,
      );
    }
    return `<div class="xh-badges">${labels.join("")}</div>`;
  }

  function itemMatchesSource(item, filter) {
    if (!filter) return true;
    const sources = Array.isArray(item.sources) ? item.sources : [];
    if (!sources.length) return filter === "detail";
    return sources.includes(filter);
  }

  function normalizeSearch(s) {
    return String(s || "")
      .toLowerCase()
      .normalize("NFKC")
      .replace(/\s+/g, " ")
      .trim();
  }

  function itemMatchesQuery(item, q) {
    if (!q) return true;
    const hay = normalizeSearch(
      [item.title, item.subtitle, item.author, item.url, item.id]
        .filter(Boolean)
        .join(" "),
    );
    if (/^@[a-z0-9_]{1,15}$/.test(q)) {
      return normalizeSearch(item.author || item.subtitle).replace(/^@/, "") === q.slice(1);
    }
    const postId = q.match(/^(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/(?:i\/web|[^/]+)\/status\/(\d+)/)?.[1];
    if (postId || /^\d+$/.test(q)) return String(item.id) === (postId || q);
    // Support multi-word: all tokens must match
    const tokens = q.split(/\s+/).filter(Boolean);
    return tokens.every((tok) => hay.includes(tok));
  }

  // One extension worker per history view. Never carry its vectors across scopes.
  let startRanking = null;
  let expediteRanking = false;
  let aiPort = null;
  let aiPending = false;

  function aiStatus(page, state, message = "") {
    const status = page.querySelector("[data-xh-ai-status]");
    status.hidden = !message;
    status.dataset.state = state;
    status.textContent = message;
  }

  function disconnectAI() {
    const port = aiPort;
    aiPort = null;
    aiPending = false;
    port?.disconnect();
  }

  function cancelRanking(page, release = false) {
    clearTimeout(searchDebounce);
    startRanking = null;
    expediteRanking = false;
    if (aiPending || release) disconnectAI();
    ++refreshGen;
    if (page) aiStatus(page, "idle");
  }

  function canRank(q) {
    return q.length >= 2 && !/^(?:@|https?:\/\/|(?:www\.)?(?:x|twitter)\.com\/|\d+$)/i.test(q);
  }

  async function rankHistory(page, gen, current, candidates, render) {
    const valid = () => gen === refreshGen && page === mountedPage &&
      current === XHistoryStorage.current() && isHistoryRoute();
    if (!valid()) return;
    function fail() {
      if (!valid()) return;
      disconnectAI();
      aiStatus(page, "error", t("aiError"));
      render([], true);
    }
    function receive(message) {
      if (!valid()) return;
      if (message.type === "progress") {
        aiStatus(page, "busy", t("aiProgress", message.done, message.total));
      } else if (message.type === "results" || message.type === "preview") {
        const rows = message.indices.map(i => candidates[i]);
        if (message.type === "results") {
          aiPending = false;
          aiStatus(page, "done");
        }
        render(rows, message.type === "results");
      } else fail();
    }
    if (!candidates.length) {
      disconnectAI();
      receive({type:"results", indices:[]});
      return;
    }
    try {
      if (!aiPort) {
        const ready = await chrome.runtime.sendMessage({type:"xh:prepare-search"});
        if (!valid()) return;
        if (!ready?.ok) return fail();
        const port = chrome.runtime.connect({name:"xh:semantic"});
        aiPort = port;
        port.onDisconnect.addListener(() => {
          if (aiPort === port && !aiPending) aiPort = null;
        });
      }
      const port = aiPort;
      // Replace handlers when reusing an idle model for another query.
      const handle = message => {
        if (aiPort !== port) return;
        if (message.type === "results" || message.type === "error") {
          port.onMessage.removeListener(handle);
          port.onDisconnect.removeListener(lost);
        }
        receive(message);
      };
      const lost = () => {
        if (aiPort === port) fail();
      };
      port.onDisconnect.addListener(lost);
      port.onMessage.addListener(handle);
      port.postMessage({query:searchQuery.trim(), titles:candidates.map(row => row.title)});
    } catch {
      fail();
    }
  }

  function matchingItems(all) {
    const author = normalizeSearch(advanced.author).replace(/^@/, "");
    // Parse local calendar dates. The next midnight handles 23/25-hour days.
    const start = advanced.from ? new Date(advanced.from + "T00:00:00").getTime() : -Infinity;
    const end = advanced.to ? new Date(advanced.to + "T00:00:00") : null;
    const until = end ? end.setDate(end.getDate() + 1) : Infinity;
    return all.filter((item) => {
      const ts = item.visitedAt || item.firstSeenAt || 0;
      return ts >= start && ts < until &&
        (!author || normalizeSearch(item.author || item.subtitle).replace(/^@/, "") === author) &&
        (!advanced.media || item.media?.includes(advanced.media));
    });
  }

  async function refreshPageList(reset = true) {
    const page = mountedPage;
    if (!page) return;
    const q = normalizeSearch(searchQuery);
    const searching = !!q;
    const started = performance.now();
    cancelRanking(page, !searching);
    const gen = refreshGen;
    page.querySelector("[data-xh-filters]").hidden = searching;
    applyPageChrome(page);
    const listEl = page.querySelector("[data-xh-list]");
    if (!listEl) return;

    // Keep input value if re-render
    const searchInput = page.querySelector("[data-xh-search]");
    if (!composingSearch && searchInput && searchInput.value !== searchQuery) {
      searchInput.value = searchQuery;
    }

    if (reset) visibleLimit = batchSize;

    let scrollOnPaint = reset;
    const active = !!historyScope || Object.values(advanced).some(Boolean);
    page.querySelector("[data-xh-all]").checked = historyScope === "all";
    page.querySelector("[data-xh-archive]").checked = historyScope === "legacy";
    const badge = page.querySelector("[data-xh-scope]");
    badge.hidden = !historyScope;
    badge.textContent = historyScope ? t(historyScope === "all" ? "accounts" : "archive") : "";
    const filtered = active || !!sourceFilter || !!searchQuery.trim();
    page.querySelector("[data-xh-toggle]").classList.toggle("is-active", active);
    const current = XHistoryStorage.current();
    const scope = historyScope || current;
    page.querySelector("[data-xh-clear]").hidden = filtered || !scope;
    const paused = page.querySelector("[data-xh-paused]");
    if (current) {
      clearTimeout(pauseTimer);
      pauseTimer = null;
      paused.hidden = true;
    } else if (!pauseTimer && paused.hidden) {
      // A sidebar remount can briefly leave the viewer unconfirmed.
      // Only delay the message. Account data is cleared immediately.
      pauseTimer = setTimeout(() => {
        pauseTimer = null;
        if (page === mountedPage && !XHistoryStorage.current()) {
          paused.hidden = false;
          if (page.hidden) refreshPageList(false);
        }
      }, 600);
    }
    page.querySelector("[data-xh-reset]").hidden = !filtered;
    page.querySelector("[data-xh-from]").max = advanced.to;
    page.querySelector("[data-xh-to]").min = advanced.from;

    // Do not paint an empty shell while waiting for the first viewer.
    if (page.hidden && !scope && paused.hidden) return;
    let result;
    try {
      result = await Promise.all([
        XHistoryStorage.accounts(),
        scope ? XHistoryStorage.getAll(scope) : [],
        chrome.storage.local.get("xHistoryFull"),
      ]);
    } catch {
      if (gen !== refreshGen || page !== mountedPage) return;
      listRenderSig = "";
      cancelRanking(page, true);
      listEl.textContent = t("loadError");
      page.hidden = false;
      globalThis.xhFinishStartup?.();
      if (page.isConnected) scrollHistoryTop();
      return;
    }
    if (gen !== refreshGen || page !== mountedPage) return;
    const [accounts, all, { xHistoryFull }] = result;
    const names = new Map(accounts.map(({id,handle}) =>
      [id, id === "legacy" ? t("archive") : handle ? "@" + handle : "X · " + id]));
    const name = id => names.get(id) || "X · " + id;
    const hasArchive = names.has("legacy");
    page.querySelector("[data-xh-archive]").parentElement.hidden = !hasArchive;
    if (historyScope === "legacy" && !hasArchive) {
      disconnectAI();
      historyScope = "";
      listEl.replaceChildren();
      return refreshPageList();
    }
    page.querySelector("[data-xh-full]").hidden = !xHistoryFull;
    await renderLegacyBanner(page, current, hasArchive);
    const matches = matchingItems(all);
    // During a search the hidden category must not silently limit results.
    // Keep the browsing selection intact for when the query is cleared.
    const candidates = searching ? matches : matches.filter(it => itemMatchesSource(it, sourceFilter));

    if (!searching) {
      const counts = { "": matches.length };
      for (const item of matches) {
        const sources = item.sources?.length ? item.sources : ["detail"];
        for (const source of new Set(sources)) counts[source] = (counts[source] || 0) + 1;
      }
      renderFilterChips(page, counts);
    }

    const direct = searching ? candidates.filter(item => itemMatchesQuery(item, q)) : candidates;
    const related = canRank(q) && !composingSearch && scope && direct.length < candidates.length;
    paint(direct, !related);
    if (!related) {
      if (searching) aiStatus(page, "done");
      return;
    }

    // Both paths share the same snapshot. Only rank non-keyword matches,
    // keeping the first 50 semantic slots available for additional posts.
    startRanking = () => {
      clearTimeout(searchDebounce);
      startRanking = null;
      if (gen !== refreshGen || page !== mountedPage || !isHistoryRoute() ||
          current !== XHistoryStorage.current()) return;
      const exact = new Set(direct);
      const remaining = candidates.filter(item => !exact.has(item));
      aiPending = true;
      aiStatus(page, "busy", t("aiBusy"));
      rankHistory(page, gen, current, remaining, (rows, complete) => {
        paint(direct.concat(rows), complete);
      });
    };
    if (expediteRanking) startRanking();
    else searchDebounce = setTimeout(startRanking, Math.max(0, 300 - (performance.now() - started)));

    function paint(items, complete) {
      const rowsSig = XHistoryViewStability.listSignature(items, {
        q,
        sourceFilter,
        lang: detectLang(),
        allCount: all.length,
        visibleCount: items.length,
      });
      const renderSig = rowsSig + JSON.stringify([advanced,scope,searching,
        scope === "all" ? [accounts, items.map(item => item.scope)] : null]);
      const batchSig = () => renderSig + ":" + Math.min(visibleLimit, items.length);
      // No awaits below. Swap the column and its contents in one paint.
      const opening = page.hidden;
      page.hidden = false;
      globalThis.xhFinishStartup?.();
      if (page.isConnected) {
        if (opening || scrollOnPaint) scrollHistoryTop();
        scrollOnPaint = false;
        if (opening) searchInput?.focus({preventScroll:true});
      }
      if (batchSig() === listRenderSig && listEl.childElementCount) {
        return;
      }
      listRenderSig = batchSig();

      const countEl = page.querySelector("[data-xh-count]");
      if (countEl) {
        countEl.hidden = !all.length || (!items.length && !complete);
        countEl.textContent = all.length ? t("itemsCount", items.length) : "";
      }

      const EMPTY_HISTORY_ICON = `<div class="xh-empty-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path fill="currentColor" d="M13 3c-4.97 0-9 4.03-9 9H1l3.89 3.89.07.14L9 12H6c0-3.87 3.13-7 7-7s7 3.13 7 7-3.13 7-7 7c-1.93 0-3.68-.79-4.94-2.06l-1.42 1.42C8.27 19.99 10.51 21 13 21c4.97 0 9-4.03 9-9s-4.03-9-9-9zm-1 5v5l4.28 2.54.72-1.21-3.5-2.08V8H12z"/></svg></div>`;
      const EMPTY_SEARCH_ICON = `<div class="xh-empty-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path fill="currentColor" d="M10.25 3.75a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM1.75 10.25a8.5 8.5 0 1 1 15.176 5.262l4.531 4.53-1.414 1.415-4.53-4.531A8.5 8.5 0 0 1 1.75 10.25z"/></svg></div>`;

      if (!scope) {
        listEl.replaceChildren();
        return;
      }
      if (!all.length) {
        listEl.innerHTML = `
          <div class="xh-empty">
            ${EMPTY_HISTORY_ICON}
            <div class="xh-empty-title">${escapeHtml(t("emptyTitle"))}</div>
            <div class="xh-empty-desc">${escapeHtml(t("emptyDesc"))}</div>
          </div>`;
        return;
      }

      if (!items.length && !complete) {
        listEl.replaceChildren();
        return;
      }
      if (!items.length) {
        listEl.innerHTML = `
          <div class="xh-empty">
            ${EMPTY_SEARCH_ICON}
            <div class="xh-empty-title">${escapeHtml(t("emptySearchTitle"))}</div>
            <div class="xh-empty-desc">${escapeHtml(t("emptySearchDesc"))}</div>
          </div>`;
        return;
      }

      let lastGroup = "";
      const groupCounts = Object.create(null);
      for (const item of searching ? [] : items) {
        const ts = item.visitedAt || item.firstSeenAt || Date.now();
        const g = groupKeyFor(ts);
        groupCounts[g] = (groupCounts[g] || 0) + 1;
      }
      function rowHtml(item) {
        const handle = item.author ? `@${item.author}` : item.subtitle || "";
        const letter = avatarLetter(item);
        const hue = avatarHue(item);
        const avatar = searching ? "" : (item.avatar || "").trim();
        const avatarHtml = avatar
          ? `<img class="xh-avatar-img" src="${escapeHtml(avatar)}" alt="" width="40" height="40" loading="lazy" decoding="async" referrerpolicy="no-referrer" /><span class="xh-avatar-fallback" hidden aria-hidden="true" style="background:hsl(${hue} 48% 42%)">${escapeHtml(letter)}</span>`
          : `<span class="xh-avatar-fallback" aria-hidden="true" style="background:hsl(${hue} 48% 42%)">${escapeHtml(letter)}</span>`;
        const ts = item.visitedAt || item.firstSeenAt || Date.now();
        const g = groupKeyFor(ts);
        let groupHtml = "";
        if (!searching && g !== lastGroup) {
          lastGroup = g;
          groupHtml = `<div class="xh-group">${escapeHtml(t(GROUP_LABEL_KEYS[g]))} · ${groupCounts[g]}</div>`;
        }
        const fullDate = new Date(ts).toLocaleString();
        return `${groupHtml}
        <div class="xh-cell" data-testid="cellInnerDiv">
          <div class="xh-cell-inner">
            <a class="xh-cell-hit" href="${escapeHtml(item.url)}" aria-label="${escapeHtml(item.title)}">
              <div class="xh-avatar" aria-hidden="true">${avatarHtml}</div>
              <div class="xh-cell-body">
                ${scope === "all" ? `<div class="xh-owner">${escapeHtml(t("account"))} · ${escapeHtml(name(item.scope))}</div>` : ""}
                <div class="xh-cell-head">
                  <span class="xh-handle">${escapeHtml(handle)}</span>
                  <span class="xh-dot" aria-hidden="true">·</span>
                  <time class="xh-time" datetime="${new Date(ts).toISOString()}" title="${escapeHtml(fullDate)}">${formatTime(ts)}</time>
                </div>
                <div class="xh-cell-text">${highlightHtml(escapeHtml(item.title || t("noTitle")), q)}</div>
                ${sourceBadgesHtml(item)}
              </div>
            </a>
            <button type="button" class="xh-del" data-xh-del="${escapeHtml(item.id)}" aria-label="${escapeHtml(t("remove"))}" title="${escapeHtml(t("remove"))}">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M10.59 12L4.54 5.96l1.42-1.42L12 10.59l6.04-6.05 1.42 1.42L13.41 12l6.05 6.04-1.42 1.42L12 13.41l-6.04 6.05-1.42-1.42L10.59 12z"/></svg>
            </button>
          </div>
        </div>`;
      }

      // Keep the keyword DOM nodes (including focus and scroll position)
      // while appending or updating the relevance-ranked tail.
      const keep = items !== direct ? Math.min(direct.length, visibleLimit) : 0;
      if (keep) {
        while (listEl.childElementCount > keep) listEl.lastElementChild.remove();
      } else listEl.replaceChildren();
      const more = document.createElement("button");
      more.type = "button";
      more.className = "xh-clear-btn";
      more.dataset.xhMore = "";
      more.textContent = t("more");
      let rendered = keep;
      function appendBatch() {
        const batch = document.createElement("template");
        batch.innerHTML = items.slice(rendered, visibleLimit).map(rowHtml).join("");
        batch.content.querySelectorAll("[data-xh-del]").forEach((button, index) => {
          const item = items[rendered + index];
          rowOwners.set(button, {id:item.id, scope:scope === "all" ? item.scope : scope});
        });
        batch.content.querySelectorAll(".xh-avatar-img").forEach((img) => {
          img.addEventListener("error", () => {
            img.style.display = "none";
            img.nextElementSibling.hidden = false;
          });
        });
        listEl.insertBefore(batch.content, more.parentNode ? more : null);
        rendered = visibleLimit;
        if (rendered >= items.length) more.remove();
        else if (!more.parentNode) listEl.appendChild(more);
      }
      more.addEventListener("click", () => {
        visibleLimit += batchSize;
        listRenderSig = batchSig();
        appendBatch();
      });
      appendBatch();
    }
  }

  function showHistoryPage() {
    if (!isHistoryRoute() || !isOnHomePath()) return;
    if (!historyViewActive) {
      originalView = {top:window.scrollY, title:document.title};
      historyViewActive = true;
      document.documentElement.setAttribute("data-xh-history", "1");
    }
    setNavActive(true);
    if (!findContentAnchor()) return; // The app shell may still be loading.
    const existed = !!mountedPage;
    const page = mountedPage || ensurePageShell();
    mountColumn();
    if (!existed || !historyListPainted) {
      historyListPainted = true;
      sampleTheme();
      refreshPageList();
      refreshProBadge();
      chrome.runtime.sendMessage({ type: "xh:sync-pull" }).catch(() => {});
    }
    if (document.title !== t("docTitle")) document.title = t("docTitle");
  }

  function resetHistoryViewState() {
    searchQuery = "";
    composingSearch = false;
    cancelRanking(mountedPage, true);
    historyScope = "";
    historyListPainted = false;
    listRenderSig = "";
    chipSig = "";
    clearTimeout(searchDebounce);
    refreshGen++;
    clearTimeout(pauseTimer);
    pauseTimer = null;
    mountedPage?.remove();
    mountedPage = null;
    lastThemeSig = "";
  }

  function leaveHistoryPage() {
    globalThis.xhFinishStartup?.();
    if (!historyViewActive) return;
    historyViewActive = false;
    document.documentElement.removeAttribute("data-xh-history");
    setNavActive(false);
    resetHistoryViewState();
    if (originalView) {
      if (document.title === t("docTitle")) document.title = originalView.title;
      if (isOnHomePath()) window.scrollTo({top:originalView.top,behavior:"instant"});
      originalView = null;
    }
  }

  function plainClick(e) {
    return e.button===0 && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
  }

  function bindSideNavExit() {
    document.addEventListener("click", e=>{
      if (!historyViewActive || !plainClick(e)) return;
      const link = e.target.closest("a[href]");
      if (!link || link.id===NAV_ID || link.target==="_blank" || !findNav()?.contains(link)) return;
      // Other routes belong to X. Home may otherwise be a no-op since we
      // share its pathname. Do not dispatch a second synthetic React click.
      if (link.origin!==location.origin || link.pathname!=="/home" || link.hash) return;
      e.preventDefault();
      e.stopPropagation();
      if (history.state?.xhHistory && history.state?.xhFromHome) history.back();
      else mainNavigate("xh-replace",link.href,history.state);
    },true);
  }

  function openHistoryPage() {
    if (isHistoryRoute()) {
      scrollHistoryTop();
      return;
    }
    // Use a genuine navigation outside Home so a chat or full-width layout
    // is never relabelled as Home without the corresponding X route.
    if (!isOnHomePath()) {
      location.assign(historyPageUrl());
      return;
    }
    mainNavigate("xh-push",historyPageUrl(),{xhHistory:true,xhFromHome:true});
  }

  function syncHistoryViewWithRoute() {
    if (isHistoryRoute()) {
      if (!ensureHistoryHomeShell()) showHistoryPage();
    } else leaveHistoryPage();
  }

  // ——— Navigation watchers ———

  function onUrlMaybeChanged(reason) {
    const href = location.href;
    if (href === lastHref && reason === "poll") return;
    lastHref = href;

    syncHistoryViewWithRoute(reason);
    ensureNavItem();

    if (!isHistoryRoute()) {
      scheduleRecord();
    }
  }

  function startWatchers() {
    document.documentElement.addEventListener("xh-locationchange", () => {
      onUrlMaybeChanged("page-hook");
    });
    chrome.runtime.onMessage.addListener((msg) => {
      if (msg?.type === "xh:navigate") onUrlMaybeChanged(msg.reason || "bg");
    });

    let prev = location.href;
    lastHref = prev;
    pollTimer = setInterval(() => {
      if (location.href !== prev) {
        prev = location.href;
        onUrlMaybeChanged("poll");
      } else if (isHistoryRoute()) {
        if (!document.getElementById(PAGE_ID)) showHistoryPage();
        else mountColumn();
        sampleTheme();
      }
      // Keep icon-rail label box in sync (Chat collapses side nav)
      if (document.getElementById(NAV_ID)) syncNavLabelVisibility();
    }, 500);

    const mo = new MutationObserver((mutations) => {
      if (XHistoryViewStability.mutationsAreInsideOverlay(mutations, PAGE_ID)) {
        return;
      }
      if (location.href !== prev) {
        prev = location.href;
        onUrlMaybeChanged("mutation");
      }
      if (!document.getElementById(NAV_ID)) ensureNavItem();
      if (isHistoryRoute() && isOnHomePath()) {
        if (!mountedPage || document.title !== t("docTitle")) showHistoryPage();
        else mountColumn();
      }
    });
    mo.observe(document.documentElement, { childList: true, subtree: true });

    window.addEventListener(
      "popstate",
      () => onUrlMaybeChanged("popstate"),
      true,
    );

    window.addEventListener(
      "scroll",
      () => {
        const page = document.getElementById(PAGE_ID);
        if (page) page.classList.toggle("xh-scrolled", window.scrollY > 4);
      },
      { passive: true },
    );

    const themeMo = new MutationObserver(() => sampleTheme());
    if (document.body) {
      themeMo.observe(document.body, {
        attributes: true,
        attributeFilter: ["style", "class"],
      });
    }
  }

  // ——— Nav ———

  // List/log — not a clock. X's native History tab uses a clock-like mark.
  const NAV_ICON_SVG = `
    <g>
      <path d="M6.5 6a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0zM9 5h11v2H9V5zm-2.5 7a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0zM9 11h11v2H9v-2zm-2.5 7a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0zM9 17h11v2H9v-2z"></path>
    </g>`;

  function findNav() {
    const navs = document.querySelectorAll('nav');
    for (const nav of navs) {
      const home = nav.querySelector('a[href="/home"], a[data-testid="AppTabBar_Home_Link"]');
      if (!home) continue;
      // XDS can nest the whole menu under one nav child. Clone only one row.
      let group = nav;
      while (group !== home) {
        const row = getNavRow(home, group);
        if (row === home || row.querySelectorAll("a[href]").length < 2) break;
        group = row;
      }
      return group;
    }
    return document.querySelector('header nav[role="navigation"]');
  }

  /** Direct child of nav that wraps a menu control (matches siblings for icon rail). */
  function getNavRow(el, nav) {
    if (!nav.contains(el)) return el;
    let node = el;
    while (node.parentElement && node.parentElement !== nav) {
      node = node.parentElement;
    }
    return node;
  }

  function replaceNavVisuals(root) {
    const link =
      root.id === NAV_ID && root.tagName === "A"
        ? root
        : root.querySelector("a") || root;

    // A clone must not inherit Home's current state.
    link.removeAttribute("data-xh-masked");
    link.classList.remove("active", "font-bold");
    link.querySelectorAll(".font-bold").forEach(el => el.classList.remove("font-bold"));
    // XDS swaps active and inactive SVGs instead of using a single icon.
    for (const svg of link.querySelectorAll("svg")) {
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.innerHTML = NAV_ICON_SVG;
      svg.style.margin = "0";
    }

    // Drop whitespace-only spans (e.g. trailing " ") — they leave margin in icon rail
    root.querySelectorAll("span").forEach((s) => {
      if (!s.querySelector("span, svg") && /^\s*$/.test(s.textContent || "")) {
        s.remove();
      }
    });

    const spans = [...root.querySelectorAll("span, div")].filter((s) => {
      const t = (s.textContent || "").trim();
      return t && t.length < 28 && !s.querySelector("span, div, svg") && !/^\d+$/.test(t);
    });
    const known =
      /^(Home|首页|Explore|探索|Notifications|通知|Messages|消息|Bookmarks|书签|History|历史|紀錄|履歴|기록|Historial|Historique|Verlauf|Histórico|История|السجل|Communities|社群|社区|Premium|Grok|Profile|个人资料|Lists|列表|More|更多|Chat|聊天)$/i;
    const labelSpan =
      spans.find((s) => known.test((s.textContent || "").trim())) ||
      spans[spans.length - 1];
    if (labelSpan) {
      labelSpan.textContent = t("nav");
      labelSpan.setAttribute("data-xh-label", "1");
      // Mark the text wrapper div (parent of label span) for icon-rail sync
      const wrap = labelSpan.parentElement;
      if (wrap && wrap !== link && wrap !== root && !wrap.querySelector("svg")) {
        wrap.setAttribute("data-xh-label-wrap", "1");
        // Never leave permanent inline styles from a previous icon-rail sync
        wrap.removeAttribute("style");
      }
    } else if (link) {
      const node = [...link.childNodes].find(n=>n.nodeType===3 && n.textContent.trim());
      if (node) {
        const label = document.createElement("span");
        label.dataset.xhLabel = "1";
        label.textContent = t("nav");
        node.replaceWith(label);
      }
    }

    if (link && link.tagName === "A") {
      link.setAttribute("aria-label", t("nav"));
      link.removeAttribute("data-testid");
      link.href = `/home#${HISTORY_HASH}`;
      link.removeAttribute("aria-current");
    }
    root.setAttribute("aria-label", t("nav"));
    applyNavLabelText(root);
  }

  function isEffectivelyHidden(el) {
    if (!el) return true;
    const s = getComputedStyle(el);
    if (s.display === "none" || s.visibility === "hidden") return true;
    if (parseFloat(s.opacity) === 0) return true;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return true;
    return false;
  }

  function homeNavLink() {
    return (
      document.querySelector('a[data-testid="AppTabBar_Home_Link"]') ||
      document.querySelector('a[href="/home"]')
    );
  }

  function homeLabelSpans(home) {
    return [...home.querySelectorAll("span, div")].filter((s) => {
      const text = (s.textContent || "").trim();
      return (
        text &&
        text.length < 24 &&
        !s.querySelector("span,div,svg") &&
        !/^\d+$/.test(text) &&
        !s.closest("svg")
      );
    });
  }

  /**
   * Chat uses an icon-only rail. Detect via Home link geometry / labels —
   * not only CSS on a text node (labels may be removed from the DOM).
   */
  function isNavIconOnly() {
    const home = homeNavLink();
    if (!home) return false;

    const svg = home.querySelector("svg");
    if (svg) {
      const lr = home.getBoundingClientRect();
      const sr = svg.getBoundingClientRect();
      // Expanded: link is much wider than the icon. Icon-only: roughly icon-sized.
      if (sr.width > 0 && lr.width > 0 && lr.width <= sr.width + 36) {
        return true;
      }
    }

    const spans = homeLabelSpans(home);
    if (!spans.length) return !home.textContent.trim();

    // All label text effectively not shown
    return spans.every(
      (s) => isEffectivelyHidden(s) || isEffectivelyHidden(s.parentElement),
    );
  }

  function hideLabelChrome(ours) {
    const wrap =
      ours.querySelector("[data-xh-label-wrap]") ||
      ours.querySelector("[data-xh-label]");

    if (wrap) {
      // display:none removes flex item entirely (no gap / margin-right phantom)
      wrap.style.cssText =
        "display:none!important;width:0!important;max-width:0!important;" +
        "min-width:0!important;height:0!important;margin:0!important;" +
        "padding:0!important;overflow:hidden!important;border:0!important;" +
        "flex:0 0 0!important;position:absolute!important;opacity:0!important;" +
        "pointer-events:none!important;font-size:0!important;";
    }

    // Also collapse any other non-svg text blocks under the link (clone leftovers)
    const link = ours.tagName === "A" ? ours : ours.querySelector("a") || ours;
    link.querySelectorAll("span, div").forEach((el) => {
      if (el.closest("svg")) return;
      if (wrap && (el === wrap || wrap.contains(el))) return;
      if (el.querySelector("svg")) return; // icon wrapper
      const text = (el.textContent || "").trim();
      if (!text || text.length > 24) return;
      // Only target short label-like nodes not containing the svg
      if (el.querySelector("svg")) return;
      const hasOnlyText =
        !el.querySelector("svg") &&
        !el.querySelector("img") &&
        (el === link.querySelector("[data-xh-label]") ||
          el.contains(link.querySelector("[data-xh-label]")));
      if (hasOnlyText && el !== wrap) {
        el.style.setProperty("display", "none", "important");
      }
    });

    // Kill flex gap on the row between icon and missing label
    const navEl = findNav();
    if (navEl) {
      const row = getNavRow(ours, navEl);
      if (row) {
        row.querySelectorAll("div").forEach((div) => {
          if (
            div.querySelector("svg") &&
            div.querySelector("[data-xh-label-wrap], [data-xh-label]")
          ) {
            div.style.setProperty("gap", "0", "important");
            div.style.setProperty("column-gap", "0", "important");
          }
        });
      }
    }
  }

  function showLabelChrome(ours) {
    const wrap =
      ours.querySelector("[data-xh-label-wrap]") ||
      ours.querySelector("[data-xh-label]");
    if (wrap) wrap.removeAttribute("style");

    const link = ours.tagName === "A" ? ours : ours.querySelector("a") || ours;
    link.querySelectorAll("[style]").forEach((el) => {
      // Only clear styles we may have forced on label-ish nodes
      if (el.querySelector("svg") && !el.hasAttribute("data-xh-label-wrap")) {
        // might be icon wrapper — only clear gap if we set it
        if (el.style.gap === "0px" || el.style.columnGap === "0px") {
          el.style.removeProperty("gap");
          el.style.removeProperty("column-gap");
        }
        return;
      }
      if (
        el.hasAttribute("data-xh-label-wrap") ||
        el.hasAttribute("data-xh-label") ||
        el.querySelector?.("[data-xh-label]")
      ) {
        el.removeAttribute("style");
      }
    });
  }

  let lastNavIconOnly = null;
  let navModeFlipTimer = 0;

  /**
   * Chat icon rail: hide label completely.
   * Home expanded: clear forced styles so text shows.
   * Rebuild nav item when mode flips so structure matches native items —
   * debounced so SPA layout oscillation does not destroy/recreate the row.
   */
  function syncNavLabelVisibility() {
    // XDS renders both icon variants and controls width via its own responsive
    // classes. Measuring its hidden first SVG can incorrectly hide the label.
    const xds = document.getElementById(NAV_ID);
    if (xds?.matches('[class*="group/sidebar-"]')) {
      applyNavLabelText(xds);
      return;
    }
    const iconOnly = isNavIconOnly();

    // Mode switch (Home ↔ Chat): rebuild from a live sample so DOM matches
    if (lastNavIconOnly !== null && lastNavIconOnly !== iconOnly) {
      const ours = document.getElementById(NAV_ID);
      if (ours) {
        applyNavLabelText(ours);
        if (iconOnly) hideLabelChrome(ours);
        else showLabelChrome(ours);
      }
      clearTimeout(navModeFlipTimer);
      navModeFlipTimer = setTimeout(() => {
        navModeFlipTimer = 0;
        const next = isNavIconOnly();
        if (lastNavIconOnly === next) return;
        const existing = document.getElementById(NAV_ID);
        if (existing) {
          const navEl = findNav();
          const row = navEl ? getNavRow(existing, navEl) : existing;
          (row || existing).remove();
        }
        lastNavIconOnly = next;
        ensureNavItem();
      }, 180);
      return;
    }
    lastNavIconOnly = iconOnly;

    const ours = document.getElementById(NAV_ID);
    if (!ours) return;

    applyNavLabelText(ours);

    const wrap =
      ours.querySelector("[data-xh-label-wrap]") ||
      ours.querySelector("[data-xh-label]");

    // Clean whitespace-only siblings
    if (wrap) {
      const label = ours.querySelector("[data-xh-label]");
      [...wrap.querySelectorAll("span")].forEach((s) => {
        if (s !== label && !s.querySelector("svg") && /^\s*$/.test(s.textContent || "")) s.remove();
      });
    }

    if (iconOnly) {
      hideLabelChrome(ours);
    } else {
      showLabelChrome(ours);
    }
  }

  const NATIVE_HISTORY_HREF = /^\/(i\/)?(bookmarks|history)(\/|$)/i;
  const NATIVE_HISTORY_LABEL =
    /^(History|Bookmarks|历史|书签|紀錄|書籤|履歴|ブックマーク|기록|북마크|Historial|Marcadores|Historique|Signets|Verlauf|Lesezeichen|Histórico|Salvos|История|Закладки|السجل|العلامات المرجعية)$/i;

  /** X's own History (ex-Bookmarks) — different from this extension. */
  function findNativeHistoryRow(nav) {
    if (!nav) return null;
    const selectors = [
      'a[href="/i/bookmarks"]',
      'a[href="/i/history"]',
      'a[href^="/i/bookmarks"]',
      'a[href^="/i/history"]',
      'a[data-testid="AppTabBar_Bookmarks_Link"]',
      'a[data-testid="AppTabBar_History_Link"]',
    ];
    for (const sel of selectors) {
      const el = nav.querySelector(sel);
      if (el && el.id !== NAV_ID) return getNavRow(el, nav);
    }
    for (const a of nav.querySelectorAll("a[href]")) {
      if (a.id === NAV_ID) continue;
      const href = a.getAttribute("href") || "";
      const path = href.startsWith("http")
        ? (() => {
            try {
              return new URL(href, location.origin).pathname;
            } catch {
              return href;
            }
          })()
        : href.split(/[?#]/)[0];
      if (NATIVE_HISTORY_HREF.test(path)) return getNavRow(a, nav);
      const label = (a.getAttribute("aria-label") || a.textContent || "")
        .replace(/\s+/g, " ")
        .trim();
      if (NATIVE_HISTORY_LABEL.test(label)) return getNavRow(a, nav);
    }
    return null;
  }

  function ensureNavItem() {
    let item = document.getElementById(NAV_ID);
    if (item) {
      setNavActive(isHistoryRoute() || historyViewActive);
      syncNavLabelVisibility();
      const navEl = findNav();
      if (navEl) {
        const nativeRow = findNativeHistoryRow(navEl);
        const row = getNavRow(item, navEl);
        if (
          nativeRow &&
          row &&
          nativeRow !== row &&
          nativeRow.parentElement === navEl &&
          row.previousElementSibling !== nativeRow
        ) {
          nativeRow.after(row);
        }
      }
      applyDisplayPrefs();
      return;
    }

    const nav = findNav();
    if (!nav) return;

    const nativeRow = findNativeHistoryRow(nav);
    const sample =
      nav.querySelector('a[href="/home"]') ||
      nav.querySelector('a[data-testid="AppTabBar_Home_Link"]') ||
      nav.querySelector('a[href="/explore"]') ||
      nav.querySelector('a[href="/notifications"]') ||
      [...nav.querySelectorAll("a[href]")].find(
        (a) => a.id !== NAV_ID && (!nativeRow || getNavRow(a, nav) !== nativeRow),
      );
    if (!sample) return;

    // Clone the whole row (nav > div > a), not bare <a> — bare <a> gets extra
    // margin in Chat's icon-only rail because siblings are wrapped.
    const sampleRow = getNavRow(sample, nav);
    const row = sampleRow.cloneNode(true);

    // Find the interactive link inside the cloned row
    item =
      row.tagName === "A"
        ? row
        : row.querySelector("a") || row.querySelector("[role='link']") || row;

    if (item.tagName === "A" || item.getAttribute?.("role") === "link") {
      item.id = NAV_ID;
    } else {
      // Fallback: mark the row
      row.id = NAV_ID + "-row";
      const innerA = row.querySelector("a");
      if (innerA) innerA.id = NAV_ID;
      else row.id = NAV_ID;
      item = document.getElementById(NAV_ID) || row;
    }

    item.classList?.remove?.("xh-nav-active");
    replaceNavVisuals(row);

    const clickTarget = document.getElementById(NAV_ID) || item;
    clickTarget.addEventListener(
      "click",
      (e) => {
        if (!plainClick(e)) return;
        e.preventDefault();
        e.stopPropagation();
        openHistoryPage();
      },
      true,
    );

    if (nativeRow && nativeRow.parentElement === nav) {
      nativeRow.after(row);
    } else {
      const more =
        nav.querySelector('[data-testid="AppTabBar_More_Menu"]') ||
        nav.querySelector('button[aria-label="More menu items"]') ||
        nav.querySelector('button[aria-label="更多菜单项"]') ||
        nav.querySelector('button[aria-label="More"]') ||
        nav.querySelector('button[aria-label="更多"]');

      let insertBefore = more ? getNavRow(more, nav) : null;
      if (insertBefore && insertBefore.parentElement === nav) {
        nav.insertBefore(row, insertBefore);
      } else {
        nav.appendChild(row);
      }
    }

    setNavActive(isHistoryRoute() || historyViewActive);
    syncNavLabelVisibility();
    applyDisplayPrefs();
  }

  // ——— Boot ———

  function accountChanged() {
    const current = XHistoryStorage.current();
    if (current === observedAccount) {
      if (historyViewActive) refreshPageList(false);
      return;
    }
    const firstIdentification = current && !lastIdentifiedAccount;
    observedAccount = current;
    if (current) lastIdentifiedAccount = current;
    composingSearch = false;
    cancelRanking(mountedPage, true);
    identityGeneration++;
    refreshGen++;
    while (pendingRecordTimers.length) clearTimeout(pendingRecordTimers.pop());
    clearTimeout(searchDebounce);
    lastRecordedId = lastDetailSig = "";
    lastActionRecorded = Object.create(null);
    lastViewRecorded = Object.create(null);
    repostMenuArticle = null;
    repostMenuUntil = 0;
    focusRawId = focusCommittedId = focusHardLockId = focusDwellArmedFor = null;
    focusRawSince = focusCommittedSince = focusHardLockUntil = 0;
    focusLastScrollT = focusScrollSpeed = 0;
    searchQuery = sourceFilter = historyScope = "";
    for (const name in advanced) advanced[name] = "";
    if (historyViewActive || isHistoryRoute()) {
      if (!isHistoryRoute()) return leaveHistoryPage();
      if (!mountedPage) return showHistoryPage();
      // Keep the native feed parked across identity checks. Discard all
      // account-specific rows and filters before any asynchronous read.
      const page = mountedPage;
      listRenderSig = chipSig = "";
      page.querySelector("[data-xh-list]").replaceChildren();
      page.querySelector("[data-xh-count]").hidden = true;
      page.querySelector("[data-xh-search-clear]").hidden = true;
      page.querySelector("#xh-fields").hidden = true;
      page.querySelector("[data-xh-toggle]").setAttribute("aria-expanded","false");
      for (const control of page.querySelectorAll("#xh-fields [name]")) control.value = "";
      renderFilterChips(page, {});
      refreshPageList();
    } else if (firstIdentification) {
      // On a switch the old post may still be on screen. Wait for an
      // actual navigation before scheduling another detail capture.
      scheduleRecord();
    }
  }

  function boot() {
    loadUiPrefs().then(() => {
      rememberPageLang();
      applyDisplayPrefs();
      if (mountedPage) {
        applyPageChrome(mountedPage);
        refreshProBadge();
      }
    }).catch(() => {});
    observedAccount = lastIdentifiedAccount = XHistoryStorage.current();
    window.addEventListener("xh-account-change", accountChanged);
    // Migrate old fake route / non-home history hash → /home#xh-history
    if (normalizePath(location.pathname) === "/i/xh-history") {
      mainNavigate("xh-replace", historyPageUrl(), { xhHistory: true });
    } else {
      ensureHistoryHomeShell();
    }

    sampleTheme();
    startWatchers();
    startFocusEngine();
    startInteractionCapture();
    bindSideNavExit();
    ensureNavItem();

    if (isHistoryRoute()) showHistoryPage();
    else scheduleRecord();

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.xhLang || changes.xhPageLang || changes.xhHideNativeHistory || changes.xhHideSidebar) {
        if (changes.xhLang) langPref = changes.xhLang.newValue === "zh" || changes.xhLang.newValue === "en" ? changes.xhLang.newValue : "auto";
        if (changes.xhPageLang) savedPageLang = changes.xhPageLang.newValue || "";
        if (changes.xhHideNativeHistory) hideNativeHistory = !!changes.xhHideNativeHistory.newValue;
        if (changes.xhHideSidebar) hideSidebar = !!changes.xhHideSidebar.newValue;
        applyDisplayPrefs();
        applyNavLabelText();
        if (mountedPage) {
          applyPageChrome(mountedPage);
          refreshProBadge();
          refreshPageList(false);
        }
      }
      if (
        (Object.keys(changes).some(key => key.startsWith("xHistory") || key === "xhAccounts" || key.startsWith("xhJournal"))) &&
        (historyViewActive || isHistoryRoute())
      ) {
        refreshPageList(false);
        refreshProBadge();
      }
    });

    setTimeout(sampleTheme, 800);
    setTimeout(sampleTheme, 2500);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
