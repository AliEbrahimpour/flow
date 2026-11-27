/*
  schematic.js — the OVN live schematic engine.
  Classic script (no modules): works over file:// and any static server.

  Model: each scenario is a list of steps. A step may move packets along the
  svg guide paths (chains run in parallel, motions inside a chain run one
  after another), light nodes and pipeline chips, and write to the console.
*/
(function () {
  'use strict';

  var svgNS = 'http://www.w3.org/2000/svg';
  var svg = document.getElementById('ovn-svg');
  var app = document.getElementById('ovn-app');
  if (!svg || !app) return;

  var litsG = svg.querySelector('[data-lits]');
  var packetsG = svg.querySelector('[data-packets]');
  var stepsEl = app.querySelector('[data-steps]');
  var narrationEl = app.querySelector('[data-narration]');
  var consoleLines = app.querySelector('[data-console-lines]');
  var insightEl = document.querySelector('[data-insight]');
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ------------------------------------------------------------------ copy */
  var SCENARIOS = {
    eastwest: {
      ready: 'سناریوی «بستهٔ east-west» آماده است — دکمهٔ اجرا را بزنید.',
      insight: 'هر فریم فقط یک بار از fabric می‌گذرد؛ تصمیم forwarding با اطلاعات binding در پایگاه‌دادهٔ southbound، روی hypervisor مبدأ گرفته می‌شود.',
      steps: [
        {
          t: 'ارسال فریم از vm-a',
          d: 'vm-a فریم Ethernet را با MAC مقصد vm-b روی vNIC می‌فرستد؛ فریم وارد br-int روی compute-01 می‌شود.',
          log: ['[vm-a] eth0 tx frame dst=fa:16:3e:bb:20 len=118', 'data'],
          chains: [[{ p: 'p-va-br1', dur: 1000 }]],
          nodes: ['vm-a']
        },
        {
          t: 'پایپ‌لاین ingress',
          d: 'پایپ‌لاین ingress اجرا می‌شود: پورت منطقی مبدأ شناسایی و datapath متناظر — ls-net-a — انتخاب می‌شود.',
          log: ['[br-int@c01] in_port=vm-a dp=ls-net-a pipeline start', 'data'],
          chains: [], nodes: ['br-int1'], chips: ['chip1-in'], logical: ['lv-lsa'], wait: 1300
        },
        {
          t: 'lookup در جدول l2',
          d: 'جدول forwarding: MAC مقصد به logical port متعلق به vm-b اشاره می‌کند و binding آن روی compute-02 است — پس فریم باید از تانل برود.',
          log: ['[br-int@c01] l2 dst fa:16:3e:bb:20 → lport vm-b (remote chassis)', 'data'],
          chains: [], nodes: ['br-int1'], chips: ['chip1-l2', 'chip1-out'], logical: ['lv-vb'], wait: 1400
        },
        {
          t: 'کپسولهٔ Geneve',
          d: 'در br-tun فریم داخل Geneve کپسوله می‌شود — شناسهٔ datapath و پورت در tunnel key — و روی underlay فیزیکی به compute-02 می‌رود.',
          log: ['[br-tun@c01] encap geneve vni=0x2a dst=10.0.0.12 udp/6081', 'data'],
          chains: [[{ p: 'p-br1-down', dur: 420 }, { p: 'p-tunnel', dur: 1900 }]],
          nodes: ['br-tun1']
        },
        {
          t: 'decapsulate در مقصد',
          d: 'روی compute-02 بسته از Geneve خارج می‌شود؛ از روی tunnel metadata معلوم است فریم متعلق به کدام datapath و logical port است.',
          log: ['[br-tun@c02] decap geneve vni=0x2a metadata in_port=tunnel', 'data'],
          chains: [[{ p: 'p-br2-up', dur: 500 }]],
          nodes: ['br-tun2']
        },
        {
          t: 'پایپ‌لاین egress',
          d: 'پایپ‌لاین egress روی br-int مقصد اجرا می‌شود و پورت خروجی — vNIC متعلق به vm-b — انتخاب می‌شود.',
          log: ['[br-int@c02] egress pipeline dp=ls-net-a out_port=vm-b', 'data'],
          chains: [], nodes: ['br-int2'], chips: ['chip2-in', 'chip2-l2', 'chip2-out'], logical: ['lv-lsa'], wait: 1300
        },
        {
          t: 'تحویل به vm-b',
          d: 'vm-b فریم را دریافت می‌کند. در کل این مسیر هیچ network nodeای وجود نداشت — همه‌چیز روی خود hypervisorها تصمیم گرفته شد.',
          log: ['[vm-b] eth0 rx frame src=fa:16:3e:aa:10 len=118', 'data'],
          chains: [[{ p: 'p-br2-vb', dur: 800 }]],
          nodes: ['vm-b']
        }
      ]
    },
    routed: {
      ready: 'سناریوی «عبور از logical router» آماده است — دکمهٔ اجرا را بزنید.',
      insight: 'routing کاملاً توزیع‌شده است: همان chassis مبدأ همهٔ کار lr0 را انجام می‌دهد — هیچ router namespace یا network node مرکزی در مسیر نیست.',
      steps: [
        {
          t: 'فریم به سمت gateway',
          d: 'vm-c در subnet دیگری است (10.2.0.0/24)؛ پس vm-a فریم را به MAC گیت‌وی — پورت lr0 روی ls-net-a — می‌فرستد.',
          log: ['[vm-a] eth0 tx frame dst=fa:16:3e:9w:01 (lr0 gateway)', 'data'],
          chains: [[{ p: 'p-va-br1', dur: 1000 }]],
          nodes: ['vm-a']
        },
        {
          t: 'routing توزیع‌شده، همین‌جا',
          d: 'مرحلهٔ l3: جدول route مربوط به lr0 همین‌جا روی compute-01 اجرا می‌شود — longest-prefix-match برای 10.2.0.20 و خروجی lrp-net-b. هیچ router applianceای در کار نیست.',
          log: ['[br-int@c01] l3 dst 10.2.0.20 → lrp-net-b ttl--', 'data'],
          chains: [], nodes: ['br-int1'], chips: ['chip1-in', 'chip1-l3'], logical: ['lv-lr0'], wait: 1600
        },
        {
          t: 'بازنویسی هدر و lookup',
          d: 'هدر بازنویسی می‌شود: src MAC ← پورت lr0 روی net-b، dst MAC ← vm-c. سپس forwarding روی ls-net-b پورت vm-c را پیدا می‌کند — binding روی compute-02.',
          log: ['[br-int@c01] rewrite src/dst mac · l2 ls-net-b → vm-c (remote)', 'data'],
          chains: [], nodes: ['br-int1'], chips: ['chip1-l2', 'chip1-out'], logical: ['lv-lsb', 'lv-vc'], wait: 1500
        },
        {
          t: 'کپسولهٔ Geneve',
          d: 'از اینجا به بعد مثل east-west است: فریمِ routeشده در br-tun کپسوله و روی underlay به compute-02 می‌رود.',
          log: ['[br-tun@c01] encap geneve vni=0x2b dst=10.0.0.12 udp/6081', 'data'],
          chains: [[{ p: 'p-br1-down', dur: 420 }, { p: 'p-tunnel', dur: 1900 }]],
          nodes: ['br-tun1']
        },
        {
          t: 'decapsulate در مقصد',
          d: 'روی compute-02 بسته decapsulate می‌شود و وارد پایپ‌لاین datapath دوم — ls-net-b — می‌شود.',
          log: ['[br-tun@c02] decap geneve vni=0x2b dp=ls-net-b', 'data'],
          chains: [[{ p: 'p-br2-up', dur: 500 }]],
          nodes: ['br-tun2']
        },
        {
          t: 'تحویل به vm-c',
          d: 'پایپ‌لاین egress روی ls-net-b اجرا و فریم به vm-c تحویل می‌شود — routing در هیچ لحظه‌ای chassis مشخصی نداشت.',
          log: ['[vm-c] eth0 rx frame src=fa:16:3e:rt:02 (lr0) ttl=63', 'data'],
          chains: [[{ p: 'p-br2-vc', dur: 800 }]],
          nodes: ['br-int2', 'vm-c'], chips: ['chip2-in', 'chip2-l2', 'chip2-out'], logical: ['lv-lsb']
        }
      ]
    },
    arp: {
      ready: 'سناریوی «پاسخ ARP محلی» آماده است — دکمهٔ اجرا را بزنید.',
      insight: 'پاسخ ARP روی همان hypervisor مبدأ ساخته می‌شود — هیچ broadcastای وارد fabric نمی‌شود و بار broadcast در کلود حذف می‌شود.',
      steps: [
        {
          t: 'ARP request برادکست',
          d: 'vm-a می‌خواهد MAC متناظر 10.1.0.20 — یعنی vm-b — را بداند و یک ARP request برادکست می‌فرستد.',
          log: ['[vm-a] arp who-has 10.1.0.20 tell 10.1.0.10', 'data'],
          chains: [[{ p: 'p-va-br1', dur: 900 }]],
          nodes: ['vm-a']
        },
        {
          t: 'responder در پایپ‌لاین',
          d: 'در مرحلهٔ arp پایپ‌لاین، flow از قبل جواب را می‌داند: OVN نگاشت IP↔MAC را از پایگاه‌دادهٔ NB گرفته و responder همین‌جا روی compute-01 است.',
          log: ['[br-int@c01] arp responder hit 10.1.0.20 → fa:16:3e:bb:20', 'data'],
          chains: [], nodes: ['br-int1'], chips: ['chip1-in', 'chip1-arp'], wait: 1600
        },
        {
          t: 'پاسخ محلی، بدون flood',
          d: 'پاسخ ARP با همان OpenFlow ساخته و مستقیم به vm-a برمی‌گردد. request اصلاً از hypervisor خارج نشد — نه broadcast روی fabric، نه تانل.',
          log: ['[br-int@c01] arp reply → vm-a local no-flood', 'data'],
          chains: [[{ p: 'p-arp-ret', dur: 900 }]],
          nodes: ['br-int1', 'vm-a'], chips: ['chip1-out']
        },
        {
          t: 'چرا این مهم است',
          d: 'در یک cloud با هزاران VM همین یک تصمیم، سیل برادکست ARP را نزدیک به صفر می‌کند — بقیهٔ ترافیکeast-west از سناریوی اول می‌گذرد.',
          log: ['[vm-a] arp cache add 10.1.0.20 fa:16:3e:bb:20', 'data'],
          chains: [], nodes: ['vm-a'], wait: 1700
        }
      ]
    },
    control: {
      ready: 'سناریوی «انتشار کانفیگ» آماده است — دکمهٔ اجرا را بزنید.',
      insight: 'کنترل‌پلین کاملاً declarative است: فقط desired state در NB نوشته می‌شود و زنجیرهٔ northd ← SB ← controller آن را به flowهای OpenFlow تبدیل می‌کند.',
      steps: [
        {
          t: 'نوشتن در NB',
          d: 'اپراتور یک port می‌سازد؛ درایور ML2/OVN در Neutron آن را به logical switch port ترجمه و در پایگاه‌دادهٔ northbound می‌نویسد.',
          log: ['[nb] txn logical_switch_port create vm-a ls=ls-net-a', 'ctrl'],
          chains: [[{ p: 'p-c1', dur: 900, kind: 'ctrl' }]],
          nodes: ['nd-neutron', 'nd-nb']
        },
        {
          t: 'اطلاع به ovn-northd',
          d: 'ovsdb-server مربوط به NB تغییر را push می‌کند؛ northd مشترک (monitor) همهٔ جدول‌های NB است و بیدار می‌شود.',
          log: ['[northd] nb notify: lsp vm-a added', 'ctrl'],
          chains: [[{ p: 'p-c2', dur: 850, kind: 'ctrl' }]],
          nodes: ['nd-nb', 'nd-northd']
        },
        {
          t: 'ترجمه و نوشتن در SB',
          d: 'northd پورت را به logical flowها و port binding ترجمه می‌کند و در SB می‌نویسد — حالا معلوم است vm-a باید روی کدام chassis سرویس بگیرد.',
          log: ['[sb] txn port_binding vm-a dp=ls-net-a + logical_flows', 'ctrl'],
          chains: [[{ p: 'p-c3', dur: 850, kind: 'ctrl' }]],
          nodes: ['nd-northd', 'nd-sb']
        },
        {
          t: 'push به همهٔ chassisها',
          d: 'ovsdb-server مربوط به SB تغییر را به تمام ovn-controllerها push می‌کند — هر کدام فقط بخشی را که به chassis خودشان مربوط است برمی‌دارند.',
          log: ['[ctrl@c01] sb update port_binding vm-a', 'ctrl'],
          log2: ['[ctrl@c02] sb update (no local binding)', 'ctrl'],
          chains: [[{ p: 'p-c4a', dur: 1200, kind: 'ctrl' }], [{ p: 'p-c4b', dur: 1200, kind: 'ctrl' }]],
          nodes: ['nd-sb', 'nd-ctrl1', 'nd-ctrl2']
        },
        {
          t: 'نصب قواعد OpenFlow',
          d: 'هر controller قواعد OpenFlow تازه را محاسبه و روی br-int و br-tun همان ماشین نصب می‌کند — با همان پروتکل OpenFlow روی OVS.',
          log: ['[ovs@c01] flow add table=32 prio=100 ip,dl_dst=fa:16:3e:bb:20', 'ctrl'],
          log2: ['[ovs@c02] flow add table=32 prio=100 arp responder', 'ctrl'],
          chains: [[{ p: 'p-c5a', dur: 800, kind: 'ctrl' }], [{ p: 'p-c5b', dur: 800, kind: 'ctrl' }]],
          nodes: ['nd-ctrl1', 'nd-ctrl2', 'br-int1', 'br-int2']
        },
        {
          t: 'دیتاپلین آماده است',
          d: 'از این لحظه مسیر بسته‌ها آماده است — سناریوی «بستهٔ east-west» را اجرا کنید تا همان کانفیگ را در عمل ببینید.',
          log: ['[ovn] datapath ls-net-a ready on 2 chassis', 'ctrl'],
          chains: [], nodes: ['br-int1', 'br-int2', 'br-tun1', 'br-tun2'], wait: 1800
        }
      ]
    }
  };

  /* ------------------------------------------------------------------ engine */
  var pathCache = {};
  function guide(id) {
    if (!pathCache[id]) {
      var el = svg.querySelector('#' + id);
      if (!el) return null;
      pathCache[id] = { el: el, len: el.getTotalLength() };
    }
    return pathCache[id];
  }

  function el(id) { return svg.querySelector('#' + id); }

  function clearNodeStates() {
    svg.querySelectorAll('.nd.on, .lv-sw.on, .lv-lr.on, .lv-port.on, #lv-lsa.on, #lv-lsb.on, #lv-lr0.on, .chip.on').forEach(function (n) {
      n.classList.remove('on');
    });
    svg.querySelectorAll('[id^="lv-"]').forEach(function (n) { n.classList.remove('on'); });
  }

  function setNodes(ids, on) {
    (ids || []).forEach(function (id) {
      var n = el(id);
      if (n) n.classList.toggle('on', on !== false);
    });
  }

  /* lit overlay per guide path, created on demand */
  var litCache = {};
  function litFor(id, kind) {
    var key = id + ':' + (kind || 'data');
    if (litCache[key]) return litCache[key];
    var g = guide(id);
    if (!g) return null;
    var p = document.createElementNS(svgNS, 'path');
    p.setAttribute('d', g.el.getAttribute('d'));
    p.setAttribute('class', 'lit lit--' + (kind === 'ctrl' ? 'ctrl' : 'data'));
    p.setAttribute('stroke-width', '3');
    p.style.opacity = '0';
    litsG.appendChild(p);
    litCache[key] = { el: p, len: g.len };
    return litCache[key];
  }

  function makePacket(kind) {
    var g = document.createElementNS(svgNS, 'g');
    g.setAttribute('class', 'pkt pkt--' + (kind === 'ctrl' ? 'ctrl' : 'data'));
    var halo = document.createElementNS(svgNS, 'circle');
    halo.setAttribute('class', 'halo');
    halo.setAttribute('r', '9');
    var core = document.createElementNS(svgNS, 'circle');
    core.setAttribute('class', 'core');
    core.setAttribute('r', '4');
    g.appendChild(halo);
    g.appendChild(core);
    packetsG.appendChild(g);
    return g;
  }

  /* clock: elapsed time only accrues while playing */
  var playing = false;
  var speed = 1;
  var tweens = [];
  var timers = [];
  var rafId = null;
  var lastT = 0;

  function loop(t) {
    rafId = requestAnimationFrame(loop);
    if (!playing) { lastT = t; return; }
    var dt = (t - lastT) * speed;
    lastT = t;
    for (var i = tweens.length - 1; i >= 0; i--) {
      var tw = tweens[i];
      tw.acc += dt;
      var p = Math.min(1, tw.acc / tw.dur);
      tw.step(p);
      if (p >= 1) {
        tweens.splice(i, 1);
        tw.done();
      }
    }
  }
  rafId = requestAnimationFrame(loop);

  function after(ms, fn) {
    /* timer honouring pause+speed: implemented as a tween without visuals */
    return new Promise(function (resolve) {
      if (reduced) { fn(); resolve(); return; }
      tweens.push({ acc: 0, dur: ms, step: function () {}, done: function () { fn(); resolve(); } });
    });
  }

  function movePacket(pathId, dur, kind) {
    return new Promise(function (resolve) {
      var g = guide(pathId);
      if (!g) { resolve(); return; }
      var lit = litFor(pathId, kind);
      var pkt = makePacket(kind);
      var L = g.len;
      if (lit) {
        lit.el.style.transition = 'none';
        lit.el.style.opacity = '1';
        lit.el.setAttribute('stroke-dasharray', '0 ' + (L + 1));
      }
      if (reduced || dur < 60) {
        if (lit) {
          lit.el.setAttribute('stroke-dasharray', L + ' ' + L);
          fadeLit(lit, 250);
        }
        pkt.remove();
        resolve();
        return;
      }
      tweens.push({
        acc: 0, dur: dur,
        step: function (p) {
          var pt = g.el.getPointAtLength(p * L);
          pkt.setAttribute('transform', 'translate(' + pt.x + ' ' + pt.y + ')');
          if (lit) lit.el.setAttribute('stroke-dasharray', (p * L) + ' ' + L);
        },
        done: function () {
          setTimeout(function () { pkt.remove(); }, 320);
          if (lit) fadeLit(lit, 350);
          resolve();
        }
      });
    });
  }

  function fadeLit(lit, delay) {
    setTimeout(function () {
      lit.el.style.transition = 'opacity 700ms ease';
      lit.el.style.opacity = '0';
      setTimeout(function () {
        lit.el.setAttribute('stroke-dasharray', '0 ' + (lit.len + 1));
      }, 720);
    }, delay);
  }

  /* ------------------------------------------------------------------ console */
  var logCount = 0;
  function log(line) {
    if (!line) return;
    var div = document.createElement('div');
    div.className = 'ln ln--' + (line[1] === 'ctrl' ? 'ctrl' : 'data');
    var t = document.createElement('span');
    t.className = 't';
    var d = new Date();
    t.textContent = ('0' + d.getMinutes()).slice(-2) + ':' + ('0' + d.getSeconds()).slice(-2);
    div.appendChild(t);
    div.appendChild(document.createTextNode(line[0]));
    consoleLines.appendChild(div);
    logCount++;
    if (logCount > 60) consoleLines.removeChild(consoleLines.firstChild);
    consoleLines.scrollTop = consoleLines.scrollHeight;
  }

  /* ------------------------------------------------------------------ runner */
  var current = 'eastwest';
  var stepItems = [];
  var runToken = 0;

  function buildSteps(name) {
    stepsEl.innerHTML = '';
    stepItems = SCENARIOS[name].steps.map(function (s, i) {
      var li = document.createElement('li');
      var num = document.createElement('span');
      num.className = 'num';
      num.textContent = i + 1;
      var tx = document.createElement('span');
      tx.textContent = s.t;
      li.appendChild(num);
      li.appendChild(tx);
      stepsEl.appendChild(li);
      return li;
    });
  }

  function narrate(html) {
    narrationEl.innerHTML = html;
  }

  function clearLitsNow() {
    Object.keys(litCache).forEach(function (k) {
      var lit = litCache[k];
      lit.el.style.transition = 'none';
      lit.el.style.opacity = '0';
      lit.el.setAttribute('stroke-dasharray', '0 ' + (lit.len + 1));
    });
    packetsG.innerHTML = '';
  }

  function stopRun() {
    runToken++;
    tweens.length = 0;
    clearNodeStates();
    clearLitsNow();
    stepItems.forEach(function (li) { li.classList.remove('is-active', 'is-done'); });
  }

  function setPlaying(on) {
    playing = on;
    app.classList.toggle('is-playing', on);
  }

  async function runScenario(name, fromStep) {
    stopRun();
    var token = runToken;
    var sc = SCENARIOS[name];
    if (!stepItems.length) buildSteps(name);
    setPlaying(true);

    for (var i = fromStep || 0; i < sc.steps.length; i++) {
      if (token !== runToken) return;
      var s = sc.steps[i];
      stepItems.forEach(function (li, k) {
        li.classList.toggle('is-active', k === i);
        if (k === i) li.classList.remove('is-done');
      });
      narrate('<span><span class="step-key en">' + (i + 1) + '/' + sc.steps.length + '</span>' + s.d + '</span>');
      log(s.log);
      if (s.log2) log(s.log2);
      setNodes(s.nodes, true);
      if (s.logical) setNodes(s.logical.map(function (x) { return 'lv-' + x.replace(/^lv-/, ''); }), true);

      /* chips light one after another while the step waits */
      var chipPromise = Promise.resolve();
      if (s.chips && s.chips.length) {
        chipPromise = (async function () {
          for (var c = 0; c < s.chips.length; c++) {
            if (token !== runToken) return;
            var chip = el(s.chips[c]);
            if (chip) {
              chip.classList.add('on');
              var txt = chip.nextElementSibling;
              if (txt) txt.style.fill = '#dbeeff';
            }
            await after(340, function () {});
          }
        })();
      }

      /* chains run in parallel; motions inside a chain are sequential */
      var chainPromises = (s.chains || []).map(function (chain) {
        return (async function () {
          for (var m = 0; m < chain.length; m++) {
            if (token !== runToken) return;
            await movePacket(chain[m].p, chain[m].dur, chain[m].kind);
          }
        })();
      });

      var waitMs = s.wait || (chainPromises.length ? 260 : 900);
      await Promise.all(chainPromises.concat([chipPromise, after(waitMs, function () {})]));
      if (token !== runToken) return;

      /* chips go off, nodes fade unless the next step reuses them */
      (s.chips || []).forEach(function (cid) {
        var chip = el(cid);
        if (chip) chip.classList.remove('on');
      });
      (s.chips || []).forEach(function (cid) {
        var chip = el(cid);
        if (chip && chip.nextElementSibling) chip.nextElementSibling.style.fill = '';
      });
      setNodes(s.nodes, false);
      if (s.logical) setNodes(s.logical.map(function (x) { return 'lv-' + x.replace(/^lv-/, ''); }), false);
      stepItems[i].classList.remove('is-active');
      stepItems[i].classList.add('is-done');
      await after(180, function () {});
    }

    if (token !== runToken) return;
    setPlaying(false);
    narrate('<span>سناریو تمام شد — برای تکرار، دکمهٔ پخش یا یکی از سناریوهای دیگر را انتخاب کنید.</span>');
  }

  /* ------------------------------------------------------------------ controls */
  function selectScenario(name, autoplay) {
    if (!SCENARIOS[name]) return;
    current = name;
    app.querySelectorAll('.ovn-tab').forEach(function (b) {
      var on = b.dataset.scenario === name;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    stopRun();
    buildSteps(name);
    narrate('<span>' + SCENARIOS[name].ready + '</span>');
    if (insightEl && SCENARIOS[name].insight) insightEl.textContent = SCENARIOS[name].insight;
    if (autoplay) runScenario(name, 0); else setPlaying(false);
  }

  app.querySelectorAll('.ovn-tab').forEach(function (b) {
    b.addEventListener('click', function () { selectScenario(b.dataset.scenario, true); });
  });

  /* nav menu deep links */
  document.querySelectorAll('[data-scenario-link]').forEach(function (a) {
    a.addEventListener('click', function () { selectScenario(a.dataset.scenarioLink, true); });
  });

  app.querySelector('[data-ctl="restart"]').addEventListener('click', function () {
    runScenario(current, 0);
  });

  var playBtn = app.querySelector('[data-ctl="playpause"]');
  playBtn.addEventListener('click', function () {
    if (playing) { setPlaying(false); return; }
    /* if finished (no active step), restart; else resume */
    var anyActive = stepItems.some(function (li) { return li.classList.contains('is-active'); });
    if (!anyActive) runScenario(current, 0);
    else setPlaying(true);
  });

  var speedBtn = app.querySelector('[data-ctl="speed"]');
  var speedLabel = app.querySelector('[data-speed-label]');
  var speeds = [1, 2, 0.5];
  var speedIdx = 0;
  speedBtn.addEventListener('click', function () {
    speedIdx = (speedIdx + 1) % speeds.length;
    speed = speeds[speedIdx];
    speedLabel.textContent = speed + '×';
  });

  /* click a step to jump there and play from it */
  stepsEl.addEventListener('click', function (e) {
    var li = e.target.closest('li');
    if (!li) return;
    var idx = Array.prototype.indexOf.call(stepsEl.children, li);
    if (idx >= 0) runScenario(current, idx);
  });

  /* ------------------------------------------------------------------ boot */
  buildSteps(current);
  var booted = false;
  function boot() {
    if (booted) return;
    booted = true;
    if (!reduced) runScenario(current, 0);
  }
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting && en.intersectionRatio > 0.35) {
          boot();
          io.disconnect();
        }
      });
    }, { threshold: [0.35] });
    io.observe(app);
  } else {
    boot();
  }
})();
