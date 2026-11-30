// ==========================================================================================================
// content.js - In-page text search script with multiple search bars, distinct highlight colors, and navigation
// 웹 페이지 본문에 삽입되어 다중 검색바 오버레이, 실시간 증분 하이라이트, 북마크 및 텍스트 선택 확장을 수행하는 스크립트.
// ==========================================================================================================

(function () {
    'use strict';

    // 중복 스크립트 실행 방지 플래그 검사
    if (window.__chromeSearchExtensionLoaded) {
        return;
    }
    window.__chromeSearchExtensionLoaded = true;

// ## 단계 100: 검색바 고유 하이라이트 팔레트 및 전역 상태 정의
    // ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
    // 다중 검색바별로 자동 할당되는 6가지 테마 색상 팔레트
    const COLOR_PALETTES = [
        {
            name: 'yellow',
            highlight: '#ffe600',
            text: '#000000',
            active: '#ff8f00',
            activeText: '#ffffff',
            activeOutline: '#e65100',
            badge: '#ffd600'
        },
        {
            name: 'cyan',
            highlight: '#00e5ff',
            text: '#000000',
            active: '#0091ea',
            activeText: '#ffffff',
            activeOutline: '#01579b',
            badge: '#00b0ff'
        },
        {
            name: 'magenta',
            highlight: '#ff4081',
            text: '#ffffff',
            active: '#c51162',
            activeText: '#ffffff',
            activeOutline: '#880e4f',
            badge: '#f50057'
        },
        {
            name: 'lime',
            highlight: '#76ff03',
            text: '#000000',
            active: '#2e7d32',
            activeText: '#ffffff',
            activeOutline: '#1b5e20',
            badge: '#64dd17'
        },
        {
            name: 'purple',
            highlight: '#e040fb',
            text: '#ffffff',
            active: '#aa00ff',
            activeText: '#ffffff',
            activeOutline: '#4a148c',
            badge: '#d500f9'
        },
        {
            name: 'orange',
            highlight: '#ff6e40',
            text: '#ffffff',
            active: '#dd2c00',
            activeText: '#ffffff',
            activeOutline: '#bf360c',
            badge: '#ff3d00'
        }
    ];

    // 스토리지와 동기화되는 전역 확장 프로그램 설정 객체
    let config = {
        shortcut: { ctrl: true, alt: false, shift: false, meta: false, key: 'f' },
        highlightColor: '#ffe600',
        activeHighlightColor: '#ff8f00',
        autoMove: true,
        showDashboard: false,
        defaultBarCount: 2,
        lastBarsState: null,
        ignoreDelimiters: '-'
    };

    // UI 인스턴스 및 런타임 제어 상태 변수
    let isBarVisible = false;
    let shadowRoot = null;
    let hostElement = null;
    let commonBar = null;
    let dashboardToggleButton = null;
    let helpDialog = null;
    let barsContainer = null;
    let bookmarksContainer = null;
    let bookmarks = [];
    let bars = [];
    let nextBarId = 1;
    let activeBar = null;

    // 동적 콘텐츠(SPA/무한 스크롤) 감시 상태 - isHighlighting은 확장 자체 DOM 변경을 무시하기 위한 가드 플래그
    let domObserver = null;
    let domObserverTimer = null;
    let isHighlighting = false;
    const DOM_OBSERVER_DELAY = 400;

    // 북마크 핀 생성 시 내부를 채울 생동감 있는 16가지 고유 색상 목록
    const BOOKMARK_COLORS = [
        '#29b6f6', '#ab47bc', '#26a69a', '#ffa726',
        '#ef5350', '#ec407a', '#7e57c2', '#42a5f5',
        '#26c6da', '#66bb6a', '#9ccc65', '#d4e157',
        '#ffee58', '#ffca28', '#8d6e63', '#78909c'
    ];

    //------------------------------------------------------------------------------------------------------
    // 북마크 핀 아이콘에 할당할 랜덤 색상 코드를 반환한다.
    // 입력: 없음
    // 출력: 16진수 색상 코드 문자열 (예: '#29b6f6')
    //------------------------------------------------------------------------------------------------------
    function getRandomBookmarkColor() {
        return BOOKMARK_COLORS[Math.floor(Math.random() * BOOKMARK_COLORS.length)];
    }

// ## 단계 110: 페이지 로딩 감지 및 검색 제한 상태 관리
    // ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
    // 최소 증분 검색 글자 수 및 로딩 중 안내 메시지 상수
    const MIN_SEARCH_LENGTH = 3;
    const LOADING_NOTICE_TEXT = '페이지 로딩완료후 검색 가능';
    let isPageLoading = (document.readyState !== 'complete');

    //------------------------------------------------------------------------------------------------------
    // 페이지 로딩 완료 시 호출되어 로딩 상태 플래그를 해제하고 안내 문구를 제거한다.
    // 입력: 없음
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    function handlePageLoaded() {
        if (!isPageLoading) return;
        isPageLoading = false;
        clearLoadingNoticeFromAllBars();
    }

    // 대용량 페이지 로딩 완료 이벤트 감시 (load 및 readystatechange 대응)
    if (isPageLoading) {
        window.addEventListener('load', handlePageLoaded, { once: true });
        document.addEventListener('readystatechange', () => {
            if (document.readyState === 'complete') {
                handlePageLoaded();
            }
        });
    }

    //------------------------------------------------------------------------------------------------------
    // 로딩 완료 후 모든 검색바에서 로딩 안내 메시지를 제거하고 입력 상태를 초기화한다.
    // 입력: 없음
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    function clearLoadingNoticeFromAllBars() {
        bars.forEach(bar => {
            if (bar.isLoadingNotice || (bar.ui && bar.ui.input && bar.ui.input.value === LOADING_NOTICE_TEXT)) {
                bar.isLoadingNotice = false;
                bar.ui.input.value = '';
                bar.query = '';
                bar.ui.input.classList.remove('loading-notice');
                bar.ui.inputBox.classList.remove('loading-notice-box');
                bar.ui.btnClear.classList.remove('visible');
                updateCountDisplay(bar, 0, 0);
            }
        });
    }

// ## 단계 200: 로컬 스토리지 데이터 저장 및 관리
    // ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
    //------------------------------------------------------------------------------------------------------
    // chrome.storage.local에 저장된 북마크 배열 데이터를 비동기 조회하여 메모리에 로드한다.
    // 입력: callback - 로드 완료 후 실행할 콜백 함수
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    function loadBookmarks(callback) {
        if (!chrome.runtime?.id) {
            if (callback) callback();
            return;
        }
        chrome.storage.local.get(['bookmarks'], (result) => {
            bookmarks = Array.isArray(result.bookmarks) ? result.bookmarks : [];
            if (callback) callback();
        });
    }

    //------------------------------------------------------------------------------------------------------
    // 현재 메모리의 북마크 배열을 chrome.storage.local에 영구 저장한다.
    // 입력: 없음
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    function saveBookmarks() {
        if (!chrome.runtime?.id) return;
        chrome.storage.local.set({ bookmarks: bookmarks });
    }

    //------------------------------------------------------------------------------------------------------
    // chrome.storage.local에서 사용자 설정(단축키, 바 개수, 색상, 무시구분자 등)을 불러온다.
    // 입력: callback - 설정 로드 완료 후 실행할 콜백 함수
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    function loadConfig(callback) {
        if (!chrome.runtime?.id) {
            if (callback) callback();
            return;
        }
        chrome.storage.local.get([
            'shortcut',
            'highlightColor',
            'activeHighlightColor',
            'autoMove',
            'showDashboard',
            'defaultBarCount',
            'lastBarsState',
            'ignoreDelimiters'
        ], (result) => {
            config._loaded = true;
            if (chrome.runtime.lastError) {
                if (callback) callback();
                return;
            }
            // 단축키 설정 적용
            if (result.shortcut) config.shortcut = result.shortcut;

            // 1번 검색바 일반 하이라이트 색상 설정 적용
            if (result.highlightColor) {
                config.highlightColor = result.highlightColor;
                COLOR_PALETTES[0].highlight = result.highlightColor;
                COLOR_PALETTES[0].badge = result.highlightColor;
            }

            // 1번 검색바 활성 하이라이트 색상 설정 적용
            if (result.activeHighlightColor) {
                config.activeHighlightColor = result.activeHighlightColor;
                COLOR_PALETTES[0].active = result.activeHighlightColor;
            }

            // 기타 사용자 옵션(자동 이동, 검색바 개수, 무시구분자) 동기화
            if (typeof result.autoMove === 'boolean') config.autoMove = result.autoMove;
            config.showDashboard = result.showDashboard === true;
            if (typeof result.defaultBarCount === 'number') config.defaultBarCount = result.defaultBarCount;
            if (Array.isArray(result.lastBarsState)) config.lastBarsState = result.lastBarsState;
            if (typeof result.ignoreDelimiters === 'string') config.ignoreDelimiters = result.ignoreDelimiters;

            updateDashboardVisibility();
            if (callback) callback();
        });
    }

    //------------------------------------------------------------------------------------------------------
    // 현재 열려있는 검색바들의 상태(옵션값, 검색어 등)를 저장하여 재실행 시 복원할 수 있도록 한다.
    // 입력: 없음
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    function saveBarsState() {
        if (!chrome.runtime?.id) return;
        if (bars.length === 0) return;
        const state = bars.map(b => ({
            caseSensitive: !!b.caseSensitive,
            wholeWord: !!b.wholeWord,
            useRegex: !!b.useRegex,
            query: b.query || ''
        }));
        config.lastBarsState = state;
        chrome.storage.local.set({ lastBarsState: state });
    }

    // Chrome Storage 쓰기 한도 쿼터(분당 120회)를 보호하기 위한 저장 디바운스 함수
    let saveBarsStateTimer = null;
    function debouncedSaveBarsState(delay = 400) {
        if (saveBarsStateTimer) clearTimeout(saveBarsStateTimer);
        saveBarsStateTimer = setTimeout(() => {
            saveBarsState();
        }, delay);
    }

    // 빠른 타이핑 시 불필요한 전체 DOM 재탐색을 방지하는 검색 디바운스 함수 (80ms)
    let searchDebounceTimer = null;
    function debouncedPerformAllSearches(bar, delay = 80) {
        if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
        searchDebounceTimer = setTimeout(() => {
            performAllSearches(bar);
        }, delay);
    }

    // 다른 탭이나 팝업에서 변경된 스토리지 이벤트를 실시간 감지하여 반영
    chrome.storage.onChanged.addListener((changes, areaName) => {
        // 로컬 스토리지 동기화 (북마크 및 패키지 로드 시각)
        if (areaName === 'local') {
            if (changes.packageLoadTime && shadowRoot) {
                const versionTag = shadowRoot.getElementById('extensionVersionTag');
                if (versionTag) {
                    versionTag.textContent = `ver ${changes.packageLoadTime.newValue}`;
                    versionTag.title = `Local Package Loaded: ${changes.packageLoadTime.newValue} - multi-search 도움말`;
                }
            }
            if (changes.bookmarks) {
                bookmarks = changes.bookmarks.newValue || [];
                if (isBarVisible) {
                    renderBookmarks();
                }
            }
            return;
        }

        // 로컬 환경설정 변경 사항 반영
        if (areaName !== 'local') return;
        if (changes.showDashboard) {
            config.showDashboard = changes.showDashboard.newValue === true;
            updateDashboardVisibility();
        }
        if (changes.shortcut) config.shortcut = changes.shortcut.newValue;
        if (changes.highlightColor) {
            config.highlightColor = changes.highlightColor.newValue;
            COLOR_PALETTES[0].highlight = config.highlightColor;
            COLOR_PALETTES[0].badge = config.highlightColor;
            performAllSearches();
        }
        if (changes.activeHighlightColor) {
            config.activeHighlightColor = changes.activeHighlightColor.newValue;
            COLOR_PALETTES[0].active = config.activeHighlightColor;
            performAllSearches();
        }
        if (changes.autoMove) config.autoMove = changes.autoMove.newValue;
        if (changes.defaultBarCount) config.defaultBarCount = changes.defaultBarCount.newValue;
        if (changes.lastBarsState) config.lastBarsState = changes.lastBarsState.newValue;
        if (changes.ignoreDelimiters) config.ignoreDelimiters = changes.ignoreDelimiters.newValue;
    });

// ## 단계 250: 확장 프로그램 버전 및 패키지 로드 시각 관리
    // ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
    //------------------------------------------------------------------------------------------------------
    // Date 객체를 YYMMDD.HHmm 형식(예: 261003.1432)의 버전 문자열로 변환한다.
    // 입력: date - Date 객체 (기본값: 현재 시각)
    // 출력: "YYMMDD.HHmm" 형태의 포맷팅된 문자열
    //------------------------------------------------------------------------------------------------------
    function formatPackageLoadTime(date = new Date()) {
        const yy = String(date.getFullYear()).slice(-2);
        const mm = String(date.getMonth() + 1).padStart(2, '0');
        const dd = String(date.getDate()).padStart(2, '0');
        const hh = String(date.getHours()).padStart(2, '0');
        const min = String(date.getMinutes()).padStart(2, '0');
        return `${yy}${mm}${dd}.${hh}${min}`;
    }

    //------------------------------------------------------------------------------------------------------
    // 확장 프로그램 버전을 비동기 조회한다.
    // 마켓플레이스로부터 업데이트된 경우 manifest.version을 반환하고,
    // 로컬 패키지로 로드된 경우 브라우저에 패키지가 로드된 시각(YYMMDD.HHmm)을 반환한다.
    // 입력: callback - (versionStr, isStore) 콜백 함수
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    function getDisplayVersion(callback) {
        if (!chrome.runtime?.id) {
            callback('reload required', false);
            return;
        }
        let manifest;
        try {
            manifest = chrome.runtime.getManifest();
        } catch (error) {
            if (!error.message.includes('Extension context invalidated')) throw error;
            callback('reload required', false);
            return;
        }
        const isFromStore = Boolean(manifest.update_url && manifest.update_url.includes('google.com'));

        if (isFromStore && manifest.version) {
            callback(manifest.version, true);
            return;
        }

        if (chrome.storage && chrome.storage.local) {
            chrome.storage.local.get(['packageLoadTime'], (result) => {
                if (result && result.packageLoadTime) {
                    callback(result.packageLoadTime, false);
                } else {
                    const nowStr = formatPackageLoadTime(new Date());
                    chrome.storage.local.set({ packageLoadTime: nowStr });
                    callback(nowStr, false);
                }
            });
        } else {
            callback(formatPackageLoadTime(new Date()), false);
        }
    }

// ## 단계 300: Shadow DOM 기반 검색 UI 루트 컨테이너 및 공통 바 생성
    // ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
    //------------------------------------------------------------------------------------------------------
    // 웹 페이지 고유 CSS와 격리된 Shadow DOM 루트와 상단 공통 바 및 검색바 컨테이너를 생성한다.
    // 기존에 루트 요소가 DOM에서 분리되었을 경우 재부착 처리를 함께 수행한다.
    // 입력: 없음
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    function updateDashboardVisibility() {
        const isVisible = config.showDashboard;
        if (commonBar) {
            commonBar.style.display = isVisible ? '' : 'none';
        }
        if (dashboardToggleButton) {
            const action = isVisible ? '닫기' : '열기';
            dashboardToggleButton.title = `대시보드 패널 ${action}`;
            dashboardToggleButton.setAttribute('aria-label', `대시보드 패널 ${action}`);
            dashboardToggleButton.setAttribute('aria-expanded', String(isVisible));
        }
    }

    function setDashboardVisible(isVisible) {
        config.showDashboard = isVisible;
        updateDashboardVisibility();
        if (chrome.runtime?.id) chrome.storage.local.set({ showDashboard: isVisible });
    }

    function showHelpDialog() {
        if (!chrome.runtime?.id) return;
        if (!helpDialog) {
            helpDialog = document.createElement('dialog');
            helpDialog.className = 'help-dialog';
            helpDialog.setAttribute('aria-labelledby', 'multiSearchHelpTitle');
            helpDialog.innerHTML = `
                <header class="help-header">
                    <h2 id="multiSearchHelpTitle">multi-search 도움말</h2>
                    <button type="button" class="help-close" aria-label="도움말 닫기" title="도움말 닫기 (Esc)">
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
                    </button>
                    <div class="help-tabs" role="tablist" aria-label="도움말 분류">
                        <button type="button" class="help-tab" id="helpSearchTab" role="tab" aria-selected="true" aria-controls="helpSearchPanel">search bar</button>
                        <button type="button" class="help-tab" id="helpSettingTab" role="tab" aria-selected="false" aria-controls="helpSettingPanel" tabindex="-1">setting</button>
                    </div>
                </header>
                <div class="help-body" id="helpSearchPanel" role="tabpanel" aria-labelledby="helpSearchTab" tabindex="0">
                    <p>여러 검색어를 서로 다른 색상으로 찾고, 각 검색바에서 독립적으로 이동하는 페이지 검색 도구입니다.</p>
                    <figure class="help-figure">
                        <div class="help-image-scroll"><img class="help-search-image" alt="multi-search의 대시보드와 두 개의 검색바. 왼쪽부터 패널 토글, 추가, 닫기, 색상, 검색어와 건수, 이전·다음, MatchCase, ByWord, RegExp, 북마크 핀이 배치됩니다." width="730" height="155"></div>
                        <figcaption>실제 UI 예시. 아래 항목은 검색바의 왼쪽부터 오른쪽 순서입니다.</figcaption>
                    </figure>
                    <section aria-labelledby="helpSearchTitle">
                        <h3 id="helpSearchTitle">검색바 항목</h3>
                        <ol class="help-items">
                            <li><strong><span class="help-preview" data-controls=".btn-dashboard-toggle" aria-hidden="true" inert></span>위·아래 화살표: 대시보드</strong><p>첫 검색바 왼쪽에만 표시됩니다. 위 화살표로 열고 아래 화살표로 닫으며, 설정의 dashboard 패널표시와 동기화됩니다.</p></li>
                            <li><strong><span class="help-preview" data-controls=".btn-add" aria-hidden="true" inert></span>+: 검색바 추가</strong><p>다른 검색어를 별도의 바에서 검색합니다. 바마다 색상, 일치 옵션, 현재 위치가 독립적입니다.</p></li>
                            <li><strong><span class="help-preview" data-controls=".btn-close" aria-hidden="true" inert></span>닫기: 검색바 제거</strong><p>해당 바와 하이라이트를 제거합니다. 마지막 바를 닫으면 전체 검색창이 숨겨집니다.</p></li>
                            <li><strong><span class="help-preview" data-controls=".color-badge" aria-hidden="true" inert></span>색상 점: 하이라이트 색상</strong><p>검색어마다 고유 색상을 사용하고 현재 일치는 별도 활성 색상으로 표시합니다. 입력창을 선택하면 해당 검색바가 활성화됩니다.</p></li>
                            <li><strong><span class="help-preview" data-controls=".search-label" aria-hidden="true" inert></span>검색어 입력</strong><p>3글자부터 자동 검색합니다. 1~2글자는 Enter로 실행합니다. 페이지 로딩 중에는 검색을 기다립니다. 페이지에서 선택한 짧은 텍스트는 검색창을 열 때 자동 입력됩니다.</p></li>
                            <li><strong><span class="help-preview" data-controls=".count-info,.btn-clear" aria-hidden="true" inert></span>일치 건수 / 검색어 지우기</strong><p>현재 일치 위치와 전체 건수를 표시합니다. 입력창 안의 닫기 아이콘은 검색어와 해당 하이라이트를 지웁니다.</p></li>
                            <li><strong><span class="help-preview" data-controls=".nav-group" aria-hidden="true" inert></span>왼쪽·오른쪽 화살표: 이전·다음</strong><p>활성 검색어의 일치 위치로 스크롤합니다. 마지막과 처음 사이를 순환하며, 접힌 details 영역은 펼쳐서 보여줍니다.</p></li>
                            <li><strong><span class="help-preview" data-controls=".opt-case,.opt-word,.opt-regex" aria-hidden="true" inert></span>검색 옵션</strong><p>MatchCase는 대소문자 구분, ByWord는 단어 단위 일치, RegExp는 정규 표현식 검색입니다. 잘못된 정규식은 입력창 테두리로 표시됩니다.</p></li>
                            <li><strong><span class="help-preview" data-controls=".btn-bookmark" aria-hidden="true" inert></span>핀: 북마크 저장</strong><p>현재 페이지 URL과 검색어를 저장하고 대시보드를 엽니다. 색상 핀을 누르면 저장한 페이지와 검색어를 불러오며, 핀 아래 닫기 아이콘으로 삭제합니다.</p></li>
                        </ol>
                    </section>
                    <section aria-labelledby="helpDashboardTitle">
                        <h3 id="helpDashboardTitle">대시보드 항목</h3>
                        <dl class="help-details">
                            <dt><span class="help-preview" data-controls=".extension-version-tag" aria-hidden="true" inert></span>버전 / 도움말</dt><dd>스토어 설치는 확장 버전, 로컬 설치는 패키지 로드 시각을 표시합니다. 클릭하면 이 도움말이 열립니다.</dd>
                            <dt><span class="help-preview" data-controls=".btn-fast-prev,.btn-thick-prev,.btn-thick-next,.btn-fast-next" aria-hidden="true" inert></span>1단어 / 3단어 선택 확장</dt><dd>선택 범위를 해당 방향으로 1단어 또는 3단어 확장합니다. 선택이 없으면 현재 검색 일치를 기준으로 시작하며, 검색어는 바꾸지 않습니다.</dd>
                            <dt><span class="help-preview" data-controls=".btn-text-select" aria-hidden="true" inert></span>선택 텍스트 복사</dt><dd>선택한 텍스트 또는 현재 검색 일치를 클립보드에 복사합니다. 성공하면 Copied!가 잠시 표시됩니다.</dd>
                            <dt><span class="help-preview" data-controls=".btn-pin-clip|.btn-bookmark,.btn-clip-delete|.btn-clear" aria-hidden="true" inert></span>오른쪽 색상 핀</dt><dd>저장된 북마크를 열거나 삭제합니다. 북마크는 다른 페이지에서도 같은 목록을 공유합니다.</dd>
                        </dl>
                    </section>
                    <section aria-labelledby="helpKeysTitle">
                        <h3 id="helpKeysTitle">키보드</h3>
                        <dl class="help-details">
                            <dt><kbd>Ctrl + F</kbd> (기본값)</dt><dd>검색창 열기. 확장 설정에서 변경하거나 초기화할 수 있습니다.</dd>
                            <dt><kbd>Enter</kbd> / <kbd>Shift + Enter</kbd></dt><dd>검색 입력창에서 검색을 실행하거나 다음 / 이전 일치로 이동합니다.</dd>
                            <dt><kbd>F3</kbd> / <kbd>Shift + F3</kbd> / <kbd>F4</kbd></dt><dd>활성 검색바의 다음 / 이전 / 이전 일치로 이동합니다.</dd>
                            <dt><kbd>Esc</kbd></dt><dd>검색 입력창에서는 해당 바를 닫고, 페이지에서는 전체 검색창을 닫습니다. 도움말이 열려 있으면 도움말만 닫습니다.</dd>
                        </dl>
                    </section>
                    <section aria-labelledby="helpLimitsTitle">
                        <h3 id="helpLimitsTitle">검색 범위와 제한</h3>
                        <p>페이지 본문, 접근 가능한 open Shadow DOM과 동일 출처 iframe을 검색하고, 동적 콘텐츠가 추가되면 다시 검색합니다. 숨겨진 영역과 편집 중인 contenteditable은 제외하며, 바당 최대 1,000개 일치를 표시합니다.</p>
                        <p>교차 출처 iframe, closed Shadow DOM, 이미지·canvas 안의 글자, Chrome 보호 페이지와 내장 PDF 뷰어는 검색할 수 없습니다. 확장을 다시 로드한 뒤에는 기존 페이지도 새로고침해야 합니다.</p>
                    </section>
                </div>
                <div class="help-body" id="helpSettingPanel" role="tabpanel" aria-labelledby="helpSettingTab" tabindex="0" hidden>
                    <p>브라우저 툴바의 multi-search 아이콘을 누르면 아래 설정 화면이 열립니다.</p>
                    <figure class="help-figure">
                        <img class="help-setting-image" alt="multi-search 설정 화면. 검색창 열기, 검색 호출 단축키, dashboard 패널표시, 기본 검색바 개수, 자동 이동, 무시구분자, 일반·활성 하이라이트 색상과 피드백 연락처가 표시됩니다." width="360" height="347">
                        <figcaption>기본값으로 캡처한 실제 설정 화면입니다. 아래 라벨은 화면의 각 항목과 대응합니다.</figcaption>
                    </figure>
                    <section aria-labelledby="helpSettingItemsTitle">
                        <h3 id="helpSettingItemsTitle">설정 화면 항목</h3>
                        <ol class="help-items">
                            <li><strong><span class="help-setting-label help-setting-action" aria-hidden="true">현재 페이지에서 검색창 열기</span>검색 시작</strong><p>현재 탭에 검색바를 열고 설정 팝업을 닫습니다. Chrome 보호 페이지처럼 확장을 실행할 수 없는 페이지에서는 사용할 수 없습니다.</p></li>
                            <li><strong><span class="help-setting-label" aria-hidden="true">검색 호출 단축키 · Ctrl + F · 변경 · 초기화</span>호출 키 변경</strong><p>변경을 누르고 원하는 키 조합을 입력해 저장합니다. 초기화는 기본 Ctrl + F로 복원합니다.</p></li>
                            <li><strong><span class="help-setting-label" aria-hidden="true">dashboard 패널표시</span>대시보드 표시</strong><p>체크하면 대시보드를 표시합니다. 첫 검색바 왼쪽 위·아래 화살표로 여닫은 상태와 양방향으로 동기화됩니다.</p></li>
                            <li><strong><span class="help-setting-label" aria-hidden="true">기본 검색바 개수 (초기값) · 2 개</span>초기 구성</strong><p>초기 검색바 개수를 1~6개로 지정합니다. 변경하면 이전 검색바 구성은 초기화되어 다음 생성 시 새 개수를 사용합니다. 검색바의 + 버튼으로 더 추가할 수 있습니다.</p></li>
                            <li><strong><span class="help-setting-label" aria-hidden="true">첫 일치 항목 자동 이동 (Auto-Move)</span>자동 스크롤</strong><p>켜면 검색 시 첫 일치 위치로 자동 이동합니다. 끄면 현재 화면 위치를 유지하고 화살표나 단축키로 직접 이동합니다.</p></li>
                            <li><strong><span class="help-setting-label" aria-hidden="true">선택기능 무시구분자 · -</span>단어 선택 확장</strong><p>대시보드에서 단어 선택을 확장할 때 입력한 문자를 구분자로 취급하지 않습니다. 기본 -는 im-him을 하나의 단어로 연결합니다. 검색 옵션의 ByWord와는 별도 설정입니다.</p></li>
                            <li><strong><span class="help-setting-label" aria-hidden="true">1번 검색바 하이라이트 색상 <span class="color-badge" style="background-color: #ffe600"></span><span class="color-badge" style="background-color: #ff8f00"></span></span>일반 / 활성 색상</strong><p>일반 색상은 첫 검색바의 전체 일치 항목, 활성 색상은 현재 선택한 일치 항목에 사용됩니다. 각 색상 칸을 눌러 변경합니다. 다른 검색바는 고유 팔레트를 사용합니다.</p></li>
                            <li><strong><span class="help-setting-label" aria-hidden="true">Donate &amp; feedback</span>후원 / 피드백</strong><p>설정 화면에 표시된 av9300@gmail.com으로 피드백을 보낼 수 있습니다.</p></li>
                        </ol>
                    </section>
                    <section aria-labelledby="helpSettingsTitle">
                        <h3 id="helpSettingsTitle">설정과 자동 저장</h3>
                        <p>확장 아이콘에서 검색창 열기, 호출 단축키, 대시보드 표시, 기본 검색바 개수(1~6), 첫 일치 자동 이동, 단어 확장 시 무시할 구분자(기본 -), 첫 검색바의 일반·활성 하이라이트 색상을 설정합니다. 설정은 즉시 저장됩니다.</p>
                        <p>마지막 검색바 개수·검색어·일치 옵션을 기억해 다음 실행 시 복원합니다. 기본 바 개수를 변경하면 이전 바 구성은 초기화됩니다. 후원·피드백 연락처는 설정창에 표시됩니다.</p>
                    </section>
                </div>
            `;
            helpDialog.querySelector('.help-setting-image').src = chrome.runtime.getURL('help-setting.png');
            helpDialog.querySelectorAll('.help-tab').forEach(tab => {
                tab.addEventListener('click', () => {
                    helpDialog.querySelectorAll('.help-tab').forEach(otherTab => {
                        const selected = otherTab === tab;
                        otherTab.setAttribute('aria-selected', String(selected));
                        otherTab.tabIndex = selected ? 0 : -1;
                        helpDialog.querySelector(`#${otherTab.getAttribute('aria-controls')}`).hidden = !selected;
                    });
                    helpDialog.scrollTop = 0;
                });
            });
            helpDialog.querySelector('.help-search-image').src = chrome.runtime.getURL('help-search-bar.png');
            helpDialog.querySelector('.help-close').addEventListener('click', () => helpDialog.close());
            helpDialog.addEventListener('click', event => {
                if (event.target !== helpDialog) return;
                const rect = helpDialog.getBoundingClientRect();
                if (event.clientX < rect.left || event.clientX > rect.right ||
                    event.clientY < rect.top || event.clientY > rect.bottom) helpDialog.close();
            });
            shadowRoot.appendChild(helpDialog);
        }
        helpDialog.querySelectorAll('.help-preview').forEach(preview => {
            preview.replaceChildren();
            preview.dataset.controls.split(',').forEach(selectors => {
                const source = selectors.split('|').map(selector => barsContainer.querySelector(selector)).find(Boolean);
                if (!source) return;
                const clone = source.cloneNode(true);
                clone.removeAttribute('id');
                clone.querySelectorAll('[id]').forEach(element => element.removeAttribute('id'));
                preview.appendChild(clone);
            });
        });
        if (!helpDialog.open) helpDialog.showModal();
    }

    function createUI() {
        // 이미 유효하게 DOM에 부착되어 있다면 재사용
        if (shadowRoot && hostElement && hostElement.isConnected) return;

        // DOM에서 일시 분리된 경우 본문에 재연결
        if (hostElement && !hostElement.isConnected) {
            (document.body || document.documentElement).appendChild(hostElement);
            return;
        }

        // 기존 고아 루트 요소가 존재하면 정리
        const oldRoot = document.getElementById('chrome-ext-search-root');
        if (oldRoot) {
            oldRoot.remove();
        }

        // 최상위 호스트 컨테이너 엘리먼트 생성 및 고정 위치 지정
        hostElement = document.createElement('div');
        hostElement.id = 'chrome-ext-search-root';
        hostElement.style.setProperty('position', 'fixed', 'important');
        hostElement.style.setProperty('top', '10px', 'important');
        hostElement.style.setProperty('right', '14px', 'important');
        hostElement.style.setProperty('z-index', '2147483647', 'important');
        hostElement.style.setProperty('display', 'none', 'important');
        hostElement.style.setProperty('margin', '0', 'important');
        hostElement.style.setProperty('padding', '0', 'important');
        hostElement.style.setProperty('transform', 'none', 'important');
        hostElement.style.fontFamily = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

        // 캡슐화된 Shadow DOM 트리 생성
        shadowRoot = hostElement.attachShadow({ mode: 'open' });

        const style = document.createElement('style');
        style.textContent = `
            * {
                box-sizing: border-box;
                margin: 0;
                padding: 0;
            }
            .bars-container {
                display: flex;
                flex-direction: column;
                gap: 6px;
                align-items: flex-end;
                max-width: calc(100vw - 28px);
            }
            .search-bar {
                position: relative;
                display: flex;
                align-items: center;
                background-color: #2b2d3c;
                border: 1px solid #3d4054;
                border-radius: 9999px;
                padding: 4px 10px;
                gap: 6px;
                color: #e1e3ea;
                font-size: 13px;
                box-shadow: 0 6px 20px rgba(0, 0, 0, 0.55);
                user-select: none;
                white-space: nowrap;
                flex-shrink: 0;
                transition: opacity 0.15s ease, border-color 0.15s ease;
            }
            .search-bar.active-bar {
                border-color: #5b6282;
            }
            .btn-dashboard-toggle {
                position: absolute;
                top: 50%;
                left: -29px;
                transform: translateY(-50%);
                width: 22px;
                height: 22px;
                border: none;
                outline: none;
                border-radius: 50%;
                background-color: #383a4c;
                color: #d1d4e2;
                display: flex;
                align-items: center;
                justify-content: center;
                cursor: pointer;
                padding: 0;
                z-index: 1;
                transition: background-color 0.12s, color 0.12s;
            }
            .btn-dashboard-toggle:hover {
                background-color: #4d72b8;
                color: #ffffff;
            }
            .btn-dashboard-toggle svg {
                width: 14px;
                height: 14px;
                fill: currentColor;
                transform: rotate(-90deg);
            }
            .btn-dashboard-toggle[aria-expanded="true"] svg {
                transform: rotate(90deg);
            }
            .btn-add {
                background-color: #383a4c;
                border: none;
                outline: none;
                border-radius: 50%;
                width: 22px;
                height: 22px;
                color: #d1d4e2;
                display: flex;
                align-items: center;
                justify-content: center;
                cursor: pointer;
                padding: 0;
                flex-shrink: 0;
                transition: background-color 0.12s, color 0.12s, transform 0.12s;
            }
            .btn-add:hover {
                background-color: #4d72b8;
                color: #ffffff;
                transform: scale(1.08);
            }
            .btn-add svg {
                width: 14px;
                height: 14px;
                fill: currentColor;
            }
            .color-badge {
                width: 10px;
                height: 10px;
                border-radius: 50%;
                flex-shrink: 0;
                box-shadow: 0 0 4px rgba(0, 0, 0, 0.4);
            }
            .search-label {
                color: #d1d4e2;
                font-size: 12px;
                font-weight: 500;
                white-space: nowrap;
                flex-shrink: 0;
            }
            .input-box {
                display: flex;
                align-items: center;
                background-color: #161722;
                border: 1.5px solid #36384a;
                border-radius: 9999px;
                padding: 2px 6px 2px 10px;
                gap: 6px;
                flex-shrink: 1;
                min-width: 140px;
                transition: border-color 0.15s;
            }
            .input-box:focus-within {
                border-color: #4d72b8;
            }
            .input-box.invalid {
                border-color: #f38688 !important;
            }
            .input-box.loading-notice-box {
                border-color: #f59e0b !important;
            }
            .search-input {
                background: transparent;
                border: none;
                outline: none;
                color: #ffffff;
                font-size: 12px;
                width: 115px;
                min-width: 60px;
                font-family: inherit;
            }
            .search-input.loading-notice {
                color: #f59e0b !important;
                width: 160px !important;
                font-size: 11px !important;
            }
            .search-input::placeholder {
                color: #5c6072;
            }
            .count-info {
                color: #8f95a8;
                font-size: 11px;
                min-width: 42px;
                text-align: right;
                white-space: nowrap;
            }
            .btn-clear {
                background: #2b2e3e;
                border: none;
                outline: none;
                color: #8f95a8;
                border-radius: 50%;
                width: 15px;
                height: 15px;
                display: flex;
                align-items: center;
                justify-content: center;
                cursor: pointer;
                font-size: 9px;
                line-height: 1;
                padding: 0;
                visibility: hidden;
                transition: background-color 0.1s, color 0.1s;
            }
            .btn-clear.visible {
                visibility: visible;
            }
            .btn-clear:hover {
                background-color: #3f445c;
                color: #ffffff;
            }
            .nav-group {
                display: flex;
                align-items: center;
                background-color: #383a4c;
                border-radius: 9999px;
                padding: 1px 3px;
                gap: 2px;
                flex-shrink: 0;
            }
            .btn-nav {
                background: transparent;
                border: none;
                outline: none;
                color: #e2e5f2;
                border-radius: 9999px;
                width: 22px;
                height: 22px;
                display: flex;
                align-items: center;
                justify-content: center;
                cursor: pointer;
                padding: 0;
                transition: background-color 0.1s, color 0.1s;
            }
            .btn-nav:hover {
                background-color: rgba(255, 255, 255, 0.2);
                color: #ffffff;
            }
            .btn-nav svg {
                width: 14px;
                height: 14px;
                fill: currentColor;
                stroke: currentColor;
                stroke-width: 1px;
            }
            .btn-close {
                background-color: #383a4c;
                border: none;
                outline: none;
                border-radius: 50%;
                width: 22px;
                height: 22px;
                color: #c0c4d6;
                display: flex;
                align-items: center;
                justify-content: center;
                cursor: pointer;
                font-size: 11px;
                padding: 0;
                flex-shrink: 0;
                transition: background-color 0.1s, color 0.1s;
            }
            .btn-close:hover {
                background-color: #ed4245;
                color: #ffffff;
            }
            .options-group {
                display: flex;
                align-items: center;
                gap: 8px;
                flex-shrink: 0;
            }
            .opt-label {
                display: flex;
                align-items: center;
                gap: 4px;
                color: #c8cbd8;
                font-size: 12px;
                font-weight: 500;
                cursor: pointer;
                user-select: none;
                white-space: nowrap;
                flex-shrink: 0;
                transition: color 0.1s;
            }
            .opt-label:hover {
                color: #ffffff;
            }
            .opt-label.active {
                color: #ffffff;
            }
            .opt-label input[type="checkbox"] {
                -webkit-appearance: none;
                appearance: none;
                background-color: #383a4c;
                border: 1px solid #5a5d73;
                border-radius: 3px;
                width: 13px;
                height: 13px;
                cursor: pointer;
                margin: 0;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                position: relative;
                flex-shrink: 0;
                transition: background-color 0.12s, border-color 0.12s;
            }
            .opt-label input[type="checkbox"]:hover {
                border-color: #8c90a8;
            }
            .opt-label input[type="checkbox"]:checked {
                background-color: #4d72b8;
                border-color: #6088d4;
            }
            .opt-label input[type="checkbox"]:checked::after {
                content: '';
                width: 3px;
                height: 6px;
                border: solid #ffffff;
                border-width: 0 2px 2px 0;
                transform: rotate(45deg);
                position: relative;
                top: -1px;
            }
            .btn-bookmark {
                background: transparent;
                border: none;
                outline: none;
                color: #38bdf8;
                border-radius: 50%;
                width: 24px;
                height: 24px;
                display: flex;
                align-items: center;
                justify-content: center;
                cursor: pointer;
                padding: 0;
                flex-shrink: 0;
                transition: color 0.15s, background-color 0.15s, transform 0.15s;
            }
            .btn-bookmark:hover {
                background-color: rgba(56, 189, 248, 0.2);
                color: #7dd3fc;
                transform: scale(1.15);
            }
            .btn-bookmark svg {
                width: 16px;
                height: 16px;
            }
            .bookmarks-bar {
                display: flex;
                flex-direction: row-reverse;
                align-items: center;
                gap: 8px;
                max-width: 100%;
                overflow-x: auto;
                scrollbar-width: thin;
            }
            .common-bar {
                display: flex;
                align-items: center;
                justify-content: space-between;
                background-color: #3f4459;
                border: 1px solid #545b77;
                border-radius: 12px;
                padding: 6px 12px;
                gap: 12px;
                color: #e1e3ea;
                font-size: 13px;
                box-shadow: 0 6px 20px rgba(0, 0, 0, 0.55);
                user-select: none;
                white-space: nowrap;
                flex-shrink: 0;
                width: 100%;
                min-height: 48px;
            }
            .common-left-group {
                display: flex;
                flex-direction: column;
                align-items: flex-start;
                gap: 2px;
                flex-shrink: 0;
            }
            .extension-version-tag {
                position: relative;
                top: -3px;
                font-size: 11px;
                font-weight: 600;
                color: #94a3b8;
                letter-spacing: 0;
                line-height: 1;
                padding: 0;
                user-select: text;
                cursor: pointer;
                text-align: left;
                background: transparent;
                border: none;
                font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, monospace;
            }
            .extension-version-tag:hover {
                color: #e1e3ea;
            }
            .extension-version-tag:focus-visible, .help-close:focus-visible {
                outline: 2px solid #38bdf8;
                outline-offset: 3px;
            }
            .help-dialog {
                position: fixed;
                inset: 0;
                margin: auto;
                width: min(880px, calc(100vw - 24px));
                max-height: calc(100dvh - 32px);
                padding: 0;
                border: 1px solid #5b6282;
                border-radius: 8px;
                background: #20222f;
                color: #e1e3ea;
                font-family: inherit;
                font-size: 13px;
                line-height: 1.6;
                box-shadow: 0 18px 60px rgba(0, 0, 0, 0.5);
                overflow: auto;
                overflow-wrap: anywhere;
            }
            .help-dialog::backdrop {
                background: rgba(0, 0, 0, 0.55);
            }
            .help-header {
                position: sticky;
                top: 0;
                display: flex;
                flex-wrap: wrap;
                align-items: center;
                justify-content: space-between;
                gap: 12px;
                padding: 14px 20px;
                background: #2b2d3c;
                border-bottom: 1px solid #3d4054;
                z-index: 1;
            }
            .help-tabs {
                display: flex;
                flex-basis: 100%;
                gap: 6px;
            }
            .help-tab {
                min-width: 100px;
                padding: 6px 12px;
                border: none;
                border-bottom: 2px solid transparent;
                background: transparent;
                color: #aeb3c5;
                font-family: inherit;
                font-size: 13px;
                cursor: pointer;
            }
            .help-tab[aria-selected="true"] {
                border-bottom-color: #38bdf8;
                color: #ffffff;
            }
            .help-tab:hover {
                background: #383a4c;
            }
            .help-tab:focus-visible {
                outline: 2px solid #38bdf8;
                outline-offset: -2px;
            }
            .help-body[hidden] {
                display: none;
            }
            .help-header h2 {
                font-size: 18px;
                font-weight: 600;
            }
            .help-close {
                display: flex;
                align-items: center;
                justify-content: center;
                width: 28px;
                height: 28px;
                flex-shrink: 0;
                border: none;
                border-radius: 50%;
                background: #383a4c;
                color: #d1d4e2;
                cursor: pointer;
            }
            .help-close:hover {
                background: #ed4245;
                color: #ffffff;
            }
            .help-close svg {
                width: 16px;
                height: 16px;
            }
            .help-body {
                padding: 18px 20px 24px;
            }
            .help-body section {
                margin-top: 20px;
                padding-top: 16px;
                border-top: 1px solid #3d4054;
            }
            .help-body h3 {
                font-size: 15px;
                color: #38bdf8;
                margin-bottom: 10px;
            }
            .help-body p + p {
                margin-top: 8px;
            }
            .help-figure {
                margin-top: 16px;
            }
            .help-image-scroll {
                overflow-x: auto;
            }
            .help-search-image {
                display: block;
                width: 100%;
                min-width: 680px;
                height: auto;
            }
            .help-setting-image {
                display: block;
                width: 360px;
                max-width: 100%;
                height: auto;
                margin: 0 auto;
            }
            .help-setting-label {
                display: inline-flex;
                flex-wrap: wrap;
                align-items: center;
                gap: 4px;
                max-width: 100%;
                padding: 3px 6px;
                border: 1px solid #d3d7db;
                border-radius: 4px;
                background: #f6f7f8;
                color: #20252a;
                font-size: 11px;
                font-weight: 500;
            }
            .help-setting-action {
                border-color: #218838;
                background: #218838;
                color: #ffffff;
            }
            .help-figure figcaption {
                margin-top: 8px;
                color: #aeb3c5;
                font-size: 12px;
            }
            .help-items {
                padding-left: 24px;
                display: grid;
                grid-template-columns: repeat(2, minmax(0, 1fr));
                gap: 14px 28px;
            }
            .help-items li::marker {
                color: #38bdf8;
                font-weight: 600;
            }
            .help-items strong, .help-details dt {
                display: flex;
                flex-wrap: wrap;
                align-items: center;
                gap: 6px 8px;
            }
            .help-preview {
                display: inline-flex;
                flex-wrap: wrap;
                align-items: center;
                gap: 4px;
                max-width: 100%;
                pointer-events: none;
                user-select: none;
            }
            .help-preview .btn-dashboard-toggle {
                position: static;
                transform: none;
            }
            .help-preview .btn-clear {
                visibility: visible;
            }
            .help-preview .extension-version-tag {
                top: 0;
            }
            .help-details kbd {
                padding: 1px 5px;
                border: 1px solid #5b6282;
                border-radius: 4px;
                background: #383a4c;
                font-family: inherit;
                font-size: 12px;
            }
            .help-items p {
                margin-top: 3px;
                color: #c0c4d6;
            }
            .help-details {
                display: grid;
                grid-template-columns: minmax(140px, 190px) minmax(0, 1fr);
                gap: 8px 16px;
            }
            .help-details dt {
                font-weight: 600;
            }
            .help-details dd {
                color: #c0c4d6;
            }
            @media (max-width: 600px) {
                .help-header, .help-body {
                    padding-left: 14px;
                    padding-right: 14px;
                }
                .help-items, .help-details {
                    grid-template-columns: minmax(0, 1fr);
                }
                .help-details dd {
                    margin-bottom: 8px;
                }
            }
            .text-select-row {
                display: flex;
                align-items: center;
                gap: 0;
            }
            .btn-thick-nav {
                background: transparent;
                border: none;
                outline: none;
                color: #38bdf8;
                width: 24px;
                height: 24px;
                display: flex;
                align-items: center;
                justify-content: center;
                cursor: pointer;
                padding: 0;
                border-radius: 4px;
                transition: background-color 0.15s, color 0.15s, transform 0.1s;
            }
            .btn-thick-nav:hover {
                background-color: rgba(56, 189, 248, 0.15);
                color: #7dd3fc;
                transform: scale(1.08);
            }
            .btn-thick-nav:active {
                transform: scale(0.95);
            }
            .btn-thick-nav svg {
                width: 20px;
                height: 20px;
            }
            .btn-text-select {
                background: transparent;
                border: none;
                outline: none;
                color: #ffffff;
                font-size: 13px;
                font-weight: 500;
                cursor: pointer;
                padding: 3px 5px;
                border-radius: 4px;
                font-family: inherit;
                transition: background-color 0.15s, color 0.15s;
            }
            .btn-text-select:hover {
                background-color: rgba(255, 255, 255, 0.12);
                color: #38bdf8;
            }
            .common-right-group {
                display: flex;
                align-items: center;
                gap: 8px;
                flex-shrink: 0;
                margin-left: auto;
            }
            .bookmark-clip-item {
                display: flex;
                flex-direction: column;
                align-items: center;
                gap: 3px;
                flex-shrink: 0;
            }
            .btn-pin-clip {
                background: rgba(30, 32, 44, 0.9);
                border: 1px solid #4a5068;
                border-radius: 6px;
                padding: 4px 6px;
                cursor: pointer;
                display: flex;
                align-items: center;
                justify-content: center;
                transition: transform 0.15s, border-color 0.15s, background-color 0.15s;
            }
            .btn-pin-clip:hover {
                transform: translateY(-2px);
                border-color: #6088d4;
                background-color: #2b2e3e;
            }
            .btn-pin-clip svg {
                width: 18px;
                height: 18px;
                filter: drop-shadow(0 2px 4px rgba(0,0,0,0.4));
            }
            .btn-clip-delete {
                background-color: #232533;
                border: 1px solid #4a5068;
                color: #8f95a8;
                border-radius: 4px;
                width: 20px;
                height: 16px;
                font-size: 10px;
                line-height: 1;
                display: flex;
                align-items: center;
                justify-content: center;
                cursor: pointer;
                padding: 0;
                transition: background-color 0.1s, color 0.1s, border-color 0.1s;
            }
            .btn-clip-delete:hover {
                background-color: #ed4245;
                border-color: #ed4245;
                color: #ffffff;
            }
        `;

        barsContainer = document.createElement('div');
        barsContainer.className = 'bars-container';

        // Create common-bar at the top
        commonBar = document.createElement('div');
        commonBar.className = 'common-bar';
        updateDashboardVisibility();
        commonBar.innerHTML = `
            <div class="common-left-group">
                <button type="button" class="extension-version-tag" id="extensionVersionTag" title="multi-search 도움말" aria-haspopup="dialog">--</button>
                <div class="text-select-row">
                    <button type="button" class="btn-thick-nav btn-fast-prev" title="선택 영역 왼쪽 3단어 확장 (Expand selection 3 words left)">
                        <svg viewBox="0 0 24 24">
                            <path d="M19 6L14 12L19 18 M14 6L9 12L14 18 M9 6L4 12L9 18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
                        </svg>
                    </button>
                    <button type="button" class="btn-thick-nav btn-thick-prev" title="선택 영역 왼쪽 1단어 확장 (Expand selection 1 word left)">
                        <svg viewBox="0 0 24 24">
                            <path d="M15 5L8 12L15 19" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
                        </svg>
                    </button>
                    <button type="button" class="btn-text-select" title="현재 선택된 텍스트 클립보드로 복사 (Copy selected text)">
                        text select
                    </button>
                    <button type="button" class="btn-thick-nav btn-thick-next" title="선택 영역 오른쪽 1단어 확장 (Expand selection 1 word right)">
                        <svg viewBox="0 0 24 24">
                            <path d="M9 5L16 12L9 19" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
                        </svg>
                    </button>
                    <button type="button" class="btn-thick-nav btn-fast-next" title="선택 영역 오른쪽 3단어 확장 (Expand selection 3 words right)">
                        <svg viewBox="0 0 24 24">
                            <path d="M5 6L10 12L5 18 M10 6L15 12L10 18 M15 6L20 12L15 18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
                        </svg>
                    </button>
                </div>
            </div>
            <div class="common-right-group bookmarks-bar"></div>
        `;

        bookmarksContainer = commonBar.querySelector('.bookmarks-bar');

        // 확장 프로그램 버전 또는 로컬 패키지 로드 시각 표시
        const versionTag = commonBar.querySelector('#extensionVersionTag');
        if (versionTag) {
            versionTag.addEventListener('click', showHelpDialog);
            getDisplayVersion((ver, isStore) => {
                versionTag.textContent = `ver ${ver}`;
                versionTag.title = `${isStore ? 'Marketplace Version' : 'Local Package Loaded'}: ${ver} - multi-search 도움말`;
            });
        }

        // Attach event listeners for common bar buttons
        const btnFastPrev = commonBar.querySelector('.btn-fast-prev');
        const btnThickPrev = commonBar.querySelector('.btn-thick-prev');
        const btnTextSelect = commonBar.querySelector('.btn-text-select');
        const btnThickNext = commonBar.querySelector('.btn-thick-next');
        const btnFastNext = commonBar.querySelector('.btn-fast-next');

        // Prevent mousedown from clearing the page text selection
        btnFastPrev.addEventListener('mousedown', (e) => e.preventDefault());
        btnThickPrev.addEventListener('mousedown', (e) => e.preventDefault());
        btnTextSelect.addEventListener('mousedown', (e) => e.preventDefault());
        btnThickNext.addEventListener('mousedown', (e) => e.preventDefault());
        btnFastNext.addEventListener('mousedown', (e) => e.preventDefault());

        btnFastPrev.addEventListener('click', (e) => {
            e.preventDefault();
            expandSelectionLeft(3);
        });

        btnThickPrev.addEventListener('click', (e) => {
            e.preventDefault();
            expandSelectionLeft(1);
        });

        btnThickNext.addEventListener('click', (e) => {
            e.preventDefault();
            expandSelectionRight(1);
        });

        btnFastNext.addEventListener('click', (e) => {
            e.preventDefault();
            expandSelectionRight(3);
        });

        btnTextSelect.addEventListener('click', (e) => {
            e.preventDefault();
            handleTextSelectAction(btnTextSelect);
        });

        shadowRoot.appendChild(style);
        barsContainer.appendChild(commonBar);
        shadowRoot.appendChild(barsContainer);
        (document.body || document.documentElement).appendChild(hostElement);
    }

// ## 단계 400: 개별 검색바 인스턴스 생성, 관리 및 이벤트 바인딩
    // ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
    //------------------------------------------------------------------------------------------------------
    // 검색바 인스턴스 요소를 생성하고 옵션 체크박스 및 내비게이션 이벤트를 바인딩한다.
    // 생성된 검색바는 bars 배열에 추가되고 활성 바(activeBar)로 지정된다.
    // 입력: initData - 초기 검색어 및 옵션 { query, caseSensitive, wholeWord, useRegex }
    //       focusInput - 생성 직후 검색창 인풋 포커스 여부 (boolean)
    // 출력: 생성된 bar 인스턴스 객체
    //------------------------------------------------------------------------------------------------------
    function createSearchBar(initData = {}, focusInput = true) {
        createUI();

        // 초기화 데이터 및 검색 옵션 파싱
        const opts = (typeof initData === 'string') ? { query: initData } : (initData || {});
        const initialQuery = opts.query || '';
        const initialCase = !!opts.caseSensitive;
        const initialWord = !!opts.wholeWord;
        const initialRegex = !!opts.useRegex;

        // 색상 팔레트 및 고유 ID 할당
        const barIndex = bars.length;
        const palette = COLOR_PALETTES[barIndex % COLOR_PALETTES.length];
        const barId = nextBarId++;

        // 검색바 행(row) DOM 생성
        const row = document.createElement('div');
        row.className = 'search-bar';
        row.dataset.barId = String(barId);

        row.innerHTML = `
            <button type="button" class="btn-add" title="새 검색바 추가 (Add search row)">
                <svg viewBox="0 0 24 24"><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/></svg>
            </button>
            <button type="button" class="btn-close" title="닫기 (Close)">✕</button>
            <span class="color-badge" style="background-color: ${palette.badge};" title="하이라이트 색상"></span>
            <span class="search-label">Find in Page:</span>
            <div class="input-box">
                <input type="text" class="search-input" placeholder="검색..." spellcheck="false" autocomplete="off" />
                <span class="count-info">0 of 0</span>
                <button type="button" class="btn-clear" title="지우기">✕</button>
            </div>
            <div class="nav-group">
                <button type="button" class="btn-nav btn-prev" title="이전 (Shift+Enter, F4)">
                    <svg viewBox="0 0 24 24"><path d="M15.41 16.59L10.83 12l4.58-4.59L14 6l-6 6 6 6 1.41-1.41z"/></svg>
                </button>
                <button type="button" class="btn-nav btn-next" title="다음 (Enter, F3)">
                    <svg viewBox="0 0 24 24"><path d="M8.59 16.59L13.17 12 8.59 7.41 10 6l6 6-6 6-1.41-1.41z"/></svg>
                </button>
            </div>
            <div class="options-group">
                <label class="opt-label opt-case" title="대소문자 구분">
                    <input type="checkbox" class="chk-case">
                    <span>MatchCase</span>
                </label>
                <label class="opt-label opt-word" title="단어 단위 일치">
                    <input type="checkbox" class="chk-word">
                    <span>ByWord</span>
                </label>
                <label class="opt-label opt-regex" title="정규 표현식 검색">
                    <input type="checkbox" class="chk-regex">
                    <span>RegExp</span>
                </label>
                <button type="button" class="btn-bookmark" title="현재 페이지 및 검색어 북마크 (Pin to bookmarks)">
                    <svg viewBox="0 0 24 24">
                        <path d="M16 12V4h1V2H7v2h1v8l-2 2v2h5.2v6l1 1 1-1v-6H18v-2l-2-2z" transform="rotate(45 12 12)" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                    </svg>
                </button>
            </div>
        `;

        if (barIndex === 0) {
            dashboardToggleButton = document.createElement('button');
            dashboardToggleButton.type = 'button';
            dashboardToggleButton.className = 'btn-dashboard-toggle';
            dashboardToggleButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.59 16.59L13.17 12 8.59 7.41 10 6l6 6-6 6-1.41-1.41z"/></svg>';
            dashboardToggleButton.addEventListener('click', () => {
                setDashboardVisible(!config.showDashboard);
            });
            row.appendChild(dashboardToggleButton);
        }

        barsContainer.appendChild(row);
        updateDashboardVisibility();

        // 검색바 인스턴스 데이터 구조 및 UI 엘리먼트 캐싱
        const bar = {
            id: barId,
            rowEl: row,
            colorConfig: palette,
            query: initialQuery,
            caseSensitive: initialCase,
            wholeWord: initialWord,
            useRegex: initialRegex,
            matches: [],
            currentIndex: -1,
            forceSearch: false,
            isLoadingNotice: false,
            ui: {
                btnAdd: row.querySelector('.btn-add'),
                inputBox: row.querySelector('.input-box'),
                input: row.querySelector('.search-input'),
                countInfo: row.querySelector('.count-info'),
                btnClear: row.querySelector('.btn-clear'),
                btnPrev: row.querySelector('.btn-prev'),
                btnNext: row.querySelector('.btn-next'),
                btnClose: row.querySelector('.btn-close'),
                chkCase: row.querySelector('.chk-case'),
                labelCase: row.querySelector('.opt-case'),
                chkWord: row.querySelector('.chk-word'),
                labelWord: row.querySelector('.opt-word'),
                chkRegex: row.querySelector('.chk-regex'),
                labelRegex: row.querySelector('.opt-regex'),
                btnBookmark: row.querySelector('.btn-bookmark')
            }
        };

        // 초기 옵션 체크박스 상태 반영
        bar.ui.chkCase.checked = initialCase;
        bar.ui.labelCase.classList.toggle('active', initialCase);

        bar.ui.chkWord.checked = initialWord;
        bar.ui.labelWord.classList.toggle('active', initialWord);

        bar.ui.chkRegex.checked = initialRegex;
        bar.ui.labelRegex.classList.toggle('active', initialRegex);

        if (initialQuery) {
            bar.ui.input.value = initialQuery;
            bar.ui.btnClear.classList.add('visible');
        }

        // 검색바 인풋 포커스 시 활성 바로 설정
        bar.ui.input.addEventListener('focus', () => {
            setActiveBar(bar);
        });

        // 입력값 변경 시 실시간 증분 검색 트리거 (디바운스로 고속 타이핑 렉 및 스토리지 쿼터 초과 방지)
        bar.ui.input.addEventListener('input', (e) => {
            // 페이지 로딩 중일 경우 사용자 입력 대신 안내 문구를 표기하고 검색 중단
            if (isPageLoading) {
                bar.isLoadingNotice = true;
                bar.ui.input.value = LOADING_NOTICE_TEXT;
                bar.query = '';
                bar.forceSearch = false;
                bar.ui.input.classList.add('loading-notice');
                bar.ui.inputBox.classList.add('loading-notice-box');
                bar.ui.btnClear.classList.remove('visible');
                updateCountDisplay(bar, 0, 0);
                return;
            }

            // 로딩 안내 상태에서 새 입력 시 안내 클래스 제거
            if (bar.isLoadingNotice) {
                bar.isLoadingNotice = false;
                bar.ui.input.classList.remove('loading-notice');
                bar.ui.inputBox.classList.remove('loading-notice-box');
            }

            bar.query = e.target.value;
            bar.forceSearch = false;
            bar.ui.btnClear.classList.toggle('visible', !!bar.query);

            // 3글자 이상부터 증분 검색(incremental search) 수행
            const raw = bar.useRegex ? bar.query : bar.query.trim();
            if (raw.length < MIN_SEARCH_LENGTH) {
                if (bar.matches.length > 0) {
                    debouncedPerformAllSearches(bar, 80);
                } else {
                    bar.matches = [];
                    bar.currentIndex = -1;
                    updateCountDisplay(bar, 0, 0);
                }
            } else {
                debouncedPerformAllSearches(bar, 80);
            }
            debouncedSaveBarsState(400);
        });

        // 지우기(✕) 버튼 클릭 시 입력값 즉시 초기화
        bar.ui.btnClear.addEventListener('click', () => {
            if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
            bar.isLoadingNotice = false;
            bar.forceSearch = false;
            bar.ui.input.classList.remove('loading-notice');
            bar.ui.inputBox.classList.remove('loading-notice-box');
            bar.query = '';
            bar.ui.input.value = '';
            bar.ui.btnClear.classList.remove('visible');
            bar.ui.input.focus();
            performAllSearches(bar);
            saveBarsState();
        });

        // 이전/다음 화살표 클릭 핸들러
        bar.ui.btnNext.addEventListener('click', () => moveToNext(bar));
        bar.ui.btnPrev.addEventListener('click', () => moveToPrev(bar));

        // 대소문자 구분(MatchCase) 토글
        bar.ui.chkCase.addEventListener('change', (e) => {
            bar.caseSensitive = e.target.checked;
            bar.ui.labelCase.classList.toggle('active', bar.caseSensitive);
            performAllSearches(bar);
            saveBarsState();
        });

        // 단어 단위(ByWord) 토글
        bar.ui.chkWord.addEventListener('change', (e) => {
            bar.wholeWord = e.target.checked;
            bar.ui.labelWord.classList.toggle('active', bar.wholeWord);
            performAllSearches(bar);
            saveBarsState();
        });

        // 정규식(RegExp) 토글
        bar.ui.chkRegex.addEventListener('change', (e) => {
            bar.useRegex = e.target.checked;
            bar.ui.labelRegex.classList.toggle('active', bar.useRegex);
            performAllSearches(bar);
            saveBarsState();
        });

        // 새 검색바 추가(+) 및 검색바 닫기(✕)
        bar.ui.btnAdd.addEventListener('click', () => {
            createSearchBar({}, true);
            saveBarsState();
        });

        bar.ui.btnClose.addEventListener('click', () => {
            removeSearchBar(bar);
        });

        // 북마크 핀 버튼 클릭 핸들러
        if (bar.ui.btnBookmark) {
            bar.ui.btnBookmark.addEventListener('click', () => {
                addBookmark(bar);
            });
        }

        // 인스턴스 배열 등록 및 활성화
        bars.push(bar);
        setActiveBar(bar);

        if (focusInput) {
            bar.ui.input.focus();
            bar.ui.input.select();
        }

        if (initialQuery) {
            bar.forceSearch = true;
            performAllSearches(bar);
        }

        return bar;
    }

    //------------------------------------------------------------------------------------------------------
    // 지정된 검색바를 현재 활성 검색바(activeBar)로 설정하고 테두리 스타일을 업데이트한다.
    // 입력: bar - 활성화할 검색바 인스턴스 객체
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    function setActiveBar(bar) {
        activeBar = bar;
        bars.forEach(b => {
            b.rowEl.classList.toggle('active-bar', b === bar);
        });
    }

    //------------------------------------------------------------------------------------------------------
    // 단일 검색바 인스턴스를 닫고 DOM 및 배열에서 제거한다. 마지막 바일 경우 전체를 숨긴다.
    // 입력: bar - 제거할 검색바 인스턴스 객체
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    function removeSearchBar(bar) {
        // 검색바가 1개만 남은 상태에서 닫으면 전체 검색 오버레이 숨김
        if (bars.length <= 1) {
            hideAllSearchBars();
            return;
        }

        const index = bars.indexOf(bar);
        if (index !== -1) {
            bars.splice(index, 1);
            if (index === 0 && dashboardToggleButton && bars[0]) {
                bars[0].rowEl.appendChild(dashboardToggleButton);
            }
            bar.rowEl.remove();
        }

        // 닫힌 바가 활성 상태였으면 인접한 다른 바에 포커스 승계
        if (activeBar === bar) {
            const nextActive = bars[Math.max(0, index - 1)] || bars[0];
            if (nextActive) {
                setActiveBar(nextActive);
                nextActive.ui.input.focus();
            }
        }

        // 나머지 검색바 하이라이트 재계산 및 상태 저장
        performAllSearches();
        saveBarsState();
    }

// ## 단계 500: 페이지 및 검색 키워드 북마크 관리 모듈
    // ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
    //------------------------------------------------------------------------------------------------------
    // 현재 활성 페이지 URL과 해당 검색바의 입력 검색어를 북마크 목록에 추가한다.
    // 추가 시 16가지 고유 색상 중 랜덤 색상을 부여하고 스토리지에 동기화한다.
    // 입력: bar - 북마크를 생성한 검색바 인스턴스 객체
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    function addBookmark(bar) {
        const keyword = (bar && bar.ui.input.value) ? bar.ui.input.value.trim() : '';
        const currentUrl = window.location.href;
        const newBookmark = {
            id: Date.now() + '_' + Math.random().toString(36).substr(2, 5),
            url: currentUrl,
            keyword: keyword,
            color: getRandomBookmarkColor(),
            createdAt: Date.now()
        };

        bookmarks.push(newBookmark);
        setDashboardVisible(true);
        saveBookmarks();
        renderBookmarks();
    }

    //------------------------------------------------------------------------------------------------------
    // 지정된 고유 ID의 북마크를 목록에서 삭제하고 뷰를 갱신한다.
    // 입력: bookmarkId - 삭제할 북마크의 고유 ID 문자열
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    function deleteBookmark(bookmarkId) {
        bookmarks = bookmarks.filter(b => b.id !== bookmarkId);
        saveBookmarks();
        renderBookmarks();
    }

    //------------------------------------------------------------------------------------------------------
    // 북마크 클릭 시 해당 URL로 이동하거나 현재 페이지인 경우 검색창에 키워드를 즉시 주입한다.
    // 페이지 이동이 필요한 경우 세션 스토리지에 키워드를 임시 저장하여 새 페이지 로드 시 복원한다.
    // 입력: bookmark - 열고자 하는 북마크 객체 { url, keyword, color }
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    function openBookmark(bookmark) {
        if (!bookmark) return;

        // 다른 페이지 이동 후 자동 복원할 수 있도록 세션 스토리지에 키워드 기록
        try {
            sessionStorage.setItem('search_ext_pending_query', bookmark.keyword || '');
        } catch (e) {}

        const currentUrl = window.location.href;
        // 동일 페이지인 경우 페이지 이동 없이 검색창에 즉시 반영
        if (currentUrl === bookmark.url) {
            applyPendingBookmarkQuery(bookmark.keyword || '');
        } else {
            window.location.href = bookmark.url;
        }
    }

    //------------------------------------------------------------------------------------------------------
    // 북마크에 저장된 검색 키워드를 1번 검색바에 주입하고 자동 검색을 실행한다.
    // 입력: keyword - 검색창에 입력할 문자열
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    function applyPendingBookmarkQuery(keyword) {
        showSearchBar();
        if (bars.length > 0) {
            const firstBar = bars[0];
            firstBar.query = keyword;
            firstBar.ui.input.value = keyword;
            firstBar.ui.btnClear.classList.toggle('visible', !!keyword);
            setActiveBar(firstBar);
            firstBar.ui.input.focus();
            firstBar.ui.input.select();
            performAllSearches(firstBar);
            saveBarsState();
        }
    }

    //------------------------------------------------------------------------------------------------------
    // 상단 공통 바 우측에 저장된 북마크 핀 클립들을 역순(오른쪽부터 왼쪽으로)으로 렌더링한다.
    // 각 클립은 지정 색상 푸시핀 아이콘 및 하단 ✕ 삭제 버튼으로 구성된다.
    // 입력: 없음
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    function renderBookmarks() {
        if (!bookmarksContainer) return;
        bookmarksContainer.innerHTML = '';

        if (!bookmarks || bookmarks.length === 0) {
            return;
        }

        // flex-direction: row-reverse 적용으로 순서대로 추가하면 최신 북마크가 오른쪽에 배치됨
        bookmarks.forEach(bm => {
            const clipItem = document.createElement('div');
            clipItem.className = 'bookmark-clip-item';

            // 핀 아이콘 버튼 생성
            const pinBtn = document.createElement('button');
            pinBtn.type = 'button';
            pinBtn.className = 'btn-pin-clip';
            pinBtn.title = `이동 및 검색: "${bm.keyword || '(전체)'}"\nURL: ${bm.url}`;
            pinBtn.innerHTML = `
                <svg viewBox="0 0 24 24">
                    <path d="M16 12V4h1V2H7v2h1v8l-2 2v2h5.2v6l1 1 1-1v-6H18v-2l-2-2z" transform="rotate(45 12 12)" fill="${bm.color}" stroke="${bm.color}" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>
                </svg>
            `;
            pinBtn.addEventListener('click', () => {
                openBookmark(bm);
            });

            // ✕ 삭제 버튼 생성
            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'btn-clip-delete';
            delBtn.title = '북마크 삭제';
            delBtn.textContent = '✕';
            delBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                deleteBookmark(bm.id);
            });

            clipItem.appendChild(pinBtn);
            clipItem.appendChild(delBtn);
            bookmarksContainer.appendChild(clipItem);
        });
    }

