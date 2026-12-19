/* == identity-verification:begin ==
   Structural verification of an Egyptian national ID and an Egyptian phone number, and the
   vocabulary the report uses to say how far verification got.

   The rule this file exists to keep: a number that is well formed is not a person, and a
   person is not verified by structure. Every state below carries its reason, its source, the
   date it was checked and what it does not cover. Nothing here looks anything up, and nothing
   here reads a document. */

/* Six states, and one of them cannot be reached from this deployment. OFFICIALLY_VERIFIED
   requires an official channel — a government register answering about this number — and there
   is none here, so the state exists in the vocabulary and is never produced. It is not an empty
   slot waiting to be filled: the report says so in words. */
const VERIFY_STATES = {
  STRUCTURALLY_VALID: 'التركيب سليم',
  DOCUMENT_MATCHED: 'مطابق لمستند اتقرا',
  OFFICIALLY_VERIFIED: 'متحقق منه رسميًا',
  MISMATCH_DETECTED: 'فيه تعارض',
  INSUFFICIENT_EVIDENCE: 'الدليل مش كفاية',
  VERIFICATION_UNAVAILABLE: 'التحقق مش متاح',
  /* not a contradiction between the address and the facts: the domain itself declares it takes
     no mail. It is a determinate finding, and calling it a conflict was wrong. */
  NOT_DELIVERABLE: 'الدومين بيقول إنه مابيستقبلش بريد',
};

function verifyState(state, parts) {
  const p = parts || {};
  return {
    state,
    label: VERIFY_STATES[state] || state,
    reason: p.reason || null,
    source: p.source || null,
    checkedAt: p.checkedAt || today(),
    limits: p.limits || null,
    official: state === 'OFFICIALLY_VERIFIED',
  };
}

/* The only function that may return OFFICIALLY_VERIFIED, and it cannot: this deployment has no
   official channel. It answers with the unavailable state and the reason, so no caller can
   produce the state by accident or by optimism. */
const OFFICIAL_CHANNEL_GAPS = {
  national_id: 'مفيش سجل مدني بيرد على استعلام عن رقم قومي، ومفيش خدمة موثقة بتأكد إن الرقم اتصدر ولا بيخص حد.',
  phone: 'مفيش سجل مشغلين بيرد على استعلام عن رقم، ومفيش خدمة موثقة بتأكد إن الخط شغال أو مسجل باسم حد.',
  email: 'مفيش خدمة موثقة بتأكد إن اللي بعت يملك الصندوق ده؛ إرسال رسالة أو وجود MX مش إثبات ملكية.',
};

function officialVerification(kind) {
  const gap = OFFICIAL_CHANNEL_GAPS[kind] || 'مفيش قناة رسمية في النسخة دي.';
  return verifyState('VERIFICATION_UNAVAILABLE', {
    reason: 'مفيش قناة رسمية في النسخة دي: ' + gap,
    source: null,
    limits: 'الحالة «متحقق منه رسميًا» مش موجودة في النسخة دي أصلًا، مش إنها فاضلة تتحقق.',
  });
}

/* ---------------------------------------------------------- Egyptian national ID (14 digits)
   Structural reading only. Every check is stated on its own with its own verdict, because one
   combined "valid" hides which check failed and lets a reader think more was verified than was. */

const EG_GOVERNORATES = {
  '01': 'القاهرة', '02': 'الإسكندرية', '03': 'بورسعيد', '04': 'السويس', '05': 'دمياط',
  '06': 'الدقهلية', '07': 'الشرقية', '08': 'القليوبية', '09': 'كفر الشيخ', '10': 'الغربية',
  '11': 'المنوفية', '12': 'البحيرة', '13': 'الإسماعيلية', '14': 'الجيزة', '15': 'بني سويف',
  '16': 'الفيوم', '17': 'المنيا', '18': 'أسيوط', '19': 'سوهاج', '20': 'قنا',
  '21': 'أسوان', '22': 'الأقصر', '23': 'البحر الأحمر', '24': 'الوادي الجديد', '25': 'مطروح',
  '26': 'شمال سيناء', '27': 'جنوب سيناء', '28': 'خارج مصر', '29': 'خارج مصر',
  '31': 'خارج مصر', '32': 'خارج مصر', '33': 'خارج مصر', '34': 'خارج مصر', '35': 'خارج مصر',
  '88': 'خارج مصر',
};

function maskDigits(v) {
  const t = String(v || '');
  return t.length < 8 ? '•'.repeat(t.length) : t.slice(0, 6) + '•'.repeat(t.length - 8) + t.slice(-2);
}

