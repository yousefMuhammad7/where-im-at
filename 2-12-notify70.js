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
  function shortName(t, n) {
    t = String(t || '').replace(/^[^:]{1,16}:\s*/, '').replace(/\s+/g, ' ').trim();
    var i = t.indexOf(' (');
    if (i >= 8) t = t.slice(0, i).trim();
    return clip(t, n || 24);
  }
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
      sessionTaskId: (a && a.taskId) || null,
      daysAway: daysAway(store, now)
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

  /* ---- copy. The title states the fact and the number, built from his store.
     The body carries the warmth, rotated from the pool he approved.
     {session} {left} {focus} {goal} {save} {streak} are always filled from his
     data, never typed in. ---- */
  var COPY = {
    'next-task': {
      title: function (s) { return 'المهمة الجاية: ' + shortName(s.nextTask, 20); },
      bodies: ['تعالى ناخد واحدة', 'نبدأ بالحاجة الصغيرة؟', 'واحدة وبس ونشوف', 'يلا نخلص اللي فاضل', 'خمس دقايق ونقوم؟', 'بطل تفكير وابدأ', 'ابدأ وانك مش جاهز', 'أسهل واحدة موجودة']
    },
    'goal-gap': {
      title: function (s) { return 'فاضل ' + ar(s.leftMin) + ' دقيقة على هدف النهارده'; },
      bodies: ['فاضل شوية', 'قربنا', 'حوالين الهدف', 'الجلسة الجاية تكفي', 'فاضل أقل من جلسة', 'ناقص حتة صغيرة']
    },
    'streak-guard': {
      title: function (s) { return 'سلسلتك ' + days(s.streak); },
      bodies: ['متكسرش السلسلة', '{save} دقيقة وتفضل مكمل', 'لسه في وقت', 'بلاش تضيع اليوم', '{save} دقايق تكفي', 'يوم كامل في إيدك']
    },
    'goal-hit': {
      title: function (s) { return ar(s.goalMin) + ' دقيقة خلصت'; },
      bodies: ['قفلت هدف النهارده، برافو عليك', 'الهدف خلص. ارتاح بقى، خدت حقك', 'كده النهارده حلو، قفلنا الهدف', 'عاش، الهدف خلص قبل اليوم ما يخلص', 'تمام كده، الهدف في الجيب', 'شغل حلو. ارتاح وارجع بكرة', 'قفلت المطلوب، وده اللي كان لازم', 'الهدف خلص. نام مرتاح']
    },
    'keep-going': {
      title: function (s) { return 'بقى معاك ' + ar(s.focusMin) + ' دقيقة النهارده'; },
      bodies: ['عايز تكمل شوية كمان؟', 'السهرة لسه فيها خير', 'لو ليك نفس، جلسة كمان ونقفل', 'مش مضطر، بس لو حابب نكمل', 'الوقت لسه بدري، كمل لو حابب', 'زيادة صغيرة كمان؟', 'احنا في المزاج، كمل لو عايز']
    },
    'after-session': {
      title: function (s, d) { return 'خلصت ' + ar(d) + ' دقيقة'; },
      bodies: ['خلصنا واحدة', 'تمام كده', 'جلسة حلوة', 'قربنا نخلص', 'كده بجد حلو', 'واحد ورا التاني', 'اللي بعده أقرب']
    },
    away: {
      title: function (s) { return 'بقالك ' + days(s.daysAway || 2); },
      bodies: ['وحشتني، نبدأ بحاجة صغيرة؟', 'فينك؟', 'الدنيا واخداك؟', 'مشوفتكش بقالك يومين', 'رجعت؟ يلا نكمل', 'نبدأ من جديد وبهدوء']
    },
    'paused-mid-session': {
      title: function () { return 'الجلسة واقفة'; },
      bodies: ['فاضل {left} دقيقة، نكمل؟', 'الجلسة مستنياك', 'وقفت في نص الحكاية', 'فاضل شوية ونخلص', 'نرجع نكمل؟', 'محتاج بريك؟ خده وارجع']
    },
    'session-started': {
      title: function () { return 'بدأنا'; },
      bodies: ['{session} دقيقة وأنا معاك', 'مش هزعجك غير لما تخلص', 'أول دقيقة أصعب حاجة', 'خلاص، ابدأ وأنا معاك', '{session} دقيقة وانت خلصت', 'سيب الدنيا بره']
    },
    'goal-missed': {
      title: function (s) { return 'خلصت ' + ar(s.focusMin) + ' من ' + ar(s.goalMin); },
      bodies: ['بكرة نكمل', 'مش وحش', 'فاضل {left} على الهدف، نقفلها؟', 'مش مهم الرقم، المهم رجعت', 'خدها واحدة واحدة']
    }
  };

  function fill(t, s) {
    return String(t)
      .replace('{session}', ar(s.sessionMin))
      .replace('{left}', ar(s.sessionLeftMin != null ? s.sessionLeftMin : s.leftMin))
      .replace('{focus}', ar(s.focusMin))
      .replace('{goal}', ar(s.goalMin))
      .replace('{save}', ar(s.streakSaveMin))
      .replace('{streak}', days(s.streak));
  }

  function days(n) {
    n = Math.round(+n || 0);
    if (n === 1) return 'يوم';
    if (n === 2) return 'يومين';
    return ar(n) + ' أيام';
  }

  /* one line per kind per night, never the one used last time */
  var ROTKEY = 'wia.nqr';
  function rotRead() { try { return JSON.parse(localStorage.getItem(ROTKEY)) || {}; } catch (e) { return {}; } }
  function rotWrite(r) { try { localStorage.setItem(ROTKEY, JSON.stringify(r)); } catch (e) {} }
  function pickIndex(kind, nightKey) {
    var r = rotRead();
    var list = (COPY[kind] && COPY[kind].bodies) || [];
    if (!list.length) return 0;
    var used = (r.used && r.used[nightKey] && r.used[nightKey][kind]) || [];
    var last = (r.last && r.last[kind] != null) ? r.last[kind] : -1;
    var idx = -1;
    for (var step = 1; step <= list.length; step++) {
      var c = (last + step + list.length) % list.length;
      if (used.indexOf(c) < 0) { idx = c; break; }
    }
    if (idx < 0) idx = (last + 1) % list.length;
    r.last = r.last || {};
    r.last[kind] = idx;
    r.used = r.used || {};
    r.used[nightKey] = r.used[nightKey] || {};
    r.used[nightKey][kind] = (used.concat([idx])).slice(-8);
    rotWrite(r);
    return idx;
  }
  function line(kind, s, doneMin, leftAfter, nightKey) {
    var c = COPY[kind];
    if (!c || !c.bodies || !c.bodies.length) return null;
    var idx = pickIndex(kind, nightKey || s.day);
    return { title: c.title(s, doneMin, leftAfter), body: fill(c.bodies[idx], s) };
  }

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

  /* the per-device sync key the app already sends; the wrapper uses it to
     authenticate its engagement posts to /notif */
  function syncKey() {
    try {
      var k = localStorage.getItem('wia.synck');
      return k ? String(k) : '';
    } catch (e) { return ''; }
  }

  function bridge(store, now) {
    now = now || new Date();
    var s = snap(store, now);
    var out = [];
    var nowMs = now.getTime();
    var seen = {};
    var suppressed = s.sessionRunning || s.goalMet;
    function add(kind, at, extra) {
      if (suppressed) return;                /* clock lines only */
      if (at < nowMs) return;                /* never in the past */
      var hh = new Date(at).getHours();
      if (hh >= QUIET_FROM && hh < QUIET_TO) return;   /* inside the quiet window */
      var tag = kind + '-' + s.day + (extra && extra.suffix ? '-' + extra.suffix : '');
      if (seen[tag]) return;                 /* one line per tag per day */
      seen[tag] = 1;
      var t = line(kind, s, extra && extra.doneMin, extra && extra.leftAfter, s.day + ':' + tag);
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
    /* the streak guard: three hours before his day ends, never before 4 AM,
       and only on a day he has not touched at all. A day that ends at midnight
       has nothing to save in the small hours, so no guard is sent for it. */
    var guardFloor = new Date(s.dayEndsAt);
    guardFloor.setHours(4, 0, 0, 0);
    var guardAt = Math.max(s.dayEndsAt - 180 * 60000, guardFloor.getTime());
    if (s.focusMin > 0 && s.leftMin > 0) {
      add('goal-missed', s.dayEndsAt - 10 * 60000, { minutes: s.leftMin, actions: A.only(), open: '#/' });
    }
    if (s.streak >= 1 && s.focusMin === 0 && !s.streakDoneToday && s.leftMin >= s.streakSaveMin && guardAt > nowMs && guardAt < s.dayEndsAt) {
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
      key: syncKey(),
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

  function eventAlarm(kind, store, extra, now) {
    now = now || new Date();
    var s = snap(store, now);
    if (extra && extra.sessionLeftMin != null) s.sessionLeftMin = extra.sessionLeftMin;
    if (extra && extra.sessionMin != null) s.sessionMin = extra.sessionMin;
    var tag = kind + '-' + s.day + '-' + now.getTime();
    var t = line(kind, s, 0, 0, s.day + ':' + tag);
    if (!t) return null;
    return {
      at: now.getTime() + 1500,
      tag: tag,
      kind: kind,
      title: t.title,
      body: t.body,
      minutes: (extra && extra.sessionMin) || 0,
      taskId: s.sessionTaskId || s.nextTaskId || null,
      actions: kind === 'session-started'
        ? [{ id: 'snooze', label: 'بعدين' }]
        : [{ id: 'start', label: 'نكمل' }, { id: 'snooze', label: 'بعدين' }],
      open: '#/focus'
    };
  }

  function pausedLine(store, leftMin, now) { return eventAlarm('paused-mid-session', store, { sessionLeftMin: Math.max(0, Math.round(leftMin)) }, now); }
  function startedLine(store, minutes, now) { return eventAlarm('session-started', store, { sessionMin: Math.round(minutes || 45) }, now); }

  /* the one event-driven line: right after a session ends */
  /* after the goal: one invitation to keep going, only at the end of a session,
     and never repeated unless he actually did another one */
  function keepGoing(store, now) {
    now = now || new Date();
    var s = snap(store, now);
    if (!s.goalMin || s.focusMin < s.goalMin) return null;
    var t = line('keep-going', s, 0, 0, s.day + ':keep');
    if (!t) return null;
    return {
      at: now.getTime() + 1500,
      tag: 'keep-going-' + s.day + '-' + now.getTime(),
      kind: 'keep-going',
      title: t.title,
      body: t.body,
      minutes: s.focusMin,
      taskId: s.sessionTaskId || null,
      actions: A.only(),
      open: '#/'
    };
  }

  /* the one line that fires the moment today's minutes first reach the goal */
  function goalHit(store, now) {
    now = now || new Date();
    var s = snap(store, now);
    if (!s.goalMin || s.focusMin < s.goalMin) return null;
    var t = line('goal-hit', s, s.focusMin, 0, s.day + ':goal');
    if (!t) return null;
    return {
      at: now.getTime() + 1500,
      tag: 'goal-hit-' + s.day,
      kind: 'goal-hit',
      title: t.title,
      body: t.body,
      minutes: s.goalMin,
      taskId: null,
      actions: A.only(),
      open: '#/'
    };
  }

  function afterSession(store, secs, now) {
    now = now || new Date();
    var s = snap(store, now);
    var doneMin = Math.round((+secs || 0) / 60);
    var leftAfter = Math.max(0, s.leftMin - doneMin);   /* the session may not be saved yet */
    if (!doneMin || s.goalMet || leftAfter === 0) return null;   /* never after the goal is met */
    var t = line('after-session', s, doneMin, leftAfter, s.day + ':post-' + doneMin);
    return {
      at: now.getTime() + 1500,
      tag: 'after-session-' + s.day + '-' + now.getTime(),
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
    bridge: bridge, syncKey: syncKey, goalHit: goalHit, keepGoing: keepGoing, daysAway: daysAway, installHook: installHook, setAlarms: setAlarms, afterSession: afterSession, snap: snap,
    engagement: engagement, onOpen: onOpen, onSessionStart: onSessionStart, markSent: markSent,
    pushPending: pushPending, takePending: takePending, pausedLine: pausedLine, startedLine: startedLine,
    pickNext: pickNext, sessionMin: sessionMin, streak: streakOf, minsOn: minsOn,
    dayKey: dayKey, dayStartOf: dayStartOf, dayEndOf: dayEndOf, ar: ar, COPY: COPY, line: line
  };
  root.WIA_NOTIFY = API;
})(typeof window !== 'undefined' ? window : globalThis);
/* Where I'm At - notification glue that rides alongside the live bundle.
   Reads the store from localStorage (the app saves on every change), so it
   never has to reach inside the bundle. Loads after WIA_NOTIFY. */
(function (root) {
  'use strict';
  var KEY = 'wia.v1';
  var WORKER = 'https://where-im-at-push.yousefmuhammad217.workers.dev';

  function readStore() {
    try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch (e) { return null; }
  }

  function refresh() {
    var s = readStore();
    if (!s || !root.WIA_NOTIFY) return null;
    try {
      return root.WIA_NOTIFY.setAlarms(s, new Date());

    } catch (e) { return null; }
  }

  /* ---- what he does with a session, watched from the store ---- */
  var prevActive = null;
  function bankedRecently(store, now) {
    var d = new Date();
    var pad = function (n) { return (n < 10 ? '0' : '') + n; };
    var day = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    return (store.sessions || []).some(function (x) {
      return x && x.date === day && (+x.end || 0) > Date.now() - 60000;
    });
  }
  function push(line) {
    if (!line) return;
    try { root.WIA_NOTIFY.pushPending(line, new Date()); } catch (e) {}
    refresh();
  }
  function watch() {
    var s = readStore();
    if (!s) return;
    var a = s.active || null;
    var now = new Date();

    /* the minutes may have been logged on another device: if today's goal is
       already met and the line has not been shown today, show it now */
    try {
      var sn0 = root.WIA_NOTIFY.snap(s, now);
      if (sn0.goalMet && !goalAnnounced(sn0.day)) announceGoal(s, now);
    } catch (e9) {}

    if (prevActive && a && prevActive.running && !a.running) {
      /* he paused a running session */
      var left = Math.max(0, Math.round(((a.modeMs || 0) - (a.acc || 0)) / 60000));
      push(root.WIA_NOTIFY.pausedLine(s, left, now));
    } else if (!prevActive && a && a.running) {
      /* he just started one */
      push(root.WIA_NOTIFY.startedLine(s, Math.round((a.modeMs || 0) / 60000), now));
    } else if (prevActive && !a) {
      if (bankedRecently(s, now)) {
        var secs = (prevActive.acc || 0) + (Date.now() - (prevActive.startedAt || Date.now()));
        var sn = root.WIA_NOTIFY.snap(s, now);
        if (sn.goalMet) {
          /* the goal line once, then one invitation per finished session after it */
          if (!goalAnnounced(sn.day)) announceGoal(s, now);
          else announceKeep(s, now);
        } else {
          push(root.WIA_NOTIFY.afterSession(s, Math.round(secs / 1000), now));
        }
      } else {
        /* left without finishing */
        var l2 = Math.max(0, Math.round(((prevActive.modeMs || 0) - (prevActive.acc || 0)) / 60000));
        push(root.WIA_NOTIFY.pausedLine(s, l2, now));
      }
    }
    prevActive = a;
    refresh();
  }

  function goalAnnounced(day) {
    try { return localStorage.getItem('wia.goalHit') === day; } catch (e) { return false; }
  }
  /* a line raised here also goes to the worker so the phone can pick it up */
  function postLine(line) {
    try {
      var k = root.WIA_NOTIFY && root.WIA_NOTIFY.syncKey ? root.WIA_NOTIFY.syncKey() : '';
      if (!k || !line || !line.tag) return;
      root.fetch(WORKER + '/goal?k=' + encodeURIComponent(k), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(line)
      }).catch(function () {});
    } catch (e) {}
  }

  function announceGoal(s, now) {
    var g = root.WIA_NOTIFY.goalHit(s, now);
    if (!g) return false;
    try { localStorage.setItem('wia.goalHit', String(g.tag).slice(-10)); } catch (e) {}
    push(g);
    postLine(g);
    return true;
  }
  function announceKeep(s, now) {
    var g = root.WIA_NOTIFY.keepGoing(s, now);
    if (!g) return false;
    push(g);
    postLine(g);
    return true;
  }

  /* ---- a tap on a notification: #/focus/<taskId> ---- */
  var starting = false;
  function routeFocus() {
    var m = /^#\/focus\/([A-Za-z0-9_-]+)$/.exec(location.hash || '');
    if (!m || starting) return;
    var s = readStore();
    if (!s) return;
    if (s.active) return; /* a session is already running: just show it, never restart it */
    var t = (s.tasks || []).filter(function (x) { return x.id === m[1]; })[0];
    var mins = t && +t.est > 0 ? +t.est : (+((s.settings || {}).goalMin) || 45);
    starting = true;
    s.active = { taskId: m[1], startedAt: Date.now(), acc: 0, running: true, mode: 'focus', modeMs: Math.round(mins * 60000) };
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {}
    try { root.WIA_NOTIFY.onSessionStart(new Date()); } catch (e2) {}
    try { sessionStorage.setItem('wia.focusStart', m[1]); } catch (e3) {}
    try { location.hash = '#/focus/' + m[1]; } catch (e4) {}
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
      var t = root.WIA_NOTIFY.line(snap.nextTask ? 'next-task' : 'away', snap, 0, 0, 'test:' + p.dayKey);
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
    var payload = { v: 2, key: p.key, dayKey: p.dayKey, context: p.context, alarms: [line] };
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

  /* ---- desktop: a heads-up five minutes before the session ends ---- */
  var deskFired = {};
  function deskRemaining(a) {
    if (!a || !a.running) return null;
    var total = a.modeMs || 0;
    if (!total) return null;
    var acc = a.acc || 0;
    var since = a.startedAt ? (Date.now() - a.startedAt) : 0;
    return Math.round((total - acc - since) / 1000);
  }
  function deskTitle(store, a) {
    var t = (store.tasks || []).filter(function (x) { return x && x.id === a.taskId; })[0];
    var n = t && t.title ? String(t.title) : 'الجلسة';
    n = n.replace(/^[^:]{1,16}:\s*/, '').replace(/\s+/g, ' ').trim();
    var i = n.indexOf(' (');
    if (i >= 8) n = n.slice(0, i).trim();
    return n.length > 28 ? n.slice(0, 27).replace(/\s+$/, '') + '…' : n;
  }
  function deskShow(title, body, tag) {
    root.__wiaDeskFired = (root.__wiaDeskFired || []).concat([title + ' | ' + body + '@' + Date.now()]);
    try {
      if (root.Notification && root.Notification.permission === 'granted') {
        var n = new root.Notification(title, { body: body, tag: tag, icon: './icon-192.png', requireInteraction: false });
        n.onclick = function () { try { root.focus(); } catch (e) {} try { n.close(); } catch (e2) {} };
        return true;
      }
    } catch (e3) {}
    try {
      navigator.serviceWorker.getRegistration().then(function (r) {
        if (r && r.showNotification) r.showNotification(title, { body: body, tag: tag, icon: './icon-192.png' });
      });
    } catch (e4) {}
    return false;
  }
  function deskCheck() {
    var s = readStore();
    if (!s) return null;
    var a = s.active;
    var left = deskRemaining(a);
    if (left === null || left <= 0) return null;
    var total = Math.round((a.modeMs || 0) / 1000);
    var warn = Math.min(300, Math.round(total / 2));
    if (left > warn) return null;
    var key = 'a' + (a.startedAt || 0) + ':' + (a.modeMs || 0);
    if (deskFired[key]) return null;
    deskFired[key] = 1;
    var mins = Math.max(1, Math.round(left / 60));
    var title = 'فاضل ' + root.WIA_NOTIFY.ar(mins) + (mins === 1 ? ' دقيقة' : ' دقايق');
    var body = '«' + deskTitle(s, a) + '» — التايمر قرّب يخلص';
    deskShow(title, body, 'wia-5min-' + key);
    return title;
  }
  function deskAsk() {
    try {
      if (!root.Notification || root.Notification.permission !== 'default') return;
      if (localStorage.getItem('wia.deskAsk')) return;
      localStorage.setItem('wia.deskAsk', '1');
      root.Notification.requestPermission();
    } catch (e) {}
  }

  /* ---- stats screen: the heatmap opens on minutes and fits its card ---- */
  function heatmapFix() {
    if (document.getElementById('wia-hm-fix')) return;
    var st = document.createElement('style');
    st.id = 'wia-hm-fix';
    st.textContent = '.hmg{grid-auto-columns:minmax(0,1fr);width:100%}.hmg i{min-width:0;width:100%}.hml{width:100%;overflow:hidden;white-space:nowrap}.hm{overflow:hidden}';
    document.head.appendChild(st);
  }
  function heatmapDefault() {
    try {
      var card = document.querySelector('.hm');
      if (!card || card.__wiaDef) return;
      var seg = card.querySelector('.seg');
      if (!seg) return;
      card.__wiaDef = 1;
      var on = seg.querySelector('span.on');
      if (on && on.innerText.trim() === 'Tasks') {
        var f = [].filter.call(seg.querySelectorAll('span'), function (x) { return x.innerText.trim() === 'Focus'; })[0];
        if (f) f.click();
      }
    } catch (e) {}
  }
  /* ---- native study session bridge (Android wrapper). No-op in a plain browser. ---- */
  var ssPushed = { on: false, running: false, taskId: null };
  var ssWant = null, ssGoing = false, ssInit = false;
  function SS() { try { return root.StudySession || null; } catch (e) { return null; } }
  function ssHas() { var b = SS(); return !!(b && typeof b.start === 'function'); }
  function ssTaskTitle(s, id) {
    try {
      var t = (s.tasks || []).filter(function (x) { return x.id === id; })[0];
      return t && t.title ? String(t.title) : '';
    } catch (e) { return ''; }
  }
  /* app -> native: mirror what he does in the app */
  function ssPush() {
    if (!ssHas()) return;
    var s = readStore(); if (!s) return;
    var b = SS();
    var a = s.active || null;
    var running = !!(a && a.running);
    if (!a) {
      if (ssPushed.on) { try { if (b.stop) b.stop(); } catch (e) {} }
      ssPushed = { on: false, running: false, taskId: null };
      return;
    }
    if (!ssPushed.on && !ssInit) {
      /* first look after a launch: if the wrapper already holds this session,
         follow its clock instead of starting a second one */
      var st0 = ssState();
      if (st0 && (st0.running || st0.paused)) {
        ssPushed = { on: true, running: st0.running, taskId: a.taskId || null };
        ssInit = true;
        if (st0.running !== running) { try { ssReconcile(); } catch (e0) {} }
        return;
      }
    }
    ssInit = true;
    if (ssPushed.on && (a.taskId || null) !== ssPushed.taskId) {
      try { if (b.stop) b.stop(); } catch (e) {}
      ssPushed = { on: false, running: false, taskId: null };
    }
    if (!ssPushed.on) {
      var subject = ssTaskTitle(s, a.taskId) || 'Free session';
      var dur = Math.round(+(a.modeMs || 0)) || 0;
      try { b.start({ subject: subject, durationMs: dur }); } catch (e) {}
      ssPushed = { on: true, running: running, taskId: a.taskId || null };
      return;
    }
    if (running !== ssPushed.running) {
      try { running ? b.resume() : b.pause(); } catch (e) {}
      ssPushed.running = running;
    }
  }
  function ssState() {
    var b = SS(); if (!b || typeof b.getState !== 'function') return null;
    var st = null;
    try { st = b.getState(); } catch (e) { return null; }
    if (!st || typeof st !== 'object') return null;
    var k = String(st.state || st.status || '').toLowerCase();
    var running = typeof st.running === 'boolean' ? st.running : (k === 'running' || k === 'active' || k === 'started');
    var paused = typeof st.paused === 'boolean' ? st.paused : (k === 'paused');
    var ended = st.active === false || k === 'ended' || k === 'stopped' || k === 'finished' || k === 'idle' || k === 'none' || k === 'complete';
    if (ended) { running = false; paused = false; }
    return { state: k, running: running, paused: paused, ended: ended };
  }
  function ssToggle() { return document.querySelector('.controls .round') || document.querySelector('.dk-pause'); }
  function ssEndBtn() { return document.querySelector('.controls .end') || document.querySelector('.dk-endlink'); }
  /* native -> app: run the app's own pause/resume/end so its data stays exact */
  function ssApply(want) {
    try {
      if (want === 'end') {
        var e = ssEndBtn();
        if (e) { e.click(); ssWant = null; return true; }
        return false;
      }
      var t = ssToggle();
      if (t) { t.click(); ssWant = null; return true; }
      return false;
    } catch (err) { return false; }
  }
  function ssReconcile() {
    if (!ssHas()) return;
    var st = ssState(); if (!st) return;
    var s = readStore(); if (!s) return;
    var a = s.active || null;
    if (!a) { ssWant = null; return; }
    if (st.ended) ssWant = 'end';
    else if (st.paused && a.running) ssWant = 'pause';
    else if (st.running && !a.running) ssWant = 'resume';
    else { ssWant = null; return; }
    ssApplyOrGo();
  }
  function ssApplyOrGo() {
    if (!ssWant || document.hidden) return;
    if (ssApply(ssWant)) return;
    if (ssGoing) return;
    ssGoing = true;
    var back = location.hash || '#/';
    var a = (readStore() || {}).active || {};
    try { location.hash = '#/focus/' + (a.taskId || 'free'); } catch (e) {}
    setTimeout(function () {
      if (!ssApply(ssWant)) ssWant = null;
      setTimeout(function () {
        ssGoing = false;
        if (back && location.hash !== back) { try { location.hash = back; } catch (e2) {} }
      }, 400);
    }, 700);
  }
  function ssBoot() {
    try {
      var b = SS();
      if (b && typeof b.addListener === 'function') {
        b.addListener('stateChanged', function () { try { ssReconcile(); } catch (e) {} });
      }
    } catch (e) {}
    setTimeout(function () { try { ssReconcile(); } catch (e4) {} }, 700);
    try { ssPush(); } catch (e2) {}
    setInterval(function () { try { ssPush(); } catch (e3) {} }, 1000);
  }

  /* ---- home: the goal card's third stat shows today's focus, not the streak ---- */
  function fmtHM(m) {
    m = Math.max(0, Math.round(+m || 0));
    if (m < 60) return m + 'm';
    var h = Math.floor(m / 60), r = m % 60;
    return h + 'h' + (r ? ' ' + r + 'm' : '');
  }
  function goalCardMins(card) {
    try {
      var spans = card.querySelectorAll('span');
      for (var i = 0; i < spans.length; i++) {
        var m = /^(\d+)\s*min$/.exec(spans[i].textContent.trim());
        if (m) return +m[1];
      }
    } catch (e) {}
    try {
      var s = readStore();
      var sn = s && root.WIA_NOTIFY ? root.WIA_NOTIFY.snap(s, new Date()) : null;
      if (sn && typeof sn.focusMin === 'number') return sn.focusMin;
    } catch (e) {}
    return null;
  }
  function goalCardFix() {
    try {
      var labels = document.querySelectorAll('.card .muted');
      for (var i = 0; i < labels.length; i++) {
        var lab = labels[i];
        if (lab.textContent.trim() !== 'Streak') continue;
        var card = lab.closest ? lab.closest('.card') : null;
        if (!card) continue;
        var mins = goalCardMins(card);
        if (mins === null) continue;
        var val = lab.parentNode ? lab.parentNode.querySelector('b') : null;
        var txt = fmtHM(mins);
        if (val && val.textContent.trim() !== txt) val.textContent = txt;
        if (lab.textContent.trim() !== 'Focus') lab.textContent = 'Focus';
      }
    } catch (e) {}
  }
  var hmTimer = null;
  function watchHeatmap() {
    try {
      heatmapFix();
      var mo = new MutationObserver(function () {
        if (hmTimer) return;
        hmTimer = setTimeout(function () { hmTimer = null; heatmapDefault(); goalCardFix(); if (ssWant) ssApply(ssWant); }, 80);
      });
      mo.observe(document.body, { childList: true, subtree: true });
      heatmapDefault();
      goalCardFix();
    } catch (e) {}
  }

  function boot() {
    refresh();
    try {
      var s0 = readStore();
      var sn0 = s0 ? root.WIA_NOTIFY.snap(s0, new Date()) : null;
      if (sn0 && sn0.goalMet && !goalAnnounced(sn0.day)) announceGoal(s0, new Date());
    } catch (e0) {}
    try { prevActive = (readStore() || {}).active || null; } catch (e) {}
    routeFocus();
    watchHeatmap();
    try { ssBoot(); } catch (e8) {}
    window.addEventListener('hashchange', routeFocus);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) { watch(); try { ssReconcile(); ssPush(); } catch (e9) {} } });
    window.addEventListener('pageshow', function () { refresh(); });
    setInterval(watch, 20000);
    setInterval(function () { try { deskCheck(); } catch (e6) {} }, 1000);
    document.addEventListener('click', function () {
      try {
        var s2 = readStore();
        if (s2 && s2.active && s2.active.running) deskAsk();
      } catch (e7) {}
    }, true);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else setTimeout(boot, 0);

  root.WIA_NOTIFY_APP = { refresh: refresh, watch: watch, routeFocus: routeFocus, testLine: testLine, deskCheck: deskCheck, deskAsk: deskAsk, ssPush: ssPush, ssReconcile: ssReconcile, ssState: ssState };
})(typeof window !== 'undefined' ? window : globalThis);
