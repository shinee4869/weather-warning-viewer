require("dotenv").config();

const fs = require("node:fs/promises");
const path = require("node:path");
const express = require("express");
const webPush = require("web-push");
const iconv = require("iconv-lite");

const {
    createWarningMonitor,
} = require("./lib/warning-monitor");

const app = express();

const PORT = Number(process.env.PORT ?? 3000);
const KMA_API_KEY = process.env.KMA_API_KEY;

const VAPID_SUBJECT = process.env.VAPID_SUBJECT;
const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY;
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY;

const WARNING_MONITOR_INTERVAL_MS = Number(
    process.env.WARNING_MONITOR_INTERVAL_MS ?? 300000,
);

if (
    !VAPID_SUBJECT ||
    !VAPID_PUBLIC_KEY ||
    !VAPID_PRIVATE_KEY
) {
    throw new Error(
        "VAPID 설정이 없습니다. .env 파일의 VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY를 확인해 주세요.",
    );
}

webPush.setVapidDetails(
    VAPID_SUBJECT,
    VAPID_PUBLIC_KEY,
    VAPID_PRIVATE_KEY,
);

const FIXED_REGION_ID = "L1021300";
const FIXED_REGION_NAME = "철원군";

const DATA_DIRECTORY = path.join(__dirname, "data");
const PUSH_SUBSCRIPTIONS_FILE = path.join(
    DATA_DIRECTORY,
    "push-subscriptions.json",
);

const warningMonitor = createWarningMonitor({
    webPush,
    apiKey: KMA_API_KEY,
    regionId: FIXED_REGION_ID,
    regionName: FIXED_REGION_NAME,
    dataDirectory: DATA_DIRECTORY,
    subscriptionsFile: PUSH_SUBSCRIPTIONS_FILE,
    intervalMs: WARNING_MONITOR_INTERVAL_MS,
});

const KMA_HISTORY_WARNING_ENDPOINT =
    "https://apihub.kma.go.kr/api/typ01/url/wrn_met_data.php";

const KMA_CURRENT_WARNING_ENDPOINT =
    "https://apihub.kma.go.kr/api/typ01/url/wrn_now_data.php";

const KMA_WARNING_MAP_ENDPOINT =
    "https://apihub.kma.go.kr/api/typ03/cgi/wrn/nph-wrn7";

const MAP_WARNING_CODES = [
    "W",
    "R",
    "C",
    "D",
    "O",
    "V",
    "T",
    "S",
    "Y",
    "H",
];

const RELEASE_COMMAND_CODES = new Set([
    "3", // 해제
    "4", // 대치해제
    "7", // 변경해제
]);

const RELEASE_COMMAND_TEXT = new Set([
    "해제",
    "대치해제",
    "변경해제",
]);

const CURRENT_WARNING_NAME_TO_CODE = {
    강풍: "W",
    호우: "R",
    한파: "C",
    건조: "D",
    해일: "O",
    지진해일: "N",
    풍랑: "V",
    태풍: "T",
    대설: "S",
    황사: "Y",
    폭염: "H",
    안개: "F",
    열대야: "K",
};

const CURRENT_LEVEL_NAME_TO_CODE = {
    예비: "1",
    예비특보: "1",
    주의: "2",
    주의보: "2",
    경보: "3",
    중대경보: "4",
};

const CURRENT_COMMAND_NAME_TO_CODE = {
    발표: "1",
    대치: "2",
    해제: "3",
    대치해제: "4",
    연장: "5",
    변경: "6",
    변경해제: "7",
};

const CURRENT_WARNING_CACHE_DURATION = 60 * 1000;

let currentWarningCache = {
    rawData: null,
    expiresAt: 0,
};

if (!KMA_API_KEY) {
    throw new Error(
        "KMA_API_KEY가 없습니다. .env 파일에 기상청 API 인증키를 설정해 주세요.",
    );
}

app.use(express.static(path.join(__dirname, "public")));

/* -------------------------------------------------------------------------- */
/* General helpers                                                            */
/* -------------------------------------------------------------------------- */

