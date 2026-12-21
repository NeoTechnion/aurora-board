'use strict';

(() => {
  function takeFragment() {
    const hash = location.hash;
    if (hash || location.search) history.replaceState(null, '', location.pathname);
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
    const labels = {running:'执行中', completed:'本轮完成', stale:'待核实', failed:'失败', interrupted:'已中断', unknown:'暂无状态'};
    const taskNames = {todo:'待办', doing:'进行中', done:'已完成'};
    const help = '<details class="guide"><summary>使用说明</summary>' +
      '<p>把电脑提供的配对密串保存在你自己的密码管理器中，勿转发密串或配对链接。此页面不会保存密串，刷新或退出后需重新输入。</p>' +
      '<p>这里只能查看脱敏进度和编辑清单。没有 Guard 入口，不能远控电脑或执行命令。清单变更需电脑确认，通常请预留约 60 秒。</p>' +
      '<p>切到后台会遮挡内容并停止刷新。闲置 2 分钟暂停同步，15 分钟自动退出。用 Safari 的分享菜单可将此页添加到主屏幕。</p>' +
      '<p>可缓存公开界面，任务与进度需要联网。出发前请从主屏幕打开一次，确认登录和同步正常。</p></details>';
    let session = null, generation = 0, idleAt = Date.now(), paused = false, hidden = document.hidden;
    let page = 'home', filter = '', query = '', timer, flashTimer, edit = null;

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
    }
    function login(reason = '') {
      generation++;
      clearTimeout(timer);
      close();
      initial = ''; session = null; paused = false; page = 'home'; query = ''; filter = '';
      toast.hidden = true; toast.textContent = '';
      root.innerHTML = '<main class="welcome"><section><div class="loginart"><img src="./mark.svg" alt="" width="46" height="46">Aurora</div>' +
        '<div class="loginbody"><h1>随身工作台</h1><p>查看 Codex 脱敏进度，随时更新任务清单。</p>' +
        '<form id="signin" autocomplete="off"><label for="code">配对密串</label>' +
        '<input id="code" required type="password" maxlength="300" spellcheck="false" autocorrect="off" autocapitalize="none" autocomplete="off" placeholder="粘贴电脑提供的密串">' +
        '<small>请保存到自己的密码管理器，切勿分享。</small>' +
        '<button type="submit" class="btn primary wide">' + icon('KeyRound') + '连接工作台</button>' +
        '<div class="err" role="alert">' + esc(reason) + '</div></form>' + help + '</div></section></main>';
      document.getElementById('signin').onsubmit = event => {
        event.preventDefault();
        const input = document.getElementById('code');
        const value = input.value.trim();
        input.value = '';
        if (value) void connect(value);
      };
    }
    async function connect(value) {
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
        s.notice = ack.ok ? '' : '电脑未接受修改，清单可能已更新。请核对后重新编辑。';
        if (ack.ok) flash('电脑已确认，清单已保存');
      } else if (!s.pending) {
        s.own = null;
        s.notice = '未收到这次修改的确认，请核对最新清单。不会自动重发。';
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
          s.snapshot = snap;
          s.version = result.version;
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
    function threadRow(t) {
      const index = session.snapshot.threads.indexOf(t);
      return '<button type="button" class="convo" data-act="thread" data-index="' + index + '"><div class="row">' +
        '<span class="source">' + icon('MessagesSquare', 15) + 'Codex</span><span class="dotsep">·</span>' + time(t.at) + pill(t) +
        '</div><h3>' + esc(t.title || '未命名对话') + '</h3>' +
        (t.updates?.length ? '<p>' + esc(t.updates[0].text) + '</p>' : '') +
        (t.status === 'running' && t.step ? '<div class="moving">' + icon('Activity', 15) + esc(t.step) + '</div>' : '') + '</button>';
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
    function home(s) {
      const threads = s.snapshot.threads, running = threads.filter(t => t.status === 'running');
      const todo = s.tasks.filter(t => t.state !== 'done');
      const counts = [['running', s.online && !stale(s) && s.snapshot.available !== false ? running.length : '—', '执行中'],
        ['tasks',todo.length,'待办任务'],['done',s.tasks.length - todo.length,'已完成']];
      const cards = (running.length ? running : threads).slice(0, 3);
      return '<section class="hero"><div class="kicker">' + icon('Activity', 17) + '最近进展</div><div class="numbers">' +
        counts.map(([act,n,label]) => '<button data-act="' + act + '"><strong>' + n + '</strong><span>' + label + '</span></button>').join('') +
        '</div></section><div class="columns">' +
        panel('Codex 进度', navButton('threads','查看全部'), cards.map(threadRow).join('') || blank('暂无进度','MessagesSquare')) +
        panel('任务清单 <span class="count">' + todo.length + '</span>', navButton('tasks','查看全部'),
          (todo.slice(0,5).map(taskRow).join('') || blank('暂无待办任务','CircleCheckBig')) +
          (writable(s) ? button('add','添加任务','Plus','textbtn addline') : '')) + '</div>';
    }
    function results(s) {
      const match = (...parts) => parts.join(' ').toLowerCase().includes(query.trim().toLowerCase());
      if (page === 'threads') {
        const threads = s.snapshot.threads.filter(t => (filter === 'all' || filter === t.status ||
          (filter === 'attention' && !['running','completed'].includes(t.status))) &&
          match(t.title, t.step, ...(t.updates || []).map(u => u.text)));
        return '<div class="panel threadlist">' + (threads.map(threadRow).join('') || blank('暂无匹配进度','MessagesSquare')) + '</div>';
      }
      const tasks = s.tasks.filter(t => (filter === 'all' || filter === t.state ||
        (filter === 'active' && t.state !== 'done')) && match(t.title,t.project.name));
      return panel('任务 <span class="count">' + tasks.length + '</span>',
        writable(s) ? button('add','新任务','Plus','textbtn') : '',
        tasks.map(taskRow).join('') || blank('暂无匹配任务', 'ListChecks'));
    }
    function list(s) {
      const threads = page === 'threads';
      const options = threads ? [['all','全部'],['running','执行中'],['completed','本轮完成'],['attention','需关注']] :
        [['active','未完成'],['doing','进行中'],['done','已完成'],['all','全部']];
      const placeholder = threads ? '搜索进度' : '搜索任务或项目';
      return '<div class="tools"><div class="segments">' + options.map(([key,label]) =>
        '<button data-act="filter" data-key="' + key + '" aria-pressed="' + (filter === key) + '" class="' +
          (filter === key ? 'chosen' : '') + '">' + label + '</button>').join('') + '</div><label class="search">' +
          icon('Search',17) + '<input type="search" id="search" autocomplete="off" spellcheck="false" placeholder="' +
          placeholder + '" aria-label="' + placeholder + '" value="' + esc(query) + '"></label></div><div id="results">' + results(s) + '</div>';
    }
    function notice(s) {
      const warnings = [];
      if (s.snapshot?.demo) warnings.push('演示数据');
      if (!s.online) warnings.push('未能同步，请核对网络和密串。暂时只读。');
      else if (s.snapshot && stale(s)) warnings.push('主机进度已过期，请检查电脑是否在线。暂时只读。');
      else if (s.snapshot) {
        if (page !== 'tasks' && s.snapshot.available === false) warnings.push('暂未收到 Codex 状态。请等待电脑下次同步。');
        if (!s.snapshot.projects.length) warnings.push('电脑尚未共享可编辑的项目。');
      }
      if (waiting(s)) warnings.push('正在等待电脑确认修改，约需 60 秒。确认前清单只读。');
      if (s.notice) warnings.push(s.notice);
      return warnings.map(text => '<div role="status" class="warning">' + icon('Info') + esc(text) + '</div>').join('');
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
        button('exit','退出工作台','LogOut','iconbtn mobile-exit') + '</div></header>' + notice(s) + content +
        '<footer>' + (s.snapshot ? '<div class="last">主机更新于 ' + time(s.snapshot.at) + '</div>' : '') +
        help + '</footer></main><nav aria-label="工作台">' + tabs + '</nav></div>';
      const guideOpen = root.querySelector('.guide')?.open;
      root.innerHTML = html;
      if (guideOpen) root.querySelector('.guide').open = true;
      document.body.classList.remove('private');
      if (search && document.getElementById('search')) {
        const input = document.getElementById('search');
        input.focus({preventScroll:true});
        input.setSelectionRange(...position);
      }
      updateEditor();
    }

    function modal(title, body) {
      dialog.innerHTML = '<div class="modalhead"><h2 class="wrap" id="dialog-title">' + esc(title) + '</h2>' +
        button('close','关闭','X','iconbtn') + '</div>' + body;
      dialog.showModal();
    }
    function showThread(t) {
      if (!t) return;
      modal(t.title || 'Codex 进度', '<div class="pad"><div class="row">' + time(t.at) + pill(t) + '</div>' +
        '<p>' + esc(t.step || '') + '</p>' + ((t.updates || []).map(u =>
          '<div class="message">' + time(u.at) + '<p>' + esc(u.text) + '</p></div>').join('') ||
          blank('暂无可显示的摘要','MessagesSquare')) +
        '<p class="hint">脱敏摘要 · 打开时的进度</p></div>');
    }
    function updateEditor() {
      if (!edit || !dialog.open) return;
      const outdated = edit.version !== session?.snapshot?.version || edit.scopeId !== session?.snapshot?.scopeId;
      const text = outdated ? '清单已更新。请保留输入内容，关闭后核对最新清单。' :
        !writable(session) ? '当前只读，请等待同步。' : '';
      dialog.querySelector('.err').textContent = text;
      dialog.querySelector('[type=submit]').disabled = Boolean(text);
    }
    function editor(task) {
      const s = session;
      if (!writable(s)) return;
      edit = {version:s.snapshot.version,scopeId:s.snapshot.scopeId};
      const projects = task ? [task.project] : s.snapshot.projects;
      const projectOptions = projects.map((p,i) => '<option value="' + i + '">' + esc(p.name) + '</option>').join('');
      const states = Object.entries(taskNames).map(([key,name]) =>
        '<option value="' + key + '"' + (task?.state === key ? ' selected' : '') + '>' + name + '</option>').join('');
      modal(task ? '编辑任务' : '新任务', '<form autocomplete="off">' +
        '<label>任务内容<input name="title" autofocus maxlength="120" required placeholder="接下来要做什么？" autocorrect="off" spellcheck="false" value="' +
        esc(task?.title) + '"></label><label>所属项目<select name="project"' + (task ? ' disabled' : '') + '>' +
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
      page = target;
      filter = selected || (page === 'tasks' ? 'active' : 'all');
      query = '';
      render();
      window.scrollTo(0,0);
    }
    document.addEventListener('click', event => {
      const target = event.target.closest('button[data-act]');
      if (!target || hidden) return;
      const act = target.dataset.act;
      if (act === 'exit') return login();
      if (act === 'close') return close();
      const s = session;
      if (!s) return;
      if (act === 'resume') return resume();
      if (paused) return;
      if (act === 'refresh') return void refresh(true);
      if (act === 'running') return go('threads','running');
      if (act === 'done') return go('tasks','done');
      if (pages.some(item => item[0] === act)) return go(act);
      if (act === 'filter') { filter = target.dataset.key; render(); return; }
      if (!s.snapshot) return;
      const index = Number(target.dataset.index);
      const task = s.tasks[index];
      if (act === 'thread') showThread(s.snapshot.threads[index]);
      if (act === 'add') editor();
      if (act === 'edit' && task) editor(task);
      if (act === 'toggle' && task) void send({op:'state', id:task.project.id, taskId:task.id,
        state:task.state === 'done' ? 'todo' : 'done', version:s.snapshot.version});
    });
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
    root.addEventListener('input', event => {
      if (event.target.id !== 'search' || !session?.snapshot) return;
      query = event.target.value;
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
      const elapsed = Date.now() - idleAt;
      if (elapsed >= 900000 && (session || !document.getElementById('code') || document.getElementById('code').value)) {
        login('闲置 15 分钟，已自动退出。');
        if (!hidden) document.body.classList.remove('private');
      } else if (session && !paused && elapsed >= 120000) {
        paused = true;
        suspend();
        close();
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
    window.addEventListener('pagehide', () => {
      hidden = true;
      document.body.classList.add('private');
      login();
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
      if (value && !session) void connect(value);
    });
    if (hidden) document.body.classList.add('private');
    if (initial) void connect(initial);
    else login();
    if ('serviceWorker' in navigator && window.isSecureContext) {
      navigator.serviceWorker.register('./sw.js', {scope:'./', updateViaCache:'none'}).catch(() => {});
    }
  }
})();
