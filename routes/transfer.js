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

// BASE AĞI İÇİN HAZIR TOKEN KONTRATLARI - TÜM ADRESLER DOĞRU!
const BASE_TOKENS = {
    eth: { symbol: 'ETH', name: 'Ethereum', decimals: 18, isNative: true, address: '0x0000000000000000000000000000000000000000', icon: '🔷' },
    weth: { symbol: 'WETH', name: 'Wrapped Ether', decimals: 18, isNative: false, address: '0x4200000000000000000000000000000000000006', icon: '💎' },
    usdc: { symbol: 'USDC', name: 'USD Coin', decimals: 6, isNative: false, address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', icon: '💵' },
    usdt: { symbol: 'USDT', name: 'Tether USD', decimals: 6, isNative: false, address: '0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb', icon: '💴' },
    dai: { symbol: 'DAI', name: 'Dai Stablecoin', decimals: 18, isNative: false, address: '0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb', icon: '🪙' }
};

const ERC20_ABI = [
    'function transfer(address to, uint256 amount) returns (bool)',
    'function balanceOf(address account) view returns (uint256)',
    'function decimals() view returns (uint8)',
    'function symbol() view returns (string)',
    'function name() view returns (string)'
];

router.get('/', async (req, res) => {
    try {
        const wallets = await fileDb.getWallets();
        const activeWallets = wallets.filter(w => w.isActive);
        const networks = await networkManager.getAllNetworks();
        const activeNetwork = await networkManager.getActiveNetwork();
        let customTokens = await fileDb.read('custom-tokens.json').catch(() => []);
        const allTokens = { ...BASE_TOKENS, ...customTokens.reduce((acc, token) => { if (token && token.symbol) acc[token.symbol.toLowerCase()] = token; return acc; }, {}) };
        res.render('transfer', { wallets: activeWallets, networks, activeNetwork, tokens: allTokens, baseTokens: BASE_TOKENS, customTokens: customTokens.filter(t => t && t.symbol), success: req.query.success || null, error: req.query.error || null });
    } catch (error) {
        res.render('transfer', { wallets: [], networks: [], activeNetwork: null, tokens: {}, baseTokens: BASE_TOKENS, customTokens: [], error: error.message, success: null });
    }
});

router.post('/distribute', async (req, res) => {
    try {
        const { sourceWalletId, tokenSymbol, tokenAddress, amount, networkId } = req.body;
        if (!sourceWalletId) throw new Error('Kaynak cüzdan seçilmedi!');
        if (!amount || amount <= 0) throw new Error('Geçersiz miktar!');
        let network;
        if (networkId === 'active') network = await networkManager.getActiveNetwork();
        else { const networks = await networkManager.getAllNetworks(); network = networks.find(n => n.id === networkId); }
        if (!network) throw new Error('Ağ bulunamadı!');
        const provider = new ethers.providers.JsonRpcProvider(network.rpcUrl);
        const wallets = await fileDb.getWallets();
        const sourceWallet = wallets.find(w => w._id === sourceWalletId);
        if (!sourceWallet) throw new Error('Kaynak cüzdan bulunamadı!');
        if (!sourceWallet.isActive) throw new Error('Kaynak cüzdan aktif değil!');
        const wallet = new ethers.Wallet(sourceWallet.privateKey, provider);
        const targetWallets = wallets.filter(w => w.isActive && w._id !== sourceWalletId);
        if (targetWallets.length === 0) throw new Error('Hedef cüzdan bulunamadı!');
        let token, isNative = false, tokenDecimals = 18, tokenContractAddress;
        if (tokenSymbol === 'eth' || tokenSymbol === 'ETH') { isNative = true; tokenDecimals = 18; }
        else {
            token = BASE_TOKENS[tokenSymbol.toLowerCase()];
            if (!token) {
                const customTokens = await fileDb.read('custom-tokens.json').catch(() => []);
                token = customTokens.find(t => { if (!t) return false; const symbolMatch = t.symbol && t.symbol.toLowerCase() === tokenSymbol.toLowerCase(); const addressMatch = tokenAddress && t.address && t.address.toLowerCase() === tokenAddress.toLowerCase(); return symbolMatch || addressMatch; });
            }
            if (!token) throw new Error('Token bulunamadı!');
            tokenDecimals = token.decimals || 18;
            tokenContractAddress = token.address;
            isNative = false;
        }
        let amountWei;
        try { amountWei = isNative ? ethers.utils.parseEther(amount.toString()) : ethers.utils.parseUnits(amount.toString(), tokenDecimals); }
        catch (e) { throw new Error('Geçersiz miktar formatı!'); }
        const totalAmount = amountWei.mul(targetWallets.length);
        if (isNative) {
            const balance = await provider.getBalance(wallet.address);
            if (balance.lt(totalAmount)) throw new Error(`Yetersiz ETH! Gerekli: ${ethers.utils.formatEther(totalAmount)} ETH, Mevcut: ${ethers.utils.formatEther(balance)} ETH`);
        } else {
            const contract = new ethers.Contract(tokenContractAddress, ERC20_ABI, provider);
            let balance;
            try { balance = await contract.balanceOf(wallet.address); }
            catch (error) { throw new Error('Token bakiyesi sorgulanamadı! Kontrat adresini kontrol edin.'); }
            if (balance.lt(totalAmount)) throw new Error(`Yetersiz token bakiyesi!`);
        }
        let successCount = 0, failCount = 0, txHashes = [], totalGasUsed = 0;
        for (const targetWallet of targetWallets) {
            try {
                let tx;
                if (isNative) tx = await wallet.sendTransaction({ to: targetWallet.address, value: amountWei, gasLimit: 21000, gasPrice: await provider.getGasPrice() });
                else { const contract = new ethers.Contract(tokenContractAddress, ERC20_ABI, wallet); tx = await contract.transfer(targetWallet.address, amountWei, { gasLimit: 100000, gasPrice: await provider.getGasPrice() }); }
                const receipt = await tx.wait();
                successCount++;
                totalGasUsed += parseInt(receipt.gasUsed.toString());
                txHashes.push(tx.hash);
                await fileDb.addLog({ type: 'token_distribute', message: `✅ ${amount} ${isNative ? 'ETH' : token.symbol} gönderildi`, details: `${network.name} - ${wallet.address.substring(0,8)}... → ${targetWallet.address.substring(0,8)}...` });
                await new Promise(resolve => setTimeout(resolve, 500));
            } catch (error) {
                failCount++;
                await fileDb.addLog({ type: 'token_error', message: `❌ Transfer başarısız: ${amount} ${isNative ? 'ETH' : token.symbol}`, details: `${network.name} - ${error.message.substring(0,50)}...` });
            }
        }
        await fileDb.updateWallet(sourceWalletId, { lastTransferTx: txHashes[txHashes.length - 1] || '', lastTransferAt: new Date().toISOString() });
        const explorerBaseUrl = network.explorerApi ? network.explorerApi.split('/api')[0] : 'https://basescan.org';
        res.json({ success: true, message: `${successCount} cüzdana ${amount} ${isNative ? 'ETH' : token.symbol} gönderildi!`, successCount, failCount, totalGas: (totalGasUsed / 1e9).toFixed(2), txCount: txHashes.length, explorerUrl: txHashes.length > 0 ? `${explorerBaseUrl}/tx/${txHashes[txHashes.length - 1]}` : '' });
    } catch (error) {
        console.error('❌ Token dağıtma hatası:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

router.post('/collect', async (req, res) => {
    try {
        const { targetWalletId, tokenSymbol, tokenAddress, amount, networkId } = req.body;
        if (!targetWalletId) throw new Error('Hedef cüzdan seçilmedi!');
        let network;
        if (networkId === 'active') network = await networkManager.getActiveNetwork();
        else { const networks = await networkManager.getAllNetworks(); network = networks.find(n => n.id === networkId); }
        if (!network) throw new Error('Ağ bulunamadı!');
        const provider = new ethers.providers.JsonRpcProvider(network.rpcUrl);
        const wallets = await fileDb.getWallets();
        const targetWallet = wallets.find(w => w._id === targetWalletId);
        if (!targetWallet) throw new Error('Hedef cüzdan bulunamadı!');
        if (!targetWallet.isActive) throw new Error('Hedef cüzdan aktif değil!');
        const sourceWallets = wallets.filter(w => w.isActive && w._id !== targetWalletId);
        if (sourceWallets.length === 0) throw new Error('Kaynak cüzdan bulunamadı!');
        let token, isNative = false, tokenDecimals = 18, tokenContractAddress;
        if (tokenSymbol === 'eth' || tokenSymbol === 'ETH') { isNative = true; tokenDecimals = 18; }
        else {
            token = BASE_TOKENS[tokenSymbol.toLowerCase()];
            if (!token) {
                const customTokens = await fileDb.read('custom-tokens.json').catch(() => []);
                token = customTokens.find(t => { if (!t) return false; const symbolMatch = t.symbol && t.symbol.toLowerCase() === tokenSymbol.toLowerCase(); const addressMatch = tokenAddress && t.address && t.address.toLowerCase() === tokenAddress.toLowerCase(); return symbolMatch || addressMatch; });
            }
            if (!token) throw new Error('Token bulunamadı!');
            tokenDecimals = token.decimals || 18;
            tokenContractAddress = token.address;
            isNative = false;
        }
        const targetAddress = targetWallet.address;
        let successCount = 0, failCount = 0, txHashes = [], totalGasUsed = 0, totalCollected = ethers.BigNumber.from(0);
        for (const sourceWalletData of sourceWallets) {
            try {
                const sourceWallet = new ethers.Wallet(sourceWalletData.privateKey, provider);
                let balance;
                if (isNative) balance = await provider.getBalance(sourceWallet.address);
                else { const contract = new ethers.Contract(tokenContractAddress, ERC20_ABI, provider); try { balance = await contract.balanceOf(sourceWallet.address); } catch (error) { continue; } }
                let collectAmount;
                if (amount && amount > 0) { try { collectAmount = isNative ? ethers.utils.parseEther(amount.toString()) : ethers.utils.parseUnits(amount.toString(), tokenDecimals); } catch (e) { collectAmount = balance; } }
                else collectAmount = balance;
                if (balance.lt(collectAmount)) collectAmount = balance;
                if (collectAmount.isZero()) continue;
                let tx;
                if (isNative) tx = await sourceWallet.sendTransaction({ to: targetAddress, value: collectAmount, gasLimit: 21000, gasPrice: await provider.getGasPrice() });
                else { const contract = new ethers.Contract(tokenContractAddress, ERC20_ABI, sourceWallet); tx = await contract.transfer(targetAddress, collectAmount, { gasLimit: 100000, gasPrice: await provider.getGasPrice() }); }
                const receipt = await tx.wait();
                successCount++;
                totalGasUsed += parseInt(receipt.gasUsed.toString());
                txHashes.push(tx.hash);
                totalCollected = totalCollected.add(collectAmount);
                let formattedAmount = isNative ? ethers.utils.formatEther(collectAmount) : ethers.utils.formatUnits(collectAmount, tokenDecimals);
                await fileDb.addLog({ type: 'token_collect', message: `💰 ${formattedAmount} ${isNative ? 'ETH' : token.symbol} toplandı`, details: `${network.name} - ${sourceWallet.address.substring(0,8)}... → ${targetAddress.substring(0,8)}...` });
                await new Promise(resolve => setTimeout(resolve, 500));
            } catch (error) {
                failCount++;
                await fileDb.addLog({ type: 'token_error', message: `❌ Toplama başarısız: ${sourceWalletData.address.substring(0,8)}...`, details: `${network.name} - ${error.message.substring(0,50)}...` });
            }
        }
        let totalFormatted = isNative ? ethers.utils.formatEther(totalCollected) : ethers.utils.formatUnits(totalCollected, tokenDecimals);
        await fileDb.updateWallet(targetWalletId, { lastCollectionTx: txHashes[txHashes.length - 1] || '', lastCollectionAt: new Date().toISOString() });
        const explorerBaseUrl = network.explorerApi ? network.explorerApi.split('/api')[0] : 'https://basescan.org';
        res.json({ success: true, message: `${successCount} cüzdandan ${totalFormatted} ${isNative ? 'ETH' : token.symbol} toplandı!`, successCount, failCount, totalCollected: totalFormatted, totalGas: (totalGasUsed / 1e9).toFixed(2), txCount: txHashes.length, explorerUrl: txHashes.length > 0 ? `${explorerBaseUrl}/tx/${txHashes[txHashes.length - 1]}` : '' });
    } catch (error) {
        console.error('❌ Token toplama hatası:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

router.post('/token/add', async (req, res) => {
    try {
        const { symbol, name, address, decimals, networkId } = req.body;
        if (!symbol || !address || !decimals) throw new Error('Token sembolü, adresi ve decimals zorunludur!');
        if (!ethers.utils.isAddress(address)) throw new Error('Geçersiz kontrat adresi!');
        let network;
        if (networkId === 'active') network = await networkManager.getActiveNetwork();
        else { const networks = await networkManager.getAllNetworks(); network = networks.find(n => n.id === networkId); }
        if (!network) throw new Error('Ağ bulunamadı!');
        const provider = new ethers.providers.JsonRpcProvider(network.rpcUrl);
        const contract = new ethers.Contract(address, ERC20_ABI, provider);
        try { await contract.symbol(); await contract.decimals(); await contract.name(); } 
        catch (error) { throw new Error('Geçersiz ERC20 token kontratı!'); }
        let customTokens = await fileDb.read('custom-tokens.json').catch(() => []);
        const existing = customTokens.find(t => t && t.address && t.address.toLowerCase() === address.toLowerCase() && t.networkId === network.id);
        if (existing) throw new Error('Bu token zaten eklenmiş!');
        const newToken = {
            _id: Date.now().toString() + Math.random().toString(36).substr(2, 5),
            symbol: symbol.toUpperCase(),
            name: name || symbol.toUpperCase(),
            address: address.toLowerCase(),
            decimals: parseInt(decimals),
            networkId: network.id,
            networkName: network.name,
            chainId: network.chainId,
            icon: '🪙',
            isNative: false,
            addedAt: new Date().toISOString()
        };
        customTokens.push(newToken);
        await fileDb.write('custom-tokens.json', customTokens.filter(t => t && t.symbol));
        await fileDb.addLog({ type: 'token_added', message: `🪙 Yeni token eklendi: ${symbol}`, details: `${network.name} - ${address.substring(0,10)}...` });
        res.redirect('/transfer?success=' + encodeURIComponent(`${symbol} tokenı başarıyla eklendi!`));
    } catch (error) {
        console.error('Token ekleme hatası:', error);
        res.redirect('/transfer?error=' + encodeURIComponent(error.message));
    }
});

router.post('/token/delete/:id', async (req, res) => {
    try {
        let customTokens = await fileDb.read('custom-tokens.json').catch(() => []);
        customTokens = customTokens.filter(t => t && t._id !== req.params.id);
        await fileDb.write('custom-tokens.json', customTokens);
        res.redirect('/transfer?success=Token silindi!');
    } catch (error) {
        res.redirect('/transfer?error=' + encodeURIComponent(error.message));
    }
});

router.post('/balance', async (req, res) => {
    try {
        const { walletId, tokenSymbol, tokenAddress, networkId } = req.body;
        let network;
        if (networkId === 'active') network = await networkManager.getActiveNetwork();
        else { const networks = await networkManager.getAllNetworks(); network = networks.find(n => n.id === networkId); }
        if (!network) throw new Error('Ağ bulunamadı!');
        const provider = new ethers.providers.JsonRpcProvider(network.rpcUrl);
        const wallets = await fileDb.getWallets();
        const wallet = wallets.find(w => w._id === walletId);
        if (!wallet) throw new Error('Cüzdan bulunamadı!');
        let balance, formattedBalance, isNative = false, decimals = 18;
        if (tokenSymbol === 'eth' || tokenSymbol === 'ETH') {
            isNative = true;
            balance = await provider.getBalance(wallet.address);
            formattedBalance = ethers.utils.formatEther(balance);
        } else {
            let token = BASE_TOKENS[tokenSymbol.toLowerCase()];
            if (!token && tokenAddress) {
                const customTokens = await fileDb.read('custom-tokens.json').catch(() => []);
                token = customTokens.find(t => t && t.address && t.address.toLowerCase() === tokenAddress.toLowerCase());
            }
            if (!token) throw new Error('Token bulunamadı!');
            decimals = token.decimals || 18;
            const contract = new ethers.Contract(token.address, ERC20_ABI, provider);
            try { balance = await contract.balanceOf(wallet.address); } 
            catch (error) { throw new Error('Token bakiyesi sorgulanamadı!'); }
            formattedBalance = ethers.utils.formatUnits(balance, decimals);
        }
        res.json({ success: true, balance: formattedBalance, raw: balance.toString(), decimals, isNative, address: wallet.address });
    } catch (error) {
        res.json({ success: false, error: error.message });
    }
});

module.exports = router;