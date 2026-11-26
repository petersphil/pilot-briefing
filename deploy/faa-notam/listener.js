'use strict';
// FAA SWIM SCDS (Solace) AIM FNS NOTAM listener. Keeps an active-NOTAM store keyed by ICAO.
// Runs on cPanel alt-nodejs12. Started/kept alive by watchdog.sh (cron */5).
var fs = require('fs');
var path = require('path');
var ROOT = __dirname;
process.chdir(ROOT);
function loadEnv() { try {
  fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split('\n').forEach(function (l) {
    var m = /^([A-Z_]+)=(.*)$/.exec(l); if (m) process.env[m[1]] = m[2];
  });
} catch (e) {} }
loadEnv();
var solace = require(process.env.SOLCLIENT || path.join(ROOT, 'package'));
var parse = require('./fns-parse').parseFnsMessage;

var CFG = {
  url: process.env.FAA_SCDS_URL || 'tcps://ems1.swim.faa.gov:55443',
  vpn: process.env.FAA_SCDS_VPN || 'AIM_FNS',
  user: process.env.FAA_SCDS_USER || 'phil.empressaero.com',
  queue: process.env.FAA_SCDS_QUEUE || 'phil.empressaero.com.AIM_FNS.691d0fa5-a4bd-45b9-8394-8a03b44b7d33.OUT',
};
var STORE = path.join(ROOT, 'store');
var BY_ICAO = path.join(STORE, 'by-icao');
var DB = path.join(STORE, 'notams.json');
var STATUS = path.join(STORE, 'status.json');
var SAMPLES = path.join(ROOT, 'samples');
[STORE, BY_ICAO, SAMPLES].forEach(function (d) { try { fs.mkdirSync(d, { recursive: true }); } catch (e) {} });
fs.writeFileSync(path.join(ROOT, 'listener.pid'), String(process.pid));

function log() { var a = Array.prototype.slice.call(arguments); console.log(new Date().toISOString() + ' ' + a.join(' ')); }
function writeAtomic(f, s) { var t = f + '.tmp' + process.pid; fs.writeFileSync(t, s); fs.renameSync(t, f); }

// ---- store ----
var db = {}; // key -> notam
try { db = JSON.parse(fs.readFileSync(DB, 'utf8')); } catch (e) {}
var dirty = {}; // icao -> true
var anyDirty = false;
var st = { pid: process.pid, startedAt: new Date().toISOString(), connected: false, msgCount: 0, msgCountTotal: 0, lastMsgAt: null, lastError: null, lastConnectAt: null, active: Object.keys(db).length, lastCorrelationId: null };
try { var prev = JSON.parse(fs.readFileSync(STATUS, 'utf8')); st.msgCountTotal = prev.msgCountTotal || 0; } catch (e) {}
function mark(icao) { if (icao) dirty[icao] = true; anyDirty = true; }

function apply(parsed) {
  parsed.notams.forEach(function (n) {
    var gone = n.status === 'CANCELLED' || n.status === 'EXPIRED' || n.type === 'C' || (n.end && !n.estimatedEnd && Date.parse(n.end) < Date.now());
    if (n.type === 'C') {
      // NOTAMC cancels the referenced NOTAM; text often starts "<ref> ..." — drop any NOTAM it references
      var ref = /([A-Z]?\d{4}\/\d{2})/.exec(n.raw.split('NOTAMC')[1] || '');
      if (ref) Object.keys(db).forEach(function (k) { if (db[k].icao === n.icao && db[k].id === ref[1]) { delete db[k]; mark(n.icao); } });
    }
    if (gone) { if (db[n.key]) { delete db[n.key]; mark(n.icao); } return; }
    db[n.key] = { id: n.id, icao: n.icao, location: n.location, raw: n.raw, text: n.text, domestic: n.domestic, start: n.start, end: n.end, estimatedEnd: n.estimatedEnd, issued: n.issued, classification: n.classification, fnsId: n.fnsId };
    mark(n.icao);
  });
}

function prune() {
  var now = Date.now();
  Object.keys(db).forEach(function (k) { var e = db[k].end; if (e && !db[k].estimatedEnd && Date.parse(e) < now) { mark(db[k].icao); delete db[k]; } });
}

function flush() {
  if (!anyDirty) { writeStatus(); return; }
  var byIcao = {};
  Object.keys(db).forEach(function (k) { var n = db[k]; if (n.icao && dirty[n.icao]) (byIcao[n.icao] = byIcao[n.icao] || []).push(n); });
  Object.keys(dirty).forEach(function (icao) {
    if (!/^[A-Z0-9]{3,5}$/.test(icao)) return;
    var list = (byIcao[icao] || []).sort(function (a, b) { return String(b.issued).localeCompare(String(a.issued)); });
    var f = path.join(BY_ICAO, icao + '.json');
    if (list.length) writeAtomic(f, JSON.stringify({ icao: icao, updatedAt: new Date().toISOString(), notams: list }));
    else try { fs.unlinkSync(f); } catch (e) {}
  });
  writeAtomic(DB, JSON.stringify(db));
  dirty = {}; anyDirty = false;
  writeStatus();
}
function writeStatus() { st.active = Object.keys(db).length; st.updatedAt = new Date().toISOString(); writeAtomic(STATUS, JSON.stringify(st, null, 1)); }

