const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const fileDb = require('../config/fileDb');
const networkManager = require('../config/networkManager');
const baseScanner = require('../services/baseScanner');

const requireAuth = (req, res, next) => {
    if (!req.session.authenticated) {
        return res.redirect('/');
    }
    next();
};

router.use(requireAuth);

router.get('/', async (req, res) => {
    try {
        const settings = await fileDb.getSettings();
        const networks = await networkManager.getAllNetworks();
        const activeNetwork = await networkManager.getActiveNetwork();
        res.render('settings', { settings, networks, activeNetwork, success: req.query.success || null, error: req.query.error || null });
    } catch (error) {
        res.render('settings', { settings: null, networks: [], activeNetwork: null, error: error.message, success: null });
    }
});

router.post('/update', async (req, res) => {
    try {
        const { maxGasPrice, autoStopHighGas, scanInterval, multiChainMint, reportRetention } = req.body;
        let settings = await fileDb.getSettings();
        const updates = {};
        if (maxGasPrice) updates.maxGasPrice = parseFloat(maxGasPrice);
        if (autoStopHighGas !== undefined) updates.autoStopHighGas = autoStopHighGas === 'on';
        if (scanInterval) updates.scanInterval = parseInt(scanInterval);
        updates.multiChainMint = multiChainMint === 'on';
        if (reportRetention) updates.reportRetention = parseInt(reportRetention);
        settings = await fileDb.updateSettings(updates);
        await fileDb.addLog({ type: 'settings', message: 'Ayarlar güncellendi', details: `Max Gas: ${maxGasPrice} Gwei` });
        res.redirect('/settings?success=Ayarlar başarıyla güncellendi!');
    } catch (error) {
        res.redirect('/settings?error=' + encodeURIComponent(error.message));
    }
});

router.post('/password', async (req, res) => {
    try {
        const { currentPassword, newPassword, confirmPassword } = req.body;
        if (newPassword !== confirmPassword) throw new Error('Yeni şifreler eşleşmiyor!');
        if (newPassword.length < 6) throw new Error('Şifre en az 6 karakter olmalıdır!');
        let settings = await fileDb.getSettings();
        const isValid = await bcrypt.compare(currentPassword, settings.password);
        if (!isValid) throw new Error('Mevcut şifre yanlış!');
        const hashedPassword = await bcrypt.hash(newPassword, 10);
        await fileDb.updateSettings({ password: hashedPassword });
        await fileDb.addLog({ type: 'security', message: 'Şifre değiştirildi' });
        res.redirect('/settings?success=Şifre başarıyla değiştirildi!');
    } catch (error) {
        res.redirect('/settings?error=' + encodeURIComponent(error.message));
    }
});

router.post('/network/add', async (req, res) => {
    try {
        const networkData = req.body;
        const testResult = await networkManager.testNetwork(networkData.rpcUrl, networkData.chainId);
        if (!testResult.success) throw new Error(`RPC bağlantı hatası: ${testResult.error}`);
        const newNetwork = await networkManager.addNetwork(networkData);
        await fileDb.addLog({ type: 'network', message: `Yeni ağ eklendi: ${newNetwork.name}`, details: `Chain ID: ${newNetwork.chainId}` });
        res.redirect('/settings?success=' + encodeURIComponent(`${newNetwork.name} ağı başarıyla eklendi!`));
    } catch (error) {
        res.redirect('/settings?error=' + encodeURIComponent(error.message));
    }
});

router.post('/network/template/:id', async (req, res) => {
    try {
        const network = await networkManager.addNetworkFromTemplate(req.params.id);
        if (network) {
            await fileDb.addLog({ type: 'network', message: `Şablondan ağ eklendi: ${network.name}` });
            res.json({ success: true, message: `${network.name} ağı başarıyla eklendi!` });
        } else {
            res.json({ success: false, error: 'Ağ şablonu bulunamadı!' });
        }
    } catch (error) {
        res.json({ success: false, error: error.message });
    }
});

router.get('/network/templates', async (req, res) => {
    try {
        const templates = networkManager.getNetworkTemplates();
        res.json(templates);
    } catch (error) {
        res.json([]);
    }
});

router.post('/network/activate/:id', async (req, res) => {
    try {
        const network = await networkManager.setActiveNetwork(req.params.id);
        baseScanner.stopScanning();
        setTimeout(() => baseScanner.startScanning(), 1000);
        await fileDb.addLog({ type: 'network', message: `Aktif ağ değiştirildi: ${network.name}` });
        res.redirect('/settings?success=' + encodeURIComponent(`${network.name} ağı aktifleştirildi!`));
    } catch (error) {
        res.redirect('/settings?error=' + encodeURIComponent(error.message));
    }
});

router.post('/network/delete/:id', async (req, res) => {
    try {
        await networkManager.deleteNetwork(req.params.id);
        await fileDb.addLog({ type: 'network', message: 'Ağ silindi' });
        res.redirect('/settings?success=Ağ başarıyla silindi!');
    } catch (error) {
        res.redirect('/settings?error=' + encodeURIComponent(error.message));
    }
});

router.post('/network/test', async (req, res) => {
    try {
        const { rpcUrl, chainId } = req.body;
        const result = await networkManager.testNetwork(rpcUrl, chainId);
        res.json(result);
    } catch (error) {
        res.json({ success: false, error: error.message });
    }
});

module.exports = router;