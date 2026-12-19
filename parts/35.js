/* ================================================================== the public web archive
   Two free calls, no key: the availability endpoint (is there a copy, and the closest one to
   today) and the CDX index (the earliest capture of the root). What it adds to the report, in one
   line: how far back the public web has a copy of this site, and whether one near today still
   exists. What it cannot prove: the first capture is not the day the site was created, and no
   capture is not proof the site did not exist.

   The availability call goes first because it is the one that still says something on its own:
   with a single request it answers "does the archive hold a copy, and from when". The index is
   asked after it, and only if a subrequest is still there: on a heavy report the budget is spent
   first-come, and a second call that throws must not throw away the answer the first one got. */

/* == archive:begin == */
const ARCHIVE_LIMITS = [
  'أول حفظ في الأرشيف مش تاريخ إنشاء الموقع: الموقع ممكن يكون أقدم بكتير، والأرشيف مابيحفظش كل حاجة ولا كل يوم.',
  'غياب الحفظ مش دليل إن الموقع مكنش موجود، ووجود حفظ مش دليل إنه شغال دلوقتي.',
  'النسخة المحفوظة نسخة من وقت الحفظ، مش نسخة من الموقع النهارده.',
];

/* the section a reader sees, built from the connector result rather than from its printed facts:
   a source that was not asked says so, a source that failed never becomes "no archive", and a
   half-read result shows the half it has and names the half it does not. */
function domainBasisField(domain, basis) {
  if (!domain) return null;
  if (basis === 'guessed') {
    return { status: 'computed', value: domain, reason: 'الدومين ده مش معلن من الكيان: طابقناه بالاسم وعنوان الصفحة. القسم ده بيتكلم عن الدومين ده تحديدًا، مش عن الاسم اللي انت كتبته، واتأكد منه مع الكيان نفسه قبل ما تعتمد عليه.' };
  }
  if (basis === 'typed') {
    return { status: 'computed', value: domain, reason: 'الدومين اللي انت كتبته، والقسم ده بيتكلم عنه.' };
  }
  return { status: 'computed', value: domain, reason: 'الدومين المعلن للكيان ده في مصدر عام، والقسم ده بيتكلم عنه مش عن الاسم اللي انت كتبته.' };
}

function archiveSection(wb, domain, domainBasis) {
  const data = (wb && wb.data) || {};
  const status = String((wb && wb.status) || 'not-run');
  const why = (wb && wb.note) || null;
  const asked = ['not-run', 'not-asked-budget', 'not-applicable'].indexOf(status) === -1;
  const first = data.firstDate || null;
  const last = data.lastDate || null;
  const snap = data.snapshotUrl || null;
  const firstState = data.firstState || (first ? 'found' : 'unknown');
  const lastState = data.lastState || (last ? 'found' : 'unknown');
  const stale = typeof data.staleMonths === 'number' && data.staleMonths >= 18 ? data.staleMonths : null;

  const out = {};
  const domField = domainBasisField(domain, domainBasis);
  if (domField) out.domain = domField;
  if (first) {
    out.firstCapture = { status: 'found', value: first, reason: 'أول حفظ للصفحة الجذرية في فهرس CDX. ده أقدم تاريخ الأرشيف شايفه للدومين، مش تاريخ إنشاء الموقع.' };
  } else if (firstState === 'empty') {
    out.firstCapture = { status: 'not-found', value: 'مفيش حفظ في الفهرس', reason: 'الفهرس رد وفاضي: مفيش حفظ للصفحة الجذرية.' };
  } else if (firstState === 'not-asked' || !asked) {
    out.firstCapture = { status: 'not-run-yet', value: 'الفهرس ماتسألش', reason: data.firstNote || why };
  } else {
    out.firstCapture = { status: 'unavailable', value: 'ماتقريش', reason: data.firstNote || why };
  }

  if (last) {
    out.lastCapture = { status: 'found', value: last, reason: 'أقرب نسخة محفوظة للنهارده من واجهة التوفّر. النسخة دي من وقت الحفظ، مش الموقع النهارده.' };
  } else if (lastState === 'empty') {
    out.lastCapture = { status: 'not-found', value: 'مفيش نسخة قريبة', reason: 'واجهة التوفّر ردت: مفيش نسخة محفوظة للدومين ده.' };
  } else if (lastState === 'not-asked' || !asked) {
    out.lastCapture = { status: 'not-run-yet', value: 'واجهة التوفّر ماتسألتش', reason: data.lastNote || why };
  } else {
    out.lastCapture = { status: 'unavailable', value: 'ماتقريتش', reason: data.lastNote || why };
  }

  if (snap) out.snapshot = { status: 'found', value: snap, reason: 'النسخة اللي اتقرت، بترجع لوقت الحفظ اللي في تاريخها' };
  if (stale) {
    out.staleness = {
      status: 'computed',
      value: 'الأرشيف ماحفظش الموقع ده من حوالي ' + stale + ' شهر',
      reason: 'ده مش دليل إن الموقع قفل: ممكن يكون بيمنع الأرشفة، أو الأرشيف مامرّش عليه. آخر حفظ عندنا: ' + (last || 'مش معروف'),
    };
  }
  if (data.firstBasis || data.lastBasis) out.basis = { status: 'computed', value: [data.firstBasis, data.lastBasis].filter(Boolean).join(' · '), reason: 'كل تاريخ هنا جنبه الطريقة اللي جبناها بيها' };
  out.limits = ARCHIVE_LIMITS;
  return out;
}

