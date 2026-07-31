/* ==========================================================================
   1. Constants & Configuration
   ========================================================================== */
const WARNING_TYPE = {
    W: "강풍", R: "호우", C: "한파", D: "건조", O: "해일",
    N: "지진해일", V: "풍랑", T: "태풍", S: "대설", Y: "황사",
    H: "폭염", F: "안개", K: "열대야",
};

const WARNING_EMOJI = {
    W: "🌬️", R: "🌧️", C: "🥶", D: "🍂", O: "🌊",
    N: "🌊", V: "🌊", T: "🌪️", S: "❄️", Y: "😷",
    H: "🔥", F: "🌫️", K: "🌙", DEFAULT: "⚠️"
};

const WARNING_LEVEL = {
    1: "예비특보", 2: "주의보", 3: "경보", 4: "중대경보",
};

const WARNING_COMMAND = {
    1: "발표", 2: "대치", 3: "해제", 4: "대치해제",
    5: "연장", 6: "변경", 7: "변경해제",
    99: "발효 중", // 과거에 발표되어 현재까지 이어지는 특보를 위한 가상 코드
};

const REGION_NAME = { L1021300: "철원군" };
const STATION_NAME = {
    105: "강원지방기상청", 108: "서울기상관측소", 133: "대전지방기상청",
    156: "광주지방기상청", 159: "부산지방기상청", 184: "제주지방기상청",
};

const DEFAULT_STATION_NAME = "강원지방기상청";
const FIXED_REGION_NAME = "철원군";
const CURRENT_WARNING_REFRESH_INTERVAL = 10 * 60 * 1000; // 10분

const STORAGE_KEYS = {
    ACTIVE_TAB: "weather-warning-active-tab",
    PUSH_FILTER: "weather-warning-push-filter",
    WARNING_FILTER: "weather-warning-warning-filter",
    MAP_VISIBILITY: "weather-warning-map-visible",
    THEME: "weather-warning-theme",
};

const VALID_TABS = new Set(["home", "history", "settings"]);
const systemDarkMode = window.matchMedia("(prefers-color-scheme: dark)");

/* ==========================================================================
   2. State & DOM Elements
   ========================================================================== */
const state = {
    currentWarning: null,
    historyItems: [],
    sortDirection: "desc",
    warningFilter: "rain",
    pushSubscription: null,
    showWarningMap: false,
};

const elements = {
    // Header & Main Layout
    description: document.getElementById("description"),
    summaryGrid: document.getElementById("summary-grid"),
    tabPanels: document.querySelectorAll("[data-tab-panel]"),
    tabButtons: document.querySelectorAll("[data-tab-button]"),
    appReloadButton: document.getElementById("app-reload-button"),
    
    // Settings & Appearance
    themeColorMeta: document.getElementById("theme-color-meta"),
    themeInputs: document.querySelectorAll('input[name="theme"]'),
    rainFilterToggle: document.getElementById("rain-filter-toggle"),
    mapVisibilityToggle: document.getElementById("map-visibility-toggle"),
    
    // Push Notifications
    notificationStatus: document.getElementById("notification-status"),
    notificationFilter: document.getElementById("notification-filter"),
    notificationSubscribeButton: document.getElementById("notification-subscribe-button"),
    notificationTestButton: document.getElementById("notification-test-button"),
    notificationUnsubscribeButton: document.getElementById("notification-unsubscribe-button"),

    // History Search Panel
    periodType: document.getElementById("period-type"),
    periodLabel: document.getElementById("period-label"),
    periodInput: document.getElementById("period-input"),
    loadButton: document.getElementById("load-button"),
    todayButton: document.getElementById("today-button"),

    // History Content
    sortButton: document.getElementById("sort-button"),
    eventCount: document.getElementById("event-count"),
    timeline: document.getElementById("timeline"),
    rawDataCard: document.getElementById("raw-data-card"),
    tableCaption: document.getElementById("table-caption"),
    tableHead: document.getElementById("table-head"),
    tableBody: document.getElementById("table-body"),
};

/* ==========================================================================
   3. Utility Functions
   ========================================================================== */