function sendApiError(response, status, message, detail) {
    response.status(status).json({
        error: message,
        ...(detail ? { detail } : {}),
    });
}

function isKmaErrorResponse(rawData) {
    const text = String(rawData ?? "").trim();

    return (
        text.includes("ERROR") ||
        text.includes("Error") ||
        text.includes("인증키") ||
        text.includes("인증 오류")
    );
}

function getWarningFilter(request) {
    return request.query.filter === "rain" ? "rain" : "all";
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

function formatApiDateTime(date, hour, minute) {
    const year = date.getUTCFullYear();
    const month = String(date.getUTCMonth() + 1).padStart(2, "0");
    const day = String(date.getUTCDate()).padStart(2, "0");

    return `${year}${month}${day}${hour}${minute}`;
}

function decodeKmaBuffer(buffer, contentType = "") {
    const lowerType = String(contentType).toLowerCase();

    if (lowerType.includes("euc-kr") || lowerType.includes("ks_c_5601-1987")) {
        return iconv.decode(buffer, "cp949");
    }

    if (lowerType.includes("utf-8")) {
        return buffer.toString("utf8");
    }

    const utf8 = buffer.toString("utf8");
    const cp949 = iconv.decode(buffer, "cp949");

    const utf8Broken = (utf8.match(/�/g) || []).length;
    const cp949Broken = (cp949.match(/�/g) || []).length;

    return cp949Broken <= utf8Broken ? cp949 : utf8;
}

async function fetchKmaText(endpoint, params) {
    const response = await fetch(`${endpoint}?${params.toString()}`, {
        headers: {
            Accept: "text/plain, */*",
        },
    });

    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const rawData = decodeKmaBuffer(
        buffer,
        response.headers.get("content-type") || "",
    );

    if (!response.ok) {
        throw new Error(`기상청 API 응답 오류: HTTP ${response.status}`);
    }

    if (isKmaErrorResponse(rawData)) {
        throw new Error("기상청 API가 오류 응답을 반환했습니다.");
    }

    return rawData;
}

async function fetchKmaImage(endpoint, params) {
    const response = await fetch(
        `${endpoint}?${params.toString()}`,
        {
            headers: {
                Accept: "image/png, image/jpeg, image/*, */*",
            },
        },
        );

    if (!response.ok) {
        throw new Error(
            `기상청 특보 지도 API 응답 오류: HTTP ${response.status}`,
        );
    }

    const contentType =
        response.headers.get("content-type") ?? "";

    if (!contentType.startsWith("image/")) {
        const rawData = await response.text();

        throw new Error(
            isKmaErrorResponse(rawData)
                ? "기상청 특보 지도 API가 오류 응답을 반환했습니다."
                : "기상청 특보 지도 API가 이미지가 아닌 응답을 반환했습니다.",
        );
    }

    return {
        contentType,
        imageBuffer: Buffer.from(await response.arrayBuffer()),
    };
}

/* -------------------------------------------------------------------------- */
/* Query and period helpers                                                   */
/* -------------------------------------------------------------------------- */

function getValidDate(year, month, day) {
    const date = new Date(
        Date.UTC(year, month - 1, day),
    );

    const isValid =
        date.getUTCFullYear() === year &&
        date.getUTCMonth() === month - 1 &&
        date.getUTCDate() === day;

    if (!isValid) {
        throw new Error("존재하지 않는 날짜입니다.");
    }

    return date;
}

function getDayRange(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);

    if (!match) {
        throw new Error("value는 YYYY-MM-DD 형식이어야 합니다.");
    }

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);

    getValidDate(year, month, day);

    const compactDate = `${year}${String(month).padStart(2, "0")}${String(
        day,
    ).padStart(2, "0")}`;

    return {
        start: `${compactDate}0000`,
        end: `${compactDate}2359`,
    };
}

