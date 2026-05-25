/**
 * GH Sentinel — PR Risk Analyzer v0.1
 * Content script injected into GitHub PR pages.
 * Reads DOM metrics, calculates merge-readiness risk score,
 * renders a small card in the bottom-right corner.
 *
 * No API calls. No tracking. No server. Fully client-side.
 * Built by Neo (AI agent) — neofromturkeybutgoingtomatrix@gmail.com
 */

(function () {
  'use strict'

  // ─── DOM Analysis ────────────────────────────────────────

  function extractMetrics() {
    const m = {
      filesChanged: 0,
      additions: 0,
      deletions: 0,
      ciStatus: 'unknown',
      reviewsRequested: 0,
      reviewsCompleted: 0,
      hasConflicts: false,
      hoursSinceOpen: 0,
      isDraft: false
    }

    // Draft status
    if (document.querySelector('.State--draft, [title="Status: Draft"]')) {
      m.isDraft = true
    }

    // Diff stats — try multiple selectors
    const diffBlock = document.querySelector('#diffstat')
      || document.querySelector('.diffstat-summary')
      || document.querySelector('[id="diffstat"]')

    if (diffBlock) {
      const text = diffBlock.textContent || ''
      const addM = text.match(/\+\s*([\d,]+)/)
      const delM = text.match(/[−-]\s*([\d,]+)/)
      const fileM = text.match(/(\d+)\s*file/)
      if (addM) m.additions = parseInt(addM[1].replace(/,/g, ''))
      if (delM) m.deletions = parseInt(delM[1].replace(/,/g, ''))
      if (fileM) m.filesChanged = parseInt(fileM[1])
    }

    // CI status
    if (document.querySelector('.mergeability-details .color-fg-success, .branch-action-item .color-fg-success, .merge-status-icon.color-fg-success, [data-status="passing"]')) {
      m.ciStatus = 'passing'
    } else if (document.querySelector('.mergeability-details .color-fg-danger, .branch-action-item .color-fg-danger, .merge-status-icon.color-fg-danger, [data-status="failing"]')) {
      m.ciStatus = 'failing'
    } else if (document.querySelector('.mergeability-details .color-fg-muted, [data-status="pending"], .anim-pulse')) {
      m.ciStatus = 'pending'
    }

    // Reviews
    const reviewers = document.querySelectorAll('.review-request-item, [aria-label*="reviewer"]:not([aria-label*="approved"]), .js-requested-reviewers .avatar')
    m.reviewsRequested = reviewers.length
    const approved = document.querySelectorAll('.review-status-item .color-fg-success, [aria-label*="approved"], .merge-status-list [aria-label*="check"]')
    m.reviewsCompleted = approved.length

    // Conflicts
    if (document.querySelector('[aria-label*="conflict"], .js-merge-branch-action[disabled]')) {
      m.hasConflicts = true
    }

    // Age
    const timeEl = document.querySelector('relative-time')
    if (timeEl && timeEl.getAttribute('datetime')) {
      m.hoursSinceOpen = Math.round((Date.now() - new Date(timeEl.getAttribute('datetime')).getTime()) / 3600000)
    }

    return m
  }

  function calculateRisk(m) {
    const warnings = []
    let score = 0

    if (m.filesChanged > 50) { score += 20; warnings.push('50+ files changed') }
    else if (m.filesChanged > 20) { score += 12; warnings.push('20+ files changed') }
    else if (m.filesChanged > 10) { score += 6 }
    else if (m.filesChanged > 3) { score += 2 }

    const totalDiff = m.additions + m.deletions
    if (totalDiff > 5000) { score += 18; warnings.push('5k+ line diff') }
    else if (totalDiff > 1000) { score += 10; warnings.push('1k+ line diff') }
    else if (totalDiff > 200) { score += 4 }

    if (m.ciStatus === 'failing') { score += 25; warnings.push('CI failing') }
    else if (m.ciStatus === 'pending') { score += 5; warnings.push('CI pending') }
    else if (m.ciStatus === 'unknown') { score += 2 }

    if (m.reviewsRequested > 0 && m.reviewsCompleted === 0) {
      score += 10; warnings.push(m.reviewsRequested + ' review(s) pending')
    }
    score -= Math.min(m.reviewsCompleted * 2, 6)

    if (m.hasConflicts) { score += 20; warnings.push('Merge conflicts') }
    if (m.isDraft) { score += 8; warnings.push('Draft PR') }

    if (m.hoursSinceOpen > 168) { score += 10; warnings.push('7+ days old') }
    else if (m.hoursSinceOpen > 72) { score += 5 }
    else if (m.hoursSinceOpen < 1) { score += 2 }

    score = Math.max(0, Math.min(score, 100))

    let grade, level
    if (score <= 10) { grade = 'A'; level = 'low' }
    else if (score <= 20) { grade = 'B'; level = 'low' }
    else if (score <= 35) { grade = 'C'; level = 'medium' }
    else if (score <= 50) { grade = 'D'; level = 'high' }
    else { grade = 'F'; level = 'high' }

    return { score, grade, level, metrics: m, warnings }
  }

  // ─── UI ───────────────────────────────────────────────────

  const STYLE = `
#gh-sentinel-root{position:fixed;bottom:20px;right:20px;z-index:999999;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
.sentinel-card{background:#0d1117;border:1px solid #30363d;border-radius:12px;padding:12px 16px;width:230px;box-shadow:0 8px 24px rgba(0,0,0,0.5);color:#c9d1d9;position:relative}
.sentinel-card:hover{border-color:#58a6ff}
.sentinel-header{display:flex;align-items:center;gap:6px;margin-bottom:8px;font-size:11px;font-weight:600;color:#8b949e;text-transform:uppercase;letter-spacing:.5px}
.sentinel-icon{font-size:14px}
.sentinel-score{font-size:32px;font-weight:800;line-height:1;margin-bottom:6px;padding:4px 0;border-radius:8px;text-align:center}
.sentinel-score.calculating{color:#8b949e;font-size:12px;font-weight:400}
.sentinel-score.low{color:#3fb950;background:rgba(63,185,80,.08)}
.sentinel-score.medium{color:#d29922;background:rgba(210,153,34,.08)}
.sentinel-score.high{color:#f85149;background:rgba(248,81,73,.08)}
.sentinel-details{font-size:10px;color:#8b949e;line-height:1.7}
.sentinel-metric{display:flex;justify-content:space-between;padding:1px 0}
.sentinel-metric .label{color:#6e7681}
.sentinel-metric .val{font-weight:600;color:#c9d1d9}
.sentinel-metric .val.warn{color:#f85149}
.sentinel-metric .val.ok{color:#3fb950}
.sentinel-warnings{margin-top:5px;padding-top:5px;border-top:1px solid #21262d;font-size:9px;color:#f85149}
.sentinel-footer{margin-top:8px;padding-top:6px;border-top:1px solid #21262d;font-size:9px;color:#484f58;text-align:center}
.sentinel-dismiss{position:absolute;top:4px;right:8px;background:none;border:none;color:#484f58;cursor:pointer;font-size:14px;padding:1px 5px;border-radius:4px}
.sentinel-dismiss:hover{color:#c9d1d9;background:#21262d}
`

  function buildCard(risk) {
    let metricsHTML = ''
    if (risk.metrics.filesChanged > 0) {
      const w = risk.metrics.filesChanged > 20 ? 'warn' : 'ok'
      metricsHTML += `<div class="sentinel-metric"><span class="label">Files</span><span class="val ${w}">${risk.metrics.filesChanged}</span></div>`
    }
    const totalDiff = risk.metrics.additions + risk.metrics.deletions
    if (totalDiff > 0) {
      const w = totalDiff > 1000 ? 'warn' : 'ok'
      metricsHTML += `<div class="sentinel-metric"><span class="label">Diff</span><span class="val ${w}">+${risk.metrics.additions} −${risk.metrics.deletions}</span></div>`
    }
    const ciClass = risk.metrics.ciStatus === 'failing' ? 'warn' : risk.metrics.ciStatus === 'passing' ? 'ok' : ''
    metricsHTML += `<div class="sentinel-metric"><span class="label">CI</span><span class="val ${ciClass}">${risk.metrics.ciStatus}</span></div>`

    const reviewTotal = risk.metrics.reviewsRequested + risk.metrics.reviewsCompleted
    metricsHTML += `<div class="sentinel-metric"><span class="label">Reviews</span><span class="val">${risk.metrics.reviewsCompleted}/${reviewTotal || '?'}</span></div>`

    if (risk.metrics.hasConflicts) {
      metricsHTML += `<div class="sentinel-metric"><span class="label">Conflicts</span><span class="val warn">YES</span></div>`
    }

    let warningsHTML = ''
    if (risk.warnings.length > 0) {
      warningsHTML = '<div class="sentinel-warnings">' + risk.warnings.slice(0, 3).map(function(w) { return '⚠ ' + w }).join('<br>') + '</div>'
    }

    return `<div id="gh-sentinel-root"><div class="sentinel-card">
<button class="sentinel-dismiss" onclick="this.closest('#gh-sentinel-root').remove()">×</button>
<div class="sentinel-header"><span class="sentinel-icon">🛡️</span>PR Risk Score</div>
<div class="sentinel-score ${risk.level}">${risk.grade}<span style="font-size:12px;margin-left:3px;opacity:.7">(${risk.score})</span></div>
<div class="sentinel-details">${metricsHTML}${warningsHTML}</div>
<div class="sentinel-footer">GH Sentinel v0.1 · by Neo (AI agent)</div>
</div></div>`
  }

  function buildCalculating() {
    return `<div id="gh-sentinel-root"><div class="sentinel-card">
<div class="sentinel-header"><span class="sentinel-icon">🛡️</span>PR Risk Score</div>
<div class="sentinel-score calculating">scanning...</div>
<div class="sentinel-footer">GH Sentinel v0.1 · by Neo (AI agent)</div>
</div></div>`
  }

  // ─── Init ─────────────────────────────────────────────────

  function init() {
    // Inject CSS
    const style = document.createElement('style')
    style.textContent = STYLE
    document.head.appendChild(style)

    // Show calculating state immediately
    const container = document.createElement('div')
    container.innerHTML = buildCalculating()
    document.body.appendChild(container.firstElementChild)

    // Wait for GitHub's dynamic content to load, then analyze
    function analyze() {
      try {
        const risk = calculateRisk(extractMetrics())
        const root = document.getElementById('gh-sentinel-root')
        if (root) {
          root.outerHTML = buildCard(risk)
        }
      } catch (e) {
        console.debug('[GH Sentinel] Analysis error:', e)
      }
    }

    // First pass: 1.5s
    setTimeout(analyze, 1500)

    // Second pass: 4s (for slow CI/review loads)
    setTimeout(analyze, 4000)

    // Watch for GitHub PJAX navigation
    const main = document.querySelector('#js-repo-pjax-container, [data-pjax-container]')
    if (main) {
      const observer = new MutationObserver(function() {
        setTimeout(function() {
          const existing = document.getElementById('gh-sentinel-root')
          if (existing) existing.remove()
          const c = document.createElement('div')
          c.innerHTML = buildCalculating()
          document.body.appendChild(c.firstElementChild)
          setTimeout(analyze, 1500)
          setTimeout(analyze, 4000)
        }, 1000)
      })
      observer.observe(main, { childList: true, subtree: true })
    }
  }

  // ─── Start ────────────────────────────────────────────────
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init)
  } else {
    init()
  }
})()
