/* ============================================================
   Card Report – Korean Business Tracker
   Main application logic (vanilla JS + Bootstrap 5)
   ============================================================ */

'use strict';

const App = (() => {

  /* ----------------------------------------------------------
     State
     ---------------------------------------------------------- */
  let _projectList = [];          // cached for dropdowns
  let _confirmCallback = null;    // pending delete callback

  /* ----------------------------------------------------------
     Bootstrap modal instances (lazy init)
     ---------------------------------------------------------- */
  const _modal = {};
  function getModal(id) {
    if (!_modal[id]) {
      _modal[id] = new bootstrap.Modal(document.getElementById(id));
    }
    return _modal[id];
  }

  /* ----------------------------------------------------------
     Utilities
     ---------------------------------------------------------- */

  /** Simple debounce */
  function debounce(fn, delay = 350) {
    let t;
    return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), delay); };
  }

  /** Korean date/time format: "2025년 4월 5일 (토)" */
  function fmtDateKo(dateStr) {
    if (!dateStr) return '–';
    const d = new Date(dateStr.replace(' ', 'T'));
    if (isNaN(d)) return dateStr;
    const days = ['일', '월', '화', '수', '목', '금', '토'];
    return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 (${days[d.getDay()]})`;
  }

  /** Short date: "25.04.05" */
  function fmtDateShort(dateStr) {
    if (!dateStr) return '–';
    const d = new Date(dateStr.replace(' ', 'T'));
    if (isNaN(d)) return dateStr;
    const yy = String(d.getFullYear()).slice(2);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yy}.${mm}.${dd}`;
  }

  /** Days until deadline (from today) */
  function daysUntil(dateStr) {
    if (!dateStr) return null;
    const d = new Date(dateStr);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    d.setHours(0, 0, 0, 0);
    return Math.round((d - today) / 86400000);
  }

  /** Deadline cell HTML with coloring */
  function deadlineCell(dateStr) {
    if (!dateStr) return '<span class="text-muted">–</span>';
    const days = daysUntil(dateStr);
    let cls = 'deadline-ok';
    let suffix = '';
    if (days < 0) { cls = 'deadline-urgent'; suffix = ` <small>(${Math.abs(days)}일 초과)</small>`; }
    else if (days === 0) { cls = 'deadline-urgent'; suffix = ' <small>(오늘)</small>'; }
    else if (days <= 3) { cls = 'deadline-soon'; suffix = ` <small>(${days}일 후)</small>`; }
    return `<span class="${cls}">${fmtDateShort(dateStr)}${suffix}</span>`;
  }

  /** Status / priority badge */
  function badge(text) {
    if (!text) return '';
    return `<span class="badge-status badge-${text}">${text}</span>`;
  }

  /** Progress bar HTML */
  function progressBar(pct) {
    const p = Math.min(100, Math.max(0, pct || 0));
    let color = 'bg-primary';
    if (p >= 100) color = 'bg-success';
    else if (p >= 60) color = 'bg-info';
    else if (p <= 20) color = 'bg-danger';
    return `<div class="progress-wrap">
      <div class="progress"><div class="progress-bar ${color}" style="width:${p}%"></div></div>
      <span class="progress-label">${p}%</span>
    </div>`;
  }

  /** Show toast notification */
  function toast(message, type = 'success') {
    const container = document.getElementById('toast-container');
    const el = document.createElement('div');
    const icon = type === 'success' ? 'bi-check-circle-fill' : 'bi-x-circle-fill';
    el.className = `toast-item ${type}`;
    el.innerHTML = `<i class="bi ${icon}"></i>${message}`;
    container.appendChild(el);
    setTimeout(() => el.remove(), 3000);
  }

  /** Fetch wrapper with error handling */
  async function apiFetch(url, options = {}) {
    try {
      const res = await fetch(url, {
        headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
        ...options,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      return data;
    } catch (err) {
      toast(err.message || '요청 중 오류가 발생했습니다.', 'error');
      throw err;
    }
  }

  /** Show confirm-delete modal and call cb on confirm */
  function confirmDelete(message, cb) {
    _confirmCallback = cb;
    document.getElementById('confirm-message').textContent = message;
    getModal('confirmModal').show();
  }

  /* ----------------------------------------------------------
     Header date/time
     ---------------------------------------------------------- */
  function updateHeaderDate() {
    const el = document.getElementById('header-date');
    if (!el) return;
    const now = new Date();
    const days = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];
    el.textContent = `${now.getFullYear()}년 ${now.getMonth() + 1}월 ${now.getDate()}일 (${days[now.getDay()]})`;
  }

  /* ----------------------------------------------------------
     Navigation
     ---------------------------------------------------------- */
  function navigate(viewId) {
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
    document.querySelectorAll('.bnav-item').forEach(n => n.classList.remove('active'));

    const view = document.getElementById(`view-${viewId}`);
    if (view) view.classList.add('active');

    const navItem = document.querySelector(`.nav-item[data-view="${viewId}"]`);
    if (navItem) navItem.classList.add('active');

    const bnavItem = document.querySelector(`.bnav-item[data-view="${viewId}"]`);
    if (bnavItem) bnavItem.classList.add('active');

    // Scroll to top on mobile navigation
    window.scrollTo({ top: 0, behavior: 'smooth' });

    // Load data for the activated view
    switch (viewId) {
      case 'dashboard':    loadDashboard();    break;
      case 'projects':     loadProjects();     break;
      case 'issues':       loadIssues();       break;
      case 'instructions': loadInstructions(); break;
      case 'stocks':       loadStocks();       break;
    }
  }

  /* ============================================================
     DASHBOARD
     ============================================================ */

  async function loadDashboard() {
    try {
      const data = await apiFetch('/api/dashboard');
      renderDashStats(data);
      renderRecentProjects(data.recent_projects || []);
      renderRecentIssues(data.recent_issues || []);
      renderUrgentInstructions(data.urgent_instructions || []);
      renderDashStocks(data.stocks || {});
      updateNavBadges(data);
    } catch (_) { /* toast already shown */ }
  }

  function renderDashStats(data) {
    const ps = data.projects.by_status || {};
    const is = data.issues.by_status || {};
    const inst = data.instructions;

    const cards = [
      {
        icon: 'bi-folder2-open', color: 'blue',
        value: data.projects.total || 0,
        label: '전체 프로젝트',
        sub: `진행중 ${ps['진행중'] || 0} · 완료 ${ps['완료'] || 0}`,
      },
      {
        icon: 'bi-check2-circle', color: 'green',
        value: ps['완료'] || 0,
        label: '완료된 프로젝트',
        sub: `보류 ${ps['보류'] || 0} · 취소 ${ps['취소'] || 0}`,
      },
      {
        icon: 'bi-exclamation-triangle', color: 'red',
        value: (is['미처리'] || 0) + (is['처리중'] || 0),
        label: '미처리 / 처리중 이슈',
        sub: `완료 ${is['완료'] || 0} · 전체 ${data.issues.total || 0}`,
      },
      {
        icon: 'bi-journal-check', color: 'yellow',
        value: inst.pending || 0,
        label: '미완료 지시사항',
        sub: `완료 ${(inst.by_status || {})['완료'] || 0} · 전체 ${inst.total || 0}`,
      },
    ];

    const container = document.getElementById('dash-stats');
    container.innerHTML = cards.map(c => `
      <div class="col-sm-6 col-xl-3">
        <div class="stat-card">
          <div class="stat-icon ${c.color}"><i class="bi ${c.icon}"></i></div>
          <div class="stat-info">
            <div class="stat-value">${c.value}</div>
            <div class="stat-label">${c.label}</div>
            <div class="stat-sub">${c.sub}</div>
          </div>
        </div>
      </div>
    `).join('');
  }

  function renderRecentProjects(list) {
    const el = document.getElementById('dash-recent-projects');
    if (!list.length) {
      el.innerHTML = '<li><div class="empty-state"><div class="empty-icon">📁</div><p>프로젝트가 없습니다</p></div></li>';
      return;
    }
    el.innerHTML = list.map(p => `
      <li>
        ${badge(p.status)}
        <span class="title" title="${esc(p.name)}">${esc(p.name)}</span>
        <span class="meta">${p.progress}%</span>
      </li>
    `).join('');
  }

  function renderRecentIssues(list) {
    const el = document.getElementById('dash-recent-issues');
    if (!list.length) {
      el.innerHTML = '<li><div class="empty-state"><div class="empty-icon">✅</div><p>이슈가 없습니다</p></div></li>';
      return;
    }
    el.innerHTML = list.map(i => `
      <li>
        ${badge(i.priority)}
        <span class="title" title="${esc(i.title)}">${esc(i.title)}</span>
        ${badge(i.status)}
      </li>
    `).join('');
  }

  function renderUrgentInstructions(list) {
    const el = document.getElementById('dash-urgent-instructions');
    if (!list.length) {
      el.innerHTML = '<li><div class="empty-state"><div class="empty-icon">🎉</div><p>미완료 지시사항 없음</p></div></li>';
      return;
    }
    el.innerHTML = list.map(i => `
      <li>
        ${badge(i.from_person)}
        <span class="title" title="${esc(i.title)}">${esc(i.title)}</span>
        ${badge(i.priority)}
      </li>
    `).join('');
  }

  function updateNavBadges(data) {
    const issuePending = ((data.issues.by_status || {})['미처리'] || 0)
                       + ((data.issues.by_status || {})['처리중'] || 0);
    const instPending  = data.instructions.pending || 0;

    const setBadge = (id, count) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (count > 0) { el.textContent = count; el.classList.remove('d-none'); }
      else { el.classList.add('d-none'); }
    };

    setBadge('nav-badge-issues',        issuePending);
    setBadge('nav-badge-instructions',  instPending);
    setBadge('bnav-badge-issues',       issuePending);
    setBadge('bnav-badge-instructions', instPending);
  }

  /* ============================================================
     PROJECTS
     ============================================================ */

  async function loadProjects() {
    const status = document.getElementById('proj-filter-status').value;
    const search = document.getElementById('proj-filter-search').value.trim();
    const params = new URLSearchParams();
    if (status) params.set('status', status);
    if (search) params.set('search', search);

    try {
      const list = await apiFetch(`/api/projects?${params}`);
      _projectList = list;
      renderProjectTable(list);
      document.getElementById('proj-count').textContent = `총 ${list.length}건`;
    } catch (_) {}
  }

  function renderProjectTable(list) {
    const tbody = document.getElementById('proj-tbody');
    if (!list.length) {
      tbody.innerHTML = `<tr><td colspan="8">
        <div class="empty-state"><div class="empty-icon">📁</div><p>프로젝트가 없습니다</p></div>
      </td></tr>`;
      return;
    }
    tbody.innerHTML = list.map(p => `
      <tr>
        <td>
          <div class="fw-semibold">${esc(p.name)}</div>
          ${p.description ? `<div class="text-muted small text-truncate" style="max-width:220px;">${esc(p.description)}</div>` : ''}
        </td>
        <td>${esc(p.manager || '–')}</td>
        <td>${badge(p.status)}</td>
        <td style="min-width:140px;">${progressBar(p.progress)}</td>
        <td>${fmtDateShort(p.start_date)}</td>
        <td>${fmtDateShort(p.end_date)}</td>
        <td class="text-muted small">${fmtDateShort(p.updated_at)}</td>
        <td>
          <button class="btn btn-action btn-edit me-1" onclick="App.openProjectModal(${p.id})">
            <i class="bi bi-pencil"></i>
          </button>
          <button class="btn btn-action btn-delete" onclick="App.deleteProject(${p.id}, '${esc(p.name)}')">
            <i class="bi bi-trash3"></i>
          </button>
        </td>
      </tr>
    `).join('');
  }

  function openProjectModal(id = null) {
    const title = document.getElementById('projectModalTitle');
    title.textContent = id ? '프로젝트 수정' : '프로젝트 추가';
    document.getElementById('proj-id').value = '';
    document.getElementById('proj-name').value = '';
    document.getElementById('proj-description').value = '';
    document.getElementById('proj-manager').value = '';
    document.getElementById('proj-status').value = '진행중';
    document.getElementById('proj-progress').value = 0;
    document.getElementById('proj-progress-val').textContent = '0';
    document.getElementById('proj-start-date').value = '';
    document.getElementById('proj-end-date').value = '';

    if (id) {
      apiFetch(`/api/projects/${id}`).then(p => {
        document.getElementById('proj-id').value = p.id;
        document.getElementById('proj-name').value = p.name || '';
        document.getElementById('proj-description').value = p.description || '';
        document.getElementById('proj-manager').value = p.manager || '';
        document.getElementById('proj-status').value = p.status || '진행중';
        document.getElementById('proj-progress').value = p.progress || 0;
        document.getElementById('proj-progress-val').textContent = p.progress || 0;
        document.getElementById('proj-start-date').value = p.start_date || '';
        document.getElementById('proj-end-date').value = p.end_date || '';
      }).catch(() => {});
    }

    getModal('projectModal').show();
  }

  async function saveProject() {
    const name = document.getElementById('proj-name').value.trim();
    if (!name) { toast('프로젝트명을 입력하세요.', 'error'); return; }

    const id = document.getElementById('proj-id').value;
    const payload = {
      name,
      description: document.getElementById('proj-description').value,
      manager:     document.getElementById('proj-manager').value,
      status:      document.getElementById('proj-status').value,
      progress:    parseInt(document.getElementById('proj-progress').value, 10),
      start_date:  document.getElementById('proj-start-date').value || null,
      end_date:    document.getElementById('proj-end-date').value || null,
    };

    try {
      if (id) {
        await apiFetch(`/api/projects/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
        toast('프로젝트가 수정되었습니다.');
      } else {
        await apiFetch('/api/projects', { method: 'POST', body: JSON.stringify(payload) });
        toast('프로젝트가 추가되었습니다.');
      }
      getModal('projectModal').hide();
      loadProjects();
    } catch (_) {}
  }

  async function deleteProject(id, name) {
    confirmDelete(`"${name}" 프로젝트를 삭제하시겠습니까?`, async () => {
      try {
        await apiFetch(`/api/projects/${id}`, { method: 'DELETE' });
        toast('프로젝트가 삭제되었습니다.');
        loadProjects();
      } catch (_) {}
    });
  }

  function clearProjectFilters() {
    document.getElementById('proj-filter-status').value = '';
    document.getElementById('proj-filter-search').value = '';
    loadProjects();
  }

  /* ============================================================
     ISSUES
     ============================================================ */

  async function loadIssues() {
    const status   = document.getElementById('issue-filter-status').value;
    const priority = document.getElementById('issue-filter-priority').value;
    const search   = document.getElementById('issue-filter-search').value.trim();
    const params   = new URLSearchParams();
    if (status)   params.set('status',   status);
    if (priority) params.set('priority', priority);
    if (search)   params.set('search',   search);

    try {
      const list = await apiFetch(`/api/issues?${params}`);
      renderIssueTable(list);
      document.getElementById('issue-count').textContent = `총 ${list.length}건`;
    } catch (_) {}
  }

  function renderIssueTable(list) {
    const tbody = document.getElementById('issue-tbody');
    if (!list.length) {
      tbody.innerHTML = `<tr><td colspan="8">
        <div class="empty-state"><div class="empty-icon">✅</div><p>이슈가 없습니다</p></div>
      </td></tr>`;
      return;
    }
    tbody.innerHTML = list.map(i => `
      <tr>
        <td>
          <div class="fw-semibold">${esc(i.title)}</div>
          ${i.description ? `<div class="text-muted small text-truncate" style="max-width:200px;">${esc(i.description)}</div>` : ''}
        </td>
        <td>${esc(i.location || '–')}</td>
        <td>${badge(i.priority)}</td>
        <td>${badge(i.status)}</td>
        <td>${esc(i.assigned_to || '–')}</td>
        <td>${i.project_name ? `<span class="text-muted small">${esc(i.project_name)}</span>` : '<span class="text-muted">–</span>'}</td>
        <td class="text-muted small">${fmtDateShort(i.created_at)}</td>
        <td>
          <button class="btn btn-action btn-edit me-1" onclick="App.openIssueModal(${i.id})">
            <i class="bi bi-pencil"></i>
          </button>
          <button class="btn btn-action btn-delete" onclick="App.deleteIssue(${i.id}, '${esc(i.title)}')">
            <i class="bi bi-trash3"></i>
          </button>
        </td>
      </tr>
    `).join('');
  }

  async function openIssueModal(id = null) {
    const title = document.getElementById('issueModalTitle');
    title.textContent = id ? '이슈 수정' : '이슈 등록';

    // Reset form
    ['issue-id','issue-title','issue-location','issue-description',
     'issue-reporter','issue-assigned-to','issue-resolution-note'].forEach(fid => {
      document.getElementById(fid).value = '';
    });
    document.getElementById('issue-priority').value = '보통';
    document.getElementById('issue-status').value   = '미처리';

    // Populate project dropdown
    await populateProjectDropdown('issue-project-id', null);

    if (id) {
      try {
        const issue = await apiFetch(`/api/issues/${id}`);
        document.getElementById('issue-id').value              = issue.id;
        document.getElementById('issue-title').value           = issue.title || '';
        document.getElementById('issue-location').value        = issue.location || '';
        document.getElementById('issue-description').value     = issue.description || '';
        document.getElementById('issue-priority').value        = issue.priority || '보통';
        document.getElementById('issue-status').value          = issue.status || '미처리';
        document.getElementById('issue-reporter').value        = issue.reporter || '';
        document.getElementById('issue-assigned-to').value     = issue.assigned_to || '';
        document.getElementById('issue-resolution-note').value = issue.resolution_note || '';
        document.getElementById('issue-project-id').value      = issue.project_id || '';
      } catch (_) { return; }
    }

    getModal('issueModal').show();
  }

  async function saveIssue() {
    const title = document.getElementById('issue-title').value.trim();
    if (!title) { toast('이슈 제목을 입력하세요.', 'error'); return; }

    const id = document.getElementById('issue-id').value;
    const payload = {
      title,
      location:        document.getElementById('issue-location').value,
      description:     document.getElementById('issue-description').value,
      priority:        document.getElementById('issue-priority').value,
      status:          document.getElementById('issue-status').value,
      reporter:        document.getElementById('issue-reporter').value,
      assigned_to:     document.getElementById('issue-assigned-to').value,
      resolution_note: document.getElementById('issue-resolution-note').value,
      project_id:      document.getElementById('issue-project-id').value || null,
    };

    try {
      if (id) {
        await apiFetch(`/api/issues/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
        toast('이슈가 수정되었습니다.');
      } else {
        await apiFetch('/api/issues', { method: 'POST', body: JSON.stringify(payload) });
        toast('이슈가 등록되었습니다.');
      }
      getModal('issueModal').hide();
      loadIssues();
    } catch (_) {}
  }

  async function deleteIssue(id, title) {
    confirmDelete(`"${title}" 이슈를 삭제하시겠습니까?`, async () => {
      try {
        await apiFetch(`/api/issues/${id}`, { method: 'DELETE' });
        toast('이슈가 삭제되었습니다.');
        loadIssues();
      } catch (_) {}
    });
  }

  function clearIssueFilters() {
    document.getElementById('issue-filter-status').value   = '';
    document.getElementById('issue-filter-priority').value = '';
    document.getElementById('issue-filter-search').value   = '';
    loadIssues();
  }

  /* ============================================================
     INSTRUCTIONS
     ============================================================ */

  async function loadInstructions() {
    const status   = document.getElementById('inst-filter-status').value;
    const from     = document.getElementById('inst-filter-from').value;
    const priority = document.getElementById('inst-filter-priority').value;
    const search   = document.getElementById('inst-filter-search').value.trim();
    const params   = new URLSearchParams();
    if (status)   params.set('status',      status);
    if (from)     params.set('from_person', from);
    if (priority) params.set('priority',    priority);
    if (search)   params.set('search',      search);

    try {
      const list = await apiFetch(`/api/instructions?${params}`);
      renderInstructionTable(list);
      document.getElementById('inst-count').textContent = `총 ${list.length}건`;
    } catch (_) {}
  }

  function renderInstructionTable(list) {
    const tbody = document.getElementById('inst-tbody');
    if (!list.length) {
      tbody.innerHTML = `<tr><td colspan="8">
        <div class="empty-state"><div class="empty-icon">📋</div><p>지시사항이 없습니다</p></div>
      </td></tr>`;
      return;
    }
    tbody.innerHTML = list.map(i => `
      <tr>
        <td>
          <div class="fw-semibold">${esc(i.title)}</div>
          ${i.content ? `<div class="text-muted small text-truncate" style="max-width:220px;">${esc(i.content)}</div>` : ''}
        </td>
        <td>${badge(i.from_person)}</td>
        <td>${badge(i.priority)}</td>
        <td>${badge(i.status)}</td>
        <td>${deadlineCell(i.deadline)}</td>
        <td class="text-muted small">${fmtDateShort(i.created_at)}</td>
        <td class="text-muted small">${fmtDateShort(i.completed_at)}</td>
        <td>
          <button class="btn btn-action btn-edit me-1" onclick="App.openInstructionModal(${i.id})">
            <i class="bi bi-pencil"></i>
          </button>
          <button class="btn btn-action btn-delete" onclick="App.deleteInstruction(${i.id}, '${esc(i.title)}')">
            <i class="bi bi-trash3"></i>
          </button>
        </td>
      </tr>
    `).join('');
  }

  async function openInstructionModal(id = null) {
    const title = document.getElementById('instructionModalTitle');
    title.textContent = id ? '지시사항 수정' : '지시사항 추가';

    ['inst-id','inst-title','inst-content','inst-deadline','inst-completion-note'].forEach(fid => {
      document.getElementById(fid).value = '';
    });
    document.getElementById('inst-from-person').value = '사장님';
    document.getElementById('inst-priority').value    = '일반';
    document.getElementById('inst-status').value      = '미완료';

    if (id) {
      try {
        const inst = await apiFetch(`/api/instructions/${id}`);
        document.getElementById('inst-id').value              = inst.id;
        document.getElementById('inst-from-person').value     = inst.from_person || '사장님';
        document.getElementById('inst-title').value           = inst.title || '';
        document.getElementById('inst-content').value         = inst.content || '';
        document.getElementById('inst-priority').value        = inst.priority || '일반';
        document.getElementById('inst-status').value          = inst.status || '미완료';
        document.getElementById('inst-deadline').value        = inst.deadline || '';
        document.getElementById('inst-completion-note').value = inst.completion_note || '';
      } catch (_) { return; }
    }

    getModal('instructionModal').show();
  }

  async function saveInstruction() {
    const title = document.getElementById('inst-title').value.trim();
    if (!title) { toast('지시사항 제목을 입력하세요.', 'error'); return; }

    const id = document.getElementById('inst-id').value;
    const payload = {
      from_person:     document.getElementById('inst-from-person').value,
      title,
      content:         document.getElementById('inst-content').value,
      priority:        document.getElementById('inst-priority').value,
      status:          document.getElementById('inst-status').value,
      deadline:        document.getElementById('inst-deadline').value || null,
      completion_note: document.getElementById('inst-completion-note').value,
    };

    try {
      if (id) {
        await apiFetch(`/api/instructions/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
        toast('지시사항이 수정되었습니다.');
      } else {
        await apiFetch('/api/instructions', { method: 'POST', body: JSON.stringify(payload) });
        toast('지시사항이 추가되었습니다.');
      }
      getModal('instructionModal').hide();
      loadInstructions();
    } catch (_) {}
  }

  async function deleteInstruction(id, title) {
    confirmDelete(`"${title}" 지시사항을 삭제하시겠습니까?`, async () => {
      try {
        await apiFetch(`/api/instructions/${id}`, { method: 'DELETE' });
        toast('지시사항이 삭제되었습니다.');
        loadInstructions();
      } catch (_) {}
    });
  }

  function clearInstructionFilters() {
    document.getElementById('inst-filter-status').value   = '';
    document.getElementById('inst-filter-from').value     = '';
    document.getElementById('inst-filter-priority').value = '';
    document.getElementById('inst-filter-search').value   = '';
    loadInstructions();
  }

  /* ============================================================
     STOCKS
     ============================================================ */

  /** Format currency value */
  function fmtCurrency(amount, currency) {
    if (currency === 'USD') {
      return '$' + Number(amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    return '₩' + Math.round(amount).toLocaleString('ko-KR');
  }

  /** P&L HTML span */
  function pnlHtml(pnl, pnl_pct, currency) {
    if (!pnl && pnl !== 0) return '<span class="pnl-zero">–</span>';
    if (pnl === 0) return '<span class="pnl-zero">— (0%)</span>';
    const sign = pnl > 0 ? '▲' : '▼';
    const cls  = pnl > 0 ? 'pnl-positive' : 'pnl-negative';
    const abs  = fmtCurrency(Math.abs(pnl), currency);
    const pct  = Math.abs(pnl_pct).toFixed(2) + '%';
    return `<span class="${cls}">${sign} ${abs}<br><small>${sign} ${pct}</small></span>`;
  }

  /** Render stock portfolio in dashboard */
  function renderDashStocks(stocks) {
    const section = document.getElementById('dash-stocks-section');
    if (!stocks || !stocks.count) { section.style.display = 'none'; return; }
    section.style.display = '';

    // Mini stats
    const ms = document.getElementById('dash-stock-mini-stats');
    const krw = stocks.krw || {};
    const usd = stocks.usd || {};
    const miniItems = [
      { lbl: '보유 종목', val: `${stocks.count}종목`, sub: `수익 ${stocks.profit_count} · 손실 ${stocks.loss_count}` },
    ];
    if (krw.investment > 0) {
      miniItems.push({ lbl: 'KRW 투자금액', val: fmtCurrency(krw.investment, 'KRW'), pnl: krw.pnl, currency: 'KRW' });
      miniItems.push({ lbl: 'KRW 평가금액', val: fmtCurrency(krw.current_value, 'KRW'), pnl: null });
    }
    if (usd.investment > 0) {
      miniItems.push({ lbl: 'USD 투자금액', val: fmtCurrency(usd.investment, 'USD'), pnl: usd.pnl, currency: 'USD' });
      miniItems.push({ lbl: 'USD 평가금액', val: fmtCurrency(usd.current_value, 'USD'), pnl: null });
    }

    const cols = 12 / Math.min(miniItems.length, 4);
    ms.innerHTML = miniItems.map(m => {
      const pnlStr = m.pnl != null
        ? `<div style="font-size:.7rem;margin-top:.15rem;">${m.pnl >= 0 ? '<span class="pnl-positive">▲' : '<span class="pnl-negative">▼'} ${fmtCurrency(Math.abs(m.pnl), m.currency)}</span></div>`
        : (m.sub ? `<div style="font-size:.7rem;color:#9ca3af;margin-top:.15rem;">${esc(m.sub)}</div>` : '');
      return `<div class="col-sm-6 col-lg-${cols}">
        <div class="stock-mini-stat">
          <div class="val">${esc(m.val)}</div>
          <div class="lbl">${esc(m.lbl)}</div>
          ${pnlStr}
        </div>
      </div>`;
    }).join('');

    // Top holdings list
    const list = document.getElementById('dash-stock-list');
    const top = stocks.top || [];
    if (!top.length) {
      list.innerHTML = '<li><span class="text-muted small">보유 종목 없음</span></li>';
      return;
    }
    list.innerHTML = top.map(s => `
      <li>
        <span class="badge-status badge-${esc(s.market)}" style="min-width:62px;text-align:center;">${esc(s.market)}</span>
        <span class="title"><strong>${esc(s.name)}</strong>${s.ticker ? ` <small class="text-muted">${esc(s.ticker)}</small>` : ''}</span>
        <span class="meta">${pnlHtml(s.pnl, s.pnl_pct, s.currency)}</span>
      </li>
    `).join('');
  }

  async function loadStocks() {
    const market   = document.getElementById('stock-filter-market').value;
    const currency = document.getElementById('stock-filter-currency').value;
    const search   = document.getElementById('stock-filter-search').value.trim();
    const params   = new URLSearchParams();
    if (market)   params.set('market', market);
    if (currency) params.set('currency', currency);
    if (search)   params.set('search', search);

    try {
      const list = await apiFetch(`/api/stocks?${params}`);
      renderStockSummaryCards(list);
      renderStockTable(list);
      document.getElementById('stock-count').textContent = `총 ${list.length}종목`;
    } catch (_) {}
  }

  function renderStockSummaryCards(list) {
    const container = document.getElementById('stock-summary-cards');
    if (!list.length) { container.innerHTML = ''; return; }

    let krwInv = 0, krwVal = 0, usdInv = 0, usdVal = 0;
    let profitCnt = 0, lossCnt = 0;
    list.forEach(s => {
      if (s.currency === 'USD') { usdInv += s.total_investment; usdVal += s.current_value; }
      else { krwInv += s.total_investment; krwVal += s.current_value; }
      if (s.pnl > 0) profitCnt++;
      else if (s.pnl < 0) lossCnt++;
    });

    const cards = [
      { icon: 'bi-bar-chart-fill', color: 'purple', value: `${list.length}종목`, label: '보유 종목 수', sub: `수익 ${profitCnt} · 손실 ${lossCnt}` },
    ];
    if (krwInv > 0) {
      const krwPnl = krwVal - krwInv;
      const krwPct = krwInv > 0 ? (krwPnl / krwInv * 100) : 0;
      cards.push({ icon: 'bi-currency-won', color: 'blue',   value: fmtCurrency(krwInv, 'KRW'), label: 'KRW 총 투자금액',  sub: '원화 종목 합산' });
      cards.push({ icon: 'bi-wallet2',      color: 'green2', value: fmtCurrency(krwVal, 'KRW'), label: 'KRW 현재 평가금액', sub: pnlTextSub(krwPnl, krwPct, 'KRW') });
    }
    if (usdInv > 0) {
      const usdPnl = usdVal - usdInv;
      const usdPct = usdInv > 0 ? (usdPnl / usdInv * 100) : 0;
      cards.push({ icon: 'bi-currency-dollar', color: 'yellow', value: fmtCurrency(usdInv, 'USD'), label: 'USD 총 투자금액',  sub: '달러 종목 합산' });
      cards.push({ icon: 'bi-wallet2',          color: 'teal',   value: fmtCurrency(usdVal, 'USD'), label: 'USD 현재 평가금액', sub: pnlTextSub(usdPnl, usdPct, 'USD') });
    }

    container.innerHTML = cards.map(c => `
      <div class="col-sm-6 col-xl-3">
        <div class="stat-card">
          <div class="stat-icon ${c.color}"><i class="bi ${c.icon}"></i></div>
          <div class="stat-info">
            <div class="stat-value" style="font-size:1.3rem;">${c.value}</div>
            <div class="stat-label">${c.label}</div>
            <div class="stat-sub">${c.sub}</div>
          </div>
        </div>
      </div>
    `).join('');
  }

  function pnlTextSub(pnl, pct, currency) {
    if (pnl === 0) return '손익 없음';
    const sign = pnl > 0 ? '▲' : '▼';
    const cls  = pnl > 0 ? 'pnl-positive' : 'pnl-negative';
    return `<span class="${cls}">${sign} ${fmtCurrency(Math.abs(pnl), currency)} (${Math.abs(pct).toFixed(2)}%)</span>`;
  }

  function renderStockTable(list) {
    const tbody = document.getElementById('stock-tbody');
    if (!list.length) {
      tbody.innerHTML = `<tr><td colspan="11">
        <div class="empty-state"><div class="empty-icon">📈</div><p>보유 종목이 없습니다. 종목을 추가해보세요!</p></div>
      </td></tr>`;
      return;
    }

    const fmtNum = (n, currency) => {
      if (currency === 'USD') return Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      return Math.round(n).toLocaleString('ko-KR');
    };
    const sym = c => c === 'USD' ? '$' : '₩';

    tbody.innerHTML = list.map(s => {
      const pnlCls  = s.pnl > 0 ? 'pnl-positive' : s.pnl < 0 ? 'pnl-negative' : 'pnl-zero';
      const pnlSign = s.pnl > 0 ? '▲' : s.pnl < 0 ? '▼' : '—';
      const pctStr  = s.pnl_pct !== 0
        ? `${pnlSign} ${Math.abs(s.pnl_pct).toFixed(2)}%`
        : '0%';
      return `
        <tr>
          <td>
            <div class="fw-semibold">${esc(s.name)}</div>
            ${s.ticker ? `<div class="text-muted small">${esc(s.ticker)}</div>` : ''}
          </td>
          <td>${badge(s.market)}</td>
          <td class="text-end">${Number(s.quantity).toLocaleString('ko-KR', { maximumFractionDigits: 4 })}</td>
          <td class="text-end"><small class="text-muted">${sym(s.currency)}</small>${fmtNum(s.avg_price, s.currency)}</td>
          <td class="text-end"><small class="text-muted">${sym(s.currency)}</small>${fmtNum(s.current_price, s.currency)}</td>
          <td class="text-end">${sym(s.currency)}${fmtNum(s.total_investment, s.currency)}</td>
          <td class="text-end">${sym(s.currency)}${fmtNum(s.current_value, s.currency)}</td>
          <td class="text-end"><span class="${pnlCls}">${pnlSign} ${sym(s.currency)}${fmtNum(Math.abs(s.pnl), s.currency)}</span></td>
          <td class="text-end"><span class="${pnlCls} fw-semibold">${pctStr}</span></td>
          <td class="text-muted small">${fmtDateShort(s.bought_date)}</td>
          <td>
            <button class="btn btn-action btn-edit me-1" onclick="App.openStockModal(${s.id})">
              <i class="bi bi-pencil"></i>
            </button>
            <button class="btn btn-action btn-delete" onclick="App.deleteStock(${s.id}, '${esc(s.name)}')">
              <i class="bi bi-trash3"></i>
            </button>
          </td>
        </tr>`;
    }).join('');
  }

  function openStockModal(id = null) {
    const title = document.getElementById('stockModalTitle');
    title.textContent = id ? '종목 수정' : '종목 추가';

    ['stock-id','stock-name','stock-ticker','stock-memo','stock-bought-date'].forEach(fid => {
      document.getElementById(fid).value = '';
    });
    document.getElementById('stock-market').value        = 'KOSPI';
    document.getElementById('stock-currency').value      = 'KRW';
    document.getElementById('stock-quantity').value      = '';
    document.getElementById('stock-avg-price').value     = '';
    document.getElementById('stock-current-price').value = '';
    document.getElementById('stock-pnl-preview').textContent = '–';

    if (id) {
      apiFetch(`/api/stocks/${id}`).then(s => {
        document.getElementById('stock-id').value            = s.id;
        document.getElementById('stock-name').value          = s.name || '';
        document.getElementById('stock-ticker').value        = s.ticker || '';
        document.getElementById('stock-market').value        = s.market || 'KOSPI';
        document.getElementById('stock-currency').value      = s.currency || 'KRW';
        document.getElementById('stock-quantity').value      = s.quantity ?? '';
        document.getElementById('stock-avg-price').value     = s.avg_price ?? '';
        document.getElementById('stock-current-price').value = s.current_price ?? '';
        document.getElementById('stock-bought-date').value   = s.bought_date || '';
        document.getElementById('stock-memo').value          = s.memo || '';
        updateStockPnlPreview();
      }).catch(() => {});
    }

    getModal('stockModal').show();
  }

  function updateStockPnlPreview() {
    const qty     = parseFloat(document.getElementById('stock-quantity').value) || 0;
    const avg     = parseFloat(document.getElementById('stock-avg-price').value) || 0;
    const cur     = parseFloat(document.getElementById('stock-current-price').value) || 0;
    const currency = document.getElementById('stock-currency').value;
    const preview = document.getElementById('stock-pnl-preview');
    if (!qty || !avg) { preview.textContent = '–'; return; }
    const inv = qty * avg;
    const val = qty * cur;
    const pnl = val - inv;
    const pct = inv > 0 ? (pnl / inv * 100) : 0;
    const sign  = pnl >= 0 ? '▲' : '▼';
    const cls   = pnl > 0 ? 'pnl-positive' : pnl < 0 ? 'pnl-negative' : 'pnl-zero';
    preview.innerHTML = cur
      ? `<span class="${cls}">${sign} ${fmtCurrency(Math.abs(pnl), currency)} (${Math.abs(pct).toFixed(2)}%)</span>`
      : `총 매수금액: ${fmtCurrency(inv, currency)}`;
  }

  async function saveStock() {
    const name = document.getElementById('stock-name').value.trim();
    if (!name) { toast('종목명을 입력하세요.', 'error'); return; }
    const qty = parseFloat(document.getElementById('stock-quantity').value);
    if (!qty || qty <= 0) { toast('수량을 올바르게 입력하세요.', 'error'); return; }
    const avg = parseFloat(document.getElementById('stock-avg-price').value);
    if (!avg || avg <= 0) { toast('평균 매수가를 입력하세요.', 'error'); return; }

    const id = document.getElementById('stock-id').value;
    const payload = {
      name,
      ticker:        document.getElementById('stock-ticker').value.trim(),
      market:        document.getElementById('stock-market').value,
      currency:      document.getElementById('stock-currency').value,
      quantity:      qty,
      avg_price:     avg,
      current_price: parseFloat(document.getElementById('stock-current-price').value) || 0,
      bought_date:   document.getElementById('stock-bought-date').value || null,
      memo:          document.getElementById('stock-memo').value,
    };

    try {
      if (id) {
        await apiFetch(`/api/stocks/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
        toast('종목이 수정되었습니다.');
      } else {
        await apiFetch('/api/stocks', { method: 'POST', body: JSON.stringify(payload) });
        toast('종목이 추가되었습니다.');
      }
      getModal('stockModal').hide();
      loadStocks();
    } catch (_) {}
  }

  async function deleteStock(id, name) {
    confirmDelete(`"${name}" 종목을 삭제하시겠습니까?`, async () => {
      try {
        await apiFetch(`/api/stocks/${id}`, { method: 'DELETE' });
        toast('종목이 삭제되었습니다.');
        loadStocks();
      } catch (_) {}
    });
  }

  function clearStockFilters() {
    document.getElementById('stock-filter-market').value   = '';
    document.getElementById('stock-filter-currency').value = '';
    document.getElementById('stock-filter-search').value   = '';
    loadStocks();
  }

  /* ============================================================
     Shared helpers
     ============================================================ */

  /** Populate a <select> with projects list */
  async function populateProjectDropdown(selectId, selectedId) {
    const sel = document.getElementById(selectId);
    try {
      const list = await apiFetch('/api/projects/names');
      const opts = list.map(p =>
        `<option value="${p.id}" ${String(p.id) === String(selectedId) ? 'selected' : ''}>${esc(p.name)}</option>`
      ).join('');
      sel.innerHTML = '<option value="">-- 없음 --</option>' + opts;
      if (selectedId) sel.value = selectedId;
    } catch (_) {
      sel.innerHTML = '<option value="">-- 없음 --</option>';
    }
  }

  /** HTML-escape a string to prevent XSS */
  function esc(str) {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /* ============================================================
     Debounced loaders (exposed)
     ============================================================ */
  const debouncedLoadProjects     = debounce(loadProjects);
  const debouncedLoadIssues       = debounce(loadIssues);
  const debouncedLoadInstructions = debounce(loadInstructions);
  const debouncedLoadStocks       = debounce(loadStocks);

  /* ============================================================
     Initialisation
     ============================================================ */
  function init() {
    // Header date
    updateHeaderDate();
    setInterval(updateHeaderDate, 60000);

    // Sidebar navigation
    document.querySelectorAll('.nav-item[data-view]').forEach(item => {
      item.addEventListener('click', () => navigate(item.dataset.view));
    });

    // Bottom navigation (mobile)
    document.querySelectorAll('.bnav-item[data-view]').forEach(item => {
      item.addEventListener('click', () => navigate(item.dataset.view));
    });

    // Handle ?view=xxx shortcut from PWA shortcuts
    const urlView = new URLSearchParams(location.search).get('view');
    if (urlView) navigate(urlView);

    // Confirm delete button
    document.getElementById('confirm-delete-btn').addEventListener('click', () => {
      getModal('confirmModal').hide();
      if (_confirmCallback) { _confirmCallback(); _confirmCallback = null; }
    });

    // Initial load
    loadDashboard();
  }

  // Bootstrap DOMContentLoaded
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  /* ============================================================
     Public API
     ============================================================ */
  return {
    navigate,
    loadDashboard,
    loadProjects,
    loadIssues,
    loadInstructions,
    loadStocks,
    debouncedLoadProjects,
    debouncedLoadIssues,
    debouncedLoadInstructions,
    debouncedLoadStocks,
    openProjectModal,
    saveProject,
    deleteProject,
    clearProjectFilters,
    openIssueModal,
    saveIssue,
    deleteIssue,
    clearIssueFilters,
    openInstructionModal,
    saveInstruction,
    deleteInstruction,
    clearInstructionFilters,
    openStockModal,
    saveStock,
    deleteStock,
    clearStockFilters,
    updateStockPnlPreview,
  };

})();
