(function () {
  let boot = null;
  let state = null;
  let selectedTeamId = 'meridian';
  let uploadedFiles = null;
  let currentUser = null;
  let ragFilter = 'all';
  let authEnabled = false;
  let authSignupMode = false;
  let authPresentationReady = false;
  let resetRequestOpen = false;
  let passwordRecoverySession = null;
  let isVercelMode = true;
  let modelKeyConfigured = false;
  let configuredModel = 'gemini-3.5-flash-lite';
  let geminiConnected = false;
  let crewRunning = false;

  const $ = (id) => document.getElementById(id);

  function hasGeminiKey() {
    return Boolean($('apiKeyInput').value.trim() || modelKeyConfigured);
  }

  function setModelConnectionStatus(kind, message) {
    $('modelConnectionStatus').className = `model-connection${kind ? ` ${kind}` : ''}`;
    $('modelConnectionText').textContent = message;
    $('modelConnectionIcon').textContent = kind === 'connected' ? '✓' : kind === 'error' ? '!' : '●';
  }

  function refreshModelConnectionStatus() {
    if (geminiConnected && !$('offlineToggle').checked) {
      setModelConnectionStatus('connected', `Gemini connected · ${configuredModel} · Next: Launch Context Crew`);
    } else if ($('offlineToggle').checked) {
      setModelConnectionStatus('', hasGeminiKey() ? 'Offline selected · Gemini key available; choose API to test or launch' : 'Offline selected · No Gemini key configured');
    } else if (hasGeminiKey()) {
      setModelConnectionStatus('pending', 'Key available · Test the Gemini model connection');
    } else {
      setModelConnectionStatus('', 'No Gemini key · Choose offline mode or enter a session key');
    }
  }

  async function verifyGeminiConnection() {
    if (!hasGeminiKey()) {
      setModelConnectionStatus('error', 'No Gemini key configured');
      return false;
    }
    const button = $('btnTestGemini');
    button.disabled = true;
    button.textContent = 'Testing…';
    setModelConnectionStatus('pending', `Testing ${configuredModel}…`);
    try {
      const result = await api('/api/model-status', {
        apiKey: $('apiKeyInput').value.trim(),
        model: configuredModel,
        offline: false,
      });
      geminiConnected = true;
      configuredModel = result.model || configuredModel;
      refreshModelConnectionStatus();
      return true;
    } catch (err) {
      geminiConnected = false;
      setModelConnectionStatus('error', err.message || 'Gemini connection failed');
      return false;
    } finally {
      button.disabled = false;
      button.textContent = 'Test Gemini connection';
    }
  }

  const recoveryParams = new URLSearchParams(window.location.search);
  const recoveryCode = recoveryParams.get('oobCode') || '';
  if (recoveryParams.get('mode') === 'resetPassword' && recoveryCode) {
    passwordRecoverySession = { oobCode: recoveryCode, email: '' };
    history.replaceState(null, '', `${location.pathname}${location.hash}`);
  }

  function applyAuthPresentation() {
    const profileFieldsVisible = authPresentationReady && (!authEnabled || authSignupMode);
    $('loginUserId').type = authEnabled ? 'email' : 'text';
    ['loginNameField', 'loginRoleField', 'loginDeptField'].forEach((id) => {
      $(id).classList.toggle('hidden', !profileFieldsVisible);
    });
    const profileFieldsRequired = authEnabled ? authSignupMode : authPresentationReady;
    $('loginName').required = profileFieldsRequired;
    $('loginRole').required = profileFieldsRequired;
    $('btnForgotPassword').style.display = authEnabled && !authSignupMode ? '' : 'none';
    $('loginForm').classList.toggle('hidden', resetRequestOpen || Boolean(passwordRecoverySession));
    $('passwordResetRequestForm').classList.toggle('hidden', !resetRequestOpen);
    $('passwordResetCompleteForm').classList.toggle('hidden', !passwordRecoverySession);
  }

  function loadUsersList() {
    try {
      return JSON.parse(localStorage.getItem('ps_users_list') || '[]');
    } catch (_) {
      return [];
    }
  }

  function saveUserProfile(user) {
    const list = loadUsersList().filter((u) => u.userId !== user.userId);
    list.unshift(user);
    localStorage.setItem('ps_users_list', JSON.stringify(list.slice(0, 8)));
    localStorage.setItem('ps_current_user', JSON.stringify(user));
  }

  function saveUserState(s) {
    if (authEnabled || !currentUser || !s) return;
    try {
      localStorage.setItem(`ps_state_${currentUser.userId}`, JSON.stringify(s));
    } catch (_) {
      // Ignore storage quota errors
    }
  }

  function loadUserState(userId) {
    try {
      const raw = localStorage.getItem(`ps_state_${userId}`);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function renderAuthView() {
    const gate = $('homeLoginGate');
    const ws = $('homeWorkspace');
    $('approvalPill').hidden = !currentUser;
    $('btnCloseCrew').hidden = !currentUser || isVercelMode;

    if (currentUser) {
      gate.style.display = 'none';
      ws.style.display = 'block';
      $('settingsName').textContent = currentUser.name;
      $('settingsProfileInfo').textContent = `${currentUser.role}${currentUser.dept ? ` · ${currentUser.dept}` : ''} · ${currentUser.userId}`;
      $('homeWelcomeTitle').textContent = `Welcome, ${currentUser.name}`;
      $('homeWelcomeSub').textContent = `${currentUser.role}${currentUser.dept ? ` · ${currentUser.dept}` : ''} · Signed in as ${currentUser.userId}`;
      if (!$('approverInput').value) {
        $('approverInput').value = `${currentUser.name}, ${currentUser.role}`;
      }
    } else {
      gate.style.display = 'block';
      ws.style.display = 'none';
      $('settingsName').textContent = 'Guest User';
      $('settingsProfileInfo').textContent = 'Not signed in';

      const recent = authEnabled ? [] : loadUsersList();
      if (recent.length > 0) {
        $('recentUsersWrap').style.display = 'block';
        $('recentUsersList').innerHTML = recent
          .map(
            (u) => `<button type="button" class="btn small" data-quick-user="${esc(u.userId)}">${esc(u.name)} (${esc(u.role)})</button>`
          )
          .join('');
      } else {
        $('recentUsersWrap').style.display = 'none';
      }
    }
    applyAuthPresentation();
  }

  function signInUser(user) {
    currentUser = user;
    saveUserProfile(user);
    state = authEnabled ? null : loadUserState(user.userId);
    $('approverInput').value = `${user.name}, ${user.role}`;
    renderAuthView();
  updateStepBar();
    updateStepBar();
    renderHomeProjects();
    renderVisualDashboard();
    if (state) renderState();
  }

  async function logoutUser() {
    if (authEnabled) {
      try { await api('/api/auth', { action: 'logout' }); } catch (_) {}
    }
    currentUser = null;
    localStorage.removeItem('ps_current_user');
    state = null;
    renderTemplateReviewHistory();
    $('approvalPill').textContent = 'Not Run';
    $('approvalPill').className = 'pill pending';
    $('settingsMenu').classList.add('hidden');
    renderAuthView();
  updateStepBar();
    updateStepBar();
    setStep('home');
  }

  $('btnSettingsGear').addEventListener('click', (e) => {
    e.stopPropagation();
    $('settingsMenu').classList.toggle('hidden');
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('#settingsMenu') && !e.target.closest('#btnSettingsGear')) {
      $('settingsMenu').classList.add('hidden');
    }
  });

  $('darkModeToggle').addEventListener('change', (e) => {
    const isDark = e.target.checked;
    document.body.classList.toggle('dark', isDark);
    localStorage.setItem('ps_dark_mode', isDark ? '1' : '0');
  });

  if (localStorage.getItem('ps_dark_mode') === '1') {
    document.body.classList.add('dark');
    $('darkModeToggle').checked = true;
  }

  $('apiKeyInput').addEventListener('input', () => {
    geminiConnected = false;
    refreshModelConnectionStatus();
  });

  $('offlineToggle').addEventListener('change', () => {
    geminiConnected = false;
    refreshModelConnectionStatus();
  });

  $('btnTestGemini').addEventListener('click', async () => {
    if ($('offlineToggle').checked) {
      if (!hasGeminiKey()) {
        refreshModelConnectionStatus();
        return;
      }
      const useGemini = window.confirm('Use the Gemini API for a short connection check? This sends a small test prompt and uses a small amount of API quota.');
      if (!useGemini) return;
      $('offlineToggle').checked = false;
    }
    await verifyGeminiConnection();
  });

  $('btnSettingsLogout').addEventListener('click', logoutUser);

  $('btnAuthMode').addEventListener('click', () => {
    authSignupMode = !authSignupMode;
    $('btnAuthSubmit').textContent = authSignupMode ? 'Create account →' : 'Sign In →';
    $('btnAuthMode').textContent = authSignupMode ? 'Back to sign in' : 'Create account';
    $('loginPassword').autocomplete = authSignupMode ? 'new-password' : 'current-password';
    $('authNotice').textContent = '';
    applyAuthPresentation();
  });

  $('btnForgotPassword').addEventListener('click', () => {
    resetRequestOpen = true;
    $('resetRequestEmail').value = $('loginUserId').value.trim();
    $('authNotice').textContent = '';
    applyAuthPresentation();
  });

  $('btnCancelForgot').addEventListener('click', () => {
    resetRequestOpen = false;
    applyAuthPresentation();
  });

  $('passwordResetRequestForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const submit = e.currentTarget.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      await api('/api/auth', { action: 'recover', email: $('resetRequestEmail').value.trim().toLowerCase() });
      resetRequestOpen = false;
      $('authNotice').textContent = 'If an account exists for that email, a password reset link has been sent.';
      applyAuthPresentation();
    } catch (err) {
      $('authNotice').textContent = err.message;
    } finally {
      submit.disabled = false;
    }
  });

  $('passwordResetCompleteForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const password = $('resetNewPassword').value;
    if (password !== $('resetConfirmPassword').value) {
      $('authNotice').textContent = 'The passwords do not match.';
      return;
    }
    const submit = e.currentTarget.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      await api('/api/auth', { action: 'updatePassword', ...passwordRecoverySession, password });
      const recoveryEmail = passwordRecoverySession.email;
      passwordRecoverySession = null;
      $('resetNewPassword').value = '';
      $('resetConfirmPassword').value = '';
      $('authNotice').textContent = 'Password updated. Sign in with your new password.';
      applyAuthPresentation();
      $('loginUserId').value = recoveryEmail || '';
      $('loginPassword').value = password;
    } catch (err) {
      $('authNotice').textContent = err.message;
    } finally {
      submit.disabled = false;
    }
  });

  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const userId = $('loginUserId').value.trim().toLowerCase();
    const name = $('loginName').value.trim();
    const role = $('loginRole').value;
    const dept = $('loginDept').value.trim();
    if (!userId || (!authEnabled && !name)) return;
    if (!authEnabled) {
      signInUser({ userId, name, role, dept, lastLogin: new Date().toISOString() });
      return;
    }
    try {
      $('btnAuthSubmit').disabled = true;
      $('authNotice').textContent = authSignupMode ? 'Creating your account…' : 'Signing in…';
      const result = await api('/api/auth', {
        action: authSignupMode ? 'signup' : 'login', email: userId,
        password: $('loginPassword').value, name, role, dept,
      });
      if (result.needsEmailConfirmation) {
        $('authNotice').textContent = 'Check your email to confirm the account, then sign in.';
        authSignupMode = false;
        $('btnAuthSubmit').textContent = 'Sign In →';
        $('btnAuthMode').textContent = 'Create account';
        $('loginPassword').autocomplete = 'current-password';
        applyAuthPresentation();
        return;
      }
      await loadAuthenticatedUser();
      if (result.needsEmailVerification) {
        $('authNotice').textContent = 'Account created. Check your email to verify it. Verify before receiving shared reports.';
      }
      if (currentUser) await loadWorkspaceState();
    } catch (err) {
      $('authNotice').textContent = err.message;
    } finally {
      $('btnAuthSubmit').disabled = false;
    }
  });

  $('recentUsersList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-quick-user]');
    if (!btn) return;
    const found = loadUsersList().find((u) => u.userId === btn.dataset.quickUser);
    if (found) signInUser(found);
  });

  function isStepUnlocked(step) {
    if (!currentUser) return step === 'home';
    if (step === 'home' || step === 'start') return true;
    if (step === 'crew') return Boolean(state || crewRunning);
    if (step === 'review') return Boolean(state);
    if (step === 'compare' || step === 'pilot') return Boolean(state && state.humanHandoff && state.humanHandoff.approved);
    return false;
  }

  function updateStepBar() {
    const bar = $('stepbar');
    if (!currentUser) {
      bar.classList.add('hidden');
      return;
    }
    bar.classList.remove('hidden');
    bar.querySelectorAll('.step').forEach((b) => {
      const unlocked = isStepUnlocked(b.dataset.step);
      b.disabled = !unlocked;
      b.classList.toggle('locked', !unlocked);
    });
  }

  function setStep(step) {
    if (!isStepUnlocked(step)) return;
    updateStepBar();
    document.querySelectorAll('.step').forEach((b) => b.classList.toggle('active', b.dataset.step === step));
    document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${step}`));
  }

  document.querySelectorAll('.step').forEach((b) => {
    b.addEventListener('click', () => setStep(b.dataset.step));
  });
  $('brandHomeLink').addEventListener('click', () => setStep('home'));
  $('btnGoSetup').addEventListener('click', () => setStep('start'));
  $('btnToReview').addEventListener('click', () => setStep('review'));
  $('btnToPilot').addEventListener('click', () => setStep('pilot'));

  function esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function renderMarkdownWithCitations(md) {
    return esc(md)
      .replace(/^### (.+)$/gm, '<h3>$1</h3>')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>')
      .replace(/\[(F\d+|D\d+|W\d+)\]/g, '<button type="button" class="cite-pill" data-cite="$1">[$1]</button>')
      .replace(/^- (.+)$/gm, '<li>$1</li>')
      .replace(/(<li>.*<\/li>\n?)+/g, (m) => `<ul>${m}</ul>`)
      .replace(/\n\n+/g, '<br/>');
  }

  function openCitation(id) {
    if (!state) return;
    const all = [...state.facts, ...state.definitions, ...state.traces];
    const rec = all.find((r) => r.id === id);
    if (!rec) return;
    $('drawerTitle').textContent = `[${rec.id}] ${rec.title}`;
    $('drawerBody').innerHTML = `
      <p><strong>System:</strong> ${esc(rec.origin?.system || 'N/A')}</p>
      <p><strong>Record ID:</strong> ${esc(rec.origin?.record || rec.id)}</p>
      <p><strong>Source File:</strong> <code>${esc(rec.origin?.file || 'N/A')}</code></p>
      <p><strong>Period:</strong> ${esc(rec.origin?.period || 'N/A')}</p>
      <hr style="border-color:var(--border);" />
      <p>${esc(rec.text)}</p>
    `;
    $('citationDrawer').classList.remove('hidden');
  }

  $('btnCloseDrawer').addEventListener('click', () => $('citationDrawer').classList.add('hidden'));

  document.body.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cite]');
    if (btn) openCitation(btn.dataset.cite);
  });

  function renderGraph() {
    if (!state || !state.graph) return;
    const svg = $('graphSvg');
    const nodes = state.graph.nodes || [];
    const edges = state.graph.edges || [];
    const citedSet = new Set(state.latestRun?.citations || []);

    const cx = 320, cy = 190, r = 145;
    const pos = {};
    nodes.forEach((n, i) => {
      const angle = (2 * Math.PI * i) / (nodes.length || 1) - Math.PI / 2;
      pos[n.id] = { x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) };
    });

    const edgeLines = edges
      .map((e) => {
        const a = pos[e.source];
        const b = pos[e.target];
        if (!a || !b) return '';
        const hot = citedSet.has(e.source) && citedSet.has(e.target);
        return `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${hot ? '#0284c7' : '#cbd5e1'}" stroke-width="${hot ? 2.2 : 1.1}" opacity="${hot ? 0.95 : 0.7}" />`;
      })
      .join('');

    const nodeEls = nodes
      .map((n) => {
        const p = pos[n.id];
        const cited = citedSet.has(n.id);
        const fill = cited ? '#0284c7' : n.id.startsWith('D') ? '#7c3aed' : n.id.startsWith('W') ? '#d97706' : '#059669';
        return `<g class="g-node" data-cite="${n.id}" style="cursor:pointer;">
          <circle cx="${p.x}" cy="${p.y}" r="${cited ? 18 : 14}" fill="${fill}" opacity="${cited ? 1 : 0.82}" stroke="${cited ? '#0f172a' : '#ffffff'}" stroke-width="2" />
          <text x="${p.x}" y="${p.y + 4}" text-anchor="middle" font-size="10" font-weight="700" fill="#ffffff">${n.id}</text>
        </g>`;
      })
      .join('');

    svg.innerHTML = edgeLines + nodeEls;
    $('graphStats').textContent = `${nodes.length} nodes · ${edges.length} entity links · ${citedSet.size} cited`;
  }

  function renderState() {
    if (!state) return;

    // Top approval pill
    const pill = $('approvalPill');
    if (state.humanHandoff.approved) {
      pill.textContent = `Approved: ${state.humanHandoff.approverName}`;
      pill.className = 'pill ok';
    } else {
      pill.textContent = 'Pending PM Approval';
      pill.className = 'pill pending';
    }

    // Agents strip
    document.querySelectorAll('.agent-card').forEach((el) => el.classList.add('done'));

    // Console
    $('crewConsole').innerHTML = state.logs
      .map((l) => `<div class="log-line"><span class="log-ag">[${esc(l.agent)}]</span> ${esc(l.message)}</div>`)
      .join('');

    // Graph
    renderGraph();

    // Changes table
    const changes = state.periodChanges || [];
    $('changesTableWrap').innerHTML = changes.length
      ? `<table><thead><tr><th>Fact</th><th>Category</th><th>Record</th><th>Prior</th><th>Current</th><th>Direction</th></tr></thead><tbody>
          ${changes
            .map(
              (c) =>
                `<tr><td><button class="cite-pill" data-cite="${c.factId}">[${c.factId}]</button></td><td>${esc(c.category)}</td><td>${esc(c.title)}</td><td>${esc(c.prior)}</td><td>${esc(c.current)}</td><td>${esc(c.direction)}</td></tr>`
            )
            .join('')}
        </tbody></table>`
      : '<p class="muted">No period-over-period changes detected.</p>';

    // Review flags
    $('flagsList').innerHTML = state.reviewFlags
      .map(
        (rf) => `<div class="flag-item">
          <div class="flag-head">
            <strong>${esc(rf.id)} · ${esc(rf.type)} (${esc(rf.severity)})</strong>
            <span class="pill ${rf.status === 'Open' ? 'warn' : 'ok'}">${esc(rf.status)}</span>
          </div>
          <div class="small">${esc(rf.message)} <button class="cite-pill" data-cite="${rf.factId}">[${rf.factId}]</button></div>
          <div class="muted small" style="margin:4px 0 8px;">Suggested: ${esc(rf.suggestedAction)}</div>
          <div class="row-gap">
            <button class="btn small" data-flag="${rf.id}" data-fstatus="Resolved">Mark Resolved</button>
            <button class="btn small" data-flag="${rf.id}" data-fstatus="Acknowledged">Acknowledge</button>
          </div>
        </div>`
      )
      .join('');

    // Draft RAID
    $('draftRaidList').innerHTML = (state.draftRaid || []).length
      ? state.draftRaid
          .map(
            (d) => `<div class="flag-item"><div class="flag-head"><strong>${esc(d.id)} (${esc(d.kind)})</strong><span class="pill warn">${esc(d.status)}</span></div><div class="small">${esc(d.title)} <button class="cite-pill" data-cite="${d.sourceCitation}">[${d.sourceCitation}]</button></div></div>`
          )
          .join('')
      : '<p class="muted small">None</p>';

    // Human signoff fields
    if (!$('exceptionInput').value && state.humanHandoff.suggestedException) {
      $('exceptionInput').value = state.humanHandoff.decisionException || state.humanHandoff.suggestedException;
    }
    if (state.humanHandoff.approverName) {
      $('approverInput').value = state.humanHandoff.approverName;
    } else if (currentUser) {
      $('approverInput').value = `${currentUser.name}, ${currentUser.role}`;
    }
    saveUserState(state);
    updateStepBar();
    renderVisualDashboard();
    renderTemplateReviewHistory();
    $('signOffStatus').textContent = state.humanHandoff.approved
      ? `Signed at ${state.humanHandoff.approvedAt}`
      : 'Requires PM name + exception scope.';

    // Compare step
    const run = state.latestRun;
    if (run) {
      $('compareMeta').textContent = `Mode: ${run.mode.toUpperCase()} · Retrieved ${run.retrievedIds.length} context records · Cited ${run.citations.length} IDs`;
      $('coveragePill').textContent = `${run.citationCoverage}% Fact Coverage`;
      $('blindOutput').innerHTML = renderMarkdownWithCitations(run.blindAnswer);
      $('groundedOutput').innerHTML = renderMarkdownWithCitations(run.groundedAnswer);
      $('missingStillBox').innerHTML = run.missingStill.length
        ? `<strong>Still Missing / Unresolved:</strong><ul>${run.missingStill.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>`
        : '<strong>All review flags and sign-off items resolved.</strong>';
    }

    // Pilot metrics
    const pm = state.pilotMetrics;
    if (pm) {
      $('mManual').value = pm.manualMinutes;
      $('mAiDraft').value = pm.aiDraftMinutes;
      $('mCorrection').value = pm.correctionMinutes;
      $('mRate').value = pm.loadedHourlyRate;
      $('mReports').value = pm.reportsPerYear;
      $('mCosts').value = (pm.modelCostYear || 0) + (pm.setupCost || 0) + (pm.platformCostYear || 0) + (pm.reviewCostYear || 0);
      $('roiSummary').innerHTML = `
        <div class="roi-stat"><div class="muted small">Hours Saved / Report</div><div class="roi-val">${pm.roi.hoursSavedPerReport} h</div></div>
        <div class="roi-stat"><div class="muted small">Net Annualized Value</div><div class="roi-val">$${pm.roi.netAnnualBenefit.toLocaleString()}</div></div>
        <div class="roi-stat"><div class="muted small">Gross Annual Savings</div><div><strong>$${pm.roi.grossAnnual.toLocaleString()}</strong></div></div>
        <div class="roi-stat"><div class="muted small">Annualized Costs</div><div><strong>$${pm.roi.annualCosts.toLocaleString()}</strong></div></div>
      `;
    }
  }

  async function api(path, body) {
    const res = await fetch(path, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  async function runCrewWithProgress(payload) {
    if (!isVercelMode) {
      const data = await api('/api/run', payload);
      state = data.state;
      renderState();
      setStep('crew');
      return;
    }

    crewRunning = true;
    updateStepBar();
    $('crewConsole').textContent = '';
    setStep('crew');
    document.querySelectorAll('.agent-card').forEach((card) => card.classList.remove('active', 'done'));
    try {
      const response = await fetch('/api/run-stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'text/event-stream' },
        credentials: 'same-origin',
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        let message = 'Could not launch the Context Crew.';
        try { message = (await response.json()).error || message; } catch (_) {}
        throw new Error(message);
      }
      if (!response.body) throw new Error('Live progress is not supported by this browser. Refresh and try again.');

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let finalState = null;
      const processEvents = () => {
        const blocks = buffer.split(/\r?\n\r?\n/);
        buffer = blocks.pop() || '';
        for (const block of blocks) {
          const line = block.split(/\r?\n/).find((part) => part.startsWith('data:'));
          if (!line) continue;
          const event = JSON.parse(line.slice(5).trim());
          if (event.type === 'start') {
            $('crewConsole').insertAdjacentHTML('beforeend', `<div class="log-line"><span class="log-ag">[CREW]</span> Starting sequential analysis for ${esc(event.project)}…</div>`);
          } else if (event.type === 'log') {
            const entry = event.entry;
            const current = String(entry.agent || '').toUpperCase();
            const cards = [...document.querySelectorAll('.agent-card')];
            const order = ['INTAKE', 'HARVESTER', 'LIBRARIAN', 'CURATOR', 'ANALYST'];
            const index = order.indexOf(current);
            cards.forEach((card, i) => {
              card.classList.toggle('done', index >= 0 && i < index);
              card.classList.toggle('active', index >= 0 && i === index);
            });
            $('crewConsole').insertAdjacentHTML('beforeend', `<div class="log-line"><span class="log-ag">[${esc(current)}]</span> ${esc(entry.message)}</div>`);
            $('crewConsole').scrollTop = $('crewConsole').scrollHeight;
          } else if (event.type === 'complete') {
            finalState = event.state;
          } else if (event.type === 'error') {
            throw new Error(event.error || 'The Context Crew could not complete the run.');
          }
        }
      };
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        processEvents();
      }
      buffer += decoder.decode();
      if (buffer.trim()) { buffer += '\n\n'; processEvents(); }
      if (!finalState) throw new Error('The crew connection ended before the report was saved. Please try again.');
      state = finalState;
      document.querySelectorAll('.agent-card').forEach((card) => { card.classList.remove('active'); card.classList.add('done'); });
      renderState();
      setStep('crew');
    } catch (err) {
      $('crewConsole').insertAdjacentHTML('beforeend', `<div class="log-line" role="alert"><span class="log-ag">[ERROR]</span> ${esc(err.message)}</div>`);
      $('crewConsole').scrollTop = $('crewConsole').scrollHeight;
      throw err;
    } finally {
      crewRunning = false;
      updateStepBar();
    }
  }

  function renderReportHistory(reports) {
    const owned = (reports || []).filter((report) => report.owner_id === currentUser?.id);
    $('reportHistoryList').innerHTML = reports?.length
      ? reports.map((report) => `
          <div class="project-item">
            <div class="project-item-top">
              <a class="report-link" href="/api/reports/${encodeURIComponent(report.id)}" target="_blank" rel="noopener"><strong>${esc(report.title)} · v${report.version}</strong></a>
              <span class="pill ${report.owner_id === currentUser?.id ? 'ok' : 'pending'}">${report.owner_id === currentUser?.id ? 'Created by you' : 'Shared with you'}</span>
            </div>
            <div class="project-meta"><span>Period: ${esc(report.reporting_period)}</span><span>${esc(new Date(report.created_at).toLocaleString())}</span></div>
            ${report.approved_at ? `<div class="muted small">Approved by ${esc(report.approved_by || 'project approver')}</div>` : '<div class="muted small">Not approved</div>'}
          </div>`).join('')
      : '<p class="muted small">No saved reports yet. Generate a report from Pilot &amp; Export.</p>';
    $('shareReportSelect').innerHTML = owned.length
      ? '<option value="">Select a report version</option>' + owned.map((report) => `<option value="${esc(report.id)}">${esc(report.title)} · ${esc(report.reporting_period)} · v${report.version}</option>`).join('')
      : '<option value="">Generate a report first</option>';
    $('shareReportForm').style.display = owned.length ? '' : 'none';
  }

  function renderTemplateReviewHistory() {
    const chat = $('templateReviewChat');
    const messages = state?.templateReviewHistory || [];
    if (!messages.length) {
      chat.innerHTML = '<p class="muted small">Run the crew first, then ask about the templates and fields found in its source context.</p>';
      return;
    }
    chat.innerHTML = messages.map((message) => `
      <div class="template-chat-message user"><strong>You</strong><div>${esc(message.question)}</div></div>
      <div class="template-chat-message assistant"><strong>Template review</strong><div>${renderMarkdownWithCitations(message.answer)}</div></div>
    `).join('');
    chat.scrollTop = chat.scrollHeight;
  }

  async function loadReportHistory() {
    if (!authEnabled || !currentUser) {
      $('shareReportForm').style.display = 'none';
      $('reportHistoryList').innerHTML = '<p class="muted small">Sign in to view and share saved report versions.</p>';
      return;
    }
    const data = await api('/api/reports');
    renderReportHistory(data.reports);
  }

  async function loadEnterpriseIntelligence() {
    if (!authEnabled || !currentUser) {
      $('enterpriseIntelOutput').innerHTML = '<div class="muted small">Sign in to load portfolio history.</div>';
      return;
    }
    try {
      const data = await api('/api/enterprise-intelligence');
      $('enterpriseIntelOutput').innerHTML = `
        <div class="intel-card"><div class="muted small">Projects with saved history</div><div class="kpi-val">${data.projectCount}</div></div>
        <div class="intel-card"><div class="muted small">Saved report versions</div><div class="kpi-val">${data.reportCount}</div></div>
        <div class="intel-card"><div class="muted small">Reporting periods</div><div class="kpi-val">${data.reportingPeriodCount}</div></div>
        <div class="intel-card"><div class="muted small">Open review flags</div><div class="kpi-val" style="color:var(--warn);">${data.openFlags}</div></div>
        <div class="intel-card"><div class="muted small">Awaiting sign-off</div><div class="kpi-val">${data.awaitingApproval}</div></div>
        <div class="intel-card"><div class="muted small">Average citation coverage</div><div class="kpi-val">${data.averageCitationCoverage == null ? '—' : `${data.averageCitationCoverage}%`}</div></div>
        ${data.projects.map((project) => `<div class="intel-card"><div class="flag-head"><strong>${esc(project.projectTitle || 'Project')}</strong><span class="pill ${String(project.rag || '').toLowerCase()}">${esc(project.rag || 'Status n/a')}</span></div><div class="muted small">${esc(project.reportingPeriod || 'No period')} · ${project.openFlags || 0} open flag(s)</div></div>`).join('')}
      `;
    } catch (err) {
      $('enterpriseIntelOutput').innerHTML = `<div class="intel-card" role="alert">Could not load portfolio history: ${esc(err.message)}</div>`;
    }
  }

  $('btnRefreshEnterpriseIntel').addEventListener('click', loadEnterpriseIntelligence);

  $('shareReportForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const reportId = $('shareReportSelect').value;
    if (!reportId) return;
    const button = $('btnShareReport');
    button.disabled = true;
    $('reportShareStatus').textContent = 'Sharing report…';
    try {
      const result = await api(`/api/reports/${encodeURIComponent(reportId)}/share`, { email: $('shareReportEmail').value.trim() });
      $('reportShareStatus').textContent = result.message || 'Report shared.';
    } catch (err) {
      $('reportShareStatus').textContent = err.message;
    } finally {
      button.disabled = false;
    }
  });

  $('flagsList').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-flag]');
    if (!btn) return;
    const data = await api('/api/flag', { id: btn.dataset.flag, status: btn.dataset.fstatus, state });
    state = data.state;
    renderState();
  });

  $('btnRunCrew').addEventListener('click', async () => {
    const button = $('btnRunCrew');
    const status = $('crewLaunchStatus');
    let offline = $('offlineToggle').checked;
    if (offline && hasGeminiKey()) {
      const useGemini = window.confirm('Offline mode is selected. Use the Gemini API for this run instead? Choose Cancel to continue offline.');
      if (useGemini) {
        $('offlineToggle').checked = false;
        offline = false;
      }
    }
    button.disabled = true;
    status.textContent = offline ? 'Launching the offline crew…' : 'Checking the online model before launch…';
    try {
      if (!offline && !geminiConnected && !await verifyGeminiConnection()) {
        status.textContent = 'Model connection failed. Check the message above and try again, or select Run Offline.';
        return;
      }
      status.textContent = 'Crew is running in sequence. Live agent output is shown on the next screen.';
      await runCrewWithProgress({
        teamId: selectedTeamId,
        uploadedFiles,
        apiKey: $('apiKeyInput').value.trim(),
        offline,
      });
      if (state.latestRun?.mode === 'gemini') {
        geminiConnected = true;
        refreshModelConnectionStatus();
      }
      status.textContent = 'Crew completed. Review the agent logs and analysis.';
    } catch (err) {
      status.textContent = `Crew launch failed: ${err.message}`;
      if (/gemini/i.test(err.message)) {
        geminiConnected = false;
        setModelConnectionStatus('error', err.message);
      }
    } finally {
      button.disabled = false;
    }
  });

  $('btnSignOff').addEventListener('click', async () => {
    try {
      const data = await api('/api/approve', {
        approverName: $('approverInput').value,
        decisionException: $('exceptionInput').value,
        apiKey: $('apiKeyInput').value.trim(),
        offline: $('offlineToggle').checked,
        state,
      });
      state = data.state;
      renderState();
      setStep('compare');
    } catch (err) {
      alert(err.message);
    }
  });

  $('btnAsk').addEventListener('click', async () => {
    const data = await api('/api/ask', {
      question: $('questionInput').value,
      apiKey: $('apiKeyInput').value.trim(),
      offline: $('offlineToggle').checked,
      state,
    });
    state = data.state;
    renderState();
  });

  $('btnSaveMetrics').addEventListener('click', async () => {
    const metrics = {
      manualMinutes: Number($('mManual').value),
      aiDraftMinutes: Number($('mAiDraft').value),
      correctionMinutes: Number($('mCorrection').value),
      loadedHourlyRate: Number($('mRate').value),
      reportsPerYear: Number($('mReports').value),
      modelCostYear: Number($('mCosts').value),
      setupCost: 0,
    };
    const data = await api('/api/metrics', { ...metrics, metrics, state });
    state = data.state;
    renderState();
  });

  async function openGeneratedReport({ printAfterOpen = false } = {}) {
    if (!state) return alert('Run the crew first.');
    const reportWindow = window.open('about:blank', '_blank');
    if (!reportWindow) return alert('Allow pop-ups for this site to open the report.');
    let printStarted = false;
    const startPrint = () => {
      if (!printAfterOpen || printStarted) return;
      printStarted = true;
      setTimeout(() => { if (!reportWindow.closed) reportWindow.print(); }, 250);
    };
    if (boot && !boot.vercelMode) {
      reportWindow.location = '/report';
      if (printAfterOpen) setTimeout(startPrint, 2500);
      return;
    }
    try {
      const report = await api('/api/report', { state });
      reportWindow.document.open();
      reportWindow.document.write(report.html);
      reportWindow.document.close();
      if (printAfterOpen) setTimeout(startPrint, 900);
      await loadReportHistory();
      await loadEnterpriseIntelligence();
    } catch (err) {
      reportWindow.close();
      alert(err.message);
    }
  }

  $('btnOpenReport').addEventListener('click', async () => {
    await openGeneratedReport();
  });

  $('btnSaveReportPdf').addEventListener('click', async () => {
    await openGeneratedReport({ printAfterOpen: true });
  });
  $('btnSaveStatusPdf').addEventListener('click', async () => {
    await openGeneratedReport({ printAfterOpen: true });
  });

  $('btnCloseCrew').addEventListener('click', async () => {
    await api('/api/close', {});
    document.body.innerHTML = '<div style="padding:40px;font-family:sans-serif;color:#f1f5f9;"><h2>ProgramSense AI Crew Closed</h2><p>Your artifacts remain saved in <code>./context/</code>.</p></div>';
  });

  // Folder upload
  $('btnPickFolder').addEventListener('click', () => $('folderInput').click());
  async function loadProjectFiles(files) {
    const map = {};
    let ignored = 0;
    for (const f of files) {
      if (/\.(json|csv|md|txt)$/i.test(f.name)) {
        map[f.webkitRelativePath || f.name] = await f.text();
      } else ignored += 1;
    }
    uploadedFiles = map;
    $('uploadStatus').textContent = map && Object.keys(map).length
      ? `Loaded ${Object.keys(map).length} project file(s)${ignored ? `; ignored ${ignored} unsupported file(s)` : ''}. These files will be used for this run.`
      : 'No supported .json, .csv, .md, or .txt files found. Select a project export folder and try again.';
  }
  $('folderInput').addEventListener('change', async (e) => {
    await loadProjectFiles(Array.from(e.target.files || []));
    e.target.value = '';
  });

  async function readDroppedEntry(entry) {
    if (entry.isFile) {
      return new Promise((resolve) => entry.file((file) => resolve([file]), () => resolve([])));
    }
    if (!entry.isDirectory) return [];
    const reader = entry.createReader();
    const children = [];
    while (true) {
      const batch = await new Promise((resolve) => reader.readEntries(resolve, () => resolve([])));
      if (!batch.length) break;
      children.push(...batch);
    }
    const nested = await Promise.all(children.map(readDroppedEntry));
    return nested.flat();
  }

  const dropZone = $('dropZone');
  ['dragenter', 'dragover'].forEach((eventName) => dropZone.addEventListener(eventName, (e) => {
    e.preventDefault();
    dropZone.classList.add('dragover');
  }));
  ['dragleave', 'drop'].forEach((eventName) => dropZone.addEventListener(eventName, (e) => {
    e.preventDefault();
    dropZone.classList.remove('dragover');
  }));
  dropZone.addEventListener('drop', async (e) => {
    const items = Array.from(e.dataTransfer?.items || []);
    const entries = items.map((item) => item.webkitGetAsEntry?.()).filter(Boolean);
    const files = entries.length
      ? (await Promise.all(entries.map(readDroppedEntry))).flat()
      : Array.from(e.dataTransfer?.files || []);
    await loadProjectFiles(files);
  });

  function renderVisualDashboard() {
    if (!boot || !boot.teams) return;
    const teams = boot.teams;
    const redCount = teams.filter((t) => String(t.rag).toLowerCase() === 'red').length;
    const amberCount = teams.filter((t) => String(t.rag).toLowerCase() === 'amber').length;
    const greenCount = teams.filter((t) => String(t.rag).toLowerCase() === 'green').length;
    const openFlags = state ? (state.reviewFlags || []).filter((f) => f.status === 'Open').length : 4;
    const roiVal = state?.pilotMetrics?.roi?.netAnnualBenefit ?? 4368;

    $('kpiGrid').innerHTML = `
      <div class="kpi-card clickable ${ragFilter === 'all' ? 'active-filter' : ''}" data-kpi="all" role="button" tabindex="0" title="Show all projects"><div class="muted small">Active Projects (Click to Show All)</div><div class="kpi-val">${teams.length}</div></div>
      <div class="kpi-card clickable ${ragFilter === 'red' ? 'active-filter' : ''}" data-kpi="red" role="button" tabindex="0" title="Filter to Red / At-Risk projects"><div class="muted small">At-Risk / Red (Click to Filter)</div><div class="kpi-val" style="color:var(--bad);">${redCount}</div></div>
      <div class="kpi-card clickable" data-kpi="flags" role="button" tabindex="0" title="Open Review & Approve"><div class="muted small">Open Review Flags</div><div class="kpi-val" style="color:var(--warn);">${openFlags}</div></div>
      <div class="kpi-card clickable" data-kpi="roi" role="button" tabindex="0" title="Open Pilot & ROI"><div class="muted small">Est. Annualized ROI</div><div class="kpi-val" style="color:var(--ok);">$${roiVal.toLocaleString()}</div></div>
    `;

    const total = Math.max(1, teams.length);
    const circ = 2 * Math.PI * 36;
    const redDash = (redCount / total) * circ;
    const amberDash = (amberCount / total) * circ;
    const greenDash = (greenCount / total) * circ;

    $('ragChartWrap').innerHTML = `
      <svg width="104" height="104" viewBox="0 0 100 100" style="cursor:pointer;" data-kpi="all">
        <circle cx="50" cy="50" r="36" fill="none" stroke="var(--border)" stroke-width="14"/>
        <circle cx="50" cy="50" r="36" fill="none" stroke="var(--bad)" stroke-width="14" stroke-dasharray="${redDash} ${circ}" transform="rotate(-90 50 50)"/>
        <circle cx="50" cy="50" r="36" fill="none" stroke="var(--warn)" stroke-width="14" stroke-dasharray="${amberDash} ${circ}" stroke-dashoffset="${-redDash}" transform="rotate(-90 50 50)"/>
        <circle cx="50" cy="50" r="36" fill="none" stroke="var(--ok)" stroke-width="14" stroke-dasharray="${greenDash} ${circ}" stroke-dashoffset="${-(redDash + amberDash)}" transform="rotate(-90 50 50)"/>
        <text x="50" y="54" text-anchor="middle" font-size="14" font-weight="800" fill="var(--text)">${teams.length}</text>
      </svg>
      <div class="small" style="min-width:150px;">
        <button type="button" class="rag-legend-btn" data-kpi="red"><strong style="color:var(--bad);">● Red:</strong> ${redCount} project(s)</button>
        <button type="button" class="rag-legend-btn" data-kpi="amber"><strong style="color:var(--warn);">● Amber:</strong> ${amberCount} project(s)</button>
        <button type="button" class="rag-legend-btn" data-kpi="green"><strong style="color:var(--ok);">● Green:</strong> ${greenCount} project(s)</button>
      </div>
    `;

    const bars = [
      { label: 'Workstreams Grounded', pct: state ? 100 : 85, color: 'var(--accent)', step: 'crew' },
      { label: 'Citation Coverage', pct: state?.latestRun?.citationCoverage ?? 83, color: 'var(--ok)', step: 'compare' },
      { label: 'Human Sign-Off', pct: state?.humanHandoff?.approved ? 100 : 25, color: 'var(--warn)', step: 'review' },
    ];
    $('readinessChartWrap').innerHTML = `
      <div style="width:100%;">
        ${bars
          .map(
            (b) => `<div class="dashboard-action" role="button" tabindex="0" aria-label="Open ${esc(b.label)} step" style="margin-bottom:10px;cursor:pointer;" data-dash-step="${b.step}">
              <div class="project-meta"><span>${esc(b.label)}</span><strong>${b.pct}%</strong></div>
              <div style="height:8px;background:var(--surface);border:1px solid var(--border);border-radius:999px;overflow:hidden;margin-top:4px;">
                <div style="width:${b.pct}%;height:100%;background:${b.color};border-radius:999px;"></div>
              </div>
            </div>`
          )
          .join('')}
      </div>
    `;

    if (state && state.intelligence && state.intelligence.insights) {
      $('intelOutput').innerHTML = state.intelligence.insights
        .map(
          (ins) => `<div class="intel-card">
            <div class="flag-head"><strong>${esc(ins.title)}</strong><span class="pill ${ins.tone}">${esc(ins.metric)}</span></div>
            <div class="small muted">${renderMarkdownWithCitations(ins.detail)}</div>
          </div>`
        )
        .join('');
    }
  }

  $('visualDashboard').addEventListener('click', (e) => {
    const kpiEl = e.target.closest('[data-kpi]');
    if (kpiEl) {
      const k = kpiEl.dataset.kpi;
      if (k === 'all' || k === 'red' || k === 'amber' || k === 'green') {
        ragFilter = ragFilter === k && k !== 'all' ? 'all' : k;
        renderVisualDashboard();
        renderHomeProjects();
      } else if (k === 'flags') {
        if (isStepUnlocked('review')) setStep('review');
        else alert('Run the Context Crew on a project first to inspect Review Flags.');
      } else if (k === 'roi') {
        if (isStepUnlocked('pilot')) setStep('pilot');
        else alert('Complete Step 3 (Human Sign-Off) first to unlock Pilot & Export.');
      }
      return;
    }
    const stepEl = e.target.closest('[data-dash-step]');
    if (stepEl) {
      const st = stepEl.dataset.dashStep;
      if (isStepUnlocked(st)) setStep(st);
    }
  });

  $('visualDashboard').addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-kpi], [data-dash-step]')) {
      e.preventDefault();
      e.target.click();
    }
  });

  $('btnGenIntel').addEventListener('click', async () => {
    const btn = $('btnGenIntel');
    const output = $('intelOutput');
    btn.disabled = true;
    btn.textContent = 'Analyzing historical data…';
    output.innerHTML = '<div class="muted small" role="status">Comparing prior reporting periods and identifying schedule, escalation, and data freshness trends…</div>';
    try {
      const data = await api('/api/intelligence', { teamId: selectedTeamId, state });
      state = data.state;
      updateStepBar();
      renderState();
      renderVisualDashboard();
    } catch (err) {
      output.innerHTML = `<div class="intel-card" role="alert">Could not generate historical intelligence: ${esc(err.message)}. Please try again.</div>`;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Generate Past-Data Intelligence →';
    }
  });

  $('templateReviewForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state) {
      $('templateReviewChat').innerHTML = '<div class="template-chat-message assistant" role="alert">Run Context Crew first so the assistant can review this project’s source records.</div>';
      return;
    }
    if ($('offlineToggle').checked && hasGeminiKey()) {
      const useGemini = window.confirm('Use Gemini to review the project templates? This checks the connection and uses a small amount of API quota.');
      if (!useGemini) return;
      $('offlineToggle').checked = false;
      refreshModelConnectionStatus();
    }
    if (!hasGeminiKey()) {
      $('templateReviewChat').innerHTML = '<div class="template-chat-message assistant" role="alert">Connect to an online Gemini model in Online Model or Offline Mode to use template review chat.</div>';
      return;
    }
    if (!geminiConnected && !await verifyGeminiConnection()) return;

    const button = $('btnTemplateReview');
    const question = $('templateReviewQuestion').value.trim();
    if (!question) return;
    const chat = $('templateReviewChat');
    if (chat.querySelector('.muted')) chat.innerHTML = '';
    chat.insertAdjacentHTML('beforeend', `<div class="template-chat-message user"><strong>You</strong><div>${esc(question)}</div></div>`);
    button.disabled = true;
    button.textContent = 'Reviewing…';
    try {
      const category = boot?.teams?.find((team) => team.id === (state.teamKey || selectedTeamId))?.programCategory || 'Unclassified';
      const data = await api('/api/template-review', {
        question,
        programCategory: category,
        apiKey: $('apiKeyInput').value.trim(),
        offline: false,
        state,
      });
      state = data.state;
      renderTemplateReviewHistory();
      $('templateReviewQuestion').value = '';
      chat.scrollTop = chat.scrollHeight;
      renderState();
    } catch (err) {
      chat.insertAdjacentHTML('beforeend', `<div class="template-chat-message assistant" role="alert">${esc(err.message)}</div>`);
    } finally {
      button.disabled = false;
      button.textContent = 'Review templates';
    }
  });

  function populateDateFilterOptions(teams) {
    const sel = $('homeDateFilter');
    const uniqueDates = [...new Set(teams.map((t) => t.lastUpdated).filter(Boolean))].sort().reverse();
    const baseOpts = [
      '<option value="all">All Recent Dates</option>',
      '<option value="7d">Last 7 Days</option>',
      '<option value="14d">Last 14 Days</option>',
      '<option value="30d">Last 30 Days</option>',
    ];
    const dateOpts = uniqueDates.map((d) => `<option value="date:${d}">Date: ${esc(d)}</option>`);
    sel.innerHTML = baseOpts.concat(dateOpts).join('');
  }

  function populateProgramCategoryOptions(teams) {
    const sel = $('homeCategoryFilter');
    const selected = sel.value || 'all';
    const categories = [...new Set(teams.map((team) => team.programCategory).filter(Boolean))].sort();
    sel.innerHTML = '<option value="all">All Program Categories</option>' + categories
      .map((category) => `<option value="${esc(category)}">${esc(category)}</option>`).join('');
    if (categories.includes(selected)) sel.value = selected;
  }

  function renderHomeProjects() {
    if (!boot || !boot.teams) return;
    const nameQ = ($('homeNameFilter').value || '').trim().toLowerCase();
    const categoryVal = $('homeCategoryFilter').value || 'all';
    const dateVal = $('homeDateFilter').value || 'all';
    const refDate = new Date();

    const sorted = [...boot.teams].sort((a, b) => String(b.lastUpdated || '').localeCompare(String(a.lastUpdated || '')));
    const filtered = sorted.filter((t) => {
      if (ragFilter !== 'all' && String(t.rag || '').toLowerCase() !== ragFilter) return false;
      if (nameQ && !t.name.toLowerCase().includes(nameQ)) return false;
      if (categoryVal !== 'all' && t.programCategory !== categoryVal) return false;
      if (dateVal === 'all') return true;
      if (dateVal.startsWith('date:')) return t.lastUpdated === dateVal.slice(5);
      const days = parseInt(dateVal, 10);
      if (!Number.isNaN(days) && t.lastUpdated) {
        const diff = (refDate - new Date(t.lastUpdated)) / (1000 * 60 * 60 * 24);
        return diff <= days;
      }
      return true;
    });

    $('projectCountBadge').textContent = `${filtered.length} of ${boot.teams.length}`;
    $('homeProjectList').innerHTML = filtered.length
      ? filtered
          .map((t) => {
            const ragClass = String(t.rag || 'amber').toLowerCase();
            return `<div class="project-item ${t.id === selectedTeamId ? 'selected' : ''}" data-home-team="${t.id}">
              <div class="project-item-top">
                <strong>${esc(t.name)}</strong>
                <span class="pill ${ragClass}">${esc(t.rag || 'Amber')}</span>
              </div>
              <div class="project-meta">
                <span class="category-tag">${esc(t.programCategory || 'Unclassified')}</span>
                <span>Updated: <strong>${esc(t.lastUpdated || 'Recent')}</strong></span>
                <span>Period: ${esc(t.reportingPeriod || '2026-W49')}</span>
              </div>
            </div>`;
          })
          .join('')
      : '<p class="muted small">No projects match your current filters.</p>';

    const active = filtered.find((t) => t.id === selectedTeamId) || filtered[0];
    if (active) {
      selectedTeamId = active.id;
      const ragClass = String(active.rag || 'amber').toLowerCase();
      $('homeProjectDetail').innerHTML = `
        <div class="card-head">
          <h2>${esc(active.name)}</h2>
          <span class="pill ${ragClass}">Overall ${esc(active.rag || 'Amber')}</span>
        </div>
        <p><span class="category-tag">${esc(active.programCategory || 'Unclassified program')}</span></p>
        <p class="muted">${esc(active.description)}</p>
        <div class="detail-stats">
          <div class="detail-stat"><div class="muted small">Recent Update</div><strong>${esc(active.lastUpdated || '2026-12-05')}</strong></div>
          <div class="detail-stat"><div class="muted small">Reporting Period</div><strong>${esc(active.reportingPeriod || '2026-W49')}</strong></div>
          <div class="detail-stat"><div class="muted small">Program Owner</div><strong>${esc(active.owner || 'PMO Lead')}</strong></div>
        </div>
        <div class="row-gap">
          <button id="btnHomeLaunchOffline" class="btn primary" type="button">Run Context Crew (Offline) →</button>
          <button id="btnHomeConfigure" class="btn" type="button">Configure API Key / Upload →</button>
        </div>
      `;
      $('btnHomeLaunchOffline').addEventListener('click', async () => {
        const data = await api('/api/run', { teamId: active.id, offline: true });
        state = data.state;
        renderState();
        setStep('crew');
      });
      $('btnHomeConfigure').addEventListener('click', () => {
        setStep('start');
      });
    } else {
      $('homeProjectDetail').innerHTML = '<p class="muted">No project matches these filters. Change the program category, name, or date filters.</p>';
    }
  }

  $('homeNameFilter').addEventListener('input', renderHomeProjects);
  $('homeCategoryFilter').addEventListener('change', renderHomeProjects);
  $('homeDateFilter').addEventListener('change', renderHomeProjects);
  $('homeProjectList').addEventListener('click', (e) => {
    const item = e.target.closest('[data-home-team]');
    if (!item) return;
    selectedTeamId = item.dataset.homeTeam;
    document.querySelectorAll('.team-card').forEach((c) => c.classList.toggle('selected', c.dataset.team === selectedTeamId));
    renderHomeProjects();
  });

  // Boot
  try {
    const saved = localStorage.getItem('ps_current_user');
    if (saved) currentUser = JSON.parse(saved);
  } catch (_) {}
  renderAuthView();
  updateStepBar();

  async function loadAuthenticatedUser() {
    const auth = await api('/api/auth');
    authEnabled = auth.enabled;
    if (authEnabled) {
      $('loginPassword').required = true;
      $('btnAuthMode').style.display = '';
      currentUser = auth.user ? {
        userId: auth.user.email || auth.user.id,
        name: auth.user.name || auth.user.email || 'ProgramSense user',
        role: auth.user.role || 'Program Manager',
        dept: auth.user.dept || '',
        id: auth.user.id,
      } : null;
    } else {
      $('loginPassword').required = false;
      $('btnAuthMode').style.display = 'none';
    }
    authPresentationReady = true;
    applyAuthPresentation();
    renderAuthView();
    updateStepBar();
  }

  async function loadWorkspaceState() {
    const res = await api('/api/state');
    boot = res;
    if (res.vercelMode) {
      $('artifactStorageNote').textContent = authEnabled
        ? 'Project history and saved report versions are stored with your account. Use Save report as PDF to download a copy.'
        : 'Vercel’s temporary server files are not durable. Use Save report as PDF to download a copy.';
    } else {
      $('artifactStorageNote').innerHTML = 'Local outputs are saved in <code>./context/</code>, including facts.json, definitions.json, graph.json, context.md, runs.json, and report.html.';
    }
    modelKeyConfigured = modelKeyConfigured || Boolean(res.hasKey);
    populateDateFilterOptions(res.teams);
    populateProgramCategoryOptions(res.teams);
    renderHomeProjects();
    renderVisualDashboard();
    $('teamCards').innerHTML = res.teams
      .map(
        (t) => `<div class="team-card ${t.id === selectedTeamId ? 'selected' : ''}" data-team="${t.id}">
          <strong>${esc(t.name)}</strong>
          <div style="margin-top:5px;"><span class="category-tag">${esc(t.programCategory || 'Unclassified program')}</span></div>
          <div class="muted small">${esc(t.description)}</div>
        </div>`
      )
      .join('');
    $('teamCards').addEventListener('click', (e) => {
      const card = e.target.closest('[data-team]');
      if (!card) return;
      selectedTeamId = card.dataset.team;
      uploadedFiles = null;
      $('uploadStatus').textContent = '';
      document.querySelectorAll('.team-card').forEach((c) => c.classList.toggle('selected', c.dataset.team === selectedTeamId));
      renderHomeProjects();
    });
    const userSavedState = currentUser && !authEnabled ? loadUserState(currentUser.userId) : null;
    if (res.state) {
      state = res.state;
      selectedTeamId = state.teamKey || selectedTeamId;
      renderState();
    } else if (userSavedState) {
      state = userSavedState;
      renderState();
    }
    await Promise.all([loadReportHistory(), loadEnterpriseIntelligence()]);
  }

  Promise.resolve().then(async () => {
    const config = await api('/api/config');
    authEnabled = config.authEnabled;
    isVercelMode = Boolean(config.vercelMode);
    modelKeyConfigured = Boolean(config.modelKeyConfigured);
    configuredModel = config.model || configuredModel;
    refreshModelConnectionStatus();
    if (passwordRecoverySession?.oobCode) {
      try {
        const verified = await api('/api/auth', { action: 'verifyRecovery', oobCode: passwordRecoverySession.oobCode });
        passwordRecoverySession.email = verified.email || '';
        $('loginUserId').value = passwordRecoverySession.email;
      } catch (err) {
        passwordRecoverySession = null;
        $('authNotice').textContent = `${err.message} Request a new reset link.`;
      }
    }
    await loadAuthenticatedUser();
    if (!authEnabled || currentUser) await loadWorkspaceState();
  }).catch((err) => {
    $('authNotice').textContent = `Could not connect to the app: ${err.message}`;
  });
})();
