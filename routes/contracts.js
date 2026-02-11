const express = require('express');
const router = express.Router();
const fileDb = require('../config/fileDb');
const baseScanner = require('../services/baseScanner');
const { ethers } = require('ethers');
const networkManager = require('../config/networkManager');

const requireAuth = (req, res, next) => {
    if (!req.session.authenticated) {
        return res.redirect('/');
    }
    next();
};

router.use(requireAuth);

router.get('/', async (req, res) => {
    try {
        const contracts = await fileDb.read('manual-contracts.json').catch(() => []);
        const networks = await networkManager.getAllNetworks();
        const activeNetwork = await networkManager.getActiveNetwork();
        res.render('contracts', { contracts, networks, activeNetwork, success: req.query.success || null, error: req.query.error || null });
    } catch (error) {
        res.render('contracts', { contracts: [], networks: [], activeNetwork: null, error: error.message, success: null });
    }
});

router.post('/add', async (req, res) => {
    try {
        const { contractAddress, networkId, customName } = req.body;
        if (!ethers.utils.isAddress(contractAddress)) throw new Error('Geçersiz kontrat adresi formatı!');
        let network;
        if (networkId === 'active') network = await networkManager.getActiveNetwork();
        else { const networks = await networkManager.getAllNetworks(); network = networks.find(n => n.id === networkId); }
        if (!network) throw new Error('Ağ bulunamadı!');
        const provider = new ethers.providers.JsonRpcProvider(network.rpcUrl);
        const nftInfo = await baseScanner.getNFTInfo(contractAddress, provider);
        if (!nftInfo) throw new Error('NFT kontratı analiz edilemedi!');
        let contracts = await fileDb.read('manual-contracts.json').catch(() => []);
        const existing = contracts.find(c => c.contractAddress.toLowerCase() === contractAddress.toLowerCase() && c.chainId === network.chainId);
        if (existing) throw new Error('Bu kontrat zaten eklenmiş!');
        const newContract = {
            _id: Date.now().toString() + Math.random().toString(36).substr(2, 5),
            contractAddress: contractAddress.toLowerCase(),
            networkId: network.id,
            networkName: network.name,
            networkIcon: network.icon,
            chainId: network.chainId,
            customName: customName || nftInfo.name || 'Manuel NFT',
            nftInfo: nftInfo,
            addedAt: new Date().toISOString(),
            status: 'pending',
            scanCount: 0,
            lastScan: null
        };
        contracts.push(newContract);
        await fileDb.write('manual-contracts.json', contracts);
        await fileDb.addNFT({
            contractAddress: contractAddress.toLowerCase(),
            name: customName || nftInfo.name || 'Manuel NFT',
            mintPrice: nftInfo.mintPrice,
            isFree: nftInfo.isFree,
            maxSupply: nftInfo.maxSupply,
            mintedSupply: nftInfo.mintedSupply,
            hasLimit: nftInfo.hasLimit,
            maxPerWallet: nftInfo.maxPerWallet || '∞',
            chainId: network.chainId,
            networkName: network.name,
            networkIcon: network.icon,
            source: 'manual'
        });
        res.redirect('/contracts?success=' + encodeURIComponent('NFT kontratı başarıyla eklendi!'));
    } catch (error) {
        res.redirect('/contracts?error=' + encodeURIComponent(error.message));
    }
});

router.post('/scan/:id', async (req, res) => {
    try {
        const contracts = await fileDb.read('manual-contracts.json').catch(() => []);
        const contract = contracts.find(c => c._id === req.params.id);
        if (!contract) throw new Error('Kontrat bulunamadı!');
        const networks = await networkManager.getAllNetworks();
        const network = networks.find(n => n.id === contract.networkId);
        if (!network) throw new Error('Ağ bulunamadı!');
        const provider = new ethers.providers.JsonRpcProvider(network.rpcUrl);
        const nftInfo = await baseScanner.getNFTInfo(contract.contractAddress, provider);
        if (nftInfo) {
            contract.lastScan = new Date().toISOString();
            contract.scanCount = (contract.scanCount || 0) + 1;
            contract.nftInfo = nftInfo;
            contract.status = 'scanned';
            await fileDb.write('manual-contracts.json', contracts);
        }
        res.redirect('/contracts?success=Kontrat tekrar tarandı!');
    } catch (error) {
        res.redirect('/contracts?error=' + encodeURIComponent(error.message));
    }
});

router.post('/delete/:id', async (req, res) => {
    try {
        let contracts = await fileDb.read('manual-contracts.json').catch(() => []);
        contracts = contracts.filter(c => c._id !== req.params.id);
        await fileDb.write('manual-contracts.json', contracts);
        res.redirect('/contracts?success=Kontrat silindi!');
    } catch (error) {
        res.redirect('/contracts?error=' + encodeURIComponent(error.message));
    }
});

router.post('/info', async (req, res) => {
    try {
        const { contractAddress, networkId } = req.body;
        if (!ethers.utils.isAddress(contractAddress)) return res.json({ success: false, error: 'Geçersiz adres formatı!' });
        let network;
        if (networkId === 'active') network = await networkManager.getActiveNetwork();
        else { const networks = await networkManager.getAllNetworks(); network = networks.find(n => n.id === networkId); }
        if (!network) return res.json({ success: false, error: 'Ağ bulunamadı!' });
        const provider = new ethers.providers.JsonRpcProvider(network.rpcUrl);
        const nftInfo = await baseScanner.getNFTInfo(contractAddress, provider);
        if (!nftInfo) return res.json({ success: false, error: 'NFT kontratı bulunamadı!' });
        res.json({ success: true, ...nftInfo, networkName: network.name, networkIcon: network.icon });
    } catch (error) {
        res.json({ success: false, error: error.message });
    }
});

module.exports = router;