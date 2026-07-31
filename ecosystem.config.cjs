module.exports = {
    apps: [
        {
            name: "weather-warning-viewer",
            script: "./server.js",
            cwd: "/volume1/scripts/weather-warning-viewer",

            exec_mode: "fork",
            instances: 1,

            autorestart: true,
            watch: false,

            max_memory_restart: "300M",
            kill_timeout: 5000,
            time: true,

            env: {
                NODE_ENV: "production",
                PORT: 3000,
            },
        },
    ],
};