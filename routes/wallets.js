const express = require('express');
const router = express.Router();
const { ethers } = require('ethers');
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
        const wallets = await fileDb.getWallets();
        wallets.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
        res.render('wallets', { wallets, error: req.query.error || null, success: req.query.success || null });
    } catch (error) {
        res.render('wallets', { wallets: [], error: error.message, success: null });
    }
});

router.post('/add', async (req, res) => {
    try {
        const { privateKeys } = req.body;
        const keys = privateKeys.split('\n').map(k => k.trim()).filter(k => k);
        let addedCount = 0, failedCount = 0;
        for (const key of keys) {
            try {
                const wallet = new ethers.Wallet(key);
                const wallets = await fileDb.getWallets();
                const existingWallet = wallets.find(w => w.address === wallet.address);
                if (!existingWallet) {
                    const walletNumber = wallets.length + addedCount + 1;
                    await fileDb.addWallet({ privateKey: key, address: wallet.address, name: `Cüzdan ${walletNumber}`, isActive: true });
                    addedCount++;
                }
            } catch (error) {
                failedCount++;
            }
        }
        await fileDb.addLog({ type: 'wallet', message: `${addedCount} cüzdan eklendi`, details: `Toplam: ${keys.length}, Başarılı: ${addedCount}, Başarısız: ${failedCount}` });
        let successMessage = `${addedCount} cüzdan başarıyla eklendi!`;
        if (failedCount > 0) successMessage += ` ${failedCount} geçersiz private key atlandı.`;
        res.redirect('/wallets?success=' + encodeURIComponent(successMessage));
    } catch (error) {
        res.redirect('/wallets?error=' + encodeURIComponent(error.message));
    }
});

router.post('/rename/:id', async (req, res) => {
    try {
        const { name } = req.body;
        if (!name || name.trim() === '') throw new Error('Lütfen bir isim girin!');
        if (name.trim().length > 30) throw new Error('İsim en fazla 30 karakter olabilir!');
        const wallets = await fileDb.getWallets();
        const wallet = wallets.find(w => w._id === req.params.id);
        if (!wallet) throw new Error('Cüzdan bulunamadı!');
        await fileDb.updateWallet(req.params.id, { name: name.trim() });
        await fileDb.addLog({ type: 'wallet', message: 'Cüzdan adı değiştirildi', details: `ID: ${req.params.id.substring(0,8)}... Yeni isim: ${name.trim()}` });
        res.redirect('/wallets?success=Cüzdan adı başarıyla güncellendi!');
    } catch (error) {
        res.redirect('/wallets?error=' + encodeURIComponent(error.message));
    }
});

router.post('/delete/:id', async (req, res) => {
    try {
        await fileDb.deleteWallet(req.params.id);
        res.redirect('/wallets?success=Cüzdan silindi!');
    } catch (error) {
        res.redirect('/wallets?error=' + encodeURIComponent(error.message));
    }
});

router.post('/toggle/:id', async (req, res) => {
    try {
        const wallets = await fileDb.getWallets();
        const wallet = wallets.find(w => w._id === req.params.id);
        if (wallet) await fileDb.updateWallet(req.params.id, { isActive: !wallet.isActive });
        res.redirect('/wallets');
    } catch (error) {
        res.redirect('/wallets?error=' + encodeURIComponent(error.message));
    }
});

module.exports = router;