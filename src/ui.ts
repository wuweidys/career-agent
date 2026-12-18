// V5.0 前端视觉与交互脚本。仅负责样式与浏览器端交互，不包含业务逻辑。
// 配色与组件语言来自 Career_Agent_V5 交互原型；数据仍由 web.ts 服务端渲染。

export const styles = `
:root{--deep:#153f35;--green:#2e6954;--soft:#e9f0e8;--ivory:#faf9f5;--line:#dce5dc;--muted:#6b8074;--text:#233a30;--amber:#aa8144;--white:#fff;--shadow:0 12px 32px rgba(24,56,38,.07)}
*{box-sizing:border-box}
body{margin:0;background:var(--ivory);color:var(--text);font:15px/1.65 system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif}
button,textarea,input,select{font:inherit}
button{cursor:pointer}
a{color:inherit}
h2{font-size:23px;line-height:1.35;color:var(--deep);margin:18px 0 10px}
h3{font-size:17px;line-height:1.4;color:var(--deep);margin:22px 0 10px}
p{margin:0 0 10px}
.fact{white-space:pre-wrap;overflow-wrap:anywhere}
.top{position:sticky;top:0;z-index:30;background:rgba(250,249,245,.96);backdrop-filter:blur(12px);border-bottom:1px solid var(--line)}
.top-in{max-width:1170px;margin:auto;min-height:72px;display:flex;align-items:center;gap:20px;padding:0 25px}
.brand{font:750 23px Georgia,serif;letter-spacing:-.9px;color:var(--deep);white-space:nowrap;text-decoration:none}
.brand span{color:#78a88d}
.nav{display:flex;gap:6px;margin-left:auto;align-items:center;flex-wrap:wrap}
.nav a{text-decoration:none;color:#5f7768;padding:10px 12px;border-radius:11px;white-space:nowrap;font-size:14px}
.nav a.active,.nav a:hover{background:var(--soft);color:var(--deep)}
.nav a.active{font-weight:650}
.demo{font-size:11px;border:1px solid #d4ddce;border-radius:99px;padding:5px 10px;color:#5f7467;white-space:nowrap}
.wrap{max-width:1100px;margin:0 auto;padding:34px 24px 80px}
.eyebrow{font-size:11px;letter-spacing:3px;font-weight:750;color:#799c86;margin:0 0 10px;text-transform:uppercase}
.h1{font-size:clamp(29px,4.4vw,46px);line-height:1.24;letter-spacing:-1.5px;color:var(--deep);margin:0 0 12px;font-weight:760}
.lead{color:var(--muted);max-width:700px;margin:0 0 28px}
.page{animation:rise .2s ease}
@keyframes rise{from{opacity:.4;transform:translateY(5px)}to{opacity:1;transform:translateY(0)}}
.card{background:#fff;border:1px solid var(--line);border-radius:18px;padding:25px;box-shadow:var(--shadow)}
.subtle{background:var(--soft);padding:20px 23px;border-radius:16px}
.two{display:grid;grid-template-columns:1fr 1fr;gap:18px}
.three{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
.btn{border:1px solid var(--deep);background:var(--deep);color:white;border-radius:11px;padding:11px 19px;font-weight:650;transition:.15s;display:inline-flex;align-items:center;justify-content:center;gap:8px;text-decoration:none;line-height:1.35;text-align:center}
.btn:hover{background:#24594a;transform:translateY(-1px)}
.btn.alt{background:#fff;color:var(--deep);border-color:#bbd0c1}
.btn.alt:hover{background:var(--soft)}
.btn.ghost{background:transparent;border-color:transparent;color:var(--green)}
.btn.ghost:hover{background:var(--soft)}
.btn.small{font-size:13px;padding:7px 11px}
.btn:disabled{opacity:.42;cursor:not-allowed;transform:none}
.row{display:flex;align-items:center;gap:10px}
.row.wrap-row{flex-wrap:wrap}
.row > form{margin:0}
.between{justify-content:space-between}
.mt{margin-top:18px}
.mb{margin-bottom:18px}
.muted{color:var(--muted);font-size:13px}
.tiny{color:var(--muted);font-size:11px;line-height:1.55}
.small-text{font-size:13px}
.label{font-size:14px;font-weight:700;color:var(--deep);margin:0 0 9px}
.input,textarea,select.input{width:100%;border:1px solid #cfdcd1;background:white;color:var(--text);border-radius:12px;padding:13px;outline:none;resize:vertical}
.input:focus,textarea:focus,select.input:focus{border-color:#68a184;box-shadow:0 0 0 3px #dcefe1}
textarea[readonly]{background:#f7f9f6}
select.input{width:auto;min-width:150px;padding:10px 12px;resize:none}
.pill{display:inline-block;border-radius:99px;background:#e8f0e8;color:#3a7255;padding:4px 11px;font-size:12px;font-weight:650;white-space:nowrap}
.pill.amber{background:#fff3dc;color:#906a32}
.pill.gray{background:#edf0ed;color:#657467}
.pill.danger{background:#fceceb;color:#9b5552}
.line{height:1px;background:var(--line);margin:20px 0}
.tile{cursor:pointer;transition:.15s}
.tile:hover{border-color:#86aa92;transform:translateY(-2px)}
.tile.active{border:2px solid var(--green);background:#f1f8f1}
.tile .ico{font-size:24px;color:var(--green)}
.steps{display:flex;gap:11px;align-items:center;flex-wrap:wrap;margin:15px 0 28px;color:#769080;font-size:12px}
.steps b{font-weight:700;color:var(--green)}
.steps .arrow{color:#b0c3b5}
.crumb{display:inline-block;background:transparent;border:0;padding:0;color:var(--green);font-size:13px;margin-bottom:22px;cursor:pointer;text-decoration:none}
.crumb:hover{text-decoration:underline}
a.link{color:var(--green);text-decoration:underline;text-underline-offset:3px}
.notice{background:#f3f6ec;border:1px solid #dae2d1;border-radius:13px;padding:12px 16px;font-size:13px;color:#637c61}
.notice.warning{background:#fff5e5;border-color:#e9d6ae;color:#876c38}
.notice.error{background:#fff0ee;border-color:#edc7c3;color:#9c544b}
.warning{background:#fff5e5;border:1px solid #e9d6ae;color:#876c38}
.error{background:#fff0ee;border:1px solid #edc7c3;color:#9c544b}
.sample{font-size:12px;color:#8e9e92}
.req-list{display:grid;grid-template-columns:330px minmax(0,1fr);gap:15px;align-items:start}
.req{padding:15px;border-radius:13px;background:#fff;border:1px solid var(--line);text-align:left;width:100%;margin-bottom:9px;font:inherit;color:inherit;transition:.15s}
.req:hover{border-color:#86aa92}
.req.sel{background:#edf5ed;border-color:#83ae8c}
.req p{margin:0 0 6px;font-weight:650;font-size:13px}
.req-pills{display:flex;gap:6px;flex-wrap:wrap}
.detail{min-height:270px}
.detail h3{margin-top:12px;overflow-wrap:anywhere}
.evidence-ref{margin-top:8px}
.chat{display:grid;grid-template-columns:minmax(0,1.7fr) minmax(240px,1fr);gap:17px;align-items:start}
.messages{display:flex;flex-direction:column;gap:12px;min-height:240px;padding:18px;background:#fff;border:1px solid var(--line);border-radius:16px}
.bubbles{display:flex;flex-direction:column;gap:12px}
.bubble{max-width:82%;padding:13px 15px;font-size:14px;border-radius:15px;white-space:pre-wrap;overflow-wrap:anywhere}
.bubble.ai{background:#e8f0e8;align-self:flex-start;border-bottom-left-radius:4px}
.bubble.me{background:var(--deep);color:#fff;align-self:flex-end;border-bottom-right-radius:4px}
.chk{display:flex;align-items:center;gap:8px;font-size:13px;padding:6px 0;cursor:pointer}
.chk input{accent-color:var(--green)}
.checks{display:flex;flex-wrap:wrap;gap:2px 18px;margin-bottom:8px}
.evidence{background:#fff;border:1px solid var(--line);border-radius:13px;padding:15px;margin:9px 0}
.evidence p{margin:9px 0;font-size:14px}
.evidence details{margin:4px 0 2px}
.evidence summary{cursor:pointer}
.side-evidence h3{margin-top:0;color:var(--deep)}
.empty-evidence{margin-top:12px}
.stat{padding:21px;background:#e8f0e8;border-radius:14px}
.stat strong{font-size:30px;display:block;color:var(--deep);line-height:1.3}
.stat span{font-size:13px;color:var(--muted)}
.footer{text-align:center;padding:22px 15px 45px;border-top:1px solid var(--line);font-size:12px;color:#849489}
.footer a{color:#5f7768}
.hidden{display:none!important}
.center{text-align:center}
.hero{padding:46px 0 28px;text-align:center}
.hero .lead{margin:0 auto 34px}
.hero-card{min-height:245px;display:flex;flex-direction:column;align-items:flex-start;text-decoration:none}
.hero-card h2{margin:6px 0 5px;font-size:22px}
.hero-card .btn{margin-top:auto;width:100%}
.desc{font-size:13px;color:var(--muted);margin-bottom:23px}
.dir-card{display:flex;flex-direction:column;align-items:flex-start;text-align:left;width:100%;font:inherit;color:inherit}
.dir-card .ico{font-size:21px;color:var(--green)}
.dir-card h3{margin:6px 0;font-size:17px}
.dir-card .dir-hint{margin-top:auto;padding-top:12px}
.direction-detail h2{margin:8px 0 12px}
.direction-detail .subtle{font-size:14px}
.group summary{cursor:pointer}
.sum-title{font-weight:700;color:var(--deep);font-size:15px}
.sum-row{display:inline-flex;align-items:center;gap:10px;flex-wrap:wrap;max-width:100%}
.group-title{font-weight:700;color:var(--deep);overflow-wrap:anywhere}
.order-hint{background:var(--soft);border-radius:10px;padding:8px 11px;margin:6px 0 10px;color:#4f6c5c}
.save-state.dirty{color:#906a32}
.upload-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.upload-btn{position:relative;display:inline-flex;align-items:center;justify-content:center;gap:8px;border:1px solid #bbd0c1;background:#fff;color:var(--deep);border-radius:11px;padding:9px 15px;font-weight:650;font-size:14px;cursor:pointer;transition:.15s;overflow:hidden}
.upload-btn:hover{background:var(--soft)}
.upload-btn input{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;font-size:0}
.upload-btn:focus-within,.btn:focus-visible,a:focus-visible,summary:focus-visible{outline:3px solid #7ba48c;outline-offset:2px}
.upload-btn.big{padding:12px 20px}
.pdf-page{margin-bottom:12px}
.draft-row{margin-bottom:9px}
.inline-actions{gap:4px}
#toast{position:fixed;right:20px;bottom:22px;z-index:60;background:var(--deep);color:#fff;border-radius:12px;padding:12px 18px;box-shadow:0 10px 30px #0002;opacity:0;pointer-events:none;transition:opacity .2s;max-width:calc(100vw - 40px)}
#toast.show{opacity:1}
.modalback,.loadingback{position:fixed;inset:0;z-index:99;display:none;align-items:center;justify-content:center;padding:20px}
.modalback{background:#142b22a6}
.modalback.show{display:flex}
.modal{max-width:490px;width:100%;background:white;padding:28px;border-radius:17px;box-shadow:0 20px 70px #0003}
.modal h3{margin-top:0;color:var(--deep)}
.loadingback{z-index:120;background:rgba(250,249,245,.8);backdrop-filter:blur(2px)}
.loadingback.show{display:flex}
.loading-box{display:flex;align-items:center;gap:12px;background:#fff;border:1px solid var(--line);border-radius:14px;padding:18px 24px;box-shadow:var(--shadow);color:var(--deep);font-weight:650;font-size:14px}
.spinner{width:20px;height:20px;border:3px solid #cfe0d6;border-top-color:var(--green);border-radius:50%;animation:spin .8s linear infinite;flex:none}
@keyframes spin{to{transform:rotate(360deg)}}
@keyframes flashRing{0%{box-shadow:0 0 0 4px rgba(21,63,53,.4)}100%{box-shadow:0 0 0 0 rgba(21,63,53,0)}}
.flash{animation:flashRing 1.5s ease-out;border-radius:14px}
details summary{color:inherit}
@media(max-width:860px){
.top-in{padding:10px 15px;flex-wrap:wrap;gap:9px;min-height:0}
.brand{font-size:20px}
.nav{order:3;width:100%;justify-content:space-between;overflow:auto;flex-wrap:nowrap;gap:2px;margin-left:0}
.nav a{font-size:12px;padding:7px 8px}
.demo{margin-left:auto}
.wrap{padding:23px 15px 60px}
.two,.three,.chat,.req-list{grid-template-columns:1fr}
.card{padding:18px}
.subtle{padding:16px}
.hero{padding:22px 0}
.hero-card{min-height:185px}
.h1{font-size:30px}
.bubble{max-width:92%}
.req{margin-bottom:7px}
.detail{min-height:0}
}
`;

