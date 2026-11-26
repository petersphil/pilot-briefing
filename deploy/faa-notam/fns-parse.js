'use strict';
// Lightweight, dependency-free parser for FAA FNS (AIXM 5.1 + FNSE extension) NOTAM messages.
// Node >= 10 compatible (runs on cPanel alt-nodejs12).

function decodeXml(s) {
  return String(s)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(+n); })
    .replace(/&#x([0-9a-f]+);/gi, function (_, n) { return String.fromCharCode(parseInt(n, 16)); })
    .replace(/&amp;/g, '&');
}

/** First inner text of <prefix:name ...>...</prefix:name> (any namespace prefix). */
function tag(xml, name) {
  var re = new RegExp('<(?:[\\w.-]+:)?' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w.-]+:)?' + name + '>');
  var m = re.exec(xml);
  if (!m) return null;
  var v = decodeXml(m[1]).trim();
  return v === '' ? null : v;
}

function cleanText(v) {
  if (v == null) return null;
  var t = decodeXml(String(v)).replace(/<[^>]+>/g, '').replace(/\r\n?/g, '\n');
  t = t.split('\n').map(function (l) { return l.replace(/\s+$/, '').replace(/^\s+(?=[A-GQ]\))/, ''); }).join('\n');
  return t.replace(/^\n+|\n+$/g, '') || null;
}

function blocks(xml, name) {
  var re = new RegExp('<(?:[\\w.-]+:)?' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w.-]+:)?' + name + '>', 'g');
  var out = [], m;
  while ((m = re.exec(xml))) out.push(m[1]);
  return out;
}

/** "202611261800" / "2611261800" / ISO -> ISO UTC string; PERM/null -> null. */
function toIso(v) {
  if (!v) return null;
  var s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) { var d = new Date(s); return isNaN(d) ? null : d.toISOString(); }
  var m = /^(\d{4}|\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/.exec(s);
  if (!m) return null;
  var y = m[1].length === 2 ? 2000 + +m[1] : +m[1];
  return new Date(Date.UTC(y, +m[2] - 1, +m[3], +m[4], +m[5])).toISOString();
}

function icaoTime(iso) {
  if (!iso) return null;
  var d = new Date(iso);
  function p(n) { return (n < 10 ? '0' : '') + n; }
  return String(d.getUTCFullYear()).slice(2) + p(d.getUTCMonth() + 1) + p(d.getUTCDate()) + p(d.getUTCHours()) + p(d.getUTCMinutes());
}

/**
 * Parse one FNS message body (+ optional JMS user properties).
 * Returns { fnsId, status, notams: [ {...} ] } — usually one NOTAM per message.
 */
