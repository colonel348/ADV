(function (global) {
  "use strict";

  const messageCache = new Map();
  let loadQueue = Promise.resolve();

  function cloneMessageData(data) {
    if (!Array.isArray(data)) return data;
    return data.map(item => ({ ...item }));
  }

  function expandDividedActionMessages(data) {
    if (!Array.isArray(data)) return data;

    return data.flatMap(item => {
      const dividerNo = Number.parseInt(String(item?.msgDiv || ""), 10);
      if (
        item?.msgId !== "A" ||
        ![1, 2].includes(dividerNo) ||
        !Object.prototype.hasOwnProperty.call(item, "msgTxt")
      ) {
        return [item];
      }

      const text = String(item.msgTxt || "");
      let dividerIndex = -1;
      for (let count = 0; count < dividerNo; count++) {
        dividerIndex = text.indexOf("　", dividerIndex + 1);
        if (dividerIndex < 0) return [item];
      }

      const firstText = text.slice(0, dividerIndex).trim();
      const secondText = text.slice(dividerIndex + 1).trim();
      if (!firstText || !secondText) return [item];

      const dividedItem = { ...item };
      delete dividedItem.msgDiv;
      return [
        { ...dividedItem, msgTxt: firstText },
        { ...dividedItem, msgTxt: secondText }
      ];
    });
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

  // 後続動画はデコーダーを使わず1本ずつ取得する。完了したものだけ
  // Blob URLに切り替えるため、途中の取得失敗は通常再生に影響しない。
  function createVideoPrefetcher(maxBytes = 128 * 1024 * 1024) {
    const cache = new Map();
    const failed = new Set();
    let queue = [];
    let bytes = 0;
    let enabled = false;
    let disposed = false;
    let pending = null;

    async function pump() {
      if (!enabled || disposed || pending) return;
      const src = queue.find(url => !cache.has(url) && !failed.has(url));
      if (!src || bytes >= maxBytes) return;
      const controller = new AbortController();
      pending = { src, controller };
      const timeout = setTimeout(() => {
        failed.add(src);
        controller.abort();
      }, 20000);
      let reader;
      try {
        const response = await fetch(src, {
          signal: controller.signal, priority: "low", credentials: "same-origin"
        });
        if (!response.ok || !response.body) throw new Error("Video prefetch failed");
        const available = maxBytes - bytes;
        if (Number(response.headers.get("content-length")) > available) {
          await response.body.cancel();
          // 空き容量が増えた次の進行時に再試行する。
          return;
        }
        reader = response.body.getReader();
        const chunks = [];
        let size = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > available) {
            await reader.cancel();
            return;
          }
          chunks.push(value);
        }
        if (disposed || controller.signal.aborted || !queue.includes(src)) return;
        const blob = new Blob(chunks, { type: "video/mp4" });
        cache.set(src, { url: URL.createObjectURL(blob), size });
        bytes += size;
      } catch (error) {
        if (!controller.signal.aborted) failed.add(src);
      } finally {
        clearTimeout(timeout);
        reader?.releaseLock();
        pending = null;
      }
      // 現在動画のイベント処理へ制御を戻してから次を取得する。
      if (enabled && !disposed) setTimeout(pump, 100);
    }

    return {
      resolve: src => cache.get(src)?.url || src,
      update(urls, protectedUrls = []) {
        if (disposed) return;
        queue = [...new Set(urls.filter(Boolean))];
        const keep = new Set([...queue, ...protectedUrls]);
        for (const [src, entry] of cache) {
          if (keep.has(src)) continue;
          URL.revokeObjectURL(entry.url);
          bytes -= entry.size;
          cache.delete(src);
        }
        if (pending && !queue.includes(pending.src)) pending.controller.abort();
        enabled = true;
        pump();
      },
      pause() {
        enabled = false;
        pending?.controller.abort();
      },
      dispose() {
        disposed = true;
        enabled = false;
        pending?.controller.abort();
        cache.forEach(entry => URL.revokeObjectURL(entry.url));
        cache.clear();
        queue = [];
      }
    };
  }

  global.EventMedia = {
    loadMessageData: loadEventMessageData,
    loadMessageDataFromPath,
    expandDividedActionMessages,
    getFirstMovBlockMedia,
    createVideoPrefetcher
  };
})(window);
