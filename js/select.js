(function () {

let viewportHeightSyncTimers = [];
let lastAppViewportSignature = "";

function syncAppViewportHeight() {
  const visualViewport = window.visualViewport;
  const visualScale = Number(visualViewport?.scale) || 1;
  // ピンチ倍率でレイアウト寸法を変えず、倍率1相当の表示領域へ戻して比較する。
  const visualHeight = (Number(visualViewport?.height) || 0) * visualScale;
  const height = Math.max(
    visualHeight,
    Number(window.innerHeight) || 0,
    Number(document.documentElement.clientHeight) || 0
  );
  const visualWidth = (Number(visualViewport?.width) || 0) * visualScale;
  const width = Math.max(
    visualWidth,
    Number(window.innerWidth) || 0,
    Number(document.documentElement.clientWidth) || 0
  );
  if (!(height > 0) || !(width > 0)) return;

  const resolvedHeight = Math.ceil(height);
  const dpr = Math.max(1, Number(window.devicePixelRatio) || 1);
  const viewportDeviceWidth = Math.max(1, Math.round(width * dpr));
  const targetDeviceWidth = Math.min(
    viewportDeviceWidth,
    Math.max(1, Math.round(resolvedHeight * 1152 / 2040 * dpr))
  );
  // 左右端を実デバイスピクセル境界へ揃え、動画と暗転レイヤーの丸め差をなくす。
  const gutterDeviceWidth = Math.floor((viewportDeviceWidth - targetDeviceWidth) / 2);
  const frameDeviceWidth = viewportDeviceWidth - gutterDeviceWidth * 2;
  const frameWidth = frameDeviceWidth / dpr;
  const frameGutter = gutterDeviceWidth / dpr;
  // Fold端末の開閉判定を画面全体の縦横比だけで行うと、縦に開いた広い画面も
  // 「細長い画面」と誤判定する。実際の素材表示フレーム幅を基準に文字を補間する。
  const messageWidthProgress = Math.min(
    1,
    Math.max(0, (frameWidth - 400) / 80)
  );
  // Duo A/Cでメッセージ文字を変えず、Duo C側のサイズへ統一する。
  const modeMessageFontSize = "clamp(12px, 3.333333cqw, 16px)";
  const eventMessageFontSize = "clamp(12.75px, 3.541667cqw, 17px)";
  const signature = `${resolvedHeight}:${viewportDeviceWidth}:${frameDeviceWidth}:${dpr}`;
  if (signature === lastAppViewportSignature) return;
  lastAppViewportSignature = signature;

  document.documentElement.style.setProperty("--app-height", `${resolvedHeight}px`);
  document.documentElement.style.setProperty("--app-frame-width", `${frameWidth}px`);
  document.documentElement.style.setProperty("--media-frame-width", `${frameWidth}px`);
  document.documentElement.style.setProperty("--media-frame-gutter", `${frameGutter}px`);
  document.documentElement.style.setProperty(
    "--mode-message-font-size",
    modeMessageFontSize
  );
  document.documentElement.style.setProperty(
    "--event-message-font-size",
    eventMessageFontSize
  );
  document.documentElement.dataset.frameLayout =
    messageWidthProgress >= 0.5 ? "expanded" : "compact";

  const modeMessagePanel = document.getElementById("modeHomeMessage");
  if (modeMessagePanel?.dataset.message) {
    setModeHomeMessageWidth(modeMessagePanel, modeMessagePanel.dataset.message);
  }
}

function scheduleAppViewportHeightSync() {
  viewportHeightSyncTimers.forEach(clearTimeout);
  // Fold端末は姿勢変更後に表示領域が複数段階で確定するため、初期数秒だけ追従する。
  viewportHeightSyncTimers = [0, 60, 150, 300, 600, 1000, 1600, 2400, 3600, 5000].map(delay =>
    setTimeout(syncAppViewportHeight, delay)
  );
}

scheduleAppViewportHeightSync();
window.addEventListener("resize", scheduleAppViewportHeightSync, { passive: true });
window.addEventListener("orientationchange", scheduleAppViewportHeightSync, { passive: true });
window.addEventListener("load", scheduleAppViewportHeightSync, { passive: true });
window.addEventListener("pageshow", scheduleAppViewportHeightSync, { passive: true });
window.addEventListener("focus", scheduleAppViewportHeightSync, { passive: true });
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) scheduleAppViewportHeightSync();
});
window.screen.orientation?.addEventListener(
  "change",
  scheduleAppViewportHeightSync
);
window.visualViewport?.addEventListener(
  "resize",
  scheduleAppViewportHeightSync,
  { passive: true }
);

let cardList, bgImg, bgFade, fade, decideBtn;
let levelSelector, levelValue, selectionTitleArea, selectionTitleText, previewEventName;
let selectVideo1, selectVideo2, selectPreloadVideo, activeSelectVideo, standbySelectVideo;
let screen = "character";
let selectedLevel = 1;
let selectedMode = "";
let initialEvtId = "";
let befEvtId = "";
let previousEventLevel = 0;
let startX = 0;
let startY = 0;
let isDragging = false;
let suppressCharacterClick = false;
let suppressEventCardClick = false;
let isDeciding = false;
let screenTransitionTimer = null;
let characterAnimationTimer = null;
let characterVideoPreloadSequence = 0;
let selectionChangeTimer = null;
let levelSwitchTimer = null;
let selectVideoSequence = 0;
let selectLoopWatching = false;
let eventPlaybackPreloadSequence = 0;
let eventPlaybackPreloadVideos = [];
let eventPlaybackPreloadTimer = null;
let eventPlaybackPreloadEventId = "";
let eventPlaybackPreloadPromise = null;
let eventCardAnimationTimer = null;
let eventCardCenterTransforms = [];
let rankResultPending = false;
let rankResultFrom = "";
let rankResultAnimationSequence = 0;
let rankResultTapHandler = null;
let modeHomeTypingTimer = null;
let modeHomeShowTimer = null;
let modeHomeAutoHideTimer = null;
let modeSelectionTimer = null;
let modeSelectionPending = false;
let eventDecisionTimer = null;
let eventDecisionPending = false;
let modeHomeLoadSequence = 0;
let deferredSelectionIntroStart = null;
const SELECTION_PRESS_DELAY = 220;
const PREVIEW_PLACE_DISPLAY_TIME = 1500;
const PREVIEW_PLACE_FADE_TIME = 350;
const SELECTION_ACTION_SWITCH_BEFORE = 0.16;
const SELECTION_VIDEO_FADE_TIME = 300;
// iOS向けに再生準備と表示開始を分離する。先にデコードを始め、表示は0.25秒前に揃える。
const SELECTION_LOOP_PREPARE_BEFORE = 0.5;
const SELECTION_LOOP_SWITCH_BEFORE = 0.25;
const SELECTION_LOOP_FADE_TIME = 250;
const chrList = ["FF", "AK", "SA"];
let chrIdx = 1;
let filteredEvtData = [];

const characterNames = {
  FF: "ホタル",
  AK: "小豆沢こはね",
  SA: "白石杏"
};

const levelColors = {
  1: "#39c7e8",
  2: "#f3ad25",
  3: "#ef4f78",
  4: "#b443df"
};

const levelEdgeColors = {
  1: "#d9f8ff",
  2: "#fff4ce",
  3: "#ffe0e8",
  4: "#f3ddff"
};

const modeLabels = {
  R: "休息",
  S: "特訓",
  C: "調教"
};

const modeIconPaths = {
  R: "../img/romance-mode.png",
  S: "../img/serious-mode.png",
  C: "../img/control-mode.png"
};

function normalizeLvKbn(value) {
  return String(value || "").toUpperCase().replace(/[^RSC]/g, "").slice(0, 4);
}

function getPreviewLvKbn(evt = null) {
  const current = normalizeLvKbn(lvKbn);
  if (!evt || current.length >= 4) return current;
  const targetLevel = Math.min(4, Math.max(0, Number(evt.evtId.charAt(4)) || 0));
  const addCount = Math.max(0, targetLevel - current.length);
  return (current + evt.evtId.charAt(3).repeat(addCount)).slice(0, 4);
}

function updateEventLevelStatus() {
  const status = document.getElementById("eventLevelStatus");
  if (!status) return;

  const rank = normalizeLvKbn(lvKbn).length;
  const value = document.getElementById("eventLevelStatusValue");
  const fill = status.querySelector(".eventLevelGaugeFill");
  const progress = rank / 4;

  value.textContent = String(rank);
  status.setAttribute("aria-label", `ランク${rank}`);
  if (!fill) return;
  fill.dataset.rank = String(rank);
  fill.style.opacity = "1";
  fill.style.transform = `scaleX(${progress})`;
}

const rankResultColors = {
  0: "#48d58a",
  1: "#36c7ef",
  2: "#f0c43f",
  3: "#ed5c67",
  4: "#a66ce7"
};

const rankResultEmptyColor = "#59627a";

const waitRankResult = duration => new Promise(resolve => setTimeout(resolve, duration));

function setRankResultGauge(rank, progress, duration = 0) {
  const overlay = document.getElementById("rankResultOverlay");
  const fill = document.getElementById("rankResultGaugeFill");
  if (!overlay || !fill) return;
  const numericRank = Number(rank);
  const resolvedRank = Math.min(4, Math.max(0, Number.isFinite(numericRank) ? numericRank : 0));
  overlay.style.setProperty("--rank-result-color", rankResultColors[resolvedRank]);
  fill.style.opacity = "1";
  fill.style.transition = duration
    ? `transform ${duration}ms cubic-bezier(.2, .72, .24, 1)`
    : "none";
  fill.style.transform = `scaleX(${Math.min(1, Math.max(0, progress))})`;
}

