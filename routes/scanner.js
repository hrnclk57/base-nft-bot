const express = require('express');
const router = express.Router();
const { ethers } = require('ethers');
const baseScanner = require('../services/baseScanner');
const mintBot = require('../services/mintBot');
const fileDb = require('../config/fileDb');
const networkManager = require('../config/networkManager');

const requireAuth = (req, res, next) => {
    if (!req.session.authenticated) {
        return res.redirect('/');
    }
    next();
};

router.use(requireAuth);

router.get('/status', async (req, res) => {
    try {
        const settings = await fileDb.getSettings();
        res.json({ isScanning: baseScanner.isScanning || false, isMinting: mintBot.isMinting || false, maxGasPrice: settings.maxGasPrice || 50, autoStopHighGas: settings.autoStopHighGas || true });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

router.post('/start', async (req, res) => {
    try {
        if (!baseScanner.isScanning) baseScanner.startScanning();
        if (!mintBot.isMinting) mintBot.startMinting();
        res.json({ success: true, message: 'Bot başlatıldı' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

router.post('/stop', async (req, res) => {
    try {
        baseScanner.stopScanning();
        mintBot.stopMinting();
        res.json({ success: true, message: 'Bot durduruldu' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

router.post('/mint', async (req, res) => {
    try {
        const { nftId, contractAddress, chainId, quantity } = req.body;
        if (!quantity || quantity < 1 || quantity > 100) throw new Error('Geçersiz miktar! (1-100 arası)');
        const nfts = await fileDb.getNFTs();
        const nft = nfts.find(n => n._id === nftId);
        if (!nft) throw new Error('NFT bulunamadı!');
        if (nft.status === 'paid') throw new Error('Bu NFT artık ücretli! Mintlenemez.');
        const networks = await networkManager.getAllNetworks();
        const network = networks.find(n => n.chainId === parseInt(chainId));
        if (!network) throw new Error('Ağ bulunamadı!');
        const wallets = await fileDb.getWallets();
        const activeWallets = wallets.filter(w => w.isActive);
        if (activeWallets.length === 0) throw new Error('Aktif cüzdan bulunamadı!');
        const provider = new ethers.providers.JsonRpcProvider(network.rpcUrl);
        const settings = await fileDb.getSettings();
        const currentGas = await mintBot.getCurrentGasPrice(provider);
        if (settings.autoStopHighGas && currentGas > settings.maxGasPrice) throw new Error(`Gas fiyatı çok yüksek! (${currentGas} Gwei / Limit: ${settings.maxGasPrice} Gwei)`);
        if (nft.maxPerWallet && nft.maxPerWallet !== '∞') {
            const kalan = parseInt(nft.maxPerWallet) - (parseInt(nft.mintedPerWallet) || 0);
            if (quantity > kalan) throw new Error(`Bu projeden sadece ${kalan} adet daha mintleyebilirsiniz!`);
        }
        let successCount = 0, failCount = 0, totalGasUsed = 0, txHashes = [];
        for (const walletData of activeWallets) {
            try {
                const wallet = new ethers.Wallet(walletData.privateKey, provider);
                let mintedWithBatch = false;
                if (quantity > 1) {
                    try {
                        const contract = new ethers.Contract(contractAddress, ['function mint(uint256 quantity) payable','function mintBatch(uint256 quantity) payable'], wallet);
                        const gasPrice = await provider.getGasPrice();
                        const tx = await contract.mint(quantity, { value: 0, gasLimit: 500000 * quantity, gasPrice });
                        const receipt = await tx.wait();
                        successCount += quantity;
                        totalGasUsed += parseInt(receipt.gasUsed.toString());
                        txHashes.push(tx.hash);
                        mintedWithBatch = true;
                        await fileDb.addLog({ type: 'mint_success', message: `✅ Toplu mint: ${quantity} adet`, details: `${network.name} - Tx: ${tx.hash.substring(0,10)}...` });
                    } catch (batchError) { console.log('Toplu mint başarısız, teker teker deneniyor...'); }
                }
                if (!mintedWithBatch) {
                    const contract = new ethers.Contract(contractAddress, ['function mint() payable','function mint(address to) payable','function claim() payable'], wallet);
                    for (let i = 0; i < quantity; i++) {
                        try {
                            let tx;
                            const gasPrice = await provider.getGasPrice();
                            try { tx = await contract.mint(wallet.address, { value: 0, gasLimit: 500000, gasPrice }); }
                            catch { try { tx = await contract.mint({ value: 0, gasLimit: 500000, gasPrice }); }
                            catch { tx = await contract.claim({ value: 0, gasLimit: 500000, gasPrice }); } }
                            const receipt = await tx.wait();
                            successCount++;
                            totalGasUsed += parseInt(receipt.gasUsed.toString());
                            txHashes.push(tx.hash);
                            await new Promise(resolve => setTimeout(resolve, 500));
                        } catch (mintError) { failCount++; console.log(`Mint #${i+1} hatası:`, mintError.message); }
                    }
                }
                await fileDb.updateWallet(walletData._id, { mintCount: (walletData.mintCount || 0) + quantity, lastMint: new Date().toISOString(), lastMintTx: txHashes[txHashes.length - 1] || '' });
            } catch (walletError) { console.log('Cüzdan hatası:', walletError.message); failCount += quantity; }
        }
        await fileDb.updateNFT(nftId, { status: 'completed', mintedSupply: (nft.mintedSupply || 0) + successCount, mintedPerWallet: (parseInt(nft.mintedPerWallet) || 0) + quantity, lastMintAt: new Date().toISOString(), lastTxHash: txHashes[txHashes.length - 1] || '' });
        await fileDb.addLog({ type: 'batch_mint', message: `📦 Toplu mint tamamlandı: ${successCount} adet`, details: `${network.name} - ${activeWallets.length} cüzdan, ${quantity}'er adet` });
        const explorerBaseUrl = network.explorerApi ? network.explorerApi.split('/api')[0] : 'https://basescan.org';
        res.json({ success: true, message: `${successCount} adet NFT başarıyla mintlendi!`, successCount, failCount, totalGas: (totalGasUsed / 1e9).toFixed(2), txCount: txHashes.length, walletsUsed: activeWallets.length, explorerUrl: txHashes.length > 0 ? `${explorerBaseUrl}/tx/${txHashes[txHashes.length - 1]}` : '' });
    } catch (error) {
        console.error('Mint hatası:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

module.exports = router;