function nationalIdStructure(input) {
  const raw = String(input || '').replace(/\D/g, '');
  const d = raw;
  const checks = [];
  const push = (id, label, status, detail, source) => checks.push({ id, label, status, detail, source: source || null });

  push('digits', 'عدد الأرقام', d.length === 14 ? 'pass' : 'fail',
    d.length === 14 ? 'الرقم 14 رقم.' : 'الرقم ' + d.length + ' رقم، والمطلوب 14.',
    'تركيب الرقم القومي المصري');

  const centuryDigit = d.slice(0, 1);
  const centuryOk = centuryDigit === '2' || centuryDigit === '3';
  push('century', 'رقم القرن', centuryOk ? 'pass' : 'fail',
    centuryOk
      ? (centuryDigit === '2' ? 'أول رقم 2: الميلاد بين 1900 و1999.' : 'أول رقم 3: الميلاد بين 2000 و2099.')
      : 'أول رقم «' + (centuryDigit || '؟') + '» ومش 2 ولا 3، فمفيش قرن معروف.',
    'تركيب الرقم القومي المصري');

  const yy = Number(d.slice(1, 3));
  const mm = Number(d.slice(3, 5));
  const dd = Number(d.slice(5, 7));
  const year = centuryOk ? (centuryDigit === '2' ? 1900 + yy : 2000 + yy) : null;
  let birthDate = null;
  let dateOk = false;
  if (year && mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
    const dt = new Date(Date.UTC(year, mm - 1, dd));
    dateOk = dt.getUTCFullYear() === year && dt.getUTCMonth() === mm - 1 && dt.getUTCDate() === dd;
    if (dateOk) birthDate = dt.toISOString().slice(0, 10);
  }
  push('date', 'تاريخ الميلاد', d.length === 14 ? (dateOk ? 'pass' : 'fail') : 'unknown',
    d.length === 14
      ? (dateOk ? 'التاريخ اللي جوه الرقم: ' + birthDate + '.' : 'الأرقام من 2 لـ 7 مش تاريخ ميلاد صحيح (' + d.slice(1, 7) + ').')
      : 'محتاج 14 رقم عشان التاريخ يتقري.',
    'تركيب الرقم القومي المصري');

  const govCode = d.slice(7, 9);
  const govName = EG_GOVERNORATES[govCode] || null;
  push('governorate', 'كود المحافظة', d.length === 14 ? (govName ? 'pass' : 'fail') : 'unknown',
    d.length === 14
      ? (govName ? 'الكود ' + govCode + ' = ' + govName + '.' : 'الكود «' + govCode + '» مش في الجدول المنشور اللي النسخة دي شايلاه.')
      : 'محتاج 14 رقم عشان الكود يتقري.',
    'جدول أكواد المحافظات المنشور');

  const seq = d.slice(9, 13);
  const genderDigit = Number(d.slice(12, 13));
  const gender = d.length === 14 && !Number.isNaN(genderDigit) ? (genderDigit % 2 === 1 ? 'ذكر' : 'أنثى') : null;
  push('sequence', 'أرقام المسلسل والنوع', d.length === 14 ? 'pass' : 'unknown',
    d.length === 14
      ? 'المسلسل ' + seq + '، والرقم الـ13 (' + d[12] + ') بيدل على ' + gender + ' حسب التركيب المتعارف عليه. ده استنتاج من التركيب، مش بيانات مسجلة.'
      : 'محتاج 14 رقم عشان المسلسل يتقري.',
    'تركيب الرقم القومي المصري');

  /* The 14th digit. There is no published official checksum for the Egyptian national ID, so
     this check reports that it could not be made. It is not a pass, and the report says why:
     a digit that looks verified because nobody said otherwise is the exact failure this
     whole file is written to avoid. */
  /* The 14th digit is not a check that passed or failed: it is a check that cannot be made, and
     it is reported as its own line rather than folded into the state. */
  const checkDigit = {
    verdict: 'no-verdict',
    label: 'الرقم الأخير (14)',
    reason: 'مفيش خوارزمية تحقق رسمية منشورة للرقم الـ14، فالرقم ده ماتحققش منه ومفيش عليه حكم — لا سليم ولا غلط. أي أداة بتقول إنها بتتحقق منه لازم تقول مصدرها.',
    source: null,
  };

  const failed = checks.filter((c) => c.status === 'fail');
  const unknown = checks.filter((c) => c.status === 'unknown');
  const state = failed.length
    ? 'MISMATCH_DETECTED'
    : unknown.length
      ? 'INSUFFICIENT_EVIDENCE'
      : 'STRUCTURALLY_VALID';

  const stateObj = verifyState(state, {
    reason: failed.length
      ? 'فيه ' + failed.length + ' فحص تركيب فشل: ' + failed.map((c) => c.label).join('، ') + '.'
      : 'الفحوصات التركيبية كلها عدّت. والرقم الـ14 مالوش حكم، وده مابيغيّرش إن التركيب سليم، وبيغيّر إن الرقم مش متحقق منه.',
    source: 'تركيب الرقم القومي المصري وجدول أكواد المحافظات المنشور',
    limits: 'تركيب بس: مفيش استعلام، ومفيش قاعدة بيانات، ومفيش قراءة مستند. والرقم الـ14 مالوش حكم.',
  });

  let age = null;
  if (birthDate) {
    const now = new Date();
    const b = new Date(birthDate + 'T00:00:00Z');
    age = now.getUTCFullYear() - b.getUTCFullYear();
    const m = now.getUTCMonth() - b.getUTCMonth();
    if (m < 0 || (m === 0 && now.getUTCDate() < b.getUTCDate())) age -= 1;
    if (age < 0) age = null;
  }

  return {
    kind: 'national_id',
    digitsMasked: maskDigits(d),
    digitsLength: d.length,
    checks,
    birthDate,
    age,
    governorateCode: govCode || null,
    governorate: govName,
    gender,
    sequence: d.length === 14 ? seq : null,
    checkDigit,
    state: stateObj,
    officialVerification: officialVerification('national_id'),
    valid: state === 'STRUCTURALLY_VALID',
    limits: [
      'بنفك تركيب الرقم بس: القرن وتاريخ الميلاد وكود المحافظة والمسلسل. مفيش بحث عكسي ولا استعلام.',
      'الرقم الـ14 مالوش حكم: مفيش خوارزمية رسمية منشورة، والجهة المصدرة هي المرجع الوحيد.',
      'رقم سليم التركيب مش معناه إنه اتصدر ولا اتستخدم ولا بيخص شخص حقيقي.',
      'النسخة دي مابتقراش مستندات ومابتستعلمش من أي سجل حكومي، فحالة «متحقق منه رسميًا» مش متاحة.',
    ],
  };
}

/* ------------------------------------------------------------------- Egyptian phone numbers
   Shape first, then the prefix tables. Both tables are published numbering-plan data and both
   are incomplete here on purpose: an unlisted prefix is reported as unlisted, never guessed. */

