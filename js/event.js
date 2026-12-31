/*************************************************
 * 状態
 *************************************************/

let currentIndex = 0;

let currentData = null;
let eventVideoPrefetcher = null;
let eventVideoPrefetchPlan = [];
let eventVideoPrefetchStarted = false;

function initializeEventVideoPrefetch() {
  eventVideoPrefetcher?.dispose();
  eventVideoPrefetcher = EventMedia.createVideoPrefetcher();
  eventVideoPrefetchPlan = [];
  eventVideoPrefetchStarted = false;
  let block = -1;
  currentData.forEach((item, index) => {
    if ("movId" in item) block = index;
    if (block < 0) return;
    if (["S", "E"].includes(item.msgId)) {
      getBackgroundMovieSources(item.msgId, false).forEach(src => {
        eventVideoPrefetchPlan.push({ index, block, src, background: true });
      });
    }
    const type = getVideoType(item.msgId, index);
    if (type) eventVideoPrefetchPlan.push({ index, block, src: getMovieSrc(index, type, false) });
    if (item.msgId === "S") {
      eventVideoPrefetchPlan.push({ index, block, src: getMovieSrc(index, "L", false) });
    }
  });
  [videoA, videoL1, videoL2, videoB].forEach(video => {
    // 再生中の映像が通信待ちなら、追加取得を止めて帯域を譲る。
    video.addEventListener("waiting", () => {
      if (currentVideo === video) eventVideoPrefetcher?.pause();
    });
    video.addEventListener("playing", () => {
      if (eventVideoPrefetchStarted && currentVideo === video) refreshEventVideoPrefetch();
    });
  });
}

function refreshEventVideoPrefetch() {
  if (!eventVideoPrefetcher || isReturningToSelection) return;
  eventVideoPrefetchStarted = true;
  const block = getCurrentMovItemIndex(currentIndex);
  const previousBlock = getCurrentMovItemIndex(block - 1);
  // 現在・直前の段落は、フェード中やLの再ループで参照されるので保持する。
  const protectedUrls = eventVideoPrefetchPlan
    .filter(item => item.block === block || item.block === previousBlock)
    .map(item => item.src);
  const activeSrc = currentVideo?.currentSrc || currentVideo?.src;
  const upcoming = [...new Set(eventVideoPrefetchPlan
    .filter(item => item.index > currentIndex || (item.index === currentIndex && !item.background))
    .map(item => item.src))]
    .filter(src => new URL(eventVideoPrefetcher.resolve(src), location.href).href !== activeSrc)
    .slice(0, 6);
  eventVideoPrefetcher.update(upcoming, protectedUrls);
}

let videoA;
let videoL1;
let videoL2;
let videoB;

let activeLoopVideo = null;
let standbyLoopVideo = null;

let currentVideo = null;

let fade;

let isBusy = false;

let typingTimer = null;

let isTyping = false;

let fullText = "";

let isTitleShowing = false;
let isAfterTitle = false;

let pendingLoop = false;

let moviePattern = "";

let loopWatchActive = false;
let loopPlaybackSequence = 0;
const loopWarmupTokens = new WeakMap();

let waitMovie = false;
let waitItem = null;

let currentSrcL = "";

let openingSceneTransitionActive = false;
let endingChoiceActive = false;
let endingChoiceSuppressClickUntil = 0;
let nextEventAtCompletion = null;
let specialSceneTimers = [];

let isAutoMode = false;
let isNextReady = false;

let aTextTimer = null;
let aPlaybackSequence = 0;
let videoPlaybackRecovery = null;

function clearVideoPlaybackRecovery() {
  if (!videoPlaybackRecovery) return;
  videoPlaybackRecovery.cancel();
  videoPlaybackRecovery = null;
}

function showVideoRetryButton(onRetry) {
  let button = document.getElementById("eventVideoRetry");
  if (!button) {
    button = document.createElement("button");
    button.id = "eventVideoRetry";
    button.type = "button";
    button.textContent = "タップして動画を再生";
    document.getElementById("app").appendChild(button);
  }
  button.onclick = event => {
    event.stopPropagation();
    onRetry();
  };
  button.hidden = false;
}

function hideVideoRetryButton() {
  const button = document.getElementById("eventVideoRetry");
  if (button) button.hidden = true;
}

// 一時的な再生拒否は再試行し、解消しない場合はユーザー操作から再生できるようにする。
function playEventVideo(video, isCurrent, onStarted = () => {}) {
  clearVideoPlaybackRecovery();
  let cancelled = false;
  let completed = false;
  let attempts = 0;
  let latestAttempt = 0;
  let retryTimer = null;
  let promptTimer = null;
  const recovery = {
    cancel() {
      cancelled = true;
      clearTimeout(retryTimer);
      clearTimeout(promptTimer);
      hideVideoRetryButton();
    }
  };
  videoPlaybackRecovery = recovery;
  const valid = () => !cancelled && !completed && isCurrent();
  const showRetry = () => {
    if (valid()) showVideoRetryButton(() => attempt(true));
  };
  const attempt = (manual = false) => {
    if (!valid()) return;
    clearTimeout(retryTimer);
    attempts++;
    const attemptId = ++latestAttempt;
    let result;
    try {
      // タップ時はこの呼び出しをイベントハンドラ内で直接行う。
      video.muted = true;
      video.playsInline = true;
      if (manual && video.error) video.load();
      result = video.play();
    } catch (error) {
      result = Promise.reject(error);
    }
    Promise.resolve(result).then(() => {
      if (!valid()) return;
      completed = true;
      clearTimeout(retryTimer);
      clearTimeout(promptTimer);
      if (videoPlaybackRecovery === recovery) videoPlaybackRecovery = null;
      hideVideoRetryButton();
      onStarted();
    }, () => {
      if (!valid() || attemptId !== latestAttempt) return;
      if (!manual && attempts < 4) retryTimer = setTimeout(() => attempt(), 500);
      else showRetry();
    });
  };
  promptTimer = setTimeout(showRetry, 5000);
  attempt();
}

let autoTimer = null;

let isReturningToSelection = false;

let hasConfiguredWhiteFadePlayed = false;

function normalizeEventLvKbn(value) {
  return String(value || "").toUpperCase().replace(/[^RSC]/g, "").slice(0, 4);
}

function renderCommittedEventLevel(value) {
  const status = document.getElementById("eventLevelStatus");
  if (!status) return;
  const rank = normalizeEventLvKbn(value).length;
  const valueElement = document.getElementById("eventLevelStatusValue");
  const fill = status.querySelector(".eventLevelGaugeFill");
  const progress = rank / 4;

  valueElement.textContent = rank;
  status.setAttribute("aria-label", `ランク${rank}`);
  if (!fill) return;
  fill.dataset.rank = String(rank);
  fill.style.opacity = "1";
  fill.style.transform = `scaleX(${progress})`;
}

function moveToEventSelection(options = {}) {
  const previousEvtId = String(options.befEvtId || "");

  if (typeof window.returnFromEmbeddedEventPlayback !== "function") {
    console.error("選択画面へ戻す処理を初期化できませんでした。");
    return;
  }

  resetEventPlaybackForSelection();
  window.returnFromEmbeddedEventPlayback({
    befEvtId: previousEvtId,
    rankResultFrom: options.rankResultFrom,
    lvKbn: normalizeEventLvKbn(lvKbn)
  });
}

// A動画終了何秒前に次を開始するか
const ACTION_SWITCH_BEFORE = 0.16;
// 最後ではないAのみ動画は、終了前に黒フェードが完了するよう少し早める
const ACTION_ONLY_FADE_BEFORE = 0.55;
// A→Wと初回A→Lの白フェードは、A停止前に白で覆い切れるよう早めに開始する
const FIRST_LOOP_FADE_SWITCH_BEFORE = 0.60;
// iOS向けに再生準備と表示開始を分離する。先にデコードを始め、表示は0.15秒前に揃える。
const LOOP_PREPARE_BEFORE = 0.5;
const LOOP_SWITCH_BEFORE = 0.15;
const LOOP_FADE_TIME = 150;
// S/E背景演出。背景3秒の内訳は、0.5秒後に場所名表示、2秒表示、0.5秒待機。
const OPENING_BACKGROUND_TIME = 3000;
const OPENING_PLACE_SHOW_DELAY = 500;
const OPENING_PLACE_VISIBLE_TIME = 2000;
const OPENING_CROSS_FADE_TIME = 500;
// fade時間
const BLACK_FADE_TIME = 750;
// A動画終了後、Nメッセージを表示するまでの待機時間
const ACTION_TO_N_WAIT_TIME = 1550;
// 初回L動画を黒画面から表示する際のフェード時間
const FIRST_LOOP_BLACK_FADE_TIME = 1500;
// 最後のA動画は終了前から黒フェードを開始する
const FINAL_ACTION_FADE_BEFORE = 2;
const FINAL_VIDEO_FADE_TIME = 1500;
const AFTER_TITLE_NEXT_EVT_TIME = 200;
const AFTER_TITLE_BLACK_FADE_TIME = 200;
// 次段落への時間
const NEXT_EVT_TIME = 500;
// Keep the black screen visible for at least this long when moving from L to the next movie.
const LOOP_TO_NEXT_MOVIE_BLACK_WAIT_TIME = 1000;
// 次メッセージへの時間
const NEXT_TEXT_TIME = 4000;
// メッセージのみの自動送り時間
const NEXT_MSG_TEXT_TIME = 3000;
// Nメッセージ表示後、次へ進むまで追加で待つ時間
const N_NEXT_WAIT_TIME = 800;
// タイトル後の時間
const NEXT_TITLE_TIME = 1200;
// 次のメッセージ遅らせ
const NEXT_MSG_DELAY_TIME = 100;
// A動画開始後、最初のAメッセージを追加で待つ時間
const FIRST_A_MSG_DELAY_TIME = 100;

const FIRST_LOOP_WHITE_WAIT = 1500;

/*************************************************
 * JS読込
 *************************************************/
function loadEvent() {
  return EventMedia.loadMessageData(tgtEvtData);
}

function getPlayableEventData(data) {
  if (!Array.isArray(data)) return null;

  const playableData = [];
  let includeBlock = false;

  data.forEach(item => {
    if (item && Object.prototype.hasOwnProperty.call(item, "movId")) {
      includeBlock = /^evt\d+$/.test(String(item.movId || ""));
    }
    if (includeBlock) playableData.push(item);
  });

  return playableData;
}

/*************************************************
 * 新動画ファイル名の連番取得
 *************************************************/
function getMovieSequenceNo(targetIndex) {

  let activeMovId = "";
  let sequenceNo = 0;
  let previousVideoType = "";

  for (let index = 0; index <= targetIndex; index++) {
    const item = currentData[index];

    if ("movId" in item) {
      if (item.movId !== activeMovId) {
        activeMovId = item.movId;
        sequenceNo = 0;
      }
      previousVideoType = "";
      continue;
    }

    const videoType = getVideoType(item.msgId, index);
    const sequenceType =
      item.msgId === "W" && isIntegratedWhiteActionIndex(index)
        ? "W"
        : videoType;
    if (videoType) {
      if (sequenceType !== previousVideoType) {
        sequenceNo++;
      }
      previousVideoType = sequenceType;
    } else {
      previousVideoType = "";
    }
  }

  // S/Eは同じmovIdの連番1を背景動画（B）として使用するため、
  // 本編のA/L動画は連番2から開始する。
  return sequenceNo + (
    ["S", "E"].includes(currentData?.[targetIndex]?.msgId)
      ? 1
      : 0
  );
}

function isIntegratedWhiteActionIndex(index) {
  if (currentData?.[index]?.msgId !== "W") return false;

  const movIndex = getCurrentMovItemIndex(index);
  if (movIndex < 0) return false;

  // 同じmovブロック内にAがあれば、従来のA→Wにおけるフェード用W。
  // Aがなければ、A動画再生と白フェードを兼ねる統合Wとして扱う。
  return !currentData
    .slice(movIndex + 1, index)
    .some(item => ["A", "S"].includes(item?.msgId));
}

function isActionMessageIndex(index) {
  return ["A", "S"].includes(currentData?.[index]?.msgId) ||
    isIntegratedWhiteActionIndex(index);
}