// ## 단계 600: 텍스트 선택(Selection) 확장 및 클립보드 복사 모듈
    // ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
    //------------------------------------------------------------------------------------------------------
    // 현재 웹페이지의 텍스트 선택 영역을 반환하거나, 없을 경우 활성 검색어 일치 위치를 기본 선택한다.
    // 입력: 없음
    // 출력: Selection 객체 또는 null
    //------------------------------------------------------------------------------------------------------
    function getOrInitSelection() {
        const sel = window.getSelection();
        if (!sel) return null;

        // 이미 사용자가 텍스트를 드래그 선택 중인 경우 그대로 반환
        if (sel.rangeCount > 0 && !sel.isCollapsed && sel.toString().length > 0) {
            return sel;
        }

        // 선택 영역이 없다면 현재 검색 일치 항목 엘리먼트를 선택 영역으로 초기화
        const target = activeBar || bars[0];
        if (target && target.matches && target.matches.length > 0 && target.currentIndex >= 0) {
            const activeMatch = target.matches[target.currentIndex];
            const anchor = getMatchAnchor(activeMatch);
            if (anchor && anchor.isConnected) {
                if (activeMatch.type === 'mark') {
                    // <wbr>로 나뉜 조각 전체(첫 조각 시작 ~ 마지막 조각 끝)를 선택
                    const range = document.createRange();
                    range.setStartBefore(activeMatch.elements[0]);
                    range.setEndAfter(activeMatch.elements[activeMatch.elements.length - 1]);
                    sel.removeAllRanges();
                    sel.addRange(range);
                    return sel;
                } else if (activeMatch.type === 'input') {
                    try {
                        activeMatch.element.focus();
                        if (typeof activeMatch.element.setSelectionRange === 'function') {
                            activeMatch.element.setSelectionRange(activeMatch.start, activeMatch.end);
                        }
                    } catch (e) {}
                }
            }
        }

        return (sel.rangeCount > 0 && !sel.isCollapsed) ? sel : null;
    }

    //------------------------------------------------------------------------------------------------------
    // 지정된 문자가 사용자가 옵션에서 설정한 '선택기능 무시구분자'에 포함되는지 확인한다.
    // 입력: char - 검사할 단일 문자
    // 출력: true(무시할 구분자) 또는 false
    //------------------------------------------------------------------------------------------------------
    function isIgnoredDelimiter(char) {
        if (!char || typeof config.ignoreDelimiters !== 'string') return false;
        return config.ignoreDelimiters.includes(char);
    }

    //------------------------------------------------------------------------------------------------------
    // 텍스트 선택 영역을 지정 방향('backward' 또는 'forward')으로 지정 단어 수만큼 확장한다.
    // 무시 구분자(예: '-')가 연결되어 있는 경우 끊기지 않고 1단어로 묶어 확장한다.
    // 입력: direction - 'backward'(왼쪽) 또는 'forward'(오른쪽)
    //       wordCount - 확장할 단어 개수 (기본값: 1)
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    function expandSelection(direction, wordCount = 1) {
        const sel = getOrInitSelection();
        if (!sel || sel.rangeCount === 0) return;

        const isBack = (direction === 'backward');
        const range = sel.getRangeAt(0);

        // backward 확장 시 end 고정/start 이동, forward 확장 시 start 고정/end 이동
        const fixedNode = isBack ? range.endContainer : range.startContainer;
        const fixedOffset = isBack ? range.endOffset : range.startOffset;
        const movingNode = isBack ? range.startContainer : range.endContainer;
        const movingOffset = isBack ? range.startOffset : range.endOffset;

        sel.setBaseAndExtent(fixedNode, fixedOffset, movingNode, movingOffset);

        for (let step = 0; step < wordCount; step++) {
            let lastLen = sel.toString().length;
            sel.modify('extend', direction, 'word');

            // 공백에서 정지된 경우 한 번 더 전진
            if (sel.toString().length === lastLen) {
                sel.modify('extend', direction, 'word');
            }
            if (sel.toString().length === lastLen) {
                break;
            }

            // 무시구분자(예: '-') 연결 처리 (루프 제한 15회로 안전성 보장)
            if (config.ignoreDelimiters) {
                let loopCount = 0;
                while (loopCount++ < 15) {
                    const currentText = sel.toString();
                    if (!currentText) break;

                    const boundaryChar = isBack ? currentText[0] : currentText[currentText.length - 1];

                    // 현재 선택 가장자리가 무시구분자이면 추가 단어 확장
                    if (isIgnoredDelimiter(boundaryChar)) {
                        const lenBefore = currentText.length;
                        sel.modify('extend', direction, 'word');
                        if (sel.toString().length > lenBefore) continue;
                    }

                    // 다음 인접 문자 1글자를 미리 확장하여 검사
                    const currentRange = sel.getRangeAt(0).cloneRange();
                    const lenBeforePeek = currentText.length;
                    sel.modify('extend', direction, 'character');
                    const textWithPeek = sel.toString();

                    if (textWithPeek.length > lenBeforePeek) {
                        const peekChar = isBack ? textWithPeek[0] : textWithPeek[textWithPeek.length - 1];
                        if (isIgnoredDelimiter(peekChar)) {
                            // 인접 문자가 무시구분자이면 건너뛰어 계속 확장
                            sel.modify('extend', direction, 'word');
                            continue;
                        } else {
                            // 일반 문자이면 1글자 peek 취소하고 원래 범위로 복원
                            const revertNode = isBack ? currentRange.startContainer : currentRange.endContainer;
                            const revertOffset = isBack ? currentRange.startOffset : currentRange.endOffset;
                            sel.setBaseAndExtent(fixedNode, fixedOffset, revertNode, revertOffset);
                            break;
                        }
                    } else {
                        break;
                    }
                }
            }
        }
    }

    // 왼쪽(backward) 단어 단위 확장 래퍼 함수
    function expandSelectionLeft(wordCount = 1) {
        expandSelection('backward', wordCount);
    }

    // 오른쪽(forward) 단어 단위 확장 래퍼 함수
    function expandSelectionRight(wordCount = 1) {
        expandSelection('forward', wordCount);
    }

    //------------------------------------------------------------------------------------------------------
    // 현재 선택된 텍스트(또는 활성 검색어)를 클립보드로 복사하고 버튼에 시각적 피드백을 제공한다.
    // 입력: btnEl - 클릭된 'text select' 버튼 엘리먼트
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    async function handleTextSelectAction(btnEl) {
        const sel = getOrInitSelection();
        let textToCopy = (sel && !sel.isCollapsed) ? sel.toString() : '';

        // 브라우저 텍스트 선택이 없으면 현재 활성 검색어 또는 일치 텍스트 사용
        if (!textToCopy) {
            const target = activeBar || bars[0];
            if (target && target.matches && target.matches.length > 0 && target.currentIndex >= 0) {
                const activeMatch = target.matches[target.currentIndex];
                if (activeMatch && activeMatch.type === 'input' && activeMatch.element) {
                    textToCopy = activeMatch.element.value.substring(activeMatch.start, activeMatch.end);
                }
            }
            if (!textToCopy && target && target.query) {
                textToCopy = target.query;
            }
        }

        if (!textToCopy) return;

        // 클립보드 API 비동기 복사 시도
        let copied = false;
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(textToCopy);
                copied = true;
            }
        } catch (e) {}

        // 실패 시 document.execCommand 폴백 실행
        if (!copied) {
            try {
                const ta = document.createElement('textarea');
                ta.value = textToCopy;
                ta.style.position = 'fixed';
                ta.style.opacity = '0';
                ta.style.pointerEvents = 'none';
                document.body.appendChild(ta);
                ta.select();
                copied = document.execCommand('copy');
                document.body.removeChild(ta);
            } catch (e) {}
        }

        // 복사 성공 시 버튼 텍스트 피드백 표시 (1초간 초록색 Copied!)
        if (btnEl && copied) {
            const originalText = btnEl.textContent;
            btnEl.textContent = 'Copied!';
            btnEl.style.color = '#4ade80';
            setTimeout(() => {
                btnEl.textContent = originalText;
                btnEl.style.color = '';
            }, 1000);
        }
    }

