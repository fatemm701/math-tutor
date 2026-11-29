(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        module.exports = factory();
    } else {
        root.MathInput = factory();
    }
})(typeof globalThis !== "undefined" ? globalThis : window, function () {
    "use strict";

    const KATEX_OPTS = {
        displayMode: false,
        throwOnError: false,
        strict: false,
        trust: (ctx) => ctx.command === "\\htmlClass" || ctx.command === "\\htmlData",
    };

    const TEXT_ESCAPE_MAP = {
        "\\": "\\textbackslash ",
        "{": "\\{",
        "}": "\\}",
        "$": "\\$",
        "%": "\\%",
        "#": "\\#",
        "&": "\\&",
        "_": "\\_",
        "~": "\\textasciitilde ",
        "^": "\\textasciicircum ",
    };

    function escapeLatexText(ch) {
        return TEXT_ESCAPE_MAP[ch] ?? ch;
    }

    // ---------- 1. 词法分析（保留每个字符的精确源索引 [start, end)） ----------

    function tokenize(raw) {
        const tokens = [];
        let i = 0;
        const n = raw.length;
        while (i < n) {
            const ch = raw[i];
            if (/\s/.test(ch)) {
                i += 1;
                continue;
            }
            // 数字（含小数，允许输入中期的 "3." 或 ".5"）
            if (/[0-9]/.test(ch) || (ch === "." && i + 1 < n && /[0-9]/.test(raw[i + 1]))) {
                const start = i;
                let hasDot = ch === ".";
                i += 1;
                while (i < n) {
                    const c = raw[i];
                    if (/[0-9]/.test(c)) {
                        i += 1;
                    } else if (c === "." && !hasDot) {
                        hasDot = true;
                        i += 1;
                    } else {
                        break;
                    }
                }
                tokens.push({ type: "NUM", text: raw.slice(start, i), start, end: i });
                continue;
            }
            if (ch === ".") {
                tokens.push({ type: "NUM", text: ".", start: i, end: i + 1 });
                i += 1;
                continue;
            }
            if (/[a-zA-Z]/.test(ch)) {
                tokens.push({ type: "VAR", text: ch, start: i, end: i + 1 });
                i += 1;
                continue;
            }
            if (ch === "+" || ch === "＋") {
                tokens.push({ type: "OP", op: "+", text: ch, start: i, end: i + 1 });
                i += 1;
                continue;
            }
            if (ch === "-" || ch === "−" || ch === "－") {
                tokens.push({ type: "OP", op: "-", text: ch, start: i, end: i + 1 });
                i += 1;
                continue;
            }
            if (ch === "*" || ch === "×") {
                tokens.push({ type: "OP", op: "*", text: ch, start: i, end: i + 1 });
                i += 1;
                continue;
            }
            if (ch === "·") {
                tokens.push({ type: "OP", op: "·", text: ch, start: i, end: i + 1 });
                i += 1;
                continue;
            }
            if (ch === "/" || ch === "÷") {
                tokens.push({ type: "OP", op: "/", text: ch, start: i, end: i + 1 });
                i += 1;
                continue;
            }
            if (ch === "^") {
                tokens.push({ type: "OP", op: "^", text: ch, start: i, end: i + 1 });
                i += 1;
                continue;
            }
            if (ch === "=" || ch === "＝") {
                tokens.push({ type: "OP", op: "=", text: ch, start: i, end: i + 1 });
                i += 1;
                continue;
            }
            if (ch === "(" || ch === "（") {
                tokens.push({ type: "LPAREN", text: ch, start: i, end: i + 1 });
                i += 1;
                continue;
            }
            if (ch === ")" || ch === "）") {
                tokens.push({ type: "RPAREN", text: ch, start: i, end: i + 1 });
                i += 1;
                continue;
            }
            if (ch === "²" || ch === "³") {
                tokens.push({
                    type: "SUP",
                    val: ch === "²" ? "2" : "3",
                    text: ch,
                    start: i,
                    end: i + 1,
                });
                i += 1;
                continue;
            }
            tokens.push({ type: "BAD", text: ch, start: i, end: i + 1 });
            i += 1;
        }
        return tokens;
    }

    // ---------- 2. 容错递归下降解析器（与后端 expr_tree.py 优先级一致） ----------

    function parseTokens(tokens) {
        let pos = 0;

        function peek(offset = 0) {
            return pos + offset < tokens.length ? tokens[pos + offset] : null;
        }

        function consume() {
            return tokens[pos++];
        }

        function isOp(tok, op) {
            return tok !== null && tok.type === "OP" && tok.op === op;
        }

        function canStartPrimary(tok) {
            if (!tok) return false;
            return (
                tok.type === "NUM" ||
                tok.type === "VAR" ||
                tok.type === "LPAREN" ||
                tok.type === "BAD" ||
                tok.type === "SUP" ||
                isOp(tok, "/") ||
                isOp(tok, "^")
            );
        }

        function canStartExpr(tok) {
            if (!tok) return false;
            return canStartPrimary(tok) || isOp(tok, "+") || isOp(tok, "-");
        }

        function parseTop() {
            const items = [];
            while (pos < tokens.length) {
                const tok = peek();
                if (tok.type === "RPAREN") {
                    const t = consume();
                    items.push({ type: "STRAY", token: t, start: t.start, end: t.end });
                    continue;
                }
                if (isOp(tok, "=")) {
                    const eq = consume();
                    const right = canStartExpr(peek()) ? parseAdd() : null;
                    items.push({
                        type: "EQ",
                        left: null,
                        opTok: eq,
                        right,
                        start: eq.start,
                        end: right ? right.end : eq.end,
                    });
                    continue;
                }
                const before = pos;
                let node = parseAdd();
                while (isOp(peek(), "=")) {
                    const eq = consume();
                    const right = canStartExpr(peek()) ? parseAdd() : null;
                    node = {
                        type: "EQ",
                        left: node,
                        opTok: eq,
                        right,
                        start: node.start,
                        end: right ? right.end : eq.end,
                    };
                }
                if (node) {
                    items.push(node);
                } else if (pos === before) {
                    const t = consume();
                    items.push({ type: "STRAY", token: t, start: t.start, end: t.end });
                }
            }
            if (items.length === 0) return null;
            if (items.length === 1) return items[0];
            return {
                type: "SEQ",
                items,
                start: items[0].start,
                end: items[items.length - 1].end,
            };
        }

        function parseAdd() {
            let node = parseMul();
            if (!node) return null;
            while (isOp(peek(), "+") || isOp(peek(), "-")) {
                const opTok = consume();
                const right = canStartExpr(peek()) ? parseMul() : null;
                node = {
                    type: "BINOP",
                    op: opTok.op,
                    opTok,
                    left: node,
                    right,
                    start: node.start,
                    end: right ? right.end : opTok.end,
                };
            }
            return node;
        }

        function parseMul() {
            let node = parseUnary();
            if (!node) return null;
            while (peek() !== null) {
                const tok = peek();
                if (isOp(tok, "*") || isOp(tok, "·")) {
                    const opTok = consume();
                    const right = canStartExpr(peek()) ? parseUnary() : null;
                    node = {
                        type: "BINOP",
                        op: opTok.op,
                        opTok,
                        left: node,
                        right,
                        start: node.start,
                        end: right ? right.end : opTok.end,
                    };
                } else if (isOp(tok, "/")) {
                    const slash = consume();
                    const den = canStartExpr(peek())
                        ? parseUnary()
                        : { type: "SLOT", pos: slash.end, start: slash.end, end: slash.end };
                    node = {
                        type: "FRAC",
                        num: node,
                        den,
                        slash,
                        start: node.start,
                        end: den.end,
                    };
                } else if (
                    tok.type === "VAR" ||
                    tok.type === "LPAREN" ||
                    tok.type === "NUM" ||
                    tok.type === "BAD"
                ) {
                    // 隐式乘法：如 2x, xy, 1/2x, 2(x+1), (x+1)(x-1)
                    const right = parsePower();
                    if (!right) break;
                    node = {
                        type: "IMUL",
                        left: node,
                        right,
                        start: node.start,
                        end: right.end,
                    };
                } else {
                    break;
                }
            }
            return node;
        }

        function parseUnary() {
            const tok = peek();
            if (isOp(tok, "+") || isOp(tok, "-")) {
                const opTok = consume();
                const operand = canStartExpr(peek()) ? parseUnary() : null;
                return {
                    type: "UNARY",
                    op: opTok.op,
                    opTok,
                    operand,
                    start: opTok.start,
                    end: operand ? operand.end : opTok.end,
                };
            }
            return parsePower();
        }

        function parsePower() {
            let node = parseAtom();
            if (!node) {
                const tok = peek();
                if (isOp(tok, "^")) {
                    const caret = consume();
                    const base = { type: "SLOT", pos: caret.start, start: caret.start, end: caret.start };
                    const exp = canStartExpr(peek())
                        ? parseUnary()
                        : { type: "SLOT", pos: caret.end, start: caret.end, end: caret.end };
                    node = {
                        type: "POW",
                        base,
                        exp,
                        caret,
                        start: caret.start,
                        end: exp.end,
                    };
                } else if (tok && tok.type === "SUP") {
                    const sup = consume();
                    const base = { type: "SLOT", pos: sup.start, start: sup.start, end: sup.start };
                    node = {
                        type: "POW_SUP",
                        base,
                        sup,
                        start: sup.start,
                        end: sup.end,
                    };
                } else {
                    return null;
                }
            }

            while (peek() !== null) {
                const tok = peek();
                if (isOp(tok, "^")) {
                    const caret = consume();
                    const exp = canStartExpr(peek())
                        ? parseUnary()
                        : { type: "SLOT", pos: caret.end, start: caret.end, end: caret.end };
                    node = {
                        type: "POW",
                        base: node,
                        exp,
                        caret,
                        start: node.start,
                        end: exp.end,
                    };
                } else if (tok.type === "SUP") {
                    const sup = consume();
                    node = {
                        type: "POW_SUP",
                        base: node,
                        sup,
                        start: node.start,
                        end: sup.end,
                    };
                } else {
                    break;
                }
            }
            return node;
        }

        function parseAtom() {
            const tok = peek();
            if (!tok) return null;

            if (tok.type === "NUM") {
                const numTok = consume();
                const numNode = {
                    type: "NUM",
                    token: numTok,
                    start: numTok.start,
                    end: numTok.end,
                };
                // 与 expr_tree.py 一致：NUM '/' NUM 优先绑定为有理数分数系数（如 1/2x -> (1/2)x）
                const next1 = peek(0);
                const next2 = peek(1);
                if (isOp(next1, "/") && next2 && next2.type === "NUM") {
                    const slash = consume();
                    const denTok = consume();
                    const denNode = {
                        type: "NUM",
                        token: denTok,
                        start: denTok.start,
                        end: denTok.end,
                    };
                    return {
                        type: "FRAC",
                        num: numNode,
                        den: denNode,
                        slash,
                        start: numNode.start,
                        end: denNode.end,
                    };
                }
                return numNode;
            }

            if (tok.type === "VAR") {
                const v = consume();
                return { type: "VAR", token: v, start: v.start, end: v.end };
            }

            if (tok.type === "LPAREN") {
                const open = consume();
                if (peek() && peek().type === "RPAREN") {
                    const close = consume();
                    return {
                        type: "PAREN",
                        open,
                        close,
                        inner: null,
                        closed: true,
                        start: open.start,
                        end: close.end,
                    };
                }
                const inner = canStartExpr(peek()) ? parseAdd() : null;
                let close = null;
                if (peek() && peek().type === "RPAREN") {
                    close = consume();
                }
                return {
                    type: "PAREN",
                    open,
                    close,
                    inner,
                    closed: close !== null,
                    start: open.start,
                    end: close ? close.end : inner ? inner.end : open.end,
                };
            }

            // 缺少分子的分数（如 "/" 或 "/3"）
            if (isOp(tok, "/")) {
                const slash = consume();
                const num = { type: "SLOT", pos: slash.start, start: slash.start, end: slash.start };
                const den = canStartExpr(peek())
                    ? parseUnary()
                    : { type: "SLOT", pos: slash.end, start: slash.end, end: slash.end };
                return {
                    type: "FRAC",
                    num,
                    den,
                    slash,
                    start: slash.start,
                    end: den.end,
                };
            }

            if (tok.type === "BAD") {
                const b = consume();
                return { type: "BAD", token: b, start: b.start, end: b.end };
            }

            return null;
        }

        return parseTop();
    }

    // ---------- 3. AST → KaTeX 字符串（带精确光标、选区高亮与点击定位标记） ----------

    function containsFrac(node) {
        if (!node) return false;
        switch (node.type) {
            case "FRAC":
                return true;
            case "UNARY":
                return containsFrac(node.operand);
            case "PAREN":
                return containsFrac(node.inner);
            case "BINOP":
            case "IMUL":
            case "EQ":
                return containsFrac(node.left) || containsFrac(node.right);
            case "POW":
                return containsFrac(node.base) || containsFrac(node.exp);
            case "POW_SUP":
                return containsFrac(node.base);
            case "SEQ":
                return node.items.some(containsFrac);
            default:
                return false;
        }
    }

    const CARET_TEX = "\\htmlClass{math-caret}{\\kern0pt}";

    function rawToKatex(raw, opts = {}) {
        const text = String(raw ?? "");
        const len = text.length;
        const showCaret = Boolean(opts.showCaret);
        let selStart = typeof opts.selStart === "number" ? opts.selStart : len;
        let selEnd = typeof opts.selEnd === "number" ? opts.selEnd : selStart;
        selStart = Math.max(0, Math.min(len, selStart));
        selEnd = Math.max(0, Math.min(len, selEnd));
        if (selStart > selEnd) {
            const tmp = selStart;
            selStart = selEnd;
            selEnd = tmp;
        }
        const hasSelection = selStart < selEnd;
        const cursor = selStart;

        const tokens = tokenize(text);
        if (tokens.length === 0) {
            return showCaret && !hasSelection ? CARET_TEX : "";
        }

        const ast = parseTokens(tokens);
        let caretPlaced = !showCaret || hasSelection;

        function maybeCaretBefore(idx) {
            if (!caretPlaced && cursor <= idx) {
                caretPlaced = true;
                return CARET_TEX;
            }
            return "";
        }

        function isSelected(idx) {
            return hasSelection && idx >= selStart && idx < selEnd;
        }

        function wrapChar(idx, texBody, extraClass = "") {
            let out = `\\htmlData{pos=${idx}}{${texBody}}`;
            const classes = [];
            if (extraClass) classes.push(extraClass);
            if (isSelected(idx)) classes.push("math-sel");
            if (classes.length > 0) {
                out = `\\htmlClass{${classes.join(" ")}}{${out}}`;
            }
            return out;
        }

        function emitTokenChars(tok, mapper = null, extraClass = "") {
            let out = "";
            for (let k = 0; k < tok.text.length; k++) {
                const idx = tok.start + k;
                const ch = tok.text[k];
                const body = mapper ? mapper(ch) : ch;
                out += maybeCaretBefore(idx) + wrapChar(idx, body, extraClass);
            }
            return out;
        }

        function emitSlot(slotPos, isBoundaryRight = false) {
            const isActive = !caretPlaced && (isBoundaryRight ? cursor <= slotPos : cursor === slotPos);
            if (isActive) {
                caretPlaced = true;
                return `\\htmlClass{math-slot math-slot-active}{\\htmlData{slot=${slotPos}}{${CARET_TEX}\\phantom{0}}}`;
            }
            return `\\htmlClass{math-slot}{\\htmlData{slot=${slotPos}}{\\phantom{0}}}`;
        }

        function emitOpToken(tok, latexOp, spacingKind) {
            const pre = maybeCaretBefore(tok.start);
            const inner = wrapChar(tok.start, latexOp);
            if (spacingKind === "bin") return `${pre}\\mathbin{${inner}}`;
            if (spacingKind === "rel") return `${pre}\\mathrel{${inner}}`;
            return `${pre}${inner}`;
        }

        function shouldUnwrapFracParen(node, isNumerator) {
            if (!node || node.type !== "PAREN" || !node.closed || !node.inner) {
                return false;
            }
            // 若选区覆盖括号边界，则保留括号以便观察选中内容
            if (hasSelection && (isSelected(node.open.start) || isSelected(node.close.start))) {
                return false;
            }
            // 分子闭合括号后紧邻光标（如从分母按左方向键出来），显示淡化括号避免退格困惑
            if (isNumerator && !caretPlaced && cursor === node.end) {
                return false;
            }
            return true;
        }

        function emitParen(node, muted = false) {
            const cls = muted ? "math-muted-paren" : "";
            const useBig = node.closed && containsFrac(node.inner);
            if (useBig) {
                const openPre = maybeCaretBefore(node.open.start);
                const innerTex = node.inner ? emit(node.inner) : "";
                const closePre = node.close ? maybeCaretBefore(node.close.start) : "";
                const openTok = `\\htmlData{pos=${node.open.start}}{\\kern0pt}`;
                const closeTok = node.close ? `\\htmlData{pos=${node.close.start}}{\\kern0pt}` : "";
                const content = `\\left(${openTok}${innerTex}${closePre}${closeTok}\\right)`;
                if (muted) {
                    return `${openPre}\\htmlClass{math-muted-paren}{${content}}`;
                }
                return `${openPre}${content}`;
            }

            let out = maybeCaretBefore(node.open.start);
            out += `\\mathopen{${wrapChar(node.open.start, "(", cls)}}`;
            if (node.inner) {
                out += emit(node.inner);
            }
            if (node.close) {
                out += maybeCaretBefore(node.close.start);
                out += `\\mathclose{${wrapChar(node.close.start, ")", cls)}}`;
            }
            return out;
        }

        function emit(node) {
            if (!node) return "";
            switch (node.type) {
                case "NUM":
                    return emitTokenChars(node.token);

                case "VAR":
                    return emitTokenChars(node.token);

                case "BAD":
                    return emitTokenChars(
                        node.token,
                        (ch) => `\\text{${escapeLatexText(ch)}}`,
                        "math-bad"
                    );

                case "STRAY": {
                    const t = node.token;
                    if (t.type === "RPAREN") {
                        return (
                            maybeCaretBefore(t.start) +
                            `\\mathclose{${wrapChar(t.start, ")", "math-bad")}}`
                        );
                    }
                    return emitTokenChars(
                        t,
                        (ch) => `\\text{${escapeLatexText(ch)}}`,
                        "math-bad"
                    );
                }

                case "SLOT":
                    return emitSlot(node.pos, true);

                case "UNARY": {
                    const opLatex = node.op === "-" ? "-" : "+";
                    const opTex = emitOpToken(node.opTok, opLatex, "ord");
                    const operandTex = node.operand ? emit(node.operand) : "";
                    return `${opTex}${operandTex}`;
                }

                case "BINOP": {
                    const leftTex = emit(node.left);
                    const opLatex =
                        node.op === "*"
                            ? "\\times"
                            : node.op === "·"
                              ? "\\cdot"
                              : node.op;
                    const opTex = emitOpToken(node.opTok, opLatex, "bin");
                    const rightTex = node.right ? emit(node.right) : "";
                    return `${leftTex}${opTex}${rightTex}`;
                }

                case "IMUL": {
                    const leftTex = emit(node.left);
                    const rightTex = emit(node.right);
                    const sep =
                        node.left &&
                        node.right &&
                        node.left.type === "NUM" &&
                        node.right.type === "NUM"
                            ? "\\,"
                            : "";
                    return `${leftTex}${sep}${rightTex}`;
                }

                case "EQ": {
                    const leftTex = node.left ? emit(node.left) : "";
                    const eqTex = emitOpToken(node.opTok, "=", "rel");
                    const rightTex = node.right ? emit(node.right) : "";
                    return `${leftTex}${eqTex}${rightTex}`;
                }

                case "PAREN":
                    return emitParen(node, false);

                case "FRAC": {
                    let pre = "";
                    let numTex = "";
                    const unwrapNum = shouldUnwrapFracParen(node.num, true);
                    if (unwrapNum) {
                        // 光标在 '(' 之前时，把光标放在分数整体前面
                        pre = maybeCaretBefore(node.num.start);
                        numTex = emit(node.num.inner);
                    } else if (
                        node.num &&
                        node.num.type === "PAREN" &&
                        node.num.closed &&
                        node.num.inner &&
                        !hasSelection &&
                        !caretPlaced &&
                        cursor === node.num.end
                    ) {
                        numTex = emitParen(node.num, true);
                    } else if (node.num && node.num.type === "SLOT") {
                        numTex = emitSlot(node.num.pos, true);
                    } else {
                        numTex = emit(node.num);
                    }

                    // 分子末尾（斜杠前）的光标
                    if (!caretPlaced && cursor <= node.slash.start) {
                        caretPlaced = true;
                        numTex += CARET_TEX;
                    }

                    let denTex = "";
                    const unwrapDen = shouldUnwrapFracParen(node.den, false);
                    if (unwrapDen) {
                        denTex = emit(node.den.inner);
                    } else if (node.den && node.den.type === "SLOT") {
                        denTex = emitSlot(node.den.pos, true);
                    } else {
                        denTex = emit(node.den);
                    }

                    // 分母末尾的光标（紧贴分母最后字符后）
                    if (!caretPlaced && cursor <= node.den.end) {
                        caretPlaced = true;
                        denTex += CARET_TEX;
                    }

                    return `${pre}\\dfrac{${numTex}}{${denTex}}`;
                }

                case "POW": {
                    let baseTex =
                        node.base && node.base.type === "SLOT"
                            ? emitSlot(node.base.pos, true)
                            : emit(node.base);

                    // 底数之后、'^' 之前的光标（在基线上）
                    let betweenCaret = "";
                    if (!caretPlaced && cursor <= node.caret.start) {
                        caretPlaced = true;
                        betweenCaret = CARET_TEX;
                    }

                    let expTex =
                        node.exp && node.exp.type === "SLOT"
                            ? emitSlot(node.exp.pos, true)
                            : emit(node.exp);

                    if (!caretPlaced && cursor <= node.exp.end) {
                        caretPlaced = true;
                        expTex += CARET_TEX;
                    }

                    return `{${baseTex}${betweenCaret}}^{${expTex}}`;
                }

                case "POW_SUP": {
                    let baseTex =
                        node.base && node.base.type === "SLOT"
                            ? emitSlot(node.base.pos, true)
                            : emit(node.base);
                    let betweenCaret = "";
                    if (!caretPlaced && cursor <= node.sup.start) {
                        caretPlaced = true;
                        betweenCaret = CARET_TEX;
                    }
                    let expTex = wrapChar(node.sup.start, node.sup.val);
                    if (!caretPlaced && cursor <= node.sup.end) {
                        caretPlaced = true;
                        expTex += CARET_TEX;
                    }
                    return `{${baseTex}${betweenCaret}}^{${expTex}}`;
                }

                case "SEQ":
                    return node.items.map(emit).join("");

                default:
                    return "";
            }
        }

        let result = emit(ast);
        if (!caretPlaced) {
            caretPlaced = true;
            result += CARET_TEX;
        }
        return result;
    }

    /**
     * 根据点击/触控坐标，在 KaTeX 渲染后的容器内找到最贴近的源字符索引。
     * 同时考虑垂直距离（区分分子与分母、底数与指数）和水平位置（左半边 / 右半边）。
     */
    function hitTestPosition(container, clientX, clientY, fallbackLen) {
        if (!container) return fallbackLen;
        const scope = container.querySelector(".katex-html") || container;
        const targets = scope.querySelectorAll("[data-pos], [data-slot]");
        if (!targets.length) return fallbackLen;

        let bestDist = Infinity;
        let bestPos = fallbackLen;

        for (let i = 0; i < targets.length; i++) {
            const el = targets[i];
            const rect = el.getBoundingClientRect();
            if (rect.width === 0 && rect.height === 0) continue;

            const dx =
                clientX < rect.left
                    ? rect.left - clientX
                    : clientX > rect.right
                      ? clientX - rect.right
                      : 0;
            const dy =
                clientY < rect.top
                    ? rect.top - clientY
                    : clientY > rect.bottom
                      ? clientY - rect.bottom
                      : 0;

            // 垂直偏差加权，确保点击分子不会误落到分母（反之亦然）
            const dist = dx * dx + dy * dy * 4;
            if (dist < bestDist) {
                bestDist = dist;
                if (el.dataset.slot !== undefined) {
                    bestPos = Number(el.dataset.slot);
                } else {
                    const pos = Number(el.dataset.pos);
                    const midX = rect.left + rect.width / 2;
                    bestPos = clientX < midX ? pos : pos + 1;
                }
            }
        }
        return Math.max(0, Math.min(fallbackLen, bestPos));
    }

    function renderMathInput(container, raw, opts = {}) {
        const text = String(raw ?? "");
        const placeholder = opts.placeholder || "";
        const showCaret = Boolean(opts.showCaret);
        const katexObj = opts.katex || (typeof window !== "undefined" ? window.katex : null);

        if (!text) {
            container.innerHTML = "";
            if (showCaret) {
                const caret = document.createElement("span");
                caret.className = "math-caret math-caret-empty";
                container.appendChild(caret);
            }
            const ph = document.createElement("span");
            ph.className = "math-input-placeholder";
            ph.textContent = placeholder;
            container.appendChild(ph);
            return;
        }

        if (katexObj) {
            const tex = rawToKatex(text, opts);
            katexObj.render(tex, container, KATEX_OPTS);
            const activeCaret = container.querySelector(".math-caret");
            if (activeCaret && typeof activeCaret.scrollIntoView === "function") {
                activeCaret.scrollIntoView({ block: "nearest", inline: "nearest" });
            }
        } else {
            container.textContent = text;
        }
    }

    return {
        KATEX_OPTS,
        tokenize,
        parseTokens,
        rawToKatex,
        hitTestPosition,
        renderMathInput,
    };
});
