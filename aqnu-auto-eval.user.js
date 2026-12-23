// ==UserScript==
// @name         AQNU 教务评教一键助手
// @namespace    https://github.com/MashiroKanon15684/aqnu-auto-eval
// @version      1.0.5
// @description  安庆师范大学教务评教辅助：详情页可选「满分 / 低分」档位一键提交，按任务评教页支持一键全部满分（自带限速与限流重试）。复用当前页面登录态，不读取、不保存账号密码。
// @author       MashiroKanon15684
// @license      MIT
// @match        https://jwxt.aqnu.edu.cn/evaluation-student-frontend/*
// @run-at       document-end
// @grant        none
// @homepageURL  https://github.com/MashiroKanon15684/aqnu-auto-eval
// @supportURL   https://github.com/MashiroKanon15684/aqnu-auto-eval/issues
// @updateURL    https://raw.githubusercontent.com/MashiroKanon15684/aqnu-auto-eval/main/aqnu-auto-eval.user.js
// @downloadURL  https://raw.githubusercontent.com/MashiroKanon15684/aqnu-auto-eval/main/aqnu-auto-eval.user.js
// ==/UserScript==

(function () {
  'use strict';

  // 重复粘贴时清理旧实例
  if (window.__AQNU_AUTO_EVAL__ && typeof window.__AQNU_AUTO_EVAL__.destroy === 'function') {
    try { window.__AQNU_AUTO_EVAL__.destroy(); } catch (e) {}
  }

  var BASE = location.origin + '/evaluation-student-backend/api/v1';

  var PRESET = {
    full: { label: '满分（五星 / 非常满意）', text: '夯爆了' },
    low:  { label: '低分（半星 / 非常不满意）', text: '拉完了' }
  };

  // 批量提交的限速配置：每个任务之间间隔 7 秒；触发「访问太过频繁」时按下面时长依次等待重试
  var SUBMIT_GAP_MS = 7000;
  var RETRY_WAITS = [10000, 20000, 40000, 60000];

  // ---------- 通用工具 ----------

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function getToken() {
    // 该前端用 js-cookie 读写 token：document.cookie 里的 student_evaluation_token（不是 localStorage）
    try {
      var m = document.cookie.match(/(?:^|;\s*)student_evaluation_token=([^;]*)/);
      if (m && m[1]) return decodeURIComponent(m[1]);
    } catch (e) {}
    try { return localStorage.getItem('student_evaluation_token') || ''; } catch (e) { return ''; }
  }

  function parseRoute() {
    var h = location.hash || '';
    var m = h.match(/#\/tSurvey\/(\d+)(?:[/?]|$)/);
    if (m) return { name: 'tSurvey', id: m[1] };
    if (/#\/byTask(?:[/?]|$)/.test(h)) return { name: 'byTask' };
    return { name: 'other' };
  }

  // 路由里的 taskId 等参数不会写进 URL，只能从 Vue 实例的 $route.params 取（取不到就走任务列表匹配）
  function getRouteParams() {
    var els = [document.querySelector('#app_in'), document.querySelector('#app'), document.querySelector('.el-tabs')];
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (el && el.__vue__) {
        try {
          var vm = el.__vue__;
          while (vm && !vm.$route) vm = vm.$parent;
          if (vm && vm.$route && vm.$route.params) return vm.$route.params;
        } catch (e) {}
      }
    }
    return {};
  }

  function surveyIdOf(t) {
    if (!t) return null;
    if (t.survey && t.survey.id != null) return t.survey.id;
    if (t.surveyId != null) return t.surveyId;
    return null;
  }

  function taskAvailable(t) {
    // 与原页面按钮的禁用条件一致：submitted 或 !timeLimit 都不可评
    return !!t && !t.submitDateTime && !t.submitted && !!t.timeLimit;
  }

  function taskLabelFor(t) {
    if (!t) return '';
    var lesson = '';
    if (t.lesson) {
      lesson = t.lesson.nameZh || (t.lesson.course && t.lesson.course.nameZh) || t.lesson.code || '';
    }
    var person = '';
    if (t.person) person = t.person.nameZh || t.person.name || '';
    var typeMap = { MAJOR: '主讲', MINOR: '助讲', ASSISTANT: '助理' };
    var type = (t.evaluatedTeacherType && typeMap[t.evaluatedTeacherType]) ? '（' + typeMap[t.evaluatedTeacherType] + '）' : '';
    var surveyName = t.surveyName || (t.survey && t.survey.nameZh) || '';
    var s = [lesson, person ? person + type : '', surveyName].filter(Boolean).join(' · ');
    return s || ('任务 #' + t.id);
  }

  // ---------- 接口 ----------

  async function api(path, options) {
    options = options || {};
    var headers = {};
    var token = getToken();
    if (token) headers['Authorization'] = token;
    if (options.headers) {
      Object.keys(options.headers).forEach(function (k) { headers[k] = options.headers[k]; });
    }

    var res;
    try {
      res = await fetch(BASE + path, {
        method: options.method || 'GET',
        headers: headers,
        body: options.body,
        credentials: 'include'
      });
    } catch (e) {
      throw new Error('网络请求失败：' + (e.message || e));
    }

    var json = null;
    try { json = await res.json(); } catch (e) {}

    if (res.status === 401) throw new Error('登录状态已失效，请重新登录后刷新页面');
    if (!res.ok) throw new Error((json && (json.message || json.msg)) || ('请求失败 HTTP ' + res.status));
    // 该系统的约定：result 为真表示业务失败（前端 axios 拦截器同样判断）
    if (json && json.result) throw new Error(json.message || json.msg || '接口返回失败');
    return json;
  }

  async function getSemesterId() {
    var cached = Number(localStorage.getItem('currentSemester'));
    if (cached) return cached;
    var res = await api('/evaluation/base/current-semester');
    var d = res && res.data;
    var id = d && typeof d === 'object' ? d.id : d;
    if (id == null) throw new Error('无法获取当前学期');
    return id;
  }

  async function getTasks(semesterId) {
    var res = await api('/student/summative-evaluation/task/semester/' + encodeURIComponent(semesterId));
    return (res && Array.isArray(res.data)) ? res.data : [];
  }

  var surveyCache = new Map();

  async function fetchSurvey(surveyId) {
    var key = String(surveyId);
    if (surveyCache.has(key)) return surveyCache.get(key);
    var res = await api('/evaluation/survey/' + encodeURIComponent(key));
    var data = res && res.data;
    if (!data) throw new Error('问卷数据为空（问卷 ' + key + '）');
    surveyCache.set(key, data);
    return data;
  }

  async function submitEvaluation(taskId, surveyId, survey, mode) {
    var answers = buildAnswers(survey, mode);
    var fd = buildFormData(survey, surveyId, taskId, answers);
    return api('/student/summative-evaluation/result', { method: 'POST', body: fd });
  }

  function isRateLimitError(e) {
    return /频繁|太快|休息|稍后|限流|次数|429|too many/i.test(String(e && e.message ? e.message : e));
  }

  // 提交并按需重试：遇到服务器「访问太过频繁」提示时等待后重试
  async function submitWithRetry(taskId, surveyId, survey, mode, onWait) {
    for (var attempt = 0; attempt <= RETRY_WAITS.length; attempt++) {
      try {
        return await submitEvaluation(taskId, surveyId, survey, mode);
      } catch (e) {
        if (attempt < RETRY_WAITS.length && isRateLimitError(e)) {
          var w = RETRY_WAITS[attempt];
          if (onWait) onWait(w, attempt + 1, RETRY_WAITS.length);
          await sleep(w);
          continue;
        }
        throw e;
      }
    }
  }

  // 带倒计时显示的等待
  async function waitWithCountdown(ms, onTick) {
    var remain = ms;
    while (remain > 0) {
      if (onTick) onTick(remain);
      var step = Math.min(1000, remain);
      await sleep(step);
      remain -= step;
    }
  }

  // ---------- 作答生成 ----------

  function findQuestionById(items, id) {
    for (var i = 0; i < items.length; i++) {
      if (items[i].kind === 'radio' && String(items[i].q.id) === String(id)) return items[i].q;
    }
    return null;
  }

  var NEG_RE = /不|没|否|差|反对|无/;

  var PREFER_FULL = [
    /^非常满意$/, /^很满意$/, /^较满意$/, /^满意$/, /满意/,
    /^完全同意$/, /^非常同意$/, /^同意$/, /同意/,
    /^完全愿意$/, /^非常愿意$/, /^很愿意$/, /^愿意$/, /愿意/,
    /^完全符合$/, /^非常符合$/, /^符合$/, /符合/,
    /^非常支持$/, /^支持$/, /支持/,
    /^非常有帮助$/, /^很有帮助$/, /^有帮助$/, /有帮助/,
    /^非常有必要$/, /^有必要$/, /有必要/,
    /^优秀$/, /^很好$/, /^好$/, /^优$/, /^是$/
  ];

  var PREFER_LOW = [
    /^非常不满意$/, /^很不满意$/, /^不满意$/, /不满意/,
    /^完全不同意$/, /^很不同意$/, /^非常不同意$/, /^不同意$/, /不同意/,
    /^完全不愿意$/, /^很不愿意$/, /^非常不愿意$/, /^不愿意$/, /不愿意/,
    /^完全不符合$/, /^非常不符合$/, /^不符合$/, /不符合/,
    /^非常不支持$/, /^不支持$/, /反对/,
    /^非常没帮助$/, /^没有帮助$/, /^没帮助$/, /没有帮助/,
    /^非常没必要$/, /^没必要$/,
    /^非常差$/, /^很差$/, /^差$/, /^否$/
  ];

  function pickRadioOption(opts, mode) {
    if (!opts.length) return null;
    var scored = opts.filter(function (o) { return o.score != null && o.score !== '' && !isNaN(Number(o.score)); });
    var pool = opts;
    if (scored.length) {
      var nums = scored.map(function (o) { return Number(o.score); });
      var ext = mode === 'full' ? Math.max.apply(null, nums) : Math.min.apply(null, nums);
      pool = opts.filter(function (o) { return o.score != null && Number(o.score) === ext; });
      if (!pool.length) pool = opts;
    }

    var prefer = mode === 'full' ? PREFER_FULL : PREFER_LOW;
    for (var i = 0; i < prefer.length; i++) {
      for (var j = 0; j < pool.length; j++) {
        var name = String(pool[j].name == null ? '' : pool[j].name).trim();
        if (!name) continue;
        if (mode === 'full' && NEG_RE.test(name)) continue;
        if (prefer[i].test(name)) return pool[j];
      }
    }

    // 名称没命中词表时按语义倾向兜底，不依赖选项排列顺序
    var candidates = pool.filter(function (o) {
      var n = String(o.name == null ? '' : o.name);
      return mode === 'full' ? !NEG_RE.test(n) : NEG_RE.test(n);
    });
    if (candidates.length) return candidates[0];
    return mode === 'full' ? pool[0] : pool[pool.length - 1];
  }

  function isOtherCommentQuestion(q, position) {
    if (Number(q.indexNo) === 21) return true;
    if (position === 21) return true;
    return /其他评价|意见和建议|其他意见|意见与建议/.test(String(q.title || ''));
  }

  function buildOne(kind, q, position, mode, survey) {
    if (kind === 'radio') {
      var opts = Array.isArray(q.options) ? q.options : [];
      if (!opts.length) {
        if (q.required) throw new Error('第 ' + position + ' 题没有选项');
        return null;
      }
      var opt = pickRadioOption(opts, mode);
      if (!opt) return null;
      var sc = (opt.score != null && !isNaN(Number(opt.score))) ? Number(opt.score) : 0;
      return {
        questionId: q.id,
        questionTitle: q.title || '',
        result: opt.name,
        radioName: opt.name,
        score: sc
      };
    }

    if (kind === 'mark') {
      var count = Number(q.count) > 0 ? Number(q.count) : 5;
      var rate = mode === 'full' ? count : 0.5;
      var fullScore = q.score != null ? Number(q.score) : (q.fullScore != null ? Number(q.fullScore) : 0);
      if (isNaN(fullScore)) fullScore = 0;
      var score = count ? (rate / count) * fullScore : 0;
      score = Number(score.toFixed(6));
      return { questionId: q.id, questionTitle: q.title || '', score: score };
    }

    if (kind === 'multiple') {
      var opts2 = (Array.isArray(q.options) ? q.options : []).filter(function (o) { return o && !o.customize; });
      if (!opts2.length) {
        if (q.required) throw new Error('第 ' + position + ' 题没有可选项');
        return null;
      }
      var sorted = opts2.slice();
      var hasScore = sorted.some(function (o) { return o.score != null && o.score !== '' && !isNaN(Number(o.score)); });
      if (hasScore) sorted.sort(function (a, b) { return Number(a.score) - Number(b.score); });
      var maxPick = Number(q.maxOptionCount) > 0 ? Math.min(Number(q.maxOptionCount), sorted.length) : sorted.length;
      var chosen;
      if (mode === 'full') {
        chosen = hasScore ? sorted.slice(-maxPick) : sorted.slice(0, maxPick);
      } else {
        chosen = [hasScore ? sorted[0] : sorted[sorted.length - 1]];
      }
      var names = chosen.map(function (o) { return o.name; }).filter(function (n) { return n != null; });
      if (!names.length) {
        if (q.required) throw new Error('第 ' + position + ' 题没有可选项');
        return null;
      }
      return {
        questionId: q.id,
        questionTitle: q.title || '',
        result: names.join('<br/>'),
        checkedArr: names
      };
    }

    if (kind === 'blank') {
      var isOther = isOtherCommentQuestion(q, position);
      var text = isOther ? PRESET[mode].text : '';
      if (!text && q.required) text = '无';
      if (!text) return null;
      if (q.maxLength && Number(q.maxLength) > 0 && text.length > Number(q.maxLength)) {
        text = text.slice(0, Number(q.maxLength));
      }
      return { questionId: q.id, questionTitle: q.title || '', result: text };
    }

    if (kind === 'mulblank') {
      var children = Array.isArray(q.fillInBlankOptions) ? q.fillInBlankOptions : [];
      if (!children.length) return null;
      var isOther2 = isOtherCommentQuestion(q, position);
      var childText = isOther2 ? PRESET[mode].text : (q.required ? '无' : '');
      if (!childText) return null;
      var arr = children.map(function (c, idx) {
        return {
          questionId: q.id,
          questionTitle: c.name || '',
          result: childText,
          childAnswerIndex: idx
        };
      });
      return { questionId: q.id, questionTitle: q.title || '', fillInBlankChildAnswers: arr };
    }

    if (kind === 'upload') {
      if (q.required) throw new Error('第 ' + position + ' 题需要上传附件，无法自动填写');
      return null;
    }

    return null;
  }

  function fixContradictions(survey, answers, mode, items) {
    var rules = Array.isArray(survey.radioQuestionContradictions) ? survey.radioQuestionContradictions : [];
    if (!rules.length) return;

    var ansById = new Map();
    answers.forEach(function (a) { ansById.set(String(a.questionId), a); });

    for (var i = 0; i < rules.length; i++) {
      var r = rules[i];
      var lhs = ansById.get(String(r.lhsRadioQuestionId));
      var rhs = ansById.get(String(r.rhsRadioQuestionId));
      if (!lhs || !rhs) continue;
      var lhsBad = (r.lhsRadioQuestionOptions || []).indexOf(lhs.radioName) >= 0;
      var rhsBad = (r.rhsRadioQuestionOptions || []).indexOf(rhs.radioName) >= 0;
      if (!(lhsBad && rhsBad)) continue;

      var tryFix = function (ans, q, banned) {
        if (!q) return false;
        var opts = (q.options || []).filter(function (o) { return banned.indexOf(o.name) < 0; });
        if (!opts.length) return false;
        var pick = pickRadioOption(opts, mode);
        if (!pick) return false;
        ans.radioName = pick.name;
        ans.result = pick.name;
        ans.score = (pick.score != null && !isNaN(Number(pick.score))) ? Number(pick.score) : 0;
        return true;
      };

      var fixed = tryFix(rhs, findQuestionById(items, r.rhsRadioQuestionId), r.rhsRadioQuestionOptions || []);
      if (!fixed) fixed = tryFix(lhs, findQuestionById(items, r.lhsRadioQuestionId), r.lhsRadioQuestionOptions || []);
      if (!fixed) throw new Error('存在无法自动规避的选项冲突：' + (lhs.questionTitle || ''));
    }
  }

  function buildAnswers(survey, mode) {
    var items = [];
    function pushAll(arr, kind) {
      if (!Array.isArray(arr)) return;
      arr.forEach(function (q) { if (q) items.push({ q: q, kind: kind }); });
    }
    pushAll(survey.radioQuestions, 'radio');
    pushAll(survey.multipleQuestions, 'multiple');
    pushAll(survey.markQuestions, 'mark');
    pushAll(survey.blankQuestions, 'blank');
    pushAll(survey.fillInBlankQuestions, 'mulblank');
    pushAll(survey.fileUploadQuestions, 'upload');

    items.sort(function (a, b) {
      return (Number(a.q.indexNo) || 0) - (Number(b.q.indexNo) || 0);
    });

    var answers = [];
    items.forEach(function (it, idx) {
      var ans = buildOne(it.kind, it.q, idx + 1, mode, survey);
      if (ans) answers.push(ans);
    });

    fixContradictions(survey, answers, mode, items);
    return answers;
  }

  // 完全按原页面 submitButton 的 FormData 组装方式生成
  function buildFormData(survey, surveyId, taskId, answers) {
    var total = 0;
    answers.forEach(function (a) { total += parseFloat(a.score) || 0; });
    total = Number(total.toFixed(6));

    var payload = {
      taskId: taskId,
      surveyId: surveyId,
      score: total,
      answers: answers
    };

    var fd = new FormData();
    Object.keys(payload).forEach(function (k) {
      if (k !== 'answers') {
        if (payload[k] || payload[k] === 0) fd.append(k, payload[k]);
        return;
      }
      payload.answers.forEach(function (a, i) {
        Object.keys(a).forEach(function (key) {
          if (key === 'fillInBlankChildAnswers') {
            (a[key] || []).forEach(function (c, j) {
              Object.keys(c).forEach(function (ck) {
                var v = c[ck];
                if (v !== undefined && v !== null) {
                  fd.append('answers[' + i + '].fillInBlankChildAnswers[' + j + '].' + ck, v);
                }
              });
            });
          } else if (key === 'attachment' && a[key] === '') {
            // 跳过空附件
          } else if (a[key]) {
            fd.append('answers[' + i + '].' + key, a[key]);
          }
        });
      });
    });
    return fd;
  }

  // ---------- 页面面板 ----------

  var host = null, root = null, bodyEl = null, busy = false, renderedKey = '';

  function setMsg(text, type) {
    var m = root && root.querySelector('#msg');
    if (!m) return;
    m.className = 'msg' + (type ? ' ' + type : '');
    m.textContent = text == null ? '' : String(text);
  }

  function setMsgHtml(html, type) {
    var m = root && root.querySelector('#msg');
    if (!m) return;
    m.className = 'msg' + (type ? ' ' + type : '');
    m.innerHTML = html;
  }

  function setButtonsDisabled(v) {
    if (!root) return;
    root.querySelectorAll('button').forEach(function (b) {
      if (b.id !== 'collapseBtn') b.disabled = !!v;
    });
  }

  function renderRoute() {
    if (busy || !root) return;
    var r = parseRoute();
    var badge = root.querySelector('#badge');
    renderedKey = r.name + ':' + (r.id || '');

    if (r.name === 'tSurvey') {
      badge.textContent = '详情 · 问卷 ' + r.id;
      bodyEl.innerHTML =
        '<div class="tip">请选择要提交的档位（点击后还会二次确认）：</div>' +
        '<button class="btn full" id="btnFull">满分 · 五星 / 非常满意 / 夯爆了</button>' +
        '<button class="btn low" id="btnLow">低分 · 半星 / 非常不满意 / 拉完了</button>' +
        '<div class="msg" id="msg">就绪</div>';
      root.querySelector('#btnFull').onclick = function () { guarded(function () { return runDetail('full'); }); };
      root.querySelector('#btnLow').onclick = function () { guarded(function () { return runDetail('low'); }); };
    } else if (r.name === 'byTask') {
      badge.textContent = '按任务评教';
      bodyEl.innerHTML =
        '<div class="tip">把当前学期所有待评任务一键提交为满分（每个间隔 7 秒，触发限流会自动等待重试）：</div>' +
        '<button class="btn batch" id="btnAll">⚡ 一键全部满分</button>' +
        '<div class="msg" id="msg">就绪</div>';
      root.querySelector('#btnAll').onclick = function () { guarded(runBatch); };
    } else {
      badge.textContent = '';
      bodyEl.innerHTML = '<div class="tip">请进入「评教详情页」或「按任务评教」页面后使用。</div>';
    }
  }

  async function guarded(fn) {
    if (busy) return;
    busy = true;
    setButtonsDisabled(true);
    try {
      await fn();
    } catch (e) {
      setMsg('❌ ' + (e && e.message ? e.message : String(e)), 'err');
    } finally {
      busy = false;
      if (root && parseRoute().name + ':' + (parseRoute().id || '') === renderedKey) {
        setButtonsDisabled(false);
      }
    }
  }

  async function runDetail(mode) {
    var route = parseRoute();
    if (route.name !== 'tSurvey') throw new Error('当前不在评教详情页');
    var surveyId = route.id;

    setMsg('正在读取问卷信息…');
    var survey = await fetchSurvey(surveyId);

    // 解析本次要提交的 taskId
    var params = getRouteParams();
    var taskId = (params && params.taskId != null && params.taskId !== 'undefined' && params.taskId !== '') ? params.taskId : null;

    // 拉取当前学期任务，用于补齐 taskId、展示课程/教师（失败不阻塞）
    var tasks = [];
    try {
      var semId = await getSemesterId();
      tasks = await getTasks(semId);
    } catch (e) {
      if (!taskId) throw e;
    }

    var matched = null;
    if (taskId != null) {
      matched = tasks.find(function (t) { return String(t.id) === String(taskId); }) || null;
      if (matched && !taskAvailable(matched)) {
        throw new Error('该任务已提交或不在开放时间');
      }
    } else {
      var candsAll = tasks.filter(function (t) { return String(surveyIdOf(t)) === String(surveyId); });
      var avail = candsAll.filter(taskAvailable);
      if (avail.length === 1) {
        matched = avail[0];
        taskId = matched.id;
      } else if (avail.length > 1) {
        showTaskPicker(avail, survey, surveyId, mode);
        return;
      } else if (candsAll.length) {
        throw new Error('该问卷对应的任务已提交或不在开放时间');
      } else {
        throw new Error('当前学期没找到该问卷对应的待评任务，请从「按任务评教」页面点进去使用');
      }
    }

    var label = matched ? taskLabelFor(matched) : ('任务 #' + taskId);
    var ok = window.confirm(
      '确认以【' + PRESET[mode].label + '】提交评教？\n\n' +
      '课程 / 教师：' + label + '\n' +
      '第 21 题评语：' + PRESET[mode].text + '\n\n' +
      '提交后无法修改。'
    );
    if (!ok) { setMsg('已取消'); return; }

    setMsg('正在提交【' + PRESET[mode].label + '】…');
    await submitWithRetry(taskId, surveyId, survey, mode, function (w, n, total) {
      setMsg('访问过于频繁，等待 ' + Math.round(w / 1000) + ' 秒后重试（第 ' + n + '/' + total + ' 次）…');
    });
    setMsg('✅ 提交成功！即将返回「按任务评教」页面…', 'ok');
    setTimeout(function () { location.hash = '#/byTask'; }, 1200);
  }

  function showTaskPicker(avail, survey, surveyId, mode) {
    var optionsHtml = avail.map(function (t, i) {
      return '<option value="' + i + '">' + esc(taskLabelFor(t)) + '</option>';
    }).join('');
    bodyEl.innerHTML =
      '<div class="tip">该问卷对应多个待评任务，请选择要评的课程 / 教师：</div>' +
      '<select class="sel" id="taskSel">' + optionsHtml + '</select>' +
      '<button class="btn ' + (mode === 'full' ? 'full' : 'low') + '" id="pickGo">继续（' + (mode === 'full' ? '满分' : '低分') + '）</button>' +
      '<button class="btn ghost" id="pickBack">返回</button>' +
      '<div class="msg" id="msg">就绪</div>';

    root.querySelector('#pickBack').onclick = function () { renderRoute(); };
    root.querySelector('#pickGo').onclick = function () {
      guarded(async function () {
        var sel = root.querySelector('#taskSel');
        var t = avail[Number(sel.value)];
        if (!t) throw new Error('未选择任务');
        var ok = window.confirm(
          '确认以【' + PRESET[mode].label + '】提交评教？\n\n' +
          '课程 / 教师：' + taskLabelFor(t) + '\n' +
          '第 21 题评语：' + PRESET[mode].text + '\n\n' +
          '提交后无法修改。'
        );
        if (!ok) { setMsg('已取消'); return; }
        setMsg('正在提交【' + PRESET[mode].label + '】…');
        await submitWithRetry(t.id, surveyId, survey, mode, function (w, n, total) {
          setMsg('访问过于频繁，等待 ' + Math.round(w / 1000) + ' 秒后重试（第 ' + n + '/' + total + ' 次）…');
        });
        setMsg('✅ 提交成功！即将返回「按任务评教」页面…', 'ok');
        setTimeout(function () { location.hash = '#/byTask'; }, 1200);
      });
    };
  }

  async function runBatch() {
    setMsg('正在读取当前学期待评任务…');
    var semId = await getSemesterId();
    var tasks = await getTasks(semId);
    var avail = tasks.filter(taskAvailable);

    if (!avail.length) {
      setMsg('✅ 当前学期没有待评任务（已评完或不在开放时间）。', 'ok');
      return;
    }

    var preview = avail.slice(0, 8).map(function (t, i) { return (i + 1) + '. ' + taskLabelFor(t); }).join('\n');
    if (avail.length > 8) preview += '\n… 等共 ' + avail.length + ' 个';
    var ok = window.confirm(
      '确认对以下 ' + avail.length + ' 个待评任务全部提交【满分（五星 / 非常满意 / 夯爆了）】？\n\n' +
      preview + '\n\n提交后无法修改。'
    );
    if (!ok) { setMsg('已取消'); return; }

    var okCount = 0;
    var fails = [];

    for (var i = 0; i < avail.length; i++) {
      var t = avail[i];
      var sid = surveyIdOf(t);
      var label = taskLabelFor(t);
      setMsg('正在评教 ' + (i + 1) + '/' + avail.length + '：' + label + ' …');
      try {
        if (sid == null) throw new Error('缺少问卷 ID');
        var survey = await fetchSurvey(sid);
        await submitWithRetry(t.id, sid, survey, 'full', function (w, n, total) {
          setMsg('评教 ' + (i + 1) + '/' + avail.length + ' 触发访问频繁，等待 ' + Math.round(w / 1000) + ' 秒后重试（第 ' + n + '/' + total + ' 次）…\n' + label);
        });
        okCount++;
      } catch (e) {
        fails.push(label + '：' + (e && e.message ? e.message : String(e)));
      }
      if (i < avail.length - 1) {
        await waitWithCountdown(SUBMIT_GAP_MS, function (remain) {
          setMsg('已完成 ' + (okCount + fails.length) + '/' + avail.length + '（成功 ' + okCount + '，失败 ' + fails.length + '），等待 ' + Math.ceil(remain / 1000) + ' 秒后评下一个…');
        });
      }
    }

    var html = '批量评教完成：成功 <b>' + okCount + '</b> 个，失败 <b>' + fails.length + '</b> 个。';
    if (fails.length) {
      html += '<div class="fail">' + fails.map(function (f) { return '• ' + esc(f); }).join('<br>') + '</div>';
    }
    html += '<div style="margin-top:8px"><button class="btn ghost" id="refreshBtn">刷新页面查看结果</button></div>';
    setMsgHtml(html, fails.length ? 'warn' : 'ok');
    var rb = root.querySelector('#refreshBtn');
    if (rb) rb.onclick = function () { location.reload(); };
  }

  // ---------- 挂载 ----------

  function mountUI() {
    host = document.createElement('div');
    host.id = 'aqnu-auto-eval-host';
    host.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:2147483647;';
    root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;

    root.innerHTML =
      '<style>' +
      ':host{all:initial;}' +
      '*{box-sizing:border-box;}' +
      '.panel{width:336px;max-width:calc(100vw - 24px);background:#ffffff;color:#1f2329;border-radius:14px;' +
      'box-shadow:0 12px 34px rgba(15,23,42,.24);border:1px solid #e5e7eb;overflow:hidden;' +
      'font:13px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;}' +
      '.panel.collapsed{width:auto;}' +
      '.panel.collapsed .bd{display:none;}' +
      '.hd{display:flex;align-items:center;gap:8px;padding:10px 12px;background:linear-gradient(135deg,#2563eb,#1d4ed8);color:#fff;user-select:none;}' +
      '.dot{width:8px;height:8px;border-radius:50%;background:#86efac;box-shadow:0 0 0 3px rgba(134,239,172,.28);flex:none;}' +
      '.title{font-weight:700;font-size:13px;letter-spacing:.3px;}' +
      '.badge{font-size:11px;opacity:.92;background:rgba(255,255,255,.18);padding:1px 7px;border-radius:999px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:130px;}' +
      '.badge:empty{display:none;}' +
      '.icon-btn{margin-left:auto;width:22px;height:22px;border:0;border-radius:6px;background:rgba(255,255,255,.18);color:#fff;cursor:pointer;font-size:14px;line-height:20px;padding:0;}' +
      '.icon-btn:hover{background:rgba(255,255,255,.3);}' +
      '.bd{padding:12px;display:flex;flex-direction:column;gap:8px;}' +
      '.tip{font-size:12px;color:#4b5563;}' +
      '.btn{display:block;width:100%;border:0;border-radius:10px;padding:10px 12px;font-size:13px;font-weight:600;color:#fff;cursor:pointer;transition:filter .15s,opacity .15s;font-family:inherit;text-align:center;}' +
      '.btn:hover:not(:disabled){filter:brightness(1.06);}' +
      '.btn:disabled{opacity:.55;cursor:not-allowed;}' +
      '.btn.full{background:linear-gradient(135deg,#16a34a,#15803d);}' +
      '.btn.low{background:linear-gradient(135deg,#f97316,#dc2626);}' +
      '.btn.batch{background:linear-gradient(135deg,#2563eb,#7c3aed);}' +
      '.btn.ghost{background:#f3f4f6;color:#374151;border:1px solid #d1d5db;padding:8px 10px;}' +
      '.sel{width:100%;padding:8px 10px;border:1px solid #d1d5db;border-radius:8px;font-size:12px;color:#1f2329;background:#fff;outline:none;font-family:inherit;}' +
      '.sel:focus{border-color:#2563eb;box-shadow:0 0 0 2px rgba(37,99,235,.15);}' +
      '.msg{font-size:12px;color:#6b7280;white-space:pre-wrap;word-break:break-word;max-height:170px;overflow:auto;line-height:1.6;}' +
      '.msg.ok{color:#15803d;}' +
      '.msg.err{color:#dc2626;}' +
      '.msg.warn{color:#b45309;}' +
      '.fail{margin-top:6px;padding:6px 8px;background:#fef2f2;border:1px solid #fecaca;border-radius:8px;color:#991b1b;font-size:12px;line-height:1.6;}' +
      '</style>' +
      '<div class="panel" id="panel">' +
      '  <div class="hd">' +
      '    <span class="dot"></span>' +
      '    <span class="title">一键评教</span>' +
      '    <span class="badge" id="badge"></span>' +
      '    <button class="icon-btn" id="collapseBtn" title="收起 / 展开">–</button>' +
      '  </div>' +
      '  <div class="bd" id="bd"></div>' +
      '</div>';

    document.body.appendChild(host);
    bodyEl = root.querySelector('#bd');

    var collapseBtn = root.querySelector('#collapseBtn');
    var panel = root.querySelector('#panel');
    collapseBtn.onclick = function () {
      var c = panel.classList.toggle('collapsed');
      collapseBtn.textContent = c ? '+' : '–';
    };

    renderRoute();
  }

  function onHashChange() {
    if (busy) return;
    lastHash = location.hash;
    renderRoute();
  }

  // Vue Router 的 hash 模式走的是 history.pushState，不会触发 hashchange，
  // 所以轮询 location.hash 来判断页面切换（点进某个任务 / 返回列表）
  var lastHash = location.hash;
  var hashTimer = null;

  function watchRoute() {
    if (location.hash !== lastHash) {
      if (busy) return;
      lastHash = location.hash;
      renderRoute();
    }
  }

  function destroy() {
    window.removeEventListener('hashchange', onHashChange);
    if (hashTimer) { clearInterval(hashTimer); hashTimer = null; }
    var old = document.getElementById('aqnu-auto-eval-host');
    if (old) old.remove();
  }

  window.__AQNU_AUTO_EVAL__ = { destroy: destroy };

  mountUI();
  window.addEventListener('hashchange', onHashChange);
  hashTimer = setInterval(watchRoute, 250);
})();
