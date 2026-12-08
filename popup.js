// ==========================================================================================================
// popup.js - Handles popup logic and embedded options for text search extension
// 브라우저 툴바 팝업 UI의 이벤트 제어 및 설정(단축키, 바 개수, 무시구분자 등) 실시간 동기화 스크립트.
// ==========================================================================================================

// ## 단계 100: 기본 환경설정 상수 및 상태 변수 정의
// ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
const DEFAULT_CONFIG = {
    shortcut: { ctrl: true, alt: false, shift: false, meta: false, key: 'f' },
    autoMove: true,
    showDashboard: false,
    defaultBarCount: 2,
    highlightColor: '#ffe600',
    activeHighlightColor: '#ff8f00',
    ignoreDelimiters: '-',
    textSelectGesture: true,
    extendedSearch: { gerrit: true, jenkins: true }
};

let currentShortcut = { ...DEFAULT_CONFIG.shortcut };
let isRecording = false;
let toastTimeout = null;

//----------------------------------------------------------------------------------------------------------
// 단축키 설정 객체를 사람이 읽기 쉬운 문자열 형태로 변환한다.
// 입력: shortcut - 단축키 조합 객체 { ctrl, alt, shift, meta, key }
// 출력: "Ctrl + F" 형태의 포맷팅된 문자열
//----------------------------------------------------------------------------------------------------------
function formatShortcutString(shortcut) {
    if (!shortcut) return 'Ctrl + F';
    const parts = [];
    if (shortcut.ctrl) parts.push('Ctrl');
    if (shortcut.alt) parts.push('Alt');
    if (shortcut.shift) parts.push('Shift');
    if (shortcut.meta) parts.push('Cmd/Win');
    const key = (shortcut.key || 'f').toUpperCase();
    if (key) parts.push(key);
    return parts.join(' + ');
}

//----------------------------------------------------------------------------------------------------------
// 팝업 하단에 피드백 토스트 알림 메시지를 일시적으로 표시한다.
// 입력: message - 화면에 표시할 문자열
// 출력: 없음
//----------------------------------------------------------------------------------------------------------
function showToast(message) {
    const toast = document.getElementById('statusToast');
    if (!toast) return;
    toast.textContent = message;
    if (toastTimeout) clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => {
        toast.textContent = '';
    }, 2000);
}

//----------------------------------------------------------------------------------------------------------
// Chrome 내부 시스템 페이지 및 웹스토어 등 스크립트 주입 제한 URL 여부를 판별한다.
// 입력: url - 대상 탭의 URL 문자열
// 출력: true(제한된 페이지) 또는 false(일반 웹페이지)
//----------------------------------------------------------------------------------------------------------
function isRestrictedUrl(url) {
    if (!url) return true;
    const restrictedProtocols = ['chrome:', 'chrome-extension:', 'edge:', 'about:', 'view-source:', 'data:'];
    if (restrictedProtocols.some(proto => url.startsWith(proto))) return true;
    if (url.includes('chrome.google.com/webstore') || url.includes('chromewebstore.google.com')) return true;
    return false;
}

//----------------------------------------------------------------------------------------------------------
// 활성 탭의 content script로 메시지를 보내고, 아직 주입되지 않았으면 주입 후 재전송한 뒤 팝업을 닫는다.
// 입력: type - 'OPEN_SEARCH'(검색창 열기) 또는 'SHOW_HELP'(도움말 표시)
//       failMessage - 실패 시 토스트 문구
// 출력: 없음
//----------------------------------------------------------------------------------------------------------
async function sendToActiveTab(type, failMessage) {
    try {
        // 현재 활성화된 탭 조회
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab || !tab.id) return;

        // 시스템 페이지 여부 검사
        if (isRestrictedUrl(tab.url)) {
            showToast('시스템 페이지에서는 실행할 수 없습니다.');
            return;
        }

        // 활성 탭의 content script로 메시지 전송
        chrome.tabs.sendMessage(tab.id, { type }, async (response) => {
            const err = chrome.runtime.lastError;
            if (!err && response?.success) {
                window.close();
                return;
            }

            // 기존 탭에 content script가 아직 주입되지 않은 경우 동적 삽입 후 재시도
            try {
                if (chrome.scripting) {
                    await chrome.scripting.insertCSS({
                        target: { tabId: tab.id },
                        files: ['content.css']
                    }).catch(() => {});

                    await chrome.scripting.executeScript({
                        target: { tabId: tab.id },
                        files: ['page-bridge.js'],
                        world: 'MAIN'
                    }).catch(() => {});

                    await chrome.scripting.executeScript({
                        target: { tabId: tab.id },
                        files: ['content.js']
                    });

                    chrome.tabs.sendMessage(tab.id, { type }, () => {
                        void chrome.runtime.lastError;
                        window.close();
                    });
                } else {
                    showToast('페이지 새로고침(F5) 후 다시 시도해 주세요.');
                }
            } catch (injectErr) {
                showToast(failMessage);
            }
        });
    } catch (e) {
        showToast(failMessage);
    }
}

