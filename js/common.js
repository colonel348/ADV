//---------------
// パラメタ設定
//---------------
var evtId;
var chrId;
var evtIdx;
var autoFlg;
var modeKbn;
var tgtEvtData;
var debugMovId;
var lvKbn;
var evtData = [];
var evtDataByChr = window.evtDataByChr || {};
window.evtDataByChr = evtDataByChr;

function setActiveEventData(targetChrId) {
    var targetData = evtDataByChr[String(targetChrId || "").toUpperCase()];
    evtData = Array.isArray(targetData) ? targetData : [];
    return evtData;
}

function setActiveEventDataFromLocation() {
    var params = new URLSearchParams(window.location.search);
    var candidates = [
        String(params.get('evtId') || '').substring(0, 2),
        String(params.get('befEvtId') || '').substring(0, 2),
        String(params.get('chrId') || '').substring(0, 2),
        'AK'
    ];
    var targetChrId = candidates.find(function (id) {
        return Array.isArray(evtDataByChr[id]);
    });
    return setActiveEventData(targetChrId);
}

//---------------
// パラメタ設定
//---------------
function setParam() {

    var urlParams = new URLSearchParams(window.location.search);

    if (urlParams.has('chrId')) {
        chrId = String(urlParams.get('chrId'));
    } else {
        chrId = "AK";
    }

    if (urlParams.has('evtId')) {
        evtId = String(urlParams.get('evtId'));
    } else {
        evtId = "AK-R1";
    }

    if (urlParams.has('autoFlg')) {
        autoFlg = String(urlParams.get('autoFlg'));
    } else {
        autoFlg = '0';
    }

    if (urlParams.has('debugMovId')) {
        debugMovId = String(urlParams.get('debugMovId'));
    } else {
        debugMovId = null;
    }

    lvKbn = String(urlParams.get('LvKbn') || '')
      .toUpperCase()
      .replace(/[^RSC]/g, '')
      .slice(0, 4);

    modeKbn = evtId.substring(3, 4);

    setActiveEventData(chrId);
    tgtEvtData = evtData.find(evt => evt.evtId === evtId);

}

//---------------
// 関数遅延実行
//---------------
function sleepSetTimeout(ms, callback) {

    setTimeout(callback, ms);

}

/*************************************************
 * イベントパス
 *************************************************/
function getEvtEpisodeNo(evt) {
  if (!evt || !evt.evtId) return 1;

  const explicitEpisode = Number(evt.evtEps ?? evt.epsNo);
  if (Number.isInteger(explicitEpisode) && explicitEpisode > 0) {
    return explicitEpisode;
  }

  const chrCode = evt.evtId.substring(0, 2);
  const level = Number(evt.evtId.charAt(4)) || 1;
  if (chrCode !== "FF") return level;

  const list = Array.isArray(evtDataByChr.FF) ? evtDataByChr.FF : [];
  const targetIndex = list.indexOf(evt);
  if (targetIndex < 0) return 1;

  let occurrence = 0;
  for (let index = 0; index <= targetIndex; index++) {
    if (list[index]?.evtId === evt.evtId) occurrence++;
  }
  return Math.max(1, occurrence);
}

function getEvtInstanceKey(evt) {
  if (!evt || !evt.evtId) return "";
  return evt.evtId + "#" + getEvtEpisodeNo(evt);
}

function getEvtDir(evt) {
  const chrMap = {
    FF: "11.ホタル",
    AK: "12.小豆沢こはね",
    SA: "13.白石杏"
  };

  const chrCode = evt.evtId.substring(0, 2);
  const modeMap = {
    R: { prefix: "2", name: "休息" },
    S: {
      prefix: "1",
      name: chrCode === "FF" ? "開拓" : "特訓"
    },
    C: { prefix: "3", name: "調教" }
  };

  const chr = chrMap[chrCode];
  const mode = modeMap[evt.evtId.charAt(3)];
  const level = evt.evtId.charAt(4);
  const episode = chrCode === "FF" ? getEvtEpisodeNo(evt) : level;
  const eventDir =
    mode.prefix + level + "." + mode.name + "-EPS" + episode;

  return "../data/" + chr + "/" + eventDir;
}

function getChrDir(chrId) {
  const chrMap = {
    FF: "11.ホタル",
    AK: "12.小豆沢こはね",
    SA: "13.白石杏"
  };

  return "../data/" + chrMap[chrId];
}

function getChrSelPath(chrId) {
  return getChrDir(chrId) + "/00.選択/sel.png";
}

function getBnrPath(evt) {
  return getEvtDir(evt) + "/01.evt-B.png";
}

function getSelPath(evt) {
  return getEvtDir(evt) + "/01.sel-M.png";
}

function getMsgDataPath(evt) {
  return getEvtDir(evt) + "/91.msgDat.js";
}

function getSelectionMsgDataPath(targetChrId) {
  return getChrDir(targetChrId) + "/00.選択/41.msgDat.js";
}

function getMoviePath(evt, movId, sequenceNo, ptn) {
  const movNo = String(movId || "").charAt(3);
  return getEvtDir(evt) + "/" + movNo + sequenceNo + ".evt-" + ptn + ".mp4";
}