// ## 단계 700: 검색창 노출, 숨김 및 하이라이트 정리
    // ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
    //------------------------------------------------------------------------------------------------------
    // 검색창 오버레이 컨테이너를 화면에 표시하고 이전 검색바 상태 또는 기본 검색바를 생성한다.
    // 마우스 드래그 선택 텍스트가 있을 경우 첫 번째 검색창에 자동 입력된다.
    // 입력: 없음
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    function showSearchBar() {
        createUI();
        isBarVisible = true;
        hostElement.style.setProperty('display', 'block', 'important');

        // SPA/무한 스크롤로 늦게 로드되는 콘텐츠도 자동 검색되도록 DOM 감시 시작
        startDomObserver();

        // 페이지 내 드래그된 텍스트(일반 텍스트 및 input/textarea 선택 영역)가 있으면 초기 검색어로 활용
        let selectedText = window.getSelection()?.toString().trim();
        if (!selectedText) {
            const activeEl = document.activeElement;
            if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')) {
                try {
                    const start = activeEl.selectionStart;
                    const end = activeEl.selectionEnd;
                    if (typeof start === 'number' && typeof end === 'number' && start !== end) {
                        selectedText = activeEl.value.substring(start, end).trim();
                    }
                } catch (e) {}
            }
        }
        const initialQuery = (selectedText && selectedText.length < 100) ? selectedText : '';

        // 검색바 인스턴스 생성 및 복원 헬퍼
        const setupBars = () => {
            if (bars.length === 0) {
                let statesToRestore = [];
                // 이전 세션에서 저장된 검색바가 있으면 그대로 복원
                if (Array.isArray(config.lastBarsState) && config.lastBarsState.length > 0) {
                    statesToRestore = config.lastBarsState;
                } else {
                    // 없을 경우 기본 설정된 검색바 개수(기본값: 2)만큼 빈 바 생성
                    const count = Math.max(1, config.defaultBarCount || 2);
                    for (let i = 0; i < count; i++) {
                        statesToRestore.push({
                            caseSensitive: false,
                            wholeWord: false,
                            useRegex: false,
                            query: ''
                        });
                    }
                }

                // 각 검색바 인스턴스 복원 및 생성
                statesToRestore.forEach((state, idx) => {
                    const isFirst = (idx === 0);
                    const bar = createSearchBar(state, isFirst);
                    if (isFirst && initialQuery) {
                        if (isPageLoading) {
                            bar.isLoadingNotice = true;
                            bar.ui.input.value = LOADING_NOTICE_TEXT;
                            bar.ui.input.classList.add('loading-notice');
                            bar.ui.inputBox.classList.add('loading-notice-box');
                        } else {
                            bar.query = initialQuery;
                            bar.ui.input.value = initialQuery;
                            bar.forceSearch = true;
                            bar.ui.btnClear.classList.add('visible');
                        }
                    }
                });

                // 첫 번째 검색바를 활성화하고 텍스트 전체 선택
                const firstBar = bars[0];
                if (firstBar) {
                    setActiveBar(firstBar);
                    firstBar.ui.input.focus();
                    firstBar.ui.input.select();
                }

                performAllSearches();
            } else {
                // 이미 검색바가 열려있다면 활성 바에 포커스
                const targetBar = activeBar || bars[0];
                setActiveBar(targetBar);
                if (initialQuery) {
                    if (isPageLoading) {
                        targetBar.isLoadingNotice = true;
                        targetBar.ui.input.value = LOADING_NOTICE_TEXT;
                        targetBar.ui.input.classList.add('loading-notice');
                        targetBar.ui.inputBox.classList.add('loading-notice-box');
                    } else {
                        targetBar.query = initialQuery;
                        targetBar.ui.input.value = initialQuery;
                        targetBar.forceSearch = true;
                        targetBar.ui.btnClear.classList.add('visible');
                        performAllSearches(targetBar);
                    }
                }
                targetBar.ui.input.focus();
                targetBar.ui.input.select();
            }
        };

        // 설정 로드 완료 상태에 따라 즉시 또는 콜백 실행
        if (config._loaded) {
            setupBars();
        } else {
            loadConfig(() => setupBars());
        }

        // 최신 북마크 목록 렌더링
        loadBookmarks(() => {
            renderBookmarks();
        });
    }

    //------------------------------------------------------------------------------------------------------
    // 검색창 오버레이를 화면에서 숨기고 모든 본문 하이라이트와 검색바 요소를 정리한다.
    // 입력: 없음
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    function hideAllSearchBars() {
        if (!isBarVisible) return;
        saveBarsState();
        isBarVisible = false;

        // 동적 콘텐츠 감시자 해제 (검색창이 닫힌 상태에서는 불필요한 오버헤드)
        stopDomObserver();

        // 컨테이너 숨김 처리
        if (hostElement) {
            hostElement.style.setProperty('display', 'none', 'important');
        }

        // 본문 내 모든 하이라이트 태그 제거 및 상태 초기화
        cleanAllHighlights();
        bars.forEach(b => {
            b.rowEl.remove();
        });
        dashboardToggleButton = null;
        bars = [];
        activeBar = null;
    }

    //------------------------------------------------------------------------------------------------------
    // 본문 및 Shadow DOM/동일 출처 iframe에 삽입된 모든 <mark> 하이라이트를 원본 텍스트 노드로 언랩 복원한다.
    // 또한 input/textarea 요소에 적용된 하이라이트 클래스 및 테두리 스타일을 원상 복구한다.
    // 성능 최적화: mark별 개별 normalize 호출 대신 부모 노드들을 Set에 모아 한 번씩만 normalize()를 수행한다.
    // 입력: roots - 재사용할 검색 루트 배열 (생략 시 내부에서 직접 수집)
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    function cleanAllHighlights(roots = null) {
        const rootList = roots || collectSearchRoots();
        const parentsToNormalize = new Set();
        let found = 0;

        // 각 루트(본문/Shadow Root/iframe 문서)별로 하이라이트 수집 후 언랩 처리
        rootList.forEach(root => {
            let marks;
            try { marks = root.querySelectorAll('mark.search-ext-highlight'); } catch (e) { return; }
            found += marks.length;

            marks.forEach(mark => {
                const parent = mark.parentNode;
                if (parent) {
                    // mark 자식 노드들을 상위로 끌어올린 후 mark 태그 삭제
                    while (mark.firstChild) {
                        parent.insertBefore(mark.firstChild, mark);
                    }
                    parent.removeChild(mark);
                    parentsToNormalize.add(parent);
                }
            });

            // input/textarea 하이라이트 제거 및 원본 테두리 스타일 복원
            let inputMatches;
            try {
                inputMatches = root.querySelectorAll('.search-ext-input-highlight, .search-ext-input-active');
            } catch (e) { return; }

            inputMatches.forEach(el => {
                el.classList.remove('search-ext-input-highlight', 'search-ext-input-active');
                if (el.dataset.searchExtOrigOutline !== undefined) {
                    el.style.outline = el.dataset.searchExtOrigOutline;
                    delete el.dataset.searchExtOrigOutline;
                } else {
                    el.style.outline = '';
                }
                if (el.dataset.searchExtOrigOutlineOffset !== undefined) {
                    el.style.outlineOffset = el.dataset.searchExtOrigOutlineOffset;
                    delete el.dataset.searchExtOrigOutlineOffset;
                } else {
                    el.style.outlineOffset = '';
                }
            });
        });

        if (found === 0) return;

        // 수집된 부모 노드들에 대해 중복 없이 1회씩만 텍스트 노드 병합 수행
        parentsToNormalize.forEach(p => {
            if (p.isConnected) {
                p.normalize();
            }
        });

        // 각 검색바의 일치 항목 배열 및 카운트 디스플레이 초기화
        bars.forEach(bar => {
            bar.matches = [];
            bar.currentIndex = -1;
            updateCountDisplay(bar, 0, 0);
        });
    }