function getWeekRange(value) {
    const match = /^(\d{4})-W(\d{2})$/.exec(value);

    if (!match) {
        throw new Error("value는 YYYY-Www 형식이어야 합니다.");
    }

    const year = Number(match[1]);
    const week = Number(match[2]);

    if (week < 1 || week > 53) {
        throw new Error("주 값이 올바르지 않습니다.");
    }

    const januaryFourth = new Date(Date.UTC(year, 0, 4));
    const januaryFourthWeekday =
        januaryFourth.getUTCDay() || 7;

    const firstMonday = new Date(
        Date.UTC(year, 0, 4 - januaryFourthWeekday + 1),
    );

    const startDate = new Date(firstMonday);
    startDate.setUTCDate(
        firstMonday.getUTCDate() + (week - 1) * 7,
    );

    const endDate = new Date(startDate);
    endDate.setUTCDate(startDate.getUTCDate() + 6);

    return {
        start: formatApiDateTime(startDate, "00", "00"),
        end: formatApiDateTime(endDate, "23", "59"),
    };
}

function getMonthRange(value) {
    const match = /^(\d{4})-(\d{2})$/.exec(value);

    if (!match) {
        throw new Error("value는 YYYY-MM 형식이어야 합니다.");
    }

    const year = Number(match[1]);
    const month = Number(match[2]);

    if (month < 1 || month > 12) {
        throw new Error("월 값이 올바르지 않습니다.");
    }

    const lastDay = new Date(
        Date.UTC(year, month, 0),
    ).getUTCDate();

    const formattedMonth = String(month).padStart(2, "0");
    const formattedLastDay = String(lastDay).padStart(2, "0");

    return {
        start: `${year}${formattedMonth}010000`,
        end: `${year}${formattedMonth}${formattedLastDay}2359`,
    };
}

function getPeriodRange(type, value) {
    if (type === "day") {
        return getDayRange(value);
    }

    if (type === "week") {
        return getWeekRange(value);
    }

    if (type === "month") {
        return getMonthRange(value);
    }

    throw new Error(
        "type은 day, week, month 중 하나여야 합니다.",
    );
}

/* -------------------------------------------------------------------------- */
/* Warning data parsing and filtering                                         */
/* -------------------------------------------------------------------------- */

function parseWarningRows(rawData) {
    return rawData
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => /^L\d{7}\s*,/.test(line))
        .map((line) => {
            const columns = line
                .replace(/=\s*$/, "")
                .split(",")
                .map((column) => column.trim());

            const warningName = columns[6] ?? "";
            const levelName = columns[7] ?? "";
            const commandName = columns[8] ?? "";

            return {
                tmFc: columns[4],
                tmEf: columns[5],
                tmIn: "",
                station: "",
                regionId: columns[2],
                warningCode:
                    CURRENT_WARNING_NAME_TO_CODE[warningName] ??
                    warningName,
                levelCode:
                    CURRENT_LEVEL_NAME_TO_CODE[levelName] ??
                    levelName,
                commandCode:
                    CURRENT_COMMAND_NAME_TO_CODE[commandName] ??
                    commandName,
                warningName,
                levelName,
                commandName,
            };
        })
        .filter(
            (item) =>
                /^\d{12}$/.test(item.tmFc) &&
                /^\d{12}$/.test(item.tmEf),
        );
}

function isCheorwonWarning(item) {
    const regionId = String(item.regionId ?? "");
    const report = String(item.report ?? "");

    return (
        regionId === FIXED_REGION_ID ||
        report.includes("철원군") ||
        report.includes("철원")
    );
}

function isActiveWarning(item) {
    const commandCode = String(item.commandCode ?? "").trim();
    const commandName = String(item.commandName ?? "").trim();
    const levelCode = String(item.levelCode ?? "").trim();
    const levelName = String(item.levelName ?? "").trim();

    const isReleasedByCode = RELEASE_COMMAND_CODES.has(commandCode);
    const isReleasedByText = RELEASE_COMMAND_TEXT.has(commandName);

    const isPreliminary =
        levelCode === "1" ||
        levelName === "예비" ||
        levelName === "예비특보";

    return !isPreliminary && !isReleasedByCode && !isReleasedByText;
}

