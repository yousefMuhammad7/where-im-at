/* Where I'm At - smart notification content, timing and bridge payload.
   Plain ES5, no build step. Loads into the live bundle as WIA_NOTIFY.
   The app owns what a notification says, when it may fire, and whether it was
   opened. The wrapper owns delivery: WiaAndroid.setAlarms(json). */
(function (root) {
  'use strict';

  var AR = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
  function ar(n) { return String(Math.max(0, Math.round(+n || 0))).replace(/[0-9]/g, function (d) { return AR[+d]; }); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function dayKey(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function clip(t, n) { t = String(t || ''); return t.length > n ? t.slice(0, n - 1).replace(/\s+$/, '') + '…' : t; }
  function atHour(base, h, m) { var d = new Date(base.getTime()); d.setHours(h, m || 0, 0, 0); return d.getTime(); }

  function dayStartOf(now, dayStartHour) {
    var d = new Date(now.getTime());
    d.setHours(dayStartHour || 0, 0, 0, 0);
    if (now.getTime() < d.getTime()) d.setDate(d.getDate() - 1);
    return d;
  }
  function dayEndOf(now, dayStartHour) {
    var d = dayStartOf(now, dayStartHour);
    d.setDate(d.getDate() + 1);
    return d;
  }

  /* the same rule the live app uses for today: first unfinished task of the
     day in stored order, else the oldest overdue one */
  function pickNext(store, now) {
    var today = dayKey(dayStartOf(now || new Date(), (store.settings || {}).dayStartHour));
    var tasks = (store.tasks || []).filter(function (t) { return !t.done && !(store.del || {})[t.id]; });
    var open = tasks.filter(function (t) { return t.date === today; });
    if (open.length) return { task: open[0], source: 'today' };
    var late = tasks.filter(function (t) { return t.date && t.date < today; });
    late.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    if (late.length) return { task: late[0], source: 'overdue' };
    return null;
  }

  /* his own focus default unless the task carries an estimate; the store has
     no per-task duration for most rows, so nothing is invented */
  function sessionMin(store, task) {
    var est = task && +task.est;
    if (est > 0) return Math.round(est);
    return Math.round(+((store.settings || {}).goalMin) || 45);
  }
  function minsOn(store, day) {
    return Math.round((store.sessions || []).filter(function (s) { return s && s.date === day; })
      .reduce(function (a, s) { return a + (+s.secs || 0); }, 0) / 60);
  }
  function streakOf(store, now) {
    var d = new Date(dayStartOf(now || new Date(), (store.settings || {}).dayStartHour).getTime());
    var n = 0;
    for (var i = 0; i < 400; i++) {
      var k = dayKey(d);
      var has = (store.sessions || []).some(function (s) { return s && s.date === k; }) ||
        (store.tasks || []).some(function (t) { return t.done && t.doneDate === k; });
      if (!has) { if (i === 0) { d.setDate(d.getDate() - 1); continue; } break; }
      n++; d.setDate(d.getDate() - 1);
    }
    return n;
  }

  function snap(store, now) {
    now = now || new Date();
    var st = store.settings || {};
    var today = dayKey(dayStartOf(now, st.dayStartHour));
    var nx = pickNext(store, now);
    var goalMin = Math.round(+st.dayGoalMin || 0);
    var focusMin = minsOn(store, today);
    var tasksToday = (store.tasks || []).filter(function (t) { return t.date === today; });
    var doneToday = (store.sessions || []).some(function (s) { return s && s.date === today; }) ||
      tasksToday.some(function (t) { return t.done && t.doneDate === today; });
    var a = store.active;
    var running = !!(a && a.running);
    var endsAt = null;
    if (running) {
      var left = (+(a.modeMs) || 0) - ((+(a.acc) || 0) + (Date.now() - (+a.startedAt || Date.now())));
      endsAt = now.getTime() + Math.max(0, left);
    }
    return {
      day: today,
      dayStartHour: +st.dayStartHour || 0,
      dayEndsAt: dayEndOf(now, st.dayStartHour).getTime(),
      goalMin: goalMin,
      focusMin: focusMin,
      leftMin: Math.max(0, goalMin - focusMin),
      goalMet: goalMin > 0 && focusMin >= goalMin,
      tasksDone: tasksToday.filter(function (t) { return t.done; }).length,
      tasksPending: tasksToday.filter(function (t) { return !t.done; }).length,
      nextTaskId: nx ? nx.task.id : null,
      nextTask: nx ? (nx.task.title || '') : '',
      nextTaskTag: nx ? (nx.task.tag || nx.task.kind || '') : '',
      nextTaskFrom: nx ? nx.source : null,
      sessionMin: nx ? sessionMin(store, nx.task) : (Math.round(+st.goalMin) || 45),
      streak: streakOf(store, now),
      streakDoneToday: doneToday,
      streakSaveMin: 10,
      sessionRunning: running,
      sessionEndsAt: endsAt,
      sessionTaskId: (a && a.taskId) || null
    };
  }

  /* ---- buttons: ids the wrapper understands, words he reads ---- */
  var A = {
    start: function (m) { return { id: 'start', label: 'نبدأ ' + ar(m) + ' دقيقة' }; },
    snooze: function () { return { id: 'snooze', label: 'بعدين' }; },
    both: function (m) { return [A.start(m), A.snooze()]; },
    only: function () { return [A.snooze()]; }
  };

  /* ---- how long he has been away, in whole days ---- */
  function lastActive(store, now) {
    var t = 0;
    (store.sessions || []).forEach(function (x) { if (x && x.end > t) t = x.end; });
    (store.tasks || []).forEach(function (x) { if (x && x.done && x.u > t) t = x.u; });
    (store.tasks || []).forEach(function (x) { if (x && x.u > t) t = x.u; });
    return t;
  }
  function daysAway(store, now) {
    var last = lastActive(store, now);
    if (!last) return 0;
    return Math.floor(((now || new Date()).getTime() - last) / 86400000);
  }

  /* ---- copy: Egyptian colloquial, the way he talks. Short. No lecturing. ---- */
  var T = {
    'next-task': function (s) {
      return { title: 'تعالى ناخد واحدة', body: clip(s.nextTask, 34) + ' · ' + ar(s.sessionMin) + ' دقيقة' };
    },
    'goal-gap': function (s) {
      return { title: 'فاضل شوية', body: 'فاضل ' + ar(s.leftMin) + ' دقيقة على الهدف' };
    },
    'streak-guard': function (s) {
      var days = s.streak === 1 ? 'يوم واحد' : ar(s.streak) + ' أيام';
      return { title: 'متكسرش السلسلة', body: 'سلسلتك ' + days + '. ' + ar(s.streakSaveMin) + ' دقايق تحفظها' };
    },
    'after-session': function (s, doneMin, leftAfter) {
      return { title: 'خلصنا', body: 'خلصنا ' + ar(doneMin) + '. فاضل ' + ar(leftAfter) + ' على الهدف' };
    },
    away: function () {
      return { title: 'وحشتني', body: 'بقالي فترة مشوفتكش. نبدأ بحاجة صغيرة؟' };
    }
  };

  /* ---- engagement log: what the escalation needs to know ---- */
  var LOGKEY = 'wia.nq';
  function logRead(now) {
    var today = dayKey(now || new Date());
    try {
      var raw = JSON.parse(localStorage.getItem(LOGKEY));
      if (raw && raw.day === today) return { day: today, sent: raw.sent || {}, opened: raw.opened || {}, started: raw.started || [] };
    } catch (e) {}
    return { day: today, sent: {}, opened: {}, started: [] };
  }
  function logWrite(l) { try { localStorage.setItem(LOGKEY, JSON.stringify(l)); } catch (e) {} }
  function markSent(tag, kind, now) { var l = logRead(now); l.sent[tag] = { kind: kind, at: (now || new Date()).getTime() }; logWrite(l); }
  function onOpen(tag, now) { var l = logRead(now); l.opened[tag] = (now || new Date()).getTime(); logWrite(l); }
  function onSessionStart(now) { var l = logRead(now); l.started.push((now || new Date()).getTime()); logWrite(l); }

  /* what Main needs for the WhatsApp escalation: did anything happen after the
     line fired? opened, or a session started, or minutes landed */
  function engagement(store, now) {
    now = now || new Date();
    var l = logRead(now);
    var s = snap(store, now);
    var out = {};
    var tags = {};
    Object.keys(l.sent).forEach(function (t) { tags[t] = l.sent[t].kind; });
    Object.keys(l.opened || {}).forEach(function (t) { tags[t] = tags[t] || 'unknown'; });
    Object.keys(l.snoozed || {}).forEach(function (t) { tags[t] = tags[t] || 'unknown'; });
    Object.keys(tags).forEach(function (tag) {
      var at = (l.sent[tag] && l.sent[tag].at) || (l.opened || {})[tag] || 0;
      var opened = !!(l.opened || {})[tag];
      var snoozed = !!(l.snoozed || {})[tag];
      var startedAfter = (l.started || []).some(function (t) { return t >= at; });
      var minsAfter = (store.sessions || []).some(function (x) {
        return x && x.date === s.day && (+x.end || 0) >= at && (+x.secs || 0) > 0;
      });
      out[tag] = {
        kind: tags[tag], at: at, opened: opened, snoozed: snoozed,
        sessionStarted: startedAfter, minutesLogged: minsAfter,
        quiet: opened || snoozed || startedAfter || minsAfter
      };
    });
    return out;
  }

  /* ---- the payload the wrapper takes, exactly as agreed ---- */
  var PENDKEY = 'wia.nqp';
  function pushPending(alarm, now) {
    try {
      var raw = JSON.parse(localStorage.getItem(PENDKEY) || '[]');
      raw = (raw || []).filter(function (a) { return a && a.at > Date.now() - 300000; });
      raw.push(alarm);
      localStorage.setItem(PENDKEY, JSON.stringify(raw.slice(-4)));
    } catch (e) {}
  }
  function takePending(now) {
    try {
      var raw = JSON.parse(localStorage.getItem(PENDKEY) || '[]') || [];
      return raw.filter(function (a) { return a && a.at > (now || new Date()).getTime() - 120000; });
    } catch (e) { return []; }
  }

  var QUIET_FROM = 7, QUIET_TO = 18;   /* his daytime lull; midnight to six is never quiet */

  function bridge(store, now) {
    now = now || new Date();
    var s = snap(store, now);
    var out = [];
    var nowMs = now.getTime();
    var seen = {};
    function add(kind, at, extra) {
      if (s.sessionRunning) return;          /* only focus-end / break-end may post */
      if (s.goalMet) return;                 /* nothing after the goal is met */
      if (at < nowMs) return;                /* never in the past */
      var hh = new Date(at).getHours();
      if (hh >= QUIET_FROM && hh < QUIET_TO) return;   /* inside the quiet window */
      var tag = kind + '-' + s.day + (extra && extra.suffix ? '-' + extra.suffix : '');
      if (seen[tag]) return;                 /* one line per tag per day */
      seen[tag] = 1;
      var t = T[kind](s, extra && extra.doneMin, extra && extra.leftAfter);
      if (!t || !t.body) return;
      out.push({
        at: at,
        tag: tag,
        kind: kind,
        title: t.title,
        body: t.body,
        minutes: extra && extra.minutes != null ? extra.minutes : 0,
        taskId: (extra && extra.taskId) || null,
        actions: (extra && extra.actions) || ['open'],
        open: (extra && extra.open) || '#/'
      });
    }

    var away = daysAway(store, now);

    /* his night runs 21:00 to dawn, so the night is anchored to the evening it
       started on: after midnight the same night keeps the same tags */
    var hour = now.getHours();
    var night = new Date(now.getTime());
    night.setHours(0, 0, 0, 0);
    if (hour < 6) night.setDate(night.getDate() - 1);
    var next = new Date(night.getTime());
    next.setDate(next.getDate() + 1);
    var onNight = function (d, h, m) { var x = new Date(d.getTime()); x.setHours(h, m || 0, 0, 0); return x.getTime(); };

    if (s.nextTask) {
      if (away >= 2) {
        add('away', onNight(night, 21, 0), {
          minutes: 10, taskId: s.nextTaskId, actions: A.both(10),
          open: '#/focus/' + (s.nextTaskId || 'free'), suffix: '1'
        });
      } else {
        add('next-task', onNight(night, 21, 0), {
          minutes: s.sessionMin, taskId: s.nextTaskId, actions: A.both(s.sessionMin),
          open: '#/focus/' + (s.nextTaskId || 'free'), suffix: '1'
        });
        if (s.focusMin === 0 && s.tasksDone === 0) {
          add('next-task', onNight(night, 22, 30), {
            minutes: s.sessionMin, taskId: s.nextTaskId, actions: A.both(s.sessionMin),
            open: '#/focus/' + (s.nextTaskId || 'free'), suffix: '2'
          });
        }
      }
    }
    if (s.leftMin >= 15) {
      add('goal-gap', onNight(next, 0, 30), { minutes: s.leftMin, actions: A.only(), open: '#/' });
    }
    /* the streak guard sits three hours before his day ends. That is 03:00 only
       when the day starts at 6 AM; with a midnight day there is nothing left to
       save at 03:00, so no guard is sent rather than a useless one. */
    var guardAt = s.dayEndsAt - 180 * 60000;
    if (s.dayStartHour >= 4 && s.streak >= 1 && !s.streakDoneToday && s.leftMin >= s.streakSaveMin && guardAt > nowMs) {
      add('streak-guard', guardAt, {
        minutes: s.streakSaveMin, actions: A.both(s.streakSaveMin), open: '#/focus/free'
      });
    }

    takePending(now).forEach(function (a) {
      if (seen[a.tag]) return;
      seen[a.tag] = 1;
      out.push(a);
    });

    return {
      v: 2,
      dayKey: s.day,
      context: {
        goalMin: s.goalMin,
        minutesToday: s.focusMin,
        streakDays: s.streak,
        sessionRunning: s.sessionRunning,
        sessionEndsAt: s.sessionEndsAt,
        quietFrom: QUIET_FROM,
        quietTo: QUIET_TO
      },
      alarms: out
    };
  }

  /* the one event-driven line: right after a session ends */
  function afterSession(store, secs, now) {
    now = now || new Date();
    var s = snap(store, now);
    var doneMin = Math.round((+secs || 0) / 60);
    var leftAfter = Math.max(0, s.leftMin - doneMin);   /* the session may not be saved yet */
    if (!doneMin || s.goalMet || leftAfter === 0) return null;   /* never after the goal is met */
    var t = T['after-session'](s, doneMin, leftAfter);
    return {
      at: now.getTime() + 1500,
      tag: 'after-session-' + s.day + '-' + doneMin,
      kind: 'after-session',
      title: t.title,
      body: t.body,
      minutes: doneMin,
      taskId: s.sessionTaskId || null,
      actions: A.only(),
      open: '#/'
    };
  }

  /* the wrapper fires this into the page: window.__wiaNotif({tag, kind, action, at, dayKey}) */
  function installHook() {
    root.__wiaNotif = function (e) {
      if (!e || !e.tag) return false;
      var at = +e.at || Date.now();
      var l = logRead(new Date(at));
      if (e.action === 'start') {
        l.started.push(at);
        l.opened[e.tag] = at;
      } else if (e.action === 'snooze') {
        /* a snooze is engagement: it must never escalate */
        l.snoozed = l.snoozed || {};
        l.snoozed[e.tag] = at;
        l.opened[e.tag] = at;
      } else {
        l.opened[e.tag] = at;
      }
      logWrite(l);
      return true;
    };
  }

  function setAlarms(store, now) {
    var payload = bridge(store, now);
    try {
      if (root.WiaAndroid && root.WiaAndroid.setAlarms) root.WiaAndroid.setAlarms(JSON.stringify(payload));
      else if (root.webkit && root.webkit.messageHandlers && root.webkit.messageHandlers.setAlarms) {
        root.webkit.messageHandlers.setAlarms.postMessage(payload);
      }
    } catch (e) {}
    return payload;
  }

  installHook();
  var API = {
    bridge: bridge, daysAway: daysAway, installHook: installHook, setAlarms: setAlarms, afterSession: afterSession, snap: snap,
    engagement: engagement, onOpen: onOpen, onSessionStart: onSessionStart, markSent: markSent,
    pushPending: pushPending, takePending: takePending,
    pickNext: pickNext, sessionMin: sessionMin, streak: streakOf, minsOn: minsOn,
    dayKey: dayKey, dayStartOf: dayStartOf, dayEndOf: dayEndOf, ar: ar, T: T
  };
  root.WIA_NOTIFY = API;
})(typeof window !== 'undefined' ? window : globalThis);
/* Where I'm At - notification glue that rides alongside the live bundle.
   Reads the store from localStorage (the app saves on every change), so it
   never has to reach inside the bundle. Loads after WIA_NOTIFY. */
(function (root) {
  'use strict';
  var KEY = 'wia.v1';

  function readStore() {
    try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch (e) { return null; }
  }

  function refresh() {
    var s = readStore();
    if (!s || !root.WIA_NOTIFY) return null;
    try { return root.WIA_NOTIFY.setAlarms(s, new Date()); } catch (e) { return null; }
  }

  /* ---- session end: the app nulls active when a focus session finishes ---- */
  var prevActive = null;
  function watch() {
    var s = readStore();
    if (!s) return;
    var a = s.active || null;
    if (prevActive && !a && prevActive.running) {
      var secs = (prevActive.acc || 0) + (Date.now() - (prevActive.startedAt || Date.now()));
      try {
        var line = root.WIA_NOTIFY.afterSession(s, Math.round(secs / 1000), new Date());
        if (line) root.WIA_NOTIFY.pushPending(line, new Date());
      } catch (e) {}
    }
    prevActive = a;
    refresh();
  }

  /* ---- a tap on a notification: #/focus/<taskId> ---- */
  var starting = false;
  function routeFocus() {
    var m = /^#\/focus\/([A-Za-z0-9_-]+)$/.exec(location.hash || '');
    if (!m || starting) return;
    var s = readStore();
    if (!s) return;
    var t = (s.tasks || []).filter(function (x) { return x.id === m[1]; })[0];
    var mins = t && +t.est > 0 ? +t.est : (+((s.settings || {}).goalMin) || 45);
    starting = true;
    s.active = { taskId: m[1], startedAt: Date.now(), acc: 0, running: true, mode: 'focus', modeMs: Math.round(mins * 60000) };
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {}
    try { root.WIA_NOTIFY.onSessionStart(new Date()); } catch (e2) {}
    try { sessionStorage.setItem('wia.focusStart', m[1]); } catch (e3) {}
    try { location.hash = '#/focus'; } catch (e4) {}
    /* the app holds its own copy of the store in memory, so pick the new one up */
    setTimeout(function () { try { location.reload(); } catch (e5) {} }, 60);
  }


  /* ---- the settings test button: fire a real line with the app's own copy ---- */
  function testLine() {
    var s = readStore();
    if (!s || !root.WIA_NOTIFY) return null;
    var now = new Date();
    var p = root.WIA_NOTIFY.bridge(s, now);
    var line = (p.alarms || []).filter(function (a) { return a.kind === 'next-task' || a.kind === 'away'; })[0];
    if (!line) {
      var snap = root.WIA_NOTIFY.snap(s, now);
      var t = snap.nextTask ? root.WIA_NOTIFY.T['next-task'](snap) : root.WIA_NOTIFY.T.away(snap);
      line = {
        tag: 'test-' + p.dayKey + '-1', kind: snap.nextTask ? 'next-task' : 'away',
        title: t.title, body: t.body, minutes: snap.sessionMin || 10, taskId: snap.nextTaskId || null,
        actions: [{ id: 'start', label: 'نبدأ ' + root.WIA_NOTIFY.ar(snap.sessionMin || 10) + ' دقيقة' }, { id: 'snooze', label: 'بعدين' }],
        open: snap.nextTaskId ? '#/focus/' + snap.nextTaskId : '#/'
      };
    } else {
      line = JSON.parse(JSON.stringify(line));
      line.tag = 'test-' + line.tag;
    }
    line.at = now.getTime() + 2000;
    var payload = { v: 2, dayKey: p.dayKey, context: p.context, alarms: [line] };
    try {
      if (root.WiaAndroid && root.WiaAndroid.setAlarms) root.WiaAndroid.setAlarms(JSON.stringify(payload));
      else if (root.webkit && root.webkit.messageHandlers && root.webkit.messageHandlers.setAlarms) root.webkit.messageHandlers.setAlarms.postMessage(payload);
    } catch (e) {}
    return payload;
  }

  var of = root.fetch;
  if (of) {
    root.fetch = function (u, o) {
      try {
        var url = String((u && u.url) || u);
        var method = String((o && o.method) || 'GET').toUpperCase();
        if (method === 'POST' && url.indexOf('/test') >= 0) testLine();
      } catch (e) {}
      return of.apply(this, arguments);
    };
  }

  function boot() {
    refresh();
    try { prevActive = (readStore() || {}).active || null; } catch (e) {}
    routeFocus();
    window.addEventListener('hashchange', routeFocus);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) { watch(); } });
    window.addEventListener('pageshow', function () { refresh(); });
    setInterval(watch, 20000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else setTimeout(boot, 0);

  root.WIA_NOTIFY_APP = { refresh: refresh, watch: watch, routeFocus: routeFocus, testLine: testLine };
})(typeof window !== 'undefined' ? window : globalThis);