async function clearRankResultGauge(nextRank, duration = 190, isCurrent = () => true) {
  const overlay = document.getElementById("rankResultOverlay");
  const fill = document.getElementById("rankResultGaugeFill");
  if (!overlay || !fill) return;
  fill.style.transition = `opacity ${duration}ms ease`;
  fill.style.opacity = "0";
  await waitRankResult(duration);
  if (!isCurrent()) return false;
  const numericRank = Number(nextRank);
  const resolvedRank = Math.min(4, Math.max(0, Number.isFinite(numericRank) ? numericRank : 0));
  overlay.style.setProperty("--rank-result-color", rankResultColors[resolvedRank]);
  fill.style.transition = "none";
  fill.style.transform = "scaleX(0)";
  fill.style.opacity = "1";
  await waitRankResult(50);
  return isCurrent();
}

function setRankResultBadge(badgeId, valueId, rank) {
  const badge = document.getElementById(badgeId);
  const value = document.getElementById(valueId);
  if (!badge || !value) return;
  const resolvedRank = Math.min(4, Math.max(0, Number(rank) || 0));
  badge.style.setProperty(
    "--rank-badge-color",
    resolvedRank ? rankResultColors[resolvedRank] : rankResultEmptyColor
  );
  value.textContent = resolvedRank;
}

function createRankResultParticles() {
  const container = document.getElementById("rankResultParticles");
  if (!container || container.childElementCount) return;
  const particleData = [
    ["diamond", "✦", 8, 17, 0, 26], ["diamond", "✦", 22, 28, 60, 18],
    ["diamond", "✦", 35, 13, 110, 23], ["diamond", "✦", 49, 22, 30, 17],
    ["diamond", "✦", 66, 14, 145, 27], ["diamond", "✦", 82, 25, 75, 20],
    ["diamond", "✦", 94, 17, 190, 29], ["diamond", "✦", 11, 69, 125, 22],
    ["diamond", "✦", 27, 82, 25, 28], ["diamond", "✦", 43, 72, 180, 19],
    ["diamond", "✦", 59, 85, 95, 26], ["diamond", "✦", 75, 74, 45, 20],
    ["diamond", "✦", 91, 80, 160, 28], ["diamond", "✦", 5, 48, 80, 18],
    ["diamond", "✦", 79, 47, 200, 24], ["diamond", "✦", 61, 57, 120, 17],
    ["note", "♪", 15, 58, 0, 34], ["note", "♫", 24, 36, 180, 30],
    ["note", "♪", 39, 72, 340, 32], ["note", "♫", 55, 30, 90, 36],
    ["note", "♪", 70, 68, 270, 29], ["note", "♫", 83, 38, 130, 35],
    ["note", "♪", 93, 61, 420, 38], ["note", "♫", 31, 52, 500, 28]
  ];
  particleData.forEach(([type, text, left, top, delay, size], index) => {
    const particle = document.createElement("span");
    particle.textContent = text;
    particle.className = type === "note" ? "rankResultNote" : "rankResultDiamond";
    particle.style.setProperty("--particle-left", `${left}%`);
    particle.style.setProperty("--particle-top", `${top}%`);
    particle.style.setProperty("--particle-delay", `${delay}ms`);
    particle.style.setProperty("--particle-size", `${size}px`);
    particle.style.setProperty("--particle-cycle", `${2.45 + (index % 5) * .37}s`);
    particle.style.setProperty("--twinkle-delay", `${.25 + delay / 1000 + (index % 4) * .14}s`);
    if (type === "note") {
      const direction = index % 2 ? 1 : -1;
      const endY = -72 - (index % 6) * 10;
      const quarterY = 26 + (endY - 26) * .25;
      const midY = 26 + (endY - 26) * .5;
      const threeQuarterY = 26 + (endY - 26) * .75;
      particle.style.setProperty("--note-x-start", `${direction * 2}px`);
      particle.style.setProperty("--note-x-quarter", `${-direction * 3}px`);
      particle.style.setProperty("--note-x-mid", `${direction * 4}px`);
      particle.style.setProperty("--note-x-three-quarter", `${-direction * 3}px`);
      particle.style.setProperty("--note-x-end", `${direction * 2}px`);
      particle.style.setProperty("--note-y-quarter", `${quarterY}px`);
      particle.style.setProperty("--note-y-mid", `${midY}px`);
      particle.style.setProperty("--note-y-three-quarter", `${threeQuarterY}px`);
      particle.style.setProperty("--note-y-end", `${endY}px`);
      particle.style.setProperty("--note-rotate-start", `${direction * -5}deg`);
      particle.style.setProperty("--note-rotate-quarter", `${direction * 3}deg`);
      particle.style.setProperty("--note-rotate-mid", `${direction * -3}deg`);
      particle.style.setProperty("--note-rotate-three-quarter", `${direction * 3}deg`);
      particle.style.setProperty("--note-rotate-end", `${direction * -2}deg`);
    }
    container.appendChild(particle);
  });
}

function prepareRankResultAnimation() {
  const overlay = document.getElementById("rankResultOverlay");
  if (!overlay) return;
  rankResultAnimationSequence++;
  if (rankResultTapHandler) {
    overlay.removeEventListener("click", rankResultTapHandler);
    rankResultTapHandler = null;
  }
  const fromRank = normalizeLvKbn(rankResultFrom).length;
  setRankResultBadge("rankResultFromBadge", "rankResultFromValue", fromRank);
  setRankResultBadge("rankResultToBadge", "rankResultValue", fromRank);
  overlay.classList.remove(
    "is-visible",
    "is-rank-burst",
    "is-rank-refreshing",
    "has-ranked-up",
    "is-complete",
    "is-finishing",
    "is-leaving"
  );
  setRankResultGauge(fromRank, fromRank / 4);
  createRankResultParticles();
}

async function triggerRankResultBurst(rank, isCurrent = () => true) {
  const overlay = document.getElementById("rankResultOverlay");
  if (!overlay) return false;
  const isConsecutiveRankUp = overlay.classList.contains("has-ranked-up");
  if (isConsecutiveRankUp) {
    overlay.classList.add("is-rank-refreshing");
    await waitRankResult(110);
    if (!isCurrent()) return false;
  }
  setRankResultBadge("rankResultToBadge", "rankResultValue", rank);
  overlay.style.setProperty("--rank-burst-color", rankResultColors[rank]);
  overlay.classList.add("has-ranked-up");
  if (isConsecutiveRankUp) {
    overlay.classList.remove("is-rank-refreshing");
  }
  overlay.classList.remove("is-rank-burst");
  overlay.offsetWidth;
  overlay.classList.add("is-rank-burst");
  await waitRankResult(1080);
  if (!isCurrent()) return false;
  overlay.classList.remove("is-rank-burst");
  return true;
}

async function playRankResultAnimation(onComplete) {
  const overlay = document.getElementById("rankResultOverlay");
  const fromRank = normalizeLvKbn(rankResultFrom).length;
  const finalRank = normalizeLvKbn(lvKbn).length;
  const addedCount = Math.max(0, finalRank - fromRank);

  if (!overlay || !addedCount) {
    startDeferredSelectionIntroPlayback();
    onComplete();
    return;
  }

  const animationSequence = ++rankResultAnimationSequence;
  const isCurrent = () => animationSequence === rankResultAnimationSequence;
  let isComplete = false;

  const markComplete = () => {
    if (isComplete) return;
    isComplete = true;
    overlay.classList.remove("is-rank-burst", "is-rank-refreshing");
    overlay.classList.add("is-complete");
  };

  const finish = () => {
    if (!isComplete || overlay.classList.contains("is-finishing")) return;
    overlay.classList.add("is-finishing");
    if (rankResultTapHandler) {
      overlay.removeEventListener("click", rankResultTapHandler);
      rankResultTapHandler = null;
    }
    startDeferredSelectionIntroPlayback();
    onComplete();
  };

  rankResultTapHandler = () => {
    if (isComplete) finish();
  };
  overlay.addEventListener("click", rankResultTapHandler);

  overlay.classList.add("is-visible");
  await waitRankResult(500);
  if (!isCurrent()) return;

  let gaugeProgress = fromRank / 4;
  for (let nextRank = fromRank + 1; nextRank <= finalRank; nextRank++) {
    const distance = 1 - gaugeProgress;
    const fillDuration = Math.max(420, Math.round(900 * distance));
    setRankResultGauge(nextRank - 1, gaugeProgress);
    await waitRankResult(80);
    if (!isCurrent()) return;
    setRankResultGauge(nextRank - 1, 1, fillDuration);
    await waitRankResult(fillDuration);
    if (!isCurrent()) return;
    // MAX到達後もゲージを止めず、ランクアップ演出と次のゲージを並行させる。
    const burstPromise = triggerRankResultBurst(nextRank, isCurrent);

    if (nextRank === 4) {
      // Lv4もほかのランクと同様に一度ゲージを0へ切り替え、
      // 紫のゲージを0からMAXまで一周させる。
      if (!await clearRankResultGauge(4, 190, isCurrent)) return;
      gaugeProgress = 0;

      const finalDuration = 900;
      setRankResultGauge(4, 1, finalDuration);
      const [, burstCompleted] = await Promise.all([
        waitRankResult(finalDuration + 80),
        burstPromise
      ]);
      if (!burstCompleted || !isCurrent()) return;
      gaugeProgress = 1;
      break;
    }

    if (!await clearRankResultGauge(nextRank, 190, isCurrent)) return;
    gaugeProgress = 0;

    if (nextRank === finalRank) {
      const finalProgress = finalRank / 4;
      const finalDuration = Math.max(430, Math.round(900 * finalProgress));
      setRankResultGauge(finalRank, finalProgress, finalDuration);
      const [, burstCompleted] = await Promise.all([
        waitRankResult(finalDuration + 80),
        burstPromise
      ]);
      if (!burstCompleted || !isCurrent()) return;
    }
  }

  markComplete();
}

function runRankResultPresentation(displayReady) {
  const viewport = document.getElementById("viewport");
  document.body.classList.add("event-rank-result");
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      document.body.classList.remove("event-rank-initializing");
      playRankResultAnimation(() => {
        rankResultPending = false;
        displayReady.then(() => {
          viewport.style.opacity = 1;
          fade?.classList.remove("show");
          const resultOverlay = document.getElementById("rankResultOverlay");
          requestAnimationFrame(() => {
            resultOverlay?.classList.add("is-leaving");
            setTimeout(() => {
              document.body.classList.remove("event-rank-result");
              resultOverlay?.classList.remove(
                "is-visible",
                "is-rank-burst",
                "has-ranked-up",
                "is-complete",
                "is-finishing",
                "is-leaving"
              );
            }, 580);
          });
        });
      });
    });
  });
}