function escapeHtml(value) {
    return String(value ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#039;");
}

function formatDate(value) {
    const text = String(value ?? "").trim();
    if (!/^\d{12}$/.test(text)) return "-";
    
    const year = text.slice(0, 4);
    const month = text.slice(4, 6);
    const day = text.slice(6, 8);
    const hour = text.slice(8, 10);
    const minute = text.slice(10, 12);

    return `${year}. ${Number(month)}. ${Number(day)}. ${hour}:${minute}`;
}

function formatShortDate(value) {
    const text = String(value ?? "").trim();
    if (!/^\d{12}$/.test(text)) return "-";
    return `${text.slice(0, 4)}/${text.slice(4, 6)}/${text.slice(6, 8)} ${text.slice(8, 10)}:${text.slice(10, 12)}`;
}

function getTypeName(item) { return WARNING_TYPE[item.warningCode] ?? item.warningCode; }
function getRegionName(item) { return REGION_NAME[item.regionId] ?? item.regionId; }
function getStationName(item) { return STATION_NAME[item.station] ?? item.station; }
function getLevelName(item) { return WARNING_LEVEL[item.levelCode] ?? `수준 ${item.levelCode}`; }
function getCommandName(item) { return WARNING_COMMAND[item.commandCode] ?? `명령 ${item.commandCode}`; }
function getWarningDisplayName(item) { return `${getTypeName(item)}${getLevelName(item)}`; }

function getFilterTitle() {
    return state.warningFilter === "rain" ? "호우 특보" : "기상특보";
}

function getWarningMapTitle() {
    return state.warningFilter === "rain" ? "호우 특보 지도" : "전체 특보 지도";
}

/* ==========================================================================
   4. UI State Management (Tabs, Theme, Map Visibility)
   ========================================================================== */
function getStoredActiveTab() {
    const tabName = window.localStorage.getItem(STORAGE_KEYS.ACTIVE_TAB);
    return VALID_TABS.has(tabName) ? tabName : "home";
}

function setActiveTab(tabName) {
    const nextTabName = VALID_TABS.has(tabName) ? tabName : "home";

    elements.tabPanels.forEach((panel) => {
        panel.hidden = panel.dataset.tabPanel !== nextTabName;
    });

    elements.tabButtons.forEach((button) => {
        const isActive = button.dataset.tabButton === nextTabName;
        button.setAttribute("aria-selected", String(isActive));
        button.tabIndex = isActive ? 0 : -1;
    });

    window.localStorage.setItem(STORAGE_KEYS.ACTIVE_TAB, nextTabName);
}

function handleTabButtonClick(event) {
    setActiveTab(event.currentTarget.dataset.tabButton);
}

function getStoredTheme() {
    const theme = window.localStorage.getItem(STORAGE_KEYS.THEME);
    return ["system", "light", "dark"].includes(theme) ? theme : "system";
}

function applyTheme(preference) {
    const theme = ["system", "light", "dark"].includes(preference) ? preference : "system";

    if (theme === "system") {
        document.documentElement.removeAttribute("data-theme");
    } else {
        document.documentElement.dataset.theme = theme;
    }

    window.localStorage.setItem(STORAGE_KEYS.THEME, theme);

    elements.themeInputs.forEach((input) => {
        input.checked = input.value === theme;
    });

    const effectiveTheme = theme === "system" 
        ? (systemDarkMode.matches ? "dark" : "light") 
        : theme;
        
    elements.themeColorMeta.content = effectiveTheme === "dark" ? "#090d15" : "#f3f6fb";
}

function applyWarningMapVisibility(isVisible) {
    state.showWarningMap = Boolean(isVisible);
    window.localStorage.setItem(STORAGE_KEYS.MAP_VISIBILITY, String(state.showWarningMap));
    elements.mapVisibilityToggle.checked = state.showWarningMap;
    elements.summaryGrid.classList.toggle("summary-grid--without-map", !state.showWarningMap);

    if (state.currentWarning) {
        renderCurrentWarning(state.currentWarning);
    }
}

function getStoredWarningFilter() {
    const filter = window.localStorage.getItem(STORAGE_KEYS.WARNING_FILTER);
    return filter === "all" ? "all" : "rain";
}

function getStoredMapVisibility() {
    return window.localStorage.getItem(STORAGE_KEYS.MAP_VISIBILITY) === "true";
}

function getStoredPushFilter() {
    const filter = window.localStorage.getItem(STORAGE_KEYS.PUSH_FILTER);
    return filter === "all" ? "all" : "rain";
}

/* ==========================================================================
   5. Push Notification Service
   ========================================================================== */
function urlBase64ToUint8Array(base64String) {
    const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replaceAll("-", "+").replaceAll("_", "/");
    const rawData = window.atob(base64);
    return Uint8Array.from(rawData, (char) => char.charCodeAt(0));
}

function savePushFilter(filter) {
    window.localStorage.setItem(STORAGE_KEYS.PUSH_FILTER, filter === "all" ? "all" : "rain");
}

function setNotificationStatus(message) {
    elements.notificationStatus.textContent = message;
}

function setNotificationButtons({ subscribed, busy = false }) {
    elements.notificationSubscribeButton.hidden = subscribed;
    elements.notificationTestButton.hidden = !subscribed;
    elements.notificationUnsubscribeButton.hidden = !subscribed;

    elements.notificationSubscribeButton.disabled = busy;
    elements.notificationTestButton.disabled = busy;
    elements.notificationUnsubscribeButton.disabled = busy;
    elements.notificationFilter.disabled = busy;
}

async function getJsonErrorMessage(response, fallbackMessage) {
    try {
        const data = await response.json();
        return data.detail ?? data.error ?? fallbackMessage;
    } catch {
        return fallbackMessage;
    }
}

async function updatePushSubscriptionUi() {
    if (!("Notification" in window)) {
        setNotificationStatus("이 브라우저는 Push 알림을 지원하지 않습니다.");
        setNotificationButtons({ subscribed: false });
        return;
    }

    if (Notification.permission === "denied") {
        setNotificationStatus("알림 권한이 차단되어 있습니다. 브라우저 설정에서 허용해 주세요.");
        setNotificationButtons({ subscribed: false });
        return;
    }

    try {
        const registration = await navigator.serviceWorker.ready;
        const subscription = await registration.pushManager.getSubscription();
        state.pushSubscription = subscription;

        if (subscription) {
            const filterName = elements.notificationFilter.value === "all" ? "전체 특보" : "호우만";
            setNotificationStatus(`${filterName} 알림을 받고 있습니다.`);
            setNotificationButtons({ subscribed: true });
        } else {
            setNotificationStatus("특보 발표·변경·해제 알림을 받을 수 있습니다.");
            setNotificationButtons({ subscribed: false });
        }
    } catch (error) {
        console.error("Push 상태 확인 실패:", error);
        setNotificationStatus("알림 설정 상태를 확인하지 못했습니다.");
        setNotificationButtons({ subscribed: false });
    }
}

async function subscribeToPush() {
    try {
        const permission = await Notification.requestPermission();
        if (permission !== "granted") throw new Error("알림 권한이 허용되지 않았습니다.");

        setNotificationButtons({ subscribed: false, busy: true });
        setNotificationStatus("알림 구독을 설정하는 중입니다.");

        const registration = await navigator.serviceWorker.ready;
        let subscription = await registration.pushManager.getSubscription();

        if (!subscription) {
            const res = await fetch("/api/push/public-key");
            if (!res.ok) throw new Error(await getJsonErrorMessage(res, "Push 키 로드 실패"));
            const { publicKey } = await res.json();

            subscription = await registration.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: urlBase64ToUint8Array(publicKey),
            });
        }

        const filter = elements.notificationFilter.value;
        const response = await fetch("/api/push/subscribe", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ subscription, filter }),
        });

        if (!response.ok) throw new Error(await getJsonErrorMessage(response, "구독 정보 저장 실패"));

        savePushFilter(filter);
        state.pushSubscription = subscription;
        
        const filterName = filter === "all" ? "전체 특보" : "호우만";
        setNotificationStatus(`${filterName} 알림 설정이 완료되었습니다.`);
        setNotificationButtons({ subscribed: true });
    } catch (error) {
        setNotificationStatus(error.message);
        setNotificationButtons({ subscribed: Boolean(state.pushSubscription) });
    }
}

