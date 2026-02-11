const express = require('express');
const router = express.Router();
const { ethers } = require('ethers');
const fileDb = require('../config/fileDb');
const networkManager = require('../config/networkManager');

const requireAuth = (req, res, next) => {
    if (!req.session.authenticated) {
        return res.redirect('/');
    }
    next();
};

router.use(requireAuth);

// Base ağı token kontratları - WETH için doğru adres
const BASE_TOKENS = {
    weth: {
        address: '0x4200000000000000000000000000000000000006',
        decimals: 18,
        symbol: 'WETH'
    }
};

// Tüm cüzdanların toplam bakiyesini hesapla
async function getTotalBalances(provider, wallets) {
    let totalETH = ethers.BigNumber.from(0);
    let totalWETH = ethers.BigNumber.from(0);
    let activeWallets = wallets.filter(w => w.isActive);
    
    for (const wallet of activeWallets) {
        try {
            // ETH Bakiyesi
            const ethBalance = await provider.getBalance(wallet.address);
            totalETH = totalETH.add(ethBalance);
            
            // WETH Bakiyesi - Base WETH kontratı
            const wethContract = new ethers.Contract(
                BASE_TOKENS.weth.address,
                ['function balanceOf(address) view returns (uint256)'],
                provider
            );
            const wethBalance = await wethContract.balanceOf(wallet.address);
            totalWETH = totalWETH.add(wethBalance);
            
        } catch (error) {
            console.error(`Bakiye sorgulama hatası (${wallet.address}):`, error.message);
        }
    }
    
    return {
        eth: ethers.utils.formatEther(totalETH),
        weth: ethers.utils.formatEther(totalWETH),
        ethRaw: totalETH.toString(),
        wethRaw: totalWETH.toString(),
        walletCount: activeWallets.length
    };
}

router.get('/dashboard', async (req, res) => {
    try {
        const nfts = await fileDb.getNFTs();
        const wallets = await fileDb.getWallets();
        const settings = await fileDb.getSettings();
        const activeNetwork = await networkManager.getActiveNetwork();
        
        // Aktif ağın provider'ını oluştur
        const provider = new ethers.providers.JsonRpcProvider(activeNetwork.rpcUrl);
        
        // Toplam bakiyeleri hesapla
        const totalBalances = await getTotalBalances(provider, wallets);
        
        // Free NFT'leri filtrele ve düzenle
        const freeNFTs = Array.isArray(nfts) 
            ? nfts.filter(n => n && n.isFree && n.hasLimit)
                .map(n => ({
                    ...n,
                    mintedPerWallet: parseInt(n.mintedPerWallet) || 0,
                    maxPerWallet: n.maxPerWallet || '∞',
                    status: n.status || 'detected'
                }))
                .sort((a, b) => new Date(b.detectedAt || 0) - new Date(a.detectedAt || 0))
                .slice(0, 20)
            : [];
        
        const activeNFTs = Array.isArray(nfts)
            ? nfts.filter(n => n && n.status === 'detected').length
            : 0;
        
        const paidNFTs = Array.isArray(nfts)
            ? nfts.filter(n => n && n.status === 'paid').length
            : 0;
        
        const walletCount = Array.isArray(wallets) ? wallets.length : 0;
        
        res.render('dashboard', {
            nfts: freeNFTs,
            walletCount,
            settings: settings || {},
            activeNFTs,
            paidNFTs,
            activeNetwork: activeNetwork || { name: 'Base', icon: '🔵' },
            totalBalances
        });
        
    } catch (error) {
        console.error('Dashboard hatası:', error);
        res.render('dashboard', { 
            nfts: [], 
            walletCount: 0, 
            settings: {}, 
            activeNFTs: 0,
            paidNFTs: 0,
            activeNetwork: { name: 'Base', icon: '🔵' },
            totalBalances: { eth: '0', weth: '0', walletCount: 0 },
            error: error.message
        });
    }
});

module.exports = router;