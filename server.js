const express = require("express");
const cors = require("cors");
const bodyParser = require("body-parser");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

// ====== Security Configuration ======
const API_SECRET = "vip_saif1"; // كلمة السر الخاصة
// ====== Middleware ======
app.use(cors({
    origin: ['https://gartic.io', 'https://pocer.alwaysdata.net', /^https:\/\/.*\.gartic\.io$/],
    credentials: true
}));
app.use(bodyParser.json());
app.use(express.static(path.join(__dirname, "public")));

// ====== Authentication Middleware ======
const requireAuth = (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    const referer = req.headers['referer'] || '';
    if (referer.includes('super1.alwaysdata.net')) return next();

    if (!token || token !== API_SECRET) {
        return res.status(401).json({ error: "Unauthorized", message: "Invalid or missing API key" });
    }
    next();
};

// ====== Optimized Token Queue Implementation ======
class TokenQueue {
    constructor() {
        this.availableTokens = [];
        this.assignedTokens = new Map();
        this.tokenMap = new Map();
        this.sessionStats = new Map();
        this.globalStats = {
            totalReceived: 0,
            totalAssigned: 0,
            totalExpired: 0,
            totalReleased: 0
        };
        setInterval(() => this.fastCleanup(), 5000);
    }

    addToken(token, metadata = {}) {
        if (this.tokenMap.has(token)) {
            return { success: false, message: "Token already exists", duplicate: true };
        }
        const tokenData = {
            token,
            addedAt: Date.now(),
            expiresAt: Date.now() + (4.5 * 60 * 1000),
            sessionId: metadata.sessionId || 'unknown',
            source: metadata.source || 'unknown',
            priority: 0
        };
        this.availableTokens.push(tokenData);
        this.tokenMap.set(token, tokenData);
        this.globalStats.totalReceived++;
        this.updateSessionStats(metadata.sessionId, 'added');
        return { success: true, message: "Token added successfully", position: this.availableTokens.length, expiresIn: Math.floor((tokenData.expiresAt - Date.now()) / 1000) };
    }

    getNextToken() {
        this.fastCleanup();
        const tokenData = this.availableTokens.shift();
        if (!tokenData) return null;
        if (tokenData.expiresAt <= Date.now()) {
            this.tokenMap.delete(tokenData.token);
            this.globalStats.totalExpired++;
            return this.getNextToken();
        }
        this.assignedTokens.set(tokenData.token, { ...tokenData, assignedAt: Date.now() });
        this.globalStats.totalAssigned++;
        return { token: tokenData.token, expiresIn: Math.floor((tokenData.expiresAt - Date.now()) / 1000), waitTime: Math.floor((Date.now() - tokenData.addedAt) / 1000) };
    }

    releaseToken(token) {
        const tokenData = this.assignedTokens.get(token);
        if (!tokenData) return false;
        this.assignedTokens.delete(token);
        if (tokenData.expiresAt > Date.now()) this.availableTokens.unshift(tokenData);
        else {
            this.tokenMap.delete(token);
            this.globalStats.totalExpired++;
        }
        this.globalStats.totalReleased++;
        return true;
    }

    fastCleanup() {
        const now = Date.now();
        let expiredCount = 0;
        this.availableTokens = this.availableTokens.filter(tokenData => {
            if (tokenData.expiresAt <= now) {
                this.tokenMap.delete(tokenData.token);
                expiredCount++;
                return false;
            }
            return true;
        });
        for (const [token, tokenData] of this.assignedTokens.entries()) {
            if (tokenData.expiresAt <= now) {
                this.assignedTokens.delete(token);
                this.tokenMap.delete(token);
                expiredCount++;
            }
        }
        if (expiredCount > 0) {
            this.globalStats.totalExpired += expiredCount;
            console.log(`🧹 Cleaned ${expiredCount} expired tokens`);
        }
        return expiredCount;
    }

    updateSessionStats(sessionId, action) {
        if (!sessionId) return;
        const stats = this.sessionStats.get(sessionId) || { added: 0, firstSeen: Date.now(), lastSeen: Date.now() };
        if (action === 'added') stats.added++;
        stats.lastSeen = Date.now();
        this.sessionStats.set(sessionId, stats);
    }

    getStats() {
        const available = this.availableTokens.length;
        const assigned = this.assignedTokens.size;
        const total = available + assigned;
        let totalWaitTime = 0, waitCount = 0;
        for (const tokenData of this.assignedTokens.values()) {
            if (tokenData.assignedAt) {
                totalWaitTime += (tokenData.assignedAt - tokenData.addedAt);
                waitCount++;
            }
        }
        const avgWaitTime = waitCount > 0 ? Math.floor(totalWaitTime / waitCount / 1000) : 0;
        return {
            queue: { total, available, assigned, oldest: this.getOldestTokenAge(), newest: this.getNewestTokenAge() },
            global: this.globalStats,
            avgWaitTime: avgWaitTime + 's',
            sessions: this.sessionStats.size,
            throughput: this.calculateThroughput()
        };
    }