// ---- solace ----
var fp = new solace.SolclientFactoryProperties(); fp.profile = solace.SolclientFactoryProfiles.version10;
solace.SolclientFactory.init(fp); solace.SolclientFactory.setLogLevel(solace.LogLevel.WARN);
var session = null, retryTimer = null, sampleN = 0;
try { sampleN = fs.readdirSync(SAMPLES).filter(function (f) { return /\.xml$/.test(f); }).length; } catch (e) {}

function scheduleReconnect(ms) {
  if (retryTimer) return;
  st.connected = false; writeStatus();
  log('reconnect in', ms / 1000, 's');
  retryTimer = setTimeout(function () { retryTimer = null; connect(); }, ms);
}

function onMessage(m) {
  try {
    var body = m.getBinaryAttachment();
    if (body == null) { var sdt = m.getSdtContainer(); body = sdt ? sdt.getValue() : ''; }
    if (typeof body !== 'string') body = Buffer.from(body).toString('utf8');
    var props = {}; var up = m.getUserPropertyMap();
    if (up) up.getKeys().forEach(function (k) { props[k] = up.getField(k).getValue(); });
    st.msgCount++; st.msgCountTotal++; st.lastMsgAt = new Date().toISOString();
    st.lastCorrelationId = props.us_gov_dot_faa_aim_fns_nds_CorrelationID || st.lastCorrelationId;
    if (sampleN < 50) { sampleN++; var p = path.join(SAMPLES, 'msg' + String(sampleN).padStart(3, '0')); fs.writeFileSync(p + '.xml', body); fs.writeFileSync(p + '.props.json', JSON.stringify(props, null, 1)); }
    apply(parse(body, props));
  } catch (e) { log('message error', e && e.message); }
  try { m.acknowledge(); } catch (e) {}
}

function connect() {
  loadEnv(); // pick up a corrected password without a restart
  if (!process.env.FAA_SCDS_PASSWORD) { st.lastError = 'FAA_SCDS_PASSWORD missing'; return scheduleReconnect(600000); }
  try { if (session) session.dispose(); } catch (e) {}
  st.lastConnectAt = new Date().toISOString();
  session = solace.SolclientFactory.createSession({
    url: CFG.url, vpnName: CFG.vpn, userName: CFG.user, password: process.env.FAA_SCDS_PASSWORD,
    sslValidateCertificate: false, connectRetries: 3, reconnectRetries: 20, reconnectRetryWaitInMsecs: 5000,
    keepAliveIntervalInMsecs: 10000,
  });
  session.on(solace.SessionEventCode.UP_NOTICE, function () {
    log('session up'); st.connected = true; st.lastError = null; writeStatus();
    var c = session.createMessageConsumer({
      queueDescriptor: { name: CFG.queue, type: solace.QueueType.QUEUE },
      acknowledgeMode: solace.MessageConsumerAcknowledgeMode.CLIENT,
      windowSize: 255,
    });
    c.on(solace.MessageConsumerEventName.UP, function () { log('consumer up'); });
    c.on(solace.MessageConsumerEventName.CONNECT_FAILED_ERROR, function (e) { st.lastError = 'consumer: ' + (e && (e.message || e.infoStr)); log(st.lastError); scheduleReconnect(60000); });
    c.on(solace.MessageConsumerEventName.DOWN, function () { log('consumer down'); scheduleReconnect(30000); });
    c.on(solace.MessageConsumerEventName.MESSAGE, onMessage);
    c.connect();
  });
  session.on(solace.SessionEventCode.CONNECT_FAILED_ERROR, function (e) {
    st.lastError = 'connect: ' + e.infoStr + ' ' + (e.responseCode || ''); log(st.lastError);
    scheduleReconnect(/401|Unauthorized/i.test(st.lastError) ? 900000 : 60000);
  });
  session.on(solace.SessionEventCode.DISCONNECTED, function () { log('disconnected'); scheduleReconnect(30000); });
  session.on(solace.SessionEventCode.DOWN_ERROR, function (e) { st.lastError = 'down: ' + (e && e.infoStr); log(st.lastError); scheduleReconnect(30000); });
  session.connect();
}

setInterval(flush, 20000);
setInterval(function () { prune(); }, 600000);
process.on('SIGTERM', function () { try { flush(); } catch (e) {} process.exit(0); });
process.on('uncaughtException', function (e) { log('uncaught', e && e.stack); try { flush(); } catch (x) {} process.exit(1); });
prune(); writeStatus(); log('listener start pid', process.pid, 'active', Object.keys(db).length);
connect();