async function unsubscribeFromPush() {
    const subscription = state.pushSubscription;
    if (!subscription) return updatePushSubscriptionUi();

    try {
        setNotificationButtons({ subscribed: true, busy: true });
        setNotificationStatus("알림 구독을 해제하는 중입니다.");

        const response = await fetch("/api/push/unsubscribe", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ endpoint: subscription.endpoint }),
        });

        if (!response.ok) throw new Error(await getJsonErrorMessage(response, "구독 정보 삭제 실패"));

        await subscription.unsubscribe();
        state.pushSubscription = null;
        setNotificationStatus("특보 알림을 해제했습니다.");
        setNotificationButtons({ subscribed: false });
    } catch (error) {
        setNotificationStatus(error.message);
        setNotificationButtons({ subscribed: true });
    }
}

async function sendTestPushNotification() {
    if (!state.pushSubscription) return setNotificationStatus("먼저 알림 받기를 눌러주세요.");

    try {
        setNotificationButtons({ subscribed: true, busy: true });
        setNotificationStatus("테스트 알림을 보내는 중입니다.");

        const response = await fetch("/api/push/test", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                subscription: state.pushSubscription,
                filter: elements.notificationFilter.value,
            }),
        });

        if (!response.ok) throw new Error(await getJsonErrorMessage(response, "발송 실패"));

        setNotificationStatus("테스트 알림을 발송했습니다. 기기 알림을 확인해 주세요.");
    } catch (error) {
        setNotificationStatus(error.message);
    } finally {
        setNotificationButtons({ subscribed: true });
    }
}