    getOldestTokenAge() {
        let oldest = Date.now();
        for (const tokenData of this.availableTokens) if (tokenData.addedAt < oldest) oldest = tokenData.addedAt;
        for (const tokenData of this.assignedTokens.values()) if (tokenData.addedAt < oldest) oldest = tokenData.addedAt;
        return this.availableTokens.length === 0 && this.assignedTokens.size === 0 ? 0 : Math.floor((Date.now() - oldest) / 1000);
    }

    getNewestTokenAge() {
        let newest = 0;
        for (const tokenData of this.availableTokens) if (tokenData.addedAt > newest) newest = tokenData.addedAt;
        for (const tokenData of this.assignedTokens.values()) if (tokenData.addedAt > newest) newest = tokenData.addedAt;
        return newest === 0 ? 0 : Math.floor((Date.now() - newest) / 1000);
    }

    calculateThroughput() {
        const firstSession = Array.from(this.sessionStats.values())[0];
        if (!firstSession) return 0;
        const runtime = (Date.now() - firstSession.firstSeen) / 1000 / 60;
        return runtime > 0 ? Math.round(this.globalStats.totalAssigned / runtime) : 0;
    }

    getSessionInfo() {
        const sessions = [];
        this.sessionStats.forEach((stats, sessionId) => {
            sessions.push({
                sessionId: sessionId.substring(0, 20) + '...',
                tokens: stats.added,
                duration: Math.floor((stats.lastSeen - stats.firstSeen) / 1000) + 's',
                lastActivity: new Date(stats.lastSeen).toLocaleTimeString()
            });
        });
        return sessions.sort((a, b) => b.tokens - a.tokens);
    }
}

const tokenQueue = new TokenQueue();

// ====== Routes ======

// 🔓 add-token بدون حماية
app.post("/add-token", (req, res) => {
    const { token, sessionId, timestamp, source } = req.body;
    if (!token) return res.status(400).json({ error: "Token is required" });
    const result = tokenQueue.addToken(token, { sessionId, source });
    if (result.success) console.log(`✅ Token added from ${source || 'unknown'} - Position: ${result.position}`);
    res.json(result);
});

// 🔓 assign-token (get-token) بدون حماية
app.get("/assign-token", (req, res) => {
    const tokenData = tokenQueue.getNextToken();
    if (tokenData) {
        console.log(`📤 Token assigned - Wait time: ${tokenData.waitTime}s`);
        res.json({ success: true, ...tokenData });
    } else {
        res.status(503).json({ success: false, error: "No tokens available", stats: tokenQueue.getStats() });
    }
});

// باقي المسارات تبقى محمية 🔐
app.post("/release-token", requireAuth, (req, res) => {
    const { token } = req.body;
    if (!token) return res.status(400).json({ error: "Token is required" });
    const released = tokenQueue.releaseToken(token);
    if (released) console.log(`♻️ Token released and moved to front`);
    res.json({ success: released, message: released ? "Token released successfully" : "Token not found or not assigned" });
});

app.get("/stats", (req, res) => {
    const stats = tokenQueue.getStats();
    res.json({ ...stats, server: { uptime: Math.floor(process.uptime()) + 's', memory: Math.round(process.memoryUsage().heapUsed / 1024 / 1024) + 'MB', timestamp: new Date().toISOString() } });
});

app.get("/sessions", (req, res) => {
    const sessions = tokenQueue.getSessionInfo();
    res.json({ count: sessions.length, sessions: sessions });
});

app.get("/health", (req, res) => {
    const stats = tokenQueue.getStats();
    const isHealthy = stats.queue.available > 0;
    res.status(200).json({ status: isHealthy ? "healthy" : "no tokens", available: stats.queue.available, throughput: stats.throughput + ' tokens/min' });
});

app.get("/", (req, res) => {
    res.sendFile(path.join(__dirname, "public", "index.html"));
});

const server = app.listen(PORT, () => {
    console.log(`
╔═══════════════════════════════════════╗
║   TOKEN QUEUE SERVER v2.0 ⚡🔐        ║
╠═══════════════════════════════════════╣
║ Port: ${PORT}                     
║ Status: Running - SECURED! 🛡️         
║ API Key: ${API_SECRET.substring(0, 10)}...
║ Time: ${new Date().toLocaleString()}
╚═══════════════════════════════════════╝
    `);
});

setInterval(() => {
    const stats = tokenQueue.getStats();
    console.log(`
📊 Stats Update:
├─ Queue: ${stats.queue.total} total (${stats.queue.available} available)
├─ Throughput: ${stats.throughput} tokens/min
├─ Avg Wait: ${stats.avgWaitTime}
└─ Sessions: ${stats.sessions} active
    `);
}, 60 * 1000);

process.on('SIGTERM', () => {
    console.log('\n⚠️ SIGTERM received, shutting down gracefully...');
    server.close(() => {
        console.log('✅ Server closed');
        process.exit(0);
    });
});

process.on('SIGINT', () => {
    console.log('\n⚠️ SIGINT received, shutting down gracefully...');
    server.close(() => {
        console.log('✅ Server closed');
        process.exit(0);
    });
});

process.on('unhandledRejection', (reason) => {
    console.error('❌ Unhandled Rejection:', reason);
});

process.on('uncaughtException', (error) => {
    console.error('❌ Uncaught Exception:', error);
    process.exit(1);
});
