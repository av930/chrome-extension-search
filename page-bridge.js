// ==========================================================================================================
// page-bridge.js - MAIN world helper for Find in Extended
// 페이지 JavaScript 환경(MAIN world)에서 실행되어, content script(isolated world)가 볼 수 없는 편집기 내부 객체
// (CodeMirror 6 EditorView)로 문서 전체 검색과 화면 밖 위치 스크롤을 대신 수행하는 보조 스크립트.
// 편집기 상태(문서, 선택 영역, 캐럿)는 읽기만 하고 변경하지 않으며, 스크롤 위치만 조정한다.
//
// 통신: content script가 .cm-content 요소에 data-ms-req(JSON)를 쓰고 'multi-search-bridge' 이벤트를 발생시키면
// 이 스크립트가 동기적으로 처리해 data-ms-res(JSON)를 쓴다 (격리 월드 간 객체 전달 제약을 피하기 위해 DOM 속성 사용).
// ==========================================================================================================

(function () {
    'use strict';

    if (window.__multiSearchBridgeLoaded) return;
    window.__multiSearchBridgeLoaded = true;

    const MAX_BRIDGE_MATCHES = 1000;

    //------------------------------------------------------------------------------------------------------
    // .cm-content 요소에서 CodeMirror 6 EditorView를 찾는다.
    // 입력: el - 이벤트 발생 요소
    // 출력: EditorView 또는 null
    //------------------------------------------------------------------------------------------------------
    function getEditorView(el) {
        const cmView = el && el.cmView;
        const view = cmView && cmView.view;
        return (view && view.state && view.state.doc && view.contentDOM === el) ? view : null;
    }

    //------------------------------------------------------------------------------------------------------
    // 문서 전체에서 정규식 일치 구간을 찾는다.
    // 입력: view - EditorView, req - { source, flags }
    // 출력: { matches: [[from, to]...], viewport: [from, to] }
    //------------------------------------------------------------------------------------------------------
    function findAll(view, req) {
        const regex = new RegExp(req.source, req.flags.includes('g') ? req.flags : req.flags + 'g');
        const text = view.state.doc.toString();
        const matches = [];
        let m;
        while ((m = regex.exec(text)) !== null) {
            if (m[0].length === 0) { regex.lastIndex++; continue; }
            matches.push([m.index, m.index + m[0].length]);
            if (matches.length >= MAX_BRIDGE_MATCHES) break;
        }
        return { matches, viewport: [view.viewport.from, view.viewport.to] };
    }

    //------------------------------------------------------------------------------------------------------
    // 문서 위치가 스크롤 영역 중앙에 오도록 스크롤한다 (선택 영역·캐럿은 건드리지 않음).
    // 입력: view - EditorView, req - { from }
    // 출력: { ok: true }
    //------------------------------------------------------------------------------------------------------
    function reveal(view, req) {
        const pos = Math.min(Math.max(req.from, 0), view.state.doc.length);
        const block = view.lineBlockAt(pos);
        const scroller = view.scrollDOM;
        scroller.scrollTop = Math.max(0, block.top - (scroller.clientHeight - block.height) / 2);
        return { ok: true };
    }

    window.addEventListener('multi-search-bridge', (event) => {
        const el = event.composedPath()[0];
        if (!el || !el.getAttribute) return;
        let res = null;
        try {
            const req = JSON.parse(el.getAttribute('data-ms-req'));
            const view = getEditorView(el);
            if (view) res = req.op === 'find' ? findAll(view, req) : req.op === 'reveal' ? reveal(view, req) : null;
        } catch (e) {
            res = null;
        }
        if (res) el.setAttribute('data-ms-res', JSON.stringify(res));
    }, true);
})();