/* ==========================================================================
   6. API URL Builders & Parsers
   ========================================================================== */
function buildHistoryApiUrl(periodType, periodValue) {
    const params = new URLSearchParams({
        type: periodType,
        value: periodValue,
        filter: state.warningFilter,
    });
    return `/api/warnings?${params.toString()}`;
}

function buildCurrentWarningApiUrl() {
    const params = new URLSearchParams({ filter: state.warningFilter });
    return `/api/current-warning?${params.toString()}`;
}

function buildCurrentWarningMapUrl() {
    const params = new URLSearchParams({ filter: state.warningFilter });
    return `/api/current-warning-map?${params.toString()}`;
}

function parseWarningData(rawData) {
    return rawData
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => /^\d{12}\s*,/.test(line))
        .map((line) => {
            const columns = line.replace(/=\s*$/, "").split(",").map((c) => c.trim());
            return {
                tmFc: columns[0], tmEf: columns[1], tmIn: columns[2],
                station: columns[3], regionId: columns[4], warningCode: columns[5],
                levelCode: columns[6], commandCode: columns[7], grade: columns[8],
                count: columns[9], report: columns[10],
            };
        })
        .sort((first, second) => first.tmFc.localeCompare(second.tmFc));
}

function isKmaApiError(rawData) {
    return rawData.includes("ERROR") || rawData.includes("Error") || rawData.includes("인증키");
}

/* ==========================================================================
   7. Period Formatting Helpers
   ========================================================================== */
function getKoreanDateParts(date = new Date()) {
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(date);
    return Object.fromEntries(parts.filter((p) => p.type !== "literal").map((p) => [p.type, p.value]));
}

function getCurrentKoreanDate() {
    const { year, month, day } = getKoreanDateParts();
    return `${year}-${month}-${day}`;
}

function formatKoreanDate(date) {
    return new Intl.DateTimeFormat("ko-KR", {
        timeZone: "Asia/Seoul", year: "numeric", month: "long", day: "numeric",
    }).format(date);
}