const EG_MOBILE_PREFIX = {
  '10': 'Vodafone',
  '11': 'Etisalat by e&',
  '12': 'Orange',
  '15': 'WE',
};

/* landline area codes, the ones this build carries. Stated as a partial map in the report. */
const EG_LANDLINE_AREA = {
  '2': 'القاهرة والجيزة والقليوبية',
  '3': 'الإسكندرية',
  '40': 'الغربية',
  '45': 'البحيرة',
  '46': 'مطروح',
  '47': 'كفر الشيخ',
  '48': 'المنوفية',
  '50': 'دمياط',
  '55': 'الشرقية',
  '57': 'الإسماعيلية',
  '62': 'بورسعيد',
  '64': 'السويس',
  '65': 'البحر الأحمر',
  '68': 'جنوب سيناء',
  '69': 'شمال سيناء',
  '82': 'بني سويف',
  '84': 'الفيوم',
  '86': 'المنيا',
  '88': 'أسيوط',
  '92': 'الأقصر',
  '93': 'قنا',
  '95': 'الأقصر',
  '97': 'أسوان',
};


/* Country calling codes this build carries. Partial on purpose, and the report says so: a code
   that is not here is reported as not recognised, never guessed from the digits. Only Egypt's
   national plan is held, so only Egyptian numbers get an operator or a governorate. */
const IDV_CALLING_CODES = {
  '1': 'الولايات المتحدة وكندا', '7': 'روسيا وكازاخستان', '20': 'مصر', '27': 'جنوب أفريقيا',
  '30': 'اليونان', '31': 'هولندا', '32': 'بلجيكا', '33': 'فرنسا', '34': 'إسبانيا', '36': 'المجر',
  '39': 'إيطاليا', '40': 'رومانيا', '41': 'سويسرا', '43': 'النمسا', '44': 'المملكة المتحدة',
  '45': 'الدنمارك', '46': 'السويد', '47': 'النرويج', '48': 'بولندا', '49': 'ألمانيا',
  '51': 'بيرو', '52': 'المكسيك', '54': 'الأرجنتين', '55': 'البرازيل', '56': 'تشيلي', '57': 'كولومبيا',
  '60': 'ماليزيا', '61': 'أستراليا', '62': 'إندونيسيا', '63': 'الفلبين', '64': 'نيوزيلندا',
  '65': 'سنغافورة', '66': 'تايلاند', '81': 'اليابان', '82': 'كوريا الجنوبية', '84': 'فيتنام',
  '86': 'الصين', '90': 'تركيا', '91': 'الهند', '92': 'باكستان', '95': 'ميانمار', '98': 'إيران',
  '212': 'المغرب', '213': 'الجزائر', '216': 'تونس', '218': 'ليبيا', '220': 'غامبيا', '221': 'السنغال',
  '233': 'غانا', '234': 'نيجيريا', '249': 'السودان', '251': 'إثيوبيا', '254': 'كينيا', '255': 'تنزانيا',
  '256': 'أوغندا', '852': 'هونج كونج', '880': 'بنغلاديش', '886': 'تايوان',
  '961': 'لبنان', '962': 'الأردن', '963': 'سوريا', '964': 'العراق', '965': 'الكويت',
  '966': 'السعودية', '967': 'اليمن', '968': 'عمان', '970': 'فلسطين', '971': 'الإمارات',
  '972': 'إسرائيل', '973': 'البحرين', '974': 'قطر', '977': 'نيبال',
};

function idvParseE164(shown) {
  const compact = String(shown || '').replace(/[\s\-()]/g, '');
  const plus = compact.startsWith('+');
  const zeros = compact.startsWith('00');
  if (!plus && !zeros) return null;
  let d = compact.replace(/^\+/, '').replace(/^00/, '');
  if (!/^\d{4,15}$/.test(d)) return { cc: null, rest: d };
  for (const len of [3, 2, 1]) {
    const cc = d.slice(0, len);
    if (IDV_CALLING_CODES[cc]) return { cc, country: IDV_CALLING_CODES[cc], rest: d.slice(len), e164: d };
  }
  return { cc: null, rest: d, e164: d };
}

