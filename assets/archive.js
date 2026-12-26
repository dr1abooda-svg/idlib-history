'use strict';

const one = (selector, root = document) => root.querySelector(selector);
const all = (selector, root = document) => [...root.querySelectorAll(selector)];
const number = (value) => new Intl.NumberFormat('ar-SY').format(value);
const url = () => new URL(location.href);
const markReady = () => { document.documentElement.dataset.ready = 'true'; };

function normalize(value) {
  return (value ?? '').normalize('NFKD').toLowerCase()
    .replace(/[\p{M}ـ]/gu, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/[٠-٩۰-۹]/g, (digit) => '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹'.indexOf(digit) % 10)
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function setUrl(params) {
  const current = url();
  current.search = params.toString();
  history.replaceState(history.state, '', current);
}

function syncForm(form) {
  const params = url().searchParams;
  for (const control of form.elements) {
    if (!control.name) continue;
    if (control.type === 'checkbox') control.checked = params.has(control.name);
    else control.value = params.get(control.name) ?? '';
  }
}

function formParams(form) {
  const params = new URLSearchParams();
  for (const [key,value] of new FormData(form)) {
    if (String(value).trim()) params.set(key,String(value).trim());
  }
  return params;
}

function stored(key, fallback, session = false) {
  try {
    return JSON.parse((session ? sessionStorage : localStorage).getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function store(key, value, session = false) {
  try {
    (session ? sessionStorage : localStorage).setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

const searchKey = 'idlib.search-return.v1';
const atlasKey = 'idlib.atlas-return.v2';
const savedKey = 'idlib.saved.v1';

function enableSearch() {
  const form = one('[data-search]');
  if (!form) return;
  const container = one('[data-results]');
  const status = one('[data-search-count]');
  const rows = all('[data-result]',container).map((element, position) => ({
    element, position, title:normalize(element.dataset.title), variants:normalize(element.dataset.variants),
    explicit:normalize(element.dataset.explicit), context:normalize(element.dataset.context),
  }));

  function update() {
    const data = formParams(form);
    setUrl(data);
    const q = normalize(data.get('q'));
    const words = q.split(' ').filter(Boolean);
    const exact = data.has('exact');
    const matches = (value) => exact ? (' '+value+' ').includes(' '+q+' ') : words.every(word=>value.includes(word));
    const accepted = [];
    for (const row of rows) {
      const {element, title, variants, explicit, context} = row;
      const {kind,period,axis,place,trade} = element.dataset;
      const passes = [['kind',kind],['period',period],['axis',axis]]
        .every(([key,value]) => !data.has(key) || data.get(key) === value);
      const matchesPlace = !data.has('place') || place.split(' ').includes(data.get('place'));
      const matchesTrade = !data.has('trade') || trade.split(' ').includes(data.get('trade'));
      const found = [
        [title, 'في العنوان', 5], [variants, 'في صيغ الاسم المفهرسة', 3],
        [explicit, 'في المتن أو وصف الشاهد', 4], [context, 'بصلة مع الموضع', 1],
      ].filter(([value]) => q && matches(value)).sort((a,b)=>b[2]-a[2])[0];
      element.hidden = !passes || !matchesPlace || !matchesTrade || (q && !found);
      if (!element.hidden) {
        const label = found?.[1] ?? '';
        one('[data-match]',element).textContent = label ? ' · '+label : '';
        accepted.push({row, rank: title === q ? 6 : found?.[2] ?? 0});
      }
    }
    accepted.sort((a,b)=>b.rank-a.rank || a.row.position-b.row.position)
      .forEach(({row})=>container.append(row.element));
    status.textContent = accepted.length ? number(accepted.length)+' من موادّ الأرشيف' : 'لم نجد مادّة بهذه الصيغة. جرّب اسمًا أقصر أو امسح المرشّحات.';
  }

  form.addEventListener('submit', (event)=>{ event.preventDefault(); update(); });
  form.addEventListener('change', (event)=>{ if(event.target.name!=='q') update(); });
  one('[data-clear]',form).addEventListener('click',()=>{ form.reset(); update(); form.q.focus(); });
  container.addEventListener('click',(event)=>{
    if (event.target.closest('a')) store(searchKey,{path:'search.html'+location.search,scroll:scrollY},true);
  });
  syncForm(form);
  update();

  const previous = stored(searchKey, null, true);
  if (previous?.path === 'search.html'+location.search && previous.scroll > 0) {
    requestAnimationFrame(()=>scrollTo(0,previous.scroll));
  }
}

function enableReturn() {
  const previousSearch = stored(searchKey,null,true);
  const previousAtlas = stored(atlasKey,null,true);
  const setReturn = (selector,path)=>all(selector).forEach(anchor=>{
    anchor.href=path;
    anchor.hidden=false;
  });
  if (/^search\.html(?:\?|$)/.test(previousSearch?.path ?? '')) setReturn('[data-return]',previousSearch.path);
  if (!one('[data-atlas]') && /^atlas\.html(?:[?#]|$)/.test(previousAtlas?.path ?? '')) {
    setReturn('[data-atlas-return]',previousAtlas.path);
  }
}

function enableAtlas() {
  const form = one('[data-atlas]');
  if (!form) return;
  const events = all('[data-event]');
  const places = all('[data-place-card]');
  const layerPoints = all('[data-atlas-mark]');
  const plot = one('.plot');
  const status = one('[data-atlas-count]');
  const view = one('.atlas-viewport');
  const timeline = one('.timeline');
  const noPoints = one('[data-atlas-no-points]');
  const undatedSection = one('#undated-events');
  const undatedEvents = all('[data-event]',undatedSection);
  const atlasPath = ()=>'atlas.html'+location.search+location.hash;

  function update() {
    const params = formParams(form);
    const from = Number(params.get('from') ?? 0);
    const until = Number(params.get('until') ?? 9999);
    if (from > until) {
      status.textContent = 'اجعل سنة البداية قبل سنة النهاية.';
      return;
    }
    const activeLayer = params.get('layer');
    const activePlace = params.get('place');
    const allowed = new Set();
    for (const card of places) {
      const id = card.dataset.placeCard;
      const layerMatches = !activeLayer || card.dataset.layer===activeLayer || card.dataset.themes.split(' ').includes(activeLayer);
      card.hidden = !layerMatches || Boolean(activePlace && id!==activePlace);
      if (!card.hidden) allowed.add(id);
    }
    for (const dot of layerPoints) {
      dot.hidden = !allowed.has(dot.dataset.atlasMark);
    }
    noPoints.hidden = layerPoints.some(dot=>!dot.hidden);
    let count = 0;
    let undatedCount = 0;
    for (const event of events) {
      const data = event.dataset;
      const locationMatches = (!activeLayer && !activePlace) || data.place.split(' ').some(p=>allowed.has(p));
      const dated = data.start!=='';
      event.hidden = !locationMatches || (dated && (Number(data.start)>until || Number(data.end)<from));
      if (!event.hidden && dated) count++;
      if (!event.hidden && !dated) undatedCount++;
    }
    undatedSection.hidden = !undatedEvents.some(event=>!event.hidden);
    status.textContent = 'المواضع المطابقة '+number(allowed.size)+' · الأحداث المؤرّخة '+number(count)+' · أخبار بلا تاريخ محدّد '+number(undatedCount);
    params.set('zoom', String(level));
    setUrl(params);
  }

  let level = Math.max(1,Math.min(2,Number(url().searchParams.get('zoom'))||1));
  const zoom = ()=>plot.style.setProperty('--zoom',String(level));
  syncForm(form);
  zoom();
  update();
  const previous = stored(atlasKey,null,true);
  if (previous?.path===atlasPath()) requestAnimationFrame(()=>{
    view.scrollLeft=previous.left;
    view.scrollTop=previous.top;
    timeline.scrollTop=previous.timeline ?? 0;
    scrollTo(0,previous.scroll);
  });
  one('main').addEventListener('click',event=>{
    const link = event.target.closest('a');
    if (!link) return;
    const destination = new URL(link.href,location.href);
    const record = /\/(?:study-[a-z0-9-]+|source-[a-z0-9-]+|documents|maps-compare)\.html$/.test(destination.pathname);
    if (destination.origin===location.origin && record) {
      store(atlasKey,{path:atlasPath(),left:view.scrollLeft,top:view.scrollTop,timeline:timeline.scrollTop,scroll:scrollY},true);
    }
  });
  form.addEventListener('submit',(event)=>{ event.preventDefault(); update(); });
  all('[data-zoom]').forEach(button=>button.addEventListener('click',()=>{
    level=Math.max(1,Math.min(2,level+Number(button.dataset.zoom)*.25));
    zoom();
    update();
  }));
}

function statusRegion() {
  let status = one('[data-page-status]');
  if (!status) {
    status = document.createElement('div');
    status.dataset.pageStatus = '';
    status.setAttribute('role','status');
    one('main').append(status);
  }
  return status;
}

function savedStudies() {
  const values = stored(savedKey, []);
  return Array.isArray(values) ? values.filter(value=>typeof value==='string') : [];
}

function enableSaved() {
  const bookmarks = all('[data-bookmark]');
  const cards = all('[data-saved-id]');
  const empty = one('[data-empty]');
  function show() {
    const saved = new Set(savedStudies());
    for (const button of bookmarks) {
      const isSaved = saved.has(button.dataset.bookmark);
      button.setAttribute('aria-pressed', String(isSaved));
      button.textContent = isSaved ? 'أزل من المحفوظات' : 'احفظ الدراسة';
    }
    for (const card of cards) card.hidden = !saved.has(card.dataset.savedId);
    if (empty) empty.hidden = cards.some(card=>!card.hidden);
  }
  for (const button of [...bookmarks,...all('[data-remove]')]) {
    button.addEventListener('click',()=>{
      const saved = new Set(savedStudies());
      const id = button.dataset.bookmark ?? button.dataset.remove;
      if (saved.has(id)) saved.delete(id); else saved.add(id);
      if (!store(savedKey,[...saved])) statusRegion().textContent='تعذّر الوصول إلى المحفوظات في هذا المتصفّح.';
      show();
    });
  }
  show();
}

async function copyText(text, target) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    target.focus();
    target.select();
    return false;
  }
}

function enableCitations() {
  all('[data-cite]').forEach(button=>button.addEventListener('click',async()=>{
    let field=one('textarea[data-citation]',button.parentElement);
    if (!field) {
      field=document.createElement('textarea');
      field.readOnly=true;
      field.hidden=true;
      field.dataset.citation='';
      field.setAttribute('aria-label','الإحالة الجاهزة للنسخ');
      button.after(field);
    }
    field.value=button.dataset.cite;
    field.hidden=false;
    if (await copyText(field.value,field)) {
      field.hidden=true;
      statusRegion().textContent='نُسخت الإحالة.';
    } else {
      statusRegion().textContent='حدّدنا نصّ الإحالة. يمكنك نسخه يدويًّا.';
    }
  }));
}

function enableDraft() {
  const form = one('[data-draft]');
  if (!form) return;
  const dataFields = ['type','title','note','evidence','where','link','rights','credit'];
  const labels = ['نوع المساهمة','العنوان','التفصيل','المصدر وموضع الشاهد','المكان أو التاريخ','الرابط','صاحب الحق وشروط العرض','الاسم المختار'];
  const permissions = [['review','المراجعة الخاصّة'],['keep','الحفظ'],['publish','العرض']];
  const hints = {
    'تصحيح':'اذكر العبارة المقصودة والبديل وموضع شاهده.',
    'معلومة أو رابط مرجع':'اذكر اسم المصدر وصفحته أو رقم حفظه.',
    'تعليق':'بيّن موضع الملاحظة وصلتها بالمادّة.',
    'صورة':'اكتب وصف الصورة وزمنها ونسبتها، وأدرج رابطًا عامًا إن وجد.',
    'وثيقة':'اذكر نوع الوثيقة والجهة الحافظة ورقم القيد أو الورقة.',
  };
  const status = one('[data-draft-status]');
  const output = one('[data-draft-output]');
  const copy = one('[data-copy-draft]');
  const target = form.elements.target;
  let destination='';
  try { destination=decodeURIComponent(location.hash.slice(1)); } catch { /* leave blank */ }
  if (/^(?:study-[a-z0-9-]+|family-research-[a-z0-9-]+|questions|documents)\.html#[a-z0-9-]+$/.test(destination)) target.value=new URL(destination,location.href).href;
  const activeTarget = target.value;
  const text = one('[data-draft-text]');
  const hint = ()=>one('[data-draft-hint]').textContent=hints[form.elements.type.value];

  form.addEventListener('submit', (event)=>{
    event.preventDefault();
    const fields = new FormData(form);
    const result = ['مسودّة مساهمة في أرشيف إدلب', 'الإصدار '+form.dataset.edition];
    if (activeTarget) result.push('موضع المساهمة — '+activeTarget);
    for (const [i,key] of dataFields.entries()) {
      const value = String(fields.get(key) ?? '').trim();
      if (value) result.push(labels[i]+' — '+value);
    }
    for (const [key,label] of permissions) result.push('إذن '+label+' — '+(fields.has(key)?'مذكور':'غير مذكور'));
    text.value=result.join('\n\n');
    output.hidden=false;
    status.textContent='المسودّة جاهزة للنسخ.';
    copy.focus();
  });

  form.addEventListener('change',(event)=>{ if (event.target.name==='type') hint(); });
  form.addEventListener('input',()=>{ if(!output.hidden) { output.hidden=true; text.value=''; status.textContent='أعدّ المسودّة لإدراج التغييرات.'; } });
  form.addEventListener('reset',()=>{
    output.hidden=true;
    text.value='';
    status.textContent='مُسحت الحقول.';
    queueMicrotask(()=>{target.value=activeTarget;hint();});
  });
  copy.addEventListener('click',async()=>{
    status.textContent=(await copyText(text.value,text))?'نُسخت المسودّة.':'حدّدنا نصّ المسودّة. يمكنك نسخه يدويًّا.';
  });
  one('[data-draft-fields]').disabled=false;
  hint();
}

enableSearch();
enableReturn();
enableAtlas();
enableSaved();
enableCitations();
enableDraft();
markReady();