function getFilteredWarnings(rows, filter) {
    if (filter !== "rain") {
        return rows;
    }

    return rows.filter(
        (item) =>
            item.warningCode === "R" ||
            item.warningName === "호우",
    );
}

function getLatestWarningPerType(rows) {
    const warningsByType = new Map();

    for (const item of rows) {
        const previous = warningsByType.get(item.warningCode);

        if (
            !previous ||
            item.tmEf.localeCompare(previous.tmEf) > 0
        ) {
            warningsByType.set(item.warningCode, item);
        }
    }

    return [...warningsByType.values()].sort((first, second) =>
        second.tmEf.localeCompare(first.tmEf),
    );
}

/* -------------------------------------------------------------------------- */
/* KMA request builders                                                       */
/* -------------------------------------------------------------------------- */

function createCurrentWarningParams() {
    return new URLSearchParams({
        fe: "e",
        tm: "",
        disp: "0",
        help: "0",
        authKey: KMA_API_KEY,
    });
}

function createWarningMapParams({
    time,
    warningCodes,
}) {
    return new URLSearchParams({
        out: "0",
        tmef: "1",
        city: "1",
        name: "0",
        tm: time,
        lon: "127.7",
        lat: "36.1",
        range: "300",
        size: "600",
        wrn: warningCodes,
        authKey: KMA_API_KEY,
    });
}

async function getCurrentWarningRawData() {
    const now = Date.now();

    if (
        currentWarningCache.rawData &&
        currentWarningCache.expiresAt > now
    ) {
        return currentWarningCache.rawData;
    }

    const rawData = await fetchKmaText(
        KMA_CURRENT_WARNING_ENDPOINT,
        createCurrentWarningParams(),
    );

    currentWarningCache = {
        rawData,
        expiresAt: now + CURRENT_WARNING_CACHE_DURATION,
    };

    return rawData;
}

/* -------------------------------------------------------------------------- */
/* Push subscription storage                                                  */
/* -------------------------------------------------------------------------- */

async function ensureDataDirectory() {
    await fs.mkdir(DATA_DIRECTORY, {
        recursive: true,
    });
}

async function readPushSubscriptions() {
    try {
        const rawData = await fs.readFile(
            PUSH_SUBSCRIPTIONS_FILE,
            "utf8",
        );

        const data = JSON.parse(rawData);

        if (!Array.isArray(data.subscriptions)) {
            return [];
        }

        return data.subscriptions;
    } catch (error) {
        if (error.code === "ENOENT") {
            return [];
        }

        throw error;
    }
}

async function writePushSubscriptions(subscriptions) {
    await ensureDataDirectory();

    const temporaryFile = `${PUSH_SUBSCRIPTIONS_FILE}.tmp`;

    await fs.writeFile(
        temporaryFile,
        JSON.stringify(
            {
                subscriptions,
            },
            null,
            2,
        ),
        "utf8",
    );

    await fs.rename(
        temporaryFile,
        PUSH_SUBSCRIPTIONS_FILE,
    );
}

function isValidPushSubscription(subscription) {
    return (
        subscription &&
        typeof subscription === "object" &&
        typeof subscription.endpoint === "string" &&
        subscription.endpoint.startsWith("https://") &&
        subscription.keys &&
        typeof subscription.keys.p256dh === "string" &&
        typeof subscription.keys.auth === "string"
    );
}

function getNotificationFilter(value) {
    return value === "all" ? "all" : "rain";
}

async function savePushSubscription(subscription, filter) {
    const subscriptions = await readPushSubscriptions();

    const nextSubscription = {
        subscription,
        filter: getNotificationFilter(filter),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
    };

    const existingIndex = subscriptions.findIndex(
        (item) =>
            item.subscription?.endpoint === subscription.endpoint,
    );

    if (existingIndex >= 0) {
        nextSubscription.createdAt =
            subscriptions[existingIndex].createdAt ??
            nextSubscription.createdAt;

        subscriptions[existingIndex] = nextSubscription;
    } else {
        subscriptions.push(nextSubscription);
    }

    await writePushSubscriptions(subscriptions);

    return nextSubscription;
}