function parseFnsMessage(xml, props) {
  props = props || {};
  xml = String(xml || '');
  var idm = /gml:id="([^"]*?_(\d+))"/.exec(xml);
  var fnsId = idm ? idm[2] : null;
  var status = String(props.us_gov_dot_faa_aim_fns_nds_NOTAMStatus || '').toUpperCase() || null;
  var notams = [];
  var nb = blocks(xml, 'NOTAM');
  for (var i = 0; i < nb.length; i++) {
    var b = nb[i];
    var series = tag(b, 'series') || '';
    var number = tag(b, 'number') || '';
    var year = tag(b, 'year') || '';
    var type = tag(b, 'type') || 'N';
    var location = tag(b, 'location');
    var icao = tag(xml, 'icaoLocation') || null;
    // ICAO translation text often carries "A) XXXX"
    var translations = blocks(b, 'NOTAMTranslation').map(function (t) {
      return { type: tag(t, 'type'), simple: cleanText(tag(t, 'simpleText')), formatted: cleanText(tag(t, 'formattedText')) };
    });
    var localTr = translations.filter(function (t) { return /LOCAL/i.test(t.type || ''); })[0];
    var icaoTr = translations.filter(function (t) { return /ICAO/i.test(t.type || ''); })[0];
    if (!icao && icaoTr) {
      var am = /A\)\s*([A-Z]{4})/.exec(icaoTr.formatted || icaoTr.simple || '');
      if (am) icao = am[1];
    }
    if (!icao && location && /^[A-Z]{4}$/.test(location)) icao = location;
    if (!icao && location && /^[A-Z]{3}$/.test(location)) icao = 'K' + location; // CONUS heuristic
    if (!icao && location) icao = location; // FAA LID without ICAO code (e.g. S30)
    var start = toIso(tag(b, 'effectiveStart'));
    var endRaw = tag(b, 'effectiveEnd');
    var end = toIso(endRaw);
    var est = /EST/.test(endRaw || '');
    var text = cleanText(tag(b, 'text')) || '';
    var fir = tag(b, 'affectedFIR');
    var qcode = tag(b, 'selectionCode');
    var qline = fir || qcode ? 'Q) ' + [fir || '', qcode ? 'Q' + qcode.replace(/^Q/, '') : '', tag(b, 'traffic') || '', tag(b, 'purpose') || '', tag(b, 'scope') || '', tag(b, 'minimumFL') || '000', tag(b, 'maximumFL') || '999', (tag(b, 'coordinates') || '') + (tag(b, 'radius') || '')].join('/') : null;
    var domM = localTr && /^!\S+\s+(\d{2}\/\d{3,4})/.exec(localTr.simple || localTr.formatted || '');
    var icaoHead = icaoTr && /^([A-Z]\d{4}\/\d{2})\s+NOTAM/.exec(icaoTr.formatted || icaoTr.simple || '');
    var nid;
    if (icaoHead) nid = icaoHead[1];
    else if (series && year) nid = series + ('0000' + number).slice(-4) + '/' + String(year).slice(-2);
    else if (domM) nid = domM[1];
    else if (props.us_gov_dot_faa_aim_fns_nds_NOTAMNumber && /\//.test(props.us_gov_dot_faa_aim_fns_nds_NOTAMNumber)) nid = props.us_gov_dot_faa_aim_fns_nds_NOTAMNumber;
    else nid = (series + number + (year ? '/' + String(year).slice(-2) : '')) || '?';
    var refM = /NOTAM[RC]\s+([A-Z]\d{4}\/\d{2})/.exec((icaoTr && (icaoTr.formatted || icaoTr.simple)) || tag(b, 'text') || '');
    var xoverId = tag(xml, 'xovernotamID');
    var icaoText = icaoTr && (icaoTr.formatted || icaoTr.simple);
    if (icaoText && !/\n/.test(icaoText)) icaoText = icaoText.replace(/\s+(?=(?:Q|A|D|E|F)\) )/g, '\n');
    if (!icaoText) {
      var lines = [nid + ' NOTAM' + type];
      if (qline) lines.push(qline);
      lines.push('A) ' + (icao || location || '') + ' B) ' + (icaoTime(start) || '') + ' C) ' + (end ? icaoTime(end) + (est ? 'EST' : '') : (endRaw || 'PERM')));
      var sched = tag(b, 'schedule'); if (sched) lines.push('D) ' + sched);
      lines.push('E) ' + text);
      var lo = tag(b, 'lowerLimit'), hi = tag(b, 'upperLimit');
      if (lo || hi) lines.push('F) ' + (lo || '') + ' G) ' + (hi || ''));
      icaoText = lines.join('\n');
    }
    notams.push({
      key: (icao || location || '?') + ':' + nid,
      fnsId: fnsId,
      id: nid,
      icao: icao,
      location: location,
      classification: tag(xml, 'classification'),
      type: type,
      issued: toIso(tag(b, 'issued')),
      start: start,
      end: end,
      estimatedEnd: est,
      text: text,
      raw: icaoText,
      domestic: localTr ? (localTr.simple || localTr.formatted) : null,
      status: status,
      replaces: refM ? (icao || location) + ':' + refM[1] : null,
      xoverKey: xoverId ? (icao || location) + ':' + xoverId : null,
    });
  }
  return { fnsId: fnsId, status: status, notams: notams };
}

module.exports = { parseFnsMessage: parseFnsMessage, toIso: toIso, tag: tag };
