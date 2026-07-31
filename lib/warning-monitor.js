const fs = require("node:fs/promises");
const path = require("node:path");

const WARNING_TYPE = {
    W: "강풍",
    R: "호우",
    C: "한파",
    D: "건조",
    O: "해일",
    N: "지진해일",
    V: "풍랑",
    T: "태풍",
    S: "대설",
    Y: "황사",
    H: "폭염",
    F: "안개",
    K: "열대야",
};

const WARNING_LEVEL = {
    1: "예비특보",
    2: "주의보",
    3: "경보",
    4: "중대경보",
};

const WARNING_COMMAND = {
    1: "발표",
    3: "해제",
    6: "변경",
};

const WARNING_ICON = {
    W: "💨",
    R: "🌧️",
    C: "🥶",
    D: "🏜️",
    O: "🌊",
    N: "🌊",
    V: "🌊",
    T: "🌪️",
    S: "❄️",
    Y: "🌫️",
    H: "🔥",
    F: "🌫️",
    K: "🫠",
};

const VALID_COMMAND_CODES = new Set([
    "1",
    "3",
    "6",
]);

const MAX_STORED_EVENTS = 100;

function createWarningMonitor({
    webPush,
    apiKey,
    regionId,
    regionName,
    dataDirectory,
    subscriptionsFile,
    intervalMs,
    logger = console,
}) {
    const warningEventsFile = path.join(
        dataDirectory,
        "warning-events.json",
    );

    const historyApiEndpoint =
        "https://apihub.kma.go.kr/api/typ01/url/wrn_met_data.php";

    let intervalId = null;
    let isChecking = false;

    function getTypeName(event) {
        return WARNING_TYPE[event.warningCode] ?? event.warningCode;
    }

    function getLevelName(event) {
        return WARNING_LEVEL[event.levelCode] ?? event.levelCode;
    }

    function getCommandName(event) {
        return WARNING_COMMAND[event.commandCode] ?? event.commandCode;
    }
    
    function getKoreanDateTime(date = new Date()) {
        const parts = new Intl.DateTimeFormat("en-CA", {
            timeZone: "Asia/Seoul",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: "h23",
        }).formatToParts(date);

        const values = Object.fromEntries(
            parts
                .filter((part) => part.type !== "literal")
                .map((part) => [part.type, part.value]),
        );

        return `${values.year}${values.month}${values.day}${values.hour}${values.minute}`;
    }

    function getRecentWarningRange(hours = 48) {
        const end = new Date();
        const start = new Date(
            end.getTime() - hours * 60 * 60 * 1000,
        );

        return {
            start: getKoreanDateTime(start),
            end: getKoreanDateTime(end),
        };
    }

    function formatDate(value) {
        const text = String(value ?? "").trim();

        if (!/^\d{12}$/.test(text)) {
            return "-";
        }

        const year = text.slice(0, 4);
        const month = Number(text.slice(4, 6));
        const day = Number(text.slice(6, 8));
        const hour = text.slice(8, 10);
        const minute = text.slice(10, 12);

        return `${year}. ${month}. ${day}. ${hour}:${minute}`;
    }

    function getEventId(event) {
        return [
            event.tmIn,
            event.regionId,
            event.warningCode,
            event.levelCode,
            event.commandCode,
        ].join("_");
    }

    function getWarningName(event) {
        const typeName = getTypeName(event);
        const levelName = getLevelName(event);

        if (event.levelCode === "1") {
            return `${typeName} ${levelName}`;
        }

        return `${typeName}${levelName}`;
    }

    function getNotificationIcon(event) {
        if (event.commandCode === "3") {
            return "✅";
        }

        if (event.warningCode === "R") {
            if (event.levelCode === "1") {
                return "🌂";
            }

            if (event.levelCode === "2") {
                return "🌧️";
            }

            return "⛈️";
        }

        if (event.levelCode === "1") {
            return "⚠️";
        }

        return WARNING_ICON[event.warningCode] ?? "⚠️";
    }

    function buildNotificationPayload(event) {
        const icon = getNotificationIcon(event);
        const warningName = getWarningName(event);
        const commandName = getCommandName(event);

        return {
            title: `${icon} ${regionName} ${warningName} ${commandName}`,
            body: [
                `발표 : ${formatDate(event.tmFc)}`,
                `발효 : ${formatDate(event.tmEf)}`,
            ].join("\n"),
            tag: `weather-warning-${event.warningCode}`,
            url: "/",
        };
    }

    function parseWarningRows(rawData) {
        return rawData
            .split("\n")
            .map((line) => line.trim())
            .filter((line) => /^\d{12}\s*,/.test(line))
            .map((line) => {
                const columns = line
                    .replace(/=\s*$/, "")
                    .split(",")
                    .map((column) => column.trim());

                return {
                    tmFc: columns[0],
                    tmEf: columns[1],
                    tmIn: columns[2],
                    station: columns[3],
                    regionId: columns[4],
                    warningCode: columns[5],
                    levelCode: columns[6],
                    commandCode: columns[7],
                };
            });
    }

    function isKmaErrorResponse(rawData) {
        const text = String(rawData ?? "");

        return (
            text.includes("ERROR") ||
            text.includes("Error") ||
            text.includes("인증키") ||
            text.includes("인증 오류")
        );
    }

    async function ensureDataDirectory() {
        await fs.mkdir(dataDirectory, {
            recursive: true,
        });
    }

    async function readJsonFile(filePath, fallbackValue) {
        try {
            const rawData = await fs.readFile(filePath, "utf8");

            return JSON.parse(rawData);
        } catch (error) {
            if (error.code === "ENOENT") {
                return fallbackValue;
            }

            throw error;
        }
    }

    async function writeJsonFile(filePath, data) {
        await ensureDataDirectory();

        const temporaryFile = `${filePath}.tmp`;

        await fs.writeFile(
            temporaryFile,
            JSON.stringify(data, null, 2),
            "utf8",
        );

        await fs.rename(temporaryFile, filePath);
    }

    async function readEventState() {
        const state = await readJsonFile(
            warningEventsFile,
            {
                events: [],
                initialized: false,
            },
        );

        return {
            events: Array.isArray(state.events)
                ? state.events
                : [],
            initialized: state.initialized === true,
        };
    }

    async function writeEventState(events) {
        await writeJsonFile(warningEventsFile, {
            events: [...new Set(events)]
                .sort()
                .slice(-MAX_STORED_EVENTS),
            initialized: true,
        });
    }

    async function readPushSubscriptions() {
        const data = await readJsonFile(
            subscriptionsFile,
            {
                subscriptions: [],
            },
        );

        return Array.isArray(data.subscriptions)
            ? data.subscriptions
            : [];
    }

    async function writePushSubscriptions(subscriptions) {
        await writeJsonFile(subscriptionsFile, {
            subscriptions,
        });
    }

    async function fetchWarningEvents() {
        const { start, end } = getRecentWarningRange();

        const params = new URLSearchParams({
            wrn: "A",
            reg: regionId,
            tmfc1: start,
            tmfc2: end,
            disp: "0",
            help: "0",
            authKey: apiKey,
        });

        const response = await fetch(
            `${historyApiEndpoint}?${params.toString()}`,
            {
                headers: {
                    Accept: "text/plain, */*",
                },
            },
        );

        const rawData = await response.text();

        if (!response.ok) {
            throw new Error(
                `기상청 특보 API 응답 오류: HTTP ${response.status}`,
            );
        }

        if (isKmaErrorResponse(rawData)) {
            throw new Error(
                "기상청 특보 API가 오류 응답을 반환했습니다.",
            );
        }

        return parseWarningRows(rawData).filter(
            (event) =>
                event.regionId === regionId &&
                VALID_COMMAND_CODES.has(event.commandCode),
        );
    }

    function shouldSendToSubscription(event, subscriptionRecord) {
        if (subscriptionRecord.filter === "all") {
            return true;
        }

        return event.warningCode === "R";
    }

    function isInvalidSubscriptionError(error) {
        return (
            error.statusCode === 404 ||
            error.statusCode === 410
        );
    }

    async function sendPushToSubscriptions(event) {
        const subscriptions = await readPushSubscriptions();

        if (!subscriptions.length) {
            return;
        }

        const payload = JSON.stringify(
            buildNotificationPayload(event),
        );

        const validSubscriptions = [];
        let sentCount = 0;

        for (const subscriptionRecord of subscriptions) {
            if (
                !subscriptionRecord.subscription ||
                !shouldSendToSubscription(
                    event,
                    subscriptionRecord,
                )
            ) {
                validSubscriptions.push(subscriptionRecord);
                continue;
            }

            try {
                await webPush.sendNotification(
                    subscriptionRecord.subscription,
                    payload,
                    // [추가] iOS 실시간 수신을 위한 Urgency 헤더 설정
                    {
                        headers: {
                            Urgency: "high",
                        },
                    }
                );

                validSubscriptions.push(subscriptionRecord);
                sentCount += 1;
            } catch (error) {
                if (isInvalidSubscriptionError(error)) {
                    logger.info(
                        `[warning-monitor] 만료된 Push 구독 삭제: ${subscriptionRecord.subscription.endpoint}`,
                    );

                    continue;
                }

                logger.error(
                    "[warning-monitor] Push 발송 실패:",
                    error,
                );

                validSubscriptions.push(subscriptionRecord);
            }
        }

        if (validSubscriptions.length !== subscriptions.length) {
            await writePushSubscriptions(validSubscriptions);
        }

        if (sentCount > 0) {
            logger.info(
                `[warning-monitor] Push 발송 완료: ${sentCount}개 기기`,
            );
        }
    }

    async function checkWarnings() {
        if (isChecking) {
            logger.info(
                "[warning-monitor] 이전 특보 확인 작업이 아직 실행 중입니다.",
            );

            return;
        }

        isChecking = true;

        try {
            const state = await readEventState();
            const events = await fetchWarningEvents();
            const eventIds = events.map(getEventId);

            /*
             * 첫 실행은 기존 이벤트를 상태 파일에 기록만 합니다.
             * Python state.json을 warning-events.json으로 복사해 둔 경우에도
             * 현재 조회 결과와 합쳐 기준 상태를 만듭니다.
             */
            if (!state.initialized) {
                await writeEventState([
                    ...state.events,
                    ...eventIds,
                ]);

                logger.info(
                    `[warning-monitor] 초기 상태 기록 완료: ${eventIds.length}개 이벤트`,
                );

                return;
            }

            const knownEvents = new Set(state.events);

            const newEvents = events.filter(
                (event) => !knownEvents.has(getEventId(event)),
            );

            for (const event of newEvents) {
                await sendPushToSubscriptions(event);
                knownEvents.add(getEventId(event));

                logger.info(
                    `[warning-monitor] 새 특보 이벤트 감지: ${getEventId(event)}`,
                );
            }

            if (newEvents.length > 0) {
                await writeEventState([...knownEvents]);
            }
        } catch (error) {
            logger.error(
                "[warning-monitor] 특보 감시 오류:",
                error,
            );
        } finally {
            isChecking = false;
        }
    }

    function start() {
        if (intervalId) {
            return;
        }

        checkWarnings();

        intervalId = setInterval(
            checkWarnings,
            intervalMs,
        );

        logger.info(
            `[warning-monitor] 특보 감시 시작: ${Math.round(intervalMs / 60_000)}분 간격`,
        );
    }

    function stop() {
        if (!intervalId) {
            return;
        }

        clearInterval(intervalId);
        intervalId = null;

        logger.info("[warning-monitor] 특보 감시 중지");
    }

    return {
        start,
        stop,
        checkWarnings,
    };
}

module.exports = {
    createWarningMonitor,
};