function readSelectionParams() {
  const params = new URLSearchParams(location.search);
  const isEventSelectionHost = document.body.dataset.selectionHost === "event";
  // 統合後も、画面指定のないselect.htmlは旧selectと同じキャラクター選択から始める。
  // イベント終了後など①へ直接戻す箇所だけ、明示的にscreen=modeを付与する。
  const requestedScreen = (params.get("screen") || "character").trim();
  const requestedEvtId = (params.get("evtId") || "").trim();
  befEvtId = (params.get("befEvtId") || "").trim();
  const requestedChrId = (params.get("chrId") || "AK").trim();
  const requestedLevel = Number(params.get("level"));
  const requestedEvent = evtData.find(evt => evt.evtId === requestedEvtId);
  const previousEvent = evtData.find(evt => evt.evtId === befEvtId);
  initialEvtId = requestedEvent ? requestedEvent.evtId : "";

  autoFlg = params.get("autoFlg") || "0";
  lvKbn = normalizeLvKbn(params.get("LvKbn"));
  rankResultPending = params.get("rankResult") === "1";
  rankResultFrom = normalizeLvKbn(params.get("rankUpFrom"));
  if (rankResultPending) {
    const cleanUrl = new URL(location.href);
    cleanUrl.searchParams.delete("rankResult");
    cleanUrl.searchParams.delete("rankUpFrom");
    history.replaceState(null, "", cleanUrl.href);
  }
  chrId = chrList.includes(requestedChrId) ? requestedChrId : "AK";
  if (requestedEvent) chrId = requestedEvent.evtId.substring(0, 2);
  else if (previousEvent) chrId = previousEvent.evtId.substring(0, 2);

  if (requestedEvent) {
    selectedLevel = Number(requestedEvent.evtId.charAt(4)) || 1;
    selectedMode = requestedEvent.evtId.charAt(3);
    screen = "event";
  } else if (previousEvent) {
    previousEventLevel = Number(previousEvent.evtId.charAt(4)) || 0;
    screen = isEventSelectionHost ? "mode" : "character";
  } else if (requestedScreen === "mode") {
    // event画面の更新・履歴復元・再訪時は、前回イベントによる絞り込みをせず②へ戻す。
    previousEventLevel = 0;
    screen = "mode";
  }

  evtId = "";
  evtIdx = -1;
  tgtEvtData = null;
  chrIdx = chrList.indexOf(chrId);
}

function getCharacterLoopPath() {
  return getCharacterVideoSequence().loop;
}

function getCharacterVideoSequence() {
  const fileNoByMode = {
    S: "1",
    R: "2",
    C: "3"
  };
  // ①を経由して②へ進む場合は、前イベントのモードを引き継がない。
  const previousMode = screen === "character" ? "" : befEvtId.charAt(3);
  const fileNo = fileNoByMode[previousMode] || "0";
  const basePath = getChrDir(chrId) + "/00.選択/";
  return {
    intro: basePath + fileNo + "1.evt-A.mp4",
    loop: basePath + fileNo + "2.evt-L.mp4"
  };
}

function getEventLoopPath(evt) {
  return getEvtDir(evt) + "/01.evt-L.mp4";
}

function preloadImages() {
  const urls = chrList.map(getChrSelPath).concat(Object.values(modeIconPaths));
  return Promise.all(urls.map(url => new Promise(resolve => {
    const image = new Image();
    image.onload = resolve;
    image.onerror = resolve;
    image.src = url;
  })));
}

function swapBackground(src, direction = "left", animated = true) {
  if (!animated) {
    bgImg.src = src;
    bgImg.style.opacity = 1;
    bgImg.style.transform = "translate(-50%, -50%)";
    return;
  }

  bgImg.style.opacity = 0;
  setTimeout(() => {
    const offset = direction === "right" ? "60px" : "-60px";
    bgImg.style.transition = "none";
    bgImg.style.transform = `translate(calc(-50% + ${offset}), -50%)`;
    bgImg.src = src;
    bgImg.offsetHeight;
    bgImg.style.transition = "opacity .4s ease, transform .4s ease";
    requestAnimationFrame(() => {
      bgImg.style.opacity = 1;
      bgImg.style.transform = "translate(-50%, -50%)";
    });
  }, 160);
}

function showCharacter(animated = false, direction = "left") {
  const stage = document.getElementById("characterStage");
  const nameText = document.getElementById("characterNameText");
  clearTimeout(characterAnimationTimer);

  if (!animated) {
    nameText.textContent = characterNames[chrId];
    nameText.dataset.name = characterNames[chrId];
    swapBackground(getChrSelPath(chrId), direction, false);
    return;
  }

  stage.classList.remove("character-reveal");
  stage.classList.add("character-changing");
  bgImg.style.opacity = 0;
  characterAnimationTimer = setTimeout(() => {
    nameText.textContent = characterNames[chrId];
    nameText.dataset.name = characterNames[chrId];
    swapBackground(getChrSelPath(chrId), direction, true);
    stage.classList.remove("character-changing");
    stage.classList.add("character-reveal");
    setTimeout(() => stage.classList.remove("character-reveal"), 650);
  }, 260);
}

function preloadCharacterLoopVideo() {
  const src = getCharacterLoopPath();

  stopSelectionVideos();

  const sequence = selectVideoSequence;
  const video = selectVideo1;
  activeSelectVideo = selectVideo1;
  standbySelectVideo = selectVideo2;
  prepareSelectionVideo(video, src);
  video.currentTime = 0;
  video.style.display = "block";

  const warmup = () => {
    if (screen !== "character" || sequence !== selectVideoSequence) return;

    video.play().then(() => {
      if (screen !== "character" || sequence !== selectVideoSequence) return;

      const pauseAtFirstFrame = () => {
        if (screen !== "character" || sequence !== selectVideoSequence) return;
        video.pause();
        video.currentTime = 0;
      };

      if (typeof video.requestVideoFrameCallback === "function") {
        video.requestVideoFrameCallback(pauseAtFirstFrame);
      } else {
        requestAnimationFrame(pauseAtFirstFrame);
      }
    }).catch(() => {});
  };

  if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
    warmup();
  } else {
    video.addEventListener("loadeddata", warmup, { once: true });
  }
}

function animateCharacterCursor(step) {
  const cursor = document.querySelector(step < 0 ? ".characterCursor-left" : ".characterCursor-right");
  if (!cursor) return;
  cursor.classList.remove("cursor-activated");
  cursor.offsetHeight;
  cursor.classList.add("cursor-activated");
  setTimeout(() => {
    cursor.classList.remove("cursor-activated");
    const cursors = document.querySelectorAll(".characterCursor");
    cursors.forEach(item => { item.style.animation = "none"; });
    cursor.offsetHeight;
    requestAnimationFrame(() => cursors.forEach(item => { item.style.animation = ""; }));
  }, 360);
}

function changeCharacter(step) {
  animateCharacterCursor(step);
  chrIdx = (chrIdx + step + chrList.length) % chrList.length;
  chrId = chrList[chrIdx];
  lvKbn = "";
  showCharacter(true, step < 0 ? "right" : "left");

  // iOS Safariではvideo.load()が画像フェード中の描画も止めることがある。
  // 暗転→画像切替→再表示（約820ms）が完了してから動画を準備する。
  const preloadSequence = ++characterVideoPreloadSequence;
  setTimeout(() => {
    if (preloadSequence !== characterVideoPreloadSequence || screen !== "character") return;
    preloadCharacterLoopVideo();
  }, 900);
}

function setScreen(nextScreen, delayed = false, initialReady = null) {
  const viewport = document.getElementById("viewport");
  clearTimeout(screenTransitionTimer);
  const isModeToEvent = delayed && screen === "mode" && nextScreen === "event";
  const isEventToMode = delayed && screen === "event" && nextScreen === "mode";
  const isCharacterToEvent = delayed && screen === "character" && nextScreen === "mode";
  const isEventToCharacter = delayed && screen === "mode" && nextScreen === "character";
  const keepCardsStatic = delayed && (screen === "event" || nextScreen === "event");
  viewport.classList.toggle("character-to-event", isCharacterToEvent);
  viewport.classList.toggle("event-to-character", isEventToCharacter);
  viewport.classList.toggle("event-cards-static", keepCardsStatic);
  const useSafeScreenFade = isCharacterToEvent || isEventToCharacter;
  const fadeOutTime = isCharacterToEvent ? 1300 : (useSafeScreenFade ? 650 : 500);
  const fadeInWait = useSafeScreenFade ? 750 : 500;

  if (isModeToEvent) {
    // ②→①の終了待ち中に再度②へ進んだ場合、旧非表示状態を持ち越さない。
    viewport.classList.remove(
      "event-to-mode",
      "mode-return-preparing",
      "mode-return-visible",
      "event-cards-leaving",
      "returning-to-mode"
    );
    document.getElementById("selectControlArea").classList.remove("show");
    viewport.classList.add("screen-transitioning", "mode-to-event", "mode-buttons-leaving");

    screenTransitionTimer = setTimeout(() => {
      screen = "event";
      viewport.dataset.screen = screen;
      viewport.classList.add("event-revealing");
      showEventSelection(false);

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          viewport.classList.add("event-reveal-visible");
          viewport.classList.remove("mode-buttons-leaving");

          screenTransitionTimer = setTimeout(() => {
            viewport.classList.remove(
              "screen-transitioning",
              "mode-to-event",
              "event-revealing",
              "event-reveal-visible",
              "event-cards-static"
            );
          }, 450);
        });
      });
    }, 350);
    return;
  }

  if (isEventToMode) {
    // 同じ選択セッション内ではAとホームメッセージを一度だけ表示する。
    // ②→①では再初期化せず、切替済みのL動画をそのまま維持する。
    const restoreCommonVideo = false;
    viewport.classList.add("screen-transitioning", "event-to-mode");

    screenTransitionTimer = setTimeout(() => {
      screen = "mode";
      viewport.dataset.screen = screen;
      viewport.classList.add("mode-return-preparing");
      showModeSelection(() => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            viewport.classList.add("mode-return-visible");

            screenTransitionTimer = setTimeout(() => {
              viewport.classList.remove(
                "screen-transitioning",
                "event-to-mode",
                "mode-return-preparing",
                "mode-return-visible",
                "event-cards-static"
              );
            }, 500);
          });
        });
      }, restoreCommonVideo);
    }, 400);
    return;
  }

  const apply = (onReady = null) => {
    screen = nextScreen;
    viewport.dataset.screen = screen;
    document.body.classList.toggle("character-selection-screen", screen === "character");
    if (screen === "character") {
      showCharacter();
      preloadCharacterLoopVideo();
      if (onReady) onReady();
    } else if (screen === "mode") {
      showModeSelection(onReady);
    } else if (screen === "event") {
      showEventSelection(true, onReady);
    }
    requestAnimationFrame(() => viewport.classList.remove("screen-leaving"));
  };

  if (!delayed) {
    viewport.classList.remove(
      "character-to-event",
      "event-to-character",
      "event-cards-static"
    );
    return apply(initialReady);
  }
  viewport.classList.add("screen-transitioning");
  fade.classList.add("show");

  // 完全に黒くなってから画面を入れ替え、その後黒を解除する。
  screenTransitionTimer = setTimeout(() => {
    viewport.classList.add("screen-leaving");
    apply(() => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          viewport.classList.toggle("mode-black-reveal", isCharacterToEvent);
          fade.classList.remove("show");
          setTimeout(() => {
            viewport.classList.remove(
              "screen-transitioning",
              "character-to-event",
              "event-to-character",
              "event-cards-static",
              "mode-black-reveal"
            );
          }, fadeOutTime);
        });
      });
    });
  }, fadeInWait);
}