const archiveConnector = {
  id: 'wayback',
  label: 'Wayback Machine (الأرشيف العام)',
  kind: 'archive',
  why: 'الأرشيف العام شاف الدومين ده إمتى، ولسه شايل نسخة منه ولا لأ',
  url: (q, ctx) => 'https://web.archive.org/cdx/search/cdx?url=' + encodeURIComponent((ctx && ctx.domain) || q) + '&output=json&fl=timestamp&limit=1',
  async run(q, ctx) {
    const domain = (ctx && ctx.domain) || (/\.[a-z]{2,}$/i.test(q) ? q : null);
    if (!domain) return { status: 'not-applicable', note: 'مفيش دومين في السؤال ده، فمفيش أرشيف يتدوّر فيه' };
    const cdxUrl = 'https://web.archive.org/cdx/search/cdx?url=' + encodeURIComponent(domain) + '&output=json&fl=timestamp&limit=1';
    const availUrl = 'https://archive.org/wayback/available?url=' + encodeURIComponent(domain);
    const headers = { accept: 'application/json' };

    /* One subrequest is reserved for this call. The budget is spent first-come, so without a
       reservation the call this build traded techstack for would go to whichever source happened
       to ask first, and the archive would keep losing its second half. The reservation is taken
       here, spent by the call itself, and released if the call never happens. */
    /* the post-resolution pass holds a fixed number of requests and gives this source one of
       them: that call is the reserved one, and the recent-copy half waits for another run */
    const lateOneCall = Boolean(ctx && ctx.oneCall);
    /* the reservation this call may spend from: the one the post-resolution pass handed over, or
       the one this source takes for itself. It is a handle, so the release below takes back what is
       still held and nothing that belongs to another stage. */
    const handed = (ctx && ctx.reserved && typeof ctx.reserved === 'object') ? ctx.reserved : null;
    const useReserved = handed || Boolean(ctx && ctx.reserved);
    let held = null;
    if (!lateOneCall) { try { held = reserveSubs(1); } catch (e) { held = null; } }
    /* The index goes first: its answer proves the archive holds the site at all AND says how far
       back, and nothing else in the report says how far back. The availability call adds the
       nearest copy to today, and it is the half that can be dropped when the budget is gone.
       A budget error on the first call means this source was never asked, and the runner says so. */
    let firstDate = null, firstState = 'unknown', firstNote = null, cdxOk = false, cdxHttp = null;
    try {
      /* the CDX index is the slow half: it scans a urlkey range server-side and answers in
         anywhere from 200 ms to over 8 s. A timeout here loses the headline date, so it gets more
         room than the availability call, which is a single index lookup. */
      /* the hold this source took for itself is kept for the second call, which is the half that
         used to be dropped; a reservation handed over by the post-resolution pass is spent here */
      const r = await timed(cdxUrl, { headers }, 12000, useReserved);
      cdxHttp = r.status;
      if (r.status === 429) { firstState = 'failed'; firstNote = 'فهرس الأرشيف حدد الطلبات في التشغيل ده'; }
      else if (!r.ok) { firstState = 'failed'; firstNote = 'فهرس الأرشيف رد ' + httpStatusWords(r.status); }
      else {
        const rows = await r.json();
        cdxOk = true;
        const row = Array.isArray(rows) && rows[1] ? rows[1] : null;
        if (row && row[0] && /^\d{14}$/.test(String(row[0]))) {
          const ts = String(row[0]);
          firstDate = ts.slice(0, 4) + '-' + ts.slice(4, 6) + '-' + ts.slice(6, 8);
          firstState = 'found';
        } else { firstState = 'empty'; }
      }
    } catch (e) {
      /* a budget error leaves this source without running, and the hold it was given goes back
         before the error travels: a rethrow used to skip the release at the end of the method */
      if (isBudgetError(e)) { releaseReservation(held); held = null; throw e; }
      firstState = 'failed';
      firstNote = 'فهرس الأرشيف ماردّش في الوقت';
    }

    let lastDate = null, snapUrl = null, availOk = false, lastState = 'unknown', lastNote = null;
    if (lateOneCall) {
      lastState = 'not-asked';
      lastNote = 'الطلب المحجوز للمرحلة دي اتصرف على أول حفظ، فالنسخة القريبة ماتسألتش في التشغيل ده، والحد ' + SUBS_BUDGET + ' في التقرير الكامل';
    } else if (subsLeft() <= 0 && reservationLeft(held) <= 0) {
      lastState = 'not-asked';
      /* the number, not just the fact: a reader can act on "the report used all 30" and cannot act
         on "not asked" */
      lastNote = 'الطلبات خلصت قبل السؤال، والحد ' + SUBS_BUDGET + ' في التقرير الكامل (استُخدم ' + subrequestsUsed() + ')';
    } else {
      try {
        const r = await timed(availUrl, { headers }, 8000, held);
        /* timed() gives the reservation back as it spends it, so it is no longer ours to release */
        if (r.status === 429) { lastState = 'failed'; lastNote = 'واجهة التوفّر حددت الطلبات'; }
        else if (!r.ok) { lastState = 'failed'; lastNote = 'واجهة التوفّر ردت ' + httpStatusWords(r.status); }
        else {
          const j = await r.json();
          availOk = true;
          const c = j && j.archived_snapshots && j.archived_snapshots.closest;
          if (c && c.available !== false && c.timestamp && /^\d{14}$/.test(String(c.timestamp))) {
            const ts = String(c.timestamp);
            lastDate = ts.slice(0, 4) + '-' + ts.slice(4, 6) + '-' + ts.slice(6, 8);
            snapUrl = c.url || ('https://web.archive.org/web/' + ts + '/' + domain);
            lastState = 'found';
          } else { lastState = 'empty'; }
        }
      } catch (e) {
        if (isBudgetError(e)) {
          lastState = 'not-asked';
          lastNote = 'الطلبات خلصت وإحنا بنسأل واجهة التوفّر، فماتقريتش في التشغيل ده';
        } else {
          lastState = 'failed';
          lastNote = 'واجهة التوفّر ماردّتش في الوقت';
        }
      }
    }

    releaseReservation(held);
    const data = {
      domain, firstDate, lastDate, snapshotUrl: snapUrl,
      firstState, lastState, firstNote, lastNote,
      firstBasis: 'أول حفظ للصفحة الجذرية في فهرس CDX',
      lastBasis: 'أقرب نسخة محفوظة للنهارده من واجهة التوفّر',
      staleMonths: lastDate ? Math.floor((Date.now() - new Date(lastDate + 'T00:00:00Z').getTime()) / 2629800000) : null,
    };
    const facts = [];
    if (firstDate) facts.push(cf('archive_first', 'أول حفظ في الأرشيف العام', firstDate));
    else if (firstState === 'empty') facts.push(cf('archive_first', 'أول حفظ في الأرشيف العام', 'مفيش حفظ'));
    if (lastDate) facts.push(cf('archive_last', 'أقرب نسخة محفوظة للنهارده', lastDate));
    else if (lastState === 'empty') facts.push(cf('archive_last', 'أقرب نسخة محفوظة للنهارده', 'مفيش نسخة'));
    if (snapUrl) facts.push(cf('archive_url', 'رابط النسخة المحفوظة', snapUrl));

    if (firstDate || lastDate) {
      return {
        status: 'answered', http: cdxHttp, url: cdxUrl,
        hits: (firstDate ? 1 : 0) + (lastDate ? 1 : 0),
        facts, data,
        note: 'الأرشيف العام شايل نسخة من الدومين ده: '
          + (firstDate ? 'أول حفظ ' + firstDate : 'أول حفظ ماتقريش')
          + (lastDate ? '، وأقرب نسخة للنهارده ' + lastDate : '، وأقرب نسخة ماتقريتش (' + (lastNote || 'مفيش سبب مسجل') + ')')
          + '.',
      };
    }
    if (cdxOk && firstState === 'empty' && availOk && lastState === 'empty') {
      return {
        status: 'answered-empty', url: cdxUrl, facts, data,
        note: 'الأرشيف العام ماعندهوش نسخة من الدومين ده: الفهرس رجع فاضي وواجهة التوفّر مالقيتش نسخة. ده رد، مش تعارض.',
      };
    }
    if (cdxOk && firstState === 'empty') {
      return {
        status: 'answered-empty', url: cdxUrl, facts, data,
        note: 'فهرس الأرشيف رجع فاضي للدومين ده، وواجهة التوفّر ' + (lastState === 'not-asked' ? 'ماتسألتش' : 'ماتقريتش') + '. اللي اتقرا: مفيش حفظ في الفهرس.',
      };
    }
    return {
      status: 'refused', url: cdxUrl, facts, data,
      note: 'مش هنقول إن مفيش نسخة، لأن السؤال ماردّش كامل: ' + [firstNote, lastNote].filter(Boolean).join(' · '),
    };
  },
};

/* The budget is spent first-come, so a source that ends up last in the list stops being asked at
   all on a heavy report. The archive keeps the place it held before this file existed: right
   before urlscan. If that anchor is gone it goes to the front rather than to the back. */
const ARCHIVE_AT = (() => {
  const i = CONNECTORS.findIndex((c) => c.id === 'urlscan');
  return i >= 0 ? i : 0;
})();
CONNECTORS.splice(ARCHIVE_AT, 0, archiveConnector);
/* == archive:end == */