function phoneStructure(input) {
  const shown = String(input || '').trim();
  let d = shown.replace(/\D/g, '');
  const checks = [];
  const push = (id, label, status, detail, source) => checks.push({ id, label, status, detail, source: source || null });

  /* international form: +20 10 1234 5678, 0020…, or a bare 20 */
  const parsed = idvParseE164(shown);
  const intl = Boolean(parsed);
  if (parsed && parsed.cc && parsed.cc !== '20') {
    /* a number in a country whose numbering plan this build does not hold: the country is named
       from the calling code, and nothing else is claimed. No operator, no line type, no area. */
    push('country', 'كود الدولة', 'pass', 'كود الدولة +' + parsed.cc + ' = ' + parsed.country + '.', 'جدول أكواد الاتصال الدولية');
    push('e164', 'صيغة E.164', parsed.e164.length <= 15 ? 'pass' : 'fail',
      parsed.e164.length <= 15 ? 'الرقم ' + parsed.e164.length + ' رقم بعد كود الدولة، وده داخل حد E.164 (15 رقم).' : 'الرقم أطول من حد E.164 (15 رقم).',
      'E.164');
    push('plan', 'خطة الترقيم الوطنية', 'unknown',
      'خطة الترقيم الوطنية لدولة ' + parsed.country + ' مش معانا في النسخة دي، فمفيش تصنيف لموبايل أو أرضي ومفيش شبكة بتتقال. التخمين هنا أسوأ من السكوت.',
      null);
    const failedIntl = checks.filter((c) => c.status === 'fail');
    return {
      kind: 'phone',
      shown: maskDigits(shown.replace(/\D/g, '')),
      normalized: '+' + parsed.e164,
      national: parsed.rest,
      country: parsed.country,
      callingCode: '+' + parsed.cc,
      lineType: null,
      operator: null,
      area: null,
      checks,
      state: verifyState(failedIntl.length ? 'MISMATCH_DETECTED' : 'INSUFFICIENT_EVIDENCE', {
        reason: failedIntl.length
          ? 'الرقم أطول من حد E.164.'
          : 'كود الدولة معروف (' + parsed.country + ')، وخطة الترقيم الوطنية مش معانا، فمفيش تصنيف زيادة. ده مش عيب في الرقم، ده حد في اللي إحنا شايلينه.',
        source: 'جدول أكواد الاتصال الدولية (ناقص) وE.164',
        limits: 'بنعرف الدولة من كود الاتصال بس. مفيش خطة ترقيم وطنية لدولة غير مصر في النسخة دي، فمفيش شبكة ولا نوع خط.',
      }),
      officialVerification: officialVerification('phone'),
      limits: [
        'الدولة بتتقال من كود الاتصال، وده اللي بنعرفه. نوع الخط والشبكة محتاجين خطة الترقيم الوطنية، وهي مش معانا لدولة غير مصر.',
        'مفيش استعلام على الشبكة، ومفيش تأكيد إن الرقم شغال أو مسجل باسم حد.',
        'النسخة دي مابتقراش مستندات ومابتستعلمش من أي سجل رسمي، فحالة «متحقق منه رسميًا» مش متاحة.',
      ],
    };
  }
  if (parsed && parsed.cc === '20') {
    d = parsed.rest;
  } else if (/^\+?20/.test(shown.replace(/[\s\-()]/g, '')) || d.startsWith('0020')) {
    d = d.replace(/^00/, '').replace(/^20/, '');
  }
  let national = d;
  if (national.startsWith('0')) national = national.slice(1);

  push('country', 'كود الدولة', intl && parsed && parsed.cc ? 'pass' : intl ? 'unknown' : 'pass',
    intl
      ? (parsed && parsed.cc
        ? 'الرقم مكتوب بكود الدولة +' + parsed.cc + ' (' + parsed.country + ').'
        : 'الرقم مكتوب بكود دولة مش في الجدول اللي النسخة دي شايلاه، فمش بنخمّن الدولة.')
      : 'الرقم مكتوب في شكله المحلي المصري (من غير كود الدولة)، وده شكل عادي.',
    'جدول أكواد الاتصال الدولية (ناقص)');

  const isMobile = /^1[0125]\d{8}$/.test(national);
  const isLandline = /^[2-9]\d{6,8}$/.test(national) && !isMobile;
  push('shape', 'شكل الرقم', isMobile || isLandline ? 'pass' : 'fail',
    isMobile
      ? '11 رقم محليًا بيبدأوا بـ 01: ده موبايل.'
      : isLandline
        ? 'الرقم محليًا ' + national.length + ' رقم بعد الصفر: ده خط أرضي.'
        : 'الشكل مش مطابق لموبايل (01 + 9 أرقام) ولا لأرضي (كود منطقة + 7 أو 8 أرقام).',
    'خطة الترقيم المصرية');

  let operator = null;
  let area = null;
  if (isMobile) {
    const pref = national.slice(0, 2);
    operator = EG_MOBILE_PREFIX[pref] || null;
    push('operator', 'الشبكة', operator ? 'pass' : 'unknown',
      operator ? 'البادئة 0' + pref + ' = ' + operator + '.' : 'البادئة 0' + pref + ' مش في جدول البادئات اللي النسخة دي شايلاه، فمش بنخمّن الشبكة.',
      'خطة الترقيم المصرية');
  } else if (isLandline) {
    const two = national.slice(0, 2);
    const one = national.slice(0, 1);
    const code = EG_LANDLINE_AREA[two] ? two : (EG_LANDLINE_AREA[one] ? one : null);
    area = code ? { code, name: EG_LANDLINE_AREA[code] } : null;
    push('area', 'كود المنطقة', area ? 'pass' : 'unknown',
      area ? 'كود المنطقة 0' + area.code + ' = ' + area.name + '.' : 'كود المنطقة مش في الجدول اللي النسخة دي شايلاه، فمش بنخمّن المحافظة.',
      'خطة الترقيم المصرية');
  }

  const failed = checks.filter((c) => c.status === 'fail');
  const unknown = checks.filter((c) => c.status === 'unknown');
  const state = failed.length ? 'MISMATCH_DETECTED' : unknown.length ? 'INSUFFICIENT_EVIDENCE' : 'STRUCTURALLY_VALID';
  const stateObj = verifyState(state, {
    reason: failed.length
      ? 'الرقم مش مطابق لشكل أي رقم مصري معروف.'
      : unknown.length
        ? 'الشكل سليم، و' + unknown.length + ' فحص مالوش إجابة (' + unknown.map((c) => c.label).join('، ') + ')، فمفيش تأكيد زيادة.'
        : 'الشكل والبادئة معروفين. وده وصف للرقم، مش إثبات إنه شغال ولا بيخص مين.',
    source: 'خطة الترقيم المصرية (البادئات وأكواد المناطق)',
    limits: 'جدول البادئات وأكواد المناطق اللي النسخة دي شايلاه ناقص بشكل معروف، وأي بادئة مش فيه بتتعرض كـ«مش في الجدول»، مش كتخمين.',
  });

  return {
    kind: 'phone',
    shown: maskDigits(shown.replace(/\D/g, '')),
    normalized: (intl ? '+20' : '0') + national,
    national: national,
    lineType: isMobile ? 'موبايل' : isLandline ? 'خط أرضي' : null,
    operator,
    area,
    checks,
    state: stateObj,
    officialVerification: officialVerification('phone'),
    limits: [
      'بنقرا شكل الرقم والبادئة بس: مفيش استعلام على الشبكة، ومفيش تأكيد إن الرقم شغال أو مسجل باسم حد.',
      'جدول البادئات وأكواد المناطق ناقص بشكل معروف، والبادئة اللي مش فيه بتتعرض كـ«مش في الجدول».',
      'النسخة دي مابتقراش مستندات ومابتستعلمش من أي سجل رسمي، فحالة «متحقق منه رسميًا» مش متاحة.',
    ],
  };
}