// ## 단계 200: DOM 로드 및 설정값 초기화 / 이벤트 바인딩
// ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
document.addEventListener('DOMContentLoaded', () => {
    const openSearchBtn = document.getElementById('openSearchBtn');
    const openHelpBtn = document.getElementById('openHelpBtn');
    const shortcutDisplay = document.getElementById('shortcutDisplay');
    const recordShortcutBtn = document.getElementById('recordShortcutBtn');
    const resetShortcutBtn = document.getElementById('resetShortcutBtn');
    const defaultBarCountInput = document.getElementById('defaultBarCount');
    const showDashboardToggle = document.getElementById('showDashboardToggle');
    const autoMoveToggle = document.getElementById('autoMoveToggle');
    const textSelectGestureToggle = document.getElementById('textSelectGestureToggle');
    const ignoreDelimitersInput = document.getElementById('ignoreDelimiters');
    const highlightColorInput = document.getElementById('highlightColor');
    const activeHighlightColorInput = document.getElementById('activeHighlightColor');
    const extGerritToggle = document.getElementById('extGerritToggle');
    const extJenkinsToggle = document.getElementById('extJenkinsToggle');
    let extendedSearch = { ...DEFAULT_CONFIG.extendedSearch };

    chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName === 'local' && changes.showDashboard) {
            showDashboardToggle.checked = changes.showDashboard.newValue === true;
        }
    });

    // 스토리지에 저장된 사용자 설정값 불러오기
    chrome.storage.local.get([
        'shortcut',
        'autoMove',
        'showDashboard',
        'defaultBarCount',
        'highlightColor',
        'activeHighlightColor',
        'ignoreDelimiters',
        'textSelectGesture',
        'extendedSearch'
    ], (result) => {
        // 단축키 설정 복원
        if (result.shortcut) {
            currentShortcut = { ...result.shortcut };
        }
        shortcutDisplay.value = formatShortcutString(currentShortcut);
        showDashboardToggle.checked = result.showDashboard === true;

        // 기본 검색바 개수 복원 (기본값: 2)
        defaultBarCountInput.value = (typeof result.defaultBarCount === 'number')
            ? result.defaultBarCount
            : DEFAULT_CONFIG.defaultBarCount;

        // 자동 이동 옵션 복원
        autoMoveToggle.checked = (typeof result.autoMove === 'boolean')
            ? result.autoMove
            : DEFAULT_CONFIG.autoMove;

        // text 선택 (shift+ctrl+leftclick) 옵션 복원 (기본값: 켜짐)
        textSelectGestureToggle.checked = (typeof result.textSelectGesture === 'boolean')
            ? result.textSelectGesture
            : DEFAULT_CONFIG.textSelectGesture;

        // 선택기능 무시구분자 복원 (기본값: '-')
        ignoreDelimitersInput.value = (typeof result.ignoreDelimiters === 'string')
            ? result.ignoreDelimiters
            : DEFAULT_CONFIG.ignoreDelimiters;

        // 하이라이트 색상 복원
        highlightColorInput.value = result.highlightColor || DEFAULT_CONFIG.highlightColor;
        activeHighlightColorInput.value = result.activeHighlightColor || DEFAULT_CONFIG.activeHighlightColor;

        // Find in Extended 검색 대상 복원 (기본값: 켜짐)
        if (result.extendedSearch && typeof result.extendedSearch === 'object') {
            extendedSearch = { ...extendedSearch, ...result.extendedSearch };
        }
        extGerritToggle.checked = extendedSearch.gerrit !== false;
        extJenkinsToggle.checked = extendedSearch.jenkins !== false;
    });

// ## 단계 210: 검색창 열기 및 도움말 액션 처리
    // ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
    openSearchBtn.addEventListener('click', () => {
        sendToActiveTab('OPEN_SEARCH', '페이지에 검색창을 열 수 없습니다.');
    });

    // 도움말 버튼: 현재 페이지에 도움말 표시
    openHelpBtn.addEventListener('click', () => {
        sendToActiveTab('SHOW_HELP', '페이지에 도움말을 열 수 없습니다.');
    });