function confirmCharacter() {
  if (suppressCharacterClick) return;
  if (document.body.dataset.selectionHost !== "event") {
    if (isDeciding) return;
    isDeciding = true;
    fade.classList.add("show");
    setTimeout(() => {
      location.href = "./select.html?chrId=" + encodeURIComponent(chrId) +
        "&screen=mode&autoFlg=" + encodeURIComponent(autoFlg);
    }, 650);
    return;
  }
  befEvtId = "";
  previousEventLevel = 0;
  selectedMode = "";
  evtIdx = -1;
  tgtEvtData = null;
  setScreen("mode", true);
}

function updateFilteredEvents() {
  filteredEvtData = evtData
    .filter(evt =>
      evt.evtId.substring(0, 2) === chrId &&
      evt.evtId.charAt(3) === selectedMode
    )
    .sort((a, b) => Number(a.evtId.charAt(4)) - Number(b.evtId.charAt(4)));
}

function isEventLocked(evt) {
  if (!evt) return true;
  return Number(evt.evtId.charAt(4)) <= previousEventLevel;
}

function getModeLabel(mode) {
  if (mode === "S" && chrId === "FF") return "開拓";
  return modeLabels[mode] || "";
}

function getHomeMessageText(data) {
  if (!Array.isArray(data)) return "";
  const homeIndex = data.findIndex(item => item?.movId === "home");
  if (homeIndex < 0) return "";

  for (let index = homeIndex + 1; index < data.length; index++) {
    const item = data[index];
    if (item && Object.prototype.hasOwnProperty.call(item, "movId")) break;
    if (item?.msgId === "A" && Object.prototype.hasOwnProperty.call(item, "msgTxt")) {
      return String(item.msgTxt || "");
    }
  }
  return "";
}

function stopModeHomeTyping() {
  clearTimeout(modeHomeTypingTimer);
  modeHomeTypingTimer = null;
}

function typeModeHomeMessage(message) {
  const textElement = document.getElementById("modeHomeMessageText");
  if (!textElement) return;

  stopModeHomeTyping();
  textElement.innerHTML = "";
  const characters = Array.from(String(message || ""));
  let index = 0;

  const typeNext = () => {
    if (screen !== "mode" || index >= characters.length) return;
    const character = characters[index++];

    if (character === "　") {
      textElement.appendChild(document.createElement("br"));
    } else {
      textElement.appendChild(document.createTextNode(character));
    }

    const wait = character === "、" ? 40 : (character === "　" ? 60 : 10);
    modeHomeTypingTimer = setTimeout(typeNext, wait);
  };

  typeNext();
}

function setModeHomeMessageWidth(panel, message) {
  const lineLengths = String(message || "")
    .split("\u3000")
    .map(line => Array.from(line).length);
  const longestLine = Math.max(6, ...lineLengths);
  const widthWithSpacing = longestLine + Math.max(0, longestLine - 1) * 0.02;

  // Duo Aでは24文字を16pxのまま表示できないため、実際のフレーム内幅にだけ合わせる。
  // Duo Cなど十分な幅がある画面では基準の16pxをそのまま使う。
  const stage = panel.parentElement;
  const stageStyle = stage ? getComputedStyle(stage) : null;
  const stageHorizontalPadding = stageStyle
    ? (parseFloat(stageStyle.paddingLeft) || 0) + (parseFloat(stageStyle.paddingRight) || 0)
    : 0;
  const availablePanelWidth = Math.max(
    0,
    (stage?.clientWidth || document.getElementById("viewport")?.clientWidth || window.innerWidth) -
      stageHorizontalPadding
  );
  const panelHorizontalPadding = 28;
  const availableTextWidth = Math.max(0, availablePanelWidth - panelHorizontalPadding);
  const frameWidth = document.getElementById("viewport")?.clientWidth || availablePanelWidth;
  const responsiveBaseFontSize = Math.max(12, Math.min(16, frameWidth / 30));
  const fittedFontSize = Math.max(
    12,
    Math.min(responsiveBaseFontSize, availableTextWidth / widthWithSpacing)
  );

  panel.style.setProperty(
    "--mode-home-effective-font-size",
    `${fittedFontSize.toFixed(2)}px`
  );
  panel.style.setProperty("--mode-home-line-width", `${widthWithSpacing.toFixed(2)}em`);
}

function hideModeHomeMessage() {
  modeHomeLoadSequence++;
  clearTimeout(modeHomeShowTimer);
  modeHomeShowTimer = null;
  clearTimeout(modeHomeAutoHideTimer);
  modeHomeAutoHideTimer = null;
  stopModeHomeTyping();
  document.getElementById("modeHomeMessage")?.classList.remove("show");
}

async function showModeHomeMessage() {
  const panel = document.getElementById("modeHomeMessage");
  const textElement = document.getElementById("modeHomeMessageText");
  if (!panel || !textElement || !window.EventMedia?.loadMessageDataFromPath) return;

  const sequence = ++modeHomeLoadSequence;
  clearTimeout(modeHomeShowTimer);
  modeHomeShowTimer = null;
  stopModeHomeTyping();
  textElement.textContent = "";
  delete panel.dataset.message;
  panel.style.removeProperty("--mode-home-line-width");
  panel.style.removeProperty("--mode-home-effective-font-size");
  panel.classList.remove("show");

  let message = "";
  let messageLoaded = false;
  let showDelayElapsed = false;
  let typingStarted = false;

  const revealAndStartTypingWhenReady = () => {
    if (
      typingStarted ||
      !messageLoaded ||
      !showDelayElapsed ||
      screen !== "mode" ||
      sequence !== modeHomeLoadSequence
    ) {
      return;
    }
    setModeHomeMessageWidth(panel, message);
    panel.dataset.message = message;
    panel.classList.add("show");
    typingStarted = true;
    typeModeHomeMessage(message);
  };

  modeHomeShowTimer = setTimeout(() => {
    if (screen === "mode" && sequence === modeHomeLoadSequence) {
      showDelayElapsed = true;
      revealAndStartTypingWhenReady();
    }
  }, 300);

  const sourceEventId = String(befEvtId || "");
  const sourceEvent = evtData.find(evt => evt.evtId === sourceEventId);
  const messagePath = sourceEvent
    ? getMsgDataPath(sourceEvent)
    : getSelectionMsgDataPath(chrId);

  try {
    const data = await EventMedia.loadMessageDataFromPath(messagePath);
    message = getHomeMessageText(data);
  } catch (error) {
    message = "";
  }

  if (screen !== "mode" || sequence !== modeHomeLoadSequence) return;
  messageLoaded = true;
  revealAndStartTypingWhenReady();
}

function showModeSelection(onReady = null, restartCommonVideo = true) {
  clearTimeout(modeSelectionTimer);
  modeSelectionTimer = null;
  modeSelectionPending = false;
  document.getElementById("viewport").classList.remove("mode-choice-activating");
  document.querySelectorAll(".modeChoice.mode-pressed").forEach(button => {
    button.classList.remove("mode-pressed");
  });
  evtIdx = -1;
  evtId = "";
  tgtEvtData = null;
  document.getElementById("viewport").classList.remove("event-unselected");
  decideBtn.classList.add("disabled");
  updateEventLevelStatus();
  hideModeHomeMessage();

  document.querySelectorAll(".modeChoice").forEach(button => {
    const mode = button.dataset.mode;
    const hasEvent = evtData.some(evt =>
      evt.evtId.substring(0, 2) === chrId &&
      evt.evtId.charAt(3) === mode &&
      Number(evt.evtId.charAt(4)) > previousEventLevel
    );
    const label = button.querySelector(".modeChoiceLabel");
    if (label) label.textContent = getModeLabel(mode);
    button.classList.toggle("mode-empty", !hasEvent);
    button.disabled = !hasEvent;
    button.setAttribute("aria-disabled", String(!hasEvent));
  });

  bgImg.src = getChrSelPath(chrId);
  bgImg.style.opacity = 0;
  if (restartCommonVideo) {
    playSelectionIntroLoop(getCharacterVideoSequence(), onReady, rankResultPending);
  } else if (onReady) {
    onReady();
  }
}