function getVideoType(msgId, index = -1) {
  if (msgId === "E") return "L";
  if (
    msgId === "A" ||
    msgId === "S" ||
    (msgId === "W" && isIntegratedWhiteActionIndex(index))
  ) {
    return "A";
  }
  return msgId === "L" ? "L" : "";
}

function findNextVideoMessageIndex(startIndex, msgId) {

  for (let index = startIndex + 1; index < currentData.length; index++) {
    const item = currentData[index];
    if ("movId" in item) break;
    if (msgId === "A" && isActionMessageIndex(index)) return index;
    if (msgId === "L" && item.msgId === "E") return index;
    if (item.msgId === msgId) return index;
  }

  return -1;
}

function getMovieSrc(msgIndex, ptn, usePrefetch = true) {

  if (msgIndex < 0) return "";

  const movIndex = getCurrentMovItemIndex(msgIndex);
  const movId = movIndex >= 0 ? currentData[movIndex].movId : "";

  const src = getMoviePath(
    tgtEvtData,
    movId,
    getMovieSequenceNo(msgIndex),
    ptn
  );
  return usePrefetch ? (eventVideoPrefetcher?.resolve(src) || src) : src;
}

function getLoopMovieSrc(movIndex) {
  const targetLIndex = findNextVideoMessageIndex(movIndex, "L");
  if (targetLIndex >= 0) return getMovieSrc(targetLIndex, "L");
  return "";
}

function setLoopVideoSource(video, src) {
  if (!video) return;
  // A開始時に決めたLのURLも、再生直前に取得済みデータへ解決し直す。
  src = eventVideoPrefetcher?.resolve(src) || src;

  if (video.dataset.loopSrc !== src) {
    cancelLoopWarmup(video);
    video.pause();
    delete video.dataset.loopWarmed;
    video.dataset.loopSrc = src;
    video.src = src;
    video.preload = "auto";
    video.load();
  }
}

/*************************************************
 * 初期化
 *************************************************/

/*************************************************
 * L動画の事前準備
 *************************************************/
function prepareLoopVideos(srcL, shouldWarmup = true) {
  const video = activeLoopVideo;

  setLoopVideoSource(video, srcL);
  setLoopVideoSource(standbyLoopVideo, srcL);
  if (shouldWarmup) warmupLoopVideo(video);
}

/*************************************************
 * 待機用L動画の先読み
 *************************************************/
function prepareStandbyLoopVideo(srcL) {
  const video = standbyLoopVideo;

  setLoopVideoSource(video, srcL);
}

/*************************************************
 * 次に使うA動画の先読み
 *************************************************/
function prepareActionVideo(srcA) {

  if (
    !srcA ||
    (currentVideo === videoA && !videoA.ended)
  ) {
    return;
  }
  if (videoA.dataset.actionSrc === srcA) return;

  videoA.pause();
  videoA.dataset.actionSrc = srcA;
  videoA.src = srcA;
  videoA.preload = "auto";
  videoA.load();

}

function findNextMovIndexWithVideo(startIndex, msgId) {

  for (let index = startIndex + 1; index < currentData.length; index++) {

    if (!("movId" in currentData[index])) continue;

    if (findNextVideoMessageIndex(index, msgId) >= 0) {
      return index;
    }

  }

  return -1;
}

function preloadNextActionVideo(startMovIndex) {

  const nextMovIndex =
    findNextMovIndexWithVideo(startMovIndex, "A");

  if (nextMovIndex < 0) return;

  const nextAIndex =
    findNextVideoMessageIndex(nextMovIndex, "A");

  prepareActionVideo(
    getMovieSrc(nextAIndex, "A")
  );

}

function stopLoopVideosForPreload() {

  loopWatchActive = false;
  loopPlaybackSequence++;
  cancelLoopWarmup(videoL1);
  cancelLoopWarmup(videoL2);

  videoL1.pause();
  videoL2.pause();
  videoL1.classList.remove("show");
  videoL2.classList.remove("show");
  videoL1.style.display = "none";
  videoL2.style.display = "none";

  if (currentVideo === videoL1 || currentVideo === videoL2) {
    currentVideo = null;
  }

}

function preloadMovBlockMedia(movIndex, preloadLoop) {

  const nextAIndex = findNextVideoMessageIndex(movIndex, "A");

  if (nextAIndex >= 0) {
    prepareActionVideo(getMovieSrc(nextAIndex, "A"));
  }

  if (!preloadLoop) return;

  const srcL = getLoopMovieSrc(movIndex);
  if (!srcL) return;

  stopLoopVideosForPreload();
  prepareLoopVideos(srcL);

}

/*************************************************
 * 初回段落のL動画先読み
 *************************************************/
function preloadInitialLoopVideo() {
  // デバッグ開始位置を含む、最初に再生する段落を取得
  const movIndex = currentData[currentIndex]?.movId
    ? currentIndex
    : currentData.findIndex(item => "movId" in item);

  if (movIndex < 0) return;

  const pattern = getMoviePattern(movIndex);

  const targetAIndex = findNextVideoMessageIndex(movIndex, "A");

  if (targetAIndex >= 0) {
    prepareActionVideo(getMovieSrc(targetAIndex, "A"));
  }

  if (pattern === "AL" || pattern === "L") {
    const srcL = getLoopMovieSrc(movIndex);
    if (!srcL) return;

    // 初回表示前に実表示用L動画の読み込みを開始
    prepareLoopVideos(
      srcL
    );
  }
}

/*************************************************
 * iOS向けL動画デコーダのウォームアップ
 *************************************************/
function cancelLoopWarmup(video) {
  if (!video) return;
  loopWarmupTokens.set(video, (loopWarmupTokens.get(video) || 0) + 1);
}

function warmupLoopVideo(video) {
  if (!video || video.dataset.loopWarmed === "1") return;
  const token = (loopWarmupTokens.get(video) || 0) + 1;
  loopWarmupTokens.set(video, token);
  const isCurrentWarmup = () => loopWarmupTokens.get(video) === token;
  const warmup = () => {
    if (!isCurrentWarmup() || video.dataset.loopWarmed === "1") return;

    video.dataset.loopWarmed = "1";
    const previousDisplay = video.style.display;
    video.style.display = "block";

    video.play()
      .then(() => {
        const pauseAtFirstFrame = () => {
          // すでに本再生に切り替わった場合は止めない。
          if (isCurrentWarmup() && !video.classList.contains("show")) {
            video.pause();
            video.currentTime = 0;
            video.style.display = previousDisplay;
          }
        };

        if (typeof video.requestVideoFrameCallback === "function") {
          video.requestVideoFrameCallback(pauseAtFirstFrame);
        } else {
          requestAnimationFrame(pauseAtFirstFrame);
        }
      })
      .catch(() => {
        if (isCurrentWarmup()) delete video.dataset.loopWarmed;
      });
  };

  if (video.seeking) {
    video.addEventListener("seeked", warmup, { once: true });
  } else if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
    warmup();
  } else {
    video.addEventListener("loadeddata", warmup, { once: true });
  }
}

function clearSpecialSceneTimers() {
  specialSceneTimers.forEach(timer => clearTimeout(timer));
  specialSceneTimers = [];
}

function scheduleSpecialScene(callback, delay) {
  const timer = setTimeout(() => {
    specialSceneTimers = specialSceneTimers.filter(value => value !== timer);
    callback();
  }, delay);
  specialSceneTimers.push(timer);
  return timer;
}

function getBackgroundMovieSources(msgId, usePrefetch = true) {
  const eventDir = getEvtDir(tgtEvtData);
  const sources = msgId === "E"
    ? [`${eventDir}/41.evt-B.mp4`, `${eventDir}/11.evt-B.mp4`]
    : [`${eventDir}/11.evt-B.mp4`];
  return usePrefetch ? sources.map(src => eventVideoPrefetcher?.resolve(src) || src) : sources;
}

function loadBackgroundVideo(src) {
  return new Promise((resolve, reject) => {
    const backgroundVideo = videoB;
    const messageData = currentData;
    let loadPromptTimer = null;
    const cleanup = () => {
      clearTimeout(loadPromptTimer);
      backgroundVideo.removeEventListener("loadeddata", handleLoaded);
      backgroundVideo.removeEventListener("error", handleError);
    };
    const handleError = () => {
      cleanup();
      reject(new Error(`Failed to load background movie: ${src}`));
    };
    const startPlayback = () => {
      cleanup();
      hideVideoRetryButton();
      backgroundVideo.loop = true;
      backgroundVideo.currentTime = 0;
      backgroundVideo.style.display = "block";
      playEventVideo(backgroundVideo, () =>
        videoB === backgroundVideo && currentData === messageData && !isReturningToSelection,
        resolve
      );
    };
    const handleLoaded = () => startPlayback();

    if (
      videoB.dataset.backgroundSrc === src &&
      videoB.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
    ) {
      startPlayback();
      return;
    }

    videoB.pause();
    videoB.dataset.backgroundSrc = src;
    videoB.src = src;
    videoB.preload = "auto";
    videoB.addEventListener("loadeddata", handleLoaded, { once: true });
    videoB.addEventListener("error", handleError, { once: true });
    videoB.load();
    loadPromptTimer = setTimeout(() => {
      if (videoB === backgroundVideo && currentData === messageData && !isReturningToSelection) {
        showVideoRetryButton(startPlayback);
      }
    }, 8000);
  });
}