// ## 단계 220: 단축키 녹음 및 초기화 이벤트
    // ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
    recordShortcutBtn.addEventListener('click', () => {
        isRecording = true;
        shortcutDisplay.classList.add('recording');
        shortcutDisplay.value = '키를 누르세요...';
        shortcutDisplay.focus();
    });

    shortcutDisplay.addEventListener('keydown', (e) => {
        if (!isRecording) return;
        e.preventDefault();
        e.stopPropagation();

        const key = e.key;
        // 보조키 단독 입력 시에는 대기
        if (['Control', 'Alt', 'Shift', 'Meta'].includes(key)) {
            return;
        }

        // ESC 키 입력 시 녹음 취소
        if (key === 'Escape') {
            isRecording = false;
            shortcutDisplay.classList.remove('recording');
            shortcutDisplay.value = formatShortcutString(currentShortcut);
            return;
        }

        // 새 단축키 객체 저장
        currentShortcut = {
            ctrl: e.ctrlKey,
            alt: e.altKey,
            shift: e.shiftKey,
            meta: e.metaKey,
            key: key.toLowerCase()
        };

        isRecording = false;
        shortcutDisplay.classList.remove('recording');
        shortcutDisplay.value = formatShortcutString(currentShortcut);

        // 스토리지에 새 단축키 영구 저장
        chrome.storage.local.set({ shortcut: currentShortcut }, () => {
            showToast('단축키가 저장되었습니다.');
        });
    });

    // 기본 단축키(Ctrl+F)로 초기화
    resetShortcutBtn.addEventListener('click', () => {
        currentShortcut = { ...DEFAULT_CONFIG.shortcut };
        isRecording = false;
        shortcutDisplay.classList.remove('recording');
        shortcutDisplay.value = formatShortcutString(currentShortcut);

        chrome.storage.local.set({ shortcut: currentShortcut }, () => {
            showToast('Ctrl + F로 초기화되었습니다.');
        });
    });

// ## 단계 230: 옵션 변경 실시간 저장 이벤트
    // ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
    showDashboardToggle.addEventListener('change', () => {
        chrome.storage.local.set({ showDashboard: showDashboardToggle.checked }, () => {
            showToast('대시보드 패널 표시 설정이 저장되었습니다.');
        });
    });

    // 기본 검색바 개수 변경 (1~6개 범위 제한)
    defaultBarCountInput.addEventListener('change', () => {
        let count = parseInt(defaultBarCountInput.value, 10);
        if (isNaN(count) || count < 1) count = 1;
        if (count > 6) count = 6;
        defaultBarCountInput.value = count;

        chrome.storage.local.set({
            defaultBarCount: count,
            lastBarsState: null // 새 기본 개수로 열리도록 이전 상태 리셋
        }, () => {
            showToast(`기본 검색바 개수가 ${count}개로 설정되었습니다.`);
        });
    });

    // 자동 스크롤 이동(Auto-Move) 토글 변경
    autoMoveToggle.addEventListener('change', () => {
        chrome.storage.local.set({ autoMove: autoMoveToggle.checked }, () => {
            showToast('자동 이동 설정이 저장되었습니다.');
        });
    });

    // text 선택 (shift+ctrl+leftclick) 토글 변경
    textSelectGestureToggle.addEventListener('change', () => {
        chrome.storage.local.set({ textSelectGesture: textSelectGestureToggle.checked }, () => {
            showToast('text 선택 설정이 저장되었습니다.');
        });
    });

    // 선택기능 무시구분자 변경
    ignoreDelimitersInput.addEventListener('change', () => {
        const val = ignoreDelimitersInput.value;
        chrome.storage.local.set({ ignoreDelimiters: val }, () => {
            showToast('무시 구분자 설정이 저장되었습니다.');
        });
    });

    // 일반 일치 하이라이트 색상 변경
    highlightColorInput.addEventListener('change', () => {
        chrome.storage.local.set({ highlightColor: highlightColorInput.value }, () => {
            showToast('하이라이트 색상이 저장되었습니다.');
        });
    });

    // 활성 일치 하이라이트 색상 변경
    activeHighlightColorInput.addEventListener('change', () => {
        chrome.storage.local.set({ activeHighlightColor: activeHighlightColorInput.value }, () => {
            showToast('활성 색상이 저장되었습니다.');
        });
    });

    // Find in Extended 검색 대상(gerrit: contenteditable 편집기) 토글 변경
    extGerritToggle.addEventListener('change', () => {
        extendedSearch = { ...extendedSearch, gerrit: extGerritToggle.checked };
        chrome.storage.local.set({ extendedSearch }, () => {
            showToast('extended search 설정이 저장되었습니다.');
        });
    });

    // Find in Extended 검색 대상(jenkins: select 옵션 텍스트) 토글 변경
    extJenkinsToggle.addEventListener('change', () => {
        extendedSearch = { ...extendedSearch, jenkins: extJenkinsToggle.checked };
        chrome.storage.local.set({ extendedSearch }, () => {
            showToast('extended search 설정이 저장되었습니다.');
        });
    });
});
