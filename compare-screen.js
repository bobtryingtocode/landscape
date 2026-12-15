// Compare, pipeline, and portfolio. Stages and holdings are whatever the user sets.
// Nothing here assigns a stage from a person, and nothing here invents a total.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LandscapeCompare = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const STAGES = [
    { id: 'identified', label: 'Identified' },
    { id: 'contacted', label: 'Contacted' },
    { id: 'responded', label: 'Responded' },
    { id: 'meeting', label: 'Meeting' },
    { id: 'offer', label: 'Offer' },
    { id: 'closed', label: 'Closed' },
  ];
  function esc(s) {
    return (s == null ? '' : String(s)).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }
  function money(n) {
    if (n == null || !Number.isFinite(Number(n))) return null;
    return '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function stageLabel(id) {
    const hit = STAGES.find(s => s.id === id);
    return hit ? hit.label : '';
  }
  function normalizeStage(id) {
    return stageLabel(id) ? id : '';
  }
  function copyHeld(list, sharedDefault) {
    if (!Array.isArray(list) || list === sharedDefault) return [];
    return list.slice();
  }
  function stageFor(parcel, stages) {
    if (!parcel || !stages) return '';
    return normalizeStage(stages[parcel.id]);
  }
  function stageOptions(current) {
    const id = normalizeStage(current);
    const blank = '<option value="">Not in the pipeline</option>';
    return blank + STAGES.map(s => '<option value="' + s.id + '"' + (s.id === id ? ' selected' : '') + '>' + esc(s.label) + '</option>').join('');
  }
  function sumKnown(amounts, emptyNote) {
    const rows = amounts || [];
    if (!rows.length) return { total: null, missing: 0, count: 0, note: emptyNote || 'Nothing is in the portfolio.' };
    const missing = rows.filter(n => n == null || !Number.isFinite(Number(n))).length;
    if (missing) {
      return {
        total: null,
        missing,
        count: rows.length,
        note: 'The total stays blank because ' + missing + (missing === 1 ? ' parcel has' : ' parcels have') + ' no figure. Landscape did not fill one in.',
      };
    }
    const total = Math.round(rows.reduce((sum, n) => sum + Number(n), 0) * 100) / 100;
    return { total, missing: 0, count: rows.length, note: 'This total adds only the figures already stored. It is not a new estimate.' };
  }
  function assessedAmounts(parcels) {
    return (parcels || []).map(p => (p && Number(p.assessed_total) > 0 ? Number(p.assessed_total) : null));
  }
  function valueAmounts(ranges) {
    return (ranges || []).map(r => (r && r.count && r.likely != null && Number.isFinite(Number(r.likely)) ? Number(r.likely) : null));
  }
  function tabs(board) {
    const item = (id, label) => '<button type="button" class="btn ghost sm' + (board === id ? ' on' : '') + '" data-board="' + id + '">' + label + '</button>';
    return '<div class="noprint" style="display:flex;gap:.4rem;flex-wrap:wrap;margin-bottom:.8rem">' + item('compare', 'Compare') + item('pipeline', 'Pipeline') + item('portfolio', 'Portfolio') + '</div>';
  }
  function compareTable(rows) {
    if (!rows || !rows.length) return '<div class="empty">Your shortlist is empty. Save parcels from the Parcels tab.</div>';
    const body = rows.map(row => '<tr><td><b>' + esc(row.address) + '</b><br><span class="small muted">' + esc(row.town || '') + '</span></td>'
      + '<td>' + esc(row.priceText) + '</td><td>' + esc(row.valueText) + '</td>'
      + '<td><select data-stage="' + esc(row.id) + '" aria-label="Pipeline stage for ' + esc(row.address) + '">' + stageOptions(row.stage) + '</select></td>'
      + '<td><button type="button" class="btn ghost sm" data-held="' + esc(row.id) + '">' + (row.held ? 'In portfolio' : 'Add to portfolio') + '</button></td></tr>').join('');
    return '<div class="card tblwrap"><table><tr><th>Property</th><th>Price</th><th>Value you typed</th><th>Stage</th><th>Portfolio</th></tr>' + body + '</table></div>'
      + '<p class="small muted">A stage and a portfolio mark are ones you set. Landscape does not assign them. A value appears only after you type sales.</p>'
      + '<div class="noprint" style="margin-top:.8rem;display:flex;gap:.5rem;flex-wrap:wrap"><button class="btn sm" id="exportShort" type="button">Export shortlist CSV</button><button class="btn ghost sm" id="cPrint" type="button">Print / PDF</button></div>';
  }
  function pipelineBoard(rows) {
    if (!rows || !rows.length) return '<div class="empty">No parcels are in the pipeline. Choose a stage on a parcel. Landscape does not assign one.</div>';
    return STAGES.map(stage => {
      const mine = rows.filter(row => row.stage === stage.id);
      const items = mine.length
        ? mine.map(row => '<div class="card" style="margin-top:.5rem"><b>' + esc(row.address) + '</b><div class="small muted">' + esc(row.town || '') + '</div></div>').join('')
        : '<p class="small muted">None.</p>';
      return '<div style="margin-top:1rem"><h3>' + esc(stage.label) + '</h3>' + items + '</div>';
    }).join('');
  }
  function portfolioBoard(model) {
    const m = model || { rows: [], assessed: sumKnown([]), value: sumKnown([]) };
    if (!m.rows || !m.rows.length) return '<div class="empty">Nothing is in the portfolio. Mark a parcel yourself. Landscape does not decide what you hold.</div>';
    const body = m.rows.map(row => '<tr><td><b>' + esc(row.address) + '</b><br><span class="small muted">' + esc(row.town || '') + '</span></td>'
      + '<td>' + esc(row.assessedText) + '</td><td>' + esc(row.valueText) + '</td>'
      + '<td><button type="button" class="btn ghost sm" data-held="' + esc(row.id) + '">Remove</button></td></tr>').join('');
    const assessed = m.assessed.total == null ? '—' : money(m.assessed.total);
    const value = m.value.total == null ? '—' : money(m.value.total);
    return '<div class="card tblwrap"><table><tr><th>Property</th><th>Assessed total</th><th>Value you typed</th><th></th></tr>' + body + '</table></div>'
      + '<div class="card" style="margin-top:1rem"><h3>Totals</h3>'
      + '<div class="kv"><div><span>Assessed totals</span><b class="num">' + esc(assessed) + '</b></div><div><span>Values you typed</span><b class="num">' + esc(value) + '</b></div></div>'
      + '<p class="small">' + esc(m.assessed.note) + '</p><p class="small">' + esc(m.value.note) + '</p>'
      + '<p class="small muted">An assessed total is the record stored on the parcel. It is not a sale.</p></div>';
  }
  function page(board, model) {
    const which = board === 'pipeline' || board === 'portfolio' ? board : 'compare';
    const m = model || {};
    const body = which === 'pipeline' ? pipelineBoard(m.pipeline) : which === 'portfolio' ? portfolioBoard(m.portfolio) : compareTable(m.compareRows);
    return tabs(which) + body;
  }
  return {
    STAGES, esc, money, stageLabel, normalizeStage, stageFor, copyHeld, stageOptions,
    sumKnown, assessedAmounts, valueAmounts, page,
  };
});