// ## 단계 800: 다중 검색바 정규식 컴파일 및 실시간 텍스트 하이라이트 엔진
    // ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
    // 제외 대상 input 타입 집합 (비밀번호, 비가시, 버튼 등 텍스트 검색과 무관한 폼 요소)
    const EXCLUDED_INPUT_TYPES = new Set([
        'password', 'hidden', 'checkbox', 'radio',
        'file', 'button', 'submit', 'reset', 'image', 'range', 'color'
    ]);

    //------------------------------------------------------------------------------------------------------
    // 지정된 엘리먼트가 검색 가능한 텍스트 입력 폼(input 또는 textarea)인지 판별한다.
    // 입력: el - 검사 대상 엘리먼트
    // 출력: true(검색 가능) 또는 false
    //------------------------------------------------------------------------------------------------------
    function isSearchableInputElement(el) {
        if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
        const tag = el.tagName;
        if (tag === 'TEXTAREA') return true;
        if (tag === 'INPUT') {
            const type = (el.type || 'text').toLowerCase();
            return !EXCLUDED_INPUT_TYPES.has(type);
        }
        return false;
    }

    //------------------------------------------------------------------------------------------------------
    // 문자열 내 특수 기호를 안전하게 이스케이프하여 정규식 리터럴 패턴으로 만든다.
    // 입력: string - 원본 텍스트
    // 출력: 이스케이프된 정규식 패턴 문자열
    //------------------------------------------------------------------------------------------------------
    function escapeRegExp(string) {
        return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    //------------------------------------------------------------------------------------------------------
    // 특정 검색바의 쿼리와 일치 옵션(대소문자, 단어단위, 정규식)을 조합하여 RegExp 객체를 생성한다.
    // 정규식 오류가 발생할 경우 입력창에 invalid 에러 스타일을 부여한다.
    // 입력: bar - 검색바 인스턴스 객체
    // 출력: 유효한 RegExp 인스턴스 또는 null
    //------------------------------------------------------------------------------------------------------
    function compileBarRegex(bar) {
        bar.ui.inputBox.classList.remove('invalid');
        const raw = bar.useRegex ? bar.query : bar.query.trim();
        if (!raw) return null;

        let pattern;
        if (bar.useRegex) {
            pattern = raw;
            if (bar.wholeWord) {
                pattern = `\\b(?:${pattern})\\b`;
            }
        } else {
            pattern = escapeRegExp(raw);
            if (bar.wholeWord) {
                pattern = `\\b${pattern}\\b`;
            }
        }

        const flags = 'g' + (bar.caseSensitive ? '' : 'i');
        try {
            return new RegExp(pattern, flags);
        } catch (e) {
            // 잘못된 정규식 패턴 입력 시 붉은 테두리 표시
            if (bar.useRegex) {
                bar.ui.inputBox.classList.add('invalid');
            }
            return null;
        }
    }

    // 검색바당 최대 렌더링 가능한 하이라이트 노드 상한선 (1000개 도달 시 검색 즉시 중지 및 브라우저 프리징 방지)
    const MAX_MATCHES_PER_BAR = 1000;

    // Shadow DOM / iframe 중첩 탐색 시 무한 재귀 및 과도한 순회를 막는 깊이 제한
    const MAX_ROOT_DEPTH = 12;

    //------------------------------------------------------------------------------------------------------
    // 검색 대상이 되는 모든 DOM 루트를 수집한다 (본문 + open Shadow DOM + 동일 출처 iframe 문서).
    // 최신 웹앱(Web Components, 문서 뷰어 등)은 텍스트가 Shadow DOM 내부에 존재하여 일반 TreeWalker로는
    // 접근이 불가능하므로, 각 루트를 개별적으로 순회할 수 있도록 평탄화된 배열로 반환한다.
    // 입력: root - 탐색 시작 노드, out - 결과 누적 배열, depth - 현재 재귀 깊이
    // 출력: 검색 가능한 루트 노드 배열
    //------------------------------------------------------------------------------------------------------
    function collectSearchRoots(root = document.body, out = [], depth = 0) {
        if (!root || depth > MAX_ROOT_DEPTH) return out;
        out.push(root);

        // 현재 루트 내부의 모든 엘리먼트를 훑어 중첩된 Shadow Root / iframe 문서를 재귀 수집
        let elements;
        try { elements = root.querySelectorAll('*'); } catch (e) { return out; }

        for (const el of elements) {
            // 확장 프로그램 자체 UI 호스트는 탐색 대상에서 제외
            if (el.id === 'chrome-ext-search-root') continue;

            // open 모드 Shadow Root 내부 진입 (closed 모드는 스펙상 접근 불가)
            if (el.shadowRoot) {
                collectSearchRoots(el.shadowRoot, out, depth + 1);
                continue;
            }

            // 동일 출처 iframe/frame 문서 진입 (교차 출처는 보안 정책상 접근 시 예외 발생 → 무시)
            const tag = el.tagName;
            if (tag === 'IFRAME' || tag === 'FRAME') {
                try {
                    const doc = el.contentDocument;
                    if (doc && doc.body) collectSearchRoots(doc.body, out, depth + 1);
                } catch (e) { /* cross-origin frame: 접근 불가하므로 건너뜀 */ }
            }
        }
        return out;
    }

    //------------------------------------------------------------------------------------------------------
    // 텍스트 노드 바로 앞이 <wbr>(줄바꿈 허용 위치)이고, 그 앞이 텍스트 노드이면 그 텍스트 노드를 반환한다.
    // Jenkins 등은 긴 문자열을 honda<wbr>_28<wbr>.5my처럼 여러 텍스트 노드로 나누므로,
    // 화면에 이어 보이는 문자열을 하나로 검색하기 위해 연결 대상을 판별한다. (연속된 <wbr>도 허용)
    // 입력: node - 검사할 텍스트 노드
    // 출력: <wbr>로만 분리된 직전 텍스트 노드 또는 null
    //------------------------------------------------------------------------------------------------------
    function getWbrJoinedPrevText(node) {
        let sib = node.previousSibling;
        if (!sib || sib.nodeType !== Node.ELEMENT_NODE || sib.localName !== 'wbr') return null;
        while (sib && sib.nodeType === Node.ELEMENT_NODE && sib.localName === 'wbr') sib = sib.previousSibling;
        return (sib && sib.nodeType === Node.TEXT_NODE) ? sib : null;
    }

    //------------------------------------------------------------------------------------------------------
    // 일치 항목의 대표 엘리먼트를 반환한다 (mark 일치는 첫 번째 조각, input 일치는 해당 입력 요소).
    // 입력: match - 검색바 matches 배열의 일치 항목
    // 출력: 대표 엘리먼트 또는 null
    //------------------------------------------------------------------------------------------------------
    function getMatchAnchor(match) {
        if (!match) return null;
        return match.type === 'mark' ? (match.elements[0] || null) : match.element;
    }

    //------------------------------------------------------------------------------------------------------
    // 텍스트 노드의 부모 엘리먼트가 실제 화면에 렌더링되는 상태인지 판별한다.
    // display:none / visibility:hidden 영역의 텍스트는 스크롤 이동이 불가능해 검색 결과에서 제외하되,
    // 접힌 <details> 내부는 브라우저 기본 검색과 동일하게 검색 대상으로 허용한다.
    // 입력: el - 검사 대상 엘리먼트, cache - 엘리먼트별 판정 결과 캐시 Map
    // 출력: 검색 대상 여부 (true/false)
    //------------------------------------------------------------------------------------------------------
    function isVisibleForSearch(el, cache) {
        if (!el) return false;
        const cached = cache.get(el);
        if (cached !== undefined) return cached;

        let visible;
        // 접힌 <details> 하위는 렌더링되지 않지만 탐색 후 자동 펼침 처리되므로 허용
        if (el.closest && el.closest('details:not([open])')) visible = true;
        else if (typeof el.checkVisibility === 'function') visible = el.checkVisibility({ checkVisibilityCSS: true });
        else visible = !!(el.offsetParent || el.getClientRects().length);

        cache.set(el, visible);
        return visible;
    }

    //------------------------------------------------------------------------------------------------------
    // 모든 검색바의 패턴을 페이지 전체에서 동시에 탐색하여 겹침 없이 하이라이트 요소를 생성한다.
    // 검색 범위: 일반 본문 + open Shadow DOM(Web Components) + 동일 출처 iframe 문서
    // <wbr>로만 분리된 텍스트 노드들은 하나의 문자열로 연결해 검색하고, 일치 구간은 원래 노드별 <mark> 조각으로
    // 나누어 표시한다. 조각들은 일치 항목 1건(elements 배열)으로 관리하며 원본 <wbr>는 그대로 유지한다.
    // 성능 최적화:
    // 1) 일반 문자열 검색 시 정규식 대신 C++ 기반의 indexOf/includes 사전 검사로 비매칭 노드 고속 통과
    // 2) TreeWalker에서 비 HTML 네임스페이스(SVG/MathML) 및 비텍스트 태그 사전 제외
    // 3) 비용이 큰 렌더링 가시성 검사는 텍스트 매칭에 성공한 노드에 대해서만 수행 후 캐싱
    // 4) mark 스타일 적용 시 cssText 1회 일괄 할당
    // 5) MAX_MATCHES_PER_BAR 상한선 보호로 대량 매칭 시에도 브라우저 반응성 유지
    // 입력: triggeringBar - 사용자 입력이 발생한 검색바 (자동 스크롤 대상)
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    function performAllSearches(triggeringBar = null) {
        // 하이라이트 삽입/제거로 인한 자체 DOM 변경을 MutationObserver가 재검색 트리거로 오인하지 않도록 차단
        isHighlighting = true;

        // 본문 + Shadow DOM + 동일 출처 iframe을 모두 포함한 검색 루트를 1회만 수집하여 재사용
        const searchRoots = collectSearchRoots();
        attachMouseSync(searchRoots);
        cleanAllHighlights(searchRoots);

        // 유효한 검색 패턴이 있는 검색바들만 선별 (3글자 이상만 증분 검색 허용, 엔터 강제 검색 시 예외)
        const activeSearchBars = [];
        bars.forEach(bar => {
            const raw = bar.useRegex ? bar.query : bar.query.trim();
            if (!raw || (!bar.forceSearch && raw.length < MIN_SEARCH_LENGTH)) {
                bar.matches = [];
                bar.currentIndex = -1;
                updateCountDisplay(bar, 0, 0);
                return;
            }
            const regex = compileBarRegex(bar);
            if (regex) {
                activeSearchBars.push({
                    bar: bar,
                    regex: regex,
                    raw: raw,
                    isSimpleText: !bar.useRegex && !bar.wholeWord,
                    caseSensitive: bar.caseSensitive,
                    lowerRaw: raw.toLowerCase()
                });
            }
        });

        if (activeSearchBars.length === 0) {
            releaseHighlightingFlag();
            return;
        }

        // 모든 활성 검색바가 매치 상한(1000개)에 도달했는지 확인하는 검사 함수
        const areAllBarsFull = () => activeSearchBars.every(item => item.bar.matches.length >= MAX_MATCHES_PER_BAR);

        // 텍스트 노드 및 검색 가능한 폼 입력 필드(input, textarea)를 아우르는 복합 필터
        const combinedFilter = {
            acceptNode: (node) => {
                if (node.nodeType === Node.ELEMENT_NODE) {
                    if (node.id === 'chrome-ext-search-root' || (node.closest && node.closest('#chrome-ext-search-root'))) {
                        return NodeFilter.FILTER_REJECT;
                    }
                    if (node.namespaceURI !== 'http://www.w3.org/1999/xhtml') {
                        return NodeFilter.FILTER_REJECT;
                    }
                    const tag = node.tagName;
                    if (
                        tag === 'SCRIPT' ||
                        tag === 'STYLE' ||
                        tag === 'NOSCRIPT' ||
                        tag === 'TEMPLATE' ||
                        tag === 'CANVAS' ||
                        tag === 'AUDIO' ||
                        tag === 'VIDEO' ||
                        tag === 'OBJECT' ||
                        tag === 'IFRAME' ||
                        tag === 'FRAME' ||
                        tag === 'SELECT'
                    ) {
                        return NodeFilter.FILTER_REJECT;
                    }

                    if (isSearchableInputElement(node)) {
                        const val = node.value || node.placeholder || '';
                        if (val && val.trim()) {
                            return NodeFilter.FILTER_ACCEPT;
                        }
                        return NodeFilter.FILTER_REJECT;
                    }

                    return NodeFilter.FILTER_SKIP;
                }

                if (node.nodeType === Node.TEXT_NODE) {
                    const parent = node.parentElement;
                    if (!parent) return NodeFilter.FILTER_REJECT;
                    if (parent.namespaceURI !== 'http://www.w3.org/1999/xhtml') return NodeFilter.FILTER_REJECT;

                    const pTag = parent.tagName;
                    if (
                        pTag === 'SCRIPT' ||
                        pTag === 'STYLE' ||
                        pTag === 'NOSCRIPT' ||
                        pTag === 'TEXTAREA' ||
                        pTag === 'INPUT' ||
                        pTag === 'IFRAME' ||
                        pTag === 'OBJECT' ||
                        pTag === 'SELECT' ||
                        pTag === 'OPTION' ||
                        pTag === 'CANVAS' ||
                        pTag === 'AUDIO' ||
                        pTag === 'VIDEO' ||
                        pTag === 'TEMPLATE' ||
                        parent.id === 'chrome-ext-search-root' ||
                        (parent.closest && parent.closest('#chrome-ext-search-root')) ||
                        parent.isContentEditable
                    ) {
                        return NodeFilter.FILTER_REJECT;
                    }

                    if (!node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
                    return NodeFilter.FILTER_ACCEPT;
                }

                return NodeFilter.FILTER_REJECT;
            }
        };

        // 본문 + Shadow DOM + 동일 출처 iframe을 모두 포함한 검색 루트 순회
        const visibilityCache = new Map();
        const nodesToProcess = [];

        // 각 루트별로 텍스트 노드 및 input 요소를 순회하며 검색 패턴 부합 노드 수집
        for (const root of searchRoots) {
            if (nodesToProcess.length >= 1500 || areAllBarsFull()) break;
            const walker = document.createTreeWalker(
                root,
                NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
                combinedFilter
            );
            let currentNode = walker.nextNode();

            while (currentNode) {
                if (nodesToProcess.length >= 1500 || areAllBarsFull()) break;
                let entry;
                let nextNode;
                if (currentNode.nodeType === Node.TEXT_NODE) {
                    // <wbr>로만 분리된 연속 텍스트 노드를 하나의 검색 단위로 묶는다 (<wbr>는 SKIP되어 순회에 나타나지 않음)
                    const nodes = [currentNode];
                    nextNode = walker.nextNode();
                    while (
                        nextNode &&
                        nextNode.nodeType === Node.TEXT_NODE &&
                        getWbrJoinedPrevText(nextNode) === nodes[nodes.length - 1]
                    ) {
                        nodes.push(nextNode);
                        nextNode = walker.nextNode();
                    }
                    entry = {
                        isText: true,
                        nodes: nodes,
                        text: nodes.length === 1 ? currentNode.nodeValue : nodes.map(n => n.nodeValue).join(''),
                        targetEl: currentNode.parentElement
                    };
                } else {
                    nextNode = walker.nextNode();
                    entry = {
                        isText: false,
                        node: currentNode,
                        text: currentNode.value || currentNode.placeholder || '',
                        targetEl: currentNode
                    };
                }

                const val = entry.text;
                let matched = false;
                for (const item of activeSearchBars) {
                    if (item.bar.matches.length >= MAX_MATCHES_PER_BAR) continue;
                    if (item.isSimpleText) {
                        const hasMatch = item.caseSensitive
                            ? val.includes(item.raw)
                            : val.toLowerCase().includes(item.lowerRaw);
                        if (hasMatch) { matched = true; break; }
                    } else {
                        item.regex.lastIndex = 0;
                        if (item.regex.test(val)) { matched = true; break; }
                    }
                }

                // 화면에 렌더링되지 않는(display:none 등) 영역은 이동이 불가능하므로 최종 제외
                if (matched && isVisibleForSearch(entry.targetEl, visibilityCache)) {
                    nodesToProcess.push(entry);
                }
                currentNode = nextNode;
            }
        }

        // 각 노드별 일치 구간 계산 및 하이라이트/매치 등록 (1000개 도달 시 즉시 중지)
        for (const item of nodesToProcess) {
            if (areAllBarsFull()) break;

            const text = item.text;
            const intervals = [];

            // 각 검색바별 일치 구간 계산 (1000개 도달한 검색바는 제외)
            activeSearchBars.forEach(({ bar, regex }) => {
                if (bar.matches.length >= MAX_MATCHES_PER_BAR) return;
                regex.lastIndex = 0;
                let match;
                while ((match = regex.exec(text)) !== null) {
                    const len = match[0].length;
                    if (len === 0) {
                        if (regex.lastIndex === match.index) {
                            regex.lastIndex++;
                        }
                        continue;
                    }
                    intervals.push({
                        start: match.index,
                        end: match.index + len,
                        bar: bar
                    });
                    if (bar.matches.length + intervals.filter(iv => iv.bar === bar).length >= MAX_MATCHES_PER_BAR) {
                        break;
                    }
                }
            });

            if (intervals.length === 0) continue;

            // 시작 위치 오름차순, 길이 내림차순 정렬
            intervals.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));

            // 중첩되는 구간 제거 (선착순 우선 처리)
            const nonOverlapping = [];
            let lastEnd = 0;
            for (const interval of intervals) {
                if (interval.bar.matches.length >= MAX_MATCHES_PER_BAR) continue;
                if (interval.start >= lastEnd) {
                    nonOverlapping.push(interval);
                    lastEnd = interval.end;
                }
            }

            if (nonOverlapping.length === 0) continue;

            if (item.isText) {
                // 일치 구간마다 일치 항목 1건을 만든다 (1000개 상한은 조각이 아닌 일치 건수 기준)
                const accepted = [];
                for (const interval of nonOverlapping) {
                    if (interval.bar.matches.length >= MAX_MATCHES_PER_BAR) continue;
                    const match = { type: 'mark', elements: [], bar: interval.bar };
                    interval.bar.matches.push(match);
                    accepted.push({ start: interval.start, end: interval.end, match: match });
                }
                if (accepted.length === 0) continue;

                // 연결 문자열 기준 일치 구간을 원래 텍스트 노드별로 나누어 <mark> 조각으로 교체 (<wbr>는 유지)
                let nodeStart = 0;
                for (const textNode of item.nodes) {
                    const nodeText = textNode.nodeValue;
                    const nodeEnd = nodeStart + nodeText.length;
                    const frag = document.createDocumentFragment();
                    let curIdx = 0;
                    let touched = false;

                    for (const iv of accepted) {
                        if (iv.end <= nodeStart || iv.start >= nodeEnd) continue;
                        const start = Math.max(iv.start, nodeStart) - nodeStart;
                        const end = Math.min(iv.end, nodeEnd) - nodeStart;

                        // 매칭 이전 일반 텍스트 노드 추가
                        if (start > curIdx) {
                            frag.appendChild(document.createTextNode(nodeText.substring(curIdx, start)));
                        }

                        // 하이라이트 mark 엘리먼트 생성 및 cssText 1회 일괄 할당
                        const bar = iv.match.bar;
                        const mark = document.createElement('mark');
                        mark.className = 'search-ext-highlight';
                        mark.dataset.barId = String(bar.id);
                        mark.textContent = nodeText.substring(start, end);
                        mark.style.cssText = `background-color:${bar.colorConfig.highlight};color:${bar.colorConfig.text};`;

                        frag.appendChild(mark);
                        iv.match.elements.push(mark);
                        curIdx = end;
                        touched = true;
                    }

                    if (touched) {
                        // 마지막 잔여 텍스트 노드 추가
                        if (curIdx < nodeText.length) {
                            frag.appendChild(document.createTextNode(nodeText.substring(curIdx)));
                        }
                        const parent = textNode.parentNode;
                        if (parent) {
                            parent.replaceChild(frag, textNode);
                        }
                    }
                    nodeStart = nodeEnd;
                }
            } else {
                // INPUT / TEXTAREA 요소: 매칭 구간 등록 및 초기 하이라이트 클래스/아웃라인 적용
                const inputEl = item.node;
                if (inputEl.dataset.searchExtOrigOutline === undefined) {
                    inputEl.dataset.searchExtOrigOutline = inputEl.style.outline || '';
                    inputEl.dataset.searchExtOrigOutlineOffset = inputEl.style.outlineOffset || '';
                }
                inputEl.classList.add('search-ext-input-highlight');
                const firstBar = nonOverlapping[0].bar;
                inputEl.style.outline = `2px solid ${firstBar.colorConfig.highlight}`;
                inputEl.style.outlineOffset = '-1px';

                for (const interval of nonOverlapping) {
                    if (interval.bar.matches.length >= MAX_MATCHES_PER_BAR) continue;
                    interval.bar.matches.push({
                        type: 'input',
                        element: inputEl,
                        start: interval.start,
                        end: interval.end,
                        bar: interval.bar
                    });
                }
            }
        }

        // 각 검색바의 일치 건수 표시 및 첫 번째 일치 항목 활성화 (1000개 제한 시 완료 표시)
        bars.forEach(bar => {
            const total = bar.matches.length;
            if (total > 0) {
                if (bar.currentIndex < 0 || bar.currentIndex >= total) {
                    bar.currentIndex = 0;
                }
                updateCountDisplay(bar, bar.currentIndex + 1, total);
                highlightActiveMatch(bar);
            } else {
                bar.currentIndex = -1;
                updateCountDisplay(bar, 0, 0);
            }
        });

        // 활성 검색바가 존재하고 매칭이 있으면 활성 바의 activeMatch를 최종 우선 적용
        if (activeBar && activeBar.matches.length > 0) {
            highlightActiveMatch(activeBar);
        }

        // 자동 이동(Auto-Move) 옵션 활성화 시 첫 일치 항목으로 화면 스크롤
        if (triggeringBar && config.autoMove && triggeringBar.matches.length > 0) {
            scrollToCurrentMatch(triggeringBar);
        }

        releaseHighlightingFlag();
    }

    //------------------------------------------------------------------------------------------------------
    // 하이라이트 작업 종료 플래그를 마이크로태스크 이후에 해제한다.
    // MutationObserver 콜백은 마이크로태스크로 전달되므로 즉시 해제하면 자체 변경을 감지해 무한 재검색이 발생한다.
    // 입력: 없음
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    function releaseHighlightingFlag() {
        setTimeout(() => { isHighlighting = false; }, 0);
    }

    //------------------------------------------------------------------------------------------------------
    // 검색바의 일치 건수 카운트 라벨(예: "1 of 10") 텍스트를 업데이트한다.
    // 입력: bar - 검색바 인스턴스 객체
    //       current - 현재 인덱스 (1-based)
    //       total - 전체 일치 개수
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    function updateCountDisplay(bar, current, total) {
        if (!bar.ui.countInfo) return;
        bar.ui.countInfo.textContent = `${current} of ${total}`;
    }

    //------------------------------------------------------------------------------------------------------
    // 현재 검색바에서 활성화된 일치 항목과 일반 일치 항목의 하이라이트 색상 및 아웃라인을 구분 적용한다.
    // 입력: bar - 검색바 인스턴스 객체
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    function highlightActiveMatch(bar, takeFocus = false) {
        const inputMatchesMap = new Map();

        bar.matches.forEach((match, i) => {
            const isActive = (i === bar.currentIndex);
            if (match.type === 'mark') {
                // <wbr>로 나뉜 일치 항목은 여러 조각이므로 모든 조각에 동일한 상태를 적용
                match.elements.forEach(el => {
                    if (isActive) {
                        el.classList.add('search-ext-active');
                        el.style.backgroundColor = bar.colorConfig.active;
                        el.style.color = bar.colorConfig.activeText;
                        el.style.outline = `2px solid ${bar.colorConfig.activeOutline}`;
                    } else {
                        el.classList.remove('search-ext-active');
                        el.style.backgroundColor = bar.colorConfig.highlight;
                        el.style.color = bar.colorConfig.text;
                        el.style.outline = 'none';
                    }
                });
            } else if (match.type === 'input') {
                const el = match.element;
                if (!inputMatchesMap.has(el)) {
                    inputMatchesMap.set(el, { hasActive: false, activeMatch: null });
                }
                const entry = inputMatchesMap.get(el);
                if (isActive) {
                    entry.hasActive = true;
                    entry.activeMatch = match;
                }
            }
        });

        inputMatchesMap.forEach((entry, el) => {
            if (el.dataset.searchExtOrigOutline === undefined) {
                el.dataset.searchExtOrigOutline = el.style.outline || '';
                el.dataset.searchExtOrigOutlineOffset = el.style.outlineOffset || '';
            }
            if (entry.hasActive && entry.activeMatch) {
                el.classList.add('search-ext-input-active');
                el.classList.remove('search-ext-input-highlight');
                el.style.outline = `2px solid ${bar.colorConfig.activeOutline}`;
                el.style.outlineOffset = '-1px';
                // 포커스/선택 영역 이동은 사용자가 명시적으로 이전/다음 탐색을 했을 때만 수행한다.
                // 재검색(입력/DOM 변경)이나 마우스 클릭 동기화 때 호출되면 사용자가 클릭한 캐럿 위치를 덮어쓰게 된다.
                if (takeFocus) {
                    try {
                        el.focus({ preventScroll: true });
                        if (typeof el.setSelectionRange === 'function') {
                            el.setSelectionRange(entry.activeMatch.start, entry.activeMatch.end);
                        }
                    } catch (e) {}
                }
            } else {
                el.classList.remove('search-ext-input-active');
                el.classList.add('search-ext-input-highlight');
                el.style.outline = `2px solid ${bar.colorConfig.highlight}`;
                el.style.outlineOffset = '-1px';
            }
        });
    }

    //------------------------------------------------------------------------------------------------------
    // 마우스로 클릭/선택한 위치의 일치 항목을 해당 검색바의 현재 항목(currentIndex)으로 동기화한다.
    // <mark> 하이라이트는 클릭된 mark, input/textarea는 캐럿(selectionStart)이 포함된 일치 구간을 사용한다.
    // 포커스와 선택 영역은 건드리지 않아 사용자가 클릭한 캐럿 위치가 그대로 유지된다.
    // 입력: e - MouseEvent (mouseup)
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    function syncActiveMatchFromMouse(e) {
        if (!isBarVisible || bars.length === 0 || e.button !== 0) return;
        const target = e.composedPath ? e.composedPath()[0] : e.target;
        if (!target || target.nodeType !== Node.ELEMENT_NODE) return;

        let hitBar = null;
        let hitIndex = -1;

        const mark = target.closest ? target.closest('mark.search-ext-highlight') : null;
        if (mark) {
            hitBar = bars.find(b => String(b.id) === mark.dataset.barId) || null;
            if (hitBar) hitIndex = hitBar.matches.findIndex(m => m.type === 'mark' && m.elements.includes(mark));
        } else if (isSearchableInputElement(target) && !target.classList.contains('search-input')) {
            let caret = -1;
            try { caret = target.selectionStart; } catch (err) {}
            if (typeof caret !== 'number' || caret < 0) return;
            const candidates = activeBar ? [activeBar, ...bars.filter(b => b !== activeBar)] : bars;
            for (const b of candidates) {
                const idx = b.matches.findIndex(m =>
                    m.type === 'input' && m.element === target && caret >= m.start && caret <= m.end);
                if (idx !== -1) { hitBar = b; hitIndex = idx; break; }
            }
        }

        if (!hitBar || hitIndex < 0) return;
        if (hitBar === activeBar && hitBar.currentIndex === hitIndex) return;

        hitBar.currentIndex = hitIndex;
        setActiveBar(hitBar);
        updateCountDisplay(hitBar, hitIndex + 1, hitBar.matches.length);
        highlightActiveMatch(hitBar);
    }

    // 동일 출처 iframe 문서에는 최상위 window 리스너가 도달하지 않으므로 문서별로 1회만 별도 등록
    const mouseSyncWindows = new WeakSet();
    function attachMouseSync(roots) {
        roots.forEach(root => {
            const win = root.ownerDocument && root.ownerDocument.defaultView;
            if (!win || win === window || mouseSyncWindows.has(win)) return;
            mouseSyncWindows.add(win);
            try { win.addEventListener('mouseup', syncActiveMatchFromMouse, true); } catch (err) {}
        });
    }

    window.addEventListener('mouseup', syncActiveMatchFromMouse, true);

    //------------------------------------------------------------------------------------------------------
    // 활성화된 일치 항목 엘리먼트를 화면 중앙으로 부드럽게 스크롤한다.
    // 입력: bar - 검색바 인스턴스 객체
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    function scrollToCurrentMatch(bar) {
        if (bar.currentIndex < 0 || bar.currentIndex >= bar.matches.length) return;
        const match = bar.matches[bar.currentIndex];
        if (!match) return;
        const target = getMatchAnchor(match);
        if (!target) return;

        // 접힌 <details> 내부에 위치한 경우 상위 요소를 모두 펼쳐야 화면에 노출됨
        let ancestor = target.parentElement;
        while (ancestor) {
            if (ancestor.tagName === 'DETAILS' && !ancestor.open) ancestor.open = true;
            ancestor = ancestor.parentElement;
        }

        target.scrollIntoView({
            behavior: 'smooth',
            block: 'center',
            inline: 'nearest'
        });
    }

    //------------------------------------------------------------------------------------------------------
    // SPA/무한 스크롤처럼 동적으로 추가되는 콘텐츠를 감지해 현재 검색어를 자동 재적용한다.
    // 확장 자체 하이라이트 삽입으로 인한 무한 루프를 막기 위해 isHighlighting 플래그와 디바운스를 사용한다.
    // 입력: 없음
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    function startDomObserver() {
        if (domObserver || !document.body) return;

        domObserver = new MutationObserver((mutations) => {
            if (isHighlighting || !isBarVisible) return;
            if (!bars.some(b => b.query && b.query.trim())) return;

            // 실제 텍스트를 가진 노드가 새로 추가된 경우에만 재검색 (시계/애니메이션 등 무의미한 변경 무시)
            const hasNewText = mutations.some(m =>
                m.type === 'childList' &&
                Array.from(m.addedNodes).some(n =>
                    (n.nodeType === Node.TEXT_NODE || n.nodeType === Node.ELEMENT_NODE) &&
                    n.textContent && n.textContent.trim() &&
                    !(n.nodeType === Node.ELEMENT_NODE && n.id === 'chrome-ext-search-root')
                )
            );
            if (!hasNewText) return;

            clearTimeout(domObserverTimer);
            domObserverTimer = setTimeout(() => {
                if (!isHighlighting && isBarVisible) performAllSearches(null);
            }, DOM_OBSERVER_DELAY);
        });

        domObserver.observe(document.body, { childList: true, subtree: true });
    }

    // 검색창을 닫을 때 감시자를 해제하여 불필요한 오버헤드 제거
    function stopDomObserver() {
        if (domObserver) { domObserver.disconnect(); domObserver = null; }
        clearTimeout(domObserverTimer);
    }

    // 사용자가 웹페이지 내 input/textarea 폼 값을 직접 입력/수정할 때도 실시간 동기화 재검색
    window.addEventListener('input', (e) => {
        if (!isBarVisible || isHighlighting) return;
        if (!bars.some(b => b.query && b.query.trim())) return;
        const target = e.target;
        if (target && isSearchableInputElement(target)) {
            if (target.classList.contains('search-input')) return;
            clearTimeout(domObserverTimer);
            domObserverTimer = setTimeout(() => {
                if (!isHighlighting && isBarVisible) performAllSearches(null);
            }, DOM_OBSERVER_DELAY);
        }
    }, true);

