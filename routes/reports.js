const express = require('express');
const router = express.Router();
const fileDb = require('../config/fileDb');

const requireAuth = (req, res, next) => {
    if (!req.session.authenticated) {
        return res.redirect('/');
    }
    next();
};

router.use(requireAuth);

router.get('/', async (req, res) => {
    try {
        const nfts = await fileDb.getNFTs();
        const wallets = await fileDb.getWallets();
        const logs = await fileDb.getLogs(100);
        const reports = await fileDb.getReports(30);
        const settings = await fileDb.getSettings();
        const totalMints = wallets.reduce((acc, w) => acc + (w.mintCount || 0), 0);
        const successfulMints = nfts.filter(n => n.status === 'completed').length;
        const failedMints = nfts.filter(n => n.status === 'failed').length;
        const pendingMints = nfts.filter(n => n.status === 'detected').length;
        const successRate = successfulMints + failedMints > 0 ? ((successfulMints / (successfulMints + failedMints)) * 100).toFixed(1) : 0;
        res.render('reports', { nfts, wallets, logs, reports, settings, stats: { totalMints, successfulMints, failedMints, pendingMints, successRate, walletCount: wallets.length, nftCount: nfts.length }, success: req.query.success || null, error: req.query.error || null });
    } catch (error) {
        res.render('reports', { error: error.message, nfts: [], wallets: [], logs: [], reports: [], settings: {}, stats: {} });
    }
});

router.post('/generate', async (req, res) => {
    try {
        const { type, startDate, endDate } = req.body;
        const nfts = await fileDb.getNFTs();
        const wallets = await fileDb.getWallets();
        const logs = await fileDb.getLogs(1000);
        let filteredLogs = logs;
        if (startDate && endDate) {
            const start = new Date(startDate);
            const end = new Date(endDate);
            filteredLogs = logs.filter(l => { const date = new Date(l.timestamp); return date >= start && date <= end; });
        }
        const report = {
            _id: Date.now().toString() + Math.random().toString(36).substr(2, 5),
            type: type || 'daily',
            period: { startDate, endDate },
            generatedAt: new Date().toISOString(),
            data: { mintCount: filteredLogs.filter(l => l && l.type === 'mint_success').length, errorCount: filteredLogs.filter(l => l && l.type === 'error').length, networkChanges: filteredLogs.filter(l => l && l.type === 'network').length, walletCount: wallets.length, nftCount: nfts.length }
        };
        await fileDb.addReport(report);
        res.redirect('/reports?success=Rapor başarıyla oluşturuldu!');
    } catch (error) {
        res.redirect('/reports?error=' + encodeURIComponent(error.message));
    }
});

router.post('/delete/:id', async (req, res) => {
    try {
        const reports = await fileDb.read('reports.json').catch(() => []);
        const filtered = reports.filter(r => r._id !== req.params.id);
        await fileDb.write('reports.json', filtered);
        res.redirect('/reports?success=Rapor silindi!');
    } catch (error) {
        res.redirect('/reports?error=' + encodeURIComponent(error.message));
    }
});

module.exports = router;