/* ------------------------------------------------------- confidence, line by line
   The three complaints were one failure: a number or a verdict without its basis. This turns a
   confidence figure into the lines that produced it, including the lines that earned nothing. */
function confidenceLines(confidence) {
  const c = confidence || {};
  const weights = c.weights || [];
  const earned = weights.filter((w) => (w.earned || 0) > 0);
  const unearned = weights.filter((w) => !(w.earned || 0));
  return {
    score: typeof c.score === 'number' ? c.score : null,
    label: c.label || null,
    lines: weights.map((w) => ({
      id: w.id,
      label: w.label,
      weight: w.weight,
      earned: w.earned || 0,
      line: (w.earned || 0) > 0
        ? w.label + ': ' + (w.earned || 0) + ' من ' + w.weight + (w.note ? ' — ' + w.note : '')
        : w.label + ': صفر من ' + w.weight + ' (المصدر ده ماضافش حاجة في التشغيل ده)',
    })),
    earnedCount: earned.length,
    unearnedCount: unearned.length,
    sentence: typeof c.score === 'number'
      ? 'الدرجة ' + c.score + ' من 100، ومجموعها من ' + weights.length + ' وزن: ' + earned.length + ' منهم اتكسبوا و' + unearned.length + ' لأ. الدرجة دي بتتحرك مع المصادر اللي ردت في التشغيل، مش صفة ثابتة في الكيان.'
      : 'مفيش درجة معروضة، لأن مفيش أوزان اتجمعت في التشغيل ده.',
  };
}

/* ------------------------------------------------------------- source diagnostics
   Which sources answered, which contributed evidence, which contradicted another, and how long
   each actually took. A source with no measurement gets no number, never a zero. */
function sourceDiagnostics(report) {
  const r = report || {};
  const rows = [];
  const diag = (r.meta && r.meta.diagnostics) || {};
  const ms = diag.ms || {};
  const add = (name, status, contributed, note, msValue) => rows.push({
    name,
    status: status || 'unknown',
    contributed: Boolean(contributed),
    note: note || null,
    ms: typeof msValue === 'number' && msValue > 0 ? msValue : null,
    msLabel: typeof msValue === 'number' && msValue > 0 ? msValue + ' مللي ثانية' : 'مفيش قياس للوقت في التشغيل ده',
  });
  add('OpenStreetMap / Nominatim', r.entity && r.entity.osmUrl ? 'answered' : 'no-answer', Boolean(r.entity && r.entity.osmUrl), r.entity && r.entity.osmUrl ? 'سجل الخريطة' : 'مفيش سجل خريطة', ms.osm);
  add('Wikidata', r.wikidata ? 'answered' : 'no-answer', Boolean(r.wikidata && r.wikidata.qid), r.wikidata && r.wikidata.qid ? 'الوصف والموقع' : 'مفيش سجل', ms.wikidata);
  add('GLEIF', (r.registries && r.registries.gleif && r.registries.gleif.status) || 'not-run',
    Boolean(r.identity && r.identity.registration && r.identity.registration.value),
    (r.registries && r.registries.gleif && r.registries.gleif.status === 'ok') ? 'سجل قانوني' : 'مفيش سجل قانوني', (r.registries && r.registries.gleif && r.registries.gleif.ms));
  add('RDAP', (r.domain && r.domain.rdap && r.domain.rdap.status) || 'not-run', Boolean(r.domain && r.domain.rdap && r.domain.rdap.registered), null, ms.domain);
  add('موقع الكيان', (r.site && r.site.status) || 'not-run', Boolean(r.site && r.site.live), null, ms.site);
  add('Google News RSS', (r.reputation && r.reputation.news && r.reputation.news.length) ? 'answered' : 'no-answer', Boolean(r.reputation && r.reputation.news && r.reputation.news.length), null, ms.news);
  /* the archive is a source like any other and belongs in this table: it is the only place a
     reader sees which sources answered and what each one cost. It does not feed the score, so
     it is never marked as having contributed evidence. */
  const __wb = (r.connectors || []).find((c) => c.id === 'wayback') || null;
  if (__wb) add('Wayback Machine (الأرشيف العام)', __wb.status, false,
    (__wb.data && __wb.data.firstDate) ? 'أول حفظ ' + __wb.data.firstDate : (__wb.note || null), __wb.ms);
  const __us = (r.connectors || []).find((c) => c.id === 'urlscan') || null;
  if (__us) add('urlscan.io (فحوصات عامة)', __us.status, false,
    (__us.data && __us.data.total) ? __us.data.total + ' فحص مفهرس' : (__us.note || null), __us.ms);
  const NOT_ANSWERED = new Set(['not-run', 'no-answer', 'unknown', 'skipped', 'failed', 'rate-limited']);
  const answered = rows.filter((x) => !NOT_ANSWERED.has(String(x.status)));
  const contributed = rows.filter((x) => x.contributed);
  const withTime = rows.filter((x) => typeof x.ms === 'number');
  return {
    rows,
    sentence: answered.length + ' مصدر رد من ' + rows.length + '، و' + contributed.length + ' منهم ضاف دليل فعلي. '
      + (withTime.length ? 'وفيه ' + withTime.length + ' مصدر اتقاس وقته في التشغيل ده.' : 'ومفيش مصدر اتقاس وقته في التشغيل ده، فمفيش وقت معروض.')
      + ' المصدر اللي ماردّش مابيتحسبش في صالح التقرير ولا ضده.',
    measured: withTime.length,
    answered: answered.length,
    contributed: contributed.length,
  };
}