function selectMode(mode) {
  const button = document.querySelector(`.modeChoice[data-mode="${mode}"]`);
  if (!button || button.disabled || modeSelectionPending) return;
  modeSelectionPending = true;
  button.classList.add("mode-pressed");
  document.getElementById("viewport").classList.add("mode-choice-activating");
  document.getElementById("selectControlArea").classList.remove("show");
  selectedMode = mode;
  initialEvtId = "";
  hideModeHomeMessage();
  modeSelectionTimer = setTimeout(() => {
    modeSelectionTimer = null;
    setScreen("event", true);
  }, SELECTION_PRESS_DELAY);
}

function updateLevelSelector() {
  levelValue.textContent = selectedLevel;
  levelSelector.dataset.level = selectedLevel;
  levelSelector.style.setProperty("--level-color", levelColors[selectedLevel]);
  levelSelector.style.setProperty("--level-edge-color", levelEdgeColors[selectedLevel]);
  levelSelector.setAttribute("aria-label", `特訓レベル${selectedLevel}。押すと次のレベル`);
}

function centerUnselectedCards() {
  const sidebar = document.getElementById("sidebar");
  const offset = Math.max(0, (sidebar.clientHeight - cardList.scrollHeight) / 2);
  cardList.style.transition = "none";
  cardList.style.transform = `translateY(${offset}px)`;
  cardList.offsetHeight;
  requestAnimationFrame(() => {
    cardList.style.transition = "";
  });
}

function createCards() {
  const viewport = document.getElementById("viewport");
  cardList.innerHTML = "";
  cardList.classList.toggle("single-card", filteredEvtData.length === 1);
  viewport.classList.add("event-unselected");
  viewport.classList.remove("event-locked-selection");
  decideBtn.classList.add("disabled");
  decideBtn.classList.remove("event-locked");

  if (!filteredEvtData.length) {
    const empty = document.createElement("div");
    empty.id = "emptyEvents";
    empty.textContent = `${getModeLabel(selectedMode)}のイベントはまだありません`;
    cardList.appendChild(empty);
    centerUnselectedCards();
    return;
  }

  filteredEvtData.forEach((data, index) => {
    const card = document.createElement("div");
    card.className = "card";
    const mode = data.evtId.charAt(3);
    const level = Number(data.evtId.charAt(4)) || 1;
    card.dataset.mode = mode;
    card.dataset.level = level;
    const locked = isEventLocked(data);
    card.classList.toggle("event-locked", locked);
    card.setAttribute("aria-disabled", String(locked));

    const inner = document.createElement("div");
    inner.className = "cardInner";

    const levelArea = document.createElement("div");
    levelArea.className = "eventLevelArea";
    const levelLabel = document.createElement("span");
    levelLabel.className = "eventLevelLabel";
    levelLabel.textContent = `${getModeLabel(mode)}Lv.`;
    levelLabel.dataset.label = levelLabel.textContent;
    const levelNumber = document.createElement("span");
    levelNumber.className = "eventLevelNumber";
    levelNumber.textContent = level;
    levelArea.append(levelLabel, levelNumber);

    const textArea = document.createElement("div");
    textArea.className = "eventTextArea";
    const title = document.createElement("span");
    title.className = "eventTitle";
    title.textContent = String(data.evtNm || "");
    const place = document.createElement("span");
    place.className = "eventPlace";
    place.textContent = String(data.plcNm || "");
    textArea.append(title, place);

    const lockIcon = document.createElement("img");
    lockIcon.className = "eventLockIcon";
    lockIcon.src = "../img/lock-icon-hd.png";
    lockIcon.alt = "";
    lockIcon.setAttribute("aria-hidden", "true");

    inner.append(levelArea, textArea, lockIcon);
    card.appendChild(inner);
    card.addEventListener("click", event => {
      event.stopPropagation();
      if (suppressEventCardClick) return;
      selectEvent(index);
    });
    cardList.appendChild(card);
  });
  cacheEventCardPositions();
  const firstAvailableIndex = filteredEvtData.findIndex(evt => !isEventLocked(evt));
  if (firstAvailableIndex >= 0) selectEvent(firstAvailableIndex, true);
  initialEvtId = "";
}

function cacheEventCardPositions() {
  const sidebar = document.getElementById("sidebar");
  const sidebarHeight = sidebar.clientHeight;
  eventCardCenterTransforms = Array.from(cardList.querySelectorAll(".card"), card =>
    Math.round(-(card.offsetTop - ((sidebarHeight - card.offsetHeight) / 2)))
  );
}

function selectEvent(index, instant = false) {
  if (evtIdx === index) return;
  evtIdx = index;
  tgtEvtData = filteredEvtData[index];
  evtId = tgtEvtData.evtId;
  const locked = isEventLocked(tgtEvtData);
  document.getElementById("viewport").classList.remove("event-unselected");
  document.getElementById("viewport").classList.toggle("event-locked-selection", locked);
  decideBtn.classList.toggle("event-locked", locked);
  decideBtn.classList.remove("disabled");
  decideBtn.setAttribute("aria-disabled", String(locked));

  const cards = document.querySelectorAll(".card");
  clearTimeout(eventCardAnimationTimer);
  if (!instant) cardList.classList.add("cards-animating");
  if (instant) {
    cardList.style.transition = "none";
    cards.forEach(card => {
      card.style.transition = "none";
      card.querySelector(".cardInner").style.transition = "none";
    });
  }
  cards.forEach((card, i) => card.classList.toggle("active", i === index));
  const activeCard = cards[index];
  if (activeCard) {
    const centerTransform = eventCardCenterTransforms[index];
    if (Number.isFinite(centerTransform)) {
      cardList.style.transform = `translateY(${centerTransform}px)`;
    }
  }

  clearTimeout(eventPlaybackPreloadTimer);
  // カードの選択状態を先に描画し、前の選択の本編プリロードを無効化する。
  invalidateEventPlaybackPreload();
  if (locked) {
    setTimeout(clearEventPlaybackPreloadVideos, 0);
    if (instant) {
      cardList.offsetHeight;
      requestAnimationFrame(() => {
        cardList.style.transition = "";
        cards.forEach(card => {
          card.style.transition = "";
          card.querySelector(".cardInner").style.transition = "";
        });
      });
    } else {
      eventCardAnimationTimer = setTimeout(() => {
        cardList.classList.remove("cards-animating");
      }, 380);
    }
    return;
  }
  const selectedEvent = tgtEvtData;
  const preloadDelay = instant ? 300 : 60;
  // 選択スタイルを2フレーム先に確定させてから、裏で動画を準備する。
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (screen !== "event" || tgtEvtData?.evtId !== selectedEvent.evtId) return;
    eventPlaybackPreloadTimer = setTimeout(() => {
      if (screen !== "event" || tgtEvtData?.evtId !== selectedEvent.evtId) return;
      preloadSelectedEventVideo(selectedEvent);
    }, preloadDelay);
  }));

  if (instant) {
    cardList.offsetHeight;
    requestAnimationFrame(() => {
      cardList.style.transition = "";
      cards.forEach(card => {
        card.style.transition = "";
        card.querySelector(".cardInner").style.transition = "";
      });
    });
  } else {
    eventCardAnimationTimer = setTimeout(() => {
      cardList.classList.remove("cards-animating");
    }, 380);
  }
}

function showSelectedEventVideo(evt) {
  const viewport = document.getElementById("viewport");
  const selectedEvtId = evt.evtId;
  clearTimeout(selectionChangeTimer);
  viewport.classList.add("screen-transitioning", "event-video-switching");
  bgFade.classList.add("show");

  selectionChangeTimer = setTimeout(() => {
    if (screen !== "event" || tgtEvtData?.evtId !== selectedEvtId) return;

    playSelectionLoop(getEventLoopPath(evt), () => {
      if (screen !== "event" || tgtEvtData?.evtId !== selectedEvtId) return;
      viewport.classList.remove("event-unselected");
      decideBtn.classList.remove("disabled");
      bgFade.classList.remove("show");
      setTimeout(() => {
        viewport.classList.remove("screen-transitioning", "event-video-switching");
      }, 500);
    });
  }, 500);
}

function preloadSelectedEventVideo(evt) {
  const src = getEventLoopPath(evt);
  if (selectPreloadVideo.dataset.src !== src) {
    selectPreloadVideo.pause();
    selectPreloadVideo.dataset.src = src;
    selectPreloadVideo.src = src;
    // 選択中はデコーダーを占有しないようメタデータだけ先読みする。
    selectPreloadVideo.preload = "metadata";
    selectPreloadVideo.load();
  }

  const preloadPlayback = () => {
    if (screen !== "event" || tgtEvtData?.evtId !== evt.evtId) return;
    preloadSelectedEventPlayback(evt);
  };
  if (typeof requestIdleCallback === "function") {
    requestIdleCallback(preloadPlayback, { timeout: 800 });
  } else {
    setTimeout(preloadPlayback, 120);
  }
}

function clearEventPlaybackPreloadVideos() {
  eventPlaybackPreloadVideos.forEach(video => {
    video.pause();
    video.removeAttribute("src");
    video.load();
    video.remove();
  });
  eventPlaybackPreloadVideos = [];
}

function invalidateEventPlaybackPreload() {
  eventPlaybackPreloadSequence++;
  eventPlaybackPreloadEventId = "";
  eventPlaybackPreloadPromise = null;
}

window.releaseEmbeddedEventPreloads = function (playingEvtId = "") {
  if (
    playingEvtId &&
    eventPlaybackPreloadEventId &&
    playingEvtId !== eventPlaybackPreloadEventId
  ) {
    return;
  }

  invalidateEventPlaybackPreload();
  clearEventPlaybackPreloadVideos();
  if (selectPreloadVideo) {
    selectPreloadVideo.pause();
    selectPreloadVideo.removeAttribute("src");
    delete selectPreloadVideo.dataset.src;
    selectPreloadVideo.load();
  }
};

