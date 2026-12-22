'use strict';

(() => {
  function takeFragment() {
    const hash = location.hash;
    if (hash || location.search) history.replaceState(null, '', location.pathname);
    if (/^#enroll=\d{12}$/.test(hash)) return {pin:hash.slice(8)};
    if (!hash.startsWith('#join=')) return '';
    try { return decodeURIComponent(hash.slice(6)).trim(); } catch { return ''; }
  }
  let initial = takeFragment();
  document.addEventListener('DOMContentLoaded', start, {once: true});

  function start() {
    const root = document.getElementById('root');
    const dialog = document.getElementById('dialog');
    const toast = document.getElementById('toast');
    const esc = value => String(value ?? '').replace(/[&<>"']/g, c =>
      ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
    const icon = (name, size = 18) => '<svg aria-hidden="true" class="ico" width="' + size +
      '" height="' + size + '"><use href="./icons.svg#' + name + '"></use></svg>';
    const button = (action, label, glyph, cls = '', index = '') =>
      '<button type="button" class="btn ' + cls + '" data-act="' + action + '" data-index="' + index +
      '" aria-label="' + esc(label) + '">' + (glyph ? icon(glyph) : '') +
      (cls.includes('iconbtn') ? '' : esc(label)) + '</button>';
    const blank = (text, glyph = 'Inbox') => '<div class="blank">' + icon(glyph, 25) + '<b>' + esc(text) + '</b></div>';
    const pages = [['home','概览','LayoutDashboard'],['threads','进度','MessagesSquare'],['tasks','清单','ListChecks']];
    const labels = {running:'执行中', completed:'本轮完成', stale:'待核实', failed:'上轮失败', interrupted:'上轮中断', unknown:'暂无状态'};
    const taskNames = {todo:'待办', doing:'进行中', done:'已完成'};
    const help = '<details class="guide"><summary>使用说明</summary>' +
      '<p>请将密串备份到自己的密码管理器，勿分享或发送到聊天。默认退出后需重新输入。建议先添加到主屏幕，从主屏幕图标打开并连接，90 秒内可在概览启用 Face ID。</p>' +
      '<p>支持通行密钥加密的设备可在当前浏览器内保存加密副本。系统也可能使用设备密码，通行密钥可通过 iCloud 同步。换入口、清除网站数据或丢失通行密钥后需用备份或重新配对。</p>' +
      '<p>无法使用通行密钥加密时，可自选 Apple「密码」自动填充。新增网站 ' + esc(location.hostname) + '，用户名 Aurora，密码填自己的完整配对密串。仅在核对网址后填充。开启 iCloud 钥匙串会同步这条密码。</p>' +
      '<p>可查看进度、编辑清单，并在授权后向 Codex 发文本。没有远程桌面或 Guard 操作入口。清单变更需电脑确认，通常请预留约 60 秒。</p>' +
      '<p>切到后台会遮挡内容并停止刷新。闲置 2 分钟暂停同步，15 分钟自动退出。用 Safari 的分享菜单可将此页添加到主屏幕。</p>' +
      '<p>按项目显示正在执行和最近 24 小时结束的对话。点开可查看本轮经过滤的公开回复，不含你的提问、工具记录或内部审批。</p>' +
      '<p>主机约每 30 秒更新，手机每 12 秒检查更新。查看不调用模型。主动发消息会消耗 Codex 用量。只有主机授权后才可发送，当前轮忙碌时会排队。</p></details>';
    const vault = window.AuroraUnlock;
    let offer = null, unlockRequest = null, createdHere = false;
    let session = null, generation = 0, idleAt = Date.now(), paused = false, hidden = document.hidden;
    let page = 'home', filter = '', query = '', timer, flashTimer, edit = null;
    const pageSize = 40;
    let pageNumber = 0, projectId = null, enrollment = null, detail = null, composing = null;
    const deliveryText = {
      waiting:'原对话正在执行，消息已排队，最多等待 10 分钟。',
      starting:'Aurora 正在核对目标和权限…',accepted:'Codex 已接收消息，正在处理。',done:'Codex 已完成这条消息。',
      expired:'排队已过期，未发送。',changed:'对话或轮次已改变，未发送。请重新打开核对。',
      blocked:'本机接口或权限检查未通过，未发送。',failed:'本轮未完成，请核对对话记录。',
      unknown:'未收到完整回执。请先核对对话，不会自动重发。',cancelled:'同步已停止，已取消等待。'
    };
    const deliveryBusy=s=>['waiting','starting','accepted'].includes(s.snapshot?.delivery?.state);
    const welcome = '<main class="welcome"><section><div class="loginart"><img src="./mark.svg" alt="" width="46" height="46">Aurora</div>';

    function flash(message) {
      clearTimeout(flashTimer);
      toast.textContent = message;
      toast.hidden = false;
      flashTimer = setTimeout(() => { toast.hidden = true; toast.textContent = ''; }, 4000);
    }
    function close() {
      if (dialog.open) dialog.close();
      dialog.replaceChildren();
      edit = null;
      detail = null;
      composing = null;
    }
    function login(reason = '') {
      generation++;
      clearOffer();
      const previous = enrollment;
      enrollment = null;
      if (previous) {
        previous.ticket = null;
        previous.code = '';
        previous.request?.abort();
        clearTimeout(previous.timeout);
      }
      clearTimeout(timer);
      close();
      initial = ''; session = null; paused = false; page = 'home'; query = ''; filter = '';
      pageNumber = 0; projectId = null;
      toast.hidden = true; toast.textContent = '';
      const saved = vault?.saved();
      const place = window.navigator.standalone || window.matchMedia('(display-mode: standalone)').matches ? '主屏幕应用' : '当前浏览器';
      root.innerHTML = welcome +
        '<div class="loginbody"><h1>随身工作台</h1><p>查看 Codex 脱敏进度，随时更新任务清单。</p>' +
        (saved ? button('unlock','用 Face ID 解锁','KeyRound','primary wide') +
          '<small>' + place + '已保存加密副本，请按系统提示验证。</small>' :
          '<small>' + place + '没有解锁副本。已在其他入口启用？请回到那个入口。</small>') +
        button('enroll','免扫码配对','Smartphone',saved ? 'wide' : 'primary wide') +
        '<div class="login-divider">已有配对密串</div>' +
        '<form id="signin" method="post"><label for="code">配对密串</label>' +
        '<input type="text" name="username" autocomplete="username" value="Aurora" hidden>' +
        '<input id="code" name="password" required type="password" maxlength="300" spellcheck="false" autocorrect="off" autocapitalize="none" autocomplete="current-password" placeholder="粘贴或用「密码」自动填充">' +
        '<small>' + (saved ? '也可以使用备份密串连接。' : '连接后在概览启用 Face ID，或关联已有通行密钥。') + '</small>' +
        '<button type="submit" class="btn wide">' + icon('KeyRound') + '连接工作台</button>' +
        '<div class="err" role="alert">' + esc(reason) + '</div></form>' +
        (saved ? button('forget-unlock','移除此处的解锁副本','','wide textbtn') : '') + help + '</div></section></main>';
      document.getElementById('signin').onsubmit = event => {
        event.preventDefault();
        const input = document.getElementById('code');
        const value = input.value.trim();
        input.value = '';
        if (value) void connect(value);
      };
    }
    function clearOffer() {
      unlockRequest?.abort();
      unlockRequest = null;
      if (offer) offer.code = '';
      offer = null;
    }
    function offerView() {
      if (!offer) return session?.justSaved ? '<div role="status" class="unlock-done">' + icon('Check') +
        '<span>已保存到当前入口。下次打开点「用 Face ID 解锁」。</span></div>' : '';
      const label = offer.draft ? '验证并保存' : '使用已有通行密钥';
      const note = offer.draft ? '还需验证一次才能保存。请勿刷新。' :
        '要用 Face ID 解锁，请选已有的 Aurora Guard 通行密钥。只需绑定一条。';
      const busy = unlockRequest ? ' disabled' : '';
      return '<section class="unlock-offer"><div class="spread"><strong>' +
        (offer.draft ? '密串尚未保存' : '下次免输密串') + '</strong>' +
        button('dismiss-unlock','暂不启用','X','iconbtn') + '</div><p>' + note + '</p>' +
        '<button class="btn primary" data-act="' + (offer.draft ? 'seal-unlock' : 'use-existing') +
        '"' + busy + '>' + icon('KeyRound') + label + '</button>' +
        (offer.draft || createdHere || offer.noPrf ? '' :
          '<button class="btn textbtn" data-act="new-unlock"' + busy + '>首次设置</button>') +
        '<div role="status" id="unlock-status">' + esc(offer.message) + '</div></section>';
    }
    function unlockError(error) {
      if (['NotAllowedError','AbortError'].includes(error?.name)) return '已取消或验证超时，可重试。';
      if (error?.name === 'NotSupportedError') return '当前系统或密码管理器不支持通行密钥加密，请用配对密串。';
      if (error?.name === 'NoPrfError') return '此通行密钥没有提供加密结果（PRF），无法保存。可改用 Apple「密码」自动填充，见使用说明。';
      if (error?.name === 'PlatformError') return '请选择本机通行密钥，不要从另一台设备扫码。';
      if (error?.name === 'InvalidStateError') return '当前入口已有加密副本，退出后可直接解锁。';
      if (['SecurityError','QuotaExceededError'].includes(error?.name)) return '浏览器阻止了访问或保存，请在非无痕窗口检查网站存储权限。';
      if (error?.name === 'NotFoundError') return '未找到原通行密钥，请选择 Aurora Guard 或重新创建。';
      return '解锁设置或验证未成功。请检查通行密钥，或使用备份密串连接。';
    }
    async function setupUnlock(action) {
      const pending = offer;
      if (!pending || !session || unlockRequest || (action === 'seal-unlock') !== !!pending.draft) return;
      if (Date.now() >= pending.until) { clearOffer(); render(); return; }
      const request = unlockRequest = new AbortController();
      pending.message = '请完成系统验证…';
      pending.until = Date.now() + 90000;
      render();
      try {
        if (!pending.draft) {
          const draft = action === 'use-existing' ? await vault.existing(request.signal) : await vault.begin(request.signal);
          if (action === 'setup-unlock') createdHere = true;
          if (offer !== pending) return;
          pending.draft = draft;
          pending.until = Date.now() + 90000;
          pending.message = '正在验证并保存…';
          render();
        }
        await vault.save(pending.draft,pending.code,request.signal);
        if (offer !== pending) return;
        clearOffer();
        session.justSaved = true;
      } catch (error) {
        if (offer === pending) {
          if (error?.name === 'NoPrfError') pending.noPrf = true;
          if (['NoPrfError','PlatformError','NotSupportedError'].includes(error?.name)) pending.draft=null;
          pending.message = pending.draft && action==='setup-unlock' && error?.name==='NotAllowedError'
            ? '请点「验证并保存」，按系统提示确认。' : unlockError(error);
        }
      } finally {
        if (unlockRequest === request) unlockRequest = null;
        if (offer === pending || !offer) render();
      }
    }
    async function unlock(target) {
      if (session || enrollment || unlockRequest || !vault?.saved()) return;
      const request = unlockRequest = new AbortController();
      const feedback = root.querySelector('#signin .err');
      target.disabled = true;
      feedback.textContent = '';
      try {
        const code = await vault.open(request.signal);
        if (unlockRequest === request) await connect(code,true);
      } catch (error) {
        if (unlockRequest === request) feedback.textContent = unlockError(error);
      } finally {
        target.disabled = false;
        if (unlockRequest === request) unlockRequest = null;
      }
    }
    function enrollView(title, content) {
      root.innerHTML = welcome + '<div class="loginbody enrollment"><h1>' + esc(title) + '</h1>' +
        content + '<div id="enroll-status" role="status" aria-live="polite"></div>' +
        button('exit',enrollment?.code ? '清除页面密串并返回登录' : '取消配对','','wide textbtn') + '</div></section></main>';
    }
    function feedback(text, ok = false) {
      const status = document.getElementById('enroll-status');
      if (!status) return;
      status.className = ok ? 'enroll-ok' : 'err';
      status.textContent = text;
    }
    function isCurrent(e) {
      if (!e || enrollment !== e) return false;
      if (!e.until) return true;
      const remaining = Math.ceil((e.until - Date.now()) / 1000);
      if (remaining <= 0) {
        login(e.code ? '90 秒已到，页面中的密串已清除。请使用已保存的密串登录，或重新配对。' :
          '本次配对已过期。请回到原 Codex 对话索取新的申请码。');
        return false;
      }
      const clock = document.getElementById('enroll-time');
      if (clock) clock.textContent = Math.floor(remaining / 60) + ':' + String(remaining % 60).padStart(2,'0');
      return true;
    }
    function enroll(pin = '') {
      login();
      idleAt = Date.now();
      const e = enrollment = {ticket:null, code:'', until:0, request:null};
      enrollView('免扫码配对',
        '<p>请先在你自己的 Codex 对话中索取 12 位一次性申请码。配对时需要回到同一对话确认。</p>' +
        '<form id="enroll-form" autocomplete="off"><label for="pin">一次性申请码</label>' +
        '<input id="pin" type="text" inputmode="numeric" autocomplete="off" spellcheck="false" required ' +
        'autocorrect="off" autocapitalize="none" placeholder="0000 0000 0000" aria-describedby="enroll-status">' +
        '<button class="btn wide primary" type="submit">' + icon('ArrowRight') + '发起配对</button></form>');
      const input = document.getElementById('pin');
      input.value = pin;
      document.getElementById('enroll-form').onsubmit = event => {
        event.preventDefault();
        const digits = input.value.replace(/\s/g,'');
        if (!/^\d{12}$/.test(digits)) return feedback('请输入完整的 12 位数字申请码，可带空格。');
        if (!window.isSecureContext || !window.AuroraEnroll?.claim) return feedback('配对服务尚未就绪，请核对网址并刷新页面。');
        input.value = '';
        void requestPair(e,digits);
      };
    }
    async function requestPair(e, pin) {
      if (!isCurrent(e) || hidden || e.request || e.code) return;
      const claiming = !e.ticket;
      if (claiming && !pin) return;
      const submit = root.querySelector(claiming ? '#enroll-form button' : '[data-act="take"]');
      const controller = e.request = new AbortController();
      const input = document.getElementById('pin');
      if (input) input.disabled = true;
      submit.disabled = true;
      feedback(claiming ? '正在发起配对…' : '正在核对批准结果…',true);
      e.timeout = setTimeout(() => controller.abort(), 20000);
      try {
        if (claiming) {
          const ticket = await window.AuroraEnroll.claim(pin, controller.signal);
          if (!isCurrent(e)) return;
          if (controller.signal.aborted || !Number.isSafeInteger(ticket?.until) || ticket.until <= 0 ||
              typeof ticket.fingerprint !== 'string' || !ticket.fingerprint || typeof ticket.take !== 'function') throw Error();
          e.ticket = ticket;
          e.until = ticket.until;
          if (!isCurrent(e)) return;
          enrollView('确认手机核对码',
            '<p>保留本页，切回刚才索取申请码的 Codex 对话。只在原对话中输入下面这组核对码。</p>' +
            '<div class="pair-proof"><small>手机核对码</small><strong id="fingerprint" dir="ltr"></strong>' +
            '<small>剩余 <span id="enroll-time"></span></small></div>' +
            '<p>不要发送密码或长期密串。等原对话确认批准后，回到本页点击下方按钮。</p>' +
            button('take','我已确认，连接','Check','primary wide'));
          document.getElementById('fingerprint').textContent = ticket.fingerprint;
        } else {
          const code = await e.ticket.take(controller.signal);
          if (!isCurrent(e)) return;
          if (controller.signal.aborted) throw Error();
          if (code === null) return feedback('尚未收到批准。请在原 Codex 对话确认后，再点一次“我已确认，连接”。');
          if (typeof code !== 'string' || !code.trim()) throw Error();
          e.ticket = null;
          e.code = code;
          e.until = Date.now() + 90000;
          enrollView('配对成功',
            '<p>请先将密串备份到自己的密码管理器。进入工作台后，可在概览启用 Face ID。</p>' +
            '<div class="pair-proof"><small>页面中的密串将在 <span id="enroll-time"></span> 后清除</small></div>' +
            button('enter','进入工作台','ArrowRight','primary wide') +
            button('copy-code','复制密串','ClipboardCopy','wide') +
            '<small>密串可用于查看进度和修改清单。复制后会留在系统剪贴板中，请勿发送给他人或粘贴到对话里。</small>');
        }
        isCurrent(e);
      } catch {
        if (isCurrent(e)) feedback(controller.signal.aborted ? '请求超时，请检查网络后重试。' :
          claiming ? '配对申请未成功。请检查网络和申请码，如已过期请索取新码。' :
            '暂时无法取回批准结果。请检查网络后再点一次，过期后需重新配对。');
      } finally {
        clearTimeout(e.timeout);
        e.request = null;
        submit.disabled = false;
        if (input) input.disabled = false;
      }
    }
    async function copyCode(e) {
      if (!isCurrent(e) || hidden || !e.code) return;
      try {
        await navigator.clipboard.writeText(e.code);
        if (isCurrent(e)) feedback('已复制。请立即粘贴到自己的密码管理器，保存后清除剪贴板内容。',true);
      } catch {
        if (isCurrent(e)) feedback('未能复制，请检查浏览器的剪贴板权限。');
      }
    }
    function openEntry(value) {
      if (value?.pin) enroll(value.pin);
      else if (value) void connect(value);
      else login();
    }
    async function connect(value, fromVault = false) {
      login();
      idleAt = Date.now();
      const id = generation;
      root.innerHTML = '<main class="splash"><img src="./mark.svg" alt="" width="52" height="52">正在连接 Aurora…' +
        button('exit', '取消连接', '', 'textbtn') + '</main>';
      if (!window.AuroraWire?.connect || !window.isSecureContext || !crypto.randomUUID) {
        login('工作台尚未就绪。请确认部署完成，并用支持 HTTPS 的浏览器打开。');
        return;
      }
      try {
        const wire = await window.AuroraWire.connect(value);
        if (id !== generation) return;
        session = {wire, snapshot:null, version:'', pending:null, own:null, writing:false,
          notice:'', online:false, reading:false, seq:0, tasks:[]};
        if (!hidden) await refresh(true);
        // Only offer storage after an authenticated snapshot decrypts.
        if (!fromVault && id === generation && session?.snapshot && session.online &&
            vault?.available() && !vault.saved()) {
          offer = {code:value, until:Date.now()+90000, draft:null, message:''};
          render();
        }
      } catch {
        if (id === generation) login('无法连接，请检查配对密串和网络后重试。');
      } finally { value = ''; }
    }
    const stale = s => !s.snapshot || !Number.isFinite(s.snapshot.at) ||
      Date.now() - s.snapshot.at > 90000 || s.snapshot.at > Date.now() + 90000;
    const waiting = s => Boolean(s.pending || s.own || s.writing);
    const writable = s => s && !hidden && !paused && s.online && !stale(s) && !waiting(s) &&
      s.snapshot.projects.length > 0 && Number.isSafeInteger(s.snapshot.version);
    function schedule(s) {
      if (session !== s || hidden || paused) return;
      clearTimeout(timer);
      timer = setTimeout(refresh, waiting(s) ? 3000 : 12000);
    }
    function acknowledge(s) {
      if (!s.own || s.writing) return;
      const ack = s.snapshot?.ack;
      if (ack && ack.id === s.own && typeof ack.ok === 'boolean') {
        s.own = null;
        if (s.sendingMessage) {
          s.sendingMessage = false;
          s.notice = ack.ok ? '' : '消息未发送。请核对轮次、排队状态和授权，再手动提交。';
          if (ack.ok) flash('Aurora 已收到请求，正在核对投递状态。');
          return;
        }
        s.notice = ack.ok ? '' : '电脑未接受修改，清单可能已更新。请核对后重新编辑。';
        if (ack.ok) flash('电脑已确认，清单已保存');
      } else if (!s.pending) {
        s.own = null;
        s.notice = s.sendingMessage ? '没有收到消息回执，请先核对目标对话。不会自动重发。' :
          '未收到这次修改的确认，请核对最新清单。不会自动重发。';
        s.sendingMessage = false;
      }
    }
    async function refresh(force = false) {
      const s = session;
      if (!s || hidden || paused || s.reading || s.writing) return;
      clearTimeout(timer);
      s.reading = true;
      const seq = ++s.seq;
      try {
        const result = await s.wire.read(force ? '' : s.version);
        if (session !== s || s.seq !== seq || paused || hidden) return;
        if (result.snapshot) {
          const snap = result.snapshot;
          if (!Array.isArray(snap.threads) || !Array.isArray(snap.projects) ||
              !snap.projects.every(p => Array.isArray(p.tasks))) throw new Error();
          // Older hosts grouped all past failures ahead of completions.
          const stamp = t => Date.parse(t.at) || 0;
          if (snap.activeOnly) snap.threads = snap.threads.filter(recent);
          if (Math.abs(Date.now()-snap.at)>90000) {
            for (const t of snap.threads) { delete t.publicReply; t.updates=[]; }
          }
          snap.threads.sort((a,b) => Number(b.status === 'running') - Number(a.status === 'running') ||
            stamp(b) - stamp(a));
          s.snapshot = snap;
          s.purged = false;
          s.version = result.version;
          s.projects = new Map(snap.projects.map(p => [p.id, p]));
          s.counts = new Map();
          for (const t of snap.threads) {
            const id = s.projects.has(t.projectId) ? t.projectId : undefined;
            s.counts.set(id, (s.counts.get(id) || 0) + 1);
          }
          if (projectId !== null && !s.projects.has(projectId) &&
              !(projectId === undefined && s.counts.has(undefined))) {
            projectId = null; pageNumber = 0;
          }
          s.tasks = snap.projects.flatMap(p => p.tasks.map(t => ({...t, project:p})))
            .sort((a,b) => Number(a.state === 'done') - Number(b.state === 'done') ||
              Number(b.state === 'doing') - Number(a.state === 'doing') || Date.parse(b.at) - Date.parse(a.at));
        } else if (force || result.version !== s.version) {
          s.snapshot = null; s.version = ''; s.tasks = [];
        }
        s.online = true;
        s.pending = result.pending;
        acknowledge(s);
      } catch {
        if (session === s && s.seq === seq) s.online = false;
      } finally {
        if (session === s && s.seq === seq) {
          s.reading = false;
          if (!hidden && !paused) {
            render();
            schedule(s);
          }
        }
      }
    }
    async function send(action) {
      const s = session;
      if (!writable(s) || action.version !== s.snapshot.version) {
        if (dialog.open) updateEditor();
        else flash('当前无法修改，请刷新后核对清单。');
        return;
      }
      const id = crypto.randomUUID();
      s.sendingMessage = action.op === 'message';
      s.seq++; s.reading = false; s.own = id; s.writing = true; s.notice = '';
      clearTimeout(timer);
      close();
      render();
      try {
        await s.wire.queue(id, {...action,scopeId:s.snapshot.scopeId});
      } catch {
        if (session === s) s.notice = '提交结果待核对，可能有其他修改正在处理。不会自动重发。';
      } finally {
        if (session === s) {
          s.writing = false;
          if (!hidden && !paused) await refresh(true);
        }
      }
    }

    function time(value) {
      if (value == null || value === '') return '时间未知';
      const date = new Date(value);
      if (!Number.isFinite(+date)) return '时间未知';
      const stamp = date.toLocaleString('zh-CN', {month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit', hour12:false});
      const min = Math.floor((Date.now() - +date) / 60000);
      return '<time title="' + esc(stamp) + '">' + (min < 0 || min >= 60 ? esc(stamp) : min ? min + ' 分钟前' : '刚刚') + '</time>';
    }
    function pill(t) {
      const state = Object.hasOwn(labels, t.status) ? t.status : 'unknown';
      return '<span class="pill ' + esc(state) + '">' + (state === 'running' ? '<i></i>' : '') + esc(labels[state]) + '</span>';
    }
    function recent(t) {
      if (t.status === 'running') return true;
      const age = Date.now() - Date.parse(t.at);
      return ['completed','interrupted','failed'].includes(t.status) && age >= -90000 && age < 86400000;
    }
    function excerpts(t) {
      if (!t.updates?.length || (t.projectId && !recent(t))) return [];
      return t.updates;
    }
    function threadRow(t, grouped = false) {
      const index = session.snapshot.threads.indexOf(t);
      const project = session.projects.get(t.projectId);
      const message = excerpts(t)[0];
      const label = message?.kind === 'result' ? '结果' : message?.kind === 'progress' ? '进展' : '';
      return '<button type="button" class="convo" data-act="thread" data-index="' + index + '"><div class="row">' +
        (grouped === true ? '' : '<span class="source">' + icon(project ? 'Folder' : 'MessagesSquare', 15) + '<span>' +
        esc(project?.name || 'Codex') + '</span></span><span class="dotsep">·</span>') + time(t.at) + pill(t) +
        '</div><h3>' + esc(t.title || '未命名对话') + '</h3>' +
        (message ? '<p class="excerpt">' + (label ? '<b>' + label + '</b>' : '') + esc(message.text) + '</p>' : '') +
        (!message && t.status === 'running' && t.step ? '<div class="moving">' + icon('Activity', 15) + esc(t.step) + '</div>' : '') + '</button>';
    }
    function taskRow(t) {
      const i = session.tasks.indexOf(t), done = t.state === 'done', lock = writable(session) ? '' : ' disabled';
      return '<div class="task ' + (done ? 'done' : '') + '"><button type="button" class="cb" data-act="toggle" data-index="' +
        i + '" aria-label="' + (done ? '重新打开' : '完成') + '任务 ' + esc(t.title) + '"' + lock + '>' +
        (done ? icon('Check', 14) : '') + '</button><button type="button" class="taskbody" data-act="edit" data-index="' +
        i + '"' + lock + '><strong>' + esc(t.title) + '</strong><small><span class="point"></span>' + esc(t.project.name) +
        (t.state === 'doing' ? '<span class="doing">进行中</span>' : '') + '</small></button>' +
        (lock ? '' : button('edit', '编辑任务', 'Ellipsis', 'iconbtn', i)) + '</div>';
    }
    const navButton = (target, text) => button(target, text, '', 'textbtn') + icon('ChevronRight', 14);
    function panel(title, extra, html) {
      return '<section class="panel"><div class="phead"><h2>' + title + '</h2><div class="more">' + extra + '</div></div>' + html + '</section>';
    }
    function emptyTasks() {
      return blank('清单里还没有任务','ListChecks') +
        '<p class="empty-note">Codex 对话显示在「进度」里。需要跟进的事项可以手动添加到清单。</p>';
    }
    function home(s) {
      const threads = s.snapshot.threads, running = threads.filter(t => t.status === 'running');
      const todo = s.tasks.filter(t => t.state !== 'done');
      const counts = [['running', s.online && !stale(s) && s.snapshot.available !== false ? running.length : '—', '执行中'],
        ['tasks',todo.length,'待办任务'],['done',s.tasks.length - todo.length,'已完成']];
      const active = threads.filter(recent);
      const cards = active.slice(0, 3);
      return '<section class="hero"><div class="kicker">' + icon('Activity', 17) + '最近进展</div><div class="numbers">' +
        counts.map(([act,n,label]) => '<button data-act="' + act + '"><strong>' + n + '</strong><span>' + label + '</span></button>').join('') +
        '</div></section><div class="columns">' +
        panel('活跃对话 <span class="count">' + active.length + '</span>', navButton('threads','按项目查看'), cards.map(t=>threadRow(t)).join('') || blank('最近 24 小时暂无活跃对话','MessagesSquare')) +
        panel('任务清单 <span class="count">' + todo.length + '</span>', navButton('tasks','查看全部'),
          (todo.slice(0,5).map(taskRow).join('') || (s.tasks.length ? blank('暂无待办任务','CircleCheckBig') : emptyTasks())) +
          (writable(s) ? button('add','添加任务','Plus','textbtn addline') : '')) + '</div>';
    }
    function projectPicker(s, threads) {
      const unit = threads ? ' 条对话' : ' 项任务';
      const option = (id, value, name, count) => '<option value="' + value + '"' +
        (projectId === id ? ' selected' : '') + '>' + esc(name) + ' · ' + count + unit + '</option>';
      return '<label class="project-picker">' + icon('Folder',17) +
        '<select id="projectFilter" aria-label="按项目筛选">' +
        option(null,'all','所有项目', threads ? s.snapshot.threads.length : s.tasks.length) +
        s.snapshot.projects.map((p,i) => option(p.id,i,p.name,threads ? s.counts.get(p.id) || 0 : p.tasks.length)).join('') +
        (threads && s.counts.has(undefined) ? option(undefined,'other','未归类',s.counts.get(undefined)) : '') +
        '</select>' + icon('ChevronDown',16) + '</label>';
    }
    function pager(total) {
      const n = Math.ceil(total / pageSize);
      if (n < 2) return '';
      const jump = Array.from({length:n}, (_,i) => '<option value="' + i + '"' +
        (pageNumber === i ? ' selected' : '') + '>' + (i+1) + ' / ' + n + ' 页</option>').join('');
      return '<div class="pager"><button data-act="previous"' + (!pageNumber ? ' disabled' : '') + '>' +
        icon('ChevronLeft',16) + '上一页</button><label><select aria-label="跳至页码" class="page-jump">' +
        jump + '</select>' + icon('ChevronDown',15) + '</label><button data-act="next"' +
        (pageNumber === n-1 ? ' disabled' : '') + '>下一页' + icon('ChevronRight',16) + '</button></div>';
    }
    function projectGroups(s, rows) {
      const groups = new Map();
      for (const t of rows) {
        const p = s.projects.get(t.projectId);
        if (!groups.has(p)) groups.set(p,{items:[],older:0});
        const group = groups.get(p);
        if (recent(t)) group.items.push(t);
        else group.older++;
      }
      const active = [], older = [];
      for (const [p,{items,older:count}] of groups) {
        const name = esc(p?.name || 'Codex');
        const index = s.snapshot.projects.indexOf(p);
        const history = count ? button('history','历史 ' + count,'ChevronRight','textbtn project-history',index) : '';
        const title = '<h2>' + icon('Folder',17) + '<span>' + name + '</span></h2>';
        const group = '<section class="panel project-group"><div class="phead">' + title +
          '<div class="more">' + history + '</div></div>' +
          items.map(t => threadRow(t,true)).join('') + '</section>';
        if (items.length) active.push(group);
        else older.push(group);
      }
      if (!groups.size) return blank('暂无匹配对话','MessagesSquare') + button('clear','清除筛选','','textbtn reset-filter');
      const archived = !older.length ? '' : '<details class="quiet-projects"' + (projectId !== null || query.trim() ? ' open' : '') +
        '><summary>仅有历史对话的项目 · ' + older.length + '</summary>' + older.join('') + '</details>';
      return (active.join('') || blank('最近 24 小时暂无匹配的活跃对话','MessagesSquare')) + archived;
    }
    function results(s) {
      const threads = page === 'threads', needle = query.trim().toLowerCase();
      const match = part => String(part || '').toLowerCase().includes(needle);
      const rows = threads ? s.snapshot.threads.filter(t => {
        const project = s.projects.get(t.projectId);
        return (projectId === null || projectId === project?.id) &&
          (filter === 'recent' || filter === 'all' || filter === t.status || (filter === 'uncertain' && ['unknown','stale'].includes(t.status))) &&
          (!needle || match(project?.name) || match(t.title) || match(t.step) || excerpts(t).some(u => match(u.text)));
      }) : s.tasks.filter(t => (projectId === null || t.project.id === projectId) &&
        (filter === 'all' || filter === t.state || (filter === 'active' && t.state !== 'done')) &&
        (!needle || match(t.title) || match(t.project.name)));
      if (threads && filter === 'recent') return projectGroups(s,rows);
      pageNumber = Math.max(0, Math.min(pageNumber, Math.ceil(rows.length / pageSize)-1));
      const from = pageNumber * pageSize, to = Math.min(from + pageSize, rows.length);
      const slice = rows.slice(from,to).map(threads ? threadRow : taskRow).join('');
      const count = rows.length > pageSize ? (from+1) + '–' + to + ' / ' + rows.length : rows.length;
      const stats = '<span class="count" role="status">' + count + '</span>';
      const controls = pager(rows.length);
      const empty = !threads && !needle && !(s.projects.get(projectId)?.tasks || s.tasks).length ?
        emptyTasks() : blank(threads ? '暂无匹配对话' : '暂无匹配任务',threads ? 'MessagesSquare' : 'ListChecks') +
          button('clear','清除筛选','','textbtn reset-filter');
      return panel((threads ? '对话 ' : '任务 ') + stats,
        !threads && writable(s) ? button('add','新任务','Plus','textbtn') : '',
        controls + (slice || empty) + controls);
    }
    function list(s) {
      const threads = page === 'threads';
      const options = threads ? [['recent','活跃'],['running','执行中'],['completed','完成'],['failed','失败'],['interrupted','中断'],
        ...(s.snapshot.activeOnly ? [] : [['uncertain','未知'],['all','全部']])] :
        [['active','未完成'],['doing','进行中'],['done','已完成'],['all','全部']];
      const placeholder = threads ? '搜索对话标题或项目' : '搜索任务或项目';
      return '<div class="list-tools">' + projectPicker(s, threads) + '<label class="search">' +
        icon('Search',17) + '<input type="search" id="search" autocomplete="off" spellcheck="false" placeholder="' +
        placeholder + '" aria-label="' + placeholder + '" value="' + esc(query) + '"></label><div class="segments">' + options.map(([key,label]) =>
        '<button data-act="filter" data-key="' + key + '" aria-pressed="' + (filter === key) + '" class="' +
          (filter === key ? 'chosen' : '') + '">' + label + '</button>').join('') + '</div></div>' +
        (threads ? '<p class="list-note">' + (filter === 'recent' ? '按项目显示执行中和近 24 小时结束的对话。点开查看本轮进度和结果。' :
          filter === 'uncertain' ? '缺少轮次记录或长时间未更新，无法确认结果。' :
          filter === 'failed' ? '仅列出最后一轮失败的对话。项目内其他对话和清单仍独立更新。' :
          '执行中置顶，其余按时间倒序。状态仅指对话的最后一轮，不代表整个项目。') + '</p>' : '') +
        '<div id="results">' + results(s) + '</div>';
    }
    function notice(s) {
      const warnings = [];
      if (s.snapshot?.demo) warnings.push('演示数据');
      if (s.snapshot?.more) warnings.push('当前浏览器仅能显示前 40 条进度，请更新 Safari 以查看全部。');
      if (s.snapshot?.replyLimited || s.snapshot?.replyBundle) warnings.push('本次正文超出容量或设备无法解压，部分对话仅有预览。');
      if (!s.online) warnings.push('未能同步，请核对网络和密串。暂时只读。');
      else if (s.snapshot && stale(s)) warnings.push('主机进度已过期，请检查电脑是否在线。暂时只读。');
      else if (s.snapshot) {
        if (page !== 'tasks' && s.snapshot.available === false) warnings.push('等待 Aurora 更新进度。空闲后首次打开可能需要约一分钟。');
        if (!s.snapshot.projects.length) warnings.push('电脑尚未共享可编辑的项目。');
      }
      if (waiting(s)) warnings.push(s.sendingMessage ? '正在等待 Aurora 确认收件，请勿重复发送。' : '正在等待电脑确认修改，约需 60 秒。确认前清单只读。');
      if (s.notice) warnings.push(s.notice);
      const state=s.snapshot?.delivery?.state;
      const delivered=Object.hasOwn(deliveryText,state) && (!s.snapshot.delivery.at || Date.now()-s.snapshot.delivery.at<600000)
        ? '<div role="status" data-delivery="'+esc(state)+'" class="delivery">' + icon('MessagesSquare') + esc(deliveryText[state]) + '</div>' : '';
      return warnings.map(text => '<div role="status" class="warning">' + icon('Info') + esc(text) + '</div>').join('') + delivered;
    }
    function render() {
      const s = session;
      if (!s || paused || hidden) return;
      const synced = s.online && s.snapshot && !stale(s);
      const tabs = pages.map(([id,label,glyph]) => '<button data-act="' + id + '" class="navlink ' + (page === id ? 'active' : '') +
        '"' + (page === id ? ' aria-current="page"' : '') + '>' + icon(glyph,20) + '<span>' + label + '</span></button>').join('');
      const title = ({home:'随身工作台',threads:'Codex 进度',tasks:'任务清单'})[page];
      const search = document.activeElement?.id === 'search' ? document.activeElement : null;
      const position = search && [search.selectionStart,search.selectionEnd];
      const content = s.snapshot ? page === 'home' ? home(s) : list(s) :
        '<section class="panel">' + blank(s.online ? '等待电脑同步，请预留约 60 秒。' : '暂无可用进度。', 'Clock3') +
        '<div class="retry">' + button('refresh','重新同步','RefreshCw','textbtn') + '</div></section>';
      const html = '<div class="shell"><aside><button class="brand" data-act="home"><img src="./mark.svg" alt="">Aurora</button>' +
        '<div class="menu">' + tabs + '</div><div class="side-bottom">' + button('exit','退出工作台','LogOut','textbtn') + '</div></aside>' +
        '<main class="workspace"><header><div class="pagetitle"><h1>' + title + '</h1></div><div class="actions">' +
        '<button class="sync ' + (synced ? '' : 'off') + '" data-act="refresh" aria-label="立即刷新"><i></i>' +
        (!s.online ? '未连接' : !s.snapshot ? '等待同步' : stale(s) ? '已过期' : '已同步') + icon('RefreshCw',16) + '</button>' +
        button('exit','退出工作台','LogOut','iconbtn mobile-exit') + '</div></header>' + notice(s) +
        (page === 'home' ? offerView() : '') + content +
        '<footer>' + (s.snapshot ? '<div class="last">主机更新于 ' + time(s.snapshot.at) + '</div>' : '') +
        help + '</footer></main><nav aria-label="工作台">' + tabs + '</nav></div>';
      const guideOpen = root.querySelector('.guide')?.open;
      const historyOpen = root.querySelector('.quiet-projects')?.open;
      root.innerHTML = html;
      if (guideOpen) root.querySelector('.guide').open = true;
      if (historyOpen && root.querySelector('.quiet-projects')) root.querySelector('.quiet-projects').open = true;
      document.body.classList.remove('private');
      if (search && document.getElementById('search')) {
        const input = document.getElementById('search');
        input.focus({preventScroll:true});
        input.setSelectionRange(...position);
      }
      updateEditor();
      if (dialog.open && composing) updateComposer();
      if (dialog.open && detail) updateThread(s);
    }

    function modal(title, body) {
      dialog.innerHTML = '<div class="modalhead"><h2 class="wrap" id="dialog-title">' + esc(title) + '</h2>' +
        button('close','关闭','X','iconbtn') + '</div>' + body;
      if (!dialog.open) dialog.showModal();
    }
    function updateThread(s) {
      if (detail.scope !== s.snapshot?.scopeId) return close();
      if (!detail.tag) return;
      const row = s.snapshot.threads.find(t => t.tag === detail.tag);
      if (!row) return close();
      if (detail.row === row && detail.online === s.online && detail.writable === writable(s) && !stale(s)) return;
      const scroll = dialog.scrollTop;
      showThread(row);
      dialog.scrollTop = scroll;
    }
    function showThread(t) {
      if (!t) return;
      const project = session.projects.get(t.projectId);
      detail = {tag:t.tag,scope:session.snapshot.scopeId,row:t,online:session.online,writable:writable(session)};
      const updates = excerpts(t);
      const full = !stale(session) && recent(t) && session.snapshot.liveReplies && t.publicReply;
      const messages = full?.parts?.length ? full.parts : updates;
      const canSend = session.snapshot.sendMessages && t.tag && t.turnKey && writable(session) && !deliveryBusy(session);
      const missing = !recent(t) && t.projectId ? '历史对话仅显示标题和状态' :
        session.snapshot.livePreviews ? '本轮暂无可显示的公开文字' : '暂无可显示的摘要';
      const hint = !t.tag ? '打开时的状态' : !session.online || stale(session) ? '同步暂不可用，显示上次结果' : '随看板自动更新';
      modal(t.title || 'Codex 进度', '<div class="pad">' +
        (project ? '<p class="thread-project">' + icon('Folder',16) + esc(project.name) + '</p>' : '') +
        '<div class="row">' + time(t.at) + pill(t) + '</div>' +
        (canSend ? button('compose','发送消息给 Codex','MessagesSquare','primary wide') : '') +
        (full?.parts?.length ? '<h3 class="reply-title">本轮公开回复</h3>' : '') +
        (messages.map(u => '<div class="message'+(full?' public-reply':'')+'"><strong>' +
          (u.kind === 'result' ? (full?'完成结果':'结果预览') : '公开进度') + '</strong>' + time(u.at) + '<p>' + esc(u.text) + '</p></div>').join('') ||
          '<p>' + esc(t.step || '') + '</p>' + blank(missing,'MessagesSquare')) +
        (full?.truncated ? '<p class="hint">较长内容仅保留最近部分。</p>' : '') +
        (full?.filtered ? '<p class="hint">部分段落经隐私过滤已省略。</p>' : '') +
        '<p class="hint">' + hint + ' · 对话状态不会自动勾选清单</p>' +
        (project && writable(session) ? button('follow','加入任务清单','Plus','primary wide') : '')+'</div>');
      const follow=dialog.querySelector('[data-act="follow"]');
      if(follow) follow.onclick=()=>{
        if(!writable(session)||!session.projects.has(project.id))return flash('请刷新后重试');
        close();
        editor(null,t);
      };
    }
    function updateComposer() {
      if (!composing || !dialog.open) return false;
      const s=session, c=composing;
      const target=s?.snapshot?.threads.find(t=>t.tag===c.tag);
      const problem=!s?.snapshot?.sendMessages || c.scope!==s.snapshot.scopeId ||
        !target || target.turnKey!==c.turnKey || !recent(target) ? '原轮次已变化。请先保留草稿，再重新核对对话。' :
        !writable(s)||deliveryBusy(s) ? '暂时无法投递，请等同步或上条消息完成。' : '';
      dialog.querySelector('.err').textContent=problem;
      dialog.querySelector('[type=submit]').disabled=!!problem;
      return !problem;
    }
    function composer(){
      const t=detail?.row,s=session;
      if(!s?.snapshot?.sendMessages||!t?.turnKey||!t.tag||!writable(s)||deliveryBusy(s))return;
      close();
      composing={tag:t.tag,turnKey:t.turnKey,scope:s.snapshot.scopeId};
      modal('发送给 Codex','<form autocomplete="off"><strong class="wrap">'+esc(s.projects.get(t.projectId)?.name)+
        '</strong><p class="wrap">'+esc(t.title)+'</p><label>消息<textarea autofocus required name="message" rows="5" maxlength="4000" '+
        'autocomplete="off" autocapitalize="off" placeholder="输入要发给这条对话的内容"></textarea></label>'+
        '<p class="hint">点击发送后 Aurora 自动转发至此对话，使用只读权限，会消耗 Codex 用量。正在执行时最多等待 10 分钟。请勿粘贴密钥。草稿仅留在当前页面。</p>'+
        '<div class="err" role="alert"></div><button type="submit" class="btn primary wide">发送</button></form>');
      dialog.querySelector('form').onsubmit=event=>{
        event.preventDefault();
        if(!updateComposer())return;
        const text=event.currentTarget.elements.message.value.trim();
        if(!text || new TextEncoder().encode(text).length>4096){
          dialog.querySelector('.err').textContent='请输入 1 至 4096 字节，中文约 1300 字以内。';return;
        }
        void send({op:'message',tag:composing.tag,turnKey:composing.turnKey,text,version:s.snapshot.version});
      };
      updateComposer();
    }
    function updateEditor() {
      if (!edit || !dialog.open) return;
      const outdated = edit.version !== session?.snapshot?.version || edit.scopeId !== session?.snapshot?.scopeId;
      const text = outdated ? '清单已更新。请保留输入内容，关闭后核对最新清单。' :
        !writable(session) ? '当前只读，请等待同步。' : '';
      dialog.querySelector('.err').textContent = text;
      dialog.querySelector('[type=submit]').disabled = Boolean(text);
    }
    function editor(task, thread) {
      const s = session;
      if (!writable(s)) return;
      edit = {version:s.snapshot.version,scopeId:s.snapshot.scopeId};
      const projects = task ? [task.project] : s.snapshot.projects;
      const projectOptions = projects.map((p,i) => '<option value="' + i + '"' +
        (p.id === (thread?.projectId ?? projectId) ? ' selected' : '') + '>' + esc(p.name) + '</option>').join('');
      const states = Object.entries(taskNames).map(([key,name]) =>
        '<option value="' + key + '"' + (task?.state === key ? ' selected' : '') + '>' + name + '</option>').join('');
      modal(task ? '编辑任务' : '新任务', '<form autocomplete="off">' +
        '<label>任务内容<input name="title" autofocus maxlength="120" required placeholder="接下来要做什么？" autocorrect="off" spellcheck="false" value="' +
        esc(task?.title ?? thread?.title) + '"></label><label>所属项目<select name="project"' + (task ? ' disabled' : '') + '>' +
        projectOptions + '</select></label><label>状态<select name="state">' + states + '</select></label>' +
        '<div class="err" role="alert"></div><button type="submit" class="btn primary wide">提交修改</button></form>');
      dialog.querySelector('form').onsubmit = event => {
        event.preventDefault();
        if (session !== s || !edit) return;
        if (s.snapshot?.scopeId !== edit.scopeId) return updateEditor();
        const fields = event.currentTarget.elements;
        const title = fields.namedItem('title').value.trim();
        if (!title) {
          dialog.querySelector('.err').textContent = '请填写任务内容。';
          return;
        }
        const p = projects[fields.namedItem('project').selectedIndex];
        if (!p) return;
        void send({op:task ? 'editTask' : 'task', version:edit.version, id:p.id,
          ...(task ? {taskId:task.id} : {}), title, state:fields.namedItem('state').value});
      };
    }
    function go(target, selected) {
      if (target === 'home' || (target === 'tasks' && projectId === undefined)) projectId = null;
      pageNumber = 0;
      page = target;
      filter = selected || (page === 'tasks' ? 'active' : page === 'threads' ? 'recent' : 'all');
      query = '';
      render();
      window.scrollTo(0,0);
    }
    function changePage(number) {
      pageNumber = number;
      const resultsEl = document.getElementById('results');
      resultsEl.innerHTML = results(session);
      resultsEl.scrollIntoView({block:'start'});
    }
    document.addEventListener('click', event => {
      const target = event.target.closest('button[data-act]');
      if (!target || hidden) return;
      const act = target.dataset.act;
      if (act === 'exit') return login();
      if (act === 'compose') return composer();
      if (act === 'close') return close();
      if (act === 'unlock') return void unlock(target);
      if (act === 'new-unlock' && offer && !createdHere && !unlockRequest && !offer.draft && !offer.noPrf) {
        return modal('首次创建通行密钥？','<div class="pad"><p>如果「密码」里已有 Aurora Guard，请返回并选择「使用已有通行密钥」。重复创建会留下多条记录。系统不支持加密时，请改用密码自动填充。</p>' +
          button('close','返回使用已有通行密钥','','primary wide') + button('setup-unlock','确认创建新通行密钥','','wide') + '</div>');
      }
      if (act === 'setup-unlock') {
        if (!dialog.open || createdHere || !offer || offer.noPrf) return;
        close();
        return void setupUnlock(act);
      }
      if (act === 'seal-unlock' || act === 'use-existing') return void setupUnlock(act);
      if (act === 'dismiss-unlock') { clearOffer(); render(); return; }
      if (act === 'forget-unlock' && !session && !unlockRequest) {
        return modal('移除解锁副本？','<div class="pad"><p>请先确认你已备份密串。这里只移除当前入口的密文，保留系统通行密钥和云端配对权限。</p>' +
          button('confirm-forget','确认移除','','primary wide') + button('close','取消','','textbtn wide') + '</div>');
      }
      if (act === 'confirm-forget' && !session && !unlockRequest && dialog.open) {
        try { vault.forget(); login(); flash('已移除本地解锁副本'); }
        catch { login('无法移除本地解锁副本，请检查浏览器设置。'); }
        return;
      }
      if (act === 'enroll') return enroll();
      if (act === 'take') return void requestPair(enrollment);
      if (act === 'copy-code') return void copyCode(enrollment);
      if (act === 'enter' && isCurrent(enrollment) && enrollment.code) return void connect(enrollment.code);
      const s = session;
      if (!s) return;
      if (act === 'resume') return resume();
      if (paused) return;
      if (act === 'refresh') return void refresh(true);
      if (act === 'running') return go('threads','running');
      if (act === 'history' && s.snapshot) {
        projectId = s.snapshot.projects[Number(target.dataset.index)]?.id;
        filter = 'all'; pageNumber = 0; render(); window.scrollTo(0,0); return;
      }
      if (act === 'done') return go('tasks','done');
      if (pages.some(item => item[0] === act)) return go(act);
      if (act === 'filter') { filter = target.dataset.key; pageNumber = 0; render(); return; }
      if (act === 'clear') { projectId = null; return go(page,'all'); }
      if (!s.snapshot) return;
      if (act === 'next' || act === 'previous') return changePage(pageNumber + (act === 'next' ? 1 : -1));
      const index = Number(target.dataset.index);
      const task = s.tasks[index];
      if (act === 'thread') showThread(s.snapshot.threads[index]);
      if (act === 'add') editor();
      if (act === 'edit' && task) editor(task);
      if (act === 'toggle' && task) void send({op:'state', id:task.project.id, taskId:task.id,
        state:task.state === 'done' ? 'todo' : 'done', version:s.snapshot.version});
    });
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
    root.addEventListener('change', event => {
      if (!session?.snapshot || hidden || paused) return;
      const field = event.target;
      if (field.classList.contains('page-jump')) return changePage(Number(field.value));
      if (field.id !== 'projectFilter') return;
      projectId = field.value === 'all' ? null : session.snapshot.projects[Number(field.value)]?.id;
      pageNumber = 0;
      document.getElementById('results').innerHTML = results(session);
    });
    root.addEventListener('input', event => {
      if (event.target.id !== 'search' || !session?.snapshot) return;
      query = event.target.value; pageNumber = 0;
      document.getElementById('results').innerHTML = results(session);
    });

    function suspend() {
      clearTimeout(timer);
      if (!session) return;
      session.seq++;
      session.reading = false;
      session.online = false;
    }
    function checkIdle() {
      if (enrollment?.until) { isCurrent(enrollment); return; }
      if(session?.snapshot && !session.purged && stale(session)){
        session.purged=true;
        for(const t of session.snapshot.threads){delete t.publicReply;t.updates=[];}
        if(detail)close();
        render();
      }
      if (offer && Date.now() >= offer.until) {
        if (dialog.querySelector('[data-act=setup-unlock]')) close();
        clearOffer(); render();
      }
      const elapsed = Date.now() - idleAt;
      if (elapsed >= 900000 && (session || !document.getElementById('code') || document.getElementById('code').value)) {
        login('闲置 15 分钟，已自动退出。');
        if (!hidden) document.body.classList.remove('private');
      } else if (session && !paused && elapsed >= 120000) {
        paused = true;
        clearOffer();
        suspend();
        close();
        session.snapshot=null; session.version=''; session.tasks=[];
        session.projects=null; session.counts=null;
        root.innerHTML = '<main class="splash">' + icon('Pause',30) + '<h2>已暂停同步</h2>' +
          button('resume','继续同步','RefreshCw','primary') + button('exit','退出工作台','LogOut','textbtn') + '</main>';
        if (!hidden) document.body.classList.remove('private');
      }
    }
    function resume() {
      if (!session || hidden) return;
      idleAt = Date.now();
      paused = false;
      document.body.classList.add('private');
      void refresh(true);
    }
    function visibility() {
      hidden = document.hidden;
      if (hidden) {
        document.body.classList.add('private');
        suspend();
        return;
      }
      checkIdle();
      if (session && !paused) resume();
      else document.body.classList.remove('private');
    }
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', event => {
      hidden = true;
      document.body.classList.add('private');
      if (!event.persisted || !enrollment?.ticket) login();
    });
    window.addEventListener('pageshow', event => { if (event.persisted) visibility(); });
    window.addEventListener('offline', () => {
      const s = session;
      if (!s) return;
      suspend(); render(); schedule(s);
    });
    window.addEventListener('online', () => void refresh(true));
    for (const type of ['pointerdown','keydown','input','touchmove','wheel']) {
      document.addEventListener(type, () => {
        if (hidden) return;
        checkIdle();
        if (!paused) idleAt = Date.now();
      }, {passive:true, capture:true});
    }
    setInterval(checkIdle, 1000);
    window.addEventListener('hashchange', () => {
      const value = takeFragment();
      if (value && !session) openEntry(value);
    });
    if (hidden) document.body.classList.add('private');
    openEntry(initial);
    if ('serviceWorker' in navigator && window.isSecureContext) {
      navigator.serviceWorker.register('./sw.js', {scope:'./', updateViaCache:'none'}).catch(() => {});
    }
  }
})();