/* What this deployment does not do, said on the report instead of left looking unfinished. */
function notBuiltHere() {
  return [
    { id: 'ocr', name: 'قراءة المستندات (OCR)', status: 'not-built', why: 'محتاجة خدمة مدفوعة، وطلب من حد يرفع رقمه القومي لوركر مجاني مخاطرة أمنية وقانونية مش بناخدها.' },
    { id: 'official', name: 'التحقق الرسمي من سجل حكومي', status: 'not-built', why: 'مفيش قناة رسمية في النسخة دي، وحالة «متحقق منه رسميًا» مش متاحة أصلًا.' },
    { id: 'extract', name: 'استخراج بيانات شخص من رقم', status: 'not-built', why: 'بنفك تركيب الرقم بس. مفيش بحث عكسي، ومفيش قاعدة بيانات أشخاص.' },
  ];
}
/* ------------------------------------------------------------------------- email
   Everything here is public DNS. No mailbox is contacted, no message is sent, and no address is
   looked up in any people database. Two sentences travel with every result, because the most
   common misreading of an email check is that a working domain means a working mailbox. */

const EMAIL_DISPOSABLE = new Set([
  'mailinator.com', 'guerrillamail.com', '10minutemail.com', 'tempmail.com', 'temp-mail.org',
  'yopmail.com', 'trashmail.com', 'sharklasers.com', 'dispostable.com', 'getnada.com',
  'maildrop.cc', 'throwawaymail.com', 'mintemail.com', 'spam4.me', 'fakeinbox.com',
]);

/* selectors are not published anywhere: DKIM is looked up at selector._domainkey.domain, and the
   selector is chosen by the domain. These are the ones that cover most mail; a domain using
   another selector will read as "not found with the selectors checked", not as "no DKIM". */
const DKIM_SELECTORS = ['default', 'google', 'selector1', 'selector2', 'k1', 's1', 's2', 'mail', 'dkim'];

function idvEmailSyntax(input) {
  const raw = String(input || '').trim();
  const at = raw.lastIndexOf('@');
  const local = at > 0 ? raw.slice(0, at) : '';
  const domain = at > 0 ? raw.slice(at + 1).toLowerCase() : '';
  const checks = [];
  const push = (id, label, status, detail, source) => checks.push({ id, label, status, detail, source: source || null });
  const localOk = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]{1,64}$/.test(local) && !local.startsWith('.') && !local.endsWith('.') && !local.includes('..');
  push('local', 'الجزء قبل @', localOk ? 'pass' : 'fail',
    localOk ? 'شكله سليم حسب RFC 5321/5322.' : 'مش مطابق لشكل الجزء المحلي في RFC 5321/5322.',
    'RFC 5321 §4.1.2 و RFC 5322 §3.4.1');
  const domainOk = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(domain) || /^xn--/.test(domain);
  push('domain', 'الدومين', domainOk ? 'pass' : 'fail',
    domainOk ? 'الدومين ' + domain + ' شكله سليم.' + (/^xn--/.test(domain) ? ' وده دومين دولي مكتوب بصيغة punycode.' : '') : 'الدومين مش بصيغة صحيحة.',
    'RFC 5321');
  const disposable = EMAIL_DISPOSABLE.has(domain);
  return { local, domain, localOk, domainOk, disposable, checks };
}

async function idvDnsJson(name, type, env) {
  const url = 'https://cloudflare-dns.com/dns-query?name=' + encodeURIComponent(name) + '&type=' + type;
  const started = Date.now();
  try {
    const res = await timed(url, { headers: { accept: 'application/dns-json', 'user-agent': UA } }, 6000);
    const ms = Date.now() - started;
    if (!res.ok) return { status: 'failed', http: res.status, ms, answers: [] };
    const j = await res.json().catch(() => null);
    return { status: 'ok', ms, answers: (j && j.Answer) || [], raw: j };
  } catch (e) {
    return { status: 'failed', reason: String(e && e.message ? e.message : e), ms: Date.now() - started, answers: [] };
  }
}

const idvTxtOf = (answers) => (answers || []).filter((a) => a.type === 16).map((a) => String(a.data || '').replace(/^"|"$/g, '').replace(/"\s*"/g, ''));

async function idvEmailDns(domain, env) {
  const [mx, rootTxt, dmarc, ...dkimRes] = await Promise.all([
    idvDnsJson(domain, 'MX', env),
    idvDnsJson(domain, 'TXT', env),
    idvDnsJson('_dmarc.' + domain, 'TXT', env),
    ...DKIM_SELECTORS.map((s) => idvDnsJson(s + '._domainkey.' + domain, 'TXT', env)),
  ]);
  const spf = idvTxtOf(rootTxt.answers).find((t) => /^v=spf1/i.test(t)) || null;
  const dmarcTxt = idvTxtOf(dmarc.answers).find((t) => /^v=DMARC1/i.test(t)) || null;
  const policy = dmarcTxt ? (dmarcTxt.match(/\bp\s*=\s*([a-z]+)/i) || [])[1] || null : null;
  const dkim = [];
  DKIM_SELECTORS.forEach((sel, i) => {
    const found = idvTxtOf((dkimRes[i] || {}).answers).find((t) => /^v=DKIM1/i.test(t.trim()));
    if (found) {
      /* p= with nothing after it is a published record with no key: revoked or never usable.
         Saying "DKIM found" without that distinction would overstate it. */
      const key = (found.match(/\bp\s*=\s*([^;]*)/i) || [])[1] || '';
      dkim.push({ selector: sel, record: found.slice(0, 200), emptyKey: !String(key).trim() });
    }
  });
  return {
    mx: { status: mx.status, ms: mx.ms, hosts: (mx.answers || []).filter((a) => a.type === 15).map((a) => String(a.data || '').replace(/^\d+\s+/, '')).filter((h) => h && h !== '.'),
      nullMx: (mx.answers || []).some((a) => a.type === 15 && String(a.data || '').trim().replace(/^\d+\s+/, '') === '.'),
      http: mx.http || null },
    spf: { status: rootTxt.status, ms: rootTxt.ms, record: spf, present: Boolean(spf) },
    dmarc: { status: dmarc.status, ms: dmarc.ms, record: dmarcTxt, present: Boolean(dmarcTxt), policy },
    dkim: { selectorsChecked: DKIM_SELECTORS, found: dkim, note: dkim.length ? null : 'مفيش سجل DKIM بأي من السيلكتورات اللي اتفحصت. السيلكتور مش منشور في مكان معروف، فغيابه هنا مش دليل إن الدومين مابيعملش DKIM.' },
  };
}