function preloadSelectedEventPlayback(evt) {
  if (!evt?.evtId) return Promise.resolve();
  if (
    eventPlaybackPreloadEventId === evt.evtId &&
    eventPlaybackPreloadPromise
  ) {
    return eventPlaybackPreloadPromise;
  }

  const sequence = ++eventPlaybackPreloadSequence;
  eventPlaybackPreloadEventId = evt.evtId;

  const request = EventMedia.loadMessageData(evt).then(data => {
    if (sequence !== eventPlaybackPreloadSequence || tgtEvtData?.evtId !== evt.evtId) return;

    clearEventPlaybackPreloadVideos();
    eventPlaybackPreloadVideos = EventMedia.getFirstMovBlockMedia(evt, data).map(src => {
      const video = document.createElement("video");
      video.className = "selectPreloadMovie";
      video.muted = true;
      video.playsInline = true;
      video.preload = "metadata";
      video.src = src;
      video.load();
      document.getElementById("preloadImageStage").appendChild(video);
      return video;
    });
  }).catch(() => {
    // 読み込みに失敗しても、本編側の通常読み込みで再試行できるよう選択操作は止めない。
    if (sequence === eventPlaybackPreloadSequence) {
      eventPlaybackPreloadEventId = "";
      eventPlaybackPreloadPromise = null;
    }
  });
  eventPlaybackPreloadPromise = request;
  return request;
}

function enterEventPreview() {
  if (eventDecisionPending || !tgtEvtData || isEventLocked(tgtEvtData)) return;
  const viewport = document.getElementById("viewport");
  const previewEvtId = tgtEvtData.evtId;
  // ②でアイドル読込が始まる前に③へ進んだ場合も、ここで必ず本編の準備を始める。
  preloadSelectedEventPlayback(tgtEvtData);
  viewport.classList.remove("preview-controls-visible", "preview-button-visible");
  clearTimeout(selectionChangeTimer);
  clearTimeout(eventDecisionTimer);
  eventDecisionPending = true;
  decideBtn.classList.add("pressed");
  setTimeout(() => decideBtn.classList.remove("pressed"), 500);
  viewport.classList.add("decision-activating");

  eventDecisionTimer = setTimeout(() => {
    eventDecisionTimer = null;
    if (screen !== "event" || tgtEvtData?.evtId !== previewEvtId) {
      eventDecisionPending = false;
      viewport.classList.remove("decision-activating");
      decideBtn.classList.remove("pressed");
      return;
    }

    eventDecisionPending = false;
    viewport.classList.remove("decision-activating");
    viewport.classList.add("screen-transitioning", "decision-leaving");
    fade.classList.add("show");

    selectionChangeTimer = setTimeout(() => {
    screen = "preview";
    viewport.dataset.screen = screen;
    viewport.classList.remove("decision-leaving");
    const previewName = String(tgtEvtData.evtNm || "");
    const previewInitial = document.createElement("span");
    const previewRest = document.createElement("span");
    previewInitial.className = "previewEventNameInitial";
    previewRest.className = "previewEventNameRest";
    previewInitial.textContent = previewName.charAt(0);
    previewRest.textContent = previewName.slice(1);
    previewEventName.dataset.mode = tgtEvtData.evtId.charAt(3);
    previewEventName.replaceChildren(previewInitial, previewRest);
    selectionTitleText.textContent = tgtEvtData.plcNm || "";
    selectionTitleText.classList.remove("slide-in");
    selectionTitleText.offsetHeight;
    selectionTitleText.classList.add("slide-in");
    selectionTitleArea.classList.add("show");

    let videoReady = false;
    let placeHidden = false;

    const revealPreview = () => {
      if (
        !videoReady ||
        !placeHidden ||
        screen !== "preview" ||
        tgtEvtData?.evtId !== previewEvtId
      ) {
        return;
      }

      viewport.classList.add("preview-button-visible");
      fade.classList.remove("show");
      setTimeout(() => {
        if (screen === "preview" && tgtEvtData?.evtId === previewEvtId) {
          viewport.classList.add("preview-controls-visible");
        }
      }, 150);
      setTimeout(() => {
        if (screen !== "preview" || tgtEvtData?.evtId !== previewEvtId) return;
        viewport.classList.remove("screen-transitioning");
      }, 500);
    };

    playSelectionLoop(getEventLoopPath(tgtEvtData), () => {
      videoReady = true;
      revealPreview();
    });

    // 黒画面上で場所名を約1.5秒表示し、完全に消えてから映像を見せる。
    setTimeout(() => {
      if (screen !== "preview" || tgtEvtData?.evtId !== previewEvtId) return;
      selectionTitleArea.classList.remove("show");

      setTimeout(() => {
        placeHidden = true;
        revealPreview();
      }, PREVIEW_PLACE_FADE_TIME);
    }, PREVIEW_PLACE_DISPLAY_TIME);
    }, 500);
  }, SELECTION_PRESS_DELAY);
}

function returnToEventSelection() {
  const viewport = document.getElementById("viewport");
  viewport.classList.remove("preview-controls-visible", "preview-button-visible");
  viewport.classList.remove("decision-return-visible");
  viewport.classList.add("screen-transitioning", "returning-from-preview");
  fade.classList.add("show");

  clearTimeout(selectionChangeTimer);
  selectionChangeTimer = setTimeout(() => {
    screen = "event";
    viewport.dataset.screen = screen;
    previewEventName.replaceChildren();
    delete previewEventName.dataset.mode;
    selectionTitleArea.classList.remove("show");
    playSelectionLoop(getCharacterLoopPath(), () => {
      fade.classList.remove("show");
      setTimeout(() => {
        if (screen === "event") viewport.classList.add("decision-return-visible");
      }, 100);
      setTimeout(() => {
        viewport.classList.remove(
          "screen-transitioning",
          "returning-from-preview",
          "decision-return-visible"
        );
      }, 600);
    });
  }, 500);
}

function showPlaceAndEventVideo(evt) {
  // 旧呼び出しとの互換用。場所名と動画切替は③への遷移時だけ行う。
  if (!evt) return;
  selectionTitleText.textContent = evt.plcNm || "";
}

function prepareSelectionVideo(video, src) {
  if (video.dataset.src === src) return;
  video.pause();
  delete video.dataset.loopWarmed;
  video.dataset.src = src;
  video.src = src;
  video.preload = "auto";
  video.load();
}

function showSelectionVideoImmediately(video) {
  // Chromeではopacity遷移の終了時にvideoレイヤーが再合成され、
  // object-fitの丸め位置が数px変わることがある。初回表示は外側の
  // 黒フェードで隠れるため、動画自身は遷移させずに表示する。
  video.style.transitionDuration = "0ms";
  video.classList.add("show");
  requestAnimationFrame(() => requestAnimationFrame(() => {
    video.style.transitionDuration = "";
  }));
}

function startDeferredSelectionIntroPlayback() {
  const start = deferredSelectionIntroStart;
  deferredSelectionIntroStart = null;
  if (start) start();
}

function playSelectionIntroLoop(paths, onReady = null, deferPlayback = false) {
  const sequence = ++selectVideoSequence;
  if (!deferPlayback) deferredSelectionIntroStart = null;
  selectLoopWatching = false;
  const introVideo = activeSelectVideo;
  const loopVideo = standbySelectVideo;

  [introVideo, loopVideo].forEach(video => {
    video.pause();
    video.classList.remove("show", "front");
    video.style.display = "none";
    video.style.transitionDuration = "";
  });

  prepareSelectionVideo(introVideo, paths.intro);
  prepareSelectionVideo(loopVideo, paths.loop);
  introVideo.currentTime = 0;
  loopVideo.currentTime = 0;
  introVideo.style.display = "block";
  introVideo.classList.add("front");

  let readyNotified = false;
  let loopStarted = false;
  const notifyReady = () => {
    if (readyNotified) return;
    readyNotified = true;
    if (onReady) onReady();
  };

  const notifyReadyAfterFirstFrame = () => {
    if (typeof introVideo.requestVideoFrameCallback === "function") {
      introVideo.requestVideoFrameCallback(() => {
        if (sequence === selectVideoSequence) notifyReady();
      });
    } else {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (sequence === selectVideoSequence) notifyReady();
      }));
    }
  };

  const startLoop = () => {
    if (loopStarted || sequence !== selectVideoSequence) return;
    loopStarted = true;
    loopVideo.currentTime = 0;
    loopVideo.style.display = "block";
    introVideo.classList.remove("front");
    loopVideo.classList.add("front");

    const revealLoop = () => {
      if (sequence !== selectVideoSequence) return;
      loopVideo.classList.add("show");
      activeSelectVideo = loopVideo;
      standbySelectVideo = introVideo;
      notifyReady();

      // LをAの上へフェード表示し、切替が完了してからAを片付ける。
      setTimeout(() => {
        if (sequence !== selectVideoSequence) return;
        introVideo.classList.remove("show", "front");
        introVideo.pause();
        introVideo.style.display = "none";
        prepareSelectionVideo(standbySelectVideo, paths.loop);
        standbySelectVideo.currentTime = 0;
        watchSelectionLoop(paths.loop, sequence);
      }, SELECTION_VIDEO_FADE_TIME);
    };

    loopVideo.play().then(() => {
      // play()解決直後ではなく、L動画の最初のフレームが描画可能になってからAを隠す。
      if (typeof loopVideo.requestVideoFrameCallback === "function") {
        loopVideo.requestVideoFrameCallback(revealLoop);
      } else {
        requestAnimationFrame(() => requestAnimationFrame(revealLoop));
      }
    }).catch(() => {
      loopStarted = false;
      setTimeout(startLoop, 200);
    });
  };

  const startIntro = () => {
    if (sequence !== selectVideoSequence) return;
    introVideo.play().then(() => {
      if (sequence !== selectVideoSequence) return;
      showSelectionVideoImmediately(introVideo);
      showModeHomeMessage();
      clearTimeout(modeHomeAutoHideTimer);
      modeHomeAutoHideTimer = setTimeout(() => {
        if (sequence === selectVideoSequence) hideModeHomeMessage();
      }, 5000);
      notifyReadyAfterFirstFrame();

      const watchIntroEnd = () => {
        if (sequence !== selectVideoSequence || loopStarted) return;
        if (
          introVideo.duration &&
          introVideo.duration - introVideo.currentTime <= SELECTION_ACTION_SWITCH_BEFORE
        ) {
          startLoop();
          return;
        }
        requestAnimationFrame(watchIntroEnd);
      };
      requestAnimationFrame(watchIntroEnd);
    }).catch(() => setTimeout(startIntro, 200));
  };

  introVideo.addEventListener("ended", startLoop, { once: true });
  introVideo.addEventListener("error", startLoop, { once: true });

  const requestIntroStart = () => {
    if (sequence !== selectVideoSequence) return;
    if (introVideo.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) startIntro();
    else introVideo.addEventListener("canplay", startIntro, { once: true });
  };

  if (deferPlayback) deferredSelectionIntroStart = requestIntroStart;
  else requestIntroStart();
}