// ## 단계 900: 키보드 내비게이션 및 전역 단축키 핸들러
    // ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
    //------------------------------------------------------------------------------------------------------
    // 지정된 검색바의 다음 일치 항목으로 순환 이동한다.
    // 입력: bar - 검색바 인스턴스 객체
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    function moveToNext(bar) {
        let total = bar.matches.length;
        if (total === 0) return;

        // 마지막 → 처음으로 순환(page wrap)하는 경우 사용자가 페이지를 수정했을 수 있으므로 재검색으로 건수 갱신
        if (bar.currentIndex + 1 >= total) {
            if (!rescanOnWrap(bar, false)) return;
            total = bar.matches.length;
        } else {
            bar.currentIndex++;
        }

        updateCountDisplay(bar, bar.currentIndex + 1, total);
        highlightActiveMatch(bar, true);
        scrollToCurrentMatch(bar);
    }

    //------------------------------------------------------------------------------------------------------
    // 지정된 검색바의 이전 일치 항목으로 순환 이동한다.
    // 입력: bar - 검색바 인스턴스 객체
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    function moveToPrev(bar) {
        let total = bar.matches.length;
        if (total === 0) return;

        // 처음 → 마지막으로 순환(page wrap)하는 경우 재검색으로 건수 갱신
        if (bar.currentIndex - 1 < 0) {
            if (!rescanOnWrap(bar, true)) return;
            total = bar.matches.length;
        } else {
            bar.currentIndex--;
        }

        updateCountDisplay(bar, bar.currentIndex + 1, total);
        highlightActiveMatch(bar, true);
        scrollToCurrentMatch(bar);
    }

    //------------------------------------------------------------------------------------------------------
    // 페이지 순환(wrap) 시점에 전체 검색을 다시 수행해 일치 항목 목록과 건수를 최신 상태로 갱신한다.
    // 이전 matches는 폐기하고 재구성하며, 다른 검색바의 현재 위치는 가능한 한 유지한다.
    // 입력: bar - 이동 중인 검색바, toLast - true면 마지막 항목, false면 첫 항목을 현재 위치로 지정
    // 출력: 재검색 후 일치 항목이 남아 있으면 true, 없으면 false (건수는 0 of 0으로 표시됨)
    //------------------------------------------------------------------------------------------------------
    function rescanOnWrap(bar, toLast) {
        const savedIndexes = new Map(bars.map(b => [b, b.currentIndex]));
        bars.forEach(b => { b.matches = []; });
        performAllSearches(null);

        bars.forEach(b => {
            if (b === bar) return;
            const idx = savedIndexes.get(b);
            if (idx >= 0 && idx < b.matches.length && idx !== b.currentIndex) {
                b.currentIndex = idx;
                updateCountDisplay(b, idx + 1, b.matches.length);
                highlightActiveMatch(b);
            }
        });

        const total = bar.matches.length;
        if (total === 0) return false;
        bar.currentIndex = toLast ? total - 1 : 0;
        return true;
    }

    //------------------------------------------------------------------------------------------------------
    // 키보드 이벤트가 사용자가 등록한 단축키 설정과 일치하는지 판별한다 (한/영 키 및 물리 코드 호환).
    // 입력: e - KeyboardEvent 객체
    //       shortcut - 저장된 단축키 객체 { ctrl, alt, shift, meta, key }
    // 출력: true(단축키 일치) 또는 false
    //------------------------------------------------------------------------------------------------------
    function matchesShortcut(e, shortcut) {
        if (!shortcut) return false;
        const targetKey = (shortcut.key || 'f').toLowerCase();
        const eventKey = (e.key || '').toLowerCase();
        const eventCode = (e.code || '').toLowerCase();

        // 한글 입력기 상태에서도 단축키가 정상 트리거되도록 물리 키 코드(KeyF) 병행 검사
        const keyMatch = (eventKey === targetKey) ||
                         (eventCode === 'key' + targetKey) ||
                         (targetKey === 'f' && (e.keyCode === 70 || e.which === 70));

        const ctrlMatch = !!shortcut.ctrl === !!e.ctrlKey;
        const altMatch = !!shortcut.alt === !!e.altKey;
        const shiftMatch = !!shortcut.shift === !!e.shiftKey;
        const metaMatch = !!shortcut.meta === !!e.metaKey;
        return keyMatch && ctrlMatch && altMatch && shiftMatch && metaMatch;
    }

    function getSearchBarFromKeyEvent(e) {
        const input = e.composedPath().find(node =>
            node instanceof HTMLInputElement && node.classList.contains('search-input')
        );
        return input ? bars.find(bar => bar.ui.input === input) : null;
    }

    function handleSearchInputKeydown(e, bar) {
        if (isPageLoading) {
            if (e.key === 'Escape') {
                e.preventDefault();
                removeSearchBar(bar);
                return;
            }
            if (e.key === 'Tab') return;
            e.preventDefault();
            bar.isLoadingNotice = true;
            bar.ui.input.value = LOADING_NOTICE_TEXT;
            bar.ui.input.classList.add('loading-notice');
            bar.ui.inputBox.classList.add('loading-notice-box');
            return;
        }

        const raw = bar.useRegex ? bar.query : bar.query.trim();
        if (e.key === 'Enter') {
            e.preventDefault();
            if (!raw) return;

            const hadTimer = !!searchDebounceTimer;
            if (searchDebounceTimer) {
                clearTimeout(searchDebounceTimer);
                searchDebounceTimer = null;
            }

            const isUnderMinLength = raw.length < MIN_SEARCH_LENGTH;
            if (isUnderMinLength && !bar.forceSearch) {
                bar.forceSearch = true;
                performAllSearches(bar);
                if (bar.matches.length > 0) scrollToCurrentMatch(bar);
                return;
            }

            if (hadTimer || bar.matches.length === 0) {
                performAllSearches(bar);
                if (bar.matches.length > 0) scrollToCurrentMatch(bar);
                return;
            }

            e.shiftKey ? moveToPrev(bar) : moveToNext(bar);
        } else if (e.key === 'Escape') {
            e.preventDefault();
            removeSearchBar(bar);
        } else if (e.key === 'F3') {
            e.preventDefault();
            if (!raw || (!bar.forceSearch && raw.length < MIN_SEARCH_LENGTH)) return;
            e.shiftKey ? moveToPrev(bar) : moveToNext(bar);
        } else if (e.key === 'F4') {
            e.preventDefault();
            if (!raw || (!bar.forceSearch && raw.length < MIN_SEARCH_LENGTH)) return;
            moveToPrev(bar);
        }
    }

    ['keypress', 'keyup'].forEach(eventType => {
        window.addEventListener(eventType, e => {
            if (getSearchBarFromKeyEvent(e)) e.stopImmediatePropagation();
        }, true);
    });

    // 웹페이지 전역 키보드 단축키 및 F3/F4 탐색 이벤트 리스너
    window.addEventListener('keydown', (e) => {
        if (helpDialog?.open) {
            if (e.key === 'Escape') {
                e.preventDefault();
                helpDialog.close();
            }
            const helpTab = e.composedPath().find(node => node instanceof HTMLElement && node.classList.contains('help-tab'));
            if (helpTab && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
                e.preventDefault();
                const tabs = [...helpDialog.querySelectorAll('.help-tab')];
                const index = tabs.indexOf(helpTab);
                const nextIndex = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 :
                    (index + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
                tabs[nextIndex].click();
                tabs[nextIndex].focus();
            }
            e.stopImmediatePropagation();
            return;
        }
        const inputBar = getSearchBarFromKeyEvent(e);
        if (inputBar) {
            handleSearchInputKeydown(e, inputBar);
            e.stopImmediatePropagation();
            return;
        }

        // 커스텀 검색 호출 단축키 (기본: Ctrl+F)
        if (matchesShortcut(e, config.shortcut)) {
            e.preventDefault();
            e.stopPropagation();
            showSearchBar();
            return;
        }

        // F3 키: 활성 검색바의 다음 일치 항목 이동 (Shift+F3은 이전 이동)
        if (e.key === 'F3') {
            const target = activeBar || bars[0];
            if (target && target.matches.length > 0) {
                e.preventDefault();
                e.stopPropagation();
                e.shiftKey ? moveToPrev(target) : moveToNext(target);
            }
            return;
        }

        // F4 키: 활성 검색바의 이전 일치 항목 이동
        if (e.key === 'F4') {
            const target = activeBar || bars[0];
            if (target && target.matches.length > 0) {
                e.preventDefault();
                e.stopPropagation();
                moveToPrev(target);
            }
            return;
        }

        // ESC 키: 검색창이 열려있을 때 닫기
        if (e.key === 'Escape' && isBarVisible) {
            e.preventDefault();
            hideAllSearchBars();
        }
    }, true);

// ## 단계 990: 외부 메시지 수신, 탭 활성화 감지 및 초기화
    // ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
    // 팝업 또는 백그라운드로부터 전달되는 OPEN_SEARCH 메시지 처리
    chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
        if (request && request.type === 'OPEN_SEARCH') {
            showSearchBar();
            sendResponse({ success: true });
            return true;
        }
        return false;
    });

    // 탭 전환 복귀 시 최신 북마크 스토리지 동기화
    window.addEventListener('focus', () => {
        loadBookmarks(() => {
            if (isBarVisible) {
                renderBookmarks();
            }
        });
    });

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            loadBookmarks(() => {
                if (isBarVisible) {
                    renderBookmarks();
                }
            });
        }
    });

    //------------------------------------------------------------------------------------------------------
    // 북마크 클릭으로 페이지 이동 후 세션에 대기 중인 검색 키워드가 있는지 확인하여 자동 검색을 수행한다.
    // 입력: 없음
    // 출력: 없음
    //------------------------------------------------------------------------------------------------------
    function checkPendingBookmarkQuery() {
        try {
            const pendingQuery = sessionStorage.getItem('search_ext_pending_query');
            if (pendingQuery !== null) {
                sessionStorage.removeItem('search_ext_pending_query');
                // DOM 렌더링 안정화를 위해 소폭 지연 후 검색어 주입
                setTimeout(() => {
                    applyPendingBookmarkQuery(pendingQuery);
                }, 150);
            }
        } catch (e) {}
    }

    // content script 초기 실행 시 환경설정 로드 및 대기 쿼리 확인
    loadConfig(() => {
        loadBookmarks();
        checkPendingBookmarkQuery();
    });
})();