function idvEmailVerdict(syntax, dns) {
  const checks = syntax.checks.slice();
  const push = (id, label, status, detail, source) => checks.push({ id, label, status, detail, source: source || null });
  const mxOk = dns.mx.hosts && dns.mx.hosts.length > 0;
  push('mx', 'سجلات MX', mxOk ? 'pass' : 'fail',
    mxOk
      ? 'الدومين بيستقبل بريد على: ' + dns.mx.hosts.slice(0, 3).join('، ') + '.'
      : (dns.mx.nullMx ? 'الدومين معلن إنه مابيستقبلش بريد خالص (null MX، والسجل "."): ده إعلان صريح، مش غياب سجل.' : 'مفيش سجل MX للدومين، فالدومين مش معدّ لاستقبال بريد.'),
    'DNS · cloudflare-dns.com');
  push('spf', 'SPF', dns.spf.present ? 'pass' : 'fail',
    dns.spf.present ? 'سجل SPF موجود: ' + dns.spf.record : 'مفيش سجل SPF على الدومين. ده معناه إن الدومين مابيعلنش مين مسموح له يبعت باسمه.',
    'DNS TXT · cloudflare-dns.com');
  const p = dns.dmarc.policy;
  push('dmarc', 'DMARC', dns.dmarc.present ? (p === 'none' ? 'warn' : 'pass') : 'fail',
    dns.dmarc.present
      ? 'سجل DMARC موجود وسياسته p=' + (p || 'غير مقروءة') + (p === 'none' ? ': السياسة none معناها إن التقرير بيتبعت بس مفيش حماية فعلية.' : '.') + ' السجل: ' + dns.dmarc.record
      : 'مفيش سجل DMARC، فمفيش سياسة معلنة للبريد المزور باسم الدومين.',
    'DNS TXT على _dmarc · cloudflare-dns.com');
  const liveDkim = dns.dkim.found.filter((d) => !d.emptyKey);
  push('dkim', 'DKIM', liveDkim.length ? 'pass' : dns.dkim.found.length ? 'warn' : 'unknown',
    liveDkim.length
      ? 'سجل DKIM موجود بمفتاح منشور على السيلكتور: ' + liveDkim.map((d) => d.selector).join('، ') + '.'
      : dns.dkim.found.length
        ? 'فيه سجل DKIM منشور على ' + dns.dkim.found.map((d) => d.selector).join('، ') + ' بس المفتاح فاضي (p=)، وده معناه إن المفتاح اتشال أو ملغي، مش إن التوقيع شغال.'
        : dns.dkim.note,
    'DNS TXT على selector._domainkey · cloudflare-dns.com');
  if (syntax.disposable) push('disposable', 'دومين مؤقت', 'warn', 'الدومين ده معروف كدومين بريد مؤقت، والعناوين عليه بتتعمل وتتشال بسرعة.', 'قايمة دومينات مؤقتة شايلها النسخة دي (ناقصة)');

  const failed = checks.filter((c) => c.status === 'fail');
  const unknown = checks.filter((c) => c.status === 'unknown');
  /* a null MX is the domain saying "no mail here": that is a finding, not a conflict */
  const state = dns.mx.nullMx ? 'NOT_DELIVERABLE' : failed.length ? 'MISMATCH_DETECTED' : unknown.length ? 'INSUFFICIENT_EVIDENCE' : 'STRUCTURALLY_VALID';
  return {
    checks,
    state: verifyState(state, {
      reason: dns.mx.nullMx
        ? 'سجل MX للدومين هو "." (null MX)، وده إعلان صريح من الدومين إنه مابيستقبلش بريد. ده مش تعارض بين العنوان والحقائق: العنوان شكله سليم، والدومين نفسه بيقول إنه مابيقبلش رسائل. السجل: 0 . · SPF: ' + (dns.spf.record || 'مفيش') + ' · DMARC: ' + (dns.dmarc.record || 'مفيش')
        : failed.length
          ? 'فيه ' + failed.length + ' فحص فشل: ' + failed.map((c) => c.label).join('، ') + '.'
          : unknown.length
            ? 'الفحوصات اللي اتقالت عدّت، و' + unknown.length + ' فحص مالوش إجابة (' + unknown.map((c) => c.label).join('، ') + ').'
            : 'الفحوصات اللي اتقالت عدّت. وده وصف للدومين، مش إثبات إن الصندوق موجود.',
      source: 'DNS العام · cloudflare-dns.com',
      limits: 'مفيش إرسال رسالة ومفيش استعلام على الصندوق. اللي اتعمل هو قراءة DNS العام بس.',
    }),
  };
}

