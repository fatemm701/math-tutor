(function () {
    const root = document.getElementById("drill-app");
    if (!root) return;

    const topic = root.dataset.topic;
    const LEVEL_NAMES = { 1: "① 入门", 2: "② 基础", 3: "③ 进阶", 4: "④ 挑战" };

    // 触屏（手机 / 平板）上不主动聚焦输入框：脚本 focus() 会唤出系统键盘，
    // 而页面已经提供软键盘。桌面端保持原有的自动聚焦体验。
    const finePointer = window.matchMedia("(pointer: fine)");
    const LONG_PRESS_MS = 500;

    const elPrompt = document.getElementById("question-prompt");
    const elBadgeLevel = document.getElementById("badge-level");
    const elBadgeFrac = document.getElementById("badge-frac");
    const elInputWrap = document.getElementById("math-input-wrap");
    const elDisplay = document.getElementById("answer-display");
    const elInput = document.getElementById("answer-input");
    const elSubmit = document.getElementById("btn-submit");
    const elHintBtn = document.getElementById("btn-hint");
    const elGiveUpBtn = document.getElementById("btn-giveup");
    const elNextBtn = document.getElementById("btn-next");
    const elHintBox = document.getElementById("hint-box");
    const elFeedback = document.getElementById("feedback-box");
    const elDiagBox = document.getElementById("diagnosis-box");
    const elDiagLabel = document.getElementById("diag-label");
    const elDiagConf = document.getElementById("diag-conf");
    const elDiagDetail = document.getElementById("diag-detail");
    const elDiagAlts = document.getElementById("diag-alts");
    const elDiagFbRow = document.getElementById("diag-feedback-row");
    const elDiagFbStatus = document.getElementById("diag-fb-status");
    const elStepsCard = document.getElementById("steps-card");
    const elStepsList = document.getElementById("steps-list");
    const elYourRow = document.getElementById("your-answer-row");
    const elYourTex = document.getElementById("your-answer-tex");
    const elKeyboard = document.getElementById("soft-keyboard");

    let state = {
        level: 1,
        token: "",
        clientId: "",
        hint: "",
        usedHint: false,
        wrongCount: 0,
        locked: false,
        startedAt: 0,
        cursor: 0,
        diagLogId: null,
    };

    function newClientId() {
        if (window.crypto?.randomUUID) return window.crypto.randomUUID();
        return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    }

    function renderTex(el, tex, displayMode = false) {
        if (window.katex) {
            window.katex.render(tex, el, { displayMode, throwOnError: false });
        } else {
            el.textContent = tex;
        }
    }

    function renderAnswerDisplay() {
        if (!elDisplay) return;
        const [selStart, selEnd] = selection();
        const isFocused = document.activeElement === elInput;
        // 桌面端聚焦时显示光标；触屏端未锁定时始终显示光标（配合下方软键盘）
        const showCaret = !state.locked && (isFocused || !finePointer.matches);
        if (elInputWrap) {
            elInputWrap.classList.toggle("is-focused", isFocused && !state.locked);
            elInputWrap.classList.toggle("is-locked", state.locked);
        }
        if (window.MathInput) {
            window.MathInput.renderMathInput(elDisplay, elInput.value, {
                selStart,
                selEnd,
                showCaret,
                placeholder: elInput.placeholder,
                katex: window.katex,
            });
        } else {
            elDisplay.textContent = elInput.value || elInput.placeholder;
        }
    }

    function setLocked(locked) {
        state.locked = locked;
        elInput.disabled = locked;
        elSubmit.disabled = locked;
        elGiveUpBtn.disabled = locked;
        elKeyboard.querySelectorAll("button").forEach((b) => { b.disabled = locked; });
        renderAnswerDisplay();
    }

    function showFeedback(text, kind) {
        elFeedback.textContent = text;
        elFeedback.className = `feedback-box is-${kind}`;
        elFeedback.hidden = false;
    }

    function hideDiagnosis() {
        state.diagLogId = null;
        if (!elDiagBox) return;
        elDiagBox.hidden = true;
    }

    function renderDiagnosis(diag) {
        if (!elDiagBox) return;
        if (!diag) {
            hideDiagnosis();
            return;
        }
        state.diagLogId = diag.logId || null;
        elDiagLabel.textContent = diag.label || "";
        const pct = Math.round((diag.confidence || 0) * 100);
        elDiagConf.textContent = `置信度 ${pct}%`;
        elDiagDetail.textContent = diag.detail || diag.tip || "";

        const alts = Array.isArray(diag.alternatives) ? diag.alternatives : [];
        if (alts.length > 0) {
            elDiagAlts.textContent =
                "其他可能：" +
                alts.map((a) => `${a.label}（${Math.round((a.confidence || 0) * 100)}%）`).join("、");
            elDiagAlts.hidden = false;
        } else {
            elDiagAlts.hidden = true;
        }

        if (state.diagLogId) {
            elDiagFbRow.hidden = false;
            elDiagFbStatus.textContent = "";
            elDiagFbRow.querySelectorAll(".diag-fb-btn").forEach((b) => {
                b.disabled = false;
                b.classList.remove("is-selected");
            });
        } else {
            elDiagFbRow.hidden = true;
        }
        elDiagBox.hidden = false;
    }

    async function sendDiagnosisFeedback(btn, helpful) {
        if (!state.diagLogId) return;
        const buttons = elDiagFbRow.querySelectorAll(".diag-fb-btn");
        buttons.forEach((b) => { b.disabled = true; });
        try {
            const res = await fetch("/api/drill/diagnosis/feedback", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ logId: state.diagLogId, helpful }),
            });
            const json = await res.json();
            if (json.success) {
                btn.classList.add("is-selected");
                elDiagFbStatus.textContent = helpful ? "已记录，感谢反馈！" : "已记录，后续会用来改进模型！";
            } else {
                buttons.forEach((b) => { b.disabled = false; });
            }
        } catch {
            buttons.forEach((b) => { b.disabled = false; });
        }
    }

    function renderSteps(steps, studentTex, studentRaw) {
        elStepsList.innerHTML = "";
        if (studentTex || studentRaw) {
            elYourRow.hidden = false;
            if (studentTex) renderTex(elYourTex, studentTex, false);
            else elYourTex.textContent = studentRaw;
        } else {
            elYourRow.hidden = true;
        }

        steps.forEach((st, idx) => {
            const item = document.createElement("div");
            item.className = "step-item";

            const title = document.createElement("div");
            title.className = "step-title";
            title.textContent = `${idx + 1}. ${st.title}`;

            const formula = document.createElement("div");
            formula.className = "step-formula";
            renderTex(formula, st.tex, false);

            item.appendChild(title);
            item.appendChild(formula);

            if (st.note || st.noteTex) {
                const note = document.createElement("div");
                note.className = "step-note";
                if (st.noteTex) {
                    const texSpan = document.createElement("span");
                    renderTex(texSpan, st.noteTex, false);
                    note.appendChild(texSpan);
                    if (st.note) note.appendChild(document.createTextNode(" " + st.note));
                } else {
                    note.textContent = st.note;
                }
                item.appendChild(note);
            }
            elStepsList.appendChild(item);
        });
        elStepsCard.hidden = false;
    }

    async function loadNext() {
        elHintBox.hidden = true;
        elFeedback.hidden = true;
        hideDiagnosis();
        elStepsCard.hidden = true;
        elInput.value = "";
        state.cursor = 0;
        setLocked(false);

        const res = await fetch(`/api/drill/${topic}/next?level=${state.level}`);
        const json = await res.json();
        if (!json.success) {
            showFeedback(json.msg || "出题失败", "error");
            return;
        }
        const q = json.data;
        state.token = q.token;
        state.clientId = newClientId();
        state.hint = q.hint;
        state.usedHint = false;
        state.wrongCount = 0;
        state.startedAt = Date.now();

        elBadgeLevel.textContent = LEVEL_NAMES[q.level] || "";
        elBadgeFrac.hidden = !q.isFraction;
        renderTex(elPrompt, q.promptTex, true);
        if (finePointer.matches) elInput.focus();
        renderAnswerDisplay();
    }

    async function handleSubmit() {
        if (state.locked) return;
        const val = elInput.value.trim();
        if (!val) {
            showFeedback("请先输入答案", "warn");
            return;
        }
        const nextAttempt = state.wrongCount + 1;
        const res = await fetch(`/api/drill/${topic}/submit`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                token: state.token,
                clientId: state.clientId,
                studentAnswer: val,
                usedHint: state.usedHint,
                attemptNum: nextAttempt,
                ms: Date.now() - state.startedAt,
            }),
        });
        const json = await res.json();
        if (!json.success) {
            showFeedback(json.msg || "提交失败", "error");
            return;
        }
        const d = json.data;
        if (d.isCorrect) {
            hideDiagnosis();
            showFeedback(d.feedback, "ok");
            setLocked(true);
            renderSteps(d.steps || [], "", "");
            return;
        }

        if (d.result !== "error") {
            state.wrongCount += 1;
        }
        showFeedback(d.feedback, d.result === "error" ? "warn" : "error");
        renderDiagnosis(d.diagnosis || null);
        if (d.locked) {
            setLocked(true);
            renderSteps(d.steps || [], d.studentTex, val);
        }
    }

    async function handleGiveUp() {
        if (state.locked) return;
        const res = await fetch(`/api/drill/${topic}/giveup`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                token: state.token,
                clientId: state.clientId,
                studentAnswer: elInput.value.trim(),
                usedHint: state.usedHint,
                ms: Date.now() - state.startedAt,
            }),
        });
        const json = await res.json();
        if (!json.success) return;
        setLocked(true);
        showFeedback("已查看解析（本题计为未独立完成）", "warn");
        renderSteps(json.data.steps || [], "", elInput.value.trim());
    }

    // 难度切换
    document.querySelectorAll("#level-bar .level-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
            document.querySelectorAll("#level-bar .level-btn").forEach((b) => b.classList.remove("is-active"));
            btn.classList.add("is-active");
            state.level = Number(btn.dataset.level);
            loadNext();
        });
    });

    // ---- 软键盘输入 ----
    // 触屏上输入框永远不获得焦点（避免系统键盘），所以自己维护光标位置：
    // 有焦点（桌面 / 长按唤出系统键盘）时沿用原生 selection，否则用 state.cursor。
    function selection() {
        if (document.activeElement === elInput) {
            const head = elInput.selectionStart ?? elInput.value.length;
            const tail = elInput.selectionEnd ?? head;
            return [Math.min(head, tail), Math.max(head, tail)];
        }
        const pos = Math.min(state.cursor ?? elInput.value.length, elInput.value.length);
        return [pos, pos];
    }

    function writeInput(nextValue, cursor) {
        elInput.value = nextValue;
        state.cursor = cursor;
        // 仅在输入框仍有焦点时回写原生光标；聚焦状态下 setSelectionRange 不会弹出键盘
        if (document.activeElement === elInput) {
            elInput.setSelectionRange(cursor, cursor);
        }
        renderAnswerDisplay();
    }

    function insertText(text) {
        const [start, end] = selection();
        const value = elInput.value;
        writeInput(value.slice(0, start) + text + value.slice(end), start + text.length);
    }

    function backspace() {
        let [start, end] = selection();
        if (start === end && start > 0) start -= 1;
        const value = elInput.value;
        writeInput(value.slice(0, start) + value.slice(end), start);
    }

    function clearInput() {
        writeInput("", 0);
    }

    function flashKey(btn) {
        btn.classList.add("is-pressed");
        setTimeout(() => btn.classList.remove("is-pressed"), 80);
    }

    // 桌面端点击软键盘时不抢走输入框焦点，方便键盘与软键盘混用
    if (finePointer.matches) {
        elKeyboard.addEventListener("mousedown", (e) => {
            if (e.target.closest("button")) e.preventDefault();
        });
    }

    elKeyboard.addEventListener("click", (e) => {
        const btn = e.target.closest("button");
        if (!btn || state.locked || btn.disabled) return;
        flashKey(btn);
        const ins = btn.dataset.ins;
        const act = btn.dataset.act;
        if (act === "clear") {
            clearInput();
        } else if (act === "backspace") {
            backspace();
        } else if (ins) {
            insertText(ins);
        }
    });

    // 手写 / 粘贴 / 物理键盘 / 长按系统键盘输入时，同步光标与 KaTeX 渲染
    elInput.addEventListener("input", () => {
        state.cursor = elInput.selectionStart ?? elInput.value.length;
        renderAnswerDisplay();
    });
    elInput.addEventListener("focus", () => {
        state.cursor = elInput.selectionStart ?? elInput.value.length;
        renderAnswerDisplay();
    });
    elInput.addEventListener("blur", () => {
        renderAnswerDisplay();
    });
    elInput.addEventListener("keyup", () => {
        state.cursor = elInput.selectionStart ?? elInput.value.length;
        renderAnswerDisplay();
    });
    document.addEventListener("selectionchange", () => {
        if (document.activeElement === elInput) {
            state.cursor = elInput.selectionStart ?? elInput.value.length;
            renderAnswerDisplay();
        }
    });

    // 桌面端：根据 KaTeX 渲染位置精确落位光标与拖拽选区
    if (finePointer.matches && elDisplay && window.MathInput) {
        let isDragging = false;
        let dragAnchor = 0;

        elInput.addEventListener("mousedown", (e) => {
            if (state.locked || e.button !== 0) return;
            const pos = window.MathInput.hitTestPosition(
                elDisplay,
                e.clientX,
                e.clientY,
                elInput.value.length
            );
            isDragging = true;
            dragAnchor = pos;
            state.cursor = pos;
            requestAnimationFrame(() => {
                if (document.activeElement === elInput) {
                    elInput.setSelectionRange(pos, pos);
                }
                renderAnswerDisplay();
            });
        });

        window.addEventListener("mousemove", (e) => {
            if (!isDragging || state.locked) return;
            const cur = window.MathInput.hitTestPosition(
                elDisplay,
                e.clientX,
                e.clientY,
                elInput.value.length
            );
            const start = Math.min(dragAnchor, cur);
            const end = Math.max(dragAnchor, cur);
            state.cursor = start;
            if (document.activeElement === elInput) {
                elInput.setSelectionRange(start, end);
            }
            renderAnswerDisplay();
        });

        window.addEventListener("mouseup", () => {
            isDragging = false;
        });
    }

    // 触屏：单击输入框不弹系统键盘（但可精确定位光标），长按（≥500ms）才放行，用原生输入法输入
    if (!finePointer.matches) {
        let pressTimer = 0;
        let longPressing = false;
        let touchStartX = 0;
        let touchStartY = 0;
        let touchMoved = false;

        const cancelPress = () => {
            clearTimeout(pressTimer);
            pressTimer = 0;
            if (!longPressing) elInput.readOnly = true;
        };

        const beginPress = (e) => {
            longPressing = false;
            touchMoved = false;
            const t = e.touches && e.touches[0];
            if (t) {
                touchStartX = t.clientX;
                touchStartY = t.clientY;
            }
            // 只读 + 不聚焦：单击、系统键盘都不会弹出
            elInput.readOnly = true;
            clearTimeout(pressTimer);
            pressTimer = setTimeout(() => {
                longPressing = true;
                elInput.readOnly = false;
                elInput.focus(); // 长按才唤出系统键盘
                renderAnswerDisplay();
            }, LONG_PRESS_MS);
        };

        elInput.addEventListener("touchstart", beginPress, { passive: true });
        elInput.addEventListener(
            "touchmove",
            (e) => {
                const t = e.touches && e.touches[0];
                if (!t) return;
                if (Math.hypot(t.clientX - touchStartX, t.clientY - touchStartY) > 10) {
                    touchMoved = true;
                    cancelPress();
                }
            },
            { passive: true }
        );

        // Android 单击也会派发 mousedown：非长按时阻止默认聚焦
        elInput.addEventListener("mousedown", (e) => {
            if (!longPressing) e.preventDefault();
        });

        elInput.addEventListener("touchend", (e) => {
            clearTimeout(pressTimer);
            if (!longPressing && !touchMoved && !state.locked && elDisplay && window.MathInput) {
                const t = e.changedTouches && e.changedTouches[0];
                if (t) {
                    state.cursor = window.MathInput.hitTestPosition(
                        elDisplay,
                        t.clientX,
                        t.clientY,
                        elInput.value.length
                    );
                    renderAnswerDisplay();
                }
            }
            // 长按结束后保持可编辑，直到下一次点击前重新置为只读
            longPressing = false;
        });
        elInput.addEventListener("touchcancel", cancelPress);

        elInput.readOnly = true; // 初始即以软键盘为主
    }

    elSubmit.addEventListener("click", handleSubmit);
    elInput.addEventListener("keydown", (e) => {
        // 触屏上没焦点时 Enter 来自输入法「完成」键：提交后可继续做下一题
        if (e.key === "Enter") handleSubmit();
    });

    // 触屏点页面空白处收起系统键盘；
    // 点软键盘按钮时不收起，这样长按唤出的键盘可以继续用于输入
    document.addEventListener("pointerdown", (e) => {
        if (finePointer.matches) return;
        if (!elKeyboard.contains(e.target)) elInput.blur();
    });
    elHintBtn.addEventListener("click", () => {
        state.usedHint = true;
        elHintBox.textContent = `提示：${state.hint}`;
        elHintBox.hidden = false;
    });
    if (elDiagFbRow) {
        elDiagFbRow.addEventListener("click", (e) => {
            const btn = e.target.closest(".diag-fb-btn");
            if (!btn || btn.disabled) return;
            sendDiagnosisFeedback(btn, btn.dataset.helpful === "1");
        });
    }

    elGiveUpBtn.addEventListener("click", handleGiveUp);
    elNextBtn.addEventListener("click", loadNext);

    document.addEventListener("DOMContentLoaded", renderAnswerDisplay);
    window.addEventListener("load", renderAnswerDisplay);

    renderAnswerDisplay();
    loadNext();
})();