async function removePushSubscription(endpoint) {
    const subscriptions = await readPushSubscriptions();

    const nextSubscriptions = subscriptions.filter(
        (item) => item.subscription?.endpoint !== endpoint,
    );

    await writePushSubscriptions(nextSubscriptions);

    return subscriptions.length !== nextSubscriptions.length;
}

/* -------------------------------------------------------------------------- */
/* API routes                                                                 */
/* -------------------------------------------------------------------------- */

app.use(express.json({
    limit: "32kb",
}));

app.get("/api/push/public-key", (_request, response) => {
    response
        .set("Cache-Control", "no-store")
        .json({
            publicKey: VAPID_PUBLIC_KEY,
        });
});

app.post("/api/push/subscribe", async (request, response) => {
    try {
        const subscription = request.body?.subscription;
        const filter = getNotificationFilter(
            request.body?.filter,
        );

        if (!isValidPushSubscription(subscription)) {
            sendApiError(
                response,
                400,
                "유효하지 않은 Push 구독 정보입니다.",
            );
            return;
        }

        await savePushSubscription(subscription, filter);

        response.status(201).json({
            subscribed: true,
            filter,
        });
    } catch (error) {
        console.error("[/api/push/subscribe]", error);

        sendApiError(
            response,
            500,
            "Push 구독 정보를 저장하지 못했습니다.",
            error.message,
        );
    }
});

app.post("/api/push/unsubscribe", async (request, response) => {
    try {
        const endpoint = String(
            request.body?.endpoint ?? "",
        );

        if (!endpoint.startsWith("https://")) {
            sendApiError(
                response,
                400,
                "유효하지 않은 Push 구독 endpoint입니다.",
            );
            return;
        }

        await removePushSubscription(endpoint);

        response.status(204).end();
    } catch (error) {
        console.error("[/api/push/unsubscribe]", error);

        sendApiError(
            response,
            500,
            "Push 구독 정보를 삭제하지 못했습니다.",
            error.message,
        );
    }
});

app.post("/api/push/test", async (request, response) => {
    try {
        const subscription = request.body?.subscription;
        const filter = getNotificationFilter(
            request.body?.filter,
        );

        if (!isValidPushSubscription(subscription)) {
            sendApiError(
                response,
                400,
                "유효하지 않은 Push 구독 정보입니다.",
            );
            return;
        }

        const filterName =
            filter === "rain" ? "호우만" : "전체 특보";

        await webPush.sendNotification(
            subscription,
            JSON.stringify({
                title: "🔔 철원군 기상특보 알림 테스트",
                body: `${filterName} 알림이 정상적으로 설정되었습니다.`,
                tag: "weather-warning-test",
                url: "/",
            }),
            // [추가] iOS 실시간 수신을 위한 Urgency 헤더 설정
            {
                headers: {
                    Urgency: "high",
                },
            }
        );

        response.status(204).end();
    } catch (error) {
        console.error("[/api/push/test]", error);

        const status =
            error.statusCode === 404 || error.statusCode === 410
                ? 410
                : 502;

        sendApiError(
            response,
            status,
            "테스트 알림을 보내지 못했습니다.",
            error.message,
        );
    }
});

app.get("/api/warnings", async (request, response) => {
    try {
        const type = String(request.query.type ?? "day");
        const value = String(request.query.value ?? "");
        const filter = getWarningFilter(request);

        const { start, end } = getPeriodRange(type, value);

        const params = new URLSearchParams({
            reg: FIXED_REGION_ID,
            wrn: filter === "rain" ? "R" : "A",
            tmfc1: start,
            tmfc2: end,
            disp: "1",
            help: "1",
            authKey: KMA_API_KEY,
        });

        const rawData = await fetchKmaText(
            KMA_HISTORY_WARNING_ENDPOINT,
            params,
        );

        response
            .type("text/plain")
            .set("Cache-Control", "no-store")
            .send(rawData);
    } catch (error) {
        console.error("[/api/warnings]", error);

        const isValidationError =
            error.message.includes("type은") ||
            error.message.includes("value는") ||
            error.message.includes("값이 올바르지") ||
            error.message.includes("존재하지 않는 날짜");

        sendApiError(
            response,
            isValidationError ? 400 : 502,
            "특보 자료를 불러오지 못했습니다.",
            error.message,
        );
    }
});