async function prepareBackgroundVideo(msgId) {
  let lastError = null;

  for (const src of getBackgroundMovieSources(msgId)) {
    try {
      await loadBackgroundVideo(src);
      return src;
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError || new Error("Background movie was not found.");
}

function hidePlaceTitle() {
  const area = document.getElementById("titleArea");
  area?.classList.remove("show");
}

function showPlaceTitle() {
  const area = document.getElementById("titleArea");
  const text = document.getElementById("titleText");
  if (!area || !text) return;
  text.innerText = tgtEvtData?.plcNm || "";
  text.classList.remove("slide-in");
  void text.offsetWidth;
  text.classList.add("slide-in");
  area.classList.add("show");
}

function getNextEventAtCompletion() {
  const currentCharacter = evtId.substring(0, 2);
  const currentLevelText = evtId.charAt(4);
  const currentLevel = Number(currentLevelText);

  if (!currentCharacter || !/^[1-4]$/.test(currentLevelText)) {
    return null;
  }

  // プ②で押下可能になるイベントが一つでもあるか、全モードを対象に確認する。
  // 同一モードだけを見ると、休息Lv2の後に特訓Lv4が残っていても
  // 「タイトルに戻る」と誤判定されるため、キャラクターとLvで判定する。
  const characterEvents = Array.isArray(window.evtDataByChr?.[currentCharacter])
    ? window.evtDataByChr[currentCharacter]
    : evtData;

  return characterEvents
    .filter(data =>
      data.evtId.substring(0, 2) === currentCharacter &&
      /^[RSC]$/.test(data.evtId.charAt(3)) &&
      /^[1-4]$/.test(data.evtId.charAt(4)) &&
      Number(data.evtId.charAt(4)) > currentLevel
    )
    .sort((a, b) => {
      const levelDiff = Number(a.evtId.charAt(4)) - Number(b.evtId.charAt(4));
      return levelDiff || a.evtId.localeCompare(b.evtId);
    })[0] || null;
}

function hideEndingChoices() {
  const windowElement = document.getElementById("endingChoiceWindow");
  const keepPanelHidden = windowElement?.classList.contains("is-committing") === true;
  endingChoiceActive = false;
  endingChoiceSuppressClickUntil = 0;
  nextEventAtCompletion = null;
  windowElement?.classList.remove("show");
  windowElement?.setAttribute("aria-hidden", "true");
  windowElement?.querySelectorAll(".endingChoiceButton").forEach(button =>
    button.classList.remove("is-pressed")
  );

  if (!windowElement) return;
  if (!keepPanelHidden) {
    windowElement.classList.remove("is-committing");
    return;
  }

  // パネルを透明にした状態のまま親ウィンドウの非表示を完了させる。
  // 同時にis-committingを外すと、親のフェード中にパネルが一瞬再表示される。
  setTimeout(() => {
    if (!windowElement.classList.contains("show")) {
      windowElement.classList.remove("is-committing");
    }
  }, 260);
}

function setEndingChoicesVisible(visible) {
  const windowElement = document.getElementById("endingChoiceWindow");
  if (!windowElement || !endingChoiceActive) return;
  windowElement.classList.toggle("show", visible);
  windowElement.setAttribute("aria-hidden", visible ? "false" : "true");
}

function showEndingChoices() {
  const windowElement = document.getElementById("endingChoiceWindow");
  const message = document.getElementById("endingChoiceMessage");
  const confirmButton = document.getElementById("endingConfirmBtn");
  if (!windowElement || !message || !confirmButton) return;

  nextEventAtCompletion = getNextEventAtCompletion();
  message.textContent = nextEventAtCompletion
    ? "次の日に進みますか？"
    : "タイトルに戻りますか？";
  confirmButton.textContent = nextEventAtCompletion ? "進む" : "戻る";

  endingChoiceActive = true;
  endingChoiceSuppressClickUntil = 0;
  document.getElementById("msgArea").style.opacity = 0;
  windowElement.classList.remove("is-committing");
  windowElement.setAttribute("aria-hidden", "false");
  requestAnimationFrame(() => windowElement.classList.add("show"));
}

function getNextProgressIndex(index) {
  let nextIndex = index + 1;
  while (currentData?.[nextIndex]?.msgId === "M") {
    nextIndex++;
  }
  return nextIndex;
}

let eventPlaybackStarted = false;
let firstLoopPresentationPending = false;
let embeddedPlaybackParams = null;
let committedLvKbnBeforePlayback = "";
let hasRankResultContext = false;

function replaceEventVideo(video, id) {
  const current = video || document.getElementById(id);
  if (!current) return null;
  const replacement = current.cloneNode(false);
  replacement.className = "movie";
  replacement.removeAttribute("src");
  replacement.removeAttribute("style");
  current.pause();
  current.replaceWith(replacement);
  return replacement;
}

function resetEventPlaybackForSelection() {
  clearVideoPlaybackRecovery();
  hideVideoRetryButton();
  eventVideoPrefetcher?.dispose();
  eventVideoPrefetcher = null;
  eventVideoPrefetchPlan = [];
  eventVideoPrefetchStarted = false;
  firstLoopPresentationPending = false;
  clearTimeout(typingTimer);
  clearTimeout(autoTimer);
  clearTimeout(aTextTimer);

  loopPlaybackSequence++;
  aPlaybackSequence++;
  cancelLoopWarmup(videoL1);
  cancelLoopWarmup(videoL2);
  loopWatchActive = false;
  isNextReady = false;
  isBusy = false;
  isTyping = false;
  isTitleShowing = false;
  isAfterTitle = false;
  pendingLoop = false;
  waitMovie = false;
  waitItem = null;
  currentIndex = 0;
  currentVideo = null;
  currentSrcL = "";
  openingSceneTransitionActive = false;
  clearSpecialSceneTimers();
  hideEndingChoices();
  hidePlaceTitle();
  moviePattern = "";
  fullText = "";
  hasConfiguredWhiteFadePlayed = false;
  typingTimer = null;
  autoTimer = null;
  aTextTimer = null;

  // video要素に登録された前イベントの ended / playing 等をまとめて破棄する。
  // body側の操作リスナーは一度だけ登録したものをそのまま再利用する。
  videoA = replaceEventVideo(videoA, "videoA");
  videoL1 = replaceEventVideo(videoL1, "videoL1");
  videoL2 = replaceEventVideo(videoL2, "videoL2");
  videoB = replaceEventVideo(videoB, "videoB");
  videoB?.classList.add("background-movie");
  activeLoopVideo = videoL1;
  standbyLoopVideo = videoL2;

  const msgArea = document.getElementById("msgArea");
  const titleArea = document.getElementById("titleArea");
  const controlArea = document.getElementById("controlArea");
  if (msgArea) {
    msgArea.style.opacity = 0;
    msgArea.style.transform = "";
    msgArea.classList.remove("msg-hidden", "msgArea-hs", "msgArea-ps");
  }
  document.getElementById("chrName")?.classList.remove("chrName-hs", "chrName-ps");
  if (titleArea) titleArea.classList.remove("show");
  if (controlArea) controlArea.classList.remove("show");
}

function restartEmbeddedEventPlayback() {
  resetEventPlaybackForSelection();
  isReturningToSelection = false;
  document.body.classList.add("event-playback");
  document.body.classList.remove("event-start-leaving");
  fade = document.getElementById("fade");
  init();
}

function startEventPlayback() {
  if (eventPlaybackStarted) return;
  eventPlaybackStarted = true;

  document.body.classList.add("event-playback");
  document.body.classList.remove("event-start-leaving");

  videoA = document.getElementById("videoA");
  videoL1 = document.getElementById("videoL1");
  videoL2 = document.getElementById("videoL2");
  videoB = document.getElementById("videoB");

  activeLoopVideo = videoL1;
  standbyLoopVideo = videoL2;
  
  fade = document.getElementById("fade");

  init();
  if (!embeddedPlaybackParams) renderCommittedEventLevel(lvKbn);

  // --------------------
  // click
  // --------------------
  document.body.addEventListener(
    "click",
    event => {

      if (endingChoiceActive) return;

      // 押下待ち以外は無効
      if (!isNextReady || isBusy || currentVideo === videoA || !isWaitMessage()) {
        return;
      }

      isNextReady = false;

      const currentItem = currentData[currentIndex];
      if (
        currentItem?.msgId === "E" &&
        currentVideo !== videoA
      ) {
        fadeOutCurrentMessage();
        if (chrId === "FF") {
          startFinalVideoBlackFade(currentVideo);
          return;
        }
        showEndingChoices();
        return;
      }

      nextStep();

    }
  );

  document.getElementById("endingCancelBtn")?.addEventListener("click", event => {
    event.stopPropagation();
    if (!endingChoiceActive) return;
    if (Date.now() < endingChoiceSuppressClickUntil) return;
    event.currentTarget.classList.add("is-pressed");
    endingChoiceActive = false;
    setTimeout(() => {
      hideEndingChoices();
      isNextReady = true;
    }, 180);
  });

  document.getElementById("endingConfirmBtn")?.addEventListener("click", event => {
    event.stopPropagation();
    if (!endingChoiceActive) return;
    if (Date.now() < endingChoiceSuppressClickUntil) return;
    event.currentTarget.classList.add("is-pressed");
    endingChoiceActive = false;
    document.getElementById("endingChoiceWindow")?.classList.add("is-committing");
    const shouldContinue = Boolean(nextEventAtCompletion);
    setTimeout(() => {
      if (shouldContinue) {
        hideEndingChoices();
        startFinalVideoBlackFade(currentVideo);
        return;
      }
      moveTitle({ preserveEndingDialog: true });
    }, 180);
  });

  const titleBtn =
    document.getElementById("titleBtn");
  const skipBtn =
    document.getElementById("skipBtn");

  titleBtn.addEventListener(
    "click",
    e => {

      e.stopPropagation();
      moveTitle();

    }
  );

  skipBtn.addEventListener(
    "click",
    e => {

      e.stopPropagation();
      moveSkip();

    }
  );

  // --------------------
  // メッセージ表示切替
  // --------------------

  let touchStartY = 0;
  let touchStartX = 0;

  const controlArea =
    document.getElementById(
      "controlArea"
    );

  let menuVisible = false;

  document.body.addEventListener(
    "touchstart",
    e => {

      touchStartY =
        e.touches[0].clientY;

      touchStartX =
        e.touches[0].clientX;

    },
    {
      passive: true
    }
  );

  document.body.addEventListener(
    "touchend",
    e => {

      const dy =
        e.changedTouches[0].clientY
        - touchStartY;

      const dx =
        e.changedTouches[0].clientX
        - touchStartX;

      const msgArea =
        document.getElementById(
          "msgArea"
        );

      // --------------------
      // 上 → 下
      // --------------------

      if (dy > 80) {

        if (endingChoiceActive) {
          endingChoiceSuppressClickUntil = Date.now() + 500;
          setEndingChoicesVisible(false);
          return;
        }

        msgArea.classList.add(
          "msg-hidden"
        );

      }

      // --------------------
      // 下 → 上
      // --------------------

      else if (dy < -80) {

        if (endingChoiceActive) {
          endingChoiceSuppressClickUntil = Date.now() + 500;
          setEndingChoicesVisible(true);
          return;
        }

        msgArea.classList.remove(
          "msg-hidden"
        );

      }

      // --------------------
      // 右 → 左
      // --------------------

      else if (
        dx < -80 &&
        Math.abs(dx) > Math.abs(dy)
      ) {

        menuVisible = true;

        controlArea.classList.add("show");

      }

      // --------------------
      // 左 → 右
      // --------------------

      else if (
        dx > 80 &&
        Math.abs(dx) > Math.abs(dy)
      ) {

        menuVisible = false;

        controlArea.classList.remove("show");

      }

    },
    {
      passive: true
    }
  );

}

window.startEmbeddedEventPlayback = function (
  selectedEvtId,
  selectedAutoFlg = "0",
  selectedLvKbn = "",
  committedLvKbn = "",
  selectedEventData = null
) {
  // URLは画面遷移のたびに更新しないため、URL上のchrIdではなく
  // 実際に選択されたイベントのキャラクターへ一覧を切り替える。
  setActiveEventData(selectedEvtId.substring(0, 2));
  const selectedEvent = selectedEventData?.evtId === selectedEvtId
    ? selectedEventData
    : evtData.find(evt => evt.evtId === selectedEvtId);
  if (!selectedEvent) return false;

  embeddedPlaybackParams = {
    chrId: selectedEvtId.substring(0, 2),
    evtId: selectedEvtId,
    autoFlg: selectedAutoFlg,
    lvKbn: normalizeEventLvKbn(selectedLvKbn),
    committedLvKbn: normalizeEventLvKbn(committedLvKbn),
    eventData: selectedEvent
  };
  hasRankResultContext = true;
  if (eventPlaybackStarted) restartEmbeddedEventPlayback();
  else startEventPlayback();
  return true;
};

window.addEventListener("load", () => {
  const params = new URLSearchParams(location.search);
  if ((params.get("debugMovId") || "").trim()) {
    document.body.classList.add("event-rank-hidden");
    document.body.classList.remove("event-rank-initializing");
    startEventPlayback();
  }
});

/*************************************************
 * 開始
 *************************************************/

async function init() {

  setParam();

  if (!embeddedPlaybackParams) {
    const playbackParams = new URLSearchParams(location.search);
    if (playbackParams.has("rankUpFrom")) {
      committedLvKbnBeforePlayback = normalizeEventLvKbn(playbackParams.get("rankUpFrom"));
      hasRankResultContext = true;
    }
  }

  // ③から④へ進む際はURLを書き換えず、選択中の値を直接本編へ引き継ぐ。
  if (embeddedPlaybackParams) {
    chrId = embeddedPlaybackParams.chrId;
    evtId = embeddedPlaybackParams.evtId;
    autoFlg = embeddedPlaybackParams.autoFlg;
    lvKbn = embeddedPlaybackParams.lvKbn;
    committedLvKbnBeforePlayback = embeddedPlaybackParams.committedLvKbn;
    debugMovId = null;
    modeKbn = evtId.substring(3, 4);
    // setParam()がURL上の古いキャラクターへ戻している場合があるため、
    // 埋め込み再生で確定したキャラクターの一覧へ必ず戻す。
    setActiveEventData(chrId);
    tgtEvtData = embeddedPlaybackParams.eventData || evtData.find(data => data.evtId === evtId);
  }

  currentData = EventMedia.expandDividedActionMessages(
    getPlayableEventData(await loadEvent())
  );

  if (!currentData || currentData.length === 0) {
    alert("データなし");
    return;
  }

  const chrName =
    document.getElementById("chrName");

  const msgArea =
    document.getElementById("msgArea");

  // 崩壊スターレイル
  if (chrId === "FF") {

    chrName.classList.add(
      "chrName-hs"
    );

    msgArea.classList.add(
      "msgArea-hs"
    );

  }

  // プロジェクトセカイ
  else {

    chrName.classList.add(
      "chrName-ps"
    );

    msgArea.classList.add(
      "msgArea-ps"
    );

  }

  // AUTO初期状態
  isAutoMode = autoFlg === "1";

  // 動画事前読込
  // 全段落分の非表示videoを生成する事前読込は、iOS Safariでは
  // デコーダ競合を起こしやすいため行わない。L動画はA再生開始時に
  // 実表示用video要素へ限定して準備する。

  // デバッグ開始位置
  if (debugMovId) {

    const movIndex =
      findMovIndex(debugMovId);

    if (movIndex >= 0) {

      currentIndex = movIndex;

      // デバッグで途中から開始する場合、指定されたLをすでに通過していれば
      // 白フェードを再実行しない。
      const configuredFadeIndex = getConfiguredWhiteFadeLIndex();
      hasConfiguredWhiteFadePlayed =
        configuredFadeIndex >= 0 && configuredFadeIndex < movIndex;

    }

  }

  initializeEventVideoPrefetch();
  preloadInitialLoopVideo();
  // 実表示用videoへ先頭A/Lのsrcを設定できたため、③まで使用した
  // 先読込用videoを解放してデコーダー・メモリ競合を避ける。
  window.releaseEmbeddedEventPreloads?.(evtId);

  // デバッグ開始
  if (debugMovId) {

    showCurrent();

  }

  // 通常開始
  else {

    // S開始イベントでは本編の背景動画上に場所名を表示する。
    showCurrent();

  }

}

/*************************************************
 * 次へ
 *************************************************/

function nextStep() {

  clearTimeout(autoTimer);
  autoTimer = null;

  clearATextTimer();

  // 非表示状態なら
  if (
    msgArea.classList.contains(
      "msg-hidden"
    )
  ) {

    msgArea.style.opacity = 0;
    
    setTimeout(() => {

      msgArea.classList.remove("msg-hidden");

      setTimeout(() => {

        msgArea.style.opacity = 1;

      }, 400);

    }, 400);

    // style初期化
    requestAnimationFrame(() => {

      msgArea.style.transform = "";

    });

  }

  // タイトル表示中
  if (isTitleShowing) {

    isTitleShowing = false;

    const area =
      document.getElementById("titleArea");

    area.classList.remove("show");

    showCurrent();

    return;

  }

  // 動画切替中
  if (isBusy) return;

  isNextReady = false;

  // 文字送り中なら全文表示だけ
  if (isTyping) {

    finishTyping();

    return;
  }

  // 現在行
  const currentItem =
    currentData[currentIndex];

  const nextItem = currentData[currentIndex + 1];
  const isConfiguredFirstLoopFade =
    nextItem?.msgId === "L" &&
    shouldUseFirstLoopWhiteFade(currentIndex + 1);

  // N→Aと通常のN→Lでは、次の動画とメッセージを実際に表示できるまで
  // 現在のキャラ名・Nメッセージを残す。初回Lの既存演出は変更しない。
  const keepMessageUntilNextVideo =
    currentItem?.msgId === "N" &&
    (
      nextItem?.msgId === "A" ||
      (nextItem?.msgId === "L" && !isConfiguredFirstLoopFade)
    );

  const isFinalLoopClick =
    currentItem?.msgId === "L" &&
    currentVideo !== videoA &&
    getNextProgressIndex(currentIndex) >= currentData.length;

  if (
    (!isAutoMode || !currentItem.movId) &&
    !keepMessageUntilNextVideo
  ) {

    fadeOutCurrentMessage();
  
  }


  // --------------------
  // A動画終了待機中
  // --------------------

  if (
    ["L", "B", "W", "N"].includes(currentItem.msgId) &&
    currentVideo === videoA
  ) {

    return;

  }

  // --------------------
  // Aのみ最後待機
  // --------------------

  if (
    moviePattern === "A" &&
    currentVideo === videoA
  ) {

    // 次行確認
    const nextItem =
      currentData[currentIndex + 1];

    // 次がmovIdなら
    // 現在が最後A
    if (
      nextItem &&
      "movId" in nextItem
    ) {

      // メッセージ消す
      document
        .getElementById("chrName")
        .innerText = "";

      document
        .getElementById("msgBody")
        .innerHTML = "";

      document
        .getElementById("nextIcon")
        .classList.remove("show");

      return;

    }

  }

  currentIndex = currentItem?.msgId === "L"
    ? getNextProgressIndex(currentIndex)
    : currentIndex + 1;

  const item =
    currentData[currentIndex];

  // Lテキスト
  if (
    item &&
    item.msgId === "L" &&
    pendingLoop
  ) {

    const movItemIndex =
      getCurrentMovItemIndex(currentIndex);

    const movId =
      movItemIndex >= 0
        ? currentData[movItemIndex].movId
        : "";

    const isFirstMovIdBlock =
      isFirstBlockAfterMovIdChange(movItemIndex);

    if (
      isFirstMovIdBlock ||
      shouldUseFirstLoopWhiteFade(currentIndex)
    ) {

      const useWhiteFade =
        startInitialLoopVideo(currentSrcL, currentIndex);

      pendingLoop = false;

      const isNormalNToLoop =
        currentData[currentIndex - 1]?.msgId === "N";

      if (!useWhiteFade && isNormalNToLoop) {

        const loopVideo = activeLoopVideo;

        runAfterLoopPlaybackConfirmed(loopVideo, () => {

          if (moviePattern === "L" && isFirstMovIdBlock) {
            hideFirstLoopBlackFade();
          } else {
            setFade(false);
          }

          setTimeout(() => {

            if (loopVideo !== activeLoopVideo) return;

            currentVideo = loopVideo;
            showCurrent();

          }, FIRST_A_MSG_DELAY_TIME);

        });

        return;
      }

      setTimeout(() => {

        if (!useWhiteFade && moviePattern === "L" && isFirstMovIdBlock) {
          hideFirstLoopBlackFade();
        } else if (!useWhiteFade) {
          setFade(false);
        }

        currentVideo = activeLoopVideo;

        showCurrent();

      }, useWhiteFade
        ? FIRST_LOOP_WHITE_WAIT + BLACK_FADE_TIME
        : BLACK_FADE_TIME);

    } else {

      startLoopDoubleBuffer(currentSrcL);

      pendingLoop = false;

      const isNormalNToLoop =
        currentData[currentIndex - 1]?.msgId === "N";

      if (isNormalNToLoop) {

        const loopVideo = activeLoopVideo;

        runAfterLoopPlaybackConfirmed(loopVideo, () => {

          setFade(false);

          setTimeout(() => {

            if (loopVideo !== activeLoopVideo) return;

            currentVideo = loopVideo;
            showCurrent();

          }, FIRST_A_MSG_DELAY_TIME);

        });

        return;
      }

      setTimeout(() => {

        setFade(false);

        currentVideo = activeLoopVideo;

        showCurrent();

      }, BLACK_FADE_TIME);

    }

    return;

  } else if (
    item &&
    (item.msgId === "W" || item.msgId === "B"|| item.msgId === "N") &&
    pendingLoop
  ) {

    setTimeout(() => {

      setFade(true, item.msgId);

      currentVideo = activeLoopVideo;

      showCurrent();

    }, BLACK_FADE_TIME);

    return;

  }

  if (currentIndex >= currentData.length) {

    if (isFinalLoopClick) {
      startFinalVideoBlackFade(currentVideo);
      return;
    }

    // 画面遷移
    moveSelect();

    return;

  }

  showCurrent();

}

/*************************************************
 * movId位置取得
 * evt2     : evt2の1つ目
 * evt2-2   : evt2の2つ目
 *************************************************/
function findMovIndex(debugMovValue) {

  const value = String(debugMovValue || "");
  const occurrenceMatch = value.match(/^(.*)-([1-9]\d*)$/);
  const movId = occurrenceMatch
    ? occurrenceMatch[1]
    : value;
  const targetOccurrence = occurrenceMatch
    ? Number(occurrenceMatch[2])
    : 1;

  let occurrence = 0;

  return currentData.findIndex(item => {

    if (item.movId !== movId) {
      return false;
    }

    occurrence++;
    return occurrence === targetOccurrence;

  });

}

/*************************************************
 * next icon表示
 *************************************************/
function refreshNextIcon() {

  const nextIcon =
    document.getElementById("nextIcon");

  nextIcon.classList.remove(
    "show",
    "auto"
  );

  isNextReady = false;

  if (moviePattern === "A" &&
      currentVideo === videoA) {

    nextIcon.innerText = "";

    return;
  }


  // 自動進行メッセージ
  if (!isWaitMessage()) {

    nextIcon.innerText = "";

    return;

  }

  if (chrId === "FF") {

    // HR版
    nextIcon.innerHTML = "";

  } else {

    // PS版
    nextIcon.innerHTML = "♪";

  }

  if (!isTyping) {

    isNextReady = true;

    nextIcon.classList.add("show");

  }

}

/*************************************************
 * クリック待ち判定
 *************************************************/
function isWaitMessage() {

  // 現在行
  const currentItem =
    currentData[currentIndex];

  // 次行
  const nextItem =
    currentData[getNextProgressIndex(currentIndex)];

  // L動画ループ上の最後のL/S/Eメッセージをクリック待ちにする。
  const isLoopTapMessage =
    currentItem?.msgId === "L" ||
    currentItem?.msgId === "E" ||
    currentItem?.msgId === "S";

  if (!isLoopTapMessage || currentVideo === videoA) {
    return false;
  }

  return !nextItem || "movId" in nextItem;

}

function clearATextTimer() {
  clearTimeout(aTextTimer);
  aTextTimer = null;
}

function isLongAVideo() {
  return videoA && videoA.duration >= 6;
}

function getAStageInfo() {
  const currentItem = currentData[currentIndex];
  if (!currentItem || !isActionMessageIndex(currentIndex)) return null;
  if (currentVideo !== videoA) return null;

  const prevItem = currentData[currentIndex - 1];
  const nextItem = currentData[currentIndex + 1];

  return {
    isFirstA: !(prevItem && isActionMessageIndex(currentIndex - 1)),
    hasNextA: !!(nextItem && isActionMessageIndex(currentIndex + 1)),
    isLongA: isLongAVideo()
  };
}

function fadeOutCurrentMessage() {
  document.getElementById("msgArea").style.opacity = 0;
  document.getElementById("chrName").classList.add("msg-fade");
  document.getElementById("msgBody").classList.add("msg-fade");
  document.getElementById("nextIcon").classList.remove("show");
  document.getElementById("nextIcon").classList.add("msg-fade");
}

function scheduleCurrentMessageAction(callback, delay) {
  const messageData = currentData;
  const messageIndex = currentIndex;
  return setTimeout(() => {
    if (currentData !== messageData || currentIndex !== messageIndex || isReturningToSelection) return;
    callback();
  }, delay);
}

/*************************************************
 * AUTO進行
 *************************************************/
function startAutoNext() {

  clearTimeout(autoTimer);
  clearATextTimer();

  const currentItem =
    currentData[currentIndex];

  // EはL動画上のメッセージをタップしてから終了選択肢へ切り替える。
  if (
    currentItem?.msgId === "E" &&
    currentVideo !== videoA
  ) {
    autoTimer = scheduleCurrentMessageAction(() => {
      refreshNextIcon();
    }, NEXT_TEXT_TIME);
    return;
  }

  // 統合WはA動画の終了時に白フェードするまで同じメッセージを維持する。
  if (
    isIntegratedWhiteActionIndex(currentIndex) &&
    currentVideo === videoA
  ) {
    return;
  }

  // --------------------
  // Aメッセージだけ別制御
  // --------------------
  if (
    currentItem &&
    isActionMessageIndex(currentIndex) &&
    currentVideo === videoA
  ) {

    const aInfo = getAStageInfo();
    if (!aInfo) return;

    const aTotal =
      countContinuousA(
        currentIndex - getContinuousAIndex(currentIndex) + 1
      );

    const aIndex =
      getContinuousAIndex(currentIndex);

    const aTextTime =
      getATextTime(aTotal);

    // 次のAがあるなら進める
    if (aIndex < aTotal) {

      const messageData = currentData;
      const messageIndex = currentIndex;
      const playbackSequence = aPlaybackSequence;
      aTextTimer = setTimeout(() => {

        const nowItem =
          currentData[currentIndex];

        if (
          currentData !== messageData ||
          currentIndex !== messageIndex ||
          playbackSequence !== aPlaybackSequence ||
          !nowItem ||
          !isActionMessageIndex(currentIndex) ||
          currentVideo !== videoA
        ) {
          return;
        }

        currentIndex++;
        showCurrent();

      }, aTextTime);

      return;

    }

    // 最後のAメッセージはA動画が切り替わるまで表示し続ける。
    return;
  }

  // --------------------
  // 停止メッセージなら
  // AUTO時のみ進行
  // --------------------
  if (isWaitMessage()) {

    if (isAutoMode) {

      const currentItem =
        currentData[currentIndex];

      const waitTime = getMessageWaitTime(currentItem);

      autoTimer = scheduleCurrentMessageAction(() => {
        nextStep();
      }, waitTime);

      return;
    }

    autoTimer = scheduleCurrentMessageAction(() => {
      refreshNextIcon();
    }, NEXT_TEXT_TIME);

    return;
  }

  let waitTime =
    isAfterTitle
      ? NEXT_TITLE_TIME
      : getMessageWaitTime(currentItem);

  autoTimer = scheduleCurrentMessageAction(() => {
    nextStep();
  }, waitTime);

}

/*************************************************
 * 待ち時間
 *************************************************/
function getMessageWaitTime(item) {

  if (item && item.msgId === "N") {
    return NEXT_MSG_TEXT_TIME + N_NEXT_WAIT_TIME;
  }

  if (
    item &&
    ["B", "W"].includes(item.msgId)
  ) {
    return NEXT_MSG_TEXT_TIME;
  }

  return NEXT_TEXT_TIME;

}

/*************************************************
 * A動画カウント
 *************************************************/
function countContinuousA(index) {

  let count = 0;

  for (let i = index; i < currentData.length; i++) {

    const item = currentData[i];

    if (!item || !isActionMessageIndex(i)) {
      break;
    }

    count++;

  }

  return count;
}

function getATextTime(aTotal) {

  if (aTotal === 2) {
    return 5000;
  }

  if (aTotal >= 3) {
    return 4600;
  }

  return NEXT_TEXT_TIME;
}

function getContinuousAIndex(index) {

  let count = 0;

  for (let i = index; i >= 0; i--) {

    const item = currentData[i];

    if (!item || !isActionMessageIndex(i)) {
      break;
    }

    count++;

  }

  return count;
}

/*************************************************
 * select遷移
 *************************************************/
function showCompletedRankThenReturn() {
  if (!hasRankResultContext) {
    moveToEventSelection({ befEvtId: evtId });
    return;
  }
  // 黒画面の間に①へ移動し、新しい画面上でランク確定演出を行う。
  moveToEventSelection({
    befEvtId: evtId,
    rankResultFrom: committedLvKbnBeforePlayback
  });
}

function moveSelect(
  transitionTime = BLACK_FADE_TIME
) {

  if (isReturningToSelection) return;
  isReturningToSelection = true;
  isNextReady = false;
  clearTimeout(autoTimer);
  clearATextTimer();
  document.getElementById("controlArea").classList.remove("show");
  document.getElementById("msgArea").style.opacity = 0;
  setFade(true, "B");

  setTimeout(() => {
    if (currentVideo) currentVideo.pause();
    showCompletedRankThenReturn();
  }, Math.max(transitionTime, BLACK_FADE_TIME));

}

/*************************************************
 * タイトルへ戻る
 *************************************************/
function moveTitle(options = {}) {

  if (isReturningToSelection) return;
  const preserveEndingDialog = options.preserveEndingDialog === true;
  isReturningToSelection = true;
  isNextReady = false;
  clearTimeout(autoTimer);
  clearATextTimer();
  if (!preserveEndingDialog) hideEndingChoices();
  setFade(true);
  document.getElementById("msgArea").style.opacity = 0;

  setTimeout(() => {
    if (currentVideo) currentVideo.pause();
    if (preserveEndingDialog) hideEndingChoices();
    resetEventPlaybackForSelection();

    if (typeof window.returnToCharacterSelection !== "function") {
      console.error("タイトル画面へ戻す処理を初期化できませんでした。");
      isReturningToSelection = false;
      return;
    }

    window.returnToCharacterSelection();
  }, BLACK_FADE_TIME);

}

/*************************************************
 * 現在のイベントをスキップして選択画面へ戻る
 *************************************************/
function moveSkip() {

  hideEndingChoices();
  setFade(true);
  document.getElementById("msgArea").style.opacity = 0;

  setTimeout(() => {
    moveToEventSelection({ befEvtId: evtId });
  }, BLACK_FADE_TIME);

}

/*************************************************
 * fade制御
 *************************************************/
function setFade(show, color = null) {

  // --------------------
  // 色変更
  // --------------------

  if (color !== null) {

    fade.classList.toggle(
      "fade-white",
      color === "W"
    );

  }

  // --------------------
  // 表示
  // --------------------

  if (show) {

    fade.classList.add("show");

    return;

  }

  // --------------------
  // 非表示
  // --------------------

  if (fade.classList.contains("show")) {

    fade.classList.remove("show");

    // fade-out後に黒へ戻す
    setTimeout(() => {

        fade.classList.remove("fade-white");

    }, BLACK_FADE_TIME);
  
  }

}

/*************************************************
 * fadeEvtで指定されたevt内の最初のL動画か判定
 *************************************************/
function getConfiguredWhiteFadeLIndex() {

  if (!Array.isArray(currentData)) return -1;

  const fadeEvt = String(tgtEvtData?.fadeEvt || "").trim().toUpperCase();
  const targetEvtNumber =
    fadeEvt === "B"
      ? 2
      : fadeEvt === "A"
        ? 3
        : Number(fadeEvt);

  if (!Number.isInteger(targetEvtNumber) || targetEvtNumber < 1) return -1;

  const targetMovId = `evt${targetEvtNumber}`;
  let currentMovId = "";

  for (let index = 0; index < currentData.length; index++) {
    const item = currentData[index];

    if (item?.movId) {
      currentMovId = String(item.movId).trim().toLowerCase();
      continue;
    }

    if (currentMovId === targetMovId && item?.msgId === "L") {
      return index;
    }
  }

  return -1;

}

function shouldUseFirstLoopWhiteFade(messageIndex) {

  // ス②はA動画の有無にかかわらず、イベント内で最初に表示する
  // L動画を必ず白フェードで開始する。
  const firstLoopMessageIndex = Array.isArray(currentData)
    ? currentData.findIndex((item, index) =>
        item?.msgId && getVideoType(item.msgId, index) === "L"
      )
    : -1;
  const isFirstStarrailLoop =
    chrId === "FF" &&
    messageIndex >= 0 &&
    messageIndex === firstLoopMessageIndex;

  return (
    !hasConfiguredWhiteFadePlayed &&
    (
      isFirstStarrailLoop ||
      messageIndex === getConfiguredWhiteFadeLIndex()
    )
  );

}

function startInitialLoopVideo(srcL, messageIndex) {

  const useWhiteFade =
    shouldUseFirstLoopWhiteFade(messageIndex);

  if (useWhiteFade) {
    hasConfiguredWhiteFadePlayed = true;
    startFirstLoopDoubleBuffer(srcL);
  } else {
    startLoopDoubleBuffer(srcL);
  }

  return useWhiteFade;

}

/*************************************************
 * movPtn取得
 *************************************************/
function getMoviePattern(startIndex) {

  let hasA = false;
  let hasL = false;
  let hasN = false;

  // 次行から確認
  for (
    let i = startIndex + 1;
    i < currentData.length;
    i++
  ) {

    const item =
      currentData[i];

    // 次movIdで終了
    if ("movId" in item) {
      break;
    }

    // msg以外無視
    if (!item.msgId) {
      continue;
    }

    // --------------------
    // A
    // --------------------

    if (isActionMessageIndex(i)) {

      hasA = true;

    }

    // --------------------
    // L
    // --------------------

    else if (["L", "E"].includes(item.msgId)) {

      hasL = true;

    }

    // --------------------
    // N
    // --------------------

    else if (item.msgId === "N") {

      hasN = true;

    }

  }

  // --------------------
  // 判定
  // --------------------

  if (hasA && hasL) {
    return "AL";
  }

  if (hasA) {
    return "A";
  }

  if (hasL) {
    return "L";
  }

  return "N";

}

function findNextAIndex(startIndex) {

  for (let i = startIndex + 1; i < currentData.length; i++) {

    const item = currentData[i];

    if ("movId" in item) break;

    if (isActionMessageIndex(i)) {
      return i;
    }

  }

  return -1;
}

function getCurrentMovItemIndex(index) {

  for (let i = index; i >= 0; i--) {

    if ("movId" in currentData[i]) {
      return i;
    }

  }

  return -1;
}

// movIdが別の値へ切り替わった直後の最初のブロックかを判定する。
// 同じmovIdが連続する後続ブロックは初回として扱わない。
function isFirstBlockAfterMovIdChange(movItemIndex) {

  if (
    movItemIndex < 0 ||
    !currentData[movItemIndex] ||
    !("movId" in currentData[movItemIndex])
  ) {
    return false;
  }

  const movId = currentData[movItemIndex].movId;

  for (let i = movItemIndex - 1; i >= 0; i--) {

    if ("movId" in currentData[i]) {
      return currentData[i].movId !== movId;
    }

  }

  return true;
}

function runAfterVideoFrame(video, callback, isValid = () => true) {
  let completed = false;
  const messageData = currentData;
  const finish = () => {
    if (completed || currentData !== messageData || isReturningToSelection || !isValid()) return;
    completed = true;
    callback();
  };
  const confirmFrame = () => {
    const initialTime = video.currentTime;
    if (typeof video.requestVideoFrameCallback === "function") {
      video.requestVideoFrameCallback(finish);
    }
    // Safariがフレーム通知を返さない場合でも、映像時刻の進行を確認して復帰する。
    const checkProgress = () => {
      if (completed || currentData !== messageData || isReturningToSelection || !isValid()) return;
      if (!video.paused && !video.seeking &&
          video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
          video.currentTime > initialTime + 0.03) {
        finish();
        return;
      }
      requestAnimationFrame(checkProgress);
    };
    requestAnimationFrame(checkProgress);
  };
  if (!video.paused && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
    confirmFrame();
  } else {
    video.addEventListener("playing", confirmFrame, { once: true });
  }
}

function prepareOpeningMainVideo(msgId, messageIndex) {
  if (msgId !== "S") return Promise.resolve(null);

  const srcA = getMovieSrc(messageIndex, "A");
  const srcL = getMovieSrc(messageIndex, "L");

  return new Promise(resolve => {
    let settled = false;
    const finish = result => {
      if (settled) return;
      settled = true;
      videoA.removeEventListener("loadedmetadata", handleLoaded);
      videoA.removeEventListener("error", handleError);
      resolve(result);
    };
    const handleLoaded = () => finish({ type: "A", src: srcA });
    const handleError = () => {
      videoA.pause();
      videoA.removeAttribute("src");
      delete videoA.dataset.actionSrc;
      videoA.load();
      finish({ type: "L", src: srcL });
    };

    if (
      videoA.dataset.actionSrc === srcA &&
      videoA.readyState >= HTMLMediaElement.HAVE_METADATA
    ) {
      finish({ type: "A", src: srcA });
      return;
    }

    videoA.pause();
    videoA.dataset.actionSrc = srcA;
    videoA.src = srcA;
    videoA.preload = "auto";
    videoA.addEventListener("loadedmetadata", handleLoaded, { once: true });
    videoA.addEventListener("error", handleError, { once: true });
    videoA.load();
  });
}

function playOpeningScene(movItem, messageIndex) {
  isBusy = true;
  isNextReady = false;
  clearSpecialSceneTimers();
  const messageData = currentData;
  const msgId = currentData?.[messageIndex]?.msgId;
  const openingMainVideo = prepareOpeningMainVideo(msgId, messageIndex);

  // Eは直前のL動画から始まるため、黒フェードを解除する前に
  // 両方のL動画レイヤーを停止・非表示にして残像を防ぐ。
  if (msgId === "E") {
    stopLoopVideosForPreload();
  }

  prepareBackgroundVideo(msgId)
    .then(() => {
      if (currentData !== messageData || currentData?.[messageIndex]?.msgId !== msgId) return;

      runAfterVideoFrame(videoB, () => {
        if (currentData !== messageData || currentData?.[messageIndex]?.msgId !== msgId) return;
        currentVideo = videoB;
        // 黒フェードの下で背景を不透明にしてから暗転を解除する。
        // 背景自体のフェードと暗転解除が重なり、映像が二重に暗くなるのを防ぐ。
        videoB.style.transitionDuration = "0ms";
        videoB.classList.add("show");
        void videoB.offsetWidth;
        videoB.style.transitionDuration = "";
        setFade(false);
        refreshEventVideoPrefetch();

        scheduleSpecialScene(showPlaceTitle, OPENING_PLACE_SHOW_DELAY);
        scheduleSpecialScene(
          hidePlaceTitle,
          OPENING_PLACE_SHOW_DELAY + OPENING_PLACE_VISIBLE_TIME
        );
        scheduleSpecialScene(async () => {
          if (currentData !== messageData || currentData?.[messageIndex]?.msgId !== msgId) return;
          const mainVideo = await openingMainVideo;
          if (currentData !== messageData || currentData?.[messageIndex]?.msgId !== msgId) return;
          openingSceneTransitionActive = true;
          if (mainVideo?.type === "L") {
            moviePattern = "L";
            currentSrcL = mainVideo.src;
            playOpeningLoopMovie(mainVideo.src);
          } else {
            playMovie(movItem, messageIndex);
          }
        }, OPENING_BACKGROUND_TIME);
      });
    })
    .catch(error => {
      console.error(error);
      if (currentData !== messageData || isReturningToSelection) return;
      showVideoRetryButton(() => {
        hideVideoRetryButton();
        playOpeningScene(movItem, messageIndex);
      });
    });
}

function playOpeningLoopMovie(srcL) {
  prepareLoopVideos(srcL, false);
  startLoopDoubleBuffer(srcL, false, false);

  const loopVideo = activeLoopVideo;
  runAfterLoopPlaybackConfirmed(loopVideo, () => {
    if (!openingSceneTransitionActive || loopVideo !== activeLoopVideo) return;

    openingSceneTransitionActive = false;
    currentVideo = loopVideo;
    // Bの下のLを不透明にしてからBだけを消し、黒背景の透けを防ぐ。
    loopVideo.style.transitionDuration = "0ms";
    loopVideo.classList.add("show");
    void loopVideo.offsetWidth;
    videoB.style.transitionDuration = `${OPENING_CROSS_FADE_TIME}ms`;
    videoB.classList.remove("show");

    scheduleSpecialScene(() => {
      videoB.pause();
      videoB.style.display = "none";
      videoB.style.transitionDuration = "";
      loopVideo.style.transitionDuration = "";
      isBusy = false;
      nextStep();
    }, OPENING_CROSS_FADE_TIME);
  });
}

/*************************************************
 * 現在行表示
 *************************************************/
function showCurrent(videoFrameConfirmed = false) {

  let delayMessage = false;

  const item = currentData[currentIndex];

  // メッセージ
  if ("msgTxt" in item) {

    const msgId = item.msgId;
    const isIntegratedWhiteAction = isIntegratedWhiteActionIndex(currentIndex);

    // --------------------
    // Lメッセージ待機
    // --------------------

    if (
      (
        msgId === "L" ||
        (msgId === "W" && !isIntegratedWhiteAction) ||
        msgId === "B" ||
        msgId === "N"
      ) &&
      currentVideo === videoA
    ) {

      pendingLoop = true;

      return;

    }

    // --------------------
    // フェードイン
    // --------------------

    if (
      msgId === "B" ||
      (msgId === "W" && !isIntegratedWhiteAction) ||
      msgId === "N"
    ) {

      setFade(true, msgId);

    } else {

      // 動画表示待ちなら表示
      if (waitMovie) {

        if (
          isActionMessageIndex(currentIndex) ||
          msgId === "L"
        ) {

          delayMessage = true;

          playMovie(waitItem, currentIndex);

          // A/Lメッセージは、動画のフレームが実際に表示されたことを
          // 確認した後にshowCurrentを再実行して表示する。
          if (isActionMessageIndex(currentIndex) || msgId === "L") {
            return;
          }

        }

      }

    }

    // 固定時間だけでは回線・デコードの遅延を吸収できない。
    // Lの全開始経路で、白演出終了と実フレームの描画を待つ。
    if (msgId === "L" && !videoFrameConfirmed) {
      isBusy = true;
      const messageIndex = currentIndex;
      const messageData = currentData;
      const waitForPresentation = () => {
        if (currentData !== messageData || currentIndex !== messageIndex || isReturningToSelection) return;
        if (firstLoopPresentationPending) {
          requestAnimationFrame(waitForPresentation);
          return;
        }
        const loopVideo = activeLoopVideo;
        runAfterLoopPlaybackConfirmed(loopVideo, () => {
          if (currentData !== messageData || currentIndex !== messageIndex || isReturningToSelection) return;
          currentVideo = loopVideo;
          isBusy = false;
          showCurrent(true);
        });
      };
      waitForPresentation();
      return;
    }

    const chrNm =
      item.chrNm ||
      (
        chrId === "FF" ? "ホタル" :
        chrId === "AK" ? "こはね" :
        chrId === "SA" ? "杏" :
        ""
      );

    const messageData = currentData;
    const messageIndex = currentIndex;
    setTimeout(() => {

      if (currentData !== messageData || currentIndex !== messageIndex || isReturningToSelection) return;

      changeMessage(
        chrNm,
        item.msgTxt || ""
      );

    }, delayMessage ? NEXT_MSG_DELAY_TIME + BLACK_FADE_TIME : 0);

    return;

  }

  // 動画系
  if ("movId" in item) {

    // フェード
    setFade(true);

    const isLoopToNextMovie =
      currentData[currentIndex - 1]?.msgId === "L";

    const evtWaitTime =
      isAfterTitle
        ? AFTER_TITLE_NEXT_EVT_TIME
        : isLoopToNextMovie
          ? LOOP_TO_NEXT_MOVIE_BLACK_WAIT_TIME
          : NEXT_EVT_TIME;

    const fadeWaitTime =
      isAfterTitle
        ? AFTER_TITLE_BLACK_FADE_TIME
        : BLACK_FADE_TIME;

    isAfterTitle = false;

    // 次段落
    setTimeout(() => {

      // movId単位で
      // パターン解析
      moviePattern = getMoviePattern(currentIndex);

      const nextItem = currentData[currentIndex + 1];
      const nextMsgId = nextItem.msgId;

      // 次ブロックのAは空いているvideoAへ先読みする。
      // Lのみの開始前にNがある場合は、黒画面中にL要素も実再生準備する。
      preloadMovBlockMedia(
        currentIndex,
        moviePattern === "L" &&
          (nextMsgId === "N" || nextMsgId === "E")
      );

      if (nextMsgId === "S" || nextMsgId === "E") {
        waitMovie = false;
        waitItem = null;
        playOpeningScene(item, currentIndex + 1);
        return;
      }

      // 次がフェードなら動画再生しない
      if (
        nextMsgId === "N" ||
        nextMsgId === "B" ||
        (nextMsgId === "W" && !isActionMessageIndex(currentIndex + 1))
      ) {

        waitMovie = true;
        waitItem = item;

        // 次メッセージ
        setTimeout(() => {

          nextStep();

        }, fadeWaitTime);

      } else {

        waitMovie = false;
        waitItem = null;

        // 通常動画
        playMovie(item);

      }

    }, evtWaitTime);

  }

}

/*************************************************
 * タイトル表示
 *************************************************/
function showTitle(title) {

  isTitleShowing = true;

  const area =
    document.getElementById("titleArea");

  const text =
    document.getElementById("titleText");

  text.innerText = title;

  // animation再発火
  text.classList.remove("slide-in");

  // 強制reflow
  void text.offsetWidth;

  // 再付与
  text.classList.add("slide-in");

  // 暗転
  setFade(true);

  requestAnimationFrame(() => {

    area.classList.add("show");

    isAfterTitle = true;

    startAutoNext()

  });

}

/*************************************************
 * メッセージ変更
 *************************************************/
function changeMessage(chrNm, msg) {

  const messageData = currentData;
  const messageIndex = currentIndex;
  isNextReady = false;

  const chrEl =
    document.getElementById("chrName");

  const msgBody =
    document.getElementById("msgBody");

  const nextIcon =
    document.getElementById("nextIcon");

  const msgArea =
    document.getElementById("msgArea");

  // 前テキストを即消す
  chrEl.innerText = "";
  msgBody.innerText = "";

  nextIcon.classList.remove("show");
  chrEl.classList.remove("msg-fade");
  msgBody.classList.remove("msg-fade");
  nextIcon.classList.remove("msg-fade");

  // 一瞬待ってから表示開始
  requestAnimationFrame(() => {

    if (currentData !== messageData || currentIndex !== messageIndex || isReturningToSelection) return;

    msgArea.style.opacity = 1;

    chrEl.innerText = chrNm;

    startTyping(msg);

  });

}

/*************************************************
 * メッセージ送り
 *************************************************/
function formatMessagePunctuationSpacing(text) {

  return String(text || "").replace(
    /([！？]+)(?=[^\s　！？、。，．」』）】〕〉》”’])/g,
    "$1 "
  );

}

function startTyping(text) {

  clearTimeout(typingTimer);
  clearTimeout(autoTimer);

  const msgEl =
    document.getElementById("msgBody");

  const nextIcon =
    document.getElementById("nextIcon");

  nextIcon.classList.remove("show");

  fullText = formatMessagePunctuationSpacing(text);

  msgEl.innerHTML = "";

  isTyping = true;

  // --------------------
  // 先に全文生成
  // --------------------

  const spans = [];

  let inNote = false;
  let isLineStart = true;

  for (const char of fullText) {

    // （ 開始
    if (char === "（") {
      inNote = true;
    }

    // スぺースなら改行
    if (char === "　") {

      const br =
        document.createElement("br");

      msgEl.appendChild(br);
      spans.push(br);

      // プロセカ側で、括弧内の改行なら字下げ
      if (
        chrId !== "FF" &&
        inNote
      ) {

        const indentSpan =
          document.createElement("span");

        indentSpan.className = "char noteChar";
        indentSpan.style.opacity = 0;
        indentSpan.innerText = "　";

        msgEl.appendChild(indentSpan);
        spans.push(indentSpan);

      }

      continue;

    }

    const span =
      document.createElement("span");

    // 通常 or 注釈
    span.className =
      inNote ? "char noteChar" : "char";

    span.style.opacity = 0;

    span.innerText = char;

    msgEl.appendChild(span);

    spans.push(span);

    // ） 終了
    if (char === "）") {
      inNote = false;
    }

  }

  // 空メッセージでは文字要素が生成されないため、そのまま次の表示へ進める
  if (spans.length === 0) {
    isTyping = false;
    startAutoNext();
    return;
  }

  let index = 0;

  function type() {

    if (
      spans[index].tagName !== "BR"
    ) {
      spans[index].style.opacity = 1;
    }

    index++;

    if (index < spans.length) {

      let wait = 10;

      const char =
        fullText[index - 1];

      if (char === "、") {
        wait = 40;
      }

      if (char === "　") {
        wait = 60;
      }

      typingTimer =
        setTimeout(type, wait);

    } else {

      isTyping = false;

      startAutoNext();

    }

  }

  type();

}

/*************************************************
 * 全文表示
 *************************************************/
function finishTyping() {

  clearTimeout(typingTimer);

  const msgEl =
    document.getElementById("msgBody");

  msgEl.innerHTML = "";

  let inNote = false;
  for (const char of fullText) {
    if (char === "（") inNote = true;

    const span =
      document.createElement("span");

    span.className = "char";

    span.style.opacity = 1;

    span.style.transform = "translateY(0)";

    if (char === "　") {

      msgEl.appendChild(
        document.createElement("br")
      );

      // プロセカ側で、括弧内の改行なら字下げ
      if (
        chrId !== "FF" &&
        inNote
      ) {

        const indentSpan =
          document.createElement("span");

        indentSpan.className = "char noteChar";
        indentSpan.style.opacity = 1;
        indentSpan.style.transform = "translateY(0)";
        indentSpan.innerText = "　";

        msgEl.appendChild(indentSpan);

      }

      continue;

    } else {

      span.innerText = char;

    }

    msgEl.appendChild(span);
    if (char === "）") inNote = false;

  }

  isTyping = false;

  refreshNextIcon();

  startAutoNext();

}

/*************************************************
 * 動画再生
 *************************************************/
function playMovie(item, aMsgIndex = null) {

  isBusy = true;
  isNextReady = false;

  const movId = item.movId;

  // 動画なし
  if (!movId) {

    fadeOutVideo(() => {

      if (currentVideo) {

        currentVideo.pause();

      }

      setTimeout(() => {

        isBusy = false;

        nextStep()

      }, 300);

    }, false);

    return;

  }

  // --------------------
  // 動画無し
  // --------------------

  if (moviePattern === "N") {

    fadeOutVideo(() => {

      currentVideo = null;

      isBusy = false;

      nextStep();

    }, false);

    return;

  }

  const movStartIndex =
    getCurrentMovItemIndex(currentIndex);

  const isFirstMovIdBlock =
    isFirstBlockAfterMovIdChange(movStartIndex);

  const targetAIndex =
    aMsgIndex !== null
      ? aMsgIndex
      : findNextAIndex(movStartIndex);

  const srcA = getMovieSrc(targetAIndex, "A");
  const srcL = getLoopMovieSrc(movStartIndex);
  const targetLIndex = findNextVideoMessageIndex(movStartIndex, "L");

  currentSrcL = srcL;

  // Lのみ
  if (moviePattern === "L") {

    if (openingSceneTransitionActive) {
      playOpeningLoopMovie(srcL);
      return;
    }

    if (
      isFirstMovIdBlock ||
      shouldUseFirstLoopWhiteFade(targetLIndex)
    ) {

      prepareLoopVideos(srcL);

      const useWhiteFade =
        startInitialLoopVideo(srcL, targetLIndex);

      if (!useWhiteFade && waitMovie) {

        const loopVideo = activeLoopVideo;

        runAfterLoopPlaybackConfirmed(loopVideo, () => {

          hideFirstLoopBlackFade();

          setTimeout(() => {

            if (loopVideo !== activeLoopVideo) return;

            isBusy = false;
            waitMovie = false;
            showCurrent();

          }, FIRST_A_MSG_DELAY_TIME);

        });

        return;
      }

      setTimeout(() => {

        if (!useWhiteFade) {
          hideFirstLoopBlackFade();
        }

        isBusy = false;

        if (waitMovie) {
          waitMovie = false;
          showCurrent();
        } else {
          nextStep();
        }

      }, useWhiteFade
        ? FIRST_LOOP_WHITE_WAIT + BLACK_FADE_TIME + 750
        : BLACK_FADE_TIME);

    } else {

      startLoopDoubleBuffer(srcL);

      currentVideo = activeLoopVideo;

      if (waitMovie) {

        const loopVideo = activeLoopVideo;

        runAfterLoopPlaybackConfirmed(loopVideo, () => {

          setFade(false);

          setTimeout(() => {

            if (loopVideo !== activeLoopVideo) return;

            isBusy = false;
            waitMovie = false;
            showCurrent();

          }, FIRST_A_MSG_DELAY_TIME);

        });

        return;
      }

      setTimeout(() => {

        setFade(false);

        isBusy = false;

        if (waitMovie) {
          waitMovie = false;
        } else {
          nextStep();
        }

      }, BLACK_FADE_TIME);

    }

    return;

  }

  // 通常
  playSeamlessMovie(srcA, srcL, movId);

}

/*************************************************
 * L動画初回ダブルバッファループ
 *************************************************/
function startFirstLoopDoubleBuffer(srcL) {

  firstLoopPresentationPending = true;
  const messageData = currentData;
  setFade(true, "W");

  setTimeout(() => {

    if (currentData !== messageData || isReturningToSelection) return;

    // 白で隠れている間にAを消す
    videoA.classList.remove("show");
    videoA.pause();
    videoA.style.display = "none";

    startLoopDoubleBuffer(srcL, true);

    currentVideo = activeLoopVideo;

    const loopVideo = activeLoopVideo;
    const sequence = loopPlaybackSequence;
    runAfterLoopPlaybackConfirmed(loopVideo, () => {
      setTimeout(() => {
        if (currentData !== messageData || sequence !== loopPlaybackSequence || isReturningToSelection) return;
        setFade(false);
        firstLoopPresentationPending = false;
      }, 200);
    });

  }, FIRST_LOOP_WHITE_WAIT);

}

/*************************************************
 * L動画ダブルバッファループ
 *************************************************/
function runAfterLoopPlaybackConfirmed(video, callback) {

  const playbackSequence = loopPlaybackSequence;
  let confirmed = false;

  const finish = () => {

    if (
      confirmed ||
      playbackSequence !== loopPlaybackSequence ||
      video !== activeLoopVideo
    ) {
      return;
    }

    confirmed = true;
    refreshEventVideoPrefetch();
    callback();

  };

  runAfterVideoFrame(video, finish, () =>
    playbackSequence === loopPlaybackSequence && video === activeLoopVideo
  );

}

function startLoopDoubleBuffer(srcL, firstEffect = false, revealOnPlay = true) {

  loopWatchActive = false;
  const loopSequence = ++loopPlaybackSequence;
  cancelLoopWarmup(videoL1);
  cancelLoopWarmup(videoL2);

  // A再生開始時に読み込んだ実表示用のL動画をそのまま使う。
  // ここでsrc設定とload()をやり直すと、iOS Safariではデコード待ちが発生する。
  setLoopVideoSource(activeLoopVideo, srcL);
  setLoopVideoSource(standbyLoopVideo, srcL);

  activeLoopVideo.currentTime = 0;
  standbyLoopVideo.currentTime = 0;

  videoL1.classList.remove("show");
  videoL2.classList.remove("show");

  videoL1.pause();
  videoL2.pause();
  videoL1.style.transitionDuration = "";
  videoL2.style.transitionDuration = "";

  videoL1.style.display = "none";
  videoL2.style.display = "none";

  // activeだけ復帰
  activeLoopVideo.style.display = "block";
  activeLoopVideo.classList.add("front");

  if (firstEffect) {

    activeLoopVideo.style.transition = "none";
    activeLoopVideo.style.transform = "scale(1.1)";
    activeLoopVideo.style.filter = "blur(8px)";

  } else {

    activeLoopVideo.style.transition = "";
    activeLoopVideo.style.transform = "";
    activeLoopVideo.style.filter = "";

  }

  const startingVideo = activeLoopVideo;
  requestAnimationFrame(() => {

    if (loopSequence !== loopPlaybackSequence || startingVideo !== activeLoopVideo) return;

    playEventVideo(startingVideo,
      () => loopSequence === loopPlaybackSequence && startingVideo === activeLoopVideo && !isReturningToSelection,
      () => {
        if (loopSequence !== loopPlaybackSequence || startingVideo !== activeLoopVideo) return;
        if (revealOnPlay) startingVideo.classList.add("show");

        if (firstEffect) {
          requestAnimationFrame(() => {
            if (loopSequence !== loopPlaybackSequence || startingVideo !== activeLoopVideo) return;
            startingVideo.style.transition =
              "transform 2.0s ease, filter 2.0s ease";
            startingVideo.style.transform = "scale(1)";
            startingVideo.style.filter = "blur(0px)";
          });
        }
      });

  });

  setTimeout(() => {

    if (loopSequence !== loopPlaybackSequence) return;
    videoA.classList.remove("show");

  }, 2000);

  setTimeout(() => {
    if (loopSequence !== loopPlaybackSequence) return;
    prepareStandbyLoopVideo(srcL);
  }, 300);

  watchLoopSeamless(srcL, loopSequence);

}

/*************************************************
 * L動画シームレス監視
 *************************************************/
function watchLoopSeamless(srcL, loopSequence) {

  if (loopWatchActive) {
    return;
  }

  loopWatchActive = true;

  const watch = () => {

    if (
      !loopWatchActive ||
      loopSequence !== loopPlaybackSequence
    ) {
      return;
    }

    if (!activeLoopVideo.duration) {

      requestAnimationFrame(watch);

      return;

    }

    const remain =
      activeLoopVideo.duration -
      activeLoopVideo.currentTime;

    // 終了直前
    if (remain <= LOOP_PREPARE_BEFORE) {

      switchLoopVideo(srcL, loopSequence);

      return;

    }

    requestAnimationFrame(watch);

  };

  watch();

}

/*************************************************
 * L動画切替
 *************************************************/
function switchLoopVideo(srcL, loopSequence) {

  const current = activeLoopVideo;
  const next = standbyLoopVideo;
  let revealed = false;
  let restartRequested = false;

  cancelLoopWarmup(next);
  next.pause();
  next.currentTime = 0;
  next.style.display = "block";
  next.style.transitionDuration = `${LOOP_FADE_TIME}ms`;
  next.classList.add("front");
  current.classList.remove("front");

  const showNext = () => {
    if (revealed || loopSequence !== loopPlaybackSequence) return;
    revealed = true;
    next.classList.add("show");
    activeLoopVideo = next;
    currentVideo = next;
    standbyLoopVideo = current;
    setTimeout(() => {
      if (loopSequence !== loopPlaybackSequence) return;
      current.classList.remove("show", "front");
      current.pause();
      current.currentTime = 0;
      current.style.display = "none";
      prepareStandbyLoopVideo(srcL);
      warmupLoopVideo(standbyLoopVideo);
      next.style.transitionDuration = "";
      loopWatchActive = false;
      watchLoopSeamless(srcL, loopSequence);
    }, LOOP_FADE_TIME);
  };

  const restartAtLoopHead = () => {
    if (restartRequested || revealed || loopSequence !== loopPlaybackSequence) return;
    restartRequested = true;
    next.currentTime = 0;
    const waitForRestartedFrame = () => {
      if (typeof next.requestVideoFrameCallback === "function") {
        next.requestVideoFrameCallback(showNext);
      } else {
        requestAnimationFrame(() => requestAnimationFrame(showNext));
      }
    };
    if (next.seeking) next.addEventListener("seeked", waitForRestartedFrame, { once: true });
    else waitForRestartedFrame();
  };

  const revealNextFrame = () => {
    if (revealed || loopSequence !== loopPlaybackSequence) return;
    const remain = current.duration - current.currentTime;
    if (remain > LOOP_SWITCH_BEFORE) {
      requestAnimationFrame(revealNextFrame);
      return;
    }
    restartAtLoopHead();
  };

  const attemptPlay = () => {
    if (revealed || loopSequence !== loopPlaybackSequence) return;
    playEventVideo(next,
      () => !revealed && loopSequence === loopPlaybackSequence && !isReturningToSelection,
      () => {
      if (typeof next.requestVideoFrameCallback === "function") {
        next.requestVideoFrameCallback(revealNextFrame);
      } else {
        requestAnimationFrame(() => requestAnimationFrame(revealNextFrame));
      }
      });
  };

  attemptPlay();
}

/*************************************************
 * A動画再生（読込待ち・一時的なplay失敗時は再試行）
 *************************************************/
function startActionVideoPlayback(playbackSequence) {
  const actionVideo = videoA;
  playEventVideo(actionVideo, () =>
    playbackSequence === aPlaybackSequence &&
    currentVideo === actionVideo &&
    !isReturningToSelection
  );
}

function hideFirstLoopBlackFade() {

  fade.classList.add("first-loop-black-fade");
  void fade.offsetWidth;
  setFade(false);

  setTimeout(() => {
    fade.classList.remove("first-loop-black-fade");
  }, FIRST_LOOP_BLACK_FADE_TIME);

}

function startFinalVideoBlackFade(targetVideo) {

  fade.classList.add("final-video-black-fade");
  void fade.offsetWidth;
  setFade(true, "B");

  setTimeout(() => {

    if (targetVideo) {
      targetVideo.pause();
    }

    currentVideo = null;
    isBusy = false;
    fade.classList.remove("final-video-black-fade");

  }, FINAL_VIDEO_FADE_TIME);

  moveSelect(FINAL_VIDEO_FADE_TIME);

}

/*************************************************
 * 動画シームレス再生
 *************************************************/
function playSeamlessMovie(srcA, srcL, movId) {
  srcA = eventVideoPrefetcher?.resolve(srcA) || srcA;

  const playbackSequence = ++aPlaybackSequence;

  // LからAへ移る場合、旧Lループの監視を確実に終了する。
  loopWatchActive = false;
  loopPlaybackSequence++;
  cancelLoopWarmup(videoL1);
  cancelLoopWarmup(videoL2);

  const actionMovItemIndex =
    getCurrentMovItemIndex(currentIndex);

  const isFinalActionVideo =
    moviePattern === "A" &&
    currentData[currentData.length - 1]?.msgId === "A" &&
    !currentData.slice(actionMovItemIndex + 1).some(item =>
      "movId" in item
    );

  videoA.classList.remove("show");
  videoL1.classList.remove("show");
  videoL2.classList.remove("show");

  videoA.style.display = "none";
  videoL1.style.display = "none";
  videoL2.style.display = "none";

  // 停止
  videoA.pause();
  videoL1.pause();
  videoL2.pause();

  videoA.classList.remove("show");
  videoA.style.display = "none";

  // A→Lでは、Aの再生中に実表示用L動画のネットワーク取得と
  // 最初のフレームのデコードを済ませておく。
  if (moviePattern === "AL") {
    prepareLoopVideos(srcL);
  }

  // 先読み済みならsrc設定とload()をやり直さず、Safariのバッファを維持する。
  if (videoA.dataset.actionSrc !== srcA) {
    videoA.dataset.actionSrc = srcA;
    videoA.src = srcA;
    videoA.preload = "auto";
    videoA.load();
  }

  videoA.currentTime = 0;

  videoA.addEventListener("ended", () => {

    if (playbackSequence !== aPlaybackSequence) return;

    videoA.classList.remove("show");
    videoA.style.display = "none";
    preloadNextActionVideo(actionMovItemIndex);

  }, { once: true });

  // playingだけではSafariで映像フレームの描画前に通知される場合がある。
  // 実際のフレーム描画（非対応環境ではcurrentTimeの進行）を確認してから
  // 黒フェード解除と最初のメッセージ表示を開始する。
  videoA.addEventListener("playing", () => {

    let playbackConfirmed = false;

    const onPlaybackConfirmed = () => {

      if (playbackConfirmed) return;

      if (
        playbackSequence !== aPlaybackSequence ||
        currentVideo !== videoA
      ) {
        return;
      }

      playbackConfirmed = true;
      refreshEventVideoPrefetch();

      let messageDelay = FIRST_A_MSG_DELAY_TIME;

      if (openingSceneTransitionActive) {
        openingSceneTransitionActive = false;
        // Bを表示したまま下のAを不透明にし、Bだけをフェードアウトする。
        videoA.style.transitionDuration = "0ms";
        videoB.style.transitionDuration = `${OPENING_CROSS_FADE_TIME}ms`;
        videoA.classList.add("show");
        void videoA.offsetWidth;
        videoB.classList.remove("show");
        messageDelay = OPENING_CROSS_FADE_TIME;
        scheduleSpecialScene(() => {
          videoB.pause();
          videoB.style.display = "none";
          videoB.style.transitionDuration = "";
          videoA.style.transitionDuration = "";
        }, OPENING_CROSS_FADE_TIME);
      } else {
        // 実フレームを確認できた時点で、すぐ黒フェードを解除する。
        setFade(false);
      }

      setTimeout(() => {

        if (
          playbackSequence !== aPlaybackSequence ||
          currentVideo !== videoA
        ) {
          return;
        }

        isBusy = false;

        if (waitMovie) {
          waitMovie = false;
          showCurrent();
        } else {
          nextStep();
        }

        if (playbackSequence === aPlaybackSequence && currentVideo === videoA) watch();

      }, messageDelay);

    };

    runAfterVideoFrame(videoA, onPlaybackConfirmed, () =>
      playbackSequence === aPlaybackSequence && currentVideo === videoA
    );

  }, { once: true });

  // --------------------
  // A表示
  // --------------------

  videoA.style.display = "block";

  requestAnimationFrame(() => {

    if (playbackSequence !== aPlaybackSequence || isReturningToSelection) return;

    videoA.classList.add("show");

    currentVideo = videoA;

    startActionVideoPlayback(playbackSequence);

  });

  // --------------------
  // A終了監視
  // --------------------

  const watch = () => {

    if (playbackSequence !== aPlaybackSequence || currentVideo !== videoA || isReturningToSelection) return;

    if (!Number.isFinite(videoA.duration) || videoA.duration <= 0) {

      requestAnimationFrame(watch);

      return;

    }

    const remain =
      videoA.duration - videoA.currentTime;

    const nextItem =
      currentData[currentIndex + 1];

    const isIntegratedWhiteAction =
      isIntegratedWhiteActionIndex(currentIndex);

    const useEarlyWhiteFade =
      isIntegratedWhiteAction ||
      (
        nextItem &&
        (
          nextItem.msgId === "W" ||
          (
            moviePattern === "AL" &&
            shouldUseFirstLoopWhiteFade(currentIndex + 1) &&
            !["B", "W", "N"].includes(nextItem.msgId)
          )
        )
      );

    const switchBefore = useEarlyWhiteFade
      ? FIRST_LOOP_FADE_SWITCH_BEFORE
      : isFinalActionVideo
        ? FINAL_ACTION_FADE_BEFORE
        : moviePattern === "A"
          ? ACTION_ONLY_FADE_BEFORE
          : ACTION_SWITCH_BEFORE;

    // 終了直前
    if (remain <= switchBefore) {

      // 統合Wはメッセージを表示したまま、A動画の終了前から白フェードする。
      if (isIntegratedWhiteAction) {
        setFade(true, "W");

        if (isActionMessageIndex(currentIndex + 1)) {
          const movStartIndex = getCurrentMovItemIndex(currentIndex);
          waitMovie = true;
          waitItem = currentData[movStartIndex];
          pendingLoop = false;
        } else {
          pendingLoop = moviePattern === "AL";
        }

        setTimeout(() => {
          videoA.classList.remove("show");
          videoA.pause();
          videoA.style.display = "none";
          currentVideo = null;
          isBusy = false;
          if (!isTyping) startAutoNext();
        }, BLACK_FADE_TIME);

        return;
      }

      // イベント末尾のA動画は、停止フレームが見える前に
      // 終了2秒前から1.5秒かけて黒で覆う。
      if (isFinalActionVideo) {

        currentIndex = currentData.length;
        clearATextTimer();
        startFinalVideoBlackFade(videoA);

        return;
      }

      // 最後のAメッセージでイベント終了
      if (!nextItem) {

        currentIndex = currentData.length;

        // 黒フェード完了後に動画を停止し、
        // 黒画面を少し保持してから遷移
        setTimeout(() => {

          videoA.pause();

          currentVideo = null;
          isBusy = false;

        }, BLACK_FADE_TIME);

        moveSelect(
          BLACK_FADE_TIME + NEXT_EVT_TIME
        );

        return;

      }

      // --------------------
      // A→Lパターン
      // --------------------

      if (moviePattern === "AL") {

        if (["B", "W", "N"].includes(nextItem.msgId)) {

          const afterFadeItem =
            currentData[currentIndex + 2];

          // A→N→LではAのメッセージウィンドウを一度閉じ、
          // 黒画面上でNメッセージを改めて表示する。
          if (
            nextItem.msgId === "N" &&
            afterFadeItem?.msgId === "L"
          ) {
            document.getElementById("msgArea").style.opacity = 0;
          }

          if (
            afterFadeItem &&
            afterFadeItem.msgId === "A"
          ) {

            setFade(true, nextItem.msgId);

            pendingLoop = false;
            waitMovie = true;

            const movStartIndex =
              getCurrentMovItemIndex(currentIndex);

            waitItem = currentData[movStartIndex];

            setTimeout(() => {

              videoA.classList.remove("show");

              videoA.pause();

              videoA.style.display = "none";

              currentVideo = null;

              isBusy = false;

              ++currentIndex;

              showCurrent();

            }, nextItem.msgId === "N" ? ACTION_TO_N_WAIT_TIME : BLACK_FADE_TIME);

            return;

          } else {

            setFade(true, nextItem.msgId);

            pendingLoop = true;

            setTimeout(() => {

              videoA.classList.remove("show");

              videoA.pause();

              videoA.style.display = "none";

              currentVideo = null;

              isBusy = false;

              ++currentIndex;

              showCurrent();

            }, nextItem.msgId === "N" ? ACTION_TO_N_WAIT_TIME : BLACK_FADE_TIME);

            return;

          }

        } else {

          const movStartIndex =
            getCurrentMovItemIndex(currentIndex);

          if (
            isFirstBlockAfterMovIdChange(movStartIndex) ||
            shouldUseFirstLoopWhiteFade(currentIndex + 1)
          ) {

            const useWhiteFade =
              shouldUseFirstLoopWhiteFade(currentIndex + 1);

            if (useWhiteFade) {
              document.getElementById("msgArea").style.opacity = 0;
            }

            startInitialLoopVideo(srcL, currentIndex + 1);

            currentVideo = activeLoopVideo;

            pendingLoop = false;

            requestAnimationFrame(() => {

              // 次メッセージ
              setTimeout(() => {

                ++currentIndex;

                showCurrent();

              }, useWhiteFade
                ? FIRST_LOOP_WHITE_WAIT + BLACK_FADE_TIME + 750
                : BLACK_FADE_TIME);

            });

          } else {

            startLoopDoubleBuffer(srcL);

            currentVideo = activeLoopVideo;

            pendingLoop = false;

            requestAnimationFrame(() => {

              // 次メッセージ
              setTimeout(() => {

                ++currentIndex;

                showCurrent();

              }, BLACK_FADE_TIME);

            });

          }

          return;

        }

      }

      // --------------------
      // Aのみ
      // --------------------

      if (moviePattern === "A") {

        if (["B", "W", "N"].includes(nextItem.msgId)) {

          const afterFadeItem =
            currentData[currentIndex + 2];

          if (
            afterFadeItem &&
            afterFadeItem.msgId === "A"
          ) {

            setFade(true, nextItem.msgId);

            pendingLoop = false;
            waitMovie = true;

            const movStartIndex =
              getCurrentMovItemIndex(currentIndex);

            waitItem = currentData[movStartIndex];

            setTimeout(() => {

              videoA.classList.remove("show");

              videoA.pause();

              videoA.style.display = "none";

              currentVideo = null;

              isBusy = false;

              ++currentIndex;

              showCurrent();

            }, nextItem.msgId === "N" ? ACTION_TO_N_WAIT_TIME : BLACK_FADE_TIME);

            return;

          } else {

            setFade(true, nextItem.msgId);

            pendingLoop = false;

            setTimeout(() => {

              videoA.classList.remove("show");

              videoA.pause();

              videoA.style.display = "none";

              currentVideo = null;

              isBusy = false;

              ++currentIndex;

              showCurrent();

            }, nextItem.msgId === "N" ? ACTION_TO_N_WAIT_TIME : BLACK_FADE_TIME);

            return;

          }

        } else {

          setFade(true);

          setTimeout(() => {

            videoA.classList.remove("show");

            videoA.pause();

            videoA.style.display = "none";

            currentVideo = null;

            isBusy = false;

            // 動画終了時点で未表示の連続Aメッセージがあっても、
            // クリック待ちにはせず次の動画またはイベント終了へ進む。
            while (
              currentData[currentIndex + 1]?.msgId === "A"
            ) {
              currentIndex++;
            }

            nextStep();

          }, BLACK_FADE_TIME);

          return;

        }

      }

    }

    requestAnimationFrame(watch);

  };

  // 次メッセージ
}

/*************************************************
 * フェードアウト
 *************************************************/
function fadeOutVideo(callback, hideMessage = true) {

  const chrEl =
    document.getElementById("chrName");

  const msgBody =
    document.getElementById("msgBody");

  const nextIcon =
    document.getElementById("nextIcon");

  const msgArea =
    document.getElementById("msgArea");
  // --------------------
  // メッセージfade-out
  // --------------------

  if (hideMessage) {

    msgArea.style.opacity = 0;
    chrEl.classList.add("msg-fade");
    msgBody.classList.add("msg-fade");

    nextIcon.classList.remove("show");
    nextIcon.classList.add("msg-fade");
  }

  // --------------------
  // 動画fade-out
  // --------------------

  // 黒fade
  setFade(true);

  setTimeout(() => {

    if (currentVideo) {

      currentVideo.pause();
      
      currentVideo.classList.remove("show");

      currentVideo.style.display = "none";

    }

    callback();

  }, BLACK_FADE_TIME);

}