function playSelectionLoop(src, onReady = null) {
  const sequence = ++selectVideoSequence;
  selectLoopWatching = false;
  const first = activeSelectVideo;
  const second = standbySelectVideo;
  [first, second].forEach(video => {
    video.pause();
    video.classList.remove("show", "front");
    video.style.display = "none";
    video.style.transitionDuration = "";
  });
  prepareSelectionVideo(first, src);
  prepareSelectionVideo(second, src);
  first.currentTime = 0;
  second.currentTime = 0;
  first.style.display = "block";
  first.classList.add("front");

  let playPending = false;
  let retryCount = 0;
  let readyNotified = false;

  const notifyReady = () => {
    if (readyNotified) return;
    readyNotified = true;
    if (onReady) onReady();
  };

  const notifyReadyAfterFirstFrame = () => {
    if (typeof first.requestVideoFrameCallback === "function") {
      first.requestVideoFrameCallback(() => {
        if (sequence === selectVideoSequence) notifyReady();
      });
      return;
    }

    // requestVideoFrameCallback非対応環境では、play成功後に2描画待ってから公開する。
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (sequence === selectVideoSequence) notifyReady();
      });
    });
  };

  const start = () => {
    if (sequence !== selectVideoSequence || playPending) return;
    playPending = true;
    first.play().then(() => {
      playPending = false;
      if (sequence !== selectVideoSequence) return;
      showSelectionVideoImmediately(first);
      notifyReadyAfterFirstFrame();
      watchSelectionLoop(src, sequence);
    }).catch(() => {
      playPending = false;
      if (sequence !== selectVideoSequence || retryCount >= 12) return;
      retryCount++;
      setTimeout(start, 200);
    });
  };

  first.addEventListener("error", () => {
    if (sequence !== selectVideoSequence) return;
    notifyReady();
    bgFade.classList.remove("show");
  }, { once: true });

  if (first.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) start();
  else first.addEventListener("canplay", start, { once: true });
}

function watchSelectionLoop(src, sequence) {
  selectLoopWatching = true;
  const watch = () => {
    if (!selectLoopWatching || sequence !== selectVideoSequence) return;
    if (!activeSelectVideo.duration) return requestAnimationFrame(watch);
    if (
      activeSelectVideo.duration - activeSelectVideo.currentTime <=
      SELECTION_LOOP_PREPARE_BEFORE
    ) {
      switchSelectionLoop(src, sequence);
      return;
    }
    requestAnimationFrame(watch);
  };
  watch();
}

function warmupSelectionLoopVideo(video, sequence) {
  const warmup = () => {
    if (sequence !== selectVideoSequence || video.dataset.loopWarmed === "1") return;
    video.dataset.loopWarmed = "1";
    const previousDisplay = video.style.display;
    video.style.display = "block";

    video.play().then(() => {
      const pauseAtFirstFrame = () => {
        if (sequence !== selectVideoSequence || video.classList.contains("show")) return;
        video.pause();
        video.currentTime = 0;
        video.style.display = previousDisplay;
      };
      if (typeof video.requestVideoFrameCallback === "function") {
        video.requestVideoFrameCallback(pauseAtFirstFrame);
      } else {
        requestAnimationFrame(() => requestAnimationFrame(pauseAtFirstFrame));
      }
    }).catch(() => {
      delete video.dataset.loopWarmed;
      video.style.display = previousDisplay;
    });
  };

  if (video.seeking) video.addEventListener("seeked", warmup, { once: true });
  else if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) warmup();
  else video.addEventListener("loadeddata", warmup, { once: true });
}

function switchSelectionLoop(src, sequence) {
  const current = activeSelectVideo;
  const next = standbySelectVideo;
  let revealed = false;
  let restartRequested = false;
  let retryCount = 0;
  next.currentTime = 0;
  next.style.display = "block";
  next.style.transitionDuration = `${SELECTION_LOOP_FADE_TIME}ms`;
  current.classList.remove("front");
  next.classList.add("front");

  const showNext = () => {
    if (revealed || sequence !== selectVideoSequence) return;
    revealed = true;
    next.classList.add("show");
    setTimeout(() => {
      if (sequence !== selectVideoSequence) return;
      current.classList.remove("show", "front");
      current.pause();
      current.currentTime = 0;
      current.style.display = "none";
      delete current.dataset.loopWarmed;
      warmupSelectionLoopVideo(current, sequence);
      activeSelectVideo = next;
      standbySelectVideo = current;
      next.style.transitionDuration = "";
      selectLoopWatching = false;
      watchSelectionLoop(src, sequence);
    }, SELECTION_LOOP_FADE_TIME);
  };

  const restartAtLoopHead = () => {
    if (restartRequested || revealed || sequence !== selectVideoSequence) return;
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
    if (revealed || sequence !== selectVideoSequence) return;
    const remain = current.duration - current.currentTime;
    if (remain > SELECTION_LOOP_SWITCH_BEFORE) {
      requestAnimationFrame(revealNextFrame);
      return;
    }
    restartAtLoopHead();
  };

  const attemptPlay = () => {
    if (revealed || sequence !== selectVideoSequence) return;
    next.play().then(() => {
      if (sequence !== selectVideoSequence) {
        next.pause();
        return;
      }
      if (typeof next.requestVideoFrameCallback === "function") {
        next.requestVideoFrameCallback(revealNextFrame);
      } else {
        requestAnimationFrame(() => requestAnimationFrame(revealNextFrame));
      }
    }).catch(() => {
      if (sequence !== selectVideoSequence || retryCount >= 10) return;
      retryCount++;
      setTimeout(attemptPlay, 100);
    });
  };

  attemptPlay();
}

function stopSelectionVideos() {
  selectLoopWatching = false;
  deferredSelectionIntroStart = null;
  selectVideoSequence++;
  [selectVideo1, selectVideo2].forEach(video => {
    video.pause();
    video.classList.remove("show", "front");
    video.style.display = "none";
    video.style.transitionDuration = "";
  });
}

function showEventSelection(restartCommonVideo = true, onVideoReady = null) {
  clearTimeout(eventDecisionTimer);
  eventDecisionTimer = null;
  eventDecisionPending = false;
  document.getElementById("viewport").classList.remove("decision-activating");
  decideBtn.classList.remove("pressed");
  evtIdx = -1;
  evtId = "";
  tgtEvtData = null;
  updateEventLevelStatus();
  updateFilteredEvents();
  updateDecideButton();
  createCards();
  bgImg.src = getChrSelPath(chrId);
  // 選択動画が遅れても①のキャラクター画像を見せず、黒背景を維持する。
  bgImg.style.opacity = 0;
  if (restartCommonVideo) {
    playSelectionLoop(getCharacterLoopPath(), onVideoReady);
  } else if (onVideoReady) {
    onVideoReady();
  }
}

function changeLevel() {
  if (cardList.classList.contains("cards-switching")) return;

  clearTimeout(levelSwitchTimer);
  cardList.classList.add("cards-switching");

  levelSwitchTimer = setTimeout(() => {
    selectedLevel = selectedLevel >= 4 ? 1 : selectedLevel + 1;
    showEventSelection(false);

    // 非表示中にカードと選択位置を確定してから表示する。
    cardList.offsetHeight;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => cardList.classList.remove("cards-switching"));
    });
  }, 220);
}

function goBackSelection() {
  if (screen === "preview") {
    returnToEventSelection();
  } else if (screen === "event") {
    setScreen("mode", true);
  } else if (screen === "mode") {
    setScreen("character", true);
  }
}

function updateDecideButton() {
  decideBtn.classList.toggle("decideBtn-hs", chrId === "FF");
  decideBtn.classList.toggle("decideBtn-ps", chrId !== "FF");
}

function goToEvent() {
  if (isDeciding || !tgtEvtData || isEventLocked(tgtEvtData)) return;
  if (
    document.body.dataset.selectionHost !== "event" ||
    typeof window.startEmbeddedEventPlayback !== "function"
  ) {
    return;
  }

  isDeciding = true;
  const viewport = document.getElementById("viewport");
  viewport.classList.add("preview-starting");
  document.body.classList.add("preview-starting");
  decideBtn.classList.add("pressed", "disabled");
  // ボタン発光と青い拡散光の後、黒フェードで本編へつなぐ。
  setTimeout(() => {
    document.body.classList.add("event-start-leaving");
    document.body.classList.add("event-rank-hidden");
    fade.classList.add("show");
  }, 1900);
  setTimeout(() => {
    document.body.classList.add("preview-black-transition");
  }, 2000);
  setTimeout(() => {
    document.body.classList.add("event-rank-cutover");
    stopSelectionVideos();
    eventPlaybackPreloadVideos.forEach(video => video.pause());
    window.startEmbeddedEventPlayback(
      tgtEvtData.evtId,
      autoFlg,
      getPreviewLvKbn(tgtEvtData),
      normalizeLvKbn(lvKbn)
    );
    document.body.classList.remove("preview-starting", "preview-black-transition");
  }, 2200);
}