export const clientScript = String.raw`
(function(){
  var $ = function(s, r){ return (r || document).querySelector(s); };
  var $$ = function(s, r){ return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var toastTimer = null;
  function toast(msg){
    var t = $('#toast'); if(!t) return;
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(function(){ t.classList.remove('show'); }, 2700);
  }
  var modalAction = null;
  function closeModal(){
    var w = $('#modalWrap'); if(w) w.classList.remove('show');
    modalAction = null;
  }
  function confirmAction(title, msg, onOk){
    var w = $('#modalWrap'); if(!w){ onOk(); return; }
    $('#modalTitle').textContent = title || '请确认';
    $('#modalText').textContent = msg || '';
    modalAction = onOk; w.classList.add('show');
    var ok = $('#modalOK'); if(ok) ok.focus();
  }
  var submitting = false;
  // 原地操作（带 data-keep 的表单）在 303 重载后保留滚动位置与操作卡片的视口位置
  var POS_KEY = 'ca:pos:v1';
  function nearestAnchorId(form){
    var explicit = form.getAttribute('data-anchor');
    if(explicit){
      var e = document.getElementById(explicit.replace(/^#/, ''));
      if(e) return e.id;
    }
    var el = form;
    while(el && el !== document.body && el.nodeType === 1){
      if(el.id) return el.id;
      el = el.parentElement;
    }
    return null;
  }
  function rememberPosition(form){
    if(!form.hasAttribute('data-keep')) return;
    var state = {path: location.pathname, y: window.pageYOffset, anchorId: nearestAnchorId(form), rel: null, open: [], ts: Date.now()};
    if(state.anchorId){
      var a = document.getElementById(state.anchorId);
      if(a) state.rel = a.getBoundingClientRect().top;
    }
    $$('details[id]').forEach(function(d){ if(d.open) state.open.push(d.id); });
    try { sessionStorage.setItem(POS_KEY, JSON.stringify(state)); } catch(_e){}
  }
  function restorePosition(){
    var saved = null;
    try {
      var raw = sessionStorage.getItem(POS_KEY);
      if(raw){
        sessionStorage.removeItem(POS_KEY);
        var s = JSON.parse(raw);
        if(s && s.path === location.pathname && Date.now() - s.ts < 20000) saved = s;
      }
    } catch(_e){}
    if(!saved) return;
    if('scrollRestoration' in history) history.scrollRestoration = 'manual';
    (saved.open || []).forEach(function(id){
      var d = document.getElementById(id);
      if(d && d.tagName === 'DETAILS') d.open = true;
    });
    function apply(){
      var anchor = saved.anchorId ? document.getElementById(saved.anchorId) : null;
      var y = saved.y || 0;
      if(anchor && typeof saved.rel === 'number'){
        y = anchor.getBoundingClientRect().top + window.pageYOffset - saved.rel;
      }
      var max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      window.scrollTo(0, Math.min(Math.max(0, y), max));
      return anchor;
    }
    var anchor = apply();
    requestAnimationFrame(function(){ apply(); });
    window.addEventListener('load', function(){
      apply();
      setTimeout(function(){ if('scrollRestoration' in history) history.scrollRestoration = 'auto'; }, 300);
    });
    if(anchor){
      var flashEl = anchor.closest('.card, .evidence') || anchor;
      flashEl.classList.add('flash');
      setTimeout(function(){ flashEl.classList.remove('flash'); }, 1700);
    }
    hideLoading();
  }
  function showLoading(text){
    var w = $('#loadingWrap'); if(!w) return;
    var label = $('#loadingText'); if(label) label.textContent = text || '正在处理，请稍候…';
    w.classList.add('show');
  }
  function hideLoading(){
    var w = $('#loadingWrap'); if(w) w.classList.remove('show');
    submitting = false;
  }
  window.addEventListener('pageshow', function(){ hideLoading(); });

  document.addEventListener('submit', function(e){
    var form = e.target;
    if(!form || form.tagName !== 'FORM') return;
    if(submitting){ e.preventDefault(); return; }
    var title = form.getAttribute('data-confirm-title');
    if(title && form.getAttribute('data-confirmed') !== '1'){
      e.preventDefault();
      confirmAction(title, form.getAttribute('data-confirm-text') || '', function(){
        form.setAttribute('data-confirmed', '1');
        submitting = true;
        rememberPosition(form);
        showLoading(form.getAttribute('data-loading') || '正在处理，请稍候…');
        form.submit();
      });
      return;
    }
    submitting = true;
    rememberPosition(form);
    showLoading(form.getAttribute('data-loading') || '正在处理，请稍候…');
  });

  var okBtn = $('#modalOK');
  if(okBtn) okBtn.addEventListener('click', function(){ var act = modalAction; closeModal(); if(act) act(); });
  var cancelBtn = $('#modalCancel');
  if(cancelBtn) cancelBtn.addEventListener('click', closeModal);
  var modalBack = $('#modalWrap');
  if(modalBack) modalBack.addEventListener('click', function(e){ if(e.target === modalBack) closeModal(); });
  document.addEventListener('keydown', function(e){
    if(e.key === 'Escape'){ var w = $('#modalWrap'); if(w && w.classList.contains('show')) closeModal(); }
  });

  // 探索经历输入：字数统计、主按钮启用态
  function syncExplore(ta){
    var lenId = ta.getAttribute('data-counter');
    if(lenId){ var el = document.getElementById(lenId); if(el) el.textContent = String(ta.value.length); }
    var submitId = ta.getAttribute('data-submit');
    if(submitId){ var b = document.getElementById(submitId); if(b) b.disabled = !ta.value.trim(); }
  }
  $$('textarea[data-counter]').forEach(function(ta){
    ta.addEventListener('input', function(){ syncExplore(ta); });
    syncExplore(ta);
  });
  function appendTag(btn, text){
    var form = btn.closest('form'); if(!form) return;
    var ta = form.querySelector('textarea[name="fact"]'); if(!ta) return;
    ta.value = (ta.value.replace(/\s+$/, '') ? ta.value.replace(/\s+$/, '') + '\n' : '') + text;
    syncExplore(ta); ta.focus();
    try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch(_e){}
  }
  function openAdd(){
    var b = document.getElementById('addBox'); if(!b) return;
    b.open = true; b.scrollIntoView({behavior:'smooth', block:'center'});
    var t = b.querySelector('textarea'); if(t) setTimeout(function(){ t.focus(); }, 200);
  }
  function openSupplement(){
    var d = document.getElementById('supplement'); if(!d) return;
    d.open = true; d.scrollIntoView({behavior:'smooth', block:'start'});
    var ta = d.querySelector('textarea'); if(ta) setTimeout(function(){ try { ta.focus({preventScroll:true}); } catch(_e){ ta.focus(); } }, 250);
  }

  // 职业方向卡片：同页展开唯一详情
  $$('.dir-card').forEach(function(btn){
    btn.addEventListener('click', function(){
      var i = btn.getAttribute('data-dir');
      $$('.dir-card').forEach(function(b){
        var on = b === btn;
        b.classList.toggle('active', on);
        b.setAttribute('aria-expanded', String(on));
        var hint = b.querySelector('.dir-hint');
        if(hint) hint.textContent = on ? '✓ 正在查看' : '查看推荐线索 →';
      });
      $$('.direction-detail').forEach(function(d){ d.hidden = d.id !== 'direction-' + i; });
      var detail = document.getElementById('direction-' + i);
      if(detail) detail.scrollIntoView({behavior:'smooth', block:'nearest'});
    });
  });

  // 岗位要求卡片：左侧选择，右侧显示证据详情
  $$('.req').forEach(function(btn){
    btn.addEventListener('click', function(){
      var i = btn.getAttribute('data-req');
      $$('.req').forEach(function(b){
        var on = b === btn;
        b.classList.toggle('sel', on);
        b.setAttribute('aria-expanded', String(on));
      });
      $$('.req-details .detail').forEach(function(d){ d.classList.toggle('hidden', d.id !== 'req-detail-' + i); });
    });
  });

  // 示例 JD 仅填充输入框，分析与匹配仍走真实流程 / 当前模型模式
  var DEMO_JD = '协助进行活动预算编制、费用记录与核对\n使用 Excel 整理业务数据并制作基础报表\n协助处理票据登记与费用报销\n具有财务或相关项目实践经验，工作认真细致';
  var DEMO_EXP = '我在学校运动会中负责活动经费管理和物资采购，预算为3000元，实际支出2400元；我还参与了票据核对和活动协调。';
  var fill = document.getElementById('fillJD');
  if(fill){
    fill.addEventListener('click', function(){
      var jd = document.getElementById('jd');
      var exp = document.getElementById('experience');
      if(jd) jd.value = DEMO_JD;
      var filledExp = false;
      if(exp && !exp.value.trim() && fill.getAttribute('data-has-evidence') === '0'){ exp.value = DEMO_EXP; filledExp = true; }
      toast(filledExp ? '已填入示例 JD 与示例经历，可自行修改' : '已填入示例 JD，可自行修改');
    });
  }

  // 简历要点：未保存时禁用“核对无误”，未修改时不启用“保存修改”，把两步顺序显式化
  $$('textarea[data-saved]').forEach(function(ta){
    var form = ta.closest('form'); if(!form) return;
    var review = form.querySelector('button[value="review"]');
    var save = form.querySelector('button[value="edit"]');
    var state = form.querySelector('.save-state');
    function sync(){
      var dirty = ta.value !== ta.getAttribute('data-saved');
      var empty = !ta.value.trim();
      if(review) review.disabled = dirty || empty;
      if(save) save.disabled = !dirty || empty;
      if(state){
        state.textContent = dirty ? '● 有未保存的修改：请先点「保存修改」，再点「核对无误」' : (ta.getAttribute('data-reviewed') === '0' && !empty ? '已保存：请点「核对无误」完成复核' : '');
        state.classList.toggle('dirty', dirty);
      }
    }
    ta.addEventListener('input', sync);
    sync();
  });

  var copyBtn = document.getElementById('copy-resume');
  if(copyBtn){
    copyBtn.addEventListener('click', async function(){
      var field = document.getElementById('resume-copy');
      var status = document.getElementById('copy-status');
      if(!field) return;
      try {
        await navigator.clipboard.writeText(field.value);
        if(status) status.textContent = '已复制';
        toast('已复制已核对文本');
      } catch(err){
        field.focus(); field.select();
        try { field.setSelectionRange(0, field.value.length); } catch(_e){}
        if(status) status.textContent = '文本已选中，按 Ctrl+C 复制。';
        toast('已选中文本，请按 Ctrl+C 复制');
      }
    });
  }

  async function uploadPDF(input){
    var file = input.files && input.files[0]; if(!file) return;
    var row = input.closest('.upload-row');
    var status = row ? row.querySelector('.upload-status') : null;
    if(file.size > 10485760){
      if(status) status.textContent = '文件超过 10 MB';
      input.value = ''; return;
    }
    if(status) status.textContent = '正在解析…';
    showLoading('正在解析 PDF，请稍候…');
    try {
      var r = await fetch('/pdf/upload', {method:'POST', headers:{'Content-Type':'application/pdf', 'X-File-Name': encodeURIComponent(file.name)}, body:file});
      if(!r.ok){ var message = await r.text(); throw new Error(message || 'PDF 解析失败'); }
      location.href = '/pdf';
    } catch(err){
      hideLoading();
      if(status) status.textContent = err && err.message ? err.message : 'PDF 解析失败';
      input.value = '';
    }
  }

  restorePosition();

  window.toast = toast;
  window.confirmAction = confirmAction;
  window.appendTag = appendTag;
  window.openSupplement = openSupplement;
  window.openAdd = openAdd;
  window.uploadPDF = uploadPDF;
})();
`;