function getCurrentKoreanWeek() {
    const { year, month, day } = getKoreanDateParts();
    const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
    const weekDay = date.getUTCDay() || 7;
    date.setUTCDate(date.getUTCDate() + 4 - weekDay);
    const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
    const week = Math.ceil(((date - yearStart) / 86_400_000 + 1) / 7);
    return `${date.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

function getWeekRangeLabel(weekValue) {
    const match = /^(\d{4})-W(\d{2})$/.exec(weekValue);
    if (!match) throw new Error("조회 주 형식이 올바르지 않습니다.");
    
    const year = Number(match[1]);
    const week = Number(match[2]);
    if (week < 1 || week > 53) throw new Error("조회 주 값이 올바르지 않습니다.");

    const firstMonday = new Date(Date.UTC(year, 0, 4 - (new Date(Date.UTC(year, 0, 4)).getUTCDay() || 7) + 1));
    const startDate = new Date(firstMonday);
    startDate.setUTCDate(firstMonday.getUTCDate() + (week - 1) * 7);
    const endDate = new Date(startDate);
    endDate.setUTCDate(startDate.getUTCDate() + 6);

    return `${formatKoreanDate(startDate)} ~ ${formatKoreanDate(endDate)}`;
}

function getPeriodLabel(periodType, periodValue) {
    if (periodType === "day") {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(periodValue)) throw new Error("조회 일자 형식이 올바르지 않습니다.");
        return formatKoreanDate(new Date(`${periodValue}T00:00:00+09:00`));
    }
    if (periodType === "week") return getWeekRangeLabel(periodValue);
    if (periodType === "month") {
        const match = /^(\d{4})-(\d{2})$/.exec(periodValue);
        if (!match || Number(match[2]) < 1 || Number(match[2]) > 12) throw new Error("조회 월 형식이 올바르지 않습니다.");
        return `${Number(match[1])}년 ${Number(match[2])}월`;
    }
    throw new Error("지원하지 않는 조회 단위입니다.");
}

function setPeriodInputType(periodType) {
    if (periodType === "day") {
        elements.periodInput.type = "date";
        elements.periodInput.value = getCurrentKoreanDate();
        elements.periodLabel.textContent = "조회 일자";
    } else if (periodType === "week") {
        elements.periodInput.type = "week";
        elements.periodInput.value = getCurrentKoreanWeek();
        elements.periodLabel.textContent = "조회 주";
    } else {
        elements.periodInput.type = "month";
        elements.periodInput.value = getCurrentKoreanDate().slice(0, 7);
        elements.periodLabel.textContent = "조회 월";
    }
}

/* ==========================================================================
   8. Rendering: Current Warning (Home Tab)
   ========================================================================== */
function getUpdateTimeText() {
    const now = new Date();
    const hours = String(now.getHours()).padStart(2, "0");
    const minutes = String(now.getMinutes()).padStart(2, "0");
    return `오늘 ${hours}:${minutes} 업데이트`;
}

function renderHeroMap() {
    const mapTitle = getWarningMapTitle();
    const filterTitle = getFilterTitle();
    const mapUrl = buildCurrentWarningMapUrl();

    return `
        <div class="hero-map">
            <div class="hero-map__header">
                <span class="ui-label">${escapeHtml(mapTitle)}</span>
            </div>
            <div class="hero-map__image-wrap skeleton-shimmer">
                <img 
                    class="hero-map__image fade-in-image" 
                    src="${escapeHtml(mapUrl)}" 
                    alt="철원군 주변 현재 ${escapeHtml(filterTitle)} 지도" 
                    onload="this.classList.add('loaded'); this.parentElement.classList.remove('skeleton-shimmer');"
                />
            </div>
        </div>
    `;
}

function renderHeroAlertCard(isActive, data) {
    const filterTitle = getFilterTitle();
    let title = `${FIXED_REGION_NAME} 현재 특보 내용`;
    let listHtml = `
        <div class="hero-warning-row">
            <div class="hero-warning-row__name">✅ 발효 중인 ${filterTitle} 없음</div>
            <div class="hero-warning-row__time"><span>현재 기상 상태 양호</span></div>
        </div>
    `;
    let summaryText = "특이사항이 없습니다. 좋은 하루 보내세요.";

    if (isActive && data?.warnings.length > 0) {
        const uniqueTypes = [...new Set(data.warnings.map(w => getTypeName(w)))];
        listHtml = data.warnings.map(item => {
            const itemEmoji = WARNING_EMOJI[item.warningCode] || WARNING_EMOJI.DEFAULT;
            const itemName = getWarningDisplayName(item);
            const itemTime = formatDate(item.tmEf);
            const rowClass = ["3", "4"].includes(item.levelCode) ? "hero-warning-row--danger" : "hero-warning-row--warning";
            
            return `
                <div class="hero-warning-row ${rowClass}">
                    <div class="hero-warning-row__name">${itemEmoji} ${escapeHtml(itemName)}</div>
                    <div class="hero-warning-row__time"><span>발효 시각 ${escapeHtml(itemTime)}</span></div>
                </div>
            `;
        }).join("");
        
        summaryText = `${uniqueTypes.join(" 및 ")}에 대비하여 최신 기상 정보를 지속적으로 확인하세요.`;
    }

    const mapHtml = state.showWarningMap ? renderHeroMap() : "";

    return `
        <article class="hero-alert-card">
            <div class="hero-alert-card__content">
                <div class="hero-alert-card__header">
                    <h2 class="hero-alert-card__title">${escapeHtml(title)}</h2>
                </div>
                <div class="hero-alert-card__body">
                    <div class="hero-warning-list">${listHtml}</div>
                    <hr class="hero-alert-card__divider" />
                    <p class="hero-alert-card__summary">${escapeHtml(summaryText)}</p>
                </div>
            </div>
            ${mapHtml ? `<div class="hero-alert-card__map-section">${mapHtml}</div>` : ""}
        </article>
    `;
}

function renderNoCurrentWarning() {
    const filterTitle = getFilterTitle();
    elements.description.innerHTML = `
        <span class="description__main">
            <span class="description__region">${escapeHtml(FIXED_REGION_NAME)}</span>
            <span class="description__separator">·</span>
            <span class="description__warnings">${escapeHtml(filterTitle)}</span>
        </span>
        <span class="description__time">현재 발효 중인 ${escapeHtml(filterTitle)} 없음</span>
        <span class="description__updated">${getUpdateTimeText()}</span>
    `;
    elements.summaryGrid.innerHTML = renderHeroAlertCard(false, null);
}

function renderActiveCurrentWarning(data) {
    const topSummaryNames = data.warnings.map(item => 
        `${escapeHtml(getWarningDisplayName(item))}<span class="description__time-inline">(${formatShortDate(item.tmEf)})</span>`
    ).join(`<span class="description__separator">·</span><span class="mobile-break"></span>`);
    
    elements.description.innerHTML = `
        <span class="description__main">
            <span class="description__region">${escapeHtml(FIXED_REGION_NAME)}</span>
            <span class="description__separator">·</span>
            <span class="description__warnings">${topSummaryNames} 발효 중</span>
        </span>
        <span class="description__time">현재 ${escapeHtml(data.warningCount)}건 발효 중</span>
        <span class="description__updated">${getUpdateTimeText()}</span>
    `;
    elements.summaryGrid.innerHTML = renderHeroAlertCard(true, data);
}

function renderCurrentWarning(data) {
    state.currentWarning = data;
    if (data.status !== "active" || !data.warnings.length) {
        renderNoCurrentWarning();
    } else {
        renderActiveCurrentWarning(data);
    }
}

function renderCurrentWarningError() {
    elements.description.textContent = "현재 기상특보 상태를 불러오지 못했습니다.";
    elements.summaryGrid.innerHTML = `
        <div class="empty alert-error-state">
            현재 특보 상태를 불러오지 못했습니다.<br />잠시 후 다시 시도해 주세요.
        </div>
    `;
}

/* ==========================================================================
   9. Rendering: History Tab
   ========================================================================== */
function getEventClass(item) {
    if (["3", "4"].includes(item.commandCode)) return "event--released";
    if (["3", "4"].includes(item.levelCode)) return "event--danger";
    if (item.levelCode === "2") return "event--warning";
    return "";
}

function getTagClass(item) {
    if (["3", "4"].includes(item.commandCode)) return "tag--gray";
    if (["3", "4"].includes(item.levelCode)) return "tag--red";
    if (item.levelCode === "2") return "tag--orange";
    return "tag--blue";
}

function updateSortButton() {
    const isAscending = state.sortDirection === "asc";
    elements.sortButton.textContent = isAscending ? "오래된 순 ↑" : "최신 순 ↓";
    elements.sortButton.setAttribute("aria-label", isAscending ? "오래된 순으로 정렬" : "최신 순으로 정렬");
}

function renderTimeline(items) {
    elements.timeline.innerHTML = items.map((item) => {
        const stationName = getStationName(item);
        const stationHtml = stationName !== DEFAULT_STATION_NAME ? `<span>발표관서 ${escapeHtml(stationName)}</span>` : "";
        return `
            <article class="event ${getEventClass(item)}">
                <div class="event__line"></div>
                <div>
                    <h3 class="event__title">
                        ${escapeHtml(getWarningDisplayName(item))}
                        <span class="tag ${getTagClass(item)}">${escapeHtml(getCommandName(item))}</span>
                    </h3>
                    <div class="event__info">
                        <span>발표 시각 ${escapeHtml(formatDate(item.tmFc))}</span>
                        <span>발효 시각 ${escapeHtml(formatDate(item.tmEf))}</span>
                        ${stationHtml}
                    </div>
                </div>
            </article>
        `;
    }).join("");
}

function renderTable(items) {
    elements.tableBody.innerHTML = items.map((item) => `
        <tr>
            <td>${escapeHtml(formatDate(item.tmFc))}</td>
            <td>${escapeHtml(formatDate(item.tmEf))}</td>
            <td>${escapeHtml(getTypeName(item))}</td>
            <td>${escapeHtml(getLevelName(item))}</td>
            <td>${escapeHtml(getCommandName(item))}</td>
            <td>${escapeHtml(getStationName(item))}</td>
        </tr>
    `).join("");
}

function renderHistory() {
    if (!state.historyItems.length) return renderNoWarningData();

    const sortedItems = [...state.historyItems].sort((a, b) => {
        const result = a.tmFc.localeCompare(b.tmFc);
        return state.sortDirection === "asc" ? result : -result;
    });

    elements.rawDataCard.hidden = false;
    elements.eventCount.textContent = `${state.historyItems.length}건`;
    elements.tableCaption.textContent = `발표 시각 ${state.sortDirection === "asc" ? "오름차순" : "내림차순"}`;
    elements.timeline.setAttribute("aria-busy", "false");

    updateSortButton();
    renderTimeline(sortedItems);
    renderTable(sortedItems);
}

function renderNoWarningData() {
    elements.timeline.innerHTML = `<div class="empty">선택한 기간에 발표된 특보 자료가 없습니다.</div>`;
    elements.timeline.setAttribute("aria-busy", "false");
    elements.eventCount.textContent = "0건";
    elements.rawDataCard.hidden = true;
    updateSortButton();
}

function setHistoryLoadingState(message) {
    elements.timeline.innerHTML = `<div class="empty">${escapeHtml(message)}</div>`;
    elements.timeline.setAttribute("aria-busy", "true");
    elements.eventCount.textContent = "조회 중";
    elements.rawDataCard.hidden = true;
}

function setHistoryErrorState(message) {
    elements.timeline.innerHTML = `<div class="empty">${escapeHtml(message)}</div>`;
    elements.timeline.setAttribute("aria-busy", "false");
    elements.eventCount.textContent = "오류";
    elements.rawDataCard.hidden = true;
}

/* ==========================================================================
   10. API Loading Logic (Data Fetching)
   ========================================================================== */
async function loadCurrentWarning() {
    try {
        const response = await fetch(buildCurrentWarningApiUrl());
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        renderCurrentWarning(await response.json());
    } catch (error) {
        console.error("현재 특보 로드 실패:", error);
        renderCurrentWarningError();
    }
}

async function loadWarningData(isSilent = false) {
    const silent = isSilent === true;
    const periodType = elements.periodType.value;
    const periodValue = elements.periodInput.value;

    if (!periodValue) {
        if (!silent) window.alert("조회 기간을 선택해 주세요.");
        return;
    }

    try {
        if (!silent) {
            elements.loadButton.disabled = true;
            elements.loadButton.textContent = "조회 중…";
            setHistoryLoadingState(`${getPeriodLabel(periodType, periodValue)} ${FIXED_REGION_NAME} 특보 자료를 불러오는 중입니다.`);
        }

        const response = await fetch(buildHistoryApiUrl(periodType, periodValue));
        if (!response.ok) throw new Error(`API 응답 오류: HTTP ${response.status}`);
        
        const rawData = await response.text();
        if (isKmaApiError(rawData)) throw new Error("기상청 API 인증키 및 서버 설정을 확인해 주세요.");

        let historyItems = parseWarningData(rawData);

        // 오늘 조회 시 발효 중인 특보(가상 99코드) 이력에 자동 병합
        if (periodType === "day" && periodValue === getCurrentKoreanDate() && state.currentWarning?.status === "active") {
            const todayPrefix = periodValue.replace(/-/g, "");
            const activeWarnings = state.currentWarning.warnings.map(item => {
                const tmFc = item.tmFc || item.tmEf;
                return {
                    ...item,
                    tmFc,
                    tmIn: "", station: "105", regionId: "L1021300",
                    commandCode: tmFc.startsWith(todayPrefix) ? item.commandCode : "99",
                    grade: "", count: "", report: ""
                };
            });

            const mergedMap = new Map();
            historyItems.forEach(item => mergedMap.set(`${item.warningCode}-${item.tmFc}`, item));
            activeWarnings.forEach(item => mergedMap.set(`${item.warningCode}-${item.tmFc}`, item));
            historyItems = Array.from(mergedMap.values());
        }

        state.historyItems = historyItems;
        renderHistory();
        updateTodayButtonVisibility();

    } catch (error) {
        console.error("이력 조회 실패:", error);
        if (!silent) setHistoryErrorState(error.message);
    } finally {
        if (!silent) {
            elements.loadButton.disabled = false;
            elements.loadButton.textContent = "조회";
        }
        elements.todayButton.disabled = false;
    }
}

/* ==========================================================================
   11. Event Handlers & Interactions
   ========================================================================== */
function updateTodayButtonVisibility() {
    elements.todayButton.style.display = 
        (elements.periodType.value === "day" && elements.periodInput.value === getCurrentKoreanDate()) 
        ? "none" : "";
}

function handleTodayButtonClick() {
    elements.periodType.value = "day"; 
    setPeriodInputType("day");         
    updateTodayButtonVisibility();
    loadWarningData();                 
}

function handleRainFilterChange(event) {
    state.warningFilter = event.target.checked ? "rain" : "all";
    window.localStorage.setItem(STORAGE_KEYS.WARNING_FILTER, state.warningFilter);
    
    // 필터 변경 시 즉각 데이터 재조회 (릴레이 동기화 처리 적용)
    loadCurrentWarning().then(() => loadWarningData(true));
}

function updateSettingsDescriptions() {
    const isRainOnly = elements.rainFilterToggle.checked;
    const isMapVisible = elements.mapVisibilityToggle.checked;
    
    const rainDesc = document.getElementById('rain-filter-desc');
    const mapDesc = document.getElementById('map-visibility-desc');

    if (rainDesc) rainDesc.textContent = isRainOnly ? "호우 관련 기상특보만 조회합니다." : "전체 기상특보를 조회합니다.";
    if (mapDesc) mapDesc.textContent = isMapVisible 
        ? `홈 탭에 ${isRainOnly ? "호우 관련" : "전체"} 특보 지도를 표시합니다.` 
        : "홈 탭에 특보 지도를 표시하지 않습니다.";
}

function handleThemeChange(event) {
    applyTheme(event.target.value);
}

function handleSystemThemeChange() {
    if (getStoredTheme() === "system") {
        applyTheme("system");
    }
}

function handleMapVisibilityChange(event) {
    applyWarningMapVisibility(event.target.checked);
}

function bindEvents() {
    // History Actions
    elements.periodType.addEventListener("change", (e) => setPeriodInputType(e.target.value));
    elements.periodInput.addEventListener("keydown", (e) => { if (e.key === "Enter") loadWarningData(); });
    elements.loadButton.addEventListener("click", () => loadWarningData());
    elements.todayButton.addEventListener("click", handleTodayButtonClick);
    elements.sortButton.addEventListener("click", () => {
        state.sortDirection = state.sortDirection === "asc" ? "desc" : "asc";
        renderHistory();
    });

    // App Navigation & Controls
    elements.appReloadButton.addEventListener("click", () => window.location.reload());
    elements.tabButtons.forEach(btn => btn.addEventListener("click", handleTabButtonClick));
    elements.themeInputs.forEach(input => input.addEventListener("change", handleThemeChange));
    systemDarkMode.addEventListener("change", handleSystemThemeChange);

    // Settings Toggle Sync
    elements.rainFilterToggle.addEventListener("change", handleRainFilterChange);
    elements.rainFilterToggle.addEventListener("change", updateSettingsDescriptions);
    elements.mapVisibilityToggle.addEventListener("change", handleMapVisibilityChange);
    elements.mapVisibilityToggle.addEventListener("change", updateSettingsDescriptions);

    // Push Notifications
    elements.notificationFilter.addEventListener("change", async () => {
        savePushFilter(elements.notificationFilter.value);
        if (state.pushSubscription) {
            setNotificationButtons({ subscribed: true, busy: true });
            setNotificationStatus("수신 범위를 변경하는 중입니다...");
            await fetch("/api/push/subscribe", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ subscription: state.pushSubscription, filter: elements.notificationFilter.value })
            });
            setNotificationStatus(`${elements.notificationFilter.value === "all" ? "전체 특보" : "호우만"} 알림을 받고 있습니다.`);
            setNotificationButtons({ subscribed: true });
        }
    });
    elements.notificationSubscribeButton.addEventListener("click", subscribeToPush);
    elements.notificationTestButton.addEventListener("click", sendTestPushNotification);
    elements.notificationUnsubscribeButton.addEventListener("click", unsubscribeFromPush);
}

/* ==========================================================================
   12. App Initialization
   ========================================================================== */
function initializeApp() {
    // 1. 초기 UI 및 테마 설정 적용
    applyTheme(getStoredTheme());
    state.warningFilter = getStoredWarningFilter();
    elements.rainFilterToggle.checked = state.warningFilter === "rain";
    elements.notificationFilter.value = getStoredPushFilter();
    
    applyWarningMapVisibility(getStoredMapVisibility());
    updateSettingsDescriptions();
    
    setPeriodInputType("day");
    updateSortButton();
    updateTodayButtonVisibility();
    
    bindEvents();
    setActiveTab(getStoredActiveTab());

    // 2. 서비스워커 및 푸시 알림 초기화
    if ("serviceWorker" in navigator) {
        navigator.serviceWorker.register("/service-worker.js")
            .then(updatePushSubscriptionUi)
            .catch(err => {
                console.error("Service Worker 등록 실패:", err);
                setNotificationStatus("알림 기능을 초기화하지 못했습니다.");
            });
    }

    // 3. 데이터 최초 로딩 (릴레이 비동기 처리: 현재 특보 완료 후 이력 조회)
    loadCurrentWarning().then(() => loadWarningData());

    // 4. 자동 새로고침 타이머 등록 (사일런트 갱신 지원)
    window.setInterval(() => {
        loadCurrentWarning().then(() => loadWarningData(true));
    }, CURRENT_WARNING_REFRESH_INTERVAL);
}

initializeApp();