function handleDecision() {
  if (decideBtn.classList.contains("disabled")) return;
  if (decideBtn.classList.contains("event-locked")) {
    decideBtn.classList.remove("locked-feedback");
    decideBtn.offsetWidth;
    decideBtn.classList.add("locked-feedback");
    decideBtn.addEventListener("animationend", () => {
      decideBtn.classList.remove("locked-feedback");
    }, { once: true });
    return;
  }
  if (screen === "event") {
    enterEventPreview();
  } else if (screen === "preview") {
    goToEvent();
  }
}

function bindInteractions() {
  const viewport = document.getElementById("viewport");
  const selectControlArea = document.getElementById("selectControlArea");
  viewport.addEventListener("touchstart", event => {
    if (event.target.closest("button") || (screen !== "event" && event.target.closest(".card"))) return;
    isDragging = true;
    startX = event.touches[0].clientX;
    startY = event.touches[0].clientY;
  }, { passive: true });
  viewport.addEventListener("touchend", event => {
    if (!isDragging) return;
    isDragging = false;
    const dx = event.changedTouches[0].clientX - startX;
    const dy = event.changedTouches[0].clientY - startY;
    if (screen === "mode" && Math.abs(dx) > 80 && Math.abs(dx) > Math.abs(dy)) {
      selectControlArea.classList.toggle("show", dx < 0);
    } else if (screen === "event" && Math.abs(dy) > 45 && Math.abs(dy) > Math.abs(dx)) {
      const nextIndex = Math.max(
        0,
        Math.min(filteredEvtData.length - 1, evtIdx + (dy < 0 ? 1 : -1))
      );
      if (nextIndex !== evtIdx) selectEvent(nextIndex);
      suppressEventCardClick = true;
      setTimeout(() => { suppressEventCardClick = false; }, 400);
    } else if (screen === "character" && Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
      changeCharacter(dx < 0 ? 1 : -1);
      suppressCharacterClick = true;
      setTimeout(() => { suppressCharacterClick = false; }, 350);
    }
  }, { passive: true });
  document.getElementById("characterStage").addEventListener("click", confirmCharacter);
  document.querySelectorAll(".characterCursor").forEach(cursor => {
    cursor.addEventListener("click", event => {
      event.stopPropagation();
      changeCharacter(Number(cursor.dataset.step));
    });
  });
  document.querySelectorAll(".modeChoice").forEach(button => {
    button.addEventListener("click", event => {
      event.stopPropagation();
      selectMode(button.dataset.mode);
    });
  });
  document.getElementById("backBtn").addEventListener("click", event => {
    event.stopPropagation();
    goBackSelection();
  });
  document.getElementById("previewTapPrompt").addEventListener("click", event => {
    event.stopPropagation();
    if (screen === "preview") goToEvent();
  });
  document.getElementById("selectTitleBtn").addEventListener("click", event => {
    event.stopPropagation();
    selectControlArea.classList.remove("show");
    if (document.body.dataset.selectionHost === "event") {
      location.href = "./select.html?chrId=" + encodeURIComponent(chrId);
      return;
    }
    setScreen("character", true);
  });
  decideBtn.addEventListener("click", handleDecision);
}

function hasPendingEventPlaybackEntry() {
  if (document.body.dataset.selectionHost !== "event") return false;

  const params = new URLSearchParams(location.search);
  return Boolean((params.get("debugMovId") || "").trim());
}

function bindCharacterSelectionInteractions() {
  const viewport = document.getElementById("viewport");
  viewport.addEventListener("touchstart", event => {
    isDragging = true;
    startX = event.touches[0].clientX;
    startY = event.touches[0].clientY;
  }, { passive: true });
  viewport.addEventListener("touchend", event => {
    if (!isDragging) return;
    isDragging = false;
    const dx = event.changedTouches[0].clientX - startX;
    const dy = event.changedTouches[0].clientY - startY;
    if (Math.abs(dx) <= 40 || Math.abs(dx) <= Math.abs(dy)) return;
    changeCharacter(dx < 0 ? 1 : -1);
    suppressCharacterClick = true;
    setTimeout(() => { suppressCharacterClick = false; }, 350);
  }, { passive: true });

  document.getElementById("characterStage").addEventListener("click", confirmCharacter);
  document.querySelectorAll(".characterCursor").forEach(cursor => {
    cursor.addEventListener("click", event => {
      event.stopPropagation();
      changeCharacter(Number(cursor.dataset.step));
    });
  });
}

function initializeCharacterSelection() {
  const params = new URLSearchParams(location.search);
  const requestedChrId = (params.get("chrId") || "AK").trim();
  chrId = chrList.includes(requestedChrId) ? requestedChrId : "AK";
  chrIdx = chrList.indexOf(chrId);
  autoFlg = params.get("autoFlg") || "0";
  lvKbn = normalizeLvKbn(params.get("LvKbn"));
  screen = "character";

  const viewport = document.getElementById("viewport");
  viewport.dataset.screen = screen;
  bindCharacterSelectionInteractions();
  showCharacter();
  preloadCharacterLoopVideo();

  Promise.all(chrList.map(id => new Promise(resolve => {
    const image = new Image();
    image.onload = resolve;
    image.onerror = resolve;
    image.src = getChrSelPath(id);
  }))).then(() => { viewport.style.opacity = 1; });
}

window.returnFromEmbeddedEventPlayback = function (options = {}) {
  const viewport = document.getElementById("viewport");
  const completedEventId = String(options.befEvtId || "");
  const completedEvent = evtData.find(evt => evt.evtId === completedEventId);
  const hasRankResult = options.rankResultFrom !== undefined;

  befEvtId = completedEventId;
  previousEventLevel = completedEvent ? Number(completedEvent.evtId.charAt(4)) || 0 : 0;
  lvKbn = normalizeLvKbn(options.lvKbn);
  rankResultFrom = hasRankResult ? normalizeLvKbn(options.rankResultFrom) : "";
  rankResultPending = hasRankResult;
  initialEvtId = "";
  selectedMode = "";
  evtId = "";
  evtIdx = -1;
  tgtEvtData = null;
  isDeciding = false;

  // 再読込せずに戻るため、③・④で付与した一時状態を明示的に破棄する。
  clearTimeout(screenTransitionTimer);
  clearTimeout(eventPlaybackPreloadTimer);
  window.releaseEmbeddedEventPreloads();
  stopSelectionVideos();
  viewport.style.opacity = 0;
  viewport.classList.remove(
    "preview-starting",
    "screen-transitioning",
    "screen-leaving",
    "mode-to-event",
    "event-revealing",
    "event-reveal-visible",
    "mode-buttons-leaving",
    "event-cards-static"
  );
  document.body.classList.remove(
    "event-playback",
    "preview-starting",
    "preview-black-transition",
    "event-start-leaving",
    "event-rank-cutover",
    "event-rank-hidden"
  );
  document.body.classList.toggle("event-rank-initializing", hasRankResult);
  decideBtn.classList.remove("pressed");
  document.getElementById("fade")?.classList.remove("show", "fade-white");

  const nextUrl = new URL(location.href);
  nextUrl.search = "";
  nextUrl.searchParams.set("chrId", chrId);
  nextUrl.searchParams.set("screen", "mode");
  nextUrl.searchParams.set("autoFlg", autoFlg);
  nextUrl.searchParams.set("LvKbn", lvKbn);
  if (completedEventId) nextUrl.searchParams.set("befEvtId", completedEventId);
  history.replaceState(null, "", nextUrl.href);

  let modeReadyResolve;
  const modeReady = new Promise(resolve => { modeReadyResolve = resolve; });
  setScreen("mode", false, modeReadyResolve);

  if (hasRankResult) {
    prepareRankResultAnimation();
    runRankResultPresentation(modeReady);
    return;
  }

  modeReady.then(() => {
    viewport.style.opacity = 1;
    fade.classList.remove("show");
  });
};

window.addEventListener("load", () => {
  // 同じselect.htmlで本編を開始する場合、背後の選択動画を起動して帯域を競合させない。
  if (hasPendingEventPlaybackEntry()) return;

  bgImg = document.getElementById("bgImg");
  bgFade = document.getElementById("bgFade");
  fade = document.getElementById("selectionFade");
  selectVideo1 = document.getElementById("selectVideo1");
  selectVideo2 = document.getElementById("selectVideo2");
  activeSelectVideo = selectVideo1;
  standbySelectVideo = selectVideo2;

  if (document.body.dataset.selectionHost !== "event") {
    initializeCharacterSelection();
    return;
  }

  cardList = document.getElementById("cardList");
  decideBtn = document.getElementById("decideBtn");
  levelSelector = document.getElementById("levelSelector");
  levelValue = document.getElementById("levelValue");
  selectionTitleArea = document.getElementById("selectionTitleArea");
  selectionTitleText = document.getElementById("selectionTitleText");
  previewEventName = document.getElementById("previewEventName");
  selectPreloadVideo = document.getElementById("selectPreloadVideo");
  readSelectionParams();
  bindInteractions();
  let initialVideoReadyResolve;
  const initialVideoReady = new Promise(resolve => {
    initialVideoReadyResolve = resolve;
  });
  let initialVideoReadyDone = false;
  const notifyInitialVideoReady = () => {
    if (initialVideoReadyDone) return;
    initialVideoReadyDone = true;
    initialVideoReadyResolve();
  };
  setScreen(screen, false, notifyInitialVideoReady);
  if (rankResultPending) prepareRankResultAnimation();
  const preloadPromise = preloadImages();
  const initialDisplayReady = Promise.all([preloadPromise, initialVideoReady]);
  const viewport = document.getElementById("viewport");
  if (rankResultPending) {
    // ランク演出は画像読込を待たず、ページ遷移直後の黒画面上で開始する。
    runRankResultPresentation(initialDisplayReady);
  } else {
    initialDisplayReady.then(() => {
      viewport.style.opacity = 1;
      requestAnimationFrame(() => {
        document.body.classList.remove("event-rank-initializing");
      });
    });
  }
});

})();
