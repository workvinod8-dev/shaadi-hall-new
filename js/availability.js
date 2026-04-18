/* ============================================================
   SHAADI VENUE - Hall Availability / Booking Calendar
   Firestore collection: /halls/{hallId}/bookedDates/{YYYY-MM}
   Each doc: { dates: ["2025-04-10", "2025-04-15", ...] }
   ============================================================ */

const AvailabilityCalendar = (() => {

  /* ── Fetch booked dates for a hall (current + next month) ── */
  async function fetchBookedDates(hallId) {
    const booked = new Set();
    const today  = new Date();
    const months = [
      `${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}`,
      `${today.getFullYear()}-${String(today.getMonth()+2).padStart(2,'0')}`,
      `${today.getFullYear()}-${String(today.getMonth()+3).padStart(2,'0')}`,
    ];
    // handle year rollover
    for (let i = 0; i < months.length; i++) {
      const [y, m] = months[i].split('-').map(Number);
      let corrY = y, corrM = m;
      if (corrM > 12) { corrY++; corrM = corrM - 12; }
      months[i] = `${corrY}-${String(corrM).padStart(2,'0')}`;
    }

    for (const ym of months) {
      try {
        const snap = await db.collection('halls').doc(hallId)
          .collection('bookedDates').doc(ym).get();
        if (snap.exists) {
          (snap.data().dates || []).forEach(d => booked.add(d));
        }
        // Also check confirmed bookings
        const bSnap = await db.collection('bookings')
          .where('hallId','==', hallId)
          .where('status','in',['confirmed','pending'])
          .get();
        bSnap.forEach(doc => booked.add(doc.data().eventDate));
      } catch(e) { /* skip */ }
    }
    return booked;
  }

  /* ── Toggle a date booked/available in Firestore ── */
  async function toggleDate(hallId, dateStr) {
    const ym     = dateStr.slice(0, 7);
    const docRef = db.collection('halls').doc(hallId)
                     .collection('bookedDates').doc(ym);
    const snap   = await docRef.get();
    const dates  = snap.exists ? (snap.data().dates || []) : [];
    const idx    = dates.indexOf(dateStr);
    if (idx === -1) dates.push(dateStr);
    else            dates.splice(idx, 1);
    await docRef.set({ dates }, { merge: true });
    return idx === -1; // true = now booked
  }

  /* ── Bulk mark dates ── */
  async function markDates(hallId, dateArray, booked) {
    const byMonth = {};
    dateArray.forEach(d => {
      const ym = d.slice(0, 7);
      if (!byMonth[ym]) byMonth[ym] = [];
      byMonth[ym].push(d);
    });
    for (const [ym, dates] of Object.entries(byMonth)) {
      const docRef = db.collection('halls').doc(hallId)
                       .collection('bookedDates').doc(ym);
      const snap   = await docRef.get();
      let existing = snap.exists ? (snap.data().dates || []) : [];
      if (booked) {
        // add dates not already there
        dates.forEach(d => { if (!existing.includes(d)) existing.push(d); });
      } else {
        // remove dates
        existing = existing.filter(d => !dates.includes(d));
      }
      await docRef.set({ dates: existing }, { merge: true });
    }
  }

  /* ── Render a read-only calendar (for customers) ── */
  function renderReadOnly(containerId, hallId, monthOffset = 0) {
    const el = document.getElementById(containerId);
    if (!el) return;
    el.innerHTML = `<div style="text-align:center;padding:20px"><div class="loader" style="margin:auto;width:32px;height:32px"></div></div>`;

    fetchBookedDates(hallId).then(booked => {
      const today = new Date();
      let year  = today.getFullYear();
      let month = today.getMonth() + monthOffset;
      while (month > 11) { month -= 12; year++; }
      while (month < 0)  { month += 12; year--; }

      el.innerHTML = buildReadOnlyHTML(year, month, booked, today, hallId, monthOffset);
    }).catch(e => {
      el.innerHTML = `<p style="color:red;font-size:0.85rem">Could not load calendar: ${e.message}</p>`;
    });
  }

  function buildReadOnlyHTML(year, month, booked, today, hallId, offset) {
    const monthNames = ['January','February','March','April','May','June',
                        'July','August','September','October','November','December'];
    const days       = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
    const firstDay   = new Date(year, month, 1).getDay();
    const daysInMonth= new Date(year, month+1, 0).getDate();
    const todayStr   = today.toISOString().split('T')[0];

    let html = `
    <div class="avail-cal">
      <div class="avail-cal-header">
        <button class="avail-nav" onclick="AvailabilityCalendar.renderReadOnly('avail-cal-wrap','${hallId}',${offset-1})" ${offset===0?'disabled':''}>‹</button>
        <span class="avail-month-label">${monthNames[month]} ${year}</span>
        <button class="avail-nav" onclick="AvailabilityCalendar.renderReadOnly('avail-cal-wrap','${hallId}',${offset+1})" ${offset>=2?'disabled':''}>›</button>
      </div>
      <div class="avail-cal-days">
        ${days.map(d=>`<div class="avail-day-label">${d}</div>`).join('')}
      </div>
      <div class="avail-cal-grid">`;

    for (let i = 0; i < firstDay; i++) html += `<div></div>`;
    for (let d = 1; d <= daysInMonth; d++) {
      const ds   = `${year}-${String(month+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
      const past = ds < todayStr;
      const bkd  = booked.has(ds);
      let cls    = 'avail-date';
      if (past)   cls += ' past';
      else if (bkd) cls += ' booked';
      else          cls += ' available';
      // ✅ FIX: Available dates pe click karne se enquiry form mein date fill hoga
      const onclick = (!past && !bkd) ? `onclick="AvailabilityCalendar.selectDate('${ds}')" style="cursor:pointer" title="Click to book this date"` : `title="${bkd?'Booked':'Past'}"`;
      html += `<div class="${cls}" data-date="${ds}" ${onclick}>${d}</div>`;
    }

    html += `</div>
      <div class="avail-legend">
        <span class="legend-dot green"></span> Available <span style="font-size:0.75rem;color:#666">(click to select)</span> &nbsp;
        <span class="legend-dot red"></span> Booked &nbsp;
        <span class="legend-dot grey"></span> Past
      </div>
    </div>`;
    return html;
  }
  function renderEditable(containerId, hallId, monthOffset = 0) {
    const el = document.getElementById(containerId);
    if (!el) return;
    el.innerHTML = `<div style="text-align:center;padding:20px"><div class="loader" style="margin:auto;width:32px;height:32px"></div></div>`;

    fetchBookedDates(hallId).then(booked => {
      const today = new Date();
      let year  = today.getFullYear();
      let month = today.getMonth() + monthOffset;
      while (month > 11) { month -= 12; year++; }
      while (month < 0)  { month += 12; year--; }

      el.innerHTML = buildEditableHTML(year, month, booked, today, hallId, monthOffset);
    });
  }

  function buildEditableHTML(year, month, booked, today, hallId, offset) {
    const monthNames = ['January','February','March','April','May','June',
                        'July','August','September','October','November','December'];
    const days       = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
    const firstDay   = new Date(year, month, 1).getDay();
    const daysInMonth= new Date(year, month+1, 0).getDate();
    const todayStr   = today.toISOString().split('T')[0];

    let html = `
    <div class="avail-cal editable">
      <div class="avail-cal-header">
        <button class="avail-nav" onclick="AvailabilityCalendar.renderEditable('${containerId(hallId)}','${hallId}',${offset-1})">‹</button>
        <span class="avail-month-label">${monthNames[month]} ${year}</span>
        <button class="avail-nav" onclick="AvailabilityCalendar.renderEditable('${containerId(hallId)}','${hallId}',${offset+1})">›</button>
      </div>
      <p style="font-size:0.8rem;color:#888;text-align:center;margin-bottom:8px">Click any date to toggle Booked / Available</p>
      <div class="avail-cal-days">
        ${days.map(d=>`<div class="avail-day-label">${d}</div>`).join('')}
      </div>
      <div class="avail-cal-grid" id="cal-grid-${hallId}">`;

    for (let i = 0; i < firstDay; i++) html += `<div></div>`;
    for (let d = 1; d <= daysInMonth; d++) {
      const ds   = `${year}-${String(month+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
      const past = ds < todayStr;
      const bkd  = booked.has(ds);
      let cls    = 'avail-date';
      if (past)   cls += ' past';
      else if (bkd) cls += ' booked';
      else          cls += ' available';
      const onclick = past ? '' : `onclick="AvailabilityCalendar.handleToggle(this,'${hallId}','${ds}')"`;
      html += `<div class="${cls}" data-date="${ds}" ${onclick} title="${bkd?'Booked':'Available'}">${d}</div>`;
    }

    html += `</div>
      <div class="avail-legend">
        <span class="legend-dot green"></span> Available &nbsp;
        <span class="legend-dot red"></span> Booked &nbsp;
        <span class="legend-dot grey"></span> Past
      </div>
    </div>`;
    return html;
  }

  function containerId(hallId) {
    return `avail-edit-${hallId}`;
  }

  /* ── Handle click toggle on editable calendar ── */
  async function handleToggle(el, hallId, dateStr) {
    el.classList.add('loading-date');
    el.style.pointerEvents = 'none';
    try {
      const nowBooked = await toggleDate(hallId, dateStr);
      el.classList.remove('available','booked','loading-date');
      el.classList.add(nowBooked ? 'booked' : 'available');
      el.title = nowBooked ? 'Booked' : 'Available';
      showToast(nowBooked ? `📅 ${dateStr} marked as Booked` : `✅ ${dateStr} marked as Available`, 'success');
    } catch(e) {
      showToast('Error: ' + e.message, 'error');
      el.classList.remove('loading-date');
    }
    el.style.pointerEvents = '';
  }

  function showToast(msg, type='success') {
    let t = document.getElementById('avail-toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'avail-toast';
      t.style.cssText = 'position:fixed;bottom:24px;right:24px;background:#3D0026;color:white;padding:12px 22px;border-radius:12px;font-size:0.88rem;z-index:9999;opacity:0;transition:opacity 0.3s;pointer-events:none;max-width:320px';
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.style.borderLeft = type === 'success' ? '4px solid #48bb78' : '4px solid #fc8181';
    t.style.opacity = '1';
    clearTimeout(t._timer);
    t._timer = setTimeout(() => { t.style.opacity = '0'; }, 3000);
  }

  /* ✅ FIX: Calendar date click karne se enquiry form mein date fill hota hai */
  function selectDate(dateStr) {
    // Date input fill karo
    const dateInput = document.getElementById('enq-date');
    if (dateInput) {
      dateInput.value = dateStr;
    }
    // Enquiry section tak smooth scroll karo
    const enquirySection = document.getElementById('enquiry');
    if (enquirySection) {
      enquirySection.scrollIntoView({ behavior: 'smooth', block: 'start' });
      // Highlight effect
      enquirySection.style.transition = 'box-shadow 0.3s';
      enquirySection.style.boxShadow = '0 0 0 3px #8B0045';
      setTimeout(() => { enquirySection.style.boxShadow = ''; }, 1800);
    }
    showToast(`📅 ${dateStr} selected! Fill in your details below.`, 'success');
  }

  return { renderReadOnly, renderEditable, handleToggle, toggleDate, markDates, fetchBookedDates, selectDate };
})();