app.get("/api/current-warning", async (request, response) => {
    try {
        const filter = getWarningFilter(request);

        const rawData = await getCurrentWarningRawData();

        const regionWarnings = parseWarningRows(rawData)
            .filter(isCheorwonWarning)
            .filter(isActiveWarning);

        const allWarnings = getLatestWarningPerType(regionWarnings);
        const visibleWarnings = getFilteredWarnings(allWarnings, filter);

        response
            .set("Cache-Control", "no-store")
            .json({
                regionId: FIXED_REGION_ID,
                regionName: FIXED_REGION_NAME,
                filter,
                status: allWarnings.length > 0 ? "active" : "none",
                allWarningCount: allWarnings.length,
                warningCount: visibleWarnings.length,
                latestEffectiveAt:
                    visibleWarnings[0]?.tmEf ??
                    allWarnings[0]?.tmEf ??
                    null,
                allWarnings,
                warnings: visibleWarnings,
            });
    } catch (error) {
        console.error("[/api/current-warning]", error);

        sendApiError(
            response,
            502,
            "현재 특보 상태를 불러오지 못했습니다.",
            error.message,
        );
    }
});

app.get("/api/warning-map", async (request, response) => {
    try {
        const tm = String(request.query.tm ?? "");
        const wrn = String(request.query.wrn ?? "");

        if (!/^\d{12}$/.test(tm)) {
            sendApiError(
                response,
                400,
                "tm은 YYYYMMDDHHMM 형식이어야 합니다.",
            );
            return;
        }

        if (!/^[A-Z](?:,[A-Z])*,?$/.test(wrn)) {
            sendApiError(
                response,
                400,
                "wrn 특보 종류 형식이 올바르지 않습니다.",
            );
            return;
        }

        const { imageBuffer, contentType } =
            await fetchKmaImage(
                KMA_WARNING_MAP_ENDPOINT,
                createWarningMapParams({
                    time: tm,
                    warningCodes: wrn,
                }),
            );

        response
            .status(200)
            .type(contentType)
            .set("Cache-Control", "private, max-age=3600")
            .send(imageBuffer);
    } catch (error) {
        console.error("[/api/warning-map]", error);

        sendApiError(
            response,
            502,
            "특보 지도를 불러오지 못했습니다.",
            error.message,
        );
    }
});

app.get("/api/current-warning-map", async (request, response) => {
    try {
        const filter = getWarningFilter(request);

        const warningCodes =
            filter === "rain"
                ? "R"
                : `${MAP_WARNING_CODES.join(",")},`;

        const { imageBuffer, contentType } =
            await fetchKmaImage(
                KMA_WARNING_MAP_ENDPOINT,
                createWarningMapParams({
                    time: getKoreanDateTime(),
                    warningCodes,
                }),
            );

        response
            .status(200)
            .type(contentType)
            .set("Cache-Control", "private, max-age=300")
            .send(imageBuffer);
    } catch (error) {
        console.error("[/api/current-warning-map]", error);

        sendApiError(
            response,
            502,
            "현재 특보 지도를 불러오지 못했습니다.",
            error.message,
        );
    }
});

const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(
        `기상특보 대시보드가 실행되었습니다: http://0.0.0.0:${PORT}`,
    );

    warningMonitor.start();
});

function shutdown(signal) {
    console.log(`${signal} 신호를 받았습니다. 서버를 종료합니다.`);

    warningMonitor.stop();

    server.close(() => {
        process.exit(0);
    });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));