async function idvEmailReport(input, env, officialDomain) {
  const syntax = idvEmailSyntax(input);
  if (!syntax.domainOk || !syntax.localOk) {
    return {
      kind: 'email',
      address: idvMaskEmail(String(input || '')),
      syntax,
      dns: null,
      checks: syntax.checks,
      state: verifyState('MISMATCH_DETECTED', {
        reason: 'العنوان نفسه مش بصيغة صحيحة، فمفيش فحص DNS يتعمل عليه.',
        source: 'RFC 5321/5322',
        limits: 'مفيش DNS اتعمل لأن العنوان مش صالح.',
      }),
      officialDomainMatch: null,
      limits: [],
    };
  }
  const dns = await idvEmailDns(syntax.domain, env);
  const v = idvEmailVerdict(syntax, dns);
  const official = officialDomain ? String(officialDomain).toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '') : null;
  const match = official
    ? (syntax.domain === official || syntax.domain.endsWith('.' + official)
      ? { status: 'match', detail: 'دومين العنوان هو دومين الموقع الرسمي (' + official + ').' }
      : { status: 'different', detail: 'دومين العنوان (' + syntax.domain + ') مش دومين الموقع الرسمي (' + official + '). وده مش تعارض بالضرورة: ناس بتستخدم بريد شخصي.' })
    : { status: 'unknown', detail: 'مفيش دومين رسمي في التقرير ده نقارن بيه.' };
  return {
    kind: 'email',
    address: idvMaskEmail(String(input || '')),
    syntax,
    dns,
    checks: v.checks,
    state: v.state,
    officialDomainMatch: match,
    honest: [
      'وجود MX معناه إن الدومين بيستقبل بريد. مامعناها إن الصندوق ده موجود ولا إن حد بيقراه.',
      'لو سيرفر قبل رسالة، ده مابيثبتش إن اللي بعت بيملك الحساب.',
    ],
    limits: [
      'كل الفحص ده DNS عام: مفيش رسالة اتبعتت ومفيش صندوق اتسأل.',
      'سيلكتور DKIM مش منشور، فبنفحص سيلكتورات شائعة والغياب هنا مش دليل.',
      'قايمة الدومينات المؤقتة ناقصة، والغياب منها مش دليل إن الدومين مش مؤقت.',
    ],
  };
}

function idvMaskEmail(v) {
  const s = String(v || '');
  const at = s.lastIndexOf('@');
  if (at < 1) return maskDigits(s);
  const local = s.slice(0, at);
  const domain = s.slice(at + 1);
  const shown = local.length <= 2 ? local[0] + '•' : local.slice(0, 2) + '•'.repeat(Math.max(1, local.length - 2));
  return shown + '@' + domain;
}

/* ------------------------------------------------------------------- unified cross-check
   Only conflicts that are actually conflicts. A personal email on another domain is not one; an
   age that contradicts the ID's birth year is. */
function idvCrossCheck(input) {
  const { nationalId, phone, email, claim } = input || {};
  const rows = [];
  const add = (id, label, status, detail) => rows.push({ id, label, status, detail });
  let conflict = false;

  if (nationalId && nationalId.birthDate) {
    const age = nationalId.age;
    add('id_age', 'السن من الرقم القومي', 'pass', 'تاريخ الميلاد في الرقم: ' + nationalId.birthDate + (typeof age === 'number' ? ' (السن ' + age + ' سنة)' : '') + '.');
    if (claim && typeof claim.yearsExperience === 'number' && typeof age === 'number') {
      if (claim.yearsExperience > age - 14) {
        conflict = true;
        add('experience_vs_age', 'خبرة مقابل السن', 'fail',
          'الرقم بيقول السن ' + age + ' سنة، والملف بيقول ' + claim.yearsExperience + ' سنة خبرة. ده تعارض: الخبرة أكبر من السن المتاح للعمل.');
      } else {
        add('experience_vs_age', 'خبرة مقابل السن', 'pass', 'السن (' + age + ') والخبرة (' + claim.yearsExperience + ') ممكنين مع بعض.');
      }
    }
  }
  if (phone && nationalId) {
    add('phone_vs_id', 'التليفون مقابل الرقم القومي', 'unknown', 'مفيش ربط عام بين رقم تليفون ورقم قومي، فمفيش تعارض ومفيش تأكيد يتقال هنا.');
  }
  if (email && phone) {
    add('email_vs_phone', 'البريد مقابل التليفون', 'unknown', 'الاتنين مالهمش علاقة عامة ببعض، فالنتيجة إن الدليل مش كفاية، مش تعارض.');
  }
  if (email && email.officialDomainMatch && email.officialDomainMatch.status === 'different') {
    add('email_domain', 'دومين البريد مقابل الموقع الرسمي', 'warn', email.officialDomainMatch.detail + ' ده مش تعارض.');
  }

  const failed = rows.filter((r) => r.status === 'fail');
  const state = failed.length || conflict ? 'MISMATCH_DETECTED' : rows.some((r) => r.status === 'unknown') ? 'INSUFFICIENT_EVIDENCE' : 'STRUCTURALLY_VALID';
  return {
    rows,
    state: verifyState(state, {
      reason: failed.length ? 'فيه تعارض واضح: ' + failed.map((r) => r.label).join('، ') + '.' : 'مفيش تعارض في اللي اتقارن، وده مش تحقق: مفيش مصدر رسمي اتسأل.',
      source: 'مقارنة داخلية بين الحقول اللي اتقدمت',
      limits: 'بنقارن الحقول اللي عندنا ببعضها بس. مفيش سجل رسمي اتسأل، ومفيش بيانات شخص اتجابت من أي مكان.',
    }),
    notDerivable: [
      'اسم صاحب الرقم أو التليفون مش قابل للاستخراج من الأرقام، ومابنحاولش.',
      'العنوان والسجلات والاتصالات مش موجودة في مصادر عامة، ومابنطلبهاش.',
    ],
  };
}

/* == identity-verification:end == */
