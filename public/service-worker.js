self.addEventListener("push", (event) => {
    const fallback = {
        title: "철원군 기상특보",
        body: "새 기상특보 알림이 있습니다.",
        url: "/",
    };

    let payload = fallback;

    try {
        payload = event.data
            ? event.data.json()
            : fallback;
    } catch {
        payload = fallback;
    }

    const title = payload.title ?? fallback.title;

    event.waitUntil(
        self.registration.showNotification(title, {
            body: payload.body ?? fallback.body,
            icon: "/icon-192.png",
            badge: "/icon-192.png",
            tag: payload.tag ?? "weather-warning",
            renotify: true,
            data: {
                url: payload.url ?? fallback.url,
            },
        }),
    );
});

self.addEventListener("notificationclick", (event) => {
    event.notification.close();

    const targetUrl = new URL(
        event.notification.data?.url ?? "/",
        self.location.origin,
    ).href;

    event.waitUntil(
        clients.matchAll({
            type: "window",
            includeUncontrolled: true,
        }).then((clientList) => {
            const existingClient = clientList.find(
                (client) => client.url === targetUrl,
            );

            if (existingClient) {
                return existingClient.focus();
            }

            return clients.openWindow(targetUrl);
        }),
    );
});