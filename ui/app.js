(function () {
  let boot = null;
  let state = null;
  let selectedTeamId = 'meridian';
  let uploadedFiles = null;

  const $ = (id) => document.getElementById(id);

  function setStep(step) {
    document.querySelectorAll('.step').forEach((b) => b.classList.toggle('active', b.dataset.step === step));
    document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${step}`));
  }

  document.querySelectorAll('.step').forEach((b) => {
    b.addEventListener('click', () => setStep(b.dataset.step));
  });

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
        return `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${hot ? '#38bdf8' : '#334155'}" stroke-width="${hot ? 2 : 1}" opacity="${hot ? 0.9 : 0.45}" />`;
      })
      .join('');

    const nodeEls = nodes
      .map((n) => {
        const p = pos[n.id];
        const cited = citedSet.has(n.id);
        const fill = cited ? '#38bdf8' : n.id.startsWith('D') ? '#a78bfa' : n.id.startsWith('W') ? '#fbbf24' : '#34d399';
        return `<g class="g-node" data-cite="${n.id}" style="cursor:pointer;">
          <circle cx="${p.x}" cy="${p.y}" r="${cited ? 18 : 14}" fill="${fill}" opacity="${cited ? 1 : 0.72}" stroke="${cited ? '#ffffff' : 'none'}" stroke-width="2" />
          <text x="${p.x}" y="${p.y + 4}" text-anchor="middle" font-size="10" font-weight="700" fill="#0b1120">${n.id}</text>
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
    }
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
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  $('flagsList').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-flag]');
    if (!btn) return;
    const data = await api('/api/flag', { id: btn.dataset.flag, status: btn.dataset.fstatus, state });
    state = data.state;
    renderState();
  });

  $('btnRunCrew').addEventListener('click', async () => {
    const offline = $('offlineToggle').checked || !$('apiKeyInput').value.trim();
    const data = await api('/api/run', {
      teamId: selectedTeamId,
      uploadedFiles,
      apiKey: $('apiKeyInput').value.trim(),
      offline,
    });
    state = data.state;
    renderState();
    setStep('crew');
  });

  $('btnSignOff').addEventListener('click', async () => {
    try {
      const data = await api('/api/approve', {
        approverName: $('approverInput').value,
        decisionException: $('exceptionInput').value,
        apiKey: $('apiKeyInput').value.trim(),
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

  $('btnOpenReport').addEventListener('click', async () => {
    if (!state) return alert('Run the crew first.');
    if (boot && !boot.vercelMode) {
      window.open('/report', '_blank');
      return;
    }
    const res = await fetch('/api/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state }),
    });
    const html = await res.text();
    const blob = new Blob([html], { type: 'text/html' });
    window.open(URL.createObjectURL(blob), '_blank');
  });

  $('btnCloseCrew').addEventListener('click', async () => {
    await api('/api/close', {});
    document.body.innerHTML = '<div style="padding:40px;font-family:sans-serif;color:#f1f5f9;"><h2>ProgramSense AI Crew Closed</h2><p>Your artifacts remain saved in <code>./context/</code>.</p></div>';
  });

  // Folder upload
  $('btnPickFolder').addEventListener('click', () => $('folderInput').click());
  $('folderInput').addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    const map = {};
    for (const f of files) {
      if (/\.(json|csv|md|txt)$/i.test(f.name)) {
        map[f.name] = await f.text();
      }
    }
    uploadedFiles = map;
    $('uploadStatus').textContent = `Loaded ${Object.keys(map).length} files from folder.`;
  });

  // Boot
  api('/api/state').then((res) => {
    boot = res;
    if (res.hasKey) $('offlineToggle').checked = false;
    $('teamCards').innerHTML = res.teams
      .map(
        (t) => `<div class="team-card ${t.id === selectedTeamId ? 'selected' : ''}" data-team="${t.id}">
          <strong>${esc(t.name)}</strong>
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
    });
    if (res.state) {
      state = res.state;
      renderState();
    }
  });
})();
