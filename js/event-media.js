(function (global) {
  "use strict";

  const messageCache = new Map();
  let loadQueue = Promise.resolve();

  function cloneMessageData(data) {
    if (!Array.isArray(data)) return data;
    return data.map(item => ({ ...item }));
  }

  function loadMessageScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      // 読込失敗時に直前のイベントデータを誤って再利用しない。
      delete global.msgData;
      script.src = src;
      script.async = true;
      script.onload = () => {
        const sourceData = global.msgData;
        delete global.msgData;
        script.remove();
        if (!Array.isArray(sourceData)) {
          reject(new Error("Message data was not defined: " + script.src));
          return;
        }
        resolve(cloneMessageData(sourceData));
      };
      script.onerror = () => {
        delete global.msgData;
        script.remove();
        reject(new Error("Failed to load event message data: " + script.src));
      };
      document.body.appendChild(script);
    });
  }

  function loadMessageDataFromPath(src) {
    if (!src) return Promise.resolve(null);
    if (messageCache.has(src)) return messageCache.get(src);

    // msgDat.jsはwindow.msgDataへ代入する形式なので、複数イベントの同時読込を直列化する。
    const request = loadQueue
      .catch(() => {})
      .then(() => loadMessageScript(src));
    loadQueue = request;
    messageCache.set(src, request);
    request.catch(() => messageCache.delete(src));
    return request;
  }

  function loadEventMessageData(evt) {
    if (!evt?.evtId) return Promise.resolve(null);
    return loadMessageDataFromPath(getMsgDataPath(evt));
  }

  function getFirstMovBlockMedia(evt, data) {
    if (!Array.isArray(data)) return [];

    const movIndex = data.findIndex(item =>
      item && (item.movId === "evt1" || item.movId === "evt2")
    );
    if (movIndex < 0) return [];

    const movId = data[movIndex].movId;
    const urls = [];
    let sequenceNo = 0;
    let previousVideoType = "";
    let hasExplicitActionMessage = false;

    if (["S", "E"].includes(data[movIndex + 1]?.msgId)) {
      // S/Eは連番1を背景動画として使用し、本編動画は連番2から始める。
      // E専用の41.evt-Bの存在確認とフォールバックは再生時に行う。
      urls.push(getEvtDir(evt) + "/11.evt-B.mp4");
      sequenceNo = 1;
    }

    for (let index = movIndex + 1; index < data.length; index++) {
      const item = data[index];
      if (!item || Object.prototype.hasOwnProperty.call(item, "movId")) break;

      let videoType = item.msgId;
      if (item.msgId === "S") {
        videoType = "A";
      } else if (item.msgId === "E") {
        videoType = "L";
      } else if (item.msgId === "W" && !hasExplicitActionMessage) {
        videoType = "A";
      }

      if (videoType === "A" || videoType === "L") {
        const sequenceType = item.msgId === "W" && videoType === "A"
          ? "W"
          : videoType;
        if (sequenceType !== previousVideoType) sequenceNo++;
        const src = getMoviePath(evt, movId, sequenceNo, videoType);
        if (!urls.includes(src)) urls.push(src);
        previousVideoType = sequenceType;
        if (["A", "S"].includes(item.msgId)) hasExplicitActionMessage = true;
      } else {
        previousVideoType = "";
      }
    }

    return urls;
  }

  global.EventMedia = {
    loadMessageData: loadEventMessageData,
    loadMessageDataFromPath,
    getFirstMovBlockMedia
  };
})(window);
